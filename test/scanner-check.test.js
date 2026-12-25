// Set up's scanner check: a version call per scanner, never in the opened folder, never raw output.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { check } = require('../audit/scanner-check.js');

const fake = (dir, name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'designc-sc-'));
const posix = process.platform !== 'win32';

test('installed (version parsed), missing and failing scanners are told apart', { skip: !posix }, async () => {
  const d = tmp();
  const env = { ...process.env, DESIGNC_GITLEAKS: fake(d, 'g', 'echo "v8.18.2 secret-banner"'), DESIGNC_OSV_SCANNER: path.join(d, 'nope'), DESIGNC_SEMGREP: fake(d, 's', 'echo boom >&2; exit 3') };
  const r = await check({ env });
  assert.deepEqual(r[0], { tool: 'gitleaks', state: 'installed', version: '8.18.2' });
  assert.deepEqual(r[1], { tool: 'osv', state: 'missing' });
  assert.deepEqual(r[2], { tool: 'semgrep', state: 'failed', reason: 'exited with code 3' });
});

test('an installed program that prints no version number is still installed, without a version', { skip: !posix }, async () => {
  const d = tmp();
  const r = await check({ env: { ...process.env, DESIGNC_GITLEAKS: fake(d, 'g', 'echo hello'), DESIGNC_OSV_SCANNER: fake(d, 'o', 'echo hello'), DESIGNC_SEMGREP: fake(d, 's', 'echo hello') } });
  assert.deepEqual(r.map(x => x.state), ['installed', 'installed', 'installed']);
  assert.ok(r.every(x => x.version === undefined));
});

test('the runner gets the version argument, a timeout, the home folder as cwd, and semgrep makes no update check', async () => {
  const calls = [];
  const run = async (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { stdout: '1.2.3', stderr: '' }; };
  const r = await check({ env: { PATH: '/bin' }, run });
  assert.deepEqual(r.map(x => x.version), ['1.2.3', '1.2.3', '1.2.3']);
  assert.deepEqual(calls.map(c => [c.cmd, c.args]), [['gitleaks', ['version']], ['osv-scanner', ['--version']], ['semgrep', ['--version']]]);
  for (const c of calls) { assert.equal(c.opts.cwd, os.homedir()); assert.equal(c.opts.windowsHide, true); assert.ok(c.opts.timeout >= 10000 && c.opts.timeout <= 30000); }
  assert.equal(calls[2].opts.env.SEMGREP_ENABLE_VERSION_CHECK, '0');
  assert.equal(calls[0].opts.env.SEMGREP_ENABLE_VERSION_CHECK, undefined);
});

test('a timeout is a failure with a plain reason, and a program that cannot start says so', async () => {
  const run = async (cmd) => { throw Object.assign(new Error('x'), cmd === 'gitleaks' ? { killed: true } : { code: 'EACCES' }); };
  const r = await check({ env: {}, run });
  assert.equal(r[0].reason, 'did not answer in 20 seconds');
  assert.equal(r[1].reason, 'could not start (EACCES)');
});

test('the DESIGNC_* variables name the program to run', async () => {
  const seen = [];
  await check({ env: { DESIGNC_GITLEAKS: '/x/gl', DESIGNC_OSV_SCANNER: '/x/osv', DESIGNC_SEMGREP: '/x/sg' }, run: async cmd => { seen.push(cmd); return { stdout: '' }; } });
  assert.deepEqual(seen, ['/x/gl', '/x/osv', '/x/sg']);
});
