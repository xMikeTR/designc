// Small UI fixes: activity bar order and hidden views, Edit on canvas, preview thumbnails at full size, render-again warning.
// Each test runs on a fresh copy of a registry (helpers.js). No agent or model is started.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const SHOT = process.env.SMALL_FIXES_SHOT;

test('Explorer is the first icon, and Deployment and Agent topology show only when the model has them', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  session = await launch(reg);
  const { page } = session;
  const bar = page.locator('#activity');
  await expect(bar.locator('button').first()).toHaveAttribute('data-act', 'explorer');
  const dep = bar.locator('[data-act="deployment"]'), topo = bar.locator('[data-act="topology"]');
  await expect(dep).toBeHidden();
  await expect(topo).toBeHidden();
  // The menus still open them: the view says why it is empty, and nothing breaks.
  await page.evaluate(() => showActivity('topology'));
  await expect(page.locator('#special')).toContainText('No element in this model is an agent');
  await expect(topo).toBeVisible();   // open, so its icon stays
  await page.evaluate(() => showActivity('explorer'));
  await expect(topo).toBeHidden();
  // The model gains a deployment and an agent: both icons appear, with no restart.
  const dsl = path.join(reg, 'model/workspace.dsl');
  const before = fs.readFileSync(dsl, 'utf8');
  fs.writeFileSync(dsl, before
    .replace('reseller = person "Reseller"', 'reseller = person "Reseller"\n    bot = softwareSystem "Bot" {\n      properties {\n        "d.agent.autonomy" "approve-writes"\n      }\n    }')
    .replace(/\n  \}\n\}\s*$/, '\n  live = deploymentEnvironment "Live" {\n    node = deploymentNode "Box" {\n      containerInstance api\n    }\n  }\n  }\n}\n'));
  await expect(dep).toBeVisible();
  await expect(topo).toBeVisible();
  if (SHOT) await page.screenshot({ path: SHOT, clip: { x: 0, y: 0, width: 1280, height: 720 } });
  // And it goes again when the model loses them.
  fs.writeFileSync(dsl, before);
  await expect(dep).toBeHidden();
  await expect(topo).toBeHidden();
});

test('Edit on canvas in the C4 sheet header opens the same view as the Canvas icon', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  session = await launch(reg);
  const { page } = session;
  const btn = page.locator('#sheetCanvas');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText('Edit on canvas');
  await expect(page.locator('#sheetClose')).toBeInViewport();   // the header still fits its buttons
  if (SHOT) await page.screenshot({ path: SHOT.replace(/\.png$/, '-c4.png'), clip: { x: 0, y: 0, width: 1280, height: 720 } });
  await btn.focus(); await page.keyboard.press('Enter');   // keyboard reachable
  await expect(page.locator('.dcv-node').first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('[data-mm-legend]')).toHaveCount(0);   // no code map: the classic canvas
});

test('a closed C4 sheet stays closed on the next start', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const userData = fs.mkdtempSync(path.join(require('os').tmpdir(), 'designc-e2e-ud-'));
  fs.writeFileSync(path.join(userData, 'state.json'), JSON.stringify({ trustAllFolders: true }));
  session = await launch(reg, { userData });
  await expect(session.page.locator('#sheetClose')).toBeVisible();   // open on a first start
  await session.page.locator('#sheetClose').click();
  await expect(session.page.locator('#editors')).toHaveClass(/nosheet/);
  await session.app.close();
  session = await launch(reg, { userData });
  await expect(session.page.locator('#editors')).toHaveClass(/nosheet/);
  await expect(session.page.locator('#sheetClose')).toBeHidden();
});

test('with a code map, Edit on canvas opens the merged map', async () => {
  test.setTimeout(180000);
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map', exact: true }).click();
  await page.locator('[data-a="extract"]').first().click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  await page.getByRole('button', { name: 'Explorer', exact: true }).click();
  await page.evaluate(() => { activate(null); });
  await page.locator('#sheetCanvas').click();
  await expect(page.locator('[data-mm-legend]')).toBeVisible({ timeout: 15000 });
});

// A screen with a spec, rendered previews and the ledger row the Factory writes for them.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
// A made-up Factory for the e2e: it prints its arguments and exits 0, so no real Factory is ever started.
function fakeFactory(dir) { const f = path.join(dir, 'fake-factory.sh'); fs.writeFileSync(f, '#!/bin/sh\necho "fake factory $@"\nexit 0\n', { mode: 0o755 }); return f; }
async function withPreviews({ rendered = 'current', states = ['ready', 'empty'], alike = [], cfg = {} } = {}) {
  const { reg, dir } = copyRegistry('fixtures/ui-project');
  fs.cpSync(path.join(__dirname, '..', 'fixtures/ui-pack-registry'), path.join(dir, 'ui-pack-registry'), { recursive: true });
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', factory: fakeFactory(dir), ...cfg }, null, 2));
  const specFile = path.join(reg, 'ui/specs/bordereaux.json');
  const pv = path.join(reg, 'ui/previews/bordereaux'), files = {};
  fs.mkdirSync(pv, { recursive: true });
  for (const st of states) { const f = `${st}-chromium-linux.png`; fs.writeFileSync(path.join(pv, f), Buffer.concat([PNG, Buffer.from(alike.includes(st) ? 'same' : st)])); files[f] = sha(fs.readFileSync(path.join(pv, f))); }
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  fs.appendFileSync(path.join(reg, 'ledger/designc.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'e2e-sf-rendered', ts: Date.now() - 60000, by: 'factory', kind: 'ui_preview_rendered', screen: 'bordereaux', spec_hash: rendered === 'current' ? sha(fs.readFileSync(specFile)) : 'old', files, image: 'ready-chromium-linux.png' }) + '\n');
  session = await launch(reg);
  await session.app.evaluate(() => { global.designcE2eDialog = () => ({ response: 0 }); });   // Render previews now runs the Factory: approve the program prompt
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  return { page, reg };
}

test('clicking a preview thumbnail opens it full size, by keyboard too, and Escape closes it', async () => {
  const { page } = await withPreviews();
  const thumb = page.locator('#sbBody [data-uizoom]').first();
  await expect(thumb).toBeVisible();
  await thumb.focus(); await page.keyboard.press('Enter');
  const box = page.locator('.imgbox');
  await expect(box.getByRole('dialog')).toBeVisible();
  await expect(box.locator('img')).toHaveAttribute('src', /^data:image\/png/);
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(thumb).toBeFocused();
  await thumb.click();
  await expect(box).toHaveCount(1);
  await box.getByRole('button', { name: 'Close' }).click();
  await expect(box).toHaveCount(0);
});

// A screen with several states: each can be picked by name and seen alone; identical pictures say so.
test('previews of one screen: pick a state by name, step with the buttons and the arrow keys, and see which states look the same', async () => {
  const { page } = await withPreviews({ states: ['ready', 'editing', 'invalid'], alike: ['editing', 'invalid'] });
  const side = page.locator('#sbBody');
  await expect(side.locator('[data-uisame]')).toHaveText(['Looks the same as invalid', 'Looks the same as editing']);
  await expect(side.locator('figcaption', { hasText: 'ready' }).locator('[data-uisame]')).toHaveCount(0);
  await side.locator('[data-uizoom]', { hasText: '' }).nth(0).focus();
  await page.getByRole('button', { name: 'Open invalid of bordereaux full size' }).click();
  const box = page.locator('.imgbox'), name = box.locator('[data-iz-name]');
  await expect(name).toContainText('invalid'); await expect(name).toContainText('2 of 3');
  await expect(box.locator('[data-iz-same]')).toHaveText('Looks the same as editing');
  await box.getByRole('group', { name: 'States of bordereaux' }).getByRole('button', { name: 'ready' }).click();
  await expect(name).toContainText('ready'); await expect(name).toContainText('3 of 3'); await expect(box.locator('[data-iz-same]')).toBeHidden();
  await expect(box.locator('img')).toHaveAttribute('alt', 'bordereaux: ready');
  await box.getByRole('button', { name: 'Next' }).click();                                // wraps
  await expect(name).toContainText('editing'); await expect(box.locator('[data-iz-same]')).toHaveText('Looks the same as invalid');
  await page.keyboard.press('ArrowRight'); await expect(name).toContainText('invalid');
  await page.keyboard.press('ArrowLeft'); await expect(name).toContainText('editing');
  await page.keyboard.press('ArrowLeft'); await expect(name).toContainText('ready');
  await box.getByRole('button', { name: 'Previous' }).click(); await expect(name).toContainText('invalid');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'preview-states-viewer.png') });
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'preview-states-list.png') });
  await expect(page.getByRole('button', { name: 'Open invalid of bordereaux full size' })).toBeFocused();
});

test('Render previews asks first when the spec is the one last rendered, and renders when you say yes', async () => {
  const { page } = await withPreviews();
  const asked = [];
  page.removeAllListeners('dialog');
  let answer = false;
  page.on('dialog', d => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  const render = page.locator('#sbBody [data-uirender="bordereaux"]');
  await render.click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('has not changed since the previews were last rendered');
  await page.waitForTimeout(500);
  await expect(page.locator('#panelBody')).not.toContainText('preview --registry');   // No: nothing run
  answer = true;
  await render.click();
  await expect(page.locator('#panelBody pre')).toContainText('preview --registry');       // Yes: it renders again
});

test('Render previews does not ask when the spec changed since the last render', async () => {
  const { page } = await withPreviews({ rendered: 'old' });
  const asked = [];
  page.removeAllListeners('dialog');
  page.on('dialog', d => { asked.push(d.message()); return d.dismiss(); });
  await page.locator('#sbBody [data-uirender="bordereaux"]').click();
  await expect(page.locator('#panelBody pre')).toContainText('preview --registry');
  expect(asked).toEqual([]);
});

test('Render previews renders the new app (the UI repo designc.json names), not the codebase', async () => {
  const { page } = await withPreviews({ rendered: 'old', cfg: { repos: { Ui: '../new-ui' }, ui: { repo: 'Ui' } } });
  page.removeAllListeners('dialog');
  page.on('dialog', d => d.dismiss());
  await page.locator('#sbBody [data-uirender="bordereaux"]').click();
  const out = page.locator('#panelBody pre');
  await expect(out).toContainText('new-ui');
  await expect(out).toContainText('--designc');
  await expect(out).not.toContainText(/--repo \S*\/app\b/);
});
