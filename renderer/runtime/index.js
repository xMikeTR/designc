/* designc runtime: the public API, and the only file other code needs. Run a loaded design as a simulation, in the Play view or headless.
     const rt = Runtime.load({model, metamodel, scenarios, overrides, active});   model: Core.parse(...); metamodel: Metamodel.load() (default);
                                                                                    scenarios: quality scenarios [{id, artifact, attribute, measure}]
     rt.step(dt)            advance (default 0.1 s)
     rt.metrics()           {lat ms, ok %, thr req/s, lag s, cost per hour}
     rt.findings()          [[class 'ok'|'warn'|'bad', text]]
     rt.evaluate(id)        {status: 'met'|'not-met'|'unknown', value, why, path} for one of the loaded quality scenarios
     rt.keep({id, key, rps}) what Keep this proposes for one sandbox change (an edit of a d.* property, or a work item), or null
     rt.kindsUsed()         [{id, name, kind, why}] each element's kind and why
   For the Play view also: rt.graph, rt.state (read-only for callers), rt.press(id) a toolbox scenario, rt.coldStart(), rt.rebuild(overrides)
   (new overrides, same run), rt.call(id), rt.active, Runtime.SCENARIOS / controls() / delta / fmt / DT.
   Layout: kinds.js (kind table, named rules) -> engine.js (ticks, queues, calls) -> scenarios.js -> this file. Pure, no DOM, no I/O.
   Dual-load: <script src="runtime/index.js"> last of the four, require('../renderer/runtime/index.js') from tests and scripts. */
const Runtime = (() => {
  const node = typeof module === 'object' && module.exports;
  const K = node ? require('./kinds.js') : RuntimeKinds, E = node ? require('./engine.js') : RuntimeEngine, S = node ? require('./scenarios.js') : RuntimeScenarios;
  const MM = node ? require('../metamodel.js') : Metamodel;

  function load({ model, metamodel, scenarios = [], overrides = {}, active = [] } = {}) {
    if (!model || !model.elements) throw new Error('Runtime.load: a loaded model is required');
    const kinds = K.fromMetamodel(metamodel || MM.load());
    if (!kinds.names.length) throw new Error('Runtime.load: the metamodel has no kinds');
    const rt = { model, kinds, scenarios, overrides, active: new Set(active), graph: E.build(model, kinds, overrides), state: null };
    rt.state = E.newState(rt.graph);
    rt.state.mult = S.trafficOf(rt.active);
    rt.step = (dt = E.DT) => E.step(rt.graph, rt.state, dt);
    rt.metrics = () => E.metrics(rt.graph, rt.state);
    rt.findings = () => E.findings(rt.graph, rt.state);
    rt.call = id => E.callOf(rt.graph, rt.state, id);
    rt.evaluate = id => { const sc = rt.scenarios.find(x => x.id === id); return sc ? S.evaluate(rt, sc) : { status: 'unknown', value: null, why: `no scenario ${id}`, path: [] }; };
    rt.kindsUsed = () => rt.graph.kinds.map(k => ({ ...k }));
    rt.keep = ({ id, key, rps } = {}) => K.keep(kinds, rt.graph.byId.get(id), key, { rps }, E.fmt);
    rt.coldStart = () => E.coldStart(rt.graph, rt.state);
    rt.press = id => S.press(rt, id);
    // New sandbox overrides on the same model: the graph is rebuilt, the run (state) goes on.
    rt.rebuild = over => { rt.overrides = over; rt.graph = E.build(model, kinds, over); return rt; };
    return rt;
  }

  const m = { load, SCENARIOS: S.SCENARIOS, controls: S.controls, trafficOf: S.trafficOf, delta: E.delta, fmt: E.fmt, DT: E.DT };
  if (node) module.exports = m;
  return m;
})();
