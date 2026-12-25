// sentence coverage: the card behind the coverage line on a requirement, "Not needed" with a reason, linking an old criterion to a
// sentence, and the warning before Send off that never blocks. Part of the designc e2e journeys (see AGENTS.md: nothing here is skipped or loosened).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const PAGE = '---\nid: QT-1\ntitle: A reseller can request a booking\nversion: 1\n---\n# A reseller can request a booking\n\nA reseller can list their bookings.\n\nEach booking shows its price.\n\nPrices never go below zero.\n\nBackground: the old screen is being replaced.\n';
const AC = (id, extra = '') => `id: ${id}\nrequirement: QT-1\nelement: Bookings API\nverified_by: [api]\n${extra}# kept as written\ncases:\n  - given: a reseller with bookings\n    when: they ask for the list\n    then: the bookings are returned\n`;

// A registry with a requirement page, one criterion that quotes a sentence and one old criterion that quotes none.
function setup() {
  const { reg } = copyRegistry('fixtures/parity-registry');
  fs.mkdirSync(path.join(reg, 'pages'));
  fs.writeFileSync(path.join(reg, 'pages/QT-1.md'), PAGE);
  fs.mkdirSync(path.join(reg, 'acceptance'));
  fs.writeFileSync(path.join(reg, 'acceptance/AC-QT-1.yaml'), AC('AC-QT-1', 'source: "A reseller can list their bookings."\n'));
  fs.writeFileSync(path.join(reg, 'acceptance/AC-QT-OLD.yaml'), AC('AC-QT-OLD'));
  return reg;
}
// With COVERAGE_SHOTS=<folder> set, saves a screenshot at deviceScaleFactor 2 (the window is emulated at 2x through the debugger).
async function shot(app, name) {
  if (!process.env.COVERAGE_SHOTS) return;
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents; wc.debugger.attach('1.3');
    const { width, height } = await wc.executeJavaScript('({ width: innerWidth, height: innerHeight })');
    await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' });
    await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); wc.debugger.detach();
    return r.data;
  });
  fs.mkdirSync(process.env.COVERAGE_SHOTS, { recursive: true }); fs.writeFileSync(path.join(process.env.COVERAGE_SHOTS, name), Buffer.from(png, 'base64'));
}
const ask = page => page.locator('.askbox:not([data-sentence-coverage]) .askcard');
const card = page => page.locator('[data-sentence-coverage] .askcard');

test('user opens the sentence view from the coverage line and sees what each sentence became', async () => {
  const reg = setup();
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const line = page.locator('#sbBody [data-brcovline="QT-1"]');
  await expect(line).toContainText('Sentence coverage: 1 of 4 sentences covered');
  await expect(line).toContainText('3 sentences went nowhere');
  await line.getByRole('button').click();
  const c = card(page);
  await expect(c).toContainText('Requirement QT-1');
  await expect(c.locator('[data-scv-row="0"]')).toContainText('Criterion AC-QT-1');
  await expect(c.locator('[data-scv-row="0"]')).toContainText('! no scenario or P test');
  await expect(c.locator('[data-scv-row="1"]')).toContainText('! NOTHING');
  await expect(c.locator('[data-scv-foot]')).toContainText('! 3 sentences went nowhere, 1 sentence has no check (warning only)');
  await expect(c.locator('[data-scv-unlinked]')).toContainText('AC-QT-OLD');
  await shot(session.app, 'gaps.png');
  // A sentence jumps to its place in the requirement text.
  await c.locator('[data-scv-jump="2"]').click();
  await expect(c.locator('[data-scv-s="2"].scv-hit')).toBeFocused();
  // Keyboard: Escape closes the card and focus goes back to the line's button.
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-sentence-coverage]')).toHaveCount(0);
  await expect(line.getByRole('button')).toBeFocused();
});

test('user marks a sentence not needed with a reason, and the warning returns when the sentence changes', async () => {
  const reg = setup();
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody [data-brcov="QT-1"]').click();
  const c = card(page);
  await c.locator('[data-scv-no="3"]').click();
  await ask(page).locator('input').fill('   ');
  await ask(page).getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.locator('#toasts')).toContainText('A short reason is needed');
  await expect(c.locator('[data-scv-row="3"]')).toContainText('! NOTHING');
  await c.locator('[data-scv-no="3"]').click();
  await ask(page).locator('input').fill('background');
  await ask(page).getByRole('button', { name: 'OK', exact: true }).click();
  await expect(c.locator('[data-scv-row="3"]')).toContainText('Not needed: background');
  await expect(c.locator('[data-scv-count]')).toHaveText('2 of 4 sentences covered');
  const ledger = fs.readdirSync(path.join(reg, 'ledger')).map(f => fs.readFileSync(path.join(reg, 'ledger', f), 'utf8')).join('\n');
  expect(ledger).toContain('"kind":"sentence_not_needed"');
  expect(ledger).toContain('"reason":"background"');
  await shot(session.app, 'not-needed.png');
  // The page changes that sentence: it is a different sentence now, so the waiver does not carry over.
  await page.keyboard.press('Escape');
  fs.writeFileSync(path.join(reg, 'pages/QT-1.md'), PAGE.replace('the old screen is being replaced', 'the old screen is gone after launch'));
  await page.evaluate(() => refreshCoverage());
  await page.locator('#sbBody [data-brcov="QT-1"]').click();
  await expect(c.locator('[data-scv-row="3"]')).toContainText('! NOTHING');
  await expect(c.locator('[data-scv-row="3"]')).not.toContainText('Not needed:');
});

test('user links an old criterion to the sentence it covers and the rest of its file is kept', async () => {
  const reg = setup();
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody [data-brcov="QT-1"]').click();
  const c = card(page);
  await expect(c.locator('[data-scv-row="2"]')).toContainText('! NOTHING');
  await c.locator('[data-scv-link]').click();
  await page.locator('.askcard').filter({ hasText: 'Which sentence' }).getByLabel('Prices never go below zero.').check();
  await shot(session.app, 'not-linked.png');
  await page.locator('.askcard').filter({ hasText: 'Which sentence' }).getByRole('button', { name: 'Link' }).click();
  await expect(c.locator('[data-scv-row="2"]')).toContainText('Criterion AC-QT-OLD');
  await expect(c.locator('[data-scv-unlinked]')).toHaveCount(0);
  const text = fs.readFileSync(path.join(reg, 'acceptance/AC-QT-OLD.yaml'), 'utf8');
  expect(text).toContain('source: "Prices never go below zero."');
  expect(text).toContain('# kept as written');
  expect(text).toContain('then: the bookings are returned');
});

test('Send off shows the sentences with no check and never blocks on them', async () => {
  test.setTimeout(120000);
  const { execFileSync } = require('child_process');
  const reg = setup();
  for (const d of ['changes', 'landings', 'decisions']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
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
  const row = pm.locator('[data-pm-sentences] [data-sentadv="QT-1"]');
  await expect(row).toContainText('3 sentences went nowhere, 1 sentence has no check');
  expect(await pm.locator('[data-pm-blockers] li').evaluateAll(l => l.map(x => x.dataset.blocker))).not.toContain('sentences');
  // The sidebar may redraw while the page settles, so scroll by a fresh lookup in one step rather than on a held element.
  await page.evaluate(() => document.querySelector('[data-pm-sentences] [data-sentadv="QT-1"]')?.scrollIntoView({ block: 'center' }));
  await shot(session.app, 'send-off.png');
  await row.getByRole('button', { name: 'Open' }).click();
  await expect(card(page)).toContainText('Requirement QT-1');
});

test('Add criterion opens the editor with the exact sentence as source, and after Save the row shows the criterion', async () => {
  const reg = setup();
  const sentence = 'Each booking shows its "net" price, for example $5 or ${price}.';
  fs.writeFileSync(path.join(reg, 'pages/QT-1.md'), `# Bookings\n\nA reseller can list their bookings.\n\n${sentence}\n`);
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody [data-brcov="QT-1"]').click();
  const c = card(page);
  await expect(c.locator('[data-scv-row="1"]')).toContainText('! NOTHING');
  await c.locator('[data-scv-add="1"]').click();
  await expect(page.locator('[data-sentence-coverage]')).toHaveCount(0);
  await expect(page.locator('#tabs .tab.active')).toContainText('.yaml');
  const file = await page.evaluate(() => A.activeFile || [...A.buffers.keys()].pop());
  expect(fs.existsSync(path.join(reg, file))).toBe(false);
  const text = await page.evaluate(() => editor.getModel().getValue());
  expect(text).toContain(`source: ${JSON.stringify(sentence)}\n`);
  await page.keyboard.press('Control+S');
  await expect.poll(() => fs.existsSync(path.join(reg, file))).toBe(true);
  expect(require('js-yaml').load(fs.readFileSync(path.join(reg, file), 'utf8')).source).toBe(sentence);
  const id = path.basename(file, '.yaml');
  await page.locator('#sbBody [data-brcov="QT-1"]').click();
  await expect(card(page).locator('[data-scv-row="1"]')).toContainText(`Criterion ${id}`);
  await expect(card(page).locator('[data-scv-row="1"]')).not.toContainText('! NOTHING');
});
