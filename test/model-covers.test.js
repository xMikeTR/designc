// The model covers these: which decisions are offered, and the d.why write rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const Decisions = require('../renderer/decisions.js');

const d = (id, o = {}) => ({ id, status: 'bound', effect: 'fix', kind: 'technical', statement: `S ${id}`, binds: ['A'], ...o });

test('coverable: live technical fix and build decisions only', () => {
  const list = [d('fix'), d('build', { effect: 'build' }), d('nokind', { kind: undefined }), d('acc', { effect: 'accept' }), d('biz', { kind: 'business', effect: 'fix' }),
    d('ret', { status: 'retired' }), d('sup', { status: 'superseded' }), d('noeff', { effect: undefined })];
  assert.deepEqual(Decisions.coverable(list).map(x => x.id), ['fix', 'build', 'nokind']);
  assert.deepEqual(Decisions.coverable(null), []);
});
test('whyText: statement then rationale, one line, cut at a word', () => {
  assert.equal(Decisions.whyText({ statement: 'Use  rowversion', rationale: 'Two\nwriters' }), 'Use rowversion Two writers');
  const long = Decisions.whyText({ statement: 'word '.repeat(100) }, 50);
  assert.ok(long.length <= 50 && long.endsWith('…'));
});
test('planWhy: writes only where the element has no d.why; never overwrites', () => {
  const have = new Set(['B']);
  const r = Decisions.planWhy([d('one', { binds: ['A', 'B'], rationale: 'because' }), d('two', { binds: ['A'] })], n => have.has(n));
  assert.deepEqual(r.writes, [{ element: 'A', text: 'S one because', decision: 'one' }]);
  assert.deepEqual(r.kept, [{ element: 'B', decision: 'one' }, { element: 'A', decision: 'two' }]);
});
test('planWhy: a decision binding nothing writes nothing', () => {
  assert.deepEqual(Decisions.planWhy([d('x', { binds: [] })], () => false), { writes: [], kept: [] });
});
