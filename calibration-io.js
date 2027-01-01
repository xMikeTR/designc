// designc desktop: calibration I/O. Main process, no Electron, no network. The thin wrapper around the pure core in renderer/calibration/
// (same shape as telemetry.js): config from designc.json `calibration.<source>`, a sampleFile INSIDE the open folder, files written atomically.
//
//   designc.json: { "calibration": { "snowflake": { "sampleFile": "telemetry/snowflake-query-history-sample.json" } } }
//   On disk: play/calibration/<source>.json, one calibration file (renderer/calibration/shape.js, version 1) per source. App Insights is a second file in the same folder; `load` returns an ARRAY of files, so the renderer's layering needs no change.
const fs = require('fs');
const path = require('path');
const { confine, writeAtomic } = require('./paths');
const Guard = require('./read-guard');
const MM = require('./renderer/metamodel.js');
const RK = require('./renderer/runtime/kinds.js');
const Shape = require('./renderer/calibration/shape.js');
const Snow = require('./renderer/calibration/snowflake.js');
const AppI = require('./renderer/calibration/appinsights.js');
const NR = require('./renderer/calibration/newrelic.js');

const DIR = 'play/calibration';
// Each source says how to read its parsed sample and how to calibrate it. A live fetch would plug in beside the file read in sampleOf (keys from env, behind the settings gate).
const SOURCES = {
  snowflake: { calibrate: Snow.calibrate, read: (j, f) => { const r = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null; if (!r) throw new Error(`${f} must be a JSON array of rows or {"rows": [...]}`); return r; } },
  appinsights: { calibrate: AppI.calibrate, read: (j, f) => { if (!j || typeof j !== 'object' || Array.isArray(j) || !['requests', 'dependencies', 'gatewayLogs'].some(t => Array.isArray(j[t]))) throw new Error(`${f} must be a JSON object with requests, dependencies and/or gatewayLogs arrays`); return j; } },
  newrelic: { calibrate: NR.calibrate, read: (j, f) => { if (!NR.spansOf(j)) throw new Error(`${f} must be a JSON array of spans, {"spans": [...]} or {"results": [{"events": [...]}]} (an NRQL export of Span events)`); return j; } },
};
const MAX_BYTES = 20 * 1024 * 1024, MAX_ELEMENTS = 2000, MAX_RELATIONS = 10000;
const fileRel = source => `${DIR}/${source}.json`;
const isSource = s => typeof s === 'string' && Object.prototype.hasOwnProperty.call(SOURCES, s);

// The sources designc.json has a calibration block for.
function configured(settings) {
  const c = settings && settings.calibration;
  return c && typeof c === 'object' ? Object.keys(c).filter(k => isSource(k) && c[k] && typeof c[k] === 'object') : [];
}

// Every calibration file on disk, parsed: {files: [{name, file}], bad: [{name, error}], sources}. The renderer validates each against the model.
function load(root, settings) {
  const out = { files: [], bad: [], sources: configured(settings) };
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

// elements: [{key, kind, props}] as Play sees the design; relations: [{from, to}] element ids (App Insights needs them to place a call). Returns {file, path} or {error, errors?}; writes play/calibration/<source>.json only when the file is valid.
async function refresh(root, settings, source, elements, relations) {
  try {
    if (!isSource(source)) return { error: `unknown calibration source: ${String(source).slice(0, 40)}` };
    const cfg = settings && settings.calibration && settings.calibration[source];
    if (!cfg || typeof cfg !== 'object') return { error: `designc.json has no calibration.${source}. Add {"sampleFile": "<a file inside the folder>"}.` };
    if (!Array.isArray(elements) || elements.length > MAX_ELEMENTS) return { error: 'no elements to calibrate' };
    const els = elements.map(e => ({ key: String(e && e.key), kind: String(e && e.kind), props: e && typeof e.props === 'object' && e.props ? Object.fromEntries(Object.entries(e.props).filter(([k, v]) => /^d\.telemetry\./.test(k) && typeof v === 'string')) : {} }));
    const rels = (Array.isArray(relations) ? relations.slice(0, MAX_RELATIONS) : []).filter(r => r && typeof r.from === 'string' && typeof r.to === 'string').map(r => ({ from: r.from, to: r.to }));
    const rows = sampleOf(root, source, cfg.sampleFile), kinds = RK.fromMetamodel(MM.load());
    const file = SOURCES[source].calibrate(rows, els, kinds, { file: path.basename(cfg.sampleFile), relations: rels });
    const v = Shape.validate(file, kinds, els);
    if (!v.ok) return { error: 'The calibration did not validate, so nothing was written.', errors: v.errors };
    const abs = confine(root, fileRel(source));
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await writeAtomic(abs, JSON.stringify(file, null, 2) + '\n');
    return { file, path: fileRel(source) };
  } catch (e) { return { error: e.message }; }
}

module.exports = { DIR, fileRel, configured, load, sampleOf, refresh };
