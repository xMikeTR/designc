const { test } = require('node:test');
const assert = require('node:assert/strict');
const Work = require('../renderer/work.js');

const ctx = { requirements: [{ id: 'DEMO-1', elements: ['Api'] }], items: [] };
const repo = (o = {}) => ({ id: 'W-a', requirement: 'DEMO-1', elements: ['Api'], done_when: [{ gate: 'true' }], ...o });
const v = (item, others = []) => Work.validate(item, { ...ctx, jiraKeys: Work.jiraHeld(others) });

test('an item with no jira: stays valid', () => assert.deepEqual(v(repo()), []));

test('a well-formed jira: key is valid', () => assert.deepEqual(v(repo({ jira: 'ABC-123' })), []));

test('jira: must be a Jira key', () => {
  for (const bad of ['abc-1', 'ABC123', 'ABC-', 'ABC-1 ', 42, ['ABC-1']]) assert.ok(v(repo({ jira: bad })).some(m => /not a Jira key/.test(m)), String(bad));
});

test('the same key on two items is an error naming both ids', () => {
  const other = repo({ id: 'W-b', jira: 'ABC-123' });
  const p = v(repo({ jira: 'ABC-123' }), [other]);
  assert.ok(p.some(m => m.includes('W-a') && m.includes('W-b') && /one ticket per work item/.test(m)), p.join('; '));
  assert.deepEqual(v(repo({ jira: 'ABC-124' }), [other]), []);
});

test('a target jira item holds its key', () => {
  const t = { id: 'W-t', target: { jira: 'ABC-123' }, done_when: [{ checklist: 'x' }] };
  const p = v(repo({ jira: 'ABC-123' }), [t]);
  assert.ok(p.some(m => m.includes('W-t') && /one ticket/.test(m)), p.join('; '));
  assert.ok(v(t, [repo({ jira: 'ABC-123' })]).some(m => m.includes('W-a')));
});

test('a target jira item must not also have jira:', () => {
  const t = { id: 'W-t', target: { jira: 'ABC-123' }, jira: 'ABC-123', done_when: [{ checklist: 'x' }] };
  assert.ok(v(t).some(m => /already the ticket/.test(m)));
});

test('inboxPending treats an item jira: as taken', () => {
  const inbox = [{ id: 'ZZ-1' }, { id: 'ZZ-2' }];
  assert.deepEqual(Work.inboxPending(inbox, [repo({ jira: 'ZZ-1' })]).map(e => e.id), ['ZZ-2']);
});
