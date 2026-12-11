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

// K5: coverStatus
const diag = (code, names, o = {}) => ({ code, loc: { names }, ...o });
test('coverStatus: covered when nothing it resolved is raised on what it binds', () => {
  const r = Decisions.coverStatus(d('a', { resolves: ['DC002'] }), { diags: [diag('DC002', ['Other'])] });
  assert.deepEqual([r.covered, r.reason], [true, 'covered']); assert.match(r.detail, /no longer raises DC002/);
});
test('coverStatus: still_raised names the codes and elements; a suppressed finding is ignored', () => {
  const x = d('a', { resolves: ['DC002'], binds: ['A', 'B'] });
  const r = Decisions.coverStatus(x, { diags: [diag('DC002', ['B'])] });
  assert.equal(r.reason, 'still_raised'); assert.match(r.detail, /DC002 on B/); assert.equal(r.covered, false);
  assert.equal(Decisions.coverStatus(x, { diags: [diag('DC002', ['B'], { suppressed: true })] }).reason, 'covered');
});
test('coverStatus: build is work_open until its work item is done', () => {
  const x = d('b', { effect: 'build', work: 'W1', resolves: ['DC002'] });
  assert.equal(Decisions.coverStatus(x, { workStates: { W1: 'doing' } }).reason, 'work_open');
  assert.equal(Decisions.coverStatus(x, { workStates: {} }).reason, 'work_open');
  assert.equal(Decisions.coverStatus(x, { workStates: { W1: 'done' } }).reason, 'covered');
});
test('coverStatus: a TODO check is todo_check; a real check is fine', () => {
  assert.equal(Decisions.coverStatus(d('t', { resolves: ['DC002'], checks: ['TODO prove it'] }), {}).reason, 'todo_check');
  assert.equal(Decisions.coverStatus(d('t', { resolves: ['DC002'], checks: ['p check -tc x'] }), {}).reason, 'covered');
});
test('coverStatus: nothing to resolve or bind is unverifiable', () => {
  assert.equal(Decisions.coverStatus(d('u', { resolves: [] }), {}).reason, 'unverifiable');
  assert.equal(Decisions.coverStatus(d('u', { resolves: ['DC002'], binds: [] }), {}).reason, 'unverifiable');
});
test('coverStatus: precedence still_raised, work_open, todo_check, unverifiable', () => {
  const all = d('p', { effect: 'build', work: 'W1', resolves: ['DC002'], checks: ['TODO x'] });
  assert.equal(Decisions.coverStatus(all, { diags: [diag('DC002', ['A'])], workStates: {} }).reason, 'still_raised');
  assert.equal(Decisions.coverStatus(all, { workStates: {} }).reason, 'work_open');
  assert.equal(Decisions.coverStatus(d('p', { resolves: ['DC002'], checks: ['TODO x'] }), {}).reason, 'todo_check');
  assert.equal(Decisions.coverStatus(d('p', { resolves: [], checks: ['TODO x'] }), {}).reason, 'todo_check');
});
test('coverStatus: business decisions are never coverable', () => {
  assert.deepEqual(Decisions.coverable([d('biz', { kind: 'business' })]), []);
});
