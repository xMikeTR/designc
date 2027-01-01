// Calibration slice 3: the New Relic adapter. It normalises spans to the App Insights tables; the rules are App Insights' (see calibration-appinsights.test.js). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const Core = require('../renderer/core.js');
const MM = require('../renderer/metamodel.js');
const RK = require('../renderer/runtime/kinds.js');
const Runtime = require('../renderer/runtime/index.js');
const Shape = require('../renderer/calibration/shape.js');
const AppI = require('../renderer/calibration/appinsights.js');
const NR = require('../renderer/calibration/newrelic.js');
const CalPlay = require('../renderer/calibration/play.js');
const Io = require('../calibration-io.js');

const kinds = RK.fromMetamodel(MM.load());
const SAMPLE = path.join(__dirname, '..', 'sample-registry', 'telemetry', 'newrelic-spans-sample.json');
const ELS = [
  { key: 'api', kind: 'service', props: { 'd.telemetry.service': 'pricing-api' } },
  { key: 'bff', kind: 'service', props: { 'd.telemetry.service': 'quote-ui-bff' } },
  { key: 'wh', kind: 'snowflake', props: {} },
];
const T0 = Date.UTC(2026, 8, 1, 10, 0, 0);
const span = (o = {}) => ({ id: 's1', 'trace.id': 't1', timestamp: T0, 'duration.ms': 100, name: 'x', 'span.kind': 'server', 'service.name': 'pricing-api', 'http.statusCode': 200, ...o });
const cal = (data, relations = []) => NR.calibrate(data, ELS, kinds, { file: 'nr.json', relations });

test('all three input shapes are accepted and give the same spans', () => {
  const spans = [span()];
  const a = cal(spans), b = cal({ spans }), c = cal({ results: [{ events: spans }] });
  assert.deepEqual(a, b); assert.deepEqual(a, c);
  assert.equal(a.elements.api.latency.value, 100); assert.equal(a.source.kind, 'newrelic');
  assert.equal(NR.spansOf({ nope: 1 }), null); assert.equal(NR.spansOf('x'), null);
  assert.deepEqual(cal({ nope: 1 }).elements, {}, 'the core alone is lenient; the I/O read rejects it');
});

test('duration.ms is milliseconds; agent spans give duration in seconds; id/guid, traceId, appName and entity.name fall back', () => {
  const f = cal([{ guid: 'g1', traceId: 't1', timestamp: T0, duration: 0.25, 'nr.entryPoint': true, appName: 'pricing-api' }]);
  assert.equal(f.elements.api.latency.value, 250);
  assert.equal(cal([span({ 'duration.ms': 80, duration: 9 })]).elements.api.latency.value, 80, 'duration.ms wins');
  assert.equal(cal([span({ 'service.name': undefined, 'entity.name': 'pricing-api' })]).elements.api.latency.value, 100);
});

test('a client span walks up through internal spans to its server ancestor; own time subtracts the call', () => {
  const f = cal([
    span(), span({ id: 'i1', 'span.kind': 'internal', 'parent.id': 's1', timestamp: T0 + 5, 'duration.ms': 90 }),
    span({ id: 'c1', 'span.kind': 'client', category: 'datastore', 'db.system': 'snowflake', 'parent.id': 'i1', timestamp: T0 + 10, 'duration.ms': 30, 'service.name': 'pricing-api' }),
  ], [{ from: 'api', to: 'wh' }]);
  assert.equal(f.elements.api.latency.value, 70);
  assert.deepEqual(f.relationships['api -> wh'].callsPerRequest, { value: 1, n: 1 }, 'snowflake by db.system, the single model relationship');
});

test('client spans by category alone, and a span.kind of server, are classified like agent spans', () => {
  const n = NR.normalise([span({ 'span.kind': undefined, 'nr.entryPoint': true }), span({ id: 'c1', 'span.kind': undefined, category: 'http', 'parent.id': 's1', 'peer.hostname': 'h' })]);
  assert.equal(n.requests.length, 1); assert.equal(n.dependencies.length, 1);
  assert.deepEqual([n.dependencies[0].type, n.dependencies[0].target, n.dependencies[0].operation_ParentId, n.dependencies[0].cloud_RoleName], ['http', 'h', 's1', 'pricing-api']);
});

test('a server span whose parent is a client span is that call\'s child request: relationship bff -> api', () => {
  const f = cal([
    span({ id: 'b', 'service.name': 'quote-ui-bff', 'duration.ms': 120 }),
    span({ id: 'c', 'span.kind': 'client', category: 'http', 'parent.id': 'b', 'service.name': 'quote-ui-bff', timestamp: T0 + 10, 'duration.ms': 60 }),
    span({ id: 'a', 'parent.id': 'c', timestamp: T0 + 15, 'duration.ms': 50 }),
  ]);
  assert.deepEqual(f.relationships['bff -> api'].callsPerRequest, { value: 1, n: 1 });
  assert.equal(f.elements.bff.latency.value, 60);
});

test('errors: 5xx own vs caused by a failed child; error flag and 4xx make a request unsuccessful', () => {
  const f = cal([
    span({ id: 'a1', 'http.statusCode': 503, error: true }), span({ id: 'a2' }), span({ id: 'a3', 'http.statusCode': 404 }),
    span({ id: 'a4', 'http.statusCode': 500, error: true }), span({ id: 'k', 'span.kind': 'client', category: 'http', 'parent.id': 'a4', error: true, 'http.statusCode': 503 }),
  ]);
  assert.equal(f.elements.api.latency.n, 1, 'only a2 is successful');
  assert.deepEqual(f.elements.api.errors, { value: 25, unit: '%', stat: 'rate', n: 4 });
});

test('orphan client spans are skipped and counted in an unmapped note', () => {
  const f = cal([span(), span({ id: 'o1', 'span.kind': 'client', category: 'http', 'parent.id': 'missing' }), span({ id: 'o2', 'span.kind': 'client', category: 'http' })]);
  assert.deepEqual(f.unmapped, ['2 client spans with no server span']);
  assert.equal(cal([span()]).unmapped.length, 0);
});

test('equivalence: one trace as App Insights tables and as New Relic spans gives the same calibration (except source.kind)', () => {
  const at = ms => new Date(T0 + ms).toISOString();
  const ai = {
    requests: [
      { id: 'b', operation_Id: 't1', operation_ParentId: 'gw', timestamp: at(0), duration: 150, resultCode: '200', success: true, cloud_RoleName: 'quote-ui-bff' },
      { id: 'a', operation_Id: 't1', operation_ParentId: 'c', timestamp: at(15), duration: 90, resultCode: '200', success: true, cloud_RoleName: 'pricing-api' },
      { id: 'b2', operation_Id: 't2', operation_ParentId: 'gw', timestamp: at(1000), duration: 100, resultCode: '503', success: false, cloud_RoleName: 'quote-ui-bff' },
    ],
    dependencies: [
      { id: 'c', operation_Id: 't1', operation_ParentId: 'b', timestamp: at(10), duration: 100, type: 'HTTP', target: 'pricing', success: true, resultCode: '200', cloud_RoleName: 'quote-ui-bff' },
      { id: 'd1', operation_Id: 't1', operation_ParentId: 'a', timestamp: at(20), duration: 30, type: 'snowflake', target: 'x.snowflakecomputing.com', success: true, resultCode: '200', cloud_RoleName: 'pricing-api' },
      { id: 'd2', operation_Id: 't1', operation_ParentId: 'a', timestamp: at(30), duration: 30, type: 'snowflake', target: 'x.snowflakecomputing.com', success: true, resultCode: '200', cloud_RoleName: 'pricing-api' },
    ],
  };
  const sp = (id, kind, svc, parent, start, ms, extra = {}) => ({ id, 'trace.id': 't1', timestamp: T0 + start, 'duration.ms': ms, 'span.kind': kind, 'service.name': svc, ...(parent ? { 'parent.id': parent } : {}), ...extra });
  const nr = [
    sp('b', 'server', 'quote-ui-bff', 'gw', 0, 150, { 'http.statusCode': 200 }),
    sp('i', 'internal', 'quote-ui-bff', 'b', 2, 140),
    sp('c', 'client', 'quote-ui-bff', 'i', 10, 100, { category: 'http', 'http.statusCode': 200, 'peer.hostname': 'pricing' }),
    sp('a', 'server', 'pricing-api', 'c', 15, 90, { 'http.statusCode': 200 }),
    sp('d1', 'client', 'pricing-api', 'a', 20, 30, { category: 'datastore', 'db.system': 'snowflake' }),
    sp('d2', 'client', 'pricing-api', 'a', 30, 30, { category: 'datastore', 'db.system': 'snowflake' }),
    { ...sp('b2', 'server', 'quote-ui-bff', 'gw', 1000, 100, { 'http.statusCode': 503, error: true }), 'trace.id': 't2' },
  ];
  const rel = [{ from: 'api', to: 'wh' }, { from: 'bff', to: 'api' }];
  const a = AppI.calibrate(ai, ELS, kinds, { file: 'f', relations: rel }), n = NR.calibrate(nr, ELS, kinds, { file: 'f', relations: rel });
  assert.equal(a.source.kind, 'appinsights'); assert.equal(n.source.kind, 'newrelic');
  assert.deepEqual({ ...n, source: null }, { ...a, source: null });
  assert.ok(n.relationships['api -> wh'].callsPerRequest.value > 0);
});

test('the sample validates, measures both services, the snowflake call and the parallel overlap', () => {
  const j = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  const f = NR.calibrate(j, ELS, kinds, { file: 'nr.json', relations: [{ from: 'api', to: 'wh' }, { from: 'bff', to: 'api' }] });
  assert.deepEqual(Shape.validate(f, kinds, ELS), { ok: true, errors: [] });
  assert.ok(f.elements.api.latency.n > 20 && f.elements.api.errors.value > 0 && f.elements.bff.errors.value === 0, 'bff 5xx all come from failed children');
  assert.equal(f.relationships['bff -> api'].callsPerRequest.value, 1);
  assert.ok(f.relationships['api -> wh'].callsPerRequest.value > 1);
  assert.deepEqual(f.unmapped, ['2 client spans with no server span']);
});

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-nr-'));
  fs.mkdirSync(path.join(root, 'telemetry')); fs.copyFileSync(SAMPLE, path.join(root, 'telemetry', 'nr.json'));
  const m = Core.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'play-calibration-registry', 'model', 'workspace.dsl'), 'utf8'));
  const g = Runtime.load({ model: m }).graph;
  return { root, settings: { calibration: { newrelic: { sampleFile: 'telemetry/nr.json' } } }, els: CalPlay.elementsOf(g, m), rels: CalPlay.relationsOf(g), g, m };
}

test('calibration-io: newrelic round trip writes play/calibration/newrelic.json, loads, and a wrong shape writes nothing', async () => {
  const { root, settings, els, rels, g, m } = setup();
  const r = await Io.refresh(root, settings, 'newrelic', els, rels);
  assert.equal(r.error, undefined, JSON.stringify(r));
  assert.equal(r.path, 'play/calibration/newrelic.json'); assert.equal(r.file.source.kind, 'newrelic'); assert.ok(r.file.relationships['api -> wh']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, r.path), 'utf8')), r.file);
  const l = Io.load(root, settings);
  assert.deepEqual(l.sources, ['newrelic']);
  const resolved = CalPlay.resolve({ graph0: g, model: m, kinds, files: l.files, start: CalPlay.modelParams(g) });
  assert.deepEqual(resolved.bad, []); assert.ok(resolved.overrides.api.latency > 0);
  fs.writeFileSync(path.join(root, 'telemetry', 'bad.json'), '{"x": 1}'); fs.rmSync(path.join(root, 'play'), { recursive: true });
  const bad = await Io.refresh(root, { calibration: { newrelic: { sampleFile: 'telemetry/bad.json' } } }, 'newrelic', els, rels);
  assert.match(bad.error, /array of spans/); assert.ok(!fs.existsSync(path.join(root, 'play')));
  fs.writeFileSync(path.join(root, 'telemetry', 'res.json'), JSON.stringify({ results: [{ events: JSON.parse(fs.readFileSync(SAMPLE, 'utf8')).spans }] }));
  const viaResults = await Io.refresh(root, { calibration: { newrelic: { sampleFile: 'telemetry/res.json' } } }, 'newrelic', els, rels);
  assert.equal(viaResults.error, undefined); assert.deepEqual(viaResults.file.elements, r.file.elements);
});
