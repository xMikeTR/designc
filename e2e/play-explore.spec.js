// Play explores what the model allows: the run bar lists the worst case found per check with its conditions, says what the model leaves unsaid,
// follows the model as it is edited, and Replay sets the sandbox and the live app to a found case.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const editModel = (page, from, to) => page.evaluate(([a, b]) => { const m = ensureModelBuffer().model, t = m.getValue(); if (!t.includes(a)) throw new Error('no ' + a); m.setValue(t.replace(a, b)); }, [from, to]);
const shot = async (page, name) => { if (process.env.PLAY_SHOTS) { await page.setViewportSize({ width: 1900, height: 1000 }); await page.evaluate(() => A.canvasApi && A.canvasApi.fit()); await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.PLAY_SHOTS, name) }); } };
const NIGHTLY = 'nightly = container "Nightly Order Import" "Reloads the order history; runs 5 to 10 minutes" "Scheduled job"';

test('explore: the overlap and the missing schedule are found; a schedule edit clears both; Replay drives the live app', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  await page.evaluate(() => { PlayApp.state.mode = 'dock'; });   // the docked pane
  await page.keyboard.press('F5');
  const finds = page.locator('#plFinds');
  await expect(finds.locator('.pl-f-bad', { hasText: 'Nightly Order Import holds 8/8 slots' }).first()).toBeVisible({ timeout: 15000 });
  await expect(finds.locator('.pl-f-unknown', { hasText: 'Nightly Order Import has no d.schedule' })).toHaveCount(1);
  await expect(page.locator('#plRows, #plMult, #plJobs, #plCold')).toHaveCount(0);   // no hand-made controls
  await expect(page.locator('#plTl')).toBeVisible();
  await shot(page, 'play-explore.png');
  // Replay the 500-row case: the clock, the jobs and the rows are set, and the live app shows the screen loading
  await finds.locator('.pl-f-bad', { hasText: '500 rows' }).first().locator('[data-plrp]').click();
  await expect(page.locator('#plClock')).toContainText('replay');
  await expect(page.locator('#plApp .pa-chip').first()).toContainText('loading', { timeout: 7000 });
  await page.locator('#plRun').click();
  await expect(page.locator('#plClock')).toContainText('live');
  // the model gets a schedule during Play: the overlap and the unknown go away
  await editModel(page, NIGHTLY, NIGHTLY + ' { properties { "d.schedule" "daily 02:00" } }');
  await expect(finds.locator('.pl-f-unknown', { hasText: 'Nightly Order Import has no d.schedule' })).toHaveCount(0, { timeout: 8000 });
  await expect(finds.locator('.pl-f-bad', { hasText: 'holds 8/8 slots' })).toHaveCount(0);
  await shot(page, 'play-explore-scheduled.png');
  await editModel(page, ' { properties { "d.schedule" "daily 02:00" } }', '');
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toHaveCount(0);
});
