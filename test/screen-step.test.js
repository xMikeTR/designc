// U1: the screen-spec step (renderer/flow.js `screened`), its wizard key, its gaps rows and its record field. Guidance only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Flow = require('../renderer/flow.js');
const Wizard = require('../renderer/wizard.js');
const Gaps = require('../renderer/gaps.js');
const Records = require('../renderer/records.js');

const sig = names => ({ tagged: names, likely: [], images: false, none: false });
const base = { req: 'R-1', elements: 1, codeMap: true, landing: 'none', scenarios: 0, acceptance: 1, items: [], quality: { concern: null, none: true, scenarios: 0 },
  review: { structural: false, performance: false, recorded: false, placed: true, existing: 1 } };
const el = (element, o = {}) => ({ element, screen: null, spec: 'none', legacy: null, previews: 'none', ...o });
const screen = (o = {}) => ({ pack: true, registry: false, none: false, elements: [el('Orders UI')], ...o });
const of = (o = {}) => Flow.of({ ...base, ui: sig(['Orders UI']), screen: screen(), ...o });
const step = (f, k = 'screened') => f.steps.find(x => x.key === k);
const labels = n => [n.action, n.label, n.element || null, (n.alts || []).map(a => a.action)];

test('screened: sits after acceptance criteria and before test scenarios, only for a requirement with a UI element', () => {
  assert.deepEqual(of().steps.map(s => s.key), ['mapped', 'specified', 'screened', 'described', 'qualified', 'itemised', 'landed', 'reviewed', 'frozen', 'done']);
  const plain = Flow.of({ ...base, ui: sig([]) });
  assert.deepEqual(plain.steps.map(s => s.key), ['mapped', 'specified', 'described', 'qualified', 'itemised', 'landed', 'reviewed', 'frozen', 'done']);
  assert.equal(plain.total, 9, 'a requirement with no UI keeps its counts');
  assert.equal(of().total, 10);
  assert.equal(Flow.of({ ...base, ui: false }).total, 9);
  const maybe = Flow.of({ ...base, ui: { tagged: [], likely: ['Web'], images: false, none: false } });
  assert.equal(step(maybe), undefined, 'a maybe is asked by the acceptance step first, and is not a UI element yet');
});

test('screened: acceptance criteria still come first, then the screen spec before test scenarios', () => {
  assert.equal(of({ acceptance: 0 }).next.action, 'writeacc');
  assert.notEqual(of().next.action, 'writescn');
  assert.equal(of().next.action, 'compose');
});

test('screened a: no pack: Pin when a kind: ui registry is listed, else Set up a UI pack; Not for this one second', () => {
  const pin = of({ screen: screen({ pack: false, registry: true }) });
  assert.deepEqual(labels(pin.next), ['pinui', 'Pin the UI pack', null, ['noscreen']]);
  assert.equal(pin.next.alts[0].label, 'Not for this one');
  assert.equal(pin.next.alts[0].secondary, true);
  const setup = of({ screen: screen({ pack: false, registry: false }) });
  assert.deepEqual(labels(setup.next), ['uipack', 'Set up a UI pack (leaves this project)', null, ['noscreen']]);
  assert.equal(step(setup).state, 'open');
});

test('screened b: pack pinned, no spec bound: compose names the screen; a legacy spec is offered as the start', () => {
  const f = of();
  assert.deepEqual(labels(f.next), ['compose', 'Compose the screen spec for Orders UI', 'Orders UI', ['noscreen']]);
  const lg = of({ screen: screen({ elements: [el('Orders UI', { legacy: 'orders-old' })] }) });
  assert.deepEqual(lg.next.alts.map(a => [a.action, a.label, a.element]), [['uicopy', 'Start from legacy spec orders-old', 'orders-old'], ['noscreen', 'Not for this one', undefined]]);
  assert.equal(lg.next.action, 'compose', 'the primary action stays Compose');
});

test('screened c: a spec exists but the previews are not rendered, or are out of date: render', () => {
  const f = of({ screen: screen({ elements: [el('Orders UI', { screen: 'orders', spec: 'minted', previews: 'none' })] }) });
  assert.deepEqual(labels(f.next), ['uirender', 'Render previews for orders', 'orders', ['noscreen']]);
  const bound = of({ screen: screen({ elements: [el('Orders UI', { screen: 'orders', spec: 'bound', previews: 'none' })] }) });
  assert.equal(bound.next.action, 'uirender');
});

test('screened d: previews rendered, not approved: approve and bind', () => {
  const f = of({ screen: screen({ elements: [el('Orders UI', { screen: 'orders', spec: 'minted', previews: 'rendered' })] }) });
  assert.deepEqual(labels(f.next), ['uiapprove', 'Approve and bind orders', 'orders', ['noscreen']]);
  const again = of({ screen: screen({ elements: [el('Orders UI', { screen: 'orders', spec: 'bound', previews: 'rendered' })] }) });
  assert.equal(again.next.label, 'Approve the previews of orders');
});

test('screened e: every element bound and approved: done, and the next step is test scenarios', () => {
  const f = of({ screen: screen({ elements: [el('Orders UI', { screen: 'orders', spec: 'bound', previews: 'approved' })] }) });
  assert.equal(step(f).state, 'done');
  assert.equal(f.next.action, 'writescn');
  assert.equal(step(f).reason, undefined);
});

test('screened: several elements, the first one not finished leads; a parent tag counts through uiElementNames', () => {
  const done = el('A UI', { screen: 'a', spec: 'bound', previews: 'approved' });
  const f = Flow.of({ ...base, ui: sig(['A UI', 'B UI']), screen: screen({ elements: [done, el('B UI')] }) });
  assert.deepEqual(labels(f.next).slice(0, 3), ['compose', 'Compose the screen spec for B UI', 'B UI']);
  const g = Flow.of({ ...base, ui: sig(['A UI', 'B UI']), screen: screen({ elements: [el('A UI', { screen: 'a', spec: 'minted', previews: 'rendered' }), el('B UI')] }) });
  assert.equal(g.next.action, 'uiapprove', 'A is first and unfinished, so B waits');
  const all = Flow.of({ ...base, ui: sig(['A UI', 'B UI']), screen: screen({ elements: [done, { ...done, element: 'B UI', screen: 'b' }] }) });
  assert.equal(step(all).state, 'done');
  // The shared rule: the element itself or the nearest ancestor carrying the UI tag.
  const sys = { name: 'Web', tags: new Set(['UI']), parent: null }, page = { name: 'Page', tags: new Set(), parent: sys }, api = { name: 'Api', tags: new Set(['Backend']), parent: null };
  assert.deepEqual(Flow.uiElementNames([page, sys, api]), ['Page', 'Web']);
  assert.deepEqual(Flow.uiSignals({}, [page, api]).tagged, ['Page']);
});

test('screened: `screen_spec: none` skips with its reason, never done, and counts as passed', () => {
  const f = of({ screen: screen({ none: true }) });
  assert.deepEqual([step(f).state, step(f).reason, step(f).done], ['skipped', 'recorded: no screen spec', true]);
  assert.equal(f.next.action, 'writescn', 'test scenarios are offered next');
});

test('screened: a frozen or done item is never reopened by the step', () => {
  for (const state of ['active', 'done']) {
    const f = of({ landing: 'approved', scenarios: 1, items: [{ id: 'W-1', frozen: true, state }] });
    assert.deepEqual([step(f).state, step(f).reason], ['skipped', 'handed over without a screen spec']);
    assert.ok(f.next === null || f.next.action === 'work');
  }
  const open = of({ items: [{ id: 'W-1', frozen: false, state: 'backlog' }] });
  assert.equal(step(open).state, 'open');
  const good = of({ items: [{ id: 'W-1', frozen: true, state: 'done' }], screen: screen({ elements: [el('Orders UI', { screen: 'o', spec: 'bound', previews: 'approved' })] }) });
  assert.equal(step(good).state, 'done', 'a finished spec stays done, not skipped');
});

test('screened: no UI element: the flow is exactly as before', () => {
  const s = { ...base, ui: sig([]), screen: screen() };
  const f = Flow.of(s), g = Flow.of({ ...s, screen: undefined });
  assert.deepEqual(f, g);
  assert.equal(f.nextBy.screened, undefined);
});

test('wizard: the Behaviour step lists screened, and a requirement with no UI is not held by it', () => {
  const item = { id: 'W-7', kind: 'feature', elements: ['X'] }, review = base.review;
  const ui = Wizard.of({ item, review, requirements: [{ id: 'R-1', flow: of() }] });
  const b = ui.steps.find(x => x.key === 'behaviour');
  assert.equal(b.state, 'open');
  assert.equal(b.perReq[0].key, 'screened');
  assert.equal(ui.next.action, 'compose');
  assert.equal(ui.next.req, 'R-1');
  assert.ok(Wizard.stepForAction('compose') === null, 'the step stays in the sidebar flow');
  const plain = Wizard.of({ item, review, requirements: [{ id: 'R-1', flow: Flow.of({ ...base, ui: sig([]), scenarios: 1 }) }] });
  assert.equal(plain.steps.find(x => x.key === 'behaviour').state, 'done');
  const none = Wizard.of({ item, review, requirements: [{ id: 'R-1', flow: of({ scenarios: 1, screen: screen({ none: true }) }) }] });
  assert.equal(none.steps.find(x => x.key === 'behaviour').state, 'done');
  assert.deepEqual(none.steps.find(x => x.key === 'behaviour').skips.map(x => x.reason), ['recorded: no screen spec']);
});

const gapCtx = (screenOver, extra = {}) => {
  const state = { ...base, landing: 'approved', scenarios: 1, ui: sig(['Orders UI']), screen: screen(screenOver) };
  return { requirement: { id: 'R-1', elements: ['Orders UI'] }, state, flow: Flow.of(state), scenarioRecs: [{ id: 's', requirement: 'R-1', status: 'bound', _path: 'p' }], scoped: { clauses: [] }, screens: [], legacy: [], ...extra };
};
const rows = ctx => Gaps.forRequirement(ctx, 'R-1').map(r => r.key);

test('gaps: no pack: ONE "No UI pack pinned" row instead of a row per screen, with the step action', () => {
  const ctx = gapCtx({ pack: false, registry: true, elements: [el('Orders UI'), el('Other UI')] }, {});
  ctx.state.ui = sig(['Orders UI', 'Other UI']); ctx.flow = Flow.of(ctx.state);
  const r = Gaps.forRequirement(ctx, 'R-1');
  assert.deepEqual(r.map(x => x.key), ['uipack']);
  assert.equal(r[0].label, 'No UI pack pinned');
  assert.deepEqual([r[0].action.action, r[0].action.label, r[0].alt.action], ['pinui', 'Pin the UI pack', 'noscreen']);
  const spec = { screen: 'orders', component: 'Orders UI', path: 'ui/specs/orders.json', approved: false, rendered: false, approvable: false };
  assert.deepEqual(rows({ ...ctx, screens: [spec] }), ['uipack'], 'not on top of the preview row');
});

test('gaps: `screen_spec: none` lists no screen rows, with or without a pack', () => {
  assert.deepEqual(rows(gapCtx({ none: true, pack: false })), []);
  assert.deepEqual(rows(gapCtx({ none: true })), []);
});

test('gaps: with a pack the existing rows stay, once each', () => {
  assert.deepEqual(rows(gapCtx({})), ['screen:Orders UI']);
  const spec = { screen: 'orders', component: 'Orders UI', path: 'ui/specs/orders.json', approved: false, rendered: true, approvable: true };
  const r = Gaps.forRequirement(gapCtx({}, { screens: [spec] }), 'R-1');
  assert.deepEqual(r.map(x => x.label), ['Orders UI: preview not approved']);
});

test('gaps: a handed-over requirement gets no "No UI pack pinned" row', () => {
  const ctx = gapCtx({ pack: false });
  ctx.state.items = [{ id: 'W-1', frozen: true, state: 'done' }]; ctx.flow = Flow.of(ctx.state);
  assert.deepEqual(rows(ctx), []);
});

test('records: screen_spec accepts only none, as quality and ui do', () => {
  assert.deepEqual(Records.validate('requirement', { id: 'x', title: 't', screen_spec: 'none' }), []);
  assert.deepEqual(Records.validate('requirement', { id: 'x', title: 't', screen_spec: ' None ' }), []);
  const bad = Records.validate('requirement', { id: 'x', title: 't', screen_spec: 'later' });
  assert.equal(bad.length, 1);
  assert.match(bad[0], /^screen_spec: only "none"/);
});
