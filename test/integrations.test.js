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
