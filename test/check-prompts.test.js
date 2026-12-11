// K1: prompts and tool descriptions treat a decision check as design-level and optional.
// Proof about built code is a spec: the agent proposes mint_acceptance, mint_test_scenarios or
// mint_quality_scenario, never a "TODO ..." check on a decision. agent.js needs the DOM, so it is read as text.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
const lineWith = marker => {
  const i = SRC.indexOf(marker);
  assert.ok(i >= 0, 'agent.js has ' + marker);
  return SRC.slice(i, SRC.indexOf('\n', i));
};
const SYSTEM = lineWith('- A decision check is optional');
const lastIdx = SRC.lastIndexOf('A decision check is optional');
const ACP_RULES = SRC.slice(lastIdx, SRC.indexOf('\n', lastIdx));
const TOOLS = { set_check: lineWith('  set_check: {'), write_check: lineWith('  write_check: {'), mint_decision: lineWith('  mint_decision: {') };
const BUILD = ['mint_acceptance', 'mint_test_scenarios', 'mint_quality_scenario'];

test('the system text and the ACP text say a decision check is design-level and optional', () => {
  assert.notEqual(SYSTEM, ACP_RULES, 'both prompts carry the rule');
  for (const t of [SYSTEM, ACP_RULES]) {
    assert.match(t, /optional and only for an accept or business decision/);
    assert.match(t, /never put a "TODO \.\.\." check on a decision/);
    for (const n of BUILD) assert.ok(t.includes(n), n);
  }
});

test('no prompt or tool description invites a TODO check on a decision', () => {
  const all = [SYSTEM, ACP_RULES, ...Object.values(TOOLS)].join('\n');
  for (const re of [/designc drafts the script itself when the decision is bound/, /never ask the person to write/, /write "TODO <what it must prove>" as a placeholder/, /or "TODO <what it must prove>" when no command exists/, /or a "TODO <what it must prove>" placeholder/])
    assert.doesNotMatch(all, re);
  assert.doesNotMatch(SRC, /or "TODO <what it must prove>"/, 'no error text tells the agent to write one');
});

test('set_check, write_check and mint_decision point build-level proof at the model', () => {
  for (const k of ['set_check', 'write_check', 'mint_decision'])
    for (const n of BUILD) assert.ok(TOOLS[k].includes(n), k + ' names ' + n);
  assert.match(TOOLS.set_check, /Never a "TODO/);
  assert.match(TOOLS.write_check, /accept or business decision/);
});
