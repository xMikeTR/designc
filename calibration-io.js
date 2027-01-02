// designc desktop: calibration I/O. Main process, no Electron, no network. The thin wrapper around the pure core in renderer/calibration/
// (same shape as telemetry.js): config from designc.json `calibration.<source>`, a sampleFile INSIDE the open folder, files written atomically.
//
//   designc.json: { "calibration": { "snowflake": { "sampleFile": "telemetry/snowflake-query-history-sample.json" } } }
//   On disk: play/calibration/<source>.json, one calibration file (renderer/calibration/shape.js, version 1) per source. App Insights is a second file in the same folder; `load` returns an ARRAY of files, so the renderer's layering needs no change.
const fs = require('fs');
const path = require('path');
const { confine, writeAtomic } = require('./paths');
const Guard = require('./read-guard');
const Map_ = require('./renderer/calibration/mapping.js');
const MM = require('./renderer/metamodel.js');
const RK = require('./renderer/runtime/kinds.js');
const Shape = require('./renderer/calibration/shape.js');
const Snow = require('./renderer/calibration/snowflake.js');
const AppI = require('./renderer/calibration/appinsights.js');
const NR = require('./renderer/calibration/newrelic.js');
const Live = require('./renderer/integrations/index.js');

const DIR = 'play/calibration';
// Each source says how to read its parsed sample and how to calibrate it. A live pull (pull, below) only writes telemetry/<source>-live.json; this table then reads it like any export.
const SOURCES = {
  snowflake: { calibrate: Snow.calibrate, names: Snow.names, read: (j, f) => { const r = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null; if (!r) throw new Error(`${f} must be a JSON array of rows or {"rows": [...]}`); return r; } },
  appinsights: { calibrate: AppI.calibrate, names: AppI.names, read: (j, f) => { if (!j || typeof j !== 'object' || Array.isArray(j) || !['requests', 'dependencies', 'gatewayLogs'].some(t => Array.isArray(j[t]))) throw new Error(`${f} must be a JSON object with requests, dependencies and/or gatewayLogs arrays`); return j; } },
  newrelic: { calibrate: NR.calibrate, names: NR.names, read: (j, f) => { if (!NR.spansOf(j)) throw new Error(`${f} must be a JSON array of spans, {"spans": [...]} or {"results": [{"events": [...]}]} (an NRQL export of Span events)`); return j; } },
};
const MAX_BYTES = 20 * 1024 * 1024, MAX_ELEMENTS = 2000, MAX_RELATIONS = 10000;
const fileRel = source => `${DIR}/${source}.json`;
const isSource = s => typeof s === 'string' && Object.prototype.hasOwnProperty.call(SOURCES, s);

// The sources designc.json has a calibration block for.
function configured(settings) {
  const c = settings && settings.calibration;
  return c && typeof c === 'object' ? Object.keys(c).filter(k => isSource(k) && c[k] && typeof c[k] === 'object') : [];
}

// The sources with a `live` block (the UI says "Pull live" for them).
const liveOf = settings => configured(settings).filter(k => settings.calibration[k].live !== undefined);

// ---- detection: exports dropped in telemetry/ are recognised by shape, so designc.json needs no calibration block ----
const TELEMETRY = 'telemetry';
const snowRows = j => (Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null);
const isSnowflake = j => { const r = snowRows(j); return !!r && r.some(x => x && typeof x === 'object' && (x.QUERY_ID != null || x.WAREHOUSE_NAME != null)); };
const isAppInsights = j => !!j && typeof j === 'object' && !Array.isArray(j) && ['requests', 'dependencies', 'gatewayLogs'].some(t => Array.isArray(j[t]));
// A span export: NR.spansOf accepts it, it is not Snowflake-shaped, and it has at least one span with an attribute New Relic spans carry (so [] or [{"a":1}] is not "New Relic").
const SPAN_KEYS = ['service.name', 'appName', 'entity.name', 'trace.id', 'traceId', 'span.kind', 'parent.id', 'parentId', 'duration.ms'];
const isNewRelic = j => { const sp = NR.spansOf(j); return !!sp && !isSnowflake(j) && sp.some(x => x && typeof x === 'object' && SPAN_KEYS.some(k => x[k] !== undefined)); };
const SNIFF = [['snowflake', isSnowflake], ['appinsights', isAppInsights], ['newrelic', isNewRelic]];

// The exports in <root>/telemetry/*.json: {found: {source: {file, mtime}}, notes: [string]}. Each file is confined to the folder, secret files refused, 20 MB cap;
// one that cannot be read, or is not a known export, is skipped with a note. Two of one source: the most recently modified wins.
function detect(root) {
  const out = { found: {}, notes: [] };
  let names; try { names = fs.readdirSync(confine(root, TELEMETRY)).filter(n => /\.json$/i.test(n)).sort(); } catch { return out; }
  for (const n of names) {
    const rel = `${TELEMETRY}/${n}`;
    let abs, st, j;
    try {
      abs = Guard.readable([root], confine(root, rel)); st = fs.statSync(abs);
      if (!st.isFile()) continue;
      if (st.size > MAX_BYTES) { out.notes.push(`${rel}: skipped, larger than 20 MB`); continue; }
      j = JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch (e) { out.notes.push(`${rel}: skipped, ${/outside/.test(e.message) ? 'outside the folder' : e.message}`); continue; }
    const hit = SNIFF.find(([, is]) => is(j));
    if (!hit) { out.notes.push(`${rel}: not a Snowflake, App Insights or New Relic export`); continue; }
    const src = hit[0], prev = out.found[src];
    if (!prev) { out.found[src] = { file: rel, mtime: st.mtimeMs }; continue; }
    if (st.mtimeMs > prev.mtime || (st.mtimeMs === prev.mtime && rel > prev.file)) { out.notes.push(`${src}: using ${rel} (newer); ignoring ${prev.file}`); out.found[src] = { file: rel, mtime: st.mtimeMs }; }
    else out.notes.push(`${src}: using ${prev.file} (newer); ignoring ${rel}`);
  }
  return out;
}
// The sample file of a source: designc.json wins, else the detected export, else null.
const sampleFileOf = (settings, source, det) => {
  const cfg = settings && settings.calibration && settings.calibration[source];
  if (cfg && typeof cfg === 'object' && cfg.sampleFile !== undefined) return cfg.sampleFile;   // explicit, even when blank or wrong: sampleOf says what is wrong with it
  return det.found[source] ? det.found[source].file : null;
};

// Every calibration file on disk, parsed: {files: [{name, file}], bad: [{name, error}], sources, notes}. `sources` is what designc.json configures plus what telemetry/ holds;
// `notes` are the detection notes. The renderer validates each file against the model.
function load(root, settings) {
  const det = detect(root), cfg = configured(settings);
  const out = { files: [], bad: [], sources: [...new Set([...cfg, ...Object.keys(det.found)])], notes: det.notes, live: liveOf(settings) };
  const dir = confine(root, DIR);
  let names; try { names = fs.readdirSync(dir).filter(n => /^[a-z0-9_-]+\.json$/i.test(n)).sort(); } catch { return out; }
  for (const name of names) {
    try {
      const abs = Guard.readable([root], confine(root, `${DIR}/${name}`));
      if (fs.statSync(abs).size > MAX_BYTES) throw new Error('the file is larger than 20 MB');
      out.files.push({ name, file: JSON.parse(fs.readFileSync(abs, 'utf8')) });
    } catch (e) { out.bad.push({ name, error: e.message }); }
  }
  return out;
}

// The parsed sample of a source, from a file inside the open folder (confined, secret files refused, size capped).
function sampleOf(root, source, sampleFile) {
  if (typeof sampleFile !== 'string' || !sampleFile.trim()) throw new Error(`designc.json calibration.${source} needs a sampleFile`);
  let abs; try { abs = Guard.readable([root], confine(root, sampleFile)); } catch (e) { throw new Error(/outside/.test(e.message) ? 'sampleFile must be inside the registry' : e.message, { cause: e }); }
  if (fs.statSync(abs).size > MAX_BYTES) throw new Error('sampleFile is larger than 20 MB');
  let j; try { j = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { throw new Error(`Couldn't read ${sampleFile}: ${e.message}`, { cause: e }); }
  return SOURCES[source].read(j, sampleFile);
}

const oneLine = t => String(t || '').split(/\r?\n/).map(x => x.trim()).find(Boolean) || '';
const liveRel = source => `${TELEMETRY}/${source}-live.json`;

// A live pull: the user's own signed-in CLI runs a FIXED read-only query (renderer/integrations/), and its output is converted to the export
// shape and written to telemetry/<source>-live.json, which the normal pipeline then reads. opts: {run(file, args, {timeout}) -> Promise<{stdout}>, rejecting
// with {code: 'ENOENT'} or {stderr, code}; approve(display) -> Promise<null | refusal text>}. Nothing is run when the config is invalid or approve refuses.
// Returns {error, blocked?} | {fallback: message} (the program is not installed) | {sampleFile, info: {days, n, notes}}.
async function pull(root, settings, source, els, opts) {
  const c = settings && settings.calibration && settings.calibration[source], raw = c && typeof c === 'object' ? c.live : undefined;
  if (raw === undefined) return { error: `designc.json calibration.${source}.live is not set` };
  const v = Live.validate(source, raw); if (!v.ok) return { error: v.error };
  if (typeof opts.run !== 'function') return { error: 'live pull is not available here' };
  const claims = prop => els.map(e => e.props[prop]).filter(Boolean);
  const plan = Live.plan(source, v.cfg, { warehouses: claims('d.telemetry.warehouse'), services: claims('d.telemetry.service') });
  if (typeof opts.approve === 'function') { const blocked = await opts.approve(Live.summary(plan)); if (blocked) return { error: blocked, blocked: true }; }
  const outs = [];
  for (const cmd of plan) {
    try { outs.push((await opts.run(cmd.file, cmd.args, { timeout: Live.timeoutOf(cmd.file) })).stdout); }
    catch (e) {
      if (e && e.code === 'ENOENT') return { fallback: `${cmd.file} is not installed; using ${TELEMETRY}/ files` };
      return { error: `${cmd.file}: ${(Live.hint(source, e && e.stderr) || oneLine(e && e.stderr) || oneLine(e && e.message) || 'failed').slice(0, 300)}` };
    }
  }
  let data, notes;
  try { data = Live.read(source, outs); notes = Live.notes(source, outs, v.cfg); } catch (e) { return { error: e.message }; }
  const text = JSON.stringify(data);
  if (text.length > MAX_BYTES) return { error: `the pull is ${Math.round(text.length / 1048576)} MB, over the 20 MB limit: lower days` };
  const abs = confine(root, liveRel(source));
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await writeAtomic(abs, text + '\n');
  return { sampleFile: liveRel(source), info: { days: v.cfg.days, n: Live.count(source, data), notes } };
}

// elements: [{key, kind, props}] as Play sees the design; relations: [{from, to}] element ids (App Insights needs them to place a call). Returns {file, path} or {error, errors?}; writes play/calibration/<source>.json only when the file is valid.
// opts.live (the user pressed "Pull live"): pull first (see pull); when the CLI is missing the files are used and the result says so in `note`.
async function refresh(root, settings, source, elements, relations, opts = {}) {
  try {
    if (!isSource(source)) return { error: `unknown calibration source: ${String(source).slice(0, 40)}` };
    const mkEls = () => (Array.isArray(elements) ? elements : []).map(e => ({ key: String(e && e.key), kind: String(e && e.kind), name: String((e && e.name) || ''), props: e && typeof e.props === 'object' && e.props ? Object.fromEntries(Object.entries(e.props).filter(([k, v]) => /^d\.telemetry\./.test(k) && typeof v === 'string')) : {} }));
    let sampleFile, live = null, note = null;
    if (opts.live === true) {
      if (!Array.isArray(elements) || elements.length > MAX_ELEMENTS) return { error: 'no elements to calibrate' };
      const r = await pull(root, settings, source, mkEls(), opts);
      if (r.error) return { error: r.error, ...(r.blocked ? { blocked: true } : {}) };
      if (r.fallback) { note = r.fallback; sampleFile = sampleFileOf(settings, source, detect(root)); if (!sampleFile) return { error: `${r.fallback.replace(/; using .*/, '')} and there is no ${source} export in ${TELEMETRY}/` }; }
      else { sampleFile = r.sampleFile; live = r.info; }
    } else sampleFile = sampleFileOf(settings, source, detect(root));
    if (!sampleFile) return { error: `No ${source} export: put one in telemetry/ or set designc.json calibration.${source}.sampleFile` };
    if (!Array.isArray(elements) || elements.length > MAX_ELEMENTS) return { error: 'no elements to calibrate' };
    const els = mkEls();
    const rels = (Array.isArray(relations) ? relations.slice(0, MAX_RELATIONS) : []).filter(r => r && typeof r.from === 'string' && typeof r.to === 'string').map(r => ({ from: r.from, to: r.to }));
    const rows = sampleOf(root, source, sampleFile), kinds = RK.fromMetamodel(MM.load());
    const file = SOURCES[source].calibrate(rows, els, kinds, { file: path.basename(sampleFile), relations: rels });
    if (live && live.notes.length) file.source.notes = live.notes;
    const v = Shape.validate(file, kinds, els);
    if (!v.ok) return { error: 'The calibration did not validate, so nothing was written.', errors: v.errors };
    const abs = confine(root, fileRel(source));
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await writeAtomic(abs, JSON.stringify(file, null, 2) + '\n');
    return { file, path: fileRel(source), suggest: Map_.suggest(SOURCES[source].names(rows), els), ...(live ? { live } : {}), ...(note ? { note } : {}) };
  } catch (e) { return { error: e.message }; }
}

module.exports = { DIR, fileRel, configured, detect, load, sampleOf, refresh, liveOf };
