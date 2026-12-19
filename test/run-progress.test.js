'use strict';
// Live task progress in Build: the `progress` of a `task` row (renderer/ledger.js progress_shape, mirrored in
// python/designc/ledger.py), Ledger.liveRuns carrying it with elapsed time, and RunProgress describing it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const Ledger = require('../renderer/ledger.js');
const RunProgress = require('../renderer/run-progress.js');

const base = { schema_version: 1, by: 'factory-s2' };
const task = (o = {}) => ({ ...base, kind: 'task', task: 'T-1', status: 'running', ...o });
const progress = (o = {}) => ({ state: 'running', phase: 'implementing', turns: 7, max_turns: 20, verify_attempts: 1, max_verify_attempts: 3, review_rounds: 0, max_review_rounds: 3, open_findings: 0, started: 1791400000000, ...o });
const errs = ev => Ledger.validate(ev);

// Each case: [event, expected error substring or null]. Run through JS and Python so the two stay the same.
const CASES = [
  [task({ progress: progress() }), null],
  [task({ progress: { state: 'verifying' } }), null],
  [task({ status: 'passed', progress: progress({ state: 'passed', phase: undefined }) }), null],
  [task({ status: 'blocked', progress: { state: 'blocked', turns: 4 } }), null],
  [task({ progress: 'busy' }), 'progress: must be an object'],
  [task({ progress: { state: 'thinking' } }), 'progress.state: must be one of'],
  [task({ status: 'passed', progress: { state: 'reviewing' } }), 'progress.state: reviewing needs status running'],
  [task({ progress: { state: 'running', phase: 'coding' } }), 'progress.phase: must be tests or implementing'],
  [task({ progress: { state: 'running', turns: -1 } }), 'progress.turns: must be a whole number of at least 0'],
  [task({ progress: { state: 'running', max_turns: 2.5 } }), 'progress.max_turns: must be a whole number of at least 0'],
  [task({ progress: { state: 'running', started: 'now' } }), 'progress.started: must be a time in ms since the epoch'],
  [task({ progress: { state: 'running', mood: 'good' } }), 'progress.mood: unknown field'],
];
const clean = ev => JSON.parse(JSON.stringify(ev)); // drops the undefined phase

test('task progress: the shape, and that state agrees with status', () => {
  for (const [ev, want] of CASES) {
    const got = errs(clean(ev)).join('; ');
    if (want == null) assert.equal(got, '', JSON.stringify(ev.progress));
    else assert.ok(got.includes(want), `${JSON.stringify(ev.progress)}: ${got}`);
  }
});

test('task progress: python/designc/ledger.py gives the same verdicts', { skip: spawnSync('python3', ['-c', 'import yaml'], { encoding: 'utf8' }).status !== 0 && 'python3 with PyYAML is not available' }, () => {
  const py = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '..', 'python'))})
from designc import ledger
for line in sys.stdin:
    print(json.dumps(ledger.validate(json.loads(line))))
`;
  const r = spawnSync('python3', ['-c', py], { input: CASES.map(([ev]) => JSON.stringify(clean(ev))).join('\n') + '\n', encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const verdicts = r.stdout.trim().split('\n').map(l => JSON.parse(l).join('; '));
  CASES.forEach(([ev, want], i) => {
    if (want == null) assert.equal(verdicts[i], '', JSON.stringify(ev.progress));
    else assert.ok(verdicts[i].includes(want), `python, ${JSON.stringify(ev.progress)}: ${verdicts[i]}`);
  });
});

test('liveRuns carries progress and times each task: running against now, ended at its row, stopped at the run end', () => {
  const T = 1791400000000, s = n => T + n * 1000;
  const ev = (kind, at, o) => ({ ...base, kind, _ts: at, ...o });
  const events = [
    ev('run_started', s(0), { run: 'R1', handover: 'H1' }),
    ev('task', s(100), { task: 'T-1', status: 'passed', run: 'R1', handover: 'H1', progress: { state: 'passed', started: s(10), turns: 9 } }),
    ev('task', s(120), { task: 'T-2', status: 'running', run: 'R1', handover: 'H1', progress: { state: 'reviewing', phase: 'implementing', started: s(50), review_rounds: 1, max_review_rounds: 3, open_findings: 2 } }),
    ev('task', s(130), { task: 'T-3', status: 'running', run: 'R1', handover: 'H1' }),
  ];
  const [run] = Ledger.liveRuns(events, { now: s(200) });
  const by = Object.fromEntries(run.tasks.map(t => [t.task, t]));
  assert.equal(by['T-1'].elapsed, 90000);
  assert.equal(by['T-2'].elapsed, 150000);
  assert.equal(by['T-2'].progress.open_findings, 2);
  assert.equal(by['T-3'].progress, null);                  // an older pipeline: status only
  assert.equal(by['T-3'].elapsed, null);
  const [ended] = Ledger.liveRuns([...events, ev('run_ended', s(160), { run: 'R1', handover: 'H1', status: 'failed', reason: 'stopped' })], { now: s(500) });
  const t2 = ended.tasks.find(t => t.task === 'T-2');
  assert.equal(t2.status, 'stopped');
  assert.equal(t2.elapsed, 110000);                       // stopped with the run, not still counting
});

test('RunProgress: what a task is doing, its budgets and what to look at', () => {
  const now = 1791400000000 + 245000;
  const d = RunProgress.describe({ task: 'T-1', status: 'running', started: 1791400000000, progress: progress({ turns: 17, max_turns: 20 }) }, now);
  assert.equal(d.label, 'working');
  assert.equal(d.phase, 'implementing');
  assert.deepEqual(d.turns, { n: 17, max: 20, pct: 85, near: true });
  assert.equal(d.elapsed, '4m 05s');
  assert.equal(d.warning, '17 of 20 turns used');

  const r = RunProgress.describe({ task: 'T-2', status: 'running', started: now - 5000, progress: progress({ state: 'reviewing', review_rounds: 2, open_findings: 1 }) }, now);
  assert.equal(r.label, 'in review');
  assert.equal(r.warning, '1 open review finding');

  const done = RunProgress.describe({ task: 'T-3', status: 'passed', started: 0, elapsed: 3900000, progress: progress({ state: 'passed', turns: 20, max_turns: 20 }) }, now);
  assert.equal(done.phase, null);                         // no phase once ended
  assert.equal(done.warning, null);                       // a used-up budget only matters while running
  assert.equal(done.elapsed, '1h 05m');

  const old = RunProgress.describe({ task: 'T-4', status: 'running', progress: null }, now);
  assert.equal(old.label, 'working');
  assert.equal(old.turns, null);
  assert.equal(old.elapsed, null);

  assert.equal(RunProgress.tally([
    { status: 'running', progress: { state: 'running' } }, { status: 'running', progress: { state: 'reviewing' } },
    { status: 'running', progress: { state: 'running' } }, { status: 'passed', progress: { state: 'passed' } }, { status: 'stopped', progress: { state: 'running' } },
  ]), '2 working, 1 in review, 1 stopped, 1 passed');
  assert.equal(RunProgress.span(38000), '38s');
  assert.equal(RunProgress.budget(3, 0).pct, null);
});

test('a Factory task row with progress, as the projector writes it, is valid', () => {
  // The shape of RegistryLedgerProjector.WriteProgress in the Factory (Factory.Harness/Registry).
  const row = { ...base, kind: 'task', task: 'T-003', status: 'running', turns: 1, tokens_in: 10, tokens_out: 1, handover: 'H1', run: 'R1',
    progress: { state: 'ready', phase: 'tests', turns: 1, verify_attempts: 0, review_rounds: 0, open_findings: 0, max_turns: 5, max_verify_attempts: 3, max_review_rounds: 3, started: 1791400020000 } };
  assert.deepEqual(errs(row), []);
});
