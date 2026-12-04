'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Auth = require('../recorder/auth.js');

const base = 'http://localhost:5174';
const good = (over = {}) => JSON.stringify({ kind: 'designc.auth/1', origin: base, savedAt: 'now', storageState: { cookies: [], origins: [] }, sessionStorage: { k: 'v' }, ...over });
const tok = (secret, target, expiresOn, type = 'AccessToken') => JSON.stringify({ credentialType: type, target, expiresOn: String(expiresOn), secret });
const NOW = 1000000;

test('parse accepts a good file', () => {
  const a = Auth.parse(good(), base + '/x', 'f');
  assert.strictEqual(a.origin, base);
  assert.deepStrictEqual(a.sessionStorage, { k: 'v' });
});
test('parse rejects non-JSON, wrong kind, missing storageState', () => {
  assert.throws(() => Auth.parse('nope', base, 'f'), /not JSON/);
  assert.throws(() => Auth.parse(good({ kind: 'x' }), base, 'f'), /not a designc\.auth\/1/);
  assert.throws(() => Auth.parse(good({ storageState: undefined }), base, 'f'), /no storageState/);
});
test('parse names an origin mismatch, port-only included', () => {
  assert.throws(() => Auth.parse(good(), 'http://localhost:5175', 'f'), /saved for http:\/\/localhost:5174, this run is http:\/\/localhost:5175.*port included/);
  assert.throws(() => Auth.parse(good(), 'https://localhost:5174', 'f'), /saved for/);
});
test('parse rejects non-string sessionStorage values', () => {
  assert.throws(() => Auth.parse(good({ sessionStorage: { k: 1 } }), base, 'f'), /not a string/);
});
test('load reports an unreadable file', () => {
  assert.throws(() => Auth.load('/no/such/file.json', base), /cannot read the auth file/);
});

test('restoreScript sets only missing keys and only on its origin', () => {
  const store = new Map([['a', 'old']]);
  const run = origin => {
    global.location = { origin };
    global.sessionStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, v) };
    Auth.restoreScript({ origin: base, entries: { a: 'new', b: 'B' } });
  };
  run('http://other');
  assert.strictEqual(store.has('b'), false);
  run(base);
  assert.strictEqual(store.get('a'), 'old');
  assert.strictEqual(store.get('b'), 'B');
  delete global.location; delete global.sessionStorage;
});

test('msalAccessToken picks the matching scope, whole scopes only', () => {
  const e = { x: tok('T1', 'api://x/read.all', NOW + 500), y: tok('T2', 'openid api://x/read', NOW + 500) };
  assert.strictEqual(Auth.msalAccessToken(e, 'api://x/read', { now: NOW }).token, 'T2');
  assert.ok(Auth.msalAccessToken({ x: e.x }, 'api://x/read', { now: NOW }).reason);
});
test('msalAccessToken skips tokens inside the margin and picks the latest expiry', () => {
  const e = { a: tok('SOON', 's', NOW + 30), b: tok('MID', 's', NOW + 200), c: tok('LATE', 's', NOW + 900) };
  const r = Auth.msalAccessToken(e, 's', { now: NOW });
  assert.deepStrictEqual(r, { token: 'LATE', expiresOn: NOW + 900 });
  assert.strictEqual(Auth.msalAccessToken({ a: e.a }, 's', { now: NOW, marginSeconds: 10 }).token, 'SOON');
});
test('msalAccessToken excludes the PoP type and ignores junk values', () => {
  const e = { a: tok('POP', 's', NOW + 900, 'AccessToken_With_AuthScheme'), b: 'not json', c: '{"credentialType":"IdToken"}' };
  assert.match(Auth.msalAccessToken(e, 's', { now: NOW }).reason, /no access token/);
});
test('msalAccessToken reasons distinguish expired from none, and hold no secret', () => {
  const secret = 'SECRET-TOKEN-VALUE';
  const exp = Auth.msalAccessToken({ a: tok(secret, 's', NOW - 5) }, 's', { now: NOW });
  const none = Auth.msalAccessToken({ a: tok(secret, 'other', NOW + 900) }, 's', { now: NOW });
  assert.match(exp.reason, /expired/);
  assert.match(none.reason, /no access token/);
  assert.ok(!exp.reason.includes(secret) && !none.reason.includes(secret));
  assert.strictEqual(exp.token, undefined);
});

test('auth-save: writeAuth makes a 0600 file, even over an older looser one', () => {
  const S = require('../scripts/auth-save.js');
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
  const f = path.join(d, 'sub', 'a.json');
  S.writeAuth(f, { kind: Auth.KIND });
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  fs.chmodSync(f, 0o644);
  S.writeAuth(f, { kind: Auth.KIND });
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  fs.rmSync(d, { recursive: true });
});

test('auth-save: refusePath refuses a non-ignored path in a git work tree, allows an ignored one and a plain folder', () => {
  const S = require('../scripts/auth-save.js');
  const fs = require('fs'); const os = require('os'); const path = require('path'); const cp = require('child_process');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
  assert.strictEqual(S.refusePath(path.join(d, 'a.json')), null);
  cp.execFileSync('git', ['-C', d, 'init', '-q']);
  fs.writeFileSync(path.join(d, '.gitignore'), '.auth/\n');
  assert.match(S.refusePath(path.join(d, 'a.json')), /inside a git work tree/);
  assert.strictEqual(S.refusePath(path.join(d, '.auth', 'a.json')), null);
  fs.rmSync(d, { recursive: true });
});

test('auth-save: parseArgs wants the right flags', () => {
  const S = require('../scripts/auth-save.js');
  assert.throws(() => S.parseArgs(['nope']), /save, check or token/);
  assert.throws(() => S.parseArgs(['token', '--base-url', base, '--file', 'f']), /--api-scope/);
  assert.strictEqual(S.parseArgs(['check', '--base-url', base, '--file', 'f']).file, 'f');
});

test('apiOrigin: a URL gives its origin, null when unset, a named error when not a URL', () => {
  assert.strictEqual(Auth.apiOrigin(undefined), null);
  assert.strictEqual(Auth.apiOrigin('http://localhost:5000/v1/'), 'http://localhost:5000');
  assert.throws(() => Auth.apiOrigin('not a url'), /apiBaseUrl .* is not a URL/);
  assert.throws(() => Auth.apiOrigin('/api'), /apiBaseUrl .* is not a URL/);
});

test('bearerOrigins: only the auth origin and the apiBaseUrl origin may get the bearer', () => {
  const ok = Auth.bearerAllowed;
  assert.ok(ok('http://localhost:5174/a', base, null));
  assert.ok(!ok('http://localhost:5000/a', base, null));
  assert.ok(ok('http://localhost:5000/a', base, 'http://localhost:5000'));
  assert.ok(ok('http://localhost:5174/a', base, 'http://localhost:5000'));
  assert.ok(!ok('http://localhost:5001/a', base, 'http://localhost:5000'));
  assert.ok(!ok('http://evil.example/a', base, 'http://localhost:5000'));
});
