// handover: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

// An acceptance criterion left as a TODO placeholder blocks the item that carries its requirement, so that a real check gets written.
test('a TODO acceptance criterion refuses the freeze and names it; filling it in lets the item go on', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-ac.yaml'), 'id: W-ac\ntitle: Book it\nrequirement: QT-1\nelements: [Bookings API]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  const acFile = path.join(reg, 'acceptance/AC-QT-2.yaml');
  fs.writeFileSync(acFile, 'id: AC-QT-2\nrequirement: QT-1\nverified_by: [api]\ncases:\n  - given: TODO\n    when: TODO\n    then: TODO\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const wi = page.locator('[data-workitem="W-ac"]');
  await expect(wi.getByRole('button', { name: 'Freeze item' })).toBeDisabled();
  await expect(wi).toContainText('AC-QT-2 is still a TODO: write what must be true and how it is checked');
  await expect(wi.locator('.clause [data-file="acceptance/AC-QT-2.yaml"]')).toHaveText('Finish AC-QT-2'); // the action beside it opens that criterion
  expect(fs.existsSync(path.join(reg, 'handovers'))).toBe(false);
  // Fill it in: the item can go on.
  fs.writeFileSync(acFile, 'id: AC-QT-2\nrequirement: QT-1\nverified_by: [api]\ncases:\n  - given: a reseller with an expired session\n    when: they request a booking\n    then: the booking is refused\n');
  await expect(wi).not.toContainText('is still a TODO');
  await expect(wi.getByRole('button', { name: 'Freeze item' })).toBeEnabled();
});

// One work item = one handover: the checklist writes requirement and elements, so nobody edits the YAML by hand.
test('user can choose the requirements of a work item from a checklist and freeze it as one handover', async () => {
  const yaml = require('js-yaml');
  const Work = require('../renderer/work.js');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.writeFileSync(path.join(reg, 'requirements/QT-2.yaml'), 'id: QT-2\ntitle: A reseller can cancel a booking\nsource: ""\nversion: 1\nelements: [Bookings API, Reseller]\n');
  fs.writeFileSync(path.join(reg, 'acceptance/AC-QT-2.yaml'), 'id: AC-QT-2\nrequirement: QT-2\nverified_by: [api]\ncases:\n  - given: a booking\n    then: it can be cancelled\n');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-pick.yaml'), 'id: W-pick\ntitle: Book and cancel  # keep this\nkind: feature\nrequirement: QT-1\nelements: [Bookings API]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  // Design: the whole-design freeze says what it is for, and points at Work.
  await page.getByRole('button', { name: 'Design' }).click();
  await expect(page.getByRole('button', { name: 'Freeze the whole design' })).toBeVisible();
  await expect(page.getByText('For a greenfield build. To hand over part of the work, freeze a work item in Work.')).toBeVisible();
  await expect(page.locator('#sbBody').getByRole('button', { name: 'Open Work' })).toBeVisible();
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(page.getByText('One work item = one handover.')).toBeVisible();
  const item = page.locator('[data-workitem="W-pick"]');
  const card = page.locator('.askcard');
  const read = () => yaml.load(fs.readFileSync(path.join(reg, 'work/W-pick.yaml'), 'utf8'));
  // Tick the second requirement: both ids, the union of their elements.
  await item.getByRole('button', { name: 'Choose requirements' }).click();
  await expect(card).toBeVisible();
  await expect(card.getByRole('checkbox', { name: /^QT-1/ })).toBeChecked();
  await card.getByRole('checkbox', { name: /^QT-2/ }).check();
  await card.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => read().requirement).toEqual(['QT-1', 'QT-2']);
  expect(read().elements).toEqual(['Bookings API', 'Reseller']);
  const text = fs.readFileSync(path.join(reg, 'work/W-pick.yaml'), 'utf8');
  expect(text).toContain('# keep this');
  expect(text).toMatch(/^writes: \["src\/\*\*"\]$/m);
  expect(Work.validate(read(), { requirements: [{ id: 'QT-1', elements: ['Bookings API'] }, { id: 'QT-2', elements: ['Bookings API', 'Reseller'] }], items: [] })).toEqual([]);
  await expect(item.getByText(/is not an element of/)).toHaveCount(0);
  // Untick it again: one id is a scalar, and the element only QT-2 named is dropped, and said.
  await item.getByRole('button', { name: 'Choose requirements' }).click();
  await card.getByRole('checkbox', { name: /^QT-2/ }).uncheck();
  await expect(card.getByText(/Dropped, no longer named: Reseller/)).toBeVisible();
  await card.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => read().requirement).toBe('QT-1');
  expect(read().elements).toEqual(['Bookings API']);
  await expect(page.getByText(/Dropped Reseller/)).toBeVisible();
  // Back to both, then freeze the one item: one handover.
  await item.getByRole('button', { name: 'Choose requirements' }).click();
  await card.getByRole('checkbox', { name: /^QT-2/ }).check();
  await card.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => read().requirement).toEqual(['QT-1', 'QT-2']);
  await item.getByRole('button', { name: 'Freeze item' }).click();
  await expect(page.getByText(/^Handover \S+ frozen at r-/)).toBeVisible();
  expect(fs.readdirSync(path.join(reg, 'handovers'))).toHaveLength(1);
});

test('freezing with an uncommitted design input offers Commit and freeze, which commits just the inputs and freezes', async () => {
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-cf.yaml'), ['id: W-cf', 'title: Book', 'requirement: QT-1', 'elements: [Bookings API]', 'done_when:', '  - gate: "true"', ''].join('\n'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  const reqPath = path.join(reg, 'requirements/QT-1.yaml');
  fs.appendFileSync(reqPath, '# edited\n');
  fs.writeFileSync(path.join(reg, 'notes.txt'), 'unrelated\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await page.locator('[data-workitem="W-cf"]').getByRole('button', { name: 'Freeze item' }).click();
  await expect(page.getByText(/Commit before freezing: requirements\/QT-1.yaml/)).toBeVisible();
  await page.locator('#toasts').getByRole('button', { name: 'Commit and freeze' }).click();
  await expect(page.getByText(/^Handover \S+ frozen at r-/)).toBeVisible();
  expect(fs.readdirSync(path.join(reg, 'handovers'))).toHaveLength(1);
  expect(git('log', '--format=%s', '--grep=^Design for W-cf')).toMatch(/^Design for W-cf: QT-1/);
  expect(git('show', '--name-only', '--format=', 'HEAD~0')).not.toContain('notes.txt');
  expect(git('status', '--porcelain', '--', 'notes.txt')).toBe('?? notes.txt');
});

test('import offers the images kept in requirements/<Module>/, copies the ticked ones beside the page, and Add images links more', async () => {
  const yaml = require('js-yaml');
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d6b8f40000000049454e44ae426082', 'hex');
  const { dir, reg } = copyRegistry('fixtures/scenario-registry');
  fs.mkdirSync(path.join(reg, 'pages'), { recursive: true });
  fs.mkdirSync(path.join(reg, 'requirements/Billing'), { recursive: true });
  fs.mkdirSync(path.join(reg, 'requirements/Orders'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'pages/Billing-Invoices.html'), '<title>BILL-1 Billing invoices</title><meta name="confluence-page-version" content="4"><p>A clerk sees the invoice total.</p>');
  fs.writeFileSync(path.join(reg, 'requirements/Billing/mock.png'), PNG);
  fs.writeFileSync(path.join(reg, 'requirements/Orders/other.png'), PNG);
  const second = path.join(dir, 'second.png');
  fs.writeFileSync(second, Buffer.concat([PNG, Buffer.from([0])]));
  session = await launch(reg);
  const { app, page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('[data-a="importreq"]').click();
  await page.locator('.askcard').getByRole('button', { name: 'Import 1 new' }).click();
  // The checklist shows relative paths; the Billing image matches the page and is pre-ticked, the Orders one is not.
  const card = page.locator('.askcard');
  await expect(card).toContainText('BILL-1');
  await expect(card.getByRole('checkbox', { name: 'requirements/Billing/mock.png' })).toBeChecked();
  await expect(card.getByRole('checkbox', { name: 'requirements/Orders/other.png' })).not.toBeChecked();
  await card.getByRole('button', { name: 'Link ticked images' }).click();
  const assets = path.join(reg, 'pages/Billing-Invoices.assets');
  await expect.poll(() => fs.existsSync(path.join(reg, 'requirements/BILL-1.yaml'))).toBe(true);
  expect(fs.readdirSync(assets)).toEqual(['mock.png']);
  expect(fs.existsSync(path.join(reg, 'requirements/Billing/mock.png'))).toBe(true);
  expect(yaml.load(fs.readFileSync(path.join(reg, 'requirements/BILL-1.yaml'), 'utf8')).images).toEqual(['mock.png']);
  await expect(page.getByText(/The originals were left in place\. The originals under requirements\/ will be committed to git/)).toBeVisible();
  // Add images: a native dialog (stubbed) picks one more file; it is copied beside the page and recorded on the requirement.
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, second);
  await page.locator('[data-addimg="BILL-1"]').click();
  await expect.poll(() => (yaml.load(fs.readFileSync(path.join(reg, 'requirements/BILL-1.yaml'), 'utf8')).images || []).slice().sort()).toEqual(['mock.png', 'second.png']);
  expect(fs.readdirSync(assets).sort()).toEqual(['mock.png', 'second.png']);
  expect(fs.existsSync(second)).toBe(true);
});

// L1: a requirement's change layer, read only, on the code map in the middle, from the Design sidebar's flow. Moving to another requirement redraws it.
test('user can see what a requirement will change on the code map from the Design sidebar', async () => {
  test.setTimeout(150000);
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.mkdirSync(path.join(reg, 'landings'), { recursive: true });
  for (const [id, t] of [['FARE-1', 'Filter fares by discount code'], ['FARE-2', 'Keep the discount code'], ['FARE-3', 'Nothing placed yet']]) fs.writeFileSync(path.join(reg, `requirements/${id}.yaml`), `id: ${id}\ntitle: ${t}\nversion: 1\nelements: [Shop.Api]\n`);
  fs.writeFileSync(path.join(reg, 'work/W-fare.yaml'), 'id: W-fare\ntitle: Discount codes\nkind: feature\nrequirement: [FARE-1, FARE-2]\nelements: [Shop.Api]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  fs.writeFileSync(path.join(reg, 'landings/W-fare.yaml'), 'item: W-fare\nauthor: human\nstatus: proposed\nentry: null\npath: []\nchanges:\n  - node: Shop.Api\n    what: accept the discount code\n    requirement: FARE-1\n  - node: Snowflake\n    what: keep the code\n    requirement: FARE-2\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map', exact: true }).click();
  await page.locator('[data-a="extract"]').first().click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const shape = id => page.locator(`#cmcanvas .node[data-cm="${id}"] rect, #cmcanvas .node[data-cm="${id}"] path`).first();
  // FARE-1: the API box will change; the store and the UI do not.
  await page.locator('[data-reqmap="FARE-1"]').click();
  await expect(page.locator('#sbBody [data-reqmap="FARE-1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-rl-count]')).toHaveText('FARE-1: 1 will change · 0 likely · 0 new');
  await expect(shape('e_shopapi')).toHaveAttribute('stroke', 'var(--chg)');
  await expect(shape('e_snowflake')).not.toHaveAttribute('stroke', 'var(--chg)');
  await expect(page.locator('#sbBody .reqflow').first()).toBeVisible(); // the Design sidebar stays
  // FARE-2: the picture changes to the store.
  await page.locator('[data-reqmap="FARE-2"]').click();
  await expect(page.locator('[data-rl-count]')).toHaveText('FARE-2: 1 will change · 0 likely · 0 new');
  await expect(shape('e_snowflake')).toHaveAttribute('stroke', 'var(--chg)');
  await expect(shape('e_shopapi')).not.toHaveAttribute('stroke', 'var(--chg)');
  // FARE-3 has no item and no layer: nothing will change; its element has no d.code here, so nothing is likely either.
  await page.locator('[data-reqmap="FARE-3"]').click();
  await expect(page.locator('[data-rl-count]')).toHaveText(/^FARE-3: 0 will change/);
  // The Work card shows the whole item: both changes.
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await page.locator('[data-itemmap="W-fare"]').click();
  await expect(page.locator('[data-rl-count]')).toHaveText('W-fare: 2 will change · 0 likely · 0 new');
  // Nothing was written: the landing is as it was, and Hide returns to the editor.
  expect(fs.readFileSync(path.join(reg, 'landings/W-fare.yaml'), 'utf8')).toMatch(/status: proposed/);
  await page.locator('[data-a="rl-off"]').click();
  await expect(page.locator('[data-rl-count]')).toHaveCount(0);
});
