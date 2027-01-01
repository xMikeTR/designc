// packs: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { shot } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can pin a domain pack and see it checked @critical', async () => {
  const { reg, dir } = copyRegistry('fixtures/domain-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/domain-registry'), path.join(dir, 'domain-registry'), { recursive: true });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  // Listed but not pinned: the gate says so and offers the pin; the owned aggregate is unknown until it is.
  const sidebar = page.locator('#sbBody');
  await expect(sidebar.getByText('fares is listed in designc.json domains but not pinned')).toBeVisible();
  await sidebar.locator('.clause').getByRole('button', { name: 'Pin' }).first().click();
  // Pinning copies the pack as the registry has it and records who accepted it.
  await expect.poll(() => fs.existsSync(path.join(reg, 'domain/fares.yaml'))).toBe(true);
  // The file exists before its content is fully written, so wait for the same equality rather than read once.
  await expect.poll(() => fs.readFileSync(path.join(reg, 'domain/fares.yaml'), 'utf8')).toBe(fs.readFileSync(path.join(dir, 'domain-registry/domain/fares.yaml'), 'utf8'));
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'domain_pinned').map(e => `${e.pack}:${e.registry}`)).toEqual(['fares:fares']);
  await expect(sidebar.locator('.clause', { hasText: 'but not pinned' })).toHaveCount(0);
  await expect(sidebar.getByText('fares/Booking', { exact: true })).toBeVisible();
});

test('Pin copies the pack registry tokens file into a project that has none', async () => {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), path.join(dir, 'ui-pack-registry'), { recursive: true });
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  const projTokens = path.join(reg, 'design-tokens/tokens.json');
  fs.mkdirSync(path.join(dir, 'ui-pack-registry/design-tokens'), { recursive: true });
  fs.copyFileSync(projTokens, path.join(dir, 'ui-pack-registry/design-tokens/tokens.json'));
  fs.rmSync(projTokens);
  session = await launch(reg);
  const { page } = session;
  const asked = [];
  page.on('dialog', d => asked.push(d.message()));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const sidebar = page.locator('#sbBody');
  await sidebar.locator('.clause').getByRole('button', { name: 'Pin' }).first().click();
  await expect.poll(() => asked.some(m => /Pin the UI pack from acme-ui\?.*also copy design-tokens\/tokens\.json from acme-ui into this project/s.test(m))).toBe(true);
  await expect.poll(() => fs.existsSync(projTokens) && fs.readFileSync(projTokens, 'utf8')).toBe(fs.readFileSync(path.join(dir, 'ui-pack-registry/design-tokens/tokens.json'), 'utf8'));
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/pack/components/MetricCard.json'))).toBe(true);
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').length).toBe(1);
});

// A made-up Factory for the e2e: it prints its arguments and exits 0, so no real Factory is ever started.
function fakeFactory(dir) { const f = path.join(dir, 'fake-factory.sh'); fs.writeFileSync(f, '#!/bin/sh\necho "fake factory $@"\nexit 0\n', { mode: 0o755 }); return f; }
test('user can pin a UI pack and see a screen spec checked against it @critical', async () => {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), path.join(dir, 'ui-pack-registry'), { recursive: true });
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', factory: fakeFactory(dir) }, null, 2));
  // D2: a criterion on the screen's component asks for a state the spec does not have (forbidden).
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('app = softwareSystem "Bordereaux app"', 'app = softwareSystem "Bordereaux app" {\n      list = container "BordereauxList" "" "" "UI" {\n      properties {\n        "d.code" "src/**"\n        "d.risk" "low"\n      }\n    }\n    }'));
  fs.mkdirSync(path.join(reg, 'acceptance'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'acceptance/AC-1.yaml'), 'id: AC-1\nrequirement: R-1\nelement: BordereauxList\nstates: [ready, forbidden]\ncases:\n  - { state: ready, given: g, then: t }\n  - { state: forbidden, given: g, then: t }\n');
  session = await launch(reg);
  await session.app.evaluate(() => { global.designcE2eDialog = () => ({ response: 0 }); });   // approve the program prompt: these buttons now run it
  const { page } = session;
  const asked = [];
  page.on('dialog', d => asked.push(d.message()));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  // A spec with no pack: the gate says so and offers the pin.
  const sidebar = page.locator('#sbBody');
  await expect(sidebar.getByText('ui/specs/bordereaux.json /template: No UI pack is pinned')).toBeVisible();
  await sidebar.locator('.clause').getByRole('button', { name: 'Pin' }).first().click();
  // Pinning shows what is copied, writes ui/pack/ as the registry has it, and records who accepted it.
  await expect.poll(() => asked.some(m => /Pin the UI pack from acme-ui\?.*Added: .*components\/Button\.json/s.test(m))).toBe(true);
  const src = path.join(dir, 'ui-pack-registry/ui/components/Button.json');
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/pack/components/Button.json')) && fs.readFileSync(path.join(reg, 'ui/pack/components/Button.json'), 'utf8')).toBe(fs.readFileSync(src, 'utf8'));
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').map(e => `${e.pack}:${e.registry}`)).toEqual(['acme-ui:acme-ui']);
  await expect(sidebar.locator('.clause', { hasText: 'UI pack' })).toHaveCount(0);
  // The bordereaux spec passes with its holdout; the section lists it.
  await expect(sidebar.getByText('bordereaux', { exact: true })).toBeVisible();
  await expect(sidebar.getByText('holdout', { exact: true })).toBeVisible();
  // The state rule shows in the gate panel: forbidden is not a state of the bordereaux spec.
  await expect(sidebar.getByText("acceptance/AC-1/states/1: State 'forbidden' is not in spec bordereaux")).toBeVisible();

  // D3, check 4: the criterion is fixed, the Factory renders (a fixture row and files stand in for it), a person approves and binds.
  const sha = b => require('crypto').createHash('sha256').update(b).digest('hex');
  fs.writeFileSync(path.join(reg, 'acceptance/AC-1.yaml'), 'id: AC-1\nrequirement: R-1\nelement: BordereauxList\nstates: [ready, loading, empty, error]\ncases:\n' + ['ready', 'loading', 'empty', 'error'].map(st => `  - { state: ${st}, given: g, then: t }`).join('\n') + '\n');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const pv = path.join(reg, 'ui/previews/bordereaux');
  fs.mkdirSync(path.join(pv, 'placements'), { recursive: true });
  const states = ['ready', 'loading', 'empty', 'error', 'filtered'], hashes = {};
  for (const st of states) { const f = `${st}-chromium-linux.png`; fs.writeFileSync(path.join(pv, f), Buffer.concat([PNG, Buffer.from(st)])); hashes[f] = sha(fs.readFileSync(path.join(pv, f))); }
  fs.writeFileSync(path.join(pv, 'placements/ready__header-chromium-linux.png'), PNG); hashes['placements/ready__header-chromium-linux.png'] = sha(PNG);
  const specFile = path.join(reg, 'ui/specs/bordereaux.json');
  const row = (kind, ts, extra) => JSON.stringify({ schema_version: 1, event_id: `e2e-${kind}-${ts}`, ts, by: 'factory', kind, ...extra }) + '\n';
  const rendered = ts => row('ui_preview_rendered', ts, { screen: 'bordereaux', spec_hash: sha(fs.readFileSync(specFile)), files: hashes, image: 'ready-chromium-linux.png' });
  fs.appendFileSync(path.join(reg, 'ledger/designc.jsonl'), rendered(Date.now() - 60000));
  await expect(sidebar.getByText('ui/specs/bordereaux.json: spec not bound. Check the previews, then press Approve and bind')).toBeVisible();
  await expect(sidebar.getByRole('img', { name: /Preview of bordereaux: ready/ })).toBeVisible();
  // Render previews runs the command directly; its exact line heads the Output pane (no Factory here, so it ends in a failure line).
  await sidebar.getByRole('button', { name: 'Render previews' }).click();
  await expect(page.locator('#panelBody pre')).toContainText('preview --registry');
  await expect(page.locator('#panelBody pre')).toContainText('--screen');
  await expect(page.locator('#panelBody pre')).toContainText('--repo');
  await expect(page.locator('#panelBody pre')).toContainText(/(Finished|Failed): exit code/);
  // D5: a UI-scoped work item. Before approval its handover is refused, and nothing is written.
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true }); fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/R-1.yaml'), 'id: R-1\ntitle: See received bordereaux\nsource: ""\nversion: 1\nelements: [BordereauxList]\n');
  fs.writeFileSync(path.join(reg, 'work/W-ui.yaml'), 'id: W-ui\ntitle: Bordereaux screen\nrequirement: R-1\nelements: [BordereauxList]\ndone_when:\n  - gate: "true"\n');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const wi = page.locator('[data-workitem="W-ui"]');
  await expect(wi).toBeVisible();
  await expect(wi.getByRole('button', { name: 'Freeze item' })).toBeDisabled();
  expect(fs.existsSync(path.join(reg, 'handovers'))).toBe(false);
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await sidebar.getByRole('button', { name: 'Approve and bind', exact: true }).click();
  await expect.poll(() => JSON.parse(fs.readFileSync(specFile, 'utf8')).status).toBe('bound');
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_spec_bound' || e.kind === 'ui_preview_approved').map(e => e.kind)).toEqual(['ui_spec_bound', 'ui_preview_approved']);
  const approved = readLedger(reg, 'designc.jsonl').find(e => e.kind === 'ui_preview_approved');
  expect(approved.spec).toBe(sha(fs.readFileSync(specFile)));
  expect(approved.files).toEqual(hashes);
  await expect(sidebar.getByText(/^ui\/specs\/bordereaux\.json: spec not bound/)).toHaveCount(0);
  await expect(sidebar.getByText(/^ui\/specs\/bordereaux\.json: (previews not approved|approval is stale)/)).toHaveCount(0);
  // D5, closing D3's freeze step: with the approval valid the item freezes, and the handover carries ui.json and the approved pictures.
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(wi.getByText('Ready to start')).toBeVisible();
  await wi.getByRole('button', { name: 'Freeze item' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'handovers')) && fs.readdirSync(path.join(reg, 'handovers')).length).toBe(1);
  await expect.poll(() => fs.existsSync(path.join(reg, 'handovers', fs.readdirSync(path.join(reg, 'handovers'))[0], 'ui/specs/bordereaux.json'))).toBe(true); // files are written one at a time; the spec is the last
  const hid = fs.readdirSync(path.join(reg, 'handovers'))[0], hdir = path.join(reg, 'handovers', hid);
  const uij = JSON.parse(fs.readFileSync(path.join(hdir, 'ui.json'), 'utf8'));
  expect(uij.schema).toBe('designc.handover.ui/1');
  expect(uij.screens.map(x => x.screen)).toEqual(['bordereaux']);
  expect(uij.screens[0].previews.files).toEqual(hashes);
  for (const [rel, h] of Object.entries(hashes)) expect(sha(fs.readFileSync(path.join(hdir, 'ui/previews/bordereaux', rel)))).toBe(h);
  expect(fs.existsSync(path.join(hdir, 'ui/specs/bordereaux.json'))).toBe(true);
  expect(fs.existsSync(path.join(hdir, 'ui/holdout'))).toBe(false);
  const holdText = fs.readFileSync(path.join(reg, 'ui/holdout/bordereaux.json'), 'utf8');
  expect(uij.screens[0].holdout.sha256).toBe(require('../renderer/ui.js').sha256(holdText));
  const leak = JSON.parse(holdText).bordereaux[0].Cedant;
  for (const f of fs.readdirSync(hdir, { recursive: true })) { const full = path.join(hdir, f); if (fs.statSync(full).isFile() && !f.endsWith('.png')) expect(fs.readFileSync(full, 'utf8')).not.toContain(leak); }
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  // A new render, even of the same bytes, takes the approval away; the button now says Approve previews.
  fs.appendFileSync(path.join(reg, 'ledger/designc.jsonl'), rendered(Date.now() + 60000));
  await expect(sidebar.locator('.clause').getByText(/^ui\/specs\/bordereaux\.json: approval is stale: rendered again since/)).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Approve previews' }).first()).toBeVisible();
});

test('the Compose stage mints a spec behind a card, and a spec that fails its checks is refused @critical', async () => {
  test.setTimeout(90000);
  const { reg } = copyRegistry('fixtures/ui-project');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'compose' } } } }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Compose the orders screen');
  await page.locator('#agSend').click();
  // The spec that fails its checks is refused with its clauses: no card, nothing written.
  await expect(page.locator('#agent')).toContainText('fails its checks');
  await expect(page.locator('#agent')).toContainText("Unknown template 'no-such-template'");
  // The refusal points at the schema tool the agent just read, and the tool returned the shipped example.
  await expect(page.locator('#agent')).toContainText('read_ui_spec_schema');
  await expect(page.locator('#agent')).toContainText('example claims-list');
  // The good one shows the placements as a table, and writes nothing until Approve.
  const card = page.locator('#agent .agcard');
  await expect(card.locator('table.uispec th')).toHaveText(['Slot', 'Component', 'Data', 'Why']);
  expect(fs.existsSync(path.join(reg, 'ui/specs/orders.json'))).toBe(false);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/specs/orders.json')) && JSON.parse(fs.readFileSync(path.join(reg, 'ui/specs/orders.json'), 'utf8')).status).toBe('minted');
});

// One flow from the project: the pack has no DataTable. Compose offers it from the project, one card, Approve writes the pack folder as
// bound, re-pins here and the spec then passes. The pack registry is a sibling folder that is never opened.
async function oneFlowProject({ script = 'addpack', mintedFiles = [], status } = {}) {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  const packDir = path.join(dir, 'ui-pack-registry');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), packDir, { recursive: true });
  const manifest = path.join(dir, 'DataTable.manifest.json');
  fs.copyFileSync(path.join(packDir, 'ui/components/DataTable.json'), manifest);
  if (script === 'addpack') fs.rmSync(path.join(packDir, 'ui/components/DataTable.json'));
  for (const rel of mintedFiles) { const f = path.join(packDir, rel), d = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({ ...d, status: 'minted' }, null, 2) + '\n'); }
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: script, MOCK_COMPONENT_FILE: manifest, ...(status ? { MOCK_STATUS: status } : {}) } } } }, null, 2));
  return { reg, dir, packDir };
}

const pinFromSidebar = async (page, reg) => {
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('#sbBody .clause').getByRole('button', { name: 'Pin' }).first().click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/pack/components/Button.json'))).toBe(true);
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').length).toBe(1);
};

const askCompose = async page => {
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Compose the orders screen');
  await page.locator('#agSend').click();
};

test('Compose adds the missing DataTable to the pack from the project: one card, Approve writes it bound, re-pins, and the spec passes', async () => {
  test.setTimeout(120000);
  const { reg, packDir } = await oneFlowProject();
  session = await launch(reg);
  const { page } = session;
  await pinFromSidebar(page, reg);
  const src = path.join(packDir, 'ui/components/DataTable.json'), pinned = path.join(reg, 'ui/pack/components/DataTable.json');
  expect(fs.existsSync(pinned)).toBe(false);
  await askCompose(page);
  // The spec that needs DataTable is refused first, and the words say it is all here.
  await expect(page.locator('#agent')).toContainText("'DataTable' is not in the catalogue");
  await expect(page.locator('#agent')).toContainText('ask the agent to add the real component to the pack');
  const card = page.locator('#agent .agcard');
  await expect(card.getByText('Add DataTable to the pack acme-ui')).toBeVisible();
  await expect(card).toContainText('Approve means you');
  await expect(card).toContainText('written to the pack folder acme-ui as bound, and the pack is re-pinned here');
  await expect(card).toContainText('The pack folder is its own repo');
  expect(fs.existsSync(src)).toBe(false);       // nothing is written until Approve
  expect(fs.existsSync(pinned)).toBe(false);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.existsSync(src) && JSON.parse(fs.readFileSync(src, 'utf8')).status).toBe('bound');
  await expect.poll(() => fs.existsSync(pinned) && fs.readFileSync(pinned, 'utf8')).toBe(fs.readFileSync(src, 'utf8'));
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').length).toBe(2);
  // The next read_ui_pack sees it, so the same spec now mints behind its own card.
  await expect(page.locator('#agent .agcard table.uispec')).toBeVisible();
  await expect(page.locator('#agent')).toContainText('commit');
  await page.locator('#agent .agcard:has(table.uispec)').getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/specs/orders.json'))).toBe(true);
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(page.locator('#sbBody .clause', { hasText: 'orders.json' })).toHaveCount(0);
});

test('a pack that changed while the card was open is refused on Approve: nothing is written or re-pinned', async () => {
  test.setTimeout(120000);
  const { reg, packDir } = await oneFlowProject();
  session = await launch(reg);
  const { page } = session;
  await pinFromSidebar(page, reg);
  await askCompose(page);
  const card = page.locator('#agent .agcard');
  await expect(card.getByText('Add DataTable to the pack acme-ui')).toBeVisible();
  const pinned = path.join(reg, 'ui/pack/components/Button.json'), pinnedBefore = fs.readFileSync(pinned, 'utf8');
  const button = path.join(packDir, 'ui/components/Button.json');   // another person's change arrives, for example with a pull
  const doc = JSON.parse(fs.readFileSync(button, 'utf8'));
  fs.writeFileSync(button, JSON.stringify({ ...doc, states: [...(doc.states || [])].reverse(), status: doc.status === 'bound' ? 'minted' : 'bound' }, null, 2) + '\n');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => page.evaluate(() => chat().items.filter(i => i.name === 'add_pack_component').map(i => i.result || '').join('|'))).toMatch(/changes you have not seen\. Nothing was written/);
  expect(fs.existsSync(path.join(packDir, 'ui/components/DataTable.json'))).toBe(false);
  expect(fs.readFileSync(pinned, 'utf8')).toBe(pinnedBefore);
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').length).toBe(1);
});

test('Declining the pack card writes nothing: no source file, no ui/pack file, no new pin', async () => {
  test.setTimeout(120000);
  const { reg, packDir } = await oneFlowProject();
  session = await launch(reg);
  const { page } = session;
  await pinFromSidebar(page, reg);
  const before = fs.readdirSync(path.join(reg, 'ui/pack/components')).sort(), srcBefore = fs.readdirSync(path.join(packDir, 'ui/components')).sort();
  await askCompose(page);
  const card = page.locator('#agent .agcard');
  await expect(card.getByText('Add DataTable to the pack acme-ui')).toBeVisible();
  await card.getByRole('button', { name: 'Decline' }).click();
  await expect(page.locator('#agent')).toContainText('The component was not added');
  expect(fs.readdirSync(path.join(packDir, 'ui/components')).sort()).toEqual(srcBefore);
  expect(fs.readdirSync(path.join(reg, 'ui/pack/components')).sort()).toEqual(before);
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').length).toBe(1);
  expect(fs.existsSync(path.join(reg, 'ui/specs/orders.json'))).toBe(false);
});

test('an agent that passes bound is refused before any card', async () => {
  test.setTimeout(120000);
  const { reg, packDir } = await oneFlowProject({ status: 'bound' });
  session = await launch(reg);
  const { page } = session;
  await pinFromSidebar(page, reg);
  await askCompose(page);
  await expect(page.locator('#agent')).toContainText('an agent never passes bound');
  await expect(page.locator('#agent .agcard:has-text("DataTable to the pack")')).toHaveCount(0);
  expect(fs.existsSync(path.join(packDir, 'ui/components/DataTable.json'))).toBe(false);
});

test('reloading the window opens the project whole: the pinned pack is still pinned', async () => {
  test.setTimeout(120000);
  const { reg } = await oneFlowProject({ script: 'none' });
  session = await launch(reg);
  const { page } = session;
  await pinFromSidebar(page, reg);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!(A.ledger && Ui.latestPin(A.ledger)))).toBe(true);
  expect(errors).toEqual([]);
});

test('Bind all minted from the project binds in the pack folder and re-pins in one confirm', async () => {
  test.setTimeout(120000);
  const { reg, packDir } = await oneFlowProject({ script: 'none', mintedFiles: ['ui/components/Button.json', 'ui/components/DataTable.json'] });
  session = await launch(reg);
  const { page } = session;
  const asked = [];
  page.on('dialog', d => asked.push(d.message()));
  await pinFromSidebar(page, reg);
  const side = page.locator('#sbBody'), json = rel => JSON.parse(fs.readFileSync(path.join(packDir, rel), 'utf8'));
  await expect(side.getByText('not bound yet: bind it here')).toBeVisible();
  await expect(side.getByRole('button', { name: 'Bind all minted (2)' })).toBeVisible();
  await side.locator('.item', { has: page.locator('.id', { hasText: /^Button$/ }) }).getByRole('button', { name: 'Bind' }).click();
  await expect.poll(() => json('ui/components/Button.json').status).toBe('bound');
  expect(json('ui/components/DataTable.json').status).toBe('minted');
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').length).toBe(2);
  expect(JSON.parse(fs.readFileSync(path.join(reg, 'ui/pack/components/Button.json'), 'utf8')).status).toBe('bound');
  await expect(side.getByRole('button', { name: 'Bind all minted' })).toHaveCount(0);   // one left: its own Bind
  await side.getByRole('button', { name: 'Bind', exact: true }).first().click();
  await expect.poll(() => json('ui/components/DataTable.json').status).toBe('bound');
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'ui_pinned').length).toBe(3);
  expect(JSON.parse(fs.readFileSync(path.join(reg, 'ui/pack/components/DataTable.json'), 'utf8')).status).toBe('bound');
  expect(asked.some(m => /re-pins the pack/.test(m))).toBe(true);
});

// Fix: the flow asks about a UI it can infer instead of skipping acceptance criteria when nobody tagged the element.
function reactRegistry() {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.rmSync(path.join(reg, 'acceptance'), { recursive: true, force: true }); // these journeys are about the step while it is open
  const model = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"ASP.NET Core"', '"React SPA"'));
  fs.writeFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'id: QT-1\ntitle: A reseller can request a booking\nsource: ""\nversion: 1\nimages: ["mock.png"]\nelements: [Bookings API]\n');
  fs.mkdirSync(path.join(reg, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'pages/QT-1.md'), '---\nid: QT-1\ntitle: A reseller can request a booking\nversion: 1\n---\n# A reseller can request a booking\n\nA reseller requests a booking.\n');
  fs.mkdirSync(path.join(reg, 'test-scenarios'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'test-scenarios/QT-1-ts-01.yaml'), 'id: QT-1-ts-01\nrequirement: QT-1\ntitle: Booked\ngiven:\n  - a reseller\nwhen:\n  - they request a booking\nthen:\n  - it is priced\nby: qa\n');
  return { reg, model };
}

test('an untagged React element on a requirement with a mock-up stops Next at the tag prompt; approving the tag moves on to acceptance criteria', async () => {
  const { reg, model } = reactRegistry();
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const flow = page.locator('#sbBody .reqflow:has([data-req="QT-1"])');
  await expect(flow.locator('[data-flow="tagui"]')).toHaveText('Next: Tag Bookings API as UI?');
  await expect(flow.locator('[data-flow="noui"]')).toHaveText('No UI here');
  await expect(flow.getByText('work item')).toHaveCount(0);
  await flow.locator('[data-flow="tagui"]').click();
  // The same approval card as any model write: a diff, and nothing is written until Approve.
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('"React SPA" "UI"');
  expect(fs.readFileSync(model, 'utf8')).not.toContain('"UI"');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.readFileSync(model, 'utf8')).toContain('"React SPA" "UI"');
  await expect(flow.locator('[data-flow="writeacc"]')).toHaveText('Next: Write acceptance criteria');
  await expect(flow.locator('[data-flow="tagui"]')).toHaveCount(0);
  await expect(flow.locator('.flowdot[title^="acceptance criteria"]')).toHaveText('○');
  // The card is settled and the step moved on without a reload: no tag prompt, the acceptance dot is still open, and No UI here is gone.
  await expect(card.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(flow.locator('[data-flow="noui"]')).toHaveCount(0);
  // Never click Next here: with the default ACP agents offered it would start a real agent.
});

test('No UI here records ui: none on the requirement; the acceptance step stays open and asks for non-UI criteria', async () => {
  const { reg } = reactRegistry();
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const flow = page.locator('#sbBody .reqflow:has([data-req="QT-1"])');
  await flow.locator('[data-flow="noui"]').click();
  await page.locator('#agent .agcard').getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'utf8')).toContain('ui: none');
  const open = flow.locator('.flowdot[title^="acceptance criteria"]');
  await expect(open).toHaveCount(1);
  await expect(open).not.toHaveClass(/skipped/);
  await expect(flow.locator('[data-flow="writeacc"]')).toHaveText('Next: Write acceptance criteria');
});

// U1: the screen-spec step. A requirement with a UI element always shows where its screen spec stands.
test('no UI pack: the screen spec step shows, Not for this one records screen_spec: none, and test scenarios are offered next', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const model = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"ASP.NET Core" {', '"ASP.NET Core" "UI" {'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const flow = page.locator('#sbBody .reqflow:has([data-req="QT-1"])');
  // Acceptance criteria are written; with no pack and no UI pack registry listed the first action is to set one up, said plainly.
  await expect(flow.locator('[data-flow="uipack"]')).toHaveText('Next: Set up a UI pack');
  await expect(flow.locator('[data-flow="noscreen"]')).toHaveText('Not for this one');
  await expect(flow.locator('[data-flow="noscreen"]')).toHaveClass(/gapalt/);
  await expect(flow.locator('.flowdot[title^="screen spec"]')).toHaveText('○');
  // The Gaps card shows one row for the missing pack, and no row per screen.
  const gaps = page.locator('#sbBody [data-gaps="QT-1"]');
  await expect(gaps.locator('[data-gap="uipack"]')).toContainText('No UI pack pinned');
  await expect(gaps.locator('[data-gap^="screen:"]')).toHaveCount(0);
  await flow.locator('[data-flow="noscreen"]').click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('screen_spec: none');
  expect(fs.readFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'utf8')).not.toContain('screen_spec');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'utf8')).toContain('screen_spec: none');
  const dot = flow.locator('.flowdot[title^="screen spec"]');
  await expect(dot).toHaveClass(/skipped/);
  await expect(flow).toContainText('screen spec skipped: recorded: no screen spec');
  await expect(flow.locator('[data-flow="writescn"]')).toHaveText('Next: Write test scenarios');
  await expect(flow.locator('[data-flow="uipack"]')).toHaveCount(0);
  await expect(gaps.locator('[data-gap="uipack"]')).toHaveCount(0);
});

// Bind in a kind: ui registry: minted components and templates are listed in Explorer, bound by a person, one or all.
test('a UI pack registry lists its minted components and templates; Bind and Bind all change only status', async () => {
  const { reg } = copyRegistry('fixtures/ui-pack-registry');
  const file = rel => path.join(reg, rel), json = rel => JSON.parse(fs.readFileSync(file(rel), 'utf8'));
  const minted = ['ui/components/Button.json', 'ui/components/DataTable.json', 'ui/components/FilterBar.json', 'ui/templates/list-detail.json'];
  const before = {};
  for (const rel of minted) { const d = json(rel); before[rel] = d; fs.writeFileSync(file(rel), JSON.stringify({ ...d, status: 'minted' }, null, 2) + '\n'); }
  fs.writeFileSync(file('ui/components/Broken.json'), '{');
  const { status: _s, ...noStatus } = json('ui/components/Select.json'); fs.writeFileSync(file('ui/components/Select.json'), JSON.stringify(noStatus, null, 2) + '\n');
  session = await launch(reg, { ready: page => page.locator('#shell.kind-ui') });
  const { page } = session;
  const side = page.locator('#sbBody'), row = name => side.locator('.item', { has: page.locator('.id', { hasText: new RegExp(`^${name}$`) }) });
  await expect(side.getByText('Bind means you accept')).toBeVisible();
  await expect(row('Button').locator('.tag.minted')).toHaveText('minted');
  await expect(row('MetricCard').locator('.tag.bound')).toHaveText('bound');
  await expect(row('MetricCard').getByRole('button', { name: 'Bind' })).toHaveCount(0);
  await expect(row('Broken')).toContainText('does not parse');
  await expect(row('Broken').locator('.tag')).toHaveText(['component', 'unreadable']);
  await expect(row('Select').locator('.tag').last()).toHaveText('no status');
  await expect(row('Select')).toContainText('schema');
  await expect(row('Select')).toContainText('Ask the agent to mint it again (same name)');
  await expect(row('Select').getByRole('button', { name: 'Bind' })).toHaveCount(0);
  await expect(side.getByRole('button', { name: 'Bind all minted (4)' })).toBeVisible();
  await row('Button').getByRole('button', { name: 'Bind' }).click();
  await expect.poll(() => json('ui/components/Button.json').status).toBe('bound');
  expect(json('ui/components/Button.json')).toEqual({ ...before['ui/components/Button.json'], status: 'bound' });
  expect(json('ui/components/DataTable.json').status).toBe('minted');
  await expect(side.getByRole('button', { name: 'Bind all minted (3)' })).toBeVisible();
  await side.getByRole('button', { name: 'Bind all minted (3)' }).click();
  await expect.poll(() => minted.map(rel => json(rel).status)).toEqual(['bound', 'bound', 'bound', 'bound']);
  for (const rel of minted) expect(json(rel)).toEqual({ ...before[rel], status: 'bound' });
  expect(fs.readFileSync(file('ui/components/Broken.json'), 'utf8')).toBe('{');
  await expect(side.getByRole('button', { name: /Bind all minted/ })).toHaveCount(0);
});

test('a UI pack registry with no components yet says so and points at Catalogue', async () => {
  const { reg } = copyRegistry('fixtures/ui-pack-registry');
  fs.rmSync(path.join(reg, 'ui'), { recursive: true });
  session = await launch(reg, { ready: page => page.locator('#shell.kind-ui') });
  await expect(session.page.locator('#sbBody')).toContainText('No components or templates yet. Catalogue mints them');
});

test('a UI pack is pinned: the screen spec step walks compose, render previews, approve and bind, in that order', async () => {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), path.join(dir, 'ui-pack-registry'), { recursive: true });
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', factory: fakeFactory(dir) }, null, 2));
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('app = softwareSystem "Bordereaux app"', 'app = softwareSystem "Bordereaux app" {\n      list = container "BordereauxList" "" "" "UI" {\n      properties {\n        "d.code" "src/**"\n        "d.risk" "low"\n      }\n    }\n    }'));
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  const specFile = path.join(reg, 'ui/specs/bordereaux.json'), spec = fs.readFileSync(specFile);
  fs.rmSync(specFile); // no screen spec yet
  fs.mkdirSync(path.join(reg, 'acceptance'), { recursive: true }); fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'acceptance/AC-1.yaml'), 'id: AC-1\nrequirement: R-1\nelement: BordereauxList\nstates: [ready, loading, empty, error]\ncases:\n' + ['ready', 'loading', 'empty', 'error'].map(st => `  - { state: ${st}, given: g, then: t }`).join('\n') + '\n');
  fs.writeFileSync(path.join(reg, 'requirements/R-1.yaml'), 'id: R-1\ntitle: See received bordereaux\nsource: ""\nversion: 1\nelements: [BordereauxList]\n');
  session = await launch(reg);
  await session.app.evaluate(() => { global.designcE2eDialog = () => ({ response: 0 }); });   // approve the program prompt: these buttons now run it
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const flow = page.locator('#sbBody .reqflow:has([data-req="R-1"])');
  // 0. A UI pack registry is listed but nothing is pinned: Pin comes first, not Set up.
  await expect(flow.locator('[data-flow="pinui"]')).toHaveText('Next: Pin the UI pack');
  await expect(flow.locator('[data-flow="uipack"]')).toHaveCount(0);
  await flow.locator('[data-flow="pinui"]').click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/pack/components/Button.json'))).toBe(true);
  // 1. The pack is pinned and no spec draws the element: compose, naming the screen's element.
  await expect(flow.locator('[data-flow="compose"]')).toHaveText('Next: Compose the screen spec for BordereauxList');
  await expect(flow.locator('[data-flow="uipack"], [data-flow="pinui"]')).toHaveCount(0);
  await flow.locator('[data-flow="compose"]').click();
  await expect(page.locator('#agInput')).toHaveValue('Compose the spec for the screen of BordereauxList');
  // 2. A spec exists: render the previews.
  fs.writeFileSync(specFile, spec);
  await expect(flow.locator('[data-flow="uirender"]')).toHaveText('Next: Render previews for bordereaux');
  await flow.locator('[data-flow="uirender"]').click();
  await expect(page.locator('#panelBody pre')).toContainText('preview --registry');
  // 3. The Factory renders (a ledger row and files stand in for it): approve and bind is next, and it is the person's.
  const sha = b => require('crypto').createHash('sha256').update(b).digest('hex');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const pv = path.join(reg, 'ui/previews/bordereaux'), hashes = {};
  fs.mkdirSync(path.join(pv, 'placements'), { recursive: true });
  for (const st of ['ready', 'loading', 'empty', 'error', 'filtered']) { const f = `${st}-chromium-linux.png`; fs.writeFileSync(path.join(pv, f), Buffer.concat([PNG, Buffer.from(st === 'error' ? 'empty' : st)])); hashes[f] = sha(fs.readFileSync(path.join(pv, f))); }
  fs.writeFileSync(path.join(pv, 'placements/ready__header-chromium-linux.png'), PNG); hashes['placements/ready__header-chromium-linux.png'] = sha(PNG);
  fs.appendFileSync(path.join(reg, 'ledger/designc.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'e2e-ui-rendered', ts: Date.now() - 60000, by: 'factory', kind: 'ui_preview_rendered', screen: 'bordereaux', spec_hash: sha(fs.readFileSync(specFile)), files: hashes, image: 'ready-chromium-linux.png' }) + '\n');
  await expect(flow.locator('[data-flow="uiapprove"]')).toHaveText('Next: Approve and bind bordereaux');
  const said = []; page.on('dialog', d => said.push(d.message()));
  await flow.locator('[data-flow="uiapprove"]').click();
  await expect.poll(() => said.join()).toContain('These states have identical pictures: empty and error. Check that is what you want: a person could not tell them apart.');
  await expect.poll(() => JSON.parse(fs.readFileSync(specFile, 'utf8')).status).toBe('bound');
  // 4. Done: the step is a filled dot, and test scenarios are next.
  await expect(flow.locator('.flowdot[title^="screen spec"]')).toHaveText('●');
  await expect(flow.locator('[data-flow="writescn"]')).toHaveText('Next: Write test scenarios');
});

test('Composing a screen with no UI pack shows a notice with the one right button, and none once the pack is pinned', async () => {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), path.join(dir, 'ui-pack-registry'), { recursive: true });
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  session = await launch(reg);
  const { page } = session;
  const notice = page.locator('#agNotice');
  // A chat without the compose-screen skill never shows it.
  await page.evaluate(() => { toggleAgent(true); renderAgent(); });
  await expect(notice).toBeHidden();
  // A UI pack registry is listed but not pinned: Pin.
  await page.evaluate(() => composeScreen('Bookings API'));
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Composing a screen needs a pinned UI pack');
  await expect(notice.getByRole('button')).toHaveText('Pin the UI pack');
  await shot(page, 'compose-notice');
  // Nothing was sent to the agent.
  expect(await page.evaluate(() => chat().items.length)).toBe(0);
  // Clearing the skill from the box takes the notice away.
  await page.evaluate(() => { $('#agInput').dataset.skills = ''; renderComposeNotice(); });
  await expect(notice).toBeHidden();
  await page.evaluate(() => composeScreen('Bookings API'));
  await expect(notice).toBeVisible();
  // Pin it: the notice goes.
  await page.evaluate(() => { window.confirm = () => true; });
  await notice.getByRole('button').click();
  await expect(notice).toBeHidden();
});

test('Composing a screen with no UI pack and none listed offers to set one up, on the way in from a screen too', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  session = await launch(reg);
  const { page } = session;
  await page.evaluate(() => composeScreen('Bookings API'));
  const notice = page.locator('#agNotice');
  await expect(notice.getByRole('button')).toHaveText('Set up a UI pack');
  await expect(page.locator('#agInput')).toHaveValue('Compose the spec for the screen of Bookings API');
});

// UG012 beside a one-click fix: the source of a pack component shows it is a modal, so Mark as modal offers the manifest change behind the usual card.
// Once for a single codebase, once for a project split into repos (paths start with the repo's key and there may be no `codebase`).
for (const [shape, cfg, file] of [['one codebase', { codebase: '../app' }, 'src/Dialog.tsx'], ['split repos', { codebase: undefined, repos: { Web: '../app' } }, 'Web/src/Dialog.tsx']]) test(`UG012 suggests Mark as modal from the component source (${shape}): one card, Approve writes provides modal and the warning goes`, async () => {
  test.setTimeout(120000);
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  const packDir = path.join(dir, 'ui-pack-registry');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), packDir, { recursive: true });
  const button = JSON.parse(fs.readFileSync(path.join(packDir, 'ui/components/Button.json'), 'utf8'));
  const dlg = path.join(packDir, 'ui/components/Dialog.json');
  fs.writeFileSync(dlg, JSON.stringify({ ...button, name: 'Dialog', description: 'A dialog that asks first.', source: { path: file } }, null, 2) + '\n');
  fs.mkdirSync(path.join(dir, 'app/src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app/src/Dialog.tsx'), '// a dialog\nexport const Dialog = () => (\n  <div role="dialog" aria-modal="true">x</div>\n);\n');
  const spec = JSON.parse(fs.readFileSync(path.join(reg, 'ui/specs/bordereaux.json'), 'utf8'));
  fs.writeFileSync(path.join(reg, 'ui/specs/confirm-popup.json'), JSON.stringify({ screen: 'confirm-popup', component: 'ConfirmPopup', intent: 'Ask before a change.', ticket: spec.ticket, template: 'popover-form', data: {}, host: { screen: 'bordereaux', anchor: 'hdr', mode: 'modal' }, slots: {} }, null, 2));
  fs.rmSync(path.join(reg, 'ui/pack'), { recursive: true });
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), ...cfg }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await pinFromSidebar(page, reg);
  const sidebar = page.locator('#sbBody');
  await expect(sidebar.locator('[data-ug="UG012"]').first()).toBeVisible();
  const sug = sidebar.locator('[data-mm="Dialog"]').first();   // the UI list is drawn twice in this sidebar, as UG012 itself is
  await expect(sug).toContainText(`${file}:3`);
  await expect(sug).toContainText('role dialog');
  await sug.getByRole('button', { name: 'Mark as modal' }).click();
  const card = page.locator('#agent .agcard');
  await expect(card.getByText('Change Dialog in the pack acme-ui')).toBeVisible();
  await expect(card).toContainText('Escape');
  await expect(card).toContainText('provides');
  expect(JSON.parse(fs.readFileSync(dlg, 'utf8')).provides).toBeUndefined();   // nothing is written before Approve
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => JSON.parse(fs.readFileSync(dlg, 'utf8')).provides).toEqual(['modal']);
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(reg, 'ui/pack/components/Dialog.json'), 'utf8')).provides).toEqual(['modal']);
  await expect(sidebar.locator('[data-ug="UG012"]')).toHaveCount(0);
  await expect(sidebar.locator('[data-mm]')).toHaveCount(0);
});

test('Set up: the popup-file switch writes ui.layout "own", and the popup row shows its planned file only while it is on', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const model = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"ASP.NET Core" {', '"ASP.NET Core" "UI" {'));
  fs.mkdirSync(path.join(reg, 'ui/specs'), { recursive: true });
  const base = { template: 't', slots: {}, status: 'planned' };
  fs.writeFileSync(path.join(reg, 'ui/specs/bookings.json'), JSON.stringify({ ...base, screen: 'bookings', component: 'Bookings API', file: 'src/bookings/BookingsPage.tsx' }));
  fs.writeFileSync(path.join(reg, 'ui/specs/renew.json'), JSON.stringify({ ...base, screen: 'renew', component: 'RenewDialog', host: { screen: 'bookings', anchor: 'a', mode: 'modal' } }));
  session = await launch(reg);
  const { page } = session;
  const cfgFile = path.join(reg, 'designc.json'), cfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const row = page.locator('#sbBody .item:has([data-open="ui/specs/renew.json"])');
  await expect(row.locator('[data-ug-layout]')).toContainText('src/bookings/RenewDialog.tsx');
  await page.evaluate(() => openSetup());
  await page.getByRole('checkbox', { name: 'designc chooses the file for each popup' }).uncheck();
  await page.locator('[data-su-save]').click();
  await expect.poll(() => cfg().ui).toEqual({ layout: 'own' });
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(row.locator('[data-ug-layout]')).toHaveCount(0);
  await page.evaluate(() => openSetup());
  await page.getByRole('checkbox', { name: 'designc chooses the file for each popup' }).check();
  await page.locator('[data-su-save]').click();
  await expect.poll(() => cfg().ui).toBeUndefined();
});
