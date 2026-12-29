const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const Ajv = require('ajv/dist/2020');
const Core = require('../renderer/core.js');
const Inv = require('../renderer/invariants.js');

const model = { path: 'model/workspace.dsl', text: `workspace "S" { model { s = softwareSystem "Shop" {
  api = container "Api" { properties { "d.code" "src/Api/**" } }
  web = container "Web" { properties { "d.code" "src/Web/**" } }
} } views { container s "C" { include * autoLayout } } }` };
const els = [{ id: 'Shop', name: 'Shop' }, { id: 'Shop/Api', name: 'Api' }, { id: 'Shop/Web', name: 'Web' }];
const good = { id: 'INV-003', severity: 'hard', rule: 'structured-logging', why: 'Searchable logs.', fix: 'Use message templates.', scope: [] };
const plan = extra => Core.handoverPlan({ date: '2026-12-29', now: '2026-12-29T00:00:00Z', by: 't', model, ...extra });
const file = (p, name) => p.files.find(f => f.path.endsWith('/' + name));

test('parse: absent, empty and a list; a bad shape is an error with a line', () => {
  assert.deepEqual(Inv.parse(null, yaml.load), { list: [], error: null });
  assert.deepEqual(Inv.parse('', yaml.load), { list: [], error: null });
  assert.equal(Inv.parse(yaml.dump({ invariants: [good] }), yaml.load).list.length, 1);
  assert.match(Inv.parse('- a\n- b\n', yaml.load).error.msg, /mapping/);
  assert.match(Inv.parse('invariants: 3\n', yaml.load).error.msg, /must be a list/);
  assert.ok(Inv.parse('invariants: [\n', yaml.load).error.line >= 1);
});

test('validate: a good entry is clean; unknown rule, bad severity, unknown scope, duplicate id and stray keys are errors', () => {
  assert.deepEqual(Inv.validate([good], { elements: els }), []);
  assert.deepEqual(Inv.validate([{ ...good, scope: ['Shop/Api', 'Web'] }], { elements: els }), []);
  const bad = Inv.validate([{ ...good, rule: 'no-eval' }], { elements: els });
  assert.match(bad[0], /INV-003: unknown rule "no-eval"; the menu is structured-logging/);
  assert.match(Inv.validate([{ ...good, severity: 'medium' }], { elements: els })[0], /severity must be hard or soft, not "medium"/);
  assert.match(Inv.validate([{ ...good, scope: ['Shop/Nope'] }], { elements: els })[0], /scope names "Shop\/Nope", which is not an element/);
  assert.match(Inv.validate([good, good], { elements: els }).join(), /duplicate invariant id/);
  assert.match(Inv.validate([{ ...good, why: '' }, { ...good, id: 'B', fix: ' ' }], { elements: els }).join(' '), /say why.*say what to do instead/);
  assert.match(Inv.validate([{ ...good, code: 'x' }], { elements: els })[0], /code is not an invariant field/);
  assert.match(Inv.validate(['x'], { elements: els })[0], /not a mapping/);
  assert.match(Inv.validate([{ ...good, id: 'a b' }], { elements: els })[0], /plain name/);
});

test('doc: sorted by id, scope resolved to elements.json ids, null when empty', () => {
  assert.equal(Inv.doc([], { elements: els }), null);
  const d = Inv.doc([{ ...good, id: 'INV-009', scope: ['Web', 'Shop/Api'] }, good], { elements: els });
  assert.equal(d.schema, 'designc.handover.invariants/1');
  assert.deepEqual(d.invariants.map(i => i.id), ['INV-003', 'INV-009']);
  assert.deepEqual(d.invariants[1].scope, ['Shop/Api', 'Shop/Web']);
});

test('toYaml round-trips through parse, and the scope form text splits', () => {
  const list = [{ ...good, scope: ['Shop/Api'] }];
  assert.deepEqual(Inv.parse(Inv.toYaml(list, yaml.dump), yaml.load).list, list);
  assert.deepEqual(Inv.splitScope(' Shop/Api, Shop/Web ,, '), ['Shop/Api', 'Shop/Web']);
  assert.deepEqual(Inv.splitScope(''), []);
});

test('handover: invariants.json is frozen next to dependencies.json, listed, hashed and inside the id', () => {
  const none = plan({}), one = plan({ invariants: [good] }), two = plan({ invariants: [good, { ...good, id: 'INV-004', severity: 'soft' }] });
  assert.equal(file(none, 'invariants.json'), undefined);
  assert.doesNotMatch(file(none, 'handover.yaml').text, /invariants/);
  const f = file(one, 'invariants.json');
  assert.equal(JSON.parse(f.text).invariants[0].id, 'INV-003');
  assert.match(file(one, 'handover.yaml').text, /^invariants: "invariants.json"$/m);
  assert.match(file(one, 'handover.yaml').text, /path: "invariants.json", hash: [0-9a-f]+/);
  assert.match(file(one, 'BUILD.md').text, /invariants\.json.*INV-003 hard/);
  assert.notEqual(none.id, one.id);
  assert.notEqual(one.id, two.id);
  assert.equal(plan({ invariants: [good] }).id, one.id, 'deterministic');
  const order = plan({ invariants: [{ ...good, id: 'INV-004' }, good] }), order2 = plan({ invariants: [good, { ...good, id: 'INV-004' }] });
  assert.equal(order.id, order2.id);
});

test('handover: an invalid list refuses the freeze, naming each problem', () => {
  assert.throws(() => plan({ invariants: [{ ...good, rule: 'nope', scope: ['Shop/Gone'] }] }), /handover refused: invariants\.yaml is not valid.*unknown rule.*Shop\/Gone/);
});

const docs = f => JSON.parse(fs.readFileSync(path.join(__dirname, '../docs', f), 'utf8'));
test('contract: the example is what the code writes and the schema validates it; bad shapes fail', () => {
  const schema = docs('handover-invariants.schema.json'), example = docs('handover-invariants.example.json');
  const validate = new Ajv({ strict: false, allErrors: true }).compile(schema);
  assert.equal(schema.$id, 'designc.handover.invariants/1');
  assert.deepEqual(schema.properties.invariants.items.properties.rule.enum, Object.keys(Inv.RULES));
  const written = Inv.doc([example.invariants[1], example.invariants[0]], { elements: [{ id: 'S/Web', name: 'Web' }] });
  assert.deepEqual(written, example);
  assert.equal(validate(example), true);
  const bad1 = structuredClone(example); bad1.invariants[0].rule = 'free-form';
  const bad2 = structuredClone(example); delete bad2.invariants[0].fix;
  assert.equal(validate(bad1), false);
  assert.equal(validate(bad2), false);
});

test('gate: an invariant problem is a registry clause that says what is wrong', () => {
  const m = Core.parse(model.text, { path: model.path });
  const g = Core.gate({ model: m, diags: [], decisions: [], requirements: [], ledger: [], registryErrors: [{ path: 'invariants.yaml', message: 'x', text: 'invariants.yaml: INV-003: unknown rule "z"' }] });
  assert.ok(g.clauses.some(c => c.kind === 'registry' && /unknown rule "z"/.test(c.text)));
});
