// secrets-store.js: the OS keychain for designc's own keys, with a stubbed safeStorage. Refuses without real encryption,
// resolves process.env first then the keychain, and never lets a value into an error, a log or the file in clear.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../secrets-store.js');
const Setup = require('../renderer/setup.js');

const VALUE = 'sk-super-secret-1234567890';
const stub = ({ available = true, backend = 'gnome_libsecret', throwOn } = {}) => ({
  isEncryptionAvailable: () => available,
  getSelectedStorageBackend: () => backend,
  encryptString: s => { if (throwOn === 'encrypt') throw new Error(`boom ${s}`); return Buffer.from('enc:' + [...s].reverse().join('')); },
  decryptString: b => { if (throwOn === 'decrypt') throw new Error('bad blob'); return [...b.toString().slice(4)].reverse().join(''); },
});
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'designc-sec-')), 'sub', 'secrets.json');
const make = (o = {}, platform = 'linux') => { const file = tmp(); return { file, store: S.create({ safeStorage: stub(o), file, platform }) }; };

test('stores an encrypted blob per name and reads it back in main; the file never holds the value', () => {
  const { file, store } = make();
  assert.equal(store.has('DESIGNC_LLM_API_KEY'), false);
  assert.deepEqual(store.set('DESIGNC_LLM_API_KEY', VALUE), { ok: true });
  assert.equal(store.has('DESIGNC_LLM_API_KEY'), true);
  assert.equal(store.get('DESIGNC_LLM_API_KEY'), VALUE);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(VALUE));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['DESIGNC_LLM_API_KEY']);
  assert.deepEqual(store.remove('DESIGNC_LLM_API_KEY'), { ok: true });
  assert.equal(store.has('DESIGNC_LLM_API_KEY'), false);
  assert.equal(store.get('DESIGNC_LLM_API_KEY'), null);
});

test('refuses to store when encryption is unavailable or Linux has only the plain-text backend', () => {
  for (const [o, platform] of [[{ available: false }, 'linux'], [{ backend: 'basic_text' }, 'linux'], [{ available: false }, 'win32']]) {
    const { file, store } = make(o, platform);
    const r = store.set('MY_KEY', VALUE);
    assert.equal(r.error, 'no_keyring');
    assert.equal(r.message, 'No system keyring is running, so designc will not store the key in plain text. Set the variable in your environment instead.');
    assert.ok(!JSON.stringify(r).includes(VALUE));
    assert.equal(fs.existsSync(file), false, 'nothing is written');
    assert.equal(store.problem(), r.message);
  }
  const { store } = make({ backend: 'basic_text' }, 'darwin');   // the backend only matters on Linux
  assert.deepEqual(store.set('MY_KEY', VALUE), { ok: true });
});

test('bad names and empty values are refused without echoing the value', () => {
  const { store } = make();
  assert.equal(store.set('lower', VALUE).error, 'bad_name');
  assert.equal(store.set('A-B', VALUE).error, 'bad_name');
  assert.equal(store.set('MY_KEY', '   ').error, 'empty');
  assert.equal(store.set('MY_KEY', 42).error, 'empty');
  assert.equal(store.has('lower'), false);
});

test('an encrypt or decrypt failure says nothing about the value', () => {
  const e = make({ throwOn: 'encrypt' }).store.set('MY_KEY', VALUE);
  assert.equal(e.error, 'store_failed'); assert.ok(!JSON.stringify(e).includes(VALUE));
  const { file, store } = make();
  store.set('MY_KEY', VALUE);
  const bad = S.create({ safeStorage: stub({ throwOn: 'decrypt' }), file, platform: 'linux' });
  assert.equal(bad.has('MY_KEY'), true);
  assert.equal(bad.get('MY_KEY'), null);
  assert.equal(bad.readable('MY_KEY'), false);
  assert.equal(S.resolver(bad, {}).source('MY_KEY'), null);
  assert.equal(store.readable('MY_KEY'), true);
  assert.equal(S.resolver(store, {}).source('MY_KEY'), 'keychain');
});

test('resolution order: process.env wins, else the keychain; source says which', () => {
  const { store } = make(); store.set('A_KEY', VALUE); store.set('B_KEY', 'kc-b');
  const env = { A_KEY: 'from-env', EMPTY_KEY: '  ' };
  const r = S.resolver(store, env);
  assert.equal(r.secretValue('A_KEY'), 'from-env'); assert.equal(r.source('A_KEY'), 'env');
  assert.equal(r.secretValue('B_KEY'), 'kc-b'); assert.equal(r.source('B_KEY'), 'keychain');
  assert.equal(r.secretValue('NOPE'), undefined); assert.equal(r.source('NOPE'), null);
  store.set('EMPTY_KEY', 'kc-e'); assert.equal(r.secretValue('EMPTY_KEY'), 'kc-e', 'a blank variable is not an override');
  const out = r.withSecrets({ PATH: '/bin', A_KEY: 'from-env' }, ['A_KEY', 'B_KEY', 'NOPE']);
  assert.deepEqual(out, { PATH: '/bin', A_KEY: 'from-env', B_KEY: 'kc-b' });
  assert.equal(env.B_KEY, undefined, 'the base environment is not modified');
});

test('a keychain that cannot decrypt resolves to nothing, not an error', () => {
  const { file, store } = make(); store.set('A_KEY', VALUE);
  const gone = S.create({ safeStorage: stub({ available: false }), file, platform: 'linux' });
  assert.equal(S.resolver(gone, {}).secretValue('A_KEY'), undefined);
});

test('Setup.envSources reports set and where from, never a value', () => {
  const s = Setup.envSources(['A_KEY', 'B_KEY', 'C_KEY', 'bad'], { A_KEY: VALUE, B_KEY: '' }, n => n === 'B_KEY');
  assert.deepEqual(s, { A_KEY: { set: true, from: 'env' }, B_KEY: { set: true, from: 'keychain' }, C_KEY: { set: false, from: null } });
  assert.ok(!JSON.stringify(s).includes(VALUE));
});

test('no error, log line or status from these paths carries the value', () => {
  const seen = [];
  const { store } = make({ backend: 'basic_text' });
  seen.push(store.set('MY_KEY', VALUE), store.problem());
  const ok = make().store; seen.push(ok.set('MY_KEY', VALUE), ok.remove('MY_KEY'), ok.set('bad name', VALUE), ok.set('MY_KEY', ''));
  const r = S.resolver(ok, {}); ok.set('MY_KEY', VALUE);
  seen.push(r.source('MY_KEY'), Setup.envSources(['MY_KEY'], {}, n => ok.has(n)));
  const logs = []; const orig = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a) => logs.push(a.join(' '));
  try { ok.get('MY_KEY'); ok.remove('MY_KEY'); } finally { Object.assign(console, orig); }
  assert.ok(!JSON.stringify([seen, logs]).includes(VALUE));
});
