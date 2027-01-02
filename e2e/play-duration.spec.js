// Play with d.duration: the job's run length, the four-way comparison, and two runs of one job at once.
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('a job with d.duration shows its run length and the four-way table; two runs overlap', async () => {
  const { reg } = copyRegistry('fixtures/play-duration-registry');
  session = await launch(reg);
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('#plVar')).toBeAttached({ timeout: 15000 });
  await page.evaluate(() => { PlayView.sel = { type: 'node', id: 'rebuild' }; playPopover(); });
  const four = page.locator('#plPop #plFour');
  await expect(four).toBeVisible({ timeout: 10000 });
  await expect(four.locator('th')).toHaveCount(5);
  await expect(page.locator('#plPop')).toContainText('equally long in all four');
  await expect(page.locator('#plPop')).toContainText('20 to 90 s');
  // two starts of the same job: both run
  const n = await page.evaluate(() => { const rt = PlayView.rt; rt.startRun('rebuild'); rt.startRun('rebuild'); const s = rt.state.s.rebuild; return (s.more || []).length + (s.runLeft > 0 ? 1 : 0); });
  expect(n).toBeGreaterThanOrEqual(2);
});
