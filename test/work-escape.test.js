// S8: "Record as escape" on Done. Work.escapeRow builds the fields for recordEvent('escape', ...); the row must pass Ledger.validate.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Work = require('../renderer/work.js');
const Ledger = require('../renderer/ledger.js');

const UUID = '1234abcd-0000-4000-8000-000000000000';
const item = (o = {}) => ({ id: 'W-fix', title: 'Fix the fare total', requirement: 'QT-1', elements: ['Fares API', 'Fares DB'], evidence: [{ parity: 'tags-list', step: 1 }, { jira: 'RE-1234' }, { jira: 'RE-9' }], ...o });
const valid = row => Ledger.validate({ kind: 'escape', by: 'mike', ...row });

test('countermeasures, lowest first', () => {
  assert.deepEqual(Work.COUNTERMEASURES, ['lint', 'test', 'journey', 'designc_rule']);
});

test('escapeRow: each countermeasure gives a valid row naming the item, the first Jira key and the gate', () => {
  for (const countermeasure of Work.COUNTERMEASURES) {
    const r = Work.escapeRow(item(), { countermeasure, gate: 'no-float-money' }, UUID);
    assert.equal(r.error, undefined);
    assert.deepEqual(r, {
      id: 'E-1234abcd', description: 'W-fix: Fix the fare total', source: 'designc-done', element: 'Fares API',
      ref: { kind: 'jira', id: 'RE-1234' }, payload: { item: 'W-fix', countermeasure, gate: 'no-float-money', reference: 'RE-1234' },
    });
    assert.deepEqual(valid(r), []);
  }
});

test('escapeRow: strengthens only on a journey, and trimmed', () => {
  const r = Work.escapeRow(item(), { countermeasure: 'journey', gate: ' booking-flow ', strengthens: ' fares/booking ' }, UUID);
  assert.deepEqual(r.payload, { item: 'W-fix', countermeasure: 'journey', gate: 'booking-flow', strengthens: 'fares/booking', reference: 'RE-1234' });
  assert.deepEqual(valid(r), []);
  const blank = Work.escapeRow(item(), { countermeasure: 'journey', gate: 'g', strengthens: '  ' }, UUID);
  assert.ok(!('strengthens' in blank.payload));
});

test('escapeRow: one plain sentence for each mistake', () => {
  const ok = { countermeasure: 'test', gate: 'g' };
  assert.deepEqual(Work.escapeRow(item({ evidence: [{ parity: 'tags-list', step: 1 }] }), ok, UUID), { error: 'W-fix has no Jira or bug evidence, so there is no bug to record as an escape.' });
  assert.deepEqual(Work.escapeRow(item({ evidence: undefined }), ok, UUID), { error: 'W-fix has no Jira or bug evidence, so there is no bug to record as an escape.' });
  assert.deepEqual(Work.escapeRow(item(), { ...ok, countermeasure: 'prayer' }, UUID), { error: 'The countermeasure is lint, test, journey or designc_rule.' });
  assert.deepEqual(Work.escapeRow(item(), { ...ok, gate: '  ' }, UUID), { error: 'Name the check that now stops this: a lint rule id, a test name, a journey or a designc rule.' });
  assert.deepEqual(Work.escapeRow(item(), { ...ok, gate: undefined }, UUID), { error: 'Name the check that now stops this: a lint rule id, a test name, a journey or a designc rule.' });
  assert.deepEqual(Work.escapeRow(item(), { ...ok, strengthens: 'a/b' }, UUID), { error: 'Only a journey can strengthen an existing one.' });
});

test('escapeRow: nothing from Jira or the item beyond its key, id and title reaches the row', () => {
  const it = item({ evidence: [{ jira: 'RE-1234', title: 'SECRETTITLE', summary: 'SECRETSUM' }], notes: 'SECRETNOTE', jira: { labels: ['SECRETLABEL'] } });
  const r = Work.escapeRow(it, { countermeasure: 'lint', gate: 'g' }, UUID);
  assert.equal(r.error, undefined);
  const text = JSON.stringify(r);
  for (const leak of ['SECRET', 'tags-list']) assert.ok(!text.includes(leak), leak);
  assert.deepEqual(valid(r), []);
});

test('escapeRow: an item with no element still gives a valid row without one', () => {
  const r = Work.escapeRow(item({ elements: [] }), { countermeasure: 'test', gate: 'g' }, UUID);
  assert.ok(!('element' in r));
  assert.deepEqual(valid(r), []);
});

test('escapeRow: a missing or blank title falls back to the Jira key', () => {
  for (const title of [undefined, '', '   ']) {
    const r = Work.escapeRow(item({ title }), { countermeasure: 'test', gate: 'g' }, UUID);
    assert.equal(r.description, 'W-fix: fixed RE-1234');
    assert.deepEqual(valid(r), []);
  }
});

test('jiraKey: the first non-blank string jira entry, trimmed, else null', () => {
  assert.equal(Work.jiraKey(item()), 'RE-1234');
  assert.equal(Work.jiraKey({ evidence: [{ jira: '  ' }, { jira: 5 }, { jira: ' RE-7 ' }] }), 'RE-7');
  assert.equal(Work.jiraKey({ evidence: [{ parity: 'x', step: 1 }] }), null);
  assert.equal(Work.jiraKey({}), null);
  assert.equal(Work.jiraKey(null), null);
});

// ---- bugs without Jira, and the approved cause
const Ledger2 = require('../renderer/ledger.js');
const jsyaml2 = require('js-yaml');
const CAUSE = { origin: 'spec_gap', caught_by: 'acceptance', why: 'No case says a prefix must match from the start', evidence: [{ file: 'acceptance/ORD-1.yaml', says: 'only the ready case' }], countermeasure: { kind: 'test', name: 'tags only the matching prefix', what: 'tagging A- leaves B-100 untouched' } };
test('a bug item (no Jira) records an escape with no ref, its id as the reference', () => {
  const it = { id: 'W-bug', title: '', elements: ['Orders API'], evidence: [{ bug: 'Tagging A- tags B-100', expected: 'only A-', actual: 'B-100 too' }] };
  assert.deepEqual(Work.bugOf(it), { bug: 'Tagging A- tags B-100', expected: 'only A-', actual: 'B-100 too' });
  const r = Work.escapeRow(it, { countermeasure: 'test', gate: 'g' }, UUID);
  assert.equal(r.description, 'W-bug: fixed: Tagging A- tags B-100');
  assert.equal('ref' in r, false);
  assert.equal(r.payload.reference, 'W-bug');
  assert.deepEqual(Ledger2.validate({ kind: 'escape', ...r, by: 'designc' }), []);
});
test('cause: every missing part is one sentence; a complete one is written as the item\'s cause:, replacing an earlier one', () => {
  const opts = { origins: Ledger2.ORIGINS, caughtBy: Ledger2.CAUGHT_BY };
  assert.deepEqual(Work.causeProblems(CAUSE, opts), []);
  const bad = Work.causeProblems({ origin: 'bad luck', caught_by: 'nobody', why: ' ', evidence: [{ file: 'x' }], countermeasure: { kind: 'hope' } }, opts);
  assert.equal(bad.length, 7);
  assert.match(bad.join(' '), /origin must be one of spec_gap/);
  assert.match(Work.causeProblems({ ...CAUSE, evidence: [] }, opts)[0], /a cause with no evidence is a guess/);
  const text = 'id: W-bug\nelements: [Orders API]\ncause:\n  origin: design_error\n  why: old\ndone_when:\n  - gate: "true"\n';
  const out = Work.setCause(text, { ...CAUSE, extra: 'dropped' }, jsyaml2.dump);
  const y = jsyaml2.load(out);
  assert.deepEqual(y.cause, { origin: 'spec_gap', caught_by: 'acceptance', why: CAUSE.why, evidence: CAUSE.evidence, countermeasure: CAUSE.countermeasure });
  assert.deepEqual(y.done_when, [{ gate: 'true' }]);
  assert.equal((out.match(/^cause:/gm) || []).length, 1);
});
test('prefill: a bug with no requirement drops the requirement line and writes the bug entry; a reason goes before elements', () => {
  const T = 'id: w\ntitle: "x"\nrequirement: TODO\nelements: []\nwrites: []\ndepends_on: []\ndone_when:\n  - gate: "TODO a command that exits 0 when this is done"\n';
  const y = jsyaml2.load(Work.prefill(T, { requirement: null, elements: ['Orders API'], evidence: [{ bug: 'Says "B-100"', expected: 'only A-', actual: '' }] }));
  assert.equal('requirement' in y, false);
  assert.deepEqual(y.evidence, [{ bug: 'Says "B-100"', expected: 'only A-' }]);
  const z = jsyaml2.load(Work.prefill(T, { requirement: ['R-1', 'R-2'], elements: ['A'], reason: 'Countermeasure for W-bug' }));
  assert.deepEqual([z.requirement, z.reason], [['R-1', 'R-2'], 'Countermeasure for W-bug']);
});
