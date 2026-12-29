// Build's read-only attachment uses a stand-in for Factory status. It never starts a runtime or an agent.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => {
  if (session) await session.app.close();
  session = null;
  cleanup();
});

// Registry copy, stand-in Factory script that prints the status file, and a snapshot writer.
function setup() {
  const { dir, reg } = copyRegistry('sample-registry');
  const repo = fs.realpathSync(dir);
  const id = '1'.repeat(32);
  const status = path.join(repo, 'status.json');
  const script = path.join(repo, 'factory.js');
  const cfg = path.join(reg, 'designc.json');
  fs.writeFileSync(script, `
    const fs = require('node:fs');
    const assert = require('node:assert/strict');
    assert.deepEqual(process.argv.slice(2), ${JSON.stringify(['dev-session-status', '--repo', repo, '--session', id, '--json'])});
    process.stdout.write(fs.readFileSync(${JSON.stringify(status)}, 'utf8'));
  `);
  const config = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  fs.writeFileSync(cfg, JSON.stringify({ ...config, dispatch: { check: `"${process.execPath}" "${script}" check` } }));
  const save = (statusName, url, validation = {}) => fs.writeFileSync(status, JSON.stringify({
    schemaVersion: 1, sessionId: id, repo, status: statusName, sandbox: 'local',
    worktree: path.join(repo, 'source worktree'), commit: 'a'.repeat(40),
    url, updatedAt: new Date().toISOString(),
    validation: {
      name: 'Source smoke check', status: 'passed', revision: 3, inputHash: 'a'.repeat(64),
      harnessHash: 'b'.repeat(64), modelRevision: 'c'.repeat(64), durationMs: 125, exitCode: 0, message: null,
      ...validation,
    },
  }));
  return { reg, repo, id, status, save };
}

test('attach to Factory, recover from a status read failure and detach @critical', async () => {
  const { reg, repo, id, status, save } = setup();
  save('ready', 'http://127.0.0.1:4173/');
  session = await launch(reg);
  const { app, page } = session;
  await app.evaluate((_electron, repo) => {
    global.designcE2eDialog = (name, options) => {
      if (name !== 'showOpenDialog' || !options.title.includes('original source repository')) {
        throw new Error('Unexpected dialog: ' + name);
      }
      return { canceled: false, filePaths: [repo] };
    };
  }, repo);
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  const panel = page.locator('#factorySourceSession');
  await panel.getByRole('button', { name: 'Attach to session' }).click();
  await page.locator('.askcard input').fill(id);
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(panel).toContainText('source worktree');
  await expect(panel).toContainText('Experimental source check');
  await expect(panel).toContainText('Source smoke check');
  await expect(panel).toContainText('Pinned model digest');
  await expect(panel.getByText('Passed', { exact: true })).toBeVisible();
  const open = panel.getByRole('button', { name: 'Open runtime in browser' });
  await expect(open).toBeVisible();
  const refresh = panel.getByRole('button', { name: 'Refresh status' });
  const modelInput = 'model/booking & fares.dsl';
  save('ready', 'http://127.0.0.1:4173/', {
    status: 'stale', revision: 4, modelInput, message: 'A new saved model is waiting for a check.',
  });
  await refresh.click();
  await expect(panel.getByText('Stale', { exact: true })).toBeVisible();
  await expect(panel.getByText('Passed', { exact: true })).toHaveCount(0);
  await expect(panel.getByText(modelInput, { exact: true })).toBeVisible();
  await expect(panel).toContainText('Sampled SHA-256');
  await expect(panel.locator(`code[title="${'c'.repeat(64)}"]`)).toBeVisible();
  await expect(panel).toContainText('A new saved model is waiting for a check.');

  fs.unlinkSync(status);
  await refresh.click();
  await expect(panel).toContainText('Showing the last available status.');
  await expect(panel).toContainText('Last reported: stale');
  await expect(open).toHaveCount(0);
  save('ready', 'http://127.0.0.1:4173/', {
    revision: 5, modelInput, modelRevision: 'd'.repeat(64), message: 'Booking authorization scenarios passed.',
  });
  await refresh.click();
  await expect(open).toBeVisible();
  await expect(panel.getByText('Passed', { exact: true })).toBeVisible();
  await expect(panel.locator(`code[title="${'d'.repeat(64)}"]`)).toBeVisible();
  await expect(panel).toContainText('Booking authorization scenarios passed.');
  await expect(panel).not.toContainText('Pinned model digest');
  // The preview button is still shown from the last poll; Factory has since stopped. Opening must refresh the panel.
  save('stopped', null);
  await open.dispatchEvent('click'); // the panel re-renders on every poll, which can detach the button under a normal click
  await expect(panel).toContainText('stopped');
  await expect(panel).toContainText('Factory is not reporting a ready local preview.');
  await expect(open).toHaveCount(0);
  await refresh.click();
  await expect(panel).toContainText('stopped');
  await expect(panel).toContainText('Last reported: passed');
  await expect(open).toHaveCount(0);
  await panel.getByRole('button', { name: 'Detach' }).click();
  await expect(panel.getByRole('button', { name: 'Attach to session' })).toBeVisible();
});

test('an attachment whose first status read fails recovers on its own, without Refresh @critical', async () => {
  const { reg, repo, id, status, save } = setup();
  expect(fs.existsSync(status)).toBe(false);
  session = await launch(reg);
  const { app, page } = session;
  await app.evaluate((_electron, repo) => {
    global.designcE2eDialog = (name, options) => {
      if (name !== 'showOpenDialog' || !options.title.includes('original source repository')) throw new Error('Unexpected dialog: ' + name);
      return { canceled: false, filePaths: [repo] };
    };
  }, repo);
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  const panel = page.locator('#factorySourceSession');
  await panel.getByRole('button', { name: 'Attach to session' }).click();
  await page.locator('.askcard input').fill(id);
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(panel.getByRole('button', { name: 'Detach' })).toBeVisible();
  await expect(panel).not.toContainText('source worktree');
  // Only the first-read failure exists now; the next automatic poll (5 s) must pick the snapshot up with no click.
  save('ready', 'http://127.0.0.1:4173/');
  await expect(panel).toContainText('source worktree', { timeout: 15000 });
  await expect(panel.getByRole('button', { name: 'Open runtime in browser' })).toBeVisible();
  await expect(panel.getByText('Passed', { exact: true })).toBeVisible();
});
