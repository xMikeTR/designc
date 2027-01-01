// Play's live app view: the mockup bound to the import edge shows the state the run puts it in, from the model; editing the model changes it;
// a state the run reaches that the screen lacks is marked, and one click adds it to the draft.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const editModel = (page, from, to) => page.evaluate(([a, b]) => { const m = ensureModelBuffer().model, t = m.getValue(); if (!t.includes(a)) throw new Error('no ' + a); m.setValue(t.replace(a, b)); }, [from, to]);
const shot = async (page, name) => { if (process.env.PLAY_SHOTS) { await page.setViewportSize({ width: 1900, height: 1000 }); await page.evaluate(() => A.canvasApi && A.canvasApi.fit()); await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.PLAY_SHOTS, name) }); } };

test('live app: Import orders is loading 168 s and lacks an error state; d.calls once makes it ready after 2.9 s; Add error state writes the draft', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  await page.evaluate(() => { PlayApp.state.mode = 'dock'; });   // these journeys look at the docked pane; the Play window has its own in play.spec.js
  const spec = path.join(reg, 'mockups', 'import-orders', 'spec.json');
  await expect(page.locator('#plApp')).toHaveCount(0);   // not playing: no live pane
  await page.keyboard.press('F5');
  const pane = page.locator('#plApp');
  await expect(pane).toBeVisible({ timeout: 15000 });
  await expect(pane.locator('.pa-chip.on')).toHaveText(/loading · 16\d s/, { timeout: 15000 });
  await expect(pane.locator('.pa-miss')).toContainText('no error state');
  await expect(pane.locator('.pa-frame')).toHaveAttribute('src', /mockup:\/\/m\/import-orders\?state=loading/);
  await expect(page.locator('#special .dcv-ov-mark[data-mark="bad"]').first()).toBeVisible();
  await shot(page, 'play-app-slow.png');
  // the model is edited: the screen follows within a moment
  await editModel(page, '"d.calls" "per-item"', '"d.calls" "once"');
  await expect(pane.locator('.pa-chip.on')).toHaveText(/ready after 2\.\d s/, { timeout: 5000 });
  await expect(pane.locator('.pa-frame')).toHaveAttribute('src', /state=ready/);
  await shot(page, 'play-app-fixed.png');
  // back to the slow design, then the replay: it passes through loading and ends at the resting chip
  await editModel(page, '"d.calls" "once"', '"d.calls" "per-item"');
  await expect(pane.locator('.pa-chip.on')).toHaveText(/loading · 16\d s/, { timeout: 5000 });
  await pane.locator('[data-pa=replay]').click();
  await expect(pane.locator('.pa-chip.on')).toHaveText(/ready after 1?\d\d s/, { timeout: 7000 });
  // the call can still fail, so the screen still lacks its error state: one click adds it
  await expect(pane.locator('[data-pa=add][data-kind=error]')).toBeVisible({ timeout: 5000 });
  const before = fs.readFileSync(spec, 'utf8');
  await pane.locator('[data-pa=add][data-kind=error]').click();
  await expect.poll(() => fs.readFileSync(spec, 'utf8')).not.toBe(before);
  const after = JSON.parse(fs.readFileSync(spec, 'utf8'));
  expect(after.states.error.failed).toEqual(['orders']);
  expect(after.source.relationship).toContain('Imports one dropped row');
  await expect(pane.locator('[data-pa=add]')).toHaveCount(0);
  // one undo step on the Mockups tab
  expect(await page.evaluate(() => Mockup.canUndo(MV.stacks['import-orders']))).toBe(true);
  await page.keyboard.press('F5');   // the model is back as it was: nothing to ask
  await expect(page.locator('#plApp')).toHaveCount(0);
});

test('live app: a new screen goes live once its Data from names a relationship', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  await page.evaluate(() => { PlayApp.state.mode = 'dock'; });   // these journeys look at the docked pane; the Play window has its own in play.spec.js
  await page.keyboard.press('F5');
  const pane = page.locator('#plApp');
  await expect(pane).toBeVisible({ timeout: 15000 });
  await page.evaluate(async () => { MV.name = 'order-list'; await mvWrite('order-list', JSON.stringify(Mockup.blank('order-list', mvPack().templates), null, 2) + '\n'); });
  await expect(pane.locator('[data-pa-pick] option', { hasText: 'order-list' })).toHaveCount(1, { timeout: 5000 });
  await pane.locator('[data-pa-pick]').selectOption('order-list');
  await expect(pane.locator('.pa-note')).toContainText('not bound');
  await pane.locator('[data-pa-src]').selectOption({ label: 'Orders UI -> Orders API: Imports one dropped row' });
  await expect(pane.locator('.pa-chip.on')).toHaveText(/loading · 16\d s/, { timeout: 5000 });
  await expect(pane.locator('.pa-miss').first()).toContainText('no loading state');
  await pane.locator('[data-pa=add][data-kind=loading]').click();
  await expect(pane.locator('[data-pa=add][data-kind=loading]')).toHaveCount(0, { timeout: 5000 });
});
