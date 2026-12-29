// D4: the repo of a new work item from a requirement. Made-up names only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Work = require('../renderer/work.js');
const UiScreens = require('../renderer/ui-screens.js');

const T = id => `id: ${id}\ntitle: ""\nrequirement: TODO\nelements: []\n# repo: ../my-repo            # defaults to designc.json codebase\nwrites: []\ndepends_on: []\ndone_when:\n  - gate: "TODO a command that exits 0 when this is done"\n`;
const REQ = { id: 'ORD-1', title: 'Tag orders', elements: ['OrdersList'] };
const EL = [{ name: 'OrdersList', code: ['src/ui/**'], repo: null }];
const REPOS = { Api: '../api', Ui: '../ui' };

test('a UI element with no d.repo defaults to the UI repo designc.json names', () => {
  const d = Work.fromRequirement({ req: REQ, elements: EL, repos: REPOS, gate: 'npm test', uiNames: ['OrdersList'], uiRepo: 'Ui' });
  assert.equal(d.askRepo, null);
  assert.equal(yaml.load(Work.prefill(T('w'), d.prefill)).repo, '../ui');
});

test('no UI repo named and several repos: ask, and leave no repo on the item (never a silent default)', () => {
  const d = Work.fromRequirement({ req: REQ, elements: EL, repos: REPOS, gate: 'npm test', uiNames: ['OrdersList'], uiRepo: null });
  assert.deepEqual(d.askRepo, ['Api', 'Ui']);
  assert.equal(d.prefill.repo, null);
});

test('a non-UI element with several repos also asks; one repo or none does not', () => {
  assert.deepEqual(Work.fromRequirement({ req: REQ, elements: EL, repos: REPOS, uiNames: [], uiRepo: 'Ui' }).askRepo, ['Api', 'Ui']);
  assert.equal(Work.fromRequirement({ req: REQ, elements: EL, repos: { Only: '../x' }, uiNames: [] }).askRepo, null);
  assert.equal(Work.fromRequirement({ req: REQ, elements: EL, repos: null }).askRepo, null);
});

test('an element that names its own repo (d.repo) still wins over the UI default', () => {
  const d = Work.fromRequirement({ req: REQ, elements: [{ ...EL[0], repo: 'Api' }], repos: REPOS, uiNames: ['OrdersList'], uiRepo: 'Ui' });
  assert.equal(d.prefill.repo, '../api');
  assert.equal(d.askRepo, null);
});

test('uiRepo: ui.repo, else the one repo ui.screens names, else a repo called Ui; several candidates give null', () => {
  assert.equal(UiScreens.uiRepo({ repos: REPOS, ui: { repo: 'Api' } }), 'Api');
  assert.equal(UiScreens.uiRepo({ repos: { A: '../a', Web: '../w' }, ui: { screens: { Web: { tags: ['src/**'] } } } }), 'Web');
  assert.equal(UiScreens.uiRepo({ repos: REPOS }), 'Ui');
  assert.equal(UiScreens.uiRepo({ repos: { A: '../a', B: '../b' } }), null);
  assert.equal(UiScreens.uiRepo({ repos: { A: '../a', B: '../b' }, ui: { screens: { A: { x: ['a/**'] }, B: { y: ['b/**'] } } } }), null);
  assert.equal(UiScreens.uiRepo({ codebase: '../c' }), null);
});
