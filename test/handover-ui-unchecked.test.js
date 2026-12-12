// U3: handover.yaml names the in-scope UI elements that have no screen (`ui_unchecked`) and says when the registry requires UI
// (`ui_required`). Each only when it applies; a handover without them is what it always was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const { DSL, fixture, inputs } = require('./helpers/handover-ui.js');

const TWO = DSL.replace('      api = container', `      other = container "OtherPage" {
        tags "UI"
        properties { "d.code" "src/other/**" "d.risk" "low" }
      }
      api = container`);
const head = p => yaml.load(p.files[0].text);
const planOf = (o = {}, modelText = TWO) => { const f = fixture(); return Core.handoverPlan(inputs({ ...f, modelText, model: Core.parse(modelText) }, o)); };

test('no screens at all: every in-scope UI element is listed, by element id, in a stable order', () => {
  const f = fixture();
  const p = Core.handoverPlan(inputs({ ...f, modelText: TWO }, { ui: null, criteria: undefined, yamlDump: undefined }));
  assert.deepEqual(head(p).ui_unchecked, ['Bordereaux app/BordereauxList', 'Bordereaux app/OtherPage']);
  assert.ok(!('ui_required' in head(p)));
  const q = Core.handoverPlan(inputs({ ...f, modelText: TWO }, { ui: null, criteria: undefined, yamlDump: undefined }));
  assert.equal(q.files[0].text, p.files[0].text);
});

test('partly covered: only the element without a screen is listed', () => {
  const p = planOf();
  assert.deepEqual(head(p).ui_unchecked, ['Bordereaux app/OtherPage']);
});

test('all covered: no key, and the plan is byte for byte what it was', () => {
  const f = fixture();
  const p = Core.handoverPlan(inputs(f));
  assert.ok(!/ui_unchecked|ui_required/.test(p.files[0].text));
  assert.deepEqual(p.files.map(x => x.path), Core.handoverPlan(inputs(f, { uiRequired: false })).files.map(x => x.path));
  assert.equal(Core.handoverPlan(inputs(f, { uiRequired: false })).id, p.id);
});

test('no UI elements: nothing is written, with or without a ui input', () => {
  const plain = DSL.replace('tags "UI"', '');
  const f = fixture();
  const a = Core.handoverPlan(inputs({ ...f, modelText: plain, model: Core.parse(plain) }, { ui: null, criteria: undefined, yamlDump: undefined }));
  assert.ok(!/ui_unchecked|ui_required/.test(a.files[0].text));
});

test('ui_required is written when the registry requires UI, and takes part in the id like the list does', () => {
  const off = planOf(), on = planOf({ uiRequired: true });
  assert.equal(head(on).ui_required, true);
  assert.ok(!('ui_required' in head(off)));
  assert.notEqual(on.id, off.id);
  assert.equal(planOf({ uiRequired: false }).id, off.id);
  assert.ok(off.id !== planOf({}, DSL).id, 'the unchecked list is part of the id');
  const full = Core.handoverPlan(inputs(fixture(), { uiRequired: true }));
  assert.equal(head(full).ui_required, true);
  assert.ok(!('ui_unchecked' in head(full)));
});

test('only in-scope elements are listed, and a component of a UI container counts as UI', () => {
  const nested = TWO.replace('d.risk" "low" }\n      }\n      api', 'd.risk" "low" }\n        widget = component "Widget" { properties { "d.code" "src/other/w/**" } }\n      }\n      api');
  const f = fixture(), mdl = Core.parse(nested);
  const at = els => head(Core.handoverPlan(inputs({ ...f, modelText: nested, model: mdl }, { item: { id: 'W-1', requirement: ['R-1'], elements: els } }))).ui_unchecked;
  assert.deepEqual(at(['BordereauxList', 'Bordereaux API']), undefined, 'the one UI element in scope has its screen');
  assert.deepEqual(at(['BordereauxList', 'Widget']), ['Bordereaux app/OtherPage/Widget']);
});

test('a change (several units, one handover) lists over the union of the units\' scope', () => {
  const f = fixture();
  const units = [
    { id: 'W-1', kind: 'item', order: 1, requirements: ['R-1'], elements: ['BordereauxList'], in_scope: ['BordereauxList'], touches: [] },
    { id: 'W-2', kind: 'item', order: 2, requirements: ['R-1'], elements: ['OtherPage'], in_scope: ['OtherPage'], touches: [] },
  ];
  const p = Core.handoverPlan(inputs({ ...f, modelText: TWO, model: Core.parse(TWO) }, { change: 'CH-1', units }));
  assert.deepEqual(head(p).ui_unchecked, ['Bordereaux app/OtherPage']);
  const one = Core.handoverPlan(inputs({ ...f, modelText: TWO, model: Core.parse(TWO) }, { change: 'CH-1', units: [units[0]] }));
  assert.ok(!('ui_unchecked' in head(one)));
});

test('ui_skipped: a pipeline kind in JS and in the Python schema, and designc record takes it', () => {
  const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
  const Ledger = require('../renderer/ledger.js');
  const ev = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'ui-skipped.example.json'), 'utf8'));
  assert.deepEqual(Ledger.validate(ev), []);
  assert.equal(Ledger.KINDS.ui_skipped.stream, 'pipeline.jsonl');
  assert.ok(Ledger.PIPELINE_KINDS.includes('ui_skipped'));
  for (const k of ['elements', 'reason']) { const { [k]: _, ...rest } = ev; assert.ok(Ledger.validate(rest).some(e => e.includes(k)), k); }
  assert.ok(Ledger.validate({ ...ev, elements: 'x' }).some(e => /elements/.test(e)));
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'python', 'designc', 'ledger_schema.json'), 'utf8'));
  assert.ok(schema.pipeline_kinds ? schema.pipeline_kinds.includes('ui_skipped') : JSON.stringify(schema).includes('"ui_skipped"'));
  if (spawnSync('python3', ['-c', 'import yaml']).status !== 0) return;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-uiskip-'));
  try {
    const r = spawnSync('python3', ['-m', 'designc', 'record', root, '--by', 'factory'], { cwd: path.join(__dirname, '..', 'python'), input: JSON.stringify(ev) + '\n', encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const rows = fs.readFileSync(path.join(root, 'ledger', 'pipeline.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(rows.map(x => [x.kind, x.reason]), [['ui_skipped', 'no_contract']]);
    assert.equal(spawnSync('python3', ['-m', 'designc', 'record', root, '--by', 'factory'], { cwd: path.join(__dirname, '..', 'python'), input: JSON.stringify({ ...ev, elements: 'x' }) + '\n', encoding: 'utf8' }).status, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the plan used by a dry run and by the freeze is one function: same inputs, same handover.yaml', () => {
  const o = { uiRequired: true };
  assert.equal(planOf(o).files[0].text, planOf(o).files[0].text);
  assert.match(planOf(o).files[0].text, /^ui_unchecked: \["Bordereaux app\/OtherPage"\]\nui_required: true\n/m);
});

// An element inside a UI container is a UI element (Ui.isUiTagged), for the gate and the handover alike.
const NESTED = DSL.replace(/      list = container "BordereauxList" \{\n        tags "UI"\n(.*)\n      \}/, '      shell = container "Shell" {\n        tags "UI"\n        properties { "d.code" "src/shell/**" "d.risk" "low" }\n        list = component "BordereauxList" {\n$1\n        }\n      }');
const nestedPlan = (o = {}) => { const f = fixture(); return Core.handoverPlan(inputs({ ...f, modelText: NESTED, model: Core.parse(NESTED) }, o)); };

test('a child of a UI container with a bound spec is handed over, and is not listed as unchecked', () => {
  assert.notEqual(NESTED, DSL);
  const p = nestedPlan({ uiRequired: true });
  const ui = JSON.parse(p.files.find(x => x.path.endsWith('/ui.json')).text);
  assert.deepEqual(ui.screens.map(s => s.screen), ['bordereaux']);
  assert.deepEqual(head(p).ui_screens, ['bordereaux']);
  assert.deepEqual(head(p).ui_unchecked, ['Bordereaux app/Shell']);
  assert.ok(!head(p).ui_unchecked.includes('Bordereaux app/Shell/BordereauxList'));
});

test('direct-tag handovers are byte for byte what they were', () => {
  const p = Core.handoverPlan(inputs(fixture()));
  assert.ok(!/ui_unchecked/.test(p.files[0].text));
  assert.deepEqual(JSON.parse(p.files.find(x => x.path.endsWith('/ui.json')).text).screens.map(s => s.screen), ['bordereaux']);
});

test('the gate judges the spec of a child of a UI container, so the freeze never throws first (ui.required off and on)', () => {
  const { load } = require('./helpers/ui.js'), crypto = require('crypto');
  const sha = t => crypto.createHash('sha256').update(t).digest('hex');
  const b = load();
  const t = JSON.stringify({ ...JSON.parse(b.specs[0].text), status: 'minted', component: 'BordereauxList' }, null, 2);
  const u = { pack: b.pack, specs: [{ path: b.specs[0].path, text: t }], holdouts: b.holdouts, scenarios: b.scenarios, previews: {}, specHashes: { bordereaux: sha(t) }, ledger: b.ledger };
  for (const extra of [{}, { uiRequired: true }]) {
    const g = Core.gate({ model: Core.parse(NESTED), diags: [], decisions: [], requirements: [], ledger: u.ledger, tokens: null, ui: u, ...extra });
    const r = Core.scopedGate(g, { model: Core.parse(NESTED), elements: ['BordereauxList'], requirement: 'R-1', decisions: [] });
    assert.ok(r.clauses.some(c => /spec not bound/.test(c.text)), JSON.stringify(extra) + ': ' + r.clauses.map(c => c.text).join(' | '));
  }
});

test('ui_required and "already frozen": the setting never hides an earlier handover of the same design, nor strands one', () => {
  const off = planOf({ uiRequired: false }), on = planOf({ uiRequired: true });
  const frozenOff = [{ id: off.id }], frozenOn = [{ id: on.id }];
  // on, with a screen refusal waiting: freezePrepare builds the plan without the key, so a design frozen before the switch is "already frozen"
  assert.equal(Core.frozenAs(planOf({ uiRequired: false }).id, frozenOff), off.id);
  // frozen with it on, then off: the plan is a different handover (new freeze), and frozen again with it off is "already frozen"
  assert.equal(Core.frozenAs(off.id, frozenOn), null);
  assert.equal(Core.frozenAs(planOf({ uiRequired: false }).id, [...frozenOn, ...frozenOff]), off.id);
});
