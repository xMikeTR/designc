// UG005 for every GET key (renderer/ui-graph.js): a screen that loads a piece of data says what shows while it loads and when it fails.
// Neutral fixtures only. Also: the combined machine and `paths` carry a popup's own loading and failed states.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const G = require('../renderer/ui-graph.js');
const N = require('../renderer/ui-screen-notes.js');

const btn = (id, name) => ({ id, component: 'Button', props: { label: name }, locator: { role: 'button', name } });
const TAGS = { shape: 'list', source: 'GET /api/tags' };
const page = (o = {}) => ({ screen: 'items', data: {}, slots: { head: [btn('pick', 'Pick tags')] }, states: { viewing: { initial: true } }, transitions: [], ...o });
const popup = (o = {}) => ({ screen: 'items-tags', host: { screen: 'items', anchor: 'pick', mode: 'anchored' }, data: { tags: TAGS }, slots: { body: [btn('retry', 'Retry'), btn('done', 'Done')] },
  states: { editing: { initial: true }, invalid: {} }, transitions: [{ from: 'editing', to: 'invalid', on: { event: 'bad input' } }, { from: 'invalid', to: 'editing', on: { event: 'fixed' } }], ...o });
const ug5 = (s, opts) => G.analyse(s, opts).findings.filter(f => f.code === 'UG005');
const LOADING = { loading: { initial: true, pending: ['tags'] }, ready: {}, failed: { failed: ['tags'], error: 'Tags could not be loaded' } };
const LOADING_EDGES = [
  { from: 'loading', to: 'ready', on: { event: 'data arrives' } }, { from: 'loading', to: 'failed', on: { event: 'request fails' } },
  { from: 'failed', to: 'loading', on: { click: { role: 'button', name: 'Retry' } } }, { from: 'ready', to: 'ready', on: { click: { role: 'button', name: 'Done' } }, closes: true },
];

test('a GET key that no state shows loading or failing: one finding, naming the key and the request', () => {
  const f = ug5(popup());
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'warning');
  assert.equal(f[0].message, "'tags' is loaded from GET /api/tags, but no state shows it loading or failing.");
  assert.match(f[0].fix, /'tags' in 'pending'.*'failed'/);
});
test('only the missing half is named, and a POST key is not a load', () => {
  const noFail = popup({ states: { loading: { initial: true, pending: ['tags'] }, ready: {}, failed: { failed: ['other'], error: 'x' } }, data: { tags: TAGS, other: { shape: 'list', source: 'GET /api/o' } } });
  assert.deepEqual(ug5(noFail).map(f => f.message), ["'other' is loaded from GET /api/o, but no state shows it loading.", "'tags' is loaded from GET /api/tags, but no state shows it failing."]);
  assert.deepEqual(ug5(popup({ data: { save: { shape: 'object', source: 'POST /api/tags' } } })), []);
});
test('no double report: a screen that loads and has no failure state at all keeps its one screen-level finding', () => {
  const s = page({ data: { tags: TAGS, rows: { shape: 'list', source: 'GET /api/rows' } }, states: { loading: { initial: true, pending: ['rows'] }, ready: {} }, transitions: [{ from: 'loading', to: 'ready', on: { event: 'data arrives' } }] });
  const f = ug5(s);
  assert.equal(f.length, 2);
  assert.equal(f.filter(x => /^The screen loads data but no state shows a failed request/.test(x.message)).length, 1, 'rows is reported once, for the screen');
  assert.equal(f.filter(x => x.message === "'tags' is loaded from GET /api/tags, but no state shows it loading or failing.").length, 1);
});
test('what already covers a key stays silent: both states, a generic error state, a failure state that sets the key', () => {
  assert.deepEqual(ug5(popup({ states: LOADING, transitions: LOADING_EDGES })), []);
  const generic = popup({ states: { loading: { initial: true, pending: ['tags'] }, ready: {}, broken: { error: 'Something went wrong' } }, transitions: [{ from: 'loading', to: 'ready', on: { event: 'data arrives' } }, { from: 'loading', to: 'broken', on: { event: 'request fails' } }, { from: 'broken', to: 'loading', on: { event: 'retry' } }] });
  assert.deepEqual(ug5(generic), [], 'a generic error covers every load');
  const sets = page({ data: { tags: TAGS, rows: { shape: 'list', source: 'GET /api/rows' } }, states: { loading: { initial: true, pending: ['rows', 'tags'] }, error: { failed: ['rows'], error: 'No', data: { tags: null } } }, transitions: [{ from: 'loading', to: 'error', on: { event: 'request fails' } }, { from: 'error', to: 'loading', on: { event: 'retry' } }] });
  assert.deepEqual(ug5(sets), []);
});
test('a popup whose page loads the same request leaves it to the page; its own data warns on its own row', () => {
  const p = page({ data: { tags: TAGS }, states: { viewing: { initial: true }, ...LOADING, viewing2: {} } });
  const specs = [p, popup()];
  assert.equal(ug5(popup()).length, 1, 'alone it cannot know the page');
  assert.deepEqual(ug5(popup(), { host: p }), []);
  assert.deepEqual(N.forScreen(specs, 'items-tags', []).items, [], 'opened as a popup of that page');
  const own = popup({ data: { tags: TAGS, colours: { shape: 'list', source: 'GET /api/colours' } } });
  const r = N.forScreen([p, own], 'items-tags', []);
  assert.deepEqual(r.items.map(x => [x.code, x.screen, x.message]), [['UG005', 'items-tags', "'colours' is loaded from GET /api/colours, but no state shows it loading or failing."]]);
  assert.deepEqual(N.forScreen([page(), own], 'items', []).items.map(x => x.screen), ['items-tags', 'items-tags'], 'the page row lists its popup\'s findings');
});
test('a popup\'s own loading and failed states reach the machine and the test paths', () => {
  const pop = popup({ states: LOADING, transitions: LOADING_EDGES }), pg = page();
  const m = G.toXState(pg, { overlays: [pop] });
  const ov = m.states.overlay.states;
  assert.deepEqual(Object.keys(ov), ['closed', 'items-tags/loading', 'items-tags/ready', 'items-tags/failed']);
  assert.deepEqual([ov['items-tags/failed'].meta.overlay, ov['items-tags/failed'].meta.state], ['items-tags', 'failed']);
  // Not asserted, on purpose: an overlay state's meta has no `pending`/`failed`/`error` (a page state's does). See the change note.
  const targets = G.paths(pg, { overlays: [pop] }).map(p => p.target);
  for (const t of ['viewing|items-tags/loading', 'viewing|items-tags/ready', 'viewing|items-tags/failed']) assert.ok(targets.includes(t), t);
  const failed = G.paths(pg, { overlays: [pop] }).find(p => p.target === 'viewing|items-tags/failed');
  assert.deepEqual(failed.steps.map(s => s.on), [{ click: { role: 'button', name: 'Pick tags' } }, { event: 'request fails' }], 'the test opens the popup, then makes the request fail');
  assert.deepEqual(G.analyse(pg, { overlays: [pop] }).findings.filter(f => f.level === 'error'), []);
});
