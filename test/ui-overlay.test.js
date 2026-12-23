// O1: overlays in the page machine. A new-style overlay is a spec with host {screen, anchor, mode} and no host.state: it runs in an
// overlay region beside the page's states, in one combined XState v5 machine (docs/ui-state-graph.md, Overlays). The fixture is the
// neutral tags flow in fixtures/scenario-registry (orders-grid and its three overlays).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const G = require('../renderer/ui-graph.js');
const Ui = require('../renderer/ui.js');
const Core = require('../renderer/core.js');
const { load } = require('./helpers/ui.js');
const { fixture, inputs } = require('./helpers/scenario-handover.js');

const REG = path.join(__dirname, '..', 'fixtures', 'scenario-registry');
const spec = n => JSON.parse(fs.readFileSync(path.join(REG, 'ui/specs', `${n}.json`), 'utf8'));
const NAMES = ['orders-grid', 'orders-grid-tags-menu', 'orders-grid-bulk-tag', 'orders-grid-delete-confirm'];
const all = () => Object.fromEntries(NAMES.map(n => [n, spec(n)]));
const ovsOf = s => G.overlaysOf(Object.values(s), 'orders-grid');
const clausesOf = s => Ui.clauses({ ...load(REG), specs: Object.entries(s).map(([n, v]) => ({ path: `ui/specs/${n}.json`, text: JSON.stringify(v) })).concat(load(REG).specs.filter(f => !/orders-grid/.test(f.path))) }).clauses.map(c => c.text);
const mine = s => clausesOf(s).filter(t => /orders-grid/.test(t));

test('the fixture flow passes the gate: no clause about the page or its overlays', () => {
  assert.deepEqual(mine(all()).filter(t => !/committing "Save"/.test(t)), []);
});
test('old-style hosted specs are untouched: orders-tag still has host.state and gets no clause', () => {
  assert.equal(spec('orders-tag').host.state, 'tag-popover');
  assert.ok(!G.isNewOverlay(spec('orders-tag')));
  assert.deepEqual(clausesOf(all()).filter(t => /orders-tag/.test(t)), []);
});

// ---- the three errors, each on a broken copy
test('error: an overlay sends an event a page state cannot take (message names the event and the state, and the fix)', () => {
  const s = all(); delete s['orders-grid-tags-menu'].host.from;
  const t = mine(s).filter(x => /what happens in 'saving'/.test(x));
  assert.equal(t.length, 3, t.join('\n'));   // stage from the menu and from the bulk popover (it opens from the menu), clear staged from delete
  assert.ok(t.some(x => /'Apply' sends 'stage'.*no transition from 'saving' on event 'stage'.*Add a transition from 'saving' on event 'stage', or a self transition \('saving' to 'saving'\) to ignore it/.test(x)));
  assert.ok(t.some(x => /'Confirm' sends 'clear staged'/.test(x)));
  // an explicit self transition makes it fine again
  s['orders-grid'].transitions.push({ from: 'saving', to: 'saving', on: { event: 'stage' } }, { from: 'saving', to: 'saving', on: { event: 'clear staged' } });
  assert.deepEqual(mine(s).filter(x => /what happens in/.test(x)), []);
});
test('error: host.from limits where the send must be handled', () => {
  const s = all(); s['orders-grid-tags-menu'].host.from = ['viewing'];
  s['orders-grid'].transitions = s['orders-grid'].transitions.filter(t => !(t.from === 'staging' && t.on.event === 'stage'));
  assert.deepEqual(mine(s).filter(x => /what happens in/.test(x)), [], 'staging is out of host.from, so a missing transition there is not asked');
  s['orders-grid-tags-menu'].host.from = ['viewing', 'staging'];
  assert.ok(mine(s).some(x => /sends 'stage': what happens in 'staging'/.test(x)));
});
test('error: an unsaved state with no way to a saved one', () => {
  const s = all(); s['orders-grid'].transitions = s['orders-grid'].transitions.filter(t => !(t.on.click && t.on.click.name === 'Revert') && !(t.on.event === 'clear staged') && t.on.event !== 'save succeeds');
  s['orders-grid'].states.saving.unsaved = true;   // saving counts as saved until it is marked: the changes are on their way
  s['orders-grid'].transitions = s['orders-grid'].transitions.filter(t => t.from !== 'staging' || t.to === 'staging' || t.to === 'saving');
  s['orders-grid'].transitions = s['orders-grid'].transitions.filter(t => t.from !== 'failed' || t.to === 'staging' || t.to === 'saving');
  const t = mine(s).filter(x => /is unsaved/.test(x));
  assert.ok(t.some(x => /\/states\/staging: State 'staging' is unsaved.*no transition leads from it to a state that is not unsaved.*Add a transition from 'staging' to a saved state/.test(x)), t.join('\n'));
  assert.deepEqual(mine(all()).filter(x => /is unsaved/.test(x)), []);
});
test('error: a replace anchor naming a missing overlay, a missing placement, a loop, or itself', () => {
  let s = all(); s['orders-grid-bulk-tag'].host.anchor = 'nowhere/bulk';
  assert.ok(mine(s).some(x => /bulk-tag\.json \/host\/anchor: 'nowhere' is not an overlay of orders-grid\. The overlays of orders-grid are: /.test(x)));
  s = all(); s['orders-grid-bulk-tag'].host.anchor = 'orders-grid-tags-menu/nope';
  assert.ok(mine(s).some(x => /\/host\/anchor: 'nope' is not a placement id in overlay orders-grid-tags-menu\. The overlay has: manual, bulk, delete/.test(x)));
  s = all(); s['orders-grid-bulk-tag'].host.anchor = 'orders-grid-bulk-tag/apply';
  assert.ok(mine(s).some(x => /cannot open itself/.test(x)));
  s = all(); s['orders-grid-tags-menu'].host.anchor = 'orders-grid-bulk-tag/apply';
  assert.ok(mine(s).some(x => /makes a loop/.test(x)), mine(s).join('\n'));
  s = all(); s['orders-grid-tags-menu'].host.anchor = 'nope';
  assert.ok(mine(s).some(x => /\/host\/anchor: 'nope' is not a placement id in spec orders-grid.*<overlay screen>\/<placement id>/.test(x)));
});
test('error: an overlay with no way to close, or no mode', () => {
  let s = all(); s['orders-grid-delete-confirm'].transitions.forEach(t => delete t.closes);
  assert.ok(mine(s).some(x => /delete-confirm\.json \/transitions: modal overlay orders-grid-delete-confirm has no way to close.*"closes": true/.test(x)));
  s = all(); s['orders-grid-bulk-tag'].transitions.forEach(t => delete t.closes);
  assert.ok(mine(s).some(x => /bulk-tag\.json \/transitions: modal overlay .* no way to close/.test(x)));
  s = all(); s['orders-grid-tags-menu'].transitions.forEach(t => delete t.closes);
  assert.ok(!mine(s).some(x => /tags-menu\.json.*no way to close/.test(x)), 'the menu is left by the overlays that replace it');
  s = all(); delete s['orders-grid-tags-menu'].host.mode;
  assert.ok(mine(s).some(x => /\/host\/mode: an overlay beside the page's states needs a mode.*anchored.*modal/.test(x)));
});
test('error: host.from naming a state the page lacks, sends/closes outside an overlay', () => {
  let s = all(); s['orders-grid-tags-menu'].host.from = ['viewing', 'ghost'];
  assert.ok(mine(s).some(x => /\/host\/from: State 'ghost' is not in spec orders-grid/.test(x)));
  s = all(); s['orders-grid'].transitions[0].sends = 'x';
  assert.ok(mine(s).some(x => /orders-grid\.json \/transitions\/0: 'sends' and 'closes' are for an overlay/.test(x)));
});
test('schema: old specs validate as before; a bad mode or an empty sends is refused', () => {
  let s = all(); s['orders-grid-tags-menu'].host.mode = 'floating';
  assert.ok(mine(s).some(x => /mode/.test(x)), mine(s).join('\n'));
  s = all(); s['orders-grid-bulk-tag'].transitions[2].sends = '';
  assert.ok(mine(s).some(x => /sends/.test(x)));
});

// ---- the combined machine
const walk = (m, steps) => {   // a tiny interpreter of the JSON (parallel page + overlay regions), for the case where xstate is not installed
  let v = { page: m.states.page.initial, overlay: m.states.overlay.initial };
  const out = [];
  for (const e of steps) {
    const o = m.states.overlay.states[v.overlay].on || {}, p = m.states.page.states[v.page].on || {};
    v = { page: p[e] !== undefined ? p[e] : v.page, overlay: o[e] !== undefined ? o[e] : v.overlay };
    out.push(`${v.page}|${v.overlay}`);
  }
  return out;
};
test('the combined machine is plain JSON: parallel, a page region and an overlay region, sends keyed on the overlay events', () => {
  const s = all(), ovs = ovsOf(s), m = G.toXState(s['orders-grid'], { overlays: ovs });
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m, 'no functions');
  assert.equal(m.type, 'parallel');
  assert.deepEqual(Object.keys(m.states), ['page', 'overlay']);
  assert.equal(m.states.page.initial, 'viewing'); assert.equal(m.states.overlay.initial, 'closed');
  assert.deepEqual(Object.keys(m.states.overlay.states), ['closed', 'orders-grid-bulk-tag/editing', 'orders-grid-bulk-tag/invalid', 'orders-grid-delete-confirm/confirming', 'orders-grid-tags-menu/open']);
  const apply = 'orders-grid-bulk-tag/CLICK_APPLY';
  assert.equal(m.states.overlay.states['orders-grid-bulk-tag/editing'].on[apply], 'closed');
  assert.equal(m.states.page.states.viewing.on[apply], 'staging');
  assert.equal(m.states.page.states.staging.on[apply], 'staging');
  assert.equal(m.states.page.states.viewing.on.STAGE, undefined, 'a sent event is keyed on the overlay events, not on its own name');
  assert.equal(m.states.page.states.saving.on[apply], undefined);
  assert.equal(m.states.page.states.viewing.on['orders-grid-delete-confirm/CLICK_CONFIRM'], 'viewing');
  assert.equal(m.states.page.states.staging.on['orders-grid-delete-confirm/CLICK_CONFIRM'], 'viewing');
  assert.equal(m.states.overlay.states.closed.on.CLICK_MANAGE_TAGS, 'orders-grid-tags-menu/open');
  assert.deepEqual(m.states.overlay.states.closed.meta.events.CLICK_MANAGE_TAGS, { to: 'orders-grid-tags-menu/open', on: { click: { role: 'button', name: 'Manage tags' } }, from: ['viewing', 'staging', 'failed'] });
  assert.equal(m.states.overlay.states['orders-grid-tags-menu/open'].on['orders-grid-tags-menu/CLICK_BULK_APPLY'], 'orders-grid-bulk-tag/editing', 'replace');
  assert.deepEqual(m.states.overlay.states['orders-grid-tags-menu/open'].meta.events['orders-grid-tags-menu/CLICK_MANUAL_APPLY'], { to: 'closed', on: { click: { role: 'button', name: 'Manual apply' } }, sends: 'stage', closes: true });
  assert.equal(m.states.overlay.states['orders-grid-bulk-tag/editing'].meta.mode, 'modal');
  assert.equal(m.states.overlay.states['orders-grid-tags-menu/open'].meta.mode, 'anchored');
  assert.equal(m.states.page.states.staging.meta.unsaved, true); assert.equal(m.states.page.states.failed.meta.unsaved, true);
  assert.equal(m.states.page.states.viewing.meta.unsaved, undefined);
  assert.deepEqual(m.states.page.states.staging.meta.events['orders-grid-bulk-tag/CLICK_APPLY'], { to: 'staging', on: { event: 'stage' } });
});
test('every overlay state has DISMISS -> closed (escape for modal, outside for anchored); it is not in paths', () => {
  const s = all(), ovs = ovsOf(s), m = G.toXState(s['orders-grid'], { overlays: ovs });
  for (const [name, st] of Object.entries(m.states.overlay.states)) {
    if (name === 'closed') { assert.equal((st.on || {}).DISMISS, undefined); continue; }
    assert.equal(st.on.DISMISS, 'closed', name);
    assert.deepEqual(st.meta.events.DISMISS, { to: 'closed', on: { dismiss: st.meta.mode === 'modal' ? 'escape' : 'outside' } }, name);
  }
  assert.deepEqual(m.states.overlay.states['orders-grid-tags-menu/open'].meta.events.DISMISS, { to: 'closed', on: { dismiss: 'outside' } });
  assert.deepEqual(m.states.overlay.states['orders-grid-bulk-tag/editing'].meta.events.DISMISS, { to: 'closed', on: { dismiss: 'escape' } });
  for (const p of G.paths(s['orders-grid'], { overlays: ovs })) for (const st of p.steps) assert.notEqual(st.event, 'DISMISS');
});
test('without overlays toXState and paths are what they were; an old-style overlay is not in the page machine', () => {
  const s = all(), page = s['orders-grid'];
  assert.equal(G.toXState(page).type, undefined);
  assert.deepEqual(G.toXState(page), G.toXState(page, { overlays: [] }));
  assert.deepEqual(G.overlaysOf([spec('orders-tag'), spec('orders')], 'orders'), []);
});
test('paths cover the combined graph, deterministically, and replaying them through the machine lands where they say', () => {
  const s = all(), page = s['orders-grid'], ovs = ovsOf(s), m = G.toXState(page, { overlays: ovs });
  const a = G.paths(page, { overlays: ovs }), b = G.paths(page, { overlays: ovs });
  assert.deepEqual(a, b);
  assert.equal(a[0].target, 'viewing|closed'); assert.deepEqual(a[0].steps, []);
  const targets = new Set(a.map(p => p.target));
  for (const t of ['staging|closed', 'saving|closed', 'failed|closed', 'viewing|orders-grid-tags-menu/open', 'staging|orders-grid-bulk-tag/editing', 'failed|orders-grid-delete-confirm/confirming']) assert.ok(targets.has(t), t);
  for (const p of a) {
    const end = walk(m, p.steps.map(x => x.event)).pop() || 'viewing|closed';
    assert.equal(end, p.target);
    assert.deepEqual(p.target_pair, { page: p.target.split('|')[0], overlay: p.target.split('|').slice(1).join('|') });
    for (const x of p.steps) { assert.ok(x.on && typeof x.on === 'object'); assert.equal(x.from, `${x.from_pair.page}|${x.from_pair.overlay}`); }
  }
  const sentStep = a.flatMap(p => p.steps).find(x => x.event === 'orders-grid-bulk-tag/CLICK_APPLY');
  assert.equal(sentStep.sends, 'stage'); assert.deepEqual(sentStep.on, { click: { role: 'button', name: 'Apply' } });
  assert.ok(!a.flatMap(p => p.steps).some(x => /saving\|orders/.test(x.to)), 'no overlay opens while saving (host.from)');
  const taken = new Set(a.flatMap(p => p.steps.map(x => `${x.from}\0${x.event}`)));
  assert.ok(taken.has('failed|orders-grid-bulk-tag/editing\0orders-grid-bulk-tag/CLICK_APPLY'), 'every transition of every pair is on a path');
  assert.deepEqual(G.paths(page, { overlays: ovs, cover: 'states' }).map(p => p.target), [...targets].filter((t, i) => i < G.paths(page, { overlays: ovs, cover: 'states' }).length));
});
test('the machine is valid for real xstate v5 and its events land where the paths say (when xstate is installed)', t => {
  let x; try { x = require('xstate'); } catch { return t.skip('xstate is not installed here'); }
  const s = all(), page = s['orders-grid'], ovs = ovsOf(s), machine = x.createMachine(G.toXState(page, { overlays: ovs }));
  for (const p of G.paths(page, { overlays: ovs })) {
    let snap = x.getInitialSnapshot(machine);
    for (const st of p.steps) { snap = x.getNextSnapshot(machine, snap, { type: st.event }); assert.equal(`${snap.value.page}|${snap.value.overlay}`, st.to); }
  }
});
test('analyse works on the combined graph: clean for the fixture, an unreachable overlay state is found', () => {
  const s = all(), page = s['orders-grid'];
  // The fixture's 'failed' state marks the orders load failed, yet only a save reaches it: that is exactly what UG010 warns about.
  // Its popup's "Manual apply" stages a change with no field and no scenario, which UG011 warns about (test/ui-writes.test.js).
  assert.deepEqual(G.analyse(page, { overlays: ovsOf(s) }).findings.map(x => x.code), ['UG010', 'UG011']);
  for (const n of NAMES.slice(1)) assert.deepEqual(G.analyse(s[n]).findings.filter(f => f.level === 'error'), [], n);
  s['orders-grid-bulk-tag'].states.island = {};
  const f = G.analyse(page, { overlays: ovsOf(s) }).findings;
  assert.deepEqual(f.map(x => [x.code, x.states[0]]), [['UG003', 'orders-grid-bulk-tag/island'], ['UG010', 'failed'], ['UG011', 'staging']]);
  assert.equal(G.analyse(page, { overlays: ovsOf(s) }).summary.overlays.length, 3);
});

// ---- test scenarios and the Mockups view keep working with new-style overlays
test('a scenario on an overlay opened from another overlay is compiled through the host: click the page, then the option', () => {
  const TS = require('../renderer/test-scenarios.js'), s = all(); s['orders-grid'].file = 'src/OrdersGrid.tsx';
  const specs = Object.values(s), op = () => ({ method: 'POST', path: '/orders/tags' });
  const c = TS.compile({ scenario: { id: 'G-1', screen: 'orders-grid-bulk-tag', steps: [{ fill: { role: 'textbox', name: 'Match' }, value: 'A-' }, { click: { role: 'button', name: 'Apply' } }], effect: { operation: 'x' }, examples: [{ title: 'one' }] }, specs, operations: op });
  assert.equal(c.screen, 'orders-grid'); assert.equal(c.file, 'src/OrdersGrid.tsx');
  assert.deepEqual(c.cases[0].steps.map(x => `${x.verb} ${x.name}`), ['click Manage tags', 'click Bulk apply', 'fill Match', 'click Apply']);
  const d = TS.compile({ scenario: { id: 'G-2', screen: 'orders-grid-tags-menu', steps: [{ click: { role: 'button', name: 'Manual apply' } }], effect: { operation: 'x' }, examples: [{ title: 'one' }] }, specs, operations: op });
  assert.deepEqual(d.cases[0].steps.map(x => `${x.verb} ${x.name}`), ['click Manage tags', 'click Manual apply']);
});
test('Mockups: the page renders and switches state by its own clicks; an overlay renders from its own spec', () => {
  const Mockup = require('../renderer/mockup.js'), s = all();
  const rd = d => fs.readdirSync(path.join(REG, 'ui', d)).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(REG, 'ui', d, f), 'utf8')));
  const components = rd('pack/components'), templates = rd('pack/templates');
  const r = Mockup.render({ spec: s['orders-grid'], components, templates, state: 'staging' });
  assert.equal(r.state, 'staging'); assert.deepEqual(r.states, ['viewing', 'staging', 'saving', 'failed']);
  const data = JSON.parse(/<script type="application\/json" id="mk-data">([\s\S]*?)<\/script>/.exec(r.html)[1]);
  assert.ok(data.transitions.some(t => t.name === 'Save' && t.to === 'saving'), 'a click transition of the page still switches state');
  for (const n of NAMES.slice(1)) { const o = Mockup.render({ spec: s[n], components, templates }); assert.ok(o.state && o.html.length > 100, n); assert.deepEqual(o.problems || [], [], n); }
});

// ---- the handover
test('handover: the page carries the combined machine and paths, the overlay screens carry none, and the schema validates it', () => {
  const f = fixture(), specs = NAMES.map(n => ({ path: `ui/specs/${n}.json`, text: JSON.stringify({ ...spec(n), status: 'bound', file: `src/${n}.tsx` }, null, 2) + '\n' }));
  f.modelText = f.modelText.replace('api = container', ['OrdersGrid', 'TagsMenu', 'BulkTagPopover', 'DeleteTagConfirm'].map(n => `${n.toLowerCase()} = container "${n}" {\n        tags "UI"\n      }\n      `).join('') + 'api = container');
  const previews = NAMES.map(n => ({ screen: n, approved_ts: 1700, files: { 'ready-chromium-linux.png': 'a'.repeat(64) } }));
  f.ui = { ...f.ui, specs: [...f.ui.specs, ...specs], previews: [...f.ui.previews, ...previews] };
  const plan = Core.handoverPlan(inputs(f)), doc = JSON.parse(plan.files.find(x => x.path.endsWith('/ui.json')).text);
  const by = n => doc.screens.find(s => s.screen === n);
  assert.deepEqual(doc.screens.map(s => s.screen), ['orders-grid-bulk-tag', 'orders-grid-delete-confirm', 'orders-grid-tags-menu', 'orders-grid', 'orders']);
  const page = by('orders-grid');
  assert.equal(page.machine.type, 'parallel');
  assert.deepEqual(page.overlays, ['orders-grid-bulk-tag', 'orders-grid-delete-confirm', 'orders-grid-tags-menu']);
  assert.equal(page.paths[0].target, 'viewing|closed');
  for (const n of ['orders-grid-bulk-tag', 'orders-grid-delete-confirm', 'orders-grid-tags-menu']) { assert.equal(by(n).machine, undefined, n); assert.equal(by(n).paths, undefined, n); assert.equal(by(n).overlays, undefined); }
  const Ajv2020 = require('ajv/dist/2020'), schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'handover-ui.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  assert.ok(validate(doc), JSON.stringify(validate.errors));
});

// ---- popups have no model element of their own: they are in scope when their page is
const pageOnly = (o = {}) => {
  const f = fixture(), specs = NAMES.map(n => ({ path: `ui/specs/${n}.json`, text: JSON.stringify({ ...spec(n), status: 'bound', file: `src/${n}.tsx`, ...(o.status && o.status[n] ? { status: o.status[n] } : {}) }, null, 2) + '\n' }));
  f.modelText = f.modelText.replace('api = container', 'ordersgrid = container "OrdersGrid" {\n        tags "UI"\n      }\n      api = container');
  const previews = NAMES.filter(n => !(o.noPreview || []).includes(n)).map(n => ({ screen: n, approved_ts: 1700, files: { 'ready-chromium-linux.png': 'a'.repeat(64) } }));
  f.ui = { ...f.ui, specs: [...f.ui.specs, ...specs], previews: [...f.ui.previews, ...previews] };
  return f;
};
test('popups: with only the page a model element, the popups still freeze with the page and the page machine can be driven', () => {
  const plan = Core.handoverPlan(inputs(pageOnly())), doc = JSON.parse(plan.files.find(x => x.path.endsWith('/ui.json')).text);
  assert.deepEqual(doc.screens.map(s => s.screen), ['orders-grid-bulk-tag', 'orders-grid-delete-confirm', 'orders-grid-tags-menu', 'orders-grid', 'orders']);
  assert.deepEqual(doc.screens.find(s => s.screen === 'orders-grid').overlays, ['orders-grid-bulk-tag', 'orders-grid-delete-confirm', 'orders-grid-tags-menu']);
  for (const n of ['orders-grid-bulk-tag', 'orders-grid-tags-menu']) assert.ok(plan.files.some(x => x.path.endsWith(`/ui/specs/${n}.json`)), n);
  assert.match(plan.files.find(x => x.path.endsWith('/handover.yaml')).text, /orders-grid-bulk-tag/);
});
test('popups: an unbound popup, or one with no approved previews, refuses the freeze and names the popup', () => {
  assert.throws(() => Core.handoverPlan(inputs(pageOnly({ status: { 'orders-grid-bulk-tag': 'minted' } }))), /screen orders-grid-bulk-tag \(a popup of orders-grid\) is not bound/);
  assert.throws(() => Core.handoverPlan(inputs(pageOnly({ noPreview: ['orders-grid-delete-confirm'] }))), /screen orders-grid-delete-confirm \(a popup of orders-grid\) has no approved previews/);
});
test('popups: the gate says it first, naming the popup', () => {
  const f = pageOnly({ status: { 'orders-grid-bulk-tag': 'minted' } });
  const clauses = Ui.clauses({ ...load(REG), specs: f.ui.specs, uiElements: ['OrdersGrid'], previews: {}, specHashes: {}, ledger: [] }).clauses.map(c => (typeof c === 'string' ? c : c.text));
  assert.ok(clauses.some(t => /orders-grid-bulk-tag\.json: popup of orders-grid: spec not bound/.test(t)), clauses.join('\n'));
});
test('popups: a page with no popups gets no overlays field', () => {
  const f = fixture(), a = Core.handoverPlan(inputs(f));
  assert.ok(!JSON.parse(a.files.find(x => x.path.endsWith('/ui.json')).text).screens.some(s => s.overlays));
});
