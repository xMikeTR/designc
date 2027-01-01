// Connect telemetry: the card in Play's calibration bar finds the user's own `snow` connections and writes designc.json calibration.snowflake.live for them, so no JSON is
// hand-written. A fake `snow` on PATH answers; no real CLI is ever started. Synthetic data only.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, makeFakeSnow, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('Connect telemetry finds the snow connections, tests one, writes designc.json, and the first pull then measures the warehouse', async () => {
  const { reg } = copyRegistry('fixtures/play-connect-telemetry-registry');
  const snow = makeFakeSnow(), cfgPath = path.join(reg, 'designc.json'), raw = fs.readFileSync(cfgPath, 'utf8'), before = JSON.parse(raw);
  expect(before.calibration).toBeUndefined();
  session = await launch(reg, { snow });
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toBeVisible();
  await expect(page.locator('#plCal')).toContainText('No telemetry yet');
  await page.getByRole('button', { name: 'Connect telemetry' }).click();
  const card = page.locator('#plConnect');
  await expect(card).toContainText('Snowflake CLI 3.0.0 found');
  await expect(card).toContainText('Azure Application Insights');
  await expect(card).toContainText('set up by hand for now: designc.json calibration.appinsights.live');
  await expect(card).toContainText('set up by hand for now: designc.json calibration.newrelic.live');
  expect(snow.calls()).toEqual([['--version']]);   // nothing else until a click
  await card.getByRole('button', { name: 'Find connections' }).click();
  await expect(card.getByRole('radio', { name: /work \(default\)/ })).toBeChecked();
  await expect(card.getByRole('radio', { name: /^home$/ })).not.toBeChecked();
  await expect(card).not.toContainText('acme-test');   // parameters never reach the page
  await expect(card).not.toContainText('****');
  await card.getByRole('button', { name: 'Test' }).click();
  await expect(card).toContainText(/OK: account acme-test, user analyst, role ANALYST/);
  expect(fs.readFileSync(cfgPath, 'utf8')).toBe(raw);   // nothing written yet
  await card.getByRole('button', { name: 'Use this connection' }).click();
  await expect(page.getByText('Snowflake connected (work). Refresh calibration pulls from it; the first pull asks you to approve the exact command.')).toBeVisible();
  const after = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  expect(after.calibration.snowflake.live.connection).toBe('work');
  const rest = { ...after }; delete rest.calibration; expect(rest).toEqual(before);   // every other key is unchanged
  await expect(card).toContainText('connected (work)');
  await expect(page.locator('#plCalRefresh')).toHaveText('Pull live');   // live is now configured
  const pulled = snow.calls().length;
  expect(snow.calls().some(a => a[0] === 'sql')).toBe(false);   // never automatic
  await page.locator('#plCalRefresh').click();   // the approval gate is bypassed in e2e; unit tests cover it
  await expect(page.getByText(/snowflake: pulled 28 days \(n=\d+\)/)).toBeVisible();
  await expect.poll(() => fs.existsSync(path.join(reg, 'telemetry/snowflake-live.json'))).toBe(true);
  const sql = snow.calls().slice(pulled).find(a => a[0] === 'sql');
  expect(sql.slice(0, 3)).toEqual(['sql', '-c', 'work']);
  await expect.poll(() => page.evaluate(() => PlayView.cal && Object.keys(PlayView.cal.overrides).length)).toBeGreaterThan(0);
  await page.evaluate(() => { PlayView.sel = { type: 'node', id: 'pricingWh' }; playPopover(); });
  await expect(page.locator('#plPop')).toContainText(/measured from snowflake/);
  expect(fs.readFileSync(snow.log, 'utf8')).not.toContain('--password');
});

test('With snow not installed the card says so and writes nothing', async () => {
  const { reg } = copyRegistry('fixtures/play-connect-telemetry-registry');
  const empty = path.join(require('os').tmpdir(), 'designc-e2e-nosnow-' + process.pid); fs.mkdirSync(empty, { recursive: true });
  const cfgPath = path.join(reg, 'designc.json'), before = fs.readFileSync(cfgPath, 'utf8');
  try {
    session = await launch(reg, { env: { PATH: empty } });
    const { page } = session;
    await page.keyboard.press('F5');
    await page.getByRole('button', { name: 'Connect telemetry' }).click();
    await expect(page.locator('#plConnect')).toContainText('snow not found: install the Snowflake CLI, then reopen this card');
    await expect(page.locator('#plConnect').getByRole('button', { name: 'Find connections' })).toHaveCount(0);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(before);
  } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});
