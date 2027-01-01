// Calibration slice 2: the App Insights + APIM adapter, the evidence section, the d.calls check and the I/O round trip. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const Core = require('../renderer/core.js');
const MM = require('../renderer/metamodel.js');
const RK = require('../renderer/runtime/kinds.js');
const Runtime = require('../renderer/runtime/index.js');
const Shape = require('../renderer/calibration/shape.js');
const AppI = require('../renderer/calibration/appinsights.js');
const CalPlay = require('../renderer/calibration/play.js');
const Io = require('../calibration-io.js');

const kinds = RK.fromMetamodel(MM.load());
const SAMPLE = path.join(__dirname, '..', 'sample-registry', 'telemetry', 'appinsights-sample.json');
const SNOW = path.join(__dirname, '..', 'sample-registry', 'telemetry', 'snowflake-query-history-sample.json');
const ELS = [
  { key: 'api', kind: 'service', props: { 'd.telemetry.service': 'pricing-api' } },
  { key: 'bff', kind: 'service', props: { 'd.telemetry.service': 'quote-ui-bff' } },
  { key: 'gw', kind: 'apim', props: { 'd.telemetry.apim.api': 'quotes-api' } },
  { key: 'wh', kind: 'snowflake', props: {} },
  { key: 'wh2', kind: 'snowflake', props: {} },
];
const T0 = Date.UTC(2026, 8, 1, 10, 0, 0), at = ms => new Date(T0 + ms).toISOString();
const req = (o = {}) => ({ id: 'r1', operation_Id: 'o1', operation_ParentId: 'gw', timestamp: at(0), name: 'GET /x', duration: 100, resultCode: '200', success: true, cloud_RoleName: 'pricing-api', ...o });
const dep = (o = {}) => ({ id: 'd1', operation_Id: 'o1', operation_ParentId: 'r1', timestamp: at(10), duration: 30, type: 'HTTP', target: 'x', name: 'x', success: true, resultCode: '200', cloud_RoleName: 'pricing-api', ...o });
const cal = (data, relations = []) => AppI.calibrate(data, ELS, kinds, { file: 'ai.json', relations });
const lat = (data, key = 'api') => cal(data).elements[key].latency;

test('own time: sequential calls are subtracted in full, parallel calls once, a call past the request end is clipped', () => {
  assert.equal(lat({ requests: [req()], dependencies: [dep({ timestamp: at(10), duration: 30 }), dep({ id: 'd2', timestamp: at(50), duration: 20 })] }).value, 50);
  assert.equal(lat({ requests: [req()], dependencies: [dep({ timestamp: at(10), duration: 40 }), dep({ id: 'd2', timestamp: at(20), duration: 40 })] }).value, 50, 'union of [10,50] and [20,60] is 50');
  assert.equal(lat({ requests: [req()], dependencies: [dep({ timestamp: at(80), duration: 100 })] }).value, 80, 'only the 20 ms inside the request count');
  assert.equal(lat({ requests: [req({ duration: 10 })], dependencies: [dep({ timestamp: at(0), duration: 500 })] }).value, 0, 'clamped at 0');
  assert.equal(AppI.unionLength([[0, 10], [5, 20], [30, 40]]), 30);
  const l = lat({ requests: [req(), req({ id: 'r2', duration: 200 })], dependencies: [] });
  assert.deepEqual([l.value, l.unit, l.stat, l.n, l.p50, l.p95], [150, 'ms', 'mean', 2, 150, 195]);
});

test('latency counts successful requests only; errors are the 5xx share, 4xx are the caller\'s', () => {
  const f = cal({ requests: [req(), req({ id: 'r2', duration: 900, resultCode: '503', success: false }), req({ id: 'r3', duration: 900, resultCode: '404', success: false }), req({ id: 'r4' })] });
  assert.equal(f.elements.api.latency.n, 2); assert.equal(f.elements.api.latency.value, 100);
  assert.deepEqual(f.elements.api.errors, { value: 25, unit: '%', stat: 'rate', n: 4 });
});

test('errors are the element\'s own: a 5xx whose child dependency failed is the callee\'s (the engine passes it up the chain)', () => {
  const f = cal({ requests: [req({ resultCode: '500', success: false }), req({ id: 'r2', resultCode: '500', success: false }), req({ id: 'r3' }), req({ id: 'r4' })],
    dependencies: [dep({ success: false, resultCode: '503' }), dep({ id: 'd2', operation_ParentId: 'r2' })] });
  assert.deepEqual(f.elements.api.errors, { value: 25, unit: '%', stat: 'rate', n: 4 }, 'r1 failed because its call failed; only r2 is the service\'s own');
});

test('capacity and rateLimit are never calibrated; a kind without the params and an unknown role are unmapped', () => {
  const f = cal({ requests: [req(), req({ id: 'r2', cloud_RoleName: 'ghost' })], gatewayLogs: [{ ApiId: 'quotes-api', ResponseCode: 200, TotalTime: 10, BackendTime: 5 }] });
  for (const e of Object.values(f.elements)) { assert.equal(e.capacity, undefined); assert.equal(e.rateLimit, undefined); }
  assert.ok(f.unmapped.includes('service ghost'));
  const els = [{ key: 'q', kind: 'queue', props: { 'd.telemetry.service': 'pricing-api' } }];
  const g = AppI.calibrate({ requests: [req()] }, els, kinds);
  assert.deepEqual(g.elements, {}); assert.match(g.unmapped.join(), /kind queue has no latency/);
});

test('gateway: own latency = TotalTime - BackendTime, own 5xx only, 429 share as evidence (not a param)', () => {
  const row = o => ({ TimeGenerated: at(0), ApiId: 'quotes-api', OperationId: 'op', CorrelationId: 'c', ResponseCode: 200, BackendResponseCode: 200, TotalTime: 100, BackendTime: 90, IsRequestSuccess: true, ...o });
  const f = cal({ gatewayLogs: [row(), row({ TotalTime: 50, BackendTime: 30 }), row({ TotalTime: 5, BackendTime: 20 }), row({ ResponseCode: 429, BackendResponseCode: 0, TotalTime: 2, BackendTime: null }), row({ ResponseCode: 500, BackendResponseCode: 0, BackendTime: null, TotalTime: 3 }), row({ ResponseCode: 502, BackendResponseCode: 500 })] });
  const g = f.elements.gw;
  assert.deepEqual([g.latency.value, g.latency.n, g.latency.unit], [10, 4, 'ms'], '(10 + 20 + 0 clamped + 10) / 4');
  assert.deepEqual(g.errors, { value: round(100 / 6), unit: '%', stat: 'rate', n: 6 }, 'the backend 500 is not the gateway\'s');
  assert.deepEqual(f.evidence, { gw: { throttled: { value: round(100 / 6), unit: '%', n: 6 } } });
  assert.equal(g.rateLimit, undefined);
  assert.deepEqual(Shape.validate(f, kinds, ELS), { ok: true, errors: [] });
});
const round = x => Math.round(x * 1e6) / 1e6;

test('relationship via a child request: the callee\'s role; callsPerRequest = calls / requests of the caller', () => {
  const f = cal({ requests: [req({ id: 'r1', cloud_RoleName: 'quote-ui-bff' }), req({ id: 'r9', cloud_RoleName: 'quote-ui-bff' }), req({ id: 'c1', operation_ParentId: 'd1', cloud_RoleName: 'pricing-api' }), req({ id: 'c2', operation_ParentId: 'd2', cloud_RoleName: 'pricing-api' })],
    dependencies: [dep({ cloud_RoleName: 'quote-ui-bff' }), dep({ id: 'd2', cloud_RoleName: 'quote-ui-bff' })] });
  assert.deepEqual(f.relationships['bff -> api'], { callsPerRequest: { value: 1, n: 2 } });
});

test('relationship to snowflake: one snowflake relationship in the model maps it, two are ambiguous, none is unmapped', () => {
  const data = { requests: [req()], dependencies: [dep({ type: 'snowflake', target: 'a.snowflakecomputing.com' }), dep({ id: 'd2', type: 'SQL', target: 'x.snowflakecomputing.com' }), dep({ id: 'd3', type: 'snowflake', target: 'a' })] };
  assert.deepEqual(cal(data, [{ from: 'api', to: 'wh' }, { from: 'api', to: 'bff' }]).relationships['api -> wh'], { callsPerRequest: { value: 3, n: 1 } });
  const two = cal(data, [{ from: 'api', to: 'wh' }, { from: 'api', to: 'wh2' }]);
  assert.deepEqual(two.relationships, {}); assert.match(two.unmapped.join('\n'), /ambiguous, api has 2 snowflake relationships/);
  assert.match(cal(data, []).unmapped.join('\n'), /dependency snowflake a\.snowflakecomputing\.com from api: no element/);
  assert.match(cal({ requests: [req()], dependencies: [dep({ type: 'Azure table', target: 'fake' })] }).unmapped.join(), /dependency Azure table fake from api: no element/);
});

test('gateway to service through CorrelationId = operation_Id of an entry request; downstream requests of the same operation do not count', () => {
  const f = cal({ requests: [req({ id: 'r1', operation_Id: 'o1', operation_ParentId: 'gwcall', cloud_RoleName: 'quote-ui-bff' }), req({ id: 'c1', operation_Id: 'o1', operation_ParentId: 'd1', cloud_RoleName: 'pricing-api' })],
    dependencies: [dep({ cloud_RoleName: 'quote-ui-bff' })], gatewayLogs: [{ ApiId: 'quotes-api', CorrelationId: 'o1', ResponseCode: 200, TotalTime: 10, BackendTime: 5 }, { ApiId: 'quotes-api', CorrelationId: 'nope', ResponseCode: 200, TotalTime: 10, BackendTime: 5 }] });
  assert.deepEqual(f.relationships['gw -> bff'], { callsPerRequest: { value: 0.5, n: 2 } }); assert.equal(f.relationships['gw -> api'], undefined);
});

test('the sample: numbers, source dates, validity, unmapped dependency', () => {
  const data = require(SAMPLE);
  const m = Core.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'play-calibration-registry', 'model', 'workspace.dsl'), 'utf8'));
  assert.deepEqual(m.errors, []);
  const g = Runtime.load({ model: m }).graph, els = CalPlay.elementsOf(g, m);
  const f = AppI.calibrate(data, els, kinds, { file: 'appinsights-sample.json', relations: CalPlay.relationsOf(g) });
  assert.deepEqual(Shape.validate(f, kinds, els), { ok: true, errors: [] });
  assert.equal(f.source.kind, 'appinsights'); assert.match(f.source.from, /^2026-09-01/);
  assert.ok(f.elements.api.latency.value > 0 && f.elements.api.errors.value > 0 && f.elements.bff.errors.value === 0 && f.elements.gw.errors.value > 0);
  assert.ok(f.relationships['api -> wh'].callsPerRequest.value > 1.5 && f.relationships['bff -> api'].callsPerRequest.value > 1);
  assert.ok(f.evidence.gw.throttled.value > 0);
  assert.match(f.unmapped.join(), /Azure table/);
});

test('evidence validation: finite value and n, element must exist, never merged into params', () => {
  const base = () => ({ version: 1, source: { kind: 'appinsights', file: 'a', from: '2026-09-01', to: '2026-09-02' }, elements: {}, relationships: {}, unmapped: [], evidence: { gw: { throttled: { value: 3, unit: '%', n: 10 } } } });
  assert.equal(Shape.validate(base(), kinds, ELS).ok, true);
  const v = o => { const f = base(); o(f); return Shape.validate(f, kinds, ELS).errors.join('|'); };
  assert.match(v(f => { f.evidence.gw.throttled.value = NaN; }), /expected \{value, unit, n\}/);
  assert.match(v(f => { f.evidence.gw.throttled.n = 'x'; }), /expected \{value, unit, n\}/);
  assert.match(v(f => { f.evidence = { ghost: { a: { value: 1, unit: '%', n: 1 } } }; }), /"ghost": element is not in the design/);
  assert.match(v(f => { f.evidence = []; }), /evidence must be an object/);
  assert.equal(Shape.validate({ ...base(), evidence: undefined }, kinds, ELS).ok, true, 'optional');
  const merged = Shape.merge({}, [base()], {}, { kinds, elements: ELS });
  assert.equal(merged.provenance.gw.latency.layer, 'default');
});

test('d.calls check: once (or default) with >= 1.5 measured calls per request is flagged; per-item and low counts are not', () => {
  const edges = [{ src: 'api', dst: 'wh', calls: 'once' }, { src: 'bff', dst: 'api', calls: 'per-item' }];
  assert.equal(CalPlay.callsNote('api -> wh', { value: 2.4, n: 30 }, edges), 'api -> wh: measured 2.4 calls per request but d.calls is once; per-item?');
  assert.equal(CalPlay.callsNote('api -> wh', { value: 1.4, n: 30 }, edges), null);
  assert.equal(CalPlay.callsNote('bff -> api', { value: 3, n: 30 }, edges), null);
  assert.equal(CalPlay.callsNote('a -> b', { value: 3, n: 30 }, edges), null, 'no such relationship in the model');
  const n = CalPlay.notesOf([{ relationships: { 'api -> wh': { callsPerRequest: { value: 2.4, n: 30 } } }, evidence: { gw: { throttled: { value: 3.1, unit: '%', n: 40 } } } }], edges).map(x => x.text);
  assert.deepEqual(n, ['api -> wh: 2.4 calls per request (n=30)', 'api -> wh: measured 2.4 calls per request but d.calls is once; per-item?', 'gw: 3.1% throttled (429) (n=40)']);
});

function folder() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-ai-'));
  fs.mkdirSync(path.join(root, 'telemetry'));
  fs.copyFileSync(SAMPLE, path.join(root, 'telemetry', 'ai.json')); fs.copyFileSync(SNOW, path.join(root, 'telemetry', 'rows.json'));
  return { root, settings: { calibration: { appinsights: { sampleFile: 'telemetry/ai.json' }, snowflake: { sampleFile: 'telemetry/rows.json' } } } };
}

test('calibration-io: appinsights round trip beside snowflake; both files load; a wrong-shaped export writes nothing', async () => {
  const { root, settings } = folder();
  const m = Core.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'play-calibration-registry', 'model', 'workspace.dsl'), 'utf8'));
  const g = Runtime.load({ model: m }).graph, els = CalPlay.elementsOf(g, m), rels = CalPlay.relationsOf(g);
  const a = await Io.refresh(root, settings, 'appinsights', els, rels);
  assert.equal(a.error, undefined, JSON.stringify(a));
  assert.equal(a.path, 'play/calibration/appinsights.json'); assert.ok(a.file.relationships['api -> wh']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, a.path), 'utf8')), a.file);
  const s = await Io.refresh(root, settings, 'snowflake', els, rels);
  assert.equal(s.error, undefined, JSON.stringify(s));
  const l = Io.load(root, settings);
  assert.deepEqual(l.files.map(f => f.name), ['appinsights.json', 'snowflake.json']); assert.deepEqual(l.sources.sort(), ['appinsights', 'snowflake']);
  const resolved = CalPlay.resolve({ graph0: g, model: m, kinds, files: l.files, start: CalPlay.modelParams(g) });
  assert.deepEqual(resolved.bad, []); assert.ok(resolved.overrides.api.latency > 0); assert.ok(resolved.overrides.wh.queryTime > 0);
  assert.ok(resolved.notes.some(n => /api -> wh: .* calls per request/.test(n.text)) && resolved.notes.some(n => /gw: .*throttled/.test(n.text)));
  assert.ok(resolved.notes.some(n => n.warn && /per-item\?/.test(n.text)), 'the fixture models api -> wh as once');
  fs.writeFileSync(path.join(root, 'telemetry', 'bad.json'), '[1,2]');
  fs.rmSync(path.join(root, 'play'), { recursive: true });
  const bad = await Io.refresh(root, { calibration: { appinsights: { sampleFile: 'telemetry/bad.json' } } }, 'appinsights', els, rels);
  assert.match(bad.error, /requests, dependencies/); assert.ok(!fs.existsSync(path.join(root, 'play')));
  const ignoredRel = await Io.refresh(root, settings, 'appinsights', els, 'nonsense');   // relations sanitised: no snowflake mapping, still writes
  assert.equal(ignoredRel.error, undefined); assert.equal(ignoredRel.file.relationships['api -> wh'], undefined);
});
