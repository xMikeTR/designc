// C2: the change on the code map. Landing.forChange (union + unit tag), Landing.changePicture, Core.affectedSet, and the design diff against
// the base branch read from a temp git repo with git.show. Invented data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const Change = require('../renderer/change.js');
const git = require('../git.js');
const { extract } = require('../extract.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'fullstack');
let cached = null;
async function world() {
  if (cached) return cached;
  const r = await extract(FIX), model = Core.parse(r.dsl);
  cached = { model, idx: Landing.buildIndex(model, r.facts) };
  return cached;
}
const itemLayer = (id, changes) => ({ record: { ...Landing.newItemRecord(id), changes } });
const LANDINGS = [
  itemLayer('W-a', [{ node: 'Shop.Api', what: 'accept the code' }]),
  itemLayer('W-b', [{ node: 'Snowflake', what: 'keep it' }, { node: 'Shop.Api', what: 'log it' }]),
  itemLayer('W-empty', []),
];
const change = units => Change.read({ id: 'orders', base: 'main', status: 'open', units });

test('forChange: the union of the units layers, each change tagged with its unit, in build order', () => {
  const cf = Landing.forChange(LANDINGS, change([{ item: 'W-a' }, { item: 'W-b' }]), [{ id: 'W-a' }, { id: 'W-b' }]);
  assert.deepEqual(cf.record.changes.map(c => [c.node, c.unit]), [['Shop.Api', 'item:W-a'], ['Snowflake', 'item:W-b'], ['Shop.Api', 'item:W-b']]);
  assert.deepEqual(cf.units.map(u => [u.key, u.placed]), [['item:W-a', 1], ['item:W-b', 2]]);
  assert.deepEqual(cf.unplaced, []);
  assert.equal(LANDINGS[0].record.changes[0].unit, undefined, 'the input is never edited');
});

test('forChange: a unit with nothing placed is listed as unplaced with its elements; a requirement unit reads its items layer', () => {
  const items = [{ id: 'W-empty', elements: ['Shop.Api'] }, { id: 'W-a', requirement: ['RE-1'] }];
  const cf = Landing.forChange(LANDINGS, change([{ item: 'W-empty' }, { requirement: 'RE-1' }, { requirement: 'RE-9' }]), items, [{ id: 'RE-9', elements: ['Snowflake'] }]);
  assert.deepEqual(cf.unplaced, ['item:W-empty', 'requirement:RE-9']);
  assert.deepEqual(cf.units[0].elements, ['Shop.Api']); assert.deepEqual(cf.units[2].elements, ['Snowflake']);
  assert.deepEqual(cf.record.changes.map(c => c.unit), ['requirement:RE-1'], 'RE-1 shows W-a (its only requirement, so unnamed changes count)');
});

test('changePicture: touches, tags per box, a likely box only for an unplaced unit, affected never overlaps touches', async () => {
  const { idx, model } = await world();
  const view = Core.view(model, { level: 'container' }), cf = Landing.forChange(LANDINGS, change([{ item: 'W-a' }, { item: 'W-b' }, { item: 'W-empty' }]), [{ id: 'W-a' }, { id: 'W-b' }, { id: 'W-empty' }]);
  const layer = Landing.layerFor(idx, cf.record, 'container', view);
  const api = 'e_shopapi', store = 'e_snowflake', ui = 'e_ui';
  const pic = Landing.changePicture(layer, { label: 'change/orders', likely: new Map([['item:W-empty', new Set([ui, api])]]), affected: new Set([api, ui]), designIds: new Set([store]), designCount: 3 });
  assert.deepEqual(pic.tags.get(api), ['item:W-a', 'item:W-b']);
  assert.deepEqual(pic.tags.get(store), ['item:W-b']);
  assert.deepEqual([...pic.likely], [ui]); assert.deepEqual(pic.tags.get(ui), ['item:W-empty']);
  assert.deepEqual([...pic.affected], [ui], 'a touched box is not also affected');
  assert.equal(pic.line, 'change/orders: 2 touches · 1 affected · 3 design changes');
});

test('affectedSet: the union of blastRadius over the ids, minus the ids', () => {
  const m = Core.parse(`workspace { model {
    a = softwareSystem "A" {
      web = container "Web" "" "x"
      api = container "Api" "" "x"
      db = container "Db" "" "x"
      job = container "Job" "" "x"
    }
    web -> api "calls" "HTTP" { properties { "d.interaction" "sync" } }
    api -> db "reads" "SQL" { properties { "d.interaction" "sync" } }
    job -> db "reads" "SQL" { properties { "d.interaction" "async" } }
  } views { } }`);
  const id = n => [...m.elements.values()].find(e => e.name === n).id;
  const set = Core.affectedSet(m, [id('Db')]);
  assert.deepEqual([...set].map(i => m.elements.get(i).name).sort(), ['Api', 'Job', 'Web']);
  assert.ok(set.has(id('Api')) && set.has(id('Job')) && !set.has(id('Db')));
  const two = Core.affectedSet(m, [id('Db'), id('Api')]);
  assert.ok(!two.has(id('Api')) && !two.has(id('Db')), 'ids named are never affected');
  assert.ok(two.has(id('Web')));
  assert.equal(Core.affectedSet(m, ['nope']).size, 0);
});

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, env: ENV, encoding: 'utf8' }).trim();
const DSL = extra => `workspace { model {
  a = softwareSystem "A" {
    web = container "Web" "" "x"
    api = container "Api" "" "x"
    ${extra}
  }
  web -> api "calls" "HTTP"
} views { } }`;

test('design diff against the base branch, read with git show from a temp repo: added and removed show, an unchanged model is empty', async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'change-c2-'));
  g(top, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(top, 'reg'));
  fs.writeFileSync(path.join(top, 'reg/w.dsl'), DSL('old = container "Old" "" "x"'));
  g(top, 'add', '-A'); g(top, 'commit', '-q', '-m', 'main');
  g(top, 'checkout', '-q', '-b', 'change/orders');
  const branchText = DSL('fresh = container "Fresh" "" "x"');
  fs.writeFileSync(path.join(top, 'reg/w.dsl'), branchText);
  g(top, 'commit', '-qam', 'branch');
  const reg = path.join(top, 'reg');
  const main = (await git.refs(reg)).branches.find(b => b.name === 'main');
  const base = await git.show(reg, main.hash, 'w.dsl');
  const branchModel = Core.parse(branchText);
  const { diff, error } = Landing.designDiff(base.text, branchModel);
  assert.equal(error, null);
  assert.deepEqual(diff.elements.map(e => [e.change, e.name]).sort(), [['added', 'Fresh'], ['removed', 'Old']]);
  assert.equal(Landing.designDiff(base.text, Core.parse(base.text)).diff.elements.length, 0);
  assert.deepEqual(Landing.designDiff(null, branchModel), { diff: null, error: null });
  assert.match(Landing.designDiff('workspace {', branchModel).error, /base model/);

  // Boxes: the added element maps to its as-built box (toBuilt), the removed one to the box with its name.
  const built = Core.parse(DSL('fresh = container "Fresh" "" "x"\n    old = container "Old" "" "x"'));
  const idx = Landing.buildIndex(built, { code: { types: [], typeEdges: [] }, elements: [], edges: [] });
  const toBuilt = new Map([...branchModel.elements.values()].filter(e => e.name === 'Fresh').map(e => [e.id, [...built.elements.values()].find(x => x.name === 'Fresh').id]));
  const boxes = Landing.designBoxes(idx, diff, [toBuilt], built);
  const idOf = n => [...built.elements.values()].find(e => e.name === n).id;
  assert.deepEqual([...boxes.changed], [idOf('Fresh')]); assert.deepEqual([...boxes.removed], [idOf('Old')]);
});
