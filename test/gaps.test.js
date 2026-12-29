// The critical gaps card (renderer/gaps.js): the PO / tester lens from flow state, the builder lens from a real handover dry run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Flow = require('../renderer/flow.js');
const Gaps = require('../renderer/gaps.js');
const H = require('./helpers/scenario-handover.js');
const { inputs, BOUND, MINTED } = H;
// L7: an item handover is refused for an in-scope container with no code area, so the shared model gets one each here (the helper's own model is pinned by id elsewhere).
const fixture = () => {
  const f = H.fixture();
  f.modelText = f.modelText.replace('container "OrdersList" {', 'container "OrdersList" {\n        properties { "d.code" "src/pages/**" "d.risk" "low" }').replace('container "Orders API"', 'container "Orders API" { properties { "d.code" "src/api/**" "d.risk" "low" } }');
  return f;
};

const TAGGED = { tagged: ['OrdersList'], likely: [], images: false, none: false };
const FULL = { req: 'ORD-1', elements: 2, codeMap: true, landing: 'approved', scenarios: 1, ui: TAGGED, acceptance: 1, items: [{ id: 'W-1', frozen: false, state: 'backlog' }],
  quality: { concern: null, none: true, scenarios: 0 }, review: { structural: false, performance: false, recorded: false, placed: true, existing: 1 } };
const SCREEN = { screen: 'orders', component: 'OrdersList', path: 'ui/specs/orders.json', approved: true, rendered: true, approvable: false };
const ctxOf = (over = {}, state = {}) => {
  const s = { ...FULL, ...state };
  return { requirement: { id: 'ORD-1', elements: ['OrdersList', 'Orders Api'] }, state: s, flow: Flow.of(s), scenarioRecs: [{ id: 'ORD-1-ts-01', requirement: 'ORD-1', status: 'bound', _path: 'test-scenarios/ORD-1-ts-01.yaml' }],
    scoped: { clauses: [] }, screens: [SCREEN], legacy: [], ...over };
};
const keys = (ctx, lens) => Gaps.forRequirement(ctx, 'ORD-1').filter(r => !lens || r.lens === lens).map(r => r.key);

test('everything present: no rows, so the card says nothing is missing', () => {
  assert.deepEqual(Gaps.forRequirement(ctxOf(), 'ORD-1'), []);
});

test('po lens: a requirement missing each kind of thing gets one row for it, with the existing action', () => {
  const rows = Gaps.forRequirement(ctxOf({ screens: [], scenarioRecs: [] }, { elements: 0, acceptance: 0, scenarios: 0, landing: 'none', quality: { concern: null, none: false, scenarios: 0 }, items: [], review: undefined }), 'ORD-1');
  const k = rows.map(r => r.key);
  for (const want of ['mapped', 'acceptance', 'scenarios', 'screen:OrdersList', 'quality', 'landing']) assert.ok(k.includes(want), `${want} in ${k}`);
  const by = key => rows.find(r => r.key === key);
  assert.equal(by('mapped').action.action, 'map');
  // Write is the primary action (opens an editor, no agent); the agent draft is the secondary alt.
  assert.deepEqual([by('acceptance').action.label, by('acceptance').action.attr, by('acceptance').action.value], ['Write', 'data-gapwrite', 'acceptance|ORD-1']);
  assert.deepEqual([by('acceptance').alt.action, by('acceptance').alt.label, by('acceptance').alt.secondary], ['acceptance', 'Draft with the agent', true]);
  assert.deepEqual([by('scenarios').action.label, by('scenarios').action.value], ['Write', 'scenarios|ORD-1']);
  assert.deepEqual([by('scenarios').alt.action, by('scenarios').alt.label], ['scenarios', 'Draft with the agent']);
  assert.equal(by('quality').action.action, 'qualityno');
  assert.deepEqual(by('quality').alts.map(a => a.action), ['writeqas', 'quality'], 'Yes: write one by hand; Grill-me second');
  assert.deepEqual([by('mapped').alt.action, by('mapped').alt.label], ['mapgrill', 'Suggest with the agent']);
  assert.equal(by('landing').action.action, 'land');
  assert.equal(by('screen:OrdersList').action, null, 'no editor creates a screen spec: shown with no button');
  assert.ok(rows.every(r => r.lens === 'po'));
});

test('po lens: scenarios are counted by TestScenarios.existingFor (a minted one counts as existing)', () => {
  assert.ok(!keys(ctxOf({ scenarioRecs: [{ id: 'x', requirement: 'ORD-1', status: 'minted' }] })).includes('scenarios'));
  assert.ok(keys(ctxOf({ scenarioRecs: [{ id: 'x', requirement: 'OTHER' }] })).includes('scenarios'));
});

test('po lens: `ui: none` has no screen gap, and a recorded `quality: none` has no quality gap', () => {
  const noui = ctxOf({ screens: [] }, { ui: { tagged: [], likely: [], images: false, none: true } });
  assert.deepEqual(keys(noui), []);
  const q = (quality) => keys(ctxOf({}, { quality }));
  assert.ok(!q({ concern: null, none: true, scenarios: 0 }).includes('quality'));
  assert.ok(!q({ concern: 'within 2 seconds', none: false, scenarios: 1 }).includes('quality'));
  assert.ok(q({ concern: null, none: false, scenarios: 0 }).includes('quality'));
});

test('po lens: a screen with no approved preview offers Approve when it can, else Render; an unclear UI asks', () => {
  const a = Gaps.forRequirement(ctxOf({ screens: [{ ...SCREEN, approved: false, approvable: true }] }), 'ORD-1')[0];
  assert.deepEqual([a.key, a.action.attr, a.action.value], ['screen:OrdersList', 'data-uiapprove', 'orders']);
  const b = Gaps.forRequirement(ctxOf({ screens: [{ ...SCREEN, approved: false, rendered: false }] }), 'ORD-1')[0];
  assert.equal(b.action.attr, 'data-uirender');
  const c = Gaps.forRequirement(ctxOf({}, { ui: { tagged: [], likely: ['Shop.Web'], images: false, none: false } }), 'ORD-1').find(r => r.key === 'ui');
  assert.equal(c.action.action, 'tagui'); assert.equal(c.alt.action, 'noui');
  const d = Gaps.forRequirement(ctxOf({ screens: [], legacy: [{ screen: 'orders', component: 'OrdersList' }] }), 'ORD-1')[0];
  assert.equal(d.action.attr, 'data-uicopy');
});

test('po lens: error clauses in scope are listed (the first three, then a count); the gate keeps warnings out', () => {
  const clauses = [1, 2, 3, 4, 5].map(i => ({ kind: 'check', text: `error ${i}`, decision: `D-${i}` }));
  const rows = Gaps.forRequirement(ctxOf({ scoped: { clauses } }), 'ORD-1');
  assert.equal(rows.filter(r => r.action && r.action.type === 'clause').length, 3);
  assert.match(rows.at(-1).label, /^2 more blocking errors/);
  assert.equal(rows.at(-1).action, null);
});

test('po lens: a drawn but unapproved landing and a missing one read differently', () => {
  const r = state => Gaps.forRequirement(ctxOf({}, state), 'ORD-1').find(x => x.key === 'landing');
  assert.match(r({ landing: 'proposed' }).label, /not approved/);
  assert.equal(r({ landing: 'proposed' }).action.action, 'reviewland');
  assert.match(r({ landing: 'none' }).label, /Not placed/);
  assert.equal(r({ landing: 'none', codeMap: false }).action.action, 'extract');
});

// ---- the builder lens, from a real Core.handoverPlan over the scenario fixture
const planOf = (f, o = {}) => Core.handoverPlan(inputs(f, { item: { id: 'ORD-1', requirement: ['ORD-1'], elements: ['OrdersList', 'Orders API'], ...(o.item || {}) }, ...o }));
const sc = s => ({ path: `test-scenarios/${s.id}.yaml`, text: yaml.dump(s, { lineWidth: -1 }) });
const recs = f => f.testScenarios.map(t => ({ ...yaml.load(t.text), _path: t.path }));
const builder = (f, over = {}, o = {}) => {
  const plan = planOf(f, o), model = Core.parse(f.modelText);
  const ctx = ctxOf({ plan, model, scenarioRecs: recs(f), requirement: { id: 'ORD-1', elements: ['OrdersList', 'Orders API'] }, ...over });
  return Gaps.forRequirement(ctx, 'ORD-1').filter(r => r.lens === 'builder');
};

test('builder lens: a minted scenario is reported as not bound, with Bind', () => {
  const rows = builder(fixture());
  const r = rows.find(x => x.key === 'scn:ORD-1-ts-02');
  assert.ok(r, JSON.stringify(rows));
  assert.deepEqual([r.action.attr, r.action.value], ['data-tsbind', 'test-scenarios/ORD-1-ts-02.yaml']);
});

test('builder lens: a bound scenario with no operation or no examples gives the builder no test, and opens its file', () => {
  const f = fixture();
  f.testScenarios = [sc({ ...BOUND, examples: [] }), sc({ ...BOUND, id: 'ORD-1-ts-03', effect: undefined })];
  const rows = builder(f).filter(r => r.key.startsWith('scn:'));
  assert.deepEqual(rows.map(r => r.key), ['scn:ORD-1-ts-01', 'scn:ORD-1-ts-03']);
  assert.match(rows[0].detail, /no examples/); assert.match(rows[1].detail, /no operation/);
  assert.equal(rows[0].action.attr, 'data-file');
});

test('builder lens: scenarios of another requirement are not this requirement\'s holes', () => {
  const f = fixture(); f.testScenarios = [sc({ ...MINTED, requirement: 'OTHER' })];
  const plan = planOf(f, { requirements: [...f.requirements, { path: 'requirements/OTHER.yaml', text: 'id: OTHER\ntitle: x\nversion: 1\nelements: []\n' }] });
  const ctx = ctxOf({ plan, model: Core.parse(f.modelText), scenarioRecs: recs(f) });
  assert.deepEqual(Gaps.forRequirement(ctx, 'ORD-1').filter(r => r.key.startsWith('scn:')), []);
});

test('builder lens: a touched container with no code area, own or inherited, refuses the handover and gets Suggest code areas', () => {
  const model = `workspace "S" { model {
    s = softwareSystem "Shop" {
      web = container "Web" "" "React" "UI"
      api = container "Api" { properties { "d.code" "src/Api/**" "d.risk" "low" } comp = component "Comp" }
      worker = container "Worker"
    }
  } views { container s "C" { include * autoLayout } } }`;
  const reqs = [{ path: 'requirements/ORD-1.yaml', text: 'id: ORD-1\ntitle: x\nversion: 1\nelements: []\n' }];
  let refused = null;
  try { Core.handoverPlan({ date: '2026-11-20', now: '2026-11-20T10:00:00Z', by: 'm', model: { path: 'model/workspace.dsl', text: model }, requirements: reqs, item: { id: 'W', requirement: ['ORD-1'], elements: ['Web', 'Api', 'Comp', 'Worker'] } }); } catch (e) { refused = e.message; }
  assert.match(refused, /no code area, own or inherited from its container: 'Shop\/Web', 'Shop\/Worker'\./, 'Comp inherits Api, so only Web and Worker are named');
  const rows = Gaps.forRequirement(ctxOf({ refused, model: Core.parse(model), requirement: { id: 'ORD-1', elements: ['Web', 'Api', 'Worker'] } }), 'ORD-1').filter(r => r.lens === 'builder');
  assert.deepEqual(rows.map(r => r.key), ['code:Shop/Web', 'code:Shop/Worker']);
  assert.deepEqual([rows[0].action.attr, rows[0].action.value, rows[0].action.el, rows[0].action.label], ['data-a', 'suggestcode', 'Shop/Web', 'Suggest code areas']);
});

test('builder lens: a cross-container relationship with no contract', () => {
  const f = fixture();
  f.modelText = `workspace "S" { model {
    u = person "User"
    s = softwareSystem "Shop" {
      web = container "Web" "" "React" "UI" { properties { "d.code" "src/Web/**" "d.risk" "low" } }
      api = container "Api" { properties { "d.code" "src/Api/**" "d.risk" "low" } }
      worker = container "Worker" { properties { "d.code" "src/Worker/**" "d.risk" "low" } }
    }
    ext = softwareSystem "Bank" "" "External"
    u -> web "uses"
    web -> api "calls"
    api -> worker "queues"
    api -> ext "pays"
  } views { container s "C" { include * autoLayout } } }`;
  const plan = Core.handoverPlan({ date: '2026-11-20', now: '2026-11-20T10:00:00Z', by: 'm', model: { path: 'model/workspace.dsl', text: f.modelText }, requirements: f.requirements, item: { id: 'W', requirement: ['ORD-1'], elements: ['Web', 'Api', 'Worker'] } });
  const ctx = ctxOf({ plan, model: Core.parse(f.modelText), requirement: { id: 'ORD-1', elements: ['Web', 'Api', 'Worker'] } }, { ui: { tagged: [], likely: [], images: false, none: true } });
  const rows = Gaps.forRequirement(ctx, 'ORD-1').filter(r => r.lens === 'builder');
  assert.deepEqual(rows.filter(r => r.key.startsWith('code:')), []);
  const rels = rows.filter(r => r.key.startsWith('rel:')).map(r => r.key).sort();
  assert.deepEqual(rels, ['rel:Shop/Api->Shop/Worker', 'rel:Shop/Web->Shop/Api'], 'external Bank is not ours to pin; the person -> Web call is not a container contract');
  assert.ok(rows.filter(r => r.key.startsWith('rel:')).every(r => r.action === null));
});

test('builder lens: the fixture relationship carries no operation (a hole); naming a pinned one closes it', () => {
  const f = fixture();
  assert.deepEqual(builder(f).filter(r => r.key.startsWith('rel:')).map(r => r.key), ['rel:Orders app/OrdersList->Orders app/Orders API']);
  f.modelText = f.modelText.replace('d.interaction "sync"', 'd.interaction "sync"\n        d.operation "tagOrders"');
  assert.deepEqual(builder(f).filter(r => r.key.startsWith('rel:')), []);
});

test('builder lens: a refusal (screen with no approved preview) becomes a row on the screen, shown once', () => {
  const f = fixture(); f.ui = { ...f.ui, previews: [] };
  assert.throws(() => planOf(f), /no approved previews/);
  const refused = (() => { try { planOf(f); } catch (e) { return e.message; } })();
  const rows = Gaps.forRequirement(ctxOf({ refused, screens: [{ ...SCREEN, approved: false, approvable: true }] }), 'ORD-1');
  assert.deepEqual(rows.map(r => r.key), ['screen:OrdersList'], 'the PO row and the builder row are the same hole');
  const other = Gaps.forRequirement(ctxOf({ refused: 'handover refused: scenario ORD-1-ts-01: operation tagOrders is not in a pinned OpenAPI file' }), 'ORD-1');
  assert.equal(other[0].key, 'scn:ORD-1-ts-01'); assert.equal(other[0].action.attr, 'data-file');
  const gen = Gaps.forRequirement(ctxOf({ refused: 'handover refused: something odd' }), 'ORD-1');
  assert.deepEqual([gen[0].key, gen[0].action], ['refused', null]);
});

test('builder lens: an ambiguous approved landing node is a hole; a mapped or new one is not', () => {
  const plan = { files: [{ path: 'handovers/h/landing.json', text: JSON.stringify({ landings: [{ entry: { node: 'Shop.Ui' }, path: [{ node: 'Shop.Api/Orders' }], changes: [{ node: 'Shop.Api/Dup', requirement: null }, { node: 'Shop.Other', requirement: 'ORD-9' }] }] }) }] };
  const resolve = n => ({ status: n === 'Shop.Api/Dup' ? 'ambiguous' : n === 'Shop.Api/Orders' ? 'new' : n === 'Shop.Other' ? 'ambiguous' : 'mapped', candidates: ['a', 'b'] });
  const rows = Gaps.forRequirement(ctxOf({ plan, resolve, item: 'W-1' }, { landing: 'none' }), 'ORD-1').filter(r => r.key.startsWith('land:'));
  assert.deepEqual(rows.map(r => r.key), ['land:Shop.Api/Dup'], 'another requirement\'s change is not this one\'s');
  assert.deepEqual([rows[0].action.action, rows[0].action.item], ['reviewland', 'W-1']);
});

test('builder lens waits for the dry run (neither plan nor refusal) and is left out for a finished requirement', () => {
  assert.deepEqual(keys(ctxOf(), 'builder'), []);
  const f = fixture(), plan = planOf(f);
  const done = { ...FULL, items: [{ id: 'W-1', frozen: true, state: 'done' }] };
  assert.deepEqual(keys(ctxOf({ plan, model: Core.parse(f.modelText), scenarioRecs: recs(f) }, done), 'builder'), []);
});

test('po lens: the gate\'s own "no acceptance criteria" and "not mapped" clauses are not listed twice', () => {
  const clauses = [{ kind: 'acceptance', text: 'ORD-1 has no acceptance criteria' }, { kind: 'requirement', requirement: 'ORD-1', text: 'ORD-1 lists no elements' }];
  const k = keys(ctxOf({ scoped: { clauses } }, { acceptance: 0, elements: 0 }));
  assert.deepEqual(k.filter(x => x.startsWith('gate:')), []);
});

test('po lens: a template nobody filled in is not a record; the row says Finish and opens it, Draft with the agent second', () => {
  const unfinished = { acceptance: [{ id: 'AC-1', path: 'acceptance/AC-1.yaml' }], scenarios: [{ id: 'ORD-1-ts-02', path: 'test-scenarios/ORD-1-ts-02.yaml' }] };
  const rows = Gaps.forRequirement(ctxOf({ scenarioRecs: [] }, { acceptance: 0, scenarios: 0, unfinished }), 'ORD-1');
  const ac = rows.find(r => r.key === 'acceptance'), ts = rows.find(r => r.key === 'scenarios');
  assert.deepEqual([ac.action.action, ac.action.label, ac.alt.label], ['finishacc', 'Finish AC-1', 'Draft with the agent']);
  assert.deepEqual([ts.action.action, ts.action.label, ts.alt.label], ['finishscn', 'Finish ORD-1-ts-02', 'Draft with the agent']);
  assert.equal(ac.label, 'Acceptance criteria not finished');
});

test('blocks: a friendlier row for a gap the gate also refuses blocks; an advisory row does not', () => {
  const none = { elements: 0, acceptance: 0, scenarios: 0, landing: 'none', quality: { concern: null, none: false, scenarios: 0 }, items: [], review: undefined };
  const base = Gaps.forRequirement(ctxOf({ screens: [], scenarioRecs: [] }, none), 'ORD-1');
  assert.ok(!base.some(r => r.blocks), 'no gate clause: every row is advice');
  const scoped = { clauses: [{ kind: 'requirement', text: 'ORD-1 maps to no element' }, { kind: 'acceptance', text: 'ORD-1 has no acceptance criteria' }] };
  const rows = Gaps.forRequirement(ctxOf({ screens: [], scenarioRecs: [], scoped }, none), 'ORD-1');
  const by = k => rows.find(r => r.key === k);
  assert.equal(by('mapped').blocks, true);
  assert.equal(by('acceptance').blocks, true);
  assert.ok(!by('scenarios').blocks && !by('quality').blocks && !by('landing').blocks);
  assert.ok(!rows.some(r => r.key.startsWith('gate:')), 'the gate words are not listed twice');
});

test('blocks: a required UI clause makes the screen row block; a refused handover blocks every builder row', () => {
  const ui = Gaps.forRequirement(ctxOf({ screens: [{ ...SCREEN, approved: false, approvable: true }], scoped: { clauses: [{ kind: 'ui', required: true, about: ['OrdersList'], text: 'preview not approved' }] } }), 'ORD-1');
  assert.equal(ui.find(r => r.key === 'screen:OrdersList').blocks, true);
  const advice = Gaps.forRequirement(ctxOf({ screens: [{ ...SCREEN, approved: false, approvable: true }] }), 'ORD-1');
  assert.ok(!advice.find(r => r.key === 'screen:OrdersList').blocks);
  const refused = Gaps.forRequirement(ctxOf({ plan: null, refused: 'handover refused: something odd' }), 'ORD-1').filter(r => r.lens === 'builder');
  assert.ok(refused.length && refused.every(r => r.blocks));
});

test('forRequirement: a duplicate screen row keeps blocks when any copy blocks', () => {
  const ctx = ctxOf({ screens: [{ ...SCREEN, approved: false, rendered: false, bound: false }], refused: 'handover refused: screen orders is not bound' });
  const rows = Gaps.forRequirement(ctx, 'ORD-1').filter(r => r.key === 'screen:OrdersList');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lens, 'po', 'the PO row survives');
  assert.equal(rows[0].blocks, true, 'but it blocks, because the builder copy did');
});

test('item scope: a sibling requirement\'s clause keeps its own row; this requirement\'s own row speaks only for its own', () => {
  const sib = { kind: 'acceptance', requirement: 'ORD-2', text: 'ORD-2 has no acceptance criteria' }, mine = { kind: 'acceptance', requirement: 'ORD-1', text: 'ORD-1 has no acceptance criteria' };
  const rows = Gaps.forRequirement(ctxOf({ scoped: { clauses: [mine, sib] } }, { acceptance: 0 }), 'ORD-1');
  const acc = rows.find(r => r.key === 'acceptance');
  assert.equal(acc.blocks, true);
  assert.equal(acc.action.value, 'acceptance|ORD-1');
  const g = rows.filter(r => r.key.startsWith('gate:'));
  assert.equal(g.length, 1, 'only the sibling is a gate row');
  assert.match(g[0].detail, /ORD-2/);
  assert.deepEqual([g[0].action.attr, g[0].action.value], ['data-gapwrite', 'acceptance|ORD-2'], 'with a button that names the sibling');
  assert.equal(rows.filter(r => r.blocks).length, 2, 'both still count');
  const unmapped = Gaps.forRequirement(ctxOf({ scoped: { clauses: [{ kind: 'requirement', requirement: 'ORD-2', text: 'ORD-2 is not traced' }] } }, { elements: 0 }), 'ORD-1');
  assert.ok(unmapped.some(r => r.key.startsWith('gate:') && /ORD-2/.test(r.detail)));
  assert.ok(!unmapped.find(r => r.key === 'mapped').blocks, 'the sibling clause does not make this row block');
});

test('a component with no code area is one blocker, not two (gate clause and dry-run refusal share a key)', () => {
  const clause = { kind: 'code', severity: 'error', text: 'OrdersList has no code area, own or inherited from its container', about: ['OrdersList'], el: 'OrdersList' };
  const refused = "handover refused: element 'OrdersList' has no code area, own or inherited";
  const rows = Gaps.forRequirement(ctxOf({ scoped: { clauses: [clause] }, refused }), 'ORD-1').filter(r => /code/.test(r.key) || /no code area/.test(r.detail));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].blocks, true);
});

test('overflow: a code clause beyond the first three is the dry-run row, not also "more blocking errors"', () => {
  const mk = (i) => ({ kind: 'registry', severity: 'error', text: `problem ${i}` });
  const code = { kind: 'code', severity: 'error', text: 'OrdersList has no code area, own or inherited', about: ['OrdersList'], el: 'OrdersList' };
  const refused = "handover refused: element 'OrdersList' has no code area, own or inherited";
  const rows = Gaps.forRequirement(ctxOf({ scoped: { clauses: [mk(1), mk(2), mk(3), code] }, refused }), 'ORD-1');
  assert.equal(rows.filter(r => r.key === 'code:OrdersList').length, 1);
  assert.ok(rows.find(r => r.key === 'code:OrdersList').blocks);
  assert.ok(!rows.some(r => r.key === 'gate:more'), 'nothing is left over');
  const two = Gaps.forRequirement(ctxOf({ scoped: { clauses: [mk(1), mk(2), mk(3), code, mk(4)] }, refused }), 'ORD-1').find(r => r.key === 'gate:more');
  assert.match(two.label, /^1 more/);
});

test('item scope: the sibling\'s no-acceptance row opens the editor for the sibling', () => {
  const sib = { kind: 'acceptance', requirement: 'ORD-2', text: 'ORD-2 has no acceptance criteria' };
  const g = Gaps.forRequirement(ctxOf({ scoped: { clauses: [sib] } }), 'ORD-1').find(r => r.key.startsWith('gate:'));
  assert.deepEqual([g.action.attr, g.action.value], ['data-gapwrite', 'acceptance|ORD-2']);
});
