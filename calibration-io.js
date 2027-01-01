// designc desktop: calibration I/O. Main process, no Electron, no network. The thin wrapper around the pure core in renderer/calibration/
// (same shape as telemetry.js): config from designc.json `calibration.<source>`, a sampleFile INSIDE the open folder, files written atomically.
//
//   designc.json: { "calibration": { "snowflake": { "sampleFile": "telemetry/snowflake-query-history-sample.json" } } }
//   On disk: play/calibration/<source>.json, one calibration file (renderer/calibration/shape.js, version 1) per source. Adding App Insights
//   later is a second file in the same folder; `load` returns an ARRAY of files, so the renderer's layering needs no change.
const fs = require('fs');
const path = require('path');
const { confine, writeAtomic } = require('./paths');
const Guard = require('./read-guard');
const MM = require('./renderer/metamodel.js');
const RK = require('./renderer/runtime/kinds.js');
const Shape = require('./renderer/calibration/shape.js');
const Snow = require('./renderer/calibration/snowflake.js');

const DIR = 'play/calibration';
const SOURCES = { snowflake: { calibrate: Snow.calibrate } };   // a live fetch would plug in beside the file read in rowsOf (keys from env, behind the settings gate)
const MAX_BYTES = 20 * 1024 * 1024, MAX_ELEMENTS = 2000;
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

// {rows} or a bare array, from a file inside the open folder (confined, secret files refused, size capped).
function rowsOf(root, sampleFile) {
  if (typeof sampleFile !== 'string' || !sampleFile.trim()) throw new Error('designc.json calibration.snowflake needs a sampleFile');
  let abs; try { abs = Guard.readable([root], confine(root, sampleFile)); } catch (e) { throw new Error(/outside/.test(e.message) ? 'sampleFile must be inside the registry' : e.message, { cause: e }); }
  if (fs.statSync(abs).size > MAX_BYTES) throw new Error('sampleFile is larger than 20 MB');
  let j; try { j = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { throw new Error(`Couldn't read ${sampleFile}: ${e.message}`, { cause: e }); }
  const rows = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null;
  if (!rows) throw new Error(`${sampleFile} must be a JSON array of rows or {"rows": [...]}`);
  return rows;
}

// elements: [{key, kind, props}] as Play sees the design. Returns {file, path} or {error, errors?}; writes play/calibration/<source>.json only when the file is valid.
async function refresh(root, settings, source, elements) {
  try {
    if (!isSource(source)) return { error: `unknown calibration source: ${String(source).slice(0, 40)}` };
    const cfg = settings && settings.calibration && settings.calibration[source];
    if (!cfg || typeof cfg !== 'object') return { error: `designc.json has no calibration.${source}. Add {"sampleFile": "<a file inside the folder>"}.` };
    if (!Array.isArray(elements) || elements.length > MAX_ELEMENTS) return { error: 'no elements to calibrate' };
    const els = elements.map(e => ({ key: String(e && e.key), kind: String(e && e.kind), props: e && typeof e.props === 'object' && e.props ? Object.fromEntries(Object.entries(e.props).filter(([k, v]) => /^d\.telemetry\./.test(k) && typeof v === 'string')) : {} }));
    const rows = rowsOf(root, cfg.sampleFile), kinds = RK.fromMetamodel(MM.load());
    const file = SOURCES[source].calibrate(rows, els, kinds, { file: path.basename(cfg.sampleFile) });
    const v = Shape.validate(file, kinds, els);
    if (!v.ok) return { error: 'The calibration did not validate, so nothing was written.', errors: v.errors };
    const abs = confine(root, fileRel(source));
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await writeAtomic(abs, JSON.stringify(file, null, 2) + '\n');
    return { file, path: fileRel(source) };
  } catch (e) { return { error: e.message }; }
}

module.exports = { DIR, fileRel, configured, load, rowsOf, refresh };
