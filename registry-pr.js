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

module.exports = { resolveAz, classify, check, send, remoteOf, runTool };
