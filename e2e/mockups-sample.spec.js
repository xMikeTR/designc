// File > Open Mockups Sample (sample-mockups/): the requirement-to-preview showcase. Not @critical: a demo folder, not a gate path.
// The test opens a copy of the folder the way main.js leaves it (a git repo, one commit), as a launch argument.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');
const git = require('../git');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('the mockups sample lists both mockups: v1 agreed and read-only, v2 a live draft that switches state', async () => {
  const { reg } = copyRegistry('sample-mockups');
  await git.initRepo(reg); await git.stage(reg, ['.']);
  await git.run(reg, ['-c', 'user.name=designc', '-c', 'user.email=designc@localhost', 'commit', '-m', 'Mockups sample']);
  expect(execFileSync('git', ['status', '--porcelain'], { cwd: reg, encoding: 'utf8' })).toBe('');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups', exact: true }).click();
  const special = page.locator('#special'), frame = page.frameLocator('#mkFrame');
  const picker = special.getByRole('combobox', { name: 'Mockup' });
  await expect(picker.locator('option')).toHaveText(['bordereaux', 'bordereaux-v2']);

  // v1: agreed, in the change it started, so read-only with no Start change.
  await picker.selectOption('bordereaux');
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  await expect(special.locator('[data-mk-status]')).toContainText('in change: bordereaux');
  await expect(special.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(special.getByRole('button', { name: 'Start change' })).toHaveCount(0);
  await expect(special.getByRole('button', { name: 'Agreed', exact: true })).toHaveCount(0);
  await expect(special.locator('#mkSide')).toContainText('AC-RE2001-1');
  await expect(special.locator('#mkSide')).toContainText('TS-RE2001-1');

  // v2: a draft that draws, switches state, and can be agreed.
  await picker.selectOption('bordereaux-v2');
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  await expect(special.getByRole('button', { name: 'Agreed', exact: true })).toBeVisible();
  await expect(special.locator('#mkNew')).toContainText('1 new component');
  await special.getByRole('combobox', { name: 'State' }).selectOption('empty');
  await expect(page.locator('#mkFrame')).toHaveAttribute('src', /state=empty/);
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
});
