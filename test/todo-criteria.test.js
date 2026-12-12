// A criterion still left as a TODO placeholder blocks the work items that carry its requirement (never the project-wide gate), by the one
// rule Flow.unfinished uses (Ui.unfinished). A frozen or done item does not show it; a new freeze always judges it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Core = require('../renderer/core.js');
const Ui = require('../renderer/ui.js');
const Flow = require('../renderer/flow.js');
const Work = require('../renderer/work.js');
const Gaps = require('../renderer/gaps.js');
const { CORE } = require('./helpers/parity.js');

const DSL = `workspace "Q" {
  model {
    s = softwareSystem "Bookings" {
      api = container "Bookings API" "" "C#"
      mail = container "Mail" "" "C#"
    }
  }
}
`;
const model = Core.parse(DSL);
const reqs = [{ id: 'R-1', elements: ['Bookings API'] }, { id: 'R-2', elements: ['Mail'] }];
const real = (o = {}) => ({ id: 'AC-1', requirement: 'R-1', verified_by: ['api'], element: 'Bookings API', cases: [{ given: 'a booking', then: 'it is saved' }], ...o });
const todo = (o = {}) => ({ id: 'AC-12', requirement: 'R-1', verified_by: ['api'], element: 'Bookings API', cases: [{ given: 'TODO', then: 'TODO' }], ...o });
const gateOf = acceptance => Core.gate({ model, diags: [], decisions: [], requirements: reqs, ledger: [], acceptance });
const item = (g, r = 'R-1', els = ['Bookings API'], extra = {}) => Core.scopedGate(g, { model, elements: els, requirement: r, decisions: [], ...extra });
const texts = r => r.clauses.map(c => c.text);
const MSG = 'AC-12 is still a TODO: write what must be true and how it is checked';

test('the rule is one: Flow.unfinished is Ui.unfinished', () => {
  for (const [k, r] of [['acceptance', todo()], ['acceptance', real()], ['scenario', { title: 'TODO' }], ['quality', { attribute: 'attribute' }]]) assert.equal(Flow.unfinished(k, r), Ui.unfinished(k, r));
});

test('TODO-only criterion: one error, scoped, and no "no acceptance criteria" as well', () => {
  const g = gateOf([todo({ id: 'AC-12' })].map(a => ({ ...a, _path: 'acceptance/R-1-ac-12.yaml' })));
  assert.deepEqual(texts(item(g)), [MSG]);
  const c = item(g).clauses[0];
  assert.equal(c.criterion, 'AC-12'); assert.equal(c.path, 'acceptance/R-1-ac-12.yaml'); assert.equal(c.requirement, 'R-1');
  assert.equal(g.ready, true, 'the project-wide gate is unchanged');
  assert.deepEqual(g.clauses, gateOf([real()]).clauses);
});

test('partly TODO criterion counts; a finished one beside it does not hide it', () => {
  assert.deepEqual(texts(item(gateOf([todo({ cases: [{ given: 'a booking', then: 'TODO fill in' }] })]))), [MSG]);
  assert.deepEqual(texts(item(gateOf([real(), todo()]))), [MSG]);
  assert.deepEqual(texts(item(gateOf([real()]))), []);
});

test('the word TODO inside prose passes', () => {
  assert.deepEqual(texts(item(gateOf([real({ cases: [{ given: 'a list with a TODO item', then: 'the TODO stays visible' }] })]))), []);
});

test('a criterion of another requirement does not block this item', () => {
  const g = gateOf([real(), todo({ requirement: 'R-2', element: 'Mail' })]);
  assert.deepEqual(texts(item(g, 'R-1')), []);
  assert.deepEqual(texts(item(g, 'R-2', ['Mail'])), [MSG]);
});

test('element TODO (a UI or an api criterion): the item is blocked by the TODO entry alone, naming the criterion', () => {
  const ui = { id: 'AC-12', requirement: 'R-1', element: 'TODO', states: ['ready'], cases: [{ state: 'ready', given: 'TODO', then: 'TODO' }] };
  for (const a of [ui, todo({ element: 'TODO' })]) {
    const g = gateOf([{ ...a, _path: 'acceptance/a.yaml' }]);
    assert.ok(g.clauses.some(c => c.criterion === 'AC-12'), 'the project-wide error about it stays');
    const r = item(g);
    assert.equal(r.ready, false);
    assert.deepEqual(r.clauses.map(c => [c.text, c.todo, c.path]), [[MSG, true, 'acceptance/a.yaml']]);
  }
});

test('a TODO criterion plus an error the item sees: one entry, the TODO one, until it is filled in', () => {
  const a = todo({ cases: [{ given: 'TODO', then: 'TODO' }, { given: 'only given' }] }); // "a case needs given and then", about Bookings API
  assert.deepEqual(texts(item(gateOf([a]))), [MSG]);
  const filled = { ...a, cases: [{ given: 'x' }] };
  assert.deepEqual(texts(item(gateOf([filled]))), ['AC-12: a case needs given and then']);
});

test('a filled-in criterion with a wrong element still shows its real error', () => {
  const g = gateOf([real({ element: 'Nowhere' })]);
  assert.ok(g.clauses.some(c => /^AC-1: element "Nowhere" is not in the model/.test(c.text)));
  assert.ok(texts(item(g)).some(t => /^AC-1: element "Nowhere"/.test(t)));
  assert.ok(!texts(item(g)).includes('AC-1 is still a TODO: write what must be true and how it is checked'));
});

test('settled: the TODO entry does not apply, so the other clauses about the criterion stay as they are', () => {
  const a = todo({ cases: [{ given: 'TODO', then: 'TODO' }, { given: 'only given' }] });
  const g = gateOf([a]);
  assert.deepEqual(texts(item(g, 'R-1', ['Bookings API'], { settled: true })), ['AC-12: a case needs given and then']);
});

test('a TODO criterion whose other error is about an element outside the item: still blocked', () => {
  const ui = { id: 'AC-12', requirement: 'R-1', element: 'Mail', states: ['ready', 'bad'], cases: [{ state: 'ready', given: 'TODO', then: 'TODO' }] };
  const g = gateOf([ui]);
  assert.ok(g.clauses.some(c => c.criterion === 'AC-12' && c.about && c.about[0] === 'Mail'), 'it has an error of its own, about Mail');
  assert.deepEqual(texts(item(g)), [MSG]);
  assert.deepEqual(texts(item(g, 'R-1', ['Mail'])), [MSG], 'the item that sees the other error gets the TODO entry only');
});

test('the whole-gate list offers Finish before Run P test for a TODO entry (source order)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer/app.js'), 'utf8');
  const line = src.split('\n').find(l => l.includes('function scopedOnlyHtml') === false && l.includes('data-runp') && l.includes('acceptance problem'));
  assert.ok(line.indexOf('c.todo && c.path') > 0 && line.indexOf('c.todo && c.path') < line.indexOf('data-runp'));
});

test('the file "Write acceptance criteria" opens, left untouched, blocks the item (ui and api)', () => {
  const yaml = require('js-yaml');
  const AS = require('../renderer/add-snippets.js');
  const uiModel = Core.parse(DSL.replace('api = container "Bookings API" "" "C#"', 'api = container "Bookings API" "" "C#" "UI"'));
  for (const [m, element, verified] of [[uiModel, '"Bookings/Bookings API"', null], [model, null, ['api']], [model, '"Bookings/Bookings API"', ['api']]]) {
    const rec = yaml.load(AS.todoAcceptance({ id: 'AC-7', requirement: 'R-1', element }));
    if (verified) rec.verified_by = verified;
    const g = Core.gate({ model: m, diags: [], decisions: [], requirements: reqs, ledger: [], acceptance: [rec] });
    const r = Core.scopedGate(g, { model: m, elements: ['Bookings API'], requirement: 'R-1', decisions: [] });
    assert.equal(r.ready, false);
    assert.equal(r.clauses.filter(c => c.criterion === 'AC-7').length, 1, 'named once: ' + JSON.stringify(r.clauses.map(c => c.text)));
  }
});

test('settled: an item already frozen or done does not show it, a new freeze judges it', () => {
  const g = gateOf([todo()]);
  assert.deepEqual(texts(item(g, 'R-1', ['Bookings API'], { settled: true })), []);
  assert.equal(item(g, 'R-1', ['Bookings API'], { settled: true }).ready, true);
  assert.deepEqual(texts(item(g, 'R-1', ['Bookings API'], { settled: false })), [MSG]);
});

test('settled does not change the existing "no acceptance criteria" clause', () => {
  const g = gateOf([]);
  assert.deepEqual(texts(item(g, 'R-1', ['Bookings API'], { settled: true })), ['R-1 has no acceptance criteria']);
});

test('test scenarios and other records are not touched', () => {
  const g = Core.gate({ model, diags: [], decisions: [], requirements: reqs, ledger: [], acceptance: [real()], testScenarios: [{ rec: { id: 'TS-1', requirement: 'R-1', title: 'TODO' }, path: 'x' }] });
  assert.ok(!g.scopedOnly.some(c => c.todo));
});

test('next step on the item opens the criterion (Finish AC-12), also beside a finished one', () => {
  const c = item(gateOf([real(), { ...todo(), _path: 'acceptance/a.yaml' }])).clauses;
  const n = Work.nextFor({ id: 'W', kind: 'feature' }, c, []);
  assert.equal(n.label, 'Finish AC-12'); assert.equal(n.path, 'acceptance/a.yaml'); assert.equal(n.action, 'open');
});

test('gaps: one row for a TODO criterion, from the unfinished row or the gate clause, never both', () => {
  const clause = { kind: 'acceptance', requirement: 'R-1', todo: true, criterion: 'AC-12', text: MSG };
  const base = { requirement: { id: 'R-1', elements: ['Bookings API'] }, scenarioRecs: [], scoped: { clauses: [clause] }, screens: [], legacy: [] };
  const rowsOf = state => Gaps.forRequirement({ ...base, state, flow: Flow.of(state) }, 'R-1').filter(r => /AC-12/.test(JSON.stringify(r)));
  const st = { req: 'R-1', elements: 1, codeMap: true, landing: 'none', scenarios: 0, items: [], quality: { concern: null, none: true, scenarios: 0 } };
  assert.equal(rowsOf({ ...st, acceptance: 0, unfinished: { acceptance: [{ id: 'AC-12', path: 'p' }] } }).length, 1, 'TODO only: the unfinished row');
  assert.equal(rowsOf({ ...st, acceptance: 1, unfinished: { acceptance: [{ id: 'AC-12', path: 'p' }] } }).length, 1, 'beside a finished one: the gate row');
});

test('headless equals the app: designc check --item says the same', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-todo-'));
  try {
    const put = (rel, t) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), t); };
    put('designc.json', '{}'); put('model/workspace.dsl', DSL);
    put('requirements/R-1.yaml', 'id: R-1\ntitle: t\nversion: 1\nelements: [Bookings API]\n');
    put('requirements/R-2.yaml', 'id: R-2\ntitle: t\nversion: 1\nelements: [Mail]\n');
    put('acceptance/R-1-ac-12.yaml', 'id: AC-12\nrequirement: R-1\nverified_by: [api]\nelement: Bookings API\ncases:\n  - given: TODO\n    then: TODO\n');
    put('work/W-api.yaml', 'id: W-api\nrequirement: R-1\nelements: [Bookings API]\ndone_when:\n  - gate: x\n');
    put('work/W-mail.yaml', 'id: W-mail\nrequirement: R-2\nelements: [Mail]\ndone_when:\n  - gate: x\n');
    const run = id => JSON.parse(spawnSync(process.execPath, [CORE, 'check', root, '--item', id, '--json', '--no-record'], { encoding: 'utf8' }).stdout);
    assert.ok(run('W-api').gate.clauses.some(c => c.text === MSG));
    assert.ok(!run('W-mail').gate.clauses.some(c => c.text === MSG));
    assert.ok(run('W-mail').gate.clauses.some(c => c.text === 'R-2 has no acceptance criteria'));
    const all = JSON.parse(spawnSync(process.execPath, [CORE, 'check', root, '--json', '--no-record'], { encoding: 'utf8' }).stdout);
    assert.ok(!all.gate.clauses.some(c => c.text === MSG), 'not in the project-wide gate');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
