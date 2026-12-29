const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');

// Slice 27: UI acceptance criteria and the gate clauses they add.
const dsl = (tags = '"UI"') => `workspace "Bookings" {
  model {
    reseller = person "Reseller"
    s = softwareSystem "Bookings" {
      ui = container "Booking UI" "" "React" ${tags}
      api = container "Bookings API" "" "C#"
    }
    reseller -> ui "Uses" "HTTPS" {
      properties {
        d.authenticated "yes"
      }
    }
    ui -> api "Calls" "HTTPS"
  }
}`;
const req = [{ id: 'R-1', elements: ['Booking UI'] }];
const cases = states => states.map(state => ({ state, given: `g ${state}`, then: `t ${state}` }));
const ac = (o = {}) => ({ id: 'AC-1', requirement: 'R-1', element: 'Bookings/Booking UI', states: ['ready', 'loading', 'empty', 'error', 'forbidden'],
  cases: cases(['ready', 'loading', 'empty', 'error', 'forbidden']), ...o });
const run = (o = {}) => Core.acceptanceClauses({ model: Core.parse(o.dsl || dsl()), acceptance: o.acceptance || [], requirements: o.requirements || req, decisions: o.decisions || [] });
const texts = r => r.map(c => c.text);

test('a UI element with no criterion is a clause naming the element', () => {
  const r = run();
  assert.equal(r.length, 1);
  assert.match(r[0].text, /R-1: Booking UI is a UI element with no acceptance criterion/);
  assert.deepEqual(r[0].about, ['Booking UI']);
  assert.equal(r[0].kind, 'acceptance');
});

test('a complete criterion clears it', () => {
  assert.deepEqual(run({ acceptance: [ac()] }), []);
});

test('a requirement with no UI element needs nothing', () => {
  assert.deepEqual(run({ dsl: dsl(''), }), []);
});

test('a missing state is named', () => {
  const r = run({ acceptance: [ac({ cases: cases(['ready', 'loading', 'error', 'forbidden']) })] });
  assert.deepEqual(texts(r), ['AC-1: no case for state empty']);
});

test('forbidden is required only behind an auth boundary, or when the criterion lists it', () => {
  const four = ['ready', 'loading', 'empty', 'error'];
  // The reseller reaches the UI with d.authenticated yes: forbidden is required even if states omits it.
  assert.deepEqual(texts(run({ acceptance: [ac({ states: four, cases: cases(four) })] })), ['AC-1: no case for state forbidden']);
  // No auth boundary: four states are enough...
  const open = dsl().replace('d.authenticated "yes"', 'd.interaction "sync"');
  assert.deepEqual(run({ dsl: open, acceptance: [ac({ states: four, cases: cases(four) })] }), []);
  // ...unless the criterion itself lists forbidden.
  assert.deepEqual(texts(run({ dsl: open, acceptance: [ac({ states: [...four, 'forbidden'], cases: cases(four) })] })), ['AC-1: no case for state forbidden']);
});

test('malformed criteria say what to fix', () => {
  assert.ok(texts(run({ acceptance: [ac({ requirement: 'R-9' })] })).some(t => /requirement R-9 is not in the registry/.test(t)));
  assert.ok(texts(run({ acceptance: [ac({ element: 'Nope' })] })).some(t => /element "Nope" is not in the model/.test(t)));
  assert.ok(texts(run({ acceptance: [ac({ states: ['ready', 'sleepy'] })] })).some(t => /unknown state "sleepy"/.test(t)));
  assert.ok(texts(run({ acceptance: [ac({ cases: [{ state: 'ready', given: 'g' }, ...cases(['loading', 'empty', 'error', 'forbidden'])] })] })).some(t => /case for ready needs given and then/.test(t)));
  assert.ok(texts(run({ acceptance: [ac({ decision: 'D-9' })] })).some(t => /decision D-9 is not in the registry/.test(t)));
  assert.ok(texts(run({ acceptance: [{ id: 'AC-2' }] })).some(t => /AC-2: needs requirement, element, states and cases/.test(t)));
});

test('the gate carries the clauses, and a scoped gate keeps them for in-scope elements only', () => {
  const model = Core.parse(dsl());
  const g = Core.gate({ model, diags: [], decisions: [], requirements: req, ledger: [], acceptance: [] });
  assert.ok(g.clauses.some(c => c.kind === 'acceptance'));
  const inScope = Core.scopedGate(g, { model, elements: ['Booking UI'], requirement: 'R-1', decisions: [] });
  assert.ok(inScope.clauses.some(c => c.kind === 'acceptance'));
  const other = Core.scopedGate(g, { model, elements: ['Bookings API'], requirement: 'R-2', decisions: [] });
  assert.ok(!other.clauses.some(c => c.kind === 'acceptance'));
});

test('locators: every name a case uses is declared, with a role from the closed list', () => {
  const model = Core.parse('workspace "Q" {\n  model {\n    s = softwareSystem "Bookings" {\n      ui = container "Booking UI" {\n        tags "UI"\n      }\n    }\n  }\n}\n');
  const cases = ['ready', 'loading', 'empty', 'error'].map(state => ({ state, given: 'a', then: 'b' }));
  const run = (locators, uses) => Core.acceptanceClauses({ model, requirements: [{ id: 'R-1', elements: ['Booking UI'] }], decisions: [],
    acceptance: [{ id: 'AC-1', requirement: 'R-1', element: 'Bookings/Booking UI', states: ['ready'], locators, cases: cases.map((c, i) => i ? c : { ...c, uses }) }] }).map(c => c.text);
  assert.deepEqual(run({ save: { role: 'button', name: 'Save' } }, ['save']), []);
  assert.deepEqual(run({}, ['save']), ['AC-1: case for ready uses locator "save" that is not declared']);
  assert.match(run({ x: { role: 'widget', name: 'X' } }, [])[0], /locator "x" has role "widget"/);
  assert.match(run({ x: { role: 'link' } }, [])[0], /locator "x" needs a role and an accessible name/);
});

test('holdout must be a boolean', () => {
  const four = ['ready', 'loading', 'empty', 'error', 'forbidden'];
  const withCases = h => cases(four).map(c => c.state === 'ready' ? c : { ...c, holdout: h });
  assert.deepEqual(texts(run({ acceptance: [ac({ cases: [...cases(four), { state: 'ready', given: 'g', then: 't', holdout: true }] })] })), []);
  assert.deepEqual(texts(run({ acceptance: [ac({ cases: [...cases(four), { state: 'ready', given: 'g', then: 't', holdout: 'yes' }] })] })), ['AC-1: case for ready: holdout must be true or false']);
  assert.equal(texts(run({ acceptance: [ac({ cases: withCases('true') })] })).length, 4);
});

test('a holdout case cannot be the only case for its state', () => {
  const four = ['ready', 'loading', 'empty', 'error', 'forbidden'];
  const cs = cases(four).map(c => c.state === 'empty' ? { ...c, holdout: true } : c);
  assert.deepEqual(texts(run({ acceptance: [ac({ cases: cs })] })), ['AC-1: the only case for state empty is holdout; add a visible case']);
  assert.deepEqual(texts(run({ acceptance: [ac({ cases: [...cs, { state: 'empty', given: 'g2', then: 't2' }] })] })), []);
});

// ---- BF1: acceptance criteria for every requirement (verified_by, optional element, terms) ----
test('backward compatible: files with an element and no verified_by give exactly the clauses they gave before', () => {
  const four = ['ready', 'loading', 'empty', 'error'];
  const a = (o = {}) => ac({ states: four, cases: cases(four), ...o });
  const acceptance = [a(), a({ id: 'AC-2', requirement: 'R-9', decision: 'D-9', states: ['ready', 'sleepy'], cases: [{ state: 'ready', given: 'g' }, { state: 'nap', given: 'a', then: 'b' }],
    locators: { x: { role: 'widget', name: 'X' }, y: { role: 'link' } }, ux: { keyboard: 'x', focus_order: ['q'], breakpoints: [5] } }),
  { id: 'AC-3' }, a({ id: 'AC-4', element: 'Nope' }),
  a({ id: 'AC-5', locators: [1], cases: [...cases(four).slice(0, 3), { state: 'error', given: 'g', then: 't', holdout: 'yes', uses: ['z'] }, { state: 'ready', given: 'g', then: 't', holdout: true }] }), null,
  a({ id: 'AC-6', requirement: 'R-2', element: 'Bookings API', states: ['forbidden'], cases: cases(['empty', 'ready']) })];
  const requirements = [{ id: 'R-1', elements: ['Booking UI'] }, { id: 'R-2', elements: ['Booking UI'] }];
  const golden = [
  "AC-1: no case for state forbidden",
  "AC-2: requirement R-9 is not in the registry",
  "AC-2: decision D-9 is not in the registry",
  "AC-2: unknown state \"sleepy\" (use ready, loading, empty, error, forbidden)",
  "AC-2: case for ready needs given and then",
  "AC-2: a case names an unknown state \"nap\"",
  "AC-2: locator \"x\" has role \"widget\" (use alert, button, cell, checkbox, combobox, dialog, form, grid, heading, img, label, link, list, listitem, main, navigation, option, radio, region, row, searchbox, status, switch, tab, table, tabpanel, textbox)",
  "AC-2: locator \"y\" needs a role and an accessible name",
  "AC-2: ux keyboard must be true or false",
  "AC-2: ux focus_order names locator \"q\" that is not declared",
  "AC-2: ux breakpoints must be whole pixel widths between 200 and 4000",
  "AC-2: no case for state loading",
  "AC-2: no case for state empty",
  "AC-2: no case for state error",
  "AC-2: no case for state forbidden",
  "AC-3: needs requirement, element, states and cases",
  "AC-4: element \"Nope\" is not in the model",
  "AC-5: locators must map a name to a role and an accessible name",
  "AC-5: case for error uses locator \"z\" that is not declared",
  "AC-5: no case for state forbidden",
  "AC-5: case for error: holdout must be true or false",
  "an acceptance criterion: needs requirement, element, states and cases",
  "AC-6: no case for state loading",
  "AC-6: no case for state error",
  "AC-6: no case for state forbidden",
  "R-2: Booking UI is a UI element with no acceptance criterion"
  ];
  assert.deepEqual(texts(run({ acceptance, requirements })), golden);
  // naming the default changes nothing
  assert.deepEqual(texts(run({ acceptance: acceptance.map(x => x && x.id !== 'AC-3' ? { ...x, verified_by: ['ui'] } : x), requirements })).filter(t => !/^AC-3/.test(t)), golden.filter(t => !/^AC-3/.test(t)));
});

const apiAc = (o = {}) => ({ id: 'AC-api', requirement: 'R-1', verified_by: ['api'], cases: [{ given: 'a booking', then: 'it is confirmed' }], ...o });
test('a non-UI criterion needs no element, states or locators; a case needs given and then', () => {
  assert.deepEqual(texts(run({ acceptance: [apiAc(), ac()] })), []);
  assert.deepEqual(texts(run({ acceptance: [apiAc({ cases: [{ given: 'g' }] })] })).filter(t => /AC-api/.test(t)), ['AC-api: a case needs given and then']);
  assert.ok(texts(run({ acceptance: [apiAc({ cases: [] })] })).some(t => /AC-api: needs requirement and cases|needs at least one case/.test(t)));
  assert.ok(texts(run({ acceptance: [apiAc({ element: 'Nope' })] })).some(t => /element "Nope" is not in the model/.test(t)));
  assert.deepEqual(texts(run({ acceptance: [apiAc({ element: 'Bookings/Bookings API' })] })).filter(t => /AC-api/.test(t)), []);
});
test('a UI element still needs a UI criterion; an api criterion does not satisfy it', () => {
  assert.ok(texts(run({ acceptance: [apiAc({ element: 'Bookings/Booking UI' })] })).some(t => /UI element with no acceptance criterion/.test(t)));
});
test('bad verified_by values get a clause', () => {
  for (const v of [['db'], [], 'ui', ['ui', 'x']]) assert.ok(texts(run({ acceptance: [apiAc({ verified_by: v })] })).some(t => /AC-api: verified_by must list at least one of ui, api, event, p/.test(t)), JSON.stringify(v));
  for (const v of [['api'], ['event'], ['p'], ['api', 'event']]) assert.deepEqual(texts(run({ acceptance: [apiAc({ verified_by: v })] })).filter(t => /AC-api/.test(t)), []);
});
test('terms must be a list of names', () => {
  assert.ok(texts(run({ acceptance: [apiAc({ terms: 'LossSet' })] })).some(t => /AC-api: terms must be a list of names/.test(t)));
  assert.deepEqual(texts(run({ acceptance: [apiAc({ terms: ['LossSet'] })] })).filter(t => /AC-api/.test(t)), []);
});
test('non-UI clauses carry their requirement, so a scoped gate keeps them only for that requirement', () => {
  const model = Core.parse(dsl());
  const bad = apiAc({ cases: [{ given: 'g' }] });
  const g = Core.gate({ model, diags: [], decisions: [], requirements: [{ id: 'R-1', elements: [] }, { id: 'R-2', elements: [] }], ledger: [], acceptance: [bad, apiAc({ id: 'AC-ok', requirement: 'R-2' })] });
  assert.ok(Core.scopedGate(g, { model, elements: [], requirement: 'R-1', decisions: [] }).clauses.some(c => /AC-api/.test(c.text)));
  assert.ok(!Core.scopedGate(g, { model, elements: [], requirement: 'R-2', decisions: [] }).clauses.some(c => /AC-api/.test(c.text)));
});

test('a requirement with no criteria blocks its work item, never the project-wide gate', () => {
  const model = Core.parse(dsl('')), requirements = [{ id: 'R-1', elements: ['Bookings API'] }, { id: 'R-2', elements: ['Bookings API'] }];
  const g = Core.gate({ model, diags: [], decisions: [], requirements, ledger: [], acceptance: [apiAc({ requirement: 'R-2' })] });
  assert.equal(g.ready, true);
  assert.deepEqual(g.clauses, []);
  assert.deepEqual(g.scopedOnly, [{ kind: 'acceptance', requirement: 'R-1', text: 'R-1 has no acceptance criteria' }]);
  const blocked = Core.scopedGate(g, { model, elements: ['Bookings API'], requirement: 'R-1', decisions: [] });
  assert.equal(blocked.ready, false);
  assert.deepEqual(blocked.clauses.map(c => c.text), ['R-1 has no acceptance criteria']);
  assert.equal(Core.scopedGate(g, { model, elements: ['Bookings API'], requirement: 'R-2', decisions: [] }).ready, true);
  assert.equal(Core.scopedGate(g, { model, elements: ['Bookings API'], requirement: ['R-2', 'R-1'], decisions: [] }).ready, false);
  // the verdict of the project-wide gate does not depend on it
  const none = Core.gate({ model, diags: [], decisions: [], requirements: [], ledger: [], acceptance: [] });
  assert.deepEqual(none.scopedOnly, []);
  assert.deepEqual(none.notes, []);
  assert.equal(Core.verdictHash({ ready: g.ready, clauses: g.clauses, findings: [] }), Core.verdictHash({ ready: none.ready, clauses: none.clauses, findings: [] }));
});

test('terms that no pinned pack defines are notes, never clauses', () => {
  const PACK = 'id: fares\nversion: 1\naggregates:\n  LossSet:\n    id: string\nvalues:\n  Loss:\n    amount: number\nevents:\n  LossSetTotalCalculated: {}\n';
  const model = Core.parse(dsl('')), requirements = [{ id: 'R-1', elements: ['Bookings API'] }];
  const g = Core.gate({ model, diags: [], decisions: [], requirements, ledger: [], domains: { listed: ['fares'], packs: [{ key: 'fares', path: 'domain/fares.yaml', text: PACK }] },
    acceptance: [apiAc({ terms: ['LossSet', 'Loss', 'fares/LossSetTotalCalculated', 'Gizmo'] })] });
  assert.ok(!g.clauses.some(c => /AC-api/.test(c.text)));
  assert.deepEqual(g.notes.filter(n => /AC-api/.test(n)), ['AC-api: term "Gizmo" is not in the pinned domain packs']);
  const without = Core.gate({ model, diags: [], decisions: [], requirements, ledger: [], acceptance: [apiAc({ terms: ['Gizmo'] })] });
  assert.deepEqual(without.notes, []);
});
