// readiness: the status bar item and the Readiness tab. Each test runs on a fresh copy of a registry (see helpers.js).
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('the status bar shows what is missing and the Readiness tab groups it by feature', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  const item = page.locator('#status [data-s="ready"]');
  await expect(item).toBeVisible({ timeout: 30000 });
  await expect(item).toHaveText(/^(Ready|Setup: \d+ missing)$/);
  await item.click();
  await expect(page.getByRole('heading', { name: 'Readiness', level: 1 })).toBeVisible();
  for (const g of ['Design', 'Agent', 'Factory']) await expect(page.locator('#special .rd-group h3', { hasText: g })).toBeVisible();
  await expect(page.locator('#special .rd-row').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
});
