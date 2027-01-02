/* designc integrations: Azure Application Insights through the user's own signed-in `az`. Pure, Node only. See index.js for the contract. */
const S = require('./shared.js');

const LIMITS = { rows: 500000 };
const REQ_COLS = ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName'];
const DEP_COLS = ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName', 'type', 'target'];
// ApiManagementGatewayLogs (Log Analytics, resource-specific table): the columns are named as the calibrator reads them, so no rename is needed. Types are from the table reference.
const GW_TYPES = { TimeGenerated: 'datetime', ApiId: 'string', OperationId: 'string', CorrelationId: 'string', ResponseCode: 'int', BackendResponseCode: 'int', TotalTime: 'long', BackendTime: 'long', IsRequestSuccess: 'bool' };
const GW_COLS = Object.keys(GW_TYPES);

// raw: designc.json calibration.appinsights.live. {ok: true, cfg} with defaults filled, or {ok: false, error}.
function validate(raw) {
  const b = S.begin('appinsights', KEYS, raw); if (b.error) return { ok: false, error: b.error };
  const { cfg, at, need } = b;
  try {
    need('app', 'the app GUID or name');
    if (raw.resourceGroup !== undefined) need('resourceGroup', 'a resource group name');
    else if (!S.GUID.test(cfg.app)) throw new Error(`${at('resourceGroup')} is needed when ${at('app')} is a name, not a GUID`);
    if (raw.workspace !== undefined) {
      if (typeof raw.workspace !== 'string' || !S.GUID.test(raw.workspace)) throw new Error(`${at('workspace')} must be the Log Analytics workspace ID (a GUID)`);
      cfg.workspace = raw.workspace;
    }
  } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, cfg };
}

function query(cfg) {
  const take = `| take ${LIMITS.rows}`;
  const q = (table, cols) => S.cmd('az', ['monitor', 'app-insights', 'query', '--apps', cfg.app, ...(cfg.resourceGroup ? ['-g', cfg.resourceGroup] : []), '--offset', `${cfg.days}d`, '--analytics-query', `${table} | project ${cols.join(', ')} ${take}`, '-o', 'json']);
  const cmds = [q('requests', REQ_COLS), q('dependencies', DEP_COLS)];
  // --timespan takes an ISO 8601 duration (learn.microsoft.com az monitor log-analytics query); the workspace is its customerId GUID
  if (cfg.workspace) cmds.push(S.cmd('az', ['monitor', 'log-analytics', 'query', '-w', cfg.workspace, '--timespan', `P${cfg.days}D`, '--analytics-query', `ApiManagementGatewayLogs | project ${GW_COLS.join(', ')} ${take}`, '-o', 'json']));
  return cmds;
}

// the first table of a Log Analytics style result {tables: [{columns: [{name, type}], rows: [[...]]}]} as row objects
function tableRows(j, file) {
  const t = j && Array.isArray(j.tables) ? j.tables[0] : null;
  if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows)) throw new Error(`${file} printed no result table`);
  return t.rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c.name, S.coerce(r[i], c.type)])));
}
// The output of `az monitor log-analytics query` is not documented. Taken as an array of row objects (what the extension prints) or the {tables} form, values coerced by the table's column types.
function gatewayRows(j) {
  if (!Array.isArray(j)) return tableRows(j, 'az');
  return j.filter(r => r && typeof r === 'object' && !Array.isArray(r)).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, S.coerce(v, GW_TYPES[k] || '')])));
}
function read(stdouts) {
  const outs = S.asList(stdouts), file = 'az';
  const data = { requests: tableRows(S.parse(outs[0], file), file), dependencies: tableRows(S.parse(outs[1], file), file) };
  if (outs.length > 2) data.gatewayLogs = gatewayRows(S.parse(outs[2], file));
  return data;
}
const count = data => data.requests.length + data.dependencies.length + (data.gatewayLogs || []).length;
function notes(stdouts) {
  const out = [], d = read(S.asList(stdouts));
  for (const [n, t] of [['requests', d.requests], ['dependencies', d.dependencies], ['gatewayLogs', d.gatewayLogs || []]]) if (t.length === LIMITS.rows) out.push(`${n} truncated at ${LIMITS.rows.toLocaleString('en-US')} rows: lower days`);
  return out;
}

const KEYS = ['app', 'resourceGroup', 'days', 'workspace'];
// ---- setup: find the person's own App Insights components and write designc.json for one (no free-text argument, no key ever read) ----
// The JSON of `az monitor app-insights component show` is not documented: an array or one object, any key case. It also holds instrumentationKey and
// connectionString: only name, resourceGroup and appId are ever taken out of it, nothing else can leave this file.
const UNKNOWN = 'az printed something designc does not recognise';
const MAX_ITEMS = 500;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const lower = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
const RG_IN_ID = /\/resourceGroups\/([^/]+)\//i;
const jsonOf = out => { try { return JSON.parse(String(out)); } catch { throw new Error(UNKNOWN); } };

function probeRead(stdout) {
  let v = ''; try { v = text(JSON.parse(String(stdout))['azure-cli'], 40); } catch { /* not JSON: the text fallback below */ }
  const m = /\d+\.\d+\.\d+/.exec(v) || /\d+\.\d+\.\d+/.exec(String(stdout));
  if (!m) throw new Error(UNKNOWN);
  return { installed: true, version: m[0] };
}
function statusRead(stdout) {
  const j = jsonOf(stdout); if (!isObj(j)) throw new Error(UNKNOWN);
  const out = { ok: true }, sub = text(j.name), user = isObj(j.user) ? text(j.user.name) : '';
  if (sub) out.subscription = sub;
  if (user) out.user = user;
  return out;
}
// one component to {id, name, detail}, or null when no id can be made of it (a name designc could not pass on is left out)
function component(o) {
  const c = lower(o), name = text(c.name), rg = text(c.resourcegroup) || (RG_IN_ID.exec(text(c.id, 1000)) || [])[1] || '', guid = text(c.appid);
  const id = S.nameOk(name) && S.nameOk(rg) ? `${rg}/${name}` : S.GUID.test(guid) ? guid : '';
  return id ? { id, name: name || guid, detail: rg } : null;
}
function discoverRead(stdout) {
  const j = jsonOf(stdout), a = Array.isArray(j) ? j : isObj(j) ? [j] : null;
  if (!a) throw new Error(UNKNOWN);
  return a.filter(isObj).map(component).filter(Boolean).slice(0, MAX_ITEMS).map(x => (x.detail ? x : { id: x.id, name: x.name }));
}
// id: '<resourceGroup>/<name>' or the app's GUID, nothing else
function configure(id) {
  const s = typeof id === 'string' ? id : '', parts = s.split('/');
  if (S.GUID.test(s)) return { live: { app: s } };
  if (parts.length === 2 && parts.every(S.nameOk)) return { live: { app: parts[1], resourceGroup: parts[0] } };
  throw new Error('not an App Insights app (<resource group>/<name> or the app GUID)');
}
// a known stderr as a sentence the person can act on
function hint(stderr) {
  const e = String(stderr || '');
  if (/az login/i.test(e)) return 'not signed in: run az login in a terminal';
  if (/extension/i.test(e)) return 'the App Insights extension is missing: run az extension add --name application-insights in a terminal';
  return '';
}
// ---- setup.extra: the optional second picker, the Log Analytics workspace that holds the APIM gateway logs ----
// `az monitor log-analytics workspace list` is documented with no output schema. Its items carry name, resourceGroup and customerId (the GUID the query takes as -w); it does not
// print shared keys (those need get-shared-keys, never run), but only name, resourceGroup and customerId are ever taken out of an item, whatever else an item holds.
function workspace(o) {
  const c = lower(o), id = text(c.customerid), name = text(c.name), rg = text(c.resourcegroup) || (RG_IN_ID.exec(text(c.id, 1000)) || [])[1] || '';
  if (!S.GUID.test(id)) return null;
  return rg ? { id, name: name || id, detail: rg } : { id, name: name || id };
}
function workspaceRead(stdout) {
  const j = jsonOf(stdout), a = Array.isArray(j) ? j : isObj(j) ? [j] : null;
  if (!a) throw new Error(UNKNOWN);
  return a.filter(isObj).map(workspace).filter(Boolean).slice(0, MAX_ITEMS);
}
function workspaceConfigure(id) {
  if (typeof id === 'string' && S.GUID.test(id)) return { live: { workspace: id } };
  throw new Error('not a Log Analytics workspace ID (a GUID)');
}
const extra = [{
  key: 'workspace', shows: 'workspace', timeout: 120000,
  words: { label: 'Gateway logs (APIM)', find: 'Find workspaces', empty: 'No Log Analytics workspaces in this subscription: switch with <code>az account set --subscription &lt;name&gt;</code> in a terminal, then Find workspaces again', use: 'Use this workspace' },
  discover: { cmd: () => S.cmd('az', ['monitor', 'log-analytics', 'workspace', 'list', '-o', 'json']), read: workspaceRead },
  configure: workspaceConfigure,
}];
const setup = {
  probe: { cmd: () => S.cmd('az', ['version', '-o', 'json']), read: probeRead },
  discover: { cmd: () => S.cmd('az', ['monitor', 'app-insights', 'component', 'show', '-o', 'json']), read: discoverRead },
  status: { cmd: () => S.cmd('az', ['account', 'show', '-o', 'json']), read: statusRead },
  words: { find: 'Find apps', empty: 'No Application Insights components in this subscription: switch with <code>az account set --subscription &lt;name&gt;</code> in a terminal, then Find apps again', use: 'Use this app' },
  shows: 'app',
  timeouts: { probe: 30000, discover: 120000, status: 60000 },
  configure, hint, extra,
};

module.exports = { id: 'appinsights', label: 'Azure Application Insights', exe: 'az', keys: KEYS, limits: LIMITS, timeout: 11 * 60000, setup, validate, query, read, count, notes };
