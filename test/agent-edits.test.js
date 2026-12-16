// L8: agent model edits wait for approval and forgive edge whitespace; drafted acceptance carries element.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Policy = require('../renderer/policy.js');
const AcceptanceDraft = require('../renderer/acceptance-draft.js');

const MODEL = 'workspace {\n  model {\n    a = container "A" {\n      technology "X"\n    }\n    b = container "B" {\n      technology "X"\n    }\n  }\n}\n';

test('resolveFind: exact match is untouched', () => {
  const r = Policy.resolveFind(MODEL, 'container "A"', 'container "A2"');
  assert.deepEqual(r, { find: 'container "A"', replace: 'container "A2"', tolerant: false });
});
test('resolveFind: a copied leading indent that differs is forgiven when the rest is unique', () => {
  const r = Policy.resolveFind(MODEL, '\t\tb = container "B" {', '\t\tb = container "B2" {');
  assert.equal(r.tolerant, true);
  assert.equal(r.find, 'b = container "B" {');
  assert.equal(r.replace, 'b = container "B2" {');
  assert.ok(MODEL.includes(r.find));
});
test('resolveFind: trailing whitespace/newline forgiven, replace trimmed the same side', () => {
  const r = Policy.resolveFind(MODEL, 'b = container "B" {  \n', 'b = container "B2" {\n');
  assert.equal(r.tolerant, true);
  assert.equal(r.replace, 'b = container "B2" {');
});
test('resolveFind: stays strict when the trimmed text is not unique or absent', () => {
  assert.deepEqual(Policy.resolveFind(MODEL, '   technology "X"', 'x'), { error: 'many', count: 2 });
  assert.deepEqual(Policy.resolveFind(MODEL, '   nothing here', 'x'), { error: 'none', count: 0 });
  assert.deepEqual(Policy.resolveFind(MODEL, '', 'x'), { error: 'empty', count: 0 });
  assert.deepEqual(Policy.resolveFind(MODEL, '   \n ', 'x'), { error: 'none', count: 0 });
  // inner differences are not forgiven
  assert.equal(Policy.resolveFind(MODEL, 'b =  container "B"', 'x').error, 'none');
});
test('newErrors lists only errors the edit added', () => {
  const f = (code, label, msg, sev = 'error', suppressed = false) => ({ code, sev, msg, suppressed, loc: { label } });
  const before = [f('DC001', 'A', 'dup'), f('DC009', 'B', 'warn', 'warning')];
  const after = [f('DC001', 'A', 'dup'), f('DC002', 'B', 'lost update'), f('DC005', 'C', 'hidden', 'error', true), f('DC009', 'B', 'warn', 'warning')];
  assert.deepEqual(Policy.newErrors(before, after), ['DC002 on B: lost update']);
  assert.deepEqual(Policy.newErrors(after, before), []);
});

test('pickElement defaults to the single in-scope element of the requirement', () => {
  const r = AcceptanceDraft.pickElement({ requirement: 'R1', items: [{ id: 'w1', requirement: 'R1', elements: ['S/C/Api'] }, { id: 'w2', requirement: 'R2', elements: ['S/Other'] }], requirements: [] });
  assert.deepEqual(r, { element: 'S/C/Api' });
});
test('pickElement accepts a requirement list and falls back to the requirement elements', () => {
  assert.deepEqual(AcceptanceDraft.pickElement({ requirement: 'R1', items: [{ requirement: ['R0', 'R1'], elements: ['X'] }] }), { element: 'X' });
  assert.deepEqual(AcceptanceDraft.pickElement({ requirement: 'R1', items: [], requirements: [{ id: 'R1', elements: ['Y'] }] }), { element: 'Y' });
});
test('pickElement errors naming the choices when ambiguous, and when none', () => {
  const amb = AcceptanceDraft.pickElement({ requirement: 'R1', items: [{ requirement: 'R1', elements: ['A', 'B'] }] });
  assert.match(amb.error, /one of: A, B/);
  assert.match(AcceptanceDraft.pickElement({ requirement: 'R1' }).error, /element is required/);
});

test('mint_acceptance validates element before writing; every tool path asks', () => {
  const src = fs.readFileSync(require.resolve('../renderer/agent.js'), 'utf8');
  const i = src.indexOf('mint_acceptance: async (a, st) =>');
  assert.ok(i > 0);
  const body = src.slice(i, src.indexOf('apply:', i));
  assert.ok(body.includes('AcceptanceDraft.pickElement'));
  assert.ok(body.indexOf('pickElement') < body.indexOf('const el ='));
  // the MCP/ACP bridge runs the same runTool as the built-in agent, which waits for the card for every write tool
  assert.match(src, /async function onMcpCall[\s\S]*?runTool\(scope, req\.name/);
  for (const t of Policy.WRITE_TOOLS) assert.equal(Policy.verdict({ allow: [t], ask: [], deny: [] }, t), 'ask');
  assert.equal(Policy.verdict({ allow: [], ask: ['propose_model_edit'], deny: [] }, 'propose_model_edit'), 'ask');
});
