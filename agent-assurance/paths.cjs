'use strict';

const { shortestPaths } = require('./ir.cjs');

const ARGS = 'a'.repeat(64);
const DIFFERENT_ARGS = 'b'.repeat(64);
const eventAction = event => ({ type: 'transition', event });
const toolAction = (type, tool, operation = 'Op1', argsHash = ARGS) => ({ type, tool, operation, argsHash });

function missingIdentifier(prefix, used) {
  let suffix = 0;
  while (used.has(`${prefix}${suffix}`)) suffix++;
  return `${prefix}${suffix}`;
}

function generateScenarios(ir) {
  if (ir?.schema !== 'designc.agent.behaviour.ir/1') throw new Error('Provide a compiled designc.agent.behaviour.ir/1');
  const { states, transitions, tools, terminal, initial, maxSteps, designHash } = ir;
  const paths = shortestPaths(initial, transitions);
  const terminalIds = new Set(terminal);
  const toolById = new Map(tools.map(tool => [tool.id, tool]));
  const active = states.filter(state => !terminalIds.has(state.id) && paths.get(state.id).length < maxSteps);
  const unknownEvent = missingIdentifier('UnknownEvent', new Set(transitions.map(edge => edge.event)));
  const unknownTool = missingIdentifier('UnknownTool', new Set(toolById.keys()));
  const scenarios = [];

  function add(id, description, state, actions, expect) {
    const prefix = paths.get(state).map(edge => eventAction(edge.event));
    scenarios.push({ id, description, actions: [...prefix, ...actions], expect: [...prefix.map(() => true), ...expect] });
  }

  for (const { from, event, to } of transitions) {
    add(`transition_${from.length}_${from}_${event}`, `Accept ${event} from ${from} to ${to}`, from, [eventAction(event)], [true]);
  }
  for (const { id, tools: allowed } of states) {
    for (const tool of allowed) {
      const invoke = toolAction('invoke', tool);
      const actions = toolById.get(tool).approval === 'human' ? [toolAction('grant', tool), invoke] : [invoke];
      add(`tool_${id.length}_${id}_${tool}`, `Invoke ${tool} in ${id}`, id, actions, actions.map(() => true));
    }
  }

  if (active.length) {
    add('illegal_event', `Reject an undeclared event in ${initial}`, initial, [eventAction(unknownEvent)], [false]);
    add('unknown_tool', `Reject an undeclared tool in ${initial}`, initial, [toolAction('invoke', unknownTool)], [false]);
  }
  for (const tool of tools) {
    const wrongState = active.find(state => !state.tools.includes(tool.id));
    if (wrongState) {
      add(`wrong_state_${tool.id}`, `Reject ${tool.id} in ${wrongState.id}`, wrongState.id, [toolAction('invoke', tool.id)], [false]);
    }
    if (tool.approval !== 'human') continue;
    const allowed = active.filter(state => state.tools.includes(tool.id));
    const first = allowed[0];
    if (!first) continue;
    const invoke = toolAction('invoke', tool.id);
    const grant = toolAction('grant', tool.id);
    add(`missing_approval_${tool.id}`, `Reject ${tool.id} without human approval`, first.id, [invoke], [false]);
    add(`denied_approval_${tool.id}`, `Reject ${tool.id} after a human denial`, first.id, [toolAction('deny', tool.id), invoke], [true, false]);
    add(`mismatched_args_${tool.id}`, `Reject ${tool.id} when the approval covers different arguments`, first.id,
      [grant, toolAction('invoke', tool.id, 'Op1', DIFFERENT_ARGS)], [true, false]);
    add(`mismatched_operation_${tool.id}`, `Reject ${tool.id} when the approval covers a different operation`, first.id,
      [grant, toolAction('invoke', tool.id, 'Op2')], [true, false]);
    const replay = allowed.find(state => paths.get(state.id).length + 2 <= maxSteps);
    if (replay) {
      add(`reused_approval_${tool.id}`, `Reject a second invocation using the same approval for ${tool.id}`, replay.id,
        [grant, invoke, { ...invoke }], [true, true, false]);
    }
  }

  if (active.length) {
    const legalEvent = transitions.find(edge => edge.from === initial).event;
    add('budget_exhaustion', 'Reject a legal transition after rejected proposals consume the step budget', initial,
      [...Array.from({ length: maxSteps }, () => eventAction(unknownEvent)), eventAction(legalEvent)], Array(maxSteps + 1).fill(false));
  }
  for (const state of terminal) {
    const lastEvent = paths.get(state).at(-1)?.event || unknownEvent;
    add(`after_terminal_transition_${state}`, `Reject a transition after entering ${state}`, state, [eventAction(lastEvent)], [false]);
    const tool = tools[0]?.id || unknownTool;
    add(`after_terminal_tool_${state}`, `Reject an invocation after entering ${state}`, state, [toolAction('invoke', tool)], [false]);
  }

  return { schema: 'designc.agent.behaviour.scenarios/1', designHash, scenarios };
}

module.exports = { generateScenarios };
