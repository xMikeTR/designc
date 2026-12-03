// mint_quality_scenario's rules (Core.qualityScenario): refuses what the gate would refuse, and what is written passes the gate.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');

const m = Core.parse('workspace {\n  model {\n    u = person "User"\n    s = softwareSystem "Orders" {\n      api = container "Orders API" "x" "Node"\n    }\n    u -> api "uses"\n  }\n}\n');
const page = 'Orders.\n  The list must load within\n 2 seconds at month-end.';
const ctx = { model: m, pageText: page, taken: [], requirements: ['R-1'] };
const ok = { requirement: 'R-1', id: 'QAS-list-latency', attribute: 'latency', artifact: 'Orders API', stimulus: 'user opens the list', environment: 'month-end load', response: 'the list is shown',
  measure: { metric: 'p95_latency', op: '<=', value: 2, unit: 's' }, importance: 'high', difficulty: 'medium', quote: 'The list must load within 2 seconds' };
const refused = (patch, re) => { const r = Core.qualityScenario({ ...ok, ...patch }, ctx); assert.ok(r.error, JSON.stringify(patch)); assert.match(r.error, re); };

test('quality scenario: refused for an unknown artifact, a quote not in the page, bad ratings or a missing measure', () => {
  refused({ artifact: 'Nope' }, /artifact "Nope" is not an element name/);
  refused({ quote: 'It loads instantly' }, /not in the requirement page/);
  refused({ importance: 'urgent' }, /importance must be high, medium or low/);
  refused({ difficulty: 'hard' }, /difficulty must be/);
  refused({ measure: undefined }, /measure .* is required/);
  refused({ measure: { metric: 'x', op: '<=' } }, /measure.value must be a number/);
  refused({ measure: { metric: 'x', op: '~', value: 1 } }, /measure.op/);
  refused({ id: 'list-latency' }, /start with QAS-/);
  refused({ requirement: 'R-9' }, /not in the registry/);
  assert.ok(Core.qualityScenario(ok, { ...ctx, taken: ['qas-LIST-latency'] }).error.includes('already in use'));
});

test('quality scenario: the written YAML parses and passes the scenario gate rules; proposed writes measure_status', () => {
  for (const proposed of [false, true]) {
    const r = Core.qualityScenario({ ...ok, proposed, fitness: ['npm run perf'] }, ctx);
    assert.ok(!r.error, r.error);
    const s = yaml.load(r.text);
    assert.equal(s.measure_status, proposed ? 'proposed' : undefined);
    assert.deepEqual(s.measure, { metric: 'p95_latency', op: '<=', value: 2, unit: 's' });
    assert.equal(s.requirement, 'R-1');
    const g = Core.gate({ model: m, diags: [], decisions: [], requirements: [], ledger: [], scenarios: [s] });
    assert.deepEqual(g.clauses.filter(c => c.kind === 'scenario'), [], 'no scenario clause: the minted file does not block the gate');
    const rows = Core.scenarioReport({ model: m, scenarios: [s], ledger: [] });
    assert.equal(rows[0].status, 'resolved');
    assert.equal(rows[0].measureStatus, proposed ? 'proposed' : null);
    assert.equal(Core.utilityTree(rows)[0].scenarios[0].measureStatus, proposed ? 'proposed' : null, 'the utility tree row carries the marker');
  }
});
