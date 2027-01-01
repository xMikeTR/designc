/* designc integrations: New Relic spans through the user's own signed-in `newrelic` CLI. Pure, Node only. See index.js for the contract. */
const S = require('./shared.js');

const LIMITS = { rows: 5000 };
const KEYS = ['account', 'profile', 'days', 'windowMinutes', 'atHourUtc'];
const SPAN_COLS = ['id', 'guid', 'trace.id', 'traceId', 'parent.id', 'parentId', 'timestamp', 'duration.ms', 'duration', 'name', 'span.kind', 'nr.entryPoint', 'category', 'service.name', 'appName', 'entity.name',
  'http.statusCode', 'http.response.status_code', 'response.status', 'error', 'otel.status_code', 'db.system', 'peer.hostname', 'server.address', 'http.url'];

// raw: designc.json calibration.newrelic.live. {ok: true, cfg} with defaults filled, or {ok: false, error}.
function validate(raw) {
  const b = S.begin('newrelic', KEYS, raw); if (b.error) return { ok: false, error: b.error };
  const { cfg, at, need } = b;
  try {
    if (raw.account === undefined || !/^\d{1,12}$/.test(String(raw.account))) throw new Error(`${at('account')} must be the account id (digits only)`);
    cfg.account = String(raw.account);
    if (raw.profile !== undefined) need('profile', 'a profile name');
    cfg.windowMinutes = 10; cfg.atHourUtc = 12;
    if (raw.windowMinutes !== undefined) { if (!S.int(raw.windowMinutes, 1, 60)) throw new Error(`${at('windowMinutes')} must be a whole number from 1 to 60`); cfg.windowMinutes = +raw.windowMinutes; }
    if (raw.atHourUtc !== undefined) { if (!S.int(raw.atHourUtc, 0, 23)) throw new Error(`${at('atHourUtc')} must be a whole number from 0 to 23`); cfg.atHourUtc = +raw.atHourUtc; }
  } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, cfg };
}

function query(cfg, mapped = {}, opts = {}) {
  const svc = S.good(mapped.services, S.NAME), now = Number.isFinite(opts.now) ? opts.now : Date.now(), out = [];
  const fmt = t => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  for (let i = 1; i <= cfg.days; i++) {
    const from = today - i * 86400000 + cfg.atHourUtc * 3600000, to = from + cfg.windowMinutes * 60000;
    const nrql = `SELECT ${SPAN_COLS.map(c => `\`${c}\``).join(', ')} FROM Span${svc.length ? ` WHERE \`service.name\` IN (${S.list(svc)})` : ''} LIMIT MAX SINCE '${fmt(from)}' UNTIL '${fmt(to)}' WITH TIMEZONE 'UTC'`;
    out.push(S.cmd('newrelic', ['nrql', 'query', '--accountId', cfg.account, ...(cfg.profile ? ['--profile', cfg.profile] : []), '--format', 'JSON', '--query', nrql]));
  }
  return out;
}

// nested objects become dotted keys: {duration: {ms: 5}} -> {"duration.ms": 5}
function flat(o, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, `${prefix}${k}.`, out); else out[`${prefix}${k}`] = v;
  }
  return out;
}
const spansIn = (j, file) => {
  const a = Array.isArray(j) ? j : j && Array.isArray(j.results) ? j.results : j && Array.isArray(j.spans) ? j.spans : null;
  if (!a) throw new Error(`${file} printed no list of spans`);
  return a;
};
const read = stdouts => S.asList(stdouts).flatMap(o => spansIn(S.parse(o, 'newrelic'), 'newrelic').filter(s => s && typeof s === 'object').map(s => flat(s)));
const count = data => data.length;
function notes(stdouts, cfg = {}) {
  const outs = S.asList(stdouts), out = [];
  const full = outs.filter(o => spansIn(S.parse(o, 'newrelic'), 'newrelic').length === LIMITS.rows).length;
  out.push(`a sample, not every span: ${outs.length} window${outs.length === 1 ? '' : 's'} of ${cfg.windowMinutes || 10} minutes at ${String(cfg.atHourUtc === undefined ? 12 : cfg.atHourUtc).padStart(2, '0')}:00 UTC, one per day`);
  if (full) out.push(`${full} window${full === 1 ? '' : 's'} full at ${LIMITS.rows.toLocaleString('en-US')} rows: lower windowMinutes`);
  return out;
}

// ---- setup: find the person's own New Relic accounts and write designc.json for one (no free-text argument, no key ever read) ----
// Never `newrelic profile list`: its docs say it prints the profiles' credentials. One NerdGraph query lists the accounts the default profile can see; that it
// answers also proves the sign-in, so there is no status step. The response shape is not documented: actor.accounts at the top or under data.
const UNKNOWN = 'newrelic printed something designc does not recognise';
const MAX_ITEMS = 500;
const ACCOUNTS_QUERY = '{ actor { accounts { id name } } }';
const ACCOUNT_ID = /^\d{1,12}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const accountId = v => { const s = typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : typeof v === 'string' ? v : ''; return ACCOUNT_ID.test(s) ? s : ''; };

function probeRead(stdout) {
  const m = /\d+\.\d+\.\d+/.exec(String(stdout));
  if (!m) throw new Error(UNKNOWN);
  return { installed: true, version: m[0] };
}
function accountsOf(j) {
  const top = isObj(j) ? j : {}, actor = isObj(top.actor) ? top.actor : isObj(top.data) && isObj(top.data.actor) ? top.data.actor : null;
  if (!actor || !Array.isArray(actor.accounts)) throw new Error(UNKNOWN);
  return actor.accounts;
}
function discoverRead(stdout) {
  let j; try { j = JSON.parse(String(stdout)); } catch { throw new Error(UNKNOWN); }
  const items = accountsOf(j).filter(a => isObj(a) && accountId(a.id) && typeof a.name === 'string' && a.name.trim())
    .slice(0, MAX_ITEMS).map(a => ({ id: accountId(a.id), name: a.name.trim().slice(0, 200), detail: `account ${accountId(a.id)}` }));
  return items.length === 1 ? [{ ...items[0], isDefault: true }] : items;
}
// id: the account id, digits only
function configure(id) {
  const a = accountId(id);
  if (!a) throw new Error('not a New Relic account id (digits only)');
  return { live: { account: a } };
}
const hint = stderr => (/api[\s_-]*key/i.test(String(stderr || '')) ? 'not signed in: run newrelic profile add in a terminal' : '');
const setup = {
  probe: { cmd: () => S.cmd('newrelic', ['version']), read: probeRead },
  discover: { cmd: () => S.cmd('newrelic', ['nerdgraph', 'query', ACCOUNTS_QUERY]), read: discoverRead },
  words: { find: 'Find accounts', empty: 'No accounts visible: check <code>newrelic profile default</code> in a terminal, then Find accounts again', use: 'Use this account' },
  shows: 'account',
  timeouts: { probe: 20000, discover: 60000 },
  configure, hint,
};

module.exports = { id: 'newrelic', label: 'New Relic', exe: 'newrelic', keys: KEYS, limits: LIMITS, timeout: 5 * 60000, setup, validate, query, read, count, notes };
