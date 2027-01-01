/* designc integrations: Snowflake query history through the user's own signed-in `snow`. Pure, Node only. See index.js for the contract. */
const S = require('./shared.js');

const LIMITS = { rows: 200000 };
const KEYS = ['connection', 'days'];
const SNOW_COLS = ['QUERY_ID', 'QUERY_TYPE', 'WAREHOUSE_NAME', 'WAREHOUSE_SIZE', 'QUERY_TAG', 'START_TIME', 'TOTAL_ELAPSED_TIME', 'EXECUTION_TIME', 'COMPILATION_TIME', 'QUEUED_PROVISIONING_TIME', 'EXECUTION_STATUS'];
const SNOW_NUM = ['TOTAL_ELAPSED_TIME', 'EXECUTION_TIME', 'COMPILATION_TIME', 'QUEUED_PROVISIONING_TIME'];

// raw: designc.json calibration.snowflake.live. {ok: true, cfg} with defaults filled, or {ok: false, error}.
function validate(raw) {
  const b = S.begin('snowflake', KEYS, raw); if (b.error) return { ok: false, error: b.error };
  try { b.need('connection', 'a snow connection name'); } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, cfg: b.cfg };
}

function query(cfg, mapped = {}) {
  const wh = S.good(mapped.warehouses, S.SQL_NAME).map(x => x.toUpperCase());
  const sql = `SELECT ${SNOW_COLS.join(', ')} FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY WHERE START_TIME >= DATEADD(day, -${cfg.days}, CURRENT_TIMESTAMP())${wh.length ? ` AND WAREHOUSE_NAME IN (${S.list(wh)})` : ''} LIMIT ${LIMITS.rows}`;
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
  return o;
}
function read(stdouts) {
  const outs = S.asList(stdouts), file = 'snow';
  const j = S.parse(outs[0], file), rows = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null;
  if (!rows) throw new Error(`${file} printed no list of rows`);
  return rows.map(snowRow);
}
const count = data => data.length;
function notes(stdouts) {
  const out = [];
  if (read(S.asList(stdouts)).length === LIMITS.rows) out.push(`truncated at ${LIMITS.rows.toLocaleString('en-US')} rows: lower days`);
  return out;
}

module.exports = { id: 'snowflake', label: 'Snowflake', exe: 'snow', keys: KEYS, limits: LIMITS, timeout: 5 * 60000, validate, query, read, count, notes };
