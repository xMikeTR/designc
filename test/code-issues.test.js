'use strict';
// Code issues (renderer/code-issues.js, pure) and the files the audit writes for it. Fixtures are invented; scanners are fakes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const CI = require('../renderer/code-issues.js');
const Security = require('../audit/security.js');
const Audit = require('../audit/audit.js');

const at = (uri, line) => [{ physicalLocation: { artifactLocation: { uri }, ...(line ? { region: { startLine: line } } : {}) } }];
const run = (results, rules = []) => ({ tool: { driver: { name: 'x', rules } }, results });
const FAKE_SECRET = ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join(''); // built in pieces: not a literal secret in the repo

test('severity: a CVSS score wins over the level; named and level fallbacks', () => {
  assert.strictEqual(CI.severityOf({ level: 'warning' }, { properties: { 'security-severity': '9.8' } }), 'critical');
  assert.strictEqual(CI.severityOf({}, { properties: { 'security-severity': '7.5' } }), 'high');
  assert.strictEqual(CI.severityOf({}, { properties: { 'security-severity': '5.0' } }), 'medium');
  assert.strictEqual(CI.severityOf({}, { properties: { 'security-severity': '2.0' } }), 'low');
  assert.strictEqual(CI.severityOf({}, { properties: { tags: ['security', 'HIGH'] } }), 'high');
  assert.strictEqual(CI.severityOf({ level: 'error' }, null), 'high');
  assert.strictEqual(CI.severityOf({ level: 'note' }, null), 'low');
});

test('osv findings keep their real severity through the audit namespace step (not all "warning")', () => {
  const runs = [run([{ ruleId: 'GHSA-aaaa-bbbb-cccc', ruleIndex: 0, message: { text: 'x' }, locations: at('package-lock.json') }], [{ id: 'GHSA-aaaa-bbbb-cccc', properties: { 'security-severity': '8.1' } }])];
  Security.namespace(runs, 'osv');
  assert.strictEqual(runs[0].results[0].level, 'error');
  assert.strictEqual(CI.normalise(runs)[0].severity, 'high');
});

test('rule ids: the install path semgrep puts in front is removed; real dotted ids survive', () => {
  assert.strictEqual(CI.bareRule('semgrep/home.someone.app.audit.semgrep.csharp-weak-hash'), 'csharp-weak-hash');
  assert.strictEqual(CI.bareRule('semgrep/opt.x.app.asar.unpacked.audit.semgrep.js-eval'), 'js-eval');
  assert.strictEqual(CI.bareRule('semgrep/tmp.rules.js-eval', ['js-eval']), 'js-eval');
  assert.strictEqual(CI.bareRule('semgrep/csharp.lang.security.x.y'), 'csharp.lang.security.x.y');
  assert.strictEqual(CI.bareRule('osv/GHSA-1'), 'GHSA-1');
  assert.ok(Security.knownRuleIds().includes('csharp-weak-hash'));
});

test('the same finding reported twice on one line is one row; different lines stay', () => {
  const r = (line, text) => ({ ruleId: 'semgrep/a.audit.semgrep.csharp-insecure-deserialization', message: { text }, locations: at('src/Q.cs', line) });
  const list = CI.normalise([run([r(4, 'one'), r(4, 'one, again'), r(9, 'one')])]);
  assert.deepStrictEqual(list.map(i => [i.rule, i.file, i.line]), [['csharp-insecure-deserialization', 'src/Q.cs', 4], ['csharp-insecure-deserialization', 'src/Q.cs', 9]]);
});

test('no line stays no line; file is kept', () => {
  const [i] = CI.normalise([run([{ ruleId: 'osv/GHSA-1', message: { text: 'pkg 1.0 is vulnerable' }, locations: at('package-lock.json') }])]);
  assert.strictEqual(i.line, null);
  assert.strictEqual(i.file, 'package-lock.json');
});

test('paths: only repo-relative files; absolute, parent, scheme and NUL are hidden, the issue is still listed', () => {
  for (const bad of ['/etc/passwd', 'C:\\Windows\\x.cs', '\\\\host\\share\\x', '../x.cs', 'a/../../x.cs', 'file:///etc/passwd', 'a\0b']) assert.strictEqual(CI.safeFile(bad), null, bad);
  assert.strictEqual(CI.safeFile('./src\\Q.cs'), 'src/Q.cs');
  const [i] = CI.normalise([run([{ ruleId: 'semgrep/js-eval', message: { text: 'eval' }, locations: at('../../outside.js', 3) }])]);
  assert.strictEqual(i.file, null); assert.strictEqual(i.hiddenPath, true);
});

test('secrets: no value in the list or in the scrubbed SARIF', () => {
  const runs = [run([{ ruleId: 'gitleaks/aws-access-token', message: { text: `found ${FAKE_SECRET}` }, partialFingerprints: { x: FAKE_SECRET }, properties: { match: FAKE_SECRET },
    locations: [{ physicalLocation: { artifactLocation: { uri: 'src/a.cs' }, region: { startLine: 2, snippet: { text: FAKE_SECRET } } } }] }])];
  CI.scrubSecrets(runs);
  const issues = CI.normalise(runs);
  assert.ok(!JSON.stringify(runs).includes(FAKE_SECRET));
  assert.ok(!JSON.stringify(issues).includes(FAKE_SECRET));
  assert.strictEqual(issues[0].severity, 'critical');
  assert.strictEqual(issues[0].line, 2);
  // even without the scrub, the list never copies a secret finding's text
  assert.ok(!JSON.stringify(CI.normalise([run([{ ruleId: 'gitleaks/x', message: { text: FAKE_SECRET }, locations: at('a', 1) }])])).includes(FAKE_SECRET));
});

test('scanner states: ran, missing (named, with what it catches and an install command per OS), failed', () => {
  const repos = [{ commit: 'abc', skipped: [{ tool: 'gitleaks', reason: 'gitleaks not found (install gitleaks, or set DESIGNC_GITLEAKS)' }, { tool: 'osv', reason: 'osv-scanner could not reach its vulnerability database (api.osv.dev)' }] }];
  assert.deepStrictEqual(CI.scannerStates(repos).map(s => [s.tool, s.state]), [['gitleaks', 'missing'], ['osv', 'failed'], ['semgrep', 'ran']]);
  assert.deepStrictEqual(CI.scannerStates([{ error: 'x is not a git repository with a commit' }]).map(s => s.state), ['failed', 'failed', 'failed']);
  for (const t of CI.TOOLS) { assert.ok(CI.WOULD[t]); for (const os of ['win32', 'darwin', 'linux']) assert.ok(CI.installFor(t, os), `${t} ${os}`); }
  assert.match(CI.installFor('semgrep', 'darwin'), /brew install semgrep/);
});

test('view state: scan off, not scanned yet, scanning, failed, and scanned never read as safe', () => {
  const ran = n => CI.TOOLS.map((tool, i) => ({ tool, name: tool, state: i < n ? 'ran' : 'missing' }));
  assert.strictEqual(CI.viewState(null, { onExtract: false }).state, 'off');
  assert.match(CI.viewState(null, { onExtract: false }).headline, /not a result/);
  assert.strictEqual(CI.viewState(null, {}).state, 'unscanned');
  assert.match(CI.viewState(null, {}).headline, /Not scanned yet/);
  assert.strictEqual(CI.viewState(null, { scanning: true }).state, 'scanning');
  const f = CI.viewState(null, { failure: 'this folder is not trusted yet' });
  assert.strictEqual(f.state, 'failed'); assert.match(f.headline, /not trusted/);
  const none = CI.viewState({ issues: [], scanners: ran(0), errors: [] }, {});
  assert.strictEqual(none.state, 'failed'); assert.doesNotMatch(none.headline, /nothing found/);
  const part = CI.viewState({ issues: [], scanners: ran(2) }, {});
  assert.strictEqual(part.state, 'done'); assert.match(part.headline, /2 of 3 scanners ran, nothing found/); assert.match(part.headline, /did not run/);
  assert.match(CI.viewState({ issues: [], scanners: ran(3) }, {}).headline, /3 of 3 scanners ran, nothing found/);
  assert.match(CI.viewState({ issues: [{}, {}], scanners: ran(3) }, {}).headline, /2 issues found by 3 of 3/);
  assert.strictEqual(CI.viewState({ issues: [], scanners: ran(3) }, { onExtract: false }).state, 'off'); // the setting wins over an old file
});

// ---------------------------------------------------------------- the audit end to end, with fake scanners
const unix = process.platform !== 'win32';
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...a], { cwd, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); };
const fake = (dir, name, js) => { const f = path.join(dir, name); fs.writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" -e ${JSON.stringify(js)} -- "$@"\n`); fs.chmodSync(f, 0o755); return f; };
const after = flag => `process.argv[process.argv.indexOf(${JSON.stringify(flag)})+1]`;
const sarif = (name, results, rules = []) => JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name, rules } }, results }] });
const res = (rule, uri, line, extra = {}) => ({ ruleId: rule, message: { text: `${rule} message` }, locations: at(uri, line), ...extra });

test('audit writes issues.json: real osv severity, deduped line, bare rule, redacted secret, missing scanner named', { skip: !unix && 'fake scanners are sh scripts' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-'));
  try {
    const reg = path.join(tmp, 'registry'), code = path.join(tmp, 'code'), bin = path.join(tmp, 'bin');
    fs.mkdirSync(path.join(reg, 'model'), { recursive: true }); fs.mkdirSync(path.join(code, 'src'), { recursive: true }); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(code, 'src', 'Q.cs'), 'class Q {}\n'); fs.writeFileSync(path.join(code, 'package-lock.json'), '{}\n');
    git(code, 'init', '-q', '-b', 'main'); git(code, 'add', '-A'); git(code, 'commit', '-qm', 'x');
    fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ codebase: '../code' }));
    fs.writeFileSync(path.join(reg, 'model', 'workspace.dsl'), 'workspace "w" { model { s = softwareSystem "S" } }');
    const env = {
      DESIGNC_GITLEAKS: fake(bin, 'gitleaks', `require('fs').writeFileSync(${after('--report-path')}, ${JSON.stringify(sarif('gitleaks', [res('aws-access-token', 'src/Q.cs', 1, { message: { text: 'leak ' + FAKE_SECRET } })]))})`),
      DESIGNC_OSV_SCANNER: fake(bin, 'osv-scanner', `process.stdout.write(${JSON.stringify(sarif('osv-scanner', [res('GHSA-aaaa-bbbb-cccc', 'package-lock.json', 0, { ruleIndex: 0, locations: at('package-lock.json') })], [{ id: 'GHSA-aaaa-bbbb-cccc', properties: { 'security-severity': '8.8' } }]))});process.exit(1)`),
      DESIGNC_SEMGREP: path.join(tmp, 'no-semgrep'),
    };
    const old = {}; for (const k of Object.keys(env)) { old[k] = process.env[k]; process.env[k] = env[k]; }
    try { Audit.securityAudit({ registry: reg }); } finally { for (const k of Object.keys(env)) old[k] === undefined ? delete process.env[k] : (process.env[k] = old[k]); }
    const dir = path.join(reg, '.designc', 'audit');
    const doc = JSON.parse(fs.readFileSync(path.join(dir, 'issues.json'), 'utf8'));
    assert.deepStrictEqual(doc.scanners.map(s => [s.tool, s.state]), [['gitleaks', 'ran'], ['osv', 'ran'], ['semgrep', 'missing']]);
    assert.deepStrictEqual(doc.issues.map(i => [i.tool, i.severity, i.rule, i.line]), [['gitleaks', 'critical', 'aws-access-token', 1], ['osv', 'high', 'GHSA-aaaa-bbbb-cccc', null]]);
    for (const f of ['issues.json', 'security.sarif']) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes(FAKE_SECRET), `${f} holds no secret`);
    assert.ok(!fs.readFileSync(path.join(reg, 'health.json'), 'utf8').includes(FAKE_SECRET));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('semgrep is run with metrics off, no version check and the local rule pack only; gitleaks runs redacted', { skip: !unix && 'fake scanners are sh scripts' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-'));
  try {
    const log = path.join(tmp, 'args.json'), bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
    const spy = (name, out) => fake(bin, name, `const fs=require('fs');fs.writeFileSync(${JSON.stringify(log + '.' + name)}, JSON.stringify({argv:process.argv.slice(1),env:process.env.SEMGREP_SEND_METRICS}));${out}`);
    const env = { DESIGNC_SEMGREP: spy('semgrep', ''), DESIGNC_GITLEAKS: spy('gitleaks', '') };
    Security.scanWith('semgrep', tmp, path.join(tmp, 'o'), { env: { ...process.env, ...env } });
    Security.scanWith('gitleaks', tmp, path.join(tmp, 'o'), { env: { ...process.env, ...env } });
    const sg = JSON.parse(fs.readFileSync(log + '.semgrep', 'utf8')), gl = JSON.parse(fs.readFileSync(log + '.gitleaks', 'utf8'));
    assert.strictEqual(sg.argv[sg.argv.indexOf('--config') + 1], Security.LOCAL_RULES);
    assert.strictEqual(sg.argv[sg.argv.indexOf('--metrics') + 1], 'off');
    assert.ok(sg.argv.includes('--disable-version-check')); assert.strictEqual(sg.env, 'off');
    assert.ok(gl.argv.includes('--redact'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a legacy codebase with no design model is still scanned; two packages with one advisory both stay; osv does not resolve online', { skip: !unix && 'fake scanners are sh scripts' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-'));
  try {
    const reg = path.join(tmp, 'registry'), code = path.join(tmp, 'code'), bin = path.join(tmp, 'bin'), log = path.join(tmp, 'osv-args.json');
    for (const d of [reg, code, bin]) fs.mkdirSync(d);
    fs.writeFileSync(path.join(code, 'packages.config'), '<packages/>\n');
    git(code, 'init', '-q', '-b', 'main'); git(code, 'add', '-A'); git(code, 'commit', '-qm', 'x');
    fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ codebase: '../code' }));
    const hit = pkg => ({ ruleId: 'CVE-0000-0001', ruleIndex: 0, message: { text: `Package '${pkg}' is vulnerable` }, locations: at('packages.config') });
    const env = {
      DESIGNC_GITLEAKS: path.join(tmp, 'no-gitleaks'), DESIGNC_SEMGREP: path.join(tmp, 'no-semgrep'),
      DESIGNC_OSV_SCANNER: fake(bin, 'osv-scanner', `require('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv));process.stdout.write(${JSON.stringify(sarif('osv-scanner', [hit('A@1'), hit('B@1')], [{ id: 'CVE-0000-0001', properties: { 'security-severity': '9.8' } }]))});process.exit(1)`),
    };
    const old = {}; for (const k of Object.keys(env)) { old[k] = process.env[k]; process.env[k] = env[k]; }
    try { Audit.securityAudit({ registry: reg }); } finally { for (const k of Object.keys(env)) old[k] === undefined ? delete process.env[k] : (process.env[k] = old[k]); }
    const doc = JSON.parse(fs.readFileSync(path.join(reg, '.designc', 'audit', 'issues.json'), 'utf8'));
    assert.deepStrictEqual(doc.issues.map(i => [i.severity, i.message]), [['critical', "Package 'A@1' is vulnerable"], ['critical', "Package 'B@1' is vulnerable"]]);
    assert.ok(JSON.parse(fs.readFileSync(log, 'utf8')).includes('--no-resolve'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
