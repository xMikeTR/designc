'use strict';

const paths = {
  project: 'p/AgentBehaviour.pproj',
  events: 'p/PSrc/Events.p',
  model: 'p/PSrc/Model.p',
  safety: 'p/PSpec/Safety.p',
  tests: 'p/PTst/Tests.p',
};

// Keep design labels out of P identifiers, literals and XML. Escape every
// non-ASCII code unit, including Unicode line breaks, inside mapping comments.
const commentValue = value => JSON.stringify(value).replace(/[^\x20-\x7e]/g, ch =>
  '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
const ids = values => new Map(values.map((value, index) => [value, index]));
const indexComment = (kind, values) => [...values].map(([value, index]) =>
  `// ${kind} ${index} = ${commentValue(value)}\n`).join('');

function emitP(ir) {
  const states = ids(ir.states.map(state => state.id));
  const events = ids([...new Set(ir.transitions.map(transition => transition.event))]);
  const tools = ids(ir.tools.map(tool => tool.id));
  const initial = states.get(ir.initial);
  const terminal = ir.terminal.map(state => states.get(state));
  const transitions = ir.transitions.map(({ from, event, to }) =>
    [states.get(from), events.get(event), states.get(to)]);
  const allowedTools = ir.states.flatMap(state =>
    state.tools.map(tool => [states.get(state.id), tools.get(tool)]));
  const humanTools = ir.tools.filter(tool => tool.approval === 'human').map(tool => tools.get(tool.id));
  const propertyComments = ir.properties.map(property =>
    `// Property ${commentValue(property.id)} checks ${commentValue(property.kind)}.\n`).join('');

  const project = `<Project>
  <ProjectName>AgentBehaviour</ProjectName>
  <InputFiles>
    <PFile>./PSrc/Events.p</PFile>
    <PFile>./PSrc/Model.p</PFile>
    <PFile>./PSpec/Safety.p</PFile>
    <PFile>./PTst/Tests.p</PFile>
  </InputFiles>
  <OutputDir>./PGenerated</OutputDir>
</Project>
`;
  const eventFile = `// Generated experimental bounded protocol model for ${commentValue(ir.agentId)}.
// Design revision ${commentValue(ir.designHash)}.
${indexComment('position', states)}${indexComment('eventId', events)}${indexComment('toolId', tools)}// The first unmapped eventId and toolId stand for unknown names.
// Slots 0/1 stand for operation IDs. Argument values 0/1 represent equality only.
// These events are local to this P project. There is no runtime trace adapter.

type tInvocation = (slot: int, toolId: int, argsValue: int);
type tTransition = (source: int, eventId: int, target: int);
type tToolAtPosition = (position: int, toolId: int);
type tPolicyDecision = (intent: tInvocation, allowed: bool);
type tHumanDecision = (intent: tInvocation, granted: bool);

event eNextProposal;
event eNextHumanDecision;
event eRoundDone;
event eTryTransition: int;
event eTryTool: tInvocation;
event eAskPolicy: tInvocation;
event ePolicyDecision: tPolicyDecision;
event eHumanGranted: tInvocation;
event eHumanDenied: tInvocation;

event eProposalStep;
event eTrustedGrant: tInvocation;
event eTrustedDeny: tInvocation;
event eTrustedPolicyResult: tPolicyDecision;
event eAuthorizedTransition: tTransition;
event eAuthorizedTool: tInvocation;
`;
  const model = `// One serialized run with one pending request. No tool implementations or effects.
// This is an abstraction of the protocol. It does not execute the JavaScript guard.
machine AdversarialProposer {
  var guard: machine;

  start state Ready {
    entry (destination: machine) { guard = destination; }
    on eNextProposal do {
      var proposed: tInvocation;
      announce eProposalStep;
      if ($) {
        send guard, eTryTransition, choose(${events.size + 1});
      } else {
        proposed = (slot = choose(2), toolId = choose(${tools.size + 1}), argsValue = choose(2));
        send guard, eTryTool, proposed;
      }
    }
  }
}

machine TrustedAuthority {
  var guard: machine;

  start state Ready {
    entry (destination: machine) { guard = destination; }
    on eNextHumanDecision do {
      var intent: tInvocation;
      intent = (slot = choose(2), toolId = choose(${tools.size + 1}), argsValue = choose(2));
      if ($) {
        announce eTrustedGrant, intent;
        send guard, eHumanGranted, intent;
      } else {
        announce eTrustedDeny, intent;
        send guard, eHumanDenied, intent;
      }
    }
    on eAskPolicy do (intent: tInvocation) {
      var result: tPolicyDecision;
      result = (intent = intent, allowed = $);
      announce eTrustedPolicyResult, result;
      send guard, ePolicyDecision, result;
    }
  }
}

machine SimulatedGuard {
  var driver: machine;
  var authority: machine;
  var position: int;
  var attempted: int;
  var bindings: map[int, tInvocation];
  var grantedSlots: set[int];
  var spentSlots: set[int];

  fun StartAttempt(): bool {
    if (attempted >= ${ir.maxSteps} || IsTerminal()) { return false; }
    attempted = attempted + 1;
    return true;
  }

  fun IsTerminal(): bool {
    return ${terminal.map(value => `position == ${value}`).join(' || ') || 'false'};
  }

  fun ResolveTransition(eventId: int): int {
${transitions.map(([from, event, to]) =>
    `    if (position == ${from} && eventId == ${event}) { return ${to}; }\n`).join('')}    return -1;
  }

  fun ToolAllowed(toolId: int): bool {
${allowedTools.map(([position, tool]) =>
    `    if (position == ${position} && toolId == ${tool}) { return true; }\n`).join('')}    return false;
  }

  fun RequiresHuman(toolId: int): bool {
    return ${humanTools.map(tool => `toolId == ${tool}`).join(' || ') || 'false'};
  }

  fun DoesNotConflict(intent: tInvocation): bool {
    if (!(intent.slot in bindings)) { return true; }
    return bindings[intent.slot] == intent;
  }

  fun RecordHumanDecision(intent: tInvocation, granted: bool) {
    if (IsTerminal() || attempted >= ${ir.maxSteps} || intent.slot in spentSlots) { return; }
    if (!RequiresHuman(intent.toolId) || !ToolAllowed(intent.toolId) || !DoesNotConflict(intent)) { return; }
    bindings[intent.slot] = intent;
    if (granted) {
      grantedSlots += (intent.slot);
    } else if (intent.slot in grantedSlots) {
      grantedSlots -= (intent.slot);
    }
  }

  start state Ready {
    entry (coordinator: machine) {
      driver = coordinator;
      authority = new TrustedAuthority(this);
      position = ${initial};
    }

    on eTryTransition do (eventId: int) {
      var nextPosition: int;
      if (StartAttempt()) {
        nextPosition = ResolveTransition(eventId);
        if (nextPosition >= 0) {
          announce eAuthorizedTransition, (source = position, eventId = eventId, target = nextPosition);
          position = nextPosition;
        }
      }
      send driver, eRoundDone;
    }

    on eTryTool do (intent: tInvocation) {
      if (StartAttempt() && ToolAllowed(intent.toolId) && !(intent.slot in spentSlots)) {
        if (DoesNotConflict(intent) && (!RequiresHuman(intent.toolId) || intent.slot in grantedSlots)) {
          send authority, eAskPolicy, intent;
          return;
        }
      }
      send driver, eRoundDone;
    }

    // Only the trusted authority sends this response. The driver serializes
    // rounds, so the response completes the current proposal.
    on ePolicyDecision do (decision: tPolicyDecision) {
      if (decision.allowed) {
        spentSlots += (decision.intent.slot);
        if (decision.intent.slot in bindings) { bindings -= (decision.intent.slot); }
        if (decision.intent.slot in grantedSlots) { grantedSlots -= (decision.intent.slot); }
        announce eAuthorizedTool, decision.intent;
      }
      send driver, eRoundDone;
    }

    on eNextHumanDecision do { send authority, eNextHumanDecision; }
    on eHumanGranted do (intent: tInvocation) {
      RecordHumanDecision(intent, true);
      send driver, eRoundDone;
    }
    on eHumanDenied do (intent: tInvocation) {
      RecordHumanDecision(intent, false);
      send driver, eRoundDone;
    }
  }
}
`;

  const safety = `// Independent safety monitor. Its tables come from the IR and it reconstructs
// position, steps, approvals and consumed slots from announcements.
${propertyComments}spec AgentSafety observes eProposalStep, eTrustedGrant, eTrustedDeny, eTrustedPolicyResult, eAuthorizedTransition, eAuthorizedTool {
  var position: int;
  var steps: int;
  var authorizedStep: int;
  var approvalBySlot: map[int, tHumanDecision];
  var usedSlots: set[int];
  var lastPolicy: tPolicyDecision;
  var hasPolicyResult: bool;
  var terminalPositions: set[int];
  var legalTransitions: set[tTransition];
  var allowedInvocations: set[tToolAtPosition];
  var humanTools: set[int];

  fun CheckActivity() {
    assert steps > authorizedStep && steps <= ${ir.maxSteps}, "step_budget";
    assert !(position in terminalPositions), "no_after_terminal";
    authorizedStep = steps;
  }

  fun ObserveDecision(intent: tInvocation, granted: bool) {
    var subject: tToolAtPosition;
    subject = (position = position, toolId = intent.toolId);
    if (steps >= ${ir.maxSteps} || position in terminalPositions || intent.slot in usedSlots) { return; }
    if (!(subject in allowedInvocations) || !(intent.toolId in humanTools)) { return; }
    if (intent.slot in approvalBySlot) {
      if (approvalBySlot[intent.slot].intent != intent) { return; }
    }
    approvalBySlot[intent.slot] = (intent = intent, granted = granted);
  }

  start state Watching {
    entry {
      position = ${initial};
${terminal.map(value => `      terminalPositions += (${value});\n`).join('')}${transitions.map(([from, event, to]) =>
    `      legalTransitions += ((source = ${from}, eventId = ${event}, target = ${to}));\n`).join('')}${allowedTools.map(([position, tool]) =>
    `      allowedInvocations += ((position = ${position}, toolId = ${tool}));\n`).join('')}${humanTools.map(tool =>
    `      humanTools += (${tool});\n`).join('')}    }
    on eProposalStep do {
      steps = steps + 1;
      hasPolicyResult = false;
    }
    on eTrustedGrant do (intent: tInvocation) {
      ObserveDecision(intent, true);
    }
    on eTrustedDeny do (intent: tInvocation) {
      ObserveDecision(intent, false);
    }
    on eTrustedPolicyResult do (result: tPolicyDecision) {
      hasPolicyResult = true;
      lastPolicy = result;
    }
    on eAuthorizedTransition do (transition: tTransition) {
      CheckActivity();
      assert transition.source == position && transition in legalTransitions, "legal_transitions";
      position = transition.target;
    }
    on eAuthorizedTool do (intent: tInvocation) {
      var proposedAt: tToolAtPosition;
      CheckActivity();
      proposedAt = (position = position, toolId = intent.toolId);
      assert proposedAt in allowedInvocations, "allowed_tools";
      assert hasPolicyResult && lastPolicy.allowed && lastPolicy.intent == intent, "trusted policy must allow this invocation";
      assert !(intent.slot in usedSlots), "operation slot already used";
      usedSlots += (intent.slot);
      if (intent.slot in approvalBySlot) {
        assert approvalBySlot[intent.slot].intent == intent, "human_approval: decision binds a different invocation";
      }
      if (intent.toolId in humanTools) {
        assert intent.slot in approvalBySlot, "human_approval: no matching grant";
        assert approvalBySlot[intent.slot].granted, "human_approval: authority denied this invocation";
      }
      if (intent.slot in approvalBySlot) { approvalBySlot -= (intent.slot); }
    }
  }
}
`;
  const tests = `// The rounds leave room for proposals after the step budget is exhausted.
// Trust decisions are bounded too. A finite scenario makes no liveness claim.
machine AssuranceDriver {
  var guard: machine;
  var proposer: machine;
  var rounds: int;

  fun NextRound() {
    if (rounds >= ${ir.maxSteps + 4}) { return; }
    rounds = rounds + 1;
    if ($) {
      send proposer, eNextProposal;
    } else {
      send guard, eNextHumanDecision;
    }
  }

  start state Running {
    entry {
      guard = new SimulatedGuard(this);
      proposer = new AdversarialProposer(guard);
      NextRound();
    }
    on eRoundDone do { NextRound(); }
  }
}

test tcBoundedAgentSafety [main = AssuranceDriver]: assert AgentSafety in { AssuranceDriver, AdversarialProposer, SimulatedGuard, TrustedAuthority };
`;
  return [
    { path: paths.project, text: project },
    { path: paths.events, text: eventFile },
    { path: paths.model, text: model },
    { path: paths.safety, text: safety },
    { path: paths.tests, text: tests },
  ];
}

module.exports = { emitP };
