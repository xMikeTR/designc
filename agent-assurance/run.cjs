'use strict';
// Hermetic scripted simulation. No model or real tool invocation, and no evidence ledger.
const { readInputs, options } = require('./compile.cjs');
const { compileIR } = require('./ir.cjs');
const { generateScenarios } = require('./paths.cjs');
const { createGuard } = require('./guard.cjs');
const { checkTrace } = require('./monitor.cjs');
// What the trace must show for one dispatched action and the guard's answer to it (the events appended by that call).
function observed(action, result, added) {
  if (!result || typeof result.ok !== 'boolean' || !Array.isArray(added)) return false;
  // Exactly one outcome per action: only the guard's own `step` and `end` bookkeeping may sit beside it. Malformed entries count as outcomes.
  const outcomes = added.filter(e => !(e !== null && typeof e === 'object' && ['step', 'end'].includes(e.type)));
  if (outcomes.length !== 1) return false;
  const e = outcomes[0];
  if (e === null || typeof e !== 'object') return false;
  // Order matters: `step` bookkeeping precedes the outcome, `end` follows it, and a rejection is the final event of its call, so a step
  // emitted after a rejection cannot be borrowed by the next action.
  const at = added.indexOf(e), is = type => x => x !== null && typeof x === 'object' && x.type === type;
  if (!added.slice(0, at).every(is('step')) || !added.slice(at + 1).every(is('end'))) return false;
  if (e.type === 'rejected' && at !== added.length - 1) return false;
  const same = fields => fields.every(f => e[f] === action[f]);
  if (!result.ok) {
    const kind = ['grant', 'deny'].includes(action.type) ? 'approval' : ['transition', 'invoke'].includes(action.type) ? action.type : 'unknown';
    return e.type === 'rejected' && e.action === kind && e.reason === result.reason;
  }
  if (action.type === 'transition') return e.type === 'transition' && e.event === action.event;
  if (action.type === 'invoke') return e.type === 'authorized' && same(['tool', 'operation', 'argsHash']);
  const decision = action.type === 'grant' ? 'granted' : 'denied';
  return e.type === 'approval' && e.decision === decision && same(['tool', 'operation', 'argsHash']);
}
function simulate(ir, dataset, guardFactory = () => createGuard(ir, { policy: () => true })) {
  return dataset.scenarios.map(scenario => {
    const guard = guardFactory();
    let correlated = true;
    const actual = scenario.actions.map(action => {
      const method = ['grant','deny'].includes(action.type) ? 'approval' : 'dispatch';
      const before = guard.trace().length;
      const result = guard[method](action);
      if (!observed(action, result, guard.trace().slice(before))) correlated = false;
      return result.ok;
    });
    const trace = guard.trace();
    const check = checkTrace(ir, trace);
    return { id: scenario.id, ok: actual.length === scenario.expect.length &&
      actual.every((v, i) => v === scenario.expect[i]) && check.ok && correlated,
      actual, expected: scenario.expect, check, correlated, trace };
  });
}
function counterexample(ir, results) {
  // Mutation of an observation, not an actual tool effect: remove approval event from a positive trace.
  const human = new Set(ir.tools.filter(t => t.approval === 'human').map(t => t.id));
  const result = results.find(r => r.ok && r.trace.some(e => e.type === 'authorized' && human.has(e.tool)));
  if (!result) return null;
  const call = result.trace.find(e => e.type === 'authorized' && human.has(e.tool));
  const mutatedTrace = result.trace.filter(e => !(e.type === 'approval' && e.decision === 'granted' &&
    e.tool === call.tool && e.operation === call.operation && e.argsHash === call.argsHash));
  const check = checkTrace(ir, mutatedTrace);
  return { label: 'Synthetic counterexample: trusted approval omitted from trace', scenario: result.id, detected: !check.ok, violations: check.violations, trace: mutatedTrace };
}
module.exports = { simulate, counterexample };
if (require.main === module) {
  try {
    const opts = options(process.argv.slice(2), ['model','agents','behaviour'], ['behaviour']);
    const {agents, behaviour} = readInputs(opts);
    const ir = compileIR(agents, behaviour);
    const results = simulate(ir, generateScenarios(ir));
    const failed = results.filter(r => !r.ok);
    const mutation = counterexample(ir, results);
    console.log(JSON.stringify({ designHash: ir.designHash, advisory: true,
      scenarios: results.length, passed: results.length - failed.length, failed, mutation }, null, 2));
    const expectsMutation = ir.tools.some(t => t.approval === 'human');
    if (failed.length || (expectsMutation && !mutation?.detected) || (mutation && !mutation.detected)) process.exitCode = 1;
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
