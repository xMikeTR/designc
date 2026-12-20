'use strict';
// `audit scan` runs MSBuild (dotnet) and knip, which execute code the repo supplies. They run only with --trust-repo.
// Fake dotnet and gitleaks on PATH, so no real MSBuild, knip or scanner runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Audit = require('../audit/audit.js');

const AUDIT = path.join(__dirname, '..', 'audit', 'audit.js');
const unix = process.platform !== 'win32';
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...a], { cwd, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); };

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-trust-'));
  const repo = path.join(tmp, 'repo'), bin = path.join(tmp, 'bin'), marker = path.join(tmp, 'dotnet-ran');
  fs.mkdirSync(repo); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(repo, 'App.sln'), '');
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'x');
  // fake dotnet: records that it ran, writes one SARIF file where the build would
  fs.writeFileSync(path.join(bin, 'dotnet'), `#!/bin/sh\ntouch "${marker}"\nprintf '{"runs":[{"tool":{"driver":{"name":"csc"}},"results":[]}]}' > audit-App.sarif\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gitleaks'), `#!/usr/bin/env node\nconst a=process.argv;require('fs').writeFileSync(a[a.indexOf('--report-path')+1],JSON.stringify({version:'2.1.0',runs:[{tool:{driver:{name:'gitleaks'}},results:[]}]}))\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, DESIGNC_GITLEAKS: path.join(bin, 'gitleaks') };
  const scan = (...a) => spawnSync('node', [AUDIT, 'scan', repo, '--out', path.join(tmp, 'out'), ...a], { encoding: 'utf8', env });
  return { tmp, scan, ran: () => fs.existsSync(marker) };
}

test('untrusted repo: dotnet is refused, nothing runs, the message names the opt-in', { skip: !unix && 'fake tools are sh scripts' }, () => {
  const s = setup();
  try {
    const r = s.scan('--tools', 'dotnet');
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /refused: MSBuild/);
    assert.match(r.stderr, /--trust-repo/);
    assert.ok(!s.ran(), 'dotnet did not run');
  } finally { fs.rmSync(s.tmp, { recursive: true, force: true }); }
});

test('--trust-repo: dotnet runs as before', { skip: !unix && 'fake tools are sh scripts' }, () => {
  const s = setup();
  try {
    const r = s.scan('--tools', 'dotnet', '--trust-repo');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(s.ran(), 'dotnet ran');
  } finally { fs.rmSync(s.tmp, { recursive: true, force: true }); }
});

test('untrusted repo: pure-read tools still run and the skipped one is noted in scan.json', { skip: !unix && 'fake tools are sh scripts' }, () => {
  const s = setup();
  try {
    const r = s.scan('--tools', 'dotnet,gitleaks');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /dotnet skipped: not trusted/);
    assert.ok(!s.ran(), 'dotnet did not run');
    const info = JSON.parse(fs.readFileSync(path.join(s.tmp, 'out', 'scan.json'), 'utf8'));
    assert.deepStrictEqual(info.skipped.map(x => x.tool), ['dotnet']);
    assert.ok(info.tools.includes('gitleaks'));
  } finally { fs.rmSync(s.tmp, { recursive: true, force: true }); }
});

test('gateTools: knip is held like dotnet; eslint, jscpd and the security tools are not', () => {
  const quiet = console.error; console.error = () => {};
  try {
    const o = { skipped: [] };
    assert.deepStrictEqual(Audit.gateTools(['eslint', 'jscpd', 'knip', 'gitleaks'], o), ['eslint', 'jscpd', 'gitleaks']);
    assert.deepStrictEqual(o.skipped.map(x => x.tool), ['knip']);
    assert.deepStrictEqual(Audit.gateTools(['dotnet', 'knip', 'eslint'], { 'trust-repo': true }), ['dotnet', 'knip', 'eslint']);
  } finally { console.error = quiet; }
});
