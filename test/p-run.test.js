const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Core = require('../renderer/core.js');
const PRun = require('../renderer/prun.js');
const Ledger = require('../renderer/ledger.js');

// Slice 2 of the P link: what to run for a criterion (pure), what the ledger says about it, and the gate clauses.
const read = f => fs.readFileSync(__dirname + '/../sample-registry/behaviour/' + f, 'utf8');
const bookings = { path: 'behaviour/bookings-writes.p', text: read('bookings-writes.p') };
const pproj = { path: 'behaviour/Bookings.pproj', text: read('Bookings.pproj') };
const files = [bookings, pproj];
const dsl = 'workspace "B" { model { s = softwareSystem "Bookings" { api = container "Bookings API" "" "C#" } } }';
const ac = (o = {}) => ({ id: 'AC-p', requirement: 'R-1', verified_by: ['p'], p: { test: 'tcOptimistic', events: ['eCommitted'] }, cases: [{ given: 'a', then: 'b' }], _path: 'acceptance/AC-p.yaml', ...o });
const gate = (ledger, behaviour = files, acceptance = [ac()]) => Core.gate({ model: Core.parse(dsl), diags: [], decisions: [], requirements: [{ id: 'R-1', elements: ['Bookings API'] }], ledger, acceptance, behaviour });
const scoped = g => g.scopedOnly.map(c => c.text);
const hash = PRun.plan(ac(), files).hash;
const run = (o = {}) => ({ kind: 'check', criterion: 'AC-p', check: 'p compile && p check -tc tcOptimistic -s 1000', outcome: 'pass', source: 'local', p_hash: hash, _ts: 10, ...o });

test('plan: compile then check the test case, in the folder of the .pproj that lists the file', () => {
  const p = PRun.plan(ac(), files);
  assert.equal(p.cwd, 'behaviour');
  assert.equal(p.pproj, 'behaviour/Bookings.pproj');
  assert.deepEqual(p.commands, ['p compile', 'p check -tc tcOptimistic -s 1000']);
  assert.equal(p.command, 'p compile && p check -tc tcOptimistic -s 1000');
  assert.match(p.hash, /^[0-9a-f]{14}$/);
});

test('plan: a project in a sub folder runs there; a second project in the folder is named', () => {
  const sub = { path: 'behaviour/book/B.pproj', text: pproj.text.replace('./bookings-writes.p', '../bookings-writes.p') };
  assert.equal(PRun.plan(ac(), [bookings, sub]).cwd, 'behaviour/book');
  const two = PRun.plan(ac(), [bookings, pproj, { path: 'behaviour/Other.pproj', text: '<Project><InputFiles><PFile>./other.p</PFile></InputFiles></Project>' }]);
  assert.equal(two.commands[0], 'p compile --pproj "Bookings.pproj"');
});

test('plan: no .pproj lists the file, an unsafe test name, a missing link are problems, not runs', () => {
  assert.match(PRun.plan(ac(), [bookings]).problem, /no \.pproj in behaviour\/ lists behaviour\/bookings-writes\.p/);
  assert.match(PRun.plan(ac(), [bookings, { path: 'behaviour/Other.pproj', text: '<Project><InputFiles><PFile>./x.p</PFile></InputFiles></Project>' }]).problem, /no \.pproj/);
  assert.match(PRun.plan(ac({ p: { test: 'tcOptimistic; rm -rf ~' } }), files).problem, /not declared/);
  assert.match(PRun.plan(ac({ verified_by: ['ui'] }), files).problem, /not verified by p/);
  assert.ok(PRun.plan(null, files).problem);
});

test('plan: the hash follows the project file and the .p files it lists, nothing else', () => {
  const h = PRun.plan(ac(), files).hash;
  assert.notEqual(PRun.plan(ac(), [{ ...bookings, text: bookings.text + '\n// x' }, pproj]).hash, h);
  assert.notEqual(PRun.plan(ac(), [bookings, { ...pproj, text: pproj.text + '\n' }]).hash, h);
  assert.equal(PRun.plan(ac(), [...files, { path: 'behaviour/unlisted.p', text: 'event eZ;' }]).hash, h);
});

test('gate: a passing run against the current files adds no clause', () => {
  assert.deepEqual(scoped(gate([run()])), []);
});

test('gate: never run is a scoped clause naming the criterion', () => {
  const g = gate([]);
  assert.deepEqual(scoped(g), ['AC-p: P test case tcOptimistic has no run recorded yet']);
  assert.equal(g.ready, true, 'never blocks the project-wide gate');
  assert.equal(g.scopedOnly[0].requirement, 'R-1');
  assert.equal(g.scopedOnly[0].criterion, 'AC-p');
});

test('gate: the latest run decides; a failed latest run blocks, an older failure does not', () => {
  assert.deepEqual(scoped(gate([run(), run({ outcome: 'fail', exit_code: 1, _ts: 20 })])), ['AC-p: P test case tcOptimistic failed on its last run']);
  assert.deepEqual(scoped(gate([run({ outcome: 'fail', exit_code: 1, _ts: 5 }), run()])), []);
});

test('gate: files changed since the run make it stale; a run with no p_hash is not judged stale', () => {
  const changed = [{ ...bookings, text: bookings.text + '\n// edit' }, pproj];
  assert.match(scoped(gate([run()], changed))[0], /AC-p: behaviour\/Bookings\.pproj or the \.p files it lists changed since P test case tcOptimistic last passed/);
  assert.deepEqual(scoped(gate([run({ p_hash: undefined })], changed)), []);
});

test('gate: a missing toolchain is a clear clause, never a pass', () => {
  const t = scoped(gate([run({ outcome: 'fail', exit_code: 127, reason: PRun.TOOLCHAIN + 'The P tool is not available (p --version exited 127). Install the .NET 8 SDK' })]));
  assert.match(t[0], /^AC-p: P test case tcOptimistic could not run: The P tool is not available/);
});

test('gate: no .pproj lists the file is a clause, and a broken link is only Slice 1\'s clause', () => {
  assert.match(scoped(gate([run()], [bookings]))[0], /no \.pproj in behaviour\//);
  const bad = scoped(gate([], files, [ac({ p: { test: 'tcMissing' } })]));
  assert.equal(bad.length, 1);
  assert.match(bad[0], /tcMissing" is not declared/);
});

test('gate: another criterion\'s run and a non-p criterion do not count', () => {
  assert.equal(scoped(gate([run({ criterion: 'AC-other' })])).length, 1);
  assert.deepEqual(scoped(gate([], files, [ac({ verified_by: ['api'], p: undefined })])), []);
});

test('ledger: a criterion check validates with criterion in place of decision, and needs one of the two', () => {
  const base = { kind: 'check', by: 'me', check: 'p compile && p check -tc t', outcome: 'pass', source: 'local' };
  assert.deepEqual(Ledger.validate({ ...base, criterion: 'AC-p', p_hash: 'abc', ms: 5, exit_code: 0 }), []);
  assert.deepEqual(Ledger.validate({ ...base, decision: 'D-1' }), []);
  assert.deepEqual(Ledger.validate(base), ['check.decision: required (or criterion, for an acceptance criterion)']);
  assert.deepEqual(Ledger.validate({ ...base, criterion: 'AC-p', outcome: 'fail', exit_code: 1, reason: 'toolchain: p missing' }), []);
  assert.ok(Ledger.validate({ ...base, criterion: 'AC-p', outcome: 'fail' }).some(e => /exit_code/.test(e)));
});

test('ledger: verify still reads a trail with criterion checks (V3 is about decisions)', () => {
  const ev = (kind, f) => ({ schema_version: 1, event_id: kind + Math.random(), ts: 1000, kind, by: 'me', ...f });
  const text = [ev('check', { criterion: 'AC-p', check: 'p', outcome: 'pass', source: 'local', p_hash: 'x' })].map(e => JSON.stringify(e)).join('\n') + '\n';
  const r = Ledger.verify([{ path: 'ledger/checks.jsonl', text }], { handovers: [], decisions: [] });
  assert.deepEqual(r.errors.concat(r.warnings), []);
});

const handover = (behaviour, criteria) => Core.handoverPlan({ date: '2026-12-06', now: '2026-12-06T09:00:00.000Z', by: 'm', model: { path: 'model/workspace.dsl', text: 'workspace {}' }, behaviour,
  acceptance: [{ path: 'acceptance/AC-p.yaml', text: 'id: AC-p\n' }], criteria });

test('handover: p_tests carry the pproj and the project file travels with the .p file', () => {
  const plan = handover(files, [ac()]);
  const y = plan.files.find(f => /handover\.yaml$/.test(f.path)).text;
  assert.match(y, /"pproj":"behaviour\/Bookings\.pproj"/);
  const paths = plan.files.map(f => f.path.replace(/^handovers\/[^/]+\//, ''));
  assert.ok(paths.includes('behaviour/Bookings.pproj') && paths.includes('behaviour/bookings-writes.p'));
  assert.match(y, /path: "behaviour\/Bookings\.pproj"/);
});

test('handover: a registry with a .pproj but no p criterion is byte-identical to one without it', () => {
  const a = handover([bookings], [ac({ verified_by: ['api'], p: undefined })]), b = handover(files, [ac({ verified_by: ['api'], p: undefined })]);
  assert.equal(b.id, a.id);
  assert.deepEqual(b.files, a.files);
  assert.ok(!b.files.some(f => /pproj/.test(f.path)));
});

test('handover: a criterion no pproj lists has pproj null and copies nothing extra', () => {
  const plan = handover([bookings, { path: 'behaviour/Other.pproj', text: '<Project/>' }], [ac()]);
  assert.match(plan.files.find(f => /handover\.yaml$/.test(f.path)).text, /"pproj":null/);
  assert.ok(!plan.files.some(f => /Other\.pproj/.test(f.path)));
});

test('PRun.env: rolls .NET forward unless the person already chose, without touching the input', () => {
  const base = { PATH: '/bin', HOME: '/h' };
  assert.deepEqual(PRun.env(base), { PATH: '/bin', HOME: '/h', DOTNET_ROLL_FORWARD: 'Major' });
  assert.deepEqual(base, { PATH: '/bin', HOME: '/h' });
  assert.equal(PRun.env({ DOTNET_ROLL_FORWARD: 'LatestMajor' }).DOTNET_ROLL_FORWARD, 'LatestMajor');
  assert.equal(PRun.env({ dotnet_roll_forward: 'Minor' }).dotnet_roll_forward, 'Minor');
  assert.equal(Object.keys(PRun.env({ dotnet_roll_forward: 'Minor' })).length, 1, 'Windows env names are case-insensitive');
  assert.equal(PRun.env({ DOTNET_ROLL_FORWARD: '' }).DOTNET_ROLL_FORWARD, 'Major');
  assert.deepEqual(PRun.env(null), { DOTNET_ROLL_FORWARD: 'Major' });
});

test('main.js gives the roll-forward env to P runs only', () => {
  const main = fs.readFileSync(__dirname + '/../main.js', 'utf8');
  assert.match(main, /env: p \? PRun\.env\(childEnv/);
  assert.match(main, /opts\.p === true/);
  const app = fs.readFileSync(__dirname + '/../renderer/app.js', 'utf8');
  assert.equal((app.match(/\{ p: true \}/g) || []).length, 2, 'the toolchain probe and the P run, nothing else');
});
