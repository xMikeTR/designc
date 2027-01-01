// Calibration with no hand configuration: no calibration block in designc.json, no d.telemetry.* on any element, exports in telemetry/.
// Refresh finds them, suggests which element each telemetry name belongs to, Map all goes through the approval card into the sandbox, and the measured values appear. Synthetic data only.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('Refresh detects the exports in telemetry/, suggests mappings, Map all applies them in the sandbox and a measured value shows', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-zero-config-registry');
  expect(JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).calibration).toBeUndefined();
  session = await launch(reg);
  const { page } = session;
  const model = path.join(reg, 'model/workspace.dsl'), before = fs.readFileSync(model, 'utf8');
  expect(before).not.toContain('d.telemetry');
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toBeVisible();
  await expect(page.locator('#plCalRefresh')).toBeVisible();   // detected, not configured
  await page.locator('#plCalRefresh').click();
  const box = page.locator('#plCal');
  await expect(box).toContainText('Suggested mappings');
  await expect(box).toContainText('pricing-api → pricingApi (Orders API)');
  await expect(box).toContainText('PRICING_WH → pricingWh (Warehouse)');
  await expect(box.locator('[data-plmap]').first()).toBeVisible();
  expect(fs.existsSync(path.join(reg, 'play/calibration/snowflake.json'))).toBe(true);   // refresh wrote the calibration, not the model
  expect(fs.readFileSync(model, 'utf8')).toBe(before);
  await box.locator('#plMapAll').click();
  const card = page.locator('.agcard').last();
  await expect(card).toContainText('Map ');
  await expect(card).toContainText('d.telemetry.warehouse');
  expect(await page.evaluate(() => ensureModelBuffer().model.getValue())).not.toContain('d.telemetry');   // nothing before the card is approved
  await card.locator('[data-agok]').click();
  await expect.poll(() => page.evaluate(() => ensureModelBuffer().model.getValue())).toMatch(/"d\.telemetry\.warehouse" "PRICING_WH"/);
  expect(fs.readFileSync(model, 'utf8')).toBe(before);   // the sandbox holds it until Stop, then Keep
  // the refresh reruns, so the measured values appear
  await expect.poll(() => page.evaluate(() => PlayView.cal && Object.keys(PlayView.cal.overrides).length)).toBeGreaterThan(0);
  await page.evaluate(() => { PlayView.sel = { type: 'node', id: 'pricingWh' }; playPopover(); });
  await expect(page.locator('#plPop')).toContainText(/measured from snowflake/);
  await page.keyboard.press('F5');
  await page.locator('.askcard [data-choice="1"]').click();   // Discard
  expect(fs.readFileSync(model, 'utf8')).toBe(before);
});

test('With no telemetry export the run bar says where to put one; an export dropped in while Play runs is picked up by Refresh', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-zero-config-registry');
  const saved = fs.mkdtempSync(path.join(path.dirname(reg), 'tel-'));
  fs.cpSync(path.join(reg, 'telemetry'), saved, { recursive: true });
  fs.rmSync(path.join(reg, 'telemetry'), { recursive: true });
  session = await launch(reg);
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('#plCal')).toContainText('No telemetry yet: put a Snowflake QUERY_HISTORY, App Insights or New Relic export in telemetry/, then Refresh.');
  await page.locator('#plCalRefresh').click();   // nothing there yet: a warning, nothing written
  expect(fs.existsSync(path.join(reg, 'play/calibration'))).toBe(false);
  fs.cpSync(saved, path.join(reg, 'telemetry'), { recursive: true });   // dropped in while Play runs
  await page.locator('#plCalRefresh').click();
  await expect(page.locator('#plCal')).toContainText('Suggested mappings');
  expect(fs.existsSync(path.join(reg, 'play/calibration/snowflake.json'))).toBe(true);
});
