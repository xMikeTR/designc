/* designc integrations: Azure Application Insights through the user's own signed-in `az`. Pure, Node only. See index.js for the contract. */
const S = require('./shared.js');

const LIMITS = { rows: 500000 };
const REQ_COLS = ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName'];
const DEP_COLS = ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName', 'type', 'target'];

// raw: designc.json calibration.appinsights.live. {ok: true, cfg} with defaults filled, or {ok: false, error}.
function validate(raw) {
  const b = S.begin('appinsights', KEYS, raw); if (b.error) return { ok: false, error: b.error };
  const { cfg, at, need } = b;
  try {
    need('app', 'the app GUID or name');
    if (raw.resourceGroup !== undefined) need('resourceGroup', 'a resource group name');
    else if (!S.GUID.test(cfg.app)) throw new Error(`${at('resourceGroup')} is needed when ${at('app')} is a name, not a GUID`);
  } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, cfg };
}

function query(cfg) {
  const take = `| take ${LIMITS.rows}`;
  const q = (table, cols) => S.cmd('az', ['monitor', 'app-insights', 'query', '--apps', cfg.app, ...(cfg.resourceGroup ? ['-g', cfg.resourceGroup] : []), '--offset', `${cfg.days}d`, '--analytics-query', `${table} | project ${cols.join(', ')} ${take}`, '-o', 'json']);
  return [q('requests', REQ_COLS), q('dependencies', DEP_COLS)];
}

// the first table of a Log Analytics style result {tables: [{columns: [{name, type}], rows: [[...]]}]} as row objects
function tableRows(j, file) {
  const t = j && Array.isArray(j.tables) ? j.tables[0] : null;
  if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows)) throw new Error(`${file} printed no result table`);
  return t.rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c.name, S.coerce(r[i], c.type)])));
}
function read(stdouts) {
  const outs = S.asList(stdouts), file = 'az';
  return { requests: tableRows(S.parse(outs[0], file), file), dependencies: tableRows(S.parse(outs[1], file), file) };
}
const count = data => data.requests.length + data.dependencies.length;
function notes(stdouts) {
  const out = [], d = read(S.asList(stdouts));
  for (const [n, t] of [['requests', d.requests], ['dependencies', d.dependencies]]) if (t.length === LIMITS.rows) out.push(`${n} truncated at ${LIMITS.rows.toLocaleString('en-US')} rows: lower days`);
  return out;
}

const KEYS = ['app', 'resourceGroup', 'days'];
module.exports = { id: 'appinsights', label: 'Azure Application Insights', exe: 'az', keys: KEYS, limits: LIMITS, timeout: 11 * 60000, validate, query, read, count, notes };
