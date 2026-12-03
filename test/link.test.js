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
