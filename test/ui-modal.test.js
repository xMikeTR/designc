// UG012 and `provides`: a modal popup (host.mode modal) needs something in the pack that provides modal behaviour. The pack says what it
// provides (manifest or template `provides: ["modal"]`), the spec says what it needs, designc compares them. Warning only.
// The neutral fixture library (fixtures/scenario-registry) has NO dialog component, so its two modal popups warn; tests that clear the warning add a manifest in memory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const Ui = require('../renderer/ui.js');
const UM = require('../renderer/ui-modal.js');
const N = require('../renderer/ui-screen-notes.js');
const Core = require('../renderer/core.js');
const { load } = require('./helpers/ui.js');
const { fixture, inputs, sha } = require('./helpers/scenario-handover.js');

const REG = path.join(__dirname, '..', 'fixtures', 'scenario-registry');
const base = load(REG);
const TOKENS = JSON.stringify({ space: { 1: { $value: '1' } }, color: { fg: { $value: '#000' } }, density: { c: { $value: '1' } }, tone: { a: { $value: '1' } } });
const specFiles = fs.readdirSync(path.join(REG, 'ui/specs')).map(f => ({ path: `ui/specs/${f}`, text: fs.readFileSync(path.join(REG, 'ui/specs', f), 'utf8') }));
const dialog = (o = {}) => JSON.parse(JSON.stringify({ name: 'Dialog', import: '@your-org/ui', category: 'container', description: 'A modal dialog: backdrop, inert page behind, focus kept inside, Escape closes.', useWhen: ['A question that blocks the page'], avoidWhen: ['A menu'], props: {}, data: {}, states: ['ready'], status: 'bound', source: { path: 'packages/ui/src/Dialog.tsx' }, provides: ['modal'], ...o }));
const withComp = (m, pack = base.pack) => ({ ...pack, components: [...pack.components, { path: `ui/pack/components/${m.name}.json`, text: JSON.stringify(m, null, 2) + '\n' }] });
const ug12 = r => r.items.filter(x => x.code === 'UG012').map(x => x.screen);

test('schema: provides is a closed list (only modal), not empty, on a component and on a template', () => {
  const msgs = (id, doc) => Ui.validate(id, doc).map(e => `${e.at} ${e.msg}`);
  assert.deepEqual(msgs('ui-component-manifest', dialog()), []);
  assert.ok(msgs('ui-component-manifest', dialog({ provides: ['drawer'] })).length, 'unknown value');
  assert.ok(msgs('ui-component-manifest', dialog({ provides: [] })).length, 'empty list');
  const tpl = JSON.parse(base.pack.templates[0].text);
  assert.deepEqual(msgs('ui-template', { ...tpl, provides: ['modal'], layout: { import: '@/L', export: 'default' } }), []);
  assert.ok(msgs('ui-template', { ...tpl, provides: ['toast'] }).length);
});

test('pack: a template that provides modal but has no layout is a pack problem (an error clause); with a layout it is fine', () => {
  const tplFile = base.pack.templates.find(f => /confirm-dialog/.test(f.path)), t = JSON.parse(tplFile.text);
  const read = o => Ui.readPack({ components: base.pack.components, templates: [{ path: tplFile.path, text: JSON.stringify({ ...t, ...o }) }] }, Ui.tokenGroups(base.tokens)).problems;
  assert.deepEqual(read({}), []);
  assert.match(read({ provides: ['modal'] }).join('\n'), /confirm-dialog.*provides modal but has no layout/);
  assert.deepEqual(read({ provides: ['modal'], layout: { import: '@/Modal', export: 'default' } }), []);
});

test('rule: a modal popup is satisfied by a bound or planned provider, or a template with provides and layout; minted, deprecated and anchored are not', () => {
  const modal = { screen: 'p', template: 't', host: { screen: 'x', anchor: 'a', mode: 'modal' } }, t = { name: 't' };
  assert.match(UM.gap(modal, t, []).message, /^Popup p is modal and uses template t, but nothing in the pack provides modal behaviour/);
  assert.match(UM.gap(modal, t, []).fix, /provides: \["modal"\].*plan a new shared component/);
  assert.equal(UM.gap(modal, t, [dialog()]), null);
  assert.equal(UM.gap(modal, t, [dialog({ status: 'planned' })]), null, 'planned is the we-will-build-one route');
  assert.ok(UM.gap(modal, t, [dialog({ status: 'minted' })]), 'minted is not yet catalogued');
  assert.ok(UM.gap(modal, t, [dialog({ status: 'deprecated' })]));
  assert.ok(UM.gap(modal, t, [dialog({ provides: undefined })]), 'a component with no provides says nothing');
  assert.equal(UM.gap(modal, { ...t, provides: ['modal'], layout: { import: '@/L', export: 'default' } }, []), null);
  assert.ok(UM.gap(modal, { ...t, provides: ['modal'] }, []), 'a claim about a layout the template lacks does not count');
  assert.equal(UM.gap({ ...modal, host: { ...modal.host, mode: 'anchored' } }, t, []), null);
  assert.equal(UM.gap(modal, undefined, []), null, 'an unknown template is the pack check\'s to say');
});

test('screen notes: both modal popups of the fixture warn UG012, the anchored menu does not; the page shows its popups; a provider clears them', () => {
  const specs = N.parse(specFiles);
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid-delete-confirm', [], base.pack)), ['orders-grid-delete-confirm']);
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid-bulk-tag', [], base.pack)), ['orders-grid-bulk-tag']);
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid-tags-menu', [], base.pack)), []);
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid', [], base.pack)).sort(), ['orders-grid-bulk-tag', 'orders-grid-delete-confirm']);
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid', [])), [], 'no pack given: not checked, silently');
  const r = N.forScreen(specs, 'orders-grid-delete-confirm', [], base.pack), item = r.items.find(x => x.code === 'UG012');
  assert.match(N.text(item), /Popup orders-grid-delete-confirm is modal and uses template confirm-dialog, but nothing in the pack provides modal/);
  assert.match(N.html(r, s => s), /data-ug="UG012"/);
  assert.deepEqual(ug12(N.forTouched(specs, ['orders-grid-delete-confirm'], [], base.pack)), ['orders-grid-delete-confirm']);
  assert.deepEqual(ug12(N.forDraft(specs, JSON.parse(specFiles.find(f => /delete-confirm/.test(f.path)).text), [], base.pack)), ['orders-grid-delete-confirm']);
  assert.match(N.agentText(r), /UG012/);
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid', [], withComp(dialog()))), []);
});

test('the gate: UG012 is a note (CLI and gate notes), never a clause; a provider in the pack clears it', () => {
  const run = pack => Ui.clauses({ ...base, pack, specs: specFiles });
  const r = run(base.pack), notes = r.notes.filter(n => / UG012 /.test(n));
  assert.equal(notes.length, 2, notes.join('\n'));
  assert.ok(notes.every(n => /^ui\/specs\/orders-grid-(bulk-tag|delete-confirm)\.json \/host\/mode: UG012 Popup /.test(n)));
  assert.ok(!r.clauses.some(c => /UG012/.test(c.text)), 'never blocks');
  assert.deepEqual(run(withComp(dialog())).notes.filter(n => / UG012 /.test(n)), []);
});

test('the CLI check prints it in gate.notes with no clause', () => {
  const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts/designc-core.js'), 'check', REG, '--json', '--no-record'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  const g = JSON.parse(r.stdout).gate;
  assert.equal((g.notes || []).filter(n => / UG012 /.test(n)).length, 2);
  assert.ok(!g.clauses.some(c => /UG012/.test(c.text)));
});

test('planPackEdit: adding provides to an already bound component is a diff, comes back bound, re-pins, and clears UG012; an old pack without the field stays valid', () => {
  const older = dialog({ provides: undefined }); // a component pinned before the field existed: no `provides`
  const old = JSON.stringify(older, null, 2) + '\n';
  assert.deepEqual(Ui.validate('ui-component-manifest', older), [], 'an older manifest stays valid');
  const pack = withComp(older), source = { components: pack.components.map(f => ({ ...f, path: f.path.replace('ui/pack/', 'ui/') })), templates: pack.templates.map(f => ({ ...f, path: f.path.replace('ui/pack/', 'ui/') })) };
  const specs = N.parse(specFiles);
  assert.deepEqual(Ui.readPack(pack, Ui.tokenGroups(base.tokens)).problems, [], 'no new problem for a pack without the field');
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid', [], pack)).sort(), ['orders-grid-bulk-tag', 'orders-grid-delete-confirm'], 'before: it warns');
  const r = Ui.planPackEdit({ kind: 'component', doc: { ...older, provides: ['modal'], status: 'minted' }, source, pack, sourceTokens: TOKENS, projectTokens: TOKENS, registry: 'acme-ui' });
  assert.equal(r.error, undefined, r.error);
  assert.equal(r.before, old, 'the card has a before to diff');
  assert.equal(JSON.parse(r.text).status, 'bound');
  assert.deepEqual(JSON.parse(r.text).provides, ['modal']);
  assert.deepEqual(r.other, { added: [], removed: [], changed: [] }, 'nothing else differs, so one re-pin');
  const after = { ...pack, components: pack.components.map(f => (/Dialog/.test(f.path) ? { ...f, text: r.text } : f)) };
  const h = p => Ui.packHash(Ui.packFiles(p, 'ui/pack/'), Core._shared.hash16);
  assert.notEqual(h(after), h(pack), 'the pack hash changes: a re-pin');
  assert.deepEqual(ug12(N.forScreen(specs, 'orders-grid', [], after)), [], 'after: UG012 clears');
});

// ---- the handover
const popupFixture = (pack) => {
  const f = fixture(), names = ['orders-grid', 'orders-grid-delete-confirm', 'orders-grid-tags-menu', 'orders-grid-bulk-tag'];
  const specs = names.map(n => ({ path: `ui/specs/${n}.json`, text: JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(REG, 'ui/specs', `${n}.json`), 'utf8')), status: 'bound', file: `src/${n}.tsx` }, null, 2) + '\n' }));
  f.modelText = f.modelText.replace('api = container', 'ordersgrid = container "OrdersGrid" {\n        tags "UI"\n      }\n      api = container');
  f.ui = { ...f.ui, pack, specs: [...f.ui.specs, ...specs], previews: [...f.ui.previews, ...names.map(n => ({ screen: n, approved_ts: 1700, files: { 'ready-chromium-linux.png': 'a'.repeat(64) } }))] };
  return f;
};
const uiJson = plan => JSON.parse(plan.files.find(x => x.path.endsWith('/ui.json')).text);

test('handover: a modal popup carries the manifests of every bound or planned provider though no slot places them; anchored popups and pages do not; the template copy keeps provides', () => {
  const tplFile = base.pack.templates.find(f => /confirm-dialog/.test(f.path));
  const pack = { ...withComp(dialog()), templates: base.pack.templates.map(f => (f === tplFile ? { ...f, text: JSON.stringify({ ...JSON.parse(f.text), provides: ['modal'], layout: { import: '@/Modal', export: 'default' } }, null, 2) + '\n' } : f)) };
  pack.components.push({ path: 'ui/pack/components/Sheet.json', text: JSON.stringify(dialog({ name: 'Sheet', status: 'planned', source: { path: 'packages/ui/src/Sheet.tsx' } }), null, 2) + '\n' });
  pack.components.push({ path: 'ui/pack/components/Plain.json', text: JSON.stringify(dialog({ name: 'Plain', provides: undefined }), null, 2) + '\n' });
  const f = popupFixture(pack), plan = Core.handoverPlan(inputs(f)), doc = uiJson(plan), by = n => doc.screens.find(s => s.screen === n);
  const m = by('orders-grid-delete-confirm').modal;
  assert.deepEqual(m.components.map(c => c.name), ['Dialog', 'Sheet'], 'name order; Plain does not provide it');
  assert.deepEqual(m.components[0], { name: 'Dialog', path: 'ui/pack/components/Dialog.json', sha256: sha(pack.components.find(c => /Dialog/.test(c.path)).text) });
  assert.equal(m.components[1].status, 'planned');
  assert.ok(!by('orders-grid-delete-confirm').components.some(c => c.name === 'Dialog'), 'no slot places it');
  assert.ok(plan.files.some(x => x.path.endsWith('/ui/pack/components/Dialog.json')), 'the manifest is copied');
  assert.ok(!plan.files.some(x => x.path.endsWith('/ui/pack/components/Plain.json')));
  assert.equal(by('orders-grid-tags-menu').modal, undefined, 'anchored');
  assert.equal(by('orders-grid').modal, undefined);
  assert.deepEqual(JSON.parse(plan.files.find(x => x.path.endsWith('/ui/pack/templates/confirm-dialog.json')).text).provides, ['modal']);
  assert.match(plan.files.find(x => x.path.endsWith('/BUILD.md')).text, /Sheet/, 'a planned provider is in the build-first list');
  const Ajv2020 = require('ajv/dist/2020'), schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'handover-ui.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  assert.ok(validate(doc), JSON.stringify(validate.errors));
  assert.notEqual(Core.handoverPlan(inputs(popupFixture(base.pack))).id, plan.id, 'provides is inside the id');
});

test('handover: with no provider the popup has no modal entry and the freeze still works (it is a warning)', () => {
  const doc = uiJson(Core.handoverPlan(inputs(popupFixture(base.pack))));
  assert.equal(doc.screens.find(s => s.screen === 'orders-grid-delete-confirm').modal, undefined);
});

test('UI list rows show provides, and the agent texts know it', () => {
  const rows = Ui.libraryRows(withComp(dialog(), { components: [], templates: [] }), []);
  assert.deepEqual(rows[0].provides, ['modal']);
  assert.deepEqual(Ui.libraryRows(base.pack, []).every(r => Array.isArray(r.provides) && !r.provides.length), true);
  const agent = fs.readFileSync(path.join(__dirname, '..', 'renderer/agent.js'), 'utf8');
  for (const t of ['mint_ui_component', 'add_pack_component', 'mint_ui_template', 'add_pack_template']) assert.match(agent.split('\n').find(l => l.trimStart().startsWith(`${t}:`)), /provides/, t);
  for (const s of ['ui-pack', 'compose-screen']) assert.match(fs.readFileSync(path.join(__dirname, '..', 'skills', s, 'SKILL.md'), 'utf8'), /provides: \["modal"\]/, s);
});
