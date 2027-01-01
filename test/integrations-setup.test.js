// Setup steps of an integration (renderer/integrations/snowflake.js `setup`) and the main-side runner of them (integrations.js `setup`).
// Nothing is ever started: execFile is a stub. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../renderer/integrations/index.js');
const Run = require('../integrations.js');

const su = I.setupOf('snowflake');
const BAD = ['a b', 'a;b', '--x', '', '-c', 'a$(b)', 'x'.repeat(129)];
const PARAMS = { account: 'acme-test', user: 'me', password: '****' };

test('setupOf returns the setup object, null for a system without one or an unknown id', () => {
  assert.equal(typeof su.probe.cmd, 'function');
  assert.equal(I.setupOf('appinsights'), null); assert.equal(I.setupOf('newrelic'), null);
  assert.equal(I.setupOf('nope'), null); assert.equal(I.setupOf('toString'), null);
  assert.deepEqual(Run.list().map(s => [s.id, s.setup]), [['snowflake', true], ['appinsights', false], ['newrelic', false]]);
  assert.deepEqual(Run.list()[0], { id: 'snowflake', label: 'Snowflake', exe: 'snow', setup: true });
});

test('the commands are fixed argv for the snow program', () => {
  assert.deepEqual(su.probe.cmd(), { file: 'snow', args: ['--version'], display: 'snow --version' });
  assert.deepEqual(su.discover.cmd().args, ['connection', 'list', '--format', 'JSON']);
  assert.deepEqual(su.status.cmd('work').args, ['connection', 'test', '-c', 'work', '--format', 'JSON']);
  assert.deepEqual(su.timeouts, { probe: 20000, discover: 20000, status: 180000 });
});

test('probe.read finds the version in text, and refuses text without one', () => {
  assert.deepEqual(su.probe.read('Snowflake CLI version: 3.0.0\n'), { installed: true, version: '3.0.0' });
  assert.deepEqual(su.probe.read('snow 2.8'), { installed: true, version: '2.8' });
  for (const bad of ['', 'hello', '{}']) assert.throws(() => su.probe.read(bad), /does not recognise/);
});

test('discover.read takes an array of rows, with is_default as a bool or text, any key case', () => {
  const rows = [{ connection_name: 'work', parameters: PARAMS, is_default: 'False' }, { Connection_Name: 'home', parameters: PARAMS, IS_DEFAULT: true }, { connection_name: 'old', is_default: 'True' }];
  assert.deepEqual(su.discover.read(JSON.stringify(rows)), [{ name: 'work', isDefault: false }, { name: 'home', isDefault: true }, { name: 'old', isDefault: true }]);
  assert.deepEqual(su.discover.read(JSON.stringify([{ connection_name: 'solo' }])), [{ name: 'solo', isDefault: false }]);
});
test('discover.read takes an object keyed by connection name', () => {
  const o = { work: { account: 'acme-test', password: '****', is_default: false }, home: { account: 'acme-test', is_default: 'true' } };
  assert.deepEqual(su.discover.read(JSON.stringify(o)), [{ name: 'work', isDefault: false }, { name: 'home', isDefault: true }]);
});
test('discover.read never returns parameters, and leaves out a name designc could not pass on', () => {
  const out = su.discover.read(JSON.stringify([{ connection_name: 'work', parameters: PARAMS }, { connection_name: 'has space' }, { connection_name: '--x' }]));
  assert.deepEqual(out, [{ name: 'work', isDefault: false }]);
  assert.doesNotMatch(JSON.stringify(out), /parameters|password|acme-test|\*\*\*\*|"me"/);
  assert.doesNotMatch(JSON.stringify(su.discover.read(JSON.stringify({ work: PARAMS }))), /password|acme-test|\*\*\*\*/);
});
test('discover.read: an empty list is an empty list; garbage is a plain error', () => {
  assert.deepEqual(su.discover.read('[]'), []);
  assert.deepEqual(su.discover.read('{}'), []);
  for (const bad of ['', 'not json', 'null', '42', '"x"', '[1]', '[{"other":1}]', '[{"connection_name":""}]', '{"a":1}']) assert.throws(() => su.discover.read(bad), /snow printed something designc does not recognise/, bad);
});

test('status.read takes {key, value} rows (the table form), spaces and case in the keys', () => {
  const rows = [['Connection name', 'work'], ['Status', 'OK'], ['Account', 'acme-test'], ['User', 'me'], ['Role', 'ANALYST'], ['Database', 'D'], ['Warehouse', 'WH']].map(([key, value]) => ({ key, value }));
  assert.deepEqual(su.status.read(JSON.stringify(rows)), { ok: true, account: 'acme-test', user: 'me', role: 'ANALYST', warehouse: 'WH' });
  assert.deepEqual(su.status.read(JSON.stringify([{ Key: 'status', Value: 'ok' }])), { ok: true });
});
test('status.read takes a flat object, spaces or underscores, any case', () => {
  assert.deepEqual(su.status.read(JSON.stringify({ 'Connection name': 'work', Status: 'OK', Account: 'acme-test', User: 'me' })), { ok: true, account: 'acme-test', user: 'me' });
  assert.deepEqual(su.status.read(JSON.stringify({ connection_name: 'work', status: 'OK', role: 'R' })), { ok: true, role: 'R' });
  assert.deepEqual(su.status.read(JSON.stringify([{ status: 'OK', account: 'a' }])), { ok: true, account: 'a' });
});
test('status.read: a Status that is not OK is ok false with what it said; garbage is a plain error', () => {
  assert.deepEqual(su.status.read(JSON.stringify({ Status: 'Failed' })), { ok: false, status: 'Failed' });
  assert.equal(su.status.read(JSON.stringify([{ key: 'Status', value: 'Authentication failed' }])).ok, false);
  for (const bad of ['', 'nope', 'null', '7', '[1]', '{}', '[]', '{"Account":"a"}']) assert.throws(() => su.status.read(bad), /snow printed something designc does not recognise/, bad);
});

test('cmd and configure refuse a bad connection name', () => {
  for (const n of BAD) {
    assert.throws(() => su.status.cmd(n), /not a snow connection name/, JSON.stringify(n));
    assert.throws(() => su.configure(n), /not a snow connection name/, JSON.stringify(n));
    assert.throws(() => su.configure({ connection: n }), /not a snow connection name/, JSON.stringify(n));
  }
  for (const n of [undefined, null, 5, {}]) assert.throws(() => su.configure(n), /not a snow connection name/);
});
test('configure returns a patch, not a whole file', () => {
  assert.deepEqual(su.configure('work'), { live: { connection: 'work' } });
  assert.deepEqual(su.configure({ connection: 'a.b:c-d' }), { live: { connection: 'a.b:c-d' } });
  assert.equal(I.validate('snowflake', su.configure('work').live).ok, true);   // what it writes is what the pull accepts
});

// ---- Integrations.setup: the runner ----
const calls = [];
const stub = (out, err) => (exe, argv, opts, cb) => { calls.push({ exe, argv, timeout: opts.timeout }); cb(err || null, out, err ? err.stderr : ''); };
const fail = (props, message = 'Command failed: snow') => Object.assign(new Error(message), props);

test('setup runs the registry step with the step timeout and returns the read result', async () => {
  calls.length = 0;
  assert.deepEqual(await Run.setup('snowflake', 'probe', undefined, { execFile: stub('Snowflake CLI version: 3.1.0') }), { ok: true, result: { installed: true, version: '3.1.0' } });
  assert.deepEqual(await Run.setup('snowflake', 'discover', undefined, { execFile: stub(JSON.stringify([{ connection_name: 'work', parameters: PARAMS }])) }), { ok: true, result: [{ name: 'work', isDefault: false }] });
  assert.deepEqual(await Run.setup('snowflake', 'status', 'work', { execFile: stub(JSON.stringify({ Status: 'OK', Account: 'a' })) }), { ok: true, result: { ok: true, account: 'a' } });
  assert.deepEqual(calls.map(c => [c.exe, c.argv, c.timeout]), [['snow', ['--version'], 20000], ['snow', ['connection', 'list', '--format', 'JSON'], 20000], ['snow', ['connection', 'test', '-c', 'work', '--format', 'JSON'], 180000]]);
});
test('setup: a program that is not there is notInstalled', async () => {
  assert.deepEqual(await Run.setup('snowflake', 'probe', undefined, { execFile: stub('', fail({ code: 'ENOENT' }, 'spawn snow ENOENT')) }), { notInstalled: true });
});
test('setup: a failing exit is an error with the first stderr line, at most 300 characters', async () => {
  const r = await Run.setup('snowflake', 'status', 'work', { execFile: stub('', fail({ code: 1, stderr: '\n  Connection refused by account\nmore detail\n' })) });
  assert.deepEqual(r, { error: 'Connection refused by account' });
  const long = await Run.setup('snowflake', 'discover', undefined, { execFile: stub('', fail({ code: 1, stderr: 'x'.repeat(900) })) });
  assert.equal(long.error.length, 300);
  assert.deepEqual(await Run.setup('snowflake', 'discover', undefined, { execFile: stub('', fail({ code: 1, stderr: '' }, 'Command failed: snow')) }), { error: 'Command failed: snow' });
});
test('setup: output designc does not recognise is an error, not a throw', async () => {
  assert.deepEqual(await Run.setup('snowflake', 'discover', undefined, { execFile: stub('<html>') }), { error: 'snow printed something designc does not recognise' });
});
test('setup: an unknown id or step is an error and starts nothing', async () => {
  calls.length = 0;
  for (const [id, step] of [['nope', 'probe'], ['appinsights', 'probe'], ['toString', 'probe'], ['snowflake', 'sql'], ['snowflake', 'cmd'], ['snowflake', 'timeouts'], ['snowflake', undefined]]) {
    const r = await Run.setup(id, step, 'work', { execFile: stub('') });
    assert.equal(typeof r.error, 'string', `${id} ${step}`); assert.equal(r.ok, undefined);
  }
  assert.deepEqual(calls, []);
});
test('setup: a bad name for status is an error and starts nothing', async () => {
  calls.length = 0;
  for (const n of BAD) assert.match((await Run.setup('snowflake', 'status', n, { execFile: stub('') })).error, /not a snow connection name/);
  assert.deepEqual(calls, []);
});
test('setup configure runs no process and returns the patch', async () => {
  calls.length = 0;
  assert.deepEqual(await Run.setup('snowflake', 'configure', 'work', { execFile: stub('') }), { ok: true, result: { live: { connection: 'work' } } });
  assert.match((await Run.setup('snowflake', 'configure', '--x', { execFile: stub('') })).error, /not a snow connection name/);
  assert.deepEqual(calls, []);
});
test('ipc registers the two channels and they call through', async () => {
  const h = {}; Run.ipc((ch, fn) => { h[ch] = fn; });
  assert.deepEqual(Object.keys(h).sort(), ['integration:list', 'integration:setup']);
  assert.equal(h['integration:list']().length, 3);
  assert.deepEqual(await h['integration:setup']('snowflake', 'configure', 'work'), { ok: true, result: { live: { connection: 'work' } } });
});

test('a designc.json live value that starts with - is refused, so it can never reach the CLI as an option', () => {
  const Reg = require('../renderer/integrations/index.js');
  assert.match(Reg.validate('snowflake', { connection: '--x' }).error, /not starting with -/);
  assert.match(Reg.validate('appinsights', { app: 'a', resourceGroup: '-g' }).error, /not starting with -/);
  assert.match(Reg.validate('newrelic', { account: '1', profile: '--p' }).error, /not starting with -/);
  assert.equal(Reg.validate('snowflake', { connection: 'a-b' }).ok, true);
});
