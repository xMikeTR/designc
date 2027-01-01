// Calibration slice 1a: the Snowflake QUERY_HISTORY adapter and the tag/warehouse mapping. Synthetic rows only.
const test = require('node:test');
const assert = require('node:assert/strict');
const MM = require('../renderer/metamodel.js');
const RK = require('../renderer/runtime/kinds.js');
const Shape = require('../renderer/calibration/shape.js');
const Mapping = require('../renderer/calibration/mapping.js');
const Snow = require('../renderer/calibration/snowflake.js');
const sample = require('../sample-registry/telemetry/snowflake-query-history-sample.json');

const kinds = RK.fromMetamodel(MM.load());
const ELS = [
  { key: 'wh', kind: 'snowflake', props: { 'd.telemetry.warehouse': 'pricing_wh' } },
  { key: 'api', kind: 'service', props: { 'd.telemetry.query_tag': 'pricing-api' } },
  { key: 'importRun', kind: 'job', props: { 'd.telemetry.query_tag': 'import-run' } },
];
const row = o => ({ QUERY_TYPE: 'SELECT', WAREHOUSE_NAME: 'PRICING_WH', WAREHOUSE_SIZE: 'X-Small', QUERY_TAG: 'pricing-api', START_TIME: '2026-09-01 10:00:00', EXECUTION_TIME: 1000, COMPILATION_TIME: 0, QUEUED_PROVISIONING_TIME: 0, TOTAL_ELAPSED_TIME: 1000, EXECUTION_STATUS: 'SUCCESS', ...o });

test('queryTime is normalised to XS: a step of size doubles the time', () => {
  const f = Snow.calibrate([row({ EXECUTION_TIME: 1000 }), row({ WAREHOUSE_SIZE: 'Small', EXECUTION_TIME: 1000 }), row({ WAREHOUSE_SIZE: 'Medium', EXECUTION_TIME: 1000 })], ELS, kinds, { file: 'q.json' });
  const q = f.elements.wh.queryTime;
  assert.equal(q.value, Math.round(7 / 3 * 1e6) / 1e6); assert.equal(q.unit, 's'); assert.equal(q.stat, 'mean'); assert.equal(q.normalisedTo, 'XS'); assert.equal(q.n, 3);
  assert.ok(q.p50 > 0 && q.p95 >= q.p50);
});

test('callOverhead is compile plus provisioning in ms; resume is provisioning over rows where it is above 0, in s', () => {
  const f = Snow.calibrate([row({ COMPILATION_TIME: 100 }), row({ COMPILATION_TIME: 50, QUEUED_PROVISIONING_TIME: 2000 }), row({ COMPILATION_TIME: 30 })], ELS, kinds);
  assert.equal(f.elements.wh.callOverhead.value, Math.round((2180 / 3) * 1e6) / 1e6);
  assert.equal(f.elements.wh.callOverhead.unit, 'ms');
  assert.deepEqual([f.elements.wh.resume.value, f.elements.wh.resume.n, f.elements.wh.resume.unit], [2, 1, 's']);
  const none = Snow.calibrate([row({})], ELS, kinds);
  assert.equal(none.elements.wh.resume, undefined, 'no provisioning rows, no resume');
});

test('failed rows do not count for timings; CALL rows stay out of the warehouse timings', () => {
  const f = Snow.calibrate([row({}), row({ EXECUTION_TIME: 99999, EXECUTION_STATUS: 'FAIL' }), row({ QUERY_TYPE: 'CALL', EXECUTION_TIME: 600000, QUERY_TAG: 'import-run' })], ELS, kinds);
  assert.equal(f.elements.wh.queryTime.n, 1); assert.equal(f.elements.wh.queryTime.value, 1);
});

test('a job: p10 and p90 of the CALL elapsed time, in minutes', () => {
  const rows = Array.from({ length: 11 }, (_, i) => row({ QUERY_TYPE: 'CALL', QUERY_TAG: 'import-run', TOTAL_ELAPSED_TIME: (5 + i) * 60000 }));   // 5..15 min
  const f = Snow.calibrate(rows, ELS, kinds);
  const j = f.elements.importRun;
  assert.deepEqual([j.durationMin.value, j.durationMin.stat, j.durationMin.unit, j.durationMin.n], [6, 'p10', 'min', 11]);
  assert.deepEqual([j.durationMax.value, j.durationMax.stat], [14, 'p90']);
});

test('relationships come from both ends; unmapped lists what no element claims; source dates are the min and max', () => {
  const f = Snow.calibrate([row({}), row({ START_TIME: '2026-09-09 01:00:00' }), row({ WAREHOUSE_NAME: 'OTHER_WH' }), row({ QUERY_TAG: 'stray' }), row({ QUERY_TAG: '' })], ELS, kinds);
  assert.deepEqual(f.relationships, { 'api -> wh': { queries: { value: 2, n: 2 } } });
  assert.deepEqual(f.unmapped, ['query_tag stray', 'warehouse OTHER_WH']);
  assert.deepEqual([f.source.kind, f.source.from, f.source.to], ['snowflake', '2026-09-01', '2026-09-09']);
});

test('mapping: warehouse compares case-insensitively; two claimants are ambiguous and map nothing', () => {
  const idx = Mapping.build([...ELS, { key: 'dup', kind: 'service', props: { 'd.telemetry.query_tag': 'pricing-api' } }]);
  assert.equal(idx.lookup('warehouse', 'Pricing_WH'), 'wh');
  assert.equal(idx.lookup('queryTag', 'pricing-api'), null);
  assert.deepEqual(idx.ambiguous, [{ field: 'queryTag', value: 'pricing-api', keys: ['api', 'dup'] }]);
  const f = Snow.calibrate([row({})], [...ELS, { key: 'dup', kind: 'service', props: { 'd.telemetry.query_tag': 'pricing-api' } }], kinds);
  assert.deepEqual(f.unmapped, ['ambiguous queryTag "pricing-api": claimed by api, dup']);
  assert.deepEqual(f.relationships, {});
});

test('a warehouse claimed by a non-snowflake element is reported, not calibrated', () => {
  const f = Snow.calibrate([row({})], [{ key: 'svc', kind: 'service', props: { 'd.telemetry.warehouse': 'PRICING_WH' } }], kinds);
  assert.deepEqual(f.elements, {}); assert.match(f.unmapped[0], /not a snowflake kind/);
});

test('the synthetic sample gives a file that validates against the metamodel', () => {
  const f = Snow.calibrate(sample.rows, ELS, kinds, { file: 'snowflake-query-history-sample.json' });
  assert.deepEqual(Shape.validate(f, kinds, ELS), { ok: true, errors: [] });
  assert.deepEqual(Object.keys(f.elements).sort(), ['importRun', 'wh']);
  assert.ok(f.elements.wh.resume && f.elements.wh.resume.n >= 3);
  assert.ok(f.unmapped.includes('warehouse REPORTING_WH') && f.unmapped.includes('query_tag mystery-tag'));
  const { provenance } = Shape.merge({}, [f], {}, { kinds, elements: ELS });
  assert.match(Shape.describe(provenance.wh.queryTime), /^measured from snowflake over 28 days \(n=\d+\)$/);
});
