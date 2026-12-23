// UiStateGraph: the formal check of a screen's state machine, its XState export and test paths.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const G = require('../renderer/ui-graph.js');
const Mockup = require('../renderer/mockup.js');
const Ui = require('../renderer/ui.js');

const load = rel => JSON.parse(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));
const BORD = () => load('fixtures/ui-project/ui/specs/bordereaux.json');
// The showcase screen as first drafted: its error state had no way out (UG004). The showcase now has a "Try again"; these tests keep
// the dead-end version so the check stays covered, and one test below proves the fixed screen is clean.
const BOOK_FIXED = () => load('demo/showcase/registry/mockups/booking-status/spec.json');
const BOOK = () => { const s = BOOK_FIXED(); s.transitions = s.transitions.filter(t => t.from !== 'error'); s.slots['header.actions'] = s.slots['header.actions'].filter(p => p.id !== 'retry'); return s; };
const codes = s => G.analyse(s).findings.map(f => f.code);
const t = (from, to, on) => ({ from, to, on: on || { event: `${from} to ${to}` } });
// A clean little screen: loading -> ready | error, error -> loading (retry), ready -> loading (refresh button).
const clean = () => ({
  screen: 'demo', data: { rows: {} },
  slots: { main: [{ id: 'r', component: 'Button', locator: { role: 'button', name: 'Refresh' } }, { id: 'y', component: 'Button', locator: { role: 'button', name: 'Retry' } }] },
  states: { loading: { initial: true, pending: ['rows'] }, ready: {}, error: { failed: ['rows'], error: 'Could not load' } },
  transitions: [t('loading', 'ready', { event: 'data arrives' }), t('loading', 'error', { event: 'request fails' }),
    t('ready', 'loading', { click: { role: 'button', name: 'Refresh' } }), t('error', 'loading', { click: { role: 'button', name: 'Retry' } })],
});

test('a well formed screen has no findings', () => {
  const a = G.analyse(clean());
  assert.deepEqual(a.findings, []);
  assert.deepEqual(a.summary, { states: 3, transitions: 4, reachable: 3, initial: 'loading', events: 4, unreachable: 0, valid: true });
});

test('fixtures: bordereaux and booking-status give exactly the intended findings', () => {
  const b = G.analyse(BORD()).findings;
  assert.deepEqual(b.map(f => [f.code, f.states.join(',')]), [['UG004', 'error'], ['UG007', 'filtered,ready']]);
  const k = G.analyse(BOOK()).findings;
  assert.deepEqual(k.map(f => [f.code, f.states.join(',')]), [['UG004', 'error']]);
  for (const f of [...b, ...k]) { assert.equal(f.level, 'warning'); assert.ok(f.message && f.fix); }
});

test('1: no initial state, or two', () => {
  const none = clean(); delete none.states.loading.initial;
  assert.deepEqual(codes(none).filter(c => c === 'UG001'), ['UG001']);
  const two = clean(); two.states.ready.initial = true;
  const f = G.analyse(two).findings.find(x => x.code === 'UG001');
  assert.deepEqual(f.states, ['loading', 'ready']);
  assert.equal(f.level, 'error');
});

test('2: transitions naming unknown states', () => {
  const s = clean(); s.transitions.push(t('ready', 'nowhere'), t('ghost', 'ready'));
  const f = G.analyse(s).findings.filter(x => x.code === 'UG002');
  assert.equal(f.length, 2);
  assert.match(f[0].message, /nowhere|ghost/);
  assert.deepEqual(G.toXState(s).states.ready.on, { CLICK_REFRESH: 'loading' }, 'a bad transition is left out of the machine');
});

test('3: unreachable states', () => {
  const s = clean(); s.states.island = {}; s.states.island2 = {}; s.transitions.push(t('island', 'island2'));
  const f = G.analyse(s).findings.filter(x => x.code === 'UG003');
  assert.deepEqual(f.map(x => x.states[0]), ['island', 'island2']);
  assert.equal(G.analyse(s).summary.unreachable, 2);
  assert.ok(!G.paths(s).some(p => p.target.startsWith('island')));
});

test('4: dead ends. A resting state is fine, a loading or failed state with no way out is not', () => {
  const rest = clean(); rest.states.done = {}; rest.transitions.push(t('ready', 'done'));
  assert.deepEqual(codes(rest), [], 'done has no exit and nothing pending or failed: a legitimate resting state');
  const load = clean(); load.states.wait = { pending: ['rows'] }; load.transitions.push(t('ready', 'wait'));
  const f = G.analyse(load).findings.find(x => x.code === 'UG004');
  assert.deepEqual(f.states, ['wait']); assert.match(f.message, /waits forever/);
  const err = clean(); err.transitions = err.transitions.filter(x => x.from !== 'error');
  const e = G.analyse(err).findings.find(x => x.code === 'UG004');
  assert.deepEqual(e.states, ['error']); assert.match(e.message, /stuck/);
  const msg = clean(); msg.states.error = { error: 'boom' }; msg.transitions = msg.transitions.filter(x => x.from !== 'error');
  assert.ok(codes(msg).includes('UG004'), "an 'error' message alone also marks a failure state");
});

test('5: loads data but no failure state', () => {
  const s = clean(); delete s.states.error; s.transitions = s.transitions.filter(x => x.to !== 'error' && x.from !== 'error');
  const f = G.analyse(s).findings.find(x => x.code === 'UG005');
  assert.deepEqual(f.states, ['loading']); assert.match(f.message, /fails/);
  const nodata = { screen: 'x', states: { ready: { initial: true } }, transitions: [] };
  assert.deepEqual(codes(nodata), [], 'a screen that loads nothing needs no error path');
});

test('6: loading that never reaches its data', () => {
  const s = clean(); s.states.ready.pending = ['rows'];
  const f = G.analyse(s).findings.find(x => x.code === 'UG006');
  assert.deepEqual(f.states, ['loading']);
  const s2 = clean(); s2.states.ready.failed = ['rows'];
  assert.ok(codes(s2).includes('UG006'), 'a state where the data failed is not completion');
  const multi = clean(); multi.states.mid = { pending: ['rows'] }; multi.transitions.push(t('mid', 'ready')); multi.transitions[0] = t('loading', 'mid');
  assert.ok(!codes(multi).includes('UG006'), 'completion may be several steps away');
});

test('7: click, fill and select locators must match a placement', () => {
  const s = clean(); s.transitions.push(t('ready', 'error', { click: { role: 'button', name: 'Missing' } }), t('ready', 'error', { fill: { role: 'textbox', name: 'Search' } }));
  const f = G.analyse(s).findings.filter(x => x.code === 'UG007');
  assert.equal(f.length, 2);
  assert.match(f[0].message, /button 'Missing'/);
  const ok = clean(); assert.ok(!codes(ok).includes('UG007'));
});

test('8 and 9: one trigger leading two places; a failure state that only loops', () => {
  const s = clean(); s.transitions.push(t('loading', 'error', { event: 'data arrives' }));
  assert.ok(codes(s).includes('UG008'));
  const l = clean(); l.transitions = l.transitions.filter(x => x.from !== 'error'); l.transitions.push(t('error', 'error', { event: 'retry' }));
  assert.ok(codes(l).includes('UG009'));
});

test('findings are deterministic and ordered by code', () => {
  const s = clean(); s.states.island = {}; delete s.states.error; s.transitions = s.transitions.filter(x => x.to !== 'error' && x.from !== 'error'); s.transitions.push(t('ready', 'ready', { click: { role: 'button', name: 'No' } }));
  const a = G.analyse(s), b = G.analyse(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(a, b);
  const order = a.findings.map(f => f.code);
  assert.deepEqual(order, [...order].sort());
  assert.ok(order.length >= 3);
});

test('hostile or empty specs never throw', () => {
  for (const s of [null, undefined, 5, {}, { states: [] }, { states: { a: 5 }, transitions: 'x' }, { states: { a: { initial: true } }, transitions: [null, 3, { from: 'a' }] }]) {
    G.analyse(s); G.toXState(s); G.paths(s); G.mermaid(s); G.notes(s);
  }
  assert.deepEqual(G.paths({}), []);
});

test('event names', () => {
  assert.equal(G.eventName({ event: 'data arrives' }), 'DATA_ARRIVES');
  assert.equal(G.eventName({ click: { role: 'button', name: 'Refresh status' } }), 'CLICK_REFRESH_STATUS');
  assert.equal(G.eventName({ fill: { role: 'combobox', name: 'Cedant' } }), 'FILL_CEDANT');
  assert.equal(G.eventName({}), 'EVENT');
  assert.equal(G.eventName({ event: '!!' }), 'EVENT');
});

test('toXState: XState v5 config shape, mapping back to the locator in meta', () => {
  const m = G.toXState(BOOK());
  assert.deepEqual(Object.keys(m), ['id', 'initial', 'states']);
  assert.equal(m.id, 'booking-status'); assert.equal(m.initial, 'loading');
  assert.deepEqual(m.states.loading.on, { DATA_ARRIVES: 'ready', REQUEST_FAILS: 'error', NO_BOOKING_UNDER_REVIEW: 'none-escalated' });
  assert.deepEqual(m.states.ready.on, { CLICK_REFRESH_STATUS: 'loading' });
  assert.deepEqual(m.states.ready.meta.events.CLICK_REFRESH_STATUS, { to: 'loading', on: { click: { role: 'button', name: 'Refresh status' } } });
  assert.deepEqual(m.states.loading.meta.pending, ['bookings', 'openEscalations', 'selected']);
  assert.deepEqual(m.states.error.meta.failed, ['bookings', 'openEscalations']);
  assert.equal(m.states.error.meta.error, 'Booking status could not be loaded');
  assert.equal(m.states.ready.meta.description, 'Bookings loaded, an escalated booking selected');
  assert.equal(m.states.error.on, undefined, 'a state with no transitions has no on');
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m, 'plain JSON');
  // every on value is a state key, every key is an upper case word
  for (const s of Object.values(m.states)) for (const [k, v] of Object.entries(s.on || {})) { assert.match(k, /^[\p{Lu}\p{N}_]+$/u); assert.ok(v in m.states); }
});

test('toXState: same trigger name in one state gets a suffix; a repeated identical transition is dropped', () => {
  const s = clean(); s.transitions.push(t('ready', 'error', { click: { role: 'button', name: 'Refresh' } }), t('ready', 'loading', { click: { role: 'button', name: 'Refresh' } }));
  const m = G.toXState(s);
  assert.deepEqual(m.states.ready.on, { CLICK_REFRESH: 'loading', CLICK_REFRESH_2: 'error' });
  assert.deepEqual(m.states.ready.meta.events.CLICK_REFRESH_2.on, { click: { role: 'button', name: 'Refresh' } });
});

test('toXState loads in a tiny interpreter: every event leads where the spec says', () => {
  const m = G.toXState(BORD());
  let at = m.initial; const seen = new Set([at]);
  const q = [at];
  while (q.length) for (const [, to] of Object.entries(m.states[q.shift()].on || {})) if (!seen.has(to)) { seen.add(to); q.push(to); }
  assert.deepEqual([...seen].sort(), Object.keys(m.states).sort());
});

function replay(m, p) {
  let at = m.initial;
  for (const s of p.steps) { assert.equal(s.from, at); assert.equal(m.states[at].on[s.event], s.to); at = s.to; }
  assert.equal(at, p.target);
}

test('paths: shortest to every reachable state, then every transition once, all replayable on the machine', () => {
  for (const spec of [BORD(), BOOK(), clean()]) {
    const m = G.toXState(spec), ps = G.paths(spec);
    ps.forEach(p => replay(m, p));
    const reach = new Set(ps.map(p => p.target));
    const a = G.analyse(spec).summary;
    assert.equal(reach.size, a.reachable);
    const covered = new Set(ps.flatMap(p => p.steps.map(s => `${s.from}|${s.event}`)));
    const all = Object.entries(m.states).flatMap(([n, s]) => Object.keys(s.on || {}).map(e => `${n}|${e}`));
    assert.deepEqual([...covered].sort(), all.sort());
    assert.deepEqual(ps[0], { steps: [], target: spec.states && m.initial });
  }
});

test('paths: breadth first means shortest, and cover states stays at one path per state', () => {
  const ps = G.paths(BORD(), { cover: 'states' });
  assert.deepEqual(ps.map(p => [p.target, p.steps.length]), [['loading', 0], ['ready', 1], ['error', 1], ['filtered', 2], ['empty', 3]]);
  const full = G.paths(BORD());
  assert.equal(full.length, 6, 'five states plus one path for the Clear all transition');
  assert.deepEqual(full[5].steps.map(s => s.event), ['DATA_ARRIVES', 'FILL_CEDANT', 'CLICK_CLEAR_ALL']);
  assert.deepEqual(full[5].steps[2].on, { click: { role: 'button', name: 'Clear all' } });
});

test('paths and machine are deterministic', () => {
  const a = JSON.stringify([G.paths(BORD()), G.toXState(BORD()), G.mermaid(BORD()), G.analyse(BORD())]);
  assert.equal(a, JSON.stringify([G.paths(BORD()), G.toXState(BORD()), G.mermaid(BORD()), G.analyse(BORD())]));
  assert.deepEqual(G.paths({ states: { a: {}, b: {} } }), [], 'no initial state: no paths');
});

test('mermaid: a stateDiagram-v2 with aliased states', () => {
  const m = G.mermaid(BOOK());
  assert.match(m, /^stateDiagram-v2\n/);
  assert.match(m, /state "none-escalated" as s2/);
  assert.match(m, /\[\*\] --> s0/);
  assert.match(m, /s1 --> s0: click Refresh status/);
});

test('mockup render and checkDraft surface warnings as notes, not errors', () => {
  const r = Mockup.render({ spec: BOOK(), name: 'booking-status' });
  assert.equal(r.graphNotes.length, 1); assert.match(r.graphNotes[0], /stuck/);
  assert.deepEqual(Mockup.render({ spec: clean() }).graphNotes, []);
  assert.deepEqual(Mockup.render({ spec: null }).graphNotes, []);
  const c = Mockup.checkDraft('booking-status', BOOK(), Ui);
  assert.ok(c.spec && !c.error, 'warnings never block a draft');
  assert.equal(c.notes.length, 1);
});

test('handover: ui.json carries the machine and the paths for each screen', () => {
  const Core = require('../renderer/core.js');
  const { fixture, inputs } = require('./helpers/handover-ui.js');
  const doc = JSON.parse(Core.handoverPlan(inputs(fixture())).files.find(x => x.path.endsWith('/ui.json')).text);
  const s = doc.screens[0], spec = BORD();
  assert.deepEqual(s.machine, G.toXState(spec));
  assert.deepEqual(s.paths, G.paths(spec));
});

test('the showcase booking-status screen, with its "Try again", has no state graph findings', () => {
  assert.deepEqual(G.analyse(BOOK_FIXED()).findings, []);
  assert.deepEqual(G.toXState(BOOK_FIXED()).states.error.on, { CLICK_TRY_AGAIN: 'loading' });
});

// UG010: failed data says a load failed, but the machine reaches the state only while a write is in flight.
const ordersLike = () => ({
  screen: 'orders-grid', data: { orders: { shape: 'table', source: 'GET /api/orders' } },
  slots: { main: [{ id: 's', component: 'Button', locator: { role: 'button', name: 'Save' } }] },
  states: { loading: { initial: true, pending: ['orders'] }, ready: {}, staging: { unsaved: true }, saving: { pending: ['orders'] },
    failed: { failed: ['orders'], error: 'Save failed. Your staged changes are still here', unsaved: true }, error: { failed: ['orders'], error: 'Orders could not be loaded' } },
  transitions: [t('loading', 'ready', { event: 'data arrives' }), t('loading', 'error', { event: 'request fails' }), t('error', 'loading', { event: 'retry' }),
    t('ready', 'staging', { event: 'stage' }), { ...t('staging', 'saving', { click: { role: 'button', name: 'Save' } }), commits: true },
    t('saving', 'ready', { event: 'save succeeds' }), t('saving', 'failed', { event: 'save fails' }), t('failed', 'ready', { event: 'clear' })],
});
const ug10 = s => G.analyse(s).findings.filter(f => f.code === 'UG010');

test('UG010: a failed save marked as a failed load is flagged, in plain words, as a warning', () => {
  const f = ug10(ordersLike());
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'warning');
  assert.deepEqual(f[0].states, ['failed', 'saving']);
  for (const w of ["'failed'", 'orders', 'GET /api/orders', 'Save failed', "'saving'", 'commits', 'POST']) assert.ok((f[0].message + f[0].fix).includes(w), w);
  assert.ok(G.notes(ordersLike()).some(n => n.includes("state 'failed': the data says orders failed to load")), 'shows wherever the warnings show');
});

test('UG010: the failed save has its own data key, so no finding', () => {
  const s = ordersLike(); s.data.save = { shape: 'record', source: 'POST /api/orders/tags' }; s.states.failed.failed = ['save'];
  assert.deepEqual(ug10(s), []);
});

test('UG010: the load failure state, and a state reachable by a load as well, are fine', () => {
  assert.ok(!ug10(ordersLike()).some(f => f.states[0] === 'error'));
  const both = ordersLike(); both.transitions.push(t('loading', 'failed', { event: 'request fails twice' }));
  assert.deepEqual(ug10(both), []);
  const viaReady = ordersLike(); viaReady.transitions.push(t('ready', 'failed', { event: 'refresh fails' }));
  assert.deepEqual(ug10(viaReady), [], 'a state that is not waiting on a write counts as another way in');
  const reload = ordersLike(); reload.transitions.push(t('ready', 'saving', { event: 'refresh' }));
  assert.deepEqual(ug10(reload), [], 'a pending state entered by a non-write is also a load');
});

test('UG010: no machine, no data source, or an overlay: nothing', () => {
  assert.deepEqual(ug10({ screen: 'x', data: {}, states: { a: { initial: true } }, transitions: [] }), []);
  assert.deepEqual(ug10({}), []);
  const noSrc = ordersLike(); noSrc.data.orders = { shape: 'table' };
  assert.deepEqual(ug10(noSrc), []);
  const ov = ordersLike(); ov.host = { screen: 'orders-grid', anchor: 'save', mode: 'modal' };
  assert.deepEqual(ug10(ov), []);
  assert.deepEqual(ug10(ordersLike().states && { ...ordersLike(), host: { screen: 'p', state: 'ready', anchor: 'a' } }), []);
});

test('UG010: a page with a new-style overlay still gets it; the bundled samples and the practice-style specs do not', () => {
  const page = ordersLike();
  const ov = { screen: 'orders-tags', host: { screen: 'orders-grid', anchor: 's', mode: 'modal' }, data: {}, states: { open: { initial: true } }, transitions: [{ ...t('open', 'open', { click: { role: 'button', name: 'Apply' } }), sends: 'stage', closes: true }] };
  assert.equal(G.analyse(page, { overlays: [ov] }).findings.filter(f => f.code === 'UG010').length, 1);
  for (const spec of [BORD(), BOOK(), BOOK_FIXED()]) assert.deepEqual(ug10(spec), []);
});
