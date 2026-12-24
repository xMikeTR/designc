const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../git.js');
const BaseRef = require('../renderer/base-ref.js');

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, env: ENV, encoding: 'utf8' }).trim();
const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

// A clone with only origin/<base>: the local base branch is deleted after the change branch is cut from it.
function clone(base = 'main') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseref-')), bare = path.join(dir, 'origin.git'), work = path.join(dir, 'work'), up = path.join(dir, 'up');
  fs.mkdirSync(bare); g(bare, 'init', '-q', '--bare', '-b', base);
  fs.mkdirSync(up); g(up, 'init', '-q', '-b', base); g(up, 'remote', 'add', 'origin', bare);
  put(up, 'model/workspace.dsl', 'v1\n'); g(up, 'add', '-A'); g(up, 'commit', '-q', '-m', 'first'); g(up, 'push', '-q', 'origin', base);
  g(dir, 'clone', '-q', bare, 'work');
  g(work, 'switch', '-q', '-c', 'change/r'); put(work, 'changes/r.yaml', 'id: r\n'); g(work, 'add', '-A'); g(work, 'commit', '-q', '-m', 'change');
  g(work, 'branch', '-D', base);
  return { dir, bare, work, up };
}
const heads = work => g(work, 'for-each-ref', '--format=%(refname)', 'refs/heads');

test('resolveBase: the local branch wins, else origin/<base>; nothing is created', async () => {
  const { work } = clone();
  const r = await git.resolveBase(work, 'main');
  assert.equal(r.hash, g(work, 'rev-parse', 'origin/main')); assert.equal(r.remote, true);
  assert.equal(heads(work), 'refs/heads/change/r', 'no local main was made');
  g(work, 'branch', 'main', 'origin/main'); put(work, 'x', '1'); // a local main exists now, at the same commit
  assert.equal((await git.resolveBase(work, 'main')).remote, false);
  assert.match((await git.resolveBase(work, 'nope')).error, /not in this repo/);
  assert.match((await git.resolveBase(work, '--x')).error, /not a branch/);
});

test('baseMoved works with no local main, and sees origin/main move after a fetch', async () => {
  const { work, up } = clone();
  assert.equal((await git.baseMoved(work, 'main', 'change/r')).moved, false);
  put(up, 'other.txt', 'm\n'); g(up, 'add', '-A'); g(up, 'commit', '-q', '-m', 'main moves'); g(up, 'push', '-q', 'origin', 'main');
  assert.equal((await git.baseMoved(work, 'main', 'change/r')).moved, false, 'not fetched yet');
  g(work, 'fetch', '-q', 'origin');
  assert.equal((await git.baseMoved(work, 'main', 'change/r')).moved, true);
  assert.equal(heads(work), 'refs/heads/change/r');
});

test('rebase onto a base with no local branch rebases onto origin/<base> and creates nothing', async () => {
  const { work, up } = clone();
  put(up, 'other.txt', 'm\n'); g(up, 'add', '-A'); g(up, 'commit', '-q', '-m', 'main moves'); g(up, 'push', '-q', 'origin', 'main'); g(work, 'fetch', '-q', 'origin');
  const r = await git.rebase(work, 'main');
  assert.equal(r.ok, true);
  assert.equal(g(work, 'rev-parse', 'HEAD~1'), g(work, 'rev-parse', 'origin/main'));
  assert.equal(heads(work), 'refs/heads/change/r');
  assert.equal((await git.baseMoved(work, 'main', 'change/r')).moved, false);
});

test('a default branch that is not called main is resolved the same way', async () => {
  const { work } = clone('trunk');
  assert.equal((await git.baseMoved(work, 'trunk', 'change/r')).moved, false);
  assert.equal((await git.resolveBase(work, 'trunk')).remote, true);
  assert.match((await git.resolveBase(work, 'main')).error, /not in this repo/);
});

test('refs lists the remote-tracking branches, and BaseRef.find picks the local branch first', async () => {
  const { work } = clone();
  const refs = await git.refs(work);
  assert.deepEqual(refs.remotes.map(r => r.name), ['origin/main']);
  const found = BaseRef.find(refs, 'main');
  assert.deepEqual(found, { name: 'origin/main', hash: g(work, 'rev-parse', 'origin/main'), remote: true });
  assert.equal(BaseRef.find(refs, 'nope'), null);
  assert.equal(BaseRef.find(refs, ''), null);
  assert.deepEqual(BaseRef.find({ branches: [{ name: 'main', hash: 'a1' }], remotes: [{ name: 'origin/main', hash: 'b2' }] }, 'main'), { name: 'main', hash: 'a1', remote: false });
});

test('the branch picker offers main from origin when there is no local main, and switching to it works', async () => {
  const { work } = clone();
  const refs = await git.refs(work);
  assert.deepEqual(BaseRef.pickable(refs, ['main', 'main', 'nope'], 'change/x'), [{ name: 'main', remote: refs.branches.some(b => b.name === 'main') ? false : true, current: false }]);
  g(work, 'switch', '-q', '-c', 'change/x');
  if (refs.branches.some(b => b.name === 'main')) g(work, 'branch', '-q', '-D', 'main');
  const only = await git.refs(work);
  assert.deepEqual(BaseRef.pickable(only, ['main'], 'change/x'), [{ name: 'main', remote: true, current: false }]);
  assert.deepEqual(await git.switchTo(work, 'main'), { ok: true });
  assert.equal(g(work, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.match((await git.switchTo(work, 'nope')).error, /No branch/);
});
