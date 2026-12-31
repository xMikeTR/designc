// Play mode: the pure runtime simulation of a design (renderer/play.js). Uncalibrated by design; these pin the behaviour, not the numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Play = require('../renderer/play.js');

const P = o => `{\n properties {\n${Object.entries(o).map(([k, v]) => `  "${k}" "${v}"`).join('\n')}\n }\n}`;
const parse = body => { const m = Core.parse(`workspace { model {\n${body}\n} }`); assert.deepEqual(m.errors, []); return m; };
const run = (sim, state, secs) => { for (let i = 0; i < secs / Play.DT; i++) Play.step(sim, state); };
const settle = (m, secs = 60, over) => { const sim = Play.fromModel(m, over), st = Play.newState(sim); run(sim, st, secs); return { sim, st, mt: Play.metrics(sim, st) }; };
const kindOf = (sim, id) => sim.byId.get(id).kind;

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
  const sim = Play.fromModel(m);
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
  assert.equal(kindOf(Play.fromModel(m), 'a'), 'service');
});

test('model properties override the kind defaults and the parameter says where it came from', () => {
  const m = parse(`u = person "U"
s = softwareSystem "S" {
  a = container "A" "" "" ${P({ 'd.latency.max': '120', 'd.instances': '4', 'd.availability': '0.98' })}
  b = container "B" "" ""
}
u -> a "calls"
a -> b "calls"`);
  const { params } = Play.fromModel(m).byId.get('a');
  assert.deepEqual([params.latency.value, params.latency.from], [120, 'model']);
  assert.deepEqual([params.capacity.value, params.capacity.from], [4 * Play.SPECS.service.params.capacity.def, 'model']);
  assert.deepEqual([params.errors.value, params.errors.from], [2, 'model']);
  const b = Play.fromModel(m).byId.get('b').params;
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
  assert.ok(Play.findings(slow.sim, slow.st).some(([l, t]) => l === 'warn' && /d\.timeout/.test(t)));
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
  assert.ok(Play.findings(over.sim, over.st).some(([, t]) => /429/.test(t)));
});

const wh = () => parse(`u = person "U"
s = softwareSystem "S" {
  api = container "API" "" ""
  sf = container "Warehouse" "" "Snowflake"
}
u -> api "calls"
api -> sf "queries"`);

test('Snowflake: a cold start pays the resume delay, then it recovers', () => {
  const sim = Play.fromModel(wh(), { u: { rps: 2 } }), st = Play.newState(sim);
  run(sim, st, 30);
  const warm = Play.metrics(sim, st).lat;
  Play.coldStart(st);
  assert.equal(st.s.sf.susp, true);
  Play.step(sim, st);
  const cold = Play.metrics(sim, st).lat;
  assert.ok(cold > warm + 1500, `cold ${cold} warm ${warm}`);
  assert.ok(st.s.sf.resumeLeft > 0);
  run(sim, st, 20);
  assert.ok(st.s.sf.resumeLeft === 0 && !st.s.sf.susp);
  assert.ok(Math.abs(Play.metrics(sim, st).lat - warm) < 200, 'back to warm latency');
  assert.ok(Play.metrics(sim, st).cost >= 1);
});

test('Snowflake suspends by itself when idle and bigger sizes cut the query time', () => {
  const small = settle(wh(), 30, { u: { rps: 2 } }).mt.lat, big = settle(wh(), 30, { u: { rps: 2 }, sf: { size: 3 } }).mt.lat;
  assert.ok(big < small, `${big} vs ${small}`);
  const sim = Play.fromModel(wh(), { u: { rps: 0 } }), st = Play.newState(sim);
  run(sim, st, 70);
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
  const sim = Play.fromModel(m, over), a = sim.byId.get('a');
  assert.deepEqual([a.params.latency.value, a.params.latency.from], [400, 'sandbox']);
  assert.equal(a.params.capacity.from, 'sandbox');
  assert.equal(a.down, true);
  assert.equal(JSON.stringify([[...m.elements.entries()].map(([k, e]) => [k, e.props, [...e.tags]]), m.rels]), before);
  assert.equal(JSON.stringify(over), snap);
  assert.equal(Play.fromModel(m).byId.get('a').params.latency.value, 50, 'a fresh graph without overrides is the model again');
});

test('a model with no person has nothing to run and says so', () => {
  const m = parse('s = softwareSystem "S" {\n a = container "A"\n}');
  const sim = Play.fromModel(m), st = Play.newState(sim); run(sim, st, 2);
  assert.ok(Number.isNaN(Play.metrics(sim, st).lat));
  assert.ok(Play.findings(sim, st).some(([l]) => l === 'bad'));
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
  const sim = Play.fromModel(m);
  assert.equal(kindOf(sim, 'a'), 'queue'); assert.match(sim.byId.get('a').why, /from d\.kind$/); assert.equal(sim.byId.get('a').explicit, true);
  assert.equal(kindOf(sim, 'b'), 'apim'); assert.equal(sim.byId.get('b').explicit, false);
  assert.equal(kindOf(sim, 'c'), 'service');
});

test('traffic x3 triples what the clients send', () => {
  const m = parse(`u = person "User"\ns = softwareSystem "S" {\n  a = container "Api" "" ".NET"\n}\nu -> a "calls"`);
  const sim = Play.fromModel(m), one = Play.newState(sim), three = Play.newState(sim); three.mult = 3;
  run(sim, one, 30); run(sim, three, 30);
  assert.ok(Math.abs(one.s.a.inR - 20) < 1 && Math.abs(three.s.a.inR - 60) < 3, `${one.s.a.inR} ${three.s.a.inR}`);
  assert.ok(Play.metrics(sim, three).thr > 2.5 * Play.metrics(sim, one).thr);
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
  const sim = Play.fromModel(m, { api: { capacity: 900, latency: 120.4, errors: 2 }, wh: { clusters: 3, queryTime: 2.5, size: 1 }, gw: { rateLimit: 80 } });
  const k = (id, key) => Play.keep(sim, id, key, { rps: 20 });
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
  assert.equal(Play.delta('lat', 100, 150).cls, 'worse'); assert.equal(Play.delta('lat', 100, 50).cls, 'better');
  assert.equal(Play.delta('ok', 99, 90).cls, 'worse'); assert.equal(Play.delta('thr', 10, 30).cls, 'better');
  assert.equal(Play.delta('lat', 100, 100).cls, 'same');
  assert.equal(Play.delta('lag', 5, Infinity).cls, 'worse'); assert.equal(Play.delta('lag', Infinity, 5).cls, 'better');
});

test('the scenario toolbox is data: the view\'s controls come from Play.SCENARIOS', () => {
  const ctl = Play.scenarioControls();
  assert.deepEqual(ctl.map(c => c.id), Play.SCENARIOS.map(s => s.id));
  assert.deepEqual(ctl.map(c => c.label), Play.SCENARIOS.map(s => s.label));
  assert.deepEqual(ctl.map(c => c.id), ['traffic3', 'coldstart']);
  for (const c of ctl) assert.ok(c.what && ['toggle', 'once'].includes(c.mode));
  const m = parse(`u = person "User"\ns = softwareSystem "S" {\n  w = container "Wh" "" "Snowflake"\n}\nu -> w "q"`);
  const sim = Play.fromModel(m), st = Play.newState(sim), on = new Set();
  Play.runScenario('traffic3', st, on); assert.equal(st.mult, 3); assert.ok(on.has('traffic3'));
  Play.runScenario('traffic3', st, on); assert.equal(st.mult, 1);
  run(sim, st, 5); Play.runScenario('coldstart', st, on); assert.equal(st.s.w.susp, true);
});
