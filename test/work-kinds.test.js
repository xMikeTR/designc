const { test } = require('node:test');
const assert = require('node:assert/strict');
const Work = require('../renderer/work.js');
const Records = require('../renderer/records.js');

const ctx = { requirements: [{ id: 'DEMO-1', elements: ['Fares API'] }], items: [] };
const item = (o = {}) => ({ id: 'W-x', title: 'Something', elements: ['Fares API'], done_when: [{ gate: 'npm test' }], reason: 'why', ...o });

test('kind is optional and validated against ITEM_KINDS, apart from the done_when kinds', () => {
  assert.deepEqual(Work.ITEM_KINDS, ['feature', 'bug', 'performance', 'refactor', 'spike']);
  assert.ok(!Work.ITEM_KINDS.includes('gate') && Work.KINDS.includes('gate') && !Work.KINDS.includes('bug'));
  assert.deepEqual(Work.validate(item(), ctx), []);
  assert.deepEqual(Work.validate(item({ kind: 'bug' }), ctx), []);
  assert.ok(Work.validate(item({ kind: 'chore' }), ctx).some(m => /kind must be one of feature, bug/.test(m)));
});

test('an item with no kind gets no extra clauses and no Next (behaves as before)', () => {
  const g = Work.kindGate(item(), {});
  assert.deepEqual(g.clauses, []); assert.equal(g.freezable, true); assert.equal(g.kind, null);
  assert.equal(Work.nextFor(item(), [{ kind: 'acceptance', requirement: 'R' }]), null);
});

test('suggestKind: evidence, requirement, title words, investigation, refactor, else null', () => {
  const s = (o, c) => Work.suggestKind(o, c || {});
  assert.equal(s({ id: 'a', requirement: 'DEMO-1', title: 'Build fares' }).kind, 'feature');
  assert.equal(s({ id: 'a', title: 'Login is broken' }).kind, 'bug');
  assert.equal(s({ id: 'a', title: 'Fix the cart' }).kind, 'bug');
  assert.equal(s({ id: 'a', title: 'Search is slow' }).kind, 'performance');
  assert.equal(s({ id: 'a', title: 'Reduce latency' }).kind, 'performance');
  assert.equal(s({ id: 'a', evidence: [{ jira: 'ABC-1' }] }).kind, 'bug');
  assert.equal(s({ id: 'a', requirement: 'DEMO-1', evidence: [{ bug: 'x', expected: 'y', actual: 'z' }] }).kind, 'bug');
  assert.equal(s({ id: 'a', title: 'Why', target: { investigation: 'q' } }).kind, 'spike');
  assert.equal(s({ id: 'a', title: 'Tidy the repository layer' }).kind, 'refactor');
  assert.equal(s({ id: 'a', title: 'Clean up' }).kind, 'refactor');
  assert.equal(s({ id: 'a', title: 'Something else' }), null);
  assert.match(s({ id: 'a', title: 'Fix the cart' }).why, /fix/);
});

test('setKind edits one line and keeps every other', () => {
  const t = 'id: W-a\ntitle: "T"  # c\nrequirement: R\nelements: [A]\n';
  assert.equal(Work.setKind(t, 'bug'), 'id: W-a\ntitle: "T"  # c\nkind: bug\nrequirement: R\nelements: [A]\n');
  assert.equal(Work.setKind('id: W-a\nkind: bug\ntitle: x\n', 'spike'), 'id: W-a\nkind: spike\ntitle: x\n');
  assert.equal(Work.setKind('id: a\ntitle: >\n  long\n', 'bug'), 'id: a\ntitle: >\n  long\nkind: bug\n');
  assert.equal(Work.setKind(t, 'nope'), null);
});

test('feature: nothing added; a missing criterion is the Next', () => {
  const f = item({ kind: 'feature', requirement: 'DEMO-1' });
  assert.deepEqual(Work.kindGate(f, {}).clauses, []);
  const n = Work.nextFor(f, [{ kind: 'acceptance', requirement: 'DEMO-1', text: 'DEMO-1 has no acceptance criteria' }]);
  assert.deepEqual([n.action, n.requirement], ['writeacc', 'DEMO-1'], 'write by hand first');
  assert.deepEqual(n.alts.map(a => [a.action, a.label, a.requirement]), [['acceptance', 'Draft with the agent', 'DEMO-1']]);
});

const bug = (o = {}) => item({ kind: 'bug', evidence: [{ bug: 'Total is wrong', expected: '10', actual: '9' }], ...o });
test('bug: each bug line needs a repro test scenario naming it', () => {
  const none = Work.kindGate(bug(), { testScenarios: [] });
  assert.equal(none.clauses.length, 1);
  assert.equal(none.clauses[0].next.action, 'repro'); assert.match(none.clauses[0].next.label, /Write a repro test for B1: Total is wrong/);
  assert.deepEqual(Work.kindGate(bug(), { testScenarios: [{ id: 't', repro_of: 'Total is wrong', given: ['a'], when: ['b'], then: ['c'] }] }).clauses, []);
  // the item id names the only line; a list works
  assert.deepEqual(Work.kindGate(bug(), { testScenarios: [{ id: 't', repro_of: 'W-x', given: ['a'] }] }).clauses, []);
  assert.deepEqual(Work.kindGate(bug(), { testScenarios: [{ id: 't', repro_of: ['zzz', 'Total is wrong'] }] }).clauses, []);
  // a stub (TODO sentences) is not a repro; an unrelated scenario is not either
  assert.equal(Work.kindGate(bug(), { testScenarios: [{ id: 't', repro_of: 'Total is wrong', given: ['TODO the state'], when: ['b'], then: ['c'] }] }).clauses.length, 1);
  assert.equal(Work.kindGate(bug(), { testScenarios: [{ id: 't', requirement: 'DEMO-1', given: ['a'] }] }).clauses.length, 1);
});
test('bug: two lines need one repro each; the item id then names neither; a Jira key is a line', () => {
  const two = bug({ evidence: [{ bug: 'A' }, { jira: 'ABC-12' }] });
  assert.equal(Work.kindGate(two, { testScenarios: [{ repro_of: 'W-x' }] }).clauses.length, 2);
  const one = Work.kindGate(two, { testScenarios: [{ repro_of: 'A' }] });
  assert.equal(one.clauses.length, 1); assert.match(one.clauses[0].text, /ABC-12/);
  assert.deepEqual(Work.kindGate(two, { testScenarios: [{ repro_of: 'A' }, { repro_of: 'ABC-12' }] }).clauses, []);
});
test('bug with no bug line asks for a repro naming the item', () => {
  const b = item({ kind: 'bug', reason: 'seen in prod' });
  assert.equal(Work.kindGate(b, {}).clauses.length, 1);
  assert.deepEqual(Work.kindGate(b, { testScenarios: [{ repro_of: 'W-x' }] }).clauses, []);
});
test('reproStub derives what it can and is itself not a repro', () => {
  const b = bug({ requirement: 'DEMO-1' });
  const f = Work.reproStub(b, Work.bugLines(b)[0], []);
  assert.equal(f.path, 'test-scenarios/W-x-repro-B1.yaml');
  const y = require('js-yaml').load(f.text);
  assert.equal(y.requirement, 'DEMO-1'); assert.equal(y.repro_of, 'W-x#B1'); assert.deepEqual(y.then, ['10']);
  assert.deepEqual(Records.validate('test_scenario', y), []);
  assert.equal(Work.kindGate(b, { testScenarios: [y] }).clauses.length, 1);
  assert.equal(Work.reproStub(b, Work.bugLines(b)[0], ['W-x-repro-B1']).id, 'W-x-repro-B1-2');
});
test('records: a repro test may name no requirement; any other case still must', () => {
  const base = { id: 't', title: 'x', given: ['a'], when: ['b'], then: ['c'] };
  assert.ok(Records.validate('test_scenario', base).some(m => /requirement/.test(m)));
  assert.deepEqual(Records.validate('test_scenario', { ...base, repro_of: 'ABC-1' }), []);
  assert.ok(Records.validate('test_scenario', { ...base, repro_of: '' }).some(m => /repro_of/.test(m)));
  assert.deepEqual(Records.validate('decision', { id: 'd', status: 'minted', statement: 's', item: 'W-x' }), []);
});

const perf = (o = {}) => item({ kind: 'performance', ...o });
test('performance: a quality scenario on its elements with a real measure', () => {
  const none = Work.kindGate(perf(), { scenarios: [{ id: 'q', artifact: 'Other', measure: { p95: 1 } }] });
  assert.equal(none.clauses.length, 1); assert.equal(none.clauses[0].next.action, 'quality'); assert.equal(none.clauses[0].next.label, 'Draft a quality scenario');
  assert.equal(Work.kindGate(perf(), { scenarios: [{ id: 'q', artifact: 'Fares API', _path: 'scenarios/q.yaml' }] }).clauses[0].next.path, 'scenarios/q.yaml');
  const prop = Work.kindGate(perf(), { scenarios: [{ id: 'q', artifact: 'Fares API', measure: { metric: 'p95', value: 200 }, measure_status: 'proposed', _path: 'scenarios/q.yaml' }] });
  assert.equal(prop.clauses.length, 1); assert.match(prop.clauses[0].text, /proposed/);
  assert.deepEqual(Work.kindGate(perf(), { scenarios: [{ id: 'q', artifact: 'Fares API', measure: { metric: 'p95', value: 200 } }] }).clauses, []);
  assert.equal(Work.kindGate(perf({ requirement: 'DEMO-1' }), {}).clauses[0].next.requirement, 'DEMO-1');
});

const ref = (o = {}) => item({ kind: 'refactor', ...o });
const frz = { kind: 'handover', item: 'W-x', _ts: 100 };
test('refactor: no baseline is a note, never a block', () => {
  const g = Work.kindGate(ref(), { ledger: [] });
  assert.deepEqual(g.clauses, []); assert.equal(g.notes.length, 1); assert.match(g.notes[0], /nothing to compare/);
});
test('refactor: a check or fitness that passed at the last freeze and fails now blocks; one that failed before does not', () => {
  const sc = [{ id: 'q', artifact: 'Fares API', _path: 'scenarios/q.yaml' }, { id: 'q2', artifact: 'Fares API' }, { id: 'q3', artifact: 'Elsewhere' }];
  const dec = [{ id: 'D-1', binds: ['Fares API'], _path: 'decisions/D-1.yaml' }, { id: 'D-2', binds: ['Elsewhere'] }];
  const ledger = [frz,
    { kind: 'fitness', scenario: 'q', outcome: 'pass', _ts: 50 }, { kind: 'fitness', scenario: 'q', outcome: 'fail', _ts: 150 },
    { kind: 'fitness', scenario: 'q2', outcome: 'fail', _ts: 50 }, { kind: 'fitness', scenario: 'q2', outcome: 'fail', _ts: 150 },
    { kind: 'fitness', scenario: 'q3', outcome: 'pass', _ts: 50 }, { kind: 'fitness', scenario: 'q3', outcome: 'fail', _ts: 150 },
    { kind: 'check', decision: 'D-1', outcome: 'pass', _ts: 50 }, { kind: 'check', decision: 'D-1', outcome: 'fail', _ts: 150 },
    { kind: 'check', decision: 'D-2', outcome: 'pass', _ts: 50 }, { kind: 'check', decision: 'D-2', outcome: 'fail', _ts: 150 }];
  const g = Work.kindGate(ref(), { scenarios: sc, decisions: dec, ledger });
  assert.deepEqual(g.clauses.map(c => c.text.replace(/ passed.*/, '')), ['fitness q', 'the check of D-1']);
  assert.equal(g.clauses[0].next.path, 'scenarios/q.yaml');
  // a check that was never run at the baseline is missing data, not a block
  assert.deepEqual(Work.kindGate(ref(), { scenarios: sc, decisions: dec, ledger: [frz, { kind: 'check', decision: 'D-1', outcome: 'fail', _ts: 150 }] }).clauses, []);
  // fixed again afterwards
  assert.deepEqual(Work.kindGate(ref(), { scenarios: [sc[0]], ledger: [...ledger, { kind: 'fitness', scenario: 'q', outcome: 'pass', _ts: 200 }] }).clauses, []);
});

test('spike: never freezable; its finding is a decision naming the item', () => {
  const sp = item({ kind: 'spike', target: { investigation: 'q' }, elements: undefined, reason: undefined });
  const g = Work.kindGate(sp, { decisions: [] });
  assert.equal(g.freezable, false); assert.equal(g.clauses.length, 1); assert.equal(g.clauses[0].next.label, 'Record the finding');
  assert.equal(Work.nextFor(sp, g.clauses).action, 'finding');
  const done = Work.kindGate(sp, { decisions: [{ id: 'D-9', item: 'W-x', status: 'minted' }] });
  assert.equal(done.freezable, false); assert.deepEqual(done.clauses, []); assert.equal(Work.nextFor(sp, done.clauses), null);
  assert.equal(Work.kindGate(sp, { decisions: [{ id: 'D-9', item: 'W-x', status: 'rejected' }] }).clauses.length, 1);
  assert.equal(Work.kindGate(sp, { decisions: [{ id: 'D-9', item: 'W-other', status: 'bound' }] }).clauses.length, 1);
});
test('a spike is done only with a finding, when decisions are known', () => {
  const sp = { id: 'W-s', kind: 'spike', target: { investigation: 'q' }, done_when: [{ checklist: 'ok' }] };
  const base = { ticks: ['checklist:ok'] };
  assert.deepEqual(Work.doneProblems(sp, base), []);
  assert.match(Work.doneProblems(sp, { ...base, decisions: [] }).join(), /no recorded finding/);
  assert.deepEqual(Work.doneProblems(sp, { ...base, decisions: [{ item: 'W-s', status: 'bound' }] }), []);
});
test('nextFor puts the kind own clause before a missing criterion', () => {
  const b = bug({ requirement: 'DEMO-1' });
  const g = Work.kindGate(b, {});
  assert.equal(Work.nextFor(b, [{ kind: 'acceptance', requirement: 'DEMO-1' }, ...g.clauses]).action, 'repro');
});

test('removeRequirement: takes one id out of requirement:, whatever its shape, and keeps every other line', () => {
  const rm = (t, id) => Work.removeRequirement(t, id);
  assert.equal(rm('id: W-1\nrequirement: [RE-1, RE-9]\nelements: [A]\n', 'RE-9'), 'id: W-1\nrequirement: [RE-1]\nelements: [A]\n');
  assert.equal(rm('id: W-1\nrequirement: [RE-9]\nelements: [A]\n', 'RE-9'), 'id: W-1\nelements: [A]\n');
  assert.equal(rm('id: W-1\nrequirement: RE-9\nelements: [A]\n', 'RE-9'), 'id: W-1\nelements: [A]\n');
  assert.equal(rm('id: W-1\nrequirement:\n  - RE-1\n  - "RE-9"\nelements: [A]\n', 'RE-9'), 'id: W-1\nrequirement:\n  - RE-1\nelements: [A]\n');
  assert.equal(rm('id: W-1\nrequirement:\n  - RE-9\nelements: [A]\n', 'RE-9'), 'id: W-1\nelements: [A]\n');
  assert.equal(rm('id: W-1\nrequirement: RE-1\n', 'RE-9'), 'id: W-1\nrequirement: RE-1\n', 'not there: unchanged');
  assert.equal(rm('id: W-1\nrequirement: >\n  RE-9\n', 'RE-9'), null, 'a shape it cannot edit safely');
});

test('nextFor: an unfinished template is finished (opened), not created again; Draft with the agent stays second', () => {
  const f = item({ kind: 'feature', requirement: 'DEMO-1' });
  const u = [{ kind: 'acceptance', requirement: 'DEMO-1', id: 'AC-9', path: 'acceptance/AC-9.yaml' }];
  const n = Work.nextFor(f, [{ kind: 'acceptance', requirement: 'DEMO-1', text: 'DEMO-1 has no acceptance criteria' }], u);
  assert.deepEqual([n.action, n.label, n.path], ['open', 'Finish AC-9', 'acceptance/AC-9.yaml']);
  assert.deepEqual(n.alts.map(a => [a.action, a.label]), [['acceptance', 'Draft with the agent']]);
  // the gate sees a template as a criterion (no clause), and the step still stays open
  assert.equal(Work.nextFor(f, [], u).action, 'open');
  assert.equal(Work.nextFor(f, [], []), null);
});
