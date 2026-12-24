// acceptance checks: a UI criterion whose cases name no locator is shown in Send off before it is sent, and one click has the agent draft the
// missing checks. The person approves the draft; the line goes. Part of the designc e2e journeys (see AGENTS.md: nothing here is skipped or loosened).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
// One screenshot at deviceScaleFactor 2: the window is emulated at 2x through the debugger, then captured.
async function shotAt2x(app, file) {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents; wc.debugger.attach('1.3');
    const { width, height } = await wc.executeJavaScript('({ width: innerWidth, height: innerHeight })');
    await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' });
    await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); wc.debugger.detach();
    return r.data;
  });
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(png, 'base64'));
}

test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user sees the cases with no check in Send off, has the agent draft them, approves, and the line goes', async () => {
  test.setTimeout(120000);
  const { execFileSync } = require('child_process');
  const yaml = require('js-yaml');
  const { reg } = copyRegistry('fixtures/parity-registry');
  for (const d of ['changes', 'landings', 'decisions']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  // One UI criterion for QT-1: ready, loading and empty, none of them naming a locator.
  fs.mkdirSync(path.join(reg, 'acceptance'));
  const file = path.join(reg, 'acceptance/AC-QT-1.yaml');
  fs.writeFileSync(file, 'id: AC-QT-1\nrequirement: QT-1\nelement: Bookings API\nstates: [ready, loading, empty]\nverified_by: [ui]\ncases:\n'
    + '  - given: a reseller with bookings\n    when: they open the list\n    then: the bookings are listed\n    state: ready\n'
    + '  - given: the bookings are arriving\n    when: the list is open\n    then: it says it is loading\n    state: loading\n'
    + '  - given: there are no bookings\n    when: they open the list\n    then: it says there are none\n    state: empty\n');
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-api.yaml'), 'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  const cfg = path.join(reg, 'designc.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'checks' } } } }));
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\nstatus: open\n');
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  await expect(pm).toBeVisible();
  const line = pm.locator('[data-pm-checks] [data-check-criterion="AC-QT-1"]');
  await expect(line).toHaveText("AC-QT-1: 'ready', 'loading' and 'empty' have no check yet, so nothing proves them.");
  // Shown, never blocking: no blocker is added for it and Send off stays an ordinary button.
  expect(await pm.locator('[data-pm-blockers] li').evaluateAll(l => l.map(x => x.dataset.blocker))).not.toContain('checks');
  await pm.locator('[data-pm-checks]').scrollIntoViewIfNeeded();
  await shotAt2x(session.app, path.join(__dirname, '..', 'test-results', 'acceptance-checks-send-off.png'));

  // The work item that carries the requirement shows the same line (the same report), without a blocker.
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(page.locator('[data-workitem="W-api"] [data-unchecked] [data-check-criterion="AC-QT-1"]')).toHaveText("AC-QT-1: 'ready', 'loading' and 'empty' have no check yet, so nothing proves them.");
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await pm.getByRole('button', { name: 'Draft the missing checks' }).click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('AC-QT-1');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => (yaml.load(fs.readFileSync(file, 'utf8')).cases || []).map(c => c.uses || null)).toEqual([['list'], ['spinner'], ['none']]);
  await expect(line).toHaveCount(0);
  await expect(pm.locator('[data-pm-checks]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(page.locator('[data-workitem="W-api"]')).toBeVisible();
  await expect(page.locator('[data-workitem="W-api"] [data-unchecked]')).toHaveCount(0);
});
