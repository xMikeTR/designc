const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { extract } = require('../extract.js');
const link = require('../extract/link.js');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fullstack');
const keyOf = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

test('links SPA calls to the C# API across languages with port tie-break', async () => {
  const r = await extract(FIXTURE);
  assert.equal('error' in r, false, r.error);

  const toApi = r.facts.edges.find(e => e.from === 'ui' && e.to === 'Shop.Api' && e.kind === 'sync');
  assert.ok(toApi, 'missing ui -> Shop.Api sync edge');
  assert.ok(toApi.evidence.some(ev => /orders\.ts$/.test(ev.file)), 'evidence should include orders.ts');

  const toFunctions = r.facts.edges.find(e => e.from === 'ui' && e.to === 'Shop.Functions' && e.kind === 'sync');
  assert.equal(toFunctions, undefined, 'the dev-proxy port tie-break should route the call to Shop.Api, not Shop.Functions');

  assert.ok(toApi.evidence.some(ev => ev.text.includes('customers')), 'the /api/v1/customers/{} call should also land on Shop.Api');
});

test('applies designc.json bindings to env-only targets and leaves them unresolved otherwise', async () => {
  const withBinding = await extract(FIXTURE, { bindings: { VITE_HUB_URL: 'Notifications Hub' } });
  const hubEdge = withBinding.facts.edges.find(e => e.from === 'ui' && e.to === 'Notifications Hub' && e.kind === 'realtime');
  assert.ok(hubEdge, 'missing ui -> Notifications Hub realtime edge');
  assert.ok(hubEdge.evidence.some(ev => ev.file === 'designc.json' && /declared in designc\.json/.test(ev.text)));

  const withoutBinding = await extract(FIXTURE);
  assert.equal(withoutBinding.facts.edges.some(e => e.to === 'Notifications Hub'), false, 'no binding means no edge');
  const unresolvedHub = withoutBinding.facts.unresolved.filter(u => u.what.includes('VITE_HUB_URL'));
  assert.equal(unresolvedHub.length, 1, 'exactly one unresolved entry naming the unbound env var');
});

test('ambiguous providers go to unresolved with both candidates named', () => {
  const elements = new Map([
    [keyOf('Consumer'), { name: 'Consumer', kind: 'container', tech: 'x', evidence: [], ports: [] }],
    [keyOf('Alpha'), { name: 'Alpha', kind: 'container', tech: 'x', evidence: [], ports: ['9001'] }],
    [keyOf('Beta'), { name: 'Beta', kind: 'container', tech: 'x', evidence: [], ports: ['9002'] }],
  ]);
  const consumes = [
    { owner: keyOf('Consumer'), kind: 'http', key: '/orders/{}', evidence: { file: 'consumer.ts', line: 1, text: 'fetch("/orders/1")' } },
  ];
  const provides = [
    { owner: keyOf('Alpha'), kind: 'http', key: '/orders/{}', evidence: { file: 'alpha.cs', line: 1, text: 'MapGet' } },
    { owner: keyOf('Beta'), kind: 'http', key: '/orders/{}', evidence: { file: 'beta.cs', line: 1, text: 'MapGet' } },
  ];

  const { edges, unresolved } = link.link({ elements, consumes, provides });
  assert.equal(edges.length, 0, 'no edge should be created when ambiguous and no port tie-break applies');
  const entries = unresolved.filter(u => u.where === 'Consumer');
  assert.equal(entries.length, 1, 'exactly one unresolved entry');
  assert.match(entries[0].what, /Alpha/);
  assert.match(entries[0].what, /Beta/);
});

test('a consume whose owner is not an element goes to unresolved instead of throwing', () => {
  const elements = new Map([[keyOf('Alpha'), { name: 'Alpha', kind: 'container', tech: 'x', evidence: [] }]]);
  const consumes = [{ owner: keyOf('Ghost'), kind: 'http', key: '/orders/{}', evidence: { file: 'x.js', line: 1, text: 'fetch("/orders/1")' } }];
  const provides = [{ owner: keyOf('Alpha'), kind: 'http', key: '/other', evidence: { file: 'a.cs', line: 1, text: 'MapGet' } }];
  const { edges, unresolved } = link.link({ elements, consumes, provides });
  assert.equal(edges.length, 0);
  assert.equal(unresolved.length, 1);
});

test('a binding on an env var whose calls carry a path makes that element a gateway', () => {
  const ev = (file, line) => ({ file, line, text: 'x' });
  const els = () => new Map([['ui', { name: 'ui', kind: 'container' }], ['api', { name: 'Api', kind: 'container', ports: [] }]]);
  const consumes = [{ owner: 'ui', kind: 'http', key: '/api/v1/programmes/search', env: 'VITE_API_BASE_URL', evidence: ev('ui/pricing.ts', 3) }];
  const provides = [{ owner: 'api', kind: 'http', key: '/api/v1/programmes/search', evidence: ev('api/P.cs', 9) }];
  const bindings = { VITE_API_BASE_URL: 'API Management' };

  const r = link.link({ elements: els(), consumes, provides }, { bindings });
  const up = r.edges.find(e => e.from === 'ui' && e.to === keyOf('API Management'));
  assert.ok(up && up.label === 'Calls' && up.tech === 'HTTPS' && up.kind === 'sync', 'missing ui -> gateway edge');
  assert.deepEqual(up.evidence.map(e => e.file), ['designc.json']);
  const down = r.edges.find(e => e.from === keyOf('API Management') && e.to === 'api');
  assert.ok(down && down.label === 'Routes to', 'missing gateway -> api edge');
  assert.equal(r.edges.some(e => e.from === 'ui' && e.to === 'api'), false, 'no direct ui -> api edge');
  assert.deepEqual(r.unresolved, []);

  const none = link.link({ elements: els(), consumes, provides: [] }, { bindings });
  assert.equal(none.unresolved.length, 1);
  assert.match(none.unresolved[0].what, /API Management.*\/api\/v1\/programmes\/search/);
  assert.equal(none.unresolved[0].where, 'API Management');

  const plain = link.link({ elements: els(), consumes, provides }, {});
  assert.ok(plain.edges.find(e => e.from === 'ui' && e.to === 'api'), 'without a binding the direct edge stays');
});

// ---- G1: a call matches an endpoint on method and full route
const ev = (file, line, text = 'x') => ({ file, line, text });
const gElements = () => new Map([['ui', { name: 'ui', kind: 'container' }], ['api', { name: 'Api', kind: 'container', ports: [] }]]);
const gProvides = () => [
  { owner: 'api', kind: 'http', key: '/api/widgets', method: 'GET', evidence: ev('api/W.cs', 5, 'MapGet') },
  { owner: 'api', kind: 'http', key: '/api/widgets/{}', method: 'GET', evidence: ev('api/W.cs', 6, 'MapGet') },
  { owner: 'api', kind: 'http', key: '/api/any', method: null, evidence: ev('api/W.cs', 7, 'MapMethods') },
];
const gCall = (key, method, line = 3) => ({ owner: 'ui', kind: 'http', key, ...(method === undefined ? {} : { method }), evidence: ev('ui/w.ts', line, `call ${key}`) });

test('a DELETE to a route that only has GET is unresolved, names the closest endpoint, and keeps an uncounted container edge', () => {
  const consumes = [gCall('/api/widgets/{}', 'DELETE', 9), gCall('/api/widgets', 'GET', 4)];
  const r = link.link({ elements: gElements(), consumes, provides: gProvides() }, {});
  assert.equal(r.unresolved.length, 1);
  const u = r.unresolved[0];
  assert.equal(u.where, 'ui'); assert.equal(u.file, 'ui/w.ts'); assert.equal(u.line, 9);
  assert.match(u.what, /DELETE "\/api\/widgets\/\{\}"/);
  assert.match(u.what, /GET \/api\/widgets\/\{\}/, 'names the closest endpoint');
  const e = r.edges.find(x => x.from === 'ui' && x.to === 'api');
  assert.ok(e, 'the dependency edge stays');
  assert.equal(e.label, 'Calls 1 endpoint(s)', 'the failed call is not counted');
});

test('only a mismatching call: the edge stays but counts nothing', () => {
  const r = link.link({ elements: gElements(), consumes: [gCall('/api/widgets', 'POST')], provides: gProvides() }, {});
  assert.equal(r.unresolved.length, 1);
  const e = r.edges.find(x => x.from === 'ui' && x.to === 'api');
  assert.ok(e); assert.doesNotMatch(e.label, /\d+ endpoint/);
});

test('an unknown call method, or an ANY endpoint, still matches on route alone', () => {
  const consumes = [gCall('/api/widgets', undefined), gCall('/api/widgets', null), gCall('/api/any', 'PUT')];
  const r = link.link({ elements: gElements(), consumes, provides: gProvides() }, {});
  assert.deepEqual(r.unresolved, []);
  assert.equal(r.edges.find(x => x.to === 'api').label, 'Calls 2 endpoint(s)');
});

test('an endpoint-level provider is not matched by prefix; a provider without a method still is', () => {
  const item = gCall('/api/widgets/{}/children', 'GET');
  const a = link.link({ elements: gElements(), consumes: [item], provides: gProvides() }, {});
  assert.equal(a.edges.length, 0);
  assert.match(a.unresolved[0].what, /no provider/);
  const prefixOnly = [{ owner: 'api', kind: 'http', key: '/api/widgets', evidence: ev('api/proxy.cs', 1) }];
  const b = link.link({ elements: gElements(), consumes: [item], provides: prefixOnly }, {});
  assert.ok(b.edges.find(x => x.from === 'ui' && x.to === 'api'), 'a route known only by its prefix keeps prefix matching');
  const hub = link.link({ elements: gElements(), consumes: [{ owner: 'ui', kind: 'hub', key: '/hubs/chat/negotiate', evidence: ev('ui/h.ts', 1) }], provides: [{ owner: 'api', kind: 'hub', key: '/hubs/chat', evidence: ev('api/H.cs', 1) }] }, {});
  assert.ok(hub.edges.find(x => x.kind === 'realtime'), 'hubs still match by prefix');
});

test('a method mismatch through a gateway binding is reported against the gateway', () => {
  const c = { ...gCall('/api/widgets', 'DELETE'), env: 'GW_URL' };
  const r = link.link({ elements: gElements(), consumes: [c], provides: gProvides() }, { bindings: { GW_URL: 'Edge Gateway' } });
  assert.equal(r.unresolved.length, 1);
  assert.equal(r.unresolved[0].where, 'Edge Gateway');
  assert.match(r.unresolved[0].what, /DELETE "\/api\/widgets"/);
});
