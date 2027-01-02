/* designc runtime: the public API, and the only file other code needs. Run a loaded design as a simulation, in the Play view or headless.
     const rt = Runtime.load({model, metamodel, scenarios, overrides, active});   model: Core.parse(...); metamodel: Metamodel.load() (default);
                                                                                    scenarios: quality scenarios [{id, artifact, attribute, measure}]
     rt.step(dt)            advance (default 0.1 s)
     rt.metrics()           {lat ms, ok %, thr req/s, lag s, cost per hour}
     rt.findings()          [[class 'ok'|'warn'|'bad', text]]
     rt.evaluate(id)        {status: 'met'|'not-met'|'unknown', value, why, path} for one of the loaded quality scenarios
     rt.keep({id, key, rps}) what Keep this proposes for one sandbox change (an edit of a d.* property, or a work item), or null
     rt.kindsUsed()         [{id, name, kind, why}] each element's kind and why
     rt.action({from, items, batch})  one action carrying items rows: {ms, calls, path} (d.calls per-item makes one call per row; batch flips them to one)
     rt.sweep({from, items:[..]})     {rows: [{items, ms, batchMs, ...}], edges, limits}: the same action for each count, as modelled and as a batch
     rt.job()               one long run: {minS, maxS, holds, notify: {mode, interval, delayMs, polls, pollMs, mustStayOpen}} (notify is null with no d.notify)
     rt.startRuns()         begin a long run on every node that has one: it holds slots of what it calls, so their other calls queue
   rt.startRun(id)        begin the long run on one element only (its rule's start); true if it started
   rt.wait({id}|{edge})   who starts a long run, whether they are held at the screen polling for it, and the same as push (null with no job)
   For the Play view also: rt.graph, rt.state (read-only for callers), rt.press(id) a toolbox scenario, rt.coldStart(), rt.rebuild(overrides)
   (new overrides, same run), rt.call(id), rt.active, Runtime.SCENARIOS / controls() / delta / fmt / DT.
   Layout: kinds.js (kind table, named rules) -> engine.js (ticks, queues, calls) -> actions.js (what one action costs) -> wait.js (who waits on a long run) -> scenarios.js -> this file. Pure, no DOM, no I/O.
   Dual-load: <script src="runtime/index.js"> last of the five, require('../renderer/runtime/index.js') from tests and scripts. */
const Runtime = (() => {
  const node = typeof module === 'object' && module.exports;
  const K = node ? require('./kinds.js') : RuntimeKinds, E = node ? require('./engine.js') : RuntimeEngine, X = node ? require('./actions.js') : RuntimeActions, S = node ? require('./scenarios.js') : RuntimeScenarios, W = node ? require('./wait.js') : RuntimeWait;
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
    rt.callMax = e => E.callMax(rt.graph, rt.state, e);
    rt.evaluate = id => { const sc = rt.scenarios.find(x => x.id === id); return sc ? S.evaluate(rt, sc) : { status: 'unknown', value: null, why: `no scenario ${id}`, path: [] }; };
    rt.kindsUsed = () => rt.graph.kinds.map(k => ({ ...k }));
    rt.keep = ({ id, key, rps } = {}) => K.keep(kinds, rt.graph.byId.get(id), key, { rps }, E.fmt);
    rt.coldStart = () => E.coldStart(rt.graph, rt.state);
    rt.startRuns = () => E.startRuns(rt.graph, rt.state);
    rt.startRun = id => E.startRun(rt.graph, rt.state, id);
    rt.wait = o => W.wait(rt, o);
    rt.action = o => X.action(rt.graph, rt.state, o);
    // Time against item count: rt.sweep({from, items: [1, 10, ...]}) -> {rows: [{items, ms, calls, batchMs, batchCalls}], edges, limits}. limits are the
    // loaded quality scenarios that give a time for a count of items ({id, items, ms, op}), for the view's threshold line.
    rt.sweep = ({ from, items } = {}) => {
      const limits = rt.scenarios.filter(s => s.measure && typeof s.measure.items === 'number' && typeof s.measure.value === 'number')
        .map(s => ({ id: s.id, items: s.measure.items, ms: S.toMs(s.measure.value, s.measure.unit), op: s.measure.op, artifact: s.artifact }));
      return X.sweep(rt.graph, rt.state, { from, items: items || X.DEFAULT_ROWS, limits });
    };
    rt.job = o => X.job(rt.graph, rt.state, o);
    rt.press = id => S.press(rt, id);
    // New sandbox overrides on the same model: the graph is rebuilt, the run (state) goes on.
    rt.rebuild = over => { rt.overrides = over; rt.graph = E.build(model, kinds, over); return rt; };
    return rt;
  }

  const m = { load, SCENARIOS: S.SCENARIOS, controls: S.controls, trafficOf: S.trafficOf, delta: E.delta, fmt: E.fmt, p: E.p, DT: E.DT, DEFAULT_ROWS: X.DEFAULT_ROWS };
  if (node) module.exports = m;
  return m;
})();
