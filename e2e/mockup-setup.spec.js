// "Set up real components" (renderer/mockupsetupview.js): detect a vite app, add the preview page and the vite line through approval
// cards, save the address into designc.json, and check it against a throwaway dev server. Not @critical: a draft view, not a gate path.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, cleanup } = require('./helpers');

let session, srv;
test.afterEach(async () => { if (session) await session.app.close(); session = null; if (srv) await new Promise(r => srv.close(r)); srv = null; cleanup(); });

const REGISTRY = 'export const components = {\n  PageHeader: 1, MetricCard: 1, FilterBar: 1, DataTable: 1, DetailPanel: 1, Button: 1, Select: 1, TextField: 1,\n};\nexport const layouts = {};\n';
const VITE = 'import { defineConfig } from "vite";\nexport default defineConfig({\n  plugins: [],\n  server: { port: __PORT__ },\n});\n';

test('user can set up real components: add the preview page, the vite line, the address, and see the check go red then green', async () => {
  // A dev server that serves the page, and sends the CORS header for the sandbox's origin only when told to.
  let cors = false;
  srv = http.createServer((req, res) => {
    if (req.url === '/ui-contract/preview/mockup.html') { res.setHeader('content-type', 'text/html'); return res.end('<html><script type="module" src="/@vite/client"></script><script type="module" src="./mockup-page.tsx"></script><script>addEventListener("message", e => { const d = e.data; if (d && d.type === "designc-mockup") parent.postMessage({ type: "mockup-rendered", revision: d.revision, state: d.state }, "*"); });</script></html>'); } // real Vite injects its client first; the page answers the relay's draw request
    if (req.url === '/@vite/client') { res.setHeader('access-control-allow-origin', '*'); res.setHeader('content-type', 'text/javascript'); return res.end('c'); }
    if (req.url === '/ui-contract/preview/mockup-page.tsx') { if (cors && req.headers.origin === 'null') res.setHeader('access-control-allow-origin', 'null'); res.setHeader('content-type', 'text/javascript'); return res.end('x'); }
    res.statusCode = 404; res.end('no');
  });
  await new Promise(r => srv.listen(0, r));
  const port = srv.address().port;

  const { dir, reg } = copyRegistry('fixtures/ui-registry');
  const appDir = path.join(dir, 'designc-ui-app');
  fs.mkdirSync(path.join(appDir, 'ui-contract', 'preview'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'shop', devDependencies: { vite: '5' } }));
  fs.writeFileSync(path.join(appDir, 'vite.config.ts'), VITE.replace('__PORT__', String(port)));
  fs.writeFileSync(path.join(appDir, 'ui-contract', 'preview', 'SpecPreview.tsx'), 'export {}');
  const kit = path.join(dir, 'kit');
  fs.mkdirSync(kit);
  for (const [f, t] of [['mockup.html', '<html><script type="module" src="./mockup-page.tsx"></script></html>'], ['mockup-page.tsx', 'page'], ['mockup-logic.ts', 'logic']]) fs.writeFileSync(path.join(kit, f), t);
  const m = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(m, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(m, 'spec.json'));

  session = await launch(reg);
  const { page, app } = session;
  await app.evaluate((_e, k) => { global.designcE2eDialog = () => ({ canceled: false, filePaths: [k] }); }, kit);
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  // No preview address yet: the toolbar offers the wizard instead of the checkbox.
  await expect(special.getByRole('checkbox', { name: /Real components/ })).toHaveCount(0);
  await special.getByRole('button', { name: 'Set up real components' }).click();
  await expect(special.locator('[data-ms-found]')).toContainText('1 Vite app');

  // 1 Add the preview page, through a card.
  await expect(special.getByRole('button', { name: 'Add the preview page' })).toBeDisabled();
  await special.getByRole('button', { name: 'Use another copy…' }).click();
  await expect(special.locator('[data-ms-kit]')).toContainText(kit);
  await special.getByRole('button', { name: 'Add the preview page' }).click();
  await page.getByRole('button', { name: 'Write the files' }).click();
  await expect.poll(() => fs.existsSync(path.join(appDir, 'ui-contract', 'preview', 'mockup-logic.ts'))).toBe(true);
  expect(fs.readFileSync(path.join(appDir, 'ui-contract', 'preview', 'mockup-page.tsx'), 'utf8')).toBe('page');
  await expect(special.getByRole('button', { name: 'Update the preview page' })).toBeVisible();

  // 2 The dev server: address saved into designc.json (default from the vite config's port), then the vite line through a card.
  const url = `http://localhost:${port}/ui-contract/preview/mockup.html`;
  await expect(special.getByLabel('Preview page address')).toHaveValue(url);
  await special.getByRole('button', { name: 'Save address' }).click();
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).ui?.preview?.url).toBe(url);
  expect(JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).ui.tsconfig).toBeTruthy(); // the rest is kept
  await special.getByRole('button', { name: 'Add it to vite.config.ts' }).click();
  await page.getByRole('button', { name: 'Write the file' }).click();
  await expect.poll(() => fs.readFileSync(path.join(appDir, 'vite.config.ts'), 'utf8')).toContain('cors: { origin: true }');
  await expect(special.getByRole('button', { name: 'Add it to vite.config.ts' })).toHaveCount(0); // done: the row keeps no button

  // 3 The agent is asked for the registry: the request lands in the chat box, nothing is sent.
  await special.getByRole('button', { name: 'Ask the agent to draft the registry' }).click();
  await expect(page.locator('#agInput')).toHaveValue(/ui-contract\/registry\.ts[\s\S]*propose_preview_file/);

  // 4 Check it: red (no CORS header), then green. The agent's draft is taken as written: the map is on disk.
  fs.mkdirSync(path.join(appDir, 'ui-contract'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'ui-contract', 'registry.ts'), REGISTRY);
  await special.getByRole('button', { name: 'Check it' }).click();
  await expect(special.locator('[data-ms-check=fail]')).toContainText('CORS');
  cors = true;
  await special.getByRole('button', { name: 'Check it' }).click();
  await expect(special.locator('[data-ms-check=ok]')).toContainText('Green');
  await special.getByRole('button', { name: 'Use real components' }).click();
  await expect(special.getByRole('checkbox', { name: /Real components/ })).toBeChecked();
});

test('an empty Mockups view is the one Real components checklist; with no codebase the kit row says why and the rest still works', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await expect(special).toContainText('never touches the model or the gate');
  await expect(special.locator('[data-ms-row]')).toHaveCount(9);
  // This registry's codebase folder is not on disk: said plainly, the kit row is blocked with that reason, and nothing offers a write.
  await expect(special).toContainText('The codebase folder was not found');
  await expect(special.locator('[data-ms-row=kit]')).toHaveAttribute('data-state', 'blocked');
  await expect(special.locator('[data-ms-row=kit]')).toContainText('The codebase folder was not found');
  await expect(special.locator('[data-ms-row=pack]')).toHaveAttribute('data-state', /todo|done/);
  await expect(special.locator('[data-ms-row=start]').getByRole('button', { name: 'New screen' })).toBeVisible();
  // The sidebar's entries open the same page.
  await expect(page.getByRole('button', { name: 'Set up real components' })).toBeVisible();
  await page.getByRole('button', { name: 'Setup checklist' }).click();
  await expect(special.locator('[data-ms-row]')).toHaveCount(9);
});

test('user can walk the Real components checklist in order: kit, address, cross-origin, component map, check', async () => {
  let cors = true;
  srv = http.createServer((req, res) => {
    if (req.url === '/ui-contract/preview/mockup.html') { res.setHeader('content-type', 'text/html'); return res.end('<html><script type="module" src="./mockup-page.tsx"></script></html>'); }
    if (req.url === '/ui-contract/preview/mockup-page.tsx') { if (cors && req.headers.origin === 'null') res.setHeader('access-control-allow-origin', 'null'); res.setHeader('content-type', 'text/javascript'); return res.end('x'); }
    res.statusCode = 404; res.end('no');
  });
  await new Promise(resolve => srv.listen(0, resolve));
  const port = srv.address().port;
  const { dir, reg } = copyRegistry('fixtures/ui-registry');
  const appDir = path.join(dir, 'designc-ui-app');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'shop', devDependencies: { vite: '5' } }));
  fs.writeFileSync(path.join(appDir, 'vite.config.ts'), VITE.replace('__PORT__', String(port)));
  const fake = path.join(APP, 'e2e', 'fixtures', 'fake-factory-kit.js');
  const cfgPath = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgPath, 'utf8')), dispatch: { check: `node "${fake}" check` } }));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const sp = page.locator('#special'), row = k => sp.locator(`[data-ms-row=${k}]`);
  const states = () => sp.locator('[data-ms-row]').evaluateAll(els => Object.fromEntries(els.map(e => [e.dataset.msRow, e.dataset.state])));
  await expect(sp.locator('[data-ms-row]')).toHaveCount(9);
  expect(await sp.locator('[data-ms-row]').evaluateAll(els => els.map(e => e.dataset.msRow))).toEqual(['pack', 'kit', 'address', 'cors', 'compmap', 'tokens', 'check', 'codemap', 'start']);

  // The preview kit is suggested first, with the one Add button; every row that depends on it says so and has no button. Nothing is written yet.
  await expect(row('kit')).toContainText('has not been checked'); // opening the page runs no Factory command
  await row('kit').getByRole('button', { name: 'Check kit' }).click();
  await expect(row('kit')).toContainText('no preview kit');
  await expect(row('kit')).toHaveAttribute('data-state', 'todo');
  await expect(row('kit')).toContainText('next');
  for (const k of ['address', 'cors', 'compmap', 'check']) await expect(row(k)).toHaveAttribute('data-state', 'blocked');
  await expect(row('address')).toContainText('Needs the preview kit first.');
  await expect(row('address').getByRole('button')).toHaveCount(0);
  await expect(row('check').getByRole('button')).toHaveCount(0);
  expect(fs.existsSync(path.join(appDir, 'ui-contract'))).toBe(false);

  // Add the kit: the next row opens.
  await row('kit').getByRole('button', { name: 'Add the preview kit (Factory v4)' }).click();
  await expect(row('kit')).toHaveAttribute('data-state', 'done');
  await expect(row('address')).toHaveAttribute('data-state', 'todo');
  await expect(row('cors')).toContainText('Needs the dev server address first.');
  await row('address').getByRole('button', { name: 'Save address' }).click();
  await expect(row('address')).toHaveAttribute('data-state', 'done');
  expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).ui.preview.url).toBe(`http://localhost:${port}/ui-contract/preview/mockup.html`);

  // Cross-origin access goes through a card.
  await row('cors').getByRole('button', { name: 'Add it to vite.config.ts' }).click();
  await page.getByRole('button', { name: 'Write the file' }).click();
  await expect(row('cors')).toHaveAttribute('data-state', 'done');
  // With no library in package.json, the map is asked for from the agent: the request lands in the agent box.
  await row('compmap').getByRole('button', { name: 'Ask the agent to draft the registry' }).click();
  await expect(page.locator('#agInput')).toHaveValue(/ui-contract\/registry\.ts/);
  // The agent's draft is taken as written: the map is on disk, so the check has nothing to fault.
  fs.mkdirSync(path.join(appDir, 'ui-contract'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'ui-contract', 'registry.ts'), 'export const components = {};\nexport const layouts = {};\n');
  // The check goes green and the rows' states read back as the walk left them.
  await row('check').getByRole('button', { name: 'Check it' }).click();
  await expect(row('check')).toHaveAttribute('data-state', 'done');
  await expect(row('check').locator('[data-ms-check=ok]')).toContainText('Green');
  const s = await states();
  expect([s.kit, s.address, s.cors, s.check]).toEqual(['done', 'done', 'done', 'done']);
  expect(s.compmap).toBe('done'); // the map is on disk now, so the row reads back as done

  // Editing the saved address: Save appears while typing (the field keeps focus), and the old green check no longer applies once the new address is saved.
  const input = row('address').locator('[data-ms-url]');
  await expect(row('address').getByRole('button', { name: 'Save address' })).toHaveCount(0);
  await input.click();
  await page.keyboard.press('End');
  await page.keyboard.type('?v=2');
  await expect(row('address').getByRole('button', { name: 'Save address' })).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(`http://localhost:${port}/ui-contract/preview/mockup.html?v=2`);
  await expect(row('check').locator('[data-ms-check=ok]')).toBeVisible(); // not saved yet: the check still tested the saved address
  await page.keyboard.press('Tab'); // Save sits after the field, so Tab reaches it
  await expect(row('address').getByRole('button', { name: 'Save address' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row('address')).toContainText('?v=2');
  expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).ui.preview.url).toBe(`http://localhost:${port}/ui-contract/preview/mockup.html?v=2`);
  await expect(row('check').locator('[data-ms-check]')).toHaveCount(0); // the green was for the old address
  await expect(row('check')).toHaveAttribute('data-state', 'todo');
});

test('the preview kit row: missing, Add through a button press, then current (fake Factory kit command)', async () => {
  const { dir, reg } = copyRegistry('fixtures/ui-registry');
  const appDir = path.join(dir, 'designc-ui-app');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'shop', devDependencies: { vite: '5' } }));
  const fake = path.join(APP, 'e2e', 'fixtures', 'fake-factory-kit.js');
  const cfgPath = path.join(reg, 'designc.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  // No Dispatch command yet: the row says what it needs.
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await expect(special.locator('[data-ms-fkit="nocommand"]')).toContainText('Needs the Factory command (Set up, Dispatch)');
  await expect(special.getByRole('button', { name: 'Open the Dispatch setting' })).toBeVisible();
  await session.app.close(); session = null;

  fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, dispatch: { check: `node "${fake}" check` } }));
  session = await launch(reg);
  const p2 = session.page, sp = p2.locator('#special');
  await p2.getByRole('button', { name: 'Mockups' }).click();
  await expect(sp.locator('[data-ms-fkit="idle"]')).toContainText('has not been checked');
  await sp.getByRole('button', { name: 'Check kit' }).click();
  await expect(sp.locator('[data-ms-fkit="missing"]')).toContainText('The app has no preview kit.');
  expect(fs.existsSync(path.join(appDir, 'ui-contract'))).toBe(false); // nothing is written until the card is pressed
  await sp.getByRole('button', { name: 'Add the preview kit (Factory v4)' }).click();
  await expect(sp.locator('[data-ms-fkit="current"]')).toContainText('Preview kit is current (v4)');
  expect(fs.readFileSync(path.join(appDir, 'ui-contract', 'preview', 'mockup-page.tsx'), 'utf8')).toBe('page');
  await expect(sp.getByText('The app has all three files.')).toBeVisible(); // detection ran again
});

test('the preview kit status check never asks to trust the folder; Check the preview kit does, as a deliberate action', async () => {
  const { dir, reg } = copyRegistry('fixtures/ui-registry');
  const appDir = path.join(dir, 'designc-ui-app');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'shop', devDependencies: { vite: '5' } }));
  const fake = path.join(APP, 'e2e', 'fixtures', 'fake-factory-kit.js');
  const cfgPath = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgPath, 'utf8')), dispatch: { check: `node "${fake}" check` } }));
  const ud = fs.mkdtempSync(path.join(dir, 'ud-'));   // inside the tracked copy, so teardown removes it
  fs.writeFileSync(path.join(ud, 'state.json'), '{}'); // trust is NOT given
  session = await launch(reg, { userData: ud });
  const { app, page } = session;
  await app.evaluate(() => { global.__asked = []; global.designcE2eDialog = (kind, o) => { global.__asked.push(o.title); return { response: 0 }; }; });
  await page.getByRole('button', { name: 'Mockups' }).click();
  const sp = page.locator('#special');
  await expect(sp.locator('[data-ms-fkit="idle"]')).toBeVisible();
  expect(await app.evaluate(() => global.__asked)).toEqual([]); // opening the wizard asked nothing and ran nothing
  await sp.getByRole('button', { name: 'Check kit' }).click();
  await expect(sp.locator('[data-ms-fkit="missing"]')).toBeVisible();
  expect((await app.evaluate(() => global.__asked)).length).toBe(1); // the press asked once
});
