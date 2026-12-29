// D3: the screen spec shape is published (schema + a full valid example), a rejected mint lists every clause, loading/error
// states reached by a data event are accepted, and `grid` is a locator role.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Ui = require('../renderer/ui.js');
const UiGraph = require('../renderer/ui-graph.js');
const Core = require('../renderer/core.js');
const Mockup = require('../renderer/mockup.js');
const { load } = require('./helpers/ui.js');

const L = load();
const groups = Ui.tokenGroups(L.tokens);
const pack = Ui.readPack(L.pack, groups);
const EXAMPLE = path.join(__dirname, '..', 'docs', 'ui-screen-spec.example.json');
const example = () => JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
const mint = spec => Ui.mintSpec({ screen: spec.screen, spec, pack, groups });

test('example: validates against the schema and passes the spec checker with no problems', () => {
  const ex = example();
  assert.deepEqual(Ui.validate('ui-screen-spec', ex), []);
  const r = Ui.checkSpec(`ui/specs/${ex.screen}.json`, JSON.stringify(ex), { pack, groups });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.notes, [], 'a clean example: no advice either');
  assert.equal(mint(ex).error, undefined, 'and it mints');
});

test('example: shows sub-slots, props vs bind, locators, a data source, one initial state, event transitions, loading and error', () => {
  const ex = example();
  assert.ok(ex.slots['header.actions'], 'parent.subslot');
  const pls = Object.values(ex.slots).flat();
  assert.ok(pls.some(p => p.props) && pls.some(p => p.bind) && pls.some(p => p.locator));
  assert.ok(Object.values(ex.data).every(d => /^(GET|POST) \//.test(d.source)));
  assert.equal(Object.values(ex.states).filter(s => s.initial).length, 1);
  assert.ok(ex.states.loading.pending.length && ex.states.error.failed.length && ex.states.error.error);
  assert.ok(ex.transitions.some(t => t.on.event === 'data arrives') && ex.transitions.some(t => t.on.event === 'request fails'));
  const g = UiGraph.analyse(ex, {});
  assert.deepEqual(g.findings.filter(f => f.level === 'error'), []);
  assert.deepEqual(g.findings.filter(f => f.level === 'warning').map(f => `${f.code} ${f.message}`), [], 'the example draws no state-graph warning (no UG007, UG008)');
});

test('example: the generated schema bundle carries it, in step with the docs file', () => {
  assert.deepEqual(require('../renderer/ui-schemas.js')['ui-screen-spec.example.json'], example());
});

test('specSchemaView: schema, example, roles, shapes and rules for the agent', () => {
  const v = Ui.specSchemaView();
  assert.equal(v.schema.$id, 'ui-screen-spec.schema.json');
  assert.deepEqual(v.example, example());
  assert.ok(v.locatorRoles.includes('grid') && v.locatorRoles.includes('button'));
  assert.ok(v.dataShapes.includes('table'));
  assert.ok(v.rules.length >= 5);
  const tr = v.rules.find(r => r.startsWith('transitions:'));
  assert.match(tr, /goto \(\{path\}\)/, 'goto takes a path, as the schema says');
  assert.doesNotMatch(tr, /goto, click/, 'goto is not grouped with the {role, name} actions');
  assert.ok(JSON.stringify(v).length < 24000, 'fits the agent reply cap uncut');
});

test('agent tools: read_ui_spec_schema is defined, read-only for compose, and named by mint_ui_spec and edit_mockup', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
  assert.match(src, /read_ui_spec_schema: \{ d:/);
  assert.match(src, /read_ui_spec_schema: \(\) =>/);
  for (const tool of ['mint_ui_spec', 'edit_mockup']) {
    const line = src.split('\n').find(l => l.startsWith(`  ${tool}: { d:`));
    assert.match(line, /read_ui_spec_schema/, tool);
  }
  const Agents = require('../renderer/agents.js');
  assert.ok(Agents.ROLE_BASE ? Agents.ROLE_BASE.compose.allow.includes('read_ui_spec_schema') : fs.readFileSync(path.join(__dirname, '..', 'renderer', 'agents.js'), 'utf8').includes('read_ui_spec_schema'));
});

test('mint: a rejected mint lists every failing clause at once, each with its rule', () => {
  const bad = example();
  bad.status = 'bound';
  bad.component = 'claims-list';
  bad.slots.main[0].locator = { role: 'datagrid', name: 'Claims' };
  bad.slots.main[0].bind.rows = 'nope';
  bad.slots.main[0].props.bogus = 'x';
  bad.states.ready.initial = false;
  bad.transitions[0].to = 'missing';
  const r = mint(bad);
  assert.match(r.error, /fails its checks/);
  for (const re of [/status must be "minted"/, /component: schema: must match pattern/, /Rule: React component name/, /Locator role 'datagrid'/, /No data key 'nope'/, /no prop 'bogus'/, /Exactly one state is initial, found 0/, /No state 'missing'/])
    assert.match(r.error, re);
  assert.match(r.error, /read_ui_spec_schema/);
  assert.ok(r.error.split('\n').filter(l => l.startsWith('- ')).length === 7);
});

test('mint: an unknown template still reports the state clauses and the unknown components in the same refusal', () => {
  const bad = example();
  bad.template = 'no-such-template';
  bad.slots.main[0].component = 'NoSuchThing';
  bad.states.ready.initial = false;
  const r = mint(bad);
  for (const re of [/Unknown template/, /'NoSuchThing' is not in the catalogue/, /Exactly one state is initial/]) assert.match(r.error, re);
});

test('mint: a wrong screen name and a bad status are listed together with the spec clauses', () => {
  const bad = { ...example(), status: 'bound' };
  const r = Ui.mintSpec({ screen: 'other', spec: bad, pack, groups });
  assert.match(r.error, /spec\.screen is claims-list but screen is other/);
  assert.match(r.error, /status must be "minted"/);
});

test('mockup draft check: every schema clause at once, with the rule', () => {
  const bad = example();
  bad.component = 'x';
  bad.data.claims.source = 'claims';
  bad.states.ready.initial = false;
  const r = Mockup.checkDraft('claims-list', bad, Ui);
  assert.match(r.error, /3 to fix/);
  assert.match(r.error, /\/component: must match pattern/);
  assert.match(r.error, /\/data\/claims\/source: must match pattern/);
  assert.match(r.error, /Exactly one state must be initial, found 0/);
  assert.match(r.error, /Rule: /);
  assert.deepEqual(Object.keys(Mockup.checkDraft('claims-list', example(), Ui)).sort(), ['notes', 'spec', 'text']);
});

test('states: loading and error reached from the initial state by a data event are accepted', () => {
  const ex = example();
  ex.transitions = [
    { from: 'ready', to: 'loading', on: { event: 'data requested' } },
    { from: 'ready', to: 'error', on: { event: 'request fails' } },
    { from: 'loading', to: 'ready', on: { event: 'data arrives' } },
    { from: 'error', to: 'loading', on: { click: { role: 'button', name: 'Retry' } } },
    { from: 'ready', to: 'empty', on: { fill: { role: 'combobox', name: 'Insurer' } } },
    { from: 'empty', to: 'ready', on: { click: { role: 'button', name: 'Clear all' } } }
  ];
  const r = Ui.checkSpec('ui/specs/claims-list.json', JSON.stringify(ex), { pack, groups });
  assert.deepEqual(r.problems, []);
  assert.equal(mint(ex).error, undefined);
  assert.deepEqual(UiGraph.analyse(ex, {}).findings.filter(f => f.code === 'UG003'), []);
});

test('states: an unreachable loading or error state is refused with a ready-to-paste transition', () => {
  const ex = example();
  ex.transitions = ex.transitions.filter(t => t.to !== 'loading' && t.from !== 'loading');
  const r = mint(ex);
  assert.match(r.error, /State 'loading' cannot be reached from 'ready'/);
  assert.match(r.error, /\{"from":"ready","to":"loading","on":\{"event":"data requested"\}\}/);
});

test('locator role grid: accepted on a placement and on a transition, and in the acceptance role list', () => {
  assert.ok(Ui.LOCATOR_ROLES.includes('grid'));
  assert.deepEqual(Ui.LOCATOR_ROLES, Core.LOCATOR_ROLES, 'spec locators and acceptance share one list');
  const ex = example();
  assert.equal(ex.slots.main[0].locator.role, 'grid');
  ex.transitions.push({ from: 'ready', to: 'ready', on: { click: { role: 'grid', name: 'Claims' } } });
  assert.deepEqual(Ui.checkSpec('ui/specs/claims-list.json', JSON.stringify(ex), { pack, groups }).problems, []);
});

test('a role that is not an acceptance role says which to use', () => {
  const ex = example();
  ex.slots.main[0].locator.role = 'datagrid';
  const r = mint(ex);
  assert.match(r.error, /Locator role 'datagrid' is not an acceptance role\. Use one of: .*grid/);
});

test('states: suggested transitions for several unreachable states have distinct triggers and pass together with no UG008', () => {
  const ex = example();
  ex.states.a = { }; ex.states.b = { }; ex.states.c = { };
  ex.transitions = ex.transitions.filter(t => t.from !== 'ready');
  ex.transitions.push({ from: 'ready', to: 'loading', on: { event: 'data requested' } });
  const r = mint(ex);
  const sug = [...r.error.matchAll(/for example (\{.*\})/g)].map(m => JSON.parse(m[1]));
  assert.ok(sug.length >= 3);
  assert.equal(new Set(sug.map(x => x.on.event)).size, sug.length, 'every suggestion has its own trigger');
  const fixed = example(); fixed.states = ex.states; fixed.transitions = [...ex.transitions, ...sug];
  assert.deepEqual(UiGraph.analyse(fixed, {}).findings.filter(f => f.code === 'UG008'), []);
  assert.deepEqual(Ui.checkSpec('ui/specs/claims-list.json', JSON.stringify(fixed), { pack, groups }).problems.filter(p => /cannot be reached/.test(p)), []);
});

test('states: the fallback suggested trigger is checked again and never reuses an event the initial state already has', () => {
  const ex = example();
  ex.states.filtered = {};
  ex.transitions.push({ from: 'ready', to: 'ready', on: { event: 'filtered data arrives' } });
  const r = mint(ex);
  assert.match(r.error, /State 'filtered' cannot be reached from 'ready'/);
  assert.doesNotMatch(r.error, /"to":"filtered","on":\{"event":"filtered data arrives"\}/);
  assert.match(r.error, /"to":"filtered","on":\{"event":"filtered data arrives \(2\)"\}/);
});
