// S2 retry 1: the behaviour of renderer/landingview.js (classic script) run in a vm with stubs for the renderer's globals.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const { extract } = require('../extract.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'fullstack');
let cached = null;
async function world() { if (!cached) { const r = await extract(FIX); cached = { facts: r.facts, model: Core.parse(r.dsl) }; } return cached; }

const HUMAN = req => `requirement: ${req}\nauthor: human\nstatus: proposed\nentry: null\npath: []\nchanges: []\n`;
// files: Map path -> text. Returns the context with spies.
async function setup(files, w) {
  const { facts, model } = w || await world();
  const handlers = {}, toasts = [], writes = [];
  const host = {
    list: async () => [...files.keys()].filter(p => /\.ya?ml$/.test(p)).map(p => ({ path: p, text: files.get(p) })),
    exists: async p => files.has(p), read: async p => files.get(p),
    write: async (p, t) => { writes.push(p); files.set(p, t); },
  };
  const ctx = vm.createContext({
    Landing, jsyaml: yaml, host, textOf: () => undefined, esc: s => String(s), toast: (m, k) => toasts.push([m, k]), confirm: () => true,
    renderCodemap: () => {}, renderCmSide: () => {}, $: () => null,
    document: { addEventListener: (t, f) => { handlers[t] = f; }, querySelector: () => null, querySelectorAll: () => [] },
    A: { root: { r: 1 }, active: 'x', cmLevel: 'component', cmSel: null, asbuiltFull: model, asbuilt: model, facts, requirements: [], wizard: { item: null, focus: null } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'landingview.js'), 'utf8'), ctx);
  await vm.runInContext('loadLandings()', ctx);
  return { ctx, A: ctx.A, L: ctx.A.layer, handlers, toasts, writes, files, run: s => vm.runInContext(s, ctx) };
}
const typeInto = (h, sel, value) => h.input({ target: { matches: s => s === sel, value } });

test('item 6: selecting a box or row clears the typed node and the stage chosen for the previous target', async () => {
  const s = await setup(new Map());
  s.run("lyOpen('R-1')"); s.A.cmSel = 'e_shopapi'; s.run('lyTarget()');
  typeInto(s.handlers, '[data-ly-node]', 'Shop.Api/Typed');
  assert.equal(s.run('lyTarget()').node, 'Shop.Api/Typed');
  s.handlers.change({ target: { matches: x => x === '[data-ly-stage]', value: 'store' } });
  s.A.cmSel = 'e_ui';
  assert.equal(s.run('lyTarget()').node, 'ui', 'the box the person clicked, not the typed node');
  assert.equal(s.L.typed, ''); assert.equal(s.L.stage, '');
  s.A.cmSel = 'e_shopapi';
  assert.equal(s.run('lyTarget()').node, 'Shop.Api', 'the old typed node does not come back');
  typeInto(s.handlers, '[data-ly-node]', 'Shop.Api/Again');
  s.handlers.click({ target: { closest: () => ({ dataset: { a: 'ly-pick', node: 'Shop.Api/GET /x' }, disabled: false }) } });
  assert.equal(s.run('lyTarget()').node, 'Shop.Api/GET /x', 'a row clears the typed node too');
});

test('item 2 in the panel: a box whose name is shared has no target, the buttons are disabled and it says why', async () => {
  const model = Core.parse('workspace "w" { model { sys = softwareSystem "w" { api = container "Api" "" "x" { a = component "Orders" b = component "Billing" } } } }');
  const facts = { code: { types: [{ id: 't2', key: 'Billing', name: 'Billing', kind: 'class', component: 'a', container: 'Api' }] }, endpoints: [] };
  const s = await setup(new Map(), { facts, model });
  s.run("lyOpen('R-1')"); s.A.active = 'special:wizard'; s.A.wizard.item = 'R-1';
  s.L.adv = true; // the typed editor: these are its rules
  s.A.cmSel = 't2';
  assert.equal(s.run('lyTarget()').node, null);
  const html = s.run('lyPanel()');
  assert.match(html, /name is shared: select its component/);
  assert.match(html, /data-a="ly-step" disabled/);
});

test('item 7: a registry reload while the layer is clean keeps what the person is typing', async () => {
  const s = await setup(new Map());
  s.run("lyOpen('R-1')"); s.A.cmSel = 'e_shopapi'; s.run('lyTarget()');
  typeInto(s.handlers, '[data-ly-node]', 'Shop.Api/Typed');
  typeInto(s.handlers, '[data-ly-what]', 'half a sentence');
  await s.run('loadLandings()');
  assert.equal(s.L.typed, 'Shop.Api/Typed'); assert.equal(s.L.what, 'half a sentence');
  s.files.set('landings/R-1.yaml', HUMAN('R-1'));   // the registry changed: the layer is reopened from it, the typing stays
  await s.run('loadLandings()');
  assert.equal(s.L.typed, 'Shop.Api/Typed'); assert.equal(s.L.what, 'half a sentence');
  assert.equal(s.L.req, 'R-1'); assert.ok(s.L.loadedText, 'reopened from the file');
});

test('item 8: a failed write shows the error and the layer stays dirty', async () => {
  const s = await setup(new Map());
  s.run("lyOpen('R-1')"); s.run("lyEdit(r => Landing.addChange(r, 'Shop.Api', 'a'))");
  assert.equal(s.L.dirty, true);
  s.ctx.host.write = async () => { throw new Error('disk full'); };
  await s.run('lySave()');
  assert.equal(s.L.dirty, true);
  assert.ok(s.toasts.some(([m, k]) => /disk full/.test(m) && k === 'error'), JSON.stringify(s.toasts));
});

test('item 8: an edit made while the write is in flight is not marked saved', async () => {
  const s = await setup(new Map());
  s.run("lyOpen('R-1')"); s.run("lyEdit(r => Landing.addChange(r, 'Shop.Api', 'first'))");
  s.ctx.host.write = async (p, t) => { s.run("lyEdit(r => Landing.addChange(r, 'Shop.Api', 'second'))"); s.files.set(p, t); s.writes.push(p); };
  await s.run('lySave()');
  assert.equal(s.L.dirty, true, 'the second change is not on disk');
  assert.equal(s.L.draft.changes.length, 2);
  assert.equal(yaml.load(s.files.get('landings/R-1.yaml')).changes.length, 1);
  s.ctx.host.write = async (p, t) => { s.writes.push(p); s.files.set(p, t); };
  await s.run('lySave()');
  assert.equal(s.L.dirty, false); assert.equal(yaml.load(s.files.get('landings/R-1.yaml')).changes.length, 2, 'the next save succeeds against what was written');
});

test('item 8: a failed read of an existing file refuses the save', async () => {
  const s = await setup(new Map([['landings/R-1.yaml', HUMAN('R-1')]]));
  s.run("lyOpen('R-1')"); s.run("lyEdit(r => Landing.addChange(r, 'Shop.Api', 'a'))");
  s.ctx.host.read = async () => { throw new Error('EACCES'); };
  await s.run('lySave()');
  assert.equal(s.writes.length, 0, 'nothing written');
  assert.equal(s.L.dirty, true);
  assert.ok(s.toasts.some(([, k]) => k === 'error'));
});

test('item 5: a .yml landing saves to the .yml it came from', async () => {
  const s = await setup(new Map([['landings/R-2.yml', HUMAN('R-2')]]));
  s.run("lyOpen('R-2')"); assert.equal(s.L.draft.requirement, 'R-2');
  s.run("lyEdit(r => Landing.addChange(r, 'Shop.Api', 'a'))");
  await s.run('lySave()');
  assert.deepEqual(s.writes, ['landings/R-2.yml']); assert.equal(s.files.has('landings/R-2.yaml'), false);
});

test('item 5: both .yaml and .yml for one requirement are named in the panel and neither is editable', async () => {
  const s = await setup(new Map([['landings/R-3.yaml', HUMAN('R-3')], ['landings/R-3.yml', HUMAN('R-3')]]));
  assert.ok(s.A.landingErrors.some(b => /R-3\.yaml/.test(b.path) && /R-3\.yml/.test(b.path)), JSON.stringify(s.A.landingErrors));
  s.run("lyOpen('R-3')");
  assert.ok(s.L.bad); assert.equal(s.L.draft, null);
  const html = s.run('lyPanel()');
  assert.match(html, /R-3\.yaml/); assert.match(html, /R-3\.yml/); assert.doesNotMatch(html, /data-a="ly-save"/);
  await s.run('lySave()'); assert.equal(s.writes.length, 0);
});

test('item 4 in the panel: lines that are not drawn say so', async () => {
  const text = yaml.dump({ requirement: 'R-4', author: 'human', status: 'proposed', entry: { kind: 'action', node: 'Shop.Api/Nothing' }, path: [{ stage: 'api', node: 'Shop.Api' }], changes: [{ node: 'Shop.Api/Nothing', what: 'x' }] });
  const s = await setup(new Map([['landings/R-4.yaml', text]]));
  s.run("lyOpen('R-4')");
  s.run('lyPrepare')(Core.view((await world()).model, { level: 'component' }));
  const html = s.run('lyPanel()');
  assert.match(html, /data-ly-mark[^>]*>not on the map/);
});

// S2 retry 2, item 1: the landing's text is data, never a replacement pattern.
test('item 1: "$&", "$`", "$$" and "$\'" in a what come out as literal text with the markup intact', async () => {
  for (const what of ['cost $& tax', 'cost $` tax', 'price in $$', "cost $' tax"]) {
    const text = yaml.dump({ requirement: 'R-9', author: 'human', status: 'proposed', entry: null,
      path: [{ stage: 'ui', node: 'ui' }, { stage: 'api', node: 'Shop.Api' }], changes: [{ node: 'Shop.Api', what }] });
    const s = await setup(new Map([['landings/R-9.yaml', text]]));
    s.run("lyOpen('R-9')");
    s.run('lyPrepare')(Core.view((await world()).model, { level: 'component' }));
    const lay = s.run('lyCache').layer;
    const ids = [...lay.boxes.keys()];
    assert.ok(ids.length >= 2, 'the layer has boxes');
    const nodes = new Map(ids.map((id, i) => [id, { x: i * 100, y: 0, w: 80, h: 40 }]));
    const svg = '<svg>' + ids.map(id => `<g class="node" data-cm="${id}"><title>T</title><rect/></g>`).join('') + '</svg>';
    const out = s.run('lyDecorate')(svg, { nodes, groups: [] });
    assert.ok(out.includes(what), 'literal text kept: ' + what + '\n' + out);
    assert.equal((out.match(/<title>/g) || []).length, (out.match(/<\/title>/g) || []).length, 'titles balanced');
    assert.ok(out.endsWith('</svg>'));
    assert.equal((out.match(/<svg>/g) || []).length, 1);
  }
});

// S2 retry 2, item 2: only a name that is really shared says so.
test('item 2: a software system, an external system, a person or a vanished box cannot be a node, and it says that', async () => {
  const model = Core.parse('workspace "w" { model { u = person "Shopper" ext = softwareSystem "Pay" "" "External" sys = softwareSystem "w" { api = container "Api" "" "x" { a = component "Orders" } } } }');
  const facts = { code: { types: [] }, endpoints: [] };
  const s = await setup(new Map(), { facts, model });
  s.run("lyOpen('R-1')"); s.A.active = 'special:wizard'; s.A.wizard.item = 'R-1';
  s.L.adv = true; // the typed editor: these are its rules
  const ids = [...model.elements.values()].filter(e => e.kind !== 'container' && e.kind !== 'component').map(e => e.id).concat(['gone_box']);
  assert.ok(ids.length >= 3);
  for (const id of ids) {
    s.A.cmSel = id;
    const html = s.run('lyPanel()');
    assert.match(html, /this box can't be a node: select a container, component or type/, id);
    assert.doesNotMatch(html, /name is shared/, id);
    assert.match(html, /data-a="ly-step" disabled/, id);
    let inner = null;
    s.ctx.document.querySelector = q => q === '[data-ly-target]' ? { set innerHTML(v) { inner = v; }, get innerHTML() { return inner; } } : null;
    s.run('lyTypedRefresh()');
    assert.match(inner, /this box can't be a node/, id); assert.doesNotMatch(inner, /name is shared/, id);
  }
});

// ---------- retry 3: a container without components, through the real Core.view, the real layout and the real SVG ----------
const APP = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
const LAYOUT_SRC = APP.slice(APP.indexOf('function layout(m, opts = {})'), APP.indexOf("  return svg + '</svg>';\n}") + "  return svg + '</svg>';\n}".length);
const BARE_W = () => {
  const model = Core.parse('workspace "w" { model { sys = softwareSystem "w" { api = container "Api" "" "x" { o = component "Orders" } web = container "Web" "" "x" { p = component "Page" } wh = container "Warehouse" "" "Postgres" { } tiny = container "Tiny" "" "x" { } } } }');
  const facts = { code: { types: [] }, endpoints: [{ id: 'th', node: 'Tiny/GET /health', container: 'Tiny', component: null, method: 'GET', route: '/health', handler: { kind: 'inline', node: 'Tiny/GET /health#handler', file: 'a', line: 1, uses: [] } }] };
  return { model, facts };
};
async function bareDraw(scopeName) {
  const w = BARE_W();
  const s = await setup(new Map(), w);
  vm.runInContext('const chipsSvg = () => ""; const trunc = (t, n) => (String(t).length > n ? String(t).slice(0, n - 1) + "…" : String(t));\n' + LAYOUT_SRC, s.ctx);
  s.ctx.Core = Core;
  const idOf = n => [...w.model.elements.values()].find(e => e.name === n).id;
  s.A.cmLevel = 'component'; s.A.cmScope = scopeName ? idOf(scopeName) : null;
  s.run("lyOpen('R-1')");
  s.A.layer.draft = { requirement: 'R-1', author: 'human', status: 'proposed', entry: null,
    path: [{ stage: 'handler', node: 'Tiny/GET /health#handler' }, { stage: 'store', node: 'Warehouse/NewTable' }],
    changes: [{ node: 'Tiny', what: 'wire it' }, { node: 'Tiny/GET /health', what: 'answer ok' }, { node: 'Warehouse', what: 'add a table' }] };
  s.ctx.view0 = s.run('A.asbuiltFull && Core.view(A.asbuiltFull, { level: A.cmLevel, scope: A.cmScope })');
  const out = s.run('(() => { const m = lyPrepare(view0), L = layout(m, { groupEdges: true }); const svg = lyDecorate(drawModel(m, L, { attr: "cm", zoom: 1, extra: [], edgeStyle: () => ({ color: "#000", width: 1 }), nodeStyle: lyStyle(e => ({ stroke: "#000", sw: 1, dash: "", note: "" })) }), L); return { m, L, svg, layer: lyCache.layer }; })()');
  return { out, idOf, w };
}
const noteBox = (svg, id) => { const m = new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)" text-anchor="(\\w+)"[^>]*data-ly-note="${id}"[^>]*>(?:<title>[^<]*</title>)?([^<]*)</text>`).exec(svg); if (!m) return null; const w = m[4].length * 5.6; const x1 = +m[1] + (m[3] === 'end' ? 0 : m[3] === 'middle' ? w / 2 : w), x0 = x1 - w; return { x0, x1, y0: +m[2] - 10, y1: +m[2], text: m[4] }; };
const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

test('retry 3: unscoped Components: the endpoint, handler and new store table sit inside their component-less containers, noted and not overlapping', async () => {
  const { out, idOf } = await bareDraw(null);
  const { L, svg, layer } = out;
  const inside = (box, g) => box.x >= g.x && box.y >= g.y && box.x + box.w <= g.x + g.w && box.y + box.h <= g.y + g.h;
  for (const [name, cont] of [['NewTable', 'Warehouse'], ['GET /health', 'Tiny'], ['handler GET /health', 'Tiny']]) {
    const o = layer.own.find(x => x.name === name); assert.ok(o, name);
    const n = L.nodes.get(o.id), g = L.groups.find(x => x.el.id === idOf(cont));
    assert.ok(n && g && inside(n, g), `${name} lies inside the rectangle of ${cont}`);
    assert.ok(svg.includes(`data-ly-note="${o.id}"`), `${name} has its note`);
    const gn = noteBox(svg, idOf(cont)), nn = noteBox(svg, o.id);
    assert.ok(gn && nn && !hit(gn, nn), `the note of ${cont} does not overlap the note of ${name}`);
    assert.ok(!(gn.y0 < n.y + n.h && n.y < gn.y1 && gn.x0 < n.x + n.w && n.x < gn.x1), `the note of ${cont} is not on the box ${name}`);
  }
  const table = layer.own.find(x => x.name === 'NewTable');
  assert.match(svg, new RegExp(`data-cm="${table.id}"><title>NewTable\\nnot on the map`), 'not on the map stays readable on the new box');
  assert.match(noteBox(svg, table.id).text, /^new /);
  assert.ok(/data-ly-edge="1"/.test(svg), 'the edge from the handler to the new table is drawn');
});
for (const [scope, present, absent] of [['Tiny', ['GET /health', 'handler GET /health'], ['NewTable']], ['Warehouse', ['NewTable'], ['GET /health']], ['Api', [], ['NewTable', 'GET /health']]]) {
  test(`retry 3: Components scoped to ${scope}: own boxes ${present.join(', ') || 'none'}; others say not shown at this level`, async () => {
    const { out, idOf } = await bareDraw(scope);
    const { L, svg, layer } = out;
    for (const n of present) {
      const o = layer.own.find(x => x.name === n); assert.ok(o, n);
      const nd = L.nodes.get(o.id), g = L.groups.find(x => x.el.id === idOf(scope));
      assert.ok(nd && g && nd.x >= g.x && nd.y >= g.y && nd.x + nd.w <= g.x + g.w && nd.y + nd.h <= g.y + g.h, `${n} inside ${scope}`);
      assert.ok(svg.includes(`data-ly-note="${o.id}"`));
    }
    for (const n of absent) {
      assert.ok(!layer.own.some(x => x.name === n), `${n} is not drawn`);
      assert.match(layer.items.find(i => i.node.includes(n)).mark, /not shown at this level/);
    }
  });
}

// A change layer per work item, edited in the wizard: the wizard fixes the requirement a new change is for, the panel shows coverage
// both ways and holds Approve until it is whole. Outside the wizard the layer is read-only.
const inWizard = (s, id) => { s.A.active = 'special:wizard'; s.A.wizard.item = id; s.A.wizard.focus = null; };
test('item layers: open a work item in the wizard, changes for its requirements, coverage, save as landings/<item>.yaml', async () => {
  const s = await setup(new Map());
  s.A.work = [{ id: 'W-7', title: 'Discounts', requirement: ['R-1', 'R-2'] }];
  s.A.requirements = [{ id: 'R-1' }, { id: 'R-2' }];
  s.run("lyOpen('W-7')"); inWizard(s, 'W-7'); s.L.adv = true;
  assert.equal(s.L.draft.item, 'W-7');
  s.A.cmSel = 'e_shopapi'; s.run('lyTarget()');
  let html = s.run('lyPanel()');
  assert.match(html, /requirements R-1, R-2/);
  assert.match(html, /R-1 has no change on the layer/);
  assert.doesNotMatch(html, /data-ly-forreq|data-ly-chreq|data-ly-moveto/, 'no for picker, no per-change select, no move bar');
  assert.equal(s.run('lyBar()').includes('<select'), false, 'no Layer select');
  s.run("lyEdit(rec => Landing.addChange(rec, 'Shop.Api', 'filter by code', lyForReq(rec, ['R-1', 'R-2'])))");
  assert.deepEqual(s.L.draft.changes.map(c => c.requirement), ['R-1'], 'the first requirement with no change yet');
  html = s.run('lyPanel()');
  assert.match(html, /data-ly-for="0">for R-1/);
  assert.doesNotMatch(html, /R-1 has no change/);
  assert.match(html, /R-2 has no change/);
  s.A.wizard.focus = 'R-1';
  s.run("lyEdit(rec => Landing.addChange(rec, 'Shop.Api', 'one more', lyForReq(rec, ['R-1', 'R-2'])))");
  assert.deepEqual(s.L.draft.changes.map(c => c.requirement), ['R-1', 'R-1'], 'the wizard focus wins, then clears');
  assert.equal(s.A.wizard.focus, null);
  s.run("lyEdit(rec => Landing.addChange(rec, 'Shop.Api', 'export it', lyForReq(rec, ['R-1', 'R-2'])))");
  assert.deepEqual(s.L.draft.changes.map(c => c.requirement), ['R-1', 'R-1', 'R-2']);
  assert.match(s.run('lyPanel()'), /data-ly-cover="ok"/);
  await s.run('lySave()');
  assert.deepEqual(s.writes, ['landings/W-7.yaml']);
  const saved = yaml.load(s.files.get('landings/W-7.yaml'));
  assert.equal(saved.item, 'W-7'); assert.equal('requirement' in saved, false);
  assert.deepEqual(saved.changes.map(c => c.requirement), ['R-1', 'R-1', 'R-2']);
});

test('item layers: an item with no requirement places changes that name none', async () => {
  const s = await setup(new Map());
  s.A.work = [{ id: 'W-9', title: 'Bug', kind: 'bug' }];
  s.run("lyOpen('W-9')"); inWizard(s, 'W-9');
  s.run("lyEdit(rec => Landing.addChange(rec, 'Shop.Api', 'fix it', lyForReq(rec, [])))");
  assert.equal('requirement' in s.L.draft.changes[0], false);
});

test('item layers: outside the wizard the open layer is read-only and links into the wizard', async () => {
  const s = await setup(new Map([['landings/W-7.yaml', 'item: W-7\nauthor: human\nstatus: proposed\nentry: null\npath: []\nchanges:\n  - node: Shop.Api\n    what: x\n    requirement: R-1\n']]));
  s.A.work = [{ id: 'W-7', title: 'Discounts', requirement: ['R-1'] }];
  s.run("lyOpen('W-7')");
  const bar = s.run('lyBar()'), html = s.run('lyPanel()');
  assert.match(bar, /\(read only\)/); assert.match(bar, /data-a="ly-wizard"/);
  assert.equal(bar.includes('<select'), false);
  assert.doesNotMatch(html, /data-a="ly-(entry|step|change|save|approve)"|data-ly-what/, 'nothing to edit here');
  assert.match(html, /Read only here/);
  assert.match(html, /data-ly-line="change"/);
});

test('item layers: Approve waits for coverage; the migrated layer is a proposal that leaves the requirement file as it is', async () => {
  const s = await setup(new Map([['landings/R-1.yaml', 'requirement: R-1\nauthor: human\nstatus: proposed\nentry: null\npath: []\nchanges:\n  - node: Shop.Api\n    what: filter by code\n']]));
  s.A.work = [{ id: 'W-7', title: 'Discounts', requirement: ['R-1', 'R-2'] }];
  const mv = Landing.migrationPlan(s.A.landings, s.A.work).moves[0];
  assert.equal(mv.item, 'W-7');
  const r = Landing.prepareSave({ draft: mv.record, yaml, file: null });
  s.files.set(r.path, r.text); await s.run('loadLandings()');
  assert.ok(s.files.has('landings/R-1.yaml'), 'the requirement file stays');
  assert.deepEqual(Landing.migrationPlan(s.A.landings, s.A.work), { moves: [], blocked: [] }, 'offered once');
  s.run("lyOpen('W-7')"); inWizard(s, 'W-7');
  assert.deepEqual(JSON.parse(JSON.stringify(s.L.draft.changes)), [{ node: 'Shop.Api', what: 'filter by code', requirement: 'R-1' }]);
  const html = s.run('lyPanel()');
  assert.match(html, /R-2 has no change on the layer/);
  assert.match(html, /data-a="ly-approve" disabled title="Cover every requirement first/);
});

// The guided card in the panel: chips edit the same record, the checked rows become changes, the NEW hint is shown.
test('guided card: chips, ticked rows and the NEW hint edit the layer; the record stays in today\'s format', async () => {
  const s = await setup(new Map());
  s.run("lyOpen('R-1')"); s.A.active = 'special:wizard'; s.A.wizard.item = 'R-1';
  const click = (a, dataset = {}) => s.handlers.click({ target: { closest: () => ({ dataset: { a, ...dataset }, disabled: false }) } });
  let html = s.run('lyPanel()');
  assert.match(html, /1\. Where does it start\?/); assert.match(html, /data-ly-step="1" data-open="true"/); assert.doesNotMatch(html, /data-ly-node/, 'no typed node syntax by default');
  assert.match(html, /Starts|No start yet\./);
  click('ly-g-start', { node: 'Shop.Api/POST /api/v1/orders' });
  assert.deepEqual(s.L.draft.entry, { kind: 'endpoint', node: 'Shop.Api/POST /api/v1/orders' }); assert.equal(s.L.gstep, 2);
  click('ly-g-add', { node: 'Shop.Api/POST /api/v1/orders#handler' }); click('ly-g-add', { node: 'Snowflake' });
  assert.deepEqual(s.L.draft.path.map(x => x.stage), ['handler', 'store']);
  click('ly-g-move', { i: '0', dir: '1' }); assert.equal(s.L.draft.path[0].node, 'Snowflake');
  click('ly-g-del', { kind: 'path', i: '0' }); assert.equal(s.L.draft.path.length, 1);
  // tick a row, write its line; a new box carries the NEW tag and hint
  s.L.draft = Landing.setNodeChange(s.L.draft, 'Shop.Api/DiscountFilter', 'new filter');
  s.L.gstep = 3; html = s.run('lyPanel()');
  assert.match(html, /data-ly-g-new/); assert.match(html, /new box: the design review will be required/);
  s.handlers.input({ target: { matches: x => x === '[data-ly-g-what]', value: 'accept it', dataset: { node: 'Shop.Api/POST /api/v1/orders#handler' } } });
  assert.deepEqual(s.L.draft.changes.map(c => c.what), ['new filter', 'accept it']);
  s.handlers.change({ target: { matches: x => x === '[data-ly-g-chk]', checked: false, dataset: { node: 'Shop.Api/DiscountFilter' } } });
  assert.deepEqual(s.L.draft.changes.map(c => c.node), ['Shop.Api/POST /api/v1/orders#handler']);
  assert.deepEqual(Landing.validate({ ...s.L.draft }, { file: 'landings/R-1.yaml' }), []);
});
