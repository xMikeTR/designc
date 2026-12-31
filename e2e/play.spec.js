// Play mode: the Play button on the C4 sheet runs the loaded design in a sandbox. Agents never delete, skip or loosen these tests (AGENTS.md).
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });
test('Play runs the design in a sandbox: metrics move, a slider is marked sandbox', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  await page.locator('#sheetPlay').click();
  await expect(page.locator('#plRoot')).toBeVisible();
  await expect(page.locator('#plM_lat')).toHaveText(/\d+ ms/, { timeout: 15000 });
  await expect(page.locator('#plM_ok')).toHaveText(/\d+(\.\d)? %/);
  await page.locator('#plSvg [data-pl="api"]').dispatchEvent('pointerdown');
  await expect(page.locator('#plInsp')).toContainText('Sandbox: changes are not saved to the model');
  await expect(page.locator('#plf_capacity')).toHaveText('model');
  await page.locator('#plp_capacity').fill('10');
  await expect(page.locator('#plf_capacity')).toHaveText('sandbox');
  await expect(page.locator('#plFind')).toContainText(/Fares API is (running at|dropping)/, { timeout: 20000 });
  await page.locator('#plReset').click();
  await expect(page.locator('#plf_capacity')).toHaveText('model');
});
