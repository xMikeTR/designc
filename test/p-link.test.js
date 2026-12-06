const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Core = require('../renderer/core.js');
const PModel = require('../renderer/pmodel.js');

// Slice 1 of the P link: a criterion verified by p names a P test case and the P events it covers; the gate checks them statically.
const bookings = { path: 'behaviour/bookings-writes.p', text: fs.readFileSync(__dirname + '/../sample-registry/behaviour/bookings-writes.p', 'utf8') };
const pproj = { path: 'behaviour/Bookings.pproj', text: fs.readFileSync(__dirname + '/../sample-registry/behaviour/Bookings.pproj', 'utf8') };
const PRun = require('../renderer/prun.js');
// Slice 2: a p criterion also needs a passing run recorded against the current files (test/p-run.test.js tests each case).
const ran = a => ({ kind: 'check', criterion: 'AC-p', check: 'p compile && p check -tc tcOptimistic -s 1000', outcome: 'pass', source: 'local', p_hash: PRun.plan(a, [bookings, pproj]).hash, _ts: 5 });
const dsl = 'workspace "B" { model { s = softwareSystem "Bookings" { api = container "Bookings API" "" "C#" } } }';
const pAc = (o = {}) => ({ id: 'AC-p', requirement: 'R-1', verified_by: ['p'], p: { test: 'tcOptimistic', events: ['eCommitted'] }, cases: [{ given: 'two writers', then: 'no update is lost' }], _path: 'acceptance/AC-p.yaml', ...o });
const gate = (acceptance, behaviour = [bookings, pproj]) => Core.gate({ model: Core.parse(dsl), diags: [], decisions: [], requirements: [{ id: 'R-1', elements: ['Bookings API'] }, { id: 'R-2', elements: ['Bookings API'] }], ledger: acceptance.filter(a => a && a.id === 'AC-p' && a.p && a.p.test === 'tcOptimistic').map(ran), acceptance, behaviour });
const scoped = (g, req = 'R-1') => Core.scopedGate(g, { model: Core.parse(dsl), elements: ['Bookings API'], requirement: req, decisions: [] }).clauses.map(c => c.text);

test('PModel.read lists events, machines, spec monitors and test cases of the fixture, with lines', () => {
  const m = PModel.read([bookings, { path: 'behaviour/x.pproj', text: '<Project><ProjectName>Bookings</ProjectName><InputFiles><PFile>./bookings-writes.p</PFile></InputFiles></Project>' }]);
  assert.deepEqual(m.events.map(e => e.name), ['eRead', 'eReadResp', 'eWrite', 'eWriteResp', 'eCommitted']);
  assert.deepEqual(m.machines.map(e => e.name), ['BookingsDb', 'Writer', 'NoControl', 'Optimistic']);
  assert.deepEqual(m.specs.map(e => e.name), ['NoLostUpdate']);
  assert.deepEqual(m.tests.map(e => e.name), ['tcNoControl', 'tcOptimistic']);
  assert.deepEqual(m.events.find(e => e.name === 'eCommitted'), { name: 'eCommitted', path: 'behaviour/bookings-writes.p', line: 9 });
  assert.deepEqual(m.projects, [{ path: 'behaviour/x.pproj', name: 'Bookings', files: ['./bookings-writes.p'] }]);
});

test('PModel.read ignores comments and strings and never throws', () => {
  const m = PModel.read([{ path: 'a.p', text: '// event eNo: int;\n/* event eNo2;\n machine X */\nevent eYes: int; var s: string = "event eStr";\n' }, null, { path: 'b.p', text: null }, { path: 1 }, { path: 'c.p', text: '\u0000"unterminated /* ' }]);
  assert.deepEqual(m.events, [{ name: 'eYes', path: 'a.p', line: 4 }]);
  assert.deepEqual(PModel.read(undefined), { events: [], machines: [], specs: [], tests: [], projects: [] });
  assert.equal(PModel.link(null), null);
  assert.equal(PModel.link({ verified_by: ['api'] }), null);
});

test('a linked p criterion adds no clause', () => {
  const g = gate([pAc()]);
  assert.deepEqual(g.clauses, []);
  assert.deepEqual(g.scopedOnly.map(c => c.text), ['R-2 has no acceptance criteria']);
  assert.deepEqual(scoped(g), []);
});

test('a p criterion with no p block, no test, or a test that is not found blocks only its requirement', () => {
  for (const [p, re] of [[undefined, /AC-p: verified_by p needs p: \{test, events\}/], [{ events: ['eCommitted'] }, /AC-p: verified_by p needs p\.test/], [{ test: 'tcNope' }, /AC-p: P test case "tcNope" is not declared/]]) {
    const ac = pAc({ p }); if (p === undefined) delete ac.p;
    const g = gate([ac]);
    assert.equal(g.ready, true, 'the project-wide gate is unchanged');
    assert.ok(scoped(g).some(t => re.test(t)), String(re));
    assert.ok(!scoped(g, 'R-2').some(t => /AC-p/.test(t)));
    assert.ok(g.scopedOnly.every(c => c.kind === 'acceptance' && c.requirement));
  }
});

test('an event the P model does not declare, and a p.events that is not a list, are clauses', () => {
  assert.ok(scoped(gate([pAc({ p: { test: 'tcOptimistic', events: ['eCommitted', 'eGhost'] } })])).includes('AC-p: P event "eGhost" is not declared in behaviour/*.p'));
  assert.ok(scoped(gate([pAc({ p: { test: 'tcOptimistic', events: 'eCommitted' } })])).some(t => /p\.events must be a list/.test(t)));
});

test('with no behaviour files at all the link is a clause, and a non-p criterion needs no p block', () => {
  assert.ok(scoped(gate([pAc()], [])).some(t => /tcOptimistic.*not declared/.test(t)));
  assert.deepEqual(scoped(gate([pAc({ verified_by: ['api'], p: undefined })])), []);
});

test('handover.yaml lists the linked P test cases', () => {
  const plan = Core.handoverPlan({ date: '2026-12-06', now: '2026-12-06T09:00:00.000Z', by: 'm', model: { path: 'model/workspace.dsl', text: 'workspace {}' }, behaviour: [bookings, pproj],
    acceptance: [{ path: 'acceptance/AC-p.yaml', text: 'id: AC-p\n' }], criteria: [pAc(), pAc({ id: 'AC-other', _path: 'acceptance/AC-other.yaml' })] });
  const y = plan.files.find(f => /handover\.yaml$/.test(f.path)).text;
  assert.match(y, /^p_tests: \[\{"criterion":"AC-p","test":"tcOptimistic","events":\["eCommitted"\],"file":"behaviour\/bookings-writes\.p","pproj":"behaviour\/Bookings\.pproj"\}\]$/m);
  assert.doesNotMatch(y, /AC-other/);
  assert.doesNotMatch(Core.handoverPlan({ date: '2026-12-06', now: 'n', by: 'm', model: { path: 'model/workspace.dsl', text: 'workspace {}' } }).files.find(f => /handover\.yaml$/.test(f.path)).text, /p_tests/);
});
