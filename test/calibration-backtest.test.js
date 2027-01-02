// Calibration slice 4: the end-to-end evidence the adapters add, and the backtest that runs the design at the observed load. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const MM = require('../renderer/metamodel.js');
const RK = require('../renderer/runtime/kinds.js');
const Runtime = require('../renderer/runtime/index.js');
const AppI = require('../renderer/calibration/appinsights.js');
const NR = require('../renderer/calibration/newrelic.js');
const CalPlay = require('../renderer/calibration/play.js');
const BT = require('../renderer/calibration/backtest.js');

const kinds = RK.fromMetamodel(MM.load());
const T0 = Date.UTC(2026, 8, 1, 10, 0, 0), at = ms => new Date(T0 + ms).toISOString();
const req = (o = {}) => ({ id: 'r1', operation_Id: 'o1', operation_ParentId: 'x', timestamp: at(0), name: 'GET /x', duration: 100, resultCode: '200', success: true, cloud_RoleName: 'svc-a', ...o });
const ELS = [{ key: 'a', kind: 'service', props: { 'd.telemetry.service': 'svc-a' } }, { key: 'b', kind: 'service', props: { 'd.telemetry.service': 'svc-b' } }];
const evidence = data => AppI.calibrate(data, ELS, kinds, { file: 'ai.json' }).evidence;

// ---- the evidence ----
test('evidence: mean duration of successful requests, the failed share (success false or 5xx), and the request rate over the window', () => {
  const ev = evidence({ requests: [req({ timestamp: at(0) }), req({ id: 'r2', timestamp: at(2000), duration: 200 }), req({ id: 'r3', timestamp: at(4000), duration: 900, resultCode: '503', success: false }), req({ id: 'r4', timestamp: at(10000), duration: 50, resultCode: '502', success: true })] });
  assert.deepEqual(ev.a.endToEnd, { value: 116.666667, unit: 'ms', n: 3 }, 'the 503 (success false) is left out of the mean; a 502 with success true still counts as failed');
  assert.deepEqual(ev.a.failed, { value: 50, unit: '%', n: 4 });
  assert.deepEqual(ev.a.rps, { value: 0.4, unit: 'req/s', n: 4 }, '4 requests over 10 s');
});

test('evidence: no rps under a 1 s window or with an unparseable timestamp; no endToEnd when nothing succeeded', () => {
  assert.equal(evidence({ requests: [req(), req({ id: 'r2', timestamp: at(500) })] }).a.rps, undefined);
  assert.equal(evidence({ requests: [req(), req({ id: 'r2', timestamp: 'not a time' })] }).a.rps, undefined);
  assert.equal(evidence({ requests: [req()] }).a.rps, undefined, 'one request has no window');
  const ev = evidence({ requests: [req({ success: false, resultCode: '500' })] });
  assert.equal(ev.a.endToEnd, undefined); assert.equal(ev.a.failed.value, 100);
});

test('evidence: New Relic spans reach it through the same code', () => {
  const span = (o = {}) => ({ id: 's1', 'trace.id': 't1', timestamp: T0, 'duration.ms': 80, name: 'GET /x', 'span.kind': 'server', 'service.name': 'svc-a', ...o });
  const f = NR.calibrate([span(), span({ id: 's2', timestamp: T0 + 4000, 'duration.ms': 120 })], ELS, kinds, { file: 'nr.json' });
  assert.equal(f.evidence.a.endToEnd.value, 100); assert.equal(f.evidence.a.failed.value, 0); assert.equal(f.evidence.a.rps.value, 0.5);
});

// ---- the backtest ----
const DSL = extra => `workspace { model {
 u = person "User"
 s = softwareSystem "S" {
  web = container "Web" "" ".NET" { properties { "d.telemetry.service" "web" } }
  api = container "Api" "" ".NET" { properties { "d.telemetry.service" "api" } }
 }
 u -> web "asks"
 web -> api "calls"
 ${extra || ''}
} }`;
const load = dsl => { const m = Core.parse(dsl); assert.deepEqual(m.errors, []); return m; };
// n traces one second apart: web calls api for `apiMs` of its `webMs`; api spends `ruleMs` of its time on a call with no element
function telemetry(n, { webMs, apiMs, ruleMs = 0 }) {
  const requests = [], dependencies = [];
  for (let i = 0; i < n; i++) {
    const t = i * 1000;
    requests.push({ id: `w${i}`, operation_Id: `o${i}`, operation_ParentId: '', timestamp: at(t), name: 'GET /', duration: webMs, resultCode: '200', success: true, cloud_RoleName: 'web' });
    dependencies.push({ id: `dw${i}`, operation_Id: `o${i}`, operation_ParentId: `w${i}`, timestamp: at(t + 5), duration: apiMs, type: 'HTTP', target: 'api', name: 'call', success: true, resultCode: '200', cloud_RoleName: 'web' });
    requests.push({ id: `a${i}`, operation_Id: `o${i}`, operation_ParentId: `dw${i}`, timestamp: at(t + 6), name: 'GET /api', duration: apiMs, resultCode: '200', success: true, cloud_RoleName: 'api' });
    if (ruleMs) dependencies.push({ id: `da${i}`, operation_Id: `o${i}`, operation_ParentId: `a${i}`, timestamp: at(t + 10), duration: ruleMs, type: 'HTTP', target: 'rules', name: 'rules', success: true, resultCode: '200', cloud_RoleName: 'api' });
  }
  return { requests, dependencies };
}
function backtest(dsl, data) {
  const model = load(dsl), g0 = Runtime.load({ model }).graph, elements = CalPlay.elementsOf(g0, model);
  const file = AppI.calibrate(data, elements, kinds, { file: 'ai.json', relations: CalPlay.relationsOf(g0) });
  const cal = CalPlay.resolve({ graph0: g0, model, kinds, files: [{ name: 'ai.json', file }], start: CalPlay.modelParams(g0) });
  assert.deepEqual(cal.bad, []);
  return { model, cal, res: BT.run({ model, overrides: cal.overrides, evidence: BT.evidenceOf(cal.valid) }), file };
}

test('backtest: a chain the model reproduces is within tolerance, at the observed request rate', () => {
  const { res } = backtest(DSL(), telemetry(21, { webMs: 150, apiMs: 100 }));
  assert.deepEqual(res.rows.map(r => r.key), ['web', 'api']);
  for (const r of res.rows) assert.ok(r.within && Math.abs(r.gapPct) < 1, JSON.stringify(r));
  assert.equal(Math.round(res.rows[0].predicted.ms), 150); assert.equal(Math.round(res.rows[1].observed.ms), 100);
  assert.deepEqual(res.summary, { within: 2, total: 2 });
  assert.deepEqual(res.traffic.map(t => [t.key, t.rps]), [['u', 1.05]], '21 requests over 20 s');
  assert.deepEqual(res.notes, []);
});

test('backtest: a dependency with no element leaves the model too fast, and the row is outside tolerance', () => {
  const { res, file } = backtest(DSL(), telemetry(21, { webMs: 150, apiMs: 100, ruleMs: 60 }));
  assert.match(file.unmapped.join(), /rules/, 'calibration already said the call has no element');
  const api = res.rows.find(r => r.key === 'api'), web = res.rows.find(r => r.key === 'web');
  assert.equal(Math.round(api.predicted.ms), 40); assert.equal(Math.round(api.observed.ms), 100);
  assert.equal(Math.round(api.gapPct), -60); assert.equal(api.within, false);
  assert.equal(web.within, false, 'the missing time is missing from everything above it too');
  assert.deepEqual(res.summary, { within: 0, total: 2 });
});

test('backtest: a source it cannot set keeps the design traffic and says why', () => {
  const two = DSL('u -> api "also calls"');
  const a = backtest(two, telemetry(21, { webMs: 150, apiMs: 100 }));
  assert.deepEqual(a.res.traffic, []);
  assert.deepEqual(a.res.notes, ['User traffic kept from the design: it has 2 outgoing relationships, so one request rate cannot stand for it']);
  const b = backtest(DSL(), telemetry(1, { webMs: 150, apiMs: 100 }));   // one request has no window, so no rate
  assert.deepEqual(b.res.notes, ['User traffic kept from the design: Web has no request rate in the telemetry']);
});

test('backtest: the tolerance is one named constant, and only elements with endToEnd evidence get a row', () => {
  assert.equal(BT.TOLERANCE, 0.25);
  const out = BT.run({ model: load(DSL()), overrides: {}, evidence: { api: { failed: { value: 1, unit: '%', n: 5 } }, ghost: { endToEnd: { value: 5, unit: 'ms', n: 1 } } } });
  assert.deepEqual(out.rows, []); assert.deepEqual(out.summary, { within: 0, total: 0 });
  assert.deepEqual(BT.evidenceOf([{ evidence: { a: { x: { value: 1 } } } }, { evidence: { a: { y: { value: 2 } } } }, {}]), { a: { x: { value: 1 }, y: { value: 2 } } });
});

test('backtest: an observed time of 0 has an infinite gap and is outside tolerance', () => {
  const m = load(DSL());
  const out = BT.run({ model: m, overrides: { web: { latency: 5 } }, evidence: { web: { endToEnd: { value: 0, unit: 'ms', n: 3 } } } });
  assert.equal(out.rows[0].gapPct, Infinity); assert.equal(out.rows[0].within, false);
});

// ---- compare: Today against the telemetry, With your changes against Today ----
const FAST_API = DSL().replace('"d.telemetry.service" "api"', '"d.telemetry.service" "api" "d.latency.max" "10"');
function experiment(sandboxDsl) {
  const model0 = load(DSL()), g0 = Runtime.load({ model: model0 }).graph, file = AppI.calibrate(telemetry(21, { webMs: 150, apiMs: 100, ruleMs: 60 }), CalPlay.elementsOf(g0, model0), kinds, { file: 'ai.json', relations: CalPlay.relationsOf(g0) });
  const files = [{ name: 'ai.json', file }], evidence = BT.evidenceOf([file]), start = CalPlay.modelParams(g0);
  return { model0, res: BT.compare({ model0, model: sandboxDsl ? load(sandboxDsl) : model0, files, start, evidence }), file };
}

test('compare: with no sandbox edit, With your changes equals Today and nothing has moved', () => {
  const { res } = experiment();
  assert.deepEqual(res.rows.map(r => r.key), ['web', 'api']);
  for (const r of res.rows) { assert.deepEqual(r.changed, r.today); assert.equal(r.deltaMs, 0); assert.equal(r.deltaPct, 0); }
  assert.deepEqual(res.summary, { within: 0, total: 2, changed: 0 });
});

test('compare: a sandbox that lowers Api latency leaves the Today gap as it was and makes With your changes faster', () => {
  const base = experiment(), { res } = experiment(FAST_API);
  const a0 = base.res.rows.find(r => r.key === 'api'), a1 = res.rows.find(r => r.key === 'api');
  assert.equal(a1.today.ms, a0.today.ms); assert.equal(a1.gapPct, a0.gapPct); assert.equal(a1.within, false, 'Today is still outside tolerance');
  assert.ok(a1.changed.ms < a1.today.ms && a1.deltaMs < 0 && a1.deltaPct < 0, JSON.stringify(a1));
  assert.ok(res.summary.changed >= 1);
});

test('compare: an element the sandbox removes has no With your changes row', () => {
  const noApi = `workspace { model {
 u = person "User"
 s = softwareSystem "S" {
  web = container "Web" "" ".NET" { properties { "d.telemetry.service" "web" } }
 }
 u -> web "asks"
} }`;
  const { res } = experiment(noApi), api = res.rows.find(r => r.key === 'api');
  assert.equal(api.changed, null); assert.equal(api.deltaMs, null); assert.equal(api.deltaPct, null);
  assert.ok(api.today.ms > 0 && api.observed.ms > 0, 'Today and the telemetry are untouched');
});
