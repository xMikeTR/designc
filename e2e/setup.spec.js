// setup: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { dataRegistry, shot } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('the import folder and the chosen agent are remembered for a registry across restarts', async () => {
  test.setTimeout(120000);
  const { reg } = copyRegistry('fixtures/scenario-registry');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'scenarios' } } } }, null, 2));
  session = await launch(reg);
  let { app, page } = session;
  const userData = session.userData;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(reg, 'import'));
  await page.locator('[data-a="importreq"]').click();
  await page.locator('.askcard').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await session.app.close();

  // Next session: no folder dialog, no agent pick. The one-click action reads the page with the agent chosen last time.
  session = await launch(reg, { userData });
  ({ app, page } = session);
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => { throw new Error('the folder dialog must not open'); }; });
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody .item:has([data-draftts="ORD-1"]) [data-draftts]').click();
  await expect(page.locator('#agAgent')).toHaveValue('mock');
  await expect(page.locator('#agent')).toContainText('source_not_in_page');
  await expect(page.locator('#agent .agcard')).toContainText('1 open question');
  await expect(page.getByText('Choose the folder the pages came from first')).toHaveCount(0);

  // A remembered folder that is gone is dropped, and the action asks for it again.
  await session.app.close();
  fs.renameSync(path.join(reg, 'import'), path.join(reg, 'import-moved'));
  session = await launch(reg, { userData });
  ({ page } = session);
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody .item:has([data-draftts="ORD-1"]) [data-draftts]').click();
  await expect(page.getByText('Choose the folder the pages came from first')).toBeVisible();
});

test('Set up creates the recommended folders, keeps pages/ out of git, and imports from pages/ with no dialog', async () => {
  const { reg } = copyRegistry('fixtures/scenario-registry');
  session = await launch(reg);
  const { app, page } = session;
  await page.evaluate(() => openSetup());
  const box = page.getByRole('checkbox', { name: /Create the recommended folders/ });
  await expect(box).toBeChecked();
  await page.locator('[data-su-save]').click();
  await expect.poll(() => ['work/.gitkeep', 'landings/.gitkeep', 'pages/README.txt'].every(f => fs.existsSync(path.join(reg, f)))).toBe(true);
  expect(fs.readFileSync(path.join(reg, '.gitignore'), 'utf8')).toMatch(/^\/pages\/$/m);
  // A page dropped into pages/ (as the fetch scripts would) is imported with no folder dialog.
  fs.writeFileSync(path.join(reg, 'pages/ORD-9.md'), '---\nid: ORD-9\ntitle: Export orders\nversion: 1\n---\n# Export orders\n\nA clerk can export the list.\n');
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => { throw new Error('the folder dialog must not open'); }; });
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('[data-a="importreq"]').click();
  const review = page.locator('.askcard');
  await expect(review).toContainText(`From ${path.join(reg, 'pages')}`);
  await review.getByRole('button', { name: 'Import 1 new' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'requirements/ORD-9.yaml'))).toBe(true);
});

// designc.json ux.minTextSize, from Set up: Smallest text allowed (px).
test('Set up: Smallest text allowed saves ux.minTextSize, keeps other keys, refuses nonsense, and blank removes it', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), ux: { other: 1 }, tags: ['keep'] }, null, 2));
  session = await launch(reg);
  const { page } = session;
  const field = page.getByLabel('Smallest text allowed (px)');
  await page.evaluate(() => openSetup());
  await expect(field).toHaveValue('');
  await field.fill('0');
  await page.locator('[data-su-save]').click();
  await expect(page.locator('#special .su-row.bad')).toContainText('a number from 1 to 100');
  expect(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).ux).toEqual({ other: 1 });
  await field.fill('14');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => JSON.parse(fs.readFileSync(cfgFile, 'utf8')).ux).toEqual({ other: 1, minTextSize: 14 });
  expect(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).tags).toEqual(['keep']);
  await page.evaluate(() => openSetup());
  await expect(field).toHaveValue('14');
  await field.fill('');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => JSON.parse(fs.readFileSync(cfgFile, 'utf8')).ux).toEqual({ other: 1 });
});

test('Set up: a UI pack registry has Smallest text allowed too', async () => {
  const { reg } = copyRegistry('fixtures/ui-pack-registry');
  session = await launch(reg, { ready: page => page.locator('#shell.kind-ui') });
  const { page } = session;
  await page.waitForTimeout(1500); // the registry finishes loading before Set up opens
  await page.evaluate(() => openSetup());
  await page.getByLabel('Smallest text allowed (px)').fill('10');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8'))).toEqual({ kind: 'ui', ux: { minTextSize: 10 } });
});

// U2: designc.json ui.required, switched on and off from Set up this folder.
test('Require a screen spec: the switch removes "Not for this one", blocks the UI item with a clear reason, and off puts it back', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const model = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"ASP.NET Core" {', '"ASP.NET Core" "UI" {'));
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-ui.yaml'), 'id: W-ui\ntitle: Bookings screen\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  const cfgFile = path.join(reg, 'designc.json');
  const flow = () => page.locator('#sbBody .reqflow:has([data-req="QT-1"])');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(flow().locator('[data-flow="noscreen"]')).toHaveText('Not for this one');
  // Switch it on.
  await page.evaluate(() => openSetup());
  await page.getByRole('checkbox', { name: 'Require a screen spec for every UI element' }).check();
  await page.locator('[data-su-save]').click();
  await expect.poll(() => JSON.parse(fs.readFileSync(cfgFile, 'utf8')).ui).toEqual({ required: true });
  expect(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).model).toBe('model/workspace.dsl');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(flow().locator('[data-flow="noscreen"]')).toHaveCount(0);
  // The item that changes the UI element cannot be frozen, and says why.
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const wi = page.locator('[data-workitem="W-ui"]');
  await expect(wi.getByRole('button', { name: 'Freeze item' })).toBeDisabled();
  await expect(wi).toContainText('requires a screen spec for every UI element: Bookings API has none');
  expect(fs.existsSync(path.join(reg, 'handovers'))).toBe(false);
  // Switch it off: the key goes, and everything is as before.
  await page.evaluate(() => openSetup());
  await page.getByRole('checkbox', { name: 'Require a screen spec for every UI element' }).uncheck();
  await page.locator('[data-su-save]').click();
  await expect.poll(() => 'ui' in JSON.parse(fs.readFileSync(cfgFile, 'utf8'))).toBe(false);
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(flow().locator('[data-flow="noscreen"]')).toHaveText('Not for this one');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(wi).not.toContainText('requires a screen spec');
});

test('Require a screen spec: an item handed over before is not blocked on screen, freezing it unchanged says already frozen, and freezing it changed is refused naming the element', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const model = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"ASP.NET Core" {', '"ASP.NET Core" "UI" {'));
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-ui.yaml'), 'id: W-ui\ntitle: Bookings screen\nrequirement: QT-1\nelements: [Bookings API]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  fs.writeFileSync(path.join(reg, 'acceptance/AC-ui.yaml'), 'id: AC-ui\nrequirement: QT-1\nelement: Bookings API\nverified_by: [ui]\nstates: [ready, loading, empty, error]\ncases:\n'+['ready', 'loading', 'empty', 'error'].map(st => `  - { state: ${st}, given: g, then: t }`).join('\n') + '\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const wi = page.locator('[data-workitem="W-ui"]');
  await wi.getByRole('button', { name: 'Freeze item' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'handovers')) && fs.readdirSync(path.join(reg, 'handovers')).length).toBe(1);
  await page.evaluate(() => openSetup());
  await page.getByRole('checkbox', { name: 'Require a screen spec for every UI element' }).check();
  await page.locator('[data-su-save]').click();
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).ui).toEqual({ required: true });
  await page.evaluate(() => openSpecial('special:work'));
  await expect(wi).not.toContainText('requires a screen spec');
  await wi.getByRole('button', { name: 'Freeze again' }).click();
  await expect(page.locator('#toasts')).toContainText('already frozen');
  expect(fs.readdirSync(path.join(reg, 'handovers')).length).toBe(1);
  // The design changes: the new handover is judged, and refused with the element and the next step.
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"Prices a booking"', '"Prices a booking, with VAT"'));
  await page.waitForTimeout(1500);
  await wi.getByRole('button', { name: 'Freeze again' }).click();
  await expect(page.locator('#toasts')).toContainText('Cannot freeze W-ui');
  await expect(page.locator('#toasts')).toContainText('Bookings API');
  expect(fs.readdirSync(path.join(reg, 'handovers')).length).toBe(1);
});

// Set up, UI pack: the registries key for a pack folder, chosen with a dialog instead of edited by hand.
test('Set up: choosing a UI pack folder lists it under registries, the Design sidebar offers Pin without reopening, and Pin works @critical', async () => {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), path.join(dir, 'my-ui-pack'), { recursive: true });
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ model: 'model/workspace.dsl', tags: ['keep'], registries: { dom: '../elsewhere' } }, null, 2));
  const packBefore = fs.readdirSync(path.join(dir, 'my-ui-pack/ui/components')).sort();
  session = await launch(reg);
  const { app, page } = session;
  const cfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const sidebar = page.locator('#sbBody');
  // With no pack listed, Pin says where to set one up (not "edit designc.json").
  await sidebar.locator('.clause').getByRole('button', { name: 'Pin' }).first().click();
  await expect(page.locator('#toasts, .toast').first()).toContainText('Set up this folder, UI pack');
  await page.evaluate(() => openSetup());
  const folder = page.getByLabel('UI pack 1 folder'), name = page.getByLabel('UI pack 1 name');
  await expect(name).toHaveValue('ui-pack');
  // A folder that is not a pack, and the inner ui folder, are refused with a plain message; nothing is saved.
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(reg, 'model'));
  await page.locator('[data-su-uipick]').click();
  await expect(page.locator('#special .su-row.bad')).toContainText('not a UI pack');
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(dir, 'my-ui-pack/ui'));
  await page.locator('[data-su-uipick]').click();
  await expect(page.locator('#special .su-row.bad')).toContainText('Choose its parent folder');
  await page.locator('[data-su-save]').click();
  await expect(page.locator('#special .su-row.bad')).toContainText('Choose its parent folder');
  expect(cfg().registries).toEqual({ dom: '../elsewhere' });
  // The right folder is written relative to the project, beside the other registry and the other keys.
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(dir, 'my-ui-pack'));
  await page.locator('[data-su-uipick]').click();
  await expect(folder).toHaveValue('../my-ui-pack');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => cfg().registries).toEqual({ dom: '../elsewhere', 'ui-pack': '../my-ui-pack' });
  await expect(page.getByText('Saved designc.json')).toBeVisible(); // the app reloads its config after the file write; Pin reads that config
  expect(cfg().tags).toEqual(['keep']);
  // Without reopening the folder the Design sidebar's UI section offers Pin, and Pin copies the pack and records it.
  const pin = sidebar.locator('.clause').getByRole('button', { name: 'Pin' }).first();
  await expect(pin).toBeVisible();
  await pin.click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/pack/components/Button.json'))).toBe(true);
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').map(e => e.registry)).toEqual(['ui-pack']);
  expect(fs.readdirSync(path.join(dir, 'my-ui-pack/ui/components')).sort()).toEqual(packBefore);
  // Reopening shows the listed pack with its key; clearing the folder removes only that key.
  await page.evaluate(() => openSetup());
  await expect(name).toHaveValue('ui-pack');
  await expect(folder).toHaveValue('../my-ui-pack');
  await folder.fill('');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => cfg().registries).toEqual({ dom: '../elsewhere' });
  expect(cfg().tags).toEqual(['keep']);
});

test('Set up: the UI pack section is not offered for a UI pack registry', async () => {
  const pack = copyRegistry('fixtures/ui-pack-registry');
  session = await launch(pack.reg, { ready: page => page.locator('#shell.kind-ui') });
  await session.page.waitForTimeout(1500);
  await session.page.evaluate(() => openSetup());
  await expect(session.page.locator('#suSec-references')).toHaveCount(0);
  await expect(session.page.locator('#suSec-uipack')).toHaveCount(0);
});

test('no UI pack listed: the screen-spec step offers to attach an existing pack folder in Set up', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const model = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"ASP.NET Core" {', '"ASP.NET Core" "UI" {'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody .reqflow:has([data-req="QT-1"]) [data-flow="uipack"]').click();
  await page.locator('.askcard').getByRole('button', { name: 'Attach an existing pack folder' }).click();
  await expect(page.locator('#suSec-uipack')).toBeVisible();
});

test('Set up: a listed UI pack with a wrong folder is a row with the reason, and fixing it changes the same key', async () => {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), path.join(dir, 'my-ui-pack'), { recursive: true });
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ model: 'model/workspace.dsl', registries: { 'ui-pack': '../not-there', dom: '../elsewhere' } }, null, 2));
  session = await launch(reg);
  const { app, page } = session;
  const cfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.evaluate(() => openSetup());
  await expect(page.getByLabel('UI pack 1 name')).toHaveValue('ui-pack');
  await expect(page.getByLabel('UI pack 1 folder')).toHaveValue('../not-there');
  await expect(page.locator('#suSec-uipack .su-row.bad')).toContainText('does not exist');
  await expect(page.locator('#suSec-uipack .su-row')).toHaveCount(1);
  // The folder may just not be on this machine: other settings still save, and the listed path stays.
  await page.locator('[data-su="ux.minTextSize"]').fill('10');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => cfg().ux).toEqual({ minTextSize: 10 });
  expect(cfg().registries).toEqual({ 'ui-pack': '../not-there', dom: '../elsewhere' });
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(dir, 'my-ui-pack'));
  await page.locator('[data-su-uipick]').click();
  await expect(page.getByLabel('UI pack 1 folder')).toHaveValue('../my-ui-pack');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => cfg().registries).toEqual({ 'ui-pack': '../my-ui-pack', dom: '../elsewhere' });
  const pin = page.locator('#sbBody .clause').getByRole('button', { name: 'Pin' }).first();
  await expect(pin).toBeVisible();
  await pin.click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/pack/components/Button.json'))).toBe(true);
});

test('Set up adds a data source row with a reader and folders, and keeps a legacy row as it was', async () => {
  const { reg } = copyRegistry('sample-registry');
  const cfgFile = path.join(reg, 'designc.json'), cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, references: { old: { kind: 'legacy', path: '../old-app', label: 'Old app' } } }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.evaluate(() => openSetup());
  await expect(page.getByLabel('Reference 1 type', { exact: true })).toHaveValue('legacy');
  await expect(page.getByLabel('Reference 1 reader', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a data source' }).click();
  await page.getByLabel('Reference 2 name', { exact: true }).fill('warehouse');
  await page.getByLabel('Reference 2 folder', { exact: true }).fill('../data-platform');
  await page.getByLabel('Reference 2 reader', { exact: true }).selectOption('dbt-files');
  await page.getByLabel('Reference 2 folders to read', { exact: true }).fill('analytics/dbt, db');
  await shot(page, 'setup-references');
  await page.locator('[data-su-save]').click();
  await expect.poll(() => JSON.parse(fs.readFileSync(cfgFile, 'utf8')).references).toEqual({
    old: { kind: 'legacy', path: '../old-app', label: 'Old app' },
    warehouse: { kind: 'data', path: '../data-platform', data: { adapter: 'dbt-files', roots: ['analytics/dbt', 'db'] } },
  });
  // The type is a choice: a row can change kind, and a legacy row never keeps a data setting.
  await page.evaluate(() => openSetup());
  await page.getByLabel('Reference 2 type', { exact: true }).selectOption('legacy');
  await expect(page.getByLabel('Reference 2 reader', { exact: true })).toHaveCount(0);
});

test('a data source adds read-only tables to the Data tab; a legacy reference with tables adds none', async () => {
  test.setTimeout(180000);
  const { dir, reg } = dataRegistry(['fixtures/sql-shop']);
  try {
    fs.cpSync(path.join(APP, 'fixtures/dbt-shop'), path.join(dir, 'data-platform'), { recursive: true });
    // A legacy reference whose map holds tables of its own: it must never reach the Data tab.
    fs.mkdirSync(path.join(reg, 'asbuilt'), { recursive: true });
    fs.writeFileSync(path.join(reg, 'asbuilt/facts-old.json'), JSON.stringify({ schema: 'designc.reference.map/1', reference: 'old', readOnly: true, repo: 'old', elements: [], data: { nodes: [{ id: 'data:dbo.old_only_table', kind: 'table', schema: 'dbo', name: 'old_only_table', columns: [], evidence: { file: 'x.sql', line: 1 } }], edges: [], links: [], unresolved: [] } }));
    const cfgFile = path.join(reg, 'designc.json'), cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, references: { old: { kind: 'legacy', path: '../old' }, warehouse: { kind: 'data', path: '../data-platform' } } }));
    session = await launch(reg);
    const { page } = session;
    await page.getByRole('button', { name: 'Code map', exact: true }).click();
    // No codebase map yet: the data source alone gives the Data tab.
    const row = page.locator('#sbBody [data-ref-row="warehouse"]');
    await expect(row).toContainText('data source, not extracted');
    await row.getByRole('button', { name: 'Extract warehouse code map' }).click();
    await expect(page.getByText(/^Read \d+ data nodes and \d+ dependencies from data source warehouse/)).toBeVisible({ timeout: 60000 });
    const doc = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts-warehouse.json'), 'utf8'));
    expect(doc.kind).toBe('data');
    expect(doc.data.nodes.some(n => n.name === 'stg_orders')).toBe(true);
    expect(doc.elements).toBeUndefined();
    expect(fs.existsSync(path.join(reg, 'asbuilt/facts.json'))).toBe(false);
    await page.locator('[data-level="data"]').click();
    const node = id => page.locator(`#cmcanvas .node[data-cm="${id}"]`);
    await expect(node('ref:warehouse:data:shop_analytics.stg_orders')).toBeVisible();
    await expect(page.locator('#cmcanvas')).not.toContainText('old_only_table');
    await expect(page.locator('#cmcanvas')).toContainText('warehouse (read-only)');
    // The side panel says read-only, names the source, opens its file, and offers no change.
    await node('ref:warehouse:data:shop_analytics.stg_orders').click();
    await expect(page.locator('#cmside [data-data-readonly]')).toContainText('data source warehouse');
    await expect(page.locator('#cmside [data-chg="touch"]')).toHaveCount(0);
    await expect(page.locator('#cmside [data-code][data-ref="warehouse"]').first()).toBeVisible();
    await shot(page, 'data-tab-read-only');
    // Extract the codebase too: its own tables sit beside the source's, and facts.json holds none of the source's.
    await page.locator('[data-a="extract"]').first().click();
    await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible({ timeout: 60000 });
    await page.locator('[data-level="data"]').click();
    await expect(page.locator('#cmcanvas .node[data-cm^="data:"]').first()).toBeVisible();
    await expect(node('ref:warehouse:data:shop_analytics.stg_orders')).toBeVisible();
    const facts = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts.json'), 'utf8'));
    expect(JSON.stringify(facts.data)).not.toContain('stg_orders');
    expect(JSON.stringify(facts.data)).not.toContain('"ref":');
  } finally { await session.app.close().catch(() => {}); session = null; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Set up: Code scanners shows which scanners are installed, with an install command, and turns the scan off', async () => {
  test.setTimeout(120000);
  const { reg } = copyRegistry('fixtures/scenario-registry');
  const bin = fs.mkdtempSync(path.join(require('os').tmpdir(), 'designc-e2e-scanners-'));
  const gl = path.join(bin, 'gitleaks-fake'); fs.writeFileSync(gl, '#!/bin/sh\necho "8.18.2"\n', { mode: 0o755 });
  session = await launch(reg, { env: { DESIGNC_GITLEAKS: gl, DESIGNC_OSV_SCANNER: path.join(bin, 'no-osv') } });
  const { page } = session;
  await page.evaluate(() => openSetup());
  const sec = page.locator('#suSec-scanners');
  await expect(sec).toContainText('Not checked yet');
  await expect(sec.locator('[data-su-scanon]')).toBeChecked();
  await sec.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(sec.locator('[data-su-scanner=gitleaks]')).toContainText('installed 8.18.2');
  await expect(sec.locator('[data-su-scanner=gitleaks] [data-ci-copy]')).toHaveCount(0);
  await expect(sec.locator('[data-su-scanner=osv]')).toContainText('not installed');
  await expect(sec.locator('[data-su-scanner=osv] code')).not.toBeEmpty();
  await expect(sec.locator('[data-su-scanner=osv] [data-ci-copy]')).toHaveCount(1);
  await expect(sec.getByRole('button', { name: 'Check again' })).toBeVisible();
  await sec.locator('[data-su-scanon]').uncheck();
  await page.locator('[data-su-save]').click();
  await expect.poll(() => (JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).audit || {}).onExtract).toBe(false);
});

// Keys can live in the OS keychain. Without a system keyring (the usual case under xvfb) designc refuses to store one and says so;
// with one, the Save box is offered. Either way the page never shows a value, and designc.json holds only the variable name.
test('Set up offers to save a key in the system keychain, or says plainly why it will not', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), llm: { baseUrl: 'https://gateway.example.com/v1', model: 'm', apiKeyEnv: 'DESIGNC_LLM_API_KEY' } }, null, 2));
  session = await launch(reg);
  const { app, page } = session;
  await page.evaluate(() => openSetup());
  const box = page.locator('#suEnv-llm');
  await expect(box).toContainText('DESIGNC_LLM_API_KEY');
  const real = await app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())));
  if (real) { await expect(box.getByText('Save key on this computer')).toBeVisible(); return; }   // do not write into a real keyring from a test
  await expect(box).toContainText('No system keyring is running, so designc will not store the key in plain text. Set the variable in your environment instead.');
  await expect(box.getByText('Save key on this computer')).toHaveCount(0);
  // Main refuses too, and the answer carries no value.
  const r = await page.evaluate(() => host.secretsSet('DESIGNC_LLM_API_KEY', 'sk-never-stored-123'));
  expect(r.error).toBe('no_keyring');
  expect(JSON.stringify(r)).not.toContain('sk-never-stored-123');
  expect(fs.readFileSync(cfgFile, 'utf8')).not.toContain('sk-never-stored-123');
  expect((await page.evaluate(() => host.secretsStatus())).names.DESIGNC_LLM_API_KEY).toEqual({ set: false, from: null });
});
