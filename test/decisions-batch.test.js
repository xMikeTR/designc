// Record for all n: the pure helper that finds the batch and the records it builds.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Decisions = require('../renderer/decisions.js');

const f = (code, name, sev = 'warning') => ({ code, sev, msg: `${code} here`, loc: { kind: 'element', label: name, names: [name] }, related: [] });
const clause = x => ({ kind: 'finding', finding: x });
const a = f('DC005', 'A'), b = f('DC005', 'B'), c = f('DC005', 'C'), e1 = f('DC002', 'A', 'error');
const gate = { clauses: [clause(e1), clause(a)], warnings: [clause(b), clause(c), clause(f('DC009', 'A'))] };

test('batchFor: the elements sharing the code, blocking or worth-a-look', () => {
  assert.deepEqual(Decisions.batchFor(gate, clause(a)).map(x => x.label), ['A', 'B', 'C']);
  assert.deepEqual(Decisions.batchFor(gate, { finding: b }).map(x => x.label), ['A', 'B', 'C']);
});
test('batchFor: one element is no batch, and a finding already answered is left out', () => {
  assert.equal(Decisions.batchFor(gate, clause(e1)).length, 1);
  const dec = { id: 'd', status: 'minted', resolves: ['DC005'], binds: ['B'] };
  assert.deepEqual(Decisions.batchFor(gate, clause(a), { decisions: [dec] }).map(x => x.label), ['A', 'C']);
  assert.deepEqual(Decisions.batchFor(gate, null), []);
});
test('buildBatch: n ticked elements give n records, identical to single-mode output', () => {
  const taken = ['existing'];
  const recs = Decisions.buildBatch({ entries: [{ finding: a, because: 'ra' }, { finding: c, because: 'rc' }], statement: 'Allow it', taken });
  assert.equal(recs.length, 2);
  const used = [...taken];
  recs.forEach((r, i) => {
    const x = [a, c][i], single = Decisions.draft({ finding: x, statement: 'Allow it', rationale: ['ra', 'rc'][i] }, used);
    used.push(single.id);
    assert.deepEqual(r, single);
  });
  assert.deepEqual(recs.map(r => r.id), ['allow-it', 'allow-it-2']);
  assert.match(recs[0].text, /^binds: \[A\]$/m); assert.match(recs[1].text, /^binds: \[C\]$/m);
  assert.match(recs[1].text, /^resolves: \[DC005\]$/m); assert.match(recs[1].text, /^rationale: "rc"$/m);
});
test('buildBatch: a blank title still gives distinct ids, and draft is what recordDecision always wrote', () => {
  const recs = Decisions.buildBatch({ entries: [{ finding: a }, { finding: b }] });
  assert.deepEqual(recs.map(r => r.id), ['dc005-a', 'dc005-b']);
  assert.match(recs[0].text, /^statement: TODO what was decided$/m);
  assert.equal(Core.slugId('x', []), 'x');
});
