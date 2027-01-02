// Play on measured params: a Snowflake export named in designc.json becomes play/calibration/snowflake.json, Play runs on it (the model is untouched),
// each measured param says where it came from, and Keep this proposes the d.* edit (bound) or a work item (unbound). Synthetic rows only.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const select = (page, id) => page.evaluate(i => { PlayView.sel = { type: 'node', id: i }; playPopover(); }, id);

test('Refresh calibration, then the warehouse says measured from snowflake; Keep this proposes d.latency.max in the sandbox, the model file is not written', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-registry');
  session = await launch(reg);
  const { page } = session;
  const model = path.join(reg, 'model/workspace.dsl'), before = fs.readFileSync(model, 'utf8');
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toBeVisible();
  await expect(page.locator('#plCalRefresh')).toBeVisible();   // designc.json has calibration.snowflake
  expect(fs.existsSync(path.join(reg, 'play/calibration/snowflake.json'))).toBe(false);
  await page.locator('#plCalRefresh').click();
  await expect(page.locator('#plCal')).toContainText(/Calibration: .*snowflake 2026-\d\d-\d\d to 2026-\d\d-\d\d · [1-9]\d* measured/);
  const file = JSON.parse(fs.readFileSync(path.join(reg, 'play/calibration/snowflake.json'), 'utf8'));
  expect(file.version).toBe(1); expect(file.elements.wh.queryTime.value).toBeGreaterThan(0);
  // the run uses it: the model says nothing about the warehouse's query time, so the value is the measured one
  expect(await page.evaluate(() => PlayView.rt.graph.byId.get('wh').params.queryTime.value)).toBeCloseTo(file.elements.wh.queryTime.value, 5);
  await select(page, 'wh');
  const pop = page.locator('#plPop');
  await expect(pop).toContainText(/Query time.*measured from snowflake over \d+ days \(n=\d+\)/);
  await expect(pop.locator('.pl-par', { hasText: 'Query time' }).locator('span').first()).toHaveAttribute('title', /p50 .* p95 /);
  await expect(pop.locator('.pl-par', { hasText: 'Call overhead' })).toContainText('measured from snowflake');
  // Keep this on a bound param: a diff card for d.latency.max that says it was measured
  await pop.locator('[data-plkeep="queryTime"]').click();
  const card = page.locator('.agcard').last();
  await expect(card).toContainText('Set d.latency.max');
  await expect(card).toContainText(/Measured from snowflake over \d+ days/);
  await card.locator('[data-agok]').click();
  await expect.poll(() => page.evaluate(() => ensureModelBuffer().model.getValue())).toMatch(/"d\.latency\.max" "\d+"/);
  expect(fs.readFileSync(model, 'utf8')).toBe(before);   // the sandbox holds it until Stop, then Keep
  // Keep this on an unbound param: a work item that says the value stays in calibration
  await select(page, 'wh');
  await pop.locator('[data-plkeep="callOverhead"]').click();
  const work = page.locator('.agcard').last();
  await expect(work).toContainText(/measured .*call overhead.* from snowflake over \d+ days \(n=\d+\); the model has no property for it/i);
  await expect(work).toContainText('stays in calibration');
  await work.locator('[data-agno]').click();
  await expect(page.locator('#special')).toBeVisible();
  await page.keyboard.press('F5');
  await page.locator('.askcard [data-choice="1"]').click();   // Discard
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  expect(fs.readFileSync(model, 'utf8')).toBe(before);
});

test('Refresh calibration also reads the App Insights export: a service says measured from appinsights, the run bar lists calls per request and the d.calls check', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-registry');
  session = await launch(reg);
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('#plCalRefresh')).toBeVisible();
  await page.locator('#plCalRefresh').click();
  await expect(page.locator('#plCal')).toContainText(/appinsights 2026-\d\d-\d\d to 2026-\d\d-\d\d/);
  expect(fs.existsSync(path.join(reg, 'play/calibration/appinsights.json'))).toBe(true);
  await select(page, 'api');
  await expect(page.locator('#plPop')).toContainText(/Own latency.*measured from appinsights over \d+ days? \(n=\d+\)/);
  await page.locator('#plCal summary').click();
  await expect(page.locator('#plCal')).toContainText(/api -> wh: [\d.]+ calls per request/);
  await expect(page.locator('#plCal')).toContainText('gw: 10% throttled (429)');
  await expect(page.locator('#plCal')).toContainText('but d.calls is once; per-item?');
});

test('An invalid calibration file is ignored with a warning and Play runs on the model', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-registry');
  fs.mkdirSync(path.join(reg, 'play/calibration'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'play/calibration/snowflake.json'), JSON.stringify({ version: 1, source: { kind: 'snowflake', file: 'x', from: '2026-09-01', to: '2026-09-02' }, elements: { nowhere: { queryTime: { value: 1, unit: 's', stat: 'mean', n: 1 } } }, unmapped: [] }));
  session = await launch(reg);
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('body')).toContainText('Calibration ignored: snowflake.json');
  await expect(page.locator('#plCal')).toContainText('1 ignored');
  expect(await page.evaluate(() => Object.keys(PlayView.cal.overrides).length)).toBe(0);
});

test('Old calibration data shows a chip in the bar and one info toast at ▶; nothing is pulled', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-registry');
  fs.mkdirSync(path.join(reg, 'play/calibration'), { recursive: true });
  const old = { version: 1, source: { kind: 'snowflake', file: 'x', from: '2020-01-01', to: '2020-01-31' }, elements: { wh: { queryTime: { value: 2, unit: 's', stat: 'mean', n: 10 } } }, unmapped: [] };
  fs.writeFileSync(path.join(reg, 'play/calibration/snowflake.json'), JSON.stringify(old));
  session = await launch(reg);
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('#plCal .warn')).toContainText(/data ends 2020-01-31 · \d+ days old/);
  await expect(page.locator('#plCal .warn')).toHaveAttribute('title', /Pull live|Refresh calibration/);
  await expect(page.locator('#toasts .toast').filter({ hasText: /Calibration data ends 2020-01-31 \(\d+ days ago\): (Pull live|Refresh calibration) to refresh\./ })).toHaveCount(1);
  expect(JSON.parse(fs.readFileSync(path.join(reg, 'play/calibration/snowflake.json'), 'utf8'))).toEqual(old);   // not rewritten: no pull ran
});
