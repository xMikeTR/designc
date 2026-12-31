/* designc runtime: scenarios, as data. Two kinds of "scenario" live here, kept apart:
   1. The TOOLBOX (SCENARIOS): system-design situations to try on a running sandbox. The Play view's controls come from this list, so a later slice
      can load more (scenarios/*.yaml) without touching the view. One entry:
        {id, label, what: one line shown as the tooltip,
         traffic: {multiply: n}   a held scenario: toggled on and off, every source sends n times as much while on,
         coldStart: true}         a one-shot: every node that can go cold does, the next call pays for it.
   2. QUALITY SCENARIOS (evaluate): the shape designc's own scenarios already have (Core.scenarioReport):
        {id, artifact: element name, attribute, measure: {metric, op: '<=' | '>=', value, unit?}}
      evaluate(rt, scenario) says whether the running design meets one. Latency (end to end, or one element's call) in ms or s, and
      availability or success (percent). The simulation gives means, not percentiles: a p95 target is judged against the mean and says so.
   Pure, no DOM, no I/O. Dual-load: <script src="runtime/scenarios.js"> in the renderer, require() from tests and scripts. */
const RuntimeScenarios = (() => {
  const SCENARIOS = [
    { id: 'traffic3', label: 'Traffic ×3', what: 'Every client sends three times as much while this is on (a spike)', traffic: { multiply: 3 } },
    { id: 'coldstart', label: 'First user of the morning', what: 'Suspend every Snowflake warehouse: the next query pays the resume time', coldStart: true },
  ];
  const controls = (list = SCENARIOS) => list.map(sc => ({ id: sc.id, label: sc.label, what: sc.what, mode: sc.coldStart ? 'once' : 'toggle' }));
  const trafficOf = (active, list = SCENARIOS) => list.filter(sc => sc.traffic && active.has(sc.id)).reduce((t, sc) => t * (sc.traffic.multiply || 1), 1);
  // Press a toolbox scenario on a runtime: a held one flips in `rt.active` and the traffic follows; a one-shot runs now. Returns false for an unknown id.
  function press(rt, id, list = SCENARIOS) {
    const sc = list.find(x => x.id === id); if (!sc) return false;
    if (sc.coldStart) rt.coldStart();
    if (sc.traffic) { rt.active.has(id) ? rt.active.delete(id) : rt.active.add(id); rt.state.mult = trafficOf(rt.active, list); }
    return true;
  }

  // ---------- quality scenarios ----------
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }) : '-');
  const isLatency = s => { const m = s.measure || {}; return /latency|response|^p\d+/i.test(String(m.metric || '')) || /latency|performance|response/i.test(String(s.attribute || '')); };
  const isSuccess = s => { const m = s.measure || {}; return /availab|success/i.test(String(m.metric || '')) || /availab|reliab/i.test(String(s.attribute || '')); };
  // -> {status: 'met' | 'not-met' | 'unknown', value, why, path}. unknown never fails anything: it says what is missing.
  function evaluate(rt, sc) {
    const unknown = why => ({ status: 'unknown', value: null, why, path: [] });
    if (!sc || !sc.measure || typeof sc.measure.value !== 'number') return unknown('the scenario has no numeric measure');
    const m = sc.measure, lat = isLatency(sc), ok = !lat && isSuccess(sc);
    if (!lat && !ok) return unknown(`the runtime does not measure "${m.metric || sc.attribute}" yet (it does latency and availability)`);
    if (!rt.state.t) return unknown('the design has not run yet: step it first');
    const g = rt.graph, el = [...g.nodes].find(n => n.name === sc.artifact || n.id === sc.artifact);
    const model = rt.model && [...rt.model.elements.values()].find(e => e.name === sc.artifact || e.id === sc.artifact);
    if (!el) return unknown(model ? `${sc.artifact} is not a container the runtime runs` : `${sc.artifact} is not in the model`);
    let value, path;
    if (el.rule.source) { const mt = rt.metrics(); value = lat ? mt.lat : mt.ok; path = (rt.call(el.id) || {}).path || [el.name]; if (!Number.isFinite(value)) return unknown('nothing settles to a number yet'); }
    else { const c = rt.call(el.id); value = lat ? c.L : c.S * 100; path = c.path; }
    let target = m.value;
    if (lat && /^s(ec(onds?)?)?$/i.test(m.unit || '')) target = m.value * 1000;
    const pass = m.op === '<=' ? value <= target : value >= target;
    const unit = lat ? 'ms' : '%', shown = lat ? fmt(value) : fmt(value, 2), want = lat ? fmt(target) : fmt(target, 2);
    const pct = /^p\d+/i.test(String(m.metric || '')) ? ' (mean, not a percentile)' : '';
    return { status: pass ? 'met' : 'not-met', value, why: `${lat ? 'latency' : 'success'} of ${el.name}${pct} is ${shown} ${unit}; wanted ${m.op === '<=' ? '<=' : '>='} ${want} ${unit}`, path };
  }

  const m = { SCENARIOS, controls, trafficOf, press, evaluate };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
