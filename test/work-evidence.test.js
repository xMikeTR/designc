// work item `evidence:` (S6): validate sentences. Python says the same words (test/work-parity.test.js fixtures).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Work = require('../renderer/work.js');

const ctx = { requirements: [{ id: 'DEMO-1', elements: ['Fares API'] }], items: [], scenarios: ['tags-list'] };
const repo = (evidence, o = {}) => ({ id: 'W-1', requirement: 'DEMO-1', elements: ['Fares API'], done_when: [{ gate: 'x' }], evidence, ...o });
const probs = (evidence, o, c = ctx) => Work.validate(repo(evidence, o), c);

test('evidence: absent, empty or valid entries of each kind give no problem', () => {
  assert.deepEqual(Work.validate({ ...repo(), evidence: undefined }, ctx), []);
  assert.deepEqual(probs([]), []);
  assert.deepEqual(probs(null), []);
  assert.deepEqual(probs([{ parity: 'tags-list', step: 3 }, { jira: 'RE-1234' }, { escape: 'E-0012' }]), []);
});
test('evidence must be a list', () => {
  assert.deepEqual(probs('RE-1'), ['W-1: evidence must be a list of entries, each { parity, step }, { jira }, { escape } or { bug, expected, actual }.']);
  assert.deepEqual(probs({ jira: 'RE-1' }), ['W-1: evidence must be a list of entries, each { parity, step }, { jira }, { escape } or { bug, expected, actual }.']);
});
test('evidence is only for repo items, one sentence for the whole list', () => {
  const t = { requirement: undefined, elements: undefined, target: { jira: 'RE-9' } };
  assert.deepEqual(probs([{ jira: 'RE-1' }, { escape: 'E-1' }], t), ['W-1: evidence is allowed only on a repo item: it travels in the handover. Take it out, or make the item a repo item.']);
  assert.deepEqual(probs([], t), []);
});
test('evidence entries: unknown keys, kind count, empty value', () => {
  assert.deepEqual(probs([{ parity: 'tags-list', step: 1, why: 'x' }]), ['W-1: evidence entry 1 has unknown key why; use parity (with step), jira, escape or bug (with expected and actual).']);
  assert.deepEqual(probs([{ jira: 'RE-1', step: 1 }]), ['W-1: evidence entry 1 has unknown key step; use parity (with step), jira, escape or bug (with expected and actual).']);
  assert.deepEqual(probs([{ jira: 'RE-1' }, { jira: 'RE-1', escape: 'E-1' }]), ['W-1: evidence entry 2 must have exactly one of parity, jira, escape or bug.']);
  assert.deepEqual(probs(['RE-1']), ['W-1: evidence entry 1 must have exactly one of parity, jira, escape or bug.']);
  assert.deepEqual(probs([{ escape: '' }]), ['W-1: evidence entry 1 (escape) is empty.']);
});
test('evidence parity: step is a whole number from 1; scenario must exist when known; all is refused', () => {
  const need = n => `W-1: evidence entry ${n} (parity) needs step, the step number of the failing step (1 or more).`;
  assert.deepEqual(probs([{ parity: 'tags-list' }, { parity: 'tags-list', step: 0 }, { parity: 'tags-list', step: '3' }, { parity: 'tags-list', step: 2.5 }]), [need(1), need(2), need(3), need(4)]);
  assert.deepEqual(probs([{ parity: 'nope', step: 1 }]), ['W-1: evidence entry 1 names parity scenario nope, which is not in parity/scenarios/.']);
  assert.deepEqual(probs([{ parity: 'all', step: 1 }]), ['W-1: evidence entry 1 names parity scenario all, which is not in parity/scenarios/.']);
  assert.deepEqual(probs([{ parity: 'nope', step: 1 }], {}, { ...ctx, scenarios: null }), []);
});
test('evidence jira must be a Jira key', () => {
  assert.deepEqual(probs([{ jira: 'abc' }]), ['W-1: evidence entry 1 (jira) is not a Jira key like ABC-123.']);
});

// Repo items with no requirement: a bug, a performance fix, a debugging finding. They say why in reason or evidence.
const Work2 = require('../renderer/work.js');
const noReq = extra => Work2.validate({ id: 'W-9', elements: ['Orders API'], writes: ['src/**'], done_when: [{ gate: 'npm test' }], ...extra }, { requirements: [], items: [] });
test('a repo item may have no requirement when it gives a reason or evidence, and still needs elements and a gate', () => {
  assert.deepEqual(noReq({ reason: 'The orders list takes 4 s to load' }), []);
  assert.deepEqual(noReq({ evidence: [{ bug: 'Tagging A- also tags B-100', expected: 'only A- orders', actual: 'B-100 tagged too' }] }), []);
  assert.deepEqual(noReq({}), ['W-9: name either a requirement (with elements), or a reason or evidence for a change no requirement asks for (a bug, a performance fix), or a target; a target goes alone.']);
  assert.deepEqual(noReq({ reason: '   ' }).length, 1);
  assert.deepEqual(noReq({ reason: 5 }), ['W-9: name either a requirement (with elements), or a reason or evidence for a change no requirement asks for (a bug, a performance fix), or a target; a target goes alone.', 'W-9: reason must be one line saying why this change is needed.']);
  assert.deepEqual(noReq({ reason: 'x', elements: [] }), ['W-9: a repo item needs elements, the design elements it changes.']);
  assert.deepEqual(noReq({ reason: 'x', done_when: [{ checklist: 'looked' }] }), ['W-9: a repo item needs a gate in done_when (a command that passes at the commit).']);
  assert.deepEqual(noReq({ evidence: [{ bug: 'x', expected: 3 }] }), ['W-9: evidence entry 1 (bug) expected must be text.']);
  assert.deepEqual(noReq({ evidence: [{ bug: 'x', step: 2 }] }), ['W-9: evidence entry 1 has unknown key step; use parity (with step), jira, escape or bug (with expected and actual).']);
  // A target item still goes alone: a target with a requirement is refused, and evidence stays repo-only.
  assert.match(Work2.validate({ id: 'W-8', target: { investigation: 'why' }, requirement: 'R-1', done_when: [{ checklist: 'x' }] }, { requirements: [{ id: 'R-1' }] })[0], /a target goes alone/);
});
