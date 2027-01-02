// Connect telemetry: the card in Play's calibration bar finds the user's own `snow` connections and writes designc.json calibration.snowflake.live for them, so no JSON is
// hand-written. A fake `snow` on PATH answers; no real CLI is ever started. Synthetic data only.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, makeFakeSnow, makeFakeAz, makeFakeNewrelic, cleanup } = require('./helpers');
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
  await expect(card).toContainText('az not found: install the Azure Application Insights CLI, then reopen this card');   // none of the other CLIs is on PATH here
  await expect(card).toContainText('newrelic not found: install the New Relic CLI, then reopen this card');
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

test('Connect telemetry finds the App Insights apps, tests az, writes designc.json, and never shows an instrumentation key, connection string or subscription id', async () => {
  const { reg } = copyRegistry('fixtures/play-connect-telemetry-registry');
  const az = makeFakeAz(), cfgPath = path.join(reg, 'designc.json'), raw = fs.readFileSync(cfgPath, 'utf8'), before = JSON.parse(raw);
  session = await launch(reg, { az });
  const { page } = session;
  await page.keyboard.press('F5');
  await page.getByRole('button', { name: 'Connect telemetry' }).click();
  const card = page.locator('#plConnect');
  await expect(card).toContainText('Azure Application Insights CLI 2.61.0 found');
  expect(az.calls()).toEqual([['version', '-o', 'json']]);   // nothing else until a click
  await card.locator('li', { hasText: 'Azure Application Insights' }).getByRole('button', { name: 'Find apps' }).click();
  const first = card.getByRole('radio', { name: /pricing-ai/ }), second = card.getByRole('radio', { name: /claims-ai/ });
  await expect(first).toBeVisible(); await expect(card).toContainText('rg-pricing'); await expect(card).toContainText('rg-claims');
  await second.check();
  await card.locator('li', { hasText: 'Azure Application Insights' }).getByRole('button', { name: 'Test' }).click();
  await expect(card).toContainText('OK: subscription Acme Test Subscription, user me@acme.test');
  expect(fs.readFileSync(cfgPath, 'utf8')).toBe(raw);   // nothing written yet
  await card.locator('li', { hasText: 'Azure Application Insights' }).getByRole('button', { name: 'Use this app' }).click();
  await expect(page.getByText('Azure Application Insights connected (claims-ai). Refresh calibration pulls from it; the first pull asks you to approve the exact command.')).toBeVisible();
  const after = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  expect(after.calibration.appinsights.live).toEqual({ app: 'claims-ai', resourceGroup: 'rg-claims' });
  const rest = { ...after }; delete rest.calibration; expect(rest).toEqual(before);
  await expect(card).toContainText('connected (claims-ai)');
  const body = await page.evaluate(() => document.body.innerText + document.documentElement.outerHTML);
  for (const secret of az.secrets) expect(body).not.toContain(secret);
  expect(fs.readFileSync(cfgPath, 'utf8')).not.toMatch(/fake-/);
  expect(az.calls().some(a => a[0] === 'monitor' && a[2] === 'query')).toBe(false);   // never automatic
  // the optional second picker: the Log Analytics workspace of the APIM gateway logs, merged into the same live block
  const row = card.locator('li', { hasText: 'Azure Application Insights' });
  expect(az.calls().some(a => a[2] === 'workspace')).toBe(false);   // nothing until a click
  await row.getByRole('button', { name: 'Find workspaces' }).click();
  await expect(card.getByRole('radio', { name: /apim-logs/ })).toBeVisible();
  await expect(card).toContainText('rg-gateway'); await expect(card).toContainText('rg-other');   // the group from the resource id
  await card.getByRole('radio', { name: /apim-logs/ }).check();
  expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).calibration.appinsights.live).toEqual({ app: 'claims-ai', resourceGroup: 'rg-claims' });   // nothing written yet
  await row.getByRole('button', { name: 'Use this workspace' }).click();
  await expect(page.getByText('Azure Application Insights workspace connected (apim-logs). Refresh calibration pulls from it; the first pull asks you to approve the exact command.')).toBeVisible();
  const merged = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  expect(merged.calibration.appinsights.live).toEqual({ app: 'claims-ai', resourceGroup: 'rg-claims', workspace: '00000000-0000-4000-8000-0000000000a1' });
  const rest2 = { ...merged }; delete rest2.calibration; expect(rest2).toEqual(before);
  await expect(card).toContainText('connected (00000000-0000-4000-8000-0000000000a1)');
  const body2 = await page.evaluate(() => document.body.innerText + document.documentElement.outerHTML);
  for (const secret of az.secrets) expect(body2).not.toContain(secret);   // no shared key, instrumentation key or subscription id anywhere
  expect(fs.readFileSync(cfgPath, 'utf8')).not.toMatch(/fake-/);
  expect(az.calls().filter(a => a[2] === 'workspace')).toEqual([['monitor', 'log-analytics', 'workspace', 'list', '-o', 'json']]);   // never get-shared-keys
  expect(az.calls().some(a => a[2] === 'query')).toBe(false);
});

test('Connect telemetry finds the New Relic accounts and writes designc.json without ever running newrelic profile', async () => {
  const { reg } = copyRegistry('fixtures/play-connect-telemetry-registry');
  const nr = makeFakeNewrelic(), cfgPath = path.join(reg, 'designc.json'), raw = fs.readFileSync(cfgPath, 'utf8'), before = JSON.parse(raw);
  session = await launch(reg, { newrelic: nr });
  const { page } = session;
  await page.keyboard.press('F5');
  await page.getByRole('button', { name: 'Connect telemetry' }).click();
  const card = page.locator('#plConnect'), row = card.locator('li', { hasText: 'New Relic' });
  await expect(card).toContainText('New Relic CLI 0.98.12 found');
  await row.getByRole('button', { name: 'Find accounts' }).click();
  await expect(card.getByRole('radio', { name: /Acme Prod/ })).toBeVisible();
  await expect(card).toContainText('account 7654321');
  await expect(row.getByRole('button', { name: 'Test' })).toHaveCount(0);   // no status step
  await card.getByRole('radio', { name: /Acme Test/ }).check();
  expect(fs.readFileSync(cfgPath, 'utf8')).toBe(raw);
  await row.getByRole('button', { name: 'Use this account' }).click();
  await expect(page.getByText('New Relic connected (Acme Test). Refresh calibration pulls from it; the first pull asks you to approve the exact command.')).toBeVisible();
  const after = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  expect(after.calibration.newrelic.live.account).toBe('7654321');
  const rest = { ...after }; delete rest.calibration; expect(rest).toEqual(before);
  await expect(card).toContainText('connected (7654321)');
  expect(nr.calls()).toEqual([['version'], ['nerdgraph', 'query', '{ actor { accounts { id name } } }']]);
  expect(fs.readFileSync(nr.log, 'utf8')).not.toContain('profile');
});
