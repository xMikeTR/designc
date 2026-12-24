// What the Factory pane says about approval on the registry PR (renderer/pr-approval.js), and that the PR read lists the /approve comments.
const test = require('node:test');
const assert = require('node:assert/strict');
const PrApproval = require('../renderer/pr-approval.js');
const RegistryPr = require('../registry-pr.js');

const HEAD = '0123456789abcdef0123456789abcdef01234567', OLD = 'fedcba9876543210fedcba9876543210fedcba98';
const comments = [
  { author: { login: 'alice' }, body: '/approve 0123456789ab Looks right' },
  { author: { login: 'bob' }, body: `/approve ${OLD.slice(0, 12)} earlier` },
  { author: { login: 'carol' }, body: '/approve' },
  { author: { login: 'dave' }, body: 'I will /approve later' },
];

test('approvalsOf lists each /approve comment with its author and whether it names the head', () => {
  assert.deepEqual(RegistryPr.approvalsOf(comments, HEAD), [
    { by: 'alice', sha: '0123456789ab', forHead: true }, { by: 'bob', sha: OLD.slice(0, 12), forHead: false }, { by: 'carol', sha: '', forHead: false }]);
});

test('approved: who and which commit when an approval names the sent head', () => {
  const s = PrApproval.summarize({ state: 'open', head: HEAD, approvals: RegistryPr.approvalsOf(comments, HEAD) }, HEAD);
  assert.equal(s.state, 'approved'); assert.match(s.text, /Approved by alice for 0123456, the commit that was sent/);
});

test('older: an approval for another commit is said plainly, with the commit to approve', () => {
  const s = PrApproval.summarize({ state: 'open', head: HEAD, approvals: RegistryPr.approvalsOf(comments.slice(1, 2), HEAD) }, HEAD);
  assert.equal(s.state, 'older'); assert.match(s.text, /Not approved for the commit that was sent \(0123456\).*bob \(for fedcba9\)/);
});

test('none, moved, closed and unknown are each their own state', () => {
  assert.equal(PrApproval.summarize({ state: 'open', head: HEAD, approvals: [] }, HEAD).state, 'none');
  assert.equal(PrApproval.summarize({ state: 'open', head: HEAD, approvals: [] }, OLD).state, 'moved');
  assert.equal(PrApproval.summarize({ state: 'merged', head: HEAD }, HEAD).state, 'closed');
  assert.equal(PrApproval.summarize({ error: 'Not signed in.' }, HEAD).state, 'unknown');
  assert.equal(PrApproval.summarize(null, HEAD).state, 'unknown');
});
