// When the Langfuse observations fetch fails with a 404 or no answer, fetchTelemetry checks /api/public/health and says
// which of "wrong version", "wrong address" or "environment names another server" applies.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { fetchTelemetry } = require('../telemetry.js');

const ROOT = os.tmpdir();
const BASE = 'http://localhost:3000';
const KEYS = { LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Runs fetchTelemetry with the given env vars and a fake fetch; `routes` maps a URL prefix to a response or an Error.
async function run(t, { env = {}, routes }) {
  const saved = {};
  for (const [k, v] of Object.entries({ ...KEYS, LANGFUSE_BASE_URL: undefined, LANGFUSE_HOST: undefined, ...env })) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url));
    const route = Object.entries(routes).find(([prefix]) => String(url).startsWith(prefix));
    if (!route) throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });
    if (route[1] instanceof Error) throw route[1];
    return route[1];
  });
  const result = await fetchTelemetry(ROOT, { baseUrl: BASE });
  return { result, calls };
}

const notFound = () => json(404, { message: 'Not Found' });
const refused = () => new TypeError('fetch failed', { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });

test('404 on observations with health answering v4 names the version and does not blame it', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: json(200, { status: 'OK', version: '4.70.1' }),
  } });
  assert.equal(result.error, 'http');
  assert.equal(result.message, 'Langfuse 4.70.1 answers at http://localhost:3000 but returned 404 for the observations API.');
  assert.equal(result.suggestBaseUrl, undefined);
});

test('404 with health answering v3 also suggests upgrading to v4', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: json(200, { status: 'OK', version: '3.12.0' }),
  } });
  assert.equal(result.message, 'Langfuse 3.12.0 answers at http://localhost:3000 but returned 404 for the observations API. Self-hosted Langfuse v2/v3 does not have it; upgrade to v4 or use Langfuse Cloud.');
});

test('connection refused on observations and health says nothing answers at the configured address', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: refused(),
    [BASE + '/api/public/health']: refused(),
  } });
  assert.equal(result.error, 'http');
  assert.equal(result.message, 'Nothing answers at http://localhost:3000. Check langfuse.baseUrl in designc.json.');
});

test('environment naming another server appends a suggestion and returns suggestBaseUrl', async t => {
  const { result } = await run(t, { env: { LANGFUSE_BASE_URL: 'http://localhost:3100' }, routes: {
    [BASE + '/api/public/v2/observations']: refused(),
    [BASE + '/api/public/health']: refused(),
  } });
  assert.equal(result.message, 'Nothing answers at http://localhost:3000. Check langfuse.baseUrl in designc.json. Your environment has LANGFUSE_BASE_URL=http://localhost:3100; try that.');
  assert.equal(result.suggestBaseUrl, 'http://localhost:3100');
});

test('LANGFUSE_HOST is suggested when LANGFUSE_BASE_URL is unset and it differs from baseUrl', async t => {
  const { result } = await run(t, { env: { LANGFUSE_HOST: 'http://localhost:3100/' }, routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: json(200, { version: '4.70.1' }),
  } });
  assert.equal(result.message, 'Langfuse 4.70.1 answers at http://localhost:3000 but returned 404 for the observations API. Your environment has LANGFUSE_HOST=http://localhost:3100/; try that.');
  assert.equal(result.suggestBaseUrl, 'http://localhost:3100/');
});

test('environment value equal to baseUrl adds nothing', async t => {
  const { result } = await run(t, { env: { LANGFUSE_BASE_URL: BASE + '/' }, routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: json(200, { version: '4.70.1' }),
  } });
  assert.equal(result.message, 'Langfuse 4.70.1 answers at http://localhost:3000 but returned 404 for the observations API.');
  assert.equal(result.suggestBaseUrl, undefined);
});

test('404 on observations and a 404 on health names a non-Langfuse server, not Langfuse', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: notFound(),
  } });
  assert.equal(result.error, 'http');
  assert.equal(result.message, 'Something answers at http://localhost:3000 but it is not Langfuse (no /api/public/health). Check langfuse.baseUrl in designc.json.');
});

test('health 200 with a JSON null body is unverified and fetchTelemetry still resolves', async t => {
  const { result } = await run(t, { env: { LANGFUSE_BASE_URL: 'http://localhost:3100' }, routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: json(200, null),
  } });
  assert.equal(result.error, 'http');
  assert.equal(result.message, 'Could not verify Langfuse at http://localhost:3000 (health check: JSON null). Original error: Not Found');
  assert.equal(result.suggestBaseUrl, undefined);
});

test('health 403 is unverified, not "not Langfuse"', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: json(403, { message: 'forbidden' }),
  } });
  assert.equal(result.message, 'Could not verify Langfuse at http://localhost:3000 (health check: HTTP 403). Original error: Not Found');
});

test('health 503 is unverified', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: json(503, { message: 'unavailable' }),
  } });
  assert.equal(result.message, 'Could not verify Langfuse at http://localhost:3000 (health check: HTTP 503). Original error: Not Found');
});

test('health 200 with HTML is not Langfuse', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  } });
  assert.equal(result.message, 'Something answers at http://localhost:3000 but it is not Langfuse (no /api/public/health). Check langfuse.baseUrl in designc.json.');
});

test('health body read that fails mid-way is unverified, not not-Langfuse', async t => {
  const broken = { ok: true, status: 200, text: async () => { throw new Error('socket hang up'); } };
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: broken,
  } });
  assert.equal(result.message, 'Could not verify Langfuse at http://localhost:3000 (health check: body read failed). Original error: Not Found');
});

test('a TLS error on health gives the certificate message, not Nothing answers', async t => {
  const tls = new TypeError('fetch failed', { cause: Object.assign(new Error('cert'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) });
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: tls,
  } });
  assert.equal(result.error, 'http');
  assert.equal(result.message, 'Could not reach Langfuse at http://localhost:3000: UNABLE_TO_VERIFY_LEAF_SIGNATURE. This looks like a certificate problem (corporate proxy?), not a wrong address.');
});

test('ECONNREFUSED on health is down', async t => {
  const { result } = await run(t, { routes: {
    [BASE + '/api/public/v2/observations']: notFound(),
    [BASE + '/api/public/health']: refused(),
  } });
  assert.equal(result.message, 'Nothing answers at http://localhost:3000. Check langfuse.baseUrl in designc.json.');
});

test('401 and 403 keep the auth message and do not run the health check', async t => {
  for (const status of [401, 403]) {
    const { result, calls } = await run(t, { routes: { [BASE + '/api/public/v2/observations']: json(status, { message: 'no' }) } });
    assert.deepEqual(result, { error: 'auth', message: 'Langfuse rejected the keys (check the project and region).' });
    assert.ok(!calls.some(u => u.includes('/api/public/health')));
  }
});
