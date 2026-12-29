// U2: designc.json `ui.required: true` makes a screen spec with approved previews mandatory for every UI element of a work item.
// Required clauses are scoped (Core.gate scopedOnly): they block the items carrying the element, never the project-wide gate.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const Core = require('../renderer/core.js');
const Ui = require('../renderer/ui.js');
const Work = require('../renderer/work.js');
const Flow = require('../renderer/flow.js');
const Setup = require('../renderer/setup.js');
const GateInputs = require('../renderer/gate-inputs.js');
const { load } = require('./helpers/ui.js');

const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const H = sha('png');
const STATES = ['ready', 'loading', 'empty', 'error', 'filtered'];
const files = () => ({ ...Object.fromEntries(STATES.map(s => [`${s}-chromium-linux.png`, H])), 'ready.aria.yml': H, [`placements/ready__header-chromium-linux.png`]: H });

const model = Core.parse([
  'workspace "W" {', ' model {', '  app = softwareSystem "App" {',
  '   list = container "BordereauxList" "" "" "UI"',
  '   shell = container "Shell" "" "" "UI" {', '    widget = component "Widget"', '   }',
  '   orphan = container "Orphan" "" "" "UI"',
  '   other = container "Other"',
  '  }', ' }', '}', ''].join('\n'));

function ui({ pack = true, status = 'bound', rows = [], mutate } = {}) {
  const b = load();
  const t = JSON.stringify({ ...JSON.parse(b.specs[0].text), status }, null, 2);
  const specs = [{ path: b.specs[0].path, text: t }];
  const out = { pack: b.pack, specs, holdouts: b.holdouts, scenarios: b.scenarios, previews: { bordereaux: files() }, specHashes: { bordereaux: sha(t) }, ledger: [...b.ledger, ...rows] };
  if (!pack) { out.pack = { components: [], templates: [] }; out.ledger = []; }
  return mutate ? mutate(out) : out;
}
const gateOf = (u, extra = {}) => Core.gate({ model, diags: [], decisions: [], requirements: [], ledger: u ? u.ledger : [], tokens: null, ui: u, ...extra });
const scoped = (g, elements, extra = {}) => Core.scopedGate(g, { model, elements, requirement: 'R-1', decisions: [], ...extra });
const texts = r => r.clauses.map(c => c.text);
const rendered = { kind: 'ui_preview_rendered', screen: 'bordereaux', spec_hash: H, files: files(), image: 'ready-chromium-linux.png', _ts: 10 };
const approved = u => ({ kind: 'ui_preview_approved', screen: 'bordereaux', spec: u.specHashes.bordereaux, files: files(), _ts: 20 });
const ON = { uiRequired: true };

test('off: the gate and a scoped gate are the same with or without the setting, with a pack, without one and with specs only', () => {
  const specsOnly = ui({ mutate: u => ({ ...u, pack: { components: [], templates: [] }, ledger: [] }) });
  for (const u of [ui(), null, specsOnly]) {
    const plain = gateOf(u), off = gateOf(u, { uiRequired: false });
    assert.deepEqual(off, plain);
    for (const els of [['BordereauxList'], ['Widget'], ['Other'], ['Orphan']]) assert.deepEqual(scoped(off, els), scoped(plain, els));
  }
});

test('on, no pack: ONE error per item naming its elements and the fix', () => {
  const g = gateOf(null, ON);
  const r = scoped(g, ['BordereauxList', 'Widget', 'Other']);
  const t = texts(r).filter(x => /screen spec/.test(x));
  assert.deepEqual(t, ['No UI pack is pinned and this registry requires a screen spec for every UI element: BordereauxList, Widget have none. Pin the UI pack (or set one up in a UI pack registry), then compose a screen spec for each, render its previews and approve them.']);
  assert.match(texts(scoped(g, ['Widget']))[0], /: Widget has none\. Pin the UI pack .* for it, render/);
  assert.equal(scoped(g, ['Widget']).clauses.length, 1);
});

test('on: an element in no item gives no error, and the project-wide gate is unchanged', () => {
  const off = gateOf(null), on = gateOf(null, ON);
  assert.deepEqual([on.ready, on.clauses], [off.ready, off.clauses]);
  assert.deepEqual(texts(scoped(on, ['Other'])), texts(scoped(off, ['Other'])));
  assert.deepEqual(scoped(on, []).clauses, scoped(off, []).clauses);
});

test('on, pack pinned: not bound, not rendered, not approved, then clean', () => {
  const run = u => texts(scoped(gateOf(u, ON), ['BordereauxList'])).filter(x => /ui\/specs|screen spec/.test(x));
  assert.match(run(ui({ status: 'minted' }))[0], /spec not bound/);
  assert.match(run(ui())[0], /previews not rendered/);
  assert.match(run(ui({ rows: [rendered] }))[0], /previews not approved/);
  const u = ui({ rows: [rendered] }); u.ledger.push(approved(u));
  assert.deepEqual(run(u), []);
});

test('on, pack pinned: no duplicates, and an element UI only through its ancestor gets the same clause', () => {
  const u = ui();
  const off = gateOf(u), on = gateOf(u, ON);
  assert.deepEqual(on.clauses, off.clauses, 'project-wide gate unchanged');
  const own = texts(scoped(on, ['BordereauxList'])).filter(x => /no screen spec for component|spec/.test(x));
  assert.deepEqual(own, texts(scoped(off, ['BordereauxList'])).filter(x => /no screen spec for component|spec/.test(x)), 'a tagged element is not doubled');
  assert.deepEqual(texts(scoped(off, ['Widget'])), []);
  const w = texts(scoped(on, ['Widget']));
  assert.equal(w.length, 1);
  assert.match(w[0], /^no screen spec for component Widget\./);
  assert.deepEqual(texts(scoped(on, ['Orphan'])).length, 1);
  assert.deepEqual(texts(scoped(on, ['Other'])), []);
});

test('on: several elements, one covered: only the uncovered ones are named, once each', () => {
  const u = ui({ rows: [rendered] }); u.ledger.push(approved(u));
  const t = texts(scoped(gateOf(u, ON), ['BordereauxList', 'Widget', 'Orphan'])).filter(x => /no screen spec/.test(x));
  assert.equal(t.length, 2);
  assert.ok(t.some(x => /Widget/.test(x)) && t.some(x => /Orphan/.test(x)));
  assert.ok(!t.some(x => /BordereauxList/.test(x)));
});

test('on: a frozen or done item is not re-judged', () => {
  const g = gateOf(null, ON);
  assert.ok(texts(scoped(g, ['Widget'])).length);
  assert.deepEqual(texts(scoped(g, ['Widget'], { settled: true })).filter(x => /screen spec/.test(x)), []);
  const item = { id: 'W-1', elements: ['Widget'] };
  assert.equal(Work.settled(item, []), false);
  assert.equal(Work.settled(null, []), false);
});

test('on: a decision does not waive a required clause (nor the preview clauses it extends)', () => {
  const decisions = [{ id: 'D-1', status: 'accepted', elements: ['Widget', 'BordereauxList'], title: 'x' }];
  for (const u of [null, ui()]) {
    const g = gateOf(u, { ...ON, decisions });
    const r = Core.scopedGate(g, { model, elements: ['Widget'], requirement: 'R-1', decisions });
    assert.ok(texts(r).some(x => /Widget/.test(x)));
  }
});

test('setting: only boolean true is on; a wrong type is off with a note', () => {
  assert.deepEqual(Ui.requiredSetting({ ui: { required: true } }), { on: true, problem: null });
  for (const v of [false, undefined]) assert.equal(Ui.requiredSetting({ ui: { required: v } }).on, false);
  assert.deepEqual(Ui.requiredSetting({}), { on: false, problem: null });
  for (const v of ['true', 1, null, {}]) {
    const r = Ui.requiredSetting({ ui: { required: v } });
    assert.equal(r.on, false);
    assert.match(r.problem, /designc\.json ui\.required is .*Use true or false/);
  }
  assert.deepEqual(Ui.requiredInput({}), {});
  assert.deepEqual(Ui.requiredInput({ ui: { required: true } }), { uiRequired: true });
  assert.equal(Ui.requiredInput({ ui: { required: 'yes' } }).uiRequired, undefined);
  const g = gateOf(null, Ui.requiredInput({ ui: { required: 'yes' } }));
  assert.ok(g.notes.some(n => /ui\.required/.test(n)));
  assert.deepEqual(texts(scoped(g, ['Widget'])), []);
});

test('gate inputs carry the setting only when on', () => {
  const files = { 'model/workspace.dsl': 'workspace { model { s = softwareSystem "S" } }' };
  const a = GateInputs.assemble({ cfg: { ui: { required: true } }, files }).gateInputs;
  const b = GateInputs.assemble({ cfg: {}, files }).gateInputs;
  assert.equal(a.uiRequired, true);
  assert.ok(!('uiRequired' in b) && !('uiRequiredProblem' in b));
});

// ---- the flow step ----
const sig = names => ({ tagged: names, likely: [], images: false, none: false });
const fbase = { req: 'R-1', elements: 1, codeMap: true, landing: 'none', scenarios: 0, acceptance: 1, items: [], quality: { concern: null, none: true, scenarios: 0 },
  review: { structural: false, performance: false, recorded: false, placed: true, existing: 1 } };
test('flow: `screen_spec: none` does not skip the step when required, and "Not for this one" is gone', () => {
  const mk = required => Flow.of({ ...fbase, ui: sig(['Orders UI']), screen: { pack: true, registry: false, none: true, required, elements: [{ element: 'Orders UI', screen: null, spec: 'none', legacy: null, previews: 'none' }] } });
  const off = mk(false), on = mk(true);
  assert.equal(off.steps.find(s => s.key === 'screened').state, 'skipped');
  assert.equal(on.steps.find(s => s.key === 'screened').state, 'open');
  assert.match(JSON.stringify(on.next), /requires a screen spec/);
  assert.ok(!JSON.stringify(on.next.alts).includes('noscreen') && !JSON.stringify(on.next.alt || '').includes('noscreen'));
});

// ---- settings ----
test('settings: on and off keep the other keys; off removes an empty ui', () => {
  const cfg = { model: 'm.dsl', ui: { screens: ['a'] }, x: 1 };
  const on = Setup.merge(cfg, { uiRequired: true });
  assert.deepEqual(on.ui, { screens: ['a'], required: true });
  assert.equal(on.x, 1);
  assert.deepEqual(Setup.merge(on, { uiRequired: false }), cfg);
  const bare = Setup.merge({ model: 'm.dsl' }, { uiRequired: true });
  assert.deepEqual(bare.ui, { required: true });
  assert.ok(!('ui' in Setup.merge(bare, { uiRequired: false })));
  assert.deepEqual(Setup.merge(cfg, {}), cfg, 'no draft value: untouched');
});

test('flow: with the setting off the step still offers "Not for this one"', () => {
  const f = Flow.of({ ...fbase, ui: sig(['Orders UI']), screen: { pack: true, registry: false, none: false, required: false, elements: [{ element: 'Orders UI', screen: null, spec: 'none', legacy: null, previews: 'none' }] } });
  assert.ok(JSON.stringify(f.next).includes('noscreen'));
});

// ---- the hosts agree: headless library, the command line and the app's own Core.gate + scopedGate say the same words ----
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const Headless = require('../headless/index.js');
const CORE = path.join(__dirname, '..', 'scripts', 'designc-core.js');
function registry(cfg) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-uireq-'));
  fs.mkdirSync(path.join(d, 'model')); fs.mkdirSync(path.join(d, 'work')); fs.mkdirSync(path.join(d, 'ledger'));
  fs.writeFileSync(path.join(d, 'designc.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(d, 'model/workspace.dsl'), 'workspace "W" {\n model {\n  app = softwareSystem "App" {\n   shell = container "Shell" "" "" "UI" {\n    widget = component "Widget"\n   }\n   other = container "Other"\n  }\n }\n}\n');
  fs.writeFileSync(path.join(d, 'work/W-1.yaml'), 'id: W-1\ntitle: t\nrequirement: R-1\nelements: [Widget]\nrepo: ../r\nwrites: ["a/**"]\ndone_when:\n  - gate: x\n');
  fs.writeFileSync(path.join(d, 'work/W-2.yaml'), 'id: W-2\ntitle: t\nrequirement: R-1\nelements: [Other]\nrepo: ../r\nwrites: ["b/**"]\ndone_when:\n  - gate: x\n');
  return d;
}
test('hosts agree: headless, the command line and the app give the same answer, on and off', () => {
  const dirs = [];
  try {
    for (const cfg of [{ model: 'model/workspace.dsl', ui: { required: true } }, { model: 'model/workspace.dsl' }]) {
      const d = registry(cfg); dirs.push(d);
      for (const item of ['W-1', 'W-2']) {
        const h = Headless.gate(d, { item });
        const cli = JSON.parse(spawnSync(process.execPath, [CORE, 'check', d, '--item', item, '--json'], { encoding: 'utf8' }).stdout);
        // the app: assemble the same inputs, add the setting as recompile does, gate, scope
        const a = GateInputs.assemble({ cfg, files: { 'model/workspace.dsl': fs.readFileSync(path.join(d, 'model/workspace.dsl'), 'utf8') } });
        const app = Core.gate({ ...a.gateInputs, model: Core.parse(a.modelText), diags: [], ...Ui.requiredInput(cfg) });
        const mine = Core.scopedGate(app, { model: Core.parse(a.modelText), elements: item === 'W-1' ? ['Widget'] : ['Other'], requirement: 'R-1', decisions: [] }).clauses.map(c => c.text).filter(x => /screen spec/.test(x));
        const theirs = h.report.gate.clauses.map(c => c.text).filter(x => /screen spec/.test(x));
        assert.deepEqual(theirs, mine, `${item} ${JSON.stringify(cfg.ui)}`);
        assert.deepEqual(cli.gate.clauses.map(c => c.text).filter(x => /screen spec/.test(x)), mine);
        assert.equal(mine.length, cfg.ui && item === 'W-1' ? 1 : 0);
      }
    }
  } finally { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
});

test('gaps: `screen_spec: none` still lists the screen row when required, and the scoped required clause is not shown twice', () => {
  const Gaps = require('../renderer/gaps.js');
  const state = { ...fbase, landing: 'approved', scenarios: 1, ui: sig(['Orders UI']), screen: { pack: false, registry: true, none: true, required: true, elements: [{ element: 'Orders UI', screen: null, spec: 'none', legacy: null, previews: 'none' }] } };
  const clause = { kind: 'ui', required: true, noPack: true, about: ['Orders UI'], text: 'No UI pack is pinned and this registry requires a screen spec for every UI element: Orders UI has none. x' };
  const ctx = { requirement: { id: 'R-1', elements: ['Orders UI'] }, state, flow: Flow.of(state), scenarioRecs: [{ id: 's', requirement: 'R-1', status: 'bound', _path: 'p' }], scoped: { clauses: [clause] }, screens: [], legacy: [] };
  const rows = Gaps.forRequirement(ctx, 'R-1');
  assert.deepEqual(rows.map(r => r.key), ['uipack']);
  const off = Gaps.forRequirement({ ...ctx, state: { ...state, screen: { ...state.screen, required: false } }, flow: Flow.of({ ...state, screen: { ...state.screen, required: false } }), scoped: { clauses: [] } }, 'R-1');
  assert.deepEqual(off.map(r => r.key), []);
});

// ---- review fixes: a new freeze always judges; the gaps card hides only what a row speaks for ----
test('only the item\'s own listed elements are judged: a UI container does not pull in its components', () => {
  const g = gateOf(null, ON);
  const shell = texts(scoped(g, ['Shell'])).join(' ');
  assert.match(shell, /: Shell has none\./);
  assert.ok(!/Widget/.test(shell));
  assert.ok(!/Shell/.test(texts(scoped(g, ['Widget'])).join(' ')));
});

test('display: a settled item shows no new required blocker; a freeze judges it again (settled false)', () => {
  const g = gateOf(null, ON);
  assert.deepEqual(scoped(g, ['Widget'], { settled: true }).clauses, []);
  assert.equal(scoped(g, ['Widget'], { settled: false }).clauses.length, 1);
  assert.equal(scoped(g, ['Widget'], { settled: true }).ready, true);
});

test('freezePrepare: a settled item is judged again after the "already frozen" check (source order)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer/app.js'), 'utf8');
  const a = src.indexOf('const already = Core.frozenAs'), b = src.indexOf('if (needScreen && wasSettled) return refuseScreen()'), c = src.indexOf('if (needScreen && !wasSettled) return refuseScreen()');
  assert.ok(c > 0 && c < a && a < b, 'unsettled refuses early; a settled item refuses only after "already frozen" had its say');
  assert.match(src, /strict = wasSettled \? Core\.scopedGate\(A\.gate, \{ model: A\.model, elements: item\.elements \|\| \[\], requirement: Work\.reqs\(item\), decisions: A\.decisions \}\)/);
});

test('gaps: a required clause is dropped only when a row speaks for its element', () => {
  const Gaps = require('../renderer/gaps.js');
  const mkState = (screen, tagged) => ({ ...fbase, landing: 'approved', scenarios: 1, ui: sig(tagged), screen });
  const clause = about => ({ kind: 'ui', required: true, about, text: `no screen spec for component ${about.join(',')}. x` });
  const ctxOf = (state, clauses, screens = []) => ({ requirement: { id: 'R-1', elements: state.ui.tagged }, state, flow: Flow.of(state), scenarioRecs: [{ id: 's', requirement: 'R-1', status: 'bound', _path: 'p' }], scoped: { clauses }, screens, legacy: [] });
  const el0 = n => ({ element: n, screen: null, spec: 'none', legacy: null, previews: 'none' });
  const state = mkState({ pack: true, registry: false, none: false, required: true, elements: [el0('A UI')] }, ['A UI']);
  const rows = Gaps.forRequirement(ctxOf(state, [clause(['A UI']), clause(['Elsewhere'])]), 'R-1');
  assert.deepEqual(rows.map(r => r.key).filter(k => k.startsWith('screen:')), ['screen:A UI']);
  const gateRows = rows.filter(r => r.key.startsWith('gate:'));
  assert.equal(gateRows.length, 1, 'the clause about A UI is covered by its row; the one about Elsewhere is not');
  assert.match(gateRows[0].detail || gateRows[0].text || JSON.stringify(gateRows[0]), /Elsewhere/);
  // an approved screen has no row, so a clause that still blocks it is kept
  const spec = { screen: 'a', component: 'A UI', path: 'ui/specs/a.json', approved: true, rendered: true, approvable: false };
  const kept = Gaps.forRequirement(ctxOf(state, [clause(['A UI'])], [spec]), 'R-1').filter(r => r.key.startsWith('gate:'));
  assert.equal(kept.length, 1);
  // no pack: the one "No UI pack pinned" row speaks for every tagged name
  const np = mkState({ pack: false, registry: true, none: false, required: true, elements: [el0('A UI'), el0('B UI')] }, ['A UI', 'B UI']);
  const nr = Gaps.forRequirement(ctxOf(np, [clause(['A UI', 'B UI'])]), 'R-1');
  assert.deepEqual(nr.map(r => r.key), ['uipack']);
  assert.equal(Gaps.forRequirement(ctxOf(np, [clause(['A UI', 'Elsewhere'])]), 'R-1').filter(r => r.key.startsWith('gate:')).length, 1);
});

test('gapsview: the requirement scope is settled when every item is frozen or done', () => {
  const vm = require('vm');
  const A = { gate: gateOf(null, ON), model, decisions: [], ledger: [], work: [], ui: null, buffers: new Map() };
  let items = [];
  const ctx = vm.createContext({ A, Core, Flow, Work, Ui, Gaps: require('../renderer/gaps.js'), flowState: () => ({ ...fbase, items }), textOf: () => null, esc: s => s, JSON, Map, Set, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer/gapsview.js'), 'utf8'), ctx);
  const req = { id: 'R-1', elements: ['Widget'] };
  items = [{ id: 'W-1', frozen: true, state: 'done' }];
  assert.deepEqual(vm.runInContext('gapsCtx(' + JSON.stringify(req) + ')', ctx).scoped.clauses.filter(c => c.required), []);
  items = [{ id: 'W-1', frozen: false, state: 'active' }];
  assert.equal(vm.runInContext('gapsCtx(' + JSON.stringify(req) + ')', ctx).scoped.clauses.filter(c => c.required).length, 1);
});

test('gapsview: a requirement in an open work item is judged as the item is (item scope plus project-wide), never 0 where Start work says N', () => {
  const vm = require('vm');
  const item = { id: 'W-1', requirement: ['R-1', 'R-2'], elements: ['Widget'], repo: 'x' };
  const other = { kind: 'acceptance', severity: 'error', text: 'R-2 has no acceptance criteria', about: [] }, wide = { kind: 'token', severity: 'error', text: 'token drift' };
  const sg = { clauses: [other], projectWide: [wide], warnings: [], itemId: 'W-1' };
  const A = { gate: gateOf(null, ON), model, decisions: [], ledger: [], work: [item], ui: null, buffers: new Map() };
  const ctx = vm.createContext({ A, Core, Flow, Work: { ...Work, isRepo: () => true, reqs: i => i.requirement, frozenBy: () => ({}) }, Ui, Gaps: require('../renderer/gaps.js'), flowState: () => ({ ...fbase, items: [{ id: 'W-1', frozen: false, state: 'active' }] }), workStates: () => ({ 'W-1': 'active' }), itemGate: () => sg, textOf: () => null, esc: s => s, JSON, Map, Set, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer/gapsview.js'), 'utf8'), ctx);
  const c = vm.runInContext('gapsCtx({ id: "R-1", elements: ["Widget"] })', ctx);
  assert.equal(c.scoped.clauses.length, Work.startState(sg).count, 'the card counts what Start work counts');
  const rows = require('../renderer/gaps.js').forRequirement({ ...c, flow: { ...c.flow, next: 'x' } }, 'R-1');
  assert.ok(rows.filter(r => r.blocks && r.key.startsWith('gate:')).length >= 2, 'the sibling requirement and the project-wide error both block');
});
