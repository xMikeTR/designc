// Calibration live pull: the fixed command templates (renderer/integrations/), the conversion of CLI output, and the I/O path with an injected runner.
// No real CLI is ever started. Synthetic data only (the sample-registry telemetry files).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const Live = require('../renderer/integrations/index.js');
const Io = require('../calibration-io.js');

const TEL = path.join(__dirname, '..', 'sample-registry', 'telemetry');
const J = f => JSON.parse(fs.readFileSync(path.join(TEL, f), 'utf8'));
const GUID = '00000000-0000-4000-8000-000000000001';
const NOW = Date.UTC(2026, 8, 10, 7, 30);

// az prints the Log Analytics result: columns with types, rows as arrays, values as strings here to exercise the coercion
const table = (rows, cols) => JSON.stringify({ tables: [{ name: 'PrimaryResult', columns: cols.map(c => ({ name: c, type: c === 'duration' ? 'real' : c === 'success' ? 'bool' : c === 'timestamp' ? 'datetime' : 'string' })), rows: rows.map(r => cols.map(c => (c === 'duration' || c === 'success' ? String(r[c]) : r[c] === undefined ? null : r[c]))) }] });
const azOut = () => { const d = J('appinsights-sample.json'); return [table(d.requests, ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName']), table(d.dependencies, ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName', 'type', 'target'])]; };
const snowOut = () => JSON.stringify(J('snowflake-query-history-sample.json').rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'START_TIME' ? v + '.000' : typeof v === 'number' ? String(v) : v]))));
const nrOut = () => [JSON.stringify(J('newrelic-spans-sample.json').spans)];

test('validate: defaults, ranges and strict patterns; no extra keys', () => {
  assert.deepEqual(Live.validate('appinsights', { app: GUID }), { ok: true, cfg: { days: 28, app: GUID } });
  assert.match(Live.validate('appinsights', { app: 'my-app' }).error, /resourceGroup is needed when .*app is a name/);
  assert.equal(Live.validate('appinsights', { app: 'my-app', resourceGroup: 'rg-1' }).ok, true);
  for (const bad of ['a b', 'a;b', 'a$(x)', '', 'x'.repeat(129), "a'b", '--flag ']) assert.equal(Live.validate('appinsights', { app: GUID, resourceGroup: bad }).ok, false, bad);
  assert.match(Live.validate('snowflake', { connection: 'c', days: 0 }).error, /days must be a whole number from 1 to 90/);
  assert.match(Live.validate('snowflake', { connection: 'c', days: 91 }).error, /1 to 90/);
  assert.match(Live.validate('snowflake', { connection: 'c', days: 1.5 }).error, /1 to 90/);
  assert.match(Live.validate('snowflake', { connection: 'c', command: 'rm' }).error, /command is not a setting/);
  assert.match(Live.validate('snowflake', { connection: 'c', args: ['x'] }).error, /args is not a setting/);
  assert.match(Live.validate('newrelic', { account: '12a' }).error, /digits only/);
  assert.deepEqual(Live.validate('newrelic', { account: 123 }).cfg, { days: 28, account: '123', windowMinutes: 10, atHourUtc: 12 });
  assert.match(Live.validate('newrelic', { account: '1', windowMinutes: 61 }).error, /1 to 60/);
  assert.match(Live.validate('newrelic', { account: '1', atHourUtc: 24 }).error, /0 to 23/);
  assert.match(Live.validate('snowflake', 'x').error, /must be an object/);
});

test('plan: the exact command lines (display form)', () => {
  const ai = Live.plan('appinsights', { app: 'my-app', resourceGroup: 'rg-1', days: 7 });
  assert.equal(ai.length, 2);
  assert.deepEqual(ai[0].args.slice(0, 9), ['monitor', 'app-insights', 'query', '--apps', 'my-app', '-g', 'rg-1', '--offset', '7d']);
  assert.equal(ai[0].file, 'az');
  assert.match(ai[0].display, /^az monitor app-insights query --apps my-app -g rg-1 --offset 7d --analytics-query "requests \| project id, operation_Id, operation_ParentId, timestamp, name, duration, resultCode, success, cloud_RoleName \| take 500000" -o json$/);
  assert.match(ai[1].args[ai[1].args.indexOf('--analytics-query') + 1], /^dependencies \| project .*, type, target \| take 500000$/);
  assert.ok(!Live.plan('appinsights', { app: GUID })[0].args.includes('-g'));   // a GUID needs no resource group

  const sf = Live.plan('snowflake', { connection: 'work' }, { warehouses: ['pricing_wh', 'Other_WH', 'pricing_wh'] });
  assert.equal(sf.length, 1);
  assert.deepEqual(sf[0].args.slice(0, 7), ['sql', '-c', 'work', '--format', 'JSON', '--silent', '--enhanced-exit-codes']);
  assert.equal(sf[0].args[7], '-q');
  assert.match(sf[0].args[8], /FROM SNOWFLAKE\.ACCOUNT_USAGE\.QUERY_HISTORY WHERE START_TIME >= DATEADD\(day, -28, CURRENT_TIMESTAMP\(\)\) AND WAREHOUSE_NAME IN \('OTHER_WH', 'PRICING_WH'\) LIMIT 200000$/);
  assert.ok(!/WAREHOUSE_NAME IN/.test(Live.plan('snowflake', { connection: 'work' })[0].args[8]));
  assert.ok(!/WAREHOUSE_NAME IN/.test(Live.plan('snowflake', { connection: 'work' }, { warehouses: ["x'; DROP TABLE t; --"] })[0].args[8]));   // a name outside the pattern drops the narrowing, it is never quoted in

  const nr = Live.plan('newrelic', { account: 42, days: 3, windowMinutes: 5, atHourUtc: 23, profile: 'work' }, { services: ['pricing-api'] }, { now: NOW });
  assert.equal(nr.length, 3);
  assert.deepEqual(nr[0].args.slice(0, 9), ['nrql', 'query', '--accountId', '42', '--profile', 'work', '--format', 'JSON', '--query']);
  assert.match(nr[0].args[9], /^SELECT `id`, .*`http\.url` FROM Span WHERE `service\.name` IN \('pricing-api'\) LIMIT MAX SINCE '2026-09-09 23:00:00' UNTIL '2026-09-09 23:05:00' WITH TIMEZONE 'UTC'$/);
  assert.match(nr[2].args[9], /SINCE '2026-09-07 23:00:00' UNTIL '2026-09-07 23:05:00'/);
  assert.equal(Live.plan('newrelic', { account: 42 }, {}, { now: NOW }).length, 28);
  assert.match(Live.summary(nr), /\.\.\.and 2 more calls like it, for other days$/);
  assert.equal(Live.summary(ai.slice(0, 1)), ai[0].display);
  assert.throws(() => Live.plan('snowflake', { connection: 'a b' }), /connection/);
});

test('read: App Insights tables, strings coerced by column type, calibrates like the file export', () => {
  const d = Live.read('appinsights', azOut());
  assert.equal(d.requests.length, J('appinsights-sample.json').requests.length);
  assert.strictEqual(d.requests[0].duration, J('appinsights-sample.json').requests[0].duration);
  assert.strictEqual(d.requests[0].success, true);
  assert.equal(Live.count('appinsights', d), d.requests.length + d.dependencies.length);
  assert.throws(() => Live.read('appinsights', ['{}', '{}']), /no result table/);
  assert.throws(() => Live.read('appinsights', ['nope', '{}']), /did not print JSON/);
  const ts = Live.read('appinsights', [JSON.stringify({ tables: [{ columns: [{ name: 'duration', type: 'timespan' }], rows: [['00:00:01.5000000'], ['1.00:00:00']] }] }), JSON.stringify({ tables: [{ columns: [], rows: [] }] })]);
  assert.deepEqual(ts.requests.map(r => r.duration), [1500, 86400000]);
});

// ---- gateway logs: a Log Analytics workspace next to the App Insights app ----
const WS = '99999999-8888-4777-8666-555555555555';
const GWROW = { TimeGenerated: '2026-09-01T08:00:00Z', ApiId: 'quotes-api', OperationId: 'get-quote', CorrelationId: 'c-1', ResponseCode: 200, BackendResponseCode: 200, TotalTime: 30, BackendTime: 20, IsRequestSuccess: true };
test('validate: the workspace is a GUID, nothing else, and is a known key', () => {
  assert.deepEqual(Live.validate('appinsights', { app: GUID, workspace: WS }), { ok: true, cfg: { days: 28, app: GUID, workspace: WS } });
  assert.equal(Live.validate('appinsights', { app: GUID, workspace: WS.toUpperCase() }).ok, true);
  for (const bad of ['', 'my-workspace', '--flag', '-' + WS, WS + ' x', WS + ';ls', 5, null, {}, [WS]]) assert.match(Live.validate('appinsights', { app: GUID, workspace: bad }).error, /calibration\.appinsights\.live\.workspace must be the Log Analytics workspace ID \(a GUID\)/, JSON.stringify(bad));
  assert.match(Live.validate('snowflake', { connection: 'c', workspace: WS }).error, /workspace is not a setting/);
});
test('plan: without a workspace the two commands are unchanged; with one a third, the gateway query, follows', () => {
  const two = Live.plan('appinsights', { app: 'my-app', resourceGroup: 'rg-1', days: 7 });
  assert.equal(two.length, 2);
  const three = Live.plan('appinsights', { app: 'my-app', resourceGroup: 'rg-1', days: 7, workspace: WS });
  assert.equal(three.length, 3);
  assert.deepEqual(three.slice(0, 2), two);   // byte for byte
  assert.deepEqual(three[2].args, ['monitor', 'log-analytics', 'query', '-w', WS, '--timespan', 'P7D', '--analytics-query', 'ApiManagementGatewayLogs | project TimeGenerated, ApiId, OperationId, CorrelationId, ResponseCode, BackendResponseCode, TotalTime, BackendTime, IsRequestSuccess | take 500000', '-o', 'json']);
  assert.equal(three[2].file, 'az');
  assert.equal(three[2].display, `az monitor log-analytics query -w ${WS} --timespan P7D --analytics-query "ApiManagementGatewayLogs | project TimeGenerated, ApiId, OperationId, CorrelationId, ResponseCode, BackendResponseCode, TotalTime, BackendTime, IsRequestSuccess | take 500000" -o json`);
  assert.ok(Live.plan('appinsights', { app: GUID, workspace: WS, days: 90 })[2].args.includes('P90D'));
});
test('summary: the approval text shows the gateway command in full as well', () => {
  const s = Live.summary(Live.plan('appinsights', { app: GUID, workspace: WS }));
  assert.match(s, /^az monitor app-insights query --apps 0{8}-.*requests \|/);
  assert.ok(s.includes(`az monitor log-analytics query -w ${WS} --timespan P28D --analytics-query "ApiManagementGatewayLogs | project `));
  assert.match(s, /\.\.\.and 1 more call like it, for other days$/);
  assert.equal(Live.summary(Live.plan('appinsights', { app: GUID })).includes('log-analytics'), false);
});
test('read: gateway logs as an array of rows (typed JSON or strings coerced), or as {tables}; count and notes include them', () => {
  const [rq, dp] = azOut();
  const a = Live.read('appinsights', [rq, dp, JSON.stringify([GWROW, { ...GWROW, ResponseCode: '502', TotalTime: '7', IsRequestSuccess: 'false', TableName: 'PrimaryResult' }, 5, null, [1]])]);
  assert.equal(a.gatewayLogs.length, 2);
  assert.deepEqual(a.gatewayLogs[0], GWROW);
  assert.strictEqual(a.gatewayLogs[1].ResponseCode, 502); assert.strictEqual(a.gatewayLogs[1].TotalTime, 7); assert.strictEqual(a.gatewayLogs[1].IsRequestSuccess, false);
  const cols = Object.keys(GWROW), types = { TimeGenerated: 'datetime', ResponseCode: 'int', BackendResponseCode: 'int', TotalTime: 'long', BackendTime: 'long', IsRequestSuccess: 'bool' };
  const t = Live.read('appinsights', [rq, dp, JSON.stringify({ tables: [{ name: 'PrimaryResult', columns: cols.map(name => ({ name, type: types[name] || 'string' })), rows: [cols.map(c => String(GWROW[c]))] }] })]);
  assert.deepEqual(t.gatewayLogs, [GWROW]);
  assert.equal(Live.count('appinsights', a), a.requests.length + a.dependencies.length + 2);
  assert.deepEqual(Live.read('appinsights', [rq, dp, '[]']).gatewayLogs, []);
  assert.throws(() => Live.read('appinsights', [rq, dp, '{}']), /no result table/);
  assert.throws(() => Live.read('appinsights', [rq, dp, 'nope']), /did not print JSON/);
  const big = JSON.stringify(Array.from({ length: 500000 }, () => ({ ApiId: 'a' })));
  assert.deepEqual(Live.notes('appinsights', [table([], ['id']), table([], ['id']), big]), ['gatewayLogs truncated at 500,000 rows: lower days']);
});
test('read without a workspace has no gatewayLogs key at all', () => {
  assert.equal('gatewayLogs' in Live.read('appinsights', azOut()), false);
  assert.equal(Live.count('appinsights', Live.read('appinsights', azOut())), Live.read('appinsights', azOut()).requests.length + Live.read('appinsights', azOut()).dependencies.length);
});

test('read: Snowflake rows, upper-case keys, numbers and times coerced', () => {
  const rows = Live.read('snowflake', snowOut());
  assert.strictEqual(rows[0].EXECUTION_TIME, J('snowflake-query-history-sample.json').rows[0].EXECUTION_TIME);
  assert.equal(rows[0].START_TIME, '2026-09-01T08:39:18.000Z');
  const odd = Live.read('snowflake', JSON.stringify([{ warehouse_name: 'W', start_time: '2026-09-01T08:00:00+02:00', execution_time: null }, { WAREHOUSE_NAME: 'W', START_TIME: 1788249600 }]));
  assert.equal(odd[0].WAREHOUSE_NAME, 'W'); assert.equal(odd[0].START_TIME, '2026-09-01T06:00:00.000Z'); assert.equal(odd[1].START_TIME, '2026-09-01T08:00:00.000Z');
  assert.throws(() => Live.read('snowflake', '{"a":1}'), /no list of rows/);
});

test('read: New Relic results concatenate, nested attributes flatten to dotted keys, a full window and the sample are noted', () => {
  const nested = JSON.stringify([{ id: 'a', trace: { id: 't' }, duration: { ms: 5 }, 'service.name': 's' }]);
  const spans = Live.read('newrelic', [nested, '[]', JSON.stringify([{ id: 'b', 'trace.id': 't2' }])]);
  assert.deepEqual(spans[0], { id: 'a', 'trace.id': 't', 'duration.ms': 5, 'service.name': 's' });
  assert.equal(spans.length, 2);
  const full = JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ id: String(i) })));
  const n = Live.notes('newrelic', [full, '[]'], { windowMinutes: 10, atHourUtc: 12 });
  assert.equal(n[0], 'a sample, not every span: 2 windows of 10 minutes at 12:00 UTC, one per day');
  assert.equal(n[1], '1 window full at 5,000 rows: lower windowMinutes');
  const big = table(Array.from({ length: 500000 }, () => ({})), ['id']);
  assert.match(Live.notes('appinsights', [big, table([], ['id'])])[0], /^requests truncated at 500,000 rows: lower days$/);
});

// ---- the I/O path ----
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dc-live-'));
const EL = (key, kind, props = {}) => ({ key, kind, name: key, props });
const ELS = [EL('pricingApi', 'service', { 'd.telemetry.service': 'pricing-api' }), EL('bff', 'service', { 'd.telemetry.service': 'quote-ui-bff' }), EL('pricingWh', 'snowflake', { 'd.telemetry.warehouse': 'PRICING_WH' }), EL('importRun', 'job', { 'd.telemetry.query_tag': 'import-run' })];
const runner = outs => { const calls = []; const run = async (file, args, o) => { calls.push({ file, args, timeout: o.timeout }); const out = outs.shift(); if (out instanceof Error) throw out; return { stdout: out }; }; run.calls = calls; return run; };
const SET = { calibration: { appinsights: { live: { app: GUID } }, snowflake: { live: { connection: 'work', days: 14 } }, newrelic: { live: { account: '7', days: 2 } } } };

test('refresh live with a workspace: three commands, the approval lists the gateway command, and the gateway rows calibrate the apim element', async () => {
  const root = tmp(), shown = [], set = { calibration: { appinsights: { live: { app: GUID, workspace: WS } } } };
  const gw = JSON.stringify([{ ...GWROW, ApiId: 'quotes-api' }, { ...GWROW, CorrelationId: 'c-2', TotalTime: 50, BackendTime: 30 }]);
  const run = runner([...azOut(), gw]);
  const els = [...ELS, EL('gw', 'apim', { 'd.telemetry.apim.api': 'quotes-api' })];
  const r = await Io.refresh(root, set, 'appinsights', els, [], { live: true, run, approve: async d => { shown.push(d); return null; } });
  assert.equal(r.error, undefined, JSON.stringify(r));
  assert.deepEqual(run.calls.map(c => c.args.slice(0, 3).join(' ')), ['monitor app-insights query', 'monitor app-insights query', 'monitor log-analytics query']);
  assert.ok(shown[0].includes(`az monitor log-analytics query -w ${WS} `));
  const live = JSON.parse(fs.readFileSync(path.join(root, 'telemetry/appinsights-live.json'), 'utf8'));
  assert.equal(live.gatewayLogs.length, 2);
  assert.equal(r.live.n, live.requests.length + live.dependencies.length + 2);
  assert.ok(r.file.elements.gw && r.file.elements.gw.latency, 'the gateway element is measured: ' + JSON.stringify(r.file.elements));
});
test('refresh live: the CLI output is written to telemetry/<source>-live.json and calibrated; approval sees the exact command', async () => {
  const root = tmp(), run = runner(azOut()), shown = [];
  const r = await Io.refresh(root, SET, 'appinsights', ELS, [], { live: true, run, approve: async d => { shown.push(d); return null; } });
  assert.equal(r.error, undefined);
  assert.equal(run.calls.length, 2); assert.equal(run.calls[0].file, 'az'); assert.equal(run.calls[0].timeout, 11 * 60000);
  assert.match(shown[0], /^az monitor app-insights query --apps 0{8}-/);
  const live = JSON.parse(fs.readFileSync(path.join(root, 'telemetry/appinsights-live.json'), 'utf8'));
  assert.ok(Array.isArray(live.requests) && Array.isArray(live.dependencies));
  assert.equal(r.file.source.file, 'appinsights-live.json'); assert.equal(r.live.days, 28); assert.ok(r.live.n > 0);
  assert.ok(r.file.elements.pricingApi.latency.n > 0);
  assert.ok(fs.existsSync(path.join(root, 'play/calibration/appinsights.json')));
  assert.equal(Io.detect(root).found.appinsights.file, 'telemetry/appinsights-live.json');   // the zero-config detection sniffs the written file
  assert.deepEqual(Io.load(root, SET).live.sort(), ['appinsights', 'newrelic', 'snowflake']);
  assert.deepEqual(Io.load(root, {}).live, []);
});

test('refresh live: Snowflake and New Relic (a sample; notes travel into the calibration file)', async () => {
  const root = tmp();
  const s = await Io.refresh(root, SET, 'snowflake', ELS, [], { live: true, run: runner([snowOut()]) });
  assert.equal(s.error, undefined); assert.ok(s.file.elements.pricingWh.queryTime.n > 0); assert.equal(Io.detect(root).found.snowflake.file, 'telemetry/snowflake-live.json');
  const run = runner([nrOut()[0], '[]']);
  const n = await Io.refresh(root, SET, 'newrelic', ELS, [], { live: true, run });
  assert.equal(n.error, undefined); assert.equal(run.calls.length, 2); assert.equal(run.calls[0].timeout, 5 * 60000);
  assert.equal(n.file.source.kind, 'newrelic'); assert.match(n.file.source.notes[0], /^a sample, not every span: 2 windows/);
  assert.equal(Io.detect(root).found.newrelic.file, 'telemetry/newrelic-live.json');
});

test('refresh live: the CLI is missing, the files are used and the note says so; with no files it is an error', async () => {
  const root = tmp(); fs.mkdirSync(path.join(root, 'telemetry'));
  const enoent = () => Object.assign(new Error('spawn az ENOENT'), { code: 'ENOENT' });
  const none = await Io.refresh(root, SET, 'appinsights', ELS, [], { live: true, run: runner([enoent()]) });
  assert.equal(none.error, 'az is not installed and there is no appinsights export in telemetry/');
  fs.copyFileSync(path.join(TEL, 'appinsights-sample.json'), path.join(root, 'telemetry', 'appinsights-sample.json'));
  const r = await Io.refresh(root, SET, 'appinsights', ELS, [], { live: true, run: runner([enoent()]) });
  assert.equal(r.error, undefined); assert.equal(r.note, 'az is not installed; using telemetry/ files'); assert.equal(r.live, undefined); assert.equal(r.file.source.file, 'appinsights-sample.json');
  assert.ok(!fs.existsSync(path.join(root, 'telemetry/appinsights-live.json')));
});

test('refresh live: a failing CLI shows its first stderr line, capped; bad output writes nothing', async () => {
  const root = tmp();
  const fail = Object.assign(new Error('Command failed'), { code: 2, stderr: '\n  ERROR: The subscription is disabled\nmore\n' });
  assert.equal((await Io.refresh(root, SET, 'appinsights', ELS, [], { live: true, run: runner([fail]) })).error, 'az: ERROR: The subscription is disabled');
  const login = Object.assign(new Error('Command failed'), { code: 2, stderr: 'ERROR: Please run az login\n' });   // a known stderr: the system's hint
  assert.equal((await Io.refresh(root, SET, 'appinsights', ELS, [], { live: true, run: runner([login]) })).error, 'az: not signed in: run az login in a terminal');
  const long = Object.assign(new Error('x'), { code: 1, stderr: 'E'.repeat(900) });
  assert.equal((await Io.refresh(root, SET, 'snowflake', ELS, [], { live: true, run: runner([long]) })).error.length, 'snow: '.length + 300);
  assert.match((await Io.refresh(root, SET, 'snowflake', ELS, [], { live: true, run: runner(['not json']) })).error, /snow did not print JSON/);
  assert.ok(!fs.existsSync(path.join(root, 'telemetry')));
});

test('refresh live: a known stderr shows the system hint in place of the raw line', async () => {
  const root = tmp();
  const denied = Object.assign(new Error('Command failed'), { code: 1, stderr: "002003 (02000): SQL compilation error:\nObject 'SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY' does not exist or not authorized.\n" });
  assert.equal((await Io.refresh(root, SET, 'snowflake', ELS, [], { live: true, run: runner([denied]) })).error,
    'snow: cannot read SNOWFLAKE.ACCOUNT_USAGE: ask for a SNOWFLAKE database role, or set calibration.snowflake.live.history to information_schema (last 7 days)');
  assert.ok(!fs.existsSync(path.join(root, 'telemetry')));
});

test('refresh live: a declined gate runs nothing; a bad config value runs nothing; without live the old path is unchanged', async () => {
  const root = tmp(), run = runner([]);
  const d = await Io.refresh(root, SET, 'appinsights', ELS, [], { live: true, run, approve: async () => 'Blocked.' });
  assert.equal(d.error, 'Blocked.'); assert.equal(d.blocked, true); assert.equal(run.calls.length, 0);
  const bad = { calibration: { snowflake: { live: { connection: 'x; rm -rf /' } } } };
  const b = await Io.refresh(root, bad, 'snowflake', ELS, [], { live: true, run, approve: async () => { throw new Error('should not be asked'); } });
  assert.match(b.error, /connection must be/); assert.equal(run.calls.length, 0);
  const nolive = await Io.refresh(root, { calibration: { snowflake: {} } }, 'snowflake', ELS, [], { live: true, run });
  assert.match(nolive.error, /live is not set/);
  const plain = await Io.refresh(root, SET, 'snowflake', ELS, []);   // no live flag: no run, no export
  assert.match(plain.error, /^No snowflake export/); assert.equal(run.calls.length, 0);
  const huge = await Io.refresh(root, SET, 'snowflake', ELS, [], { live: true, run: runner([JSON.stringify(Array.from({ length: 90000 }, () => ({ QUERY_ID: 'q'.repeat(250) })))]) });
  assert.match(huge.error, /over the 20 MB limit: lower days/);
});

test('trust-settings: a live block is a program item for the calibrationLive feature and changes the hash', () => {
  const TS = require('../trust-settings.js');
  const p = TS.plan(SET);
  assert.deepEqual(p.items.filter(i => i.feature === 'calibrationLive').map(i => i.key).sort(), ['calibration.appinsights', 'calibration.newrelic', 'calibration.snowflake']);
  assert.equal(TS.pending(p, 'calibrationLive', 'calibration.snowflake').length, 1);
  assert.equal(TS.pending(p, 'calibrationLive', 'calibration.appinsights')[0].kind, 'program');
  assert.notEqual(TS.hash(SET), TS.hash({ calibration: { appinsights: { sampleFile: 'x' } } }));
  assert.notEqual(TS.hash(SET), TS.hash({ calibration: { ...SET.calibration, appinsights: { live: { app: GUID, workspace: WS } } } }));   // adding a gateway workspace asks again
  assert.notEqual(TS.hash(SET), TS.hash({ calibration: { ...SET.calibration, snowflake: { live: { connection: 'other' } } } }));
  assert.equal(TS.hash({ calibration: { snowflake: { sampleFile: 'a.json' } } }), TS.hash({}));   // a sample file alone is not sensitive
});
