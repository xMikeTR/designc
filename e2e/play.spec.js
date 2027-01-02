// Play on the Design canvas: ▶ Play (F5) runs the real canvas, edits go to a sandbox, ■ Stop keeps or discards them (like a game engine's Play button).
// The old Play tab (a separate mini graph, scenario buttons and knob sliders) is gone; these journeys replace its three tests, by the person's decision.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const MODEL = 'model/workspace.dsl';
// Edit the model the way the DSL editor does: through the model's buffer. Nothing here touches disk.
const editModel = (page, from, to) => page.evaluate(([a, b]) => { const m = ensureModelBuffer().model, t = m.getValue(); if (!t.includes(a)) throw new Error('no ' + a); m.setValue(t.replace(a, b)); }, [from, to]);
const shot = async (page, name) => { if (process.env.PLAY_SHOTS) { await page.setViewportSize({ width: 1900, height: 1000 }); await page.evaluate(() => A.canvasApi && A.canvasApi.fit()); await page.waitForTimeout(500); await page.screenshot({ path: path.join(process.env.PLAY_SHOTS, name) }); } };   // PLAY_SHOTS: a directory to keep screenshots in

test('Play on the sample design: the canvas comes alive, saving is paused, Stop with no edits just stops', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  await expect(page.locator('#playToggle')).toHaveText('▶ Play');
  await expect(page.locator('.dcv-ov')).toHaveCount(0);   // not playing: the canvas is as it was
  await page.keyboard.press('F5');
  await expect(page.locator('body')).toHaveClass(/playing/);
  await expect(page.locator('#playToggle')).toHaveText('■ Stop');
  await expect(page.locator('#status')).toContainText('▶ Playing · Stop (F5)');
  await expect(page.locator('#plBar')).toBeVisible();
  await expect(page.locator('[data-tab="special:canvas"]')).toContainText('(sandbox)');
  await expect(page.locator('#special .dcv-ov-line').first()).toBeVisible({ timeout: 15000 });   // load and req/s on boxes and arrows
  await expect(page.locator('#plStrip')).toContainText(/ms · .* ok/);
  // A canvas edit applies to the sandbox: the buffer changes, the file does not, and Save says why
  const file = path.join(reg, MODEL), before = fs.readFileSync(file, 'utf8');
  await page.evaluate(() => { const m = ensureModelBuffer().model; m.setValue(m.getValue() + '\n'); });
  await page.evaluate(() => save('model/workspace.dsl'));
  await expect(page.locator('body')).toContainText('Saving is paused while Play runs');
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  await page.keyboard.press('F5');   // the only change is a blank line: it is still a change, so it asks
  await page.locator('.askcard [data-choice="1"]').click();   // Discard
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect(page.locator('#playToggle')).toHaveText('▶ Play');
  await expect(page.locator('.dcv-ov')).toHaveCount(0);
  await expect(page.locator('#status')).not.toContainText('Playing');
  expect(await page.evaluate(() => A.play.on)).toBe(false);
  await page.keyboard.press('F5'); await expect(page.locator('body')).toHaveClass(/playing/);
  await page.keyboard.press('F5');   // no edits: nothing to ask
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect(page.locator('.askcard')).toHaveCount(0);
});

test('Play marks a per-item edge not met; fixing it during Play updates within a tick, never touches disk, and Discard restores', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  const file = path.join(reg, MODEL), before = fs.readFileSync(file, 'utf8');
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toBeVisible();
  const label = page.locator('#special .dcv-ov-line', { hasText: '×500 calls' });
  await expect(label).toContainText(/×500 calls · 16\d s/, { timeout: 15000 });
  await expect(page.locator('#special .dcv-ov-mark[data-mark="bad"]').first()).toBeVisible();
  // Click the arrow: why, the numbers, the log-scale sweep
  await page.evaluate(() => A.canvasApi.fit()); await page.waitForTimeout(400);   // the whole design in view, so the arrow is under the pointer
  // the canvas redraws under us, so find the arrow and its screen position in one step, then click there with the real mouse
  const at = await page.evaluate(() => {
    const g = [...document.querySelectorAll('#special .dcv-edge')].find(x => /Imports one/.test(x.textContent)), l = g && g.querySelector('.dcv-hit');
    if (!l) return null;
    const m = l.getScreenCTM(), len = l.getTotalLength ? l.getTotalLength() : 0;
    // two arrows join the same boxes, so walk along this one until the topmost thing under the pointer is it
    for (const f of [.5, .4, .6, .3, .7, .2, .8, .15, .85]) {
      let x, y;
      if (l.getPointAtLength) { const q = l.getPointAtLength(len * f); x = q.x * m.a + q.y * m.c + m.e; y = q.x * m.b + q.y * m.d + m.f; }
      else { const x1 = +l.getAttribute('x1'), y1 = +l.getAttribute('y1'), x2 = +l.getAttribute('x2'), y2 = +l.getAttribute('y2'), px = x1 + (x2 - x1) * f, py = y1 + (y2 - y1) * f; x = px * m.a + py * m.c + m.e; y = px * m.b + py * m.d + m.f; }
      const top = document.elementFromPoint(x, y);
      if (top && g.contains(top)) return { x, y };
    }
    return null;
  });
  expect(at).toBeTruthy();
  await page.mouse.click(at.x, at.y);   // a real click on the arrow, not a call into the controller
  await expect(page.locator('#plPop')).toBeVisible();
  await expect(page.locator('#plPop #plCurve')).toBeVisible();
  await expect(page.locator('#plPop #plRead')).toContainText('500 rows');
  await expect(page.locator('#plPop')).toContainText(/not met|Dropping 500 rows/i);
  await shot(page, 'play-canvas.png');
  // Fix it in the DSL editor's buffer: d.calls once
  await editModel(page, '"d.calls" "per-item"', '"d.calls" "once"');
  await expect(page.locator('#special .dcv-ov-line', { hasText: '×500 calls' })).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator('#special .dcv-ov-mark[data-mark="ok"]').first()).toBeVisible();
  // the arrow itself now has the tick and its popover says what changed, against the design as it stood at ▶ (no pinned baseline)
  await expect(page.locator('#plPop')).toContainText(/✓ Fixed: 500 rows in 2\.\d s \(was 16\d s\)/);
  await expect(page.locator('#plPop #plCurve')).toBeVisible();
  await expect(page.locator('#special .dcv-ov-line', { hasText: /\(was 16\d s\)/ })).toBeVisible();
  await expect(page.locator('#special .dcv-ov-mark[data-mark="ok"]')).toHaveCount(2);   // Clerk and the arrow
  await expect(page.locator('#plRead2')).toContainText('latency');
  const t = await page.evaluate(() => A.play.on && PlayView.rt.state.t);
  await expect.poll(() => page.evaluate(() => PlayView.rt.state.t), { timeout: 5000 }).toBeGreaterThan(t);   // the clock carried on through the rebuild
  expect(await page.evaluate(() => { const a = PlayView.rt.action({ from: 'clerk', items: 500 }); return a ? a.ms : null; })).toBeLessThan(4000);
  await shot(page, 'play-canvas-fixed.png');
  expect(fs.readFileSync(file, 'utf8')).toBe(before);   // the sandbox is not written
  // Stop, Discard: the design is as it was
  await page.keyboard.press('F5');
  await expect(page.locator('.askcard')).toContainText('1 change');
  await page.locator('.askcard [data-choice="1"]').click();
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  expect(await page.evaluate(() => A.modelText)).toBe(before);
  await expect(page.locator('#special .dcv-ov')).toHaveCount(0);
});

test('Stop, Keep writes the sandbox edits to the model file', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  const file = path.join(reg, MODEL), before = fs.readFileSync(file, 'utf8');
  await page.keyboard.press('F5');
  await expect(page.locator('#special .dcv-ov-line', { hasText: '×500 calls' })).toBeVisible({ timeout: 15000 });
  await editModel(page, '"d.calls" "per-item"', '"d.calls" "once"');
  await expect(page.locator('#special .dcv-ov-line', { hasText: '×500 calls' })).toHaveCount(0, { timeout: 10000 });
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  await page.locator('#playToggle').click();
  await expect(page.locator('.askcard')).toContainText('Keep 1 change');
  await page.locator('.askcard [data-choice="0"]').click();
  await expect.poll(() => fs.readFileSync(file, 'utf8')).toContain('"d.calls" "once"');
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  expect(fs.readFileSync(file, 'utf8')).not.toContain('per-item');
});

// The Play window: the live app opens in its own OS window (like a game engine's Play), the canvas keeps its width; Dock and Pop out move it.
test('Play window: the live app opens in its own window, a chip click there changes the frame, Dock and Pop out move it, Stop closes it', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { app, page } = session;
  const opened = app.waitForEvent('window');
  await page.keyboard.press('F5');
  await expect(page.locator('#plFocus')).toBeAttached({ timeout: 15000 });
  await page.evaluate(() => PlayFocus.toggle());   // this journey checks the palette and the canvas width of the normal layout; focus has its own spec (play-focus.spec.js)
  const win = await opened;
  await expect.poll(() => app.windows().length).toBe(2);
  const pane = win.locator('#plApp');
  await expect(pane.locator('.pa-chip.on')).toHaveText(/loading · 16\d s/, { timeout: 15000 });
  await expect(pane.locator('.pa-frame')).toHaveAttribute('src', /mockup:\/\/m\/import-orders\?state=loading/);
  await expect.poll(() => win.title()).toBe('Play · import-orders');
  await expect(page.locator('#plApp')).toHaveCount(0);   // popped out: nothing docked, the canvas has its width back
  expect(await page.evaluate(() => document.querySelector('#special.dcv, #special .dcv').classList.contains('pa-open'))).toBe(false);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#special .dcv-palette')).display)).not.toBe('none');
  // the mockup frame loads inside the child window (the mockup: scheme works there)
  await expect(pane.locator('.pa-frame')).toBeVisible();
  const fr = win.frames().find(f => f.url().startsWith('mockup://'));
  expect(fr).toBeTruthy();
  await shot(page, 'play-window-main.png');
  if (process.env.PLAY_SHOTS) { await win.waitForTimeout(500); await win.screenshot({ path: path.join(process.env.PLAY_SHOTS, 'play-window.png') }); }
  // a control in the window works exactly as in the pane: Replay walks the states and ends on the resting chip
  await pane.locator('[data-pa=replay]').click();
  await expect(pane.locator('.pa-chip.on')).toHaveText(/ready after 1?\d\d s/, { timeout: 7000 });
  await expect(pane.locator('.pa-frame')).toHaveAttribute('src', /state=ready/);
  // Dock: the pane is back in the canvas tab and the window is gone
  await pane.locator('[data-pa=dock]').click();
  await expect(page.locator('#plApp')).toBeVisible({ timeout: 5000 });
  await expect.poll(() => app.windows().length).toBe(1);
  expect(await page.evaluate(() => document.querySelector('#special.dcv, #special .dcv').classList.contains('pa-open'))).toBe(true);
  // Pop out: the window is back, the pane is gone
  const again = app.waitForEvent('window');
  await page.locator('#plApp [data-pa=pop]').click();
  const win2 = await again;
  await expect(win2.locator('#plApp .pa-chip.on')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#plApp')).toHaveCount(0);
  // F5 inside the Play window stops Play like in the main window: no edits, so nothing to ask
  await win2.keyboard.press('F5').catch(() => {});   // Stop closes the window under the key press
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect.poll(() => app.windows().length).toBe(1);
});

test('Play window: closing it by hand hides the live app but Play runs on; the toggle reopens it; Stop closes it', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { app, page } = session;
  const opened = app.waitForEvent('window');
  await page.keyboard.press('F5');
  const win = await opened;
  await expect(win.locator('#plApp .pa-chip.on')).toBeVisible({ timeout: 15000 });
  await win.close();
  await expect.poll(() => app.windows().length).toBe(1);
  await expect(page.locator('body')).toHaveClass(/playing/);
  await expect.poll(() => page.evaluate(() => PlayApp.state.open)).toBe(false);
  await expect(page.locator('#plApp')).toHaveCount(0);
  const again = app.waitForEvent('window');
  await page.locator('#plLive').click();   // the run bar's toggle for the live app
  const win2 = await again;
  await expect(win2.locator('#plApp .pa-chip.on')).toBeVisible({ timeout: 5000 });
  await page.locator('#playToggle').click();   // ■ Stop
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect.poll(() => app.windows().length).toBe(1);
});

// The on-demand job started from the live app screen: the wait plays out on the model's clock (one simulated minute per real second).
test('Play window: Start job shows the wait on the model clock (polls count up, keep the window open), then told; push shown as the alternative; Stop clears it', async () => {
  const { reg } = copyRegistry('fixtures/play-job-registry');
  session = await launch(reg);
  const { app, page } = session;
  const opened = app.waitForEvent('window');
  await page.keyboard.press('F5');
  const win = await opened, pane = win.locator('#plApp');
  await expect(pane.locator('.pa-chip.on')).toContainText(/waiting · 7\.5 min · keep this window open/, { timeout: 15000 });
  await expect(pane.locator('.pa-alt')).toHaveText('as push: window can close · told 55 ms after it ends');
  await expect(pane.locator('[data-pa=start]')).toHaveText('Start job');
  await pane.locator('[data-pa=start]').click();
  await expect(pane.locator('[data-pa=start]')).toHaveText('Running…');
  await expect(pane.locator('[data-pa=start]')).toBeDisabled();
  const run = pane.locator('.pa-run');
  await expect(run).toContainText(/waiting · \d\.\d of 7\.5 min · poll \d+ · keep this window open/);
  await expect(pane.locator('.pa-frame')).toHaveAttribute('src', /state=waiting/);
  const polls = async () => Number(((await run.textContent()).match(/poll (\d+)/) || [])[1]);
  const p1 = await polls();
  await expect.poll(polls, { timeout: 10000 }).toBeGreaterThan(p1);   // the clock runs: polls accumulate
  expect(await page.evaluate(() => PlayView.rt.state.s.importRun.runLeft)).toBeGreaterThan(0);   // the canvas shows the job running
  await shot(page, 'play-job-canvas.png');
  if (process.env.PLAY_SHOTS) await win.screenshot({ path: path.join(process.env.PLAY_SHOTS, 'play-job-running.png') });
  // the engine's run and the strip agree: the canvas time left is the model's, not the wall clock's
  const left = await page.evaluate(() => PlayView.rt.state.s.importRun.runLeft);
  expect(left).toBeLessThan(450); expect(left).toBeGreaterThan(0);
  await expect(run).toHaveText(/^told after 7\.7 min$/, { timeout: 15000 });
  await expect(pane.locator('[data-pa=start]')).toHaveText('Start job');
  await expect(pane.locator('.pa-frame')).toHaveAttribute('src', /state=ready/);
  expect(await page.evaluate(() => PlayView.rt.state.s.importRun.runLeft)).toBe(0);
  // again, then Stop in the middle: nothing is left running
  await pane.locator('[data-pa=start]').click();
  await expect(run).toContainText('waiting');
  await page.locator('#playToggle').click();
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  expect(await page.evaluate(() => PlayApp.state.run)).toBe(null);
  await expect.poll(() => app.windows().length).toBe(1);
});

test('Docked live app: Start job works in the pane too', async () => {
  const { reg } = copyRegistry('fixtures/play-job-registry');
  session = await launch(reg);
  const { page } = session;
  await page.evaluate(() => { PlayApp.state.mode = 'dock'; });
  await page.keyboard.press('F5');
  const pane = page.locator('#plApp');
  await expect(pane.locator('[data-pa=start]')).toHaveText('Start job', { timeout: 15000 });
  await pane.locator('[data-pa=start]').click();
  await expect(pane.locator('.pa-run')).toContainText(/waiting · \d\.\d of 7\.5 min · poll \d+/);
  await expect(pane.locator('.pa-alt')).toBeVisible();
  await page.keyboard.press('F5');
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect(page.locator('#plApp')).toHaveCount(0);
});
