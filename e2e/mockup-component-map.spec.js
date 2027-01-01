// "Set up real components", steps 3 and 5: the deterministic component map (pack names matched to a library's exports, written through
// a card) and the honest check (a red reason has a Fix button that opens the row that fixes it). Made-up fixtures only: a fake library
// package in node_modules and a fake dev server. Not @critical: a draft view, not a gate path.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, readLedger, cleanup } = require('./helpers');

let session, srv;
test.afterEach(async () => { if (session) await session.app.close(); session = null; if (srv) await new Promise(resolve => srv.close(resolve)); srv = null; cleanup(); });

const VITE = 'import { defineConfig } from "vite";\nexport default defineConfig({\n  plugins: [],\n  server: { port: __PORT__, cors: { origin: true } },\n});\n';

// The kit page the fake dev server serves: it answers the relay's request like the real kit, and names what failed when told to.
const PAGE = failed => `<html><script>
addEventListener('message', e => {
  const d = e.data; if (!d || d.type !== 'designc-mockup') return;
  parent.postMessage({ type: 'mockup-rendered', revision: d.revision, state: d.state${failed ? `, failed: ${JSON.stringify(failed)}` : ''} }, '*');
});
</script></html>`;

// An app whose preview kit, address and cross-origin line are in place, a fake library, and one mockup using the fixture's pack.
async function fixture({ lib = true, registry = null, failed = null, withPage = true } = {}) {
  srv = http.createServer((req, res) => {
    if (req.url.startsWith('/ui-contract/preview/mockup.html')) { res.setHeader('content-type', 'text/html'); return res.end(withPage ? PAGE(failed) : '<html><script type="module" src="./mockup-page.tsx"></script></html>'); }
    if (req.url === '/ui-contract/preview/mockup-page.tsx') { res.setHeader('access-control-allow-origin', 'null'); res.setHeader('content-type', 'text/javascript'); return res.end('x'); }
    res.statusCode = 404; res.end('no');
  });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  const { dir, reg } = copyRegistry('fixtures/ui-registry');
  const app = path.join(dir, 'designc-ui-app');
  const w = (rel, text) => { const f = path.join(app, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  w('package.json', JSON.stringify({ name: 'shop', dependencies: lib ? { '@acme/ui': '1.0.0', react: '18' } : { react: '18' }, devDependencies: { vite: '5' } }));
  w('vite.config.ts', VITE.replace('__PORT__', String(port)));
  for (const f of ['mockup.html', 'mockup-page.tsx', 'mockup-logic.ts', 'SpecPreview.tsx']) w(`ui-contract/preview/${f}`, f === 'mockup.html' ? '<html><script type="module" src="./mockup-page.tsx"></script></html>' : 'export {}');
  if (lib) {
    w('node_modules/@acme/ui/package.json', JSON.stringify({ name: '@acme/ui', version: '1.0.0', types: 'dist/index.d.ts' }));
    w('node_modules/@acme/ui/dist/index.d.ts', 'export declare const Button: any;\nexport declare const Card: any;\nexport * from "./forms";\n');
    w('node_modules/@acme/ui/dist/forms.d.ts', 'export declare function TextField(): any;\nexport declare const Select: any;\n');
  }
  if (registry) w('ui-contract/registry.ts', registry);
  const cfgPath = path.join(reg, 'designc.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.ui = { ...cfg.ui, preview: { url: `http://127.0.0.1:${port}/ui-contract/preview/mockup.html` } };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg));
  fs.cpSync(path.join(APP, 'fixtures/ui-project/ui/pack'), path.join(reg, 'ui/pack'), { recursive: true }); // the UI pack: Button, TextField, Select, DataTable...
  const m = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(m, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(m, 'spec.json'));
  return { reg, app };
}

test('user can draft the component map from the library: a diff card, the file written on approval, and the unmatched names listed', async () => {
  const { reg, app } = await fixture();
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const sp = page.locator('#special'), row = k => sp.locator(`[data-ms-row=${k}]`);
  await page.getByRole('button', { name: 'Setup checklist' }).click();
  await expect(row('compmap')).toHaveAttribute('data-state', 'todo');
  await expect(row('compmap').locator('[data-ms-lib]')).toHaveValue('@acme/ui'); // the one likely library is chosen, not guessed among several
  expect(fs.existsSync(path.join(app, 'ui-contract', 'registry.ts'))).toBe(false);
  await row('compmap').getByRole('button', { name: /Draft the map from @acme\/ui/ }).click();
  expect(fs.existsSync(path.join(app, 'ui-contract', 'registry.ts'))).toBe(false); // nothing is written before the card is approved
  await page.getByRole('button', { name: 'Write the file' }).click();
  await expect.poll(() => fs.existsSync(path.join(app, 'ui-contract', 'registry.ts'))).toBe(true);
  const text = fs.readFileSync(path.join(app, 'ui-contract', 'registry.ts'), 'utf8');
  expect(text).toContain('from "@acme/ui"');
  for (const n of ['Button', 'TextField', 'Select']) expect(text).toContain(n);
  await expect(row('compmap').locator('[data-ms-matched]')).toContainText('Matched');
  await expect(row('compmap').locator('[data-ms-unmatched]')).toContainText('Not matched'); // names the library does not export are listed
  await expect(row('compmap').getByRole('button', { name: /Ask the agent about the \d+ left/ })).toBeVisible();
  await row('compmap').getByRole('button', { name: /Ask the agent about the \d+ left/ }).click();
  await expect(page.locator('#agInput')).toHaveValue(/ui-contract\/registry\.ts/); // the request lands in the box; nothing is sent
  const steps = readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'components_step');
  expect(steps.map(e => [e.step, e.outcome])).toContainEqual(['compmap', 'done']);
});

test('user sees a red check with one Fix button per reason, and Fix opens the row that fixes it', async () => {
  const { reg } = await fixture({ registry: 'import { Button } from "@acme/ui";\nexport const components = {\n  Button,\n};\nexport const layouts = {};\n' });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const sp = page.locator('#special'), row = k => sp.locator(`[data-ms-row=${k}]`);
  await page.getByRole('button', { name: 'Setup checklist' }).click();
  await row('check').getByRole('button', { name: 'Check it' }).click();
  await expect(sp.locator('[data-ms-check=fail]')).toBeVisible();
  const reason = row('check').locator('[data-ms-reason=unmapped]');
  await expect(reason).toContainText('not in the map');
  await reason.getByRole('button', { name: /Fix: Component map/ }).click();
  await expect(row('compmap')).toHaveAttribute('data-ms-flash', '1'); // the Fix button points at the row to use
  await expect(row('compmap').getByRole('button', { name: /Draft the (rest|map)/ })).toBeFocused();
  const steps = readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'components_step');
  expect(steps.map(e => [e.step, e.outcome])).toContainEqual(['check', 'failed']);
});

const ALL = ['Button', 'DetailPanel', 'PageHeader', 'Select', 'FilterBar', 'MetricCard', 'DataTable', 'TextField'];
const FULL = `import { ${ALL.join(', ')} } from "@acme/ui";\nexport const components = {\n  ${ALL.join(',\n  ')},\n};\nexport const layouts = {};\n`;
async function runCheck(opts) {
  const { reg } = await fixture({ registry: FULL, ...opts });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const sp = page.locator('#special'), row = k => sp.locator(`[data-ms-row=${k}]`);
  await page.getByRole('button', { name: 'Setup checklist' }).click();
  await expect(row('compmap')).toHaveAttribute('data-state', 'done');
  await row('check').getByRole('button', { name: 'Check it' }).click();
  return { sp, row, reg };
}

test('a component the kit reports as not drawn is a red reason with a Fix button', async () => {
  const { sp, row } = await runCheck({ failed: ['DataTable'] });
  await expect(sp.locator('[data-ms-check=fail]')).toBeVisible();
  await expect(row('check').locator('[data-ms-reason=render-failed]')).toContainText('DataTable');
  await expect(row('check').locator('[data-ms-reason=render-failed]').getByRole('button', { name: /Fix: Component map/ })).toBeVisible();
});

test('a complete map and a page that draws the screen is green, and the steps are timed in the ledger', async () => {
  const { sp, row, reg } = await runCheck({});
  await expect(sp.locator('[data-ms-check=ok]')).toContainText('Green');
  await expect(row('check')).toHaveAttribute('data-state', 'done');
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'components_step').map(e => [e.step, e.outcome])).toContainEqual(['check', 'done']);
  const e = readLedger(reg, 'designc.jsonl').find(x => x.kind === 'components_step');
  expect(typeof e.seconds).toBe('number');
});

test('a dev server that does not answer the relay is red on the kit row, not silently green', async () => {
  const { sp, row } = await runCheck({ withPage: false });
  await expect(sp.locator('[data-ms-check=fail]')).toBeVisible({ timeout: 20000 });
  await expect(row('check').locator('[data-ms-reason=no-render]').getByRole('button', { name: /Fix: Preview kit/ })).toBeVisible();
});
