// Helpers the e2e journeys share across files (moved verbatim from the former journeys.spec.js).
const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { APP } = require('./helpers');

// The wizard at a step, reached the way a person does: Work, the item's card, the rail.
async function wizardAt(page, id, stepName) {
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await page.locator(`[data-workitem="${id}"]`).getByRole('button', { name: 'Open wizard' }).click();
  await page.locator('.wz-rail-step', { hasText: stepName }).click();
  await expect(page.locator(`[data-wizard="${id}"]`)).toBeVisible();
}

const typedMode = panel => panel.getByRole('button', { name: 'Advanced: type a node yourself' }).click();

// the guided card's way out to the typed editor
const fareItem = (reg, id = 'W-fare') => {
  fs.mkdirSync(path.join(reg, 'work'), { recursive: true });
  fs.writeFileSync(path.join(reg, `work/${id}.yaml`), `id: ${id}\ntitle: Filter fares by discount code\nkind: feature\nrequirement: FARE-1\nelements: [Shop.Api]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n`);
};

const lspMarkers = (page, owner, rel) => page.evaluate(([o, r]) => monaco.editor.getModelMarkers({ owner: o }).filter(m => m.resource.path === '/' + r)
  .map(m => [m.startLineNumber, m.severity, String(m.code && m.code.value !== undefined ? m.code.value : m.code)]), [owner, rel]);

const NO_PRESETS = { claude: { enabled: false }, codex: { enabled: false }, gemini: { enabled: false }, copilot: { enabled: false } };

// F6: on the canvas the person changes an element's details and its parent in a few keystrokes, never through a form.
const openCanvas = async page => {
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();
  await expect(page.locator('.dcv-node').first()).toBeVisible({ timeout: 15000 });
};

const pickNode = async (page, name) => { await page.locator('.dcv-node', { hasText: name }).first().click(); await expect(page.locator('.dcv-inspector [data-field="name"]')).toHaveValue(name); };

// C7b: the data level on the code map. A data model (dbt) is read beside an API that calls one of its procedures; a unit touches a
// staging model from the data level, and the marts downstream of it are drawn as affected. Invented fixtures only.
function dataRegistry(parts, { withModel = true } = {}) {
  const { execFileSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'designc-e2e-data-'));
  const reg = path.join(dir, 'registry'), code = path.join(dir, 'codebase');
  fs.mkdirSync(path.join(reg, 'model'), { recursive: true });
  for (const p of parts) fs.cpSync(path.join(APP, p), path.join(code, path.basename(p)), { recursive: true });
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', codebase: '../codebase' }));
  fs.writeFileSync(path.join(reg, 'model/workspace.dsl'), 'workspace "Shop" {\n  model {\n    shop = softwareSystem "Shop" {\n      api = container "Shop Api" "" "Node"\n    }\n  }\n}\n');
  for (const d of ['work', 'landings', 'changes', 'ledger']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-a.yaml'), 'id: W-a\ntitle: Fix order status\nkind: feature\nelements: [Shop Api]\ndone_when:\n  - gate: "true"\n');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - item: W-a\nstatus: open\n');
  git('add', '-A'); git('commit', '-q', '-m', 'the change');
  return { dir, reg };
}

// Data source references: a Set up row of type "Data source", read for its data model only, shown read-only on the Data tab.
const SHOTS = process.env.DESIGNC_SHOTS || '';

const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

module.exports = { wizardAt, typedMode, fareItem, lspMarkers, NO_PRESETS, openCanvas, pickNode, dataRegistry, SHOTS, shot };
