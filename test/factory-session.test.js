const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const FactorySession = require('../factory-session');

const id = '1'.repeat(32);
const repo = path.resolve('source app');
const registry = path.resolve('.');
const request = { registry, repo, id };
const cli = FactorySession.command({ command: 'factory-s2 run {handover} --repo {repo}' }, repo, id);
const payload = {
  schemaVersion: 1, sessionId: id, repo, status: 'ready', sandbox: 'local',
  worktree: path.join(repo, 'session'), commit: 'a'.repeat(40),
  url: 'http://127.0.0.1:8080/', message: 'Runtime ready.',
  updatedAt: '2026-03-19T13:03:00.000Z',
};
const reply = (value, error = null) => (_exe, _argv, _options, done) => done(error, JSON.stringify(value));
const validation = {
  name: 'Source smoke check', status: 'passed', revision: 3, inputHash: 'a'.repeat(64),
  harnessHash: 'b'.repeat(64), modelRevision: 'c'.repeat(64), durationMs: 125, exitCode: 0, message: null,
};

test('only the configured Factory executable and the fixed status argv are used', () => {
  assert.deepEqual(cli, {
    exe: 'factory-s2',
    args: ['dev-session-status', '--repo', repo, '--session', id, '--json'],
  });
  assert.deepEqual(FactorySession.command({ check: 'dotnet run --project "Factory Project" -- check' }, repo, id), {
    exe: 'dotnet',
    args: ['run', '--project', 'Factory Project', '--', ...cli.args],
  });
  for (const bad of ['', '--port', id.slice(1), 'A'.repeat(32), id + '\n']) {
    assert.match(FactorySession.command({ check: 'factory-s2 check' }, repo, bad).error, /session ID/);
  }
});

test('runs a status process and reads the requested Factory snapshot', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'designc-factory-session-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const script = path.join(tmp, 'factory.js');
  await fs.writeFile(script, `
    const assert = require('node:assert/strict');
    assert.deepEqual(process.argv.slice(2), ${JSON.stringify(cli.args)});
    assert.equal(process.cwd(), ${JSON.stringify(registry)});
    console.log(${JSON.stringify(JSON.stringify(payload))});
  `);
  assert.deepEqual(await FactorySession.status({ exe: process.execPath, args: [script, ...cli.args] }, request),
    Object.fromEntries(Object.entries(payload).filter(([key]) => !['repo', 'schemaVersion'].includes(key))));
});

test('session replies must match the requested ID, source repository and version', async () => {
  for (const change of [{ sessionId: '2'.repeat(32) }, { repo: path.resolve('elsewhere') }, { repo: '.' },
    { schemaVersion: 2 }, { status: 'unknown' }, { sandbox: 'unknown' }]) {
    const result = await FactorySession.status(cli, request, reply({ ...payload, ...change }));
    assert.match(result.unavailable, /invalid session status/);
  }
});

test('only a ready local runtime can offer an exact loopback browser URL', async () => {
  for (const change of [{ sandbox: 'docker' }, { status: 'starting' }, { status: 'failed' }, { status: 'stopped' },
    { status: 'interrupted' }, ...['https://127.0.0.1:8080/', 'http://localhost:8080/', 'http://127.1:8080/',
      'http://127.0.0.1:80/', 'http://127.0.0.1:65536/', 'http://127.0.0.1:8080/@host', 'http://127.0.0.1:8080/?token=t',
      'http://127.0.0.1:8080@example.com/', 'http://127.0.0.1:8080/#', 'http://127.0.0.1:8080/\n',
      'file:///tmp/app', 'javascript:alert(1)'].map(url => ({ url }))]) {
    const result = await FactorySession.status(cli, request, reply({ ...payload, ...change }));
    assert.equal(result.url, null, JSON.stringify(change));
  }
});

test('the status probe uses no shell or inherited secret and bounds its output', async t => {
  const key = 'DESIGNC_FACTORY_TEST_TOKEN';
  process.env[key] = 'test-secret';
  t.after(() => { delete process.env[key]; });
  const result = await FactorySession.status(cli, request, (exe, argv, options, done) => {
    assert.equal(options.shell, undefined);
    assert.equal(options.env[key], undefined);
    assert.equal(options.maxBuffer, 64 * 1024);
    done({ code: 2 }, '', 'possibly sensitive stderr');
  });
  assert.match(result.unavailable, /Check the original source folder/);
  assert.doesNotMatch(result.unavailable, /sensitive/);
});

test('reads optional source check metadata and retains safe session data on malformed checks', async () => {
  assert.equal((await FactorySession.status(cli, request, reply({ ...payload, validation: null }))).validation, undefined);
  for (const status of ['pending', 'running', 'passed', 'failed', 'could_not_run', 'stale']) {
    const check = status === 'passed' ? validation : {
      ...validation, status, inputHash: null, modelRevision: null, durationMs: null, exitCode: null,
    };
    const result = await FactorySession.status(cli, request, reply({ ...payload, validation: check }));
    assert.deepEqual(result.validation, check);
  }
  const pinnedWithoutDigest = { ...validation, modelRevision: null };
  assert.deepEqual((await FactorySession.status(cli, request, reply({ ...payload, validation: pinnedWithoutDigest }))).validation,
    pinnedWithoutDigest);
  for (const change of [
    { status: 'pass' }, { revision: -1 }, { revision: Number.MAX_SAFE_INTEGER + 1 },
    { inputHash: 'a'.repeat(63) + '\n' }, { inputHash: null }, { harnessHash: undefined },
    { harnessHash: 'B'.repeat(64) }, { modelRevision: false }, { durationMs: 1.5 },
    { durationMs: null }, { exitCode: 1 }, { exitCode: 2147483648 }, { name: ' ' },
    { name: 'a'.repeat(201) }, { message: 'a'.repeat(1001) }, { message: {} }, { extra: 'unexpected' },
  ]) {
    const result = await FactorySession.status(cli, request, reply({ ...payload, validation: { ...validation, ...change } }));
    assert.equal(result.validation, undefined, JSON.stringify(change));
    assert.match(result.validationUnavailable, /invalid source check status/);
    assert.equal(result.status, 'ready');
    assert.equal(result.url, payload.url);
  }
});

test('requires a valid saved model binding and a sampled SHA-256 digest for a pass', async () => {
  const read = check => FactorySession.status(cli, request, reply({ ...payload, validation: check }));
  const sample = { ...validation, modelInput: 'model/booking draft.dsl', message: 'Booking authorization scenarios passed.' };
  assert.deepEqual((await read(sample)).validation, sample);
  const initial = { ...sample, status: 'pending', revision: 0, inputHash: null, modelRevision: null, durationMs: null, exitCode: null, message: null };
  assert.deepEqual((await read(initial)).validation, initial);

  for (const status of ['pending', 'running', 'failed', 'could_not_run', 'stale']) {
    const snapshot = { ...sample, status, modelRevision: null, inputHash: null, durationMs: null, exitCode: null };
    assert.deepEqual((await read(snapshot)).validation, snapshot);
  }

  for (const modelInput of [null, 1, [], '', '/workspace.dsl', 'C:/workspace.dsl', 'C:workspace.dsl', '../workspace.dsl',
    'model/../workspace.dsl', './workspace.dsl', 'model//workspace.dsl', 'model/', 'model\\workspace.dsl',
    ' model/workspace.dsl', 'model /workspace.dsl', 'model./workspace.dsl', 'model/workspace.dsl\n', 'model/work\x00space.dsl',
    '.GiT/workspace.dsl', 'model/work?space.dsl', 'x'.repeat(513)]) {
    const result = await read({ ...sample, modelInput });
    assert.equal(result.validation, undefined, JSON.stringify(modelInput));
    assert.match(result.validationUnavailable, /invalid source check status/);
  }
  for (const change of [{ modelRevision: null }, { modelRevision: 'A'.repeat(64) }, { extra: 'unexpected' }, { message: undefined }]) {
    const result = await read({ ...sample, ...change });
    assert.equal(result.validation, undefined, JSON.stringify(change));
    assert.match(result.validationUnavailable, /invalid source check status/);
  }
});

test('renders advisory check details and clears a current pass when the reading goes stale', async () => {
  const view = await fs.readFile(path.join(__dirname, '../renderer/factory-session-view.js'), 'utf8');
  const app = await fs.readFile(path.join(__dirname, '../renderer/app.js'), 'utf8');
  const escapeLine = app.split('\n').find(line => line.startsWith('const esc ='));
  const context = vm.createContext({ document: { addEventListener() {} }, setInterval() {} });
  vm.runInContext(escapeLine + '\n' + view, context);
  const result = { ...payload, validation: { ...validation, name: '<img>', message: '<script>bad</script>' } };
  const render = (snapshot, attached = true, stale = false) => context.factorySessionValidation(snapshot, attached, stale);
  const html = render(result);
  assert.match(html, /class="tag pass">Passed/);
  for (const detail of [/declared inputs/, /Revision 3/, /Elapsed 125 ms/, /Pinned model digest/, /open design draft/,
    /title="a{64}"/, /title="b{64}"/, /&lt;img&gt;/, /&lt;script&gt;bad/]) assert.match(html, detail);
  assert.doesNotMatch(html, /<img>|<script>/);
  const viewState = { result, attached: true };
  context.updateFactorySessionView(viewState, { unavailable: 'disconnected', reattach: true });
  for (const historic of [render(viewState.result, viewState.attached, viewState.stale), render(result, true, true),
    render({ ...result, status: 'stopped' }), render({ ...result, status: 'failed' })]) {
    assert.match(historic, /Last reported: passed/);
    assert.doesNotMatch(historic, /tag pass/);
  }
  assert.match(render({ ...result, validation: { ...validation, status: 'stale' } }), />Stale</);
  const sampled = { ...result, validation: { ...result.validation, modelInput: 'model/b&b.dsl' } };
  const sampledHtml = render(sampled);
  for (const detail of [/Saved model/, /model\/b&amp;b\.dsl/, /Sampled SHA-256/, /title="c{64}"/, /&lt;script&gt;bad/]) {
    assert.match(sampledHtml, detail);
  }
  assert.doesNotMatch(sampledHtml, /Pinned model digest|current|<script>/i);
  const rejected = render({ ...sampled, validation: { ...sampled.validation, status: 'failed', modelRevision: null } });
  assert.match(rejected, /Sampled SHA-256 not available/);
  assert.doesNotMatch(render({ ...result, manualRefresh: true }), /tag pass/);
  assert.match(render({ ...payload, validationUnavailable: 'Could not read the check.' }), /Could not read the check/);
  assert.equal(render(payload), '');
});

test('open waits for a poll already in flight and then reads fresh', async () => {
  let release;
  const session = { pending: new Promise(resolve => { release = resolve; }) };
  const reads = [];
  const read = async s => { reads.push(s.pending); return { ...payload, status: 'stopped', url: null }; };
  const opening = FactorySession.open({ session, current: () => true, read, openExternal() { throw new Error('must not open'); } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads.length, 0);
  session.pending = null;
  release();
  const reply = await opening;
  assert.equal(reads.length, 1);
  assert.equal(reply.snapshot.status, 'stopped');
  assert.match(reply.unavailable, /not reporting a ready local preview/);
});

test('open returns the refreshed snapshot apart from a browser error and opens only the fresh URL', async () => {
  const opened = [];
  const ready = { ...payload, url: 'http://127.0.0.1:9/' };
  const good = await FactorySession.open({ session: {}, current: () => true, read: async () => ready, openExternal: async url => { opened.push(url); } });
  assert.deepEqual(good, { snapshot: ready, ok: true });
  assert.deepEqual(opened, ['http://127.0.0.1:9/']);
  const bad = await FactorySession.open({ session: {}, current: () => true, read: async () => ready, openExternal: async () => { throw new Error('x'); } });
  assert.equal(bad.snapshot, ready);
  assert.match(bad.unavailable, /Could not open/);
  const detached = await FactorySession.open({ session: {}, current: () => false, read: async () => ready, openExternal() { throw new Error('no'); } });
  assert.ok(detached.unavailable);
});

test('a refused open still applies the refreshed stopped snapshot to the panel', async () => {
  const view = await fs.readFile(path.join(__dirname, '../renderer/factory-session-view.js'), 'utf8');
  const app = await fs.readFile(path.join(__dirname, '../renderer/app.js'), 'utf8');
  const context = vm.createContext({ document: { addEventListener() {} }, setInterval() {} });
  vm.runInContext(app.split('\n').find(line => line.startsWith('const esc =')) + '\n' + view, context);
  const state = { result: { ...payload, status: 'ready' }, attached: true };
  context.applyFactorySessionOpen(state, { snapshot: { ...payload, status: 'stopped', url: null }, unavailable: 'Factory is not reporting a ready local preview.' });
  assert.equal(state.result.status, 'stopped');
  assert.equal(state.stale, false);
  assert.match(state.error, /not reporting/);
  context.applyFactorySessionOpen(state, { snapshot: { ...payload, url: 'http://127.0.0.1:9/' }, unavailable: 'Could not open the preview in your browser.' });
  assert.equal(state.result.status, 'ready');
  assert.match(state.error, /Could not open/);
  context.applyFactorySessionOpen(state, { snapshot: { unavailable: 'gone', reattach: true }, unavailable: 'gone' });
  assert.equal(state.attached, false);
  assert.equal(state.stale, true);
});

test('a background poll does not release the busy state of an Open action in flight', async () => {
  const view = await fs.readFile(path.join(__dirname, '../renderer/factory-session-view.js'), 'utf8');
  const app = await fs.readFile(path.join(__dirname, '../renderer/app.js'), 'utf8');
  let finish;
  const context = vm.createContext({
    document: { addEventListener() {} }, setInterval() {}, A: { active: 'other' },
    host: { factorySessionStatus: () => new Promise(resolve => { finish = resolve; }) },
  });
  vm.runInContext(app.split('\n').find(line => line.startsWith('const esc =')) + '\n' + view, context);
  const state = vm.runInContext('factorySessionView', context);
  Object.assign(state, { attached: true, result: { ...payload } });
  state.polling = false;
  const polling = context.pollFactorySession(false);   // background: does not set busy
  state.busy = true;                                    // the user clicks Open while the poll is in flight
  finish({ ...payload });
  await polling;
  assert.equal(state.busy, true);
  assert.equal(state.polling, false);
});

async function loadView(host) {
  const view = await fs.readFile(path.join(__dirname, '../renderer/factory-session-view.js'), 'utf8');
  const app = await fs.readFile(path.join(__dirname, '../renderer/app.js'), 'utf8');
  const context = vm.createContext({
    document: { addEventListener() {} }, setInterval(fn) { context.tick = fn; }, A: { active: 'special:build' }, $: () => null, host,
  });
  vm.runInContext(app.split('\n').find(line => line.startsWith('const esc =')) + '\n' + view, context);
  return context;
}

test('a failed first read after attach keeps Refresh, Detach and polling available', async () => {
  const context = await loadView({});
  const state = vm.runInContext('factorySessionView', context);
  context.updateFactorySessionView(state, { unavailable: 'Factory did not answer.', attached: true });
  assert.equal(state.attached, true);
  assert.match(context.factorySessionContents(), /data-factory-session="refresh"[\s\S]*data-factory-session="detach"/);
  let reads = 0;
  context.host.factorySessionStatus = async () => { reads++; return { ...payload }; };
  context.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  assert.equal(state.result.sessionId, id);
  const manual = await loadView({ factorySessionStatus: async () => { reads++; return { ...payload }; } });
  manual.updateFactorySessionView(vm.runInContext('factorySessionView', manual), { unavailable: 'down', attached: true, manualRefresh: true });
  manual.tick();
  assert.equal(reads, 1);
  const failed = await loadView({});
  const other = vm.runInContext('factorySessionView', failed);
  failed.updateFactorySessionView(other, { unavailable: 'Open a folder first.' });
  assert.equal(other.attached, undefined);
});

test('a replacement attachment starts from a clean snapshot', async () => {
  const other = '2'.repeat(32);
  const context = await loadView({ factorySessionAttach: async () => ({ unavailable: 'Factory did not answer.', attached: true }) });
  context.askText = async () => other;
  const state = vm.runInContext('factorySessionView', context);
  Object.assign(state, { attached: false, result: { ...payload, manualRefresh: true }, manualRefresh: true, stale: true, error: 'old' });
  await context.attachFactorySession();
  assert.equal(state.attached, true);
  assert.equal(state.result, undefined);
  assert.equal(state.manualRefresh, undefined);
  assert.doesNotMatch(context.factorySessionContents(), new RegExp(id));
  let reads = 0;
  context.host.factorySessionStatus = async () => { reads++; return { ...payload, sessionId: other }; };
  context.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
});

test('a manual Refresh during an automatic poll queues one fresh read', async () => {
  const releases = [];
  let calls = 0;
  const context = await loadView({ factorySessionStatus: () => { calls++; return new Promise(resolve => releases.push(resolve)); } });
  const state = vm.runInContext('factorySessionView', context);
  Object.assign(state, { attached: true, result: { ...payload } });
  const automatic = context.pollFactorySession(false);
  context.pollFactorySession(true);
  context.pollFactorySession(true);
  assert.equal(calls, 1);
  releases[0]({ ...payload });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  releases[1]({ ...payload });
  await automatic;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.equal(state.polling, false);
  assert.equal(state.busy, false);
});
