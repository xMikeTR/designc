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
test('premerge promotes the deferred warnings to blockers', () => {
  const g = run([chk('fail', 1)]);
  const p = Premerge.gate([{ key: 'u', id: 'u', elements: ['A'], requirements: [] }], { g, model, decisions: [biz, tech] });
  assert.equal(p.ready, false);
  assert.deepEqual(mine(p.clauses), ['t1: check not green yet (expected until built)']);
  assert.equal(p.perUnit[0].clauses.length, 1);
  const ok = Premerge.gate([{ key: 'u', id: 'u', elements: ['A'], requirements: [] }], { g: run([chk('pass', 1)]), model, decisions: [biz, tech] });
  assert.equal(ok.ready, true);
});
