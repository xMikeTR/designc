// loadWork (renderer/workview.js, a classic script) run in a vm: two overlapping calls must not both fill the same arrays.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const yaml = require('js-yaml');
const Work = require('../renderer/work.js');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'workview.js'), 'utf8');
const tick = () => new Promise(r => setTimeout(r, 5));

function setup(files, { slowFirst = false } = {}) {
  let listCalls = 0;
  const host = {
    list: async dir => {
      const n = dir === 'work' ? ++listCalls : 0;
      await tick(); if (slowFirst && dir === 'work' && n === 1) { await tick(); await tick(); }
      return dir === 'work' ? [...files.entries()].map(([p, text]) => ({ path: p, text })) : [];
    },
  };
  const ctx = vm.createContext({
    document: { addEventListener: () => {}, querySelector: () => null, querySelectorAll: () => [] },
    Work, jsyaml: yaml, host, textOf: () => undefined, Records: require('../renderer/records.js'), refreshDigest: () => {}, refreshCoverage: () => {}, gapsInvalidate: () => {}, console,
    loadTestScenarios: async () => { await tick(); }, loadParityScenarios: async () => { await tick(); }, loadFeatures: async () => { await tick(); },
    A: { requirements: [], parityIds: [], ui: null, features: [], featureBad: [] },
  });
  vm.runInContext(SRC, ctx, { filename: 'workview.js' });
  return ctx;
}
const item = id => `id: ${id}\ntitle: t\ntarget: { document: "https://x" }\n`;

test('two overlapping loads report no duplicate work item id and list each item once', async () => {
  const ctx = setup(new Map([['work/a.yaml', item('a')], ['work/b.yaml', item('b')]]));
  await Promise.all([vm.runInContext('loadWork()', ctx), vm.runInContext('loadWork()', ctx)]);
  const A = vm.runInContext('A', ctx);
  assert.deepEqual([...A.work.map(i => i.id)], ['a', 'b']);
  assert.equal(A.workErrors.filter(e => /duplicate/.test(e.msg)).length, 0);
});

test('a load that arrives mid-run sees the files as they are after its call, and a real duplicate is still reported', async () => {
  const files = new Map([['work/a.yaml', item('a')]]);
  const ctx = setup(files, { slowFirst: true });
  const first = vm.runInContext('loadWork()', ctx);
  await tick();
  files.set('work/b.yaml', item('b')); files.set('work/c.yaml', item('a'));
  await vm.runInContext('loadWork()', ctx); await first;
  const A = vm.runInContext('A', ctx);
  assert.deepEqual([...A.work.map(i => i._path)].sort(), ['work/a.yaml', 'work/b.yaml', 'work/c.yaml']);
  assert.equal(A.workErrors.filter(e => /duplicate work item id/.test(e.msg)).length, 1);
});
