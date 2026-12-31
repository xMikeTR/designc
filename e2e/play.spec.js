// Play mode: the ▶ Play / ■ Stop toggle (F5) forks the design into a sandbox and runs it, like a game engine's Play button.
// Agents never delete, skip or loosen these tests (AGENTS.md).
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('Play runs the design in a sandbox: F5 starts it, the run keeps going in other views, Stop discards', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  await expect(page.locator('#playToggle')).toHaveText('▶ Play');
  await page.keyboard.press('F5');
  await expect(page.locator('#plRoot')).toBeVisible();
  await expect(page.locator('body')).toHaveClass(/playing/);
  await expect(page.locator('#playToggle')).toHaveText('■ Stop');
  await expect(page.locator('#status')).toContainText('▶ Playing · Stop (F5)');
  await expect(page.locator('#plM_lat')).toHaveText(/\d+ ms/, { timeout: 15000 });
  await expect(page.locator('#plM_ok')).toHaveText(/\d+(\.\d)? %/);
  await page.locator('#plSvg [data-pl="api"]').dispatchEvent('pointerdown');
  await expect(page.locator('#plInsp')).toContainText('Sandbox: changes are not saved to the model');
  await expect(page.locator('#plf_capacity')).toHaveText('model');
  await expect(page.locator('[data-plkeep="capacity"]')).toBeHidden();
  await page.locator('#plp_capacity').fill('10');
  await expect(page.locator('#plf_capacity')).toHaveText('sandbox');
  await expect(page.locator('#plFind')).toContainText(/Fares API is (running at|dropping)/, { timeout: 20000 });
  // Baseline and traffic scenarios
  await page.locator('#plPin').click();
  await expect(page.locator('#plB_lat')).toContainText('baseline');
  await page.locator('[data-plsc="traffic3"]').click();
  await expect(page.locator('[data-plsc="traffic3"]')).toHaveAttribute('aria-pressed', 'true');
  // Another view in front: the run keeps stepping, the strip is in the status bar
  await page.locator('.sb-title').first().waitFor();
  await page.evaluate(() => openSpecial('special:build'));
  await expect(page.locator('#plRoot')).toHaveCount(0);
  const t0 = await page.evaluate(() => PlayView.state.t);
  await expect.poll(() => page.evaluate(() => PlayView.state.t), { timeout: 10000 }).toBeGreaterThan(t0 + 1);
  await expect(page.locator('#plStrip')).toContainText(/ms · .* ok/);
  await page.locator('#plStrip').click();
  await expect(page.locator('#plRoot')).toBeVisible();
  // Stop asks before it discards the sandbox change
  await page.locator('#playToggle').click();
  await expect(page.locator('.askcard')).toContainText('Discard 1 sandbox change?');
  await page.locator('.askcard').locator('[data-choice="1"]').click();
  await expect(page.locator('body')).toHaveClass(/playing/);
  await page.keyboard.press('F5');
  await page.locator('.askcard [data-choice="0"]').click();
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect(page.locator('#playToggle')).toHaveText('▶ Play');
  await expect(page.locator('#status')).not.toContainText('Playing');
  expect(await page.evaluate(() => A.play.on)).toBe(false);
});

test('Keep this proposes a model edit or a work item; nothing is written until Approve', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  const modelFile = path.join(reg, 'model', fs.readdirSync(path.join(reg, 'model')).find(f => f.endsWith('.dsl')));
  const before = fs.readFileSync(modelFile, 'utf8');
  await page.locator('#playToggle').click();
  await expect(page.locator('#plRoot')).toBeVisible();
  await page.locator('#plSvg [data-pl="api"]').dispatchEvent('pointerdown');
  await page.locator('#plp_latency').fill('77');
  await page.locator('[data-plkeep="latency"]').click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('d.latency.max 77');
  expect(fs.readFileSync(modelFile, 'utf8')).toBe(before);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.readFileSync(modelFile, 'utf8')).toContain('d.latency.max');
  // A value with no model property becomes a work item card
  await page.locator('#plSvg [data-pl="traveller"]').dispatchEvent('pointerdown');
  await page.locator('#plp_rps').fill('45');
  await page.locator('[data-plkeep="rps"]').click();
  const wcard = page.locator('#agent .agcard', { hasText: 'New work item' });
  await expect(wcard).toContainText('Play: Traveller needed traffic 45 req/s');
  const wdir = path.join(reg, 'work');
  const nWork = () => (fs.existsSync(wdir) ? fs.readdirSync(wdir).length : 0), w0 = nWork();
  await wcard.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(nWork).toBe(w0 + 1);
});

test('Drop N rows draws time against rows (as modelled vs one batch call); the job scenario reads out who is told when', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  const shot = async name => { if (process.env.PLAY_SHOTS) await page.screenshot({ path: path.join(process.env.PLAY_SHOTS, name) }); };   // set PLAY_SHOTS to a directory to keep screenshots
  await page.keyboard.press('F5');
  await expect(page.locator('#plRoot')).toBeVisible();
  await page.locator('[data-plsc="droprows"]').click();
  await expect(page.locator('#plCurve')).toBeVisible();
  await expect(page.locator('#plCurve polyline')).toHaveCount(2);
  await expect(page.locator('#plCurve line[stroke="var(--err)"]')).toHaveCount(1);   // the "drop 500 rows <= 3 s" limit
  await page.locator('#plRows').fill('500');
  await page.locator('#plRows').dispatchEvent('change');
  await expect(page.locator('#plRead')).toContainText('500 rows');
  await expect(page.locator('#plRead')).toContainText('1,002 calls');
  await expect(page.locator('#plEdges')).toContainText('Orders UI → Orders API (sequential)');
  await shot('play-rows.png');
  await page.locator('[data-plsc="jobleave"]').click();
  await expect(page.locator('#plJob')).toContainText('User must keep the window open: yes');
  await expect(page.locator('#plJob')).toContainText('polls during the run');
  await expect(page.locator('#plJob')).toContainText('queued until it frees one');
  await expect(page.locator('#plJob')).toContainText(/after it ends \(the next poll plus one call\)/);
  await expect(page.locator('#plJob')).not.toContainText('[object');
  await shot('play-job.png');
});
