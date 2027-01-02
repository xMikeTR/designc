// Caching in Play (renderer/runtime/cache.js, wired into engine, actions, overlay, screens, explore) and DC017. Pure, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const CA = require('../renderer/runtime/cache.js');
const Ex = require('../renderer/runtime/explore.js');
const Overlay = require('../renderer/runtime/overlay.js');
const V = require('../renderer/runtime/variants.js');

const P = o => `{ properties { ${Object.entries(o).map(([k, v]) => `"${k}" "${v}"`).join(' ')} } }`;
const parse = body => { const m = Core.parse(`workspace { model {\n${body}\n} }`); assert.deepEqual(m.errors, []); return m; };
const run = (rt, secs) => { for (let i = 0; i < secs / Runtime.DT; i++) rt.step(); };
const SHARED = { 'd.cache': 'shared', 'd.cache.ttl': 300, 'd.cache.keys': 200 };
const MEMORY = { ...SHARED, 'd.cache': 'memory' };
// a client at 20 req/s -> Api (instances) -> Warehouse, the arrow Api -> Warehouse carrying `cache`
const reads = (cache, inst = 1) => parse(`u = person "U"
s = softwareSystem "S" {
  api = container "Api" "" "" ${P({ 'd.instances': inst })}
  wh = container "Warehouse" "" "Snowflake"
}
u -> api "calls"
api -> wh "reads" ${P(cache)}`);
const play = (m, secs = 600, over = { u: { rps: 20 } }) => { const rt = Runtime.load({ model: m, overrides: over }); run(rt, secs); return rt; };
const edgeOf = rt => rt.graph.edges.find(e => e.src === 'api' && e.dst === 'wh');
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);

test('20 req/s over 200 keys with a 300 s ttl: about 97% shared and 88% in memory on 4 instances, and the warehouse gets the misses only', () => {
  const sh = play(reads(SHARED)), me = play(reads(MEMORY, 4));
  near(sh.state.e[edgeOf(sh).id].hit, 0.9676, 0.002);
  near(me.state.e[edgeOf(me).id].hit, 0.8818, 0.002);
  near(sh.state.s.wh.inR, 0.65, 0.02);
  near(me.state.s.wh.inR, 2.35, 0.05);
});

test('keys or ttl missing: the hit rate is unknown, shown as "?", and every number equals the uncached design', () => {
  const plain = play(reads({})), noKeys = play(reads({ 'd.cache': 'shared', 'd.cache.ttl': 300 })), noTtl = play(reads({ 'd.cache': 'shared', 'd.cache.keys': 200 }));
  for (const rt of [noKeys, noTtl]) {
    const e = edgeOf(rt);
    assert.equal(CA.label(e, rt.state.e[e.id], 20)[0].replace(/\s*·.*/, ''), 'cache ?');
    assert.equal(rt.state.s.wh.inR, plain.state.s.wh.inR);
    assert.deepEqual(rt.metrics(), plain.metrics());
    assert.equal(rt.action({ from: 'api', items: 1 }).ms, plain.action({ from: 'api', items: 1 }).ms);
  }
});

test('a design without d.cache: no cache state, no cache text, the same numbers as a design that only has a legacy d.cached', () => {
  const plain = play(reads({})), legacy = play(reads({ 'd.cached': 'yes' }));
  const e = edgeOf(plain);
  assert.equal(plain.state.e[e.id].hit, undefined);
  assert.deepEqual(CA.label(e, plain.state.e[e.id], 20), []);
  assert.deepEqual(legacy.metrics(), plain.metrics());
  assert.equal(legacy.state.s.wh.inR, plain.state.s.wh.inR);
  assert.equal(plain.action({ from: 'api', items: 1 }).cachedMs, null);
});

test('a stated d.cache.hit wins over the estimate, and is labelled stated', () => {
  const rt = play(reads({ 'd.cache': 'shared', 'd.cache.hit': 50 }), 60), e = edgeOf(rt);
  near(rt.state.e[e.id].hit, 0.5, 0.001);
  near(rt.state.s.wh.inR, 10, 0.2);
  assert.match(CA.label(e, rt.state.e[e.id], 20)[0], /cache 50% \(stated\)/);
});

test('an arrow that writes, or is async, is not cached: the property is ignored there (and DC017 says so)', () => {
  const w = play(reads({ ...SHARED, 'd.writes': 'Order' })), plain = play(reads({ 'd.writes': 'Order' }));
  assert.equal(w.state.s.wh.inR, plain.state.s.wh.inR);
  const f = Core.check(reads({ ...SHARED, 'd.writes': 'Order' })).filter(x => x.code === 'DC017');
  assert.equal(f.length, 1); assert.match(f[0].msg, /arrow that writes/);
  assert.equal(Core.check(reads({ ...SHARED, 'd.interaction': 'async' })).filter(x => x.code === 'DC017' && /async/.test(x.msg)).length, 1);
});

test('the label says what kind of number it is and how old an answer can be; the popover gives cached and not-cached time and the calls saved', () => {
  const rt = play(reads(SHARED), 60), e = edgeOf(rt);
  assert.equal(CA.label(e, rt.state.e[e.id], 20)[0], 'cache 97% (estimated) · up to 5 min old');
  const html = Overlay.popoverHtml(rt, { type: 'edge', id: e.id }, Overlay.collect(rt, { rows: 500 }), { rows: 500 });
  assert.match(html, /cached/i); assert.match(html, /not cached/i); assert.match(html, /calls an hour saved/);
  const a = rt.action({ from: 'api', items: 1 });
  assert.ok(a.cachedMs < a.ms);
});

test('First user of the morning empties the cache: the first call pays the full price, then the average falls', () => {
  const rt = play(reads(SHARED), 60), e = edgeOf(rt), es = rt.state.e[e.id];
  const warm = es.hit; assert.ok(warm > 0.9);
  rt.coldStart();
  assert.equal(es.hit, 0); assert.equal(rt.call('api', 'wh') == null, false);
  const first = rt.state.s.wh.inR;
  run(rt, 1); const one = es.hit;
  run(rt, 120); const later = es.hit;
  assert.ok(one < later && later > 0.5, `${one} ${later}`);
  assert.ok(rt.state.s.wh.inR < first + 25);
  run(rt, 1200); near(es.hit, warm, 0.01);
});

test('d.cache.in: the lookup costs what that element costs, and a drawn arrow to it is not a second call', () => {
  const body = arrow => `u = person "U"
s = softwareSystem "S" {
  api = container "Api"
  redis = container "Redis" "" "" ${P({ 'd.latency.max': 3 })}
  wh = container "Warehouse" "" "Snowflake"
}
u -> api "calls"
${arrow}
api -> wh "reads" ${P({ ...SHARED, 'd.cache.in': 'Redis' })}`;
  const drawn = Runtime.load({ model: parse(body('api -> redis "looks up"')), overrides: { u: { rps: 20 } } });
  const bare = Runtime.load({ model: parse(body('')), overrides: { u: { rps: 20 } } });
  assert.equal(drawn.graph.edges.filter(e => e.dst === 'redis').length, 1);
  assert.equal(bare.graph.edges.filter(e => e.dst === 'redis').length, 1, 'no drawn arrow: one is added for the lookup');
  assert.equal(bare.graph.edges.find(e => e.dst === 'redis').synthetic, true);
  for (const rt of [drawn, bare]) { run(rt, 60); near(rt.state.s.redis.inR, 20, 0.5); }
});

// 40 people, each opening a screen 3 times a minute (2 req/s in all); the browser keeps 60 s, Redis 300 s over 200 records, 5 per person
const two = (browser, redis, extra = '') => parse(`u = person "People" ${P({ 'd.people': 40 })}
s = softwareSystem "S" {
  api = container "Api"
  redis = container "Redis"
  wh = container "Warehouse" "" "Snowflake"
}
u -> api "opens" ${P(browser)}
api -> redis "looks up"
api -> wh "reads" ${P({ ...redis, 'd.cache.in': 'Redis' })}
${extra}`);
const BR = { 'd.cache': 'browser', 'd.cache.keep': 60, 'd.cache.keys.each': 5 }, RE = { 'd.cache': 'shared', 'd.cache.ttl': 300, 'd.cache.keys': 200 };
test('browser 60 s + Redis 300 s: about 45% in the browser, Redis about 72%, about 15% reach Snowflake', () => {
  const rt = play(two(BR, RE), 600, { u: { rps: 2 } });
  const [b, r] = [rt.graph.edges.find(e => e.src === 'u'), edgeOf(rt)];
  near(rt.state.e[b.id].hit, 0.451, 0.005);
  near(rt.state.e[r.id].hit, 0.723, 0.01);
  near(rt.state.s.wh.inR / 2, 0.152, 0.01);
  assert.match(CA.label(b, rt.state.e[b.id], 2)[0], /as old as the screen has been open/);
});

test('"Redis only", "RTK only" and "both" are three designs a variant comparison can tell apart', () => {
  const only = (b, r) => play(two(b, r), 600, { u: { rps: 2 } }).state.s.wh.inR;
  const [redis, rtk, both] = [only({}, RE), only(BR, {}), only(BR, RE)];
  assert.ok(both < redis && redis < rtk * 1.0 + 2, `${redis} ${rtk} ${both}`);
  assert.ok(both < rtk);
});

test('DC017: a browser cache in front of a shared one with a write behind them and no d.cache.clear warns; d.cache.clear or no write clears it', () => {
  const write = 'api -> wh "writes" ' + P({ 'd.writes': 'Order' });
  const f = m => Core.check(m).filter(x => x.code === 'DC017');
  const hit = f(two(BR, RE, write));
  assert.equal(hit.length, 1); assert.match(hit[0].msg, /browser cache sits in front of a shared cache/);
  assert.equal(f(two({ ...BR, 'd.cache.clear': 'on-write' }, RE, write)).length, 0);
  assert.equal(f(two(BR, RE)).length, 0);
});

test('DC017: a cache with no ttl (keep for a browser) is a warning', () => {
  const f = m => Core.check(m).filter(x => x.code === 'DC017');
  assert.match(f(reads({ 'd.cache': 'shared', 'd.cache.keys': 200 }))[0].msg, /no d\.cache\.ttl/);
  assert.match(f(two({ 'd.cache': 'browser' }, RE))[0].msg, /no d\.cache\.keep/);
  assert.equal(f(reads(SHARED)).length, 0);
});

test('the explorer finds a cold cache at the first use after a quiet gap longer than the ttl, and says what the model does not say', () => {
  const m = parse(`u = person "Clerk" ${P({ 'd.active': '08:00-18:00' })}
s = softwareSystem "S" {
  api = container "Api"
  wh = container "Warehouse" "" "Snowflake"
}
u -> api "calls"
api -> wh "reads" ${P(SHARED)}`);
  const rt = Runtime.load({ model: m, scenarios: [] });
  const w = Ex.world(rt);
  assert.ok(w.cold.some(c => c.name === 'Api → Warehouse cache' && c.at.includes(8 * 60)), JSON.stringify(w.cold));
  assert.ok(w.unknowns.some(t => /warehouse|suspend/i.test(t)), w.unknowns.join('|'));
});

test('a scenario that passes only when the cache is warm is reported failing for the first user', () => {
  const m = parse(`u = person "Clerk" ${P({ 'd.active': '08:00-18:00' })}
s = softwareSystem "S" {
  api = container "Api" ${P({ 'd.latency.max': 10 })}
  wh = container "Warehouse" "" "Snowflake" ${P({ 'd.latency.max': 2000 })}
}
u -> api "calls"
api -> wh "reads" ${P(SHARED)}`);
  const scen = [{ id: 'QAS-fast', artifact: 'Clerk', attribute: 'performance', measure: { metric: 'latency', op: '<=', value: 0.1, unit: 's' } }];
  const rt = Runtime.load({ model: m, scenarios: scen });
  const a = rt.action({ from: 'api', items: 1 });
  assert.ok(a.cachedMs < 100 && a.ms > 100, `${a.cachedMs} ${a.ms}`);
  const row = Ex.run(rt).rows.find(x => x.key === 'sc:QAS-fast');
  assert.equal(row.status, 'bad');
});

test('a variant comparison of "no cache", "Redis only", "RTK only" and "both" shows them apart, with no winner', () => {
  const MP = 'model/workspace.dsl';
  const text = (b, r) => `workspace { model {
u = person "People" ${P({ 'd.people': 40 })}
s = softwareSystem "S" {
  api = container "Api"
  redis = container "Redis"
  wh = container "Warehouse" "" "Snowflake"
}
u -> api "opens" ${P(b)}
api -> redis "looks up"
api -> wh "reads" ${P({ ...r, 'd.cache.in': 'Redis' })}
} }`;
  const deps = { parse: f => Core.parse(f[MP]), load: m => Runtime.load({ model: m, scenarios: [], overrides: { u: { rps: 2 } } }), diags: () => ({ errors: 0, warnings: 0 }), screens: {} };
  const item = (id, name, b, r) => ({ id, name, files: { [MP]: text(b, r) }, changes: 1 });
  const j = V.compareJob([item('base', 'No cache', {}, {}), item('v1', 'Redis only', {}, RE), item('v2', 'RTK only', BR, {}), item('v3', 'Both', BR, RE)], deps, { clock: 0, settle: 120 });
  j.step(); assert.ok(j.done);
  const res = j.result(), lat = Object.fromEntries(res.columns.map(c => [c.name, c.metrics.lat]));
  assert.ok(res.columns.every(c => !c.error), JSON.stringify(res.columns.map(c => c.error)));
  assert.equal(new Set(Object.values(lat)).size, 4, JSON.stringify(lat));
  assert.ok(lat.Both < lat['No cache'] && lat['Redis only'] < lat['No cache'] && lat['RTK only'] < lat['No cache'], JSON.stringify(lat));
  assert.ok(!('winner' in res));
});

test('a browser cache with people and keys.each but no keep is unknown, not 0%; a cache on a queue delivery is ignored; DC017 checks every shared branch', () => {
  const rt = play(two({ 'd.cache': 'browser', 'd.cache.keys.each': 5 }, RE), 60, { u: { rps: 2 } });
  const b = rt.graph.edges.find(e => e.src === 'u');
  assert.match(CA.label(b, rt.state.e[b.id], 2)[0], /^cache \? ·/);
  const q = parse(`u = person "U"
s = softwareSystem "S" {
  api = container "Api"
  q = container "Events" "" "Azure Service Bus"
  w = container "Worker" "" "Azure Function"
}
u -> api "calls"
api -> q "publishes"
q -> w "delivers" ${P({ 'd.cache': 'shared', 'd.cache.hit': 100 })}`);
  const r = play(q, 30);
  assert.ok(r.state.s.w.inR > 1, `delivered ${r.state.s.w.inR}`);
  const two2 = parse(`u = person "People" ${P({ 'd.people': 40 })}
s = softwareSystem "S" {
  api = container "Api"
  a = container "A" "" "Snowflake"
  b = container "B" "" "Snowflake"
}
u -> api "opens" ${P(BR)}
api -> a "reads" ${P(RE)}
api -> b "reads" ${P(RE)}
api -> b "writes" ${P({ 'd.writes': 'Order' })}`);
  assert.equal(Core.check(two2).filter(x => x.code === 'DC017' && /browser cache sits/.test(x.msg)).length, 1);
});
