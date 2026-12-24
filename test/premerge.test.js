// The pre-merge check of a change (renderer/premerge.js): one test per blocker, the divergence honoured, the gate over a list of units.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Premerge = require('../renderer/premerge.js');
const Ledger = require('../renderer/ledger.js');

const model = Core.parse(`workspace "W" {
  model {
    s = softwareSystem "Bookings" {
      api = container "Bookings API" "" "C#"
      db = container "Bookings DB"
      mail = container "Mail"
    }
    api -> db "writes"
  }
}`);
const units = [
  { key: 'requirement:R-1', kind: 'requirement', id: 'R-1', elements: ['Bookings API'], requirements: ['R-1'], placed: 1 },
  { key: 'item:wi-2', kind: 'item', id: 'wi-2', elements: ['Mail'], requirements: [], placed: 0 },
];
const greenGate = { g: { ready: true, clauses: [] }, model, decisions: [] };
const diffOn = names => ({ elements: names.map(name => ({ name, change: 'changed', kind: 'container', fields: [] })), rels: [] });
const ts = [{ id: 'R-1-ts-01', requirement: 'R-1' }];
const scenarios = [{ id: 'orders-list', test_scenarios: ['R-1-ts-01'] }, { id: 'orders-new', test_scenarios: ['R-1-ts-01'] }, { id: 'other', test_scenarios: ['Z-ts-01'] }];
const results = { 'orders-list': { outcome: 'fail', failures: [{ step: 1, msg: 'column Date is dd/mm, legacy dd.mm' }] }, 'orders-new': { outcome: 'pass', failures: [] } };
const base = () => ({
  units, gate: greenGate, diff: diffOn(['Mail']),
  parity: { testScenarios: ts, scenarios, last: id => results[id] || null, divergences: [{ scenario: 'orders-list', requirement: 'R-1', reason: 'new format', by: 'mike' }] },
  review: { events: [{ kind: 'change_reviewed', change: 'orders', commit: 'aaa', _ts: 5 }], change: 'orders', tip: 'aaa', changed: [] },
  git: { moved: false, inProgress: false, base: 'main' },
});
const keys = r => r.blockers.map(b => b.key);

test('nothing blocks when the gate is green, the review is current, parity holds, the base has not moved and every unit has work', () => {
  const r = Premerge.evaluate(base());
  assert.deepEqual(r.blockers, []); assert.equal(r.ready, true);
});

test('blocker: the gate is not green, with the problems listed per unit', () => {
  const g = { ready: false, clauses: [
    { kind: 'finding', text: 'DC002 on Bookings API', about: ['Bookings API'] },
    { kind: 'finding', text: 'DC003 on Mail', about: ['Mail'] },
    { kind: 'finding', text: 'DC009 on Bookings DB', about: ['Bookings DB'] }, // no unit's element: outside, not blocking
    { kind: 'parse', text: '1 model error(s) must be fixed first' },
  ] };
  const r = Premerge.evaluate({ ...base(), gate: { ...greenGate, g } });
  assert.deepEqual(keys(r), ['gate']);
  assert.match(r.blockers[0].text, /gate is not green: 3 blocking items/);
  assert.deepEqual(r.gate.perUnit.map(p => [p.id, p.clauses.map(c => c.text)]), [['R-1', ['DC002 on Bookings API']], ['wi-2', ['DC003 on Mail']]]);
  assert.deepEqual(r.gate.shared.map(c => c.text), ['1 model error(s) must be fixed first']);
});

test('the gate runs over the union of the units: a requirement of unit 1 and an element of unit 2 both count', () => {
  const g = { ready: false, clauses: [{ kind: 'requirement', text: 'R-1 has no acceptance criterion', requirement: 'R-1' }, { kind: 'requirement', text: 'R-9 untraced', requirement: 'R-9' }] };
  const r = Premerge.gate(units, { g, model });
  assert.deepEqual(r.clauses.map(c => c.text), ['R-1 has no acceptance criterion']);
  assert.deepEqual(r.perUnit.map(p => p.clauses.length), [1, 0]);
  assert.equal(Premerge.gate([], { g: { ready: true, clauses: [] }, model }).ready, true);
});

test('blocker: no review approval, or an approval older than the last commit', () => {
  const none = Premerge.evaluate({ ...base(), review: { ...base().review, events: [] } });
  assert.deepEqual(keys(none), ['review']); assert.match(none.blockers[0].text, /No review approval at or after the last commit/);
  const stale = Premerge.evaluate({ ...base(), review: { ...base().review, tip: 'bbb', changed: [{ status: 'M', path: 'model/workspace.dsl' }] } });
  assert.deepEqual(keys(stale), ['review']); assert.match(stale.blockers[0].text, /1 changed file since the approval \(model\/workspace.dsl\)/);
  const unknown = Premerge.evaluate({ ...base(), review: { ...base().review, tip: 'bbb', changed: null } });
  assert.deepEqual(keys(unknown), ['review']);
  // Another change's approval does not count.
  assert.deepEqual(keys(Premerge.evaluate({ ...base(), review: { ...base().review, change: 'other' } })), ['review']);
});

test('a commit that only adds ledger lines after the approval does not make it stale; the latest approval wins', () => {
  const r = Premerge.evaluate({ ...base(), review: { ...base().review, tip: 'bbb', changed: [{ status: 'M', path: 'ledger/designc.jsonl' }] } });
  assert.deepEqual(r.blockers, []);
  const two = Premerge.latestReview([{ kind: 'change_reviewed', change: 'c', commit: 'old', _ts: 1 }, { kind: 'change_reviewed', change: 'c', commit: 'new', _ts: 9 }, { kind: 'change_reviewed', change: 'd', commit: 'x', _ts: 99 }], 'c');
  assert.equal(two.commit, 'new');
});

test('parity is a code fact: a failing scenario with no divergence is listed, never blocks the design merge', () => {
  const b = base(); b.parity.divergences = [];
  const r = Premerge.evaluate(b);
  assert.deepEqual(r.blockers, [], 'moved to the work item\'s Done');
  assert.deepEqual(r.parity.map(x => [x.scenario, x.state]), [['orders-list', 'fail'], ['orders-new', 'pass']]);
  assert.equal(r.parity[0].failure, 'column Date is dd/mm, legacy dd.mm');
  b.parity.last = () => null;
  assert.deepEqual(Premerge.evaluate(b).parity.map(x => x.state), ['none', 'none']);
});

test('a divergence is honoured: the scenario is an intended difference, only for a requirement of this change, only while it fails', () => {
  const r = Premerge.evaluate(base());
  assert.deepEqual(r.blockers, []);
  const row = r.parity.find(x => x.scenario === 'orders-list');
  assert.equal(row.state, 'diverges'); assert.equal(row.divergence.reason, 'new format');
  // A divergence tied to a requirement this change does not carry is not honoured.
  const b = base(); b.parity.divergences = [{ scenario: 'orders-list', requirement: 'R-7', reason: 'x', by: 'm' }];
  assert.equal(Premerge.evaluate(b).parity.find(x => x.scenario === 'orders-list').state, 'fail');
  // The scenario passing again is a pass, not an intended difference.
  const p = base(); p.parity.last = () => ({ outcome: 'pass', failures: [] });
  assert.ok(Premerge.evaluate(p).parity.every(x => x.state === 'pass'));
});

test('review: while git has not said what changed since the approval it is pending, not "could not say"; null is a real git failure', () => {
  const pending = Premerge.evaluate({ ...base(), review: { ...base().review, tip: 'bbb', changed: undefined } });
  assert.equal(pending.ready, false, 'Send off stays blocked while checking');
  assert.equal(pending.review.pending, true);
  assert.match(pending.blockers[0].text, /Still checking/); assert.doesNotMatch(pending.blockers[0].text + pending.review.why, /could not say/);
  const failed = Premerge.reviewState({ commit: 'aaa' }, 'bbb', null);
  assert.equal(failed.pending, undefined); assert.match(failed.why, /could not say/);
});

test('blocker: the base moved, a rebase stopped on a conflict, or git could not say', () => {
  const m = Premerge.evaluate({ ...base(), git: { moved: true, base: 'main' } });
  assert.deepEqual(keys(m), ['rebase']); assert.match(m.blockers[0].text, /main moved: rebase/);
  assert.match(Premerge.evaluate({ ...base(), git: { inProgress: true, moved: true } }).blockers[0].text, /stopped on a conflict/);
  assert.match(Premerge.evaluate({ ...base(), git: { error: 'no branch', base: 'main' } }).blockers[0].text, /could not say/);
});

test('a unit with no touches and no design diff is advice, not a blocker: after the merge the diff is gone, so Done cannot judge it', () => {
  const r = Premerge.evaluate({ ...base(), diff: diffOn(['Bookings API']) });
  assert.deepEqual(r.blockers, []);
  assert.deepEqual(r.units.map(u => [u.id, u.touches || u.design]), [['R-1', true], ['wi-2', false]]);
  const placed = base(); placed.units = [units[0], { ...units[1], placed: 2 }]; placed.diff = null;
  assert.ok(Premerge.evaluate(placed).units.every(u => u.touches || u.design));
  const renamed = base(); renamed.diff = { elements: [{ name: 'Postal', renamedFrom: 'Mail', change: 'changed' }], rels: [] };
  assert.ok(Premerge.evaluate(renamed).units.every(u => u.touches || u.design));
  const rel = base(); rel.diff = { elements: [], rels: [{ ends: ['Mail', 'Bookings DB'], change: 'added', label: 'x' }] };
  assert.ok(Premerge.evaluate(rel).units.every(u => u.touches || u.design));
});

// S2: the gap ownership rule. built: the as-built model; the design (`model`) has Bookings API, Bookings DB and Mail.
const builtModel = Core.parse(`workspace "W" { model { s = softwareSystem "Bookings" { api = container "Bookings API" "" "C#"
  db = container "Bookings DB" } api -> db "writes" } }`);
const gapsFor = workItems => Core.gapStatus({ model, codeMap: { built: builtModel, facts: null }, workItems, states: {} });
const withGaps = (workItems, extra = {}) => ({ ...base(), gate: greenGate, gaps: gapsFor(workItems), ...extra });

test('gap ownership: an element the change touches that will differ from the code, with no open item owning it, blocks with an action', () => {
  const r = Premerge.evaluate(withGaps([]));
  assert.deepEqual(keys(r), ['gap:Mail']);
  assert.equal(r.blockers[0].text, 'Mail will differ from the code with no work item owning it.');
  assert.deepEqual(r.blockers[0].action, { kind: 'add-unit', label: 'Add a unit for Mail', element: 'Mail' });
  assert.deepEqual(r.unowned.map(g => g.name), ['Mail']);
  assert.equal(r.ready, false);
});

test('gap ownership: an open item owning the element clears it; a done item, a target item or an item for another element does not', () => {
  assert.deepEqual(Premerge.evaluate(withGaps([{ id: 'wi-2', elements: ['Mail'] }])).blockers, []);
  assert.deepEqual(keys(Premerge.evaluate(withGaps([{ id: 'wi-9', elements: ['Mail'], target: { jira: 'X-1' } }]))), ['gap:Mail']);
  assert.deepEqual(keys(Premerge.evaluate(withGaps([{ id: 'wi-3', elements: ['Bookings API'] }]))), ['gap:Mail']);
  const done = Core.gapStatus({ model, codeMap: { built: builtModel, facts: null }, workItems: [{ id: 'wi-2', elements: ['Mail'] }], states: { 'wi-2': 'done' } });
  assert.deepEqual(keys(Premerge.evaluate({ ...base(), gaps: done })), ['gap:Mail']);
});

test('gap ownership: only elements the change touches count; no code map, or a diff still being read, means no verdict', () => {
  // Bookings DB differs from nothing here; Mail is the only gap, and it is not in this change's units or diff.
  const other = withGaps([], { units: [units[0]], diff: diffOn(['Bookings API']) });
  assert.deepEqual(Premerge.evaluate(other).blockers, []);
  // A diff element counts even when no unit names it.
  assert.deepEqual(keys(Premerge.evaluate({ ...other, diff: diffOn(['Mail']) })), ['gap:Mail']);
  assert.deepEqual(Premerge.evaluate({ ...base(), gaps: { hasMap: false, elements: {} } }).blockers, []);
  assert.deepEqual(Premerge.evaluate({ ...base(), gaps: null }).blockers, []);
  assert.deepEqual(Premerge.evaluate({ ...withGaps([]), diffKnown: false }).blockers, []);
});

test('design merge blocks on design facts only: deferred warnings (red check, sign-off, fitness) stay warnings', () => {
  const w = { kind: 'check', deferred: 'merge', text: 't1: check not green yet (expected until built)', decision: 't1' };
  const g = { ready: true, clauses: [], warnings: [w] };
  const r = Premerge.evaluate({ ...base(), gate: { ...greenGate, g } });
  assert.deepEqual(r.blockers, []); assert.equal(r.ready, true); assert.equal(r.gate.ready, true);
});

test('every blocker at once, in a fixed order, each with its own key', () => {
  const b = base(); b.units = [{ ...units[0], placed: 0 }, units[1]]; b.diff = null;
  b.gate = { ...greenGate, g: { ready: false, clauses: [{ kind: 'finding', text: 'DC002', about: ['Mail'] }] } };
  b.review.events = []; b.parity.divergences = []; b.git = { moved: true, base: 'main' }; b.gaps = gapsFor([]); b.diff = diffOn(['Mail']);
  assert.deepEqual(keys(Premerge.evaluate(b)), ['gate', 'review', 'rebase', 'gap:Mail']);
  assert.deepEqual(keys(Premerge.evaluate({ ...base(), units: [] })), ['units']);
});

test('change_reviewed and parity_divergence are valid designc.jsonl events and need their fields', () => {
  const env = { schema_version: 1, event_id: 'aaaaaaaa-1', ts: 1, by: 'mike' };
  const rev = { ...env, kind: 'change_reviewed', change: 'orders', commit: 'abc1234', findings: [{ id: 'blast:x', source: 'blast' }] };
  assert.deepEqual(Ledger.validate(rev), []); assert.equal(Ledger.KINDS.change_reviewed.stream, 'designc.jsonl');
  assert.ok(Ledger.validate({ ...rev, commit: undefined }).length > 0);
  const div = { ...env, kind: 'parity_divergence', scenario: 'orders-list', requirement: 'R-1', reason: 'the date format is new' };
  assert.deepEqual(Ledger.validate(div), []); assert.equal(Ledger.KINDS.parity_divergence.stream, 'designc.jsonl');
  for (const f of ['scenario', 'requirement', 'reason']) assert.ok(Ledger.validate({ ...div, [f]: undefined }).length > 0, f);
});

test('an approved review with unplaced units merges: "unit has work" is advice, the approval is the design review', () => {
  const b = base(); b.units = [{ ...units[0], placed: 0 }, { ...units[1], placed: 0 }]; b.diff = null;
  const r = Premerge.evaluate(b);
  assert.equal(r.review.approved, true, 'the approval is current');
  assert.deepEqual(keys(r), []);
  assert.deepEqual(r.units.map(u => u.touches || u.design), [false, false], 'still reported, for the screen');
});
