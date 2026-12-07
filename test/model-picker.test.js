// The model picker (renderer/llm.js: chip, menu, switching) and the gateway model list (llm-net.js gatewayModels).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const Llm = require('../renderer/llm.js');
const LlmNet = require('../llm-net.js');

const CFG = {
  llm: { provider: 'vertex', project: 'proj-1', region: 'europe-west1', model: 'claude-sonnet-4-5@20250929', maxTokens: 2000 },
  llmProviders: { vertex: { project: 'proj-1', region: 'europe-west1' }, anthropic: { apiKeyEnv: 'MY_ANT' }, openai: { baseUrl: 'https://g/v1', apiKeyEnv: 'GW_KEY', litellmMetadata: true }, 'claude-code': {} },
};

test('switching builds llm from the provider, its saved fields and the model', () => {
  assert.deepEqual(Llm.switchTo(CFG, 'anthropic', 'claude-opus-4-5'), { provider: 'anthropic', model: 'claude-opus-4-5', apiKeyEnv: 'MY_ANT', maxTokens: 2000 });
  assert.deepEqual(Llm.switchTo(CFG, 'openai', 'gpt-x'), { model: 'gpt-x', baseUrl: 'https://g/v1', apiKeyEnv: 'GW_KEY', litellmMetadata: true, maxTokens: 2000 }, 'the gateway is written without provider, as the Set up page does');
  assert.deepEqual(Llm.switchTo(CFG, 'claude-code', 'haiku'), { provider: 'claude-code', model: 'haiku', maxTokens: 2000 });
  assert.deepEqual(Llm.switchTo(CFG, 'vertex', 'claude-haiku-4-5@20251001'), { provider: 'vertex', model: 'claude-haiku-4-5@20251001', project: 'proj-1', region: 'europe-west1', maxTokens: 2000 }, 'the same provider keeps its fields');
});

test('pick remembers the provider it leaves, keeps every other key, and does not mutate', () => {
  const cfg = { model: 'm.dsl', agents: { grill: { model: 'x' } }, llm: { baseUrl: 'https://g/v1', apiKeyEnv: 'GW_KEY', model: 'a' } };
  const copy = JSON.parse(JSON.stringify(cfg));
  const out = Llm.pick(cfg, 'anthropic', 'claude-sonnet-4-5');
  assert.deepEqual(out, { model: 'm.dsl', agents: { grill: { model: 'x' } }, llmProviders: { openai: { baseUrl: 'https://g/v1', apiKeyEnv: 'GW_KEY' } }, llm: { provider: 'anthropic', model: 'claude-sonnet-4-5' } });
  assert.deepEqual(cfg, copy);
  assert.deepEqual(Llm.pick({}, 'claude-code', 'sonnet'), { llm: { provider: 'claude-code', model: 'sonnet' } }, 'a folder with no llm gets just the pick');
});

test('an older file without llmProviders lists only its current provider', () => {
  const old = { llm: { provider: 'anthropic', model: 'claude-sonnet-4-5' } };
  assert.deepEqual(Llm.configured(old), ['anthropic']);
  assert.deepEqual(Llm.menu(old).groups.map(g => g.provider), ['anthropic']);
  assert.deepEqual(Llm.configured({}), []);
  assert.deepEqual(Llm.configured({ llm: { model: 'm', baseUrl: 'https://g/v1' } }), ['openai'], 'no provider means the gateway');
});

test('the menu groups configured providers, checks the current model and always lists it', () => {
  const m = Llm.menu(CFG, { fetched: { openai: ['gw-a', 'gw-b'] } });
  assert.deepEqual(m.groups.map(g => g.provider), ['openai', 'anthropic', 'vertex', 'claude-code']);
  const vertex = m.groups.find(g => g.provider === 'vertex');
  assert.deepEqual(vertex.items.filter(i => i.current).map(i => i.id), ['claude-sonnet-4-5@20250929']);
  assert.equal(m.groups.flatMap(g => g.items).filter(i => i.current).length, 1);
  assert.deepEqual(m.groups[0].items.map(i => i.id), ['gw-a', 'gw-b']);
  assert.deepEqual(m.actions.map(a => a.kind), ['other', 'manage']);
  const odd = Llm.menu({ ...CFG, llm: { ...CFG.llm, model: 'my-tuned@1' } });
  assert.deepEqual(odd.groups.find(g => g.provider === 'vertex').items[0], { id: 'my-tuned@1', label: 'my-tuned@1', current: true });
});

test('filtering narrows by label, id or provider name, and never hides the actions', () => {
  const ids = f => Llm.menu(CFG, { filter: f }).groups.flatMap(g => g.items.map(i => `${g.provider}:${i.id}`));
  assert.deepEqual(ids('haiku vertex'), ['vertex:claude-haiku-5-5', 'vertex:claude-haiku-4-5@20251001']);
  assert.deepEqual(ids('OPUS cli'), ['claude-code:opus']);
  assert.deepEqual(ids('nothing-like-this'), []);
  assert.deepEqual(Llm.menu(CFG, { filter: 'zzz' }).actions.length, 2);
});

test('the chip shows the model and provider, and says when a role overrides it', () => {
  assert.deepEqual(Llm.chip(CFG, 'architect'), { label: 'Claude Sonnet 4.5', provider: 'Vertex', id: 'claude-sonnet-4-5@20250929', role: false });
  const roled = { ...CFG, agents: { grill: { model: 'claude-opus-4-5@20251101' } } };
  assert.deepEqual(Llm.chip(roled, 'grill'), { label: 'Claude Opus 4.5', provider: 'Vertex', id: 'claude-opus-4-5@20251101', role: true });
  assert.equal(Llm.chip(roled, 'architect').role, false);
  assert.equal(Llm.chip({}, 'architect').label, 'No model');
  assert.equal(Llm.chip({ llm: { provider: 'claude-code' } }, null).label, 'Default');
});

test('llmProviders never holds a secret: only whitelisted fields, and an apiKeyEnv that is a name', () => {
  const dirty = { provider: 'anthropic', model: 'm', apiKeyEnv: 'sk-ant-abc123', baseUrl: 'https://api.example.com', apiKey: 'sk-real', token: 't' };
  assert.deepEqual(Llm.providerFields(dirty), { baseUrl: 'https://api.example.com' });
  assert.deepEqual(Llm.remember({}, { ...dirty, apiKeyEnv: 'MY_KEY' }), { anthropic: { apiKeyEnv: 'MY_KEY', baseUrl: 'https://api.example.com' } });
  const all = JSON.stringify(Llm.remember(Llm.remember({}, { baseUrl: 'g', apiKey: 'S3CRET', model: 'm' }), { provider: 'vertex', project: 'p', accessToken: 'S3CRET' }));
  assert.ok(!all.includes('S3CRET') && !all.includes('"model"'));
});

test('a typed model id is checked before it is saved', () => {
  assert.equal(Llm.modelProblem('vertex', 'claude-sonnet-4-5@20250929'), null);
  assert.ok(Llm.modelProblem('vertex', 'has space'));
  assert.ok(Llm.modelProblem('anthropic', '../x'));
  assert.ok(Llm.modelProblem('openai', ''));
  assert.equal(Llm.modelProblem('openai', 'vendor/model:latest'), null);
});

let server, port, seen;
before(async () => {
  server = http.createServer((req, res) => {
    seen = { url: req.url, auth: req.headers.authorization };
    if (req.url === '/bad/models') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{}'); }
    if (req.url === '/junk/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('not json'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'claude-sonnet' }, { id: 'gpt-x' }, { id: 'claude-sonnet' }, { id: 'has space' }, {}, 5] }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
});
after(() => server.close());

test('the gateway model list is asked from GET /models with the key read from its variable', async () => {
  const r = await LlmNet.gatewayModels({ baseUrl: `http://127.0.0.1:${port}/v1/`, apiKeyEnv: 'GW_KEY' }, { env: { GW_KEY: 'k9' } });
  assert.deepEqual(r, { models: ['claude-sonnet', 'gpt-x'] });
  assert.equal(seen.url, '/v1/models');
  assert.equal(seen.auth, 'Bearer k9');
});

test('the gateway model list fails soft: no URL, a refusal, bad JSON, no server', async () => {
  assert.deepEqual(await LlmNet.gatewayModels({}, { env: {} }), { error: 'not_configured' });
  assert.deepEqual(await LlmNet.gatewayModels({ baseUrl: `http://127.0.0.1:${port}/bad` }, { env: {} }), { error: 'http', status: 401 });
  assert.deepEqual(await LlmNet.gatewayModels({ baseUrl: `http://127.0.0.1:${port}/junk` }, { env: {} }), { models: [] });
  assert.equal((await LlmNet.gatewayModels({ baseUrl: 'http://127.0.0.1:1' }, { env: {} })).error, 'network');
  assert.equal(seen.auth, undefined, 'no key variable set: no Authorization header');
});
