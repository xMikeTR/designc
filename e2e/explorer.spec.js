// explorer: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { lspMarkers } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can open a registry @critical', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  // Explorer is the view a registry opens in, with the model open in the editor.
  const sidebar = page.locator('#sbBody');
  await expect(sidebar.getByText('workspace.dsl', { exact: true })).toBeVisible();
  await expect(page.locator('#monaco').getByText('"RE Fares Engine"')).toBeVisible();
  await sidebar.getByText('DEMO-1234.yaml', { exact: true }).click();
  await expect(page.locator('#tabs').getByText('DEMO-1234.yaml')).toBeVisible();
  await expect(page.locator('#monaco').getByText('DEMO-1234').first()).toBeVisible();
});

test('user sees the model findings @critical', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: /^Problems/ }).click();
  const panel = page.locator('#panelBody');
  // Same findings as the Python CLI on sample-registry (AGENTS.md): 2 errors, 6 warnings.
  await expect(panel.getByText('⊗')).toHaveCount(2);
  await expect(panel.getByText('⚠')).toHaveCount(6);
  await expect(panel.getByText('designc(DC002)')).toBeVisible();
  await expect(panel.getByText('designc(DC004)')).toBeVisible();
});

test('user can bind a decision @critical', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  const sidebar = page.locator('#sbBody');
  await sidebar.getByRole('button', { name: 'Bind', exact: true }).first().click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'decisions/D-0001.yaml'), 'utf8')).toMatch(/^status: bound/m);
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'decision_promoted').map(e => e.decision))
    .toEqual(['D-0001']);
  await expect(sidebar.getByText('bound', { exact: true })).toBeVisible();
});

test('user can freeze a handover @critical', async () => {
  // The sample registry is not ready: the gate says so and offers no freeze.
  const sample = copyRegistry('sample-registry');
  session = await launch(sample.reg);
  await session.page.getByRole('button', { name: 'Design' }).click();
  await expect(session.page.locator('#sbBody').getByText(/✗ \d+ blocking items/)).toBeVisible();
  // Warnings are listed apart, folded, and never counted in the blocking number.
  await expect(session.page.locator('#sbBody').getByText(/Worth a look \(\d+\)/)).toBeVisible();
  await session.page.locator('#sbBody').getByText(/Worth a look \(\d+\)/).click();
  await expect(session.page.locator('#sbBody [data-wclause]').first()).toBeVisible();
  await expect(session.page.getByRole('button', { name: 'Freeze the whole design' })).toHaveCount(0);
  await session.app.close();

  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  await expect(page.getByText('✓ Ready to hand over')).toBeVisible();
  await page.getByRole('button', { name: 'Freeze the whole design' }).click();
  await expect(page.getByText(/^Handover \S+ frozen at r-/)).toBeVisible();
  const ids = fs.readdirSync(path.join(reg, 'handovers'));
  expect(ids).toHaveLength(1);
  expect(fs.existsSync(path.join(reg, 'handovers', ids[0], 'handover.yaml'))).toBe(true);
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'handover').map(e => e.handover)).toEqual(ids);

  // A second freeze of the same design is refused: a frozen handover is never rewritten.
  await page.getByRole('button', { name: 'Freeze the whole design' }).click();
  await expect(page.getByText(`This design is already frozen as ${ids[0]}`, { exact: false })).toBeVisible();
  expect(fs.readdirSync(path.join(reg, 'handovers'))).toEqual(ids);
});

test('user can see health on the C4 sheet @critical', async () => {
  const { reg } = copyRegistry('sample-registry');
  // The model holds the claims; health.json holds the evidence, keyed by the handover id (names joined by "/").
  const dsl = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.instances" "3"', '"d.instances" "3"\n          "d.idempotent" "yes"\n          "d.cached" "ttl 5m"'));
  const health = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'health.example.json'), 'utf8'));
  health.elements = { 'Fares Platform/Fares API': health.elements['Pricing/Quotes'] };
  fs.writeFileSync(path.join(reg, 'health.json'), JSON.stringify(health));
  session = await launch(reg);
  const { page } = session;
  // Off by default: the sheet is as it always was.
  await expect(page.locator('#sheetscroll .chip')).toHaveCount(0);
  await page.locator('#sheetBadges').selectOption('health');
  // The element's finding count, and one chip per property: claimed, with no check fresh against git yet, so declared.
  const api = page.locator('#sheetscroll .node', { hasText: 'Fares API' });
  await expect(api.locator('text', { hasText: /^14$/ })).toHaveCount(1);
  await expect(api.locator('.chip')).toHaveText(['idempotent: declared', 'cached: declared']);
  await expect(page.locator('#sheetscroll .chip')).toHaveCount(2); // nothing is drawn for elements the file does not mention
  // Headline numbers on the title block; selecting the element adds its findings by category.
  const block = page.locator('#titleblock');
  await expect(block).toContainText('2 properties'); // both claimed, neither verified
  await expect(block).toContainText('3 findings');
  await api.click();
  await expect(block).toContainText('8 smell, 3 duplication, 2 dead-code, 1 security (2 new)');
});

// L3: the editor's markers, hover, completion and definition are the language server's (one implementation).
const LSP_TRIPLES = [[53, 8, 'DC002'], [94, 8, 'DC004'], [82, 4, 'DC001'], [63, 4, 'DC003'], [33, 4, 'DC005'], [94, 4, 'DC006'], [94, 4, 'DC008'], [94, 4, 'DC011']];

test('editor markers, hover and completion come from the language server @critical', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  const W = 'model/workspace.dsl', onDisk = fs.readFileSync(path.join(reg, W), 'utf8');
  await expect.poll(() => lspMarkers(page, 'designc-lsp', W), { timeout: 20000 }).toEqual(LSP_TRIPLES);
  expect(await lspMarkers(page, 'designc', W)).toEqual([]);

  // an unsaved edit: line 100 "no" -> "yes" drops DC004 at :94; the file on disk stays as it was
  await page.evaluate(() => {
    const m = monaco.editor.getModels().find(x => x.uri.path === '/model/workspace.dsl'), l = m.getLineContent(100), c = l.indexOf('"no"');
    editor.executeEdits('e2e', [{ range: new monaco.Range(100, c + 1, 100, c + 5), text: '"yes"' }]);
  });
  await expect.poll(async () => (await lspMarkers(page, 'designc-lsp', W)).some(m => m[2] === 'DC004' && m[0] === 94), { timeout: 20000 }).toBe(false);
  expect(fs.readFileSync(path.join(reg, W), 'utf8')).toBe(onDisk);

  // hover inside "d.idempotent" on line 91
  await page.evaluate(() => {
    const m = editor.getModel(), c = m.getLineContent(91).indexOf('d.idempotent') + 3;
    editor.focus(); editor.setPosition({ lineNumber: 91, column: c }); editor.trigger('e2e', 'editor.action.showHover', {});
  });
  await expect(page.locator('.monaco-hover').filter({ hasText: 'd.idempotent' }).first()).toBeVisible({ timeout: 15000 });

  // completion after a typed "d. on a new line
  await page.evaluate(() => {
    const m = editor.getModel(), l = 100;
    editor.executeEdits('e2e', [{ range: new monaco.Range(l, 1, l, m.getLineMaxColumn(l)), text: '        "d.' }]);
    editor.setPosition({ lineNumber: l, column: m.getLineMaxColumn(l) });
    editor.focus(); editor.trigger('e2e', 'editor.action.triggerSuggest', {});
  });
  const widget = page.locator('.suggest-widget.visible');
  await expect(widget).toBeVisible({ timeout: 15000 });
  await page.keyboard.type('retry'); // the list is virtualised: narrow it to the key under test
  await expect(widget.getByText('d.retry', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Escape');

  // F12 from a requirement's element list goes to its definition in the DSL
  await page.locator('#sbBody').getByText('DEMO-1234.yaml', { exact: true }).click();
  await expect(page.locator('#tabs').getByText('DEMO-1234.yaml')).toBeVisible();
  await page.evaluate(() => {
    const m = editor.getModel(), l = m.getLineContent(5);
    editor.focus(); editor.setPosition({ lineNumber: 5, column: l.indexOf('Escalation Worker') + 4 });
  });
  await page.keyboard.press('F12');
  await expect(page.locator('#tabs .tab.active')).toContainText('workspace.dsl', { timeout: 15000 });
  expect(await page.evaluate(() => editor.getPosition().lineNumber)).toBe(48);
});

test('user can rename an element in the editor and every reference follows @critical', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  const W = 'model/workspace.dsl';
  await expect.poll(() => lspMarkers(page, 'designc-lsp', W), { timeout: 20000 }).toHaveLength(8);
  await page.evaluate(() => {
    const m = editor.getModel(), l = m.getLineContent(53);
    editor.focus(); editor.setPosition({ lineNumber: 53, column: l.indexOf('"Bookings DB"') + 4 });
  });
  await page.keyboard.press('F2');
  const input = page.locator('.rename-input');
  await expect(input).toBeVisible({ timeout: 15000 });
  await input.fill('Booking Store');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Edited 1 open file\(s\)/)).toBeVisible({ timeout: 15000 });
  expect(await page.evaluate(() => editor.getModel().getLineContent(53))).toContain('"Booking Store"');
  await expect(page.locator('#tabs [data-tab="model/workspace.dsl"]')).toHaveClass(/dirty/);
  const read = rel => fs.readFileSync(path.join(reg, rel), 'utf8');
  expect(read('decisions/D-0001.yaml')).toMatch(/binds: \[Booking Store\]/);
  expect(read('decisions/D-0001.yaml')).not.toContain('Bookings DB');
  expect(read('requirements/DEMO-1234.yaml')).toMatch(/elements: \[Booking Store, Escalation Worker\]/);
  expect(read('requirements/DEMO-1234.yaml')).not.toContain('Bookings DB');

  await page.keyboard.press('Control+S');
  await page.getByRole('button', { name: /^Problems/ }).click();
  const panel = page.locator('#panelBody');
  await expect(panel.getByText('⊗')).toHaveCount(2);
  await expect(panel.getByText('⚠')).toHaveCount(6);

  // a property key is not renamable
  await page.evaluate(() => {
    const m = editor.getModel(); let n = 1; while (!m.getLineContent(n).includes('"d.interaction"')) n++;
    editor.focus(); editor.setPosition({ lineNumber: n, column: m.getLineContent(n).indexOf('d.interaction') + 3 });
  });
  await page.keyboard.press('F2');
  await expect(page.getByText('nothing to rename here').first()).toBeVisible({ timeout: 15000 });
});

test('a narrow Problems panel keeps the message readable and its actions off it', async () => {
  test.setTimeout(90000);
  const { reg } = copyRegistry('sample-registry');
  fs.rmSync(path.join(reg, 'model'), { recursive: true });
  fs.cpSync(path.join(__dirname, '..', 'fixtures/include-model'), path.join(reg, 'model'), { recursive: true });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: /^Problems/ }).click();
  const panel = page.locator('#panelBody');
  const row = panel.locator('.prow', { hasText: 'DC004' }).first();
  await expect(row).toBeVisible();
  // Squeeze the panel to what it is with the agent side panel open on a small window.
  await page.evaluate(() => { document.getElementById('panelBody').style.width = '340px'; });
  await row.hover();
  const boxes = await row.evaluate(el => {
    const r = x => { const b = x.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width }; };
    return { row: r(el), m: r(el.querySelector('.m')), acts: [...el.querySelectorAll('.lnk')].map(r) };
  });
  expect(boxes.acts.length).toBeGreaterThan(0);
  expect(boxes.m.w).toBeGreaterThanOrEqual(boxes.row.w * 0.5);
  for (const a of boxes.acts) {
    const apart = a.l >= boxes.m.r || a.r <= boxes.m.l || a.t >= boxes.m.b || a.b <= boxes.m.t;
    expect(apart, 'an action link overlaps the message').toBe(true);
  }
  // A click in the middle of the message opens the file at the line; it never lands on an action.
  const hit = await row.evaluate(el => { const b = el.querySelector('.m').getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!e.closest('.m'); });
  expect(hit).toBe(true);
  await row.locator('.m').click();
  await expect(page.locator('#tabs .tab.active')).toContainText(/\.dsl/);
});

// Programmatic "go to this view" must open the sidebar, never toggle it shut (only a click on the activity icon toggles).
test('user keeps the sidebar open when starting grill-me from Design', async () => {
  const { reg } = copyRegistry('sample-registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.getByRole('button', { name: 'Start grill-me' }).click();
  await expect(page.locator('#sbBody').getByText(/The agent needs a model/)).toBeVisible();
  await expect(page.locator('#shell')).not.toHaveClass(/nosidebar/);
  // The activity icon itself still toggles.
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(page.locator('#shell')).toHaveClass(/nosidebar/);
});
