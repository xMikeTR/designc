'use strict';

// This controller authorizes proposals in a simulation. It has no tool executor.
function createGuard(ir, { policy = () => false } = {}) {
  const maxSteps = ir.maxSteps;
  const terminal = new Set(ir.terminal);
  const permissions = new Map(ir.states.map(({ id, tools }) => [id, new Set(tools)]));
  const tools = new Map(ir.tools.map(({ id, approval, effect }) => [id, { approval, effect }]));
  const transitions = new Map();
  for (const { from, event, to } of ir.transitions) {
    if (!transitions.has(from)) transitions.set(from, new Map());
    transitions.get(from).set(event, to);
  }

  let state = ir.initial;
  let steps = 0;
  let checkingPolicy = false;
  const approvals = new Map();
  const used = new Set();
  const events = [{ type: 'start', state }];
  if (terminal.has(state)) events.push({ type: 'end', state });

  function reject(action, reason) {
    events.push({ type: 'rejected', action, reason });
    return { ok: false, reason };
  }

  function blocked() {
    if (terminal.has(state)) return 'terminal';
    if (steps >= maxSteps) return 'step_budget';
    return null;
  }

  function validOperation(operation, argsHash) {
    return typeof operation === 'string' && /^[A-Za-z0-9._:-]{1,80}$/.test(operation)
      && typeof argsHash === 'string' && /^[a-f0-9]{64}$/.test(argsHash);
  }

  function dispatch(action) {
    if (checkingPolicy) return { ok: false, reason: 'policy_check_in_progress' };
    const type = action?.type;
    if (type !== 'transition' && type !== 'invoke') return reject('unknown', 'unknown_action');

    const stop = blocked();
    if (stop) return reject(type, stop);
    events.push({ type: 'step', count: ++steps });

    if (type === 'transition') {
      const event = action.event;
      const to = transitions.get(state)?.get(event);
      if (to === undefined) return reject(type, 'illegal_transition');
      events.push({ type: 'transition', from: state, event, to });
      state = to;
      if (terminal.has(state)) events.push({ type: 'end', state });
      return { ok: true };
    }

    const { tool, operation, argsHash } = action;
    if (!validOperation(operation, argsHash)) return reject(type, 'invalid_operation');
    const rule = tools.get(tool);
    if (!rule || !permissions.get(state)?.has(tool)) return reject(type, 'tool_not_allowed');
    if (used.has(operation)) return reject(type, 'operation_used');
    const binding = approvals.get(operation);
    if ((binding && (binding.tool !== tool || binding.argsHash !== argsHash))
        || ((rule.approval === 'human' || rule.effect === 'irreversible') && binding?.decision !== 'granted')) {
      return reject(type, 'approval_required');
    }

    checkingPolicy = true;
    let allowed = false;
    try {
      const verdict = policy(Object.freeze({ tool, operation, argsHash, state, effect: rule.effect }));
      // A promise is never true, but a rejected one must not become an unhandled rejection.
      // A rejected verdict is not true, so it fails closed; there is nothing to report.
      if (typeof verdict?.then === 'function') { try { Promise.resolve(verdict).catch(() => {}); } catch { /* fail closed */ } }
      allowed = verdict === true;
    } catch {
      // A broken policy fails closed.
    } finally {
      checkingPolicy = false;
    }
    if (!allowed) return reject(type, 'policy_denied');

    used.add(operation);
    approvals.delete(operation);
    events.push({ type: 'authorized', tool, operation, argsHash, state });
    return { ok: true };
  }

  function approval(action) {
    if (checkingPolicy) return { ok: false, reason: 'policy_check_in_progress' };
    const stop = blocked();
    if (stop) return reject('approval', stop);
    const { type, tool, operation, argsHash } = action ?? {};
    if (type !== 'grant' && type !== 'deny') return reject('approval', 'unknown_decision');
    if (!validOperation(operation, argsHash)) return reject('approval', 'invalid_operation');
    const rule = tools.get(tool);
    if (!rule || (rule.approval !== 'human' && rule.effect !== 'irreversible')) {
      return reject('approval', 'tool_has_no_human_approval');
    }
    if (!permissions.get(state)?.has(tool)) return reject('approval', 'tool_not_allowed');
    if (used.has(operation)) return reject('approval', 'operation_used');
    const previous = approvals.get(operation);
    if (previous && (previous.tool !== tool || previous.argsHash !== argsHash)) {
      return reject('approval', 'approval_mismatch');
    }

    const decision = type === 'grant' ? 'granted' : 'denied';
    approvals.set(operation, { tool, argsHash, decision });
    events.push({ type: 'approval', tool, operation, argsHash, decision });
    return { ok: true };
  }

  return { dispatch, approval, trace: () => events.map(event => ({ ...event })) };
}

function emitGuard(ir) {
  const data = JSON.stringify(JSON.stringify(ir));
  return `'use strict';\n\n${createGuard.toString()}\n\nconst ir = JSON.parse(${data});\n\nmodule.exports = { createGuard: options => createGuard(ir, options), designHash: ir.designHash };\n`;
}

module.exports = { createGuard, emitGuard };
