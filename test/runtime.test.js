// The runtime module (renderer/runtime/): the simulation Play runs, tested through the public API (Runtime.load, rt.step, rt.metrics, ...). Uncalibrated by design; these pin the behaviour, not the numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const Kinds = require('../renderer/runtime/kinds.js');
const Engine = require('../renderer/runtime/engine.js');
const Scenarios = require('../renderer/runtime/scenarios.js');
const MM = require('../renderer/metamodel.js');

const P = o => `{\n properties {\n${Object.entries(o).map(([k, v]) => `  "${k}" "${v}"`).join('\n')}\n }\n}`;
const parse = body => { const m = Core.parse(`workspace { model {\n${body}\n} }`); assert.deepEqual(m.errors, []); return m; };
const load = (m, overrides) => Runtime.load({ model: m, overrides });
const run = (rt, secs) => { for (let i = 0; i < secs / Runtime.DT; i++) rt.step(); };
const settle = (m, secs = 60, over) => { const rt = load(m, over); run(rt, secs); return { rt, sim: rt.graph, st: rt.state, mt: rt.metrics() }; };
const kindOf = (sim, id) => sim.byId.get(id).kind;
const SPEC = kind => MM.load().KINDS[kind];

test('kinds are inferred from technology, tags and name, and say why', () => {
  const m = parse(`u = person "User"
s = softwareSystem "S" {
  gw = container "Gateway" "" "Azure API Management"
  fd = container "Edge" "" "Azure Front Door"
  sf = container "Warehouse" "" "Snowflake"
  q = container "Events" "" "Azure Service Bus"
  w = container "Billing" "" "Azure Function"
  d = container "Ledger" "" "PostgreSQL"
  d2 = container "Flagged" "" "" ${P({ 'd.store': 'yes' })}
  svc = container "Orders" "" ".NET"
}
u -> gw "calls"
gw -> svc "calls"
svc -> q "publishes" ${P({ 'd.interaction': 'async' })}
q -> w "delivers"`);
  const sim = load(m).graph;
  assert.deepEqual(['u', 'gw', 'fd', 'sf', 'q', 'w', 'd', 'd2', 'svc'].map(id => kindOf(sim, id)), ['client', 'apim', 'frontdoor', 'snowflake', 'queue', 'worker', 'db', 'db', 'service']);
  assert.match(sim.byId.get('gw').why, /APIM, from technology.*Azure API Management/);
  assert.equal(sim.byId.get('svc').why, 'service, default');
  assert.match(sim.byId.get('d2').why, /d\.store/);
  assert.equal(sim.kinds.length, 9);
});

test('a worker-like name is only a worker when something async or a queue feeds it', () => {
  const m = parse(`u = person "U"
s = softwareSystem "S" {
  a = container "Job runner" "" ""
}
u -> a "calls"`);
  assert.equal(kindOf(load(m).graph, 'a'), 'service');
});

test('model properties override the kind defaults and the parameter says where it came from', () => {
  const m = parse(`u = person "U"
s = softwareSystem "S" {
  a = container "A" "" "" ${P({ 'd.latency.max': '120', 'd.instances': '4', 'd.availability': '0.98' })}
  b = container "B" "" ""
}
u -> a "calls"
a -> b "calls"`);
  const { params } = load(m).graph.byId.get('a');
  assert.deepEqual([params.latency.value, params.latency.from], [120, 'model']);
  assert.deepEqual([params.capacity.value, params.capacity.from], [4 * SPEC('service').params.capacity.default, 'model']);
  assert.deepEqual([params.errors.value, params.errors.from], [2, 'model']);
  const b = load(m).graph.byId.get('b').params;
  assert.deepEqual([b.latency.from, b.capacity.from, b.errors.from], ['default', 'default', 'default']);
});

const fan = fanout => parse(`u = person "U"
s = softwareSystem "S" {
  a = container "A" "" "" ${P({ 'd.latency.max': '10', ...fanout })}
  b = container "B" "" "" ${P({ 'd.latency.max': '100' })}
  c = container "C" "" "" ${P({ 'd.latency.max': '100' })}
}
u -> a "calls"
a -> b "calls" ${P({ 'd.interaction': 'sync' })}
a -> c "calls" ${P({ 'd.interaction': 'sync' })}`);

test('sequential fanout adds the children latency, parallel takes the slowest', () => {
  const seq = settle(fan({})).mt.lat, par = settle(fan({ 'd.fanout': 'parallel' })).mt.lat;
  assert.ok(Math.abs(seq - 210) < 5, `sequential ${seq}`);
  assert.ok(Math.abs(par - 110) < 5, `parallel ${par}`);
});

const timed = (timeout, extra = {}) => parse(`u = person "U"
s = softwareSystem "S" {
  a = container "A" "" "" ${P({ 'd.latency.max': '10' })}
  b = container "B" "" "" ${P({ 'd.latency.max': '300' })}
}
u -> a "calls"
a -> b "calls" ${P({ 'd.interaction': 'sync', ...(timeout ? { 'd.timeout': timeout } : {}), ...extra })}`);

test('a call slower than its d.timeout counts as a failure, and the finding says so', () => {
  const ok = settle(timed(null)), slow = settle(timed(100));
  assert.ok(ok.mt.ok > 98, `without a timeout ${ok.mt.ok}`);
  assert.ok(slow.mt.ok < 1, `with a 100 ms timeout over a 300 ms callee ${slow.mt.ok}`);
  assert.ok(slow.mt.lat < ok.mt.lat);
  assert.ok(slow.rt.findings().some(([l, t]) => l === 'warn' && /d\.timeout/.test(t)));
  assert.ok(settle(timed(1000)).mt.ok > 98);
});

test('d.retry.max retries failed calls and so amplifies the load downstream', () => {
  const load = m => { return settle(m, 30).st.s.b.inR; };
  const plain = load(timed(100)), retried = load(timed(100, { 'd.retry': 'fixed', 'd.retry.max': '3' }));
  assert.ok(retried > plain * 2.5, `${retried} vs ${plain}`);
});

const gated = limit => parse(`u = person "U" ${P({})}
s = softwareSystem "S" {
  gw = container "Gateway" "" "Azure API Management"
  a = container "A" "" ""
}
u -> gw "calls"
gw -> a "calls"`);

test('APIM rejects calls over its rate limit with 429', () => {
  const m = gated();
  const under = settle(m, 30, { u: { rps: 40 } }), over = settle(m, 30, { u: { rps: 200 } });
  assert.ok(under.mt.ok > 98);
  assert.ok(over.st.s.gw.thr > 100, `rejected ${over.st.s.gw.thr}`);
  assert.ok(over.mt.ok < 40);
  assert.ok(over.rt.findings().some(([, t]) => /429/.test(t)));
});

const wh = () => parse(`u = person "U"
s = softwareSystem "S" {
  api = container "API" "" ""
  sf = container "Warehouse" "" "Snowflake"
}
u -> api "calls"
api -> sf "queries"`);

test('Snowflake: a cold start pays the resume delay, then it recovers', () => {
  const rt = load(wh(), { u: { rps: 2 } }), st = rt.state;
  run(rt, 30);
  const warm = rt.metrics().lat;
  rt.coldStart();
  assert.equal(st.s.sf.susp, true);
  rt.step();
  const cold = rt.metrics().lat;
  assert.ok(cold > warm + 1500, `cold ${cold} warm ${warm}`);
  assert.ok(st.s.sf.resumeLeft > 0);
  run(rt, 20);
  assert.ok(st.s.sf.resumeLeft === 0 && !st.s.sf.susp);
  assert.ok(Math.abs(rt.metrics().lat - warm) < 200, 'back to warm latency');
  assert.ok(rt.metrics().cost >= 1);
});

test('Snowflake suspends by itself when idle and bigger sizes cut the query time', () => {
  const small = settle(wh(), 30, { u: { rps: 2 } }).mt.lat, big = settle(wh(), 30, { u: { rps: 2 }, sf: { size: 3 } }).mt.lat;
  assert.ok(big < small, `${big} vs ${small}`);
  const rt = load(wh(), { u: { rps: 0 } }), st = rt.state;
  run(rt, 70);
  assert.equal(st.s.sf.susp, true);
});

test('overrides apply on top and never change the model', () => {
  const m = parse(`u = person "U"
s = softwareSystem "S" {
  a = container "A" "" "" ${P({ 'd.latency.max': '50', 'd.instances': '2' })}
}
u -> a "calls"`);
  const before = JSON.stringify([[...m.elements.entries()].map(([k, e]) => [k, e.props, [...e.tags]]), m.rels]);
  const over = { a: { latency: 400, capacity: 5, down: 1 } };
  const snap = JSON.stringify(over);
  const a = load(m, over).graph.byId.get('a');
  assert.deepEqual([a.params.latency.value, a.params.latency.from], [400, 'sandbox']);
  assert.equal(a.params.capacity.from, 'sandbox');
  assert.equal(a.down, true);
  assert.equal(JSON.stringify([[...m.elements.entries()].map(([k, e]) => [k, e.props, [...e.tags]]), m.rels]), before);
  assert.equal(JSON.stringify(over), snap);
  assert.equal(load(m).graph.byId.get('a').params.latency.value, 50, 'a fresh graph without overrides is the model again');
});

test('a model with no person has nothing to run and says so', () => {
  const m = parse('s = softwareSystem "S" {\n a = container "A"\n}');
  const rt = load(m); run(rt, 2);
  assert.ok(Number.isNaN(rt.metrics().lat));
  assert.ok(rt.findings().some(([l]) => l === 'bad'));
});

test('the sample registry plays: sensible numbers, no NaN', () => {
  const m = Core.parse(require('fs').readFileSync(require('path').join(__dirname, '../sample-registry/model/workspace.dsl'), 'utf8'));
  const { mt, sim } = settle(m);
  assert.ok(mt.lat > 0 && mt.ok > 90 && Number.isFinite(mt.thr), JSON.stringify(mt));
  assert.equal(kindOf(sim, 'escalations'), 'worker');
});

test('an explicit d.kind beats inference and says so; inference stays the fallback', () => {
  const m = parse(`u = person "User"
s = softwareSystem "S" {
  a = container "Thing" "" ".NET" ${P({ 'd.kind': 'queue' })}
  b = container "Other" "" "Azure API Management"
  c = container "Odd" "" ".NET" ${P({ 'd.kind': 'bogus' })}
}
u -> a "calls"
u -> b "calls"
u -> c "calls"`);
  const sim = load(m).graph;
  assert.equal(kindOf(sim, 'a'), 'queue'); assert.match(sim.byId.get('a').why, /from d\.kind$/); assert.equal(sim.byId.get('a').explicit, true);
  assert.equal(kindOf(sim, 'b'), 'apim'); assert.equal(sim.byId.get('b').explicit, false);
  assert.equal(kindOf(sim, 'c'), 'service');
});

test('traffic x3 triples what the clients send', () => {
  const m = parse(`u = person "User"\ns = softwareSystem "S" {\n  a = container "Api" "" ".NET"\n}\nu -> a "calls"`);
  const one = load(m), three = load(m); three.state.mult = 3;
  run(one, 30); run(three, 30);
  assert.ok(Math.abs(one.state.s.a.inR - 20) < 1 && Math.abs(three.state.s.a.inR - 60) < 3, `${one.state.s.a.inR} ${three.state.s.a.inR}`);
  assert.ok(three.metrics().thr > 2.5 * one.metrics().thr);
});

test('keep maps a sandbox value to a model property where one is clean, else to a work item', () => {
  const m = parse(`u = person "User"
s = softwareSystem "S" {
  api = container "Fares API" "" ".NET"
  wh = container "Warehouse" "" "Snowflake"
  gw = container "Gateway" "" "Azure API Management"
}
u -> gw "calls"
gw -> api "calls"
api -> wh "queries"`);
  const rt = load(m, { api: { capacity: 900, latency: 120.4, errors: 2 }, wh: { clusters: 3, queryTime: 2.5, size: 1 }, gw: { rateLimit: 80 } });
  const k = (id, key) => rt.keep({ id, key, rps: 20 });
  assert.deepEqual([k('api', 'capacity').prop, k('api', 'capacity').value], ['d.instances', '3']);   // 900 / 300 per instance
  assert.deepEqual([k('api', 'latency').prop, k('api', 'latency').value], ['d.latency.max', '120']);
  assert.deepEqual([k('api', 'errors').prop, k('api', 'errors').value], ['d.availability', '0.98']);
  assert.deepEqual([k('wh', 'clusters').prop, k('wh', 'clusters').value], ['d.instances', '3']);
  assert.deepEqual([k('wh', 'queryTime').prop, k('wh', 'queryTime').value], ['d.latency.max', '2500']);
  assert.equal(k('api', 'capacity').type, 'edit'); assert.equal(k('api', 'capacity').name, 'Fares API');
  const w = k('gw', 'rateLimit'); assert.equal(w.type, 'work'); assert.match(w.text, /^Play: Gateway needed rate limit per key 80 req\/s at 20 req\/s$/);
  assert.equal(k('wh', 'size').type, 'work'); assert.match(k('wh', 'size').text, /warehouse size S/);
  assert.deepEqual([k('api', 'kind').prop, k('api', 'kind').value], ['d.kind', 'service']);
  assert.equal(k('api', 'nope'), null);
});

test('delta says better or worse by the direction of each metric', () => {
  assert.equal(Runtime.delta('lat', 100, 150).cls, 'worse'); assert.equal(Runtime.delta('lat', 100, 50).cls, 'better');
  assert.equal(Runtime.delta('ok', 99, 90).cls, 'worse'); assert.equal(Runtime.delta('thr', 10, 30).cls, 'better');
  assert.equal(Runtime.delta('lat', 100, 100).cls, 'same');
  assert.equal(Runtime.delta('lag', 5, Infinity).cls, 'worse'); assert.equal(Runtime.delta('lag', Infinity, 5).cls, 'better');
});

test('the scenario toolbox is data: the view\'s controls come from Runtime.SCENARIOS', () => {
  const ctl = Runtime.controls();
  assert.deepEqual(ctl.map(c => c.id), Runtime.SCENARIOS.map(s => s.id));
  assert.deepEqual(ctl.map(c => c.label), Runtime.SCENARIOS.map(s => s.label));
  assert.deepEqual(ctl.map(c => c.id), ['traffic3', 'coldstart', 'droprows', 'jobleave']);
  for (const c of ctl) assert.ok(c.what && ['toggle', 'once', 'action', 'run'].includes(c.mode));
  assert.deepEqual(ctl.map(c => c.mode), ['toggle', 'once', 'action', 'run']);
  assert.equal(ctl.find(c => c.id === 'droprows').action.default, 50);
  const m = parse(`u = person "User"\ns = softwareSystem "S" {\n  w = container "Wh" "" "Snowflake"\n}\nu -> w "q"`);
  const rt = load(m);
  rt.press('traffic3'); assert.equal(rt.state.mult, 3); assert.ok(rt.active.has('traffic3'));
  rt.press('traffic3'); assert.equal(rt.state.mult, 1);
  run(rt, 5); rt.press('coldstart'); assert.equal(rt.state.s.w.susp, true);
  assert.equal(rt.press('nope'), false);
  assert.equal(Runtime.load({ model: m, active: ['traffic3'] }).state.mult, 3, 'a held scenario carries over a rebuild');
});

test('rebuild takes new sandbox values and keeps the run going', () => {
  const m = parse(`u = person "U"\ns = softwareSystem "S" {\n  a = container "A" "" ""\n}\nu -> a "calls"`);
  const rt = load(m); run(rt, 5); const t = rt.state.t;
  rt.rebuild({ a: { latency: 400 } });
  assert.equal(rt.graph.byId.get('a').params.latency.value, 400);
  assert.equal(rt.state.t, t);
});

test('kindsUsed says what each element is treated as, and why', () => {
  const rt = load(wh());
  const k = Object.fromEntries(rt.kindsUsed().map(x => [x.id, x]));
  assert.deepEqual([k.u.kind, k.api.kind, k.sf.kind], ['client', 'service', 'snowflake']);
  assert.match(k.sf.why, /^Snowflake, from technology 'Snowflake'$/);
});

// ---------- the engine alone, on a tiny hand-made kind table (no metamodel) ----------
const TINY = {
  src: { label: 'Source', rule: 'source', infer: { person: true }, params: { rps: { min: 0, max: 100, step: 1, unit: 'req/s', default: 10, label: 'Traffic' } } },
  box: { label: 'Box', rule: 'passThrough', infer: { default: true, label: 'box' }, params: {
    capacity: { min: 1, max: 1000, step: 1, unit: 'req/s', default: 100, label: 'Capacity', model: { prop: 'd.instances', map: 'perInstance' } },
    latency: { min: 1, max: 1000, step: 1, unit: 'ms', default: 25, label: 'Latency', model: { prop: 'd.latency.max', map: 'ms' } },
    errors: { min: 0, max: 50, step: 0.1, unit: '%', default: 0, label: 'Errors' } } },
};
const tinyRun = (m, secs = 30, over) => {
  const kinds = Kinds.create(TINY), g = Engine.build(m, kinds, over), st = Engine.newState(g);
  for (let i = 0; i < secs / Engine.DT; i++) Engine.step(g, st);
  return { g, st, mt: Engine.metrics(g, st) };
};
const chain = () => parse(`u = person "U"\ns = softwareSystem "S" {\n  a = container "A" "" "" ${P({ 'd.latency.max': '30' })}\n  b = container "B" "" "" ${P({ 'd.latency.max': '70' })}\n}\nu -> a "calls"\na -> b "calls"`);

test('engine alone: sync latency adds up along the path, nothing is lost under capacity', () => {
  const { mt, g } = tinyRun(chain());
  assert.ok(Math.abs(mt.lat - 100) < 1, `${mt.lat}`);
  assert.ok(mt.ok > 99.9 && Math.abs(mt.thr - 10) < 0.5, JSON.stringify(mt));
  assert.deepEqual(g.nodes.map(n => n.kind), ['src', 'box', 'box']);
  assert.deepEqual(Engine.callOf(g, tinyRun(chain()).st, 'a').path, ['A', 'B']);
});

test('engine alone: over capacity the backlog grows, then the overflow drops and success falls', () => {
  const { g, st, mt } = tinyRun(chain(), 60, { u: { rps: 500 }, a: { capacity: 100 } });
  assert.ok(st.s.a.backlog > 0 && st.s.a.drop > 100, `${st.s.a.backlog} ${st.s.a.drop}`);
  assert.ok(mt.ok < 40, `${mt.ok}`);
  assert.ok(Engine.findings(g, st).some(([c, t]) => c === 'warn' && /A is dropping/.test(t)));
});

test('engine alone: an async hand-off ends the sync path (1 ms) and the callee works off a buffer', () => {
  const m = parse(`u = person "U"\ns = softwareSystem "S" {\n  a = container "A" "" "" ${P({ 'd.latency.max': '10' })}\n  b = container "B" "" "" ${P({ 'd.latency.max': '900' })}\n}\nu -> a "calls"\na -> b "sends" ${P({ 'd.interaction': 'async' })}`);
  const { mt, g, st } = tinyRun(m);
  assert.ok(Math.abs(mt.lat - 11) < 1, `${mt.lat}`);
  assert.ok(g.edges.find(e => e.src === 'a').handoff && g.asyncTarget.has('b'));
  assert.ok(st.s.b.backlog < 1);
});

test('engine alone: the engine reads rules and parameters, a kind of its own works with no engine change', () => {
  const kinds = Kinds.create({ ...TINY, slow: { label: 'Slow', rule: 'passThrough', infer: { label: 'slow', pattern: 'slowpoke' }, params: { ...TINY.box.params, latency: { ...TINY.box.params.latency, default: 500 } } } });
  const m = parse(`u = person "U"\ns = softwareSystem "S" {\n  a = container "A" "" "slowpoke"\n}\nu -> a "calls"`);
  const g = Engine.build(m, kinds), st = Engine.newState(g);
  for (let i = 0; i < 300; i++) Engine.step(g, st);
  assert.equal(g.byId.get('a').kind, 'slow');
  assert.ok(Math.abs(Engine.metrics(g, st).lat - 500) < 1);
});

// ---------- each named rule alone ----------
const node = (rule, params, name = 'N') => ({ id: 'n', name, rule, params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'object' ? v : { value: v }])) });
const ctx = (over = {}) => ({ p: (n, k) => (n.params[k] ? n.params[k].value : 0), fmt: Engine.fmt, kids: [], async: false, MAXMS: 5000, ...over });

test('rule passThrough: capacity per tick, and a buffer of one second (thirty for an async target)', () => {
  const R = Kinds.RULES.passThrough, n = node(R, { capacity: 100 });
  assert.deepEqual(R.serve(n, {}, 0, 0.1, ctx()), { cap: 10, buf: 100 });
  assert.deepEqual(R.serve(n, {}, 0, 0.1, ctx({ async: true })), { cap: 10, buf: 3000 });
});

test('rule source: unlimited, no buffer, no latency of its own', () => {
  const R = Kinds.RULES.source;
  assert.equal(R.source, true);
  assert.deepEqual(R.serve(node(R, { rps: 5 }), {}, 0, 0.1, ctx()), { cap: Infinity, buf: 0 });
});

test('rule rateLimit429: rejects only what is above the limit, and says so', () => {
  const R = Kinds.RULES.rateLimit429, n = node(R, { rateLimit: 50, capacity: 1000 });
  assert.equal(R.throttle(n, 4, 0.1, ctx()), 0);          // 40 req/s is under 50
  assert.ok(Math.abs(R.throttle(n, 10, 0.1, ctx()) - 5) < 1e-9);   // 100 req/s: 50 above
  assert.equal(R.throttle(node(R, { rateLimit: 0 }), 99, 0.1, ctx()), 0, 'a limit of 0 is off');
  assert.deepEqual(R.serve(n, {}, 0, 0.1, ctx()), { cap: 100, buf: 1000 }, 'serves like passThrough');
  assert.match(R.report(n, { thr: 30 }, ctx()).rows[0][1], /rejecting 30 req\/s with 429 \(rate limit 50\/s per key\)/);
  assert.deepEqual(R.report(n, { thr: 0.2 }, ctx()).rows, []);
});

test('rule workerPull: drains at the speed of the consumers it feeds, holds up to its buffer, a hand-off costs 1 ms', () => {
  const R = Kinds.RULES.workerPull, q = node(R, { buffer: 500 });
  const kids = [node(Kinds.RULES.passThrough, { capacity: 100 }), node(Kinds.RULES.passThrough, { capacity: 50 }), { ...node(Kinds.RULES.passThrough, { capacity: 999 }), down: true }];
  assert.deepEqual(R.serve(q, {}, 0, 0.1, ctx({ kids })), { cap: 15, buf: 500 });
  assert.deepEqual(R.latency(q, { fail: 0.25 }, ctx()), { L: 1, S: 0.75 });
  assert.equal(R.buffers, true); assert.equal(R.unit, 'msgs');
});

test('rule slotPool: slots = concurrency x clusters, a size step halves the query time and doubles credits, idle suspends, a query resumes', () => {
  const R = Kinds.RULES.slotPool;
  const params = (size, clusters = 2) => ({ size: { value: size, options: [{ credits: 1 }, { credits: 2 }, { credits: 4 }, { credits: 8 }] }, clusters, concurrency: 8, queryTime: 2, autoSuspend: 60, resume: 2 });
  const s = { backlog: 0, inR: 0 };
  let out = R.serve(node(R, params(0)), s, 0.5, 0.1, ctx());
  assert.equal(s.qt, 2); assert.equal(s.clusters, 1);           // 8 slots / 2 s = 4 q/s per cluster; 5 q/s asked, backlog 0: need 1
  assert.ok(Math.abs(out.cap - 0.4) < 1e-9 && s.credits === 1);
  const s2 = { backlog: 0, inR: 100 };
  R.serve(node(R, params(2)), s2, 1, 0.1, ctx());
  assert.equal(s2.qt, 0.5, 'size 2 is a quarter of the query time');
  assert.equal(s2.clusters, 2, 'capped at max clusters'); assert.equal(s2.credits, 8, '4 credits x 2 clusters');
  const idle = { backlog: 0, inR: 0 }, n = node(R, params(0));
  for (let i = 0; i < 601; i++) R.serve(n, idle, 0, 0.1, ctx());
  assert.equal(idle.susp, true); assert.equal(idle.credits, 0);
  R.serve(n, idle, 0.1, 0.1, ctx());
  assert.equal(idle.susp, false); assert.ok(idle.resumeLeft > 0 && idle.resumeLeft <= 2);
  assert.equal(R.serve(n, idle, 0.1, 0.1, ctx()).cap, 0, 'no capacity while resuming');
  assert.match(R.report(n, { ...idle, susp: true }, ctx()).rows[0][1], /is suspended/);
  const cold = { susp: false, backlog: 5, credits: 3 }; R.coldStart(cold); assert.deepEqual([cold.susp, cold.backlog, cold.credits], [true, 0, 0]);
  assert.equal(R.cost(n, { credits: 4 }), 4);
});

test('an unknown rule or converter in a kind table is refused, naming it', () => {
  assert.throws(() => Kinds.create({ x: { label: 'X', rule: 'nope', params: {} } }), /kind x: unknown rule "nope"/);
  assert.throws(() => Kinds.create({ x: { label: 'X', rule: 'passThrough', params: { a: { min: 0, max: 1, step: 1, unit: '', default: 0, label: 'A', model: { prop: 'd.x', map: 'nope' } } } } }), /unknown converter "nope"/);
});

// ---------- kinds loaded from the real metamodel ----------
test('the metamodel kinds are what Play always had: every d.kind value has a kind, rule and params', () => {
  const T = MM.load().KINDS, enumValues = MM.load().SPECS.element['d.kind'].v;
  assert.deepEqual(Object.keys(T).sort(), [...enumValues].sort(), 'd.kind values and kinds: say the same');
  const kinds = Kinds.fromMetamodel(MM.load());
  for (const n of kinds.names) assert.ok(kinds.rule(n), n);
  assert.deepEqual(Object.keys(T.snowflake.params), ['size', 'clusters', 'concurrency', 'queryTime', 'autoSuspend', 'resume', 'callOverhead', 'workPerRow']);
  assert.deepEqual([T.service.params.capacity.default, T.service.params.latency.default, T.service.params.errors.default], [300, 40, 0.5]);
  assert.deepEqual(T.snowflake.params.size.options.map(o => [o.label, o.credits]), [['XS', 1], ['S', 2], ['M', 4], ['L', 8]]);
  assert.equal(kinds.rule('queue'), Kinds.RULES.workerPull); assert.equal(kinds.rule('apim'), Kinds.RULES.rateLimit429);
});

test('a metamodel kinds: section with a bad shape fails at load, naming it', () => {
  const data = JSON.parse(JSON.stringify(require('../renderer/metamodel-data.js')));
  data.kinds.service.params.latency.default = 99999;
  assert.throws(() => MM.build(data), /kinds service param latency: needs min <= default <= max/);
  const d2 = JSON.parse(JSON.stringify(require('../renderer/metamodel-data.js'))); d2.kinds.service.rule = '';
  assert.throws(() => MM.build(d2), /kinds service: field "rule"/);
});

// ---------- scenarios.evaluate ----------
const gw = () => parse(`u = person "U"\ns = softwareSystem "S" {\n  a = container "Fares API" "" "" ${P({ 'd.latency.max': '100' })}\n  b = container "Db" "" "" ${P({ 'd.latency.max': '50', 'd.availability': '0.99' })}\n}\nu -> a "calls"\na -> b "reads"`);
const scen = (id, artifact, attribute, measure) => ({ id, artifact, attribute, measure });

test('scenarios.evaluate: latency met and not met, in ms and in s, with the path it judged', () => {
  const rt = Runtime.load({ model: gw(), scenarios: [
    scen('L1', 'Fares API', 'latency', { metric: 'p95_latency', op: '<=', value: 200, unit: 'ms' }),
    scen('L2', 'Fares API', 'latency', { metric: 'latency', op: '<=', value: 0.1, unit: 's' }),
    scen('L3', 'U', 'latency', { metric: 'latency', op: '<=', value: 200 }),
  ] });
  run(rt, 30);
  const a = rt.evaluate('L1'), b = rt.evaluate('L2'), c = rt.evaluate('L3');
  assert.equal(a.status, 'met'); assert.ok(Math.abs(a.value - 150) < 2, `${a.value}`); assert.deepEqual(a.path, ['Fares API', 'Db']);
  assert.match(a.why, /not a percentile/);
  assert.equal(b.status, 'not-met'); assert.match(b.why, /wanted <= 100 ms/);
  assert.equal(c.status, 'met'); assert.deepEqual(c.path, ['U', 'Fares API', 'Db']);
});

test('scenarios.evaluate: availability met and not met', () => {
  const rt = Runtime.load({ model: gw(), scenarios: [
    scen('A1', 'Fares API', 'availability', { metric: 'availability', op: '>=', value: 95 }),
    scen('A2', 'Fares API', 'availability', { metric: 'availability', op: '>=', value: 99.9 }),
  ] });
  run(rt, 60);
  assert.equal(rt.evaluate('A1').status, 'met');
  const b = rt.evaluate('A2'); assert.equal(b.status, 'not-met'); assert.ok(b.value > 97 && b.value < 99.9, `${b.value}`);
});

test('scenarios.evaluate: unknown says why instead of passing or failing', () => {
  const rt = Runtime.load({ model: gw(), scenarios: [
    scen('N0', 'Fares API', 'latency', { metric: 'p95', op: '<=', value: 1 }),
    scen('N1', 'Ghost', 'latency', { metric: 'latency', op: '<=', value: 1 }),
    scen('N2', 'Fares API', 'security', { metric: 'mfa', op: '>=', value: 1 }),
    { id: 'N3', artifact: 'Fares API', attribute: 'latency' },
  ] });
  assert.match(rt.evaluate('N0').why, /not run yet/);
  run(rt, 5);
  assert.match(rt.evaluate('N1').why, /not in the model/);
  assert.match(rt.evaluate('N2').why, /does not measure "mfa"/);
  assert.match(rt.evaluate('N3').why, /no numeric measure/);
  assert.equal(rt.evaluate('nope').status, 'unknown');
  for (const id of ['N1', 'N2', 'N3']) assert.equal(rt.evaluate(id).status, 'unknown');
  assert.equal(rt.evaluate('N0').status, 'not-met', 'once it has run, a 1 ms target is not met');
  assert.equal(Scenarios.evaluate(rt, null).status, 'unknown');
});

// ---------- per-item calls, sweep, long runs, poll against push ----------
// A shop: Shopper -> Web UI -> Orders API -> Warehouse (import edge, calls/fanout from the caller), Nightly Import -> Warehouse, Web UI -> Orders API status.
const shop = ({ calls = 'per-item', fanout = 'sequential', notify = 'poll', every = 10, extra = '', wh = '' } = {}) => parse(`u = person "Shopper"
s = softwareSystem "Shop" {
  ui = container "Web UI" "" "React" ${P({ 'd.latency.max': '20' })}
  api = container "Orders API" "" ".NET" ${P({ 'd.latency.max': '30' })}
  wh = container "Warehouse" "" "Snowflake" ${wh}
  imp = container "Nightly Import" "" ""
}
u -> ui "uses"
ui -> api "import rows" ${P({ 'd.calls': calls, 'd.fanout': fanout, ...JSON.parse(extra || '{}') })}
api -> wh "calls sproc"
imp -> wh "loads"
${notify ? `ui -> api "status" ${P({ 'd.notify': notify, 'd.poll.interval': every })}` : ''}`);
const WH = P({ 'd.latency.max': '1500' });

test('per-item calls: sequential time adds up, one batch call is overhead plus rows x work', () => {
  const rt = load(shop());
  const o = Kinds.paramsOf(rt.kinds, 'snowflake'), call = o.callOverhead.def, work = o.workPerRow.def;
  const one = rt.action({ items: 1 }).ms, rows = n => rt.action({ items: n }), batch = n => rt.action({ items: n, batch: true });
  assert.equal(one, 20 + 30 + call + work, 'one row: UI + API own latency + one call');
  assert.ok(Math.abs(rows(50).ms - (20 + 50 * (one - 20))) < 1e-6, 'sequential: the UI once, then N x (API + one call)'); assert.equal(rows(50).calls, 1 + 1 + 50 * 2, 'user, UI, then API and warehouse once per row');
  assert.ok(Math.abs(batch(50).ms - (20 + 30 + call + 50 * work)) < 1e-6, 'batch: one call, N rows');
  assert.ok(rows(500).ms > 100 * batch(500).ms / 4, 'at 500 rows the per-row route is far slower');
  assert.equal(batch(500).calls, 4, 'user, UI, API, warehouse: one call each');
});

test('per-item calls: once with items is one call carrying them, parallel is bounded by the callee slots', () => {
  const once = load(shop({ calls: 'once' })), par = load(shop({ fanout: 'parallel', wh: WH }));
  assert.equal(once.action({ items: 500 }).ms, once.action({ items: 500, batch: true }).ms, 'a once edge is already a batch');
  const slots = 8, one = par.action({ items: 1 }).ms, seq = load(shop()).action({ items: 64 }).ms;
  assert.ok(Math.abs(par.action({ items: 64 }).ms - (20 + Math.ceil(64 / slots) * (one - 20))) < 1e-6, 'parallel is waves of the callee slots');
  assert.ok(par.action({ items: 64 }).ms < seq, 'faster than sequential, not free');
  assert.ok(par.action({ items: 64 }).ms > par.action({ items: 1 }).ms, 'bounded by slots, not unlimited');
});

test('actions leave the old behaviour alone: the latency of a call with no items is as before', () => {
  const a = load(shop()), b = load(shop(), { wh: { callOverhead: 0, workPerRow: 0 } }); run(a, 20); run(b, 20);
  assert.equal(a.call('wh').L, b.call('wh').L, 'queryTime still drives the call latency, callOverhead and workPerRow only the action');
  assert.deepEqual(a.metrics(), b.metrics());
});

test('sweep: per row count, as modelled and as a batch; deterministic and pure', () => {
  const rt = load(shop()), a = rt.sweep({ items: [1, 10, 50, 100, 500, 1000] }), b = rt.sweep({ items: [1, 10, 50, 100, 500, 1000] });
  assert.deepEqual(a, b); assert.deepEqual(a.rows.map(r => r.items), [1, 10, 50, 100, 500, 1000]);
  const [r1, , r50, , r500] = a.rows;
  assert.ok(Math.abs(r1.ms - r1.batchMs) < 1e-9, 'one row: the same either way');
  assert.ok(r500.ms / r50.ms > 9 && r500.ms / r50.ms < 10.1, 'sequential grows with N');
  assert.ok(r500.batchMs < r500.ms / 20 && r50.batchMs < r50.ms / 5);
  assert.deepEqual(a.edges.map(e => [e.name, e.fanout]), [['Web UI → Orders API', 'sequential']]);
  assert.equal(rt.state.t, 0, 'the sweep does not run the sim');
  assert.deepEqual(load(shop({ calls: 'once' })).sweep({ items: [500] }).edges, []);
  assert.equal(rt.sweep().rows.length, 6, 'default counts');
});

test('sweep carries the quality scenarios that give a time for a count, for the threshold line', () => {
  const rt = Runtime.load({ model: shop(), scenarios: [scen('QAS-drop', 'Shopper', 'performance', { metric: 'latency', items: 500, op: '<=', value: 3, unit: 's' })] });
  assert.deepEqual(rt.sweep({ items: [500] }).limits, [{ id: 'QAS-drop', items: 500, ms: 3000, op: '<=', artifact: 'Shopper' }]);
  assert.equal(rt.evaluate('QAS-drop').status, 'not-met');
  assert.match(rt.evaluate('QAS-drop').why, /500 items from Shopper takes .* ms in .* calls; wanted <= 3,000 ms/);
  const batch = Runtime.load({ model: shop({ calls: 'once' }), scenarios: rt.scenarios });
  assert.equal(batch.evaluate('QAS-drop').status, 'met', 'the same scenario is met once the edge is a batch');
});

test('a long run holds slots of what it calls, so other calls to it queue behind it', () => {
  const rt = load(shop({ wh: P({ 'd.instances': '1' }) })), idle = rt.action({ items: 1 }).ms;
  assert.equal(rt.graph.byId.get('imp').kind, 'job'); assert.match(rt.graph.byId.get('imp').why, /job, from name/);
  assert.equal(rt.startRuns(), 1);
  assert.equal(rt.state.s.wh.held, 8, 'it holds its slots on the warehouse');
  assert.ok(Math.abs(rt.action({ items: 1 }).ms - idle - 7.5 * 60 * 1000) < 1, 'every slot held: the call waits for the run to end (mean of 5 and 10 min)');
  run(rt, 60);
  assert.ok(rt.state.s.imp.runLeft < 7.5 * 60 - 59.9, 'the run counts down');
  assert.ok(rt.findings().some(f => /holds 8 slots/.test(f[1])) && rt.findings().some(f => /slots are held by a long run/.test(f[1])));
  const few = load(shop({ wh: P({ 'd.instances': '2' }) })); few.startRuns();
  assert.ok(few.action({ items: 1 }).ms < idle + 100, 'a second cluster leaves free slots: no wait');
  rt.state.s.imp.runLeft = 0.05; run(rt, 1);
  assert.equal(rt.state.s.wh.held, 0, 'let go when it ends');
});

test('runs at once: N runs hold N x slots of what they call, and the texts say so', () => {
  const rt = load(shop({ wh: P({ 'd.instances': '1' }) }), { imp: { runs: 3, slots: 8 } });
  rt.startRuns();
  assert.equal(rt.state.s.wh.held, 24);
  const n = rt.graph.byId.get('imp'), c = { p: (x, k) => x.params[k].value, fmt: Engine.fmt };
  assert.match(n.rule.live(n, { runLeft: 270 }, c), /^Running 3 at once, 4\.5 min left, holding 24 slots of what it calls$/);
  assert.match(n.rule.report(n, { runLeft: 270 }, c).rows[0][1], /: 3 runs at once for 4\.5 more min hold 24 slots of what it calls$/);
  const one = load(shop()).graph.byId.get('imp');
  assert.equal(one.rule.live(one, { runLeft: 270 }, c), 'Running, 4.5 min left, holding 8 slots of what it calls');
  assert.match(one.rule.report(one, { runLeft: 270 }, c).rows[0][1], / is running for 4\.5 more min and holds 8 slots of what it calls$/);
});

test('poll or push: who is told when a run ends, the polls made and whether the window must stay open', () => {
  const poll = load(shop({ every: 10 })).job(), push = load(shop({ notify: 'push' })).job(), none = load(shop({ notify: null })).job();
  assert.equal(poll.name, 'Nightly Import'); assert.deepEqual([poll.minS, poll.maxS, poll.meanS], [300, 600, 450]);
  assert.equal(poll.notify.mode, 'poll'); assert.equal(poll.notify.mustStayOpen, true); assert.equal(poll.notify.polls, 45);
  assert.ok(poll.notify.delayMs >= 10000 && poll.notify.delayMs < 11000, 'up to one interval, plus the poll call');
  assert.equal(poll.notify.edge, 'Web UI → Orders API'); assert.deepEqual(poll.notify.touches, ['Warehouse']);
  assert.ok(poll.notify.pollMsDuringRun > poll.notify.pollMs * 100, 'a poll to the warehouse waits behind the run that holds every slot');
  assert.equal(push.notify.mustStayOpen, false); assert.equal(push.notify.polls, 0); assert.ok(push.notify.delayMs < 1000);
  assert.equal(none.notify, null);
  assert.equal(load(shop({ every: 2 })).job().notify.polls, 225, 'a shorter interval polls more');
  assert.equal(load(shop({ extra: '{}', every: 10 })).job().notify.interval, 10);
});

test('the poll follows the model: a status edge that does not reach the warehouse does not load it', () => {
  const m = parse(`u = person "U"\ns = softwareSystem "S" {\n  ui = container "Web UI" "" ""\n  st = container "Status Cache" "" "" ${P({ 'd.latency.max': '5' })}\n  wh = container "Warehouse" "" "Snowflake"\n  imp = container "Nightly Import" "" ""\n}\nu -> ui "uses"\nui -> st "status" ${P({ 'd.notify': 'poll' })}\nimp -> wh "loads"`);
  const j = load(m).job();
  assert.deepEqual(j.notify.touches, []); assert.equal(j.notify.interval, 10, 'default interval'); assert.ok(j.notify.pollMsDuringRun < 100);
});

test('quality scenarios: a drop of N rows within a time, told within a time of the end of a run', () => {
  const rt = Runtime.load({ model: shop({ every: 10 }), scenarios: [
    scen('Q1', 'Shopper', 'performance', { metric: 'latency', items: 500, op: '<=', value: 3, unit: 's' }),
    scen('Q2', 'Nightly Import', 'responsiveness', { metric: 'notification delay after the job ends', op: '<=', value: 5, unit: 's' }),
    scen('Q3', 'Nightly Import', 'responsiveness', { metric: 'notification delay after the job ends', op: '<=', value: 15, unit: 's' }),
    scen('Q4', 'Warehouse', 'responsiveness', { metric: 'told', op: '<=', value: 5, unit: 's' }),
  ] });
  assert.equal(rt.evaluate('Q1').status, 'not-met'); assert.equal(rt.evaluate('Q2').status, 'not-met'); assert.equal(rt.evaluate('Q3').status, 'met');
  assert.equal(rt.evaluate('Q4').status, 'unknown');
  const push = Runtime.load({ model: shop({ notify: 'push' }), scenarios: rt.scenarios });
  assert.equal(push.evaluate('Q2').status, 'met');
  const quiet = Runtime.load({ model: shop({ notify: null }), scenarios: rt.scenarios });
  assert.equal(quiet.evaluate('Q2').status, 'unknown'); assert.match(quiet.evaluate('Q2').why, /d\.notify/);
});

test('the toolbox presses: a run starts from the scenario, Drop N rows needs no state', () => {
  const rt = load(shop());
  assert.equal(rt.press('droprows'), true); assert.equal(rt.state.s.imp.runLeft || 0, 0);
  assert.equal(rt.press('jobleave'), true); assert.equal(rt.state.s.imp.runLeft, 450);
});

test('metamodel: d.calls, d.fanout, d.notify and d.poll.interval are relationship properties; job is a kind', () => {
  const sp = MM.load().SPECS.relationship;
  assert.deepEqual(sp['d.calls'].v, ['once', 'per-item']); assert.deepEqual(sp['d.fanout'].v, ['sequential', 'parallel']);
  assert.deepEqual(sp['d.notify'].v, ['poll', 'push']); assert.equal(sp['d.poll.interval'].k, 'int');
  assert.equal(MM.load().KINDS.job.rule, 'longJob');
  assert.equal(Core.check(shop()).filter(d => d.code === 'DC000').length, 0, 'the new properties are known to the checker');
});

// ---------- the engine stays free of kind names ----------
test('the engine source names no kind: what a kind is lives in the metamodel and the rules', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../renderer/runtime/engine.js'), 'utf8');
  const names = [...Object.keys(MM.load().KINDS), 'Snowflake', 'Azure', 'Service Bus'];
  for (const n of names) assert.ok(!new RegExp(`\\b${n}\\b`, 'i').test(src), `engine.js mentions "${n}"`);
});

test('the notify delay after a job ends is the same at the start and in the middle of the run', () => {
  const rt = load(shop({ every: 10 })), t0 = rt.job().notify;
  rt.startRuns(); for (let i = 0; i < 600; i++) rt.step();   // 60 s into the run, slots held
  const mid = rt.job().notify;
  assert.equal(mid.delayMs, t0.delayMs, 'the delay does not depend on when it is read');
  assert.ok(mid.delayMs <= 10 * 1000 + 1000, 'at most the interval plus one idle poll');
  assert.equal(mid.pollMs, t0.pollMs); assert.ok(mid.queuedMs > 0, 'a poll made during the run is a separate, queued cost');
});

test('job(): each job takes the notify edge tied to it, not the first one in the graph', () => {
  const m = parse(`u = person "U"
s = softwareSystem "S" {
  ui = container "UI" "" ""
  a = container "Nightly Import A" "" ""
  b = container "Nightly Import B" "" ""
  wa = container "Store A" "" ""
  wb = container "Store B" "" ""
}
u -> ui "uses"
a -> wa "loads"
b -> wb "loads"
ui -> wa "poll A" ${P({ 'd.notify': 'poll', 'd.poll.interval': '10' })}
ui -> wb "push B" ${P({ 'd.notify': 'push' })}`);
  const rt = load(m), ja = rt.job({ id: 'a' }), jb = rt.job({ id: 'b' });
  assert.equal(ja.notify.edge, 'UI → Store A'); assert.equal(ja.notify.mode, 'poll');
  assert.equal(jb.notify.edge, 'UI → Store B'); assert.equal(jb.notify.mode, 'push');
  assert.equal(rt.job({ edge: jb.notify.edgeId }).id, 'b');
});

test('a parallel fan-out behind a holder of every slot: wait once, then rows / all slots', () => {
  const idle = load(shop({ fanout: 'parallel', wh: P({ 'd.instances': '1' }) })).action({ items: 1 }).ms;
  const rt = load(shop({ fanout: 'parallel', wh: P({ 'd.instances': '1' }) })); rt.startRuns();
  assert.equal(rt.state.s.wh.held, 8);
  const call = idle - 20;   // one row through API and warehouse, with the UI once on top
  assert.ok(Math.abs(rt.action({ items: 500 }).ms - (20 + 7.5 * 60 * 1000 + Math.ceil(500 / 8) * call)) < 1);
});
