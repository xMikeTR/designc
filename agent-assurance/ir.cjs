'use strict';

const { createHash } = require('node:crypto');

const PROPERTY_KINDS = [
  'legal_transitions', 'allowed_tools', 'human_approval', 'step_budget', 'no_after_terminal',
];
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const byId = (a, b) => compare(a.id, b.id);

function object(value, label) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error(`${label} must be a JSON object`);
  }
}

function shape(value, label, keys) {
  object(value, label);
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) throw new Error(`${label}.${key} is required`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`${label}.${key} is not supported`);
  }
}

function list(value, label, min, max, parse) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new Error(`${label} must contain ${min} to ${max} entries`);
  }
  return Array.from(value, (entry, i) => parse(entry, `${label}[${i}]`));
}

function identifier(value, label) {
  if (typeof value !== 'string' || RESERVED.has(value) || !IDENTIFIER.test(value)) {
    throw new Error(`${label} must be an identifier of 1–40 letters, digits or underscores starting with a letter, excluding reserved names`);
  }
  return value;
}

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be a nonblank string`);
  return value;
}

function choice(value, label, options) {
  if (!options.includes(value)) throw new Error(`${label} must explicitly declare one of ${options.join(', ')}`);
  return value;
}

function unique(values, key, label) {
  const seen = new Set();
  for (const entry of values) {
    const value = key(entry);
    if (seen.has(value)) throw new Error(`${label} contains duplicate ${value}`);
    seen.add(value);
  }
  return values;
}

function ids(value, label, min, max) {
  return unique(list(value, label, min, max, identifier), id => id, label).sort(compare);
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function parseTopology(agents, agentId) {
  shape(agents, 'agents handover', ['schema', 'agents']);
  if (agents.schema !== 'designc.handover.agents/1' || !Array.isArray(agents.agents)) {
    throw new Error('Provide a designc.handover.agents/1 handover with an agents array');
  }
  const matches = agents.agents.filter(agent => agent && Object.hasOwn(agent, 'id') && agent.id === agentId);
  if (matches.length !== 1) throw new Error(`agents handover must contain exactly one agent with id ${JSON.stringify(agentId)}`);
  const agent = matches[0];
  object(agent, `agent ${agentId}`);
  const autonomy = choice(Object.hasOwn(agent, 'autonomy') ? agent.autonomy : undefined, `${agentId} autonomy`, ['suggest', 'approve-writes', 'autonomous']);
  const maxSteps = Object.hasOwn(agent, 'maxSteps') ? agent.maxSteps : undefined;
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 16) {
    throw new Error(`${agentId} must explicitly declare maxSteps as an integer from 1 to 16`);
  }
  if (!Object.hasOwn(agent, 'tools') || !Array.isArray(agent.tools)) throw new Error(`${agentId} must declare a tools array`);
  return { autonomy, maxSteps, relationships: agent.tools };
}

function mapTool(entry, label, relationships, autonomy) {
  shape(entry, label, ['id', 'other']);
  const id = identifier(entry.id, `${label}.id`);
  const other = text(entry.other, `${label}.other`);
  const matches = relationships.filter(rel => rel && rel.direction === 'out' && rel.other === other);
  if (matches.length !== 1) {
    throw new Error(`Tool ${id} needs exactly one outbound relationship to ${JSON.stringify(other)}, found ${matches.length}`);
  }
  const relationship = matches[0];
  const effect = choice(Object.hasOwn(relationship, 'effect') ? relationship.effect : undefined, `Tool ${id} effect`, ['read', 'write', 'irreversible']);
  const approval = choice(Object.hasOwn(relationship, 'approval') ? relationship.approval : undefined, `Tool ${id} approval`, ['none', 'policy', 'human']);
  if (autonomy === 'suggest' && effect !== 'read') throw new Error(`Tool ${id}: suggest agents may only use read tools`);
  if ((effect === 'irreversible' || (autonomy === 'approve-writes' && effect === 'write')) && approval !== 'human') {
    throw new Error(`Tool ${id}: ${effect} requires human approval for ${autonomy} agents`);
  }
  // AG002 reports this case as a warning. A compiled policy requires an explicit approval gate.
  if (autonomy === 'autonomous' && effect === 'write' && approval === 'none') {
    throw new Error(`Tool ${id}: autonomous write requires policy or human approval`);
  }
  return { id, other, effect, approval };
}

function shortestPaths(initial, transitions) {
  const paths = new Map([[initial, []]]);
  const queue = [initial];
  for (const from of queue) {
    for (const edge of transitions) {
      if (edge.from !== from || paths.has(edge.to)) continue;
      paths.set(edge.to, [...paths.get(from), edge]);
      queue.push(edge.to);
    }
  }
  return paths;
}

function validateGraph(ir) {
  const { initial, terminal, maxSteps, states, transitions, tools } = ir;
  const stateIds = new Set(states.map(state => state.id));
  const toolIds = new Set(tools.map(tool => tool.id));
  const terminalIds = new Set(terminal);
  for (const id of [initial, ...terminal]) {
    if (!stateIds.has(id)) throw new Error(`Unknown initial or terminal state ${id}`);
  }
  for (const state of states) {
    if (terminalIds.has(state.id) && state.tools.length) throw new Error(`Terminal state ${state.id} cannot allow tools`);
    for (const tool of state.tools) {
      if (!toolIds.has(tool)) throw new Error(`State ${state.id} allows undeclared tool ${tool}`);
    }
  }
  for (const edge of transitions) {
    if (!stateIds.has(edge.from) || !stateIds.has(edge.to)) throw new Error(`Transition ${edge.from}/${edge.event} names unknown state ${edge.to} or ${edge.from}`);
    if (terminalIds.has(edge.from)) throw new Error(`Terminal state ${edge.from} cannot have outgoing transitions`);
  }
  const paths = shortestPaths(initial, transitions);
  const reversed = transitions.map(({ from, to }) => ({ from: to, to: from }));
  const finishes = terminal.map(id => shortestPaths(id, reversed));
  for (const state of states) {
    const path = paths.get(state.id);
    if (!path) throw new Error(`State ${state.id} is unreachable from ${initial}`);
    if (!finishes.some(reversePaths => reversePaths.has(state.id))) throw new Error(`State ${state.id} cannot reach any terminal state`);
    if (path.length > maxSteps) throw new Error(`State ${state.id} cannot be reached within maxSteps (${maxSteps})`);
    if (state.tools.length && path.length >= maxSteps) throw new Error(`Tools in state ${state.id} cannot be invoked within maxSteps (${maxSteps})`);
  }
  for (const { from, event } of transitions) {
    if (paths.get(from).length >= maxSteps) throw new Error(`Transition ${from}/${event} cannot occur within maxSteps (${maxSteps})`);
  }
}

function compileIR(agents, behaviour) {
  shape(behaviour, 'behaviour', ['schema', 'agentId', 'initial', 'terminal', 'states', 'transitions', 'tools', 'properties']);
  if (behaviour.schema !== 'designc.agent.behaviour/1') throw new Error('behaviour.schema must be designc.agent.behaviour/1');
  const agentId = text(behaviour.agentId, 'behaviour.agentId');
  const { autonomy, maxSteps, relationships } = parseTopology(agents, agentId);
  const initial = identifier(behaviour.initial, 'behaviour.initial');
  const terminal = ids(behaviour.terminal, 'behaviour.terminal', 1, 12);
  const states = unique(list(behaviour.states, 'behaviour.states', 1, 12, (entry, label) => {
    shape(entry, label, ['id', 'tools']);
    return { id: identifier(entry.id, `${label}.id`), tools: ids(entry.tools, `${label}.tools`, 0, 8) };
  }), state => state.id, 'behaviour.states').sort(byId);
  const transitions = unique(list(behaviour.transitions, 'behaviour.transitions', 0, 32, (entry, label) => {
    shape(entry, label, ['from', 'event', 'to']);
    return {
      from: identifier(entry.from, `${label}.from`),
      event: identifier(entry.event, `${label}.event`),
      to: identifier(entry.to, `${label}.to`),
    };
  }), edge => `${edge.from}/${edge.event}`, 'behaviour.transitions').sort((a, b) => compare(a.from, b.from) || compare(a.event, b.event));
  const tools = unique(list(behaviour.tools, 'behaviour.tools', 0, 8, (entry, label) => mapTool(entry, label, relationships, autonomy)), tool => tool.id, 'behaviour.tools').sort(byId);
  unique(tools, tool => tool.other, 'behaviour tool targets');
  const properties = unique(list(behaviour.properties, 'behaviour.properties', PROPERTY_KINDS.length, PROPERTY_KINDS.length, (entry, label) => {
    shape(entry, label, ['id', 'kind']);
    return { id: identifier(entry.id, `${label}.id`), kind: choice(entry.kind, `${label}.kind`, PROPERTY_KINDS) };
  }), property => property.id, 'behaviour.properties').sort(byId);
  unique(properties, property => property.kind, 'behaviour property kinds');
  const ir = { schema: 'designc.agent.behaviour.ir/1', agentId, autonomy, initial, terminal, maxSteps, states, transitions, tools, properties };
  validateGraph(ir);
  const designHash = createHash('sha256').update(JSON.stringify(ir)).digest('hex');
  return deepFreeze({ ...ir, designHash });
}

module.exports = { compileIR, shortestPaths };
