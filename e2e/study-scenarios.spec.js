// study scenarios: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');
const { shot } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can study a topic and decide from it @critical', async () => {
  test.setTimeout(120000); // two launches, one of them with an ACP agent
  const { reg, dir } = copyRegistry('fixtures/study-project');
  const study = path.join(dir, 'study-registry');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/study-registry'), study, { recursive: true });
  const cfgPath = path.join(study, 'designc.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.acpAgents.mock.args = [path.join(__dirname, '..', 'dev/mock-acp-agent.js')];
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

  // A study notebook has no model and no gate: it opens on the Study view.
  session = await launch(study, { ready: page => page.locator('#sbBody [title="New topic"]') });
  let { page } = session;
  await page.locator('#special').getByRole('heading', { name: 'How do mature compilers structure their passes?' }).waitFor();

  await page.locator('#sbBody [title="New topic"]').click();
  await page.locator('.askcard input').fill('What makes a good plugin API?');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => fs.existsSync(path.join(study, 'study/what-makes-a-good-plugin-api.yaml'))).toBe(true);

  // The Researcher appends a source and a finding, each only after the person approves its card.
  await page.locator('#sbBody [data-id="pass-managers"]').click();
  await page.getByRole('button', { name: 'Ask the Researcher' }).click();
  const topic = () => fs.readFileSync(path.join(study, 'study/pass-managers.yaml'), 'utf8');
  const approve = page.locator('#agent .agcard').getByRole('button', { name: 'Approve' });
  await approve.click();
  await expect.poll(topic).toContain('https://github.com/example/compiler/blob/0123abc/src/passes.rs');
  await approve.click();
  await expect.poll(topic).toContain('Passes declare what they preserve');
  expect(topic()).toContain('status: open');
  await session.app.close();

  // The project registry drafts a decision from the settled topic, read-only from the study registry.
  session = await launch(reg);
  page = session.page;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('[title="New decision from a study"]').click();
  await page.locator('.askcard').getByRole('button', { name: /^study: When is event sourcing/ }).click();
  await page.locator('.askcard input').fill('Keep plain rows with a history table');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  const dec = path.join(reg, 'decisions/keep-plain-rows-with-a-history-table.yaml');
  await expect.poll(() => fs.existsSync(dec)).toBe(true);
  const text = fs.readFileSync(dec, 'utf8');
  expect(text).toContain('status: minted');
  expect(text).toContain('informed_by: [{"registry":"study","topic":"event-sourcing"}]');
  expect(text).toContain('Worth it only where audit of every change is a requirement');
  expect(fs.readFileSync(path.join(study, 'study/event-sourcing.yaml'), 'utf8')).not.toContain('keep-plain-rows');
});

test('user can mint a structured test scenario and see it blocked from binding by its open questions @critical', async () => {
  test.setTimeout(90000);
  const yaml = require('js-yaml');
  const { reg } = copyRegistry('fixtures/scenario-registry');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'scenarios' } } } }, null, 2));
  // A rendered preview of the popup screen 'orders-grid-tags-menu', so its Approve and bind is enabled (same set-up as packs.spec.js).
  const sha = b => require('crypto').createHash('sha256').update(b).digest('hex'), png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.mkdirSync(path.join(reg, 'ui/previews/orders-grid-tags-menu'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'ui/previews/orders-grid-tags-menu/ready-chromium-linux.png'), png);
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  const Ui = require('../renderer/ui.js'), under = d => fs.readdirSync(path.join(reg, 'ui/pack', d)).map(f => ({ path: `ui/pack/${d}/${f}`, text: fs.readFileSync(path.join(reg, 'ui/pack', d, f), 'utf8') }));
  const packHash = Ui.packHash(Ui.packFiles(Ui.withoutPlanned({ components: under('components'), templates: under('templates') }), 'ui/pack/'), require('../renderer/core.js')._shared.hash16);
  fs.appendFileSync(path.join(reg, 'ledger/designc.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'e2e-pin-1', ts: Date.now() - 120000, by: 'e2e', kind: 'ui_pinned', pack: 'ui-pack', registry: 'ui-pack', hash: packHash }) + '\n');
  fs.appendFileSync(path.join(reg, 'ledger/designc.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'e2e-render-1', ts: Date.now() - 60000, by: 'factory', kind: 'ui_preview_rendered', screen: 'orders-grid-tags-menu', spec_hash: sha(fs.readFileSync(path.join(reg, 'ui/specs/orders-grid-tags-menu.json'))), files: { 'ready-chromium-linux.png': sha(png) }, image: 'ready-chromium-linux.png' }) + '\n');
  session = await launch(reg);
  const { app, page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  // UG011 on a registry screen: the popup 'orders-grid-tags-menu' holds 'Manual apply', which leads to Save with nothing saying what it saves. The warning is
  // beside Approve and bind, which stays enabled (advice only), and the other popup of the page shows none.
  const popupRow = page.locator('#sbBody .item').filter({ has: page.locator('[data-uiapprove="orders-grid-tags-menu"]') });
  await expect(popupRow.locator('[data-ug="UG011"]')).toContainText("'Manual apply' leads to Save, but nothing says what it saves.");
  await expect(popupRow.getByRole('button', { name: 'Approve and bind' })).toBeEnabled();
  // The other popup of the page loads its own 'tags' and shows no state for loading or failing (UG005, one finding for the key). It is not the popup above's.
  const bulkRow = page.locator('#sbBody .item').filter({ has: page.locator('[data-uiapprove="orders-grid-bulk-tag"]') });
  await expect(bulkRow.locator('[data-ug="UG005"]')).toHaveText(/'tags' is loaded from GET \/api\/tags, but no state shows it loading or failing\./);
  await expect(bulkRow.locator('[data-ug="UG011"]')).toHaveCount(0);
  await expect(popupRow.locator('[data-ug="UG005"]')).toHaveCount(0);
  // The sidebar draws again when the scenarios arrive; scroll once the note says they are in (no "not checked" line), then take the picture.
  await expect(page.locator('#sbBody [data-ug-skipped]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => { const b = document.querySelector('[data-uiapprove="orders-grid-bulk-tag"]'); if (!b) return false; b.scrollIntoView({ block: 'start' }); return true; })).toBe(true);
  await shot(page, 'ug011-screen');
  // The strict mint reads the requirement page, so the person chooses the folder of pages first (a native dialog; answer it, then leave the import review).
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(reg, 'import'));
  await page.locator('[data-a="importreq"]').click();
  await page.locator('.askcard').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Draft test scenarios for ORD-1');
  await page.locator('#agSend').click();
  // A quote the page does not contain is refused with its reason: no card, nothing written.
  await expect(page.locator('#agent')).toContainText('source_not_in_page');
  const file = path.join(reg, 'test-scenarios/ORD-1-ts-01.yaml');
  expect(fs.existsSync(file)).toBe(false);
  // The valid one shows its open question on the card and writes nothing until Approve.
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('1 open question');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  const rec = yaml.load(fs.readFileSync(file, 'utf8'));
  expect([rec.status, rec.by, rec.source, rec.effect.operation]).toEqual(['minted', 'grill', 'The tag is applied to all orders matching the string entered.', 'tagOrders']);
  // Minted, not bound: the Bind button is disabled and the question is listed.
  const row = page.locator('#sbBody .tsbind');
  await expect(row).toContainText('minted');
  await expect(row).toContainText('blocked: 1 open question');
  await expect(row).toContainText('Is the match a prefix, or anywhere in the reference?');
  await expect(row.getByRole('button', { name: 'Bind' })).toBeDisabled();
  // B4: the gate says so. The open question is a clause routed to Grill-me, the committing Apply has no bound scenario, and BR coverage shows without gating.
  const questionClause = page.locator('.clause').filter({ hasText: 'ORD-1-ts-01: 1 open question(s) block binding' });
  await expect(questionClause.getByRole('button', { name: 'Ask the agent about them' })).toBeVisible();
  await expect(questionClause.getByRole('button', { name: 'Open scenario' })).toBeVisible();
  const commitClause = page.locator('.clause').filter({ hasText: 'committing "Apply"' });
  await expect(commitClause.getByRole('button')).toHaveText(['Write test scenarios', 'Draft with the agent']);
  await expect(page.locator('#sbBody .brcov')).toContainText(/Sentence coverage: \d+ of \d+ sentences covered/);
  // Redraft guard: the requirement row now shows the count, and clicking it offers a choice instead of minting again.
  const reqRow = page.locator('#sbBody .item').filter({ has: page.locator('[data-draftts="ORD-1"]') });
  await expect(reqRow.locator('[data-draftts="ORD-1"]')).toHaveText('Test scenarios (1)');
  await reqRow.locator('[data-draftts="ORD-1"]').click();
  const choice = page.locator('.askcard');
  await expect(choice).toContainText('ORD-1 already has 1 test scenario (runs: untagged: 1 minted). What now?');
  await expect(choice.getByRole('button', { name: 'Show them' })).toBeVisible();
  await expect(choice.getByRole('button', { name: 'Check variance' })).toBeVisible();
  await expect(choice.getByRole('button', { name: 'Draft anyway' })).toBeVisible();
  await choice.getByRole('button', { name: 'Cancel' }).click();
  expect(fs.readdirSync(path.join(reg, 'test-scenarios')).filter(f => f.startsWith('ORD-1-ts')).length).toBe(1);
  // Answering the question (editing the file) unblocks it; only the person's Bind button binds, and it rewrites the one status line.
  delete rec.questions;
  fs.writeFileSync(file, yaml.dump(rec, { lineWidth: -1 }));
  await expect(row.getByRole('button', { name: 'Bind' })).toBeEnabled();
  await row.getByRole('button', { name: 'Bind' }).click();
  await expect.poll(() => yaml.load(fs.readFileSync(file, 'utf8')).status).toBe('bound');
  await expect(row).toContainText('bound');
  await expect(page.locator('.clause').filter({ hasText: /open question\(s\) block binding|committing "Apply"/ })).toHaveCount(0);
});

test('Grill-me reads a requirement\'s mock-up and drafts an acceptance criterion whose locators become Playwright assertions', async () => {
  test.setTimeout(90000);
  const yaml = require('js-yaml');
  const { reg } = copyRegistry('fixtures/scenario-registry');
  // The page's mock-up sits beside it, as the fetch scripts leave it (a 1x1 PNG stands in).
  fs.mkdirSync(path.join(reg, 'import/ORD-1.assets'));
  fs.writeFileSync(path.join(reg, 'import/ORD-1.assets/mock.png'), Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d6b8f40000000049454e44ae426082', 'hex'));
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'images' } } } }, null, 2));
  session = await launch(reg);
  const { app, page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(reg, 'import'));
  await page.locator('[data-a="importreq"]').click();
  await page.locator('.askcard').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Draft acceptance for ORD-1 from its mock-up');
  await page.locator('#agSend').click();
  // The picture reached the agent as MCP image content; a role outside the closed list is refused with no card.
  await expect(page.locator('#agent')).toContainText('1 picture(s): Images of this page: mock.png.');
  await expect(page.locator('#agent')).toContainText('role "input" is not one of');
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('2 locators drafted from the requirement\'s images');
  await card.getByRole('button', { name: 'Approve' }).click();
  const dir = path.join(reg, 'acceptance');
  await expect.poll(() => fs.existsSync(dir) && fs.readdirSync(dir).length).toBe(1);
  const a = yaml.load(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8'));
  expect(a.locators).toEqual({ tagOrders: { role: 'button', name: 'Tag orders' }, match: { role: 'textbox', name: 'Match' } });
  expect(a.cases[0].uses).toEqual(['tagOrders', 'match']);
  expect(a.cases[0].source_image).toEqual({ file: 'mock.png', region: 'toolbar above the list' });
  // The gate finds nothing wrong with the drafted locators.
  await expect(page.locator('.clause').filter({ hasText: /locator/ })).toHaveCount(0);
});
