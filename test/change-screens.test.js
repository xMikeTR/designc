// C6: screens as nodes at the ui level, and the journeys through them. A journey through a touched screen is a gate (pre-merge blocks, the
// unit's done needs it); through an affected screen it is advice only. Invented data only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const Change = require('../renderer/change.js');
const Premerge = require('../renderer/premerge.js');
const FeatureMap = require('../renderer/featuremap.js');
const Work = require('../renderer/work.js');

const model = Core.parse(`workspace "W" {
  model {
    s = softwareSystem "Shop" {
      web = container "Shop Web" "" "React"
      api = container "Shop Api" "" "C#"
      db = container "Shop Db"
    }
    web -> api "calls"
    api -> db "reads"
  }
}`);
const facts = {
  projects: [{ name: 'Shop Web', file: 'web/package.json' }, { name: 'Shop Api', file: 'api/Api.csproj' }],
  ui: { screens: [{ name: 'Orders', roots: ['web/src/pages/Orders/Page.tsx'] }, { name: 'Settings', roots: ['web/src/pages/Settings/Page.tsx'] }, { name: 'Audit', roots: ['other/Audit.tsx'] }] },
};
const idx = Landing.buildIndex(model, facts);
const itemLayer = (id, changes) => ({ record: { ...Landing.newItemRecord(id), changes } });
const change = units => Change.read({ id: 'orders', base: 'main', status: 'open', units });
const feature = (id, screens, journeys) => ({ path: `features/${id}.yaml`, record: { id, title: id, intent: 'x', screens, journeys } });
const journey = (id, from, steps = []) => ({ id, from, steps, proves: { ui: { state: 'ready' } } });
const FEATURES = [
  feature('orders-browse', ['Orders'], [journey('list-loads', 'Orders:loading')]),
  feature('settings-edit', ['Settings'], [journey('save', 'Settings:ready')]),
  feature('audit-view', ['Audit'], [journey('open', 'Audit:ready')]),
];
const result = (feature_, journeys, _ts) => ({ kind: 'feature_result', feature: feature_, commit: 'abc', outcome: journeys.some(j => j.outcome === 'fail') ? 'fail' : 'pass', journeys, _ts });

test('a screen is a node: ui:<Screen> parses, resolves with its own status and never becomes a box', () => {
  assert.equal(Landing.screenNode('Orders'), 'ui:Orders');
  assert.equal(Landing.screenOf('ui:Orders'), 'Orders');
  assert.equal(Landing.screenOf('Shop Web'), null);
  assert.equal(Landing.screenOf('ui:'), null);
  const r = Landing.resolve(idx, 'ui:Orders');
  assert.deepEqual([r.status, r.kind, r.screen], ['screen', 'screen', 'Orders']);
  assert.deepEqual(Landing.screensOfNodes(['Shop Api', 'ui:Orders', 'ui:Orders', 'ui:Settings']), ['Orders', 'Settings']);
  const view = Core.view(model, { level: 'container' });
  const layer = Landing.layerFor(idx, { entry: null, path: [], changes: [{ node: 'ui:Orders', what: 'x' }, { node: 'Shop Api', what: 'y' }] }, 'container', view, {});
  assert.equal(layer.own.length, 0, 'no new container box for a screen');
  assert.equal(layer.items.find(i => i.node === 'ui:Orders').mark, null, 'no "new" or "hidden" mark');
  assert.equal(layer.boxes.size, 1);
});

test('a screen is a landing node: validate keeps it, unitTarget + addChange write the unit\'s landing in the landing format', () => {
  const t = Landing.unitTarget([], { kind: 'item', id: 'W-1' }, []);
  const next = Landing.addChange(t.rec, 'ui:Orders', 'new column', null);
  assert.deepEqual(Landing.validate(next, { file: 'landings/W-1.yaml' }), []);
  assert.deepEqual(next.changes.map(c => [c.node, c.what]), [['ui:Orders', 'new column']]);
  assert.equal(next.item, 'W-1');
});

test('screens at the ui level: touched by a unit, affected through the container they live in, never both', () => {
  const homes = Landing.screenHomes(facts.ui, facts.projects);
  assert.deepEqual(homes, { Orders: 'Shop Web', Settings: 'Shop Web' }, 'Audit is in no project');
  const cf = Landing.forChange([itemLayer('W-a', [{ node: 'ui:orders', what: 'x' }, { node: 'Shop Api', what: 'y' }])], change([{ item: 'W-a' }]), [{ id: 'W-a' }]);
  const full = Core.view(model, { level: 'container' });
  const layer = Landing.layerFor(idx, cf.record, 'container', full, {});
  const touchedIds = new Set(layer.boxes.keys()), affectedIds = Core.affectedSet(model, touchedIds);
  const pic = Landing.screenPicture(cf, { names: ['Orders', 'Settings', 'Audit'], homes, idx, touchedIds, affectedIds });
  assert.deepEqual([...pic.touched], [['Orders', ['item:W-a']]], 'matched to the screen the ui level shows, without case');
  assert.deepEqual([...pic.affected], ['Settings'], 'Shop Web calls the touched Shop Api; Orders is touched so it is not also affected; Audit has no home');
});

test('journeyScreens: where a journey starts, the screen of each state step and where it ends', () => {
  const rec = { id: 'f', screens: ['Orders', 'Detail'], journeys: [] };
  const j = journey('go', 'Orders:ready', [{ click: { role: 'link', name: 'Open' }, state: 'Detail:open' }, { click: { role: 'button', name: 'Back' }, state: 'ready' }]);
  assert.deepEqual(FeatureMap.journeyScreens(rec, j), ['Orders', 'Detail']);
  assert.deepEqual(FeatureMap.journeyScreens(null, j), []);
});

test('a journey through a touched screen is a GATE; through an affected screen it is ADVICE', () => {
  const rows = Premerge.journeyRows({ features: FEATURES, touched: new Map([['Orders', ['item:W-a']]]), affected: new Set(['Settings']), events: [] });
  assert.deepEqual(rows.map(r => [r.key, r.mode, r.state, r.units]), [['orders-browse/list-loads', 'gate', 'none', ['item:W-a']], ['settings-edit/save', 'advice', 'none', []]]);
  assert.equal(rows.find(r => r.key.startsWith('audit')), undefined, 'a journey through an unrelated screen is not listed');
});

test('journey results: the latest feature_result that ran it; any failing entry fails it; none until it ran', () => {
  const ev = [result('orders-browse', [{ journey: 'list-loads', entry: 'a', outcome: 'pass' }], 1), result('orders-browse', [{ journey: 'list-loads', entry: 'a', outcome: 'pass' }, { journey: 'list-loads', entry: 'b', outcome: 'fail', failures: [{ step: 1, kind: 'step', msg: 'x' }] }], 2)];
  assert.equal(Premerge.journeyResult(ev, 'orders-browse', 'list-loads').state, 'fail');
  assert.equal(Premerge.journeyResult([...ev, result('orders-browse', [{ journey: 'list-loads', entry: 'a', outcome: 'pass' }], 3)], 'orders-browse', 'list-loads').state, 'pass');
  assert.equal(Premerge.journeyResult([result('orders-browse', [{ journey: 'list-loads', entry: null, outcome: 'could_not_run' }], 1)], 'orders-browse', 'list-loads').state, 'could_not_run');
  assert.equal(Premerge.journeyResult(ev, 'orders-browse', 'other').state, 'none');
});

const evalWith = (touched, affected, events) => Premerge.evaluate({
  units: [{ key: 'item:W-a', kind: 'item', id: 'W-a', elements: [], requirements: [], placed: 1 }],
  gate: { g: { ready: true, clauses: [] }, model, decisions: [] }, diff: null,
  review: { events: [{ kind: 'change_reviewed', change: 'orders', commit: 'a', _ts: 1 }], change: 'orders', tip: 'a', changed: [] },
  git: { moved: false, base: 'main' },
  journeys: { features: FEATURES, touched, affected, events },
});

test('pre-merge: a gate journey that is not passing blocks, with the sentence to act on; passing clears it', () => {
  const T = new Map([['Orders', ['item:W-a']]]);
  const none = evalWith(T, new Set(), []);
  assert.equal(none.ready, false);
  assert.deepEqual(none.blockers.map(b => b.key), ['journey:orders-browse/list-loads']);
  assert.match(none.blockers[0].text, /Journey orders-browse\/list-loads goes through Orders, which this change touches, and has no result yet\./);
  const failed = evalWith(T, new Set(), [result('orders-browse', [{ journey: 'list-loads', entry: null, outcome: 'fail', failures: [{ step: 1, kind: 'step', msg: 'x' }] }], 1)]);
  assert.match(failed.blockers[0].text, /failed\.$/);
  const pass = evalWith(T, new Set(), [result('orders-browse', [{ journey: 'list-loads', entry: null, outcome: 'pass' }], 1)]);
  assert.equal(pass.ready, true);
  assert.equal(pass.journeys[0].state, 'pass');
});

test('pre-merge: a journey through an affected screen is advice and never blocks, even when it fails', () => {
  const r = evalWith(new Map(), new Set(['Settings']), [result('settings-edit', [{ journey: 'save', entry: null, outcome: 'fail', failures: [{ step: 1, kind: 'step', msg: 'x' }] }], 1)]);
  assert.equal(r.ready, true);
  assert.deepEqual(r.blockers, []);
  assert.deepEqual(r.journeys.map(j => [j.key, j.mode, j.state]), [['settings-edit/save', 'advice', 'fail']]);
});

test('pre-merge without a journeys input behaves as before (nothing listed, nothing blocks)', () => {
  const r = Premerge.evaluate({ units: [{ key: 'item:W-a', kind: 'item', id: 'W-a', elements: [], requirements: [], placed: 1 }], gate: { g: { ready: true, clauses: [] }, model }, review: { events: [{ kind: 'change_reviewed', change: 'o', commit: 'a' }], change: 'o', tip: 'a', changed: [] }, git: { base: 'main' } });
  assert.deepEqual(r.journeys, []);
  assert.equal(r.ready, true);
});

test('unit done: gate journeys must pass before an item may be done; passing or none leaves done unchanged', () => {
  const item = { id: 'W-a', title: 't', kind: 'feature', done_when: [] };
  const gate = Premerge.journeyRows({ features: FEATURES, touched: new Map([['Orders', ['item:W-a']]]), events: [] }).filter(r => r.mode === 'gate');
  const jp = o => Work.doneProblems(item, o).filter(m => /^Journey /.test(m)); // (a repo item also wants a commit; only the journey lines are judged here)
  const p = jp({ journeys: gate });
  assert.equal(p.length, 1);
  assert.match(p[0], /Journey orders-browse\/list-loads goes through Orders, which W-a touches, and has no result yet/);
  const ok = Premerge.journeyRows({ features: FEATURES, touched: new Map([['Orders', ['item:W-a']]]), events: [result('orders-browse', [{ journey: 'list-loads', entry: null, outcome: 'pass' }], 1)] }).filter(r => r.mode === 'gate');
  assert.deepEqual(jp({ journeys: ok }), []);
  assert.deepEqual(jp({}), [], 'no journeys given: as before');
  assert.deepEqual(jp({ journeys: [{ key: 'a/b', mode: 'advice', screens: ['X'], state: 'fail' }] }), [], 'advice never blocks done');
});
