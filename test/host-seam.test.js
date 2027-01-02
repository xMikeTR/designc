// The window.host seam in use: real renderer classic scripts (contractsview.js, leadtimeview.js, featureview.js) loaded with new Function,
// `host` being the fake from test/support/fake-host.js. No Electron, no DOM, no fs beyond reading the scripts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeHost } = require('./support/fake-host.js');
const Contracts = require('../renderer/contracts.js');
const LeadTime = require('../renderer/leadtime.js');
const FeatureMap = require('../renderer/featuremap.js');
const jsyaml = require('js-yaml');

const src = f => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const load = (file, params, body, ...args) => new Function(...params, `${src(file)}\n${body}`)(...args);

// contractsview.js: compileContracts writes agents.json, runs the person's command, reads result.json, and keeps the verdict in A.
function contractsRig({ host, cfg }) {
  const A = { cfg, root: { root: '/reg' }, platform: 'linux', running: false }, toasts = [];
  const doc = { agents: [{ id: 'a1', name: 'Triage', autonomy: 'act' }] };
  const api = load('contractsview.js',
    ['A', 'host', 'Contracts', 'Core', 'modelSrc', 'dirtyBuffers', 'toast', 'dispatchAbs', 'showPanel', 'renderStatus', 'appendOutput', 'recompile', 'renderSidebar', 'plural', 'section', 'esc'],
    'return { compileContracts, contractFiles };',
    A, host, Contracts, { handoverAgents: () => doc, _shared: { hash16: s => s } }, () => 'src', () => false, (m, k) => toasts.push([m, k]),
    p => `/reg/${p}`, () => {}, () => {}, () => {}, () => {}, () => {}, (n, w) => `${n} ${w}`, () => '', s => s);
  return { A, toasts, doc, ...api };
}
const okResult = JSON.stringify({ schema: 'designc.contracts.result/2', agents_hash: 'h', agents: [{ id: 'a1', status: 'compiled', policy: 'contracts/out/a1.p' }] });

test('compileContracts writes the agents file, runs the command, and keeps the parsed result', async () => {
  const host = fakeHost({ runCheck: () => Promise.resolve({ code: 0 }), read: rel => Promise.resolve(rel === Contracts.PATHS.result ? okResult : null) });
  const { A, compileContracts } = contractsRig({ host, cfg: { contracts: { command: 'compile {agents} {out}' } } });
  await compileContracts();
  assert.deepEqual(host.calls.map(c => c.name), ['write', 'remove', 'runCheck', 'read']);
  assert.equal(host.callsTo('write')[0].args[0], Contracts.PATHS.agents);
  assert.match(host.callsTo('runCheck')[0].args[1], /^compile '\/reg\/contracts\/agents.json' '\/reg\/contracts\/out'$/);
  assert.equal(A.contractsState.result.agents[0].status, 'compiled');
  assert.equal(A.contractsText, okResult);
  assert.equal(A.running, false);
});

test('compileContracts reports a command that wrote no result file', async () => {
  const host = fakeHost({ runCheck: () => Promise.resolve({ code: 2 }), read: () => Promise.reject(new Error('ENOENT')) });
  const { A, compileContracts } = contractsRig({ host, cfg: { contracts: { command: 'compile {agents}' } } });
  await compileContracts();
  assert.match(A.contractsState.error, /exited with 2 but wrote no contracts\/out\/result\.json/);
});

test('compileContracts stops at the trust prompt and never reads a result', async () => {
  const host = fakeHost({ runCheck: () => Promise.resolve({ cancelled: true }) });
  const { A, compileContracts } = contractsRig({ host, cfg: { contracts: { command: 'compile {agents}' } } });
  await compileContracts();
  assert.equal(host.callsTo('read').length, 0);
  assert.equal(A.contractsState, undefined);
  assert.equal(A.running, false);
});

test('compileContracts without a contracts setting touches the host not at all', async () => {
  const host = fakeHost();
  const { toasts, compileContracts } = contractsRig({ host, cfg: {} });
  await compileContracts();
  assert.equal(host.calls.length, 0);
  assert.equal(toasts[0][1], 'error');
});

test('contractFiles lists each compiled path once', () => {
  const { contractFiles } = contractsRig({ host: fakeHost(), cfg: {} });
  assert.deepEqual(contractFiles(JSON.stringify({ agents: [{ policy: 'p', files: ['f', 'p'] }, { policy: 'q' }] })), ['p', 'f', 'q']);
  assert.deepEqual(contractFiles('not json'), []);
});

// leadtimeview.js: the oldest git commit of each requirement, acceptance and model file becomes the lead-time facts.
test('leadTimeLoadGit turns git history read through the host into created, accepted and model times', async () => {
  const log = { 'reqs/R1.yaml': [{ date: '2026-03-02T00:00:00Z' }, { date: '2026-03-01T00:00:00Z' }], 'acc/AC1.yaml': [{ date: '2026-03-05T00:00:00Z' }], model: [{ date: '2026-03-03T00:00:00Z' }] };
  const host = fakeHost({ gitLog: rel => Promise.resolve(log[rel] || null) });
  const A = { root: '/reg', requirements: [{ id: 'R1', _path: 'reqs/R1.yaml' }, { id: 'R2' }], acceptance: [{ requirement: 'R1', _path: 'acc/AC1.yaml' }, { requirement: 'R1' }], cfg: {}, ledger: [], work: [] };
  let redraws = 0;
  const api = load('leadtimeview.js', ['A', 'host', 'LeadTime', 'renderSpecial', 'esc', 'trunc'], 'return { LT, leadTimeLoadGit, leadTimeHtml };',
    A, host, LeadTime, () => { redraws++; }, s => s, s => s);
  A.active = 'special:improve';
  await api.leadTimeLoadGit();
  assert.deepEqual(api.LT.git.created, { R1: Date.parse('2026-03-01T00:00:00Z') });
  assert.deepEqual(api.LT.git.accepted, { R1: Date.parse('2026-03-05T00:00:00Z') });
  assert.deepEqual(api.LT.git.model, [Date.parse('2026-03-03T00:00:00Z')]);
  assert.deepEqual(host.callsTo('gitLog').map(c => c.args[0]), ['reqs/R1.yaml', 'acc/AC1.yaml', 'model']);
  assert.equal(redraws, 1);
  await api.leadTimeLoadGit(); // same registry: read once
  assert.equal(host.callsTo('gitLog').length, 3);
  assert.match(api.leadTimeHtml(), /data-lt-row="R1"/);
});

test('leadTimeLoadGit survives git being unavailable', async () => {
  const host = fakeHost({ gitLog: () => Promise.reject(new Error('not a repo')) });
  const A = { root: '/reg', requirements: [{ id: 'R1', _path: 'r.yaml' }], acceptance: [], cfg: {} };
  const api = load('leadtimeview.js', ['A', 'host', 'LeadTime', 'renderSpecial', 'esc', 'trunc'], 'return { LT, leadTimeLoadGit };', A, host, LeadTime, () => {}, s => s, s => s);
  await api.leadTimeLoadGit();
  assert.deepEqual(api.LT.git, { created: {}, accepted: {}, model: [] });
});

// featureview.js: features/*.yaml and ui/specs/*.json come from host.list; a file that does not parse is listed by path.
test('loadFeatures reads features through host.list and separates unreadable files', async () => {
  const files = { features: [{ path: 'features/b.yaml', text: ':\n  - [' }, { path: 'features/a.yaml', text: 'id: F1\ntitle: Orders\nscreens: [orders]\n' }], 'ui/specs': [{ path: 'ui/specs/orders.json', text: '{"screen":"orders"}' }] };
  const host = fakeHost({ list: dir => Promise.resolve(files[dir]) });
  const A = { root: '/reg', requirements: [], acceptance: [] };
  const api = load('featureview.js', ['A', 'host', 'FeatureMap', 'Core', 'textOf', 'jsyaml', 'esc', 'plural'], 'return { loadFeatures, featuresHtml };',
    A, host, FeatureMap, { resolveElement: () => null }, () => undefined, jsyaml, s => s, (n, w) => `${n} ${w}`);
  await api.loadFeatures();
  assert.deepEqual(host.callsTo('list').map(c => c.args[0]).sort(), ['features', 'ui/specs']);
  assert.deepEqual(A.features.map(f => f.path), ['features/a.yaml']);
  assert.deepEqual(A.featureBad, ['features/b.yaml']);
  assert.ok(A.featureProblems.some(p => p.path === 'features/b.yaml'));
  const html = api.featuresHtml();
  assert.match(html, /data-feature="F1"/);
  assert.match(html, /data-feature-bad="features\/b.yaml"/);
});

test('loadFeatures treats a failing host.list as no files', async () => {
  const host = fakeHost({ list: () => Promise.reject(new Error('no folder')) });
  const A = { root: '/reg' };
  const api = load('featureview.js', ['A', 'host', 'FeatureMap', 'Core', 'textOf', 'jsyaml', 'esc', 'plural'], 'return { loadFeatures };', A, host, FeatureMap, {}, () => undefined, jsyaml, s => s, () => '');
  await api.loadFeatures();
  assert.deepEqual([A.features, A.featureBad], [[], []]);
});
