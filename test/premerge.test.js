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
  assert.match(r.blockers[0].text, /not green: 3 blocking items/);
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

test('blocker: a failing parity scenario with no divergence; a pass, an unrelated scenario and no result do not block', () => {
  const b = base(); b.parity.divergences = [];
  const r = Premerge.evaluate(b);
  assert.deepEqual(keys(r), ['parity:orders-list']);
  assert.match(r.blockers[0].text, /orders-list fails with no divergence \(R-1\)/);
  assert.deepEqual(r.parity.map(x => [x.scenario, x.state]), [['orders-list', 'fail'], ['orders-new', 'pass']]);
  assert.equal(r.parity[0].failure, 'column Date is dd/mm, legacy dd.mm');
  b.parity.last = () => null;
  assert.deepEqual(Premerge.evaluate(b).parity.map(x => x.state), ['none', 'none']);
  assert.deepEqual(Premerge.evaluate(b).blockers, []);
});

test('a divergence is honoured: the scenario is an intended difference, only for a requirement of this change, only while it fails', () => {
  const r = Premerge.evaluate(base());
  assert.deepEqual(r.blockers, []);
  const row = r.parity.find(x => x.scenario === 'orders-list');
  assert.equal(row.state, 'diverges'); assert.equal(row.divergence.reason, 'new format');
  // A divergence tied to a requirement this change does not carry is not honoured.
  const b = base(); b.parity.divergences = [{ scenario: 'orders-list', requirement: 'R-7', reason: 'x', by: 'm' }];
  assert.deepEqual(keys(Premerge.evaluate(b)), ['parity:orders-list']);
  // The scenario passing again is a pass, not an intended difference.
  const p = base(); p.parity.last = () => ({ outcome: 'pass', failures: [] });
  assert.ok(Premerge.evaluate(p).parity.every(x => x.state === 'pass'));
});

test('blocker: the base moved, a rebase stopped on a conflict, or git could not say', () => {
  const m = Premerge.evaluate({ ...base(), git: { moved: true, base: 'main' } });
  assert.deepEqual(keys(m), ['rebase']); assert.match(m.blockers[0].text, /main moved: rebase/);
  assert.match(Premerge.evaluate({ ...base(), git: { inProgress: true, moved: true } }).blockers[0].text, /stopped on a conflict/);
  assert.match(Premerge.evaluate({ ...base(), git: { error: 'no branch', base: 'main' } }).blockers[0].text, /could not say/);
});

test('blocker: a unit with no touches and no design diff; touches or a design diff on its element clears it; renamed counts', () => {
  const r = Premerge.evaluate({ ...base(), diff: diffOn(['Bookings API']) });
  assert.deepEqual(keys(r), ['unit:item:wi-2']); assert.match(r.blockers[0].text, /wi-2 has no touches and no design diff/);
  assert.deepEqual(keys(Premerge.evaluate({ ...base(), diff: null })), ['unit:item:wi-2'], 'no base model: no design diff');
  const placed = base(); placed.units = [units[0], { ...units[1], placed: 2 }]; placed.diff = null;
  assert.deepEqual(Premerge.evaluate(placed).blockers, []);
  const renamed = base(); renamed.diff = { elements: [{ name: 'Postal', renamedFrom: 'Mail', change: 'changed' }], rels: [] };
  assert.deepEqual(Premerge.evaluate(renamed).blockers, []);
  const rel = base(); rel.diff = { elements: [], rels: [{ ends: ['Mail', 'Bookings DB'], change: 'added', label: 'x' }] };
  assert.deepEqual(Premerge.evaluate(rel).blockers, []);
  // While the diff is still being read nobody is called empty.
  assert.deepEqual(Premerge.evaluate({ ...base(), diff: null, diffKnown: false }).blockers, []);
});

test('every blocker at once, in a fixed order, each with its own key', () => {
  const b = base(); b.units = [{ ...units[0], placed: 0 }, units[1]]; b.diff = null;
  b.gate = { ...greenGate, g: { ready: false, clauses: [{ kind: 'finding', text: 'DC002', about: ['Mail'] }] } };
  b.review.events = []; b.parity.divergences = []; b.git = { moved: true, base: 'main' };
  assert.deepEqual(keys(Premerge.evaluate(b)), ['gate', 'review', 'parity:orders-list', 'rebase', 'unit:requirement:R-1', 'unit:item:wi-2']);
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

test('an approved review never lets an unplaced unit through: the design-review blocker is the approval, and the unit blocks on its own', () => {
  const b = base(); b.units = [{ ...units[0], placed: 0 }, { ...units[1], placed: 0 }]; b.diff = null;
  const r = Premerge.evaluate(b);
  assert.equal(r.review.approved, true, 'the approval is current');
  assert.deepEqual(keys(r), ['unit:requirement:R-1', 'unit:item:wi-2'], 'nothing is waved through as "no structural change"');
  assert.equal(r.ready, false);
});
