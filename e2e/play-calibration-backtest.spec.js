// Backtest: after calibrating from an App Insights export, the Backtest button runs the design at the observed load and shows, per service, the
// observed end-to-end time against the model's. Synthetic rows only (pricing-svc calls a rules engine the design does not model).
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('Backtest shows observed against model per service, the missing dependency shows as a gap, and nothing is written to the model', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-backtest-registry');
  session = await launch(reg);
  const { page } = session;
  const model = path.join(reg, 'model/workspace.dsl'), before = fs.readFileSync(model, 'utf8');
  await page.keyboard.press('F5');
  await expect(page.locator('#plCalRefresh')).toBeVisible();
  await expect(page.locator('[data-backtest="open"]')).toHaveCount(0);   // no telemetry read yet, so nothing to compare with
  await page.locator('#plCalRefresh').click();
  await expect(page.locator('#plCal')).toContainText(/appinsights 2026-\d\d-\d\d to 2026-\d\d-\d\d/);
  await page.locator('[data-backtest="open"]').click();
  const card = page.locator('#plBacktest');
  await expect(card).toContainText('Model matches observed on 1 of 3 services (±25%)');
  const row = name => card.locator('tbody tr', { hasText: name });
  await expect(row('Auth Service')).toContainText('30');
  await expect(row('Auth Service')).toContainText('0%');
  await expect(row('Pricing Service')).toContainText('-60%');   // observed 100 ms, model 40 ms: the rules engine has no element
  await expect(row('Quote Web')).toContainText('-43%');
  await expect(card).toContainText('Today is judged against the telemetry (same window: a structure check, not a forecast).');
  await expect(card).not.toContainText('your changes move');   // nothing edited: only Observed and Model
  await expect(card.locator('th', { hasText: 'With your changes' })).toHaveCount(0);
  await card.locator('[data-backtest="close"]').click();
  await expect(card).toBeEmpty();
  expect(fs.readFileSync(model, 'utf8')).toBe(before);
});

test('An experiment in the sandbox shows as a change from Today, and Today stays judged against the telemetry', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-backtest-registry');
  session = await launch(reg);
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('#plCalRefresh')).toBeVisible();
  await page.locator('#plCalRefresh').click();
  await expect(page.locator('#plCal')).toContainText(/appinsights 2026-\d\d-\d\d to 2026-\d\d-\d\d/);
  // the experiment: Pricing answers faster (a cache, say), made in the sandbox as any Play edit is
  await page.evaluate(() => { const m = ensureModelBuffer().model, t = m.getValue(), a = '"d.telemetry.service" "pricing-svc"'; if (!t.includes(a)) throw new Error('no ' + a); m.setValue(t.replace(a, a + ' "d.latency.max" "10"')); });
  await page.locator('[data-backtest="open"]').click();
  const card = page.locator('#plBacktest');
  await expect(card).toContainText('Model matches observed on 1 of 3 services (±25%) \u00b7 your changes move');
  await expect(card).toContainText(/largest improvement: Quote Web \u2212\d+ ms \(\u2212\d+%\)/);
  const row = name => card.locator('tbody tr', { hasText: name });
  await expect(row('Pricing Service')).toContainText('-60%');   // Today is judged as before
  await expect(row('Quote Web')).toContainText('-43%');
  await expect(row('Quote Web').locator('td.good')).toHaveCount(1);
  await expect(card).toContainText('With your changes is compared with Today, never with the telemetry.');
  await expect(card).toContainText('largest improvement: Quote Web \u221230 ms (\u221234%)');
  await expect(row('Pricing Service')).toContainText('100');   // observed
  await expect(row('Pricing Service')).toContainText('\u221230 ms (\u221275%)');   // Today 40 ms, with your changes 10 ms
  await expect(row('Auth Service')).toContainText('0 ms (0%)');   // not touched by the experiment
});
