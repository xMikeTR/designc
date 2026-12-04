'use strict';
// Saved sign-in for the web adapter (designc.auth/1). Pure: no browser, no network. A person saves the file with
// scripts/auth-save.js; the adapter loads it. MSAL keeps tokens in sessionStorage, which Playwright's storageState does
// not carry, so the file holds it beside the storageState. A reason string never contains a token.
const fs = require('fs');

const KIND = 'designc.auth/1';

const originOf = u => { try { return new URL(u).origin; } catch { return null; } };

function parse(text, baseUrl, file = 'the auth file') {
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Error(`${file} is not JSON; sign in again with scripts/auth-save.js save`); }
  if (!doc || typeof doc !== 'object' || doc.kind !== KIND) throw new Error(`${file} is not a ${KIND} file; sign in again with scripts/auth-save.js save`);
  const s = doc.storageState;
  if (!s || typeof s !== 'object' || !Array.isArray(s.cookies) || !Array.isArray(s.origins)) throw new Error(`${file} has no storageState; sign in again with scripts/auth-save.js save`);
  const want = originOf(baseUrl);
  if (!want) throw new Error(`baseUrl "${baseUrl}" is not a URL`);
  if (doc.origin !== want) throw new Error(`${file} was saved for ${doc.origin}, this run is ${want}; sign in again on ${want} (storage is per origin, port included)`);
  const ss = doc.sessionStorage === undefined ? {} : doc.sessionStorage;
  if (!ss || typeof ss !== 'object' || Array.isArray(ss)) throw new Error(`${file} has a sessionStorage that is not an object`);
  for (const [k, v] of Object.entries(ss)) if (typeof v !== 'string') throw new Error(`${file} has a sessionStorage value that is not a string (key ${k})`);
  return { origin: doc.origin, savedAt: doc.savedAt || null, storageState: s, sessionStorage: ss };
}

function load(file, baseUrl) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`cannot read the auth file ${file}: ${e.code || e.message}`); }
  return parse(text, baseUrl, file);
}

// Runs in the page (addInitScript), so it must stand alone. Sets a key only when it is null, so a token MSAL has
// refreshed during the run is not overwritten.
function restoreScript({ origin, entries }) {
  if (location.origin !== origin) return;
  for (const k of Object.keys(entries)) if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, entries[k]);
}

// The latest-expiring MSAL access token for `scope` in a storage snapshot (a plain {key: value} object), or {reason}.
function msalAccessToken(entries, scope, { now = Date.now() / 1000, marginSeconds = 60 } = {}) {
  let matching = 0;
  let best = null;
  for (const v of Object.values(entries || {})) {
    let j;
    try { j = JSON.parse(v); } catch { continue; }
    if (!j || typeof j !== 'object' || String(j.credentialType || '').toLowerCase() !== 'accesstoken') continue;
    if (typeof j.secret !== 'string' || !j.secret) continue;
    if (!String(j.target || '').split(/\s+/).includes(scope)) continue;
    matching++;
    const exp = Number(j.expiresOn);
    if (!(exp > now + marginSeconds)) continue;
    if (!best || exp > best.expiresOn) best = { token: j.secret, expiresOn: exp };
  }
  if (best) return best;
  if (matching) return { reason: `the access token for ${scope} has expired; sign in again with scripts/auth-save.js save` };
  return { reason: `no access token for ${scope} in the saved session; open a page that calls the API before saving` };
}

// The origin of params.apiBaseUrl (null when unset); a value that is not an absolute URL is a named error.
function apiOrigin(apiBaseUrl) {
  if (apiBaseUrl === undefined || apiBaseUrl === null || apiBaseUrl === '') return null;
  try { return new URL(apiBaseUrl).origin; } catch { throw new Error(`apiBaseUrl "${apiBaseUrl}" is not a URL; give the API's absolute address, e.g. http://localhost:5000`); }
}

// The bearer goes to the auth origin or the API's origin, and nowhere else.
function bearerAllowed(url, authOrigin, apiOriginOrNull) {
  const o = new URL(url).origin;
  return o === authOrigin || (apiOriginOrNull !== null && o === apiOriginOrNull);
}

module.exports = { apiOrigin, bearerAllowed, KIND, parse, load, restoreScript, msalAccessToken };
