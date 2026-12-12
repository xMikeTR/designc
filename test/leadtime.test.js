'use strict';
// R3: lead time per requirement, from a fixture ledger: a full path with loops, a path with missing stages, a requirement with nothing.
const test = require('node:test');
const assert = require('node:assert');
const LeadTime = require('../renderer/leadtime.js');

const H = 3600000, D = 24 * H, T0 = 1700000000000;
const e = (kind, dt, f) => ({ kind, _ts: T0 + dt, ...f });
const items = [
  { id: 'W-A', requirement: 'R-A', elements: ['X'], gate: 'npm test' },
  { id: 'W-B', requirement: 'R-B', elements: ['X'], gate: 'npm test' },
];
const reqs = [{ id: 'R-A', title: 'Full path' }, { id: 'R-B', title: 'Half way' }, { id: 'R-C', title: 'Nothing yet' }];
const git = { created: { 'R-A': T0, 'R-B': T0 + D }, accepted: { 'R-A': T0 + 2 * D }, model: [T0 - D, T0 + 1 * D] };
const events = [
  e('gate', 3 * D, { ready: false }),
  e('gate', 4 * D, { ready: true }),           // first ready for R-A (after accepted at 2d)
  e('gate', 4.5 * D, { ready: false }),        // loop: ready flipped back
  e('gate', 5 * D, { ready: true }),
  e('item_recheck', 5.2 * D, { item: 'W-A', stale: true }),   // loop: moved under a frozen item
  e('handover', 6 * D, { item: 'W-A', handover: 'h1', revision: 'r1' }),
  e('run_started', 6 * D + H, { run: 'run1', handover: 'h1' }),
  e('run_ended', 6 * D + 2 * H, { run: 'run1', handover: 'h1', status: 'failed', reason: 'refused' }),
  e('run_ended', 7 * D, { run: 'run2', handover: 'h1', status: 'parked', reason: 'needs decision' }),
  e('run_ended', 8 * D, { run: 'run3', handover: 'h1', status: 'succeeded' }),
  e('item_gate', 8 * D + H, { item: 'W-A', gate: 'npm test', outcome: 'fail' }),   // loop
  e('item_done', 9 * D, { item: 'W-A' }),
  e('handover', 5.5 * D, { item: 'W-B', handover: 'h2', revision: 'r2' }),
  { kind: 'handover', _ts: T0, item: 'W-A', handover: 'sample', sample: true },
];

test('full path: every stage, elapsed from the previous one, total to built', () => {
  const r = LeadTime.compute({ events, requirements: reqs, workItems: items, git });
  const a = r.rows.find(x => x.id === 'R-A');
  assert.deepStrictEqual(Object.keys(a.at), LeadTime.STAGES.map(s => s[0]));
  assert.strictEqual(a.at.created, T0);
  assert.strictEqual(a.at.model, T0 + D);
  assert.strictEqual(a.at.accepted, T0 + 2 * D);
  assert.strictEqual(a.at.ready, T0 + 4 * D);
  assert.strictEqual(a.at.frozen, T0 + 6 * D);
  assert.strictEqual(a.at.ended, T0 + 8 * D);
  assert.strictEqual(a.at.built, T0 + 9 * D);
  assert.strictEqual(a.since.model, D);
  assert.strictEqual(a.since.ready, 2 * D);
  assert.strictEqual(a.since.built, D);
  assert.strictEqual(a.total, 9 * D);
  assert.ok(a.built);
});

test('loops: ready flipped back, failed or parked runs before success, failed item gates', () => {
  const a = LeadTime.compute({ events, requirements: reqs, workItems: items, git }).rows.find(x => x.id === 'R-A');
  assert.deepStrictEqual(a.loops, { ready: 2, runs: 2, gates: 1, total: 5 });   // one gate flip + one recheck; failed + parked run
});

test('a missing stage stays null, and the next one is measured from the one before it', () => {
  const r = LeadTime.compute({ events, requirements: reqs, workItems: items, git });
  const b = r.rows.find(x => x.id === 'R-B');
  assert.strictEqual(b.at.accepted, null);
  assert.strictEqual(b.at.ended, null);
  assert.strictEqual(b.at.built, null);
  assert.strictEqual(b.since.accepted, null);
  assert.strictEqual(b.since.ready, 3 * D);              // created 1d, ready 4d
  assert.strictEqual(b.total, 4.5 * D);                 // created 1d to frozen 5.5d
  assert.ok(!b.built);
  assert.deepStrictEqual(b.loops, { ready: 1, runs: 0, gates: 0, total: 1 });
});

test('a requirement with no recorded stage has no total and sorts last; the summary names what is missing', () => {
  const r = LeadTime.compute({ events, requirements: reqs, workItems: items, git });
  const c = r.rows[r.rows.length - 1];
  assert.strictEqual(c.id, 'R-C');
  assert.strictEqual(c.total, null);
  assert.deepStrictEqual(r.rows.map(x => x.id), ['R-A', 'R-B', 'R-C']);
  assert.strictEqual(r.summary.n, 3);
  assert.strictEqual(r.summary.measured, 2);
  assert.ok(r.summary.medianTotal > 0);
  assert.deepStrictEqual(r.missing, []);
  const bare = LeadTime.compute({ events: [], requirements: reqs, workItems: [] });
  assert.ok(bare.missing.includes('created') && bare.missing.includes('built'));
});

test('no git: stages come from the ledger alone; sample events and empty input are ignored', () => {
  const r = LeadTime.compute({ events, requirements: [reqs[0]], workItems: items });
  const a = r.rows[0];
  assert.strictEqual(a.at.created, null);
  assert.strictEqual(a.at.frozen, T0 + 6 * D);        // the sample handover at T0 is not counted
  assert.strictEqual(a.total, 5 * D);                  // earliest known stage (ready, 4d) to built (9d)
  assert.deepStrictEqual(LeadTime.compute().rows, []);
  assert.strictEqual(LeadTime.summaryLine(LeadTime.compute().summary), 'No requirements yet.');
});

test('format: hours under two days, then days; blank is a dash', () => {
  assert.strictEqual(LeadTime.fmt(null), '—');
  assert.strictEqual(LeadTime.fmt(10 * 60000), '<1h');
  assert.strictEqual(LeadTime.fmt(5 * H), '5h');
  assert.strictEqual(LeadTime.fmt(3 * D), '3d');
  assert.strictEqual(LeadTime.fmt(2.5 * D), '2.5d');
});

test('a change handover covers every requirement of its units: frozen, ended, and the failed run counts as a loop for both', () => {
  const its = [{ id: 'W-1', requirement: 'R-1' }, { id: 'W-2', requirement: 'R-2' }, { id: 'W-3', requirement: 'R-3' }];
  const rq = [{ id: 'R-1' }, { id: 'R-2' }, { id: 'R-3' }, { id: 'R-4' }];
  const ev = [
    e('handover', D, { handover: 'h-ch', revision: 'r', change: 'ch1', units: ['W-1', 'R-2'] }),
    e('run_ended', 2 * D, { run: 'a', handover: 'h-ch', status: 'failed', reason: 'x' }),
    e('run_ended', 3 * D, { run: 'b', handover: 'h-ch', status: 'succeeded' }),
  ];
  const r = LeadTime.compute({ events: ev, requirements: rq, workItems: its });
  const row = id => r.rows.find(x => x.id === id);
  for (const id of ['R-1', 'R-2']) {
    assert.strictEqual(row(id).at.frozen, T0 + D);
    assert.strictEqual(row(id).at.ended, T0 + 3 * D);
    assert.strictEqual(row(id).loops.runs, 1);
  }
  for (const id of ['R-3', 'R-4']) { assert.strictEqual(row(id).at.frozen, null); assert.strictEqual(row(id).at.ended, null); }
});
