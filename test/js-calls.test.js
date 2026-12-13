const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const jsCalls = require('../extract/js-calls.js');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fullstack');
const UI_DIR = path.join(FIXTURE, 'ui');
const keyOf = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

async function walk(dir, out = []) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else out.push(p);
  }
  return out;
}

async function buildUiCtxAndPackages() {
  const files = await walk(FIXTURE);
  const rel = f => path.relative(FIXTURE, f).split(path.sep).join('/');
  const read = f => fsp.readFile(f, 'utf8');
  const ctx = { repo: FIXTURE, files, rel, read, opts: {} };
  const uiFiles = files.filter(f => f.startsWith(UI_DIR + path.sep) && /\.(ts|tsx|js|jsx)$/i.test(f));
  const packages = [{ key: keyOf('ui'), name: 'ui', dir: UI_DIR, kind: 'spa', deps: [], files: uiFiles }];
  return { ctx, packages };
}

test('resolves wrapper base, env fallback and dev proxy onto http consumes', async () => {
  const { ctx, packages } = await buildUiCtxAndPackages();
  const r = await jsCalls.scan(ctx, packages);
  const owner = keyOf('ui');
  const httpConsumes = r.consumes.filter(c => c.kind === 'http' && c.owner === owner);

  const getOrder = httpConsumes.find(c => c.key === '/api/v1/orders/{}');
  assert.ok(getOrder, 'missing /api/v1/orders/{}');
  assert.equal(getOrder.env, 'VITE_API_BASE_URL');
  assert.equal(getOrder.devTarget, 'http://localhost:5010');

  const createOrder = httpConsumes.find(c => c.key === '/api/v1/orders');
  assert.ok(createOrder, 'missing /api/v1/orders');
  assert.equal(createOrder.env, 'VITE_API_BASE_URL');
  assert.equal(createOrder.devTarget, 'http://localhost:5010');

  const getCustomer = httpConsumes.find(c => c.key === '/api/v1/customers/{}');
  assert.ok(getCustomer, 'missing /api/v1/customers/{}');
  assert.equal(getCustomer.env, undefined, 'raw fetch call should not carry env');
  assert.equal(getCustomer.devTarget, 'http://localhost:5010');
});

test('maps SignalR, MSAL and New Relic through the shared catalogue', async () => {
  const { ctx, packages } = await buildUiCtxAndPackages();
  const r = await jsCalls.scan(ctx, packages);
  const owner = keyOf('ui');

  const hubConsumes = r.consumes.filter(c => c.kind === 'hub' && c.owner === owner);
  assert.equal(hubConsumes.length, 1, 'expected exactly one hub consume');
  assert.equal(hubConsumes[0].env, 'VITE_HUB_URL');
  assert.equal(hubConsumes[0].key, null);
  assert.equal(r.edges.some(e => e.kind === 'hub' || (e.from === owner && e.to === null)), false, 'no key-less edge should be created for the hub consume');

  const entra = r.elements.find(e => e.name === 'Entra ID');
  assert.ok(entra, 'Entra ID external missing');
  assert.equal(entra.kind, 'external');

  const newRelic = r.elements.find(e => e.name === 'New Relic');
  assert.ok(newRelic, 'New Relic external missing');
  assert.equal(newRelic.kind, 'external');

  assert.ok(r.edges.some(e => e.from === owner && e.to === keyOf('Entra ID')), 'missing edge to Entra ID');
  assert.ok(r.edges.some(e => e.from === owner && e.to === keyOf('New Relic')), 'missing edge to New Relic');
});

test('unresolvable fetch goes to unresolved, not to an edge', async () => {
  const fakeFile = path.join(UI_DIR, 'src', 'api', '__virtual-unresolvable.ts');
  const content = "export function callIt(someDynamicValue) {\n  return fetch(someDynamicValue);\n}\n";
  const ctx = {
    repo: FIXTURE,
    files: [fakeFile],
    rel: f => path.relative(FIXTURE, f).split(path.sep).join('/'),
    read: async f => (f === fakeFile ? content : fsp.readFile(f, 'utf8')),
    opts: {},
  };
  const packages = [{ key: keyOf('ui'), name: 'ui', dir: UI_DIR, kind: 'spa', deps: [], files: [fakeFile] }];
  const r = await jsCalls.scan(ctx, packages);

  assert.equal(r.unresolved.length, 1, 'expected exactly one unresolved entry');
  assert.equal(r.unresolved[0].file, 'ui/src/api/__virtual-unresolvable.ts');
  assert.equal(typeof r.unresolved[0].line, 'number');
  assert.equal(r.consumes.length, 0, 'no consume should be produced for an unresolvable fetch argument');
});

test('JS telemetry SDK edges are labelled for what they do, not as authentication', async () => {
  const { extract } = require('../extract.js');
  const r = await extract(require('path').join(__dirname, '..', 'fixtures', 'fullstack'));
  const label = to => r.facts.edges.find(e => e.from === 'ui' && e.to === to).label;
  assert.equal(label('New Relic'), 'Sends telemetry to');
  assert.equal(label('Entra ID'), 'Authenticates via');
});

// A same-file function that passes its parameter to fetch (`request(url)`), called with
// `${CSHARP}/path` against a module-level string const: seen in the PokemonTournament frontend.
async function scanSource(files) {
  const ctx = { repo: '/r', files: Object.keys(files), rel: f => f.replace(/^\/r\//, ''), read: async f => files[f], opts: {} };
  return jsCalls.scan(ctx, [{ key: 'web', name: 'web', dir: '/r/web', kind: 'spa', deps: [], files: Object.keys(files) }]);
}

test('a same-file fetch wrapper resolves at its call sites, and a localhost URL links by path and port', async () => {
  const r = await scanSource({ '/r/web/src/api.ts': [
    "const CSHARP = 'http://localhost:5224';",
    'async function request<T>(url: string, options: RequestInit = {}): Promise<T> {',
    '  const res = await fetch(url, options);',
    '  return res.json();',
    '}',
    'export const api = {',
    '  login: (u: string) => request<Auth>(`${CSHARP}/auth/login`, { method: "POST" }),',
    '  team: (id: string) => request<Team>(`${CSHARP}/teams/${id}`),',
    '  other: () => request(someUrl),',
    '};',
  ].join('\n') });
  const http = r.consumes.filter(c => c.kind === 'http');
  assert.deepEqual(http.map(c => [c.key, c.devTarget, c.evidence.line]),
    [['/auth/login', 'http://localhost:5224', 7], ['/teams/{}', 'http://localhost:5224', 8]]);
  assert.deepEqual(r.elements.filter(e => e.name === 'localhost'), [], 'localhost is not an external system');
  assert.deepEqual(r.unresolved.map(u => [u.line, u.what]), [[9, 'request() argument is not a literal, template or resolvable concatenation']]);
});

test('an external absolute URL is still an external system', async () => {
  const r = await scanSource({ '/r/web/src/x.ts': "fetch('https://pokeapi.co/api/v2/pokemon/1');" });
  assert.deepEqual(r.elements.map(e => e.name), ['pokeapi.co']);
});

// The Workbench-MaPS shape: a wrapper whose client is not the first export, called with a generic and a query string.
const GENERIC_CLIENT = "let _apiBase = import.meta.env.VITE_API_BASE_URL || '/api';\nexport const setApiBase = { set: (b) => { _apiBase = b; } };\n"
  + "async function get(endpoint, signal) {\n  const url = `${_apiBase}${endpoint}`;\n  const response = await fetch(url, { signal });\n  return response.json();\n}\nexport const apiClient = { get };\n";
const GENERIC_CALLER = "import { apiClient } from './apiClient';\nexport const a = (qs, signal) => apiClient.get<ProgrammeResponse[]>(`/v1/programmes/search?${qs.toString()}`, signal);\n";
async function scanGeneric() {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'dc-generic-'));
  fs.writeFileSync(path.join(dir, 'apiClient.ts'), GENERIC_CLIENT);
  fs.writeFileSync(path.join(dir, 'pricing.ts'), GENERIC_CALLER);
  const files = [path.join(dir, 'apiClient.ts'), path.join(dir, 'pricing.ts')];
  const ctx = { repo: dir, files, rel: f => path.relative(dir, f), read: f => fsp.readFile(f, 'utf8'), opts: {} };
  try { return await jsCalls.scan(ctx, [{ key: 'ui', name: 'ui', dir, kind: 'spa', deps: [], files }]); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('a wrapper call with a generic type argument and a query string gives a consume on the bare path', async () => {
  const r = await scanGeneric();
  const c = r.consumes.filter(x => x.kind === 'http');
  assert.equal(c.length, 1, JSON.stringify(r.unresolved));
  assert.equal(c[0].key, '/api/v1/programmes/search');
  assert.equal(c[0].env, 'VITE_API_BASE_URL');
  const link = require('../extract/link.js');
  const els = new Map([['ui', { name: 'ui', kind: 'container' }], ['api', { name: 'Api', kind: 'container', ports: [] }]]);
  const l = link.link({ elements: els, consumes: r.consumes, provides: [{ owner: 'api', kind: 'http', key: '/api/v1/programmes/search', evidence: { file: 'P.cs', line: 1, text: 'x' } }] }, {});
  assert.ok(l.edges.find(e => e.from === 'ui' && e.to === 'api' && e.kind === 'sync'), 'missing ui -> api edge');
});

// ---- G1: the call carries the HTTP method where the code states it
test('http consumes carry the method the code states, GET for a bare fetch, none when unreadable', async () => {
  const r = await scanSource({ '/r/web/src/w.ts': [
    "axios.delete('/api/widgets/1');",
    "ky.post('/api/widgets');",
    "fetch('/api/a');",
    "fetch('/api/b', { method: 'PUT', body: x });",
    "fetch('/api/c', { headers: h });",
    "fetch('/api/d', opts);",
    "fetch('/api/e', { method: verb });",
    "fetch('/api/f', { ...base });",
  ].join('\n') });
  const m = Object.fromEntries(r.consumes.filter(c => c.kind === 'http').map(c => [c.key, c.method === undefined ? 'unknown' : c.method]));
  assert.deepEqual(m, { '/api/widgets/1': 'DELETE', '/api/widgets': 'POST', '/api/a': 'GET', '/api/b': 'PUT', '/api/c': 'GET', '/api/d': 'unknown', '/api/e': 'unknown', '/api/f': 'unknown' });
});

test('same-file fetch wrapper call sites state a method only when they pass one; module wrapper calls use the member name', async () => {
  const r = await scanSource({ '/r/web/src/api.ts': [
    'async function request(url, options = {}) { return fetch(url, options); }',
    'export const a = () => request("/w/1", { method: "DELETE" });',
    'export const b = () => request("/w/2");',
  ].join('\n') });
  assert.deepEqual(r.consumes.map(c => c.method === undefined ? 'unknown' : c.method), ['DELETE', 'unknown']);
});

test('a wrapper module call states the method from the member name', async () => {
  const r = await scanGeneric();
  assert.equal(r.consumes[0].method, 'GET');
});
