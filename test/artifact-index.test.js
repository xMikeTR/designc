// The artifact index (A1 + A2): one row per artifact, a per-kind attention rule, and lookups. Pure, no UI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const V = require('../renderer/canvas/vocabulary.js');
const AI = require('../renderer/artifact-index.js');
Core.registerProperties(V.coreSpecs());

const NOW = Date.UTC(2026, 11, 9, 12);
const build = o => AI.build({ now: NOW, ...o });
const one = (kind, rec, extra) => build({ [kind]: [rec], ...extra }).rows[0];
const att = (kind, rec, extra) => { const r = one(kind, rec, extra); return [r.attention, r.why]; };
const pass = (id, o = {}) => ({ kind: 'check', decision: id, outcome: 'pass', _ts: 10, ...o });

// ---------- decisions ----------
const dec = (o = {}) => ({ id: 'D-1', status: 'bound', effect: 'mitigate', requirement: 'R-1', binds: ['Bookings DB'], resolves: ['DC002'], statement: 'Use rowversion', checks: ['p check'], ...o });

test('decision: the row carries the registry fields', () => {
  const r = one('decisions', dec({ supersedes: ['D-0'], relies_on: ['D-9'], _path: 'decisions/D-1.yaml' }), { ledger: [pass('D-1')] });
  assert.deepEqual(r, { kind: 'decision', id: 'D-1', title: 'Use rowversion', path: 'decisions/D-1.yaml', status: 'bound', attention: 'settled', why: '', elements: ['Bookings DB'], requirement: 'R-1',
    refs: [{ kind: 'decision', id: 'D-0' }, { kind: 'decision', id: 'D-9' }, { kind: 'requirement', id: 'R-1' }] });
});

test('decision: minted and checked need you (checked waits for a person to bind it)', () => {
  assert.equal(att('decisions', dec({ status: 'minted' }))[0], 'needs');
  assert.match(att('decisions', dec({ status: 'minted' }))[1], /^minted/);
  assert.deepEqual(att('decisions', dec({ status: 'checked' })), ['needs', 'checked: waiting for a person to bind it']);
  assert.equal(one('decisions', { id: 'D-2' }).status, 'minted');
  assert.equal(one('decisions', { id: 'D-2' }).attention, 'needs');
});

test('decision: bound needs a check, and a passing latest result to be settled', () => {
  assert.deepEqual(att('decisions', dec({ checks: [] })), ['needs', 'no check']);
  assert.deepEqual(att('decisions', dec(), { ledger: [] }), ['settled', 'not green yet']);
  assert.deepEqual(att('decisions', dec(), { ledger: [pass('D-1', { outcome: 'fail' })] }), ['settled', 'not green yet']);
  assert.deepEqual(att('decisions', dec(), { ledger: [pass('D-1')] }), ['settled', '']);
  // the latest one counts (Core.latestCheck), not any
  assert.deepEqual(att('decisions', dec(), { ledger: [pass('D-1', { _ts: 1 }), pass('D-1', { outcome: 'fail', _ts: 2 })] }), ['settled', 'regression?']);
  assert.equal(att('decisions', dec(), { ledger: [pass('D-1', { outcome: 'fail', _ts: 1 }), pass('D-1', { _ts: 2 })] })[0], 'settled');
  assert.equal(att('decisions', dec(), { ledger: [pass('D-other')] })[1], 'not green yet');
});

test('decision: an accepted risk or a business decision needs no check, as in the gate', () => {
  assert.equal(att('decisions', dec({ effect: 'accept', checks: [] }))[0], 'settled');
  assert.equal(att('decisions', dec({ effect: 'build', checks: ['TODO prove it'] }))[0], 'settled');
  assert.deepEqual(att('decisions', dec({ effect: 'accept', checks: ['run it'] })), ['settled', 'not green yet']);
  const b = one('decisions', dec({ kind: 'business', binds: ['R-7'], requirement: undefined, checks: [] }));
  assert.deepEqual([b.attention, b.elements, b.requirement], ['settled', [], 'R-7']);
});

test('decision: an assumption past its review_by needs you; a future one does not', () => {
  const ok = { ledger: [pass('D-1')] };
  assert.deepEqual(att('decisions', dec({ assumptions: [{ text: 'x', review_by: '2026-12-01' }] }), ok), ['needs', 'assumption due for review on 2026-12-01']);
  assert.equal(att('decisions', dec({ assumptions: [{ text: 'x', review_by: '2027-01-01' }] }), ok)[0], 'settled');
  assert.equal(att('decisions', dec({ assumptions: [{ text: 'x', review_by: new Date('2026-11-01') }] }), ok)[0], 'needs'); // js-yaml parses dates
});

test('decision: superseded and retired are archived, whatever else is wrong', () => {
  assert.equal(att('decisions', dec({ status: 'superseded', checks: [] }))[0], 'archived');
  assert.equal(att('decisions', dec({ status: 'retired' }))[0], 'archived');
});

// ---------- requirements ----------
test('requirement: unmapped or uncovered needs you; mapped and covered is settled', () => {
  const r = { id: 'R-1', title: 'Do the thing', elements: ['A'], _path: 'requirements/R-1.yaml' };
  assert.deepEqual(att('requirements', { ...r, elements: [] }), ['needs', 'unmapped: no elements']);
  assert.deepEqual(att('requirements', r), ['needs', 'no acceptance criterion']);
  assert.deepEqual(att('requirements', r, { acceptance: [{ id: 'AC-1', requirement: 'R-2' }] }), ['needs', 'no acceptance criterion']);
  const done = one('requirements', r, { acceptance: [{ id: 'AC-1', requirement: 'R-1' }] });
  assert.deepEqual([done.attention, done.title, done.elements, done.requirement], ['settled', 'Do the thing', ['A'], 'R-1']);
});

// ---------- acceptance ----------
const ac = (o = {}) => ({ id: 'AC-1', requirement: 'R-1', verified_by: ['p'], p: { test: 'tc' }, element: 'Tags UI', cases: [{ given: 'a', then: 'b' }], ...o });
const run = (o = {}) => ({ kind: 'check', criterion: 'AC-1', outcome: 'pass', _ts: 5, ...o });

test('acceptance: a P criterion that never ran or failed needs you; passing is settled', () => {
  assert.deepEqual(att('acceptance', ac(), { ledger: [] }), ['needs', 'P test case never run']);
  assert.deepEqual(att('acceptance', ac(), { ledger: [run({ outcome: 'fail' })] }), ['needs', 'P test case failing']);
  assert.deepEqual(att('acceptance', ac(), { ledger: [run()] }), ['settled', '']);
  assert.equal(att('acceptance', ac(), { ledger: [run({ _ts: 1 }), run({ outcome: 'fail', _ts: 2 })] })[0], 'needs');
  const r = one('acceptance', ac(), { ledger: [run()] });
  assert.deepEqual([r.elements, r.requirement, r.refs], [['Tags UI'], 'R-1', [{ kind: 'requirement', id: 'R-1' }]]);
});

test('acceptance: a criterion verified another way has no run signal, so it is settled', () => {
  assert.equal(att('acceptance', ac({ verified_by: ['ui'] }), { ledger: [] })[0], 'settled');
  assert.equal(att('acceptance', ac({ verified_by: undefined }), { ledger: [] })[0], 'settled');
});

test('acceptance: with behaviour files, PRun.state decides (a pass against changed files is stale)', () => {
  const fs = require('fs'), read = f => fs.readFileSync(__dirname + '/../sample-registry/behaviour/' + f, 'utf8');
  const files = [{ path: 'behaviour/bookings-writes.p', text: read('bookings-writes.p') }, { path: 'behaviour/Bookings.pproj', text: read('Bookings.pproj') }];
  const a = ac({ p: { test: 'tcOptimistic', events: ['eCommitted'] } });
  const hash = require('../renderer/prun.js').plan(a, files).hash;
  assert.equal(att('acceptance', a, { behaviour: files, ledger: [run({ p_hash: hash })] })[0], 'settled');
  assert.deepEqual(att('acceptance', a, { behaviour: files, ledger: [run({ p_hash: 'other' })] }), ['needs', 'P files changed since the last pass']);
  assert.deepEqual(att('acceptance', a, { behaviour: files, ledger: [] }), ['needs', 'P test case never run']);
});

// ---------- scenarios ----------
test('scenario: no measure or a proposed measure needs you; an agreed one is settled', () => {
  const s = { id: 'QAS-1', title: 'Fast', attribute: 'performance', artifact: 'Fares API', requirement: 'R-1', measure: { metric: 'p95', op: '<=', value: 200 } };
  assert.deepEqual(att('scenarios', { ...s, measure: undefined }), ['needs', 'no measure']);
  assert.equal(att('scenarios', { ...s, measure_status: 'proposed' })[0], 'needs');
  const r = one('scenarios', s);
  assert.deepEqual([r.attention, r.elements, r.requirement], ['settled', ['Fares API'], 'R-1']);
});

// ---------- test scenarios ----------
test('test-scenario: a minted structured scenario needs you; bound and plain ones are settled', () => {
  const t = { id: 'QT-1-ts-01', requirement: 'QT-1', title: 'Tags listed', given: ['a'], when: ['b'], then: ['c'] };
  assert.equal(att('testScenarios', t)[0], 'settled');
  assert.equal(att('testScenarios', { ...t, status: 'minted' })[0], 'needs');
  assert.equal(att('testScenarios', { ...t, screen: 'tags', steps: [{}] })[0], 'needs');
  assert.equal(att('testScenarios', { ...t, screen: 'tags', steps: [{}], status: 'bound' })[0], 'settled');
});

test('test-scenario: accepts the {rec, path} entries app.js keeps in A.testScenarios', () => {
  const r = one('testScenarios', { rec: { id: 'T-1', requirement: 'R-1', status: 'minted' }, path: 'test-scenarios/T-1.yaml' });
  assert.deepEqual([r.id, r.path, r.attention], ['T-1', 'test-scenarios/T-1.yaml', 'needs']);
});

// ---------- evals ----------
const NOWE = Date.UTC(2026, 9, 3, 12);
const dsl = 'workspace { model { s = softwareSystem "S" { a = container "Task agent" "" "MAF" "Agent" { properties { "d.agent.autonomy" "approve-writes" "d.agent.eval" "task-evals" } } } } }';
const ev = (o = {}) => ({ id: 'task-evals', agent: 'Task agent', command: 'node x.js', results: 'evals/results/t.json', thresholds: ['task_success >= 0.85'], _text: 'id: task-evals\n', ...o });
const evResult = (model, d, o = {}) => ({ kind: 'eval', eval: d.id, outcome: 'pass', metrics: { task_success: 0.9 }, cases: 4, fingerprint: Core.fingerprint(model, [...model.elements.values()].find(e => e.name === 'Task agent').id).hash, eval_hash: Core.evalHash(d), _ts: NOWE - 1000, ...o });

test('eval: invalid, failing and unrun need you; passing is settled; an eval no agent names is settled', () => {
  const m = Core.parse(dsl), d = ev(), at = (evals, ledger) => att('evals', evals[0], { evals, ledger, model: m, now: NOWE });
  assert.equal(at([{ ...d, thresholds: [] }], [])[0], 'needs');
  assert.match(at([{ ...d, thresholds: [] }], [])[1], /^invalid/);
  assert.equal(at([d], [])[0], 'needs');
  assert.equal(at([d], [evResult(m, d, { outcome: 'fail', reason: 'low' })])[0], 'needs');
  assert.deepEqual(at([d], [evResult(m, d)]), ['settled', '']);
  assert.equal(att('evals', d, { evals: [d], ledger: [], model: null })[0], 'settled');
  assert.deepEqual(one('evals', d, { evals: [d], model: m, now: NOWE }).elements, ['Task agent']);
});

// ---------- proposals ----------
test('proposal: minted and checked are open (need you); bound and rejected are archived', () => {
  const p = { id: 'P-1', statement: 'Add a lint rule', kind: 'lint rule' };
  assert.equal(att('proposals', p)[0], 'needs');
  assert.equal(att('proposals', { ...p, status: 'checked' })[0], 'needs');
  assert.equal(att('proposals', { ...p, status: 'bound' })[0], 'archived');
  assert.equal(att('proposals', { ...p, status: 'rejected' })[0], 'archived');
  assert.equal(one('proposals', p).title, 'Add a lint rule');
});

// ---------- handovers ----------
test('handover: frozen, so settled; its refs are what it froze', () => {
  const r = one('handovers', { id: '20261102-abcd1234', work_item: 'W-tags', requirements: ['DEMO-7'], decisions: ['sort'], scenarios: ['QAS-1'], acceptance: ['AC-1'], evals: { 'task-evals': 'abc' }, in_scope: ['Tags UI'], _path: 'handovers/x/handover.yaml' });
  assert.deepEqual([r.attention, r.title, r.requirement, r.elements], ['settled', 'W-tags', 'DEMO-7', ['Tags UI']]);
  assert.deepEqual(r.refs.map(x => `${x.kind}:${x.id}`), ['requirement:DEMO-7', 'decision:sort', 'scenario:QAS-1', 'acceptance:AC-1', 'eval:task-evals', 'work:W-tags']);
});

// ---------- lookups ----------
function sample() {
  return build({
    decisions: [dec({ id: 'D-1' }), dec({ id: 'D-2', status: 'superseded', binds: ['Fares API'], resolves: ['DC005'], supersedes: ['D-1'], requirement: 'R-2', statement: 'Cache the Surcharge table' })],
    requirements: [{ id: 'R-1', title: 'Escalations', elements: ['Bookings DB'] }, { id: 'R-2', title: 'Surcharges', elements: [] }],
    acceptance: [ac({ id: 'AC-1', requirement: 'R-1' })], proposals: [{ id: 'P-1', statement: 'about R-2' }],
    ledger: [pass('D-1')],
  });
}

test('lookups: byKind, byElement, byRequirement, refsTo', () => {
  const ix = sample();
  assert.deepEqual(ix.byKind('decision').map(r => r.id), ['D-1', 'D-2']);
  assert.deepEqual(ix.byKind('nothing'), []);
  assert.deepEqual(ix.byElement('Bookings DB').map(r => r.id), ['D-1', 'R-1']);
  assert.deepEqual(ix.byRequirement('R-1').map(r => r.id), ['D-1', 'R-1', 'AC-1']);
  assert.deepEqual(ix.refsTo('D-1').map(r => r.id), ['D-2']);
  assert.deepEqual(ix.refsTo('R-1').map(r => r.id), ['D-1', 'AC-1']);
  assert.deepEqual(ix.refsTo('R-1', 'decision'), []);
  assert.deepEqual(ix.refsTo('nope'), []);
});

test('lookups return copies: changing a result does not change the index', () => {
  const ix = sample();
  ix.byKind('decision').pop();
  assert.equal(ix.byKind('decision').length, 2);
});

test('search: case-insensitive over id, title, elements, requirement and finding codes', () => {
  const ix = sample(), ids = q => ix.search(q).map(r => r.id);
  assert.deepEqual(ids('d-2'), ['D-2']);
  assert.deepEqual(ids('SURCHARGE'), ['D-2', 'R-2']);
  assert.deepEqual(ids('fares api'), ['D-2']);
  assert.deepEqual(ids('dc002'), ['D-1']);
  assert.deepEqual(ids('dc005'), ['D-2']);
  assert.ok(ids('r-2').includes('D-2') && ids('r-2').includes('R-2'));
  assert.deepEqual(ids('escalations dc002'), []); // every word must match one row
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids('   '), []);
  assert.deepEqual(ids('zzz'), []);
});

// ---------- scale ----------
test('100 decisions: build and search stay fast and correct', () => {
  const decisions = [], ledger = [];
  for (let i = 1; i <= 100; i++) {
    const id = `D-${String(i).padStart(4, '0')}`, status = ['minted', 'checked', 'bound', 'bound', 'superseded'][i % 5];
    decisions.push(dec({ id, status, binds: [`Element ${i % 10}`], requirement: `R-${i % 7}`, resolves: [`DC${100 + (i % 6)}`], statement: `Decision number ${i} about thing ${i % 13}` }));
    if (i % 10 !== 3) ledger.push(pass(id, { outcome: i % 10 === 4 ? 'fail' : 'pass' }));
  }
  const t0 = process.hrtime.bigint();
  const ix = build({ decisions, ledger });
  for (let i = 0; i < 100; i++) ix.search('thing 5');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 500, `took ${ms} ms`);
  assert.equal(ix.rows.length, 100);
  const by = a => ix.rows.filter(r => r.attention === a).length;
  assert.equal(by('archived'), 20);
  assert.equal(by('needs') + by('settled') + by('archived'), 100);
  // minted (i%5==0) and checked (i%5==1) = 40 needs; a bound one with no result or a failure is only "not green yet", still settled
  assert.equal(by('needs'), 40);
  assert.equal(ix.byKind('decision').length, 100);
  assert.equal(ix.byElement('Element 3').length, 10);
  assert.equal(ix.byRequirement('R-0').length, decisions.filter(d => d.requirement === 'R-0').length);
  assert.equal(ix.search('D-0042').length, 1);
  assert.equal(ix.search('number 42 ').length, 1);
  assert.equal(ix.search('dc100').length, decisions.filter(d => d.resolves[0] === 'DC100').length);
  assert.equal(ix.search('decision').length, 100);
});

// ---------- robustness ----------
test('missing, empty and malformed inputs do not throw', () => {
  for (const input of [undefined, null, {}, [], 'x', 5, { decisions: null }, { decisions: [] }, { decisions: 'x', requirements: 7, ledger: {}, model: 'm' },
    { decisions: [null, 3, 'x', [], {}, { id: '' }, { id: 'D-1' }], requirements: [null, { id: 'R-1', elements: 'A' }], acceptance: [null, { id: 'A' }], scenarios: [{ id: 'S' }],
      testScenarios: [null, {}, { rec: null, path: 'p' }, { id: 'T' }], evals: [{ id: 'E' }, null], proposals: [{ id: 'P', status: 7 }], handovers: [{ id: 'H', evals: 'x', decisions: 'D-1' }], ledger: [null, 3, { kind: 'check' }], model: {} }]) {
    const ix = AI.build(input);
    assert.ok(Array.isArray(ix.rows));
    assert.deepEqual(ix.byKind('decision').length >= 0 && ix.byElement('x'), []);
    assert.deepEqual(ix.search('x').length >= 0 && ix.refsTo('no-such-id'), []);
    for (const r of ix.rows) assert.ok(AI.ATTENTION.includes(r.attention));
  }
  assert.deepEqual(AI.build().rows, []);
  assert.deepEqual(AI.build({}).byRequirement('R'), []);
  assert.deepEqual(AI.build({}).byKind(undefined), []);
  assert.deepEqual(AI.build({}).search(undefined), []);
});

test('a row never lacks the documented fields', () => {
  const ix = build({ decisions: [{ id: 'D-1' }], requirements: [{ id: 'R-1' }], acceptance: [{ id: 'A-1' }], scenarios: [{ id: 'S-1' }], testScenarios: [{ id: 'T-1' }], evals: [{ id: 'E-1' }], proposals: [{ id: 'P-1' }], handovers: [{ id: 'H-1' }] });
  assert.equal(ix.rows.length, 8);
  for (const r of ix.rows) assert.deepEqual(Object.keys(r), ['kind', 'id', 'title', 'path', 'status', 'attention', 'why', 'elements', 'requirement', 'refs']);
});

// ---------- sidebar grouping (A3) ----------
const R = (id, o = {}) => ({ kind: 'decision', id, title: '', path: '', status: 'bound', attention: 'settled', why: '', elements: [], requirement: '', refs: [], ...o });

test('defaultGroup: the per-kind table', () => {
  assert.deepEqual(['decision', 'requirement', 'acceptance', 'scenario', 'eval', 'proposal', 'whatever'].map(AI.defaultGroup),
    ['element', 'none', 'requirement', 'element', 'element', 'sub', 'none']);
});

test('groupRows: by element puts a multi-element artifact under each, and counts it once in the header', () => {
  const rows = [R('D-1', { elements: ['B', 'A'] }), R('D-2', { elements: ['A'], attention: 'needs', why: 'x' })];
  const g = AI.groupRows(rows, 'element');
  assert.deepEqual(g.map(x => [x.key, x.rows.map(r => r.id)]), [['A', ['D-1', 'D-2']], ['B', ['D-1']]]);
  assert.equal(AI.headerText('Decisions', rows), 'Decisions (1 need you · 2)');
});

test('groupRows: "Not linked yet" sorts first; a business decision groups by its requirement', () => {
  const rows = [R('D-1', { elements: ['Z'] }), R('D-2'), R('D-3', { requirement: 'R-1' }), R('D-4', { elements: ['A'], requirement: 'R-9' })];
  const g = AI.groupRows(rows, 'element');
  assert.deepEqual(g.map(x => x.label), [AI.NOT_LINKED, 'A', 'R-1', 'Z']);
  assert.deepEqual(g[0].rows.map(r => r.id), ['D-2']);
  assert.equal(g[0].key, '');
});

test('groupRows: splits each group by attention and counts what is not archived', () => {
  const rows = [R('1', { elements: ['A'], attention: 'needs' }), R('2', { elements: ['A'] }), R('3', { elements: ['A'], attention: 'archived' })];
  const [g] = AI.groupRows(rows, 'element');
  assert.deepEqual([g.needs.length, g.settled.length, g.archived.length, g.total], [1, 1, 1, 2]);
});

test('groupRows: none, an unknown by, or no key anywhere is one unlabelled group', () => {
  const rows = [R('1'), R('2')];
  for (const by of ['none', 'bogus', 'element', 'sub']) { const g = AI.groupRows(rows, by); assert.equal(g.length, 1); assert.equal(g[0].key, null); assert.equal(g[0].rows.length, 2); }
});

test('groupRows: by requirement, status and sub', () => {
  const rows = [R('1', { requirement: 'R-2', status: 'minted', sub: 'lint rule' }), R('2', { requirement: 'R-1', status: 'bound' })];
  assert.deepEqual(AI.groupRows(rows, 'requirement').map(g => g.label), ['R-1', 'R-2']);
  assert.deepEqual(AI.groupRows(rows, 'status').map(g => g.label), ['bound', 'minted']);
  assert.deepEqual(AI.groupRows(rows, 'sub').map(g => g.label), [AI.NOT_LINKED, 'lint rule']);
});

test('headerText: names what needs you, and says nothing about archived', () => {
  assert.equal(AI.headerText('Decisions', [R('1'), R('2', { attention: 'archived' })]), 'Decisions (1)');
  assert.equal(AI.headerText('Decisions', [R('1', { attention: 'needs' }), R('2'), R('3', { attention: 'needs' })]), 'Decisions (2 need you · 3)');
  assert.equal(AI.headerText('X', []), 'X (0)');
});

test('settledFolded: every kind folds Settled except requirements, which carry a next step', () => {
  assert.deepEqual(['decision', 'acceptance', 'scenario', 'eval', 'proposal', 'requirement'].map(AI.settledFolded), [true, true, true, true, true, false]);
});

test('decision: fix/build receipts show no check label and never need you for a check', () => {
  for (const effect of ['fix', 'build']) assert.deepEqual(att('decisions', dec({ effect }), { ledger: [pass('D-1', { outcome: 'fail' })] }), ['settled', '']);
  assert.deepEqual(att('decisions', dec({ effect: 'fix' }), { ledger: [] }), ['settled', '']);
});

test('decision: another effect with a failing or missing check is "not green yet", or "regression?" after a pass, and settled', () => {
  assert.deepEqual(att('decisions', dec({ effect: 'mitigate' }), { ledger: [pass('D-1', { outcome: 'fail' })] }), ['settled', 'not green yet']);
  assert.deepEqual(att('decisions', dec({ effect: 'mitigate' }), { ledger: [] }), ['settled', 'not green yet']);
  assert.deepEqual(att('decisions', dec({ effect: 'mitigate' }), { ledger: [pass('D-1', { _ts: 1 }), pass('D-1', { outcome: 'fail', _ts: 2 })] }), ['settled', 'regression?']);
});

test('Core.checkVerdict: receipt, none, pass, build (red, never passed), regressed (was passing)', () => {
  const C = require('../renderer/core.js');
  const d = o => ({ id: 'D-1', effect: 'mitigate', ...o });
  const f = (ts, outcome = 'fail') => pass('D-1', { outcome, _ts: ts });
  assert.equal(C.checkVerdict([f(1)], d({ effect: 'fix' })), 'receipt');
  assert.equal(C.checkVerdict([f(1)], d({ effect: 'build' })), 'receipt');
  assert.equal(C.checkVerdict([f(1)], d({ effect: 'fix', kind: 'business' })), 'build');
  assert.equal(C.checkVerdict([], d()), 'none');
  assert.equal(C.checkVerdict([f(1)], d()), 'build');
  assert.equal(C.checkVerdict([f(1, 'pass'), f(2)], d()), 'regressed');
  assert.equal(C.checkVerdict([f(1), f(2, 'pass')], d()), 'pass');
});
