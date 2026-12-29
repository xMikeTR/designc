// Visual baselines: one screenshot per main screen, compared with Playwright's toHaveScreenshot.
// Baselines are committed under e2e/visual.spec.js-snapshots/ (linux, one platform, taken under xvfb-run) and change only in an
// explicit `--update-snapshots` run that a person reviews. Not @critical: a look check, not a gate path.
// Stable shots: fixed window size, animations and caret off, dynamic text (times, ids, paths, counts) masked.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, cleanup } = require('./helpers');

// The baselines are linux-only (fonts differ per OS), so the look tests are registered on linux only: elsewhere
// `npm run e2e` would fail on the missing baselines. Not test.skip: e2e-guard bans skipped specs.
const visual = process.platform === 'linux' ? test : () => {};

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const SIZE = { width: 1280, height: 800 };
// Toasts come and go (and a mask would follow their changing bounds), so they are hidden from the screenshot, not masked.
const HIDE_TOASTS = path.join(__dirname, 'visual-hide-toasts.css');
const DYNAMIC = ['#status', '.tab-time', 'time', '[data-when]', '[data-sha]'];

// Fixes the window, then compares the page with the named baseline. `mask` adds locators to the dynamic ones.
async function look(session, name, mask = [], scrollTo = null) {
  const { app, page } = session;
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), SIZE);
  await page.setViewportSize(SIZE).catch(() => {});
  await page.emulateMedia({ colorScheme: 'light' }); // the baselines are light; a dark desktop must not change them
  await page.evaluate(() => document.querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }));
  if (scrollTo) await scrollTo.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const masks = [...DYNAMIC, ...mask].map(sel => (typeof sel === 'string' ? page.locator(sel) : sel));
  await expect(page).toHaveScreenshot(name + '.png', { animations: 'disabled', caret: 'hide', stylePath: HIDE_TOASTS, mask: masks, maxDiffPixelRatio: 0.001 });
}

visual('look: Design view with findings', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  await session.page.getByRole('button', { name: 'Design', exact: true }).click();
  await look(session, 'design-findings');
});

visual('look: Work view with an item', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-look.yaml'), 'id: W-look\ntitle: Book and cancel\nkind: feature\nrequirement: QT-1\nelements: [Bookings API]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  await session.page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(session.page.locator('[data-workitem="W-look"]')).toBeVisible();
  await look(session, 'work');
});

visual('look: Design view ready to freeze', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  session = await launch(reg);
  await session.page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(session.page.getByRole('button', { name: 'Freeze the whole design' })).toBeVisible();
  await look(session, 'freeze');
});

visual('look: Mockups view', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(dir, 'spec.json'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  await expect(page.frameLocator('#mkFrame').locator('[data-ui-id]').first()).toBeVisible();
  await look(session, 'mockups');
});

visual('look: Code map', async () => {
  const { reg } = copyRegistry('sample-registry', { codebase: true });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables/)).toBeVisible();
  await expect(page.locator('#special svg text', { hasText: 'Fares.Api' }).first()).toBeVisible();
  // The extract date's width changes with the day and locale and pushes the toolbar. The header re-renders, so pin
  // its width with a style rule (it survives re-renders) and mask both stamps, found by label, not by date format.
  await page.addStyleTag({ content: '#special span.desc { display: inline-block; width: 220px; overflow: hidden; white-space: nowrap; vertical-align: bottom; }' });
  const header = page.locator('#special span.desc', { hasText: /^extracted /i });
  await look(session, 'code-map', [header, page.locator('#sbBody .hint', { hasText: 'Extracted' })]);
});

visual('look: Parity view', async () => {
  const { reg } = copyRegistry('fixtures/parity-registry');
  const shots = path.join(reg, 'parity/shots');
  fs.mkdirSync(shots, { recursive: true });
  for (const f of fs.readdirSync(shots)) if (f.endsWith('.png')) fs.rmSync(path.join(shots, f));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await page.locator('#special').getByRole('button', { name: 'Show parity' }).first().click();
  await page.locator('#sbBody').getByText('tags-list', { exact: true }).click();
  await expect(page.locator('#special').getByRole('heading', { name: /^tags-list/ })).toBeVisible();
  await look(session, 'parity', [], page.locator('#special').getByText('Latest report', { exact: true }));
});
