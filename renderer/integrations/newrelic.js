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

module.exports = { id: 'newrelic', label: 'New Relic', exe: 'newrelic', keys: KEYS, limits: LIMITS, timeout: 5 * 60000, validate, query, read, count, notes };
