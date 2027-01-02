/* designc integrations: Snowflake query history through the user's own signed-in `snow`. Pure, Node only. See index.js for the contract. */
const S = require('./shared.js');

const LIMITS = { rows: 200000, infoRows: 10000 };   // infoRows: RESULT_LIMIT of the INFORMATION_SCHEMA.QUERY_HISTORY table function (1..10000)
const KEYS = ['connection', 'days', 'history'];
const HISTORIES = ['account_usage', 'information_schema'];
const INFO_DAYS = 7;   // the table function only reaches back 7 days; older ranges are an error in Snowflake
const SNOW_COLS = ['QUERY_ID', 'QUERY_TYPE', 'WAREHOUSE_NAME', 'WAREHOUSE_SIZE', 'QUERY_TAG', 'START_TIME', 'TOTAL_ELAPSED_TIME', 'EXECUTION_TIME', 'COMPILATION_TIME', 'QUEUED_PROVISIONING_TIME', 'EXECUTION_STATUS'];
const SNOW_NUM = ['TOTAL_ELAPSED_TIME', 'EXECUTION_TIME', 'COMPILATION_TIME', 'QUEUED_PROVISIONING_TIME'];

// live.history: where the rows come from. account_usage (default) needs IMPORTED PRIVILEGES or a SNOWFLAKE database role; information_schema does not. Explicit, never a retry.
function history(raw, b) {
  const h = raw.history === undefined ? HISTORIES[0] : raw.history;
  if (!HISTORIES.includes(h)) throw new Error(`${b.at('history')} must be ${HISTORIES.join(' or ')}`);
  if (h === HISTORIES[1] && raw.days === undefined) b.cfg.days = INFO_DAYS;   // the default 28 would be out of reach there
  else if (h === HISTORIES[1] && b.cfg.days > INFO_DAYS) throw new Error(`calibration.snowflake.live.days must be ${INFO_DAYS} or less with history information_schema (Snowflake keeps ${INFO_DAYS} days there)`);
  b.cfg.history = h;
}

// raw: designc.json calibration.snowflake.live. {ok: true, cfg} with defaults filled, or {ok: false, error}.
function validate(raw) {
  const b = S.begin('snowflake', KEYS, raw); if (b.error) return { ok: false, error: b.error };
  try { b.need('connection', 'a snow connection name'); history(raw, b); } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, cfg: b.cfg };
}

function query(cfg, mapped = {}) {
  const wh = S.good(mapped.warehouses, S.SQL_NAME).map(x => x.toUpperCase());
  const sql = cfg.history === HISTORIES[1]
    ? `SELECT ${SNOW_COLS.join(', ')} FROM TABLE(INFORMATION_SCHEMA.QUERY_HISTORY(END_TIME_RANGE_START => DATEADD(day, -${cfg.days}, CURRENT_TIMESTAMP()), END_TIME_RANGE_END => CURRENT_TIMESTAMP(), RESULT_LIMIT => ${LIMITS.infoRows}))${wh.length ? ` WHERE WAREHOUSE_NAME IN (${S.list(wh)})` : ''}`
    : `SELECT ${SNOW_COLS.join(', ')} FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY WHERE START_TIME >= DATEADD(day, -${cfg.days}, CURRENT_TIMESTAMP())${wh.length ? ` AND WAREHOUSE_NAME IN (${S.list(wh)})` : ''} LIMIT ${LIMITS.rows}`;
  return [S.cmd('snow', ['sql', '-c', cfg.connection, '--format', 'JSON', '--silent', '--enhanced-exit-codes', '-q', sql])];
}

// any of a number, a numeric string, an ISO string or "YYYY-MM-DD HH:MM:SS.fff" (UTC) becomes an ISO time
function isoOf(v) {
  if (v === null || v === undefined || v === '') return '';
  if (S.isNum(v)) { const n = +v; return new Date(n < 1e11 ? n * 1000 : n).toISOString(); }
  const s = String(v).trim(), t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s.replace(' ', 'T') : s.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? new Date(t).toISOString() : s;
}
function snowRow(r) {
  const o = {}; for (const [k, v] of Object.entries(r && typeof r === 'object' ? r : {})) o[k.toUpperCase()] = v;
  for (const k of SNOW_NUM) if (S.isNum(o[k])) o[k] = +o[k];
  if (o.START_TIME !== undefined) o.START_TIME = isoOf(o.START_TIME);
  if (typeof o.EXECUTION_STATUS === 'string') o.EXECUTION_STATUS = o.EXECUTION_STATUS.toUpperCase();   // the table function writes "success", the view "SUCCESS"
  return o;
}
function read(stdouts) {
  const outs = S.asList(stdouts), file = 'snow';
  const j = S.parse(outs[0], file), rows = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null;
  if (!rows) throw new Error(`${file} printed no list of rows`);
  return rows.map(snowRow);
}
const count = data => data.length;
function notes(stdouts, cfg = {}) {
  const info = cfg.history === HISTORIES[1], limit = info ? LIMITS.infoRows : LIMITS.rows, out = [];
  if (info) out.push(`information_schema: the last ${INFO_DAYS} days of your own queries, plus warehouses your role can MONITOR`);
  if (read(S.asList(stdouts)).length === limit) out.push(`truncated at ${limit.toLocaleString('en-US')} rows: lower days`);
  return out;
}

// ---- setup: find the person's own `snow` connections and write designc.json for them (no free-text argument, no credential ever read) ----
// The JSON shape of `snow connection list` / `snow connection test` is not documented by Snowflake, so these readers take every shape seen or
// plausible (an array of rows or an object, any key case, spaces or underscores) and refuse anything else with one plain message.
const UNKNOWN = 'snow printed something designc does not recognise';
const norm = k => String(k).toLowerCase().replace(/[\s_-]+/g, '');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const jsonOf = text => { try { return JSON.parse(String(text)); } catch { throw new Error(UNKNOWN); } };
// a connection name reaches argv only through here: the shared pattern, and never something `snow` could read as an option
const checkName = name => { if (!S.nameOk(name) || String(name).startsWith('-')) throw new Error('not a snow connection name (letters, digits and . _ : - only, not starting with -)'); return name; };
const flag = v => v === true || /^true$/i.test(String(v).trim());
// rows of {connection_name, is_default, parameters, ...} or {<name>: {...}}. Only the name (as id and name) and the default flag leave: `parameters` holds the account, user and a masked password.
function readList(stdout) {
  const j = jsonOf(stdout);
  let rows;
  if (Array.isArray(j)) rows = j.map(r => { if (!isObj(r)) throw new Error(UNKNOWN); const o = Object.fromEntries(Object.entries(r).map(([k, v]) => [norm(k), v])); return { name: o.connectionname !== undefined ? o.connectionname : o.name, isDefault: flag(o.isdefault) }; });
  else if (isObj(j) && Object.values(j).every(isObj)) rows = Object.entries(j).map(([name, v]) => ({ name, isDefault: flag(Object.fromEntries(Object.entries(v).map(([k, x]) => [norm(k), x])).isdefault) }));
  else throw new Error(UNKNOWN);
  if (rows.some(r => typeof r.name !== 'string' || !r.name)) throw new Error(UNKNOWN);
  return rows.filter(r => S.nameOk(r.name) && !r.name.startsWith('-')).map(r => ({ id: r.name, name: r.name, isDefault: r.isDefault }));   // a name designc could not pass on is left out
}
// {key, value} rows (the table form) or one flat object: Connection name, Status, Account, User, Role, Database, Warehouse
function readStatus(stdout) {
  const j = jsonOf(stdout), m = {};
  const put = (k, v) => { if (typeof k === 'string' || typeof k === 'number') m[norm(k)] = v; };
  if (Array.isArray(j)) for (const r of j) { if (!isObj(r)) throw new Error(UNKNOWN); const e = Object.entries(r).map(([k, v]) => [norm(k), v]), kv = Object.fromEntries(e); if ('key' in kv && 'value' in kv) put(kv.key, kv.value); else e.forEach(([k, v]) => { m[k] = v; }); }
  else if (isObj(j)) for (const [k, v] of Object.entries(j)) put(k, v);
  else throw new Error(UNKNOWN);
  if (m.status === undefined) throw new Error(UNKNOWN);
  const out = { ok: /^ok$/i.test(String(m.status).trim()) };
  if (!out.ok) out.status = String(m.status).slice(0, 100);
  for (const k of ['account', 'user', 'role', 'warehouse']) if (typeof m[k] === 'string' && m[k]) out[k] = m[k].slice(0, 200);
  return out;
}
// a known stderr as a sentence the person can act on (setup steps and the live pull, calibration-io.js, show it)
function hint(stderr) {
  const e = String(stderr || '');
  if (/ACCOUNT_USAGE/i.test(e) && /not authorized|does not exist/i.test(e)) return `cannot read SNOWFLAKE.ACCOUNT_USAGE: ask for a SNOWFLAKE database role, or set calibration.snowflake.live.history to ${HISTORIES[1]} (last ${INFO_DAYS} days)`;
  return '';
}
const setup = {
  hint,
  probe: {
    cmd: () => S.cmd('snow', ['--version']),
    read(stdout) { const m = /\d+\.\d+(?:\.\d+)?/.exec(String(stdout)); if (!m) throw new Error(UNKNOWN); return { installed: true, version: m[0] }; },
  },
  discover: {
    cmd: () => S.cmd('snow', ['connection', 'list', '--format', 'JSON']),
    read: readList,
  },
  status: {
    cmd: name => S.cmd('snow', ['connection', 'test', '-c', checkName(name), '--format', 'JSON']),
    read: readStatus,
  },
  words: { find: 'Find connections', empty: 'No connections yet: run <code>snow connection add</code> in a terminal, then Find connections again', use: 'Use this connection' },
  shows: 'connection',   // the live key the card shows as "connected (...)"
  timeouts: { probe: 20000, discover: 20000, status: 180000 },   // a test can open a browser for externalbrowser sign-in
  // choice: the connection name (or {connection}). A patch for designc.json calibration.snowflake, never a whole file.
  configure(choice) { return { live: { connection: checkName(isObj(choice) ? choice.connection : choice) } }; },
};

module.exports = { id: 'snowflake', label: 'Snowflake', exe: 'snow', keys: KEYS, limits: LIMITS, timeout: 5 * 60000, setup, validate, query, read, count, notes };
