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
  assert.equal(typeof I.setupOf('appinsights').probe.cmd, 'function'); assert.equal(typeof I.setupOf('newrelic').probe.cmd, 'function');
  assert.equal(I.setupOf('nope'), null); assert.equal(I.setupOf('toString'), null);
  assert.deepEqual(Run.list().map(s => [s.id, s.setup, s.shows, s.status]), [['snowflake', true, 'connection', true], ['appinsights', true, 'app', true], ['newrelic', true, 'account', false]]);
  assert.deepEqual(Run.list()[0], { id: 'snowflake', label: 'Snowflake', exe: 'snow', setup: true, words: su.words, shows: 'connection', status: true });
  assert.equal(su.words.find, 'Find connections'); assert.equal(su.words.use, 'Use this connection'); assert.match(su.words.empty, /<code>snow connection add<\/code>/);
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
  assert.deepEqual(su.discover.read(JSON.stringify(rows)), [{ id: 'work', name: 'work', isDefault: false }, { id: 'home', name: 'home', isDefault: true }, { id: 'old', name: 'old', isDefault: true }]);
  assert.deepEqual(su.discover.read(JSON.stringify([{ connection_name: 'solo' }])), [{ id: 'solo', name: 'solo', isDefault: false }]);
});
test('discover.read takes an object keyed by connection name', () => {
  const o = { work: { account: 'acme-test', password: '****', is_default: false }, home: { account: 'acme-test', is_default: 'true' } };
  assert.deepEqual(su.discover.read(JSON.stringify(o)), [{ id: 'work', name: 'work', isDefault: false }, { id: 'home', name: 'home', isDefault: true }]);
});
test('discover.read never returns parameters, and leaves out a name designc could not pass on', () => {
  const out = su.discover.read(JSON.stringify([{ connection_name: 'work', parameters: PARAMS }, { connection_name: 'has space' }, { connection_name: '--x' }]));
  assert.deepEqual(out, [{ id: 'work', name: 'work', isDefault: false }]);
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
  assert.deepEqual(await Run.setup('snowflake', 'discover', undefined, { execFile: stub(JSON.stringify([{ connection_name: 'work', parameters: PARAMS }])) }), { ok: true, result: [{ id: 'work', name: 'work', isDefault: false }] });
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
  for (const [id, step] of [['nope', 'probe'], ['newrelic', 'status'], ['toString', 'probe'], ['snowflake', 'sql'], ['snowflake', 'cmd'], ['snowflake', 'timeouts'], ['snowflake', undefined]]) {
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

// ---- App Insights ----
const ai = I.setupOf('appinsights');
const GUID = '11111111-2222-4333-8444-555555555555', GUID2 = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const SECRETS = { instrumentationKey: 'fake-ikey-0000', InstrumentationKey: 'fake-ikey-1111', connectionString: 'InstrumentationKey=fake-conn-2222;IngestionEndpoint=https://fake.invalid/', ConnectionString: 'fake-conn-3333' };
const comp = (o = {}) => ({ name: 'pricing-ai', resourceGroup: 'rg-pricing', appId: GUID, location: 'westeurope', ...SECRETS, ...o });

test('App Insights commands are fixed argv for az, with no free-text argument', () => {
  assert.deepEqual(ai.probe.cmd().args, ['version', '-o', 'json']);
  assert.deepEqual(ai.status.cmd('ignored; rm -rf').args, ['account', 'show', '-o', 'json']);
  assert.deepEqual(ai.discover.cmd().args, ['monitor', 'app-insights', 'component', 'show', '-o', 'json']);
  for (const c of [ai.probe.cmd(), ai.status.cmd(), ai.discover.cmd()]) assert.equal(c.file, 'az');
  assert.deepEqual(Object.keys(ai.timeouts).sort(), ['discover', 'probe', 'status']);
  assert.equal(ai.shows, 'app'); assert.equal(ai.words.find, 'Find apps'); assert.equal(ai.words.use, 'Use this app');
  assert.doesNotMatch(ai.words.empty, /<name>/);
});
test('App Insights probe.read: the azure-cli version from JSON, else the first x.y.z in the text', () => {
  assert.deepEqual(ai.probe.read('{"azure-cli": "2.61.0", "azure-cli-core": "2.61.0", "extensions": {}}'), { installed: true, version: '2.61.0' });
  assert.deepEqual(ai.probe.read('{"azure-cli": "unknown", "other": "3.4.5"}'), { installed: true, version: '3.4.5' });
  assert.deepEqual(ai.probe.read('azure-cli                         2.60.1\n'), { installed: true, version: '2.60.1' });
  for (const bad of ['', '{}', 'hello', '[]', 'null']) assert.throws(() => ai.probe.read(bad), /az printed something designc does not recognise/, bad);
});
test('App Insights status.read: subscription name and user name only, never an id', () => {
  const full = { id: 'sub-id-secret', tenantId: 'tenant-secret', name: 'Acme Test', user: { name: 'me@acme.test', type: 'user' }, state: 'Enabled' };
  assert.deepEqual(ai.status.read(JSON.stringify(full)), { ok: true, subscription: 'Acme Test', user: 'me@acme.test' });
  assert.doesNotMatch(JSON.stringify(ai.status.read(JSON.stringify(full))), /secret/);
  assert.deepEqual(ai.status.read('{}'), { ok: true });
  assert.deepEqual(ai.status.read(JSON.stringify({ name: 'S', user: 'x' })), { ok: true, subscription: 'S' });
  for (const bad of ['', 'nope', '[1]', 'null']) assert.throws(() => ai.status.read(bad), /az printed something designc does not recognise/, bad);
});
test('App Insights discover.read takes an array, or one object, and gives id, name and the group', () => {
  assert.deepEqual(ai.discover.read(JSON.stringify([comp(), comp({ name: 'other', resourceGroup: 'rg-two' })])), [{ id: 'rg-pricing/pricing-ai', name: 'pricing-ai', detail: 'rg-pricing' }, { id: 'rg-two/other', name: 'other', detail: 'rg-two' }]);
  assert.deepEqual(ai.discover.read(JSON.stringify(comp())), [{ id: 'rg-pricing/pricing-ai', name: 'pricing-ai', detail: 'rg-pricing' }]);
  assert.deepEqual(ai.discover.read('[]'), []);
});
test('App Insights discover.read: the group from the resource id, any key case, a GUID-only item', () => {
  const byId = { name: 'pricing-ai', id: '/subscriptions/s/resourceGroups/rg-from-id/providers/microsoft.insights/components/pricing-ai', ...SECRETS };
  assert.deepEqual(ai.discover.read(JSON.stringify([byId])), [{ id: 'rg-from-id/pricing-ai', name: 'pricing-ai', detail: 'rg-from-id' }]);
  assert.deepEqual(ai.discover.read(JSON.stringify([{ Name: 'N', ResourceGroup: 'G', AppId: GUID }])), [{ id: 'G/N', name: 'N', detail: 'G' }]);
  assert.deepEqual(ai.discover.read(JSON.stringify([{ name: 'has space', AppID: GUID2, ...SECRETS }])), [{ id: GUID2, name: 'has space' }]);
  assert.deepEqual(ai.discover.read(JSON.stringify([{ appId: GUID }])), [{ id: GUID, name: GUID }]);
});
test('App Insights discover.read drops an item that fits neither id form, and bad entries', () => {
  const out = ai.discover.read(JSON.stringify([{ name: '--x', resourceGroup: 'g' }, { name: 'a b', resourceGroup: 'g', appId: 'not-a-guid' }, { name: 'ok', resourceGroup: '-g' }, 5, null, 'x', comp()]));
  assert.deepEqual(out, [{ id: 'rg-pricing/pricing-ai', name: 'pricing-ai', detail: 'rg-pricing' }]);
  for (const bad of ['', 'nope', 'null', '7', '"x"']) assert.throws(() => ai.discover.read(bad), /az printed something designc does not recognise/, bad);
});
test('App Insights discover.read caps at 500 items', () => {
  const many = Array.from({ length: 700 }, (_, i) => comp({ name: `app-${i}` }));
  assert.equal(ai.discover.read(JSON.stringify(many)).length, 500);
});
test('App Insights discover.read: instrumentationKey and connectionString never leave it', () => {
  const out = JSON.stringify(ai.discover.read(JSON.stringify([comp(), comp({ name: 'b', resourceGroup: undefined, id: '/subscriptions/s/resourceGroups/rg-b/providers/x' }), { name: 'c', appId: GUID2, ...SECRETS }])));
  assert.doesNotMatch(out, /fake-ikey|fake-conn|instrumentationKey|connectionString|IngestionEndpoint|westeurope/i);
  for (const it of JSON.parse(out)) assert.deepEqual(Object.keys(it).filter(k => !['id', 'name', 'detail'].includes(k)), []);
});
test('App Insights configure: rg/name or a GUID, validated, anything else throws', () => {
  assert.deepEqual(ai.configure('rg-pricing/pricing-ai'), { live: { app: 'pricing-ai', resourceGroup: 'rg-pricing' } });
  assert.deepEqual(ai.configure(GUID), { live: { app: GUID } });
  for (const p of [ai.configure('rg-pricing/pricing-ai'), ai.configure(GUID), ai.configure(GUID.toUpperCase())]) assert.equal(I.validate('appinsights', p.live).ok, true);
  for (const bad of ['', 'x', 'a/b/c', '-g/app', 'g/-app', '--x', 'a b/c', '/a', 'a/', 'g/a;b', 'x'.repeat(129) + '/a', undefined, null, 5, {}, ['a', 'b']]) assert.throws(() => ai.configure(bad), /not an App Insights app/, JSON.stringify(bad));
});
test('App Insights hint: not signed in, and the missing extension', () => {
  assert.equal(ai.hint("ERROR: Please run 'az login' to setup account."), 'not signed in: run az login in a terminal');
  assert.equal(ai.hint('The command requires the extension application-insights. Unable to prompt for extension install confirmation as no tty is available.'), 'the App Insights extension is missing: run az extension add --name application-insights in a terminal');
  assert.equal(ai.hint('something else'), ''); assert.equal(ai.hint(undefined), '');
});
test('setup runs az for App Insights: the hint replaces the first stderr line, nothing is started for a bad id', async () => {
  calls.length = 0;
  const ext = await Run.setup('appinsights', 'discover', undefined, { execFile: stub('', fail({ code: 2, stderr: 'ERROR: The command requires the extension application-insights.\n' }, 'Command failed: az')) });
  assert.deepEqual(ext, { error: 'the App Insights extension is missing: run az extension add --name application-insights in a terminal' });
  const login = await Run.setup('appinsights', 'status', undefined, { execFile: stub('', fail({ code: 1, stderr: "ERROR: Please run 'az login' to setup account." }, 'Command failed: az')) });
  assert.deepEqual(login, { error: 'not signed in: run az login in a terminal' });
  assert.deepEqual(await Run.setup('appinsights', 'discover', undefined, { execFile: stub('', fail({ code: 1, stderr: 'boom\nmore' })) }), { error: 'boom' });
  assert.deepEqual(await Run.setup('appinsights', 'discover', undefined, { execFile: stub(JSON.stringify([comp()])) }), { ok: true, result: [{ id: 'rg-pricing/pricing-ai', name: 'pricing-ai', detail: 'rg-pricing' }] });
  assert.deepEqual(calls.map(c => c.exe), ['az', 'az', 'az', 'az']);
  assert.deepEqual(await Run.setup('appinsights', 'configure', 'g/a', { execFile: stub('') }), { ok: true, result: { live: { app: 'a', resourceGroup: 'g' } } });
  assert.match((await Run.setup('appinsights', 'configure', '--x', { execFile: stub('') })).error, /not an App Insights app/);
});

// ---- App Insights: the optional gateway-logs workspace picker (setup.extra) ----
const WS = '99999999-8888-4777-8666-555555555555', WS2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SHARED = { sharedKeys: { primarySharedKey: 'fake-primary-key-0001', secondarySharedKey: 'fake-secondary-key-0002' }, primarySharedKey: 'fake-primary-key-0003', secondarySharedKey: 'fake-secondary-key-0004' };
const ws = (o = {}) => ({ name: 'apim-logs', resourceGroup: 'rg-gateway', customerId: WS, location: 'westeurope', sku: { name: 'PerGB2018' }, id: '/subscriptions/fake-sub/resourceGroups/rg-gateway/providers/Microsoft.OperationalInsights/workspaces/apim-logs', ...SHARED, ...o });
const wx = ai.extra[0];

test('the workspace picker is listed as data only, and only for App Insights', () => {
  const l = Run.list().find(s => s.id === 'appinsights');
  assert.deepEqual(l.extra, [{ key: 'workspace', shows: 'workspace', words: wx.words }]);
  assert.equal(JSON.stringify(l).includes('function'), false);
  assert.equal(Run.list().filter(s => s.extra).length, 1);
  assert.equal(wx.words.find, 'Find workspaces'); assert.equal(wx.words.use, 'Use this workspace'); assert.equal(wx.words.label, 'Gateway logs (APIM)');
});
test('workspace discover is the fixed az workspace list argv, with no argument from anyone', () => {
  assert.deepEqual(wx.discover.cmd('ignored; rm -rf').args, ['monitor', 'log-analytics', 'workspace', 'list', '-o', 'json']);
  assert.equal(wx.discover.cmd().file, 'az');
  assert.doesNotMatch(wx.discover.cmd().display, /shared-keys/);
});
test('workspace discover.read takes name, resourceGroup and customerId, and nothing else, whatever the item holds', () => {
  const out = wx.discover.read(JSON.stringify([ws(), ws({ name: 'other', customerId: WS2, resourceGroup: undefined })]));
  assert.deepEqual(out, [{ id: WS, name: 'apim-logs', detail: 'rg-gateway' }, { id: WS2, name: 'other', detail: 'rg-gateway' }]);   // the second: the group from the resource id
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /fake-|sharedKeys|SharedKey|westeurope|PerGB2018|subscriptions/i);
  for (const it of out) assert.deepEqual(Object.keys(it).filter(k => !['id', 'name', 'detail'].includes(k)), []);
});
test('workspace discover.read: one object, any key case, no group, drops items without a GUID customerId, caps at 500', () => {
  assert.deepEqual(wx.discover.read(JSON.stringify({ Name: 'N', CustomerId: WS, ...SHARED })), [{ id: WS, name: 'N' }]);
  assert.deepEqual(wx.discover.read(JSON.stringify([ws({ customerId: 'nope' }), ws({ customerId: '--x' }), 5, null, 'x', {}, ws()])), [{ id: WS, name: 'apim-logs', detail: 'rg-gateway' }]);
  assert.deepEqual(wx.discover.read('[]'), []);
  assert.equal(wx.discover.read(JSON.stringify(Array.from({ length: 700 }, (_, i) => ws({ name: `w${i}` })))).length, 500);
  for (const bad of ['', 'nope', 'null', '7', '"x"']) assert.throws(() => wx.discover.read(bad), /az printed something designc does not recognise/, bad);
});
test('workspace configure: a GUID only, as a patch of the workspace key alone', () => {
  assert.deepEqual(wx.configure(WS), { live: { workspace: WS } });
  for (const p of [wx.configure(WS), wx.configure(WS.toUpperCase())]) assert.equal(I.validate('appinsights', { app: GUID, ...p.live }).ok, true);
  for (const bad of ['', 'x', '--x', WS + ' ', 'rg/name', 'x'.repeat(129), undefined, null, 5, {}, [WS]]) assert.throws(() => wx.configure(bad), /not a Log Analytics workspace ID/, JSON.stringify(bad));
});
test('setup runs the workspace steps through discover:workspace and configure:workspace, and refuses other extra steps', async () => {
  calls.length = 0;
  assert.deepEqual(await Run.setup('appinsights', 'discover:workspace', undefined, { execFile: stub(JSON.stringify([ws()])) }), { ok: true, result: [{ id: WS, name: 'apim-logs', detail: 'rg-gateway' }] });
  assert.deepEqual(calls.map(c => c.argv), [['monitor', 'log-analytics', 'workspace', 'list', '-o', 'json']]);
  assert.equal(calls[0].timeout, 120000);
  assert.deepEqual(await Run.setup('appinsights', 'configure:workspace', WS, { execFile: stub('') }), { ok: true, result: { live: { workspace: WS } } });
  assert.match((await Run.setup('appinsights', 'configure:workspace', '--x', { execFile: stub('') })).error, /not a Log Analytics workspace ID/);
  const n = calls.length;
  for (const step of ['status:workspace', 'probe:workspace', 'discover:nope', 'configure:', 'discover:workspace:x', 'discover:__proto__', 'configure:constructor']) assert.match((await Run.setup('appinsights', step, WS, { execFile: stub('') })).error, /unknown setup step/, step);
  assert.match((await Run.setup('snowflake', 'discover:workspace', undefined, { execFile: stub('') })).error, /unknown setup step/);
  assert.equal(calls.length, n);   // nothing started for a refused step
});
test('the extra picker merges into the existing live block in the card (connectMerge keeps app and resourceGroup)', () => {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'connectview.js'), 'utf8');
  const box = { document: { addEventListener() {}, getElementById: () => null }, esc: x => x, host: {}, console };
  vm.createContext(box); vm.runInContext(src + '\nthis.connectMerge = connectMerge; this.connectSk = connectSk;', box);
  const cfg = { other: 1, calibration: { appinsights: { sampleFile: 'x.json', live: { app: 'claims-ai', resourceGroup: 'rg-claims', days: 7 } }, snowflake: { live: { connection: 'w' } } } };
  const out = JSON.parse(JSON.stringify(box.connectMerge(cfg, 'appinsights', wx.configure(WS).live)));   // through JSON: the vm has its own Object
  assert.deepEqual(out.calibration.appinsights.live, { app: 'claims-ai', resourceGroup: 'rg-claims', days: 7, workspace: WS });
  assert.equal(out.calibration.appinsights.sampleFile, 'x.json'); assert.deepEqual(out.calibration.snowflake, cfg.calibration.snowflake); assert.equal(out.other, 1);
  assert.equal(box.connectSk('appinsights', 'workspace'), 'appinsights:workspace'); assert.equal(box.connectSk('appinsights'), 'appinsights');
});

// ---- New Relic ----
const nr = I.setupOf('newrelic');
test('New Relic commands: fixed argv, the query is one argument, no status step, never a profile', () => {
  assert.deepEqual(nr.probe.cmd().args, ['version']);
  assert.deepEqual(nr.discover.cmd().args, ['nerdgraph', 'query', '{ actor { accounts { id name } } }']);
  assert.equal(nr.status, undefined);
  assert.equal(nr.shows, 'account'); assert.equal(nr.words.find, 'Find accounts'); assert.equal(nr.words.use, 'Use this account');
  assert.equal(Run.list().find(s => s.id === 'newrelic').status, false);
});
test('no setup command of any system runs `newrelic profile list` (it prints credentials), or passes --profile', () => {
  for (const [id, st] of [['snowflake', su], ['appinsights', ai], ['newrelic', nr]]) {
    for (const step of ['probe', 'discover', 'status']) {
      if (!st[step]) continue;
      const c = st[step].cmd('work');
      assert.doesNotMatch(c.args.join(' ') + c.display, /profile/i, `${id} ${step}`);
    }
  }
});
test('New Relic probe.read: the first x.y.z, or a plain error', () => {
  assert.deepEqual(nr.probe.read('newrelic version 0.98.12\n'), { installed: true, version: '0.98.12' });
  assert.deepEqual(nr.probe.read('0.1.2 (commit abc)'), { installed: true, version: '0.1.2' });
  for (const bad of ['', 'hello', '1.2']) assert.throws(() => nr.probe.read(bad), /newrelic printed something designc does not recognise/, bad);
});
test('New Relic discover.read: accounts at the top or under data, string or number ids', () => {
  const accts = [{ id: 1234567, name: 'Acme Prod' }, { id: '7654321', name: 'Acme Test' }];
  const want = [{ id: '1234567', name: 'Acme Prod', detail: 'account 1234567' }, { id: '7654321', name: 'Acme Test', detail: 'account 7654321' }];
  assert.deepEqual(nr.discover.read(JSON.stringify({ actor: { accounts: accts } })), want);
  assert.deepEqual(nr.discover.read(JSON.stringify({ data: { actor: { accounts: accts } } })), want);
  assert.deepEqual(nr.discover.read(JSON.stringify({ actor: { accounts: [] } })), []);
});
test('New Relic discover.read: exactly one account is marked default, several are not', () => {
  assert.deepEqual(nr.discover.read(JSON.stringify({ data: { actor: { accounts: [{ id: 5, name: 'Only' }] } } })), [{ id: '5', name: 'Only', detail: 'account 5', isDefault: true }]);
  assert.deepEqual(nr.discover.read(JSON.stringify({ actor: { accounts: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }] } })).map(a => a.isDefault), [undefined, undefined]);
  assert.equal(nr.discover.read(JSON.stringify({ actor: { accounts: [{ id: 5, name: 'A' }, { id: 'x', name: 'B' }] } }))[0].isDefault, true);   // one left after a bad one is dropped
});
test('New Relic discover.read drops bad ids and names, and refuses other shapes', () => {
  const bad = [{ id: '-1', name: 'a' }, { id: '12a', name: 'a' }, { id: 1.5, name: 'a' }, { id: -3, name: 'a' }, { id: '', name: 'a' }, { id: '1234567890123', name: 'a' }, { id: 9 }, { id: 9, name: '  ' }, { id: 9, name: 7 }, null, 'x', { id: true, name: 'a' }];
  assert.deepEqual(nr.discover.read(JSON.stringify({ actor: { accounts: bad } })), []);
  for (const b of ['', 'nope', 'null', '7', '[]', '{}', '{"actor":{}}', '{"data":{}}', '{"actor":{"accounts":{}}}']) assert.throws(() => nr.discover.read(b), /newrelic printed something designc does not recognise/, b);
  const many = Array.from({ length: 700 }, (_, i) => ({ id: i + 1, name: `a${i}` }));
  assert.equal(nr.discover.read(JSON.stringify({ actor: { accounts: many } })).length, 500);
});
test('New Relic configure: digits only, validated; a leading - and everything else is refused', () => {
  assert.deepEqual(nr.configure('1234567'), { live: { account: '1234567' } });
  assert.deepEqual(nr.configure(42), { live: { account: '42' } });
  assert.equal(I.validate('newrelic', nr.configure('1234567').live).ok, true);
  for (const bad of ['', '-1', '--x', '12a', ' 1', '1 ', '1;2', '1234567890123', undefined, null, {}, -5, 1.5, ['1']]) assert.throws(() => nr.configure(bad), /not a New Relic account id/, JSON.stringify(bad));
});
test('New Relic hint: an API key stderr is "not signed in"; anything else is left alone', () => {
  assert.equal(nr.hint('Error: no API key found for profile default'), 'not signed in: run newrelic profile add in a terminal');
  assert.equal(nr.hint('NEW_RELIC_API_KEY is not set'), 'not signed in: run newrelic profile add in a terminal');
  assert.equal(nr.hint('connection reset'), ''); assert.equal(nr.hint(undefined), '');
});
test('setup runs newrelic: the fixed query, the hint, no --profile', async () => {
  calls.length = 0;
  const ok = await Run.setup('newrelic', 'discover', undefined, { execFile: stub(JSON.stringify({ actor: { accounts: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] } })) });
  assert.equal(ok.result.length, 2);
  assert.deepEqual(calls[0].argv, ['nerdgraph', 'query', '{ actor { accounts { id name } } }']); assert.equal(calls[0].exe, 'newrelic');
  assert.deepEqual(await Run.setup('newrelic', 'discover', undefined, { execFile: stub('', fail({ code: 1, stderr: 'Error: no API key\nmore' })) }), { error: 'not signed in: run newrelic profile add in a terminal' });
  assert.deepEqual(await Run.setup('newrelic', 'discover', undefined, { execFile: stub('', fail({ code: 1, stderr: '\nrate limited\nmore' })) }), { error: 'rate limited' });
  assert.deepEqual(await Run.setup('newrelic', 'probe', undefined, { execFile: stub('', fail({ code: 'ENOENT' }, 'spawn newrelic ENOENT')) }), { notInstalled: true });
  assert.equal((await Run.setup('newrelic', 'status', '1', { execFile: stub('') })).error, 'unknown setup step: status');
});
