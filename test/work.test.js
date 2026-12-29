const { test } = require('node:test');
const assert = require('node:assert/strict');
const Work = require('../renderer/work.js');

const ctx = { requirements: [{ id: 'DEMO-1', elements: ['Fares API', 'Bookings DB'] }], items: ['W-base'] };
const repoItem = (o = {}) => ({
  id: 'W-booking', requirement: 'DEMO-1', elements: ['Fares API'], writes: ['src/Api/**'],
  done_when: [{ gate: 'dotnet test' }], ...o,
});

test('a well-formed repo item has no problems', () => {
  assert.deepEqual(Work.validate(repoItem(), ctx), []);
});

test('a repo item needs a gate', () => {
  const p = Work.validate(repoItem({ done_when: [{ checklist: 'Release note' }] }), ctx);
  assert.ok(p.some(m => /needs a gate/.test(m)), p.join('; '));
});

test('a judge is never the only entry', () => {
  const p = Work.validate({ id: 'W-doc', target: { document: 'https://x/y' }, done_when: [{ judge: 'clarity' }] }, ctx);
  assert.ok(p.some(m => /judge/.test(m) && /alone|only/.test(m)), p.join('; '));
});

test('done_when is required and each entry names exactly one known kind', () => {
  assert.ok(Work.validate(repoItem({ done_when: [] }), ctx).some(m => /done_when/.test(m)));
  assert.ok(Work.validate(repoItem({ done_when: [{ gate: 'x', review: 'y' }] }), ctx).some(m => /exactly one/.test(m)));
  assert.ok(Work.validate(repoItem({ done_when: [{ gate: 'x' }, { smoke: 'y' }] }), ctx).some(m => /smoke/.test(m)));
  assert.ok(Work.validate(repoItem({ done_when: [{ gate: 'x' }, { review: '' }] }), ctx).some(m => /empty/.test(m)));
});

test('an item names a requirement or a target, not both and not neither', () => {
  const both = Work.validate(repoItem({ target: { jira: 'DEMO-9' } }), ctx);
  assert.ok(both.some(m => /either/.test(m)), both.join('; '));
  const neither = Work.validate({ id: 'W-x', done_when: [{ checklist: 'a' }] }, ctx);
  assert.ok(neither.some(m => /either/.test(m)), neither.join('; '));
});

test('target has one of document, jira or investigation', () => {
  const ok = Work.validate({ id: 'W-j', target: { jira: 'DEMO-9' }, done_when: [{ checklist: 'Posted' }] }, ctx);
  assert.deepEqual(ok, []);
  const bad = Work.validate({ id: 'W-j', target: { ticket: 'DEMO-9' }, done_when: [{ checklist: 'Posted' }] }, ctx);
  assert.ok(bad.some(m => /document, jira or investigation/.test(m)), bad.join('; '));
});

test('unknown requirement, unknown dependency and a bad path pattern are named', () => {
  const p = Work.validate(repoItem({ requirement: 'DEMO-404', depends_on: ['W-nope'], writes: ['../etc/**'] }), ctx);
  assert.ok(p.some(m => /DEMO-404/.test(m)));
  assert.ok(p.some(m => /W-nope/.test(m)));
  assert.ok(p.some(m => /writes/.test(m) && /\.\./.test(m)));
});

test('a repo item needs elements; writes alone does not make it valid', () => {
  const p = Work.validate(repoItem({ elements: [] }), ctx);
  assert.ok(p.some(m => /elements/.test(m)), p.join('; '));
});

test('state follows the ledger: backlog, active, done', () => {
  const items = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
  const events = [
    { kind: 'item_pulled', item: 'B', _ts: 1 },
    { kind: 'item_pulled', item: 'C', _ts: 2 },
    { kind: 'item_done', item: 'C', _ts: 3 },
  ];
  assert.deepEqual(Work.states(items, events), { A: 'backlog', B: 'active', C: 'done' });
});

test('conflicts: overlapping writes, shared element, same document or jira key', () => {
  const a = repoItem({ id: 'A', writes: ['src/Api/**'], elements: ['Fares API'] });
  const byWrites = repoItem({ id: 'B', writes: ['src/Api/Bookings/*.cs'], elements: ['Other'] });
  const byElement = repoItem({ id: 'C', writes: ['docs/**'], elements: ['Fares API'] });
  const none = repoItem({ id: 'D', writes: ['docs/**'], elements: ['Other'] });
  const r = Work.conflicts(a, [byWrites, byElement, none]);
  assert.deepEqual(r.map(c => [c.with, c.reason]), [['B', 'writes'], ['C', 'element']]);
  const d1 = { id: 'X', target: { document: 'https://c/p/1' } }, d2 = { id: 'Y', target: { document: 'https://c/p/1' } };
  assert.deepEqual(Work.conflicts(d1, [d2]).map(c => c.reason), ['target']);
  const j1 = { id: 'X', target: { jira: 'DEMO-9' } };
  assert.deepEqual(Work.conflicts(j1, [{ id: 'Z', target: { jira: 'DEMO-10' } }]), []);
  assert.deepEqual(Work.conflicts(a, [a]), [], 'an item does not conflict with itself');
});

const C1 = '3f2a9c1d5e7b8a0c4d6e8f0a1b2c3d4e5f6a7b8c';
const gate = (o = {}) => ({ kind: 'item_gate', item: 'W-booking', gate: 'dotnet test', outcome: 'pass', commit: C1, dirty: false, _ts: 10, ...o });
const okCtx = (o = {}) => ({ events: [gate()], commit: C1, onMain: true, ticks: [], ...o });

test('done: nothing missing when the commit is on main and every gate passed at it', () => {
  assert.deepEqual(Work.doneProblems(repoItem(), okCtx()), []);
});

test('done: a repo item needs a commit and it must be on main', () => {
  assert.ok(Work.doneProblems(repoItem(), okCtx({ commit: null })).some(m => /commit/.test(m)));
  const p = Work.doneProblems(repoItem(), okCtx({ onMain: false }));
  assert.ok(p.some(m => m.includes('3f2a9c1') && /not on main/.test(m)), p.join('; '));
  const unknown = Work.doneProblems(repoItem(), okCtx({ onMain: null }));
  assert.ok(unknown.some(m => /could not check/i.test(m)), unknown.join('; '));
});

test('done: a gate needs a passing, clean run at exactly this commit; the latest run wins', () => {
  const at = (o) => Work.doneProblems(repoItem(), okCtx({ events: [gate(o)] }));
  assert.ok(at({ commit: 'a'.repeat(40) }).some(m => /dotnet test/.test(m) && /3f2a9c1/.test(m)));
  assert.ok(at({ outcome: 'fail' }).length > 0);
  assert.ok(at({ dirty: true }).length > 0);
  assert.ok(at({ item: 'W-other' }).length > 0);
  const later = Work.doneProblems(repoItem(), okCtx({ events: [gate(), gate({ outcome: 'fail', _ts: 11 })] }));
  assert.ok(later.length > 0, 'a later failing run replaces an earlier pass');
});

test('done: checklist and review entries need a tick, a judge never blocks', () => {
  const item = repoItem({ done_when: [{ gate: 'dotnet test' }, { checklist: 'Release note' }, { review: 'Anna' }, { judge: 'clarity' }] });
  const missing = Work.doneProblems(item, okCtx());
  assert.equal(missing.length, 2, missing.join('; '));
  const ticked = Work.doneProblems(item, okCtx({ ticks: [Work.entryKey({ checklist: 'Release note' }), Work.entryKey({ review: 'Anna' })] }));
  assert.deepEqual(ticked, []);
});

test('done: a non-repo item needs no commit', () => {
  const item = { id: 'W-doc', target: { document: 'https://x' }, done_when: [{ checklist: 'Sent' }] };
  assert.deepEqual(Work.doneProblems(item, { events: [], commit: null, onMain: null, ticks: [Work.entryKey({ checklist: 'Sent' })] }), []);
});

// Slice 23: scope flags.
test('an element the requirement does not list is flagged on the item', () => {
  const p = Work.validate(repoItem({ elements: ['Fares API', 'Billing API'] }), ctx);
  assert.deepEqual(p.filter(m => /Billing API/.test(m)), ['W-booking: Billing API is not an element of requirement DEMO-1. Add it to the requirement, or take it out of this item.']);
});

test('a requirement element no item covers is reported, only for requirements that have an item', () => {
  const reqs = [{ id: 'DEMO-1', elements: ['Fares API', 'Bookings DB'] }, { id: 'DEMO-2', elements: ['Portal'] }];
  const items = [repoItem(), { id: 'W-doc', target: { document: 'x' }, done_when: [{ checklist: 'a' }] }];
  assert.deepEqual(Work.coverage(items, reqs), [{ requirement: 'DEMO-1', element: 'Bookings DB', items: ['W-booking'] }]);
});

test('addToList appends to a flow list, an empty list, a block list or a missing key', () => {
  assert.equal(Work.addToList('id: a\nelements: [Fares API]\nx: 1\n', 'elements', 'Bookings DB'), 'id: a\nelements: [Fares API, Bookings DB]\nx: 1\n');
  assert.equal(Work.addToList('elements: []\n', 'elements', 'A'), 'elements: [A]\n');
  assert.equal(Work.addToList('elements:\n  - A\n  - B\nnext: 1\n', 'elements', 'C'), 'elements:\n  - A\n  - B\n  - C\nnext: 1\n');
  assert.equal(Work.addToList('id: a\n', 'elements', 'A'), 'id: a\nelements: [A]\n');
  assert.equal(Work.addToList('elements: [A]\n', 'elements', 'A'), 'elements: [A]\n');
  assert.equal(Work.addToList('elements: ["Odd, name"]\n', 'elements', 'x: y'), 'elements: ["Odd, name", "x: y"]\n');
});

test('addToList refuses a list it cannot edit safely', () => {
  assert.equal(Work.addToList('elements: [A,\n  B]\n', 'elements', 'C'), null);
});

// Slice 24: item handovers.
test('frozenBy: the latest handover event naming the item', () => {
  const events = [
    { kind: 'handover', handover: 'h0', revision: 'r-1', _ts: 1 },
    { kind: 'handover', handover: 'h1', revision: 'r-1', item: 'W-a', _ts: 2 },
    { kind: 'handover', handover: 'h2', revision: 'r-2', item: 'W-a', _ts: 3 },
    { kind: 'handover', handover: 'h3', revision: 'r-2', item: 'W-b', _ts: 4 },
  ];
  assert.deepEqual(Work.frozenBy(events), { 'W-a': { handover: 'h2', revision: 'r-2' }, 'W-b': { handover: 'h3', revision: 'r-2' } });
});

test('horizon: frozen items not yet done against WIP + 2', () => {
  const items = [repoItem({ id: 'A' }), repoItem({ id: 'B' }), repoItem({ id: 'C' }), repoItem({ id: 'D' })];
  const st = { A: 'done', B: 'active', C: 'backlog', D: 'backlog' };
  const frozen = { A: {}, B: {}, C: {} };
  assert.deepEqual(Work.horizon(items, st, frozen, 1), { frozen: 2, limit: 3, over: false });
  assert.deepEqual(Work.horizon(items, st, { ...frozen, D: {} }, 0), { frozen: 3, limit: 2, over: true });
});

test('an item may name several requirements; its elements must come from one of them', () => {
  const requirements = [{ id: 'R-1', elements: ['A'] }, { id: 'R-2', elements: ['B'] }];
  const base = { id: 'w', elements: ['A', 'B'], done_when: [{ gate: 'x' }] };
  assert.deepEqual(Work.reqs({ requirement: 'R-1' }), ['R-1']);
  assert.deepEqual(Work.reqs({ requirement: ['R-1', ' ', 'R-2'] }), ['R-1', 'R-2']);
  assert.deepEqual(Work.validate({ ...base, requirement: ['R-1', 'R-2'] }, { requirements }), []);
  assert.deepEqual(Work.validate({ ...base, requirement: ['R-1', 'R-2'], elements: ['C'] }, { requirements }),
    ['w: C is not an element of requirements R-1, R-2. Add it to one of them, or take it out of this item.']);
  assert.deepEqual(Work.validate({ ...base, requirement: ['R-1', 'R-9'] }, { requirements }), ['w: requirement R-9 does not exist in requirements/.']);
  assert.match(Work.validate({ ...base, requirement: [] }, { requirements })[0], /name either a requirement/);
  assert.deepEqual(Work.coverage([{ id: 'w', requirement: ['R-1', 'R-2'], elements: ['A'] }], requirements), [{ requirement: 'R-2', element: 'B', items: ['w'] }]);
});

test('re-check: the same requirements in another order are no change; adding one is', () => {
  const Core = require('../renderer/core.js');
  const m = Core.parse('workspace { model { s = softwareSystem "S" { a = container "A" } } }');
  const item = { requirement: ['R-1', 'R-2'], elements: ['A'] };
  assert.deepEqual(Core.workRecheck({ item, frozen: { model: m, inScope: ['A'], requirements: ['R-2', 'R-1'] }, model: m }).reasons, []);
  assert.deepEqual(Core.workRecheck({ item, frozen: { model: m, inScope: ['A'], requirements: ['R-1'] }, model: m }).reasons.map(r => r.text),
    ['The item moved from requirement R-1 to requirements R-1, R-2 since it was frozen.']);
});

test('inboxPending hides entries a work item already targets, and ones with no usable key', () => {
  const inbox = [{ id: 'ZZ-1', title: 'a' }, { id: 'ZZ-2', title: 'b' }, { id: 'ZZ-3', title: 'c', target: { jira: 'ZZ-9' } }, { id: 'bad id' }];
  const items = [{ id: 'W-1', target: { jira: 'ZZ-2' } }, { id: 'W-2', requirement: 'DEMO-1' }];
  assert.deepEqual(Work.inboxPending(inbox, items).map(e => e.id), ['ZZ-1', 'ZZ-3']);
  assert.equal(Work.inboxKey({ id: 'ZZ-3', target: { jira: 'ZZ-9' } }), 'ZZ-9');
  assert.equal(Work.inboxKey({ id: 'ZZ-1' }), 'ZZ-1');
});

test('fromInbox turns the item template into a jira-target item that validates', () => {
  const tpl = 'id: W-x\ntitle: ""\n# a comment\nrequirement: TODO\nelements: []\nwrites: []\ndepends_on: []\ndone_when:\n  - gate: "TODO a command"\n# target: { jira: "DEMO-123" }\n';
  const text = Work.fromInbox(tpl, 'ZZ-1');
  assert.match(text, /^target: \{ jira: "ZZ-1" \}$/m);
  assert.doesNotMatch(text, /^requirement:/m);
  assert.doesNotMatch(text, /^elements:/m);
  const item = require('js-yaml').load(text.replace('title: ""', 'title: t').replace('TODO a command', 'true'));
  assert.deepEqual(Work.validate(item, { requirements: [], items: [] }), []);
});

test('Work.lastRecheck: this window\'s own append stands in until the ledger holds that event_id', () => {
  const Work = require('../renderer/work.js');
  const own = { event_id: 'mine', handover: 'H', stale: true, reasons: ['x'] };
  const other = { kind: 'item_recheck', item: 'W-1', event_id: 'theirs', handover: 'H', stale: false, reasons: [] };
  assert.equal(Work.lastRecheck([other], 'W-1', own), own, 'another writer\'s entry does not retire it');
  assert.equal(Work.lastRecheck([other, { ...own, kind: 'item_recheck', item: 'W-1' }], 'W-1', own).event_id, 'mine', 'once loaded, the ledger answers');
  assert.equal(Work.lastRecheck([other], 'W-1', undefined), other);
  assert.equal(Work.lastRecheck([], 'W-1', undefined), undefined);
});
