// Calibration slice 1a: the calibration file shape, validation, layer merge, provenance text and what can be kept.
const test = require('node:test');
const assert = require('node:assert/strict');
const MM = require('../renderer/metamodel.js');
const RK = require('../renderer/runtime/kinds.js');
const Shape = require('../renderer/calibration/shape.js');

const kinds = RK.fromMetamodel(MM.load());
const ELS = [{ key: 'wh', kind: 'snowflake' }, { key: 'importRun', kind: 'job' }];
const file = (over = {}, params = {}) => ({ version: 1, source: { kind: 'snowflake', file: 'a.json', from: '2026-09-01', to: '2026-09-28' },
  elements: { wh: { queryTime: { value: 2, unit: 's', stat: 'mean', n: 100 }, ...params } }, relationships: {}, unmapped: [], ...over });
const ctx = { kinds, elements: ELS };

test('validate accepts a good file and catches a wrong unit, an unknown param, a bad value, an unknown element', () => {
  assert.deepEqual(Shape.validate(file(), kinds, ELS), { ok: true, errors: [] });
  assert.equal(Shape.validate(file(), kinds).ok, true, 'without an element list, unknown elements are not errors');
  const e = o => Shape.validate(file({}, o), kinds, ELS).errors.join('|');
  assert.match(e({ queryTime: { value: 2000, unit: 'ms', stat: 'mean', n: 1 } }), /unit "ms" does not match/);
  assert.match(e({ nonsense: { value: 1, unit: 's', stat: 'mean', n: 1 } }), /no such param/);
  assert.match(e({ resume: { value: NaN, unit: 's', stat: 'mean', n: 1 } }), /finite number/);
  assert.match(Shape.validate(file({ elements: { ghost: {} } }), kinds, ELS).errors.join(), /"ghost" is not in the design/);
  assert.match(Shape.validate(file({ version: 2 }), kinds).errors.join(), /version must be 1/);
  assert.match(Shape.validate(file({ source: { kind: 'snowflake', file: 'a', from: 'x', to: '2026-01-01' } }), kinds).errors.join(), /source.from/);
});

test('merge: default < model < calibration < sandbox, the last calibration file wins', () => {
  const second = file({ source: { kind: 'snowflake', file: 'b.json', from: '2026-10-01', to: '2026-10-07' } }, {}); second.elements.wh.queryTime.value = 3;
  let r = Shape.merge({}, [], {}, ctx);
  assert.deepEqual([r.params.wh.queryTime, r.provenance.wh.queryTime.layer], [1.5, 'default']);
  r = Shape.merge({ wh: { queryTime: 2.5 } }, [], {}, ctx);
  assert.deepEqual([r.params.wh.queryTime, r.provenance.wh.queryTime.layer], [2.5, 'model']);
  r = Shape.merge({ wh: { queryTime: 2.5 } }, [file(), second], {}, ctx);
  assert.equal(r.params.wh.queryTime, 3); assert.equal(r.provenance.wh.queryTime.source.file, 'b.json'); assert.equal(r.provenance.wh.queryTime.days, 7);
  r = Shape.merge({ wh: { queryTime: 2.5 } }, [file(), second], { wh: { queryTime: 4 } }, ctx);
  assert.deepEqual([r.params.wh.queryTime, r.provenance.wh.queryTime.layer], [4, 'sandbox']);
  assert.equal(r.params.wh.clusters, 1, 'untouched params keep their default');
});

test('merge clamps to the param range and says so', () => {
  const f = file({}, { callOverhead: { value: 99999, unit: 'ms', stat: 'mean', n: 5 } });
  const r = Shape.merge({}, [f], {}, ctx);
  assert.equal(r.params.wh.callOverhead, 5000); assert.equal(r.provenance.wh.callOverhead.clamped, true); assert.equal(r.provenance.wh.callOverhead.layer, 'calibration');
  assert.equal(r.provenance.wh.queryTime.clamped, undefined);
  assert.match(Shape.describe(r.provenance.wh.callOverhead), /clamped/);
});

test('describe gives the short line Play shows', () => {
  const r = Shape.merge({ wh: { clusters: 2 } }, [file()], { wh: { resume: 3 } }, ctx);
  assert.equal(Shape.describe(r.provenance.wh.queryTime), 'measured from snowflake over 28 days (n=100)');
  assert.equal(Shape.describe(r.provenance.wh.concurrency), 'default');
  assert.equal(Shape.describe(r.provenance.wh.clusters), 'from the model');
  assert.equal(Shape.describe(r.provenance.wh.resume), 'set in the sandbox');
  assert.equal(Shape.describe({ layer: 'calibration', source: { kind: 'snowflake', from: '2026-09-01', to: '2026-09-01' }, n: 4, days: 1 }), 'measured from snowflake over 1 day (n=4)');
});

test('only params with a model binding can be kept into d.*', () => {
  assert.equal(Shape.promotable(kinds, 'snowflake', 'queryTime'), true);
  assert.equal(Shape.promotable(kinds, 'snowflake', 'callOverhead'), false);
  assert.equal(Shape.promotable(kinds, 'job', 'durationMin'), false);
  assert.equal(Shape.promotable(kinds, 'nokind', 'x'), false);
});

// staleness: the newest source.to across the files, in whole days; null when fresh or when no file has a valid to.
const at = (to) => ({ source: { to } }), NOW = new Date('2026-12-15T10:00:00Z');
test('staleness: the newest to wins, whatever the order', () => {
  assert.deepEqual(Shape.staleness([at('2026-11-01'), at('2026-12-01'), at('2026-10-01')], NOW), { to: '2026-12-01', age: 14 });
});
test('staleness: an invalid or missing to is ignored; null when none is valid', () => {
  assert.deepEqual(Shape.staleness([at('nope'), at(undefined), { source: {} }, {}, null, at('2026-11-01')], NOW), { to: '2026-11-01', age: 44 });
  assert.equal(Shape.staleness([at('nope'), {}], NOW), null);
  assert.equal(Shape.staleness([], NOW), null);
});
test('staleness: 13 days old is fresh, 14 is stale, and days can be passed', () => {
  assert.equal(Shape.staleness([at('2026-12-02')], NOW), null);
  assert.deepEqual(Shape.staleness([at('2026-12-01')], NOW), { to: '2026-12-01', age: 14 });
  assert.equal(Shape.staleness([at('2026-12-01')], NOW, 15), null);
  assert.equal(Shape.STALE_DAYS, 14);
});
