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
