/* designc calibration: backtest. Calibration sets each element's OWN latency and errors (its request time minus its dependencies' time). The backtest asks
   the next question: run the design's graph at the OBSERVED load with those numbers; does it reproduce the OBSERVED end-to-end behaviour of each service?
   A gap points at structure, not at a number: a missing relationship, a dependency with no element (its time was subtracted and nothing adds it back),
   wrong calls per request, sync against async, or queueing at the real load.
   Same window as calibration for now (no hold-out split), so this checks the design at the real load; it is not a forecast.
   The engine is a mean-value model: this compares MEANS only (observed mean duration against the model's latency), never p95.
   Pure, no DOM, no I/O. The engine is handed in through the global Runtime; the caller passes the design and the calibration's overrides and evidence.
   Dual-load: <script src="calibration/backtest.js"> after calibration/play.js, require('../renderer/calibration/backtest.js') from tests and scripts.

   run({model, overrides, evidence, scenarios?}) -> {rows, summary: {within, total}, notes, traffic}
     model      a loaded design (Core.parse)
     overrides  the calibration overrides Play built (CalibrationPlay.resolve(...).overrides)
     evidence   {elementKey: {endToEnd, failed, rps: {value, unit, n}}}, merged over the calibration files (evidenceOf)
     rows       [{key, name, observed: {ms, failed}, predicted: {ms, failed}, gapPct, within}], failed in %, gapPct = 100 * (model - observed) / observed */
const CalibrationBacktest = (() => {
  const node = typeof module === 'object' && module.exports;
  const RT = node ? require('../runtime/index.js') : Runtime;

  const TOLERANCE = 0.25;   // Mike's call; one place to change. A service is "within" when the model's mean is this close to the observed mean (a fraction).
  const STEADY_S = 60, MIN_S = 10, CHECK_EVERY = 10, SETTLED = 1e-4;   // simulated seconds; ticks between looks; relative change that counts as settled

  const val = (ev, key, metric) => { const m = (ev[key] || {})[metric]; return m && Number.isFinite(m.value) ? m.value : null; };

  // The evidence of every calibration file in one object (a later file wins per element and metric).
  function evidenceOf(files) {
    const out = {};
    for (const f of files || []) for (const [key, ms] of Object.entries(f.evidence || {})) out[key] = { ...out[key], ...ms };
    return out;
  }

  // Why a source's traffic cannot be read from the telemetry, or '' when it can: it needs exactly one outgoing edge, to an element with a request rate.
  function whyNot(graph, src, ev) {
    const out = graph.edges.filter(e => e.src === src.id);
    if (out.length !== 1) return out.length ? `it has ${out.length} outgoing relationships, so one request rate cannot stand for it` : 'it calls nothing';
    const to = graph.byId.get(out[0].dst);
    return val(ev, to.id, 'rps') === null ? `${to.name} has no request rate in the telemetry` : '';
  }

  // {overrides: calibration + each settable source's rps, traffic: [{key, name, rps, from}], notes}
  function trafficOf(graph, overrides, ev) {
    const over = {}, traffic = [], notes = [];
    for (const [k, v] of Object.entries(overrides || {})) over[k] = { ...v };
    for (const src of graph.sources) {
      const why = whyNot(graph, src, ev);
      if (why || !src.params.rps) { notes.push(`${src.name} traffic kept from the design: ${why || 'it has no request rate to set'}`); continue; }
      const to = graph.edges.find(e => e.src === src.id).dst, rps = val(ev, to, 'rps');
      (over[src.id] ||= {}).rps = rps; traffic.push({ key: src.id, name: src.name, rps, from: graph.byId.get(to).name });
    }
    return { over, traffic, notes };
  }

  const calls = (rt, ids) => ids.map(id => { const c = rt.call(id); return c ? [c.L, c.S] : [0, 0]; });
  const moved = (a, b) => a.some(([l, s], i) => Math.abs(l - b[i][0]) > SETTLED * Math.max(1, Math.abs(l)) || Math.abs(s - b[i][1]) > SETTLED);

  // Step the design from a cold start until the watched calls stop moving (at least MIN_S, at most STEADY_S simulated seconds).
  function settle(rt, ids) {
    rt.coldStart();
    let last = calls(rt, ids);
    for (let tick = 1; tick <= STEADY_S / RT.DT; tick++) {
      rt.step();
      if (tick % CHECK_EVERY) continue;
      const now = calls(rt, ids), done = tick * RT.DT >= MIN_S && !moved(last, now);
      last = now; if (done) break;
    }
    return rt;
  }

  function gapOf(obs, pred) {
    if (obs > 0) return 100 * (pred - obs) / obs;
    return pred > 0 ? Infinity : 0;
  }
  function rowOf(rt, ev, key) {
    const n = rt.graph.byId.get(key), c = rt.call(key), obs = val(ev, key, 'endToEnd'), failed = val(ev, key, 'failed');
    const gap = gapOf(obs, c.L);
    return { key, name: n.name, observed: { ms: obs, failed }, predicted: { ms: c.L, failed: 100 * (1 - c.S) }, gapPct: gap, within: Math.abs(gap) <= TOLERANCE * 100 };
  }

  function run({ model, overrides, evidence, scenarios } = {}) {
    const ev = evidence || {}, probe = RT.load({ model, scenarios: scenarios || [] });
    const { over, traffic, notes } = trafficOf(probe.graph, overrides, ev);
    const keys = Object.keys(ev).filter(k => probe.graph.byId.has(k) && val(ev, k, 'endToEnd') !== null);
    const rt = settle(RT.load({ model, scenarios: scenarios || [], overrides: over }), keys);
    const rows = keys.map(k => rowOf(rt, ev, k));
    return { rows, summary: { within: rows.filter(r => r.within).length, total: rows.length }, notes, traffic };
  }

  const m = { TOLERANCE, run, evidenceOf, trafficOf };
  if (node) module.exports = m;
  return m;
})();
