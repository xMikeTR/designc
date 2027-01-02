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
  const { A, doc, compileContracts } = contractsRig({ host, cfg: { contracts: { command: 'compile {agents} {out}' } } });
  await compileContracts();
  assert.deepEqual(host.calls.map(c => c.name), ['write', 'remove', 'runCheck', 'read']);
  assert.deepEqual(host.callsTo('write')[0].args, [Contracts.PATHS.agents, JSON.stringify(doc, null, 2) + '\n']);
  assert.deepEqual(host.callsTo('remove')[0].args, [Contracts.PATHS.result]);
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
const DAY = 86400000;
const ltRig = (host, A) => load('leadtimeview.js', ['A', 'host', 'LeadTime', 'renderSpecial', 'esc', 'trunc'], 'return { LT, leadTimeLoadGit, leadTimeHtml, leadTimeKey };',
  A, host, LeadTime, () => { A.redraws = (A.redraws || 0) + 1; }, s => s, s => s);
const reg = name => ({ root: `/${name}`, name });   // the shape app.js stores in A.root

test('leadTimeLoadGit turns git history read through the host into created, accepted and model times', async () => {
  const log = { 'reqs/R1.yaml': [{ date: '2026-03-02T00:00:00Z' }, { date: '2026-03-01T00:00:00Z' }], 'acc/AC1.yaml': [{ date: '2026-03-05T00:00:00Z' }], model: [{ date: '2026-03-03T00:00:00Z' }] };
  const host = fakeHost({ gitLog: rel => Promise.resolve(log[rel] || null) });
  const A = { root: reg('reg'), requirements: [{ id: 'R1', title: 'One', _path: 'reqs/R1.yaml' }, { id: 'R2' }], acceptance: [{ requirement: 'R1', _path: 'acc/AC1.yaml' }, { requirement: 'R1' }], cfg: {}, ledger: [], work: [] };
  const api = ltRig(host, A);
  A.active = 'special:improve';
  await api.leadTimeLoadGit();
  assert.deepEqual(api.LT.git.created, { R1: Date.parse('2026-03-01T00:00:00Z') });
  assert.deepEqual(api.LT.git.accepted, { R1: Date.parse('2026-03-05T00:00:00Z') });
  assert.deepEqual(api.LT.git.model, [Date.parse('2026-03-03T00:00:00Z')]);
  assert.deepEqual(host.callsTo('gitLog').map(c => c.args), [['reqs/R1.yaml', 200], ['acc/AC1.yaml', 200], ['model', 200]]);
  assert.equal(A.redraws, 1);
  await api.leadTimeLoadGit(); // same registry: read once
  assert.equal(host.callsTo('gitLog').length, 3);
  const html = api.leadTimeHtml();
  assert.match(html, /data-lt-row="R1"/);
  // created 1 Mar, model 3 Mar, accepted 5 Mar: each of those two stages is two days after the one before it
  assert.ok(LeadTime.fmt(2 * DAY));
  assert.match(html, new RegExp(`data-lt-stage="model">${LeadTime.fmt(2 * DAY)}<`));
  assert.match(html, new RegExp(`data-lt-stage="accepted">${LeadTime.fmt(2 * DAY)}<`));
});

test('leadTimeLoadGit survives git being unavailable: a rejection, and the { error } an untrusted folder or git failure really returns', async () => {
  for (const gitLog of [() => Promise.reject(new Error('not a repo')), () => Promise.resolve({ error: 'folder not trusted' })]) {
    const host = fakeHost({ gitLog });
    const A = { root: reg('reg'), requirements: [{ id: 'R1', _path: 'r.yaml' }], acceptance: [], cfg: {} };
    const api = ltRig(host, A);
    await api.leadTimeLoadGit();
    assert.deepEqual(api.LT.git, { created: {}, accepted: {}, model: [] });
    assert.equal(host.callsTo('gitLog').length, 2);   // the requirement file and the model folder were both asked
  }
});

test('switching to another registry with the same counts reloads its history', async () => {
  const host = fakeHost({ gitLog: rel => Promise.resolve([{ date: rel === 'r.yaml' ? '2026-03-01T00:00:00Z' : '2026-03-09T00:00:00Z' }]) });
  const A = { root: reg('one'), requirements: [{ id: 'R1', _path: 'r.yaml' }], acceptance: [], cfg: {} };
  const api = ltRig(host, A);
  await api.leadTimeLoadGit();
  assert.equal(host.callsTo('gitLog').length, 2);
  A.root = reg('two');
  await api.leadTimeLoadGit();
  assert.equal(host.callsTo('gitLog').length, 4);
  const two = api.leadTimeKey();
  A.root = reg('one');
  assert.notEqual(api.leadTimeKey(), two);
});

// featureview.js: features/*.yaml and ui/specs/*.json come from host.list; a file that does not parse is listed by path.
const featRig = (host, A, api = 'loadFeatures, featuresHtml') => load('featureview.js', ['A', 'host', 'FeatureMap', 'Core', 'textOf', 'jsyaml', 'esc', 'plural'], `return { ${api} };`,
  A, host, FeatureMap, { resolveElement: () => null }, () => undefined, jsyaml, s => s, (n, w) => `${n} ${w}`);
// A list that honours the extension filter, like the real one.
const listFrom = files => (dir, exts) => Promise.resolve((files[dir] || []).filter(f => !exts || exts.some(e => f.path.endsWith(e))));

test('loadFeatures reads features through host.list and separates unreadable files', async () => {
  const files = {
    features: [{ path: 'features/b.yaml', text: ':\n  - [' }, { path: 'features/a.yaml', text: 'id: F1\ntitle: Orders\nscreens: [orders, ghost]\n' }, { path: 'features/notes.txt', text: 'id: NOPE' }],
    'ui/specs': [{ path: 'ui/specs/orders.json', text: '{"screen":"orders"}' }, { path: 'ui/specs/readme.txt', text: 'ghost' }],
  };
  const host = fakeHost({ list: listFrom(files) });
  const A = { root: reg('reg'), requirements: [], acceptance: [] };
  const api = featRig(host, A);
  await api.loadFeatures();
  assert.deepEqual(host.callsTo('list').map(c => c.args).sort((x, y) => x[0].localeCompare(y[0])), [['features', ['.yaml', '.yml']], ['ui/specs', ['.json']]]);
  assert.deepEqual(A.features.map(f => f.path), ['features/a.yaml']);
  assert.deepEqual(A.featureBad, ['features/b.yaml']);
  assert.ok(A.featureProblems.some(p => p.path === 'features/b.yaml'));
  // the loaded spec makes "orders" known; "ghost" has none and is the only screen reported missing
  const missing = A.featureProblems.filter(p => /has no spec/.test(p.msg));
  assert.equal(missing.length, 1);
  assert.match(missing[0].msg, /"ghost"/);
  assert.ok(!A.featureProblems.some(p => /"orders" has no spec/.test(p.msg)));
  const html = api.featuresHtml();
  assert.match(html, /data-feature="F1"/);
  assert.match(html, /data-feature-bad="features\/b.yaml"/);
});

test('loadFeatures treats a failing host.list as no files', async () => {
  const host = fakeHost({ list: () => Promise.reject(new Error('no folder')) });
  const A = { root: reg('reg') };
  const api = featRig(host, A, 'loadFeatures');
  await api.loadFeatures();
  assert.deepEqual([A.features, A.featureBad], [[], []]);
});
