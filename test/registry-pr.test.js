// F2 H1: send off pushes the change branch and opens or finds the registry PR through az (Azure DevOps) or gh (GitHub).
// A fake runner stands in for the CLI so the exact argument vectors are asserted; real git runs against a local bare "remote".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const RegistryPr = require('../registry-pr.js');

test('classify: Azure DevOps and GitHub urls, everything else is other', () => {
  for (const u of ['https://dev.azure.com/org/proj/_git/reg', 'https://org@dev.azure.com/org/proj/_git/reg', 'git@ssh.dev.azure.com:v3/org/proj/reg', 'https://org.visualstudio.com/proj/_git/reg']) assert.equal(RegistryPr.classify(u), 'ado', u);
  for (const u of ['https://github.com/o/r.git', 'git@github.com:o/r.git']) assert.equal(RegistryPr.classify(u), 'github', u);
  for (const u of ['', '/tmp/x.git', 'https://gitlab.com/o/r']) assert.equal(RegistryPr.classify(u), 'other', u);
});

// A registry on change/orders whose origin url reads as `url` but pushes to a local bare repo (insteadOf), and a recording runner.
function fixture(url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpr-'));
  const bare = path.join(dir, 'remote.git'), reg = path.join(dir, 'reg');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(bare); g(bare, 'init', '-q', '--bare', '-b', 'main');
  fs.mkdirSync(reg); g(reg, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(reg, 'a.txt'), 'a'); g(reg, 'add', '-A'); g(reg, 'commit', '-q', '-m', 'one');
  g(reg, 'checkout', '-q', '-b', 'change/orders');
  if (url) { g(reg, 'remote', 'add', 'origin', url); g(reg, 'config', `url.${bare}.insteadOf`, url); }
  return { reg, bare, g: (...a) => g(reg, ...a), gb: (...a) => g(bare, ...a) };
}
function runner(answers) {
  const calls = [];
  const run = async (cmd, args, o) => { calls.push([cmd, ...args]); const k = [cmd, ...args.slice(0, 3)].join(' '); const hit = Object.entries(answers).find(([p]) => k.startsWith(p)); return hit ? hit[1] : { out: '', err: '', code: 0 }; };
  return { run, calls };
}
const ADO = 'https://dev.azure.com/org/proj/_git/reg';
const okAz = { 'az --version': { out: 'azure-cli 2', code: 0 }, 'az account show': { out: '{"user":{}}', code: 0 }, 'az extension list': { out: '[{"name":"azure-devops"}]', code: 0 } };
const sendReq = { branch: 'change/orders', base: 'main', title: 'Design change orders', body: 'units' };

test('ADO: pushes the branch, finds no active PR, creates one with the exact az vector', async () => {
  const f = fixture(ADO);
  const { run, calls } = runner({ ...okAz, 'az repos pr list': { out: '[]', code: 0 }, 'az repos pr create': { out: JSON.stringify({ pullRequestId: 42, repository: { webUrl: `${ADO}` } }), code: 0 } });
  const r = await RegistryPr.send(f.reg, sendReq, { run });
  assert.deepEqual(r, { ok: true, url: `${ADO}/pullrequest/42`, updated: false, commit: f.g('rev-parse', 'HEAD'), host: 'ado' });
  assert.equal(f.gb('rev-parse', 'change/orders'), r.commit); // pushed to the remote
  assert.equal(f.g('rev-parse', '--abbrev-ref', 'HEAD'), 'change/orders'); // no switch, no merge
  assert.deepEqual(calls.filter(c => c[1] === 'repos'), [
    ['az', 'repos', 'pr', 'list', '--source-branch', 'change/orders', '--target-branch', 'main', '--status', 'active', '--detect', 'true', '--output', 'json'],
    ['az', 'repos', 'pr', 'create', '--source-branch', 'change/orders', '--target-branch', 'main', '--title', 'Design change orders', '--description', 'units', '--detect', 'true', '--output', 'json'],
  ]);
  assert.deepEqual(calls.slice(0, 3), [['az', '--version'], ['az', 'account', 'show', '--output', 'json'], ['az', 'extension', 'list', '--output', 'json']]);
});

test('ADO: an active PR is reused and reported updated, no create', async () => {
  const f = fixture(ADO);
  const { run, calls } = runner({ ...okAz, 'az repos pr list': { out: JSON.stringify([{ pullRequestId: 7, repository: { webUrl: ADO } }]), code: 0 } });
  fs.writeFileSync(path.join(f.reg, 'b.txt'), 'b'); f.g('add', '-A'); f.g('commit', '-q', '-m', 'more');
  const r = await RegistryPr.send(f.reg, sendReq, { run });
  assert.equal(r.updated, true); assert.equal(r.url, `${ADO}/pullrequest/7`); assert.equal(f.gb('rev-parse', 'change/orders'), f.g('rev-parse', 'HEAD'));
  assert.ok(!calls.some(c => c[2] === 'pr' && c[3] === 'create'));
});

test('ADO: not signed in, no extension, or no az stop before anything is pushed', async () => {
  const f = fixture(ADO);
  let r = await RegistryPr.send(f.reg, sendReq, { run: runner({ ...okAz, 'az account show': { code: 1, err: 'Please run az login' } }).run });
  assert.match(r.error, /az login/); assert.equal(f.gb('branch', '--list', 'change/*'), '');
  r = await RegistryPr.send(f.reg, sendReq, { run: runner({ ...okAz, 'az extension list': { out: '[]', code: 0 } }).run });
  assert.match(r.error, /az extension add --name azure-devops/);
  r = await RegistryPr.send(f.reg, sendReq, { run: runner({ 'az --version': { missing: true, code: 1 } }).run });
  assert.match(r.error, /not installed/); assert.equal(f.gb('branch', '--list', 'change/*'), '');
});

test('GitHub remote: gh pr list then gh pr create, url from the last line', async () => {
  const f = fixture('https://github.com/o/r.git');
  const { run, calls } = runner({ 'gh pr list': { out: '[]', code: 0 }, 'gh pr create': { out: 'Creating...\nhttps://github.com/o/r/pull/9\n', code: 0 } });
  const r = await RegistryPr.send(f.reg, sendReq, { run });
  assert.equal(r.url, 'https://github.com/o/r/pull/9'); assert.equal(r.host, 'github');
  assert.deepEqual(calls.filter(c => c[1] === 'pr'), [
    ['gh', 'pr', 'list', '--head', 'change/orders', '--base', 'main', '--state', 'open', '--json', 'url,number'],
    ['gh', 'pr', 'create', '--head', 'change/orders', '--base', 'main', '--title', 'Design change orders', '--body', 'units'],
  ]);
});

test('no remote is refused with a clear message; a non-ADO non-GitHub remote too; a bad branch name never reaches a tool', async () => {
  const f = fixture(null);
  const { run, calls } = runner({});
  assert.match((await RegistryPr.send(f.reg, sendReq, { run })).error, /no remote/);
  const o = fixture('https://gitlab.com/o/r');
  assert.match((await RegistryPr.send(o.reg, sendReq, { run })).error, /neither Azure DevOps nor GitHub/);
  assert.match((await RegistryPr.send(o.reg, { ...sendReq, branch: '--upload-pack=x' }, { run })).error, /change\/<id>/);
  assert.deepEqual(calls, []);
});

test('doctor check: reports each missing prerequisite in words, and is clean when az is ready', async () => {
  const f = fixture(ADO);
  const ok = await RegistryPr.check(f.reg, { run: runner(okAz).run });
  assert.deepEqual([ok.host, ok.tool, ok.installed, ok.signedIn, ok.extension, ok.problems], ['ado', 'az', true, true, true, []]);
  const bad = await RegistryPr.check(f.reg, { run: runner({ ...okAz, 'az account show': { code: 1 }, 'az extension list': { out: '[]', code: 0 } }).run });
  assert.equal(bad.problems.length, 2);
  assert.equal((await RegistryPr.check(fixture(null).reg, { run: runner({}).run })).problems.length, 1);
});

test('resolveAz: plain az off Windows; on Windows az.cmd on PATH becomes its python.exe with -IBm azure.cli', () => {
  assert.deepEqual(RegistryPr.resolveAz({ platform: 'linux' }), { cmd: 'az', prefix: [] });
  assert.deepEqual(RegistryPr.resolveAz({ platform: 'darwin' }), { cmd: 'az', prefix: [] });
  // A fake layout: C:\\tools\\other has no az.cmd, C:\\az\\CLI2\\wbin has it and C:\\az\\CLI2\\python.exe exists.
  const files = new Set(['C:\\az\\CLI2\\wbin\\az.cmd', 'C:\\az\\CLI2\\python.exe']);
  const env = { PATH: 'C:\\tools\\other;"C:\\az\\CLI2\\wbin";C:\\Windows' };
  assert.deepEqual(RegistryPr.resolveAz({ platform: 'win32', env, exists: f => files.has(f) }), { cmd: 'C:\\az\\CLI2\\python.exe', prefix: ['-IBm', 'azure.cli'] });
  // az.cmd found, python.exe missing: an error naming both paths.
  const r = RegistryPr.resolveAz({ platform: 'win32', env, exists: f => f === 'C:\\az\\CLI2\\wbin\\az.cmd' });
  assert.match(r.error, /C:\\az\\CLI2\\wbin\\az\.cmd/); assert.match(r.error, /C:\\az\\CLI2\\python\.exe/);
  // No az.cmd anywhere: missing.
  assert.deepEqual(RegistryPr.resolveAz({ platform: 'win32', env, exists: () => false }), { missing: true });
});

test('check names the missing python.exe when az.cmd is found without it (Windows)', async () => {
  const f = fixture(ADO);
  const run = (cmd, args, o) => RegistryPr.runTool(cmd, args, { ...o, platform: 'win32', env: { PATH: 'C:\\az\\CLI2\\wbin' }, exists: p => p.endsWith('az.cmd') });
  const r = await RegistryPr.check(f.reg, { run });
  assert.equal(r.problems.length, 1); assert.match(r.problems[0], /python\.exe/);
});
