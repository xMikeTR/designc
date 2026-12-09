// The guided landing card: pure suggestions and edits in renderer/landing.js. Nothing here drafts a landing; each test is a person's pick.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const { extract } = require('../extract.js');

let cached = null;
async function world() {
  if (cached) return cached;
  const r = await extract(path.join(__dirname, '..', 'fixtures', 'fullstack'));
  const model = Core.parse(r.dsl);
  cached = { model, facts: r.facts, idx: Landing.buildIndex(model, r.facts) };
  return cached;
}
const POST = 'Shop.Api/POST /api/v1/orders';

test('nextHops: a UI box goes to the API it calls', async () => {
  const { idx, model } = await world();
  assert.deepEqual(Landing.nextHops(idx, model, 'ui').map(h => h.node), ['Shop.Api']);
});

test('nextHops: an API container offers its endpoints, then the stores it writes to last', async () => {
  const { idx, model } = await world();
  const h = Landing.nextHops(idx, model, 'Shop.Api');
  assert.ok(h.some(x => x.node === POST && x.kind === 'endpoint'));
  assert.equal(h[h.length - 1].node, 'Snowflake'); assert.equal(h[h.length - 1].kind, 'store');
});

test('nextHops: an endpoint goes to its #handler, then to a store; a handler goes to the store', async () => {
  const { idx, model } = await world();
  assert.deepEqual(Landing.nextHops(idx, model, POST).map(h => h.node), [`${POST}#handler`, 'Snowflake']);
  assert.deepEqual(Landing.nextHops(idx, model, `${POST}#handler`).map(h => h.node), ['Snowflake']);
});

test('nextHops: nodes already on the path, and nodes that resolve to nothing, offer nothing', async () => {
  const { idx, model } = await world();
  assert.deepEqual(Landing.nextHops(idx, model, POST, { exclude: [`${POST}#handler`] }).map(h => h.node), ['Snowflake']);
  assert.deepEqual(Landing.nextHops(idx, model, 'Nowhere/Thing'), []);
  assert.deepEqual(Landing.nextHops(idx, model, 'Snowflake'), []);
});

test('nextHops: a screen continues from the container it lives in', () => {
  const idx = Landing.buildIndex(Core.parse(''), { ui: { screens: [{ name: 'Discount', roots: ['ui/src'] }] }, projects: [] });
  assert.deepEqual(idx.screens, ['Discount']);
  assert.deepEqual(Landing.nextHops(idx, { elements: idx.els, rels: [] }, 'ui:Discount'), []);
});

test('startChips: likely boxes give their endpoints and UI container; requirement elements give the UI container and the API endpoints', async () => {
  const { idx } = await world();
  const c = Landing.startChips(idx, { likelyIds: ['e_ui', 'e_shopapi'] });
  assert.deepEqual(c.map(x => x.kind).filter((k, i, a) => a.indexOf(k) === i).sort(), ['endpoint', 'screen']);
  assert.ok(c.some(x => x.node === POST));
  const d = Landing.startChips(idx, { elements: [{ name: 'ui', technology: 'React SPA (Vite)' }, { name: 'Shop.Api', technology: 'ASP.NET Core' }] });
  assert.equal(d[0].node, 'ui');
  assert.ok(d.some(x => x.node === POST), 'a non-UI element offers its endpoints');
  assert.deepEqual(Landing.startChips(idx, {}), []);
});

test('entry kind is inferred from what the node resolves to, and only asked when it is a guess', async () => {
  const { idx } = await world();
  const kind = n => [Landing.entryKind(idx, n), Landing.entryKindSure(idx, n)];
  assert.deepEqual(kind(POST), ['endpoint', true]);
  assert.deepEqual(kind(`${POST}#handler`), ['endpoint', true]);
  assert.deepEqual(kind('ui'), ['screen', true]);
  assert.deepEqual(kind('ui:Discount'), ['screen', true]);
  assert.deepEqual(kind('Snowflake'), ['action', false]);
  assert.deepEqual(kind('Shop.Api/Brand/New'), ['action', false]);
  assert.equal(Landing.setEntry(idx, Landing.newItemRecord('W-1'), POST).entry.kind, 'endpoint');
  assert.equal(Landing.setEntry(idx, Landing.newItemRecord('W-1'), 'Snowflake', 'screen').entry.kind, 'screen', 'a person-chosen kind wins');
});

test('searchNodes finds real nodes by display name, best match first', async () => {
  const { idx } = await world();
  const r = Landing.searchNodes(idx, 'orders');
  assert.ok(r.length && r.every(x => /orders/i.test(x.label + x.node)));
  assert.equal(Landing.searchNodes(idx, 'snow')[0].node, 'Snowflake');
  assert.deepEqual(Landing.searchNodes(idx, ''), []);
  assert.deepEqual(Landing.searchNodes(idx, 'zzzz'), []);
  assert.ok(Landing.searchNodes(idx, 'orders', { limit: 2 }).length <= 2);
});

test('moveStep reorders the path and clears an approval; at an end it does nothing', async () => {
  const { idx } = await world();
  let rec = Landing.newItemRecord('W-1');
  for (const n of ['ui', 'Shop.Api', 'Snowflake']) rec = Landing.addStep(idx, rec, n);
  const down = Landing.moveStep({ ...rec, status: 'approved' }, 0, 1);
  assert.deepEqual(down.path.map(s => s.node), ['Shop.Api', 'ui', 'Snowflake']); assert.equal(down.status, 'proposed');
  assert.deepEqual(Landing.moveStep(rec, 2, -1).path.map(s => s.node), ['ui', 'Snowflake', 'Shop.Api']);
  assert.equal(Landing.moveStep(rec, 0, -1), rec); assert.equal(Landing.moveStep(rec, 2, 1), rec);
});

test('checked row -> change: a line makes a change, an edit edits it, clearing or unchecking removes it', async () => {
  const { idx } = await world();
  let rec = Landing.setEntry(idx, Landing.newItemRecord('W-1'), POST);
  rec = Landing.addStep(idx, rec, `${POST}#handler`);
  assert.deepEqual(Landing.changeRows(idx, rec).map(r => [r.node, r.role, r.change]), [[POST, 'entry', -1], [`${POST}#handler`, 'path', -1]]);
  rec = Landing.setNodeChange(rec, `${POST}#handler`, 'apply the code', 'FARE-1');
  assert.deepEqual(rec.changes, [{ node: `${POST}#handler`, what: 'apply the code', requirement: 'FARE-1' }]);
  rec = Landing.setNodeChange(rec, `${POST}#handler`, 'apply the code, once');
  assert.equal(rec.changes.length, 1); assert.equal(rec.changes[0].what, 'apply the code, once'); assert.equal(rec.changes[0].requirement, 'FARE-1');
  assert.equal(Landing.changeRows(idx, rec)[1].what, 'apply the code, once');
  assert.equal(Landing.setNodeChange(rec, `${POST}#handler`, '   ').changes.length, 0, 'an empty line is not a change');
  assert.equal(Landing.clearNodeChange(rec, `${POST}#handler`).changes.length, 0);
  assert.equal(Landing.setNodeChange(rec, 'Nowhere/Thing', '').changes.length, 1, 'no line, no change');
  // a changed node on neither entry nor path still gets its row
  const far = Landing.setNodeChange(rec, 'Snowflake', 'add a column');
  assert.deepEqual(Landing.changeRows(idx, far).map(r => r.node), [POST, `${POST}#handler`, 'Snowflake']);
});

test('changeRows flags a new box; labels are plain names', async () => {
  const { idx } = await world();
  let rec = Landing.setEntry(idx, Landing.newItemRecord('W-1'), POST);
  rec = Landing.setNodeChange(rec, 'Shop.Api/DiscountFilter', 'new filter');
  const rows = Landing.changeRows(idx, rec);
  assert.deepEqual(rows.map(r => [r.label, r.isNew]), [['POST /api/v1/orders', false], ['Shop.Api/DiscountFilter', true]]);
  assert.equal(Landing.nodeLabel(idx, `${POST}#handler`), 'handler of POST /api/v1/orders');
  assert.equal(Landing.nodeLabel(idx, 'Shop.Api/OrderEndpoints'), 'Shop.Api / OrderEndpoints');
});

test('preview says what is drawn in plain sentences, each naming its nodes', async () => {
  const { idx } = await world();
  assert.deepEqual(Landing.preview(idx, Landing.newItemRecord('W-1')).map(s => s.text), ['No start yet.', 'Nothing marked as changing yet.']);
  let rec = Landing.setEntry(idx, Landing.newItemRecord('W-1'), 'ui:Discount');
  for (const n of ['Shop.Api', POST, 'Snowflake']) rec = Landing.addStep(idx, rec, n);
  rec = Landing.setNodeChange(rec, POST, 'accept the code');
  const p = Landing.preview(idx, rec);
  assert.equal(p[0].text, 'Starts at the Discount page.');
  assert.equal(p[1].text, 'Goes through Shop.Api, POST /api/v1/orders, Snowflake.');
  assert.equal(p[2].text, 'Changes: POST /api/v1/orders (accept the code).');
  assert.deepEqual(p[2].nodes, [POST]);
  assert.equal(Landing.boxIdOf(idx, 'Snowflake'), 'e_snowflake'); assert.equal(Landing.boxIdOf(idx, 'ui:Discount'), null);
});

test('record round trip: the guided picks make a record Landing.validate accepts, saved in today\'s format', async () => {
  const { idx, model } = await world();
  // Only suggestions are taken, as a person would click them.
  let rec = Landing.newItemRecord('W-fare');
  rec = Landing.setEntry(idx, rec, Landing.startChips(idx, { likelyIds: ['e_shopapi'] }).find(c => c.node === POST).node);
  for (let i = 0; i < 3; i++) { const next = Landing.nextHops(idx, model, (rec.path.length ? rec.path[rec.path.length - 1] : rec.entry).node || rec.path.slice(-1)[0].node, { exclude: rec.path.map(s => s.node) })[0]; if (next) rec = Landing.addStep(idx, rec, next.node); }
  assert.deepEqual(rec.path.map(s => [s.stage, s.node]), [['handler', `${POST}#handler`], ['store', 'Snowflake']]);
  rec = Landing.setNodeChange(rec, POST, 'accept the discount code', 'FARE-1');
  rec = Landing.setNodeChange(rec, 'Shop.Api/DiscountFilter', 'new filter', 'FARE-1');
  assert.deepEqual(Landing.validate(rec, { file: 'landings/W-fare.yaml' }), []);
  const back = yaml.load(yaml.dump(rec));
  assert.deepEqual(Landing.validate(back, { file: 'landings/W-fare.yaml' }), []);
  assert.deepEqual(Object.keys(back).sort(), Object.keys(Landing.newItemRecord('W-fare')).sort(), 'the same keys as an unguided record');
  assert.deepEqual(back.entry, { kind: 'endpoint', node: POST });
  assert.deepEqual(back.changes.map(c => Object.keys(c).sort()), [['node', 'requirement', 'what'], ['node', 'requirement', 'what']]);
  const saved = Landing.prepareSave({ draft: rec, yaml, file: null });
  assert.equal(saved.ok, true, saved.error);
});
