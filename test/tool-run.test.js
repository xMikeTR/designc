// Buttons that used to type a command into the Terminal now run it: tool-run.js builds fixed argument arrays, runCommand runs them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ToolRun = require('../tool-run.js');

const ctx = { root: '/r/my reg', factory: null, repo: '/r/app', scripts: { record: '/app/scripts/parity-record.js', import: '/app/scripts/parity-import.js', codegen: '/pw/cli.js', install: '/pw/cli.js' }, nodeExe: 'node', nodeEnv: null };
const b = (kind, p, c = ctx) => ToolRun.build(kind, p, c, false);

test('preview: a fixed argument array, no shell text, and the exact command to show', () => {
  const r = b('preview', { screen: 'bordereaux' });
  assert.deepEqual(r.steps, [{ exe: 'factory-s2', args: ['preview', '--registry', '/r/my reg', '--screen', 'bordereaux', '--repo', '/r/app'] }]);
  assert.deepEqual(b('preview', { screen: 'a' }, { ...ctx, designc: '/d/app' }).steps[0].args.slice(-2), ['--designc', '/d/app']);
  assert.equal(r.display, "factory-s2 preview --registry '/r/my reg' --screen bordereaux --repo /r/app");
});
test('preview: the program is the one in designc.json factory, never from the renderer', () => {
  assert.equal(b('preview', { screen: 'a', exe: '/evil' }, { ...ctx, factory: '/opt/f/factory-s2' }).steps[0].exe, '/opt/f/factory-s2');
  assert.equal(b('preview', { screen: 'a' }, { ...ctx, factory: { command: '/opt/g' } }).steps[0].exe, '/opt/g');
});
test('preview: a bad screen, a missing codebase and an unknown kind are errors', () => {
  for (const s of ['A b', 'a;rm', '', '../x', 'a\nb', undefined, 5]) assert.ok(b('preview', { screen: s }).error, String(s));
  assert.match(b('preview', { screen: 'a' }, { ...ctx, repo: null }).error, /codebase/);
  assert.ok(b('nope', {}).error);
});
test('parity-record: flags are fixed; a value cannot add a flag; never --allow-writes', () => {
  const r = b('parity-record', { side: 'next', scenario: 'all' });
  assert.deepEqual(r.steps[0].args, ['/app/scripts/parity-record.js', '--registry', '/r/my reg', '--scenario', 'all', '--side', 'next']);
  assert.doesNotMatch(r.display, /allow/);
  const ev = b('parity-record', { side: 'next', scenario: 'all', item: 'W-1', commit: 'abc1234' });
  assert.deepEqual(ev.steps[0].args.slice(-5), ['--ledger', '--item', 'W-1', '--commit', 'abc1234']);
  assert.ok(b('parity-record', { side: 'legacy', scenario: 'all', item: 'W-1', commit: 'abc1234' }).error);
  assert.ok(b('parity-record', { side: 'next', scenario: 'all', commit: 'abc1234' }).error);
  assert.ok(b('parity-record', { side: 'next', scenario: 'a b --allow-writes' }).error);
  assert.ok(b('parity-record', { side: 'next', scenario: 'a', baseUrl: 'https://x --allow-writes' }).error);
  assert.ok(b('parity-record', { side: 'other', scenario: 'a' }).error);
  assert.ok(b('parity-record', { side: 'next', scenario: 'a' }, { ...ctx, scripts: {} }).error);
});
test('parity-import and chromium install: fixed arguments', () => {
  assert.deepEqual(b('parity-import', { from: '/legacy tests' }).steps[0].args, ['/app/scripts/parity-import.js', '--from', '/legacy tests', '--registry', '/r/my reg', '--write']);
  assert.ok(b('parity-import', { from: 'a\nb' }).error);
  assert.deepEqual(b('parity-chromium', {}).steps[0].args, ['/pw/cli.js', 'install', 'chromium']);
});
test('parity-codegen: the walk, then the import, as two steps run in order', () => {
  const r = b('parity-codegen', { url: 'https://legacy.test/tags', id: 'walk-T-1', link: 'T-1' });
  assert.equal(r.steps.length, 2);
  assert.deepEqual(r.steps[0].args, ['/pw/cli.js', 'codegen', '--target', 'javascript', '-o', path.join('/r/my reg', '.designc/codegen/walk-T-1/recording.spec.js'), 'https://legacy.test/tags']);
  assert.deepEqual(r.steps[1].args.slice(-5), ['--write', '--id', 'walk-T-1', '--link', 'T-1']);
  assert.ok(b('parity-codegen', { url: '', id: 'a', link: 'b' }).error);
  assert.ok(b('parity-codegen', { url: 'https://x', id: 'a/../b', link: 'b' }).error);
});
test('inside Electron the same script runs as node through the environment, not a shell', () => {
  const r = b('parity-chromium', {}, { ...ctx, nodeExe: '/usr/bin/electron', nodeEnv: { ELECTRON_RUN_AS_NODE: '1' } });
  assert.equal(r.steps[0].exe, '/usr/bin/electron'); assert.deepEqual(r.steps[0].env, { ELECTRON_RUN_AS_NODE: '1' });
  assert.match(r.display, /^node /);
});

// ---- the renderer side: a click runs, it does not type ----
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
test('nothing types a command into the Terminal for a person to run any more', () => {
  for (const f of ['renderer/terminalview.js', 'renderer/app.js', 'renderer/agent.js', 'renderer/parityview.js', 'renderer/gaps.js', 'renderer/dispatch.js']) {
    const t = read(f);
    assert.doesNotMatch(t, /typeInTerminal/, f);
    assert.doesNotMatch(t, /press Enter to run|Nothing runs until you press Enter|You press Enter|stops before Enter/, f);
  }
  assert.match(read('renderer/app.js'), /runCommand\('preview'/);
  assert.match(read('renderer/agent.js'), /runPreview\(screen\)/);
  assert.match(read('renderer/parityview.js'), /runCommand\(kind/);
});

function runToolFor(host) {
  const src = read('renderer/terminalview.js'), a = src.indexOf('const TOOL_BUSY'), z = src.indexOf('// The confirm card for Build');
  const toasts = [], panels = [];
  const ctx2 = { host, toast: (m, k) => toasts.push([m, k || 'info']), showPanel: p => panels.push(p), document: { contains: () => true }, Set };
  vm.createContext(ctx2); vm.runInContext(src.slice(a, z) + '\nthis.runCommand = runCommand;', ctx2);
  return { run: ctx2.runCommand, toasts, panels };
}
test('runCommand: shows the Output pane, disables the button while it runs, says success, and refuses a second run', async () => {
  let release; const calls = [];
  const t = runToolFor({ toolRun: (k, p) => { calls.push([k, p]); return new Promise(resolve => { release = resolve; }); } });
  const btn = { disabled: false, textContent: 'Render previews' };
  const first = t.run('preview', { screen: 'a' }, { label: 'Rendering', done: 'Previews of a rendered', fail: 'Rendering a', btn });
  assert.equal(btn.disabled, true); assert.equal(btn.textContent, 'Rendering…'); assert.deepEqual(t.panels, ['output']);
  assert.equal(await t.run('preview', { screen: 'a' }, { label: 'Rendering' }), null);
  assert.equal(calls.length, 1, 'a second click does not start a second run');
  release({ code: 0, command: 'x' });
  assert.deepEqual(await first, { code: 0, command: 'x' });
  assert.equal(btn.disabled, false); assert.equal(btn.textContent, 'Render previews');
  assert.deepEqual(t.toasts.at(-1), ['Previews of a rendered.', 'info']);
});
test('runCommand: a non-zero exit is an error naming the exit code; a refusal is shown and nothing is claimed', async () => {
  const t = runToolFor({ toolRun: async () => ({ code: 3, command: 'x' }) });
  await t.run('preview', {}, { fail: 'Rendering a' });
  assert.deepEqual(t.toasts.at(-1), ['Rendering a failed with exit code 3. See the Output pane.', 'error']);
  const u = runToolFor({ toolRun: async () => ({ error: 'This folder is not trusted, so the program was not started.' }) });
  assert.equal(await u.run('preview', {}, {}), null);
  assert.equal(u.toasts.at(-1)[1], 'error');
});

test('scanner-install: the fixed line from the Set up table, only when its package manager is here', () => {
  const lin = { ...ctx, platform: 'linux', has: () => true };
  assert.deepEqual(b('scanner-install', { tool: 'semgrep' }, lin).steps, [{ exe: 'python3', args: ['-m', 'pip', 'install', 'semgrep'] }]);
  assert.equal(b('scanner-install', { tool: 'gitleaks' }, lin).display, 'brew install gitleaks');
  assert.deepEqual(b('scanner-install', { tool: 'osv' }, { ...ctx, platform: 'win32', has: () => true }).steps, [{ exe: 'scoop', args: ['install', 'osv-scanner'] }]);
  assert.match(b('scanner-install', { tool: 'gitleaks' }, { ...lin, has: () => false }).error, /no supported package manager/);
  for (const t of ['x', 'gitleaks; rm', undefined]) assert.ok(b('scanner-install', { tool: t }, lin).error, String(t));
  assert.deepEqual(ToolRun.scannerInstall('semgrep', 'darwin'), { exe: 'brew', args: ['install', 'semgrep'] });
});
