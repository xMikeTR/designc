// Calibration live pull: designc.json says where (the app), the user's own signed-in CLI is the only way in. Here a fake `az` on PATH prints a canned Log Analytics
// result; no real CLI is ever started. Pull live writes telemetry/appinsights-live.json and the measured value shows in Play. Synthetic data only.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const SAMPLE = path.join(__dirname, '..', 'sample-registry', 'telemetry', 'appinsights-sample.json');
const TYPES = { duration: 'real', success: 'bool', timestamp: 'datetime' };
const table = (rows, cols) => ({ tables: [{ name: 'PrimaryResult', columns: cols.map(name => ({ name, type: TYPES[name] || 'string' })), rows: rows.map(r => cols.map(c => (r[c] === undefined ? null : r[c]))) }] });

// A stand-in `az` that logs its argv (one JSON line per call) and answers the two queries designc sends.
function makeFakeAzQuery() {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-e2e-azq-')), log = path.join(bin, 'az.log'), data = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  const answers = {
    requests: table(data.requests, ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName']),
    dependencies: table(data.dependencies, ['id', 'operation_Id', 'operation_ParentId', 'timestamp', 'name', 'duration', 'resultCode', 'success', 'cloud_RoleName', 'type', 'target']),
  };
  answers.gateway = data.gatewayLogs;   // `az monitor log-analytics query` prints an array of row objects
  fs.writeFileSync(path.join(bin, 'answers.json'), JSON.stringify(answers));
  fs.writeFileSync(path.join(bin, 'az'), `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const q = a[a.indexOf('--analytics-query') + 1] || '';
const ans = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(bin, 'answers.json'))}, 'utf8'));
if (a[0] === 'monitor' && /^requests \\|/.test(q)) console.log(JSON.stringify(ans.requests));
else if (a[0] === 'monitor' && /^dependencies \\|/.test(q)) console.log(JSON.stringify(ans.dependencies));
else if (a[0] === 'monitor' && a[1] === 'log-analytics' && a[2] === 'query' && /^ApiManagementGatewayLogs \\|/.test(q)) console.log(JSON.stringify(ans.gateway));
else { console.error('fake az: unexpected ' + a.join(' ')); process.exit(2); }
`, { mode: 0o755 });
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []), cleanup: () => fs.rmSync(bin, { recursive: true, force: true }) };
}

test('Pull live runs the user\'s az with the fixed queries, writes telemetry/appinsights-live.json and a measured value shows', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-live-registry');
  const az = makeFakeAzQuery();
  try {
    expect(fs.existsSync(path.join(reg, 'telemetry'))).toBe(false);
    session = await launch(reg, { az });
    const { page } = session;
    await page.keyboard.press('F5');
    await expect(page.locator('#plBar')).toBeVisible();
    await expect(page.locator('#plCalRefresh')).toHaveText('Pull live');   // live is configured, nothing pulled yet
    expect(az.calls()).toEqual([]);   // never automatic
    await page.locator('#plCalRefresh').click();   // trust and settings approval are bypassed in e2e; the gate itself is covered by unit tests
    await expect(page.getByText(/appinsights: pulled 14 days \(n=\d+\)/)).toBeVisible();
    await expect.poll(() => fs.existsSync(path.join(reg, 'telemetry/appinsights-live.json'))).toBe(true);
    const calls = az.calls();
    expect(calls).toHaveLength(2);
    expect(calls[0].slice(0, 7)).toEqual(['monitor', 'app-insights', 'query', '--apps', '00000000-0000-4000-8000-000000000001', '--offset', '14d']);
    expect(calls[0][calls[0].indexOf('--analytics-query') + 1]).toMatch(/^requests \| project .* \| take 500000$/);
    expect(calls[1][calls[1].indexOf('--analytics-query') + 1]).toMatch(/^dependencies \| project .* \| take 500000$/);
    const live = JSON.parse(fs.readFileSync(path.join(reg, 'telemetry/appinsights-live.json'), 'utf8'));
    expect(live.requests.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(reg, 'play/calibration/appinsights.json'))).toBe(true);
    await expect.poll(() => page.evaluate(() => PlayView.cal && Object.keys(PlayView.cal.overrides).length)).toBeGreaterThan(0);
    await page.evaluate(() => { PlayView.sel = { type: 'node', id: 'pricingApi' }; playPopover(); });
    await expect(page.locator('#plPop')).toContainText(/measured from appinsights/);
  } finally { az.cleanup(); }
});

test('With a gateway workspace configured, Pull live runs the third command and the gateway shows a measured value', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-live-registry');
  const WS = '00000000-0000-4000-8000-0000000000a1', cfgPath = path.join(reg, 'designc.json'), dsl = path.join(reg, 'model/workspace.dsl');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); cfg.calibration.appinsights.live.workspace = WS; fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"Azure API Management"\n', '"Azure API Management" {\n        properties {\n          "d.telemetry.apim.api" "quotes-api"\n        }\n      }\n'));
  const az = makeFakeAzQuery();
  try {
    session = await launch(reg, { az });
    const { page } = session;
    await page.keyboard.press('F5');
    await expect(page.locator('#plCalRefresh')).toHaveText('Pull live');
    await page.locator('#plCalRefresh').click();   // trust and settings approval are bypassed in e2e; unit tests cover the approval text listing the third command
    await expect(page.getByText(/appinsights: pulled 14 days \(n=\d+\)/)).toBeVisible();
    const calls = az.calls();
    expect(calls).toHaveLength(3);
    expect(calls[2].slice(0, 8)).toEqual(['monitor', 'log-analytics', 'query', '-w', WS, '--timespan', 'P14D', '--analytics-query']);
    expect(calls[2][8]).toMatch(/^ApiManagementGatewayLogs \| project TimeGenerated, ApiId, .* \| take 500000$/);
    const live = JSON.parse(fs.readFileSync(path.join(reg, 'telemetry/appinsights-live.json'), 'utf8'));
    expect(live.gatewayLogs.length).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => PlayView.cal && PlayView.cal.overrides && Object.keys(PlayView.cal.overrides).includes('quotesApi'))).toBe(true);
    await page.evaluate(() => { PlayView.sel = { type: 'node', id: 'quotesApi' }; playPopover(); });
    await expect(page.locator('#plPop')).toContainText(/measured from appinsights/);
  } finally { az.cleanup(); }
});

test('With az not installed, Pull live says so and uses the files in telemetry/', async () => {
  const { reg } = copyRegistry('fixtures/play-calibration-live-registry');
  fs.mkdirSync(path.join(reg, 'telemetry')); fs.copyFileSync(SAMPLE, path.join(reg, 'telemetry/appinsights-sample.json'));
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-e2e-nopath-'));
  try {
    session = await launch(reg, { env: { PATH: empty } });
    const { page } = session;
    await page.keyboard.press('F5');
    await expect(page.locator('#plCalRefresh')).toHaveText('Pull live');
    await page.locator('#plCalRefresh').click();
    await expect(page.getByText('appinsights: az is not installed; using telemetry/ files')).toBeVisible();
    expect(fs.existsSync(path.join(reg, 'telemetry/appinsights-live.json'))).toBe(false);
    await expect.poll(() => page.evaluate(() => PlayView.cal && Object.keys(PlayView.cal.overrides).length)).toBeGreaterThan(0);   // calibrated from the file
  } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});
