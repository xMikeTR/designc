// Play variants: two ideas (Batch, Push) made from one design, switched between, compared, and one kept. Disk is written only by Keep.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { copyRegistry, launch, cleanup } = require('./helpers');
let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const MODEL = 'model/workspace.dsl';
const editModel = (page, from, to) => page.evaluate(([a, b]) => { const m = ensureModelBuffer().model, t = m.getValue(); if (!t.includes(a)) throw new Error('no ' + a); m.setValue(t.replace(a, b)); }, [from, to]);
const bufferText = page => page.evaluate(() => ensureModelBuffer().model.getValue());
const chip = (page, name) => page.locator('#plVar .pl-chip', { hasText: name });
async function addVariant(page, name) {
  await page.locator('#plVar [data-plv="add"]').click();
  await page.locator('.askcard input').fill(name);
  await page.locator('.askcard button.primary').click();
  await expect(chip(page, name)).toHaveClass(/on/);
}

test('variants: add Batch and Push, switch, compare (one broken), keep one; Discard all leaves every file as it was', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  const file = path.join(reg, MODEL), before = fs.readFileSync(file, 'utf8');
  await page.keyboard.press('F5');
  await expect(page.locator('#special .dcv-ov-line', { hasText: '×500 calls' })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#plVar')).toContainText('Mockup drafts are not in the sandbox');
  await expect(page.locator('#plVar .pl-chip')).toHaveCount(0);   // no variants yet: the run bar looks as before

  // Batch, made from the design as it was, and Push, made from it too
  await addVariant(page, 'Batch');
  await editModel(page, '"d.calls" "per-item"', '"d.calls" "once"');
  await expect(page.locator('#special .dcv-ov-line', { hasText: '×500 calls' })).toHaveCount(0, { timeout: 10000 });
  await chip(page, 'As it was').click();
  await expect(chip(page, 'As it was')).toHaveClass(/on/);
  await expect.poll(() => bufferText(page)).toBe(before);
  await expect(page.locator('#special .dcv-ov-line', { hasText: '×500 calls' })).toBeVisible({ timeout: 10000 });
  await addVariant(page, 'Push');
  await editModel(page, '"d.notify" "poll"', '"d.notify" "push"');
  const push = await bufferText(page);
  expect(push).toContain('"d.notify" "push"'); expect(push).toContain('"d.calls" "per-item"');

  // switching loses nothing; the clock and the rows carry on; undo does not cross variants; the canvas is mounted again
  await page.evaluate(() => playSetClock(540));
  const rows = await page.evaluate(() => PlayView.rows);
  await page.evaluate(() => { window.__canvas = A.canvasApi; });
  await chip(page, 'Batch').click();
  await expect(chip(page, 'Batch')).toHaveClass(/on/);
  expect(await bufferText(page)).toContain('"d.calls" "once"');
  expect(await bufferText(page)).toContain('"d.notify" "poll"');
  expect(await page.evaluate(() => A.canvasApi !== window.__canvas && A.canvasApi !== null)).toBe(true);
  await expect(page.locator('#special [data-act="undo"]')).toBeDisabled();
  const undone = await page.evaluate(() => { const m = ensureModelBuffer().model, t = m.getValue(); m.undo(); return m.getValue() === t; });
  expect(undone).toBe(true);   // the editor has no history to undo into another variant
  expect(await page.evaluate(() => PlayView.rows)).toBe(rows);
  expect(await page.evaluate(() => PlayView.clock)).toBeCloseTo(540, 0);
  await chip(page, 'Push').click();
  await expect(chip(page, 'Push')).toHaveClass(/on/);
  expect(await bufferText(page)).toBe(push);
  expect(fs.readFileSync(file, 'utf8')).toBe(before);   // the sandbox is not written

  // compare: a variant that does not parse shows its error and the others still compare; the active one does not change
  await page.evaluate(() => { const v = JSON.parse(JSON.stringify(A.play.variants.find(x => x.name === 'Batch'))); v.files['model/workspace.dsl'] = v.files['model/workspace.dsl'].replace('ui -> api "Imports one dropped row" {', 'ui -> nowhere-at-all "x" {'); A.play.variants.push({ ...v, id: 'v9', name: 'Broken' }); });
  await page.locator('#plVar [data-plv="compare"]').click();
  await expect(page.locator('#plVar .pl-cmp')).toBeVisible({ timeout: 20000 });
  for (const n of ['As it was', 'Batch', 'Push', 'Broken']) await expect(page.locator('#plVar .pl-cmp thead')).toContainText(n);
  await expect(page.locator('#plVar .pl-cmp')).toContainText('Does not load');
  await expect(page.locator('#plVar')).toContainText('assumptions, not measurements');
  expect(await page.evaluate(() => A.play.active)).not.toBe('base');
  expect(await bufferText(page)).toBe(push);
  await page.evaluate(() => { A.play.variants = A.play.variants.filter(v => v.id !== 'v9'); });

  // a cell switches to that variant and replays that finding
  const cell = page.locator('#plVar .pl-cmp td:nth-child(2) button[data-plv="cell"]:not([disabled])').first();
  await cell.click();
  await expect(chip(page, 'As it was')).toHaveClass(/on/);
  await expect.poll(() => page.evaluate(() => !!PlayView.case), { timeout: 15000 }).toBe(true);

  // Stop: two variants differ, so each has its own Keep; Discard all leaves every file as it was
  await page.locator('#playToggle').click();
  await expect(page.locator('.askcard')).toContainText('2 variants differ');
  await expect(page.locator('.askcard [data-choice="0"]')).toContainText('Keep Batch');
  await expect(page.locator('.askcard [data-choice="1"]')).toContainText('Keep Push');
  await page.locator('.askcard [data-choice="2"]').click();
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  expect(await bufferText(page)).toBe(before);

  // again: keep only Batch
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toBeVisible();
  await addVariant(page, 'Batch');
  await editModel(page, '"d.calls" "per-item"', '"d.calls" "once"');
  await chip(page, 'As it was').click();
  await addVariant(page, 'Push');
  await editModel(page, '"d.notify" "poll"', '"d.notify" "push"');
  await page.locator('#playToggle').click();
  await page.locator('.askcard [data-choice="0"]').click();   // Keep Batch
  await page.locator('.askcard button', { hasText: 'Skip' }).click();   // no Record why
  await expect(page.locator('body')).not.toHaveClass(/playing/);
  await expect.poll(() => fs.readFileSync(file, 'utf8')).toContain('"d.calls" "once"');
  const kept = fs.readFileSync(file, 'utf8');
  expect(kept).toContain('"d.notify" "poll"');   // Push was not kept
  expect(kept).not.toContain('per-item');
});

test('Play with one edit and no variants asks as before: Keep n changes, Discard, Cancel', async () => {
  const { reg } = copyRegistry('fixtures/play-rows-registry');
  session = await launch(reg);
  const { page } = session;
  await page.keyboard.press('F5');
  await expect(page.locator('#plBar')).toBeVisible();
  await editModel(page, '"d.calls" "per-item"', '"d.calls" "once"');
  await page.locator('#playToggle').click();
  await expect(page.locator('.askcard')).toContainText('Keep 1 change');
  await expect(page.locator('.askcard [data-choice="1"]')).toHaveText('Discard');
  await expect(page.locator('.askcard [data-choice="2"]')).toHaveText('Cancel');
  await page.locator('.askcard [data-choice="1"]').click();
});
