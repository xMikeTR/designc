// D5: model gaps. gaps/<id>.yaml records intent the grammar cannot say; they never reach the gate, the handover
// carries the open ones on their element, and the record_model_gap card writes the YAML only on approval.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
const LINES = SRC.split('\n');
const MODEL = `workspace { model { s = softwareSystem "S" { a = container "A" { properties { "d.why" "kept" } } b = container "B" } } }`;
const GAPS = [
  { id: 'g1', element: 'A', intent: 'A booking rolls back in the UI when the call fails', missing: 'no property for optimistic UI rollback', status: 'open' },
  { id: 'g2', element: 'B', intent: 'old one', missing: 'x', status: 'modelled' },
];

function handler(requirements = []) {
  const a = LINES.findIndex(l => l.startsWith('  record_model_gap: async a => {'));
  const b = LINES.findIndex((l, i) => i > a && l === '  },');
  assert.ok(a >= 0 && b > a, 'agent.js has the record_model_gap handler');
  const writes = {};
  const stubs = {
    Core, A: { gaps: [], requirements, tree: [] }, esc: s => String(s), AG: { approved: new Map() },
    host: { write: async (p, t) => { writes[p] = t; }, tree: async () => [] },
    loadRegistry: async () => {}, recompile: () => {}, renderAll: () => {}, yamlStr: s => JSON.stringify(String(s)),
  };
  return { fn: new Function(...Object.keys(stubs), `return {${LINES.slice(a, b + 1).join('\n')}}.record_model_gap;`)(...Object.values(stubs)), writes };
}

test('record_model_gap: writes nothing until approved, then gaps/<id>.yaml with status open', async () => {
  const { fn, writes } = handler();
  const card = await fn({ element: 'A', intent: 'A booking rolls back in the UI when the call fails', missing: 'no property for optimistic UI rollback' });
  assert.deepEqual(writes, {});
  await card.apply();
  const [file, text] = Object.entries(writes)[0];
  assert.match(file, /^gaps\/[\w-]+\.yaml$/);
  const d = yaml.load(text);
  assert.equal(d.status, 'open');
  assert.equal(d.element, 'A');
  assert.equal(d.missing, 'no property for optimistic UI rollback');
  assert.equal(d.id, file.slice(5, -5));
});

test('record_model_gap: refuses a record without element, intent or missing, and an unknown requirement', async () => {
  const { fn } = handler([{ id: 'R1' }]);
  assert.ok((await fn({ element: 'A', intent: 'x' })).error);
  assert.ok((await fn({ element: 'A', intent: 'x', missing: 'y', requirement: 'NOPE' })).error);
  assert.ok(!(await fn({ element: 'A', intent: 'x', missing: 'y', requirement: 'R1' })).error);
});

test('handover: an element carries its open gaps only, next to why', () => {
  const out = Core.handoverElements(MODEL, [], null, null, GAPS);
  const A = out.elements.find(e => e.name === 'A'), B = out.elements.find(e => e.name === 'B');
  assert.deepEqual(A.gaps, [{ intent: GAPS[0].intent, missing: GAPS[0].missing }]);
  assert.equal(A.why, 'kept');
  assert.equal(B.gaps, undefined, 'a modelled gap is not handed over');
  assert.equal(Core.handoverElements(MODEL).elements.every(e => e.gaps === undefined), true, 'no gaps, no key');
});

test('handover: for a work item only the in-scope elements carry gaps', () => {
  const out = Core.handoverElements(MODEL, [], ['B'], null, GAPS.map(g => ({ ...g, status: 'open' })));
  assert.equal(out.elements.find(e => e.name === 'A').gaps, undefined);
  assert.equal(out.elements.find(e => e.name === 'B').gaps.length, 1);
});

test('gaps never block: the gate has no gap input and no clause names one', () => {
  const m = Core.parse(MODEL);
  const base = { model: m, diags: Core.check(m), decisions: [], requirements: [], ledger: [] };
  const withGaps = Core.gate({ ...base, gaps: GAPS });
  const without = Core.gate(base);
  assert.deepEqual(withGaps.clauses, without.clauses);
  assert.equal(withGaps.clauses.some(c => /gap/i.test(c.kind + c.text)), false);
});
