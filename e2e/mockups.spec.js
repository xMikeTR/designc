// The Mockups view (renderer/mockupview.js): a draft screen spec in mockups/<name>/spec.json drawn in a sandboxed frame.
// Not @critical: a draft view, not a gate path (test/e2e-guard.test.js pins only the critical journeys).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can open a mockup, see it drawn, and switch its state', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  // A seeded draft: the UI project's bordereaux screen spec, as a mockup.
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(dir, 'spec.json'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await expect(special.getByRole('combobox', { name: 'Mockup' })).toHaveValue('bordereaux');
  const frame = page.frameLocator('#mkFrame');
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  // A state switch redraws the frame with that state's data.
  await special.getByRole('combobox', { name: 'State' }).selectOption('ready');
  await expect(special.getByRole('combobox', { name: 'State' })).toHaveValue('ready');
  await expect(page.locator('#mkFrame')).toHaveAttribute('src', /state=ready/);
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  // Select mode reports an element into the agent chat box.
  await special.getByRole('button', { name: 'Select' }).click();
  await frame.locator('[data-ui-id]').first().click();
  await expect(page.locator('#agInput')).toHaveValue(/\[mockup bordereaux: .*data-ui-id/);
});

test('selected controls stay outlined, show a chip, and Ask the agent / Clear use the chat box lines', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(dir, 'spec.json'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special'), frame = page.frameLocator('#mkFrame');
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  await expect(special.locator('#mkSel')).toBeHidden();
  await special.getByRole('button', { name: 'Select' }).click();
  const pls = frame.locator('.mk-pl');
  await pls.nth(0).click();
  await pls.nth(1).click();
  await expect(special.locator('#mkSel')).toContainText('2 selected');
  await expect(frame.locator('.mk-sel')).toHaveCount(2);
  // The agent panel did not open by itself.
  await expect(page.locator('#agInput')).toBeHidden();
  // A second click deselects and removes that line.
  await pls.nth(1).click();
  await expect(special.locator('#mkSel')).toContainText('1 selected');
  await expect(frame.locator('.mk-sel')).toHaveCount(1);
  await pls.nth(1).click();
  await expect(special.locator('#mkSel')).toContainText('2 selected');
  await special.getByRole('button', { name: 'Ask the agent' }).click();
  await expect(page.locator('#agInput')).toBeVisible();
  const v = await page.locator('#agInput').inputValue();
  expect((v.match(/\[mockup bordereaux:/g) || []).length).toBe(2);
  // A state switch keeps the selection.
  await special.getByRole('combobox', { name: 'State' }).selectOption('empty');
  await expect(frame.locator('.mk-sel')).toHaveCount(2);
  await expect(special.locator('#mkSel')).toContainText('2 selected');
  await special.getByRole('button', { name: 'Clear' }).click();
  await expect(special.locator('#mkSel')).toBeHidden();
  await expect(frame.locator('.mk-sel')).toHaveCount(0);
  await expect(page.locator('#agInput')).toHaveValue('');
});
