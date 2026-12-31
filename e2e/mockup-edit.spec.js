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
  const before = await frame.locator('[data-component="DataTable"]').count();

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
  const n = await count();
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
