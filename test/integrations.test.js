// Integration registry (renderer/integrations/) and the main-side runner (integrations.js). Nothing is ever started: execFile is a stub.
// Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const I = require('../renderer/integrations/index.js');
const Run = require('../integrations.js');

const GUID = '00000000-0000-4000-8000-000000000001';
const RAW = { appinsights: { app: GUID }, snowflake: { connection: 'work' }, newrelic: { account: 42, days: 2 } };
const NOW = Date.UTC(2026, 8, 10, 7, 30);

test('every registry entry has the contract fields and a distinct program', () => {
  assert.deepEqual(I.list().map(s => s.id).sort(), ['appinsights', 'newrelic', 'snowflake']);
  for (const s of I.list()) {
    assert.equal(typeof s.id, 'string'); assert.equal(typeof s.label, 'string'); assert.equal(typeof s.exe, 'string');
    assert.ok(Array.isArray(s.keys) && s.keys.includes('days')); assert.equal(typeof s.limits, 'object'); assert.ok(s.timeout > 0);
    for (const f of ['validate', 'query', 'read', 'count', 'notes']) assert.equal(typeof s[f], 'function', `${s.id}.${f}`);
    assert.equal(I.get(s.id), s);
  }
  assert.equal(new Set(I.exes()).size, 3); assert.deepEqual(I.exes().sort(), ['az', 'newrelic', 'snow']);
  assert.equal(I.get('nope'), null); assert.equal(I.get('toString'), null);
  assert.deepEqual(I.EXE, { snowflake: 'snow', appinsights: 'az', newrelic: 'newrelic' });
});

test('the facade plan is the per-system query', () => {
  const mapped = { warehouses: ['wh'], services: ['svc'] };
  for (const s of I.list()) {
    const v = s.validate(RAW[s.id]); assert.equal(v.ok, true);
    assert.deepEqual(I.plan(s.id, RAW[s.id], mapped, { now: NOW }), s.query(v.cfg, mapped, { now: NOW }));
    assert.equal(I.timeoutOf(s.exe), s.timeout);
  }
  assert.equal(I.timeoutOf('other'), 5 * 60000);
  assert.match(I.validate('nope', {}).error, /^unknown calibration source: nope$/);
});

test('run refuses a program that is not registered, and starts nothing', async () => {
  let started = 0; const execFile = () => { started++; };
  await assert.rejects(Run.run('rm', [], { timeout: 1, execFile }), /not an integration program/);
  await assert.rejects(Run.run('bash', ['-c', 'x'], { timeout: 1, execFile }), /not an integration program/);
  assert.equal(started, 0);
  const r = await Run.run('snow', ['x'], { timeout: 1, execFile: (exe, argv, o, cb) => { assert.equal(exe, 'snow'); cb(null, 'out', ''); } });
  assert.deepEqual(r, { stdout: 'out' });
});

test('cliPath: only az on Windows is rewritten', () => {
  const sep = path.delimiter, dir = path.join('az', 'wbin');
  assert.deepEqual(Run.cliPath('az', ['x'], { platform: 'linux', env: {}, exists: () => true }), ['az', ['x']]);
  assert.deepEqual(Run.cliPath('snow', ['x'], { platform: 'win32', env: {}, exists: () => true }), ['snow', ['x']]);
  const env = { PATH: `${'other'}${sep}${dir}` };
  assert.deepEqual(Run.cliPath('az', ['a', 'b'], { platform: 'win32', env, exists: p => p === path.join(dir, 'az.cmd') || p === path.join(dir, '..', 'python.exe') }),
    [path.join(dir, '..', 'python.exe'), ['-IBm', 'azure.cli', 'a', 'b']]);
  assert.deepEqual(Run.cliPath('az', ['a'], { platform: 'win32', env: { PATH: dir }, exists: () => false }), ['az', ['a']]);
});

// ---- Snowflake live.history: ACCOUNT_USAGE (default) or INFORMATION_SCHEMA, explicit, never a retry ----
const sf = I.get('snowflake');
const sqlOf = cfg => sf.query(cfg, { warehouses: ['pricing_wh'] })[0].args.at(-1);
test('snowflake history: an enum, default account_usage, and information_schema keeps 7 days at most', () => {
  assert.equal(I.validate('snowflake', { connection: 'work' }).cfg.history, 'account_usage');
  assert.equal(I.validate('snowflake', { connection: 'work', history: 'information_schema', days: 7 }).cfg.history, 'information_schema');
  assert.match(I.validate('snowflake', { connection: 'work', history: 'nope' }).error, /calibration\.snowflake\.live\.history must be account_usage or information_schema$/);
  assert.equal(I.validate('snowflake', { connection: 'work', history: 'information_schema', days: 8 }).error, 'calibration.snowflake.live.days must be 7 or less with history information_schema (Snowflake keeps 7 days there)');
  assert.equal(I.validate('snowflake', { connection: 'work', history: 'information_schema' }).cfg.days, 7);   // no days set: 7 there, not the default 28
  assert.equal(I.validate('snowflake', { connection: 'work', days: 30 }).ok, true);
});
test('snowflake query: the INFORMATION_SCHEMA SQL is exact, the ACCOUNT_USAGE SQL is unchanged', () => {
  const cols = 'QUERY_ID, QUERY_TYPE, WAREHOUSE_NAME, WAREHOUSE_SIZE, QUERY_TAG, START_TIME, TOTAL_ELAPSED_TIME, EXECUTION_TIME, COMPILATION_TIME, QUEUED_PROVISIONING_TIME, EXECUTION_STATUS';
  assert.equal(sqlOf({ connection: 'work', days: 3, history: 'information_schema' }),
    `SELECT ${cols} FROM TABLE(INFORMATION_SCHEMA.QUERY_HISTORY(END_TIME_RANGE_START => DATEADD(day, -3, CURRENT_TIMESTAMP()), END_TIME_RANGE_END => CURRENT_TIMESTAMP(), RESULT_LIMIT => 10000)) WHERE WAREHOUSE_NAME IN ('PRICING_WH')`);
  assert.ok(!/ WHERE /.test(sf.query({ connection: 'work', days: 3, history: 'information_schema' })[0].args.at(-1)));
  assert.equal(sqlOf({ connection: 'work', days: 28, history: 'account_usage' }),
    `SELECT ${cols} FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY WHERE START_TIME >= DATEADD(day, -28, CURRENT_TIMESTAMP()) AND WAREHOUSE_NAME IN ('PRICING_WH') LIMIT 200000`);
  assert.equal(sqlOf({ connection: 'work', days: 28 }), sqlOf({ connection: 'work', days: 28, history: 'account_usage' }));
});
test('snowflake read: a lower-case execution status becomes SUCCESS, upper case is untouched', () => {
  const rows = sf.read(JSON.stringify([{ QUERY_ID: 'a', EXECUTION_STATUS: 'success' }, { QUERY_ID: 'b', EXECUTION_STATUS: 'SUCCESS' }, { QUERY_ID: 'c', EXECUTION_STATUS: 'failed_with_error' }, { QUERY_ID: 'd' }]));
  assert.deepEqual(rows.map(r => r.EXECUTION_STATUS), ['SUCCESS', 'SUCCESS', 'FAILED_WITH_ERROR', undefined]);
});
test('snowflake notes: the information_schema scope note, and the truncation limit of each source', () => {
  const rows = n => JSON.stringify(Array.from({ length: n }, (_, i) => ({ QUERY_ID: String(i) })));
  assert.deepEqual(sf.notes(rows(2), {}), []);
  assert.deepEqual(sf.notes(rows(2), { history: 'information_schema' }), ['information_schema: the last 7 days of your own queries, plus warehouses your role can MONITOR']);
  assert.deepEqual(sf.notes(rows(10000), { history: 'information_schema' }).slice(1), ['truncated at 10,000 rows: lower days']);
  assert.deepEqual(sf.notes(rows(10000), { history: 'account_usage' }), []);
  assert.deepEqual(sf.notes(rows(200000), { history: 'account_usage' }), ['truncated at 200,000 rows: lower days']);
});
test('snowflake hint: ACCOUNT_USAGE not reachable points at history information_schema', () => {
  const h = 'cannot read SNOWFLAKE.ACCOUNT_USAGE: ask for a SNOWFLAKE database role, or set calibration.snowflake.live.history to information_schema (last 7 days)';
  assert.equal(I.setupOf('snowflake').hint("SQL compilation error: Database 'SNOWFLAKE' does not exist or not authorized. ACCOUNT_USAGE"), h);
  assert.equal(I.setupOf('snowflake').hint('Schema SNOWFLAKE.ACCOUNT_USAGE is not authorized'), h);
  assert.equal(I.setupOf('snowflake').hint('something else'), ''); assert.equal(I.setupOf('snowflake').hint(undefined), '');
});
