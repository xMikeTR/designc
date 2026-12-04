'use strict';
// The web adapter in a real Chromium against a local page served over http. Skipped, with the reason, where Chromium
// cannot start.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const R = require('../recorder/index.js');
const Web = require('../recorder/adapters/web.js');
const J = require('../recorder/journey.js');
const Auth = require('../recorder/auth.js');

const dir = path.join(__dirname, '..', 'fixtures', 'parity-legacy');
const find = (n, role, name) => n.role === role && n.name === name ? n : (n.children || []).map(c => find(c, role, name)).find(Boolean) || null;
const has = (tree, text) => JSON.stringify(tree).includes(text);

let skip = false;
let server;
let baseUrl;
let apiServer;
let apiOrigin;
const posts = [];
test.before(async () => {
  try { await (await require('playwright-core').chromium.launch()).close(); }
  catch (e) { skip = `Chromium cannot start here: ${e.message.split('\n')[0]}`; return; }
  server = http.createServer((req, res) => {
    if (req.method === 'POST') { posts.push(req.url); res.end('{}'); return; }
    const page = new URL(req.url, 'http://x').pathname;
    if (page === '/sso') { res.statusCode = 302; res.setHeader('location', `http://localhost:${server.address().port}/tags.html`); res.end(); return; }
    if (page === '/api/items') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify([{ name: 'Secret Item', qty: 12 }])); return; }
    if (page === '/fetching') { res.setHeader('content-type', 'text/html'); res.end('<title>f</title><h1>Items</h1><script>fetch("/api/items")</script>'); return; }
    if (page === '/app') { // shows a password field unless sessionStorage.k is set
      res.setHeader('content-type', 'text/html');
      res.end('<title>app</title><h1 id="h">Home</h1><script>if (!sessionStorage.getItem("k")) document.body.insertAdjacentHTML("beforeend", \'<input type="password">\')</script>');
      return;
    }
    if (page === '/api/me') {
      const ok = req.headers.authorization === 'Bearer good';
      res.statusCode = ok ? 200 : 401; res.setHeader('content-type', 'application/json'); res.end('{}');
      return;
    }
    if (page === '/login' || page === '/change') {
      res.setHeader('content-type', 'text/html');
      res.end(`<title>x</title><input type="password"><input ${page === '/change' ? 'type="password"' : 'type="hidden"'}>`);
      return;
    }
    const f = path.join(dir, path.basename(page));
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', 'text/html'); res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
  // The API on a second port (another origin): 200 only with Bearer good.
  apiServer = http.createServer((req, res) => { res.statusCode = req.headers.authorization === 'Bearer good' ? 200 : 401; res.end('{}'); });
  await new Promise(r => apiServer.listen(0, '127.0.0.1', r));
  apiOrigin = `http://127.0.0.1:${apiServer.address().port}`;
});
test.after(() => { if (server) server.close(); if (apiServer) apiServer.close(); });

const bulk = [
  { goto: { path: 'tags.html' } },
  { fill: { role: 'textbox', name: 'Program', value: { param: 'program' } } },
  { click: { role: 'button', name: 'Bulk apply' } },
  { fill: { role: 'textbox', name: 'Tag', value: 'Q1' } },
  { click: { role: 'button', name: 'Apply' } },
];

test('records a real page: roles, names, values, boxes, test ids and a screenshot; a committing click is blocked', async t => {
  if (skip) return t.skip(skip);
  const r = await R.record({ adapter: Web.create(), side: 'legacy', params: { baseUrl, program: 'Alpha' }, scenario: { id: 'bulk', steps: bulk } });
  assert.deepStrictEqual(r.steps.map(s => s.status), ['ok', 'ok', 'ok', 'ok', 'blocked']);
  const first = r.steps[0].capture.tree;
  assert.strictEqual(first.role, 'RootWebArea');
  assert.ok(find(first, 'columnheader', 'Inception'));
  assert.ok(!find(first, 'dialog', 'Apply tag'), 'the hidden dialog is not in the tree');
  assert.ok(find(first, 'button', 'Export').disabled);
  const box = find(first, 'button', 'Bulk apply').box;
  assert.ok(box && box.w > 0 && box.h > 0);
  const search = find(r.steps[1].capture.tree, 'textbox', 'Program');
  assert.strictEqual(search.value, 'Alpha');
  assert.strictEqual(search.testId, 'program-search');
  assert.ok(find(r.steps[2].capture.tree, 'dialog', 'Apply tag'));
  assert.ok(r.steps[0].shot && r.shots[r.steps[0].shot].length > 1000);
});

test('the person running it can allow writes', async t => {
  if (skip) return t.skip(skip);
  const r = await R.record({ adapter: Web.create(), side: 'legacy', params: { baseUrl, program: 'Alpha' }, scenario: { id: 'bulk', steps: bulk },
    allowWrites: true, screenshots: false });
  assert.strictEqual(r.steps[4].status, 'ok');
  assert.ok(has(r.steps[4].capture.tree, 'Tag Q1 applied to 2 programs'));
});

test('read-only aborts a request that is not a read, whatever the button is called, and lists it', async t => {
  if (skip) return t.skip(skip);
  posts.length = 0;
  const steps = [{ goto: { path: 'tags.html' } }, { click: { role: 'button', name: 'Refresh' } }];
  const r = await R.record({ adapter: Web.create(), side: 'legacy', params: { baseUrl }, scenario: { id: 'r', steps }, screenshots: false });
  assert.deepStrictEqual(posts, [], 'the server never saw the POST');
  assert.deepStrictEqual(r.steps[1].capture.blockedRequests.map(b => b.method), ['POST']);
  assert.ok(has(r.steps[1].capture.tree, 'Could not refresh'));
  const ok = await R.record({ adapter: Web.create(), side: 'legacy', params: { baseUrl }, scenario: { id: 'r', steps }, screenshots: false,
    allowRequests: ['/api/refresh'] });
  assert.deepStrictEqual(posts, ['/api/refresh']);
  assert.ok(has(ok.steps[1].capture.tree, 'Refreshed'));
});

test('a login wall stops the scenario: a sign-in form, or a redirect to another host', async t => {
  if (skip) return t.skip(skip);
  const go = p => R.record({ adapter: Web.create(), side: 'legacy', params: { baseUrl }, scenario: { id: 'w', steps: [{ goto: { path: p } }] }, screenshots: false });
  const form = await go('login');
  assert.strictEqual(form.steps[0].status, 'could_not_run');
  assert.match(form.wall, /\/login asks for a password/);
  assert.match((await go('sso')).wall, /went to localhost, not 127\.0\.0\.1/);
  const two = await go('change');
  assert.strictEqual(two.steps[0].status, 'ok', 'two password fields is a form in the app, not a sign-in');
  assert.strictEqual(two.wall, undefined);
  assert.strictEqual((await go('tags.html')).wall, undefined);
});

test('an element the page does not have is could not run', async t => {
  if (skip) return t.skip(skip);
  const r = await R.record({ adapter: Web.create(), side: 'next', params: { baseUrl }, scenario: { id: 'x', steps: [
    { goto: { path: 'tags.html' } }, { click: { role: 'button', name: 'Edit', index: 3 } },
  ] }, screenshots: false });
  assert.deepStrictEqual(r.steps.map(s => s.status), ['ok', 'could_not_run']);
});

test('har: the HAR is saved when the session closes, holds the page\'s data requests, and Parity.requests keeps their shapes only', async t => {
  if (skip) return t.skip(skip);
  const har = path.join(require('os').tmpdir(), `web-har-${process.pid}.har`);
  fs.rmSync(har, { force: true });
  const r = await R.record({ adapter: Web.create(), side: 'legacy', params: { baseUrl }, har, screenshots: false,
    scenario: { id: 'f', steps: [{ goto: { path: 'fetching' } }] } });
  assert.strictEqual(r.steps[0].status, 'ok');
  const doc = JSON.parse(fs.readFileSync(har, 'utf8'));
  fs.rmSync(har, { force: true });
  assert.ok(JSON.stringify(doc).includes('Secret Item'), 'content is embedded');
  const reqs = require('../renderer/parity.js').requests(doc, { baseUrl });
  assert.deepStrictEqual(reqs, [{ method: 'GET', path: '/api/items', status: 200, request: null, response: [{ name: 'text:Aa', qty: 'num:?0' }] }]);
});

// A saved sign-in: sessionStorage restored before the page's scripts run, and the page's live MSAL token sent as a bearer.
const msal = secret => JSON.stringify({ credentialType: 'AccessToken', target: 'api://x/.default', expiresOn: String(Math.floor(Date.now() / 1000) + 3600), secret });
const saveAuth = (origin, sessionStorage) => {
  const f = path.join(require('os').tmpdir(), `web-auth-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify({ kind: Auth.KIND, origin, savedAt: 'now', storageState: { cookies: [], origins: [] }, sessionStorage }));
  return f;
};
const READY = { goto: 'app', expect: { role: 'heading', name: 'Home' }, api: { method: 'GET', path: '/api/me' } };
const feature = { id: 'f', journeys: [{ id: 'j', steps: [], proves: {} }] };

test('auth: with a saved sign-in the ready probe passes and request() sends the bearer; without it the run is a login wall', async t => {
  if (skip) return t.skip(skip);
  const origin = new URL(baseUrl).origin;
  const file = saveAuth(origin, { k: '1', tok: msal('good') });
  try {
    const params = { baseUrl, auth: file, apiScope: 'api://x/.default' };
    const r = await J.runFeature({ feature, adapter: Web.create(), params, ready: READY, screenshots: false });
    assert.strictEqual(r.outcome, 'pass', JSON.stringify(r.journeys[0].failures));
    const s = await Web.create().open({ params });
    try {
      await s.act({ goto: { path: 'app' } });
      assert.deepStrictEqual(await s.request({ method: 'GET', path: '/api/me' }), { status: 200 });
    } finally { await s.close(); }
    const none = await J.runFeature({ feature, adapter: Web.create(), params: { baseUrl }, ready: { goto: 'app' }, screenshots: false });
    assert.strictEqual(none.outcome, 'could_not_run');
    assert.match(none.journeys[0].failures[0].msg, /login wall: .*asks for a password/);
  } finally { fs.rmSync(file, { force: true }); }
});

test('auth: a file for another port is refused by name before the browser starts; a wrong or expired token never leaks', async t => {
  if (skip) return t.skip(skip);
  const other = saveAuth('http://127.0.0.1:1', { k: '1' });
  const expired = saveAuth(new URL(baseUrl).origin, { k: '1', tok: JSON.stringify({ credentialType: 'AccessToken', target: 'api://x/.default', expiresOn: '1', secret: 'SECRET-OLD' }) });
  try {
    const r = await J.runFeature({ feature, adapter: Web.create(), params: { baseUrl, auth: other }, ready: READY, screenshots: false });
    assert.strictEqual(r.outcome, 'could_not_run');
    assert.match(r.journeys[0].failures[0].msg, /saved for http:\/\/127\.0\.0\.1:1, this run is .*port included/);
    const e = await J.runFeature({ feature, adapter: Web.create(), params: { baseUrl, auth: expired, apiScope: 'api://x/.default' }, ready: READY, screenshots: false });
    assert.strictEqual(e.outcome, 'could_not_run');
    assert.match(e.journeys[0].failures[0].msg, /has expired/);
    assert.ok(!JSON.stringify(e).includes('SECRET-OLD'));
  } finally { fs.rmSync(other, { force: true }); fs.rmSync(expired, { force: true }); }
});

test('auth: apiBaseUrl sends the bearer to the API on another port; without it that port gets no token; a bad apiBaseUrl stops before the browser', async t => {
  if (skip) return t.skip(skip);
  const file = saveAuth(new URL(baseUrl).origin, { k: '1', tok: msal('good') });
  try {
    const params = { baseUrl, auth: file, apiScope: 'api://x/.default' };
    const s = await Web.create().open({ params: { ...params, apiBaseUrl: `${apiOrigin}/` } });
    try {
      await s.act({ goto: { path: 'app' } });
      assert.deepStrictEqual(await s.request({ method: 'GET', path: '/api/me' }), { status: 200 });
    } finally { await s.close(); }
    const n = await Web.create().open({ params });
    try {
      await n.act({ goto: { path: 'app' } });
      assert.deepStrictEqual(await n.request({ method: 'GET', path: `${apiOrigin}/api/me` }), { status: 401 });
    } finally { await n.close(); }
    await assert.rejects(Web.create().open({ params: { ...params, apiBaseUrl: 'not a url' } }), /apiBaseUrl .* is not a URL/);
  } finally { fs.rmSync(file, { force: true }); }
});
