const { test } = require('node:test');
const assert = require('node:assert/strict');
const Dispatch = require('../renderer/dispatch.js');

const vars = { handover: 'handovers/20261014-99e5021f', repo: '../codebase', registry: '/home/me/reg', base: 'main' };

test('command: fills every placeholder, each value shell-quoted', () => {
  const r = Dispatch.command('factory run --handover {handover} --repo {repo} --registry {registry} --base {base}', vars, 'linux');
  assert.equal(r, "factory run --handover 'handovers/20261014-99e5021f' --repo '../codebase' --registry '/home/me/reg' --base 'main'");
});

const rec = { script: '/app/scripts/parity-record.js', registry: "/home/o'neil/reg", scenario: 'all' };

test('parityRecord: the legacy and new app lines, quoted for the shell', () => {
  assert.equal(Dispatch.parityRecord({ ...rec, side: 'legacy' }, 'linux'), "node '/app/scripts/parity-record.js' --registry '/home/o'\\''neil/reg' --scenario 'all' --side 'legacy'");
  assert.equal(Dispatch.parityRecord({ ...rec, side: 'next' }, 'win32'), "node '/app/scripts/parity-record.js' --registry '/home/o''neil/reg' --scenario 'all' --side 'next'");
});

test('parityRecord: a commit makes it evidence, which needs the new app and an item', () => {
  assert.match(Dispatch.parityRecord({ ...rec, side: 'next', item: 'W-1', commit: 'abc' }, 'linux'), /--ledger --item 'W-1' --commit 'abc'$/);
  assert.ok(Dispatch.parityRecord({ ...rec, side: 'next', commit: 'abc' }, 'linux').error);
  assert.ok(Dispatch.parityRecord({ ...rec, side: 'legacy', item: 'W-1', commit: 'abc' }, 'linux').error);
  assert.doesNotMatch(Dispatch.parityRecord({ ...rec, side: 'next' }, 'linux'), /--ledger/);
});

test('parityRecord: never relaxes the read-only default, and a value cannot add a line', () => {
  const line = Dispatch.parityRecord({ ...rec, side: 'next', baseUrl: 'https://x --allow-writes' }, 'linux');
  assert.match(line, /--base-url 'https:\/\/x --allow-writes'/, 'stays one quoted value');
  assert.doesNotMatch(Dispatch.parityRecord({ ...rec, side: 'next', item: 'W', commit: 'c' }, 'linux'), /--allow/);
  assert.ok(Dispatch.parityRecord({ ...rec, side: 'next', scenario: 'a\nrm x' }, 'linux').error);
  assert.ok(Dispatch.parityRecord({ ...rec, side: 'other' }, 'linux').error);
  assert.ok(Dispatch.parityRecord({ ...rec, script: null, side: 'next' }, 'linux').error);
});

test('parityImport: writes drafts from the folder named', () => {
  assert.equal(Dispatch.parityImport({ script: '/app/scripts/parity-import.js', registry: '/reg', from: '/legacy tests' }, 'linux'), "node '/app/scripts/parity-import.js' --from '/legacy tests' --registry '/reg' --write");
});

test('command: a value cannot break out of its quotes', () => {
  const v = { ...vars, registry: "/tmp/it's; rm -rf ~" };
  assert.equal(Dispatch.command('x {registry}', v, 'linux'), "x '/tmp/it'\\''s; rm -rf ~'");
  assert.equal(Dispatch.command('x {registry}', v, 'darwin'), "x '/tmp/it'\\''s; rm -rf ~'");
});

test('command: PowerShell quoting on Windows', () => {
  const v = { ...vars, registry: "C:\\Users\\o'neil\\reg" };
  assert.equal(Dispatch.command('x {registry} {base}', v, 'win32'), "x 'C:\\Users\\o''neil\\reg' 'main'");
});

test('command: the same placeholder may appear twice; text around it is kept as written', () => {
  assert.equal(Dispatch.command('cd {repo} && build {repo}', vars, 'linux'), "cd '../codebase' && build '../codebase'");
});

test('command: an unknown placeholder is an error that names it', () => {
  const r = Dispatch.command('run {handover} {model}', vars, 'linux');
  assert.match(r.error, /\{model\}/);
  assert.match(r.error, /\{handover\}, \{repo\}, \{registry\}, \{base\}/);
});

test('command: {repo} with no repository is an error saying where to set one', () => {
  const r = Dispatch.command('run {repo}', { ...vars, repo: null }, 'linux');
  assert.match(r.error, /codebase/);
  assert.equal(Dispatch.command('run {handover}', { ...vars, repo: null }, 'linux'), "run 'handovers/20261014-99e5021f'", 'unused, it does not matter');
});

test('command: a missing or blank template is an error', () => {
  for (const t of [undefined, null, '', '   ', 42]) assert.ok(Dispatch.command(t, vars, 'linux').error, String(t));
});

test('command: a newline or control character in the template or a value is refused, so a line never runs as more than one command', () => {
  assert.match(Dispatch.command('echo a\nrm x', vars, 'linux').error, /one line/);
  assert.match(Dispatch.command('echo a\rrm x', vars, 'linux').error, /one line/);
  for (const c of ['\t', '\x1b', '\x00', '\x7f', '\x03', '\u0085', '\u2028']) {
    assert.ok(Dispatch.command(`echo a${c}b`, vars, 'linux').error, JSON.stringify(c));
    assert.match(Dispatch.command('run {base}', { ...vars, base: `main${c}x` }, 'win32').error, /control character/, JSON.stringify(c));
  }
  assert.match(Dispatch.command('run {base}', { ...vars, base: 'main\nrm x' }, 'linux').error, /newline or control character/);
});

test('runnable: only one non-empty line without control characters may be typed and run', () => {
  assert.deepEqual(Dispatch.runnable("my-build --handover '/h'"), { line: "my-build --handover '/h'" });
  for (const bad of ['a\nb', 'a\r', 'a\x1b[2Jb', 'a\tb', 'a\x00', '\u2029', '', '   ', null, undefined, 5]) assert.ok(Dispatch.runnable(bad).error, JSON.stringify(bad));
});

test('command: a line the existing quoting built stays exactly as it was (quotes in values, PowerShell)', () => {
  assert.equal(Dispatch.command('go {base}', { ...vars, base: "it's" }, 'linux'), "go 'it'\\''s'");
  assert.equal(Dispatch.command('go {base}', { ...vars, base: "it's" }, 'win32'), "go 'it''s'");
});

test('settings: no dispatch means no button; a malformed one is a problem, not an exception', () => {
  assert.equal(Dispatch.settings(undefined), null);
  assert.ok(Dispatch.settings({ label: 'x' }).error);
  assert.ok(Dispatch.settings('go').error);
  assert.ok(Dispatch.settings([]).error);
});

test('settings: the single {label?, command} form is one target', () => {
  assert.deepEqual(Dispatch.settings({ command: 'go {handover}' }),
    { label: 'Dispatch', targets: [{ key: 'default', label: 'Dispatch', command: 'go {handover}', resume: null, stop: null, pause: null }] });
  assert.deepEqual(Dispatch.settings({ label: 'Build with S', command: 'go' }),
    { label: 'Build with S', targets: [{ key: 'default', label: 'Build with S', command: 'go', resume: null, stop: null, pause: null }] });
});

test('settings: a map of named targets, in file order; a label defaults to the key', () => {
  const s = Dispatch.settings({ pipeline: { label: 'Build with my pipeline', command: 'a {handover}' }, headless: { command: 'b {repo}' } });
  assert.deepEqual(s.targets, [
    { key: 'pipeline', label: 'Build with my pipeline', command: 'a {handover}', resume: null, stop: null, pause: null },
    { key: 'headless', label: 'headless', command: 'b {repo}', resume: null, stop: null, pause: null },
  ]);
  assert.equal(s.label, 'Dispatch', 'several targets: the button is generic and asks which');
});

test('settings: a map with one target uses that target\'s label on the button', () => {
  assert.equal(Dispatch.settings({ only: { label: 'Build it', command: 'go' } }).label, 'Build it');
});

test('settings: an entry with enabled false is left out; none left means no button', () => {
  const s = Dispatch.settings({ a: { command: 'go' }, b: { command: 'x', enabled: false }, draft: { enabled: false } });
  assert.deepEqual(s.targets.map(t => t.key), ['a']);
  assert.equal(Dispatch.settings({ b: { command: 'x', enabled: false } }), null);
});

test('settings: an empty map or a target without a command is a problem naming it', () => {
  assert.match(Dispatch.settings({}).error, /no targets/);
  assert.match(Dispatch.settings({ good: { command: 'go' }, bad: { label: 'x' } }).error, /dispatch\.bad/);
  assert.match(Dispatch.settings({ bad: 'go' }).error, /dispatch\.bad/);
});

test('settings: a target may carry a resume command; one without has none', () => {
  const s = Dispatch.settings({ s2: { command: 'b {handover}', resume: 'b {handover} --run-id {run}' }, other: { command: 'o' } });
  assert.deepEqual(s.targets.map(t => [t.key, t.resume]), [['s2', 'b {handover} --run-id {run}'], ['other', null]]);
  assert.equal(Dispatch.settings({ command: 'b', resume: 'r {run}' }).targets[0].resume, 'r {run}');
  assert.match(Dispatch.settings({ s2: { command: 'b', resume: '  ' } }).error, /dispatch\.s2\.resume/);
  assert.match(Dispatch.settings({ command: 'b', resume: 3 }).error, /dispatch\.resume/);
});

test('command: {run} is filled when given and missing otherwise', () => {
  assert.equal(Dispatch.command('b --run-id {run}', { ...vars, run: '20261016-114233' }, 'linux'), "b --run-id '20261016-114233'");
  assert.equal(Dispatch.command('b --run-id {run}', vars, 'linux').error, 'There is no value for {run}.');
});

test('parityCodegen: records the legacy walk, then drafts the scenario linked to a test scenario, one line', () => {
  const a = { script: '/app/scripts/parity-import.js', registry: '/reg', url: 'https://legacy.test/tags', id: 'walk-T-ts-01', link: 'T-ts-01' };
  assert.equal(Dispatch.parityCodegen(a, 'linux'),
    "npx playwright codegen --target javascript -o '/reg/.designc/codegen/walk-T-ts-01/recording.spec.js' 'https://legacy.test/tags' && node '/app/scripts/parity-import.js' --from '/reg/.designc/codegen/walk-T-ts-01' --registry '/reg' --write --id 'walk-T-ts-01' --link 'T-ts-01'");
  assert.ok(Dispatch.parityCodegen({ ...a, url: '' }, 'linux').error);
  assert.ok(!/allow-writes/.test(Dispatch.parityCodegen(a, 'linux')));
});

// S8: the README's own dispatch example (named targets) is parsed and filled, so the docs cannot drift from what the app accepts.
const readmeDispatch = () => {
  const text = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'README.md'), 'utf8');
  const block = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map(m => m[1]).find(b => /"dispatch"\s*:\s*\{\s*\n\s*"pipeline"/.test(b));
  assert.ok(block, 'README.md shows a named-targets dispatch example');
  return JSON.parse(`{${block}}`).dispatch;
};

test('README dispatch example: a fix target that opens Claude Code on the handover, one line, nothing left unfilled', () => {
  const s = Dispatch.settings(readmeDispatch());
  assert.equal(s.error, undefined);
  const fix = s.targets.find(t => t.key === 'fix');
  assert.ok(fix, 'a target named fix');
  assert.equal(fix.label, 'Fix with Claude Code');
  for (const platform of ['linux', 'win32']) {
    const line = Dispatch.command(fix.command, { ...vars, repo: "../o'neil repo" }, platform);
    assert.equal(typeof line, 'string', line.error);
    assert.doesNotMatch(line, /[\r\n]/);
    assert.doesNotMatch(line, /\{[a-z]+\}/);
    assert.match(line, /^cd '\.\.\/o/);
    assert.match(line, /claude --add-dir 'handovers\/20261014-99e5021f' "Read BUILD\.md/);
    assert.ok(line.includes(platform === 'win32' ? "o''neil" : "o'\\''neil"));
  }
});

test('same: dispatch sections compare by content, not key order, and absent equals null', () => {
  assert.equal(Dispatch.same({ command: 'a', label: 'b' }, { label: 'b', command: 'a' }), true);
  assert.equal(Dispatch.same({ command: 'a' }, { command: 'a2' }), false);
  assert.equal(Dispatch.same(undefined, null), true);
  assert.equal(Dispatch.same({ command: 'a' }, null), false);
});
