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
     rows       [{key, name, observed: {ms, failed}, predicted: {ms, failed}, gapPct, within}], failed in %, gapPct = 100 * (model - observed) / observed

   compare({model0, model, files, start, evidence, scenarios?}) -> {rows, summary: {within, total, changed}, notes, traffic}
     model0     the design as it stood when Play started (TODAY: calibrated, no sandbox layer); judged against the observed time within TOLERANCE
     model      the sandbox now (WITH YOUR CHANGES): Play's layers on it, settled the same way; compared with Today, never with the telemetry
     rows       [{key, name, observed, today: {ms, failed}, changed: {ms, failed} | null (removed in the sandbox), gapPct, within, deltaMs, deltaPct}]
     summary    changed = the rows whose |deltaPct| >= 1 */
const CalibrationBacktest = (() => {
  const node = typeof module === 'object' && module.exports;
  const RT = node ? require('../runtime/index.js') : Runtime;
  const Play = node ? require('./play.js') : CalibrationPlay;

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

  // One simulation: the design with these overrides, at the observed load, settled. keys: the evidence keys the design has.
  function simulate(model, scenarios, overrides, ev, wanted) {
    const probe = RT.load({ model, scenarios }), { over, traffic, notes } = trafficOf(probe.graph, overrides, ev);
    const keys = wanted.filter(k => probe.graph.byId.has(k));
    return { rt: settle(RT.load({ model, scenarios, overrides: over }), keys), keys, traffic, notes };
  }
  const watched = ev => Object.keys(ev).filter(k => val(ev, k, 'endToEnd') !== null);
  const summaryOf = rows => ({ within: rows.filter(r => r.within).length, total: rows.length });

  function run({ model, overrides, evidence, scenarios } = {}) {
    const ev = evidence || {}, sim = simulate(model, scenarios || [], overrides, ev, watched(ev));
    const rows = sim.keys.map(k => rowOf(sim.rt, ev, k));
    return { rows, summary: summaryOf(rows), notes: sim.notes, traffic: sim.traffic };
  }

  // The calibration overrides for a design: what Play's layers give it (a sandbox-changed param beats a measurement), from the model alone as graph0.
  function overridesOf(model, files, start) {
    const rt0 = RT.load({ model });
    return Play.resolve({ graph0: rt0.graph, model, kinds: rt0.kinds, files, start }).overrides;
  }
  const predictedOf = (rt, key) => { const c = rt.call(key); return { ms: c.L, failed: 100 * (1 - c.S) }; };
  function deltaOf(today, changed) {
    if (!changed) return { deltaMs: null, deltaPct: null };
    const d = changed.ms - today.ms;
    return { deltaMs: d, deltaPct: today.ms > 0 ? 100 * d / today.ms : 0 };
  }
  function compareRow(today, changedSim, ev, key) {
    const t = rowOf(today.rt, ev, key), changed = changedSim.keys.includes(key) ? predictedOf(changedSim.rt, key) : null;
    return { key, name: t.name, observed: t.observed, today: t.predicted, changed, gapPct: t.gapPct, within: t.within, ...deltaOf(t.predicted, changed) };
  }
  // A traffic note that differs between the runs is the sandbox's own.
  function notesOfBoth(today, changed) {
    const seen = new Set(today), out = [...today];
    for (const n of changed) if (!seen.has(n)) out.push(/ traffic kept from the design/.test(n) ? `With your changes: ${n}` : n);
    return out;
  }

  // compare({model0, model, files, start, evidence, scenarios}): TODAY (model0, the design as it stood at Play's start, with calibration) is judged against the
  // observed time; WITH YOUR CHANGES (model, the sandbox now, with the same calibration layer) is compared with Today, never with the telemetry.
  // files: [{name, file}] as Play holds them; start: Play.modelParams of model0's graph.
  function compare({ model0, model, files, start, evidence, scenarios } = {}) {
    const ev = evidence || {}, sc = scenarios || [], wanted = watched(ev);
    const today = simulate(model0, sc, overridesOf(model0, files, start), ev, wanted);
    const changed = model0 === model ? today : simulate(model, sc, overridesOf(model, files, start), ev, wanted);
    const rows = today.keys.map(k => compareRow(today, changed, ev, k));
    const summary = { ...summaryOf(rows), changed: rows.filter(r => r.deltaPct !== null && Math.abs(r.deltaPct) >= 1).length };
    return { rows, summary, notes: notesOfBoth(today.notes, changed.notes), traffic: today.traffic };
  }

  const m = { TOLERANCE, run, compare, evidenceOf, trafficOf };
  if (node) module.exports = m;
  return m;
})();
