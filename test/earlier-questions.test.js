// A needs-decision raised against an earlier build does not block sending a design that has changed since (renderer/earlier-questions.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const EQ = require('../renderer/earlier-questions.js');

const nd = (id, extra = {}) => ({ kind: 'needs_decision', id, question: `${id}?`, status: 'open', run_id: 'run-1', _ts: 200, ...extra });
const ho = (handover, revision, ts) => ({ kind: 'handover', handover, revision, _ts: ts });
const started = (run, handover, ts) => ({ kind: 'run_started', run, handover, _ts: ts });
const ended = (run, handover, ts, status = 'parked') => ({ kind: 'run_ended', run, handover, status, reason: 'waiting', _ts: ts });
const base = [ho('H1', 'r-aaaa', 100), started('run-1', 'H1', 150), ended('run-1', 'H1', 300)];
const ids = list => list.map(x => (x.nd || x).id);

test('same design: a question raised on the design being sent still blocks', () => {
  const r = EQ.split([...base, nd('ND-1')], 'r-aaaa');
  assert.deepEqual(ids(r.blocking), ['ND-1']);
  assert.deepEqual(r.earlier, []);
});

test('changed design: a question of an earlier build stops blocking and is listed as belonging to it', () => {
  const r = EQ.split([...base, nd('ND-1')], 'r-bbbb');
  assert.deepEqual(r.blocking, []);
  assert.deepEqual(r.earlier.map(x => [x.nd.id, x.handover, x.revision, x.run]), [['ND-1', 'H1', 'r-aaaa', 'run-1']]);
});

test('run still alive: it blocks even when the design changed', () => {
  const alive = [ho('H1', 'r-aaaa', 100), started('run-1', 'H1', 150)];
  assert.deepEqual(ids(EQ.split([...alive, nd('ND-1')], 'r-bbbb').blocking), ['ND-1']);
  const again = [...base, started('run-1', 'H1', 400)]; // resumed: running again
  assert.deepEqual(ids(EQ.split([...again, nd('ND-1')], 'r-bbbb').blocking), ['ND-1']);
});

test('no handover recorded for the question: keeps blocking', () => {
  assert.deepEqual(ids(EQ.split([nd('ND-0', { run_id: undefined })], 'r-bbbb').blocking), ['ND-0'], 'no run');
  assert.deepEqual(ids(EQ.split([nd('ND-1')], 'r-bbbb').blocking), ['ND-1'], 'a run id the ledger does not know');
  assert.deepEqual(ids(EQ.split([started('run-1', 'H1', 150), ended('run-1', 'H1', 300), nd('ND-2')], 'r-bbbb').blocking), ['ND-2'], 'no handover event, so no design to compare');
  assert.deepEqual(ids(EQ.split([...base, nd('ND-3')], '').blocking), ['ND-3'], 'current design unknown');
});

test('the design of the question is the handover as it stood when it was raised; a re-freeze after it is the answer', () => {
  const led = [...base, nd('ND-1'), ho('H1', 'r-bbbb', 500)]; // sent again after the question, same handover name
  assert.deepEqual(ids(EQ.split(led, 'r-bbbb').earlier), ['ND-1']);
  const raised = [...base, ho('H1', 'r-bbbb', 500), started('run-2', 'H1', 600), nd('ND-9', { run_id: 'run-2', _ts: 700 })];
  assert.deepEqual(ids(EQ.split(raised, 'r-bbbb').blocking), ['ND-9'], 'raised on the new design: blocks');
});

test('payload.run_id and resolved questions; the ledger is not changed', () => {
  const led = [...base, nd('ND-1', { run_id: undefined, payload: { run_id: 'run-1' } }), nd('ND-2', { status: 'resolved' })];
  const copy = JSON.stringify(led);
  const r = EQ.split(led, 'r-bbbb');
  assert.deepEqual(ids(r.earlier), ['ND-1']);
  assert.equal(JSON.stringify(led), copy);
});

test('gateFor drops only the earlier needs clauses from the gate and says which', () => {
  const led = [...base, nd('ND-1'), nd('ND-2', { run_id: 'run-9' })];
  const g = { ready: false, clauses: [{ kind: 'needs', text: 'open needs-decision ND-1: ND-1?', needs: led[3] }, { kind: 'needs', text: 'open needs-decision ND-2: ND-2?', needs: led[4] }, { kind: 'finding', text: 'DC002' }], warnings: [] };
  const r = EQ.gateFor(g, led, 'r-bbbb');
  assert.deepEqual(r.gate.clauses.map(c => c.text), ['open needs-decision ND-2: ND-2?', 'DC002']);
  assert.deepEqual(ids(r.earlier), ['ND-1']);
  assert.equal(g.clauses.length, 3, 'the gate itself is not changed');
  assert.equal(EQ.gateFor(g, led, 'r-aaaa').gate, g, 'nothing earlier: the same gate');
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
