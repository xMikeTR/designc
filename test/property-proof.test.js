// Prove one property end to end: d.idempotent, declared -> verified in model -> verified in code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Core = require('../renderer/core.js');
const HS = require('../renderer/health-status.js');
const HO = require('../renderer/health-overlay.js');
const PRun = require('../renderer/prun.js');
const Ledger = require('../renderer/ledger.js');

const read = p => fs.readFileSync(__dirname + '/../sample-registry/' + p, 'utf8');
const behaviour = [{ path: 'behaviour/Bookings.pproj', text: read('behaviour/Bookings.pproj') }, { path: 'behaviour/bookings-writes.p', text: read('behaviour/bookings-writes.p') }, { path: 'behaviour/idempotent-consumer.p', text: read('behaviour/idempotent-consumer.p') }];
const dsl = (props = '"d.idempotent" "yes" "d.idempotent.p" "tcIdempotent"') => `workspace { model {
  s = softwareSystem "Shop" {
    web = container "Web"
    api = container "Api" { properties { "d.code" "api/**" "d.risk" "low" ${props} } }
    other = container "Other" { properties { "d.code" "other/**" "d.risk" "low" } }
  }
  web -> api "books" { properties { "d.operation" "createBooking" } }
} }`;
const spec = `openapi: 3.0.3
info: {title: t, version: '1'}
paths:
  /bookings:
    post:
      operationId: createBooking
      responses:
        '200': {description: ok}
`;

// ---- HealthStatus: two sub-statuses, one badge
const chk = (result, extra) => ({ kind: 'check', by: 'x', result, ...extra });
const fresh = () => false; // nothing changed since any commit
test('badge: declared, then verified in model, then verified in code; furthest fresh wins', () => {
  const d = ev => HS.detail({ claim: true, evidence: ev, pHash: 'h1', changedSince: fresh });
  assert.equal(d([]).status, 'declared');
  assert.equal(d([chk('pass', { proof: 'model', p_hash: 'h1' })]).status, 'verified in model');
  assert.equal(d([chk('pass', { proof: 'model', p_hash: 'h1' }), chk('pass', { proof: 'code', commit: 'abc' })]).status, 'verified');
  assert.equal(d([chk('pass', { commit: 'abc' })]).status, 'verified', 'audit evidence without proof is code evidence');
  assert.equal(HS.label('verified', true), 'verified in code');
  assert.equal(HS.label('verified', false), 'verified');
});
test('badge: a fresh fail on either proof is violated', () => {
  const d = ev => HS.detail({ claim: true, evidence: ev, pHash: 'h1', changedSince: fresh });
  assert.equal(d([chk('fail', { proof: 'model', p_hash: 'h1' })]).status, 'violated');
  assert.equal(d([chk('pass', { proof: 'model', p_hash: 'h1' }), chk('fail', { proof: 'code', commit: 'abc' })]).status, 'violated');
});
test('staleness: the model proof by p_hash, the code proof by commit', () => {
  const m = chk('pass', { proof: 'model', p_hash: 'old' });
  assert.deepEqual(HS.detail({ claim: true, evidence: [m], pHash: 'new' }), { status: 'declared', model: 'stale', code: 'none' });
  assert.equal(HS.detail({ claim: true, evidence: [chk('fail', { proof: 'model', p_hash: 'old' })], pHash: 'new' }).status, 'declared', 'a stale fail says nothing');
  const c = chk('pass', { proof: 'code', commit: 'abc' });
  assert.equal(HS.detail({ claim: true, evidence: [c], changedSince: () => true }).code, 'stale');
  assert.equal(HS.detail({ claim: true, evidence: [c] }).status, 'declared', 'no way to tell counts as changed');
  assert.equal(HS.detail({ claim: true, evidence: [m] }).model, 'stale', 'no current p_hash counts as changed');
});
test('callers that pass no model evidence get the old answers', () => {
  assert.equal(HS.compute({ claim: true, evidence: [chk('pass', { commit: 'a' })], changedSince: fresh }), 'verified');
  assert.equal(HS.compute({ claim: true }), 'declared');
  assert.equal(HS.compute({ claim: false }), 'unknown');
  assert.equal(HS.compute({ claim: true, applicable: false }), 'not-applicable');
});
test('fromLedger: the latest event per proof, for that element and property only', () => {
  const ev = (o) => ({ kind: 'check', element: 'Shop/Api', property: 'idempotent', ...o });
  const ledger = [ev({ proof: 'model', outcome: 'fail', p_hash: 'a', _ts: 1 }), ev({ proof: 'model', outcome: 'pass', p_hash: 'b', _ts: 2 }), ev({ proof: 'code', outcome: 'pass', commit: 'c1', _ts: 1 }),
    ev({ element: 'Shop/Web', proof: 'model', outcome: 'fail', p_hash: 'z', _ts: 9 }), { kind: 'check', decision: 'D-1', outcome: 'fail' }];
  assert.deepEqual(HS.fromLedger(ledger, 'Shop/Api', 'idempotent'), [{ kind: 'check', by: 'ledger', result: 'pass', proof: 'model', p_hash: 'b' }, { kind: 'check', by: 'ledger', result: 'pass', proof: 'code', commit: 'c1' }]);
});
test('overlay: ledger proof joins health.json evidence and the chip says verified in code', () => {
  const health = { elements: { 'Shop/Api': { findings: { total: 0 }, properties: { idempotent: { applicable: true, evidence: [] } } } } };
  const proof = () => ({ evidence: [chk('pass', { proof: 'code', commit: 'c' })], pHash: 'h', linked: true });
  const o = HO.build({ health, claims: () => ({ idempotent: true }), changedSince: () => false, proof });
  assert.deepEqual(o.byElement['Shop/Api'].chips, [{ property: 'idempotent', status: 'verified', label: 'verified in code' }]);
});

// ---- static: d.idempotent.p names a P test case
test('static: a d.idempotent.p naming no P test case is a note, never a gate clause', () => {
  const m = Core.parse(dsl('"d.idempotent" "yes" "d.idempotent.p" "tcNope"'));
  assert.deepEqual(m.errors, []);
  assert.deepEqual(Core.propertyProblems({ model: m, behaviour }).map(p => p.text), ['Shop/Api: d.idempotent.p names P test case "tcNope", which is not declared in behaviour/*.p']);
  const g = Core.gate({ model: m, diags: Core.check(m), decisions: [], requirements: [], ledger: [], behaviour });
  assert.ok(g.notes.some(n => /tcNope/.test(n)));
  assert.ok(!g.clauses.some(c => /tcNope/.test(c.text)) && !(g.scopedOnly || []).some(c => /tcNope/.test(c.text)));
});
test('static: a declared test case is quiet; no behaviour files to look in is quiet; p without yes is said', () => {
  assert.deepEqual(Core.propertyProblems({ model: Core.parse(dsl()), behaviour }), []);
  assert.deepEqual(Core.propertyProblems({ model: Core.parse(dsl('"d.idempotent" "yes" "d.idempotent.p" "tcNope"')) }), []);
  assert.match(Core.propertyProblems({ model: Core.parse(dsl('"d.idempotent" "no" "d.idempotent.p" "tcIdempotent"')), behaviour })[0].text, /d\.idempotent is not yes/);
  assert.deepEqual(Core.parse(dsl('"d.idempotent" "yes" "d.idempotent.p" "tcIdempotent" "d.idempotency.key" "Idempotency-Key"')).errors, [], 'both properties are in the vocabulary');
});
test('the fixture declares tcIdempotent and tcNoDedupe, and the .pproj lists the file', () => {
  const PM = require('../renderer/pmodel.js'), m = PM.read(behaviour);
  assert.ok(['tcIdempotent', 'tcNoDedupe', 'tcOptimistic', 'tcNoControl'].every(t => m.tests.some(x => x.name === t)));
  assert.ok(m.specs.some(s => s.name === 'AtMostOnceEffect'));
  assert.ok(m.projects[0].files.includes('./idempotent-consumer.p'));
});
test('PRun plans a property test case like a criterion, and its hash follows the P files', () => {
  const plan = f => PRun.plan({ id: 'Shop/Api idempotent', verified_by: ['p'], p: { test: 'tcIdempotent' } }, f);
  const a = plan(behaviour), b = plan(behaviour.map(f => (f.path.endsWith('idempotent-consumer.p') ? { ...f, text: f.text + '\n// x' } : f)));
  assert.equal(a.commands[1], 'p check -tc tcIdempotent');
  assert.equal(a.cwd, 'behaviour');
  assert.notEqual(a.hash, b.hash);
});

// ---- ledger rule (JS; the Python mirror is compared by test/ledger.schema.test.js and run below when python3 is there)
const base = { kind: 'check', by: 'me', check: 'p compile && p check -tc tcIdempotent', outcome: 'pass', source: 'local' };
test('ledger: a check about an element property needs element and property, and proof is model or code', () => {
  const ok = { ...base, element: 'Shop/Api', property: 'idempotent', proof: 'model', p_hash: 'abc', ms: 3, exit_code: 0 };
  assert.deepEqual(Ledger.validate(ok), []);
  assert.deepEqual(Ledger.validate({ ...ok, proof: 'code', commit: 'abc1234', p_hash: undefined }), []);
  assert.ok(Ledger.validate({ ...ok, property: undefined }).length, 'element alone is not a subject');
  assert.ok(Ledger.validate({ ...base, property: 'idempotent' }).length, 'property alone is not a subject');
  assert.ok(Ledger.validate({ ...ok, proof: 'magic' }).some(e => /proof/.test(e)));
  assert.deepEqual(Ledger.validate({ ...base, decision: 'D-1' }), []);
});
test('ledger: the Python mirror says the same', { skip: require('node:child_process').spawnSync('python3', ['--version']).status !== 0 }, () => {
  const cp = require('node:child_process');
  const run = ev => cp.spawnSync('python3', ['-I', '-c', 'import sys,json;sys.path.insert(0,"python");from designc import ledger as L;print(json.dumps(L._rule("check_needs_subject", json.loads(sys.argv[1]))))', JSON.stringify(ev)], { cwd: __dirname + '/..', encoding: 'utf8' });
  assert.equal(run({ element: 'e', property: 'idempotent' }).stdout.trim(), 'null');
  assert.notEqual(run({ element: 'e' }).stdout.trim(), 'null');
  assert.equal(run({ decision: 'D' }).stdout.trim(), 'null');
});

// ---- handover
const plan = (opts = {}) => Core.handoverPlan({ date: '2026-12-06', now: 'n', by: 'm', model: { path: 'model/workspace.dsl', text: opts.dsl || dsl() }, behaviour, apiContracts: opts.noApi ? [] : [{ path: 'contracts/openapi/shop.yaml', text: spec }], ...opts.rest });
const file = (p, name) => p.files.find(f => f.path.endsWith('/' + name));
test('elements.json: only an element that declares d.idempotent carries properties', () => {
  const doc = JSON.parse(file(plan(), 'elements.json').text);
  assert.deepEqual(doc.elements.find(e => e.id === 'Shop/Api').properties, { idempotent: { p: 'tcIdempotent' } });
  assert.ok(doc.elements.filter(e => e.id !== 'Shop/Api').every(e => !('properties' in e)));
  const keyed = JSON.parse(file(plan({ dsl: dsl('"d.idempotent" "yes" "d.idempotency.key" "Idempotency-Key"') }), 'elements.json').text);
  assert.deepEqual(keyed.elements.find(e => e.id === 'Shop/Api').properties, { idempotent: { key: 'Idempotency-Key' } });
  const bare = JSON.parse(file(plan({ dsl: dsl('"d.idempotent" "yes"') }), 'elements.json').text);
  assert.deepEqual(bare.elements.find(e => e.id === 'Shop/Api').properties, { idempotent: {} });
});
test('elements.json and handover.yaml are byte-identical when nothing declares idempotent', () => {
  const none = dsl('"d.risk2" "x"').replace('"d.risk2" "x"', '');
  const a = plan({ dsl: none }), withProp = plan({ dsl: dsl('"d.idempotent" "no"') });
  assert.ok(!/properties|property_tests/.test(file(a, 'elements.json').text + a.files[0].text));
  assert.ok(!/"properties"|property_tests/.test(file(withProp, 'elements.json').text + withProp.files[0].text), 'no is not a declaration');
  assert.doesNotMatch(Core.handoverPlan({ date: '2026-12-06', now: 'n', by: 'm', model: { path: 'model/workspace.dsl', text: 'workspace {}' } }).files[0].text, /property_tests/);
});
test('handover.yaml: property_tests for an element that declares idempotent and serves an HTTP operation', () => {
  const y = plan({ dsl: dsl('"d.idempotent" "yes" "d.idempotent.p" "tcIdempotent" "d.idempotency.key" "Idempotency-Key"') }).files[0].text;
  assert.match(y, /^property_tests: \[\{"element":"Shop\/Api","property":"idempotent","operation":"createBooking","key":"Idempotency-Key"\}\]$/m);
  const noKey = plan().files[0].text;
  assert.match(noKey, /^property_tests: \[\{"element":"Shop\/Api","property":"idempotent","operation":"createBooking"\}\]$/m, 'no key when none is declared');
  assert.ok(!/"key"/.test(noKey.split('property_tests:')[1].split('\n')[0]));
});
test('handover.yaml: no property_tests without an HTTP operation, or outside the item scope', () => {
  assert.doesNotMatch(plan({ noApi: true }).files[0].text, /property_tests/);
  const out = plan({ rest: { item: { id: 'W-1', elements: ['Other'] } } });
  assert.doesNotMatch(out.files[0].text, /property_tests/);
  const inn = plan({ rest: { item: { id: 'W-1', elements: ['Api', 'Web'] } } });
  assert.match(inn.files[0].text, /^property_tests: /m);
});
