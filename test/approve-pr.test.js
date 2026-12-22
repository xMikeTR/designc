// Approve on PR: designc reads the registry PR, shows it, and posts the approval the Factory accepts (`/approve <sha> <reason>`).
// A fake runner stands in for gh and az, so the exact vectors are asserted and nothing leaves the machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const RegistryPr = require('../registry-pr.js');

const GH = 'https://github.com/acme/registry.git', GH_PR = 'https://github.com/acme/registry/pull/7';
const HEAD = '0123456789abcdef0123456789abcdef01234567', MOVED = 'fedcba9876543210fedcba9876543210fedcba98';
function registry(url) {
  const reg = fs.mkdtempSync(path.join(os.tmpdir(), 'apr-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: reg, env }); execFileSync('git', ['remote', 'add', 'origin', url], { cwd: reg, env });
  return reg;
}
// A gh that answers from `pr` (edit it between calls) and records every call.
function fakeGh(pr) {
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd !== 'gh') return { out: '', err: 'unexpected ' + cmd, code: 2 };
    if (args[0] === '--version') return { out: 'gh 2', err: '', code: 0 };
    if (args[0] === 'auth') return { out: 'ok', err: '', code: 0 };
    if (args[0] === 'api') return { out: 'reviewer\n', err: '', code: 0 };
    if (args[0] === 'pr' && args[1] === 'view') return pr.fail ? { out: '', err: pr.fail, code: 1 } : { out: JSON.stringify(pr), err: '', code: 0 };
    if (args[0] === 'pr' && args[1] === 'comment') { pr.comments.push({ author: { login: 'reviewer' }, body: args[args.indexOf('--body') + 1] }); return { out: 'ok', err: '', code: 0 }; }
    return { out: '', err: 'unexpected', code: 2 };
  };
  return { run, calls, posted: () => calls.filter(c => c[1] === 'pr' && c[2] === 'comment') };
}
const openPr = (over = {}) => ({ number: 7, title: 'Registry change orders', url: GH_PR, state: 'OPEN', headRefOid: HEAD, autoMergeRequest: null, comments: [], ...over });

test('approvalLine is the exact line the Factory reads: /approve, 12 characters of the head, the reason on one line', () => {
  assert.equal(RegistryPr.approvalLine(HEAD, 'Looks right'), '/approve 0123456789ab Looks right');
  assert.equal(RegistryPr.approvalLine(HEAD, 'two\nlines  here'), '/approve 0123456789ab two lines here');
  assert.ok(RegistryPr.approves(RegistryPr.approvalLine(HEAD, 'ok'), HEAD));
});

test('approves reads a comment the way the Factory does: starts with /approve, 7+ hex that prefix the head', () => {
  assert.ok(RegistryPr.approves('/approve 0123456 fine', HEAD));
  assert.ok(RegistryPr.approves('  /approve 0123456789abcdef0123456789abcdef01234567', HEAD));
  assert.ok(!RegistryPr.approves('/approve 012345 short', HEAD));      // under 7
  assert.ok(!RegistryPr.approves('/approve fedcba9 other', HEAD));     // another commit
  assert.ok(!RegistryPr.approves('I will /approve 0123456 later', HEAD)); // not at the start
});

test('repoKey and prNumber: the PR must be in the registry repo', () => {
  assert.equal(RegistryPr.repoKey(GH, 'github'), 'acme/registry');
  assert.equal(RegistryPr.repoKey(GH_PR, 'github'), 'acme/registry');
  assert.equal(RegistryPr.repoKey('git@github.com:Acme/Registry.git', 'github'), 'acme/registry');
  assert.equal(RegistryPr.repoKey('https://dev.azure.com/org/proj/_git/reg/pullrequest/42', 'ado'), 'proj/reg');
  assert.equal(RegistryPr.prNumber(GH_PR), '7');
  assert.equal(RegistryPr.prNumber('https://dev.azure.com/org/proj/_git/reg/pullrequest/42'), '42');
  assert.equal(RegistryPr.prNumber('https://example.com/x'), null);
});

test('inspect reads the PR and hands out the approval line with a placeholder reason; nothing is posted', async () => {
  const reg = registry(GH), gh = fakeGh(openPr());
  const r = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
  assert.equal(r.error, undefined);
  assert.deepEqual([r.host, r.number, r.title, r.state, r.head, r.sentMatches, r.autoMerge, r.alreadyApproved], ['github', '7', 'Registry change orders', 'open', HEAD, true, false, false]);
  assert.equal(r.line, '/approve 0123456789ab <reason>');
  assert.ok(r.token);
  assert.deepEqual(gh.calls.find(c => c[1] === 'pr'), ['gh', 'pr', 'view', GH_PR, '--json', 'number,title,url,state,headRefOid,autoMergeRequest,comments']);
  assert.equal(gh.posted().length, 0);
});

test('approve posts exactly one comment, with the exact vector, after reading the PR again', async () => {
  const reg = registry(GH), gh = fakeGh(openPr());
  const i = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
  const r = await RegistryPr.approve(reg, { token: i.token, reason: 'Design matches the ticket' }, { run: gh.run });
  assert.deepEqual([r.posted, r.head, r.line], [true, HEAD, '/approve 0123456789ab Design matches the ticket']);
  assert.deepEqual(gh.posted(), [['gh', 'pr', 'comment', GH_PR, '--body', '/approve 0123456789ab Design matches the ticket']]);
  assert.equal(gh.calls.filter(c => c[1] === 'pr' && c[2] === 'view').length, 2); // once to show, once just before posting
});

test('approve does not post when the head moved after the confirm; it says the new commit', async () => {
  const reg = registry(GH), pr = openPr(), gh = fakeGh(pr);
  const i = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
  pr.headRefOid = MOVED;
  const r = await RegistryPr.approve(reg, { token: i.token, reason: 'ok' }, { run: gh.run });
  assert.equal(r.refused, 'moved'); assert.equal(r.head, MOVED); assert.match(r.message, /fedcba9/);
  assert.equal(gh.posted().length, 0);
});

test('approve does not post to a merged PR, a closed PR or a PR already approved at that head', async () => {
  for (const [over, why] of [[{ state: 'MERGED' }, 'merged'], [{ state: 'CLOSED' }, 'closed'], [{ comments: [{ author: { login: 'reviewer' }, body: '/approve 0123456 done' }] }, 'already']]) {
    const reg = registry(GH), pr = openPr(), gh = fakeGh(pr);
    const i = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
    Object.assign(pr, over);
    const r = await RegistryPr.approve(reg, { token: i.token, reason: 'ok' }, { run: gh.run });
    assert.equal(r.refused, why); assert.equal(gh.posted().length, 0, why);
  }
});

test('a person\'s approval of another commit, or someone else\'s approval, does not count as already approved', async () => {
  const reg = registry(GH);
  const gh = fakeGh(openPr({ comments: [{ author: { login: 'reviewer' }, body: '/approve fedcba9 old' }, { author: { login: 'someone' }, body: '/approve 0123456 theirs' }] }));
  const r = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
  assert.equal(r.alreadyApproved, false);
});

test('approve refuses a PR that is not at the commit designc sent (the Factory would refuse it)', async () => {
  const reg = registry(GH), gh = fakeGh(openPr({ headRefOid: MOVED }));
  const i = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
  assert.equal(i.sentMatches, false);
  const r = await RegistryPr.approve(reg, { token: i.token, reason: 'ok' }, { run: gh.run });
  assert.equal(r.refused, 'sent'); assert.equal(gh.posted().length, 0);
});

test('a token works once, a reason is required, and an unknown token posts nothing', async () => {
  const reg = registry(GH), gh = fakeGh(openPr());
  const i = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
  const none = await RegistryPr.approve(reg, { token: i.token, reason: '   ' }, { run: gh.run });
  assert.match(none.error, /reason/); assert.equal(gh.posted().length, 0);
  assert.equal((await RegistryPr.approve(reg, { token: i.token, reason: 'ok' }, { run: gh.run })).posted, true);
  const again = await RegistryPr.approve(reg, { token: i.token, reason: 'ok' }, { run: gh.run });
  assert.match(again.error, /no longer valid/); assert.equal(gh.posted().length, 1);
  assert.match((await RegistryPr.approve(reg, { token: 'nope', reason: 'ok' }, { run: gh.run })).error, /no longer valid/);
});

test('a PR in another repository is never read or touched', async () => {
  const reg = registry(GH), gh = fakeGh(openPr());
  const r = await RegistryPr.inspect(reg, { pr: 'https://github.com/other/thing/pull/7', sent: HEAD }, { run: gh.run });
  assert.match(r.error, /not in this registry/);
  assert.equal(gh.calls.filter(c => c[1] === 'pr').length, 0);
});

test('failures say why and what to do, and keep the comment to copy', async () => {
  const reg = registry(GH), pr = openPr(), gh = fakeGh(pr);
  const i = await RegistryPr.inspect(reg, { pr: GH_PR, sent: HEAD }, { run: gh.run });
  const run = async (cmd, args) => (args[0] === 'pr' && args[1] === 'comment') ? { out: '', err: 'HTTP 403: Resource not accessible by integration', code: 1 } : gh.run(cmd, args);
  const r = await RegistryPr.approve(reg, { token: i.token, reason: 'ok' }, { run });
  assert.match(r.error, /permission/); assert.equal(r.line, '/approve 0123456789ab ok');
  const bad = fakeGh(openPr({ fail: 'authentication required: gh auth login' }));
  assert.match((await RegistryPr.inspect(reg, { pr: GH_PR }, { run: bad.run })).error, /Not signed in\. Run gh auth login/);
});

test('Azure DevOps: the approval is the signed-in person\'s approve vote, with the line as a comment for the reason', async () => {
  const ADO = 'https://dev.azure.com/org/proj/_git/reg', PR = `${ADO}/pullrequest/42`, calls = [];
  const reg = registry(ADO);
  const show = { status: 'active', title: 'Registry change orders', lastMergeSourceCommit: { commitId: HEAD }, reviewers: [], repository: { id: 'rid', project: { name: 'proj' } } };
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === '--version') return { out: 'azure-cli', err: '', code: 0 };
    if (args[0] === 'account') return { out: '{"user":{"name":"me@x.com"}}', err: '', code: 0 };
    if (args[0] === 'extension') return { out: '[{"name":"azure-devops"}]', err: '', code: 0 };
    if (args[1] === 'pr' && args[2] === 'show') return { out: JSON.stringify(show), err: '', code: 0 };
    return { out: '{}', err: '', code: 0 };
  };
  const i = await RegistryPr.inspect(reg, { pr: PR, sent: HEAD }, { run });
  assert.deepEqual([i.host, i.number, i.state, i.head], ['ado', '42', 'open', HEAD]);
  const r = await RegistryPr.approve(reg, { token: i.token, reason: 'Fine' }, { run });
  assert.equal(r.posted, true);
  assert.deepEqual(calls.find(c => c[3] === 'set-vote'), ['az', 'repos', 'pr', 'set-vote', '--id', '42', '--vote', 'approve', '--detect', 'true', '--output', 'json']);
  // Already voted: refused.
  show.reviewers = [{ uniqueName: 'me@x.com', vote: 10 }];
  const j = await RegistryPr.inspect(reg, { pr: PR, sent: HEAD }, { run });
  assert.equal(j.alreadyApproved, true);
});

// Human action only: the approval can be posted from the button's dialog and nowhere else.
test('only the main process, the preload bridge and the change view name the approve calls; no CLI, agent or MCP path does', () => {
  const root = path.join(__dirname, '..');
  const names = /registrypr:approve|registryPrApprove|registrypr:inspect|registryPrInspect|RegistryPr\.approve|registry-pr\.js'\)\.approve/;
  const hits = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', '.git', 'test', 'e2e', 'docs'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (/\.(js|json|md|html)$/.test(e.name) && names.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p).split(path.sep).join('/'));
  } };
  walk(root);
  const allowed = ['main.js', 'preload.js', 'renderer/changeview.js', 'registry-pr.js', 'README.md', 'AGENTS.md'];
  assert.deepEqual(hits.filter(h => !allowed.includes(h)), [], 'a path other than the dialog reaches the approval');
  assert.ok(hits.includes('main.js') && hits.includes('preload.js') && hits.includes('renderer/changeview.js'));
});
