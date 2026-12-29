// "Set up real components" (renderer/mockupsetupview.js): detect a vite app, add the preview page and the vite line through approval
// cards, save the address into designc.json, and check it against a throwaway dev server. Not @critical: a draft view, not a gate path.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, cleanup } = require('./helpers');

let session, srv;
test.afterEach(async () => { if (session) await session.app.close(); session = null; if (srv) await new Promise(r => srv.close(r)); srv = null; cleanup(); });

const VITE = 'import { defineConfig } from "vite";\nexport default defineConfig({\n  plugins: [],\n  server: { port: __PORT__ },\n});\n';

test('user can set up real components: add the preview page, the vite line, the address, and see the check go red then green', async () => {
  // A dev server that serves the page, and sends the CORS header for the sandbox's origin only when told to.
  let cors = false;
  srv = http.createServer((req, res) => {
    if (req.url === '/ui-contract/preview/mockup.html') { res.setHeader('content-type', 'text/html'); return res.end('<html><script type="module" src="/@vite/client"></script><script type="module" src="./mockup-page.tsx"></script></html>'); } // real Vite injects its client first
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
  await expect(special.getByRole('button', { name: 'Add it to vite.config.ts' })).toBeDisabled();

  // 3 The agent is asked for the registry: the request lands in the chat box, nothing is sent.
  await special.getByRole('button', { name: 'Ask the agent to draft the registry' }).click();
  await expect(page.locator('#agInput')).toHaveValue(/ui-contract\/registry\.ts[\s\S]*propose_preview_file/);

  // 4 Check it: red (no CORS header), then green.
  await special.getByRole('button', { name: 'Check it' }).click();
  await expect(special.locator('[data-ms-check=fail]')).toContainText('CORS');
  cors = true;
  await special.getByRole('button', { name: 'Check it' }).click();
  await expect(special.locator('[data-ms-check=ok]')).toContainText('Green');
  await special.getByRole('button', { name: 'Use real components' }).click();
  await expect(special.getByRole('checkbox', { name: /Real components/ })).toBeChecked();
});

test('an empty registry shows the setup checklist, each step one button; the sidebar Setup link brings it back later', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const list = page.locator('#special [data-mg-list]');
  await expect(page.locator('#special')).toContainText('never touches the model or the gate');
  await expect(list.locator('[data-mg-row=pack]')).toHaveAttribute('data-done', /true|false/);
  await expect(list.locator('[data-mg-row=real]').getByRole('button', { name: 'Set up real components' })).toBeVisible();
  await expect(list.locator('[data-mg-row=start]').getByRole('button', { name: 'New screen' })).toBeVisible();
  // The wizard opens from the checklist.
  await list.locator('[data-mg-row=real]').getByRole('button', { name: 'Set up real components' }).click();
  // This registry's codebase folder is not on disk, and the wizard says so plainly instead of guessing.
  await expect(page.locator('#special')).toContainText('The codebase folder was not found');
  await page.getByRole('button', { name: 'Back to mockups' }).click();
  await expect(page.locator('#special [data-mg-list]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Setup checklist' })).toBeVisible();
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
  await special.getByRole('button', { name: 'Set up real components' }).click();
  await expect(special.locator('[data-ms-fkit="nocommand"]')).toContainText('Needs the Factory command (Set up, Dispatch)');
  await expect(special.getByRole('button', { name: 'Open the Dispatch setting' })).toBeVisible();
  await session.app.close(); session = null;

  fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, dispatch: { check: `node "${fake}" check` } }));
  session = await launch(reg);
  const p2 = session.page, sp = p2.locator('#special');
  await p2.getByRole('button', { name: 'Mockups' }).click();
  await sp.getByRole('button', { name: 'Set up real components' }).click();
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
  await sp.getByRole('button', { name: 'Set up real components' }).click();
  await expect(sp.locator('[data-ms-fkit="untrusted"]')).toBeVisible();
  expect(await app.evaluate(() => global.__asked)).toEqual([]); // opening the wizard asked nothing
  await sp.getByRole('button', { name: 'Check the preview kit' }).click();
  await expect(sp.locator('[data-ms-fkit="missing"]')).toBeVisible();
  expect((await app.evaluate(() => global.__asked)).length).toBe(1); // the press asked once
});
