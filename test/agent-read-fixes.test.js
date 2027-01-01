// get_ui_graph with no screen or a split repo, and read_parity over the older parity/<module>/ layout (made-up fixtures).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const UiGraph = require('../renderer/uigraph.js');
const Parity = require('../renderer/parity.js');

const g = name => ({ screens: [{ name, roots: [], components: [] }], components: [], controls: [] });

test('lookup: no screen lists the screens of every repo instead of failing "for undefined"', () => {
  const r = UiGraph.lookup({ codebase: g('orders'), Web: g('tags') }, undefined);
  assert.deepEqual(r.screens, [{ repo: 'codebase', name: 'orders' }, { repo: 'Web', name: 'tags' }]);
  assert.equal(r.error, undefined);
});

test('lookup: a screen in a split repo is found there; an unknown one names the screens that exist', () => {
  const graphs = { codebase: g('orders'), Web: g('tags') };
  const hit = UiGraph.lookup(graphs, 'tags');
  assert.equal(hit.repo, 'Web');
  assert.equal(hit.screen.name, 'tags');
  const miss = UiGraph.lookup(graphs, 'nope');
  assert.match(miss.error, /no UI graph for nope\. Screens it has: orders, tags/);
});

test('lookup: no graph at all says so', () => {
  assert.match(UiGraph.lookup({}, 'x').error, /no UI graph\. Ask the person/);
});

const SC = id => `id: ${id}\nscreen: tags\nsteps:\n  - action: goto\n    url: /tags\n`;

test('olderLayout: scenarios under parity/<module>/ and parity/<module>/scenarios/ are read; the current folders are not modules', () => {
  const files = [
    { path: 'parity/billing/p1.yaml', text: SC('p1') },
    { path: 'parity/crm/scenarios/p2.yml', text: SC('p2') },
    { path: 'parity/scenarios/p3.yaml', text: SC('p3') },
    { path: 'parity/qa/tags.yaml', text: 'bugs: []\n' },
    { path: 'parity/billing/notes.yaml', text: 'just: notes\n' },
    { path: 'parity/billing/bad.yaml', text: ': : :\n\t' },
  ];
  const out = Parity.olderLayout(files, t => yaml.load(t));
  assert.deepEqual(out.map(o => [o.id, o.module]), [['p1', 'billing'], ['p2', 'crm']]);
});

test('lookup: the same screen in two repos is ambiguous without repo; repo picks one', () => {
  const graphs = { codebase: g('tags'), legacy: g('tags') };
  const amb = UiGraph.lookup(graphs, 'tags');
  assert.equal(amb.screen, undefined);
  assert.match(amb.error, /codebase, legacy/);
  assert.equal(UiGraph.lookup(graphs, 'tags', 'legacy').repo, 'legacy');
  assert.match(UiGraph.lookup(graphs, 'tags', 'nope').error, /Repos it has: codebase, legacy/);
});

test('older layout: baseline and report are looked up at the id-based paths; scenarioProblems reports a bad older scenario', () => {
  assert.deepEqual(Parity.olderPaths('tag-flow'), { baseline: 'parity/baselines/tag-flow/legacy.json', report: 'parity/reports/tag-flow.json' });
  const [o] = Parity.olderLayout([{ path: 'parity/orders/tag-flow.yaml', text: 'id: tag-flow\nsteps:\n  - bogus: 1\n' }], t => yaml.load(t));
  assert.ok(Parity.scenarioProblems(o).length > 0);
  assert.deepEqual(Parity.scenarioProblems({ ...o, steps: [{ goto: { path: '/x' } }] }).filter(p => /step 1/.test(p)), []);
});

test('olderPaths: an id that is not one safe path segment reads nothing', () => {
  for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', null]) assert.equal(Parity.olderPaths(bad), null, String(bad));
  assert.ok(Parity.olderPaths('constructor'));
  const extra = new Map();
  assert.equal(extra.get('constructor'), undefined);
});

test('scenarioProblems on an older row flags an unknown test scenario id when the known ids are passed', () => {
  const sc = { id: 'tag-flow', steps: [{ goto: { path: '/x' } }], test_scenarios: ['ghost'] };
  assert.equal(Parity.scenarioProblems(sc, { testScenarios: ['real'] }).length, 1);
});

test('lookup: names differing only by case in one repo list the exact names, not repo advice', () => {
  const two = { codebase: { screens: [{ name: 'Tags', roots: [] }, { name: 'tags', roots: [] }], components: [], controls: [] } };
  const r = UiGraph.lookup(two, 'TAGS');
  assert.match(r.error, /Tags, tags/);
  assert.doesNotMatch(r.error, /repo set to/);
});
