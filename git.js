// designc desktop: the only code that runs the git binary. Main process, no Electron, no dependencies.
// Every call is a fixed argument array through execFile (no shell, no passthrough). A repo is
// untrusted input: read calls switch off fsmonitor, hooks, pager, external diff and textconv, and the
// environment is cut down to what git needs. The registry may sit inside a larger repo, so every call
// is confined to the registry folder with a pathspec.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const PathPattern = require('./renderer/pathpattern.js');

const HASH = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const SAFE_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.pager=cat', '-c', 'core.untrackedCache=false'];

function cleanEnv() {
  const env = { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', LC_ALL: 'C.UTF-8' };
  for (const k of ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'SSH_AUTH_SOCK']) if (process.env[k]) env[k] = process.env[k];
  return env;
}

function run(cwd, args, { input } = {}) {
  return new Promise(resolve => {
    const child = execFile('git', ['--no-pager', ...SAFE_CONFIG, ...args], { cwd, env: cleanEnv(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => resolve(err ? { error: (stderr || err.message).trim().split('\n')[0] || 'git failed' } : { out: stdout }));
    if (input != null) child.stdin.end(input);
  });
}

// The folder holding .git, found by walking up the file system. Runs no git, so it is safe to call
// before the folder is trusted.
function findRepo(dir) {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d); if (up === d) return null; d = up;
  }
}

// A path inside the registry, as git wants it: relative to the registry, forward slashes.
function within(root, rel) {
  const abs = path.resolve(root, rel || '.');
  const r = path.relative(path.resolve(root), abs);
  if (r.startsWith('..') || path.isAbsolute(r)) return null;
  return r.split(path.sep).join('/') || '.';
}

// The Factory leaves an empty ledger/.fold.lock after a run. It is never a change: not listed, so never counted or committed.
const FOLD_LOCK = 'ledger/.fold.lock';

async function status(root) {
  const prefix = await run(root, ['rev-parse', '--show-prefix']);
  if (prefix.error) return { error: prefix.error };
  const r = await run(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames', '--', '.']);
  if (r.error) return { error: r.error };
  const out = { branch: null, detached: false, head: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const pre = prefix.out.trim();
  for (const line of r.out.split('\0').filter(Boolean)) {
    if (line.startsWith('# branch.oid ')) out.head = line.slice(13) === '(initial)' ? null : line.slice(13);
    else if (line.startsWith('# branch.head ')) { const h = line.slice(14); out.detached = h === '(detached)'; out.branch = out.detached ? null : h; }
    else if (line.startsWith('# branch.upstream ')) out.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(line); if (m) { out.ahead = +m[1]; out.behind = +m[2]; } }
    else if (line.startsWith('1 ') || line.startsWith('u ')) {
      const f = line.split(' '); const xy = f[1]; const file = f.slice(line.startsWith('1 ') ? 8 : 10).join(' ');
      out.files.push({ path: pre && file.startsWith(pre) ? file.slice(pre.length) : file, index: xy[0], worktree: xy[1] });
    } else if (line.startsWith('? ')) { const file = line.slice(2); if ((pre && file.startsWith(pre) ? file.slice(pre.length) : file) === FOLD_LOCK) continue; out.files.push({ path: pre && file.startsWith(pre) ? file.slice(pre.length) : file, index: '?', worktree: '?' }); }
  }
  return out;
}

async function refs(root) {
  const r = await run(root, ['for-each-ref', '--format=%(refname)%1f%(objectname)%1f%(HEAD)', 'refs/heads', 'refs/tags', 'refs/remotes']);
  if (r.error) return { error: r.error };
  const branches = [], tags = [], remotes = [];
  for (const line of r.out.split('\n').filter(Boolean)) {
    const [ref, hash, head] = line.split('\x1f');
    if (ref.startsWith('refs/heads/')) branches.push({ name: ref.slice(11), hash, current: head === '*' });
    else if (ref.startsWith('refs/tags/')) tags.push({ name: ref.slice(10), hash });
    else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) remotes.push({ name: ref.slice(13), hash }); // remote-tracking, read only: a base with no local branch
  }
  return { branches, tags, remotes };
}

async function log(root, rel, max) {
  const p = within(root, rel); if (!p) return { error: 'Path is outside the registry' };
  const n = Math.min(200, Math.max(1, Math.floor(Number(max)) || 1));
  const r = await run(root, ['log', `-n${n}`, '--no-ext-diff', '--format=%H%x1f%an%x1f%aI%x1f%s%x1e', '--', p]);
  if (r.error) return { error: r.error };
  return r.out.split('\x1e').map(s => s.trim()).filter(Boolean).map(s => {
    const [hash, author, date, subject] = s.split('\x1f'); return { hash, short: hash.slice(0, 7), author, date, subject };
  });
}

async function show(root, hash, rel) {
  if (typeof hash !== 'string' || !HASH.test(hash)) return { error: 'Give the full commit hash, not a name or an abbreviation' };
  const p = within(root, rel); if (!p || p === '.') return { error: 'Path is outside the registry' };
  const r = await run(root, ['show', '--no-ext-diff', '--no-textconv', `${hash}:./${p}`]);
  if (r.error) return { error: /exists on disk|does not exist|not in/.test(r.error) ? `${p} is not in that commit` : r.error };
  return { text: r.out };
}

// ---- writes (slice 2). Same rules as reads: fixed argument arrays, hooks off (core.hooksPath above),
// confined to the registry. Nothing here forces anything: no --force, no --hard, no reset.
const ok = r => r.error ? { error: r.error } : { ok: true };

function pathspecs(root, paths) {
  if (!Array.isArray(paths) || !paths.length) return { error: 'Choose at least one file' };
  const out = [];
  for (const p of paths) { const w = typeof p === 'string' ? within(root, p) : null; if (!w) return { error: `${p} is outside the registry` }; out.push(w); }
  return { out };
}

async function stage(root, paths) {
  const s = pathspecs(root, paths); if (s.error) return s;
  return ok(await run(root, ['add', '-A', '--', ...s.out]));
}

async function unstage(root, paths) {
  const s = pathspecs(root, paths); if (s.error) return s;
  const r = await run(root, ['restore', '--staged', '--', ...s.out]);
  if (!r.error) return { ok: true };
  return ok(await run(root, ['rm', '--cached', '-r', '-q', '--', ...s.out])); // a repo with no commits has no HEAD to restore from
}

// Throw away working tree edits of tracked files, back to what is in the index. Only a path git itself lists as modified or
// deleted in the working tree is accepted, so an untracked file, a directory or `.` can never be removed by this. Staged
// work is untouched (restore without --staged). The caller confirms with the person first.
async function discard(root, paths) {
  const s = pathspecs(root, paths); if (s.error) return s;
  const st = await status(root); if (st.error) return { error: st.error };
    const dirty = new Set(st.files.filter(f => f.worktree === 'M' || f.worktree === 'D').map(f => f.path));
  const bad = s.out.find(p => !dirty.has(p));
  if (bad) return { error: `${bad} has no unstaged changes to discard (untracked files are never removed from here)` };
  return ok(await run(root, ['restore', '--', ...s.out]));
}

// paths (optional): commit only these registry-relative paths (`git commit -- <paths>`), whatever else is staged; "Nothing is staged" then
// means nothing under them.
async function commit(root, message, paths) {
  if (typeof message !== 'string' || !message.trim()) return { error: 'Write a commit message' };
  let only = [];
  if (paths !== undefined && paths !== null) { const s = pathspecs(root, paths); if (s.error) return s; only = s.out; }
  const all = await run(root, ['diff', '--cached', '--name-only', '-z', ...(only.length ? ['--', ...only] : [])]);
  if (all.error) return { error: all.error };
  const mine = await run(root, ['diff', '--cached', '--name-only', '-z', '--', ...(only.length ? only : ['.'])]);
  if (mine.error) return { error: mine.error };
  const count = r => r.out.split('\0').filter(Boolean).length;
  if (!count(all)) return { error: 'Nothing is staged' };
  if (count(all) !== count(mine)) return { error: 'Files outside the registry are staged. Unstage them in a terminal first.' };
  const r = await run(root, ['commit', '-F', '-', ...(only.length ? ['--', ...only] : [])], { input: message });
  if (r.error) return { error: r.error };
  const h = await run(root, ['rev-parse', 'HEAD']);
  return h.error ? { error: h.error } : { ok: true, hash: h.out.trim() };
}

// A folder a coding agent can build into: its own .git (not a parent's) and at least one commit (a base to branch from).
async function repoState(dir) {
  if (!fs.existsSync(dir)) return { exists: false, repo: false, base: false };
  if (!fs.existsSync(path.join(dir, '.git'))) return { exists: true, repo: false, base: false };
  return { exists: true, repo: true, base: !(await run(dir, ['rev-parse', '--verify', 'HEAD'])).error };
}
// Make dir a repo on `main` with one empty commit, so a build has a base branch. Never stages or commits any file already there.
async function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const s = await repoState(dir);
  if (!s.repo) { const r = await run(dir, ['init', '-b', 'main']); if (r.error) return { error: r.error }; }
  if (s.base) return { ok: true };
  const msg = ['commit', '--allow-empty', '-m', 'Initial commit'];
  let r = await run(dir, msg);
  if (r.error) r = await run(dir, ['-c', 'user.name=designc', '-c', 'user.email=designc@localhost', ...msg]);
  return r.error ? { error: r.error } : { ok: true };
}

async function branch(root, name) {
  if (typeof name !== 'string' || !name || name.startsWith('-')) return { error: `${name} is not a valid branch name` };
  const c = await run(root, ['check-ref-format', '--branch', name]);
  if (c.error) return { error: `${name} is not a valid branch name` };
  return ok(await run(root, ['switch', '-c', name]));
}

async function switchTo(root, name) {
  const r = await refs(root); if (r.error) return { error: r.error };
  if (typeof name !== 'string' || !SAFE_REF.test(name)) return { error: `No branch named ${name}` };
  // A branch only origin has: git makes the local one that tracks it (the user picked it by name).
  if (!r.branches.some(b => b.name === name) && !r.remotes.some(b => b.name === `origin/${name}`)) return { error: `No branch named ${name}` };
  return ok(await run(root, ['switch', name]));
}

const fetch = root => run(root, ['fetch', '--prune']).then(ok);

async function pull(root) { return ok(await run(root, ['pull', '--ff-only'])); }

async function push(root) {
  const s = await status(root); if (s.error) return { error: s.error };
  if (!s.upstream) return { error: 'This branch has no upstream. Publish it first.' };
  return ok(await run(root, ['push']));
}

// First push of a branch: only when there is exactly one remote, so the destination is never a guess.
async function publish(root) {
  const s = await status(root); if (s.error) return { error: s.error };
  if (!s.branch) return { error: 'Switch to a branch before publishing' };
  const r = await run(root, ['remote']); if (r.error) return { error: r.error };
  const remotes = r.out.split('\n').filter(Boolean);
  if (remotes.length !== 1) return { error: remotes.length ? 'Publish needs exactly one remote; this repo has several. Push from a terminal.' : 'This repo has no remote. Add one in a terminal first.' };
  return ok(await run(root, ['push', '-u', remotes[0], s.branch]));
}

// Stash. Only the registry's files go in (pathspec), untracked ones included (-u, never --all, so ignored files stay).
// A stash is addressed by `stash@{n}` and nothing else, so no ref, flag or revision expression comes from the caller.
const STASH_REF = /^stash@\{\d+\}$/;
const stashRef = ref => (typeof ref === 'string' && STASH_REF.test(ref) ? null : { error: `${ref} is not a stash reference` });

async function stashPush(root, message) {
  const args = ['stash', 'push', '-u'];
  if (typeof message === 'string' && message.trim()) args.push('-m', message.trim().replace(/\s+/g, ' '));
  const r = await run(root, [...args, '--', '.']);
  if (r.error) return { error: r.error };
  return /No local changes to save/.test(r.out) ? { error: 'Nothing to stash: there are no changes in this folder.' } : { ok: true };
}

async function stashList(root) {
  const r = await run(root, ['stash', 'list', '--format=%gd%x1f%gs%x1f%aI%x1e']);
  if (r.error) return { error: r.error };
  return r.out.split('\x1e').map(s => s.trim()).filter(Boolean).map(s => { const [ref, message, date] = s.split('\x1f'); return { ref, message, date }; });
}

async function stashApply(root, ref) { return stashRef(ref) || ok(await run(root, ['stash', 'apply', '--quiet', ref])); }
async function stashDrop(root, ref) { return stashRef(ref) || ok(await run(root, ['stash', 'drop', '--quiet', ref])); }
async function stashPop(root) {
  const l = await stashList(root); if (l.error) return l;
  if (!l.length) return { error: 'No stash to restore.' };
  return ok(await run(root, ['stash', 'pop', '--quiet', l[0].ref]));
}

// ---- changes (C1): merge, delete a merged branch, compare two refs, read the change records on other branches.
// A branch name or ref from the caller must be a plain local branch (or a hash), checked by git itself, never a flag.
const SAFE_REF = /^[A-Za-z0-9_][A-Za-z0-9._\/-]*$/;
async function resolveRef(root, ref) {
  if (typeof ref !== 'string' || !(SAFE_REF.test(ref) || HASH.test(ref))) return { error: `${ref} is not a branch name or commit` };
  const r = await run(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return r.error || !r.out.trim() ? { error: `${ref} is not in this repo` } : { hash: r.out.trim() };
}

// Merge a local branch into the current one with a merge commit (--no-ff). Never resolves a conflict: the files git could not merge
// come back as a list and the merge stays open in the working tree, so a person (or the conflict view) decides. Needs a clean tree.
// opts.abort: on a conflict, give the merge up (git merge --abort) so the tree is as it was; the conflicting files are still returned (C5 send-off).
async function merge(root, name, opts = {}) {
  if (typeof name !== 'string' || !SAFE_REF.test(name)) return { error: `${name} is not a valid branch name` };
  const have = await refs(root); if (have.error) return { error: have.error };
  if (!have.branches.some(b => b.name === name)) return { error: `No branch named ${name}` };
  const st = await status(root); if (st.error) return { error: st.error };
  if (st.files.length) return { error: 'Commit or stash your changes before merging.' };
  const r = await run(root, ['merge', '--no-ff', '--no-edit', '-m', `Merge ${name}`, name]);
  if (!r.error) { const h = await run(root, ['rev-parse', 'HEAD']); return h.error ? { error: h.error } : { ok: true, hash: h.out.trim() }; }
  const u = await run(root, ['diff', '--name-only', '--diff-filter=U', '--relative', '-z', '--', '.']);
  const conflicts = u.error ? [] : u.out.split('\0').filter(Boolean);
  if (opts && opts.abort) await run(root, ['merge', '--abort']);
  return conflicts.length ? { conflicts, error: `Merge conflict in ${conflicts.length} file${conflicts.length === 1 ? '' : 's'}. Nothing was resolved for you.` } : { error: r.error };
}

// The base branch of a change: the local branch, else its remote-tracking branch origin/<base>. A clone that only has origin/main has no local main,
// and nothing here makes one. {hash, ref, remote} (ref is the full ref name). The one place the Send off / change path finds its base.
async function resolveBase(root, base) {
  if (typeof base !== 'string' || !SAFE_REF.test(base)) return { error: `${base} is not a branch name` };
  for (const [ref, remote] of [[`refs/heads/${base}`, false], [`refs/remotes/origin/${base}`, true]]) {
    const r = await run(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (!r.error && r.out.trim()) return { hash: r.out.trim(), ref, remote };
  }
  return { error: `${base} is not in this repo (no local branch, and no origin/${base})` };
}

// Has the base moved on since the branch was cut? True when the base's tip is not reachable from the branch (so a rebase onto it
// has something to do). {moved, base: hash, branch: hash}. Both must be local branches; nothing is fetched.
async function baseMoved(root, base, branch) {
  const b = await resolveBase(root, base); if (b.error) return b;
  const t = await resolveRef(root, branch); if (t.error) return t;
  const r = await run(root, ['merge-base', '--is-ancestor', b.hash, t.hash]);
  return { moved: !!r.error, base: b.hash, branch: t.hash };
}

// The files a stopped merge or rebase left conflicted, relative to the registry.
async function conflictedFiles(root) {
  const u = await run(root, ['diff', '--name-only', '--diff-filter=U', '--relative', '-z', '--', '.']);
  return u.error ? [] : u.out.split('\0').filter(Boolean);
}

// ---- F2 H2: the registry's main as the remote has it, for a change that was sent off.
// What the Factory needs to know about main: has it moved past this branch (drift), and does it now hold the change's handover (the registry
// PR is completed squashed, so the branch's commit is never an ancestor: the handover folder on main is the sign). No fetch; the caller says so.
// -> {remote: bool, moved, commits: [subject...], total, done}
async function mainState(root, base, branch, handover) {
  if (typeof base !== 'string' || !SAFE_REF.test(base)) return { error: `${base} is not a branch name` };
  const rem = await resolveRef(root, `origin/${base}`);
  if (rem.error) return { remote: false };
  const t = await resolveRef(root, branch); if (t.error) return t;
  const anc = await run(root, ['merge-base', '--is-ancestor', rem.hash, t.hash]);
  const out = { remote: true, moved: !!anc.error, commits: [], total: 0, done: false };
  if (out.moved) {
    const l = await run(root, ['log', '--format=%h %s', `${t.hash}..${rem.hash}`]);
    const lines = l.error ? [] : l.out.split('\n').filter(Boolean);
    out.total = lines.length; out.commits = lines.slice(0, 5);
  }
  if (typeof handover === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(handover)) {
    const h = await run(root, ['cat-file', '-e', `${rem.hash}:handovers/${handover}/handover.yaml`]);
    out.done = !h.error;
  }
  return out;
}

// Fetch the base from origin (nothing else, nothing pushed).
async function fetchBase(root, base) {
  if (typeof base !== 'string' || !SAFE_REF.test(base)) return { error: `${base} is not a branch name` };
  const r = await run(root, ['fetch', 'origin', base]);
  return r.error ? { error: `Fetching ${base} from origin failed: ${r.error}` } : { ok: true };
}

// "Bring in main": fetch origin/<base>, then merge it into the change branch (the current branch). Never pushes. On a conflict the merge is
// given up (git merge --abort) so the tree is as it was; the conflicting files come back to be resolved by hand.
// -> {ok, hash, upToDate} | {conflicts, error} | {error}
async function bringInMain(root, base) {
  const have = await refs(root); if (have.error) return { error: have.error };
  const cur = have.branches.find(b => b.current);
  if (!cur || !/^change\//.test(cur.name)) return { error: 'Switch to the change branch first.' };
  const st = await status(root); if (st.error) return { error: st.error };
  if (st.files.length) return { error: 'Commit or stash your changes before bringing in main.' };
  const f = await fetchBase(root, base); if (f.error) return f;
  const rem = await resolveRef(root, `origin/${base}`); if (rem.error) return { error: rem.error };
  const anc = await run(root, ['merge-base', '--is-ancestor', rem.hash, 'HEAD']);
  if (!anc.error) return { ok: true, upToDate: true };
  const r = await run(root, ['merge', '--no-ff', '--no-edit', '-m', `Bring in ${base}`, rem.hash]);
  if (!r.error) { const h = await run(root, ['rev-parse', 'HEAD']); return h.error ? { error: h.error } : { ok: true, hash: h.out.trim() }; }
  const conflicts = await conflictedFiles(root);
  await run(root, ['merge', '--abort']);
  return conflicts.length ? { conflicts, error: `Merge conflict in ${conflicts.length} file${conflicts.length === 1 ? '' : 's'}. Nothing was resolved for you.` } : { error: r.error };
}

// Is a rebase stopped here? Reads .git/rebase-merge and .git/rebase-apply through git, not the file system.
async function rebaseState(root) {
  const out = {};
  for (const d of ['rebase-merge', 'rebase-apply']) {
    const r = await run(root, ['rev-parse', '--git-path', d]); if (r.error) return { error: r.error };
    const p = r.out.trim(); out[d] = fs.existsSync(path.isAbsolute(p) ? p : path.join(root, p));
  }
  const inProgress = out['rebase-merge'] || out['rebase-apply'];
  if (!inProgress) return { inProgress: false, conflicts: [], branch: null };
  // HEAD is detached while a rebase is stopped; git keeps the branch being rebased in head-name.
  let branch = null;
  const dir = out['rebase-merge'] ? 'rebase-merge' : 'rebase-apply';
  const hn = await run(root, ['rev-parse', '--git-path', `${dir}/head-name`]);
  if (!hn.error) { const f = hn.out.trim(); try { branch = fs.readFileSync(path.isAbsolute(f) ? f : path.join(root, f), 'utf8').trim().replace(/^refs\/heads\//, '') || null; } catch { branch = null; } }
  return { inProgress: true, conflicts: await conflictedFiles(root), branch };
}

// Rebase the current branch onto a branch (the local one, else origin/<it>). Never resolves a conflict: git stops, the conflicted files come back as a list and
// the rebase stays open in the working tree for a person (Open the file, or Abort). Needs a clean tree. Not on the target itself.
async function rebase(root, onto) {
  if (typeof onto !== 'string' || !SAFE_REF.test(onto)) return { error: `${onto} is not a valid branch name` };
  const have = await refs(root); if (have.error) return { error: have.error };
  const target = await resolveBase(root, onto); if (target.error) return { error: `No branch named ${onto}` };
  const cur = have.branches.find(b => b.current);
  if (!cur) return { error: 'Switch to a branch first.' };
  if (cur.name === onto) return { error: `You are on ${onto}: nothing to rebase.` };
  const st = await status(root); if (st.error) return { error: st.error };
  if (st.files.length) return { error: 'Commit or stash your changes before rebasing.' };
  const r = await run(root, ['rebase', target.ref]);
  if (!r.error) { const h = await run(root, ['rev-parse', 'HEAD']); return h.error ? { error: h.error } : { ok: true, hash: h.out.trim() }; }
  const conflicts = await conflictedFiles(root);
  if (conflicts.length) return { conflicts, error: `Rebase conflict in ${conflicts.length} file${conflicts.length === 1 ? '' : 's'}. Nothing was resolved for you.` };
  return { error: r.error };
}
// Give up a stopped rebase: the branch is back as it was before.
async function rebaseAbort(root) {
  const s = await rebaseState(root); if (s.error) return s;
  if (!s.inProgress) return { error: 'No rebase is in progress.' };
  return ok(await run(root, ['rebase', '--abort']));
}

// Delete a branch only when it is merged (git branch -d, never -D), and never the one that is checked out.
async function deleteBranch(root, name) {
  if (typeof name !== 'string' || !SAFE_REF.test(name)) return { error: `${name} is not a valid branch name` };
  const have = await refs(root); if (have.error) return { error: have.error };
  const b = have.branches.find(x => x.name === name);
  if (!b) return { error: `No branch named ${name}` };
  if (b.current) return { error: `${name} is checked out. Switch to another branch first.` };
  const r = await run(root, ['branch', '-d', name]);
  return r.error ? { error: /not fully merged/.test(r.error) ? `${name} is not merged. Merge it first; it was not deleted.` : r.error } : { ok: true };
}

// The registry files that differ between two refs: [{path, status}] with status A, M or D, paths relative to the registry.
async function diffNames(root, refA, refB) {
  const a = await resolveRef(root, refA); if (a.error) return a;
  const b = await resolveRef(root, refB); if (b.error) return b;
  const r = await run(root, ['diff', '--name-status', '--no-renames', '--no-ext-diff', '--relative', '-z', a.hash, b.hash, '--', '.']);
  if (r.error) return { error: r.error };
  const parts = r.out.split('\0').filter(Boolean), out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i], path: parts[i + 1] });
  return out;
}

// Every change record on every change/* branch, read with git show so no branch is checked out: [{branch, path, text}].
async function changeRecords(root) {
  const have = await refs(root); if (have.error) return { error: have.error };
  const out = [];
  for (const b of have.branches.filter(x => x.name.startsWith('change/') && SAFE_REF.test(x.name))) {
    const ls = await run(root, ['ls-tree', '--name-only', '-z', `refs/heads/${b.name}`, 'changes/']);
    if (ls.error) continue;
    for (const f of ls.out.split('\0').filter(x => /^changes\/[^/]+\.ya?ml$/.test(x))) {
      const t = await run(root, ['show', '--no-ext-diff', '--no-textconv', `refs/heads/${b.name}:./${f}`]);
      if (!t.error) out.push({ branch: b.name, path: f, text: t.out });
    }
  }
  return out;
}

// The ledger is append-only, so two branches that both appended merge cleanly with merge=union.
const UNION = 'ledger/*.jsonl merge=union';
const attrFile = root => path.join(root, '.gitattributes');
function hasLedgerUnion(root) {
  try { return fs.readFileSync(attrFile(root), 'utf8').split('\n').some(l => l.trim() === UNION); } catch { return false; }
}
function addLedgerUnion(root) {
  try {
    if (hasLedgerUnion(root)) return { ok: true };
    let t = ''; try { t = fs.readFileSync(attrFile(root), 'utf8'); } catch { /* new file */ }
    fs.writeFileSync(attrFile(root), (t && !t.endsWith('\n') ? t + '\n' : t) + UNION + '\n');
    return { ok: true };
  } catch (e) { return { error: e.message }; }
}

// Where a work item's repo is: its HEAD commit, branch and whether tracked files have uncommitted changes. Runs in the
// whole repo (a work item's repo is the codebase, not the registry), read-only.
async function head(dir) {
  const c = await run(dir, ['rev-parse', 'HEAD']);
  if (c.error) return { error: c.error };
  const b = await run(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const s = await run(dir, ['status', '--porcelain', '--untracked-files=no']);
  if (s.error) return { error: s.error };
  const branch = b.out ? b.out.trim() : null;
  return { commit: c.out.trim(), branch: branch === 'HEAD' ? null : branch, dirty: s.out.trim() !== '' };
}

// Is the commit reachable from origin's branch (else the local one)? A fixed argument array: the commit must be a hash (or a
// short one git resolves to a commit) and the branch a plain branch name, so nothing here can be a flag.
// No fetch: a remote-tracking branch that is behind can wrongly say no, and the caller says so.
async function isAncestor(dir, commit, branch) {
  if (!/^[0-9a-f]{7,64}$/.test(String(commit))) return { error: `${commit} is not a commit hash.` };
  if (!/^[A-Za-z0-9_][A-Za-z0-9._\/-]*$/.test(String(branch))) return { error: `${branch} is not a branch name.` };
  const full = await run(dir, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
  if (full.error || !HASH.test((full.out || '').trim())) return { error: `Commit ${String(commit).slice(0, 7)} is not in this repo.` };
  // Main as the rest of the app reads it: origin's, when this clone has it; else the local branch.
  let ref = `refs/remotes/origin/${branch}`;
  let tip = await run(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (tip.error || !tip.out.trim()) { ref = `refs/heads/${branch}`; tip = await run(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); }
  if (tip.error) return { error: `Branch ${branch} does not exist in this repo.` };
  const c = full.out.trim();
  // Both ends exist, so a failure of is-ancestor means "not an ancestor".
  const r = await run(dir, ['merge-base', '--is-ancestor', c, ref]);
  return { onMain: !r.error, commit: c };
}

// Did any file under an element's code paths change between `commit` and HEAD? Read-only, for property evidence freshness.
// `patterns` are d.code entries (docs/path-patterns.json); each becomes a `:(glob)` pathspec, and one the contract rejects
// (absolute, `..`) is never passed to git. Answers true (changed), false (unchanged) or null (cannot tell: not a repo,
// unknown commit, no valid paths). A directory pattern covers everything under it.
function codeSpecs(patterns) {
  const out = [];
  for (const raw of Array.isArray(patterns) ? patterns : []) { const p = PathPattern.create(raw); if (!p.ok) return null; out.push(`:(glob)${p.value}`); }
  return out.length ? out : null;
}
async function changedSince(dir, commit, patterns) {
  const specs = codeSpecs(patterns);
  if (!specs || typeof commit !== 'string' || !/^[0-9a-f]{7,64}$/.test(commit) || typeof dir !== 'string' || !fs.existsSync(dir)) return null;
  const r = await run(dir, ['diff', '--name-only', '-z', commit, 'HEAD', '--', ...specs]);
  return r.error ? null : r.out.split('\0').some(Boolean);
}

module.exports = { resolveBase, repoState, initRepo, head, isAncestor, findRepo, status, refs, log, show, stage, unstage, discard, commit, branch, switchTo, fetch, pull, push, publish, stashPush, stashList, stashApply, stashDrop, stashPop, merge, baseMoved, mainState, fetchBase, bringInMain, rebase, rebaseAbort, rebaseState, deleteBranch, diffNames, changeRecords, changedSince, codeSpecs, hasLedgerUnion, addLedgerUnion, run, within, HASH };
