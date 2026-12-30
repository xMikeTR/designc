// invariants: the model-owned taste rules (IC3). A user sees, adds, edits and removes them in Design, and a freeze carries them as invariants.json.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can add, edit and remove an invariant from a closed menu, and a freeze carries it', async () => {
  test.setTimeout(120000);
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const file = path.join(reg, 'invariants.yaml');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  const sec = page.locator('#sbBody [data-sec="invariants"]');
  await expect(sec.locator('.sec-h')).toContainText('Invariants (0)');
  await sec.locator('[data-a="newinv"]').click();

  const form = page.locator('.askbox[data-form]');
  // The rule is a picker from the closed menu: one kind today, and no free-text box for it.
  await expect(form.getByLabel('Rule').locator('option')).toHaveCount(1);
  await expect(form.getByLabel('Rule')).toHaveValue('structured-logging');
  await form.getByLabel('Severity').selectOption('hard');
  await form.getByLabel('Why').fill('Log lines built from strings cannot be searched by field.');
  await form.getByLabel('Fix (what to do instead)').fill('Pass a constant message and the values as fields.');
  await form.getByLabel('Scope').fill('Bookings/Nope');
  await form.getByRole('button', { name: 'Add' }).click();
  // A scope that names no element is refused, and nothing is written.
  await expect(form.locator('[data-problems]')).toContainText('is not an element of the design');
  expect(fs.existsSync(file)).toBe(false);
  await form.getByLabel('Scope').fill('Bookings/Bookings API');
  await form.getByRole('button', { name: 'Add' }).click();

  await expect(sec.locator('.sec-h')).toContainText('Invariants (1)');
  const row = sec.locator('[data-invrow="INV-001"]');
  await expect(row).toContainText('hard');
  await expect(row).toContainText('structured-logging');
  await expect(row).toContainText('Scope: Bookings/Bookings API');
  const read = () => yaml.load(fs.readFileSync(file, 'utf8')).invariants;
  expect(read()).toEqual([{ id: 'INV-001', severity: 'hard', rule: 'structured-logging', why: 'Log lines built from strings cannot be searched by field.', fix: 'Pass a constant message and the values as fields.', scope: ['Bookings/Bookings API'] }]);

  // Edit: soft, every element.
  await row.getByRole('button', { name: 'Edit' }).click();
  await form.getByLabel('Severity').selectOption('soft');
  await form.getByLabel('Scope').fill('');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('Scope: every element');
  expect(read()[0]).toMatchObject({ severity: 'soft', scope: [] });

  // A hand edit that breaks the list shows up in Problems and blocks the gate, naming the rule.
  const saved = read()[0];
  fs.writeFileSync(file, yaml.dump({ invariants: [{ ...saved, rule: 'no-eval' }] }));
  await expect(page.locator('#sbBody')).toContainText('unknown rule "no-eval"', { timeout: 10000 });
  fs.writeFileSync(file, yaml.dump({ invariants: [{ ...saved, severity: 'hard', scope: ['Bookings API'] }] }));
  await expect(page.getByText('✓ Ready to hand over')).toBeVisible({ timeout: 10000 });

  // The freeze writes invariants.json next to the elements, with the scope as an elements.json id, and lists it in handover.yaml.
  await page.getByRole('button', { name: 'Freeze the whole design' }).click();
  await expect(page.getByText(/^Handover \S+ frozen at r-/)).toBeVisible();
  const [id] = fs.readdirSync(path.join(reg, 'handovers'));
  const doc = JSON.parse(fs.readFileSync(path.join(reg, 'handovers', id, 'invariants.json'), 'utf8'));
  expect(doc).toMatchObject({ schema: 'designc.handover.invariants/1', invariants: [{ id: 'INV-001', severity: 'hard', rule: 'structured-logging', scope: ['Bookings/Bookings API'] }] });
  expect(fs.readFileSync(path.join(reg, 'handovers', id, 'handover.yaml'), 'utf8')).toMatch(/^invariants: "invariants.json"$/m);

  // Remove.
  await sec.locator('[data-invrow="INV-001"]').getByRole('button', { name: 'Remove' }).click();
  await page.locator('.askbox').getByRole('button', { name: 'Remove' }).click();
  await expect(sec.locator('.sec-h')).toContainText('Invariants (0)');
  expect(read()).toEqual([]);
});
