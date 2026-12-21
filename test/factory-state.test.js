// F2 H2: where the Factory is with a sent change, read from the pipeline rows the Factory projects into the registry
// (run_started, run_stage, run_ended with status parked for a checkpoint, handover_closed). Wording is Checkpoint.cs's.
const test = require('node:test');
const assert = require('node:assert/strict');
const FS = require('../renderer/factorystate.js');

const H = '20261220-abcd1234', run = 'r-1';
let t = 1000;
const row = (kind, f) => ({ kind, handover: H, run, _ts: (t += 10), ...f });
const derive = (events, extra = {}) => FS.derive({ handover: H, sent: true, events, ...extra });
const unitMsg = 'unit W-2 failed its gates (build failed: CS1002). Earlier units stay on factory/r-1. Next: fix the design on change/orders, re-send, approve the new head on the PR, then re-run with --run-id r-1';

test('not sent is a draft; sent with no Factory row is awaiting build', () => {
  assert.equal(FS.derive({ handover: H, sent: false, events: [] }).state, 'draft');
  assert.equal(derive([]).state, 'awaiting');
  assert.equal(derive([row('run_started', { handover: 'other' })]).state, 'awaiting', 'another handover\'s run is not ours');
});

test('a run started with no end is building, with its latest stage', () => {
  const s = derive([row('run_started'), row('run_stage', { stage: 'building', detail: 'unit 2 of 3' })]);
  assert.equal(s.state, 'building'); assert.equal(s.stage, 'building'); assert.equal(s.detail, 'unit 2 of 3'); assert.equal(s.runId, run);
  assert.equal(derive([row('run_started'), row('run_stage', { handover: undefined, stage: 'review' })]).stage, 'review', 'a stage row may name only the run');
});

test('a unit checkpoint: the unit, the findings and the exact resume command', () => {
  const s = derive([row('run_started'), row('run_ended', { status: 'parked', reason: unitMsg })]);
  assert.equal(s.state, 'checkpoint'); assert.equal(s.kind, 'unit'); assert.equal(s.unit, 'W-2'); assert.equal(s.findings, 'build failed: CS1002');
  assert.equal(s.runId, run); assert.match(s.resume, /--run-id r-1$/); assert.equal(s.resent, false);
});

test('a full-check checkpoint, a drift checkpoint and a re-plan checkpoint', () => {
  const full = derive([row('run_started'), row('run_ended', { status: 'parked', reason: 'the full check of the units built so far against the re-approved design abcdef1234 failed (2 tests red). Next: fix the design on change/orders, re-send' })]);
  assert.deepEqual([full.state, full.kind, full.findings], ['checkpoint', 'full_check', '2 tests red']);
  const drift = derive([row('run_started'), row('run_ended', { status: 'parked', reason: 'registry main has moved since this design was approved; new on main: abc1 x. Next: bring main into change/orders (designc), re-send, approve, then re-run with --run-id r-1' })]);
  assert.deepEqual([drift.state, drift.kind], ['checkpoint', 'drift']); assert.match(drift.findings, /new on main: abc1 x$/);
  const re = derive([row('run_started'), row('run_ended', { status: 'parked', reason: 'the design change needs a re-plan: task t1 (element X is no longer in the design) no longer map. Built units are not rebuilt. Next: x' })]);
  assert.deepEqual([re.state, re.kind], ['checkpoint', 'replan']);
});

test('a re-send after the checkpoint is noted; a park for another reason is just parked', () => {
  const ev = [row('run_started'), row('run_ended', { status: 'parked', reason: unitMsg })];
  assert.equal(derive(ev, { lastSentTs: ev[1]._ts + 5 }).resent, true);
  assert.equal(derive(ev, { lastSentTs: ev[1]._ts - 5 }).resent, false);
  const p = derive([row('run_started'), row('run_ended', { status: 'parked', reason: 'waiting on a decision D-0007' })]);
  assert.equal(p.state, 'parked'); assert.equal(p.reason, 'waiting on a decision D-0007');
});

test('a resumed run is building again, and the latest attempt wins', () => {
  const s = derive([row('run_started'), row('run_ended', { status: 'parked', reason: unitMsg }), row('run_started')]);
  assert.equal(s.state, 'building');
});

test('succeeded is built; a failed run says so; done needs the handover on main or a handover_closed row', () => {
  const ev = [row('run_started'), row('run_ended', { status: 'succeeded' })];
  assert.equal(derive(ev).state, 'built');
  assert.equal(derive([row('run_started'), row('run_ended', { status: 'failed', reason: 'qa_failed: x' })]).state, 'failed');
  assert.equal(derive(ev, { onMain: true }).state, 'done');
  assert.equal(derive([...ev, row('handover_closed', { outcome: 'merged' })]).state, 'done');
  assert.equal(derive([], { onMain: true }).state, 'done', 'main has it even with no row');
});

test('the checkpoint field wins over the reason text, and the Next advice is dropped from its findings', () => {
  const cp = { kind: 'unit', unit: 'W-9', findings: 'unit W-9 failed its gates (red). Earlier units stay on x. Next: fix the design' };
  const s = derive([row('run_started'), row('run_ended', { status: 'parked', reason: 'text that matches nothing', checkpoint: cp })]);
  assert.deepEqual([s.state, s.kind, s.unit], ['checkpoint', 'unit', 'W-9']);
  assert.equal(s.findings, 'unit W-9 failed its gates (red). Earlier units stay on x');
  const d = derive([row('run_started'), row('run_ended', { status: 'parked', reason: unitMsg, checkpoint: { kind: 'drift', findings: 'registry main has moved' } })]);
  assert.deepEqual([d.kind, d.unit, d.label], ['drift', undefined, 'Checkpoint: main moved'], 'the field beats a reason that says unit');
  const bad = derive([row('run_started'), row('run_ended', { status: 'parked', reason: unitMsg, checkpoint: { kind: 'nonsense' } })]);
  assert.equal(bad.unit, 'W-2', 'a malformed field falls back to the text');
});

test('built shows the code PR from code_merged of the same run; none is fine', () => {
  const ev = [row('run_started'), row('code_merged', { handover: undefined, code_pr: 'https://x/pr/9', registry_pr: 'https://x/pr/3', registry_commit: 'abc' }), row('run_ended', { status: 'succeeded' })];
  const s = derive(ev);
  assert.deepEqual([s.state, s.codePr, s.registryPr, s.registryCommit], ['built', 'https://x/pr/9', 'https://x/pr/3', 'abc']);
  assert.equal(derive([row('run_started'), row('code_merged', { code_pr: 'p', run: 'other' }), row('run_ended', { status: 'succeeded' })]).codePr, undefined);
  assert.equal(derive([row('run_started'), row('run_ended', { status: 'succeeded' })]).codePr, undefined);
});

test('the resume command is the whole command when run_started recorded the args, quoted where needed', () => {
  const cp = () => row('run_ended', { status: 'parked', reason: unitMsg }); // called after the run_started row: rows are ordered by _ts
  const args = ['run', '--repo', '/work/my repo', '--registry', '../reg', '--azdo', '--handover', "it's", '--run-id', run];
  const s = derive([row('run_started', { resume: { args } }), cp()]);
  assert.equal(s.resume, `dotnet run --project src/Factory.S2 -- run --repo '/work/my repo' --registry ../reg --azdo --handover 'it'\\''s' --run-id r-1`);
  assert.equal(FS.resumeCommand(run, ['run', 'a"b']), `dotnet run --project src/Factory.S2 -- run 'a"b'`);
});

test('on win32 the resume command is quoted for PowerShell, elsewhere it stays POSIX', () => {
  const pre = 'dotnet run --project src/Factory.S2 -- ';
  const args = ['run', '--repo', 'C:\\work\\my repo', '--handover', "it's", 'a$b', 'x;y', 'a,b', '#1', 'plain-1.0', 'a"b', 'a`b', '(x)', '{y}', 'a&b', 'a|b', '<f>', '@l'];
  const w = FS.resumeCommand(run, args, 'win32');
  assert.equal(w, pre + "run --repo 'C:\\work\\my repo' --handover 'it''s' 'a$b' 'x;y' 'a,b' '#1' plain-1.0 'a\"b' 'a`b' '(x)' '{y}' 'a&b' 'a|b' '<f>' '@l'");
  assert.equal(FS.resumeCommand(run, ['a$b', "it's"], 'linux'), pre + "a$b 'it'\\''s'");
  assert.equal(FS.resumeCommand(run, ['a$b'], undefined), pre + 'a$b');
  const cp = () => row('run_ended', { status: 'parked', reason: unitMsg });
  assert.equal(derive([row('run_started', { resume: { args: ['run', "it's"] } }), cp()], { platform: 'win32' }).resume, pre + "run 'it''s'");
});

test('no recorded args (older rows, a malformed field, another run) keep the fallback command', () => {
  const cp = () => row('run_ended', { status: 'parked', reason: unitMsg }); // called after the run_started row: rows are ordered by _ts
  const fallback = 'dotnet run --project src/Factory.S2 -- run <the options of the first run> --run-id r-1';
  assert.equal(derive([row('run_started'), cp()]).resume, fallback);
  assert.equal(derive([row('run_started', { resume: { args: 'run' } }), cp()]).resume, fallback);
  assert.equal(derive([row('run_started', { resume: { args: [] } }), cp()]).resume, fallback);
  assert.equal(derive([row('run_started', { run: 'other', resume: { args: ['run'] } }), row('run_started'), cp()]).resume, fallback);
});
