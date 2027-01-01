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
  await expect(card).toContainText('1 of 3 services within ±25% of observed');
  const row = name => card.locator('tbody tr', { hasText: name });
  await expect(row('Auth Service')).toContainText('30');
  await expect(row('Auth Service')).toContainText('0%');
  await expect(row('Pricing Service')).toContainText('-60%');   // observed 100 ms, model 40 ms: the rules engine has no element
  await expect(row('Quote Web')).toContainText('-43%');
  await expect(card).toContainText('Same window as calibration: this checks the design\'s structure at the real load, not a forecast.');
  await card.locator('[data-backtest="close"]').click();
  await expect(card).toBeEmpty();
  expect(fs.readFileSync(model, 'utf8')).toBe(before);
});
