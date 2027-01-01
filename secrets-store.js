'use strict';
// designc's own secret keys, in the operating system's keychain through Electron safeStorage (main process only).
// One encrypted blob per environment variable NAME (the names designc.json already holds), in a file under userData,
// never in the opened folder. has/set/remove answer the renderer; get is for main alone and no IPC handler returns it.
// Storing is refused unless the encryption is real (not Linux's plain-text fallback). Nothing here logs or throws a value.
const fs = require('fs');
const path = require('path');

const NO_KEYRING = 'No system keyring is running, so designc will not store the key in plain text. Set the variable in your environment instead.';
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

function create({ safeStorage, file, platform = process.platform, fsImpl = fs }) {
  const read = () => {
    try { const j = JSON.parse(fsImpl.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
  };
  const write = obj => {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fsImpl.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
    fsImpl.renameSync(tmp, file);
  };
  // null when real encryption is available, else the plain reason.
  function problem() {
    const attempt = fn => { try { return fn(); } catch { return null; } };
    if (!attempt(() => !!safeStorage && safeStorage.isEncryptionAvailable() === true)) return NO_KEYRING;
    if (platform === 'linux') {
      const b = attempt(() => (typeof safeStorage.getSelectedStorageBackend === 'function' ? safeStorage.getSelectedStorageBackend() : null));
      if (b === 'basic_text' || b === 'unknown') return NO_KEYRING;
    }
    return null;
  }
  const has = name => ENV_NAME.test(String(name)) && typeof read()[name] === 'string';
  // True only when get() would return a value: a blob exists, the keyring is real and the blob decrypts. What Set up reports.
  const readable = name => has(name) && get(name) !== null;
  function set(name, value) {
    if (!ENV_NAME.test(String(name))) return { error: 'bad_name' };
    if (typeof value !== 'string' || !value.trim()) return { error: 'empty', message: 'Enter the key first.' };
    const why = problem(); if (why) return { error: 'no_keyring', message: why };
    try { const all = read(); all[name] = safeStorage.encryptString(value.trim()).toString('base64'); write(all); } catch { return { error: 'store_failed', message: 'designc could not save the key to the system keychain.' }; }
    return { ok: true };
  }
  function remove(name) {
    if (!ENV_NAME.test(String(name))) return { error: 'bad_name' };
    try { const all = read(); if (name in all) { delete all[name]; write(all); } } catch { return { error: 'store_failed', message: 'designc could not update the keychain file.' }; }
    return { ok: true };
  }
  // Main only. null when absent, or when the blob cannot be decrypted (a different user or keyring).
  function get(name) {
    if (!has(name) || problem()) return null;
    try { const v = safeStorage.decryptString(Buffer.from(read()[name], 'base64')); return v || null; } catch { return null; }
  }
  return { has, readable, set, remove, get, problem };
}

// Resolution order, one place: process.env[name] if set (an override), else the keychain.
function resolver(store, env = process.env) {
  const blank = v => v == null || String(v).trim() === '';
  const secretValue = name => (blank(env[name]) ? (store && store.get(name)) || undefined : env[name]);
  const source = name => (!ENV_NAME.test(String(name)) ? null : !blank(env[name]) ? 'env' : store && (store.readable || store.has)(name) ? 'keychain' : null);
  // A copy of an environment with the keychain values of `names` filled in where the variable is not already set.
  const withSecrets = (base, names) => { const out = { ...base }; for (const n of names || []) { const v = secretValue(n); if (v !== undefined) out[n] = v; } return out; };
  return { secretValue, source, withSecrets };
}

module.exports = { create, resolver, NO_KEYRING, ENV_NAME };
