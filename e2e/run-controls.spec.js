// Pause, Cancel and Resume on a run in the Build view, the one-click set-up, and the question on quit. The "build" is a stub that only
// sleeps in the Terminal, and the stop and pause commands are stubs that append a line to a file: no Factory, agent or model ever starts.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => {
  if (session) { try { await session.app.evaluate(() => { global.designcE2eQuitGuard = false; }); await session.app.close(); } catch { /* already quit */ } }
  session = null; cleanup();
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lines = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
const untrustedProfile = () => { const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-e2e-ud-')); fs.writeFileSync(path.join(ud, 'state.json'), '{}'); return ud; };
const stubDialog = (app, answer) => app.evaluate((_, a) => {
  global.__asked = []; global.__answer = a;
  global.designcE2eDialog = (kind, o) => { global.__asked.push({ title: o.title, detail: o.detail }); return { response: global.__answer }; };
}, answer);

// A ready registry with a stub dispatch. `dispatch` overrides the stubs; `rows` are ledger rows written before launch.
async function boot({ dispatch = {}, userData, rows = () => [] } = {}) {
  const { dir, reg } = copyRegistry('e2e/fixtures/ready-registry');
  const repo = path.join(dir, 'app-repo');
  fs.mkdirSync(repo);
  const log = path.join(dir, 'stop.log'), rlog = path.join(dir, 'resume.log');
  const base = {
    label: 'Build it', command: 'echo started; sleep 60',
    stop: `echo cancel {run} {repo} >> '${log}'; echo 'Asked run to cancel.'`,
    pause: `echo pause {run} {repo} >> '${log}'; echo 'Asked run to pause.'`,
    resume: `echo resumed {run} >> '${rlog}'`,
  };
  const d = { ...base, ...dispatch };
  for (const k of Object.keys(d)) if (d[k] === null) delete d[k];
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', codebase: '../app-repo', dispatch: d }));
  const ledgerFile = path.join(reg, 'ledger', 'pipeline.jsonl');
  let n = 0;
  const row = (kind, o) => JSON.stringify({ schema_version: 1, event_id: `rc${++n}`, ts: Date.now(), kind, by: 'stub', system: 'stub', ...o });
  const add = (kind, o) => { fs.mkdirSync(path.dirname(ledgerFile), { recursive: true }); fs.appendFileSync(ledgerFile, row(kind, o) + '\n'); };
  rows({ reg, repo, add });
  session = await launch(reg, userData ? { userData } : {});
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  await page.getByRole('button', { name: 'Freeze the whole design' }).click();
  await expect(page.getByText(/^Handover \S+ frozen at r-/)).toBeVisible();
  const id = fs.readdirSync(path.join(reg, 'handovers'))[0];
  return { page, reg, dir, repo, log, rlog, id, add, runs: page.locator('#buildRuns') };
}
const started = (add, repo, id, run = 'run-a') => add('run_started', { run, handover: id, resume: { args: ['run', id, '--repo', repo, '--run-id', run] } });
// Build, Confirm: the stub build is now busy in the Terminal, and its run starts in the ledger.
async function build(ctx, run = 'run-a') {
  const { page, repo, id, add } = ctx;
  await page.locator('#sbBody [data-a="dispatch"]').click();
  await page.locator('[data-build]').getByRole('button', { name: 'Confirm' }).click();
  await expect(page.locator('#termBody')).toContainText('started');
  started(add, repo, id, run);
  await page.locator('[data-act="build"]').click();
  await expect(ctx.runs.locator(`[data-run-controls="${run}"]`)).toBeVisible();
}
const termText = page => page.locator('#termBody').innerText();

test('Pause runs the command at once with the run id and repo, while the Terminal is busy, and types nothing into it', async () => {
  const c = await boot();
  await build(c);
  await sleep(600);
  const before = await termText(c.page);
  await c.runs.locator('[data-rc-pause="run-a"]').click();               // one click, no confirm
  await expect(c.runs.locator('[data-run-pending="pause"]')).toHaveText('Pausing: finishing the current task');
  await expect.poll(() => lines(c.log), { timeout: 20000 }).toEqual([`pause run-a ${c.repo}`]);
  await expect(c.runs.locator('[data-run-sentence]')).toHaveText('Asked run to pause.');
  await expect(c.runs.locator('[data-rc-pause]')).toHaveCount(0);        // no second send
  await expect(c.runs.locator('[data-rc-cancel]')).toHaveCount(1);       // Cancel stays
  await c.page.locator('[data-act="build"]').click();                    // a re-render keeps the label
  await expect(c.runs.locator('[data-run-pending="pause"]')).toBeVisible();
  expect(await termText(c.page)).toBe(before);
  // The ledger shows the end: the label goes and Resume appears.
  c.add('run_ended', { run: 'run-a', handover: c.id, status: 'parked', reason: 'paused by you, resume with x' });
  await expect(c.runs.locator('[data-run-pending]')).toHaveCount(0);
  await expect(c.runs.locator('[data-resume="run-a"]')).toHaveCount(1);
  // The paused build has left the Terminal (the stub is stopped here): Resume asks on its card, and Confirm runs it.
  await c.page.getByRole('button', { name: 'Terminal', exact: true }).click();
  await c.page.locator('#termBody .xterm-helper-textarea').focus();
  await c.page.keyboard.press('Control+C');
  await sleep(800);
  await c.page.locator('[data-act="build"]').click();
  await c.runs.locator('[data-resume="run-a"]').click();
  await c.page.locator('[data-build]').getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => lines(c.rlog), { timeout: 20000 }).toEqual(['resumed run-a']);
});

test('Cancel asks first on a card: focus on Keep running, Escape closes, then Cancelling until the end shows', async () => {
  const c = await boot();
  await build(c);
  await c.runs.locator('[data-rc-cancel="run-a"]').click();
  const card = c.page.locator('[data-cancel-run]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('kept');
  await expect(card).toContainText('resume');
  await expect(card.getByRole('button', { name: 'Keep running' })).toBeFocused();
  await c.page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await sleep(800);
  expect(lines(c.log)).toEqual([]);
  await c.runs.locator('[data-rc-cancel="run-a"]').click();
  await card.getByRole('button', { name: 'Cancel run' }).click();
  await expect(c.runs.locator('[data-run-pending="cancel"]')).toHaveText('Cancelling');
  await expect.poll(() => lines(c.log), { timeout: 20000 }).toEqual([`cancel run-a ${c.repo}`]);
  await expect(c.runs.locator('[data-rc-cancel],[data-rc-pause]')).toHaveCount(0);
  c.add('run_ended', { run: 'run-a', handover: c.id, status: 'cancelled', reason: 'cancelled by you' });
  await expect(c.runs.locator('[data-run-pending]')).toHaveCount(0);
  await expect(c.runs.locator('[data-resume="run-a"]')).toHaveCount(1);   // a cancelled run can be resumed
});

test('a failing command shows its message and gives the buttons back', async () => {
  const c = await boot({ dispatch: { pause: "echo 'No run with id run-a in the repo' >&2; exit 1" } });
  await build(c);
  await c.runs.locator('[data-rc-pause="run-a"]').click();
  await expect(c.runs.locator('[data-run-error]')).toContainText('No run with id run-a');
  await expect(c.runs.locator('[data-rc-pause="run-a"]')).toHaveCount(1);
  await expect(c.runs.locator('[data-run-pending]')).toHaveCount(0);
});

test('a run whose repo designc cannot tell says so and runs nothing', async () => {
  const c = await boot();
  await c.page.locator('[data-act="build"]').click();
  c.add('run_started', { run: 'run-z', handover: c.id });                // no recorded command
  await expect(c.runs.locator('[data-rc-pause="run-z"]')).toBeVisible();
  await c.runs.locator('[data-rc-pause="run-z"]').click();
  await expect(c.runs.locator('[data-run-error]')).toContainText('cannot tell which repo run run-z');
  expect(lines(c.log)).toEqual([]);
});

test('an untrusted folder runs nothing', async () => {
  const c = await boot({ userData: untrustedProfile() });
  await stubDialog(session.app, 1);                                      // No
  c.add('run_started', { run: 'run-a', handover: c.id, resume: { args: ['run', c.id, '--repo', c.repo] } });
  await c.page.locator('[data-act="build"]').click();
  await c.runs.locator('[data-rc-pause="run-a"]').click();
  await expect(c.runs.locator('[data-run-error]')).toContainText('Not trusted');
  expect(lines(c.log)).toEqual([]);
  const asked = await session.app.evaluate(() => global.__asked);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked[0].detail).toContain('Command:');
});

test('no stop command: a hint with one-click set-up for a factory-s2 command, then both buttons work', async () => {
  const c = await boot({ dispatch: { command: 'factory-s2 run {handover} --repo {repo}', stop: null, pause: null } });
  c.add('run_started', { run: 'run-a', handover: c.id, resume: { args: ['run', c.id, '--repo', c.repo] } });
  await c.page.locator('[data-act="build"]').click();
  await expect(c.runs.locator('[data-run-nostop]')).toContainText('Pause and Cancel need two commands');
  await expect(c.runs.locator('[data-rc-pause]')).toHaveCount(0);
  await c.runs.locator('[data-rc-setup]').click();
  await expect(c.runs.locator('[data-rc-pause="run-a"]')).toBeVisible();
  await expect(c.runs.locator('[data-rc-cancel="run-a"]')).toBeVisible();
  const j = JSON.parse(fs.readFileSync(path.join(c.reg, 'designc.json'), 'utf8'));
  expect(j.dispatch.stop).toBe('factory-s2 stop {run} --repo {repo}');
  expect(j.dispatch.pause).toBe('factory-s2 stop {run} --pause --repo {repo}');
  expect(j.dispatch.command).toBe('factory-s2 run {handover} --repo {repo}');
});

test('no stop command and not a factory-s2 command: the hint links to Set up', async () => {
  const c = await boot({ dispatch: { stop: null, pause: null } });
  c.add('run_started', { run: 'run-a', handover: c.id, resume: { args: ['run', c.id, '--repo', c.repo] } });
  await c.page.locator('[data-act="build"]').click();
  await expect(c.runs.locator('[data-run-nostop]')).toContainText('no Pause or Cancel command');
  await expect(c.runs.locator('[data-rc-setup]')).toHaveCount(0);
  await c.runs.locator('[data-rc-open]').click();
  await expect(c.page.getByText('Pause command')).toBeVisible();
});

test('Resume shows for a paused run, and not for a failed run with no advice to resume', async () => {
  const c = await boot({ rows: ({ add, repo }) => {
    add('run_started', { run: 'run-p', handover: 'h1' }); add('run_ended', { run: 'run-p', handover: 'h1', status: 'parked', reason: 'paused by you, resume with x' });
    add('run_started', { run: 'run-f', handover: 'h2' }); add('run_ended', { run: 'run-f', handover: 'h2', status: 'failed', reason: 'it broke' });
  } });
  await c.page.locator('[data-act="build"]').click();
  await expect(c.runs.locator('[data-resume="run-p"]')).toHaveCount(1);
  await expect(c.runs.locator('[data-resume="run-f"]')).toHaveCount(0);
});

// ---- quit -------------------------------------------------------------------------------------------------------------------
const exited = () => session.app.waitForEvent('close');
const guardOn = () => session.app.evaluate(() => { global.designcE2eQuitGuard = true; });

test('quit asks "A build is running": Stay is focused and the default, Escape stays', async () => {
  const c = await boot();
  await build(c);
  await guardOn();
  await session.app.evaluate(({ app }) => app.quit());
  const q = c.page.locator('[data-quit-card]');
  await expect(q).toContainText('A build is running');
  await expect(q.getByRole('button')).toHaveText(['Pause and quit', 'Quit anyway', 'Stay']);
  await expect(q.getByRole('button', { name: 'Stay' })).toBeFocused();
  await c.page.keyboard.press('Escape');
  await expect(q).toHaveCount(0);
  await expect(c.page.locator('[data-run-controls="run-a"]')).toBeVisible();   // still here
  await session.app.evaluate(({ app }) => app.quit());
  await expect(q).toBeVisible();
  await q.getByRole('button', { name: 'Stay' }).click();
  await expect(q).toHaveCount(0);
  expect(lines(c.log)).toEqual([]);
});

test('Pause and quit sends pause, waits with the window open, and quits when the run ends', async () => {
  const c = await boot();
  await build(c);
  await guardOn();
  const gone = exited();
  await session.app.evaluate(({ app }) => app.quit());
  const q = c.page.locator('[data-quit-card]');
  await q.getByRole('button', { name: 'Pause and quit' }).click();
  await expect.poll(() => lines(c.log), { timeout: 20000 }).toEqual([`pause run-a ${c.repo}`]);
  await expect(q.locator('[data-quit-text]')).toHaveText('Finishing the current task, then quitting.');
  await expect(q.getByRole('button')).toHaveText(['Stay', 'Quit now']);
  await sleep(1500);
  await expect(q).toBeVisible();                                         // still waiting: the run has not ended
  c.add('run_ended', { run: 'run-a', handover: c.id, status: 'parked', reason: 'paused by you, resume with x' });
  await gone;
});

test('Pause and quit: a pause that fails says so and does not quit', async () => {
  const c = await boot({ dispatch: { pause: "echo 'cannot reach the run' >&2; exit 1" } });
  await build(c);
  await guardOn();
  await session.app.evaluate(({ app }) => app.quit());
  const q = c.page.locator('[data-quit-card]');
  await q.getByRole('button', { name: 'Pause and quit' }).click();
  await expect(q.locator('[data-quit-error]')).toContainText('Not quitting');
  await expect(q.locator('[data-quit-error]')).toContainText('cannot reach the run');
  await expect(q.getByRole('button', { name: 'Stay' })).toBeVisible();
});

test('no pause command: Pause and quit is left out; Quit anyway quits', async () => {
  const c = await boot({ dispatch: { pause: null } });
  await build(c);
  await guardOn();
  const gone = exited();
  await session.app.evaluate(({ app }) => app.quit());
  const q = c.page.locator('[data-quit-card]');
  await expect(q.getByRole('button')).toHaveText(['Quit anyway', 'Stay']);
  await Promise.all([gone, q.getByRole('button', { name: 'Quit anyway' }).click().catch(() => {})]);   // the window closes under the click
});

test('a run started outside designc does not ask on quit', async () => {
  const c = await boot();
  c.add('run_started', { run: 'run-x', handover: c.id, resume: { args: ['--repo', c.repo] } });
  await c.page.locator('[data-act="build"]').click();
  await expect(c.runs.locator('[data-rc-pause="run-x"]')).toBeVisible();
  await guardOn();
  const gone = exited();
  await session.app.evaluate(({ app }) => app.quit());
  await gone;
});

test('Build view with a running run, a pausing run, the cancel card and the quit question (screenshots)', async () => {
  const c = await boot();
  await build(c);
  const out = process.env.RC_SHOTS;
  const shot = async n => { if (out) await c.page.screenshot({ path: path.join(out, n) }); };
  await shot('1-running.png');
  await c.runs.locator('[data-rc-cancel="run-a"]').click();
  await expect(c.page.locator('[data-cancel-run]')).toBeVisible();
  await shot('3-cancel-card.png');
  await c.page.keyboard.press('Escape');
  await c.runs.locator('[data-rc-pause="run-a"]').click();
  await expect(c.runs.locator('[data-run-sentence]')).toBeVisible();
  await shot('2-pausing.png');
  await guardOn();
  await session.app.evaluate(({ app }) => app.quit());
  await expect(c.page.locator('[data-quit-card]')).toBeVisible();
  await shot('4-quit-question.png');
});

// ---- Resume uses the run's own repo; a repeat quit is never held silently ----------------------------------------------------
async function resumeCard(c, run) {
  await c.page.locator('[data-act="build"]').click();
  await c.runs.locator(`[data-resume="${run}"]`).click();
  return c.page.locator('[data-build]');
}
test('Resume fills {repo} from the run own repo: the card and the line that runs show it, not the codebase', async () => {
  const other = path.join(os.tmpdir(), 'designc-e2e-other-repo');
  const c = await boot({
    dispatch: { resume: null },
    rows: ({ add }) => {
      add('run_started', { run: 'run-o', handover: 'h1', resume: { args: ['run', 'h1', '--repo', other, '--run-id', 'run-o'] } });
      add('run_ended', { run: 'run-o', handover: 'h1', status: 'parked', reason: 'paused by you, resume with x' });
    },
  });
  fs.writeFileSync(path.join(c.reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', codebase: '../app-repo', dispatch: { label: 'Build it', command: 'echo hi', resume: `echo resumed {run} {repo} >> '${c.rlog}'` } }));
  await c.page.reload();
  const card = await resumeCard(c, 'run-o');
  await expect(card.locator('[data-build-repo]')).toContainText(other);
  await expect(card.locator('[data-build-repo]')).not.toContainText('app-repo');
  await expect(card.locator('[data-build-line]')).toContainText(other);
  await card.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => lines(c.rlog), { timeout: 20000 }).toEqual([`resumed run-o ${other}`]);
});
test('Resume with no recorded repo falls back to the codebase', async () => {
  const c = await boot({
    dispatch: { resume: null },
    rows: ({ add }) => {
      add('run_started', { run: 'run-n', handover: 'h1' });
      add('run_ended', { run: 'run-n', handover: 'h1', status: 'parked', reason: 'paused by you, resume with x' });
    },
  });
  fs.writeFileSync(path.join(c.reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', codebase: '../app-repo', dispatch: { label: 'Build it', command: 'echo hi', resume: `echo resumed {run} {repo} >> '${c.rlog}'` } }));
  await c.page.reload();
  const card = await resumeCard(c, 'run-n');
  await expect(card.locator('[data-build-repo]')).toContainText('app-repo');
  await card.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => lines(c.rlog), { timeout: 20000 }).toEqual([`resumed run-n ${c.reg + '/../app-repo'}`]);
});

test('a repeat quit with the card up gives one card and the window stays open', async () => {
  const c = await boot();
  await build(c);
  await guardOn();
  await session.app.evaluate(({ app }) => app.quit());
  const q = c.page.locator('[data-quit-card]');
  await expect(q).toBeVisible();
  await c.page.locator('[data-act="design"]').focus();
  await session.app.evaluate(({ app }) => { app.quit(); app.quit(); });
  await sleep(2600);                                                     // longer than the answer wait
  await expect(q).toHaveCount(1);
  await expect(q.getByRole('button', { name: 'Stay' })).toBeFocused();   // refocused
  await q.getByRole('button', { name: 'Stay' }).click();
  await expect(q).toHaveCount(0);
});
test('a repeat quit after the page lost the card asks again, and never leaves designc stuck', async () => {
  const c = await boot();
  await build(c);
  await guardOn();
  await session.app.evaluate(({ app }) => app.quit());
  await expect(c.page.locator('[data-quit-card]')).toBeVisible();
  await c.page.evaluate(() => { document.querySelector('[data-quit-card]').remove(); RCV.quit = null; });   // as after a reload
  await expect(c.page.locator('[data-quit-card]')).toHaveCount(0);
  await session.app.evaluate(({ app }) => app.quit());
  await expect(c.page.locator('[data-quit-card]')).toHaveCount(1);       // asked again
  await c.page.keyboard.press('Escape');
  await expect(c.page.locator('[data-quit-card]')).toHaveCount(0);
});
