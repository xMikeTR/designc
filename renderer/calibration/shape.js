/* designc calibration: shape. What a calibration file is, whether one is valid, and how the layers Play reads are merged.
   Play reads model -> calibration file(s) -> sandbox; the engine stays unaware of calibration. Pure, no DOM, no I/O.
   Dual-load: <script src="calibration/shape.js"> in the renderer, require('../renderer/calibration/shape.js') from tests and scripts.

   One file per source, version 1:
     { version: 1,
       source: { kind, file, from, to },                    // kind e.g. 'snowflake'; from/to ISO dates (YYYY-MM-DD)
       elements: { <elementKey>: { <param>: { value, unit, stat, p50?, p95?, n, normalisedTo? } } },
       relationships: { "<A> -> <B>": { <metric>: { value, n } } },
       evidence?: { <elementKey>: { <metric>: { value, unit, n } } },   // optional: measurements that are not params (e.g. the share of 429s at a gateway)
       unmapped: [ string ] }
   `evidence` is shown to the person and never merged into params (an APIM gateway's throttled share is evidence, its rate limit is a setting).
   elementKey is the element id, the same key the Play sandbox override map uses (renderer/runtime/engine.js build: `overrides[e.id]`), that is
   the Structurizr identifier (`wh` in `wh = container ...`), not the display name. Relationship keys are "<elementKey> -> <elementKey>".
   `kinds` everywhere is a RuntimeKinds table (RuntimeKinds.fromMetamodel(...)); `elements` is [{key, kind}].
   The engine is a mean-value model: `value` is the mean, except where `stat` says otherwise (the job's p10/p90); p50/p95 are evidence only. */
const CalibrationShape = (() => {
  const VERSION = 1;
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s.slice(0, 10)));
  const finite = x => typeof x === 'number' && Number.isFinite(x);

  // Checks a parsed calibration file. With `elements` ([{key, kind}]) an unknown element key is an error and each param is checked against
  // that element's kind; without it a param must exist on at least one kind with the same unit.
  function validate(file, kinds, elements) {
    const errors = [], bad = m => errors.push(m);
    if (!isObj(file)) return { ok: false, errors: ['the calibration file is not an object'] };
    if (file.version !== VERSION) bad(`version must be ${VERSION}, got ${JSON.stringify(file.version)}`);
    const s = file.source;
    if (!isObj(s)) bad('source is missing');
    else {
      if (typeof s.kind !== 'string' || !s.kind) bad('source.kind is missing');
      if (typeof s.file !== 'string' || !s.file) bad('source.file is missing');
      if (!isDate(s.from)) bad('source.from must be an ISO date');
      if (!isDate(s.to)) bad('source.to must be an ISO date');
    }
    const byKey = elements ? new Map(elements.map(e => [e.key, e])) : null;
    if (!isObj(file.elements)) bad('elements must be an object');
    else for (const [key, params] of Object.entries(file.elements)) {
      const el = byKey && byKey.get(key);
      if (byKey && !el) { bad(`element "${key}" is not in the design`); continue; }
      if (!isObj(params)) { bad(`element "${key}": params must be an object`); continue; }
      for (const [p, v] of Object.entries(params)) {
        const where = `element "${key}" param "${p}"`;
        const candidates = el ? [el.kind] : kinds.names.filter(k => kinds.def(k).params[p]);
        const defs = candidates.filter(k => kinds.has(k) && kinds.def(k).params[p]).map(k => kinds.def(k).params[p]);
        if (!defs.length) { bad(el ? `${where}: kind "${el.kind}" has no such param` : `${where}: no kind has such a param`); continue; }
        if (!isObj(v)) { bad(`${where}: expected {value, unit, stat, n}`); continue; }
        if (!finite(v.value)) bad(`${where}: value must be a finite number`);
        if (!defs.some(q => q.unit === v.unit)) bad(`${where}: unit "${v.unit}" does not match the metamodel (${[...new Set(defs.map(q => `"${q.unit}"`))].join(' or ')})`);
        if (typeof v.stat !== 'string' || !v.stat) bad(`${where}: stat is missing`);
        if (!finite(v.n) || v.n < 0) bad(`${where}: n must be a count`);
      }
    }
    if (file.relationships != null) {
      if (!isObj(file.relationships)) bad('relationships must be an object');
      else for (const [key, metrics] of Object.entries(file.relationships)) {
        if (!/^.+ -> .+$/.test(key)) bad(`relationship "${key}" must read "<A> -> <B>"`);
        else if (byKey) for (const end of key.split(' -> ')) if (!byKey.has(end)) bad(`relationship "${key}": element "${end}" is not in the design`);
        for (const [mn, m] of Object.entries(isObj(metrics) ? metrics : {})) if (!isObj(m) || !finite(m.value) || !finite(m.n)) bad(`relationship "${key}" metric "${mn}": expected {value, n}`);
      }
    }
    if (file.evidence != null) {
      if (!isObj(file.evidence)) bad('evidence must be an object');
      else for (const [key, metrics] of Object.entries(file.evidence)) {
        if (byKey && !byKey.has(key)) { bad(`evidence "${key}": element is not in the design`); continue; }
        if (!isObj(metrics)) { bad(`evidence "${key}": expected {<metric>: {value, unit, n}}`); continue; }
        for (const [mn, m] of Object.entries(metrics)) if (!isObj(m) || !finite(m.value) || !finite(m.n) || m.n < 0 || typeof m.unit !== 'string') bad(`evidence "${key}" metric "${mn}": expected {value, unit, n}`);
      }
    }
    if (!Array.isArray(file.unmapped) || file.unmapped.some(u => typeof u !== 'string')) bad('unmapped must be a list of strings');
    return { ok: errors.length === 0, errors };
  }

  const days = src => (src && isDate(src.from) && isDate(src.to) ? Math.round((Date.parse(src.to.slice(0, 10)) - Date.parse(src.from.slice(0, 10))) / 86400000) + 1 : undefined);

  // The parameters each element ends up with, and where each came from.
  //   modelParams  {elementKey: {param: value}}   what the design says (the engine's `from: 'model'` values)
  //   calibrations [file]                          validated calibration files, in order: the last one that has a param wins
  //   sandbox      {elementKey: {param: value}}   what the person set in the Play sandbox
  //   ctx          {kinds, elements: [{key, kind}]} every element gets every param of its kind (default when no layer sets it)
  // Layers: default < model < calibration < sandbox. A value outside the param's min/max is clamped and the provenance says `clamped: true`.
  // params: {elementKey: {param: value}}; provenance: {elementKey: {param: {layer, source?, n?, days?, clamped?}}}.
  function merge(modelParams, calibrations, sandbox, ctx) {
    const { kinds, elements } = ctx, params = {}, provenance = {};
    for (const el of elements) {
      if (!kinds.has(el.kind)) continue;
      params[el.key] = {}; provenance[el.key] = {};
      for (const [p, q] of Object.entries(kinds.def(el.kind).params)) {
        let value = q.def, prov = { layer: 'default' };
        const set = (v, layer, extra) => { if (finite(+v) && v !== null && v !== '') { value = +v; prov = { layer, ...extra }; } };
        set(modelParams && modelParams[el.key] && modelParams[el.key][p], 'model');
        for (const c of calibrations || []) {
          const e = c.elements && c.elements[el.key] && c.elements[el.key][p];
          if (e && finite(e.value)) set(e.value, 'calibration', { source: { ...c.source }, n: e.n, days: days(c.source) });
        }
        set(sandbox && sandbox[el.key] && sandbox[el.key][p], 'sandbox');
        const clamped = Math.min(q.max, Math.max(q.min, value));
        if (clamped !== value) { value = clamped; prov.clamped = true; }
        params[el.key][p] = value; provenance[el.key][p] = prov;
      }
    }
    return { params, provenance };
  }

  // The short line Play shows for where a value came from.
  function describe(entry) {
    if (!entry || entry.layer === 'default') return 'default';
    const clamp = entry.clamped ? ', clamped to the allowed range' : '';
    if (entry.layer === 'model') return `from the model${clamp}`;
    if (entry.layer === 'sandbox') return `set in the sandbox${clamp}`;
    const d = entry.days;
    return `measured from ${entry.source ? entry.source.kind : 'telemetry'}${d ? ` over ${d} ${d === 1 ? 'day' : 'days'}` : ''}${entry.n != null ? ` (n=${entry.n})` : ''}${clamp}`;
  }

  // Only a param with a `model: {prop, map}` binding can be kept into a d.* property; the rest stay in the calibration file.
  const promotable = (kinds, kind, param) => !!(kinds.has(kind) && kinds.def(kind).params[param] && kinds.def(kind).params[param].model);

  // How old the newest data is: {to, age} (ISO date, whole days before `now`, a Date) for the newest source.to across `files`; null when none has a valid to or the age is under `days`.
  const STALE_DAYS = 14;
  function staleness(files, now, days = STALE_DAYS) {
    const tos = (files || []).map(f => f && f.source && f.source.to).filter(isDate).map(t => t.slice(0, 10)).sort();
    if (!tos.length) return null;
    const to = tos[tos.length - 1], age = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.parse(to)) / 86400000);
    return age < days ? null : { to, age };
  }

  const m = { VERSION, STALE_DAYS, validate, merge, describe, promotable, staleness };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
