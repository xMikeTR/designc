// The requirement flow (renderer/flow.js) and the work item derived from the model (Work.fromRequirement).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Flow = require('../renderer/flow.js');
const Work = require('../renderer/work.js');

const base = { elements: 0, codeMap: true, landing: 'none', scenarios: 0, ui: true, acceptance: 0, items: [] };
const next = s => Flow.of({ ...base, ...s }).next;

test('flow: each step names the one next action, in order', () => {
  assert.deepEqual(next({}), { action: 'map', label: 'Map to elements' });
  assert.equal(next({ elements: 2, codeMap: false }).action, 'extract');
  assert.equal(next({ elements: 2 }).action, 'land');
  assert.equal(next({ elements: 2, landing: 'proposed' }).action, 'reviewland');
  assert.equal(next({ elements: 2, landing: 'approved' }).action, 'scenarios');
  assert.equal(next({ elements: 2, landing: 'approved', scenarios: 1 }).action, 'acceptance');
  assert.equal(next({ elements: 2, landing: 'approved', scenarios: 1, acceptance: 1 }).action, 'item');
  assert.deepEqual(next({ elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: [{ id: 'W-1', frozen: false, state: 'backlog' }] }), { action: 'freeze', label: 'Freeze W-1', item: 'W-1' });
  assert.equal(next({ elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: [{ id: 'W-1', frozen: true, state: 'active' }] }).action, 'work');
  const done = Flow.of({ ...base, elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: [{ id: 'W-1', frozen: true, state: 'done' }] });
  assert.equal(done.next, null);
  assert.equal(done.stage, 'done');
  assert.equal(done.index, done.total);
});

test('flow: no acceptance criteria are asked of a requirement with no UI element; the stage is the last step done in order', () => {
  assert.equal(next({ elements: 1, landing: 'approved', scenarios: 1, ui: false }).action, 'item');
  const f = Flow.of({ ...base, elements: 1, scenarios: 3 });
  assert.equal(f.stage, 'mapped', 'scenarios before the landing do not move the stage past it');
  assert.equal(f.steps.find(s => s.key === 'described').done, true);
});

const T = id => `id: ${id}\ntitle: ""\n# A repo item names a requirement (or several: [DEMO-1, DEMO-2]) and the design elements it changes.\nrequirement: TODO\nelements: []\n# repo: ../my-repo            # defaults to designc.json codebase\nwrites: []                    # path patterns this item changes, for the conflict check\ndepends_on: []\ndone_when:\n  - gate: "TODO a command that exits 0 when this is done"\n`;
const REQ = { id: 'ORD-1', title: 'Tag matching orders', elements: ['OrdersList', 'Orders API'] };

test('work item from a requirement: writes from d.code, repo from d.repo, ui from its screens, landing review, gate from designc.json', () => {
  const d = Work.fromRequirement({ req: REQ, elements: [{ name: 'OrdersList', code: ['src/ui/**'], repo: 'Ui' }, { name: 'Orders API', code: ['src/api/**', 'src/shared/**'], repo: 'Ui' }],
    screens: [{ screen: 'orders', component: 'OrdersList' }, { screen: 'other', component: 'Elsewhere' }], landing: true, repos: { Ui: '../ui' }, gate: 'npm test' });
  assert.deepEqual(d.notes, []);
  assert.equal(d.title, 'Tag matching orders');
  const item = yaml.load(Work.prefill(T('w-tag'), d.prefill));
  assert.deepEqual([item.requirement, item.elements, item.repo, item.writes], ['ORD-1', ['OrdersList', 'Orders API'], '../ui', ['src/ui/**', 'src/api/**', 'src/shared/**']]);
  assert.deepEqual(item.done_when, [{ gate: 'npm test' }, { ui: 'orders' }, { review: 'landing' }]);
  assert.deepEqual(Work.validate(item, { requirements: [REQ], items: [], screens: ['orders'] }), []);
});

test('work item from a requirement: what the model does not settle stays for the person, said plainly, never guessed', () => {
  const d = Work.fromRequirement({ req: { ...REQ, elements: ['OrdersList', 'Orders API', 'Ghost'] }, elements: [{ name: 'OrdersList', code: null, repo: 'Ui' }, { name: 'Orders API', code: ['src/api/**'], repo: 'Api' }], repos: { Ui: '../ui', Api: '../api' } });
  assert.equal(d.notes.length, 4);
  assert.match(d.notes[0], /Not in the model: Ghost/);
  assert.match(d.notes[1], /No code area \(d\.code\) on OrdersList/);
  assert.match(d.notes[2], /2 repos \(Ui, Api\)/);
  assert.match(d.notes[3], /done_when needs a gate/);
  const item = yaml.load(Work.prefill(T('w-x'), d.prefill));
  assert.equal(item.repo, undefined, 'no repo picked when the elements disagree');
  assert.deepEqual(item.done_when, [{ gate: 'TODO a command that exits 0 when this is done' }], 'the TODO gate stays when there is no configured one');
});
