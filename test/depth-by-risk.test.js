// R4: depth by risk, as guidance (renderer/flow.js depth/depthLine, Core.elementRisk, the edge_case marker). Never a gate input.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const crypto = require('crypto');
const Core = require('../renderer/core.js');
const Flow = require('../renderer/flow.js');
const Rec = require('../renderer/records.js');
const TS = require('../renderer/test-scenarios.js');
const { fixture, inputs, BOUND, MINTED } = require('./helpers/scenario-handover.js');

const ACC = [{ id: 'AC-1', requirement: 'R-1', cases: [{ given: 'a', then: 'b' }] }];
const SCN = { id: 'R-1-ts-01', requirement: 'R-1', title: 'Happy', given: ['a'], when: ['b'], then: ['c'] };
const EDGE = { ...SCN, id: 'R-1-ts-02', title: 'Refused', edge_case: true };
const D = o => Flow.depth({ acceptance: ACC, scenarios: [SCN], ...o });
const el = (name, risk, extra = {}) => ({ name, risk, ...extra });

// --- Core.elementRisk: the handover's own rule
const dsl = `workspace "S" { model {
  s = softwareSystem "Shop" {
    web = container "Web" { properties { "d.code" "web/**" "d.risk" "high" }
      form = component "Form"
      own = component "Own" { properties { "d.risk" "low" } }
    }
    api = container "Api" { properties { "d.code" "api/**" } }
    mail = container "Mail"
  }
} }`;
const model = Core.parse(dsl);
const byName = n => [...model.elements.values()].find(e => e.name === n);
test('elementRisk: own d.risk, else the one inherited with the code area, exactly as the handover carries it', () => {
  assert.deepEqual(Core.elementRisk(model, byName('Web')), { risk: 'high', from: 'Web', inherited: false });
  assert.deepEqual(Core.elementRisk(model, byName('Form')), { risk: 'high', from: 'Web', inherited: true });
  assert.deepEqual(Core.elementRisk(model, byName('Own')), { risk: 'low', from: 'Own', inherited: false });
  assert.equal(Core.elementRisk(model, byName('Api')), null, 'a code area with no risk');
  assert.equal(Core.elementRisk(model, byName('Mail')), null);
  const h = JSON.parse(Core.handoverPlan({ date: '2026-11-11', now: 'n', by: 'm', model: { path: 'model/w.dsl', text: dsl } }).files.find(f => /elements\.json$/.test(f.path)).text);
  const hr = n => h.elements.find(e => e.name === n).risk;
  assert.equal(hr('Form'), 'high'); assert.equal(hr('Own'), 'low');
});

// --- Flow.depth
test('depth: no risk set is null and asks for nothing', () => {
  const d = D({ elements: [el('A')] });
  assert.equal(d.risk, null); assert.equal(d.enough, null); assert.deepEqual(d.missing, []); assert.equal(d.nudge, null);
  assert.deepEqual(Flow.depthLine(d), { text: null, actions: [{ action: 'setrisk', label: 'Set the risk' }] });
  assert.equal(Flow.depth().risk, null);
});
test('depth: unknown risk values are ignored; critical counts as high', () => {
  assert.equal(D({ elements: [el('A', 'bogus'), el('B', '')] }).risk, null);
  assert.equal(D({ elements: [el('A', 'bogus'), el('B', 'low')] }).risk, 'low');
  assert.equal(D({ elements: [el('A', 'LOW')], requirement: { risk: 'critical' } }).risk, 'high');
});
test('depth: the highest of the mapped elements and the requirement own risk, and where it comes from', () => {
  const d = D({ elements: [el('A', 'low'), el('B', 'medium', { inherited: true, from: 'Shop' }), el('C', 'medium')], requirement: { risk: 'low' } });
  assert.equal(d.risk, 'medium');
  assert.deepEqual(d.sources, [{ element: 'B', via: 'Shop' }, { element: 'C' }]);
  assert.deepEqual(D({ elements: [el('A', 'low')], requirement: { risk: 'high' } }).sources, [{ requirement: true }]);
  assert.equal(D({ elements: [], requirement: { risk: 'medium' } }).risk, 'medium');
});
test('depth: low is enough with acceptance and one scenario', () => {
  const e = [el('A', 'low')];
  assert.equal(D({ elements: e }).enough, true);
  assert.equal(Flow.depth({ elements: e, acceptance: [], scenarios: [SCN] }).enough, false);
  assert.deepEqual(Flow.depth({ elements: e, acceptance: ACC, scenarios: [] }).missing.map(m => m.key), ['scenario']);
  assert.equal(Flow.depth({ elements: e, acceptance: ACC, scenarios: [] }).nudge, null, 'acceptance and scenarios have their own flow steps');
});
test('depth: medium needs an edge-case scenario; an unmarked one is the happy path', () => {
  const e = [el('Orders', 'medium')];
  const d = D({ elements: e });
  assert.equal(d.enough, false); assert.equal(d.nudge.key, 'edge');
  assert.equal(Flow.depthLine(d).text, 'Medium risk (from Orders): add an edge-case scenario');
  assert.deepEqual(Flow.depthLine(d).actions.map(a => [a.action, !!a.secondary]), [['writeedge', false], ['edgegrill', true], ['setrisk', true]], 'Write first, Grill-me second');
  assert.equal(D({ elements: e, scenarios: [{ ...SCN, title: 'Order is refused when empty' }] }).enough, false, 'never inferred from wording');
  const ok = D({ elements: e, scenarios: [SCN, EDGE] });
  assert.equal(ok.enough, true); assert.equal(Flow.depthLine(ok).text, 'Enough for medium risk (from Orders)');
  assert.equal(D({ elements: e, scenarios: [{ ...EDGE, edge_case: 'yes' }] }).enough, false, 'only a real true marks it');
});
test('depth: high needs a passing property check; failed, stale, unrunnable and never run are not enough', () => {
  const e = [el('Pay', 'high')], run = properties => D({ elements: e, scenarios: [SCN, EDGE], properties });
  assert.equal(run([]).have.property, 'absent');
  assert.equal(Flow.depthLine(run([])).text, 'High risk (from Pay): add a property check (a P test case)');
  assert.deepEqual(Flow.depthLine(run([])).actions.map(a => a.action), ['addprop', 'setrisk']);
  for (const [state, re] of [['fail', /failed/], ['stale', /out of date/], ['unrunnable', /could not run/], ['none', /has not run/]]) {
    const d = run([{ id: 'AC-9', state }]);
    assert.equal(d.enough, false, state); assert.equal(d.have.property, state); assert.match(d.nudge.text, re);
    assert.deepEqual(Flow.depthLine(d).actions[0], { action: 'runprop', label: 'Run the property check', id: 'AC-9' });
  }
  for (const bad of ['fail', 'stale', 'unrunnable']) {
    const d = run([{ id: 'AC-8', state: 'pass' }, { id: 'AC-9', state: bad }]);
    assert.equal(d.enough, false, `${bad} + pass is not enough`); assert.equal(d.have.property, bad);
    assert.equal(d.nudge.id, 'AC-9', 'the one that is not fine is named');
  }
  const pass = run([{ id: 'AC-8', state: 'pass' }, { id: 'AC-7', state: 'none' }]);
  assert.equal(pass.enough, true, 'a pass with another that has simply never run is enough'); assert.equal(pass.have.property, 'pass');
  assert.equal(run([{ id: 'x idempotent', element: 'Other', state: 'pass' }]).enough, false, 'a property of an element that is not the high-risk one does not count');
  assert.equal(run([{ id: 'Pay idempotent', element: 'Pay', state: 'pass' }]).enough, true);
});
test('depth: records still the blank template do not count', () => {
  const e = [el('A', 'medium')];
  assert.equal(Flow.depth({ elements: e, acceptance: [{ id: 'AC-1', element: 'TODO', cases: [] }], scenarios: [SCN, EDGE] }).have.acceptance, false);
  const blank = { ...EDGE, title: 'TODO' };
  assert.equal(Flow.depth({ elements: e, acceptance: ACC, scenarios: [SCN, blank] }).have.edge, false);
  assert.equal(Flow.depth({ elements: [el('A', 'low')], acceptance: ACC, scenarios: [{ ...SCN, then: ['TODO'] }] }).have.scenario, false);
});
test('depth: it is guidance, so it never moves a flow step', () => {
  const s = { elements: 1, codeMap: true, landing: 'none', scenarios: 1, ui: { tagged: ['U'], likely: [], images: false, none: false }, screen: { none: true }, acceptance: 1, items: [], quality: { concern: null, none: false, scenarios: 0 } };
  const done = r => Flow.of({ ...s, risk: r }).steps.map(x => x.done);
  const none = Flow.of(s);
  for (const r of ['medium', 'high', null]) assert.deepEqual(Flow.of({ ...s, risk: r }).steps, none.steps);
  assert.equal(none.steps.find(x => x.key === 'qualified').state, 'open');
  assert.ok(done('low').filter(Boolean).length >= done(null).filter(Boolean).length);
});

// --- the quality skip
test('the quality step is skipped with its reason only for low risk and a page that was read and states no concern', () => {
  const s = { elements: 1, codeMap: true, landing: 'none', scenarios: 1, ui: { tagged: ['U'], likely: [], images: false, none: false }, screen: { none: true }, acceptance: 1, items: [], quality: { concern: null, none: false, scenarios: 0 } };
  const q = o => Flow.of({ ...s, ...o }).steps.find(x => x.key === 'qualified');
  assert.deepEqual([q({ risk: 'low' }).state, q({ risk: 'low' }).reason, q({ risk: 'low' }).done], ['skipped', 'low risk, and the page states no quality need', true]);
  assert.equal(Flow.of({ ...s, risk: 'low' }).next.action, 'item', 'the flow moves on to the work item');
  assert.equal(q({ risk: 'low', quality: { concern: undefined, none: false, scenarios: 0 } }).state, 'open', 'the page was not read');
  assert.equal(q({ risk: 'low', quality: { concern: 'Within 2 seconds.', none: false, scenarios: 0 } }).state, 'open', 'a concern is stated');
  for (const r of [undefined, null, 'medium', 'high']) assert.equal(q({ risk: r }).state, 'open', String(r));
  assert.equal(q({ risk: 'low', quality: { concern: null, none: false, scenarios: 2 } }).state, 'done', 'written scenarios stay done');
  assert.equal(q({ risk: 'low', quality: { concern: null, none: true, scenarios: 0 } }).reason, 'recorded: no quality need', 'a recorded answer is not a skip');
});

// --- the marker
test('edge_case: optional boolean on a test scenario; absent files are written as before', () => {
  assert.deepEqual(Rec.validate('test_scenario', SCN), []);
  assert.deepEqual(Rec.validate('test_scenario', EDGE), []);
  assert.match(Rec.validate('test_scenario', { ...SCN, edge_case: 'yes' }).join(), /edge_case/);
  const b = TS.build({ id: 'R-1' }, [{ title: 'Refused', given: ['a'], when: ['b'], then: ['c'], edge_case: true }, { title: 'Normal', given: ['a'], when: ['b'], then: ['c'], edge_case: false }], { by: 'grill', dump: yaml.dump });
  assert.equal(b.files[0].rec.edge_case, true); assert.match(b.files[0].text, /^title: "Refused"\nedge_case: true\n/m);
  assert.ok(!('edge_case' in b.files[1].rec) && !/edge_case/.test(b.files[1].text), 'false is the same as unmarked: left out');
  const plain = { id: 'R-1-ts-01', requirement: 'R-1', title: 'T', given: ['a'], when: ['b'], then: ['c'], by: 'human' };
  assert.equal(TS.fileText(plain, yaml.dump), 'id: R-1-ts-01\nrequirement: "R-1"\ntitle: "T"\ngiven:\n  - "a"\nwhen:\n  - "b"\nthen:\n  - "c"\nby: human\n');
});

// --- the gate and the freeze do not know about it
test('the gate clauses are identical with and without the marker and with any depth result', () => {
  const f = fixture(), specs = [f.ordersFile, f.tagFile];
  const withMark = [BOUND, MINTED].map(s => ({ ...s, edge_case: true }));
  assert.deepEqual(TS.clauses({ specs, testScenarios: withMark }), TS.clauses({ specs, testScenarios: [BOUND, MINTED] }));
  const model2 = Core.parse('workspace { model { s = softwareSystem "S" { a = container "A" { properties { "d.code" "a/**" "d.risk" "high" } } } } }');
  const gate = (testScenarios, extra = {}) => JSON.stringify(Core.gate({ model: model2, diags: [], decisions: [], requirements: [{ id: 'R-1', elements: ['A'], ...extra }], ledger: [], acceptance: [], testScenarios }));
  const base = gate([]);
  assert.equal(gate([{ ...SCN, edge_case: true, status: 'bound' }]), gate([{ ...SCN, status: 'bound' }]));
  assert.equal(gate([], { risk: 'low' }), base, 'the requirement own risk is not a gate input');
  const lines = d => d.missing.length;
  assert.ok(lines(D({ elements: [el('A', 'high')] })) > 0, 'a depth result with missing proof exists');
  assert.equal(gate([]), base, 'and the gate is the same');
});
test('a frozen handover without the marker is byte-for-byte what it was before R4; the marker never reaches the handover files', () => {
  const p = Core.handoverPlan(inputs(fixture(), {}));
  assert.equal(p.id, '20261120-a5a67adf');
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(p.files.map(f => [f.path, f.text]))).digest('hex'), '39d93a5b27841f3e96db995e6ab2f99cba1790b16a163d15eb6b03e1fbd67ed7');
  const f = fixture(), marked = { ...f, testScenarios: f.testScenarios.map(t => ({ ...t, text: yaml.dump({ ...yaml.load(t.text), edge_case: true }, { lineWidth: -1 }) })) };
  const q = Core.handoverPlan(inputs(marked, {}));
  for (const file of q.files) assert.ok(!/edge_case/.test(file.text), `${file.path} does not carry the marker`);
  const key = x => x.files.filter(t => !/handover\.yaml$|scenarios\.json$/.test(t.path)).map(t => [t.path, t.text].map(v => v.split(x.id).join('ID')));
  assert.deepEqual(key(q), key(p), 'only the hashes of the scenario files themselves differ (so the id does)');
});
