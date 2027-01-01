// Direct editing in the Mockups view (renderer/mockupeditview.js): copy a screen spec to a mockup, add a table, move it, switch the template.
// Not @critical: a draft view. No agent runs; every edit is written to mockups/<name>/spec.json and the frame is redrawn.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const readSpec = (reg, n) => JSON.parse(fs.readFileSync(path.join(reg, `mockups/${n}/spec.json`), 'utf8'));

test('user can copy a screen spec to a mockup, add a table, move it, switch the template and see the frame change', async () => {
  const { reg } = copyRegistry('fixtures/ui-project');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  await page.getByRole('button', { name: 'Start from a screen spec' }).first().click();
  const form = page.locator('.askbox .askcard');
  await form.locator('[data-fkey="name"]').fill('claims-draft');
  await form.getByRole('button', { name: 'Copy to a mockup' }).click();
  const special = page.locator('#special'), edit = special.locator('#mkEdit');
  await expect(special.getByRole('combobox', { name: 'Mockup' })).toHaveValue('claims-draft');
  const frame = page.frameLocator('#mkFrame');
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  // The real spec is untouched.
  expect(fs.existsSync(path.join(reg, 'ui/specs/bordereaux.json'))).toBe(true);
  // The frame is replaced once when the pinned pack's tokens arrive, so wait for the fixture's one DataTable instead of counting a frame mid-swap.
  await expect(frame.locator('[data-component="DataTable"]')).toHaveCount(1);
  const before = 1;

  // Add a table (the pack's DataTable) to the end of the main slot: the frame shows one more placement at once.
  await edit.getByRole('combobox', { name: 'Component to add' }).selectOption('DataTable');
  await edit.getByRole('combobox', { name: 'Slot to add to' }).selectOption('main');
  await edit.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(frame.locator('[data-component="DataTable"]')).toHaveCount(before + 1);
  const spec1 = readSpec(reg, 'claims-draft');
  expect(spec1.slots.main.filter(p => p.component === 'DataTable')).toHaveLength(before + 1);
  await expect(edit).toContainText('Selected: DataTable');

  // Edit its title: the page shows the prop.
  await edit.getByRole('textbox', { name: 'title' }).fill('Claims');
  await edit.getByRole('textbox', { name: 'title' }).press('Enter');
  await expect(frame.locator('.mk-props', { hasText: 'title=Claims' })).toBeVisible();

  // Move it up: it is no longer last in its slot, on disk.
  const last = spec1.slots.main.length;
  await edit.getByRole('button', { name: 'Up', exact: true }).click();
  await expect.poll(() => readSpec(reg, 'claims-draft').slots.main.findIndex(p => p.component === 'DataTable' && p.props && p.props.title === 'Claims')).toBe(last - 2);

  // Switch the template: placements keep existing, the notice says where they went.
  const count = () => frame.locator('[data-ui-id]').count();
  const n = Object.values(readSpec(reg, 'claims-draft').slots).flat().length; // from disk: a count of a frame mid-swap can read 0
  await expect.poll(count).toBe(n);
  await edit.getByRole('combobox', { name: 'Template' }).selectOption('popover-form');
  await expect(edit.locator('.mk-edit-note')).toContainText('moved to');
  await expect(page.locator('#mkFrame')).toHaveAttribute('src', /v=/);
  await expect.poll(count).toBe(n);
  expect(readSpec(reg, 'claims-draft').template).toBe('popover-form');

  // Delete removes the selected placement from the keyboard; Undo steps back one write.
  await edit.getByRole('listbox', { name: 'Placements' }).getByRole('option').first().click();
  const m = readSpec(reg, 'claims-draft');
  await page.keyboard.press('Delete');
  await expect.poll(async () => await count()).toBe(n - 1);
  expect(Object.values(readSpec(reg, 'claims-draft').slots).flat().length).toBe(Object.values(m.slots).flat().length - 1);
  await special.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(count).toBe(n);
});

test('user can change a design token in the Look section, see the frame change at once, and undo it', async () => {
  const { reg } = copyRegistry('fixtures/ui-project');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  await page.getByRole('button', { name: 'Start from a screen spec' }).first().click();
  const form = page.locator('.askbox .askcard');
  await form.locator('[data-fkey="name"]').fill('look-draft');
  await form.getByRole('button', { name: 'Copy to a mockup' }).click();
  const special = page.locator('#special'), edit = special.locator('#mkEdit');
  await expect(special.getByRole('combobox', { name: 'Mockup' })).toHaveValue('look-draft');
  const frame = page.frameLocator('#mkFrame');
  const stColor = () => frame.locator('.mk-st').evaluate(e => getComputedStyle(e).color).catch(() => null); // the frame is replaced on each edit
  await expect(frame.locator('.mk-st')).toBeVisible();
  await expect.poll(stColor).toBe('rgb(5, 80, 174)'); // the built-in primary: the pack's colour names are not CSS colours

  // The Look section lists the tokens of the project's file that the frame reads; a colour is a colour picker.
  await expect(edit.getByText('Look', { exact: true })).toBeVisible();
  await edit.getByLabel('color.primary', { exact: true }).fill('#ff0000');
  await expect.poll(stColor).toBe('rgb(255, 0, 0)');
  expect(readSpec(reg, 'look-draft').look).toEqual({ 'color.primary': '#ff0000' });
  await expect(edit.locator('.mk-look.on')).toContainText('color.primary');
  // The tokens file is untouched until Keep.
  expect(JSON.parse(fs.readFileSync(path.join(reg, 'design-tokens/tokens.json'), 'utf8')).color.primary.$value).toBe('primary');

  // A length: number and unit.
  // A number input fires change on Enter or blur, not on fill, and a late redraw of the panel can replace the input under the typing: type it again until it lands.
  await expect(async () => {
    const radius = edit.getByLabel('radius.md', { exact: true });
    await radius.fill('12'); await radius.press('Enter');
    await expect.poll(() => (readSpec(reg, 'look-draft').look || {})['radius.md'], { timeout: 2000 }).toBe('12px');
  }).toPass({ timeout: 15000 });
  await expect.poll(() => frame.locator('.mk-pl').first().evaluate(e => getComputedStyle(e).borderTopLeftRadius).catch(() => null)).toBe('12px'); // the frame is replaced on each edit
  expect(readSpec(reg, 'look-draft').look).toEqual({ 'color.primary': '#ff0000', 'radius.md': '12px' });
  await expect(edit.locator('.mk-look.on')).toHaveCount(2);

  // Undo is one step per change.
  await special.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => readSpec(reg, 'look-draft').look).toEqual({ 'color.primary': '#ff0000' });
  await special.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(stColor).toBe('rgb(5, 80, 174)');
  expect(readSpec(reg, 'look-draft').look).toBeUndefined();
  await special.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(stColor).toBe('rgb(255, 0, 0)');

  // Keep in tokens file: a confirm shows the difference; Cancel writes nothing, OK writes the file.
  const tokensPath = path.join(reg, 'design-tokens/tokens.json'), asked = [];
  page.removeAllListeners('dialog'); // the launch helper accepts every dialog; this test answers them
  page.on('dialog', d => { asked.push(d.message()); return asked.length === 1 ? d.dismiss() : d.accept(); });
  await edit.getByRole('button', { name: 'Keep in tokens file' }).click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('color.primary: primary -> #ff0000');
  expect(JSON.parse(fs.readFileSync(tokensPath, 'utf8')).color.primary.$value).toBe('primary');
  await edit.getByRole('button', { name: 'Keep in tokens file' }).click();
  await expect.poll(() => JSON.parse(fs.readFileSync(tokensPath, 'utf8')).color.primary.$value).toBe('#ff0000');
});
