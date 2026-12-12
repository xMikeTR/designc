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

// ---- the dead end: another UI clause blocks Approve, and rendering again never clears it ----
const crypto = require('crypto'), vm = require('vm'), fs = require('fs'), path = require('path');
const Ui = require('../renderer/ui.js');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const SPEC = { screen: 'orders', component: 'Orders UI', status: 'bound', states: { ready: {} } };
const SP = 'ui/specs/orders.json', FILES = { 'ready-chromium-linux.png': sha('png') };
const rendered = (o = {}) => ({ kind: 'ui_preview_rendered', screen: 'orders', spec_hash: 'H1', files: FILES, _ts: 10, ...o });
// What Ui.approveState really says for a bound spec, then the facts and rows built from it by the same code the app uses.
const appr = ({ ledger = [rendered()], clauses = [], specHash = 'H1', previews = FILES } = {}) =>
  Ui.approveState({ spec: SPEC, path: SP, ledger, clauses, previews: { orders: previews }, specHashes: { orders: specHash } });
const screenOf = ap => ({ screen: 'orders', component: 'Orders UI', path: SP, bound: true, approved: false, rendered: true, approvable: !!ap.enabled, blocked: ap.enabled ? null : ap.blocked, why: ap.enabled ? '' : ap.why, clause: ap.clause || null, pin: !!(ap.clause && /is not pinned|edited after it was pinned|changed in its registry/.test(ap.clause.text)) });
const nextFor = ap => Flow.of({ ...base, ui: sig(['Orders UI']), screen: screen({ elements: [Flow.screenFact('Orders UI', screenOf(ap), null)] }) }).next;

test('approveState: says what comes next in a field, whatever the words of why', () => {
  assert.equal(appr().blocked, undefined, 'an enabled result carries no block');
  assert.equal(appr({ ledger: [] }).blocked, 'render', 'not rendered');
  assert.equal(appr({ specHash: 'H2' }).blocked, 'render', 'a bound spec changed since the render');
  assert.equal(appr({ previews: { 'ready-chromium-linux.png': sha('other') } }).blocked, 'render', 'files changed since the render');
  const clause = { kind: 'ui', text: `${SP} /template: unknown template`, path: SP, screen: 'orders' };
  const fix = appr({ clauses: [clause] });
  assert.deepEqual([fix.enabled, fix.blocked, fix.clause], [false, 'fix', clause]);
  assert.equal(appr({ ledger: [], clauses: [clause] }).blocked, 'fix', 'a clause comes before a missing render');
  assert.equal(appr({ clauses: [{ kind: 'ui', text: 'spec not bound', about: ['Orders UI'], path: SP, screen: 'orders' }] }).enabled, true, 'a check 4 clause does not block');
  assert.deepEqual(appr(), { label: 'Approve previews', enabled: true, why: '' }, 'existing fields unchanged');
});

test('screened: each reason has its own next action (real approveState output)', () => {
  const clause = { kind: 'ui', text: `${SP} /template: unknown template`, path: SP, screen: 'orders' };
  const pin = { kind: 'ui', text: 'ui/pack was edited after it was pinned', pack: 'acme-ui' };
  assert.deepEqual(labels(nextFor(appr({ ledger: [] }))), ['uirender', 'Render previews for orders', 'orders', ['noscreen']]);
  assert.deepEqual(labels(nextFor(appr({ specHash: 'H2' }))), ['uirender', 'Render previews for orders', 'orders', ['noscreen']], 'bound but changed since the render');
  assert.deepEqual(labels(nextFor(appr())), ['uiapprove', 'Approve the previews of orders', 'orders', ['noscreen']]);
  const n = nextFor(appr({ clauses: [clause] }));
  assert.deepEqual(labels(n), ['openspec', 'Fix the spec of orders', 'orders', ['noscreen']]);
  assert.match(n.note, /Another UI clause must be fixed first: ui\/specs\/orders.json \/template: unknown template/);
  const p = nextFor(appr({ clauses: [pin] }));
  assert.deepEqual([p.action, p.label], ['pinui', 'Re-pin the UI pack']);
  assert.equal(nextFor(appr({ ledger: [], clauses: [clause] })).action, 'openspec', 'fix before render');
});

test('gaps: the preview row and the builder row take the person to the clause, not to Render again', () => {
  const clause = { kind: 'ui', text: `${SP} /template: unknown template`, path: SP, screen: 'orders' };
  const sp = screenOf(appr({ clauses: [clause] }));
  const ctx = gapCtx({ elements: [Flow.screenFact('Orders UI', sp, null)] }, { screens: [sp] });
  const r = Gaps.forRequirement(ctx, 'R-1').find(x => x.key === 'screen:Orders UI');
  assert.match(r.detail, /cannot be approved yet.*must be fixed first/);
  assert.deepEqual([r.action.attr, r.action.value, r.action.label], ['data-file', SP, 'Open the spec']);
  const pc = { kind: 'ui', text: 'ui/pack was edited after it was pinned', pack: 'acme-ui' };
  const psp = screenOf(appr({ clauses: [pc] }));
  const pr = Gaps.forRequirement(gapCtx({ elements: [Flow.screenFact('Orders UI', psp, null)] }, { screens: [psp] }), 'R-1').find(x => x.key === 'screen:Orders UI');
  assert.deepEqual([pr.action.type, pr.action.clause], ['clause', pc], 'a pin clause keeps its own Re-pin button');
  const ok = Gaps.forRequirement(gapCtx({}, { screens: [screenOf(appr({ ledger: [] }))] }), 'R-1').find(x => x.key === 'screen:Orders UI');
  assert.equal(ok.action.attr, 'data-uirender');
  const ok2 = Gaps.forRequirement(gapCtx({}, { screens: [screenOf(appr())] }), 'R-1').find(x => x.key === 'screen:Orders UI');
  assert.equal(ok2.action.attr, 'data-uiapprove');
});

// ---- gapsScreens is memoised, keyed on its inputs ----
function loadGaps() {
  let builds = 0;
  const UiSpy = { ...Ui, approveState: a => { builds++; return Ui.approveState(a); } };
  const A = { ui: null, ledger: [], gate: { clauses: [] }, buffers: new Map() };
  const ctx = vm.createContext({ A, Ui: UiSpy, textOf: p => (A.buffers.has(p) ? A.buffers.get(p) : null), Gaps, esc: s => s, JSON, Map, Set, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'gapsview.js'), 'utf8'), ctx);
  const text = JSON.stringify(SPEC);
  A.ui = { specs: [{ path: SP, text }], legacy: [], previews: { orders: FILES }, specHashes: { orders: 'H1' } };
  A.ledger = [rendered()];
  return { A, builds: () => builds, screens: () => vm.runInContext('gapsScreens()', ctx).screens[0] };
}
test('gapsScreens: a second ask is served from memory; a changed input is a miss, never a stale answer', () => {
  const g = loadGaps();
  assert.equal(g.screens().approvable, true);
  g.screens(); g.screens();
  assert.equal(g.builds(), 1, 'asked three times, built once');
  // a render: the ledger is replaced by deriveLedger, the spec hash on disk moves, A.ui is replaced by loadUi
  g.A.ledger = [rendered({ spec_hash: 'H2', _ts: 20 })];
  assert.equal(g.screens().approvable, false, 'a new ledger is a miss');
  assert.equal(g.screens().blocked, 'render');
  assert.equal(g.builds(), 2);
  g.A.ui = { ...g.A.ui, specHashes: { orders: 'H2' } };
  assert.equal(g.screens().approvable, true, 'a reloaded A.ui is a miss');
  // an approve appends to the ledger
  g.A.ledger = [...g.A.ledger, { kind: 'ui_preview_approved', screen: 'orders', spec: 'H2', files: FILES, _ts: 30 }];
  assert.equal(g.screens().approved, true, 'an approve is seen');
  // a gate recompute that now carries a UI clause
  g.A.gate = { clauses: [{ kind: 'ui', text: `${SP} /template: bad`, path: SP, screen: 'orders' }] };
  const s = g.screens(); assert.equal(s.approved, false); assert.equal(s.blocked, 'fix');
  // an unsaved edit in the editor (textOf), and its undo
  g.A.gate = { clauses: [] };
  assert.equal(g.screens().approved, true);
  g.A.buffers.set(SP, JSON.stringify({ ...SPEC, status: 'minted' }));
  assert.equal(g.screens().bound, false, 'an unsaved edit of the spec is read');
  g.A.buffers.delete(SP);
  assert.equal(g.screens().bound, true, 'and so is its undo');
});
