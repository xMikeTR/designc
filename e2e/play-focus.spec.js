// Play focus: while Play runs on the canvas the explorer, the panel and the palette step aside and the run bar docks on the right,
// so it does not cover the diagram. Focus off is today's layout; Stop brings everything back.
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');
const fs = require('fs');
const SHOTS = '/tmp/claude-1000/-home-mike-Desktop-Coding--claude-worktrees-bridge-cse-015c8xKyj1M757Lbsj4WfqWU/14c86730-787d-5ca0-9e89-ab7fca2cf410/scratchpad';
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const box = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, vis: getComputedStyle(e).display !== 'none' && r.width > 0 }; }, sel);
const shoot = async (app, page, name) => {   // page.screenshot can hang after a resize: capture from the main process
  if (!process.env.PLAY_SHOTS) return;
  await Promise.race([app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1600, 1000); }), new Promise(resolve => setTimeout(resolve, 5000))]);
  await new Promise(resolve => setTimeout(resolve, 800));
  await page.evaluate(() => A.canvasApi.fit());
  await new Promise(resolve => setTimeout(resolve, 600));
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(`${SHOTS}/${name}`, Buffer.from(png, 'base64'));
};

test('focus: palette, explorer and panel step aside, the run bar docks beside the diagram, the inspector stays reachable, Focus off and Stop restore', async () => {
  const { reg } = copyRegistry('fixtures/play-duration-registry');
  session = await launch(reg);
  const { page, app } = session;
  const before = { side: await box(page, '.sidebar'), panel: await box(page, '#panel') };
  expect(before.side.vis).toBe(true);
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toBeAttached({ timeout: 15000 });
  await expect(page.locator('body')).toHaveClass(/pf-on/);
  await expect(page.locator('#plFocus')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(400);
  expect((await box(page, '.dcv-palette')).vis).toBe(false);
  expect((await box(page, '.sidebar')).vis).toBe(false);
  expect((await box(page, '#panel')).vis).toBe(false);
  expect(await page.evaluate(() => A.sidebarOpen && A.panelOpen)).toBe(true);   // the flags are untouched
  // the run bar does not overlap the diagram's area
  const bar = await box(page, '#plBar'), svg = await box(page, '.dcv-svg');
  expect(bar.w).toBeGreaterThan(300);
  expect(svg.x + svg.w).toBeLessThanOrEqual(bar.x + 1);
  expect(svg.w).toBeGreaterThan(bar.w);
  // the inspector: idle = hidden; after selecting an element it is visible under the bar and the bar shrinks above it
  await expect(page.locator('.dcv-inspector')).toHaveClass(/is-idle/, { timeout: 5000 });
  expect((await box(page, '.dcv-inspector')).vis).toBe(false);
  const nb = await box(page, '.dcv-node');   // the canvas redraws every tick, so click by position
  await page.mouse.click(nb.x + nb.w / 2, nb.y + nb.h / 2);
  await expect(page.locator('.dcv-inspector')).not.toHaveClass(/is-idle/, { timeout: 5000 });
  const insp = await box(page, '.dcv-inspector');
  expect(insp.vis).toBe(true);
  const bar2 = await box(page, '#plBar');
  expect(bar2.y + bar2.h).toBeLessThanOrEqual(insp.y + 1);
  await shoot(app, page, 'focus-on.png');
  // Focus off: today's layout
  await page.locator('#plFocus').click();
  await expect(page.locator('body')).not.toHaveClass(/pf-on/);
  await expect(page.locator('#plFocus')).toHaveAttribute('aria-pressed', 'false');
  expect((await box(page, '.dcv-palette')).vis).toBe(true);
  expect((await box(page, '.sidebar')).vis).toBe(true);
  expect((await box(page, '#panel')).vis).toBe(true);
  const off = await box(page, '#plBar'), stage = await box(page, '.dcv-stage');
  expect(off.y + off.h).toBeLessThanOrEqual(stage.y + stage.h + 1);
  expect(off.h).toBeLessThan(stage.h);   // the floating card again, not a full-height strip
  await shoot(app, page, 'focus-off.png');
  // the choice lasts: Focus off, Stop (the layout as it was), Play again, still off; then on, and Stop restores the explorer and the panel
  const stop = async () => { await page.keyboard.press('F5'); const ask = page.locator('.askcard [data-choice="1"]'); if (await ask.count()) await ask.click(); await expect(page.locator('body')).not.toHaveClass(/playing/); };
  await stop();
  expect((await box(page, '.sidebar')).vis).toBe(true);
  await page.keyboard.press('F5');
  await expect(page.locator('#plFocus')).toHaveAttribute('aria-pressed', 'false', { timeout: 15000 });
  await expect(page.locator('body')).not.toHaveClass(/pf-on/);
  await page.locator('#plFocus').click();
  await expect(page.locator('body')).toHaveClass(/pf-on/);
  await stop();
  await expect(page.locator('body')).not.toHaveClass(/pf-on/);
  const after = { side: await box(page, '.sidebar'), panel: await box(page, '#panel') };
  expect(after.side.w).toBeCloseTo(before.side.w, 0);
  expect(after.panel.h).toBeCloseTo(before.panel.h, 0);
});
