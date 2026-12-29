// A UI element is matched to its screen spec by the spec's `element` first, then by `component` (a container such as
// workbench-maps-ui can never be a PascalCase component name). Covers the schema, the gate, the handover and the fallback.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Ui = require('../renderer/ui.js');
const { DSL, fixture, inputs } = require('./helpers/handover-ui.js');

const KEBAB = 'workbench-maps-ui';
const modelText = DSL.replace('container "BordereauxList"', `container "${KEBAB}"`);
const head = p => yaml.load(p.files[0].text);
const withSpec = (f, over) => {
  const specObj = { ...f.specObj, ...over };
  const specFile = { path: f.specFile.path, text: JSON.stringify(specObj, null, 2) + '\n' };
  return { ...f, modelText, model: Core.parse(modelText), specObj, specFile, ui: { ...f.ui, specs: [specFile] } };
};
const plan = over => { const f = withSpec(fixture(), over); return Core.handoverPlan(inputs({ ...f, criteria: [] }, { criteria: undefined, yamlDump: undefined, acceptance: [] })); };

test('schema: element is optional, a string; component stays PascalCase', () => {
  const spec = JSON.parse(fixture().specFile.text);
  assert.deepEqual(Ui.validate('ui-screen-spec', { ...spec, element: KEBAB }), []);
  assert.ok(Ui.validate('ui-screen-spec', { ...spec, element: 3 }).length);
  assert.ok(Ui.validate('ui-screen-spec', { ...spec, component: KEBAB }).length, 'a kebab-case component is still refused');
});

test('gate: a kebab-case element is satisfied by spec.element; the missing-spec message names both ways', () => {
  const f = withSpec(fixture(), { element: KEBAB });
  const parsed = new Map([[f.specFile.path, { spec: f.specObj }]]);
  const say = (els, specObj) => {
    const out = []; const p = new Map([[f.specFile.path, { spec: specObj }]]);
    Ui.previewRules({ parsed: p, acceptance: [], ledger: [], previews: {}, specHashes: {}, uiElements: els, push: t => out.push(t) });
    return out;
  };
  assert.ok(!say([KEBAB], f.specObj).some(t => /no screen spec/.test(t)), 'matched by element');
  const miss = say([KEBAB], { ...f.specObj, element: undefined });
  assert.equal(miss.length, 1);
  assert.match(miss[0], /^no screen spec for component workbench-maps-ui\. .*"element": "workbench-maps-ui" \(or component "<Name>"/);
  void parsed;
});

test('gate: the fallback still works, a spec whose component equals the element name', () => {
  const f = fixture(), out = [];
  const p = new Map([[f.specFile.path, { spec: f.specObj }]]);
  Ui.previewRules({ parsed: p, acceptance: [], ledger: [], previews: {}, specHashes: {}, uiElements: ['BordereauxList'], push: t => out.push(t) });
  assert.ok(!out.some(t => /no screen spec/.test(t)));
});

test('handover: element-matched spec is carried, ui.json has element, and ui_unchecked clears', () => {
  const p = plan({ element: KEBAB });
  assert.ok(!('ui_unchecked' in head(p)), 'the second clause clears');
  const doc = JSON.parse(p.files.find(x => /(^|\/)ui\.json$/.test(x.path)).text);
  assert.equal(doc.screens.length, 1);
  assert.equal(doc.screens[0].element, KEBAB, 'ui.json emits element on the screen');
  const copy = p.files.find(x => x.path.endsWith(doc.screens[0].spec.path));
  assert.equal(JSON.parse(copy.text).element, KEBAB, 'the copied spec, which ui.json hashes, carries element');
  const Ajv2020 = require('ajv/dist/2020');
  const check = new Ajv2020({ strict: false, allErrors: true }).compile(JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'docs', 'handover-ui.schema.json'), 'utf8')));
  assert.ok(check(doc), JSON.stringify(check.errors));
});

test('handover: without element a kebab-case element stays unchecked; component equal to the name still matches', () => {
  assert.deepEqual(head(plan({})).ui_unchecked, [`Bordereaux app/${KEBAB}`]);
  const f = fixture(); // component BordereauxList, element named BordereauxList
  const p = Core.handoverPlan(inputs(f));
  assert.ok(!('ui_unchecked' in head(p)));
});

test('precedence: an explicit element overrides component', () => {
  assert.equal(Ui.specOf({ element: 'a-ui', component: 'Foo' }, 'Foo'), false);
  assert.equal(Ui.specOf({ element: 'a-ui', component: 'Foo' }, 'a-ui'), true);
  assert.equal(Ui.specOf({ component: 'Foo' }, 'Foo'), true);
  const f = fixture(), out = [];
  const p = new Map([[f.specFile.path, { spec: { ...f.specObj, element: 'a-ui', component: 'BordereauxList' } }]]);
  Ui.previewRules({ parsed: p, acceptance: [], ledger: [], previews: {}, specHashes: {}, uiElements: ['BordereauxList'], push: t => out.push(t) });
  assert.ok(out.some(t => /no screen spec for component BordereauxList/.test(t)), 'component no longer satisfies an element the spec overrides');
});

test('gate: a case state missing from an element-mapped spec fails the state rule', () => {
  const f = fixture();
  const spec = { ...f.specObj, element: KEBAB };
  delete spec.states.error;
  const clauses = Ui.clauses({ ...require('./helpers/ui.js').load(), specs: [{ path: f.specFile.path, text: JSON.stringify(spec) }], acceptance: [{ id: 'AC-1', component: KEBAB, states: ['error'], cases: [] }], uiElements: [], hash: require('./helpers/ui.js').load().hash }).clauses;
  assert.ok(clauses.some(c => /State 'error' is not in spec/.test(c.text)), JSON.stringify(clauses.map(c => c.text)));
});

test('full gate: an element with a slash in its name keeps its whole name, so a missing acceptance state still blocks', () => {
  const f = fixture();
  const name = 'Payments/Refunds';
  const dsl = DSL.replace('softwareSystem "Bordereaux app"', 'softwareSystem "Bank"').replace('container "BordereauxList"', `container "${name}"`);
  const model = Core.parse(dsl);
  const el = [...model.elements.values()].find(e => e.name === name);
  assert.ok(el && el.name === name, 'the resolved element name is the full path: ' + (el && el.name));
  const spec = { ...f.specObj, element: name };
  delete spec.states.error;
  const ui = { ...require('./helpers/ui.js').load(), specs: [{ path: f.specFile.path, text: JSON.stringify(spec) }] };
  const { ledger, ...rest } = ui;
  const g = Core.gate({ model, diags: [], decisions: [], requirements: [], ledger, ui: rest, acceptance: [{ id: 'AC-1', requirement: 'R-1', element: 'Bank/' + name, states: ['error'], cases: [], verified_by: ['ui'] }] });
  assert.ok(g.clauses.some(c => c.kind === 'ui' && /State 'error' is not in spec/.test(c.text) && /^acceptance\//.test(c.text)), JSON.stringify(g.clauses.map(c => [c.kind, c.text])));
});
