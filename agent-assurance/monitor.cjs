'use strict';

const MAX_TRACE_EVENTS = 100_000;
const EVENT_FIELDS = new Map([
  ['start', ['state']],
  ['step', ['count']],
  ['transition', ['from', 'event', 'to']],
  ['approval', ['tool', 'operation', 'argsHash', 'decision']],
  ['authorized', ['tool', 'operation', 'argsHash', 'state']],
  ['rejected', ['action', 'reason']],
  ['end', ['state']],
]);
const REJECTION_REASONS = {
  transition: ['illegal_transition', 'step_budget', 'terminal'],
  invoke: ['invalid_operation', 'tool_not_allowed', 'operation_used', 'approval_required', 'policy_denied', 'step_budget', 'terminal'],
  approval: ['unknown_decision', 'invalid_operation', 'tool_has_no_human_approval', 'tool_not_allowed', 'operation_used', 'approval_mismatch', 'step_budget', 'terminal'],
  unknown: ['unknown_action'],
};

function eventShape(event) {
  if (event === null || typeof event !== 'object' || Array.isArray(event)) return false;
  const fields = EVENT_FIELDS.get(event.type);
  if (!fields || !Object.hasOwn(event, 'type') || Object.keys(event).length !== fields.length + 1) return false;
  return fields.every(field => Object.hasOwn(event, field)
    && (field === 'count' ? Number.isSafeInteger(event[field]) : typeof event[field] === 'string'));
}

function operationShape({ operation, argsHash }) {
  return operation.length >= 1 && operation.length <= 80 && !/[^A-Za-z0-9._:-]/.test(operation)
    && argsHash.length === 64 && !/[^0-9a-f]/.test(argsHash);
}

// Replays the trace with the design IR. The checker has no access to the controller,
// its internal state, or the injected policy. Its coverage describes observed events.
function checkTrace(ir, events) {
  const violations = [];
  const propertyIds = new Map(ir.properties.map(({ id, kind }) => [kind, id]));
  function violation(kind, index, message) {
    violations.push({ property: propertyIds.get(kind) ?? 'trace_integrity', index, message });
  }

  const coverage = { states: [], transitions: [], tools: [], steps: 0, ended: false };
  function result() {
    return { ok: violations.length === 0, violations, coverage };
  }
  if (!Array.isArray(events) || events.length < 1 || events.length > MAX_TRACE_EVENTS) {
    violation('trace_integrity', 0, `Expected 1 to ${MAX_TRACE_EVENTS} trace events`);
    return result();
  }

  const visitedStates = new Set();
  const visitedTransitions = new Set();
  const authorizedTools = new Set();
  const bindings = new Map();
  const consumed = new Set();
  const terminal = new Set(ir.terminal);
  const designStates = new Map(ir.states.map(item => [item.id, item]));
  const designTools = new Map(ir.tools.map(item => [item.id, item]));
  const designRoutes = new Map();
  for (const route of ir.transitions) {
    if (!designRoutes.has(route.from)) designRoutes.set(route.from, new Map());
    designRoutes.get(route.from).set(route.event, route);
  }

  let state = ir.initial;
  let pendingStep = false;
  if (events[0]?.type !== 'start') violation('trace_integrity', 0, 'First event must be start');

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!eventShape(event)) {
      violation('trace_integrity', index, 'Malformed trace event');
      continue;
    }

    if (event.type === 'start') {
      if (index !== 0 || event.state !== ir.initial) {
        violation('trace_integrity', index, 'Unexpected start event or state');
      } else {
        visitedStates.add(state);
      }
      continue;
    }

    if (terminal.has(state) && event.type !== 'end' && event.type !== 'rejected') {
      violation('no_after_terminal', index, 'Activity occurred after entering a terminal state');
    }
    if (terminal.has(state) && !coverage.ended && event.type !== 'end') {
      violation('trace_integrity', index, 'Terminal state must immediately emit end');
    }

    if (event.type === 'step') {
      if (pendingStep) violation('trace_integrity', index, 'Previous step lacks an outcome');
      coverage.steps += 1;
      if (event.count !== coverage.steps || coverage.steps > ir.maxSteps) {
        violation('step_budget', index, 'Step count is out of sequence or exceeds the budget');
      }
      pendingStep = true;
      continue;
    }

    if (event.type === 'end') {
      if (!terminal.has(state) || event.state !== state || coverage.ended || pendingStep) {
        violation('trace_integrity', index, 'Unexpected end event or state');
      } else {
        coverage.ended = true;
      }
      continue;
    }

    if (event.type === 'approval') {
      if (pendingStep) violation('trace_integrity', index, 'Approval interrupted a pending step');
      if (coverage.steps >= ir.maxSteps) violation('step_budget', index, 'Approval occurred after exhaustion');
      const tool = designTools.get(event.tool);
      const prior = bindings.get(event.operation);
      if (!operationShape(event) || !['granted', 'denied'].includes(event.decision)) {
        violation('trace_integrity', index, 'Malformed approval record');
      } else if (!tool || !designStates.get(state)?.tools.includes(event.tool)
          || (tool.approval !== 'human' && tool.effect !== 'irreversible') || consumed.has(event.operation)
          || (prior && (prior.tool !== event.tool || prior.argsHash !== event.argsHash))) {
        violation('human_approval', index, 'Approval is inapplicable, mismatched, or reuses an authorized operation');
      } else {
        bindings.set(event.operation, event);
      }
      continue;
    }

    if (event.type === 'rejected') {
      const reasons = Object.hasOwn(REJECTION_REASONS, event.action) ? REJECTION_REASONS[event.action] : [];
      if (!reasons.includes(event.reason)) violation('trace_integrity', index, 'Invalid rejection record');
      if (event.action === 'unknown') {
        if (pendingStep) violation('trace_integrity', index, 'Unknown action interrupted a pending step');
        continue;
      }

      const expectedStop = terminal.has(state) ? 'terminal'
        : !pendingStep && coverage.steps >= ir.maxSteps ? 'step_budget' : null;
      const stopReason = ['terminal', 'step_budget'].includes(event.reason) ? event.reason : null;
      if (expectedStop !== stopReason) violation('trace_integrity', index, 'Rejection has an inconsistent stop reason');
      if (event.action === 'approval') {
        if (pendingStep) violation('trace_integrity', index, 'Approval rejection interrupted a pending step');
      } else if (!stopReason) {
        if (!pendingStep) violation('trace_integrity', index, 'Rejected model proposal lacks a step');
        pendingStep = false;
      }
      continue;
    }

    if (!pendingStep) violation('step_budget', index, 'Model outcome lacks a counted step');
    pendingStep = false;

    if (event.type === 'transition') {
      const route = designRoutes.get(state)?.get(event.event);
      if (!route || event.from !== state || event.to !== route.to) {
        violation('legal_transitions', index, 'Transition does not match the current state and event in the design');
      } else {
        visitedTransitions.add(route);
        state = event.to;
        visitedStates.add(state);
      }
      continue;
    }

    const tool = designTools.get(event.tool);
    const grant = bindings.get(event.operation);
    const validOperation = operationShape(event);
    const allowedTool = tool && event.state === state && designStates.get(state)?.tools.includes(event.tool);
    if (!allowedTool) violation('allowed_tools', index, 'Authorization does not match a tool allowed in the current state');
    if (!validOperation) violation('trace_integrity', index, 'Malformed operation binding');
    const approvalRequired = tool?.approval === 'human' || tool?.effect === 'irreversible';
    const bindingMismatch = grant && (grant.tool !== event.tool || grant.argsHash !== event.argsHash);
    if (consumed.has(event.operation) || bindingMismatch || (approvalRequired && grant?.decision !== 'granted')) {
      violation('human_approval', index, 'Authorization reused an operation or lacks a matching unrevoked grant');
    } else if (allowedTool && validOperation) {
      authorizedTools.add(event.tool);
      consumed.add(event.operation);
      bindings.delete(event.operation);
    }
  }

  if (pendingStep) violation('trace_integrity', events.length, 'Final step lacks an outcome');
  if (terminal.has(state) && !coverage.ended) {
    violation('trace_integrity', events.length, 'Missing end event for terminal state');
  }
  coverage.states = [...visitedStates];
  coverage.transitions = [...visitedTransitions].map(({ from, event, to }) => ({ from, event, to }));
  coverage.tools = [...authorizedTools];
  return result();
}

module.exports = { checkTrace };
