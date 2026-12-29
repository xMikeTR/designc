const test = require('node:test');
const assert = require('node:assert/strict');
const { emitP } = require('../agent-assurance/p.cjs');
const PModel = require('../renderer/pmodel.js');

const kinds = ['legal_transitions', 'allowed_tools', 'human_approval', 'step_budget', 'no_after_terminal'];
const hostileLabel = 'write" ?>\n}\nmachine Injected {}\u2028東京';
const ir = {
  schema: 'designc.agent.behaviour.ir/1',
  agentId: hostileLabel,
  autonomy: 'approve-writes',
  initial: 'draft',
  terminal: ['done'],
  maxSteps: 4,
  states: [{ id: 'draft', tools: ['read', hostileLabel] }, { id: 'done', tools: [] }],
  transitions: [{ from: 'draft', event: hostileLabel, to: 'done' }],
  tools: [
    { id: 'read', other: 'Store', effect: 'read', approval: 'none' },
    { id: hostileLabel, other: 'Store', effect: 'write', approval: 'human' },
  ],
  properties: kinds.map(kind => ({ id: 'test-' + kind, kind })),
  designHash: 'revision',
};

function byPath(files, path) {
  const found = files.find(file => file.path === 'p/' + path);
  assert.ok(found, path);
  return found.text;
}

test('experimental P project is deterministic and references only generated files', () => {
  const files = emitP(ir);
  assert.deepEqual(files, emitP(structuredClone(ir)));
  assert.equal(files.length, 5);
  const project = byPath(files, 'AgentBehaviour.pproj');
  const references = [...project.matchAll(/<PFile>\.\/(.*?)<\/PFile>/g)].map(match => match[1]);
  assert.deepEqual(references.map(path => 'p/' + path), files.slice(1).map(file => file.path));
  const parsed = PModel.read(files);
  assert.deepEqual(parsed.tests.map(item => item.name), ['tcBoundedAgentSafety']);
  assert.deepEqual(parsed.specs.map(item => item.name), ['AgentSafety']);
  assert.deepEqual(parsed.machines.map(item => item.name).sort(),
    ['AdversarialProposer', 'AssuranceDriver', 'SimulatedGuard', 'TrustedAuthority']);
});

test('labels stay in escaped comments and property references stay attached to assertions', () => {
  const files = emitP(ir);
  const events = byPath(files, 'PSrc/Events.p');
  assert.match(events, /\/\/ eventId 0 = "write\\" \?>\\n\}\\nmachine Injected \{\}\\u2028\\u6771\\u4eac"/);
  assert.ok(!files.some(file => file.text.split('\n').includes('machine Injected {}')));
  const safety = byPath(files, 'PSpec/Safety.p');
  for (const kind of kinds) {
    assert.ok(safety.includes(`// Property "test-${kind}" checks "${kind}".`));
    assert.match(safety, new RegExp(`assert [^\n]+, "${kind}(?:[:"])`));
  }
  assert.match(safety, /legalTransitions \+= \(\(source = 0, eventId = 0, target = 1\)\);/);
  assert.match(safety, /allowedInvocations \+= \(\(position = 0, toolId = 1\)\);/);
  assert.match(safety, /humanTools \+= \(1\);/);
  assert.match(safety, /terminalPositions \+= \(1\);/);
});

test('generated environment represents denied and mismatched approvals, replay and over-budget proposals', () => {
  const files = emitP(ir);
  const model = byPath(files, 'PSrc/Model.p');
  const proposer = model.split('\nmachine TrustedAuthority')[0];
  assert.match(proposer, /choose\(2\).*choose\(3\).*choose\(2\)/);
  assert.doesNotMatch(proposer, /eTrusted|eHumanGranted|eHumanDenied|ePolicyDecision/);
  assert.match(model, /announce eTrustedGrant, intent;[\s\S]+announce eTrustedDeny, intent;/);
  assert.match(model, /allowed = \$/);
  assert.match(model, /return bindings\[intent\.slot\] == intent;/);
  assert.match(model, /!\(intent\.slot in spentSlots\)/);
  assert.match(model, /attempted >= 4/);
  assert.match(byPath(files, 'PTst/Tests.p'), /rounds >= 8/);
  const safety = byPath(files, 'PSpec/Safety.p');
  assert.match(safety, /eTrustedPolicyResult, eAuthorizedTransition, eAuthorizedTool/);
  assert.match(safety, /lastPolicy\.intent == intent/);
  assert.match(safety, /approvalBySlot\[intent\.slot\]\.intent == intent/);
  assert.match(safety, /!\(intent\.slot in usedSlots\)/);
  assert.match(safety, /steps <= 4/);
});

test('terminal-only models generate valid fallbacks for empty transition and tool domains', () => {
  const files = emitP({
    ...ir,
    initial: 'done',
    states: [{ id: 'done', tools: [] }],
    transitions: [],
    tools: [],
  });
  const model = byPath(files, 'PSrc/Model.p');
  assert.match(model, /send guard, eTryTransition, choose\(1\);/);
  assert.match(model, /toolId = choose\(1\)/);
  assert.match(model, /fun ResolveTransition\(eventId: int\): int \{\s+return -1;/);
  assert.match(model, /fun ToolAllowed\(toolId: int\): bool \{\s+return false;/);
  assert.match(model, /fun RequiresHuman\(toolId: int\): bool \{\s+return false;/);
});
