/* designc runtime: scenarios, as data. Two kinds of "scenario" live here, kept apart:
   1. The TOOLBOX (SCENARIOS): system-design situations to try on a running sandbox. The Play view's controls come from this list, so a later slice
      can load more (scenarios/*.yaml) without touching the view. One entry:
        {id, label, what: one line shown as the tooltip,
         traffic: {multiply: n}   a held scenario: toggled on and off, every source sends n times as much while on,
         coldStart: true}         a one-shot: every node that can go cold does, the next call pays for it,
         action: {param, min, max, step, default, label}
                                  an action the person sizes (Drop N rows): the view asks for the count and draws time against it
                                  (rt.sweep), as modelled and as one batch call,
         startRun: true}          a long run starts on every node that has one (rt.startRuns) and the view reads out who is told when (rt.job).
   2. QUALITY SCENARIOS (evaluate): the shape designc's own scenarios already have (Core.scenarioReport):
        {id, artifact: element name, attribute, measure: {metric, op: '<=' | '>=', value, unit?}}
      evaluate(rt, scenario) says whether the running design meets one. Latency (end to end, or one element's call) in ms or s, and
      availability or success (percent). The simulation gives means, not percentiles: a p95 target is judged against the mean and says so.
   Pure, no DOM, no I/O. Dual-load: <script src="runtime/scenarios.js"> in the renderer, require() from tests and scripts. */
const RuntimeScenarios = (() => {
  const SCENARIOS = [
    { id: 'traffic3', label: 'Traffic ×3', what: 'Every client sends three times as much while this is on (a spike)', traffic: { multiply: 3 } },
    { id: 'coldstart', label: 'First user of the morning', what: 'Suspend every Snowflake warehouse: the next query pays the resume time', coldStart: true },
    { id: 'droprows', label: 'Drop N rows', what: 'Someone drops N rows into a table: the time it takes end to end as the design calls it, against one batch call', action: { param: 'items', label: 'Rows', min: 1, max: 5000, step: 1, default: 50 } },
    { id: 'jobleave', label: 'Start a job and leave', what: 'A long job starts and holds slots of what it calls; the person leaves: when are they told, and what do the polls cost', startRun: true },
  ];
  const modeOf = sc => (sc.coldStart ? 'once' : sc.action ? 'action' : sc.startRun ? 'run' : 'toggle');
  const controls = (list = SCENARIOS) => list.map(sc => ({ id: sc.id, label: sc.label, what: sc.what, mode: modeOf(sc), ...(sc.action ? { action: { ...sc.action } } : {}) }));
  const trafficOf = (active, list = SCENARIOS) => list.filter(sc => sc.traffic && active.has(sc.id)).reduce((t, sc) => t * (sc.traffic.multiply || 1), 1);
  // Press a toolbox scenario on a runtime: a held one flips in `rt.active` and the traffic follows; a one-shot runs now. Returns false for an unknown id.
  function press(rt, id, list = SCENARIOS) {
    const sc = list.find(x => x.id === id); if (!sc) return false;
    if (sc.coldStart) rt.coldStart();
    if (sc.startRun) rt.startRuns();
    if (sc.traffic) { rt.active.has(id) ? rt.active.delete(id) : rt.active.add(id); rt.state.mult = trafficOf(rt.active, list); }
    return true;
  }

  // ---------- quality scenarios ----------
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }) : '-');
  const isLatency = s => { const m = s.measure || {}; return /latency|response|^p\d+/i.test(String(m.metric || '')) || /latency|performance|response/i.test(String(s.attribute || '')); };
  const isSuccess = s => { const m = s.measure || {}; return /availab|success/i.test(String(m.metric || '')) || /availab|reliab/i.test(String(s.attribute || '')); };
  const isNotify = s => /notif|told|informed|learn/i.test(String((s.measure || {}).metric || ''));
  const toMs = (v, unit) => (/^s(ec(onds?)?)?$/i.test(unit || '') ? v * 1000 : v);
  const judge = (m, value, target) => (m.op === '<=' ? value <= target : m.op === '>=' ? value >= target : m.op === '<' ? value < target : m.op === '>' ? value > target : value === target);
  // -> {status: 'met' | 'not-met' | 'unknown', value, why, path}. unknown never fails anything: it says what is missing.
  function evaluate(rt, sc) {
    const unknown = why => ({ status: 'unknown', value: null, why, path: [] });
    if (!sc || !sc.measure || typeof sc.measure.value !== 'number') return unknown('the scenario has no numeric measure');
    const m = sc.measure;
    // A count of items (measure.items): the time of the action as the design calls it, for one element, in ms or s.
    if (typeof m.items === 'number') {
      const el = [...rt.graph.nodes].find(n => n.name === sc.artifact || n.id === sc.artifact);
      if (!el) return unknown(`${sc.artifact} is not a container the runtime runs`);
      const a = rt.action({ from: el.id, items: m.items }), target = toMs(m.value, m.unit);
      return { status: judge(m, a.ms, target) ? 'met' : 'not-met', value: a.ms, why: `dropping ${fmt(m.items)} items from ${el.name} takes ${fmt(a.ms)} ms in ${fmt(a.calls)} calls; wanted ${m.op} ${fmt(target)} ms`, path: a.path };
    }
    // How long until the person is told a long run is over (worst case): the run on the element, and the d.notify relationship.
    if (isNotify(sc)) {
      const el = [...rt.graph.nodes].find(n => n.name === sc.artifact || n.id === sc.artifact), j = el && el.rule.duration ? rt.job({ id: el.id }) : rt.job();
      if (!j || !el || el.id !== j.id) return unknown(`${sc.artifact} is not a long run the runtime knows`);
      if (!j.notify) return unknown(`nothing says how ${j.name} tells anyone it is done: no relationship has d.notify`);
      const target = toMs(m.value, m.unit);
      return { status: judge(m, j.notify.delayMs, target) ? 'met' : 'not-met', value: j.notify.delayMs, why: `the person is told ${fmt(j.notify.delayMs)} ms after ${j.name} ends at worst (${j.notify.mode}${j.notify.interval ? ` every ${j.notify.interval} s` : ''}); wanted ${m.op} ${fmt(target)} ms`, path: [j.notify.edge] };
    }
    const lat = isLatency(sc), ok = !lat && isSuccess(sc);
    if (!lat && !ok) return unknown(`the runtime does not measure "${m.metric || sc.attribute}" yet (it does latency and availability)`);
    if (!rt.state.t) return unknown('the design has not run yet: step it first');
    const g = rt.graph, el = [...g.nodes].find(n => n.name === sc.artifact || n.id === sc.artifact);
    const model = rt.model && [...rt.model.elements.values()].find(e => e.name === sc.artifact || e.id === sc.artifact);
    if (!el) return unknown(model ? `${sc.artifact} is not a container the runtime runs` : `${sc.artifact} is not in the model`);
    let value, path;
    if (el.rule.source) { const mt = rt.metrics(); value = lat ? mt.lat : mt.ok; path = (rt.call(el.id) || {}).path || [el.name]; if (!Number.isFinite(value)) return unknown('nothing settles to a number yet'); }
    else { const c = rt.call(el.id); value = lat ? c.L : c.S * 100; path = c.path; }
    let target = m.value;
    if (lat) target = toMs(m.value, m.unit);
    const pass = m.op === '<=' ? value <= target : value >= target;
    const unit = lat ? 'ms' : '%', shown = lat ? fmt(value) : fmt(value, 2), want = lat ? fmt(target) : fmt(target, 2);
    const pct = /^p\d+/i.test(String(m.metric || '')) ? ' (mean, not a percentile)' : '';
    return { status: pass ? 'met' : 'not-met', value, why: `${lat ? 'latency' : 'success'} of ${el.name}${pct} is ${shown} ${unit}; wanted ${m.op === '<=' ? '<=' : '>='} ${want} ${unit}`, path };
  }

  const m = { SCENARIOS, controls, trafficOf, press, evaluate, toMs };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
