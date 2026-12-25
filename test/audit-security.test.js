'use strict';
// audit security: gitleaks, osv-scanner and semgrep rolled onto the design (audit/security.js, audit/audit.js securityAudit).
// The pipeline is tested with fake scanners (env DESIGNC_GITLEAKS / DESIGNC_OSV_SCANNER / DESIGNC_SEMGREP) that print canned
// SARIF, so no scanner or network is needed. The local semgrep pack is tested too when semgrep is on PATH.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Security = require('../audit/security.js');
const Audit = require('../audit/audit.js');
const HealthMap = require('../renderer/health-map.js');
const Summary = require('../renderer/security-summary.js');

const sarifOf = (driver, results, rules = []) => ({ version: '2.1.0', runs: [{ tool: { driver: { name: driver, rules } }, results }] });
const at = (uri, line) => [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: line } } }];

test('namespace prefixes rule ids and takes a missing level from the rule default', () => {
  const runs = sarifOf('Semgrep OSS', [{ ruleId: 'r.sql', ruleIndex: 0, message: { text: 'x' }, locations: at('a.cs', 1) }],
    [{ id: 'r.sql', defaultConfiguration: { level: 'error' } }]).runs;
  Security.namespace(runs, 'semgrep');
  assert.strictEqual(runs[0].results[0].ruleId, 'semgrep/r.sql');
  assert.strictEqual(runs[0].results[0].level, 'error');
  assert.strictEqual(runs[0].tool.driver.rules[0].id, 'semgrep/r.sql');
  Security.namespace(runs, 'semgrep'); // twice is the same
  assert.strictEqual(runs[0].results[0].ruleId, 'semgrep/r.sql');
  const leak = sarifOf('gitleaks', [{ ruleId: 'github-pat', level: 'warning', locations: at('x', 1) }]).runs;
  assert.strictEqual(Security.namespace(leak, 'gitleaks', { level: 'error' })[0].results[0].level, 'error');
});

test('categories: secret, vulnerable dependency, security; the rest of the table is unchanged', () => {
  const cats = Audit.defaultConfig().categories;
  assert.strictEqual(HealthMap.categoryOf('gitleaks/github-pat', cats), 'secret');
  assert.strictEqual(HealthMap.categoryOf('osv/GHSA-35jh-r3h4-6jhm', cats), 'vulnerable-dependency');
  assert.strictEqual(HealthMap.categoryOf('semgrep/csharp-weak-hash', cats), 'security');
  assert.strictEqual(HealthMap.categoryOf('CA5350', cats), 'security');
  assert.strictEqual(HealthMap.categoryOf('IDE0051', cats), 'dead-code');
});

test('prefixUris puts the repo key in front of relative paths only', () => {
  const runs = sarifOf('x', [{ ruleId: 'a', locations: at('src/a.ts', 1) }, { ruleId: 'b', locations: at('file:///abs/b.ts', 1) }]).runs;
  Security.prefixUris(runs, 'Ui');
  assert.deepStrictEqual(runs[0].results.map(r => r.locations[0].physicalLocation.artifactLocation.uri), ['Ui/src/a.ts', 'file:///abs/b.ts']);
});

test('summary: one line, a secret is an error, skipped tools are named', () => {
  const r = { byCategory: { secret: 1, security: 2 }, byElement: { 'S/A': {}, 'S/B': {} }, newSecurity: 1, unmappedSecurity: 0,
    repos: [{ key: null, skipped: [{ tool: 'osv', reason: 'osv-scanner could not reach its vulnerability database (api.osv.dev); check the network or proxy' }] }] };
  assert.strictEqual(Summary.text(r), 'Security scan: 1 secret, 2 insecure code patterns on 2 elements (1 new). osv-scanner skipped: could not reach its vulnerability database (api.osv.dev); check the network or proxy.');
  assert.strictEqual(Summary.level(r), 'error');
  assert.strictEqual(Summary.level({ byCategory: {}, repos: [{ skipped: [] }] }), 'info');
  assert.strictEqual(Summary.text({ byCategory: {}, repos: [] }), 'Security scan: nothing found on the design.');
});

// ---------------------------------------------------------------- the whole command, with fake scanners
const unix = process.platform !== 'win32';
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...a], { cwd, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); };
function fakeTool(dir, name, js) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" -e ${JSON.stringify(js)} -- "$@"\n`); fs.chmodSync(f, 0o755);
  return f;
}
const argAfter = flag => `process.argv[process.argv.indexOf(${JSON.stringify(flag)})+1]`;

function setup({ repos = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-sec-'));
  const reg = path.join(tmp, 'registry'); fs.mkdirSync(path.join(reg, 'model'), { recursive: true });
  const mk = (dir, files) => { fs.mkdirSync(dir, { recursive: true }); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x'); };
  if (repos) {
    mk(path.join(tmp, 'api'), { 'src/Api/Q.cs': 'class Q {}\n' });
    mk(path.join(tmp, 'ui'), { 'src/app/Page.tsx': 'export {}\n', 'package-lock.json': '{}\n' });
    fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ repos: { Api: '../api', Ui: '../ui' } }));
    fs.writeFileSync(path.join(reg, 'model', 'workspace.dsl'), `workspace "w" { model { s = softwareSystem "S" {
      api = container "API" { properties { "d.code" "src/Api/**" "d.repo" "Api" } }
      ui = container "UI" { properties { "d.code" "src/app/**, package-lock.json" "d.repo" "Ui" } }
    } } }`);
  } else {
    mk(path.join(tmp, 'code'), { 'src/Api/Q.cs': 'class Q {}\n', 'src/Api/appsettings.json': '{}\n', 'src/app/Page.tsx': 'export {}\n', 'package-lock.json': '{}\n' });
    fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ codebase: '../code' }));
    fs.writeFileSync(path.join(reg, 'model', 'workspace.dsl'), `workspace "w" { model { s = softwareSystem "S" {
      api = container "API" { properties { "d.code" "src/Api/**" } }
      ui = container "UI" { properties { "d.code" "src/app/**" } }
    } } }`);
  }
  const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  const res = (rule, uri, line, extra = {}) => ({ ruleId: rule, message: { text: rule }, locations: at(uri, line), ...extra });
  const env = {
    DESIGNC_GITLEAKS: fakeTool(bin, 'gitleaks', `require('fs').writeFileSync(${argAfter('--report-path')}, JSON.stringify(${JSON.stringify(sarifOf('gitleaks', [res('github-pat', repos ? 'src/Api/Q.cs' : 'src/Api/appsettings.json', 1)]))}))`),
    DESIGNC_OSV_SCANNER: fakeTool(bin, 'osv-scanner', `process.stdout.write(JSON.stringify(${JSON.stringify(sarifOf('osv-scanner', [res('GHSA-35jh-r3h4-6jhm', 'package-lock.json', 1, { level: 'warning' })]))}));process.exit(1)`),
    DESIGNC_SEMGREP: fakeTool(bin, 'semgrep', `require('fs').writeFileSync(${argAfter('--output')}, JSON.stringify(${JSON.stringify(sarifOf('Semgrep OSS', [res('js-eval', 'src/app/Page.tsx', 1, { ruleIndex: 0 })], [{ id: 'js-eval', defaultConfiguration: { level: 'error' } }]))}))`),
  };
  return { tmp, reg, env };
}
const withEnv = (env, fn) => { const old = {}; for (const k of Object.keys(env)) { old[k] = process.env[k]; process.env[k] = env[k]; } try { return fn(); } finally { for (const k of Object.keys(env)) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } };

test('security audit maps secrets, vulnerable dependencies and insecure code onto the elements', { skip: !unix && 'fake scanners are sh scripts' }, () => {
  const { tmp, reg, env } = setup();
  try {
    const r = withEnv(env, () => Audit.securityAudit({ registry: reg }));
    assert.deepStrictEqual(r.byCategory, { secret: 1, security: 1 });
    assert.deepStrictEqual(r.byElement, { 'S/API': { secret: 1 }, 'S/UI': { security: 1 } });
    assert.strictEqual(r.unmappedSecurity, 1); // the root package-lock.json is in no d.code area: counted, never guessed onto an element
    assert.deepStrictEqual(r.repos[0].skipped, []);
    const h = JSON.parse(fs.readFileSync(path.join(reg, 'health.json'), 'utf8'));
    assert.deepStrictEqual(h.elements['S/API'].findings.byCategory, { secret: 1 });
    assert.strictEqual(h.elements['S/API'].findings.byLevel.error, 1);
    assert.strictEqual(h.elements['S/UI'].findings.byLevel.error, 1); // semgrep's rule default carried onto the result
    assert.strictEqual(h.elements.S.findings.total, 2);
    assert.ok(fs.existsSync(path.join(reg, '.designc', 'audit', 'security.sarif')));
    assert.strictEqual(fs.readFileSync(path.join(reg, '.designc', 'audit', '.gitignore'), 'utf8'), '*\n');
    // the code repo is never written to
    assert.strictEqual(spawnSync('git', ['status', '--porcelain'], { cwd: path.join(tmp, 'code'), encoding: 'utf8' }).stdout, '');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('split repos: findings land on the element of the repo they came from', { skip: !unix && 'fake scanners are sh scripts' }, () => {
  const { tmp, reg, env } = setup({ repos: true });
  try {
    const r = withEnv(env, () => Audit.securityAudit({ registry: reg }));
    // both repos get the same canned results: Api's copy of src/app/Page.tsx and Ui's copy of src/Api/Q.cs fall outside their element
    assert.deepStrictEqual(r.byElement, { 'S/API': { secret: 1 }, 'S/UI': { 'vulnerable-dependency': 1, security: 1 } });
    assert.deepStrictEqual(r.repos.map(x => [x.key, !!x.commit]), [['Api', true], ['Ui', true]]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a missing scanner is skipped with the reason; the others still run', { skip: !unix && 'fake scanners are sh scripts' }, () => {
  const { tmp, reg, env } = setup();
  try {
    const r = withEnv({ ...env, DESIGNC_GITLEAKS: path.join(tmp, 'no-such-gitleaks') }, () => Audit.securityAudit({ registry: reg }));
    assert.deepStrictEqual(r.byCategory, { security: 1 });
    assert.strictEqual(r.repos[0].skipped[0].tool, 'gitleaks');
    assert.match(r.repos[0].skipped[0].reason, /not found/);
    assert.match(Summary.text(r), /gitleaks skipped: .*not found/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a codebase that is not a git repo is named, not fatal', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-sec-'));
  try {
    const reg = path.join(tmp, 'registry'); fs.mkdirSync(path.join(reg, 'model'), { recursive: true }); fs.mkdirSync(path.join(tmp, 'code'));
    fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ codebase: '../code' }));
    fs.writeFileSync(path.join(reg, 'model', 'workspace.dsl'), 'workspace "w" { model { s = softwareSystem "S" } }');
    const r = Audit.securityAudit({ registry: reg });
    assert.match(r.repos[0].error, /not a git repository/);
    assert.match(Summary.text(r), /nothing found.*not a git repository/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- the local semgrep pack, when semgrep is installed
const hasSemgrep = spawnSync(Security.exe('semgrep'), ['--version', '--disable-version-check'], { encoding: 'utf8', env: { ...process.env, SEMGREP_ENABLE_VERSION_CHECK: '0', SEMGREP_SEND_METRICS: 'off' } }).status === 0;
test('local semgrep pack: flags the unsafe lines and leaves the safe ones', { skip: !hasSemgrep && 'semgrep is not on PATH' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-sg-'));
  try {
    fs.writeFileSync(path.join(tmp, 'Q.cs'), [
      'class Q { void A(string id, SqlConnection c) {',
      '  var bad = new SqlCommand("SELECT * FROM B WHERE Id = " + id, c);',
      '  var good = new SqlCommand("SELECT * FROM B WHERE Id = @id", c);',
      '  var f = new System.Runtime.Serialization.Formatters.Binary.BinaryFormatter();',
      '  var h = MD5.Create();',
      '} }'].join('\n'));
    // old .NET Framework and modern C#: one line each, bad lines first then good lines (a bad line is named in `bad` below)
    const csLines = [
      ['ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Ssl3;', 'csharp-old-tls-protocol'],
      ['ServicePointManager.SecurityProtocol = System.Net.SecurityProtocolType.Tls11;', 'csharp-old-tls-protocol'],
      ['var p = SslProtocols.Tls | SslProtocols.Tls12;', 'csharp-old-tls-protocol'],
      ['var p = SslProtocols.Ssl2;', 'csharp-old-tls-protocol'],
      ['var p = SslProtocols.Tls12 | SslProtocols.Tls13 | SslProtocols.None; var q = SecurityProtocolType.SystemDefault | SecurityProtocolType.Tls12;'],
      ['var e = DES.Create();', 'csharp-weak-encryption'],
      ['var e = new TripleDESCryptoServiceProvider();', 'csharp-weak-encryption'],
      ['var e = RC2.Create();', 'csharp-weak-encryption'],
      ['var e = new TripleDESCng();', 'csharp-weak-encryption'],
      ['aes.Mode = CipherMode.ECB;', 'csharp-weak-encryption'],
      ['var e = Aes.Create(); aes.Mode = CipherMode.CBC;'],
      ['var s = new XmlReaderSettings { DtdProcessing = DtdProcessing.Parse };', 'csharp-xml-external-entities'],
      ['s.ProhibitDtd = false;', 'csharp-xml-external-entities'],
      ['doc.XmlResolver = new XmlUrlResolver();', 'csharp-xml-external-entities'],
      ['var s = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null }; var d = new XmlDocument(); s.ProhibitDtd = true; s.DtdProcessing = DtdProcessing.Ignore; doc.XmlResolver = null;'],
      ['Process.Start("a " + u);', 'csharp-process-start-from-string'],
      ['Process.Start($"a {u}");', 'csharp-process-start-from-string'],
      ['Process.Start(string.Format("a {0}", u));', 'csharp-process-start-from-string'],
      ['Process.Start("tool.exe", "-x " + u);', 'csharp-process-start-from-string'],
      ['var i = new ProcessStartInfo("cmd", $"/c {u}");', 'csharp-process-start-from-string'],
      ['psi.FileName = u + ".exe";', 'csharp-process-start-from-string'],
      ['psi.Arguments = $"/c {u}";', 'csharp-process-start-from-string'],
      ['var i = new ProcessStartInfo { FileName = "tool", Arguments = "-x " + u };', 'csharp-process-start-from-string'],
      ['var i = new ProcessStartInfo(); i.Arguments = "/c " + u;', 'csharp-process-start-from-string'],
      ['proc.StartInfo.Arguments = "/c " + u;', 'csharp-process-start-from-string'],
      ['var pr = new Process { StartInfo = { FileName = "x", Arguments = $"-{u}" } };', 'csharp-process-start-from-string'],
      ['System.Diagnostics.Process.Start("cmd", "/c " + u);', 'csharp-process-start-from-string'],
      ['var x = new XmlReaderSettings { XmlResolver = new System.Xml.XmlUrlResolver() };', 'csharp-xml-external-entities'],
      ['dialog.FileName = u + ".xlsx"; att.FileName = $"r-{u}.pdf"; cmd.Arguments = "a" + u; var o = new FileDto { FileName = u + ".csv" };'], // not a process
      ['// doc.XmlResolver = new XmlUrlResolver(); s.ProhibitDtd = false;'],
      ['Process.Start("notepad.exe"); Process.Start("a" + "b" + "c"); psi.Arguments = "-v " + "-q"; psi.FileName = "tool.exe"; var i = new ProcessStartInfo("tool", "-x"); var j = new ProcessStartInfo { FileName = "tool", Arguments = "-x" };'],
    ];
    fs.writeFileSync(path.join(tmp, 'R.cs'), ['class R { void A(string u, ProcessStartInfo psi) {', ...csLines.map(l => l[0]), '} }'].join('\n'));
    const csExpected = csLines.map((l, i) => l[1] && `R.cs:${i + 2}:${l[1]}`).filter(Boolean);
    fs.writeFileSync(path.join(tmp, 'p.tsx'), [
      'import { exec } from "child_process";',
      'export const P = ({ html, id }: any) => { exec(`git log ${id}`); exec("ls");',
      '  document.body.innerHTML = html; document.body.innerHTML = "<p>x</p>";',
      '  return <div dangerouslySetInnerHTML={{ __html: html }} />; };'].join('\n'));
    // through the same call the audit makes (local pack, metrics and version check off)
    const r = Security.scanWith('semgrep', tmp, path.join(tmp, '.out'));
    assert.ok(r.runs, r.skipped);
    const hits = r.runs.flatMap(run => run.results).map(x => `${path.basename(x.locations[0].physicalLocation.artifactLocation.uri)}:${x.locations[0].physicalLocation.region.startLine}:${x.ruleId.split('.').pop()}`).sort();
    assert.deepStrictEqual(hits, [
      'Q.cs:2:csharp-sql-built-from-strings', 'Q.cs:4:csharp-insecure-deserialization', 'Q.cs:5:csharp-weak-hash',
      'p.tsx:2:node-shell-command-from-input', 'p.tsx:3:dom-inner-html-assignment', 'p.tsx:4:react-dangerously-set-inner-html',
      ...csExpected,
    ].sort());
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
