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

test('Core.repoOf: an element inherits the nearest d.repo of its container, so a UI component is not asked or defaulted', () => {
  const Core = require('../renderer/core.js');
  const m = Core.parse(`workspace "Shop" {
  model {
    s = softwareSystem "Shop" {
      api = container "Orders API" { properties { d.repo "Api" } 
        list = component "OrdersList" { properties { d.code "src/ui/**" } } }
      web = container "Web"
    }
  }
}`);
  const list = [...m.elements.values()].find(e => e.name === 'OrdersList'), web = [...m.elements.values()].find(e => e.name === 'Web');
  assert.equal(Core.repoOf(m, list), 'Api');
  assert.equal(Core.repoOf(m, web), null);
  const d = Work.fromRequirement({ req: REQ, elements: [{ name: 'OrdersList', code: ['src/ui/**'], repo: Core.repoOf(m, list) }], repos: REPOS, uiNames: ['OrdersList'], uiRepo: 'Ui' });
  assert.equal(d.prefill.repo, '../api');
});

test('uiRepo reads ui.screens with the references keys too: Web -> legacy is a screen in a reference, not repo Web', () => {
  const cfg = { repos: { Web: '../w', Api: '../a' }, references: { legacy: '../old' }, ui: { screens: { Web: { legacy: ['src/**'] } } } };
  assert.equal(UiScreens.uiRepo(cfg), null);
  assert.equal(UiScreens.uiRepo({ ...cfg, ui: { screens: { Web: { tags: ['src/**'] } } } }), 'Web');
});

test('uiRepo ignores data references: ui.screens.Web.Orders with a data reference Orders is still repo Web', () => {
  const cfg = { repos: { Web: '../w', Api: '../a' }, references: { Orders: { kind: 'data', path: 'd' } }, ui: { screens: { Web: { Orders: ['src/**'] } } } };
  assert.equal(UiScreens.uiRepo(cfg), 'Web');
});

test('uiRepoPath: the named UI repo, else the one repo or code reference ending in UI, else null', () => {
  assert.equal(UiScreens.uiRepoPath({ repos: { Api: '../api', Front: '../front' }, ui: { repo: 'Front' } }), '../front');
  assert.equal(UiScreens.uiRepoPath({ codebase: '../X-API', references: { ui: { path: 'C:\\src\\X-UI' } } }), 'C:\\src\\X-UI');
  assert.equal(UiScreens.uiRepoPath({ codebase: '../X-API', references: { front: '../X-UI/' } }), '../X-UI/');
  assert.equal(UiScreens.uiRepoPath({ references: { a: '../A-UI', b: '../B-UI' } }), null);
  assert.equal(UiScreens.uiRepoPath({ references: { d: { path: '../Data-UI', kind: 'data' } } }), null);
  assert.equal(UiScreens.uiRepoPath({ codebase: '../X-API' }), null);
});
