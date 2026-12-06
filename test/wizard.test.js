// The work item wizard (renderer/wizard.js): six item-level steps joined from the per-requirement flows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Flow = require('../renderer/flow.js');
const Wizard = require('../renderer/wizard.js');

const TAGGED = { tagged: ['Orders UI'], likely: [], images: false, none: false };
const base = { elements: 0, codeMap: true, landing: 'none', scenarios: 0, ui: TAGGED, acceptance: 0, items: [{ id: 'W-7', frozen: false, state: 'backlog' }], quality: { concern: null, scenarios: 0 } };
const flow = o => Flow.of({ ...base, ...o });
const READY = { elements: 2, acceptance: 1, scenarios: 1 };
const step = (w, k) => w.steps.find(x => x.key === k);
const item = { id: 'W-7', kind: 'feature', elements: ['Bookings API'] };
const review = { structural: false, performance: false, recorded: false };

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
  assert.deepEqual(w.next, { action: 'acceptance', label: 'Draft acceptance criteria', req: 'RE-3' });
  // A requirement that is not mapped holds the wizard at Map, and names it.
  const early = Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: flow(READY) }, { id: 'RE-3', flow: flow({}) }] });
  assert.deepEqual(early.current, { step: 'map', req: 'RE-3' });
  assert.equal(early.next.action, 'map');
  assert.equal(early.next.req, 'RE-3');
});

test('wizard: a bundle where one requirement skips quality still passes Behaviour, and says why', () => {
  const skipQ = flow(READY); // quality.concern null: skipped
  assert.equal(skipQ.steps.find(s => s.key === 'qualified').state, 'skipped');
  const wantsQ = flow({ ...READY, quality: { concern: 'within 2 seconds', scenarios: 1 } });
  const w = Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: skipQ }, { id: 'RE-2', flow: wantsQ }] });
  const b = step(w, 'behaviour');
  assert.equal(b.state, 'done');
  assert.deepEqual(b.skips.map(x => [x.req, x.reason]), [['RE-1', 'no quality concern on the page']]);
  assert.equal(w.current.step, 'lands');
  // A quality concern with no scenario yet holds the step on that requirement.
  const open = Wizard.of({ item, review, requirements: [{ id: 'RE-1', flow: skipQ }, { id: 'RE-2', flow: flow({ ...READY, quality: { concern: 'within 2 seconds', scenarios: 0 } }) }] });
  assert.deepEqual(open.current, { step: 'behaviour', req: 'RE-2' });
  assert.equal(open.next.action, 'quality');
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
  assert.deepEqual([at(review).state, at(review).reason], ['skipped', 'no structural change']);
  assert.equal(at(undefined).state, 'skipped');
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
