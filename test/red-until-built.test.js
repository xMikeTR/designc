const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Premerge = require('../renderer/premerge.js');

const model = Core.parse('workspace { model { A = softwareSystem "A" } }');
const biz = { id: 'b1', status: 'bound', kind: 'business', evidence: 'https://wiki.example.com/p', binds: [], promoted_against: [] };
const tech = { id: 't1', status: 'bound', kind: 'technical', effect: 'accept', relies_on: ['b1'], binds: ['A'], checks: ['./c.sh'], promoted_against: [] };
const chk = (outcome, _ts) => ({ kind: 'check', decision: 't1', check: './c.sh', outcome, _ts });
const run = (ledger, extra = {}) => Core.gate({ model, diags: [], decisions: [biz, tech], requirements: [], ledger, evidenceHosts: ['wiki.example.com'], ...extra });
const mine = (list) => list.filter(x => x.decision === 't1' && x.kind === 'check').map(x => x.text);

test('design: a missing check result is a warning, not a blocker', () => {
  const g = run([]);
  assert.deepEqual(mine(g.clauses), []);
  assert.deepEqual(mine(g.warnings), ['t1: check not green yet, no result recorded (expected until built)']);
  assert.equal(g.ready, true);
});
test('design: a failing check is a warning; a regression is labelled', () => {
  const f = run([chk('fail', 1)]);
  assert.equal(f.ready, true);
  assert.deepEqual(mine(f.warnings), ['t1: check not green yet (expected until built)']);
  const r = run([chk('pass', 1), chk('fail', 2)]);
  assert.equal(r.ready, true);
  assert.deepEqual(mine(r.warnings), ['t1: was passing, now failing: regression?']);
  assert.deepEqual(mine(run([chk('pass', 1)]).warnings), []);
  assert.deepEqual(mine(run([chk('fail', 1), chk('pass', 2)]).warnings), []);
});
test('merge phase: missing and failing checks block as before', () => {
  assert.deepEqual(mine(run([], { phase: 'merge' }).clauses), ['t1: no check result recorded yet']);
  assert.deepEqual(mine(run([chk('fail', 1)], { phase: 'merge' }).clauses), ['t1: last check failed']);
  assert.deepEqual(mine(run([chk('fail', 1)], { phase: 'merge' }).warnings), []);
});
test('scopedGate keeps the design warning and does not block', () => {
  const s = Core.scopedGate(run([chk('fail', 1)]), { model, elements: ['A'], decisions: [biz, tech] });
  assert.equal(s.ready, true);
  assert.equal(mine(s.warnings).length, 1);
});
const Work = require('../renderer/work.js');
test('design merge keeps deferred warnings as warnings: the gate over the units stays green', () => {
  const g = run([chk('fail', 1)]);
  const p = Premerge.gate([{ key: 'u', id: 'u', elements: ['A'], requirements: [] }], { g, model, decisions: [biz, tech] });
  assert.equal(p.ready, true);
  assert.deepEqual(mine(p.clauses), []);
});
test('the work item\'s Done carries the deferred warnings: red check, sign-off and fitness block until green', () => {
  const item = { id: 'W-1', elements: ['A'], requirement: 'QT-1', done_when: [{ gate: 'true' }] };
  const ctx = { events: [{ kind: 'item_gate', item: 'W-1', gate: 'true', outcome: 'pass', commit: 'abc1234', _ts: 1 }], commit: 'abc1234', onMain: true };
  const deferredOf = g => Core.scopedGate(g, { model, elements: ['A'], decisions: [biz, tech] }).warnings.filter(w => w.deferred === 'merge');
  const red = Work.doneProblems(item, { ...ctx, deferred: deferredOf(run([chk('fail', 1)])) });
  assert.deepEqual(red, ['Not green yet: t1: check not green yet (expected until built).']);
  assert.deepEqual(Work.doneProblems(item, { ...ctx, deferred: deferredOf(run([chk('fail', 1), chk('pass', 2)])) }), []);
  // business sign-off: a business decision with no evidence host is deferred too, and blocks Done.
  const bizA = { ...biz, binds: ['A'] };
  const signoff = Core.scopedGate(run([chk('pass', 1)], { evidenceHosts: [], decisions: [bizA, tech] }), { model, elements: ['A'], decisions: [bizA, tech] }).warnings.filter(w => w.deferred === 'merge');
  assert.ok(signoff.length > 0);
  assert.ok(Work.doneProblems(item, { ...ctx, deferred: signoff }).some(m => /^Not green yet: .*evidence/.test(m)));
  // fitness function
  const fit = [{ kind: 'scenario', deferred: 'merge', text: 'QS-1: fitness function not green yet (expected until built)' }];
  assert.match(Work.doneProblems(item, { ...ctx, deferred: fit })[0], /fitness function not green yet/);
});
test('the work item\'s Done carries a failing parity scenario of its requirements until it passes or diverges', () => {
  const item = { id: 'W-1', elements: ['A'], requirement: 'QT-1', done_when: [{ gate: 'true' }] };
  const ctx = { events: [{ kind: 'item_gate', item: 'W-1', gate: 'true', outcome: 'pass', commit: 'abc1234', _ts: 1 }], commit: 'abc1234', onMain: true };
  const rows = st => Premerge.parityRows(['QT-1'], { testScenarios: [{ id: 'ts1', requirement: 'QT-1' }], scenarios: [{ id: 'tags-list', test_scenarios: ['ts1'] }], last: () => ({ outcome: st, failures: [{ msg: 'x' }] }), divergences: [] });
  const bad = Work.doneProblems(item, { ...ctx, parityRows: rows('fail') });
  assert.equal(bad.length, 1); assert.match(bad[0], /Parity scenario tags-list fails with no divergence \(QT-1\)/);
  assert.deepEqual(Work.doneProblems(item, { ...ctx, parityRows: rows('pass') }), []);
});
