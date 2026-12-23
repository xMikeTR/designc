// wizard: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { wizardAt, typedMode, fareItem } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can step through a work item wizard and see the design follow @critical', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  // One item for two requirements, each mapped to its own element; QT-1 has its behaviour, QT-2 has none yet.
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/QT-2.yaml'), 'id: QT-2\ntitle: A reseller gets a receipt\nsource: ""\nversion: 1\nelements: [Reseller]\n');
  // Neither page states a quality concern; both requirements record the answer (No), so quality does not hold the first requirement.
  fs.appendFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'quality: none\n'); fs.appendFileSync(path.join(reg, 'requirements/QT-2.yaml'), 'quality: none\n');
  fs.mkdirSync(path.join(reg, 'pages'), { recursive: true });
  for (const id of ['QT-1', 'QT-2']) fs.writeFileSync(path.join(reg, `pages/${id}.md`), `---\nid: ${id}\ntitle: ${id}\nversion: 1\n---\n# ${id}\n\nA reseller can use it.\n`);
  fs.mkdirSync(path.join(reg, 'test-scenarios'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'test-scenarios/QT-1-ts-01.yaml'), 'id: QT-1-ts-01\nrequirement: QT-1\ntitle: Requested\ngiven:\n  - a reseller\nwhen:\n  - they request a booking\nthen:\n  - it is priced\nby: qa\n');
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-bundle.yaml'), 'id: W-bundle\ntitle: Booking and receipt\nkind: feature\nrequirement: [QT-1, QT-2]\nelements: [Bookings API, Reseller]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await page.locator('[data-workitem="W-bundle"]').getByRole('button', { name: 'Open wizard' }).click();

  const wiz = page.locator('[data-wizard="W-bundle"]');
  const pane = page.locator('.wz-right');
  const rail = name => page.locator('.wz-rail-step', { hasText: name });
  // It opens at the step the item is at: scope is confirmed and both requirements are mapped, so the first open step is behaviour, for QT-2.
  await expect(wiz).toHaveAttribute('data-wizard-step', 'behaviour');
  await expect(page.locator('[data-wz-req="QT-2"].cur')).toContainText('QT-2');
  await expect(pane).toHaveAttribute('data-wz-hl', 'Reseller');

  // Step 1: the item's own elements are lit.
  await rail('Scope').click();
  await expect(wiz).toHaveAttribute('data-wizard-step', 'scope');
  await expect(pane).toHaveAttribute('data-wz-hl', 'Bookings API,Reseller');
  // Next to step 2: the diagram follows to the first requirement's elements.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(wiz).toHaveAttribute('data-wizard-step', 'map');
  await expect(pane).toHaveAttribute('data-wz-hl', 'Bookings API');
  // Next to step 3: the requirement still open is QT-2, so the diagram shows its element.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(wiz).toHaveAttribute('data-wizard-step', 'behaviour');
  await expect(pane).toHaveAttribute('data-wz-hl', 'Reseller');
  await expect(page.locator('[data-wz-req="QT-2"]').getByRole('button', { name: 'Write acceptance criteria' })).toBeVisible();
  // The rail jumps to any step, and Back always works.
  await rail('Handover').click();
  await expect(wiz).toHaveAttribute('data-wizard-step', 'handover');
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(wiz).toHaveAttribute('data-wizard-step', 'review');
  // The step is remembered per item: closing the tab and opening the wizard again returns to it.
  await page.evaluate(() => { wizardOpen('W-bundle'); });
  await expect(wiz).toHaveAttribute('data-wizard-step', 'review');
  // The wizard wrote nothing to the registry.
  expect(fs.readdirSync(path.join(reg, 'work'))).toEqual(['W-bundle.yaml']);
});

// D2: step 4 of the wizard for an item with two requirements. A click on a box adds a change for the current requirement (no "for"
// picker), the banner counts what is placed, Approve waits for both, and the map is drawn fitted to its pane.
test('user can place the changes of a two-requirement item in wizard step 4', async () => {
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/FARE-1.yaml'), 'id: FARE-1\ntitle: Filter fares by discount code\nversion: 1\nelements: ["Shop.Api"]\n');
  fs.writeFileSync(path.join(reg, 'requirements/FARE-2.yaml'), 'id: FARE-2\ntitle: Show the discount in the page\nversion: 1\nelements: ["ui"]\n');
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-two.yaml'), 'id: W-two\ntitle: Discounts\nkind: feature\nrequirement: [FARE-1, FARE-2]\nelements: [Shop.Api, ui]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-two', 'Where it lands');
  await page.getByRole('button', { name: 'Extract the code map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const banner = page.locator('.wz-banner[data-wz-banner]'), panel = page.locator('[data-ly-panel]');
  const box = id => page.locator(`#cmcanvas .node[data-cm="${id}"]`);
  await expect(banner).toHaveText('W-two · FARE-1 has no change yet · FARE-2 has no change yet');
  await expect(page.locator('[data-wz-req="FARE-1"].cur')).toBeVisible();
  await typedMode(panel);
  // The map is fitted to its pane.
  await expect(page.locator('#cmcanvas svg')).toBeVisible();
  const fits = () => page.evaluate(() => { const c = document.querySelector('#cmcanvas').getBoundingClientRect(), s = document.querySelector('#cmcanvas svg').getBoundingClientRect(); return s.width <= c.width + 1 && s.height <= c.height + 1; });
  expect(await fits()).toBe(true);
  // Click a box, say what changes: it is for FARE-1, the first with no change. Approve is off while FARE-2 has none.
  await box('e_shopapi').click();
  await panel.getByLabel('What changes here').fill('accept the discount code');
  await panel.getByRole('button', { name: 'Change here' }).click();
  await expect(banner).toHaveText('W-two · FARE-1 placed · FARE-2 has no change yet');
  await expect(page.locator('[data-wz-req="FARE-2"].cur')).toBeVisible();
  await expect(panel.locator('[data-ly-for="0"]')).toHaveText('for FARE-1');
  await expect(panel.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await box('e_ui').click();
  await panel.getByLabel('What changes here').fill('show the discount');
  await panel.getByRole('button', { name: 'Change here' }).click();
  await expect(banner).toHaveText('W-two · FARE-1 placed · FARE-2 placed');
  // The wizard can be pointed at another requirement for the next change (a focus, not a picker on the change).
  await page.locator('[data-wz-req="FARE-2"]').getByRole('button', { name: 'Place a change for FARE-2' }).click();
  await expect(page.locator('[data-wz-req="FARE-2"].cur')).toBeVisible();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved landings/W-two.yaml.')).toBeVisible();
  const text = fs.readFileSync(path.join(reg, 'landings/W-two.yaml'), 'utf8');
  expect(text).toMatch(/^item: W-two/m);
  expect(text.match(/requirement: FARE-1/g).length).toBe(1);
  expect(text.match(/requirement: FARE-2/g).length).toBe(1);
  await panel.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(panel.locator('[data-ly-status]')).toContainText('human, approved');
  await expect(page.locator('.wz-rail-step', { hasText: 'Where it lands' })).toHaveAttribute('data-state', 'done');
  // Step change: the design is drawn, the item's elements in the accent outline and the rest dimmed, fitted to the pane.
  await page.locator('.wz-rail-step', { hasText: 'Scope' }).click();
  await expect(page.locator('.wz-right.hl .node.hot').first()).toBeVisible();
  await page.locator('.wz-rail-step', { hasText: 'Where it lands' }).click();
  await expect(page.locator('#cmcanvas svg')).toBeVisible();
  expect(await fits()).toBe(true);
  if (process.env.DESIGNC_SHOT_STEP4) await page.screenshot({ path: process.env.DESIGNC_SHOT_STEP4 });
});

// D2: a bug item has no requirement: its changes name none, and the banner counts changes.
test('user can place the change of a bug item with no requirement in wizard step 4', async () => {
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-bug.yaml'), 'id: W-bug\ntitle: Discount applied twice\nkind: bug\nreason: "the discount is taken off twice"\nelements: [Shop.Api]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-bug', 'Where it lands');
  await page.getByRole('button', { name: 'Extract the code map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const banner = page.locator('.wz-banner[data-wz-banner]'), panel = page.locator('[data-ly-panel]');
  await expect(banner).toHaveText('W-bug · no change yet');
  await typedMode(panel);
  await page.locator('#cmcanvas .node[data-cm="e_shopapi"]').click();
  await panel.getByLabel('What changes here').fill('take the discount off once');
  await panel.getByRole('button', { name: 'Change here' }).click();
  await expect(banner).toHaveText('W-bug · 1 change placed');
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved landings/W-bug.yaml.')).toBeVisible();
  const text = fs.readFileSync(path.join(reg, 'landings/W-bug.yaml'), 'utf8');
  expect(text).toMatch(/^item: W-bug/m);
  expect(text).not.toMatch(/requirement:/);
  await panel.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(panel.locator('[data-ly-status]')).toContainText('human, approved');
});

// D2: a requirement-only landing that a work item lists moves once into the item's layer, by an approval card; the requirement file stays.
test('user can approve the move of a requirement change layer into its work item', async () => {
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/FARE-1.yaml'), 'id: FARE-1\ntitle: Filter fares by discount code\nversion: 1\n');
  fareItem(reg);
  fs.mkdirSync(path.join(reg, 'landings'), { recursive: true });
  const old = 'requirement: FARE-1\nauthor: human\nstatus: proposed\nentry: null\npath: []\nchanges:\n  - node: Shop.Api\n    what: filter by code\n';
  fs.writeFileSync(path.join(reg, 'landings/FARE-1.yaml'), old);
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-fare', 'Where it lands');
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('Move the change layer of FARE-1 into W-fare');
  expect(fs.existsSync(path.join(reg, 'landings/W-fare.yaml'))).toBe(false);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'landings/W-fare.yaml'))).toBe(true);
  const moved = fs.readFileSync(path.join(reg, 'landings/W-fare.yaml'), 'utf8');
  expect(moved).toMatch(/^item: W-fare/m);
  expect(moved).toMatch(/requirement: FARE-1/);
  expect(moved).toMatch(/filter by code/);
  expect(moved).toMatch(/status: proposed/);
  expect(fs.readFileSync(path.join(reg, 'landings/FARE-1.yaml'), 'utf8')).toBe(old);
  await expect(page.locator('.wz-banner[data-wz-banner]')).toHaveText('W-fare · FARE-1 placed');
  await expect(page.locator('[data-wz-migrate]')).toHaveCount(0); // offered once
});

// D2: step 6 shows the real BUILD.md before Freeze; Freeze asks for nothing more and writes exactly what was shown.
test('user can read the BUILD.md in the wizard before freezing, and it is what is frozen', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'), 'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-api', 'Handover');
  const build = page.locator('[data-wz-build]');
  await expect(build).toContainText('W-api');
  expect(fs.existsSync(path.join(reg, 'handovers'))).toBe(false); // the preview wrote nothing
  const preview = await build.evaluate(e => e.textContent);
  await page.evaluate(() => { window.__confirms = 0; const c = window.confirm; window.confirm = m => { window.__confirms++; return c(m); }; });
  await page.getByRole('button', { name: 'Freeze W-api' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'handovers')) && fs.readdirSync(path.join(reg, 'handovers')).length).toBe(1);
  const id = fs.readdirSync(path.join(reg, 'handovers'))[0];
  expect(fs.readFileSync(path.join(reg, 'handovers', id, 'BUILD.md'), 'utf8')).toBe(preview);
  expect(await page.evaluate(() => window.__confirms)).toBe(0);
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'handover').map(e => e.item)).toEqual(['W-api']);
});

// D2: a requirement the item lists but the registry lacks is an error in Scope, with two fixes; Scope stays open until it is fixed.
test('user can fix a work item that lists a requirement the registry lacks', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'), 'id: W-api\ntitle: Bookings API\nkind: feature\nrequirement: [QT-1, QT-9]\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-api', 'Scope');
  const err = page.locator('[data-wz-missing="QT-9"]');
  await expect(err).toContainText('QT-9 is listed by W-api but is not in the registry');
  await expect(page.locator('.wz-rail-step', { hasText: 'Scope' })).toHaveAttribute('data-state', 'open');
  await expect(err.getByRole('button', { name: 'Import requirements' })).toBeVisible();
  await err.getByRole('button', { name: 'Remove QT-9 from W-api' }).click();
  await expect(err).toHaveCount(0);
  expect(fs.readFileSync(path.join(reg, 'work/W-api.yaml'), 'utf8')).toBe('id: W-api\ntitle: Bookings API\nkind: feature\nrequirement: [QT-1]\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  await expect(page.locator('.wz-rail-step', { hasText: 'Scope' })).toHaveAttribute('data-state', 'done');
});

// D3: step 3 of the wizard, authoring from the diagram. A right-click on an element offers the three additions, pre-filled with the element and
// the requirement; Save is the approval; the badge on the element counts what the item has there. A failing P run turns it red.
const behaviourNode = (page, name) => page.locator('.wz-right [data-wzel]').filter({ has: page.locator('title', { hasText: new RegExp(`^${name}$`) }) });

test('user can add an acceptance criterion by right-clicking an element in wizard step 3', async () => {
  const yaml = require('js-yaml');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-ac.yaml'), 'id: W-ac\ntitle: Book it\nkind: feature\nrequirement: QT-1\nelements: [Bookings API]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-ac', 'Behaviour');
  const node = () => behaviourNode(page, 'Bookings API');
  await expect(node()).toBeVisible();
  await expect(node()).not.toHaveAttribute('data-wz-count', /.*/);
  await node().click({ button: 'right' });
  const menu = page.locator('.wz-menu');
  await expect(menu).toContainText('Bookings API');
  await expect(menu).toContainText('for QT-1');
  await menu.getByRole('menuitem', { name: '+ Acceptance criterion' }).click();
  // The existing + Add flow: a new buffer, nothing on disk until Save.
  const file = 'acceptance/QT-1-ac-01.yaml', onDisk = path.join(reg, file);
  await expect(page.locator('#tabs .tab.active')).toContainText('QT-1-ac-01.yaml');
  expect(fs.existsSync(onDisk)).toBe(false);
  const selected = () => page.evaluate(() => editor.getModel().getValueInRange(editor.getSelection()));
  await expect.poll(selected).toBe('api');
  await page.keyboard.press('Tab');
  for (const [stop, text] of [['TODO given', 'a reseller with a basket'], ['TODO when', 'they book'], ['TODO then', 'a booking exists']]) {
    if (await selected() !== stop) await page.keyboard.press('Tab');
    await expect.poll(selected).toBe(stop);
    await page.keyboard.type(text);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Control+S');
  await expect.poll(() => fs.existsSync(onDisk)).toBe(true);
  const rec = yaml.load(fs.readFileSync(onDisk, 'utf8'));
  expect([rec.id, rec.requirement, rec.element]).toEqual(['QT-1-ac-01', 'QT-1', 'Bookings/Bookings API']);
  // Back in the wizard the element counts it.
  await page.evaluate(() => wizardOpen('W-ac', 'behaviour'));
  await expect(node()).toHaveAttribute('data-wz-count', '1');
  await expect(node()).toHaveAttribute('data-wz-state', 'neutral');
});

test('a failing P run turns the element badge red in wizard step 3', async () => {
  const { reg, dir } = copyRegistry('sample-registry');
  const bin = path.join(dir, 'fake-bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'dotnet'), '#!/bin/sh\necho 8.0.0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'p'), '#!/bin/sh\n[ "$1" = "--version" ] && { echo 3.1.0; exit 0; }\necho "p $*"\nexit 1\n', { mode: 0o755 });
  fs.mkdirSync(path.join(reg, 'acceptance'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'acceptance/AC-P-1.yaml'), 'id: AC-P-1\nrequirement: DEMO-1234\nelement: "Bookings DB"\nverified_by: [p]\np: {test: tcOptimistic, events: [eCommitted]}\ncases:\n  - {state: ready, given: two writers, when: both write, then: no update is lost}\n');
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-p.yaml'), 'id: W-p\ntitle: No lost updates\nkind: feature\nrequirement: DEMO-1234\nelements: ["Bookings DB"]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  try { session = await launch(reg); } finally { process.env.PATH = oldPath; }
  const { page } = session;
  await wizardAt(page, 'W-p', 'Behaviour');
  const node = () => behaviourNode(page, 'Bookings DB');
  await expect(node()).toHaveAttribute('data-wz-count', '1');
  await expect(node()).toHaveAttribute('data-wz-state', 'neutral');   // no run yet: neutral
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Run P test' }).first().click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.criterion === 'AC-P-1').map(e => e.outcome)).toEqual(['fail']);
  await page.evaluate(() => wizardOpen('W-p', 'behaviour'));
  await expect(node()).toHaveAttribute('data-wz-state', 'fail');
  await expect(node()).toHaveClass(/failing/);
});
