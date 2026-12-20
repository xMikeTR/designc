'use strict';
// `audit scan --sandbox`: dotnet and knip run in a container with no network. The argument tests always run; the tests that start a
// container need DESIGNC_TEST_DOCKER=1 (and DESIGNC_CONTAINER_ENGINE=docker on this machine), like the other container tests.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Audit = require('../audit/audit.js');

const AUDIT = path.join(__dirname, '..', 'audit', 'audit.js');
const DOCKER = process.env.DESIGNC_TEST_DOCKER === '1' ? false : 'set DESIGNC_TEST_DOCKER=1 (and DESIGNC_CONTAINER_ENGINE=docker) to run container tests';
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...a], { cwd, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); };
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'audit-sandbox-'));

test('sandboxed(): no network, no capabilities, only the listed mounts, no host variables', () => {
  process.env.DESIGNC_SECRET_FOR_TEST = 'must-not-leak';
  const s = Audit.sandboxed('/w/copy', [{ host: '/w/copy', mode: 'rw' }, { host: '/t/tools', mode: 'ro' }], 'knip', ['--x']);
  const a = s.args.join(' ');
  assert.match(a, /--network none/);
  assert.match(a, /--cap-drop ALL/);
  assert.match(a, /-v \/w\/copy:\/w\/copy:rw/);
  assert.match(a, /-v \/t\/tools:\/t\/tools:ro/);
  assert.equal(s.args.filter(x => x === '-v').length, 2);
  assert.ok(!a.includes('must-not-leak') && !a.includes('DESIGNC_SECRET_FOR_TEST'), 'no host variable is passed');
  assert.deepEqual(s.args.slice(-2), ['knip', '--x']);
  delete process.env.DESIGNC_SECRET_FOR_TEST;
});

test('--sandbox and --trust-repo together are refused; --sandbox alone lets dotnet and knip through', () => {
  const quiet = console.error; console.error = () => {};
  try {
    assert.deepStrictEqual(Audit.gateTools(['dotnet', 'knip', 'eslint'], { sandbox: true }), ['dotnet', 'knip', 'eslint']);
    const exit = process.exit; let code = null; process.exit = c => { code = c; throw new Error('exit'); };
    try { assert.throws(() => Audit.gateTools(['dotnet'], { sandbox: true, 'trust-repo': true })); assert.equal(code, 2); } finally { process.exit = exit; }
  } finally { console.error = quiet; }
});

test('no engine: --sandbox stops and runs nothing on this machine', () => {
  const tmp = tmpdir();
  try {
    const repo = path.join(tmp, 'repo'); fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"/>');
    git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'x');
    const r = spawnSync('node', [AUDIT, 'scan', repo, '--out', path.join(tmp, 'out'), '--tools', 'dotnet', '--sandbox'], { encoding: 'utf8', env: { ...process.env, DESIGNC_CONTAINER_ENGINE: 'no-such-engine-here' } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--sandbox needs the container engine "no-such-engine-here"/);
    assert.match(r.stderr, /Nothing was run on this machine/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('container has no network and no host environment', { skip: DOCKER }, () => {
  const tmp = tmpdir();
  try {
    const s = Audit.sandboxed(tmp, [{ host: tmp, mode: 'ro' }], 'node', ['-e', `
      const net = require('net');
      console.log('ENV ' + Object.keys(process.env).sort().join(','));
      console.log('WRITE ' + (() => { try { require('fs').writeFileSync(${JSON.stringify(path.join(tmp, 'x'))}, '1'); return 'allowed'; } catch (e) { return e.code; } })());
      const c = net.connect({ host: '1.1.1.1', port: 443, timeout: 4000 });
      c.on('connect', () => { console.log('NET connected'); process.exit(0); });
      c.on('error', e => { console.log('NET ' + e.code); process.exit(0); });
      c.on('timeout', () => { console.log('NET timeout'); process.exit(0); });`]);
    const r = spawnSync(s.engine, s.args, { encoding: 'utf8', env: { ...process.env, DESIGNC_SECRET_FOR_TEST: 'must-not-leak' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /NET (ENETUNREACH|EAI_AGAIN|ECONNREFUSED|EADDRNOTAVAIL)/, r.stdout);
    assert.doesNotMatch(r.stdout, /connected/);
    assert.doesNotMatch(r.stdout, /DESIGNC_SECRET_FOR_TEST|must-not-leak|ANTHROPIC|API_KEY/);
    assert.match(r.stdout, /WRITE (EROFS|EACCES)/, 'a read-only mount cannot be written');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('audit scan --sandbox builds a tiny C# repo in the container and finds a warning; the repo is untouched', { skip: DOCKER }, () => {
  const tmp = tmpdir();
  try {
    const repo = path.join(tmp, 'repo'); fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Library</OutputType></PropertyGroup></Project>');
    fs.writeFileSync(path.join(repo, 'A.cs'), 'public class A { public void M() { int unused = 1; } }\n');
    git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'x');
    const before = spawnSync('git', ['-C', repo, 'status', '--porcelain', '--ignored'], { encoding: 'utf8' }).stdout;
    const r = spawnSync('node', [AUDIT, 'scan', repo, '--out', path.join(tmp, 'out'), '--tools', 'dotnet', '--sandbox'], { encoding: 'utf8', timeout: 240000 });
    assert.equal(r.status, 0, r.stderr);
    const sarif = JSON.parse(fs.readFileSync(path.join(tmp, 'out/findings.sarif'), 'utf8'));
    const results = sarif.runs.flatMap(x => x.results);
    assert.ok(results.some(x => x.ruleId === 'CS0219'), `CS0219 (assigned but never used) expected, got ${results.map(x => x.ruleId)}`);
    assert.ok(results.every(x => !path.isAbsolute(x.locations[0].physicalLocation.artifactLocation.uri)), 'paths are repo-relative');
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'out/scan.json'), 'utf8')).sandbox, true);
    assert.equal(spawnSync('git', ['-C', repo, 'status', '--porcelain', '--ignored'], { encoding: 'utf8' }).stdout, before, 'the repo was not written');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a hostile project target cannot reach the network or the host path from the sandbox', { skip: DOCKER }, () => {
  const tmp = tmpdir();
  try {
    const repo = path.join(tmp, 'repo'), hostFile = path.join(tmp, 'host-was-here', 'x');
    fs.mkdirSync(repo);
    // The project's own build target (repo code) tries the network and a file path on the host; what it saw comes back as a build warning.
    const js = `const n=require('net'),f=require('fs');let o='';try{f.writeFileSync('${hostFile}','1');o+='HOST-WRITTEN '}catch(e){o+='HOST-'+e.code+' '}` +
      `const c=n.connect({host:'1.1.1.1',port:443,timeout:4000});c.on('connect',()=>{console.log(o+'NET-CONNECTED');process.exit(0)});` +
      `c.on('error',e=>{console.log(o+'NET-'+e.code);process.exit(0)});c.on('timeout',()=>{console.log(o+'NET-TIMEOUT');process.exit(0)})`;
    fs.writeFileSync(path.join(repo, 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Library</OutputType></PropertyGroup>
<Target Name="Evil" BeforeTargets="CoreCompile"><Exec Command="node -e &quot;${js.replace(/"/g, '&quot;')}&quot;" ConsoleToMSBuild="true"><Output TaskParameter="ConsoleOutput" PropertyName="Seen" /></Exec>
<WriteLinesToFile File="$(MSBuildProjectDirectory)/Seen.g.cs" Lines="#warning SAW $(Seen)" Overwrite="true" /><ItemGroup><Compile Include="Seen.g.cs" /></ItemGroup></Target></Project>`);
    fs.writeFileSync(path.join(repo, 'A.cs'), 'public class A { }\n');
    git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'x');
    const r = spawnSync('node', [AUDIT, 'scan', repo, '--out', path.join(tmp, 'out'), '--tools', 'dotnet', '--sandbox'], { encoding: 'utf8', timeout: 240000 });
    assert.equal(r.status, 0, r.stderr);
    const texts = JSON.parse(fs.readFileSync(path.join(tmp, 'out/findings.sarif'), 'utf8')).runs.flatMap(x => x.results).map(x => x.message.text).filter(x => /SAW/.test(x));
    assert.ok(texts.length, 'the hostile target did run (inside the container)');
    assert.match(texts[0], /HOST-ENOENT/);
    assert.match(texts[0], /NET-(ENETUNREACH|EAI_AGAIN|ECONNREFUSED|EADDRNOTAVAIL)/);
    assert.doesNotMatch(texts[0], /CONNECTED|HOST-WRITTEN/);
    assert.ok(!fs.existsSync(path.dirname(hostFile)), 'nothing was created on the host');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('knip runs in the container against a read-only copy, with a fake knip from a tools folder', { skip: DOCKER }, () => {
  const tmp = tmpdir();
  try {
    const repo = path.join(tmp, 'repo'), tools = path.join(tmp, 'tools');
    fs.mkdirSync(repo); fs.mkdirSync(path.join(tools, 'node_modules/.bin'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"x"}'); fs.writeFileSync(path.join(repo, 'a.js'), 'exports.a = 1;\n');
    git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'x');
    // A pre-installed tools folder (marker = the lockfile stamp) so nothing is downloaded. This "knip" reports what it could do.
    const src = path.join(__dirname, '..', 'audit', 'tools');
    for (const f of ['package.json', 'package-lock.json', 'eslint.config.mjs']) fs.copyFileSync(path.join(src, f), path.join(tools, f));
    fs.writeFileSync(path.join(tools, '.installed'), ['package.json', 'package-lock.json'].map(f => fs.readFileSync(path.join(src, f), 'utf8')).join('\n'));
    fs.writeFileSync(path.join(tools, 'node_modules/.bin/knip'), `#!/usr/bin/env node
const fs = require('fs'), net = require('net');
let w; try { fs.writeFileSync('x.txt', '1'); w = 'writable'; } catch (e) { w = e.code; }
const c = net.connect({ host: '1.1.1.1', port: 443, timeout: 3000 });
const done = n => { console.log(JSON.stringify({ issues: [{ file: 'a.js', files: [], exports: [{ name: 'cwd-' + w + '-net-' + n, line: 1 }] }] })); process.exit(0); };
c.on('connect', () => done('connected')); c.on('error', e => done(e.code)); c.on('timeout', () => done('timeout'));
`, { mode: 0o755 });
    const r = spawnSync('node', [AUDIT, 'scan', repo, '--out', path.join(tmp, 'out'), '--tools', 'knip', '--sandbox'], { encoding: 'utf8', timeout: 120000, env: { ...process.env, DESIGNC_AUDIT_TOOLS: tools } });
    assert.equal(r.status, 0, r.stderr);
    const texts = JSON.parse(fs.readFileSync(path.join(tmp, 'out/findings.sarif'), 'utf8')).runs.flatMap(x => x.results).map(x => x.message.text);
    assert.equal(texts.length, 1, r.stderr);
    assert.match(texts[0], /cwd-EROFS-net-(ENETUNREACH|EAI_AGAIN|ECONNREFUSED|EADDRNOTAVAIL)/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
