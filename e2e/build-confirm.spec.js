// Build and Resume run on confirm: Build opens a card (handover, repo, builder, the exact line), Confirm types that line into the
// Terminal and presses Enter. The builder here is a stub that appends a line to a file: no real build or agent ever starts.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const lines = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);

// A ready registry with a stub dispatch (and a git repo beside it for {repo}), frozen through the Design sidebar.
async function frozen({ withResume = false, userData } = {}) {
  const { dir, reg } = copyRegistry('e2e/fixtures/ready-registry');
  const repo = path.join(dir, 'app-repo');
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]);
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a.txt'), 'x'); git('add', '.'); git('commit', '-qm', 'init');
  const log = path.join(dir, 'build.log'), rlog = path.join(dir, 'resume.log');
  const dispatch = { label: 'Build it', command: `echo built {base} {repo} >> '${log}'` };
  if (withResume) dispatch.resume = `echo resumed {run} {handover} >> '${rlog}'`;
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', codebase: '../app-repo', dispatch }));
  if (withResume) {
    const row = (n, kind, o) => JSON.stringify({ schema_version: 1, event_id: `bc${n}`, ts: Date.now() - (10 - n) * 60000, kind, by: 'stub', system: 'stub', ...o });
    fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
    fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), [row(1, 'run_started', { run: 'run-a', handover: '20261015-65fa159e' }), row(2, 'run_ended', { run: 'run-a', handover: '20261015-65fa159e', status: 'parked', reason: 'stopped for the night' })].join('\n') + '\n');
  }
  session = await launch(reg, userData ? { userData } : {});
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  await page.getByRole('button', { name: 'Freeze the whole design' }).click();
  await expect(page.getByText(/^Handover \S+ frozen at r-/)).toBeVisible();
  const id = fs.readdirSync(path.join(reg, 'handovers'))[0];
  return { page, reg, dir, repo, log, rlog, id, build: page.locator('#sbBody [data-a="dispatch"]'), card: page.locator('[data-build]') };
}

test('Build then Confirm runs the shown line in the Terminal: two clicks, no typing', async () => {
  const { page, reg, log, id, build, card } = await frozen();
  const repo = `${reg}/../app-repo`;                                    // the path as designc.json names it, under the registry
  await expect(build).toHaveText(`Build it ${id}`);
  await build.click();                                                   // click 1
  await expect(card).toBeVisible();
  await expect(card.locator('[data-build-handover]')).toContainText(id);
  await expect(card.locator('[data-build-repo]')).toContainText(repo);
  await expect(card.locator('[data-build-builder]')).toContainText('Build it');
  await expect(card).toHaveAttribute('data-build', '');
  expect(await card.getByRole('dialog').getAttribute('aria-label')).toBe('Build');
  // The line is behind "Show command".
  await expect(card.locator('[data-build-line]')).toBeHidden();
  await card.getByRole('button', { name: 'Show command' }).click();
  const shown = await card.locator('[data-build-line]').textContent();
  expect(shown).toContain('echo built ');
  expect(shown).toContain(`'${repo}'`);
  await expect(card.getByRole('button', { name: 'Hide command' })).toHaveAttribute('aria-expanded', 'true');
  expect(lines(log)).toEqual([]);                                        // nothing has run yet
  await card.getByRole('button', { name: 'Confirm' }).click();           // click 2
  await expect(card).toHaveCount(0);
  await expect.poll(() => lines(log), { timeout: 20000 }).toEqual([`built main ${repo}`]);
  // What the shell ran is what the card showed.
  await expect(page.locator('#termBody')).toContainText('echo built');
  await expect(page.getByText('Build started in the Terminal.')).toBeVisible();
});

test('Cancel and Escape run nothing, and focus goes back to the Build button', async () => {
  const { page, log, build, card } = await frozen();
  await build.click();
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toHaveCount(0);
  await expect(build).toBeFocused();
  await build.click();
  await expect(card).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await sleep(1500);
  expect(lines(log)).toEqual([]);
  await expect(page.locator('#termBody')).not.toContainText('echo built');
});

test('a double click on Build opens one card, and a double click on Confirm starts one build', async () => {
  const { page, log, build, card } = await frozen();
  await build.dblclick();
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: 'Confirm' }).dblclick();
  await expect(card).toHaveCount(0);
  await expect.poll(() => lines(log).length, { timeout: 20000 }).toBe(1);
  await sleep(2000);
  expect(lines(log)).toHaveLength(1);
});

test('a Terminal that is busy, or holds half-typed text, is not run into', async () => {
  const { page, log, build, card } = await frozen();
  await page.getByRole('button', { name: 'Terminal', exact: true }).click();
  await expect(page.locator('#termBody .xterm')).toBeVisible();
  await sleep(1500);                                                     // let the shell print its prompt
  await page.locator('#termBody .xterm-helper-textarea').focus();
  await page.keyboard.type('sleep 30');
  await build.click();
  await expect(page.getByText(/command line that has not been run/)).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.locator('#termBody .xterm-helper-textarea').focus();
  await page.keyboard.press('Enter');                                    // now sleep runs
  await sleep(800);
  await build.click();
  await expect(page.getByText(/busy running sleep/)).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.locator('#termBody .xterm-helper-textarea').focus();
  await page.keyboard.press('Control+C');
  await sleep(800);
  await build.click();                                                   // the shell is free again
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Cancel' }).click();
  expect(lines(log)).toEqual([]);
});

test('Resume on a parked run gets the same confirm', async () => {
  const { page, dir, rlog, id } = await frozen({ withResume: true });
  await page.locator('[data-act="build"]').click();
  const resume = page.locator('#buildRuns [data-resume="run-a"]');
  await expect(resume).toHaveCount(1);
  await resume.click();
  const card = page.locator('[data-build]');
  await expect(card).toBeVisible();
  expect(await card.getByRole('dialog').getAttribute('aria-label')).toBe('Resume');
  await card.getByRole('button', { name: 'Cancel' }).click();
  await sleep(800);
  expect(lines(rlog)).toEqual([]);
  await resume.click();
  await card.getByRole('button', { name: 'Show command' }).click();
  await expect(card.locator('[data-build-line]')).toContainText('echo resumed ');
  await card.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => lines(rlog), { timeout: 20000 }).toEqual([expect.stringMatching(/^resumed run-a .*20261015-65fa159e$/)]);
});

test('the confirm card, shown (screenshot)', async () => {
  const { page, build, card } = await frozen();
  await build.click();
  await card.getByRole('button', { name: 'Show command' }).click();
  await expect(card.locator('[data-build-line]')).toBeVisible();
  if (process.env.B1_SHOT) await page.screenshot({ path: process.env.B1_SHOT });
});

// Folder trust is asked at the click, not only when the shell opened: a pull or checkout can change the command afterwards.
const untrustedProfile = () => { const ud = fs.mkdtempSync(path.join(require('os').tmpdir(), 'designc-e2e-ud-')); fs.writeFileSync(path.join(ud, 'state.json'), '{}'); return ud; };
const stubDialog = (app, answer) => app.evaluate((_, a) => {
  global.__asked = []; global.__answer = a;
  global.designcE2eDialog = (kind, o) => { global.__asked.push({ title: o.title, detail: o.detail }); return { response: global.__answer }; };
}, answer);
const askedNow = app => app.evaluate(() => global.__asked);

test('trusted folder, shell open, designc.json changed on disk: Build asks again, and No runs nothing', async () => {
  const { page, reg, dir, build, card, log } = await frozen({ userData: untrustedProfile() });
  const { app } = session;
  await stubDialog(app, 0);
  await page.getByRole('button', { name: 'Terminal', exact: true }).click();      // opening the shell asks once: Trust
  await expect(page.locator('#termBody .xterm')).toBeVisible();
  await expect.poll(async () => (await askedNow(app)).length).toBe(1);
  await sleep(1500);
  const f = path.join(reg, 'designc.json'), j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.dispatch.command = `echo pulled-in >> '${path.join(dir, 'pulled.log')}'`;   // what a git pull could do
  fs.writeFileSync(f, JSON.stringify(j));
  await stubDialog(app, 1);                                                      // No
  await build.click();
  await expect.poll(async () => (await askedNow(app)).length).toBe(1);
  const a = (await askedNow(app))[0];
  expect(a.detail).toMatch(/commands it can run have changed/);
  expect(a.detail).toContain('pulled-in');
  await expect(card).toHaveCount(0);
  await sleep(800);
  expect(lines(log)).toEqual([]);
  expect(fs.existsSync(path.join(dir, 'pulled.log'))).toBe(false);
});
