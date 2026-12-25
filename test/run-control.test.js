const { test } = require('node:test');
const assert = require('node:assert/strict');
const RC = require('../renderer/runcontrol.js');
const Dispatch = require('../renderer/dispatch.js');
const Setup = require('../renderer/setup.js');
const Ledger = require('../renderer/ledger.js');
const Main = require('../run-control.js');

const S2 = 'factory-s2 run {handover} --repo /w/app';
const start = (args, o = {}) => ({ kind: 'run_started', run: 'r1', handover: 'H', resume: { args }, ...o });

test('repoOf: the absolute --repo of the run, either spelling; the last run_started wins', () => {
  assert.deepEqual(RC.repoOf([start(['run', 'h', '--repo', '/w/app'])], 'r1'), { repo: '/w/app' });
  assert.deepEqual(RC.repoOf([start(['run', '--repo=C:\\w\\app'])], 'r1'), { repo: 'C:\\w\\app' });
  assert.deepEqual(RC.repoOf([start(['--repo', '/old']), start(['--repo', '/new'])], 'r1'), { repo: '/new' });
});
test('repoOf: says so instead of guessing when it cannot tell', () => {
  for (const ev of [[], [start(['run', 'h'])], [start(['--repo', 'rel/dir'])], [{ kind: 'run_started', run: 'r1' }], [start(['--repo', '/x'], { run: 'other' })]])
    assert.match(RC.repoOf(ev, 'r1').error, /cannot tell which repo run r1/);
});

const sec = { command: S2, stop: 'factory-s2 stop {run} --repo {repo}', pause: 'factory-s2 stop {run} --pause --repo {repo}' };
test('lineFor: fills run and repo; pause and cancel use their own command', () => {
  const a = { run: 'r1', handover: '/h/H', repo: '/w/app', registry: '/reg', base: 'main' };
  assert.equal(RC.lineFor(sec, { ...a, action: 'cancel' }, 'linux').line, "factory-s2 stop 'r1' --repo '/w/app'");
  assert.match(RC.lineFor(sec, { ...a, action: 'pause' }, 'linux').line, /--pause --repo/);
});
test('lineFor: a quoted repo path with a space is one argument; Windows quotes its own way', () => {
  const a = { action: 'pause', run: 'r1', handover: '/h/H', repo: '/w/my app', registry: '/r', base: 'main' };
  assert.match(RC.lineFor(sec, a, 'linux').line, /--repo '\/w\/my app'$/);
  assert.match(RC.lineFor(sec, { ...a, repo: 'C:\\w\\my app' }, 'win32').line, /--repo .*my app/);
});
test('lineFor: an env prefix is kept as written', () => {
  const s = { command: 'x', stop: 'FOO=1 "/opt/f s2/factory-s2" stop {run} --repo {repo}' };
  assert.match(RC.lineFor(s, { action: 'cancel', run: 'r1', handover: '/h/H', repo: '/w', registry: '/r', base: 'main' }, 'linux').line, /^FOO=1 "\/opt\/f s2\/factory-s2" stop 'r1' --repo /);
});
test('lineFor: refuses a missing command, a relative or missing repo, a bad run id, and an unchosen target', () => {
  const a = { action: 'cancel', run: 'r1', handover: '/h/H', repo: '/w', registry: '/r', base: 'main' };
  assert.match(RC.lineFor({ command: 'x' }, a).error, /no stop command/);
  assert.match(RC.lineFor({ command: 'x' }, { ...a, action: 'pause' }).error, /no pause command/);
  assert.match(RC.lineFor(sec, { ...a, repo: 'rel' }).error, /cannot tell which repo/);
  assert.match(RC.lineFor(sec, { ...a, repo: null }).error, /cannot tell which repo/);
  assert.match(RC.lineFor(sec, { ...a, run: 'r1; rm -rf /' }).error, /run id/);
  assert.match(RC.lineFor({ a: { command: 'x', stop: 's {run}' }, b: { command: 'y', stop: 't {run}' } }, a).error, /Choose which/);
  assert.equal(RC.lineFor({ a: { command: 'x', stop: 's {run}' }, b: { command: 'y', stop: 't {run}' } }, { ...a, target: 'b' }).target, 'b');
  assert.match(RC.lineFor(sec, { ...a, action: 'kill' }).error, /pause or cancel/);
});
test('offered: only the commands that are set', () => {
  assert.deepEqual(RC.offered({ command: 'x' }), { pause: false, cancel: false, targets: 1 });
  assert.deepEqual(RC.offered({ command: 'x', stop: 's {run}' }), { pause: false, cancel: true, targets: 1 });
  assert.deepEqual(RC.offered(undefined), { pause: false, cancel: false, targets: 0 });
});

test('dispatch settings and validation carry stop and pause', () => {
  assert.equal(Dispatch.settings({ command: 'x', stop: 's {run}' }).targets[0].stop, 's {run}');
  assert.equal(Dispatch.settings({ command: 'x' }).targets[0].pause, null);
  assert.match(Dispatch.settings({ command: 'x', pause: 5 }).error, /dispatch\.pause must be a command/);
  assert.match(Dispatch.settings({ s2: { command: 'x', stop: '' } }).error, /dispatch\.s2\.stop must be a command/);
});
test('Setup.validate and merge handle stop and pause', () => {
  const d = (o) => ({ dispatch: { command: 'x {handover}', ...o } });
  assert.deepEqual(Setup.validate(d({ stop: 's {run}', pause: 'p {run}' })), []);
  assert.equal(Setup.validate(d({ stop: 's {nope}' }))[0].field, 'dispatch.stop');
  assert.equal(Setup.validate(d({ pause: 'p {nope}' }))[0].field, 'dispatch.pause');
  const m = Setup.merge({}, d({ stop: 's {run}', pause: 'p {run}' }));
  assert.equal(m.dispatch.stop, 's {run}');
  assert.equal(m.dispatch.pause, 'p {run}');
});

test('setupLines: keeps an env prefix, a quoted program path and dotnet run; refuses anything else', () => {
  assert.deepEqual(RC.setupLines('factory-s2 run {handover} --repo {repo}'), { stop: 'factory-s2 stop {run} --repo {repo}', pause: 'factory-s2 stop {run} --pause --repo {repo}' });
  assert.equal(RC.setupLines('FOO=1 "/opt/my tools/factory-s2" run {handover}').stop, 'FOO=1 "/opt/my tools/factory-s2" stop {run} --repo {repo}');
  assert.equal(RC.setupLines('dotnet run --project /s/Factory.S2 -- run {handover}').pause, 'dotnet run --project /s/Factory.S2 -- stop {run} --pause --repo {repo}');
  for (const bad of ['', 'make build', 'factory-s2 run x && rm -rf y', 'factory-s2 run x | tee l', 'factory-s2 build', 'factory-s2 run a\nb', 'dotnet run --project /s/Other -- run {handover}', null])
    assert.equal(RC.setupLines(bad), null, String(bad));
});
test('setupFor: only a target with neither command that runs factory-s2; the rest of the section is kept', () => {
  const r = RC.setupFor({ command: S2, check: 'c', label: 'L' });
  assert.equal(r.key, 'default'.length ? r.key : '');
  assert.equal(r.section.check, 'c');
  assert.match(r.section.pause, /--pause/);
  assert.equal(RC.setupFor({ command: S2, stop: 's {run}' }), null);
  assert.equal(RC.setupFor({ command: 'make' }), null);
  const n = RC.setupFor({ a: { command: 'make' }, b: { command: S2, label: 'B' } });
  assert.equal(n.key, 'b');
  assert.equal(n.section.a.stop, undefined);
  assert.match(n.section.b.stop, /stop \{run\}/);
});

const row = (o) => ({ run: 'r1', handover: 'H', status: 'running', started: 1, ...o });
test('resumable: paused and cancelled yes; parked on a question or a new-run cause no; failed only on the Factory own advice', () => {
  assert.equal(RC.resumable(row({ status: 'cancelled' })), true);
  assert.equal(RC.resumable(row({ status: 'parked', reason: 'paused by you, resume with x' })), true);
  assert.equal(RC.resumable(row({ status: 'parked', reason: 'ND-1', explanation: { cause: 'needs_decision', next: ['answer it'] } })), true);
  assert.equal(RC.resumable(row({ status: 'parked', reason: 'x', explanation: { cause: 'scope_reverted', next: ['start again with a new run id'] } })), false);
  assert.equal(RC.resumable(row({ status: 'running' })), false);
  assert.equal(RC.resumable(row({ status: 'failed' })), false);
  assert.equal(RC.resumable(row({ status: 'failed', explanation: { cause: 'x', next: ['re-run with --run-id r1'] } })), true);
  assert.equal(RC.resumable(row({ status: 'failed', explanation: { cause: 'x', next: ['re-run with --run-id r10'] } })), false);
  assert.equal(RC.resumable(row({ status: 'failed', explanation: { cause: 'scope_reverted', next: ['start again with a new run id'] } })), false);
  assert.equal(RC.resumable(null), false);
});

test('Ledger.resumeCheck: cancelled and paused may resume; a run parked on an open question stays blocked; failed stays blocked', () => {
  const ev = (status, reason) => [{ kind: 'run_started', run: 'r1', handover: 'H', _ts: 0 }, { kind: 'run_ended', run: 'r1', handover: 'H', status, reason, _ts: 2 }];
  assert.equal(Ledger.resumeCheck(Ledger.derive(ev('cancelled')), 'r1').ok, true);
  assert.equal(Ledger.resumeCheck(Ledger.derive(ev('parked', 'paused by you, resume with x')), 'r1').ok, true);
  const q = [{ kind: 'needs_decision', id: 'ND-1', question: 'q', status: 'open', _ts: 1 }, ...ev('parked', 'ND-1')];
  assert.equal(Ledger.resumeCheck(Ledger.derive(q), 'r1').ok, false);
  const qc = [{ kind: 'needs_decision', id: 'ND-1', question: 'q', status: 'open', payload: { run_id: 'r1' }, _ts: 1 }, ...ev('cancelled')];
  assert.equal(Ledger.resumeCheck(Ledger.derive(qc), 'r1').ok, false);
  assert.equal(Ledger.resumeCheck(Ledger.derive(ev('failed')), 'r1').ok, false);
});

test('pendingStore: no double send; failure restores; survives re-render; belongs to its run; ends with the run', () => {
  const p = RC.pendingStore();
  assert.equal(p.begin('r1', 'pause', 100), true);
  assert.equal(p.begin('r1', 'pause', 101), false);            // still sending
  assert.equal(p.view(row(), 102).label, 'Pausing');
  p.sent('r1', 'Asked', 110);
  assert.equal(p.view(row(), 120).label, 'Pausing: finishing the current task');
  assert.equal(p.view(row(), 120).label, 'Pausing: finishing the current task');   // a re-render asks again
  assert.equal(p.view(row({ run: 'r2' }), 120), null);          // another run is not touched
  assert.equal(p.begin('r1', 'pause', 130), false);            // pausing already
  assert.equal(p.begin('r1', 'cancel', 130), true);           // cancel stays available while pausing
  p.failed('r1', 'nope');
  assert.equal(p.view(row(), 140).label, 'Pausing: finishing the current task');   // back to pausing, with the error
  assert.equal(p.view(row(), 140).error, 'nope');
  assert.equal(p.begin('r1', 'cancel', 150), true);
  p.sent('r1', 'ok', 151);
  assert.equal(p.begin('r1', 'cancel', 160), false);
  assert.equal(p.begin('r1', 'pause', 160), false);            // a cancel is never downgraded
  assert.equal(p.view(row({ status: 'cancelled' }), 170), null);   // the ledger shows the end: gone
  assert.equal(p.begin('r1', 'pause', 180), true);
});
test('pendingStore: a failure with nothing before restores the buttons; a stuck label says so and allows a retry', () => {
  const p = RC.pendingStore();
  p.begin('r1', 'cancel', 0); p.failed('r1', 'boom');
  assert.deepEqual(p.view(row(), 1), { phase: 'failed', action: 'cancel', error: 'boom' });
  assert.equal(p.begin('r1', 'cancel', 2), true);
  p.sent('r1', 'ok', 3);
  assert.equal(p.view(row(), 3 + RC.STUCK_MS.cancel).stuck, undefined);
  const v = p.view(row(), 4 + RC.STUCK_MS.cancel);
  assert.equal(v.stuck, true);
  assert.match(v.message, /has not ended after 2 minutes/);
  assert.equal(p.begin('r1', 'cancel', 4 + RC.STUCK_MS.cancel), true);
});
test('pendingStore: a run that started again is not pending any more', () => {
  const p = RC.pendingStore();
  p.begin('r1', 'pause', 100); p.sent('r1', 'ok', 101);
  assert.equal(p.view(row({ started: 500 }), 200), null);
});

test('ownedRuns: only a running run whose handover was launched from the live, busy terminal of designc', () => {
  const L = [{ terminal: 't1', handover: 'H', at: 10000 }];
  const sh = { id: 't1', alive: true, busy: true };
  assert.deepEqual(RC.ownedRuns([row({ started: 10500 })], L, sh).map(r => r.run), ['r1']);
  assert.deepEqual(RC.ownedRuns([row({ started: 4000 })], L, sh), []);                 // began before the line was sent: someone else's
  assert.deepEqual(RC.ownedRuns([row({ started: 10500, handover: 'Z' })], L, sh), []); // another handover
  assert.deepEqual(RC.ownedRuns([row({ started: 10500, status: 'parked' })], L, sh), []);
  assert.deepEqual(RC.ownedRuns([row({ started: 10500 })], L, { ...sh, busy: false }), []);   // the line ended: killed, not running
  assert.deepEqual(RC.ownedRuns([row({ started: 10500 })], L, { ...sh, alive: false }), []);
  assert.deepEqual(RC.ownedRuns([row({ started: 10500 })], L, { ...sh, busy: null }).length, 1);   // Windows cannot tell: ledger decides
  assert.deepEqual(RC.ownedRuns([row({ started: 10500 })], [{ ...L[0], terminal: 't2' }], sh), []);
  assert.deepEqual(RC.ownedRuns([row({ started: 10500 })], [{ ...L[0], run: 'other' }], sh), []);   // a Resume of another run
  assert.deepEqual(RC.ownedRuns([row({ started: 10500 })], L, null), []);
});
test('quitPlan: nothing running asks nothing; Pause and quit only with a pause command; Stay is the default', () => {
  assert.deepEqual(RC.quitPlan([], true), { ask: false });
  const a = RC.quitPlan([row()], true);
  assert.deepEqual(a.choices.map(c => c.label), ['Pause and quit', 'Quit anyway', 'Stay']);
  assert.equal(a.default, 'stay');
  assert.equal(a.title, 'A build is running');
  assert.deepEqual(RC.quitPlan([row()], false).choices.map(c => c.id), ['quit', 'stay']);
});

test('runLine: the sentence on success, the error on failure, a timeout is not success, a missing shell is said', async () => {
  const env = { ...process.env, SHELL: '/bin/sh' };
  const ok = await Main.runLine("echo 'Asked run r1 to pause.'; echo more", { cwd: '/', env });
  assert.deepEqual(ok, { ok: true, message: 'Asked run r1 to pause.' });
  const bad = await Main.runLine("echo 'No run with id r9' >&2; exit 1", { cwd: '/', env });
  assert.deepEqual(bad, { ok: false, message: 'No run with id r9' });
  const slow = await Main.runLine('sleep 5', { cwd: '/', env, timeout: 200 });
  assert.equal(slow.ok, false);
  assert.match(slow.message, /did not finish/);
  const gone = await Main.runLine('true', { cwd: '/', env: { ...env, SHELL: '/nonexistent/sh' } });
  assert.match(gone.message, /not found/);
});
test('shellFor: a login shell for bash, plain -c otherwise, PowerShell on Windows', () => {
  assert.deepEqual(Main.shellFor('linux', { SHELL: '/bin/bash' }).args('x'), ['-l', '-c', 'x']);
  assert.deepEqual(Main.shellFor('linux', { SHELL: '/bin/dash' }).args('x'), ['-c', 'x']);
  assert.equal(Main.shellFor('win32', {}).exe, 'powershell.exe');
});

test('resumeRepo: the run own absolute repo, else the fallback as before', () => {
  assert.equal(RC.resumeRepo([start(['--repo', '/w/other'])], 'r1', '/w/code'), '/w/other');
  assert.equal(RC.resumeRepo([start(['run', 'h'])], 'r1', '/w/code'), '/w/code');
  assert.equal(RC.resumeRepo([start(['--repo', 'rel'])], 'r1', '/w/code'), '/w/code');
  assert.equal(RC.resumeRepo([], 'r1', '/w/code'), '/w/code');
});

// The quit guard in main, with a fake app and window.
function guard({ enabled = true } = {}) {
  const sent = [], handlers = {}, calls = { quit: 0, close: 0 };
  const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, isCrashed: () => false, send: (...a) => sent.push(a) }, on() {}, close: () => calls.close++ };
  const app = { quit: () => calls.quit++, whenReady: () => new Promise(() => {}) };
  const g = Main.install({ app, handle: (n, f) => { handlers[n] = f; }, getWin: () => win, getRoot: () => '/r', readSettings: () => ({}), ensureTrusted: async () => true, envFor: async () => ({}), enabled: () => enabled });
  const hold = () => { let prevented = false; const r = g.hold({ preventDefault: () => { prevented = true; } }); return r && prevented; };
  return { sent, handlers, calls, hold };
}
test('quit guard: a repeat quit while shown asks the page again and restarts the timer; nobody answering lets the quit go', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const g = guard();
  assert.equal(g.hold(), true);
  assert.equal(g.sent.length, 1);
  g.handlers['quit:answer']('shown');
  t.mock.timers.tick(5000);
  assert.equal(g.calls.quit, 0);                 // shown: the question is up, no timeout
  assert.equal(g.hold(), true);                  // the person quits again (the page may have lost the card)
  assert.equal(g.sent.length, 2);                // asked again
  t.mock.timers.tick(2100);
  assert.equal(g.calls.quit, 1);                 // nobody answered: the quit goes ahead, never stuck
});
test('quit guard: a repeat quit answered again stays held; Stay releases', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const g = guard();
  g.hold(); g.handlers['quit:answer']('shown');
  g.hold(); g.handlers['quit:answer']('shown');
  t.mock.timers.tick(5000);
  assert.equal(g.calls.quit, 0);
  g.handlers['quit:answer']('stay');
  assert.equal(g.hold(), true);                  // a later quit asks afresh
  assert.equal(g.sent.length, 3);
});
