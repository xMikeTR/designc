// The P gate: schedule counts in decision checks, d.p.machine, proofs that go stale with the design, the liveness nudge.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const PModel = require('../renderer/pmodel.js');
const PRun = require('../renderer/prun.js');
const PGate = require('../renderer/pgate.js');
const DslAssist = require('../renderer/dsl-assist.js');

const P_SAFE = `event eReq: int; event eDone: int;
machine Db { start state S { on eReq do (v: int) { announce eDone, v; } } }
machine Writer { start state S {} }
spec Safe observes eDone { start state W { on eDone do (v: int) { assert v >= 0; } } }
test tcOne [main = Db]: assert Safe in { Db };`;
const P_LIVE = P_SAFE.replace('spec Safe', 'spec Live observes eDone { start hot state H { on eDone goto C; } cold state C {} }\nspec Safe');
const PPROJ = '<Project><ProjectName>X</ProjectName><InputFiles><PFile>./m.p</PFile></InputFiles></Project>';
const files = p => [{ path: 'behaviour/X.pproj', text: PPROJ }, { path: 'behaviour/m.p', text: p }];
const DSL = (extra = '', relProps = '"d.interaction" "async" "d.retry" "fixed"') => `workspace { model {
  sys = softwareSystem "Shop" {
    db = container "Bookings Db" { properties { "d.p.machine" "Db, Writer" ${extra} } }
    app = container "App" { properties { "d.p.machine" "Writer" } }
    other = container "Other"
  }
  app -> db "writes" { properties { ${relProps} } }
  other -> db "reads"
} }`;
const crit = { id: 'AC-1', requirement: 'R1', cases: [{}], verified_by: ['p'], p: { test: 'tcOne', events: ['eReq'] } };
const hashOf = (dsl, p = P_SAFE) => { const m = Core.parse(dsl); return PRun.plan(crit, files(p), Core.pSlice(m)).hash; };

test('schedule lint: no -s, too few, enough, other tools', () => {
  const dec = checks => [{ id: 'D1', status: 'bound', checks }];
  const f = checks => PGate.scheduleProblems(dec(checks), PRun.SCHEDULES);
  assert.equal(f(['cd behaviour && p compile >/dev/null && p check -tc tcOne']).length, 1);
  assert.match(f(['p check -tc tcOne'])[0].text, /no -s.*one schedule.*Add -s 1000/);
  assert.match(f(['p check -tc tcOne -s 10'])[0].text, /-s 10, fewer than 1000.*Use -s 1000/);
  assert.match(f(['p check -tc tcOne --schedules=5'])[0].text, /-s 5/);
  assert.equal(f(['p check -tc tcOne -s 1000', { run: 'p check -tc a --schedules 2000' }, 'npm test', 'p compile']).length, 0);
  assert.equal(f(['p check -tc a -s 1000 && p check -tc b']).length, 1);
  assert.equal(PGate.scheduleProblems([{ id: 'D2', status: 'superseded', checks: ['p check -tc a'] }], 1000).length, 0);
});

test('schedule lint reaches the gate as a warning that does not block', () => {
  const m = Core.parse(DSL());
  const g = Core.gate({ model: m, diags: [], decisions: [{ id: 'D1', status: 'bound', effect: 'fix', checks: ['p check -tc tcOne -s 10'] }], requirements: [], ledger: [], behaviour: files(P_LIVE) });
  const w = g.warnings.filter(x => x.kind === 'p');
  assert.equal(w.length, 1); assert.equal(w[0].decision, 'D1');
  assert.equal(g.clauses.filter(c => c.kind === 'p').length, 0);
});

test('d.p.machine is a known element property and is in completions', () => {
  assert.equal(Core.check(Core.parse(DSL())).filter(f => f.code === 'DC000').length, 0);
  assert.ok(DslAssist.props().some(p => p[0] === 'd.p.machine' && p[1] === 'element'));
  const bad = Core.check(Core.parse(DSL().replace('"d.p.machine" "Writer"', '"d.p.machine" "Writer"').replace('container "Other"', 'container "Other" { properties { "d.p.machine" "A" } }')));
  assert.equal(bad.filter(f => f.code === 'DC000').length, 0);
});

test('d.p.machine naming an undeclared machine is a warning; declared ones and no behaviour files are quiet', () => {
  const run = (dsl, beh) => Core.gate({ model: Core.parse(dsl), diags: [], decisions: [], requirements: [], ledger: [], behaviour: beh }).warnings.filter(x => x.kind === 'p' && x.code === 'machine');
  assert.equal(run(DSL(), files(P_LIVE)).length, 0);
  const w = run(DSL().replace('"Db, Writer"', '"Db, Ghost"'), files(P_LIVE));
  assert.equal(w.length, 1); assert.match(w[0].text, /Bookings Db.*"Ghost".*not declared in behaviour/);
  assert.equal(run(DSL().replace('"Db, Writer"', '"Ghost"'), []).length, 0);
});

test('hash: no d.p.machine hashes exactly as before; mapped design changes make it stale', () => {
  const plain = Core.parse('workspace { model { s = softwareSystem "S" { a = container "A" } } }');
  const before = PRun.plan(crit, files(P_SAFE)).hash;
  assert.equal(PRun.plan(crit, files(P_SAFE), Core.pSlice(plain)).hash, before);
  assert.equal(PRun.plan(crit, files(P_SAFE), Core.pSlice(null)).hash, before);
  assert.equal(PRun.plan(crit, files(P_SAFE), () => '').hash, before);
  assert.notEqual(hashOf(DSL()), before);
  assert.equal(hashOf(DSL()), hashOf(DSL())); // stable
  // element property, relationship property, relationship added: all change it
  assert.notEqual(hashOf(DSL('"d.instances" "2"')), hashOf(DSL()));
  assert.notEqual(hashOf(DSL('', '"d.interaction" "async" "d.retry" "backoff"')), hashOf(DSL()));
  assert.notEqual(hashOf(DSL().replace('other -> db "reads"', 'other -> db "reads"\n  app -> other "calls"')), hashOf(DSL()));
  // ignored: rationale, and an element mapped to no machine of this project
  assert.equal(hashOf(DSL('"d.why" "because"')), hashOf(DSL()));
  assert.equal(hashOf(DSL().replace('container "Other"', 'container "Other" { properties { "d.instances" "9" } }')), hashOf(DSL()));
  // a relationship touching a mapped element counts even when the other end is not mapped
  assert.notEqual(hashOf(DSL().replace('other -> db "reads"', 'other -> db "reads" { properties { "d.timeout" "5" } }')), hashOf(DSL()));
  // P files still count
  assert.notEqual(hashOf(DSL(), P_LIVE), hashOf(DSL()));
});

test('a criterion proof goes stale when a mapped element changes, and not otherwise', () => {
  const m0 = Core.parse(DSL()), h0 = PRun.plan(crit, files(P_SAFE), Core.pSlice(m0)).hash;
  const ledger = [{ kind: 'check', criterion: 'AC-1', outcome: 'pass', p_hash: h0, _ts: 1 }];
  const inputs = { acceptance: [crit], requirements: [{ id: 'R1' }], behaviour: files(P_SAFE), ledger };
  assert.deepEqual(PRun.clauses({ ...inputs, slice: Core.pSlice(m0) }), []);
  assert.equal(PRun.state(crit, files(P_SAFE), ledger, Core.pSlice(m0)), 'pass');
  const m1 = Core.parse(DSL('"d.instances" "3"'));
  const c = Core.pClauses({ ...inputs, design: m1 });
  assert.equal(c.length, 1); assert.match(c[0].text, /design elements mapped to its machines \(d\.p\.machine\) changed since P test case tcOne last passed/);
  assert.equal(PRun.state(crit, files(P_SAFE), ledger, Core.pSlice(m1)), 'stale');
  assert.deepEqual(Core.pClauses({ ...inputs, design: m0 }), []);
  // an old record made before d.p.machine, on a model that does not use it, stays fresh
  const plain = Core.parse('workspace { model { s = softwareSystem "S" } }');
  const old = [{ kind: 'check', criterion: 'AC-1', outcome: 'pass', p_hash: PRun.plan(crit, files(P_SAFE)).hash, _ts: 1 }];
  assert.deepEqual(Core.pClauses({ ...inputs, ledger: old, design: plain }), []);
});

test('idempotent model proof: the plan hash moves with the mapped design', () => {
  const idem = { id: 'Bookings Db idempotent', verified_by: ['p'], p: { test: 'tcOne' } };
  const h = dsl => PRun.plan(idem, files(P_SAFE), Core.pSlice(Core.parse(dsl))).hash;
  assert.notEqual(h(DSL()), h(DSL('"d.idempotent" "yes"')));
  assert.equal(h(DSL()), PRun.plan(idem, files(P_SAFE), Core.pSlice(Core.parse(DSL()))).hash);
});

test('pmodel records hot states and observed events', () => {
  const m = PModel.read(files(P_LIVE));
  const live = m.specs.find(s => s.name === 'Live'), safe = m.specs.find(s => s.name === 'Safe');
  assert.equal(live.hot, true); assert.deepEqual(live.observes, ['eDone']);
  assert.equal(safe.hot, false);
  for (const form of ['hot start state H {}', 'start hot state H {}', 'hot state H {}']) assert.equal(PModel.read(files(`spec L observes eX { ${form} }`)).specs[0].hot, form !== '' , form);
  assert.equal(PModel.read(files('spec L observes eX { // hot state\n start state H { entry { print "hot state"; } } }')).specs[0].hot, false);
});

test('liveness nudge', () => {
  const run = (dsl, beh) => PGate.livenessProblems(Core.parse(dsl), PModel.read(beh));
  const w = run(DSL(), files(P_SAFE));
  assert.equal(w.length, 1); assert.match(w[0].text, /App -> Shop\/Bookings Db.*no spec in behaviour\/\*\.p has a hot state.*only safety is checked.*hot state/);
  assert.equal(run(DSL(), files(P_LIVE)).length, 0);
  // specs but no hot state, nothing retries: the general note
  assert.match(run(DSL('', '"d.interaction" "async"'), files(P_SAFE))[0].text, /have no hot state/);
  // no specs at all: not this nudge's business
  assert.equal(run(DSL(), files('machine Db { start state S {} }')).length, 0);
  // a hot spec that does not observe the relationship's event
  const withMsg = DSL('', '"d.interaction" "async" "d.delivery" "at-least-once" "d.message" "Other"');
  assert.match(run(withMsg, files(P_LIVE))[0].text, /no spec with a hot state observes it/);
  assert.equal(run(withMsg.replace('"Other"', '"Done"').replace('"d.message" "Other"', '"d.message" "Done"'), files(P_LIVE)).length, 0);
  // never blocking
  const g = Core.gate({ model: Core.parse(DSL()), diags: [], decisions: [], requirements: [], ledger: [], behaviour: files(P_SAFE) });
  assert.equal(g.warnings.filter(x => x.code === 'liveness').length, 1);
  assert.ok(!g.clauses.some(c => c.kind === 'p'));
});
