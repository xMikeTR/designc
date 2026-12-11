'use strict';
// Only critical things need a decision: a warning finding is "worth a look", never a blocking clause.
const test = require('node:test');
const assert = require('node:assert');
const Core = require('../renderer/core.js');

const model = Core.parse('workspace { model { s = softwareSystem "S" { a = container "A" } } }');
const find = (code, sev, label = 'A') => ({ code, sev, loc: { label, names: [label], line: 1 }, related: [] });
const gate = (diags, extra = {}) => Core.gate({ model, diags, decisions: [], requirements: [], ledger: [], ...extra });
const TEXT = c => c.text;

test('a model with only warning findings is ready, and its warnings list them', () => {
  const g = gate([find('DC005', 'warning'), find('DC006', 'warning', 'S')]);
  assert.equal(g.ready, true);
  assert.deepEqual(g.clauses, []);
  assert.deepEqual(g.warnings.map(TEXT), ['DC005 on A is neither fixed nor accepted', 'DC006 on S is neither fixed nor accepted']);
  assert.ok(g.warnings.every(c => c.kind === 'finding' && c.finding.sev === 'warning' && Array.isArray(c.about)));
});

test('error findings still block; warnings beside them stay out of the clauses', () => {
  const g = gate([find('DC002', 'error'), find('DC005', 'warning')]);
  assert.equal(g.ready, false);
  assert.deepEqual(g.clauses.map(TEXT), ['DC002 on A is neither fixed nor accepted']);
  assert.deepEqual(g.warnings.map(TEXT), ['DC005 on A is neither fixed nor accepted']);
});

test('notes and suppressed findings are neither clauses nor warnings; an accepting decision covers a warning', () => {
  const dec = { id: 'D-1', status: 'bound', kind: 'technical', effect: 'accept', resolves: ['DC005'], binds: ['A'], relies_on: ['B-1'], checks: [] };
  const biz = { id: 'B-1', status: 'bound', kind: 'business', evidence: 'https://w.example/p', checks: [], binds: [], promoted_against: [] };
  const g = gate([find('DC001', 'note'), { ...find('DC003', 'warning'), suppressed: 'why' }, find('DC005', 'warning')], { decisions: [biz, dec], evidenceHosts: ['w.example'] });
  assert.deepEqual(g.warnings, []);
  assert.ok(!g.clauses.some(c => c.kind === 'finding'));
});

test('scopedGate passes g.warnings through, filtered by scope, once', () => {
  const g = gate([find('DC005', 'warning', 'A'), find('DC006', 'warning', 'S'), find('DC002', 'error', 'A')]);
  const sg = Core.scopedGate(g, { model, elements: ['A'], requirement: 'R-1', decisions: [] });
  assert.deepEqual(sg.warnings.map(TEXT), ['DC005 on A is neither fixed nor accepted']);
  assert.deepEqual(sg.clauses.map(TEXT), ['DC002 on A is neither fixed nor accepted']);
  assert.equal(sg.ready, false);
  const only = Core.scopedGate(gate([find('DC005', 'warning', 'A')]), { model, elements: ['A'], requirement: 'R-1', decisions: [] });
  assert.equal(only.ready, true);
  assert.equal(only.warnings.length, 1);
});

test('gateRecord: warnings are not clauses, so they are not in the verdict clauses; the ledger format is unchanged', () => {
  const diags = [find('DC005', 'warning')];
  const ev = Core.gateRecord({ modelText: 'm', diags, gate: gate(diags), source: 'test' });
  assert.deepEqual(ev.clauses, []);
  assert.equal(ev.ready, true);
  assert.deepEqual(Object.keys(ev), ['kind', 'source', 'revision', 'ready', 'verdict', 'clauses', 'findings']);
  assert.equal(ev.findings.length, 1); // the finding itself is still recorded
});
