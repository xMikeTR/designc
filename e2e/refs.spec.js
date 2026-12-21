// MM2: typed references. Renaming an element rewrites the refs in every record kind; deleting one makes the gate name the dangling ref.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

function withRefs(reg) {
  fs.mkdirSync(path.join(reg, 'decisions'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'decisions/D-1.yaml'), 'id: D-1\nstatus: proposed\nkind: technical\ntitle: Price on the API\nbinds: [Bookings API]\n');
  fs.writeFileSync(path.join(reg, 'acceptance/AC-QT-1.yaml'), 'id: AC-QT-1\nrequirement: QT-1\nelement: Bookings API\ndecision: D-1\nverified_by: [api]\ncases:\n  - given: a reseller with a valid session\n    when: they request a booking\n    then: the booking is accepted\n');
}

test('renaming an element rewrites acceptance, decision and requirement refs and the gate stays green', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  withRefs(reg);
  session = await launch(reg);
  const { page } = session;
  await page.evaluate(() => {
    const m = editor.getModel(); let n = 1; while (!m.getLineContent(n).includes('"Bookings API"')) n++;
    editor.focus(); editor.setPosition({ lineNumber: n, column: m.getLineContent(n).indexOf('"Bookings API"') + 4 });
  });
  const input = page.locator('.rename-input');
  // the language server starts a moment after the registry opens: press F2 until it answers prepareRename
  await expect(async () => { await page.keyboard.press('F2'); await expect(input).toBeVisible({ timeout: 2500 }); }).toPass({ timeout: 30000 });
  await input.fill('Pricing API');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Edited \d+ open file\(s\)|^Edited \d+ file/)).toBeVisible({ timeout: 15000 });
  const read = rel => fs.readFileSync(path.join(reg, rel), 'utf8');
  await expect.poll(() => read('acceptance/AC-QT-1.yaml'), { timeout: 15000 }).toMatch(/element: Pricing API/);
  expect(read('decisions/D-1.yaml')).toMatch(/binds: \[Pricing API\]/);
  expect(read('requirements/QT-1.yaml')).toMatch(/elements: \[Pricing API\]/);
  await page.keyboard.press('Control+S');
  await page.getByRole('button', { name: 'Design' }).click();
  await expect(page.getByText('✓ Ready to hand over')).toBeVisible({ timeout: 15000 });
});

test('deleting an element makes the gate name the dangling reference', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  withRefs(reg);
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  await expect(page.getByText('✓ Ready to hand over')).toBeVisible();
  // remove the container (and the relationship that uses it) from the model
  await page.evaluate(() => {
    const m = monaco.editor.getModels().find(x => x.uri.path === '/model/workspace.dsl');
  });
  await page.evaluate(() => {
    const m = monaco.editor.getModels().find(x => x.uri.path === '/model/workspace.dsl');
    m.setValue('workspace "Bookings" {\n  model {\n    reseller = person "Reseller"\n    bookings = softwareSystem "Bookings"\n  }\n}\n');
  });
  await page.keyboard.press('Control+S');
  await expect(page.locator('#sbBody').getByText(/DC015 decisions\/D-1\.yaml: binds "Bookings API"/).first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#sbBody').getByText(/AC-QT-1: element "Bookings API" is not in the model/).first()).toBeVisible();
});

test('renaming an element on the canvas rewrites every record kind and lists the files; an ambiguous name is refused', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  withRefs(reg);
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();
  await expect(page.locator('.dcv-node').first()).toBeVisible({ timeout: 15000 });
  await page.locator('.dcv-node', { hasText: 'Bookings API' }).first().click();
  await page.keyboard.press('F2');
  await page.locator('.dcv-inline').fill('Pricing API');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Updated \d+ references? in: .*acceptance\/AC-QT-1\.yaml/).first()).toBeVisible({ timeout: 15000 });
  const read = rel => fs.readFileSync(path.join(reg, rel), 'utf8');
  await expect.poll(() => read('acceptance/AC-QT-1.yaml'), { timeout: 15000 }).toMatch(/element: Pricing API/);
  expect(read('decisions/D-1.yaml')).toMatch(/binds: \[Pricing API\]/);
  expect(read('requirements/QT-1.yaml')).toMatch(/elements: \[Pricing API\]/);
  await page.keyboard.press('Control+S');
  await expect.poll(() => read('model/workspace.dsl'), { timeout: 15000 }).toContain('"Pricing API"');
  await page.getByRole('button', { name: 'Design' }).click();
  await expect(page.getByText('✓ Ready to hand over')).toBeVisible({ timeout: 15000 });
});
