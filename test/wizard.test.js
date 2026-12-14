// The work item wizard (renderer/wizard.js): six item-level steps joined from the per-requirement flows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Flow = require('../renderer/flow.js');
const Wizard = require('../renderer/wizard.js');

const TAGGED = { tagged: ['Orders UI'], likely: [], images: false, none: false };
// These tests are about the other steps: the screen spec of the UI element is bound and approved, so that step is done.
const SCREENED = { pack: true, registry: true, none: false, elements: [{ element: 'Orders UI', spec: 'bound', screen: 'orders', legacy: null, previews: 'approved' }] };
const base = { screen: SCREENED, elements: 0, codeMap: true, landing: 'none', scenarios: 0, ui: TAGGED, acceptance: 0, items: [{ id: 'W-7', frozen: false, state: 'backlog' }], quality: { concern: null, none: true, scenarios: 0 }, review: { structural: false, performance: false, recorded: false, placed: true, existing: 1 } };
const flow = o => Flow.of({ ...base, ...o });
const READY = { elements: 2, acceptance: 1, scenarios: 1 };
const step = (w, k) => w.steps.find(x => x.key === k);
const item = { id: 'W-7', kind: 'feature', elements: ['Bookings API'] };
const review = { structural: false, performance: false, recorded: false, placed: true, existing: 1 };

test('wizard: six item-level steps, in order', () => {
  assert.deepEqual(Wizard.of({ item, requirements: [{ id: 'RE-1', flow: flow(READY) }] }).steps.map(s => s.key), ['scope', 'map', 'behaviour', 'lands', 'review', 'handover']);
});

test('wizard: a two-requirement item mid-way: the current requirement is the first one still open', () => {
  const w = Wizard.of({
    item, review, landing: 'none',
    requirements: [{ id: 'RE-1', flow: flow(READY) }, { id: 'RE-3', flow: flow({ elements: 1 }) }],
  });
  assert.equal(step(w, 'scope').state, 'done');
  assert.equal(step(w, 'map').state, 'done');
  assert.equal(step(w, 'behaviour').state, 'open', 'open until every requirement passes it');
  assert.deepEqual(w.current, { step: 'behaviour', req: 'RE-3' });
  assert.equal(w.index, 2);
  assert.deepEqual(step(w, 'behaviour').perReq.map(p => [p.id, p.state]), [['RE-1', 'done'], ['RE-3', 'open']]);
  assert.equal(step(w, 'behaviour').perReq[1].key, 'specified');
  assert.deepEqual(w.next, { action: 'writeacc', label: 'Write acceptance criteria', alts: [{ action: 'acceptance', label: 'Draft with the agent', secondary: true }], req: 'RE-3' });
  // A requirement that is not mapped holds the wizard at Map, and names it.
  const early = Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: flow(READY) }, { id: 'RE-3', flow: flow({}) }] });
  assert.deepEqual(early.current, { step: 'map', req: 'RE-3' });
  assert.equal(early.next.action, 'map');
  assert.equal(early.next.req, 'RE-3');
});

test('wizard: a bundle where one requirement recorded no quality need still passes Behaviour; an unanswered one holds it and asks', () => {
  const skipQ = flow(READY); // quality: none recorded: done, with its reason, never a silent skip
  assert.deepEqual([skipQ.steps.find(s => s.key === 'qualified').state, skipQ.steps.find(s => s.key === 'qualified').reason], ['done', 'recorded: no quality need']);
  const ask = Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: flow({ ...READY, quality: { concern: null, scenarios: 0 } }) }] });
  assert.deepEqual([ask.current, ask.next.action], [{ step: 'behaviour', req: 'RE-1' }, 'qualityno']);
  const wantsQ = flow({ ...READY, quality: { concern: 'within 2 seconds', scenarios: 1 } });
  const w = Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: skipQ }, { id: 'RE-2', flow: wantsQ }] });
  const b = step(w, 'behaviour');
  assert.equal(b.state, 'done');
  assert.deepEqual(b.skips, []);
  assert.equal(w.current.step, 'lands');
  // A quality concern with no scenario yet holds the step on that requirement.
  const open = Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: skipQ }, { id: 'RE-2', flow: flow({ ...READY, quality: { concern: 'within 2 seconds', scenarios: 0 } }) }] });
  assert.deepEqual(open.current, { step: 'behaviour', req: 'RE-2' });
  assert.equal(open.next.action, 'writeqas');
});

test('wizard: a bug item with no requirement runs map and where-it-lands once, for its reason', () => {
  const bug = { id: 'W-9', kind: 'bug', elements: ['Bookings API'], reason: 'double charge on retry' };
  const w = Wizard.of({ item: bug, requirements: [], review, landing: 'none' });
  assert.equal(step(w, 'map').state, 'done');
  assert.equal(step(w, 'behaviour').state, 'skipped');
  assert.match(step(w, 'behaviour').reason, /double charge on retry/);
  assert.deepEqual(w.current, { step: 'lands', req: null });
  assert.equal(w.next.action, 'place');
  assert.equal(w.next.item, 'W-9');
  assert.equal(w.next.req, undefined, 'a change of an item with no requirement names none');
  assert.equal(Wizard.of({ item: bug, requirements: [], review, landing: 'approved' }).current.step, 'handover');
  // No elements named yet: the map step is open and points at the file.
  const bare = Wizard.of({ item: { id: 'W-9', kind: 'bug', elements: [], reason: 'x' }, requirements: [] });
  assert.deepEqual(bare.current, { step: 'map', req: null });
  assert.equal(bare.next.action, 'file');
});

test('wizard: the scope step is open until the kind is confirmed', () => {
  const w = Wizard.of({ item: { id: 'W-7', elements: ['A'] }, requirements: [{ id: 'RE-1', flow: flow(READY) }] });
  assert.deepEqual(w.current, { step: 'scope', req: null });
  assert.equal(w.next.action, 'kind');
});

test('wizard: design review is skipped without a structural change, open with one, done once recorded', () => {
  const reqs = [{ id: 'RE-1', flow: flow(READY) }];
  const at = rv => step(Wizard.of({ item, requirements: reqs, landing: 'approved', review: rv }), 'review');
  assert.deepEqual([at(review).state, at(review).reason], ['skipped', 'edits 1 existing component; no new container, endpoint or call']);
  assert.equal(at(undefined).state, 'open', 'no evidence is not a skip');
  assert.deepEqual(at({ ...review, placed: false }).next, { action: 'land', label: 'Place this change on the code map first', item: 'W-7' });
  assert.equal(at({ ...review, structural: true }).state, 'open');
  assert.equal(at({ ...review, structural: true }).next.alt, undefined);
  assert.equal(at({ ...review, performance: true }).next.alt.action, 'noreview');
  assert.equal(at({ structural: true, performance: false, recorded: true }).state, 'done');
  const w = Wizard.of({ item, requirements: reqs, landing: 'approved', review: { ...review, structural: true } });
  assert.deepEqual(w.current, { step: 'review', req: null });
});

test('wizard: an all-done item stops at handover with nothing next; a frozen item shows no open step', () => {
  const reqs = [{ id: 'RE-1', flow: flow(READY) }];
  const ready = Wizard.of({ item, requirements: reqs, landing: 'approved', review });
  assert.deepEqual(ready.current, { step: 'handover', req: null });
  assert.equal(ready.finished, false);
  assert.deepEqual(ready.next, { action: 'freeze', label: 'Freeze W-7', item: 'W-7' });
  const frozen = Wizard.of({ item, requirements: reqs, landing: 'approved', review, frozen: true });
  assert.equal(frozen.finished, true);
  assert.equal(frozen.next, null);
  assert.equal(step(frozen, 'handover').state, 'done');
  assert.ok(frozen.steps.every(s => s.state !== 'open'));
  assert.deepEqual(frozen.current, { step: 'handover', req: null });
  // Frozen with a step that would still read open (no landing seen): the freeze already passed it.
  const odd = Wizard.of({ item, requirements: [{ id: 'RE-1', flow: flow({}) }], landing: 'none', review, frozen: true });
  assert.ok(odd.steps.every(s => s.state !== 'open'));
});

test('wizard: a requirement not yet covered holds step 4 on it, even when the layer is approved', () => {
  const w = Wizard.of({ item, review, landing: 'approved', requirements: [{ id: 'RE-1', flow: flow(READY), covered: true }, { id: 'RE-3', flow: flow(READY), covered: false }] });
  assert.deepEqual(w.current, { step: 'lands', req: 'RE-3' });
});

test('wizard: stepForAction sends the flow steps from the change layer onward to the wizard', () => {
  assert.equal(Wizard.stepForAction('land'), 'lands');
  assert.equal(Wizard.stepForAction('reviewland'), 'lands');
  assert.equal(Wizard.stepForAction('review'), 'review');
  assert.equal(Wizard.stepForAction('freeze'), 'handover');
  assert.equal(Wizard.stepForAction('acceptance'), null);
  assert.equal(Wizard.indexOf('behaviour'), 2);
});

test('wizard D2: coverage is per requirement; the first uncovered one is current and next places it', () => {
  const reqs = covered => [{ id: 'RE-1', flow: flow(READY), covered: covered[0] }, { id: 'RE-3', flow: flow(READY), covered: covered[1] }];
  const w = Wizard.of({ item, review, landing: 'proposed', requirements: reqs([true, false]) });
  assert.deepEqual(w.current, { step: 'lands', req: 'RE-3' });
  assert.deepEqual(step(w, 'lands').perReq.map(p => [p.id, p.state]), [['RE-1', 'done'], ['RE-3', 'open']]);
  assert.deepEqual(w.next, { action: 'place', label: 'Place where RE-3 changes', item: 'W-7', req: 'RE-3' });
  // Covered but not approved: approving is next, and the step stays open.
  const cov = Wizard.of({ item, review, landing: 'proposed', requirements: reqs([true, true]) });
  assert.equal(step(cov, 'lands').state, 'open');
  assert.deepEqual(cov.next, { action: 'approve', label: 'Approve where W-7 lands', item: 'W-7' });
  // Approved and covered: passed.
  assert.equal(step(Wizard.of({ item, review, landing: 'approved', requirements: reqs([true, true]) }), 'lands').state, 'done');
  // Without `covered` the item's layer decides for all of them (as in D1).
  assert.equal(step(Wizard.of({ item, review, landing: 'approved', requirements: [{ id: 'RE-1', flow: flow(READY) }] }), 'lands').state, 'done');
});

test('wizard D2: an item with no requirement places once, and needs a change before approving', () => {
  const bug = { id: 'W-9', kind: 'bug', elements: ['A'], reason: 'double charge' };
  assert.equal(Wizard.of({ item: bug, requirements: [], review, landing: 'proposed', changes: 0 }).next.action, 'place');
  assert.equal(Wizard.of({ item: bug, requirements: [], review, landing: 'proposed', changes: 2 }).next.action, 'approve');
});

test('wizard D2: a requirement the item lists but the registry lacks keeps Scope open and is named', () => {
  const w = Wizard.of({ item, review, missing: ['RE-9'], requirements: [{ id: 'RE-1', flow: flow(READY) }] });
  const sc = step(w, 'scope');
  assert.equal(sc.state, 'open');
  assert.deepEqual(sc.missing, ['RE-9']);
  assert.deepEqual(w.current, { step: 'scope', req: null });
  assert.deepEqual(w.next, { action: 'missing', label: 'RE-9 is not in the registry', item: 'W-7' });
  assert.deepEqual(step(Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: flow(READY) }] }), 'scope').missing, []);
});

// ---- step 3 badges (Wizard.badges)
const fs = require('node:fs');
const PRun = require('../renderer/prun.js');
const bookings = { path: 'behaviour/bookings-writes.p', text: fs.readFileSync(__dirname + '/../sample-registry/behaviour/bookings-writes.p', 'utf8') };
const pproj = { path: 'behaviour/Bookings.pproj', text: fs.readFileSync(__dirname + '/../sample-registry/behaviour/Bookings.pproj', 'utf8') };
const behaviour = [bookings, pproj];
const resolve = n => ({ 'Bookings API': 'S/API', 'Bookings DB': 'S/DB' }[n] || null);
const pAc = (o = {}) => ({ id: 'AC-p', requirement: 'RE-1', element: 'Bookings DB', verified_by: ['p'], p: { test: 'tcOptimistic', events: ['eCommitted'] }, cases: [{ given: 'g', then: 't' }], ...o });
const run = (outcome, extra = {}) => ({ kind: 'check', criterion: 'AC-p', outcome, source: 'local', p_hash: PRun.plan(pAc(), behaviour).hash, _ts: 5, ...extra });
const bd = o => Wizard.badges({ requirements: ['RE-1'], resolve, behaviour, ledger: [], acceptance: [], scenarios: [], testScenarios: [], ...o });

test('badges: a bundle item counts criteria, quality and test scenarios per element, for its own requirements only', () => {
  const b = bd({
    requirements: ['RE-1', 'RE-3'],
    acceptance: [{ id: 'a1', requirement: 'RE-1', element: 'Bookings API' }, { id: 'a2', requirement: 'RE-3', element: 'Bookings API' }, { id: 'a3', requirement: 'RE-9', element: 'Bookings API' }],
    scenarios: [{ id: 'q1', requirement: 'RE-3', artifact: 'Bookings API' }, { id: 'q2', requirement: 'RE-9', artifact: 'Bookings API' }],
    testScenarios: [{ id: 't1', requirement: 'RE-1', element: 'Bookings API' }, { id: 't2', requirement: 'RE-1' }, { id: 't3', requirement: 'RE-9', element: 'Bookings API' }],
  });
  assert.deepEqual(Object.keys(b), ['S/API']);
  assert.deepEqual([b['S/API'].count, b['S/API'].ac, b['S/API'].qas, b['S/API'].ts, b['S/API'].state], [4, 2, 1, 1, 'neutral']);
});

test('badges: a bug item with no requirement counts the test scenarios that reproduce it, and nothing else', () => {
  const b = bd({
    requirements: [], repros: ['W-9', 'W-9#B1'],
    acceptance: [{ id: 'a1', requirement: 'RE-1', element: 'Bookings API' }],
    testScenarios: [{ id: 't1', repro_of: 'W-9#B1', element: 'Bookings API' }, { id: 't2', repro_of: ['X', 'W-9'], element: 'Bookings API' }, { id: 't3', repro_of: 'W-8#B1', element: 'Bookings API' }],
  });
  assert.deepEqual([b['S/API'].count, b['S/API'].ts, b['S/API'].ac], [2, 2, 0]);
});

test('badges: an element name the model does not resolve is not counted', () => {
  assert.deepEqual(bd({ acceptance: [{ id: 'a1', requirement: 'RE-1', element: 'Nowhere' }, { id: 'a2', requirement: 'RE-1' }] }), {});
});

test('badges: a failing P run turns the element red; passing, stale, no run and could-not-run stay neutral', () => {
  const at = ledger => bd({ acceptance: [pAc()], ledger })['S/DB'];
  assert.deepEqual([at([run('fail')]).state, at([run('fail')]).failing, at([run('fail')]).count], ['fail', ['AC-p'], 1]);
  assert.equal(at([run('pass')]).state, 'neutral');
  assert.equal(at([]).state, 'neutral', 'no run yet');
  const stale = at([run('pass', { p_hash: 'deadbeefdeadbe' })]);
  assert.deepEqual([stale.state, stale.stale], ['neutral', ['AC-p']]);
  assert.equal(at([run('fail', { reason: 'toolchain: dotnet not found' })]).state, 'neutral');
  assert.equal(at([run('fail', { _ts: 1 }), run('pass', { _ts: 9 })]).state, 'neutral', 'the latest run decides');
});

test('badges: a criterion not verified by p is never red, and a failure on another element does not leak', () => {
  const plain = { id: 'AC-q', requirement: 'RE-1', element: 'Bookings DB', cases: [] };
  assert.equal(bd({ acceptance: [plain], ledger: [{ kind: 'check', criterion: 'AC-q', outcome: 'fail', _ts: 1 }] })['S/DB'].state, 'neutral');
  const b = bd({ acceptance: [pAc(), { id: 'a2', requirement: 'RE-1', element: 'Bookings API' }], ledger: [run('fail')] });
  assert.deepEqual([b['S/DB'].state, b['S/API'].state], ['fail', 'neutral']);
});
