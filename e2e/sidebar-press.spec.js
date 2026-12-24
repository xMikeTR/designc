// A click on a sidebar button is not lost when the sidebar is redrawn between mouse down and mouse up (a file-watcher reload does that).
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });
test('a sidebar button still works when the sidebar is redrawn between mouse down and mouse up', async () => {
  const { reg } = copyRegistry('fixtures/ui-project');
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl' }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pin = page.locator('#sbBody .clause').getByRole('button', { name: 'Pin' }).first();
  await expect(pin).toBeVisible();
  const box = await pin.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => renderSidebar()); // what a reload of the files does: every button is a new element
  await page.mouse.up();
  await expect(page.locator('#toasts, .toast').first()).toContainText('Set up this folder, UI pack', { timeout: 3000 });
});
test('a press that is dragged off the sidebar button and released elsewhere does nothing, even after a redraw', async () => {
  const { reg } = copyRegistry('fixtures/ui-project');
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl' }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pin = page.locator('#sbBody .clause').getByRole('button', { name: 'Pin' }).first();
  await expect(pin).toBeVisible();
  const box = await pin.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => { window.__sbClicks = 0; document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#sbBody button')) window.__sbClicks++; }, true); renderSidebar(); });
  await page.mouse.move(box.x + box.width + 400, box.y + box.height / 2, { steps: 5 }); // off the sidebar, onto the main area
  await page.mouse.up();
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.__sbClicks)).toBe(0); // no click on any sidebar button
  await expect(page.locator('#toasts, .toast').filter({ hasText: 'Set up this folder, UI pack' })).toHaveCount(0);
});
