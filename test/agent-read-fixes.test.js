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
