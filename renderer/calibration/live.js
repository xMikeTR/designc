/* designc calibration: live pull templates. Pure: no process, no disk, no network. The fixed, read-only commands designc runs through the
   user's own signed-in CLIs (az, snow, newrelic) to fetch telemetry, and the conversion of what they print into the export shapes the
   readers in calibration-io.js already accept (so detection sniffs it). Node only (main process), like calibration-io.js.

   plan(source, cfg, mapped, {now}) -> [{file, args, display}]   the calls, in order (New Relic needs several)
   read(source, stdouts[])          -> data                         appinsights {requests, dependencies}; snowflake [rows]; newrelic [spans]
   Every value from designc.json is checked against a strict pattern first (validate); there is no free-text query, no extra argument and no
   command override in the configuration. The program is the fixed name below, run with an argv array, never through a shell. */
const CalibrationLive = (() => {
  const NAME = /^[A-Za-z0-9._:-]{1,128}$/;
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SQL_NAME = /^[A-Za-z0-9_$]{1,255}$/;   // warehouse names that go into the WHERE list
  const EXE = { appinsights: 'az', snowflake: 'snow', newrelic: 'newrelic' };
  const KEYS = { appinsights: ['app', 'resourceGroup', 'days'], snowflake: ['connection', 'days'], newrelic: ['account', 'profile', 'days', 'windowMinutes', 'atHourUtc'] };
  const LIMITS = { appinsightsRows: 500000, snowflakeRows: 200000, newrelicRows: 5000 };
  const TIMEOUT = { az: 11 * 60000, snow: 5 * 60000, newrelic: 5 * 60000 };

  const int = (v, lo, hi) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) || (typeof v === 'string' && /^\d{1,4}$/.test(v) && +v >= lo && +v <= hi);
  const nameOk = v => typeof v === 'string' && NAME.test(v);

  // raw: designc.json calibration.<source>.live. {ok: true, cfg} with defaults filled, or {ok: false, error}.
  function validate(source, raw) {
    if (!EXE[source]) return { ok: false, error: `unknown calibration source: ${String(source).slice(0, 40)}` };
    const at = k => `designc.json calibration.${source}.live.${k}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: `designc.json calibration.${source}.live must be an object` };
    for (const k of Object.keys(raw)) if (!KEYS[source].includes(k)) return { ok: false, error: `${at(k)} is not a setting (allowed: ${KEYS[source].join(', ')})` };
    const cfg = { days: 28 };
    if (raw.days !== undefined) { if (!int(raw.days, 1, 90)) return { ok: false, error: `${at('days')} must be a whole number from 1 to 90` }; cfg.days = +raw.days; }
    const need = (k, label) => { if (!nameOk(raw[k] === undefined ? undefined : String(raw[k]))) throw new Error(`${at(k)} must be ${label} (letters, digits and . _ : - only, up to 128)`); cfg[k] = String(raw[k]); };
    try {
      if (source === 'appinsights') {
        need('app', 'the app GUID or name');
        if (raw.resourceGroup !== undefined) need('resourceGroup', 'a resource group name');
        else if (!GUID.test(cfg.app)) throw new Error(`${at('resourceGroup')} is needed when ${at('app')} is a name, not a GUID`);
      } else if (source === 'snowflake') need('connection', 'a snow connection name');
      else {
        if (raw.account === undefined || !/^\d{1,12}$/.test(String(raw.account))) throw new Error(`${at('account')} must be the account id (digits only)`);
        cfg.account = String(raw.account);
        if (raw.profile !== undefined) need('profile', 'a profile name');
        cfg.windowMinutes = 10; cfg.atHourUtc = 12;
        if (raw.windowMinutes !== undefined) { if (!int(raw.windowMinutes, 1, 60)) throw new Error(`${at('windowMinutes')} must be a whole number from 1 to 60`); cfg.windowMinutes = +raw.windowMinutes; }
        if (raw.atHourUtc !== undefined) { if (!int(raw.atHourUtc, 0, 23)) throw new Error(`${at('atHourUtc')} must be a whole number from 0 to 23`); cfg.atHourUtc = +raw.atHourUtc; }
      }
    } catch (e) { return { ok: false, error: e.message }; }
    return { ok: true, cfg };
  }

  // A command line as a person reads it: arguments with spaces or quotes are double-quoted. Display only; execution uses the argv array.
  const show = (file, args) => [file, ...args.map(a => (/^[A-Za-z0-9._:/=,@%+-]+$/.test(a) ? a : JSON.stringify(a)))].join(' ');
  const cmd = (file, args) => ({ file, args, display: show(file, args) });
  const list = xs => xs.map(x => `'${x}'`).join(', ');

  const REQ_COLS = ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName'];
  const DEP_COLS = ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName', 'type', 'target'];
  const SNOW_COLS = ['QUERY_ID', 'QUERY_TYPE', 'WAREHOUSE_NAME', 'WAREHOUSE_SIZE', 'QUERY_TAG', 'START_TIME', 'TOTAL_ELAPSED_TIME', 'EXECUTION_TIME', 'COMPILATION_TIME', 'QUEUED_PROVISIONING_TIME', 'EXECUTION_STATUS'];
  const SPAN_COLS = ['id', 'guid', 'trace.id', 'traceId', 'parent.id', 'parentId', 'timestamp', 'duration.ms', 'duration', 'name', 'span.kind', 'nr.entryPoint', 'category', 'service.name', 'appName', 'entity.name',
    'http.statusCode', 'http.response.status_code', 'response.status', 'error', 'otel.status_code', 'db.system', 'peer.hostname', 'server.address', 'http.url'];

  // mapped: {warehouses: [names], services: [names]} the design's d.telemetry.* properties claim; they narrow the query. A name outside the pattern drops the narrowing (more data, never a free-text query).
  function plan(source, rawCfg, mapped = {}, opts = {}) {
    const v = validate(source, rawCfg); if (!v.ok) throw new Error(v.error);
    const cfg = v.cfg, good = (xs, re) => { const a = [...new Set((Array.isArray(xs) ? xs : []).map(x => String(x).trim()))].filter(Boolean).sort(); return a.every(x => re.test(x)) ? a : []; };
    if (source === 'appinsights') {
      const take = `| take ${LIMITS.appinsightsRows}`;
      const q = (table, cols) => cmd('az', ['monitor', 'app-insights', 'query', '--apps', cfg.app, ...(cfg.resourceGroup ? ['-g', cfg.resourceGroup] : []), '--offset', `${cfg.days}d`, '--analytics-query', `${table} | project ${cols.join(', ')} ${take}`, '-o', 'json']);
      return [q('requests', REQ_COLS), q('dependencies', DEP_COLS)];
    }
    if (source === 'snowflake') {
      const wh = good(mapped.warehouses, SQL_NAME).map(x => x.toUpperCase());
      const sql = `SELECT ${SNOW_COLS.join(', ')} FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY WHERE START_TIME >= DATEADD(day, -${cfg.days}, CURRENT_TIMESTAMP())${wh.length ? ` AND WAREHOUSE_NAME IN (${list(wh)})` : ''} LIMIT ${LIMITS.snowflakeRows}`;
      return [cmd('snow', ['sql', '-c', cfg.connection, '--format', 'JSON', '--silent', '--enhanced-exit-codes', '-q', sql])];
    }
    const svc = good(mapped.services, NAME), now = Number.isFinite(opts.now) ? opts.now : Date.now(), out = [];
    const fmt = t => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
    const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
    for (let i = 1; i <= cfg.days; i++) {
      const from = today - i * 86400000 + cfg.atHourUtc * 3600000, to = from + cfg.windowMinutes * 60000;
      const nrql = `SELECT ${SPAN_COLS.map(c => `\`${c}\``).join(', ')} FROM Span${svc.length ? ` WHERE \`service.name\` IN (${list(svc)})` : ''} LIMIT MAX SINCE '${fmt(from)}' UNTIL '${fmt(to)}' WITH TIMEZONE 'UTC'`;
      out.push(cmd('newrelic', ['nrql', 'query', '--accountId', cfg.account, ...(cfg.profile ? ['--profile', cfg.profile] : []), '--format', 'JSON', '--query', nrql]));
    }
    return out;
  }
  // What the approval dialog shows: the first command in full, and how many more follow (they differ only in the dates).
  const summary = p => (p.length > 1 ? `${p[0].display}\n\n...and ${p.length - 1} more call${p.length === 2 ? '' : 's'} like it, for other days` : p[0].display);
  const timeoutOf = file => TIMEOUT[file] || 5 * 60000;

  // ---- reading the CLI output ----
  const parse = (text, file) => { try { return JSON.parse(String(text)); } catch { throw new Error(`${file} did not print JSON`); } };
  const isNum = v => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(+v);
  // "d.hh:mm:ss.fffffff" (a KQL timespan) in ms, or NaN
  const spanMs = s => { const m = /^(-)?(?:(\d+)\.)?(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(String(s).trim()); return m ? (m[1] ? -1 : 1) * ((+(m[2] || 0) * 24 + +m[3]) * 3600000 + +m[4] * 60000 + +m[5] * 1000) : NaN; };
  const NUMERIC = /^(int|long|real|double|decimal|float)$/i, BOOL = /^bool(ean)?$/i;
  function coerce(v, type) {
    if (v === null || v === undefined) return v;
    if (NUMERIC.test(type)) return isNum(v) ? +v : v;
    if (BOOL.test(type)) return typeof v === 'boolean' ? v : /^true$/i.test(String(v)) ? true : /^false$/i.test(String(v)) ? false : v;
    if (/^timespan$/i.test(type)) { const n = spanMs(v); return Number.isFinite(n) ? n : isNum(v) ? +v : v; }
    return v;
  }
  // the first table of a Log Analytics style result {tables: [{columns: [{name, type}], rows: [[...]]}]} as row objects
  function tableRows(j, file) {
    const t = j && Array.isArray(j.tables) ? j.tables[0] : null;
    if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows)) throw new Error(`${file} printed no result table`);
    return t.rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c.name, coerce(r[i], c.type)])));
  }
  // Snowflake: any of a number, a numeric string, an ISO string or "YYYY-MM-DD HH:MM:SS.fff" (UTC) becomes an ISO time
  function isoOf(v) {
    if (v === null || v === undefined || v === '') return '';
    if (isNum(v)) { const n = +v; return new Date(n < 1e11 ? n * 1000 : n).toISOString(); }
    const s = String(v).trim(), t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s.replace(' ', 'T') : s.replace(' ', 'T') + 'Z');
    return Number.isFinite(t) ? new Date(t).toISOString() : s;
  }
  const SNOW_NUM = ['TOTAL_ELAPSED_TIME', 'EXECUTION_TIME', 'COMPILATION_TIME', 'QUEUED_PROVISIONING_TIME'];
  function snowRow(r) {
    const o = {}; for (const [k, v] of Object.entries(r && typeof r === 'object' ? r : {})) o[k.toUpperCase()] = v;
    for (const k of SNOW_NUM) if (isNum(o[k])) o[k] = +o[k];
    if (o.START_TIME !== undefined) o.START_TIME = isoOf(o.START_TIME);
    return o;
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

  function read(source, stdouts) {
    const outs = Array.isArray(stdouts) ? stdouts : [stdouts], file = EXE[source];
    if (source === 'appinsights') return { requests: tableRows(parse(outs[0], file), file), dependencies: tableRows(parse(outs[1], file), file) };
    if (source === 'snowflake') {
      const j = parse(outs[0], file), rows = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null;
      if (!rows) throw new Error(`${file} printed no list of rows`);
      return rows.map(snowRow);
    }
    if (source === 'newrelic') return outs.flatMap(o => spansIn(parse(o, file), file).filter(s => s && typeof s === 'object').map(s => flat(s)));
    throw new Error(`unknown calibration source: ${String(source).slice(0, 40)}`);
  }
  // How many rows/spans a pull holds.
  const count = (source, data) => (source === 'appinsights' ? data.requests.length + data.dependencies.length : data.length);
  // Limits reached, and that New Relic is a sample: sentences for the result line and the calibration notes.
  function notes(source, stdouts, cfg = {}) {
    const outs = Array.isArray(stdouts) ? stdouts : [stdouts], out = [];
    if (source === 'appinsights') {
      const d = read(source, outs);
      for (const [n, t] of [['requests', d.requests], ['dependencies', d.dependencies]]) if (t.length === LIMITS.appinsightsRows) out.push(`${n} truncated at ${LIMITS.appinsightsRows.toLocaleString('en-US')} rows: lower days`);
    } else if (source === 'snowflake') {
      if (read(source, outs).length === LIMITS.snowflakeRows) out.push(`truncated at ${LIMITS.snowflakeRows.toLocaleString('en-US')} rows: lower days`);
    } else if (source === 'newrelic') {
      const full = outs.filter(o => spansIn(parse(o, 'newrelic'), 'newrelic').length === LIMITS.newrelicRows).length;
      out.push(`a sample, not every span: ${outs.length} window${outs.length === 1 ? '' : 's'} of ${cfg.windowMinutes || 10} minutes at ${String(cfg.atHourUtc === undefined ? 12 : cfg.atHourUtc).padStart(2, '0')}:00 UTC, one per day`);
      if (full) out.push(`${full} window${full === 1 ? '' : 's'} full at ${LIMITS.newrelicRows.toLocaleString('en-US')} rows: lower windowMinutes`);
    }
    return out;
  }

  const m = { EXE, LIMITS, validate, plan, summary, timeoutOf, read, count, notes };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
