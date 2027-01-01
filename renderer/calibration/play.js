/* designc calibration: play. How Play turns calibration files into the runtime's `overrides`, and what Keep this says for a measured value.
   The engine stays calibration-unaware: it already takes `overrides` ({elementKey: {param: value}}), so the calibration layer is handed to it
   through that one door, and only for params where the calibration is the winning layer. Pure, no DOM, no I/O.
   Dual-load: <script src="calibration/play.js"> after shape.js, require('../renderer/calibration/play.js') from tests and scripts.

   Layers: default < model < calibration < sandbox. In Play the sandbox is the edited model, so a param whose model value now differs from what
   it was when Play started is a sandbox value, and it wins over a measurement. `graph0` is the graph of a runtime loaded WITHOUT overrides. */
const CalibrationPlay = (() => {
  const node = typeof module === 'object' && module.exports;
  const Shape = node ? require('./shape.js') : CalibrationShape;

  // {id: {param: value}} for every param the model itself sets (the engine's from === 'model').
  const modelParams = graph0 => Object.fromEntries(graph0.nodes.map(n => [n.id, Object.fromEntries(Object.entries(n.params).filter(([, q]) => q.from === 'model').map(([k, q]) => [k, q.value]))]));
  // [{key, kind, name, props}]: the design as calibration sees it (Play's inferred kind, the element's properties).
  const elementsOf = (graph0, model) => graph0.nodes.map(n => { const e = model.elements.get(n.id); return { key: n.id, kind: n.kind, name: e ? e.name : n.name, props: e ? { ...e.props } : {} }; });

  // [{from, to}]: the model's relationships by element id (live traffic edges), which the App Insights adapter needs to place a call.
  const relationsOf = graph0 => { const seen = new Set(); return graph0.edges.filter(e => { const k = `${e.src}>${e.dst}`; return seen.has(k) ? false : seen.add(k); }).map(e => ({ from: e.src, to: e.dst })); };

  // The measured relationships and evidence as lines for the run bar, plus the d.calls check: a relationship modelled as one call per request
  // (d.calls once, the default) that measures 1.5 or more calls per request is probably per-item. `edges` is graph0.edges ({src, dst, calls}).
  const PER_ITEM_AT = 1.5;
  const fmtN = x => String(Math.round(x * 10) / 10);
  function callsNote(key, cpr, edges) {
    const [a, b] = key.split(' -> ');
    if (!(cpr && cpr.value >= PER_ITEM_AT)) return null;
    const es = (edges || []).filter(e => e.src === a && e.dst === b);
    return es.length && es.some(e => e.calls !== 'per-item') ? `${key}: measured ${fmtN(cpr.value)} calls per request but d.calls is once; per-item?` : null;
  }
  function notesOf(valid, edges) {
    const out = [];
    for (const f of valid) {
      for (const t of (f.source && f.source.notes) || []) out.push({ text: `${f.source.kind} pull: ${t}`, warn: /truncated|full/.test(t) });
      for (const [key, ms] of Object.entries(f.relationships || {})) {
        const c = ms.callsPerRequest; if (!c) continue;
        out.push({ text: `${key}: ${fmtN(c.value)} calls per request (n=${c.n})` });
        const w = callsNote(key, c, edges); if (w) out.push({ text: w, warn: true });
      }
      for (const [key, ms] of Object.entries(f.evidence || {})) for (const [mn, e] of Object.entries(ms)) out.push({ text: `${key}: ${fmtN(e.value)}${e.unit === '%' ? '%' : ' ' + e.unit} ${mn === 'throttled' ? 'throttled (429)' : mn} (n=${e.n})` });
    }
    return out;
  }

  // files: [{name, file}] as main returned them. Returns {overrides, provenance, valid: [file], bad: [{name, errors}], unmapped: [{name, text}], notes: [{name, text, warn?}], sources: [{name, kind, from, to}]}.
  function resolve({ graph0, model, kinds, files, start }) {
    const elements = elementsOf(graph0, model), now = modelParams(graph0), valid = [], bad = [], unmapped = [], notes = [];
    for (const f of files || []) {
      const v = Shape.validate(f.file, kinds, elements);
      if (!v.ok) { bad.push({ name: f.name, errors: v.errors }); continue; }
      valid.push(f.file);
      for (const u of f.file.unmapped || []) unmapped.push({ name: f.name, text: u });
      for (const n of notesOf([f.file], graph0.edges)) notes.push({ name: f.name, ...n });
    }
    const sandbox = {};
    if (start) for (const [id, ps] of Object.entries(now)) for (const [k, v] of Object.entries(ps)) if ((start[id] || {})[k] !== v) (sandbox[id] ||= {})[k] = v;
    const { params, provenance } = Shape.merge(now, valid, sandbox, { kinds, elements });
    const overrides = {};
    for (const [id, ps] of Object.entries(provenance)) for (const [k, pr] of Object.entries(ps)) if (pr.layer === 'calibration') (overrides[id] ||= {})[k] = params[id][k];
    return { overrides, provenance, params, valid, bad, unmapped, notes, sources: valid.map(f => ({ kind: f.source.kind, from: f.source.from, to: f.source.to })) };
  }

  // The param rows Play shows for one element: every param that is not the default, with where it came from and the evidence.
  function rows(cal, graph, id) {
    const n = graph.byId.get(id), pv = cal && cal.provenance[id];
    if (!n || !pv) return [];
    return Object.entries(n.params).filter(([k]) => pv[k] && pv[k].layer !== 'default').map(([k, q]) => {
      const pr = pv[k], e = pr.layer === 'calibration' ? cal.valid.filter(f => f.source.kind === pr.source.kind).map(f => f.elements[id] && f.elements[id][k]).filter(Boolean).pop() : null;
      return { key: k, label: q.label, value: q.value, unit: q.unit, layer: pr.layer, prov: pr, evidence: e && (e.p50 != null || e.p95 != null) ? { p50: e.p50, p95: e.p95 } : null };
    });
  }

  // What Keep this proposes for a measured value: rt.keep decides the d.* edit (bound) or the work item (unbound); this says it was measured.
  // A bound param stays a model edit. An unbound one is a work item that states the value stays in calibration (a d.* property is added only when a decision needs it).
  function keep(rt, id, key, prov, fmt) {
    const k = rt.keep({ id, key }); if (!k) return null;
    const n = rt.graph.byId.get(id), q = n.params[key], src = Shape.describe(prov).replace(/^measured /, '');
    const shown = `${fmt(q.value, q.step < 1 ? 1 : 0)} ${q.unit}`.trim();
    if (k.type === 'edit') return { ...k, detail: `Measured ${src}. ${k.detail}` };
    const text = `Play: ${n.name} measured ${q.label.toLowerCase()} ${shown} ${src}; the model has no property for it`;
    return { ...k, title: text, text, detail: `${text}. Measured, stays in calibration; add a d.* property only if a design decision depends on it.` };
  }

  const m = { modelParams, elementsOf, relationsOf, callsNote, notesOf, resolve, rows, keep };
  if (node) module.exports = m;
  return m;
})();
