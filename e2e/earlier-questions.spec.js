// A question raised by a stopped build does not block sending a design that has changed since. It stays readable, listed as the earlier build's.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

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

test('a question from a stopped build is listed as the earlier build\'s and does not block Send off', async () => {
  test.setTimeout(120000);
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  for (const d of ['changes', 'ledger']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  const H = '20261015-65fa159e', row = (n, ts, kind, o) => JSON.stringify({ schema_version: 1, event_id: `eq${n}`, ts, kind, by: 'factory-s2', ...o }) + '\n';
  // An earlier build of this handover ran on another revision of the design, then failed with a question still open.
  // The real ledger shape: the revision without the r- that handover.yaml has. The model is the same one, so only what the handover carries can tell the designs apart.
  const Core = require('../renderer/core.js'), rev = Core.modelRevision(fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8'), []);
  fs.writeFileSync(path.join(reg, 'ledger', 'designc.jsonl'), row(1, 1000, 'handover', { handover: H, revision: rev.replace(/^r-/, ''), change: 'orders', units: [] }));
  fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'),
    row(2, 2000, 'run_started', { run: 'run-old', handover: H }) + row(3, 2500, 'needs_decision', { id: 'ND-0042', question: 'Which retry policy for the bookings call?', status: 'open', run_id: 'run-old', element: 'Bookings/Bookings API' })
    + row(4, 3000, 'run_ended', { run: 'run-old', handover: H, status: 'failed', reason: 'stopped' }));
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  // The handover that build ran on, frozen in git: the same model, but it carried no acceptance criterion and no requirement (the design has more now).
  fs.mkdirSync(path.join(reg, 'handovers', H), { recursive: true });
  fs.writeFileSync(path.join(reg, 'handovers', H, 'handover.yaml'), `id: ${H}\nrevision: ${rev}\ncreated: "2026-10-15T00:00:00Z"\nby: "t"\nfiles:\n  - { path: "model/workspace.dsl", hash: 0000000000000000 }\n  - { path: "elements.json", hash: 1111111111111111 }\n`);
  git('add', '-A'); git('commit', '-q', '-m', `Freeze handover ${H}`);
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\nstatus: open\n');
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');

  session = await launch(reg);
  const { page } = session;
  // Not in Design: when the answer about the earlier build arrives, the status bar and badge redraw by themselves (the earlier question is no longer counted).
  await page.getByRole('button', { name: 'Explorer', exact: true }).click();
  await expect(page.locator('#sbBody [data-pm-body]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Gate: / })).toHaveText(/ready to hand over/, { timeout: 15000 });
  await expect(page.locator('#badge-design')).toHaveText('0');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  await expect(pm).toBeVisible();
  const earlier = pm.locator('[data-pm-earlier] [data-earlier-nd="ND-0042"]');
  await expect(earlier).toContainText('Which retry policy for the bookings call?');
  await expect(earlier).toContainText('raised on an earlier build (run run-old');
  // It is not a blocker: the gate row does not list it.
  await expect(pm.locator('[data-pm="gate"]')).not.toContainText('ND-0042');
  await expect(pm.locator('[data-pm-blockers] li').filter({ hasText: 'ND-0042' })).toHaveCount(0);
  // The same rule in the Build badge and the Build list: the earlier build's question is not counted as open.
  await expect(page.locator('#badge-build')).not.toHaveClass(/\bon\b/);
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await expect(page.locator('#sbBody')).toContainText('Waiting on a decision (0)');
  await expect(page.locator('#sbBody')).toContainText('earlier build');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await pm.locator('[data-pm-earlier]').scrollIntoViewIfNeeded();
  await shotAt2x(session.app, path.join(__dirname, '..', 'test-results', 'send-off-earlier-questions.png'));
});
