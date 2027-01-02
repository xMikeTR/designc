// A needs-decision raised against an earlier build does not block sending a design that has changed since (renderer/earlier-questions.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const EQ = require('../renderer/earlier-questions.js');

const nd = (id, extra = {}) => ({ kind: 'needs_decision', id, question: `${id}?`, status: 'open', run_id: 'run-1', _ts: 200, ...extra });
// The real ledger shape: the handover event stores the revision WITHOUT the r- that handover.yaml has.
const ho = (handover, revision, ts) => ({ kind: 'handover', handover, revision, event_id: `e-${ts}`, _ts: ts });
const started = (run, handover, ts) => ({ kind: 'run_started', run, handover, _ts: ts });
const ended = (run, handover, ts, status = 'parked') => ({ kind: 'run_ended', run, handover, status, reason: 'waiting', _ts: ts });
const base = [ho('H1', 'aaaa1111', 100), started('run-1', 'H1', 150), ended('run-1', 'H1', 300)];
const ids = list => list.map(x => (x.nd || x).id);
const KEY = 'H1@e-100';

test('only a changed verdict moves a question to the earlier build; same, unreadable and no verdict yet keep it blocking', () => {
  for (const v of [{ [KEY]: 'same' }, { [KEY]: 'unreadable' }, {}, undefined]) {
    const r = EQ.split([...base, nd('ND-1')], v);
    assert.deepEqual(ids(r.blocking), ['ND-1'], JSON.stringify(v));
    assert.deepEqual(r.earlier, []);
  }
  const r = EQ.split([...base, nd('ND-1')], { [KEY]: 'changed' });
  assert.deepEqual(r.blocking, []);
  assert.deepEqual(r.earlier.map(x => [x.nd.id, x.handover, x.revision, x.run]), [['ND-1', 'H1', 'aaaa1111', 'run-1']]);
});

test('run still alive: it blocks even when the design changed', () => {
  const alive = [ho('H1', 'aaaa1111', 100), started('run-1', 'H1', 150)];
  assert.deepEqual(ids(EQ.split([...alive, nd('ND-1')], { [KEY]: 'changed' }).blocking), ['ND-1']);
  const again = [...base, started('run-1', 'H1', 400)]; // resumed: running again
  assert.deepEqual(ids(EQ.split([...again, nd('ND-1')], { [KEY]: 'changed' }).blocking), ['ND-1']);
});

test('no handover recorded for the question: keeps blocking', () => {
  const all = { [KEY]: 'changed' };
  assert.deepEqual(ids(EQ.split([nd('ND-0', { run_id: undefined })], all).blocking), ['ND-0'], 'no run');
  assert.deepEqual(ids(EQ.split([nd('ND-1')], all).blocking), ['ND-1'], 'a run id the ledger does not know');
  assert.deepEqual(ids(EQ.split([started('run-1', 'H1', 150), ended('run-1', 'H1', 300), nd('ND-2')], all).blocking), ['ND-2'], 'no handover event, so no design to compare');
});

test('the design of the question is the handover as it stood when it was raised; a re-freeze after it is another candidate', () => {
  const led = [...base, nd('ND-1'), ho('H1', 'bbbb2222', 500)]; // sent again after the question, same handover name
  assert.deepEqual(EQ.candidates(led).map(c => c.key), [KEY], 'the question belongs to the first freeze, not the later one');
  assert.deepEqual(ids(EQ.split(led, { [KEY]: 'changed' }).earlier), ['ND-1']);
  const raised = [...base, ho('H1', 'bbbb2222', 500), started('run-2', 'H1', 600), ended('run-2', 'H1', 650), nd('ND-9', { run_id: 'run-2', _ts: 700 })];
  assert.deepEqual(EQ.candidates(raised).map(c => c.key), ['H1@e-500']);
});

test('payload.run_id and resolved questions; the ledger is not changed', () => {
  const led = [...base, nd('ND-1', { run_id: undefined, payload: { run_id: 'run-1' } }), nd('ND-2', { status: 'resolved' })];
  const copy = JSON.stringify(led);
  const r = EQ.split(led, { [KEY]: 'changed' });
  assert.deepEqual(ids(r.earlier), ['ND-1']);
  assert.equal(JSON.stringify(led), copy);
});

test('gateFor drops only the earlier needs clauses from the gate and says which', () => {
  const led = [...base, nd('ND-1'), nd('ND-2', { run_id: 'run-9' })];
  const g = { ready: false, clauses: [{ kind: 'needs', text: 'open needs-decision ND-1: ND-1?', needs: led[3] }, { kind: 'needs', text: 'open needs-decision ND-2: ND-2?', needs: led[4] }, { kind: 'finding', text: 'DC002' }], warnings: [] };
  const r = EQ.gateFor(g, led, { [KEY]: 'changed' });
  assert.deepEqual(r.gate.clauses.map(c => c.text), ['open needs-decision ND-2: ND-2?', 'DC002']);
  assert.deepEqual(ids(r.earlier), ['ND-1']);
  assert.equal(g.clauses.length, 3, 'the gate itself is not changed');
  assert.equal(EQ.gateFor(g, led, { [KEY]: 'same' }).gate, g, 'nothing earlier: the same gate');
});

// ---- the comparison: what the handover carries, not the model text alone
const yaml = (files, { rev = 'r-7de46471', created = '2026-01-01T00:00:00Z', by = 'a', id = 'H1' } = {}) =>
  `id: ${id}\nrevision: ${rev}\ncreated: "${created}"\nby: "${by}"\nmodel: "model/workspace.dsl"\nfiles:\n${Object.entries(files).map(([p, h]) => `  - { path: "${p}", hash: ${h} }`).join('\n')}\n`;
const design = { 'model/workspace.dsl': '7de464716257c5a5', 'requirements/R-1.yaml': 'f07fcfaff3015e0b', 'acceptance/AC-1.yaml': '23b6842644ee42b2', 'ui/specs/orders.json': 'aa11', 'ui/pack/templates/menu.json': 'bb22', 'ui-contract/tests/orders.scenarios.page.test.tsx': 'cc33', 'elements.json': 'dd44', 'BUILD.md': 'ee55', 'tests/acceptance/fixture.ts': 'ff66' };
const judge = (then, now, rev) => EQ.judge({ yaml: then, revision: rev }, { yaml: now });

test('revision forms: the ledger form (7de46471) and the handover.yaml form (r-7de46471) are the same revision, in one place', () => {
  assert.equal(EQ.normRev('r-7DE46471'), '7de46471');
  assert.equal(EQ.normRev('7de46471'), '7de46471');
  assert.equal(EQ.normRev(null), '');
  // the dangerous direction: unnormalised, "same design" would look changed and stop blocking
  assert.equal(judge(yaml(design), yaml(design), '7de46471'), 'same');
  assert.equal(judge(yaml(design), yaml(design), 'r-7de46471'), 'same');
  assert.equal(judge(yaml(design), yaml(design, { rev: 'r-0badc0de' }), '7de46471'), 'changed', 'a different model text is a changed design');
});

test('ui spec changed, model unchanged: a changed design (does not block)', () => {
  const now = yaml({ ...design, 'ui/specs/orders.json': 'a999' });
  assert.equal(judge(yaml(design), now, '7de46471'), 'changed');
});

test('preview template or scenario changed, model unchanged: a changed design', () => {
  assert.equal(judge(yaml(design), yaml({ ...design, 'ui/pack/templates/menu.json': 'b999' }), '7de46471'), 'changed');
  assert.equal(judge(yaml(design), yaml({ ...design, 'scenarios/S-1.yaml': '1234' }), '7de46471'), 'changed', 'a file added');
});

test('acceptance criterion changed, model unchanged: a changed design', () => {
  assert.equal(judge(yaml(design), yaml({ ...design, 'acceptance/AC-1.yaml': '9999' }), '7de46471'), 'changed');
});

test('only generated files changed (a generator upgrade, same inputs): the same design, so it still blocks', () => {
  const now = yaml({ ...design, 'elements.json': 'new1', 'BUILD.md': 'new2', 'tests/acceptance/fixture.ts': 'new3', 'ui-contract/tests/orders.scenarios.page.test.tsx': 'new4', 'tests.json': 'extra' }, { created: '2027-02-02T00:00:00Z', by: 'b', id: 'H2' });
  assert.equal(judge(yaml(design), now, '7de46471'), 'same');
  const led = [...base, nd('ND-1')];
  assert.deepEqual(ids(EQ.split(led, { [KEY]: judge(yaml(design), now, '7de46471') }).blocking), ['ND-1']);
});

test('earlier content unreadable (nothing, no files list, a different shape): unreadable, never changed', () => {
  for (const bad of [null, undefined, '', 'not a handover', 'id: H1\nrevision: r-7de46471\nfiles:\n']) assert.equal(judge(bad, yaml(design), '7de46471'), 'unreadable', JSON.stringify(bad));
  assert.equal(judge(yaml(design), null, '7de46471'), 'unreadable', 'the design now cannot be read either');
});

test('isGenerated: designc output is not a design input; every file of a real plan is one or the other', () => {
  for (const p of ['elements.json', 'BUILD.md', 'dependencies.json', 'events.json', 'tests.json', 'landing.json', 'evidence.json', 'agents.json', 'acceptance-checks.json', 'domain.json', 'ui.json', 'scenarios.json', 'tests/acceptance/x/AC-1.spec.ts', 'references/k.map.json', 'ui-contract/tests/s.scenarios.page.test.tsx']) assert.ok(EQ.isGenerated(p), p);
  for (const p of ['model/workspace.dsl', 'requirements/R-1.yaml', 'acceptance/AC-1.yaml', 'ui/specs/s.json', 'ui/pack/templates/menu.json', 'design-tokens/tokens.json', 'domain/orders.yaml', 'contracts/openapi/o.yaml', 'features/f.yaml', 'scenarios/S-1.yaml', 'decisions/D-1.yaml']) assert.ok(!EQ.isGenerated(p), p);
  // the writer of the handover names every generated top-level file as a literal: each must be classified here
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'core-handover.js'), 'utf8');
  const named = [...src.matchAll(/path:\s*'([A-Za-z-]+\.(?:json|md))'/g)].map(m => m[1]);
  assert.ok(named.length >= 5, 'found the generated files in core-handover.js');
  // invariants.json is the exception: the model's invariants.yaml is not copied into the handover, so this file is the only record of it, and a change to it is a changed design.
  assert.ok(!EQ.isGenerated('invariants.json'));
  for (const n of named.filter(x => x !== 'invariants.json')) assert.ok(EQ.isGenerated(n), `${n} is written by core-handover.js but not listed as generated`);
});

test('approveWhy: one plain line whenever Approve on PR is not offered', () => {
  assert.equal(EQ.approveWhy({ state: 'awaiting', hasPr: true }), null);
  assert.equal(EQ.approveWhy({ state: 'parked', resent: true, hasPr: true }), null);
  assert.match(EQ.approveWhy({ state: 'awaiting', hasPr: false }), /no PR/i);
  assert.match(EQ.approveWhy({ state: 'parked', resent: false, hasPr: true }), /Send off again/);
  assert.match(EQ.approveWhy({ state: 'failed', resent: false, hasPr: true, blockers: 2 }), /2 things/);
  assert.match(EQ.approveWhy({ state: 'checkpoint', resent: false, hasPr: true, showApprove: false }), /Send off again/);
  assert.match(EQ.approveWhy({ state: 'building', hasPr: true }), /building/);
  assert.match(EQ.approveWhy({ state: 'built', hasPr: true }), /built/);
  assert.match(EQ.approveWhy({ state: 'done', hasPr: true }), /merged|done/i);
});
