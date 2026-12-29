'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { compileIR } = require('../agent-assurance/ir.cjs');
const { generateScenarios } = require('../agent-assurance/paths.cjs');
const sample = require('../docs/handover-agents.example.json');

function fixture() {
  const agents = structuredClone(sample);
  agents.agents[0].tools[0].approval = 'none';
  const behaviour = {
    schema: 'designc.agent.behaviour/1',
    agentId: 'Bookings/Booking Bot',
    initial: 'Review',
    terminal: ['Done'],
    states: [{ id: 'Review', tools: ['Read'] }, { id: 'Send', tools: ['Mail'] }, { id: 'Done', tools: [] }],
    transitions: [
      { from: 'Review', event: 'Proceed', to: 'Send' },
      { from: 'Review', event: 'Cancel', to: 'Done' },
      { from: 'Send', event: 'Finish', to: 'Done' },
    ],
    tools: [{ id: 'Read', other: 'Bookings/Bookings DB' }, { id: 'Mail', other: 'Bookings/Mailer' }],
    properties: [
      { id: 'Transitions', kind: 'legal_transitions' }, { id: 'Tools', kind: 'allowed_tools' },
      { id: 'Approval', kind: 'human_approval' }, { id: 'Steps', kind: 'step_budget' },
      { id: 'Terminal', kind: 'no_after_terminal' },
    ],
  };
  return { agents, behaviour };
}

test('compiler normalizes ordering and hashes relevant declared topology', () => {
  const { agents, behaviour } = fixture();
  const first = compileIR(agents, behaviour);
  assert.match(first.designHash, /^[a-f0-9]{64}$/);
  assert.equal(first.schema, 'designc.agent.behaviour.ir/1');
  assert.deepEqual(first.tools[0], { id: 'Mail', other: 'Bookings/Mailer', effect: 'irreversible', approval: 'human' });
  for (const key of ['states', 'transitions', 'tools', 'properties']) behaviour[key].reverse();
  agents.agents.reverse();
  agents.agents[1].tools.reverse();
  agents.agents[1].tools[0].description = 'Changed descriptive metadata';
  assert.deepEqual(compileIR(agents, behaviour), first);
  agents.agents[1].tools[0].effect = 'write';
  assert.notEqual(compileIR(agents, behaviour).designHash, first.designHash);
  assert.throws(() => { first.states[0].tools.push('Added'); }, TypeError);
});

test('compiler refuses missing, ambiguous and unsafe topology bindings', () => {
  const { behaviour } = fixture();
  assert.throws(() => compileIR(sample, behaviour), /Read approval.*explicitly/);
  const { agents } = fixture();
  const agent = agents.agents[0];
  agent.tools.push({ ...agent.tools[0], direction: 'in' });
  assert.doesNotThrow(() => compileIR(agents, behaviour));
  agent.tools.at(-1).direction = 'out';
  assert.throws(() => compileIR(agents, behaviour), /exactly one outbound.*found 2/);
  agent.tools.pop();
  agent.tools[1].approval = 'policy';
  assert.throws(() => compileIR(agents, behaviour), /irreversible requires human/);
  agent.tools[1].effect = 'write';
  assert.throws(() => compileIR(agents, behaviour), /write requires human/);
  agent.autonomy = 'suggest';
  assert.throws(() => compileIR(agents, behaviour), /only use read/);
  agent.autonomy = 'autonomous';
  agent.tools[1].approval = 'none';
  assert.throws(() => compileIR(agents, behaviour), /requires policy or human/);
  agent.tools[1].approval = 'policy';
  assert.doesNotThrow(() => compileIR(agents, behaviour));
  agent.maxSteps = '12';
  assert.throws(() => compileIR(agents, behaviour), /maxSteps.*integer/);
});

test('compiler refuses invalid graphs, reserved identifiers and ambiguous coverage', () => {
  for (const [edit, error] of [
    [({ behaviour }) => behaviour.states.push({ id: 'Orphan', tools: [] }), /Orphan is unreachable/],
    [({ behaviour }) => behaviour.transitions.pop(), /Send cannot reach any terminal/],
    [({ behaviour }) => behaviour.transitions.push({ from: 'Review', event: 'Proceed', to: 'Done' }), /duplicate Review\/Proceed/],
    [({ behaviour }) => behaviour.transitions.push({ from: 'Done', event: 'Restart', to: 'Review' }), /Terminal state Done.*outgoing/],
    [({ behaviour }) => behaviour.states[2].tools.push('Read'), /Terminal state Done.*tools/],
    [({ behaviour }) => { behaviour.states[0].id = 'constructor'; }, /identifier.*reserved/],
    [({ behaviour }) => { behaviour.properties[0].kind = 'allowed_tools'; }, /duplicate allowed_tools/],
    [({ agents }) => { agents.agents[0].maxSteps = 1; }, /Tools in state Send.*maxSteps/],
    [({ agents, behaviour }) => { agents.agents[0].maxSteps = 1; behaviour.states[1].tools = []; }, /Transition Send\/Finish.*maxSteps/],
    [({ behaviour }) => { behaviour.tools[0].other = 'Bookings/Mailer'; }, /tool targets.*duplicate/],
    [({ behaviour }) => { behaviour.extra = false; }, /extra is not supported/],
  ]) {
    const inputs = fixture();
    edit(inputs);
    assert.throws(() => compileIR(inputs.agents, inputs.behaviour), error);
  }
});

test('generator covers legal transitions and allowed invocations with targeted denials', () => {
  const { agents, behaviour } = fixture();
  const ir = compileIR(agents, behaviour);
  const { schema, designHash, scenarios } = generateScenarios(ir);
  assert.equal(schema, 'designc.agent.behaviour.scenarios/1');
  assert.equal(designHash, ir.designHash);
  const byId = new Map(scenarios.map(scenario => [scenario.id, scenario]));
  assert.equal(byId.size, scenarios.length);
  assert.equal(scenarios.filter(({ id }) => id.startsWith('transition_')).length, 3);
  assert.equal(scenarios.filter(({ id }) => id.startsWith('tool_')).length, 2);
  assert.deepEqual(byId.get('tool_4_Send_Mail').actions.map(action => action.type), ['transition', 'grant', 'invoke']);
  for (const id of ['illegal_event', 'unknown_tool', 'wrong_state_Mail', 'missing_approval_Mail', 'denied_approval_Mail',
    'mismatched_args_Mail', 'mismatched_operation_Mail', 'reused_approval_Mail', 'budget_exhaustion', 'after_terminal_transition_Done', 'after_terminal_tool_Done']) {
    assert.equal(byId.get(id).expect.at(-1), false, id);
  }
  assert.equal(byId.get('budget_exhaustion').actions.length, ir.maxSteps + 1);
  for (const scenario of scenarios) assert.equal(scenario.actions.length, scenario.expect.length, scenario.id);
  assert.deepEqual(generateScenarios(ir).scenarios, scenarios);
});
