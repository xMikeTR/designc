// designc desktop: send a change off as a registry PR (F2 H1). Main process, no Electron, no dependencies.
// The change branch is pushed and a pull request into the base is opened (or found, when one is active). Nothing is merged here:
// registry main holds only designs that were built, so the Factory completes the PR after the code is built.
// Azure DevOps goes through the `az` CLI, signed in as the operator (az login, no token stored); a GitHub remote through `gh`.
// Every call is a fixed argument array through execFile (no shell). The runner is injectable so the tests can assert the exact vectors.
const fs = require('fs');
const nodePath = require('path');
const { execFile } = require('child_process');
const git = require('./git.js');
const { childEnv } = require('./paths.js');

const BRANCH = /^change\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const BASE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,80}$/;

// Which service a remote url belongs to: 'ado', 'github' or 'other'.
function classify(url) {
  const u = String(url || '').trim();
  if (/^(https?:\/\/([^/@]+@)?(dev\.azure\.com|[^/]+\.visualstudio\.com)\/|(ssh:\/\/)?([^@/]+@)?(ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)[:/])/i.test(u)) return 'ado';
  if (/^(https?:\/\/([^/@]+@)?github\.com\/|(ssh:\/\/)?git@github\.com[:/])/i.test(u)) return 'github';
  return 'other';
}

// On Windows az is az.cmd, which execFile cannot run without a shell. Its whole content is `@"%~dp0\..\python.exe" -IBm azure.cli %*`,
// so find az.cmd on PATH and run that python.exe with the same arguments. Other systems run `az` as it is.
// -> {cmd, prefix} | {missing: true} (no az.cmd on PATH) | {error} (az.cmd found, its python.exe is not).
function resolveAz({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (platform !== 'win32') return { cmd: 'az', prefix: [] };
  const w = nodePath.win32, pathVar = env.PATH || env.Path || '';
  for (const dir of pathVar.split(';').map(d => d.trim().replace(/^"|"$/g, '')).filter(Boolean)) {
    const cmdFile = w.join(dir, 'az.cmd');
    if (!exists(cmdFile)) continue;
    const py = w.resolve(dir, '..', 'python.exe');
    return exists(py) ? { cmd: py, prefix: ['-IBm', 'azure.cli'] } : { error: `Found ${cmdFile}, but the python.exe it runs (${py}) is not there. Reinstall the Azure CLI.` };
  }
  return { missing: true };
}

// The real runner: {out, code, missing}. A non-zero exit is data, not a throw.
function runTool(cmd, args, { cwd, platform, env, exists } = {}) {
  if (cmd === 'az') {
    const r = resolveAz({ platform, env, exists });
    if (r.error) return Promise.resolve({ out: '', err: r.error, code: 1, missing: false });
    if (r.missing) return Promise.resolve({ out: '', err: 'az.cmd is not on PATH', code: 1, missing: true });
    cmd = r.cmd; args = [...r.prefix, ...args];
  }
  return new Promise(resolve => {
    execFile(cmd, args, { cwd, env: childEnv(process.env, []), encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => resolve(err ? { out: stdout || '', err: (stderr || err.message || '').trim(), code: typeof err.code === 'number' ? err.code : 1, missing: err.code === 'ENOENT' } : { out: stdout, err: '', code: 0, missing: false }));
  });
}

const firstLine = t => String(t || '').trim().split('\n').filter(Boolean).pop() || '';
const parse = t => { try { return JSON.parse(t); } catch { return null; } };

// The remote the branch goes to: `origin`, else the only one. Its url is read raw (config), so a url rewrite never hides what it is.
async function remoteOf(root) {
  const r = await git.run(root, ['remote']); if (r.error) return { error: r.error };
  const names = r.out.split('\n').filter(Boolean);
  const name = names.includes('origin') ? 'origin' : names.length === 1 ? names[0] : null;
  if (!name) return { error: names.length ? 'This registry has several remotes and none is called origin. Push the branch and open the PR from a terminal.' : 'This registry has no remote. Add the Azure DevOps remote (git remote add origin <url>), then send the change off again.' };
  const u = await git.run(root, ['config', '--get', `remote.${name}.url`]); if (u.error) return { error: `Could not read the url of remote ${name}.` };
  const url = u.out.trim();
  return { name, url, host: classify(url) };
}

// What send off needs, said in plain words: the CLI is installed, signed in, and (az) has the azure-devops extension.
// doctor: { host, remote, tool, installed, signedIn, extension, problems: [sentence...] }; ok when problems is empty.
async function check(root, { run = runTool } = {}) {
  const out = { host: null, remote: null, tool: null, installed: false, signedIn: false, extension: null, problems: [] };
  const rem = await remoteOf(root);
  if (rem.error) { out.problems.push(rem.error); return out; }
  out.host = rem.host; out.remote = rem.url;
  if (rem.host === 'other') { out.problems.push(`The remote ${rem.url} is neither Azure DevOps nor GitHub, so designc cannot open a PR there. Push the branch and open the PR yourself.`); return out; }
  if (rem.host === 'github') {
    out.tool = 'gh';
    const v = await run('gh', ['--version'], { cwd: root });
    if (v.missing || v.code) { out.problems.push('The GitHub CLI (gh) is not installed. Install it, then run gh auth login.'); return out; }
    out.installed = true;
    const a = await run('gh', ['auth', 'status'], { cwd: root });
    out.signedIn = a.code === 0;
    if (!out.signedIn) out.problems.push('gh is not signed in. Run gh auth login in a terminal.');
    return out;
  }
  out.tool = 'az';
  const v = await run('az', ['--version'], { cwd: root });
  if (!v.missing && v.code && /python\.exe/.test(v.err || '')) { out.problems.push(v.err); return out; }
  if (v.missing || v.code) { out.problems.push('The Azure CLI (az) is not installed. Install it, then run az login and az extension add --name azure-devops.'); return out; }
  out.installed = true;
  const acc = await run('az', ['account', 'show', '--output', 'json'], { cwd: root });
  out.signedIn = acc.code === 0;
  if (!out.signedIn) out.problems.push('az is not signed in. Run az login in a terminal (designc acts as you; it stores no token).');
  const ext = await run('az', ['extension', 'list', '--output', 'json'], { cwd: root });
  const list = parse(ext.out);
  out.extension = ext.code === 0 && Array.isArray(list) && list.some(e => e && e.name === 'azure-devops');
  if (!out.extension) out.problems.push('The azure-devops extension of az is missing. Run az extension add --name azure-devops.');
  return out;
}

function prUrlOf(host, pr) {
  if (host === 'github') return pr && typeof pr.url === 'string' ? pr.url : null;
  const web = pr && pr.repository && pr.repository.webUrl, id = pr && pr.pullRequestId;
  return web && id != null ? `${String(web).replace(/\/$/, '')}/pullrequest/${id}` : null;
}

// Push the branch, then open the PR or report the active one as updated (the push is what updates it).
// -> { ok, url, updated, commit, host } or { error }.
async function send(root, { branch, base, title, body }, { run = runTool } = {}) {
  if (!BRANCH.test(String(branch))) return { error: 'Only a change/<id> branch can be sent off.' };
  if (!BASE.test(String(base))) return { error: 'The base branch name is not valid.' };
  if (typeof title !== 'string' || !title.trim() || typeof body !== 'string') return { error: 'The PR needs a title.' };
  const c = await check(root, { run });
  if (c.problems.length) return { error: c.problems[0] };
  const here = await git.run(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (here.error || here.out.trim() !== branch) return { error: `Switch to ${branch} before sending it off.` };
  const rem = await remoteOf(root); if (rem.error) return { error: rem.error };
  const pushed = await git.run(root, ['push', '-u', rem.name, branch]);
  if (pushed.error) return { error: `Pushing ${branch} to ${rem.name} failed: ${pushed.error}` };
  const sha = await git.run(root, ['rev-parse', 'HEAD']); if (sha.error) return { error: sha.error };
  const commit = sha.out.trim();
  let list, create;
  if (c.host === 'ado') {
    list = ['repos', 'pr', 'list', '--source-branch', branch, '--target-branch', base, '--status', 'active', '--detect', 'true', '--output', 'json'];
    create = ['repos', 'pr', 'create', '--source-branch', branch, '--target-branch', base, '--title', title, '--description', body, '--detect', 'true', '--output', 'json'];
  } else {
    list = ['pr', 'list', '--head', branch, '--base', base, '--state', 'open', '--json', 'url,number'];
    create = ['pr', 'create', '--head', branch, '--base', base, '--title', title, '--body', body];
  }
  const l = await run(c.tool, list, { cwd: root });
  if (l.code) return { error: `Pushed ${branch}, but looking for its PR failed: ${firstLine(l.err)}` };
  const found = parse(l.out);
  if (Array.isArray(found) && found.length) {
    const url = prUrlOf(c.host, found[0]);
    if (url) return { ok: true, url, updated: true, commit, host: c.host };
  }
  const r = await run(c.tool, create, { cwd: root });
  if (r.code) return { error: `Pushed ${branch}, but opening the PR failed: ${firstLine(r.err)}` };
  const url = c.host === 'github' ? firstLine(r.out) : prUrlOf('ado', parse(r.out));
  if (!url) return { error: `Pushed ${branch} and the PR may be open, but its address could not be read from the answer.` };
  return { ok: true, url, updated: false, commit, host: c.host };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Approve on the PR. A person looks at the PR and the commit it is at, then designc posts the approval for them. Human only: the one
// caller is the button's dialog (main.js `registrypr:inspect`, then `registrypr:approve` with the token that inspect handed out); no CLI
// command, agent tool or automatic path reaches it (test/approve-pr.test.js lists the files that may name it).
// The Factory reads `/approve <sha> <reason>` on a GitHub PR (Factory.Core Merge.forHead: the comment starts with /approve, then 7 or more
// hex characters that prefix the PR head, then the reason). On Azure DevOps it asks the branch policies, which a comment cannot satisfy, so
// the approval there is the signed-in person's approve vote on the PR, and the same line goes in as a comment for the reason.

const APPROVE_SHA = 12; // the Factory's own approveLine prints 12 characters
const oneLine = t => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
// The exact comment: what the Factory's `Merge.approveLine` prints, with the reason filled in. One line, so the parser sees a command and a reason.
function approvalLine(head, reason) { return `/approve ${String(head).slice(0, APPROVE_SHA)} ${oneLine(reason)}`.trim(); }

// Does a comment already approve `head`? Same reading as the Factory: the body (trimmed) starts with /approve, then a sha prefix of 7+ hex.
function approves(body, head) {
  const b = String(body || '').trim();
  if (!/^\/approve(\s|$)/.test(b)) return false;
  const sha = b.slice('/approve'.length).trim().split(/\s+/)[0] || '';
  return /^[0-9a-f]{7,40}$/i.test(sha) && String(head).toLowerCase().startsWith(sha.toLowerCase());
}

// Every /approve comment on a PR, who wrote it and which commit it names; `forHead` is whether it names the PR's current head.
// Whether the Factory counts it depends on its approver list, which designc does not know: this only says what the PR shows.
function approvalsOf(comments, head) {
  return (comments || []).filter(x => x && /^\/approve(\s|$)/.test(String(x.body || '').trim())).map(x => {
    const w = String(x.body).trim().slice('/approve'.length).trim().split(/\s+/)[0] || '';
    return { by: String((x.author && x.author.login) || '?'), sha: /^[0-9a-f]{7,40}$/i.test(w) ? w.toLowerCase() : '', forHead: approves(x.body, head) };
  });
}

// owner/repo of a GitHub url, project/repo of an Azure DevOps one (https, ssh or a PR url): the same PR must live in the same repo as the registry.
function repoKey(url, host) {
  const u = String(url || '').trim().replace(/\.git$/i, '');
  const path = u.replace(/^[a-z+]+:\/\/([^/@]+@)?[^/]+\//i, '').replace(/^[^@/]+@[^:/]+[:/]/, '').replace(/\/(pull|pullrequest)\/\d+.*$/i, '');
  const segs = path.split('/').filter(x => x && x !== '_git' && x !== 'v3' && x !== '_apis');
  return (host === 'github' ? segs.slice(0, 2) : segs.slice(-2)).join('/').toLowerCase();
}
function prNumber(url) { const m = /\/(?:pull|pullrequest)\/(\d+)\/?$/i.exec(String(url || '').trim()); return m ? m[1] : null; }

// What failed, in words, and what to do. `act` is what was being done ("read" or "post").
function explain(host, err, act) {
  const e = String(err || '');
  const tool = host === 'github' ? 'gh auth login' : 'az login';
  if (/not logged|not signed|authentication|auth login|az login|AADSTS|401|Please run 'az login'|requires authentication/i.test(e)) return `Not signed in. Run ${tool} in a terminal, then try again.`;
  if (/403|permission|not authori[sz]ed|Resource not accessible|TF4010|does not have|forbidden/i.test(e)) return `You do not have permission to ${act === 'post' ? 'approve' : 'read'} this PR. Ask for access, or ask someone who may approve it to do it. ${firstLine(e)}`;
  if (/404|not found|Could not resolve/i.test(e)) return `The host could not find this PR. Check the PR link and that you are signed in to the right account. ${firstLine(e)}`;
  return `${act === 'post' ? 'Posting the approval' : 'Reading the PR'} failed: ${firstLine(e)}`;
}

// The PR as the host shows it now. `pr` is the PR url from the change_sent row; it must be a PR of this registry's repo.
// -> { host, url, number, title, state: open|merged|closed, head, autoMerge, me, alreadyApproved, project?, repositoryId? } or { error, fix? }.
async function readPr(root, pr, { run }) {
  const rem = await remoteOf(root); if (rem.error) return { error: rem.error };
  if (rem.host === 'other') return { error: `The remote ${rem.url} is neither Azure DevOps nor GitHub, so designc cannot approve there. Approve the PR on its page.` };
  const number = prNumber(pr);
  if (!number) return { error: 'The sent PR has no address designc can read. Open it from the link and approve it there.' };
  if (repoKey(pr, rem.host) !== repoKey(rem.url, rem.host)) return { error: `The PR ${pr} is not in this registry's repository (${rem.url}), so designc will not touch it.` };
  const c = await check(root, { run });
  if (c.problems.length) return { error: c.problems[0] };
  if (rem.host === 'github') {
    const v = await run('gh', ['pr', 'view', pr, '--json', 'number,title,url,state,headRefOid,autoMergeRequest,comments'], { cwd: root });
    if (v.code) return { error: explain('github', v.err, 'read') };
    const j = parse(v.out); if (!j || !j.headRefOid) return { error: 'The host answered, but not with a PR designc can read.' };
    const who = await run('gh', ['api', 'user', '--jq', '.login'], { cwd: root });
    const me = who.code ? null : firstLine(who.out) || null;
    const mine = (j.comments || []).filter(x => me && x && x.author && String(x.author.login || '').toLowerCase() === me.toLowerCase());
    return { host: 'github', url: j.url || pr, number: String(j.number || number), title: String(j.title || ''), state: { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' }[j.state] || 'open',
      head: String(j.headRefOid), autoMerge: !!j.autoMergeRequest, me, alreadyApproved: mine.some(x => approves(x.body, j.headRefOid)), approvals: approvalsOf(j.comments, String(j.headRefOid)) };
  }
  const v = await run('az', ['repos', 'pr', 'show', '--id', number, '--detect', 'true', '--output', 'json'], { cwd: root });
  if (v.code) return { error: explain('ado', v.err, 'read') };
  const j = parse(v.out); const head = j && j.lastMergeSourceCommit && j.lastMergeSourceCommit.commitId;
  if (!j || !head) return { error: 'The host answered, but not with a PR designc can read.' };
  const who = await run('az', ['account', 'show', '--output', 'json'], { cwd: root });
  const me = (who.code ? null : (parse(who.out) || {}).user || {}).name || null;
  const mine = (j.reviewers || []).find(r => me && String(r.uniqueName || '').toLowerCase() === me.toLowerCase());
  return { host: 'ado', url: pr, number, title: String(j.title || ''), state: { active: 'open', completed: 'merged', abandoned: 'closed' }[j.status] || 'open', head: String(head),
    autoMerge: !!(j.autoCompleteSetBy && j.autoCompleteSetBy.id), me, alreadyApproved: !!(mine && mine.vote >= 10),
    approvals: (j.reviewers || []).filter(r => r && r.vote >= 10).map(r => ({ by: String(r.displayName || r.uniqueName || '?'), sha: '', forHead: true })), // a vote names no commit
    project: j.repository && j.repository.project && j.repository.project.name, repositoryId: j.repository && j.repository.id };
}

// One use per token: the dialog that showed the person this PR at this head is the only thing that can post for it.
const pending = new Map();

// Step 1, opening the confirm. `sent` is the commit designc sent (the change_sent row); the Factory refuses a PR that is somewhere else.
async function inspect(root, { pr, sent, peek } = {}, { run = runTool } = {}) {
  const r = await readPr(root, pr, { run });
  if (r.error) return r;
  const out = { ...r, sent: sent || null, sentMatches: !sent || String(sent).toLowerCase() === r.head.toLowerCase() };
  out.line = approvalLine(r.head, '<reason>');
  if (peek) return out; // only reading what the PR shows: no token, nothing can be posted from it
  out.token = require('crypto').randomBytes(12).toString('hex');
  pending.set(out.token, { pr, head: r.head, sent: out.sent });
  if (pending.size > 20) pending.delete(pending.keys().next().value);
  return out;
}

// Step 2, the confirm pressed. Reads the PR again; posts only when it is still open, not already approved, and still at the commit the person saw.
// -> { posted: true, head, line, note? } | { refused: 'merged'|'closed'|'already'|'moved'|'sent', head, message, line? } | { error, line }.
async function approve(root, { token, reason } = {}, { run = runTool } = {}) {
  const was = pending.get(token); pending.delete(token);
  if (!was) return { error: 'This confirm is no longer valid. Press Approve on PR again.' };
  const why = oneLine(reason);
  if (!why) { pending.set(token, was); return { error: 'Give a reason: it goes in the approval comment.' }; }
  const now = await readPr(root, was.pr, { run });
  const line = approvalLine((now && now.head) || was.head, why);
  if (now.error) return { error: now.error, line };
  const short = h => String(h).slice(0, 7);
  if (now.state === 'merged') return { refused: 'merged', head: now.head, message: `The PR is already merged (completed). Nothing was posted.` };
  if (now.state === 'closed') return { refused: 'closed', head: now.head, message: `The PR is closed. Nothing was posted. Send the change off again from designc to open a new PR.` };
  if (now.head.toLowerCase() !== was.head.toLowerCase()) return { refused: 'moved', head: now.head, message: `The PR moved from ${short(was.head)} to ${short(now.head)} while you were deciding. Nothing was posted: look at ${short(now.head)} and ask again.` };
  if (was.sent && was.sent.toLowerCase() !== now.head.toLowerCase()) return { refused: 'sent', head: now.head, message: `The PR is at ${short(now.head)}, but designc sent ${short(was.sent)}. The Factory would refuse it. Send off again, then approve.` };
  if (now.alreadyApproved) return { refused: 'already', head: now.head, message: `You already approved ${short(now.head)} on this PR. Nothing was posted.` };
  if (now.host === 'github') {
    const r = await run('gh', ['pr', 'comment', was.pr, '--body', line], { cwd: root });
    if (r.code) return { error: explain('github', r.err, 'post'), line, head: now.head };
    return { posted: true, head: now.head, line };
  }
  const vote = await run('az', ['repos', 'pr', 'set-vote', '--id', now.number, '--vote', 'approve', '--detect', 'true', '--output', 'json'], { cwd: root });
  if (vote.code) return { error: explain('ado', vote.err, 'post'), line, head: now.head };
  // The vote is the approval; the comment keeps the reason on the PR.
  const file = nodePath.join(require('os').tmpdir(), `designc-pr-comment-${process.pid}-${Date.now()}.json`);
  let note = null;
  try {
    fs.writeFileSync(file, JSON.stringify({ comments: [{ parentCommentId: 0, content: line, commentType: 1 }], status: 'closed' }), { mode: 0o600 });
    const c = await run('az', ['devops', 'invoke', '--area', 'git', '--resource', 'pullRequestThreads', '--route-parameters', `project=${now.project}`, `repositoryId=${now.repositoryId}`, `pullRequestId=${now.number}`,
      '--http-method', 'POST', '--in-file', file, '--api-version', '7.1', '--detect', 'true', '--output', 'none'], { cwd: root });
    if (c.code) note = `Your approve vote is on the PR, but the reason could not be added as a comment (${firstLine(c.err)}).`;
  } catch (e) { note = `Your approve vote is on the PR, but the reason could not be added as a comment (${e.message}).`; }
  finally { try { fs.unlinkSync(file); } catch { /* gone */ } }
  return { posted: true, head: now.head, line, ...(note ? { note } : {}) };
}

module.exports = { approvalsOf, resolveAz, classify, check, send, remoteOf, runTool, approvalLine, approves, repoKey, prNumber, inspect, approve };
