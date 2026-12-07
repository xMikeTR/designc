// L1: the requirement picture. Landing.forRequirement filters a layer to one requirement; Landing.picture says which boxes will change,
// are likely and are new; Landing.likelyBoxes maps a requirement's elements (d.code) to as-built boxes. All pure and read only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const { extract } = require('../extract.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'fullstack');
let cached = null;
async function world() {
  if (cached) return cached;
  const r = await extract(FIX), model = Core.parse(r.dsl);
  cached = { model, idx: Landing.buildIndex(model, r.facts) };
  return cached;
}
const item = (id, reqs) => ({ id, requirement: reqs });
const layer = (id, changes, over = {}) => ({ record: { ...Landing.newItemRecord(id), entry: { kind: 'screen', node: 'ui' }, path: [{ stage: 'api', node: 'Shop.Api' }], changes, ...over } });
const TWO = layer('W-1', [
  { node: 'Shop.Api/OrderRequest', what: 'filter', requirement: 'RE-1' },
  { node: 'Snowflake', what: 'column', requirement: 'RE-2' },
  { node: 'Discounts/Importer', what: 'new job', requirement: 'RE-2' },
]);

test('forRequirement: an item layer is filtered to the changes naming the requirement; entry and path belong to no one of several', () => {
  const a = Landing.forRequirement([TWO], 'RE-1', [item('W-1', ['RE-1', 'RE-2'])]);
  assert.equal(a.source, 'item'); assert.equal(a.key, 'W-1');
  assert.deepEqual(a.record.changes.map(c => c.node), ['Shop.Api/OrderRequest']);
  assert.equal(a.record.entry, null); assert.deepEqual(a.record.path, []);
  const b = Landing.forRequirement([TWO], 'RE-2', [item('W-1', ['RE-1', 'RE-2'])]);
  assert.deepEqual(b.record.changes.map(c => c.node), ['Snowflake', 'Discounts/Importer']);
});

test('forRequirement: an item with one requirement keeps its unnamed changes, entry and path; the input is not edited', () => {
  const l = layer('W-2', [{ node: 'Shop.Api', what: 'x' }]);
  const before = JSON.stringify(l);
  const r = Landing.forRequirement([l], 'RE-1', [item('W-2', 'RE-1')]);
  assert.equal(r.record.changes.length, 1); assert.ok(r.record.entry); assert.equal(r.record.path.length, 1);
  assert.equal(JSON.stringify(l), before);
});

test('forRequirement: another requirement of the item, an item that does not list it, and no layer at all place nothing', () => {
  assert.equal(Landing.forRequirement([TWO], 'RE-1', [item('W-9', ['RE-1'])]), null, 'no layer for W-9');
  assert.equal(Landing.forRequirement([TWO], 'RE-5', [item('W-1', ['RE-1', 'RE-2'])]), null, 'W-1 does not list RE-5');
  assert.equal(Landing.forRequirement([], 'RE-1', []), null);
  const onlyTwo = layer('W-3', [{ node: 'Snowflake', what: 'c', requirement: 'RE-2' }]);
  const r = Landing.forRequirement([onlyTwo], 'RE-1', [item('W-3', ['RE-1', 'RE-2'])]);
  assert.equal(r.record.changes.length, 0, 'listed but nothing placed for RE-1 yet');
});

test('forRequirement: the first item with a change wins; the requirement\'s own layer (before items) comes next', () => {
  const own = { record: { ...Landing.newRecord('RE-1'), changes: [{ node: 'Snowflake', what: 'old' }] } };
  const empty = layer('W-4', [{ node: 'Snowflake', what: 'c', requirement: 'RE-2' }]);
  const a = Landing.forRequirement([empty, own, TWO], 'RE-1', [item('W-4', ['RE-1', 'RE-2']), item('W-1', ['RE-1', 'RE-2'])]);
  assert.equal(a.key, 'W-1', 'W-4 has nothing for RE-1');
  const b = Landing.forRequirement([empty, own], 'RE-1', [item('W-4', ['RE-1', 'RE-2'])]);
  assert.equal(b.source, 'requirement'); assert.equal(b.record.changes[0].what, 'old');
});

test('forWholeItem: its own layer, else its requirements\' layers joined', () => {
  assert.equal(Landing.forWholeItem([TWO], item('W-1', ['RE-1'])).record.changes.length, 3);
  const r1 = { record: { ...Landing.newRecord('RE-1'), changes: [{ node: 'Snowflake', what: 'a' }] } }, r2 = { record: { ...Landing.newRecord('RE-2'), changes: [{ node: 'Shop.Api', what: 'b' }] } };
  assert.equal(Landing.forWholeItem([r1, r2], item('W-7', ['RE-1', 'RE-2'])).record.changes.length, 2);
  assert.equal(Landing.forWholeItem([], item('W-7', ['RE-1'])), null);
});

test('picture: placed boxes will change, own boxes not on the map are new, likely shows only while nothing is placed', async () => {
  const { idx, model } = await world();
  const view = Core.view(model, { level: 'container' });
  const rec = Landing.forRequirement([TWO], 'RE-2', [item('W-1', ['RE-1', 'RE-2'])]).record;
  const L = Landing.layerFor(idx, rec, 'container', view);
  const p = Landing.picture(L, new Set(['e_ui']), 'RE-2');
  assert.ok(p.change.has('e_snowflake')); assert.equal(p.fresh.size, 1); assert.equal(p.likely.size, 0, 'something is placed, so no likely');
  assert.equal(p.line, 'RE-2: 1 will change · 0 likely · 1 new');
  const none = Landing.layerFor(idx, { ...rec, changes: [], path: [], entry: null }, 'container', view);
  const q = Landing.picture(none, new Set(['e_ui', 'e_snowflake']), 'RE-3');
  assert.equal(q.line, 'RE-3: 0 will change · 2 likely · 0 new');
});

test('likelyBoxes: an element with d.code maps to its as-built box (or the nearest the view draws); no d.code, no guess', async () => {
  const { idx, model } = await world();
  const view = Core.view(model, { level: 'container' });
  const el = (id, code) => ({ id, props: code ? { 'd.code': code } : {} });
  const toBuilt = [new Map([['d_api', 'e_shopapi'], ['d_type', 'c_shopapi_orderendpoints'], ['d_none', 'e_ui']])];
  const got = Landing.likelyBoxes(idx, [el('d_api', 'src/Api/**'), el('d_type', 'src/Api/Orders/**'), el('d_none')], toBuilt, view);
  assert.deepEqual([...got].sort(), ['e_shopapi'], 'a component not drawn at Containers level climbs to its container; d_none has no d.code');
});

test('the picture never edits the as-built model it reads', async () => {
  const { idx, model } = await world();
  const snap = JSON.stringify([[...model.elements].map(([k, e]) => [k, { ...e, tags: [...e.tags] }]), model.rels]);
  const view = Core.view(model, { level: 'component' });
  Landing.picture(Landing.layerFor(idx, Landing.forRequirement([TWO], 'RE-2', [item('W-1', ['RE-1', 'RE-2'])]).record, 'component', view), new Set(), 'RE-2');
  assert.equal(JSON.stringify([[...model.elements].map(([k, e]) => [k, { ...e, tags: [...e.tags] }]), model.rels]), snap);
});
