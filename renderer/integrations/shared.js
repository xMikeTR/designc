/* designc integrations: helpers the per-system files share. Pure: no process, no disk, no network. Node only (main process). */
const NAME = /^[A-Za-z0-9._:][A-Za-z0-9._:-]{0,127}$/;   // never a leading -, so a value cannot be read as an option by the CLI
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SQL_NAME = /^[A-Za-z0-9_$]{1,255}$/;   // warehouse names that go into the WHERE list

const int = (v, lo, hi) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) || (typeof v === 'string' && /^\d{1,4}$/.test(v) && +v >= lo && +v <= hi);
const nameOk = v => typeof v === 'string' && NAME.test(v);

// The start of every validate: the object check, the allowed keys and `days`. {cfg, at, need} to go on with, or {error}.
// need(k, label) copies a name-pattern value into cfg or throws the error text (the caller catches it).
function begin(source, keys, raw) {
  const at = k => `designc.json calibration.${source}.live.${k}`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: `designc.json calibration.${source}.live must be an object` };
  for (const k of Object.keys(raw)) if (!keys.includes(k)) return { error: `${at(k)} is not a setting (allowed: ${keys.join(', ')})` };
  const cfg = { days: 28 };
  if (raw.days !== undefined) { if (!int(raw.days, 1, 90)) return { error: `${at('days')} must be a whole number from 1 to 90` }; cfg.days = +raw.days; }
  const need = (k, label) => { if (!nameOk(raw[k] === undefined ? undefined : String(raw[k]))) throw new Error(`${at(k)} must be ${label} (letters, digits and . _ : - only, not starting with -, up to 128)`); cfg[k] = String(raw[k]); };
  return { cfg, at, need };
}

// A command line as a person reads it: arguments with spaces or quotes are double-quoted. Display only; execution uses the argv array.
const show = (file, args) => [file, ...args.map(a => (/^[A-Za-z0-9._:/=,@%+-]+$/.test(a) ? a : JSON.stringify(a)))].join(' ');
const cmd = (file, args) => ({ file, args, display: show(file, args) });
const list = xs => xs.map(x => `'${x}'`).join(', ');
// mapped names that all match the pattern, de-duplicated and sorted; one bad name drops the narrowing (more data, never a free-text query)
const good = (xs, re) => { const a = [...new Set((Array.isArray(xs) ? xs : []).map(x => String(x).trim()))].filter(Boolean).sort(); return a.every(x => re.test(x)) ? a : []; };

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
const asList = stdouts => (Array.isArray(stdouts) ? stdouts : [stdouts]);

module.exports = { NAME, GUID, SQL_NAME, int, nameOk, begin, show, cmd, list, good, parse, isNum, spanMs, coerce, asList };
