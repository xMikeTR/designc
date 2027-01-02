// code map: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { lspMarkers, openCanvas, pickNode, dataRegistry } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can extract the code map @critical', async () => {
  const { reg } = copyRegistry('sample-registry', { codebase: true });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables/)).toBeVisible();
  const dsl = fs.readFileSync(path.join(reg, 'asbuilt/workspace.dsl'), 'utf8');
  expect(dsl).toMatch(/container "Fares\.Api"/);
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'extraction')).toHaveLength(1);
  // The map is drawn: an SVG box labelled with the extracted container.
  await expect(page.locator('#special svg text', { hasText: 'Fares.Api' }).first()).toBeVisible();
});

test('user can suggest code areas from the code map and approve them @critical', async () => {
  const { reg } = copyRegistry('sample-registry', { codebase: true });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables/)).toBeVisible();
  const before = fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8');
  expect(before).not.toContain('d.code');
  // The Design sidebar offers it now there is a code map; the card lists areas, nothing is written until Approve.
  await page.getByRole('button', { name: 'Design' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Suggest code areas' }).first().click();
  const card = page.locator('.askcard');
  await expect(card).toContainText('Suggested code areas, from the code map');
  await expect(card.locator('[data-tick]').first()).toBeChecked();
  expect(fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8')).toBe(before);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8')).toMatch(/"d\.code" "[^"]+\*\*"/);
  expect(fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8')).toMatch(/"d\.risk" "medium"/);
  // Code areas on the code map: every matched area now holds files, so none is empty.
  await page.getByRole('button', { name: 'Code map', exact: true }).click();
  const areas = page.locator('#sbBody').getByText(/^Code areas cover \d+ of the/);
  await expect(areas).toBeVisible();
  await expect(page.locator('#sbBody').getByText('matches no file in the codebase')).toHaveCount(0);
});

test('user can give a new element a code folder from the suggest dialog @critical', async () => {
  // A new feature: the code map has no match for it, so only the New code section can give it d.code.
  const { reg } = copyRegistry('sample-registry', { codebase: true });
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('      surcharge = container', '      loyalty = container "Loyalty Rewards" "" "F#"\n      surcharge = container'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables/)).toBeVisible();
  await page.getByRole('button', { name: 'Design' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Suggest code areas' }).first().click();
  const card = page.locator('.askcard');
  await expect(card).toContainText('New code (no code yet)');
  const row = card.locator('label.arearow', { hasText: 'Loyalty Rewards' });
  await expect(row.locator('[data-newpat]')).toHaveValue(/^[\w./-]*loyalty-rewards\/\*\*$/);
  const before = fs.readFileSync(dsl, 'utf8');
  await row.locator('[data-newtick]').check();
  await row.locator('[data-newpat]').fill('services/loyalty/**');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.readFileSync(dsl, 'utf8')).toMatch(/"d\.code" "services\/loyalty\/\*\*"/);
  expect(before).not.toContain('services/loyalty');
});

test('user can extract one code map from an API repo and a UI repo @critical', async () => {
  // Two separate repos (each its own git tree in real life) named under repos in designc.json; no `codebase` at all.
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await expect(page.locator('#sbBody').locator('[data-repo-row]')).toHaveText([/^Api/, /^Ui/]);
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const facts = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts.json'), 'utf8'));
  expect(facts.repos).toEqual(['Api', 'Ui']);
  // The UI's calls link to the API repo's routes: one edge across the two repos.
  expect(facts.edges.some(e => e.from === 'ui' && e.to === 'Shop.Api' && e.kind === 'sync')).toBe(true);
  expect(facts.edges.find(e => e.from === 'ui' && e.to === 'Shop.Api').evidence.every(v => v.file.startsWith('Ui/'))).toBe(true);
  await expect(page.locator('#special svg text', { hasText: 'Shop.Api' }).first()).toBeVisible();
  // Files open read-only through the repo prefix, from the right repo; a path that leaves its repo is refused.
  const api = await page.evaluate(() => host.readCode(undefined, 'Api/src/Shop.Api/Program.cs'));
  expect(api).toMatch(/WebApplication|builder/);
  const ui = await page.evaluate(() => host.readCode(undefined, 'Ui/package.json'));
  expect(JSON.parse(ui).name).toBe('ui');
  const escape = await page.evaluate(() => host.readCode(undefined, 'Api/../ui/package.json').then(() => 'read', e => String(e.message)));
  expect(escape).toMatch(/outside the codebase/);
  const hits = await page.evaluate(() => host.searchCode(undefined, 'VITE_API', 20));
  expect(hits.length).toBeGreaterThan(0);
  expect(hits.every(h => /^(Api|Ui)\//.test(h.file))).toBe(true);
});

test('user can add a second repo from the code map @critical', async () => {
  const { dir, reg } = copyRegistry('sample-registry', { codebase: true });
  const ui = path.join(dir, 'ui'); fs.mkdirSync(ui);
  session = await launch(reg);
  const { app, page } = session;
  // The folder picker is a native dialog: answer it with the folder, as a person would.
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, ui);
  await page.getByRole('button', { name: 'Code map' }).click();
  const side = page.locator('#sbBody');
  await side.getByRole('button', { name: 'Add a second repo' }).click();
  // Name the new repo, then the existing codebase, which becomes a repo too.
  await page.locator('.askcard input').fill('Ui');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await page.locator('.askcard input').fill('Api');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(side.locator('[data-repo-row]')).toHaveCount(2);
  const cfg = () => JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8'));
  expect(cfg().repos).toEqual({ Api: '../designc-sample-codebase', Ui: '../ui' });
  expect(cfg().codebase).toBeUndefined();
  // Remove drops one repo from designc.json and the list.
  await side.getByRole('button', { name: 'Remove repo Ui' }).click();
  await expect(side.locator('[data-repo-row]')).toHaveCount(1);
  expect(cfg().repos).toEqual({ Api: '../designc-sample-codebase' });
});

test('user can find screens in a second repo and see them on the UI tab @critical', async () => {
  // The front end is its own repo (React, made-up); designc.json names no screens, so the UI tab used to be grey.
  const { reg } = copyRegistry('fixtures/screens/registry', { siblings: ['fixtures/fullstack/api', 'fixtures/screens/web'] });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const special = page.locator('#special');
  const tab = special.getByRole('button', { name: 'UI', exact: true });
  await expect(tab).toBeEnabled();
  await expect(tab).toHaveAttribute('title', /Click to find screens/);
  await tab.click();
  // The proposal is a diff of designc.json in the agent panel; nothing is written until it is approved.
  const card = page.locator('#agent .agcard').filter({ hasText: 'Add 2 screens to designc.json' });
  await expect(card).toContainText('Web: Orders, Settings');
  const cfg = () => JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8'));
  expect(cfg().ui).toBeUndefined();
  await card.getByRole('button', { name: 'Approve' }).click();
  const table = special.getByRole('table', { name: 'Controls on Orders' });
  await expect(table).toBeVisible();
  expect(cfg().ui.screens).toEqual({ Web: { Orders: ['src/pages/Orders/**'], Settings: ['src/views/Settings/**'] } });
  await expect(table.getByRole('row').filter({ hasText: 'Search orders' }).first()).toContainText('searchbox');
  const facts = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts.json'), 'utf8'));
  expect(facts.ui.screens.map(x => x.name)).toEqual(['Orders', 'Settings']);
  expect(facts.ui.controls.every(c => c.file.startsWith('Web/src/'))).toBe(true);
});

test('user can add a detected screen from + Add screen', async () => {
  const { reg } = copyRegistry('fixtures/screens/registry', { siblings: ['fixtures/fullstack/api', 'fixtures/screens/web'] });
  session = await launch(reg);
  const { page } = session;
  const cfgPath = path.join(reg, 'designc.json'), before = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const special = page.locator('#special');
  await special.getByRole('button', { name: '+ Add screen' }).click();
  const ask = page.locator('.askcard').filter({ hasText: 'Which screens should designc.json list' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('Orders');
  await expect(ask).toContainText('Settings');
  await ask.getByRole('checkbox').first().check();
  await ask.getByRole('button', { name: 'Add selected' }).click();
  const card = page.locator('#agent .agcard').filter({ hasText: 'Add 1 screen to designc.json' });
  await expect(card).toBeVisible();
  expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8'))).toEqual(before);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(special.getByRole('table', { name: 'Controls on Orders' })).toBeVisible();
  expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8'))).toEqual({ ...before, ui: { screens: { Web: { Orders: ['src/pages/Orders/**'] } } } });
});

test('user can add a screen by name and folder from + Add screen', async () => {
  const { reg } = copyRegistry('fixtures/screens/registry', { siblings: ['fixtures/fullstack/api', 'fixtures/screens/web'] });
  session = await launch(reg);
  const { page } = session;
  const cfgPath = path.join(reg, 'designc.json'), before = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const special = page.locator('#special');
  await special.getByRole('button', { name: '+ Add screen' }).click();
  const ask = page.locator('.askcard').filter({ hasText: 'Which screens should designc.json list' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Another screen…' }).click();
  const form = page.locator('.askcard').filter({ hasText: 'What you call this screen' });
  await expect(form).toBeVisible();
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(form.getByRole('alert')).toContainText('Give the screen a name');
  await form.getByLabel('Screen name').fill('Bordereaux');
  await form.getByLabel('Repo').selectOption('Web');
  await expect(form.getByLabel('Folder')).toHaveValue('src/pages/Bordereaux/**');
  await form.getByRole('button', { name: 'Continue' }).click();
  const card = page.locator('#agent .agcard').filter({ hasText: 'Add 1 screen to designc.json' });
  await expect(card).toBeVisible();
  expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8'))).toEqual(before);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => JSON.parse(fs.readFileSync(cfgPath, 'utf8')).ui).toEqual({ screens: { Web: { Bordereaux: ['src/pages/Bordereaux/**'] } } });
});

test('user can see the UI graph of a screen @critical', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry', { codebase: 'fixtures/ui-app', siblings: ['fixtures/ui-legacy'] });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const facts = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts.json'), 'utf8'));
  expect(facts.ui.screens.map(s => s.name)).toEqual(['tags']);
  // The UI level lists the screen's controls by component: role, name, the element and when it is on screen.
  const special = page.locator('#special');
  await special.getByRole('button', { name: 'UI', exact: true }).click();
  const table = special.getByRole('table', { name: 'Controls on tags' });
  await expect(table).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: 'Search tags' }).first()).toContainText('searchbox');
  // A control inside a followed component, named at the usage, and one from a library whose role is not in source.
  await expect(table.getByRole('row').filter({ hasText: 'via Field' }).first()).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: 'ui-lib' }).first()).toBeVisible();
  // Conditions are source text, never evaluated.
  await expect(table.getByRole('row').filter({ hasText: 'New tag' })).toContainText('canEdit');
  // A registered field carries the rules of the one schema naming it, then its register rules.
  await expect(table.getByRole('row').filter({ hasText: 'TagForm.tsx:17' })).toContainText('min 1, max 40, required');
  // A references repo is read only when the person extracts it; a tag in ui.roles takes its role from there.
  await special.getByRole('combobox', { name: 'Repo' }).selectOption('legacy');
  await special.getByRole('button', { name: 'Extract legacy' }).click();
  await expect(page.getByText(/^Read 1 screen and 2 controls from legacy/)).toBeVisible();
  expect(fs.existsSync(path.join(reg, 'asbuilt/ui-legacy.json'))).toBe(true);
  await expect(table.getByRole('row').filter({ hasText: 'Add tag' })).toContainText('mapped');
  // The Parity view joins both graphs to the recording: a control the source cannot give a role takes the recorded one by name.
  await page.getByRole('button', { name: 'Parity', exact: true }).click();
  await page.locator('#sbBody').getByText('tags-search', { exact: true }).click();
  await expect(special.getByRole('heading', { name: 'From code' })).toBeVisible();
  await expect(special.getByRole('row').filter({ hasText: 'Reset' })).toContainText('role from recording');
  await expect(special.getByRole('row').filter({ hasText: 'Add tag' })).toContainText('recorded');
});

test('user can extract the code map of a legacy reference for agents', async () => {
  // The sample .NET codebase stands in for the legacy repo; the registry's own codebase is never read.
  const { reg } = copyRegistry('sample-registry', { codebase: true });
  const cfgPath = path.join(reg, 'designc.json'), cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, references: { legacy: { kind: 'legacy', path: '../designc-sample-codebase' } } }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  const row = page.locator('#sbBody [data-ref-row="legacy"]');
  await expect(row).toContainText('not extracted');
  await row.getByRole('button', { name: 'Extract legacy code map' }).click();
  await expect(page.getByText(/^Mapped legacy: /)).toBeVisible();
  await expect(row).toContainText('extracted');
  const doc = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts-legacy.json'), 'utf8'));
  expect(doc.schema).toBe('designc.reference.map/1');
  expect(doc.reference).toBe('legacy');
  expect(doc.elements.map(e => e.name)).toContain('Fares.Api');
  // The reference never becomes the codebase's map: nothing else under asbuilt/ was written.
  expect(fs.existsSync(path.join(reg, 'asbuilt/facts.json'))).toBe(false);
});

test('Edit details on the canvas jumps to the element in the DSL and Tab walks its fields', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  const W = 'model/workspace.dsl', read = () => fs.readFileSync(path.join(reg, W), 'utf8');
  await expect.poll(() => lspMarkers(page, 'designc-lsp', W), { timeout: 20000 }).not.toHaveLength(0);   // the language server is up
  await openCanvas(page);
  await pickNode(page, 'Escalation Worker');
  await page.keyboard.press('Enter');   // Enter on a selected element is Edit details; F2 and double-click rename
  await expect(page.locator('#tabs .tab.active')).toContainText('workspace.dsl', { timeout: 15000 });
  const selected = () => page.evaluate(() => editor.getModel().getValueInRange(editor.getSelection()));
  await expect.poll(selected).toBe('Escalation Worker');
  await page.keyboard.press('Tab');                       // description (empty)
  await page.keyboard.type('Retries failed bookings');
  await page.keyboard.press('Tab');                       // technology, with its current value selected
  await expect.poll(selected).toBe('.NET 8');
  await page.keyboard.type('.NET 9');
  await page.waitForTimeout(1500); await page.keyboard.press('Escape');   // close any technology suggestion so Tab moves on instead of accepting it
  await page.keyboard.press('Tab');                       // tags
  await page.keyboard.type('Wor');
  const widget = page.locator('.suggest-widget.visible');   // common tags and the model's own, as the language server offers them
  await expect(widget.getByText('Worker', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Enter');                     // accept it
  await page.keyboard.press('Control+S');
  await expect.poll(() => /escalations = container "Escalation Worker" "Retries failed bookings" ".NET 9" "Worker"/.test(read())).toBe(true);
  // the usual parse and gate refresh follow: the canvas shows the saved details
  await page.locator('#tabs [data-tab="special:canvas"]').click();
  await pickNode(page, 'Escalation Worker');
  await expect(page.locator('.dcv-inspector [data-field="technology"]')).toHaveValue('.NET 9');
  await expect(page.locator('.dcv-inspector [data-field="description"]')).toHaveValue('Retries failed bookings');
  await expect(page.locator('.dcv-inspector .dcv-tags')).toContainText('Worker');
});

test('Move into on the canvas re-parents an element behind a diff card', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  const W = 'model/workspace.dsl', read = () => fs.readFileSync(path.join(reg, W), 'utf8');
  await openCanvas(page);
  await pickNode(page, 'Escalation Worker');
  await page.locator('.dcv-node', { hasText: 'Escalation Worker' }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Move into/ }).click();
  const ask = page.locator('.askcard');
  await expect(ask).toContainText('Move Escalation Worker into');
  await expect(ask.getByRole('button', { name: 'Fares Platform' })).toHaveCount(0);   // where it already is
  await expect(ask.getByRole('button', { name: 'Fares API' })).toHaveCount(0);        // a container does not go into a container
  await ask.getByRole('button', { name: 'Weather Feed Vendor' }).click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('Move Escalation Worker into Weather Feed Vendor', { timeout: 15000 });
  await expect(card.locator('.dl.add').first()).toBeVisible();
  const onDisk = read();
  await card.getByRole('button', { name: 'Approve' }).click();
  // the model shows the change (the canvas wrote the buffer), and nothing was saved behind the person's back
  await expect(page.locator('#tabs [data-tab="model/workspace.dsl"]')).toHaveClass(/dirty/);
  expect(read()).toBe(onDisk);
  await page.evaluate(() => { const m = monaco.editor.getModels().find(x => x.uri.path === '/model/workspace.dsl'); window.__after = m.getValue(); });
  const after = await page.evaluate(() => window.__after);
  const vendor = after.slice(after.indexOf('catVendor = softwareSystem'), after.indexOf('fares = softwareSystem'));
  expect(vendor).toContain('escalations = container "Escalation Worker"');
  expect(after.slice(after.indexOf('fares = softwareSystem'))).not.toContain('escalations = container');
  await page.keyboard.press('Control+S');
  await expect.poll(() => read().includes('escalations = container')).toBe(true);
  await expect(page.locator('.dcv-inspector')).toContainText('in Weather Feed Vendor');
});

test('user sees data nodes on the code map, touches a staging model in a change, and the marts downstream are affected', async () => {
  test.setTimeout(180000);
  const { dir, reg } = dataRegistry(['fixtures/dbt-shop', 'fixtures/dbt-shop-api']);
  try {
    session = await launch(reg);
    const { page } = session;
    await page.getByRole('button', { name: 'Code map', exact: true }).click();
    await page.locator('[data-a="extract"]').first().click();
    await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
    await page.locator('[data-level="data"]').click();
    const node = id => page.locator(`#cmcanvas .node[data-cm="${id}"]`);
    await expect(node('data:shop_analytics.stg_orders')).toBeVisible();
    await expect(node('data:shop_analytics.orders')).toBeVisible();
    await expect(node('data:shop_analytics.refresh_order_totals')).toBeVisible();

    // A node's detail: columns, where it comes from, with a row that opens the file.
    await node('data:shop_analytics.stg_orders').click();
    await expect(page.locator('#cmside')).toContainText('Columns');
    await expect(page.locator('#cmside [data-data-col]').first()).toBeVisible();
    await expect(page.locator('#cmside [data-code]').first()).toBeVisible();
    // The procedure the API calls shows its caller.
    await node('data:shop_analytics.refresh_order_totals').click();
    await expect(page.locator('#cmside')).toContainText('Called from code');
    await expect(page.locator('#cmside')).toContainText('shop-api');

    // Nothing is affected until a unit touches something.
    await expect(page.locator('[data-chg-affected-row]')).toHaveCount(0);
    await node('data:shop_analytics.stg_orders').click();
    await page.locator('[data-chg-what]').fill('rename status');
    await page.locator('[data-chg="touch"]').click();
    await expect(page.locator('[data-chg-card]')).toContainText('landings/W-a.yaml');
    expect(fs.readFileSync(path.join(reg, 'landings/W-a.yaml'), 'utf8')).toMatch(/node: data:shop_analytics\.stg_orders\n\s+what: rename status/);
    await expect(page.locator('[data-chg-touched]')).toBeVisible();
    // The marts that ref it are affected; a model that does not is not.
    await expect(page.locator('[data-chg-affected-row][data-cmsel="data:shop_analytics.orders"]')).toBeVisible();
    await expect(page.locator('[data-chg-affected-row][data-cmsel="data:shop_analytics.int_orders_by_segment"]')).toBeVisible();
    await expect(page.locator('[data-chg-affected-row][data-cmsel="data:shop_analytics.stg_customers"]')).toHaveCount(0);
  } finally { await session.app.close().catch(() => {}); session = null; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a folder with only a data model is a valid map: extract succeeds and the data level opens', async () => {
  test.setTimeout(180000);
  const { dir, reg } = dataRegistry(['fixtures/dbt-shop']);
  try {
    session = await launch(reg);
    const { page } = session;
    await page.getByRole('button', { name: 'Code map', exact: true }).click();
    await page.locator('[data-a="extract"]').first().click();
    await expect(page.locator('#cmcanvas .node[data-cm="data:shop_analytics.stg_orders"]')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('[data-level="data"]')).toHaveClass(/on/);
  } finally { await session.app.close().catch(() => {}); session = null; fs.rmSync(dir, { recursive: true, force: true }); }
});

// C7c: the manifest adapter is chosen in settings with a file dialog (no typed path), and a touched procedure marks the code that calls it.
test('settings pick dbt-manifest with the file dialog, extract reads that manifest, and the data nodes are on the map', async () => {
  test.setTimeout(180000);
  const { dir, reg } = dataRegistry(['fixtures/dbt-shop']);
  const manifest = path.join(dir, 'codebase', 'dbt-shop', 'warehouse', 'manifests', 'manifest.json');
  try {
    session = await launch(reg);
    const { app, page } = session;
    await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, manifest);
    await page.evaluate(() => openSetup());
    await page.locator('[data-su="data.adapter"]').selectOption('dbt-manifest');
    await page.locator('[data-su-manifest]').click();
    await expect(page.locator('[data-su="data.manifest"]')).toHaveValue('dbt-shop/warehouse/manifests/manifest.json');
    await page.locator('[data-su-save]').click();
    await expect.poll(() => JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).data).toEqual({ adapter: 'dbt-manifest', manifest: 'dbt-shop/warehouse/manifests/manifest.json' });
    await page.getByRole('button', { name: 'Code map', exact: true }).click();
    await page.locator('[data-a="extract"]').first().click();
    await expect(page.locator('#cmcanvas .node[data-cm="data:shop_analytics.stg_orders"]')).toBeVisible({ timeout: 30000 });
    const facts = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts.json'), 'utf8'));
    expect(facts.data.sources[0].adapter).toBe('dbt-manifest');
  } finally { await session.app.close().catch(() => {}); session = null; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('touching a procedure marks the code that calls it as affected on the container level', async () => {
  test.setTimeout(180000);
  const { dir, reg } = dataRegistry(['fixtures/dbt-shop', 'fixtures/dbt-shop-api']);
  try {
    session = await launch(reg);
    const { page } = session;
    await page.getByRole('button', { name: 'Code map', exact: true }).click();
    await page.locator('[data-a="extract"]').first().click();
    await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
    await page.locator('[data-level="data"]').click();
    await page.locator('#cmcanvas .node[data-cm="data:shop_analytics.refresh_order_totals"]').click();
    await page.locator('[data-chg-what]').fill('change the procedure');
    await page.locator('[data-chg="touch"]').click();
    await expect(page.locator('[data-chg-touched]')).toBeVisible();
    await page.locator('[data-level="container"]').click();
    // The picture the container level draws holds the calling container as affected (the faint outline), and nothing is touched there.
    await expect.poll(() => page.evaluate(() => { const p = lyCache && lyCache.pic; return p ? [...p.affected].map(id => (A.asbuiltFull.elements.get(id) || {}).name) : []; })).toContain('shop-api');
  } finally { await session.app.close().catch(() => {}); session = null; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('user sees each element as built, planned or drift, and drift turns planned once a work item owns it @critical', async () => {
  const { reg } = copyRegistry('sample-registry', { codebase: true });
  // Two designed containers the code does not have yet; an open work item owns one of them.
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('      surcharge = container', '      loyalty = container "Loyalty Rewards" "" "F#"\n      audit = container "Audit Log" "" "F#"\n      surcharge = container'));
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-loyalty.yaml'), 'id: W-loyalty\ntitle: "Build loyalty"\nreason: "Loyalty is a new container."\nelements: ["Loyalty Rewards"]\nwrites: []\ndepends_on: []\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables/)).toBeVisible();
  // On the code map: a matched box is built, a box with an undeclared dependency is drift; the side panel gives the reasons.
  await page.locator('#special .node', { hasText: 'Fares.Api' }).first().click();
  await expect(page.locator('#cmside [data-gap-status="built"]')).toBeVisible();
  await page.locator('#special .node', { hasText: 'Escalation.Worker' }).first().click();
  await expect(page.locator('#cmside [data-gap-status="drift"]')).toBeVisible();
  await expect(page.locator('#cmside')).toContainText('not in the design');
  // On the Design sheet, the selected element: planned (owned by the open item) and drift (no owner).
  await page.locator('#tabs').getByText('workspace.dsl').click();
  const block = page.locator('#titleblock');
  await page.locator('#sheetscroll .node', { hasText: 'Loyalty Rewards' }).click();
  await expect(block.locator('[data-gap-status="planned"]')).toContainText('W-loyalty'); // the title block hides on a narrow sheet, so the box says it too
  await expect(page.locator('#sheetscroll .node', { hasText: 'Loyalty Rewards' })).toContainText('planned (W-loyalty)');
  await page.locator('#sheetscroll .node', { hasText: 'Audit Log' }).click();
  await expect(block.locator('[data-gap-status="drift"]')).toHaveCount(1);
  await expect(page.locator('#sheetscroll .node', { hasText: 'Audit Log' })).toContainText('drift');
  // Problems: drift is a warning with an action; the planned element is not listed.
  await page.getByRole('button', { name: /^Problems/ }).click();
  const panel = page.locator('#panelBody');
  const row = panel.locator('.prow', { hasText: 'Audit Log: drift' });
  await expect(row.locator('.ic.warning')).toBeVisible();
  await expect(panel.locator('.prow', { hasText: 'Loyalty Rewards: drift' })).toHaveCount(0);
  // Create a work item for it: the row goes and the element is planned.
  await row.hover();
  await row.getByRole('button', { name: 'Create a work item for this' }).click();
  await page.locator('.askcard input').fill('Build audit log');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => fs.readdirSync(path.join(reg, 'work')).length).toBe(2);
  await expect(panel.locator('.prow', { hasText: 'Audit Log: drift' })).toHaveCount(0);
  await page.locator('#tabs').getByText('workspace.dsl').click();
  await page.locator('#sheetscroll .node', { hasText: 'Audit Log' }).click();
  await expect(page.locator('#sheetscroll .node', { hasText: 'Audit Log' })).toContainText('planned (');
  await expect(block.locator('[data-gap-status="planned"]')).toHaveCount(1);
});

test('user sees an arrow whose call style differs from the design', async () => {
  // Fares Portal -> Fares API is sync HTTP in the sample code; the design says async. Long arrow labels are cut, so only the start is checked.
  const { reg } = copyRegistry('sample-registry', { codebase: true });
  const dsl = path.join(reg, 'model/workspace.dsl');
  const lines = fs.readFileSync(dsl, 'utf8').split('\n');
  const at = lines.findIndex(l => l.includes('portal -> api'));
  const prop = lines.findIndex((l, k) => k > at && l.includes('"d.interaction"'));
  lines[prop] = lines[prop].replace('"sync"', '"async"');
  fs.writeFileSync(dsl, lines.join('\n'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables/)).toBeVisible();
  const side = page.locator('#sbBody');
  await expect(side).toContainText('Call style differs from the design');
  await expect(side).toContainText(/designed async, built sync · src\/Fares\.Portal\/Program\.cs:\d+/);
  await expect(page.locator('.legend', { hasText: 'designed, not in code' })).toContainText('not in the design or call style differs');
  await expect(page.locator('#special svg text', { hasText: 'Calls via FaresApi (designed' }).first()).toBeVisible();
});
