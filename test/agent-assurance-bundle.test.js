'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { compileBundle, writeBundle, readInputs } = require('../agent-assurance/compile.cjs');
const { simulate, counterexample } = require('../agent-assurance/run.cjs');
const fixture = path.join(__dirname, '../demo/agent-assurance');
const inputs = () => readInputs({ model: path.join(fixture,'workspace.dsl'), behaviour: path.join(fixture,'behaviour.json') });
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

test('existing designc handover compiler feeds deterministic standalone assurance artifacts', () => {
  const {agents, behaviour} = inputs();
  const bundle = compileBundle(agents, behaviour);
  assert.deepEqual(bundle.files, compileBundle(agents, behaviour).files);
  assert.equal(bundle.ir.agentId, 'Fares Platform/Booking Assistant');
  assert.equal(bundle.ir.tools.find(t => t.id === 'commit').approval, 'human');
  assert.match(bundle.ir.designHash, /^[a-f0-9]{64}$/);
  const manifest = JSON.parse(bundle.files.find(f => f.path === 'manifest.json').text);
  for (const f of bundle.files.filter(f => f.path !== 'manifest.json')) assert.equal(manifest.files[f.path], sha(f.text));
  assert.equal(manifest.advisory, true);
});

test('generated guard artifact replays every generated scenario and independent checker catches missing approval', () => {
  const {agents, behaviour} = inputs();
  const bundle = compileBundle(agents, behaviour);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-agent-assurance-'));
  const out = path.join(root, 'generated');
  try {
    writeBundle(bundle, out);
    assert.throws(() => writeBundle(bundle, out), /EEXIST/);
    const generated = require(path.join(out, 'guard.cjs'));
    assert.equal(generated.designHash, bundle.ir.designHash);
    const results = simulate(bundle.ir, bundle.scenarios, () => generated.createGuard({policy: () => true}));
    for (const result of results) assert.equal(result.ok, true, JSON.stringify(result));
    // Cover every declared transition and tool at least once; negative cases are separately generated.
    const allTransitions = results.flatMap(r => r.check.coverage.transitions);
    for (const edge of bundle.ir.transitions) assert.ok(allTransitions.some(t => t.from === edge.from && t.event === edge.event && t.to === edge.to));
    for (const tool of bundle.ir.tools) assert.ok(results.some(r => r.check.coverage.tools.includes(tool.id)));
    const mutation = counterexample(bundle.ir, results);
    assert.equal(mutation.detected, true);
    assert.ok(mutation.violations.some(v => v.property === 'FreshApproval'));
    // Generated guard refuses all tools unless a trusted authority callback explicitly allows them.
    const guard = generated.createGuard();
    assert.equal(guard.dispatch({type:'invoke',tool:'preview',operation:'O1',argsHash:'a'.repeat(64)}).ok, false);
  } finally { fs.rmSync(root, {recursive:true,force:true}); }
});

test('model change invalidates every artifact identity and rejects an irreversible call without human approval', () => {
  const {agents, behaviour} = inputs();
  const original = compileBundle(agents, behaviour);
  const modified = structuredClone(agents);
  modified.agents[0].maxSteps -= 1;
  const changed = compileBundle(modified, behaviour);
  assert.notEqual(changed.ir.designHash, original.ir.designHash);
  modified.agents[0].tools.find(t => t.other.endsWith('Fares API')).approval = 'none';
  assert.throws(() => compileBundle(modified, behaviour), /human|irreversible|approval/i);
});

test('simulate requires each action to leave its matching trace event, so a silent guard fails', () => {
  const { agents, behaviour } = inputs();
  const bundle = compileBundle(agents, behaviour);
  const { createGuard } = require('../agent-assurance/guard.cjs');
  assert.ok(simulate(bundle.ir, bundle.scenarios).every(r => r.ok && r.correlated));
  // Right answers, but only the start event is ever recorded.
  const silent = () => {
    const real = createGuard(bundle.ir, { policy: () => true });
    return { dispatch: a => real.dispatch(a), approval: a => real.approval(a), trace: () => [real.trace()[0]] };
  };
  const results = simulate(bundle.ir, bundle.scenarios, silent);
  assert.ok(results.some(r => !r.ok && r.correlated === false));
  // Authorization telemetry dropped: the answer says ok but no authorized event exists.
  const dropAuthorized = () => {
    const real = createGuard(bundle.ir, { policy: () => true });
    return { dispatch: a => real.dispatch(a), approval: a => real.approval(a), trace: () => real.trace().filter(e => e.type !== 'authorized') };
  };
  assert.ok(simulate(bundle.ir, bundle.scenarios, dropAuthorized).some(r => !r.ok));
  // No counterexample from a run with no authorized human tool is not a pass.
  assert.equal(counterexample(bundle.ir, simulate(bundle.ir, bundle.scenarios, silent)), null);
});

test('simulate rejects a second outcome for one action and survives a malformed trace entry', () => {
  const { agents, behaviour } = inputs();
  const bundle = compileBundle(agents, behaviour);
  const { createGuard } = require('../agent-assurance/guard.cjs');
  const extra = make => () => {
    const real = createGuard(bundle.ir, { policy: () => true }), added = [];
    const wrap = m => a => { const r = real[m](a); if (r.ok) { const e = make(real.trace()); if (e !== undefined) added.push(e); } return r; };
    return { dispatch: wrap('dispatch'), approval: wrap('approval'), trace: () => [...real.trace(), ...added] };
  };
  // A second authorization with a distinct operation sits beside the requested outcome.
  const doubled = simulate(bundle.ir, bundle.scenarios, extra(t => { const e = [...t].reverse().find(x => x.type === 'authorized'); return e && { ...e, operation: 'other-op' }; }));
  assert.ok(doubled.some(r => !r.ok && r.correlated === false));
  // A null entry must fail the scenario, not throw.
  const malformed = simulate(bundle.ir, bundle.scenarios, extra(() => null));
  assert.ok(malformed.some(r => !r.ok && r.correlated === false));
});

test('simulate rejects a step emitted after a rejection, so it cannot be borrowed by the next action', () => {
  const { agents, behaviour } = inputs();
  const bundle = compileBundle(agents, behaviour);
  const { createGuard } = require('../agent-assurance/guard.cjs');
  const faulty = () => {
    const real = createGuard(bundle.ir, { policy: () => true }); let at = null;
    const wrap = m => a => { const r = real[m](a); if (!r.ok && at === null) at = real.trace().length; return r; };
    const trace = () => { const t = [...real.trace()]; if (at !== null) t.splice(at, 0, { type: 'step', count: 999 }); return t; };
    return { dispatch: wrap('dispatch'), approval: wrap('approval'), trace };
  };
  const results = simulate(bundle.ir, bundle.scenarios, faulty);
  const rejecting = bundle.scenarios.scenarios.filter(s => s.expect.includes(false)).map(s => s.id);
  assert.ok(rejecting.length > 0);
  assert.ok(results.filter(r => rejecting.includes(r.id)).every(r => r.correlated === false));
  assert.ok(simulate(bundle.ir, bundle.scenarios).every(r => r.correlated));
});
