// Work.pickRequirements / setList / setRequirementsAndElements: the requirement checklist on a work item.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Work = require('../renderer/work.js');

const reqs = [
  { id: 'R-1', elements: ['A', 'B'] },
  { id: 'R-2', elements: ['B', 'C'] },
  { id: 'R-3', elements: ['D'] },
];

test('pickRequirements: the union of the ticked requirements elements, keeping the item\'s own order', () => {
  const p = Work.pickRequirements({ elements: ['B'] }, reqs, ['R-2', 'R-1']);
  assert.deepEqual(p.requirement, ['R-1', 'R-2']);
  assert.deepEqual(p.elements, ['B', 'A', 'C']);
  assert.deepEqual(p.added, ['A', 'C']);
  assert.deepEqual(p.dropped, []);
});

test('pickRequirements: elements no ticked requirement names are dropped, and said', () => {
  const p = Work.pickRequirements({ elements: ['A', 'D'] }, reqs, ['R-1']);
  assert.deepEqual(p.elements, ['A', 'B']);
  assert.deepEqual(p.dropped, ['D']);
});

test('pickRequirements: nothing ticked, unknown ids and a missing item do not throw', () => {
  assert.deepEqual(Work.pickRequirements({ elements: ['A'] }, reqs, []), { requirement: [], elements: [], dropped: ['A'], added: [] });
  assert.deepEqual(Work.pickRequirements(null, reqs, ['R-9']).requirement, []);
  assert.deepEqual(Work.pickRequirements({}, null, null).elements, []);
});

test('setRequirementsAndElements: one id stays a scalar, several become a list, other lines and comments are kept', () => {
  const t = 'id: W-1\ntitle: "T"  # keep\nrequirement: TODO\nelements: []\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n';
  const one = Work.setRequirementsAndElements(t, Work.pickRequirements({}, reqs, ['R-1']));
  assert.match(one, /^requirement: R-1$/m);
  assert.match(one, /^elements: \[A, B\]$/m);
  assert.match(one, /# keep/);
  const two = Work.setRequirementsAndElements(t, Work.pickRequirements({}, reqs, ['R-1', 'R-2']));
  assert.match(two, /^requirement: \[R-1, R-2\]$/m);
  assert.deepEqual(yaml.load(two).elements, ['A', 'B', 'C']);
  assert.equal(yaml.load(two).writes[0], 'src/**');
});

test('setRequirementsAndElements: replaces a block list, and the result validates', () => {
  const t = 'id: W-1\ntitle: T\nrequirement:\n  - R-1\n  - R-3\nelements:\n  - A\n  - D\ndone_when:\n  - gate: "true"\n';
  const out = Work.setRequirementsAndElements(t, Work.pickRequirements(yaml.load(t), reqs, ['R-1', 'R-2']));
  const item = yaml.load(out);
  assert.deepEqual(item.requirement, ['R-1', 'R-2']);
  assert.deepEqual(item.elements, ['A', 'B', 'C']);
  assert.deepEqual(Work.validate({ ...item, id: 'W-1' }, { requirements: reqs, items: [] }), []);
});

test('setList: adds the line before done_when when absent, refuses a block scalar', () => {
  const t = 'id: W-1\ntitle: T\ndone_when:\n  - gate: "true"\n';
  assert.match(Work.setList(t, 'requirement', ['R-1'], { scalarIfOne: true }), /^requirement: R-1\ndone_when:/m);
  assert.equal(Work.setList('elements: |\n  A\n', 'elements', ['A']), null);
  assert.equal(Work.setList('elements: [A, \n', 'elements', ['A']), null);
});
