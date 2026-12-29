'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createGuard, emitGuard } = require('../agent-assurance/guard.cjs');
const { checkTrace } = require('../agent-assurance/monitor.cjs');

const ir = {
  schema: 'designc.agent.behaviour.ir/1',
  agentId: 'publisher',
  autonomy: 'supervised',
  initial: 'draft',
  terminal: ['done'],
  maxSteps: 10,
  states: [{ id: 'draft', tools: ['publish', 'read'] }, { id: 'done', tools: [] }],
  transitions: [{ from: 'draft', event: 'finish', to: 'done' }],
  tools: [
    { id: 'publish', other: 'store', effect: 'irreversible', approval: 'human' },
    { id: 'read', other: 'store', effect: 'read', approval: 'none' },
  ],
  properties: [
    { id: 'route', kind: 'legal_transitions' },
    { id: 'tools', kind: 'allowed_tools' },
    { id: 'approval', kind: 'human_approval' },
    { id: 'budget', kind: 'step_budget' },
    { id: 'terminal', kind: 'no_after_terminal' },
  ],
  designHash: 'a'.repeat(64),
};

const allow = { policy: () => true };
const request = { tool: 'publish', operation: 'run-op', argsHash: 'b'.repeat(64) };
const invoke = { type: 'invoke', ...request };
const grant = { type: 'grant', ...request };
const finish = { type: 'transition', event: 'finish' };

test('only environment approval allows an exact operation, once, in its own run', () => {
  const guard = createGuard(ir, allow);
  const independent = createGuard(ir, allow);
  assert.equal(guard.dispatch(grant).ok, false);
  assert.equal(guard.dispatch(invoke).ok, false);
  assert.equal(guard.approval(grant).ok, true);
  assert.equal(independent.dispatch(invoke).ok, false);
  assert.equal(guard.dispatch({ ...invoke, argsHash: 'c'.repeat(64) }).ok, false);
  assert.equal(guard.dispatch({ ...invoke, tool: 'read' }).ok, false);
  assert.equal(guard.approval({ ...grant, type: 'deny' }).ok, true);
  assert.equal(guard.dispatch(invoke).ok, false);
  assert.equal(guard.approval(grant).ok, true);
  assert.equal(guard.dispatch(invoke).ok, true);
  assert.equal(guard.dispatch(invoke).ok, false);
  assert.equal(guard.approval(grant).ok, false);
  assert.equal(guard.dispatch(finish).ok, true);
  assert.equal(guard.dispatch(invoke).ok, false);
  assert.equal(guard.approval(grant).ok, false);

  const snapshot = guard.trace();
  const verdict = checkTrace(ir, snapshot);
  assert.equal(verdict.ok, true, JSON.stringify(verdict.violations));
  assert.deepEqual(verdict.coverage, {
    states: ['draft', 'done'], transitions: ir.transitions, tools: ['publish'], steps: 7, ended: true,
  });
  snapshot[0].state = 'edited';
  assert.equal(guard.trace()[0].state, 'draft');
});

test('environment approval applies only to a human-gated tool allowed in the current state', () => {
  const draftOnly = { ...ir, states: [{ id: 'draft', tools: ['read'] }, ir.states[1]] };
  const guard = createGuard(draftOnly, allow);
  assert.equal(guard.approval(grant).reason, 'tool_not_allowed');
  assert.equal(guard.approval({ ...grant, type: 'deny' }).reason, 'tool_not_allowed');
  assert.equal(checkTrace(draftOnly, guard.trace()).ok, true);
  const forged = [
    { type: 'start', state: 'draft' },
    { type: 'approval', ...request, decision: 'granted' },
  ];
  const verdict = checkTrace(draftOnly, forged);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some(item => item.property === 'approval'));
});

test('policy denies by default, uses exact true, and fails closed on exception', () => {
  for (const options of [undefined, { policy: () => 1 }, { policy: () => Promise.resolve(true) }, {
    policy: () => { throw new Error('test policy failure'); },
  }]) {
    const guard = createGuard(ir, options);
    guard.approval(grant);
    assert.deepEqual(guard.dispatch(invoke), { ok: false, reason: 'policy_denied' });
    assert.equal(checkTrace(ir, guard.trace()).ok, true);
  }
  const guard = createGuard(ir, { policy: () => {
    assert.equal(guard.dispatch(finish).ok, false);
    return true;
  } });
  assert.equal(guard.dispatch({ ...invoke, tool: 'read' }).ok, true);
  assert.equal(checkTrace(ir, guard.trace()).ok, true);
});

test('a policy that returns a rejected promise fails closed without an unhandled rejection', async () => {
  const seen = [];
  const onRejection = reason => seen.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    const guard = createGuard(ir, { policy: () => Promise.reject(new Error('policy rejected')) });
    guard.approval(grant);
    assert.deepEqual(guard.dispatch(invoke), { ok: false, reason: 'policy_denied' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(seen, []);
  } finally { process.off('unhandledRejection', onRejection); }
});

test('rejected proposals use budget and exhausted runs emit no successful actions', () => {
  const bounded = { ...ir, maxSteps: 2 };
  const guard = createGuard(bounded, allow);
  assert.equal(guard.dispatch({ type: 'transition', event: 'unknown' }).ok, false);
  assert.equal(guard.dispatch({ ...invoke, argsHash: '' }).ok, false);
  assert.equal(guard.dispatch(finish).reason, 'step_budget');
  assert.equal(guard.approval(grant).reason, 'step_budget');
  const verdict = checkTrace(bounded, guard.trace());
  assert.equal(verdict.ok, true, JSON.stringify(verdict.violations));
  assert.equal(verdict.coverage.steps, 2);
  assert.equal(verdict.coverage.ended, false);
});

test('independent trace replay rejects missing approval, wrong tool, reused operation, and post-terminal authorization', () => {
  const guard = createGuard(ir, allow);
  guard.approval(grant);
  guard.dispatch(invoke);
  guard.dispatch(finish);
  const events = guard.trace();
  const authorization = events.find(event => event.type === 'authorized');
  const cases = [
    [events.filter(event => event.type !== 'approval'), 'approval'],
    [events.map(event => event.type === 'authorized' ? { ...event, tool: 'missing' } : event), 'tools'],
    [[...events.slice(0, 4), { type: 'step', count: 2 }, authorization], 'approval'],
    [[...events, { type: 'step', count: 3 }, { ...authorization, state: 'done' }], 'terminal'],
    [events.slice(0, -1), 'trace_integrity'],
    [[...events, events[0]], 'trace_integrity'],
    [[], 'trace_integrity'],
    [[null], 'trace_integrity'],
    [[{ type: 'step', count: 1 }], 'trace_integrity'],
  ];
  for (const [trace, property] of cases) {
    const verdict = checkTrace(ir, trace);
    assert.equal(verdict.ok, false);
    assert.ok(verdict.violations.some(item => item.property === property), JSON.stringify(verdict.violations));
  }
});

test('emitted CommonJS module is deterministic and exercises the same controller', () => {
  const source = emitGuard(ir);
  assert.equal(source, emitGuard(structuredClone(ir)));
  const module = { exports: {} };
  vm.runInNewContext(source, { module });
  assert.equal(module.exports.designHash, ir.designHash);
  const emitted = module.exports.createGuard(allow);
  const direct = createGuard(ir, allow);
  for (const guard of [emitted, direct]) {
    guard.approval(grant);
    guard.dispatch(invoke);
    guard.dispatch(finish);
  }
  assert.equal(JSON.stringify(emitted.trace()), JSON.stringify(direct.trace()));
  assert.equal(checkTrace(ir, emitted.trace()).ok, true);
});
