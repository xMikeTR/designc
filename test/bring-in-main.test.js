// F2 H2: "Bring in main" fetches origin/<base> and merges it into the change branch; mainState reads drift and the handover on main.
// Real git against a local bare "origin".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../git.js');

const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim();
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bim-'));
  const bare = path.join(dir, 'o.git'), reg = path.join(dir, 'reg'), other = path.join(dir, 'other');
  fs.mkdirSync(bare); g(bare, 'init', '-q', '--bare', '-b', 'main');
  fs.mkdirSync(reg); g(reg, 'init', '-q', '-b', 'main'); g(reg, 'remote', 'add', 'origin', bare);
  fs.writeFileSync(path.join(reg, 'a.txt'), 'one\n'); fs.writeFileSync(path.join(reg, 'b.txt'), 'b\n');
  g(reg, 'add', '-A'); g(reg, 'commit', '-q', '-m', 'base'); g(reg, 'push', '-q', '-u', 'origin', 'main');
  g(reg, 'checkout', '-q', '-b', 'change/orders');
  // someone else lands on main
  g(dir, 'clone', '-q', bare, other);
  const land = (file, text, msg) => { fs.mkdirSync(path.dirname(path.join(other, file)), { recursive: true }); fs.writeFileSync(path.join(other, file), text); g(other, 'add', '-A'); g(other, 'commit', '-q', '-m', msg); g(other, 'push', '-q', 'origin', 'HEAD:main'); };
  return { reg, bare, land };
}

test('mainState: no remote ref yet is not drift; after a fetch it lists what main has that the branch lacks', async () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.reg, 'c.txt'), 'c\n'); g(f.reg, 'add', '-A'); g(f.reg, 'commit', '-q', '-m', 'mine');
  assert.equal((await git.mainState(f.reg, 'main', 'change/orders', null)).moved, false);
  f.land('d.txt', 'd\n', 'main moved');
  assert.equal((await git.mainState(f.reg, 'main', 'change/orders', null)).moved, false, 'not fetched yet, nothing known');
  assert.deepEqual(await git.fetchBase(f.reg, 'main'), { ok: true });
  const s = await git.mainState(f.reg, 'main', 'change/orders', 'H1');
  assert.equal(s.moved, true); assert.equal(s.total, 1); assert.match(s.commits[0], /main moved$/); assert.equal(s.done, false);
});

test('mainState.done: the handover folder on origin main, even when it came in squashed', async () => {
  const f = fixture();
  f.land('handovers/20261220-aaaa1111/handover.yaml', 'id: x\n', 'registry PR completed');
  await git.fetchBase(f.reg, 'main');
  assert.equal((await git.mainState(f.reg, 'main', 'change/orders', '20261220-aaaa1111')).done, true);
  assert.equal((await git.mainState(f.reg, 'main', 'change/orders', '20261220-bbbb2222')).done, false);
});

test('bring in main, clean: merges origin/main into the change branch, pushes nothing', async () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.reg, 'c.txt'), 'c\n'); g(f.reg, 'add', '-A'); g(f.reg, 'commit', '-q', '-m', 'mine');
  f.land('d.txt', 'd\n', 'main moved');
  const r = await git.bringInMain(f.reg, 'main');
  assert.equal(r.ok, true); assert.ok(!r.upToDate);
  assert.ok(fs.existsSync(path.join(f.reg, 'd.txt')) && fs.existsSync(path.join(f.reg, 'c.txt')));
  assert.equal(g(f.reg, 'rev-parse', '--abbrev-ref', 'HEAD'), 'change/orders');
  assert.equal(g(f.reg, 'status', '--porcelain'), '');
  assert.throws(() => g(f.bare, 'rev-parse', '--verify', 'refs/heads/change/orders'), 'the branch was never pushed');
  assert.equal((await git.mainState(f.reg, 'main', 'change/orders', null)).moved, false);
  assert.equal((await git.bringInMain(f.reg, 'main')).upToDate, true, 'a second time has nothing to do');
});

test('bring in main, conflict: the merge is given up, the files are named, the tree is as it was', async () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.reg, 'a.txt'), 'mine\n'); g(f.reg, 'add', '-A'); g(f.reg, 'commit', '-q', '-m', 'mine');
  const tip = g(f.reg, 'rev-parse', 'HEAD');
  f.land('a.txt', 'theirs\n', 'main edits a');
  const r = await git.bringInMain(f.reg, 'main');
  assert.deepEqual(r.conflicts, ['a.txt']); assert.match(r.error, /Nothing was resolved for you/);
  assert.equal(g(f.reg, 'rev-parse', 'HEAD'), tip); assert.equal(g(f.reg, 'status', '--porcelain'), '');
  assert.equal(fs.readFileSync(path.join(f.reg, 'a.txt'), 'utf8'), 'mine\n');
  assert.throws(() => g(f.reg, 'rev-parse', '--verify', 'MERGE_HEAD'));
});

test('bring in main refuses off a change branch and on a dirty tree', async () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.reg, 'x.txt'), 'x\n');
  assert.match((await git.bringInMain(f.reg, 'main')).error, /Commit or stash/);
  fs.rmSync(path.join(f.reg, 'x.txt')); g(f.reg, 'checkout', '-q', 'main');
  assert.match((await git.bringInMain(f.reg, 'main')).error, /change branch/);
  assert.match((await git.bringInMain(f.reg, '--evil')).error || '', /./);
});
