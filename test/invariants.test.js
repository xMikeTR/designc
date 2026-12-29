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

// ---- Codex review fixes (IC3) ----
test('scope: an exact hierarchical id works; a bare name only when exactly one element carries it', () => {
  const two = [{ id: 'Shop', name: 'Shop' }, { id: 'Shop/Api', name: 'Api' }, { id: 'Shop/Web', name: 'Web' }, { id: 'Billing/Api', name: 'Api' }, { id: 'Billing', name: 'Billing' }];
  assert.deepEqual(Inv.validate([{ ...good, scope: ['Shop/Api', 'Billing/Api', 'Web'] }], { elements: two }), []);
  assert.match(Inv.validate([{ ...good, scope: ['Api'] }], { elements: two })[0], /"Api", which more than one element carries; write the System\/Container path/);
  assert.deepEqual(Inv.doc([{ ...good, scope: ['Web', 'Billing/Api'] }], { elements: two }).invariants[0].scope, ['Billing/Api', 'Shop/Web']);
});

test('rule: a non-string rule is a validation error, never a thrown error', () => {
  for (const rule of [{}, [], 3, null]) assert.match(Inv.validate([{ ...good, rule }], { elements: els })[0], /rule must be a string/);
  assert.match(Inv.validate([{ ...good, rule: [] }], { elements: els })[0], /got an array/);
});

test('parse: blank or comment-only stays optional; a document with no invariants list is an error', () => {
  assert.deepEqual(Inv.parse('  \n', yaml.load), { list: [], error: null });
  assert.deepEqual(Inv.parse('# nothing yet\n', yaml.load), { list: [], error: null });
  assert.deepEqual(Inv.parse('invariants: []\n', yaml.load), { list: [], error: null });
  assert.match(Inv.parse('invariant:\n  - id: x\n', yaml.load).error.msg, /expected an invariants: list/);
  assert.match(Inv.parse('invariants:\n', yaml.load).error.msg, /expected an invariants: list/);
});

test('gate inputs: invariants.yaml is a gate input and a dirty one is seen', () => {
  assert.ok(Core.GATE_INPUTS.includes('invariants.yaml'));
  assert.deepEqual(Core.dirtyInputs([{ path: 'invariants.yaml' }, { path: 'notes.md' }], {}), ['invariants.yaml']);
});

test('headless: the gate reads invariants.yaml with the same validator as the desktop', () => {
  const GateInputs = require('../renderer/gate-inputs.js');
  const run = inv => {
    const files = { 'model/workspace.dsl': model.text }; if (inv != null) files['invariants.yaml'] = inv;
    return GateInputs.run(GateInputs.assemble({ cfg: {}, files, yamlLoad: yaml.load })).gate.clauses.filter(c => c.kind === 'registry').map(c => c.text);
  };
  assert.deepEqual(run(null), []);
  assert.deepEqual(run(yaml.dump({ invariants: [{ ...good, scope: ['Shop/Api'] }] })), []);
  assert.match(run(yaml.dump({ invariants: [{ ...good, scope: ['Shop/Nope'] }] })).join(), /invariants\.yaml: INV-003: scope names "Shop\/Nope"/);
  assert.match(run('invariant: []\n').join(), /invariants\.yaml/);
  assert.match(run('invariants: [\n').join(), /invariants\.yaml/);
});

test('earlier questions: an invariants.json change counts as a changed design', () => {
  const EQ = require('../renderer/earlier-questions.js');
  const y = h => `id: H\nrevision: r-1\nfiles:\n  - { path: "model/workspace.dsl", hash: aa }\n  - { path: "invariants.json", hash: ${h} }\n`;
  assert.equal(EQ.judge({ yaml: y('11') }, { yaml: y('22') }), 'changed');
  assert.equal(EQ.judge({ yaml: y('11') }, { yaml: y('11') }), 'same');
});

test('sidebar: an unreadable invariants.yaml (parse error or a blank `-` row) refuses writes and shows the repair message', async () => {
  const vm = require('node:vm');
  const calls = { write: 0, toast: [] };
  const ctx = {
    Invariants: Inv, jsyaml: yaml, esc: s => String(s), section: (id, title, body, acts) => `${title}|${body}|${acts || ''}`,
    host: { write: async () => { calls.write++; } }, toast: (m) => calls.toast.push(m), askForm: async () => ({}), askChoice: async () => true,
    A: { invariants: [], invariantsError: null, invariantProblems: [], model: { elements: new Map(), label: x => x } },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/invariantsview.js'), 'utf8') + '\nthis.api = { invariantsSection, editInvariant, deleteInvariant };', ctx);
  assert.match(ctx.api.invariantsSection(), /Invariants \(0\).*newinv/);
  for (const bad of [{ invariantsError: { line: 1, msg: 'x' }, invariants: [] }, { invariantsError: null, invariants: [null, { ...good }] }]) {
    Object.assign(ctx.A, bad);
    const html = ctx.api.invariantsSection();
    assert.match(html, /cannot be read as a list of invariants/);
    assert.doesNotMatch(html, /newinv|data-invedit/);
    await ctx.api.editInvariant(null); await ctx.api.editInvariant('INV-003'); await ctx.api.deleteInvariant('INV-003');
  }
  assert.equal(calls.write, 0);
  assert.equal(calls.toast.length, 6);
});

test('headless: a cyclic YAML alias in rule or severity is reported by type, and a symlinked invariants.yaml outside the registry is a registry error, not read', () => {
  const os = require('node:os'), H = require('../headless/index.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-'));
  try {
    const reg = path.join(tmp, 'reg'); fs.mkdirSync(path.join(reg, 'model'), { recursive: true });
    fs.writeFileSync(path.join(reg, 'model/workspace.dsl'), model.text);
    const registry = () => H.check(reg).state.gate.clauses.filter(c => c.kind === 'registry').map(c => c.text).join('\n');
    fs.writeFileSync(path.join(reg, 'invariants.yaml'), 'invariants:\n  - id: INV-1\n    severity: &s [*s]\n    rule: &r [*r]\n    why: w\n    fix: f\n');
    const text = registry();
    assert.match(text, /rule must be a string, got an array/);
    assert.match(text, /severity must be hard or soft, got an array/);
    // a symlink leaving the registry is not read (its content is never judged) but is refused, never treated as "no invariants"
    const outside = path.join(tmp, 'outside.yaml'); fs.writeFileSync(outside, 'nonsense: 1\n');
    fs.rmSync(path.join(reg, 'invariants.yaml')); fs.symlinkSync(outside, path.join(reg, 'invariants.yaml'));
    assert.match(registry(), /invariants\.yaml.*could not be read \(Path is outside the open folder\)/);
    assert.doesNotMatch(registry(), /expected an invariants/);
    // a missing file is still optional
    fs.rmSync(path.join(reg, 'invariants.yaml'));
    assert.equal(registry(), '');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('parse: an unreadable file is an error, a missing one is none', () => {
  assert.match(Inv.parse({ unreadable: 'EACCES' }, () => null).error.msg, /could not be read \(EACCES\)/);
  assert.deepEqual(Inv.parse(null, () => null), { list: [], error: null });
});
