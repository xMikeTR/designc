// "Set up real components": detection on small fixtures, the vite line, the config merge, the write allow-list, the kit copy, the
// check's verdicts and the local check against a throwaway server (renderer/mockup-setup.js, mockup-setup-io.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const MS = require('../renderer/mockup-setup.js');
const Io = require('../mockup-setup-io.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mk-setup-'));
function put(base, files) { for (const [rel, text] of Object.entries(files)) { const abs = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); } }
const VITE = `import { defineConfig } from "vite";\nexport default defineConfig({\n  plugins: [],\n  server: { port: 4321 },\n});\n`;
const KIT = { 'ui-contract/preview/mockup.html': '<script type="module" src="./mockup-page.tsx"></script>', 'ui-contract/preview/mockup-page.tsx': 'page', 'ui-contract/preview/mockup-logic.ts': 'logic' };

test('detect: a vite app at the root, its port, storybook, and what the preview folder already has', () => {
  const d = tmp();
  put(d, { 'package.json': JSON.stringify({ name: 'shop', devDependencies: { vite: '5', '@storybook/react': '8' } }), 'vite.config.ts': VITE, '.storybook/main.ts': '', 'ui-contract/preview/SpecPreview.tsx': 'x', 'ui-contract/preview/mockup.html': '<html>' });
  const r = MS.detect(Io.nodeFsx(d));
  assert.equal(r.nothing, false);
  const a = r.apps[0];
  assert.equal(a.dir, ''); assert.equal(a.vite, true); assert.equal(a.viteConfig, 'vite.config.ts');
  assert.equal(a.port, 4321); assert.equal(a.url, 'http://localhost:4321/ui-contract/preview/mockup.html');
  assert.equal(a.storybook, true); assert.equal(r.storybook, true); assert.equal(a.kit, true);
  assert.deepEqual(a.present, ['mockup.html']); assert.deepEqual(a.missing, ['mockup-page.tsx', 'mockup-logic.ts']);
  assert.equal(a.corsOk, false); assert.equal(a.registry, false);
});

test('detect: an app in a subfolder, workspace packages, the port from a package script, and nothing at all', () => {
  const d = tmp();
  put(d, { 'package.json': JSON.stringify({ name: 'mono', workspaces: ['packages/*'] }), 'packages/ui-kit/package.json': '{"name":"@acme/ui-kit"}', 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { dev: 'vite --port 3100' }, dependencies: { vite: '5' } }), 'apps/web/ui-contract/registry.ts': 'export const components = {}' });
  const r = MS.detect(Io.nodeFsx(d));
  assert.equal(r.apps[0].dir, 'apps/web'); assert.equal(r.apps[0].port, 3100); assert.equal(r.apps[0].registry, true);
  assert.deepEqual(r.libraries.map(l => l.name), ['@acme/ui-kit']); assert.equal(r.libraries[0].ui, true);
  const e = tmp(); put(e, { 'README.md': 'hi' });
  assert.equal(MS.detect(Io.nodeFsx(e)).nothing, true);
  assert.equal(Io.detect(path.join(e, 'nope')).error.startsWith('The codebase folder was not found'), true);
  const plain = tmp(); put(plain, { 'package.json': '{"name":"x"}', 'vite.config.js': 'export default {}' });
  assert.equal(MS.detect(Io.nodeFsx(plain)).apps[0].port, 5173);
});

test('viteCors adds the one line, keeps the file, and says when it cannot', () => {
  const r = MS.viteCors(VITE);
  assert.match(r.text, /server: \{ cors: \{ origin: true \}, port: 4321 \}/);
  assert.equal(MS.viteCors(r.text).already, true);
  const none = MS.viteCors('export default defineConfig({\n  plugins: [],\n});\n');
  assert.match(none.text, /defineConfig\(\{\n {2}server: \{ cors: \{ origin: true \} \},\n {2}plugins/);
  assert.match(MS.viteCors('export default defineConfig({ server: { cors: false } })').error, /by hand/);
  assert.match(MS.viteCors('module.exports = make()').error, /by hand/);
});

test('withPreviewUrl: keeps the rest of designc.json, refuses what is not a page URL or an object', () => {
  const u = 'http://localhost:5173/ui-contract/preview/mockup.html';
  assert.deepEqual(MS.withPreviewUrl({ model: 'm', ui: { required: true, preview: { x: 1 } } }, ` ${u} `).cfg, { model: 'm', ui: { required: true, preview: { x: 1, url: u } } });
  assert.equal(MS.withPreviewUrl({}, u).cfg.ui.preview.url, u);
  assert.match(MS.withPreviewUrl({}, 'localhost:5173').error, /not a URL|http/);
  assert.match(MS.withPreviewUrl({}, 'ftp://x/mockup.html').error, /http/);
  assert.match(MS.withPreviewUrl({}, 'http://localhost:5173/').error, /preview page/);
  assert.match(MS.withPreviewUrl({ ui: 3 }, u).error, /not an object/);
});

test('writable: the kit files, a vite config, the registry and the tokens, nothing else, nothing outside', () => {
  for (const ok of ['ui-contract/preview/mockup.html', 'apps/web/ui-contract/preview/mockup-page.tsx', 'vite.config.ts', 'web/vite.config.mjs', 'ui-contract/registry.ts', 'design-tokens/tokens.json']) assert.equal(MS.writable(ok), true, ok);
  for (const bad of ['package.json', 'src/App.tsx', '../x/vite.config.ts', '/abs/vite.config.ts', 'C:/x/vite.config.ts', 'ui-contract\\preview\\mockup.html', 'ui-contract/preview/SpecPreview.tsx', 'ui-contract/preview/other.ts', 'a/b/c/d/e/vite.config.ts', null]) assert.equal(MS.writable(bad), false, String(bad));
  assert.equal(MS.agentWritable('ui-contract/registry.ts'), true);
  assert.equal(MS.agentWritable('vite.config.ts'), false); assert.equal(MS.agentWritable('ui-contract/preview/mockup-page.tsx'), false);
});

test('agentFile: a registry exports components and layouts, tokens are a JSON object', () => {
  assert.equal(MS.agentFile('ui-contract/registry.ts', 'export const components = {};\nexport const layouts = {};').text.endsWith('\n'), true);
  assert.match(MS.agentFile('ui-contract/registry.ts', 'export const x = 1').error, /components/);
  assert.match(MS.agentFile('design-tokens/tokens.json', '[1]').error, /object/);
  assert.match(MS.agentFile('design-tokens/tokens.json', '{bad').error, /not valid JSON/);
  assert.ok(MS.agentFile('design-tokens/tokens.json', '{"color":{}}').text);
  assert.match(MS.agentFile('src/App.tsx', 'x').error, /not a file you may propose/);
  assert.match(MS.agentFile('ui-contract/registry.ts', '  ').error, /empty/);
});

test('readKit finds the three files in the folder itself or the usual places; writeCodebase writes only allowed paths, inside the codebase', async () => {
  const kit = tmp(); put(kit, { 'ui-contract/preview/mockup.html': 'h', 'ui-contract/preview/mockup-page.tsx': 'p', 'ui-contract/preview/mockup-logic.ts': 'l' });
  for (const folder of [kit, path.join(kit, 'ui-contract'), path.join(kit, 'ui-contract', 'preview')]) {
    const k = Io.readKit(folder);
    assert.deepEqual(k.files, { 'mockup.html': 'h', 'mockup-page.tsx': 'p', 'mockup-logic.ts': 'l' });
  }
  assert.match(Io.readKit(tmp()).error, /does not hold the preview page/);
  const app = tmp();
  await Io.writeCodebase(app, 'apps/web/ui-contract/preview/mockup.html', 'new');
  assert.equal(fs.readFileSync(path.join(app, 'apps', 'web', 'ui-contract', 'preview', 'mockup.html'), 'utf8'), 'new');
  await assert.rejects(Io.writeCodebase(app, 'package.json', '{}'), /may write/);
  await assert.rejects(Io.writeCodebase(app, '../evil/vite.config.ts', 'x'), /may write/);
  await assert.rejects(Io.writeCodebase(null, 'vite.config.ts', 'x'), /No codebase/);
});

test('verdict: each failure says what to do', () => {
  assert.equal(MS.verdict({ status: 200, type: 'text/html', cors: 'ok' }).ok, true);
  assert.match(MS.verdict({ error: 'ECONNREFUSED' }).reason, /Start the dev server/);
  assert.match(MS.verdict({ error: 'timed out' }).reason, /did not answer in time/);
  assert.match(MS.verdict({ status: 404 }).reason, /404/);
  assert.match(MS.verdict({ status: 500 }).reason, /500/);
  assert.match(MS.verdict({ status: 200, type: 'application/json' }).reason, /not with an HTML page/);
  assert.match(MS.verdict({ status: 200, type: 'text/html', moduleStatus: 404 }).reason, /mockup-page\.tsx/);
  assert.match(MS.verdict({ status: 200, type: 'text/html', cors: 'missing' }).reason, /CORS/);
});

test('checkUrl against a local server: green with the CORS header, red without it, red on 404 and on nothing listening', async () => {
  let cors = true;
  const srv = http.createServer((req, res) => {
    if (req.url === '/p/mockup.html') { res.setHeader('content-type', 'text/html'); return res.end('<html><script type="module" src="./mockup-page.tsx"></script></html>'); }
    if (req.url === '/p/mockup-page.tsx') { if (cors && req.headers.origin === 'null') res.setHeader('access-control-allow-origin', 'null'); res.setHeader('content-type', 'text/javascript'); return res.end('x'); }
    res.statusCode = 404; res.end('no');
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await Io.checkUrl(`${base}/p/mockup.html`)).ok, true);
    cors = false;
    const red = await Io.checkUrl(`${base}/p/mockup.html`);
    assert.equal(red.ok, false); assert.match(red.reason, /CORS/);
    assert.match((await Io.checkUrl(`${base}/nope/mockup.html`)).reason, /404/);
  } finally { await new Promise(resolve => srv.close(resolve)); }
  assert.match((await Io.checkUrl(`${base}/p/mockup.html`)).reason, /Nothing answered|Could not reach/);
  assert.match((await Io.checkUrl('not a url')).reason, /Could not reach/);
});

test('the wizard is wired: toolbar button, tool, packaging, no shell command', () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  assert.match(view, /Set up real components/); assert.match(view, /data-mk="setup"/);
  const wiz = fs.readFileSync(path.join(__dirname, '../renderer/mockupsetupview.js'), 'utf8');
  const pure = fs.readFileSync(path.join(__dirname, '../renderer/mockup-setup.js'), 'utf8');
  for (const label of ['Use another copy…', 'Add the preview page']) assert.ok(wiz.includes(label), label);
  for (const label of ['Save address', 'Check it', 'Ask the agent to draft the registry']) assert.ok(pure.includes(label), label);
  assert.doesNotMatch(wiz, /termInput|typeInTerminal|child_process/);
  const pkg = require('../package.json');
  assert.ok(pkg.build.files.includes('mockup-setup-io.js'));
  const Policy = require('../renderer/policy.js'), Agents = require('../renderer/agents.js');
  assert.ok(Policy.WRITE_TOOLS.includes('propose_preview_file'));
  assert.equal(Policy.verdict(Agents.config('project', {}), 'propose_preview_file'), 'ask');
  assert.equal(Policy.verdict(Agents.config('analyst', {}), 'propose_preview_file'), 'deny');
  assert.match(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), /mockup-setup\.js[\s\S]*mockupsetupview\.js/);
});

// A made-up kit row, as FactoryCheck.kitRow answers it.
const KITROW = { missing: { state: 'missing', text: 'The app has no preview kit.', files: [], button: { action: 'add', label: 'Add the preview kit (Factory v4)' } },
  current: { state: 'current', text: 'Preview kit is current (v4).', files: [], button: null },
  nocommand: { state: 'nocommand', text: 'Needs the Factory command (Set up, Dispatch)', files: [], button: { action: 'setup', label: 'Open the Dispatch setting' } } };
const list = f => { const c = MS.checklist({ hasApp: true, kit: KITROW.missing, ...f }); return { ...c, by: Object.fromEntries(c.rows.map(r => [r.key, r])), keys: c.rows.map(r => r.key) }; };

test('checklist: one ordered list, the UI pack first and the preview kit second', () => {
  const c = list({});
  assert.deepEqual(c.keys, ['pack', 'kit', 'address', 'cors', 'compmap', 'tokens', 'check', 'codemap', 'start']);
  assert.equal(c.by.pack.button.act, 'mg:uipack'); assert.equal(c.by.pack.button.label, 'Set up a UI pack');
  assert.match(c.by.pack.text, /plain HTML/);
  assert.equal(list({ registry: true }).by.pack.button.act, 'mg:pinui');
  assert.equal(list({ pack: true }).by.pack.state, 'done'); assert.equal(list({ pack: true }).by.pack.button, null);
});

test('checklist: a missing preview kit is suggested with the one Add button, and nothing else is offered ahead of it', () => {
  const c = list({});
  assert.equal(c.by.kit.state, 'todo'); assert.match(c.by.kit.text, /no preview kit/);
  assert.deepEqual(c.by.kit.button, { act: 'kit:add', label: 'Add the preview kit (Factory v4)', update: false });
  assert.equal(c.next, 'kit');
  for (const k of ['address', 'cors', 'compmap']) { assert.equal(c.by[k].state, 'blocked', k); assert.equal(c.by[k].button, null, k); assert.match(c.by[k].why, /preview kit|address/, k); }
  assert.equal(c.by.check.state, 'blocked');
  assert.equal(c.by.tokens.state, 'todo'); // optional rows never wait on the chain
  assert.equal(c.by.start.button.label, 'New screen');
});

test('checklist: a current kit, or the three page files without a Factory command, make the kit row done and open the next row', () => {
  const a = list({ kit: KITROW.current, urlDraft: 'http://localhost:5173/ui-contract/preview/mockup.html' });
  assert.equal(a.by.kit.state, 'done'); assert.equal(a.by.kit.button, null);
  assert.equal(a.by.address.state, 'todo'); assert.equal(a.by.address.button.label, 'Save address'); assert.equal(a.next, 'address');
  const b = list({ kit: KITROW.nocommand, pageComplete: true });
  assert.equal(b.by.kit.state, 'done'); assert.equal(b.by.address.state, 'todo');
  assert.equal(list({ kit: KITROW.nocommand }).by.kit.button.label, 'Open the Dispatch setting');
  assert.equal(list({ kit: { state: 'loading', text: 'Checking the preview kit…', files: [], button: null } }).by.kit.state, 'checking');
  assert.equal(list({ kit: { state: 'unavailable', text: 'x', files: [], button: { action: 'retry', label: 'Try again' } } }).by.kit.state, 'error');
});

test('checklist: address, cross-origin, component map and check run in that order, each with its one button', () => {
  const base = { kit: KITROW.current, pageComplete: true, urlDraft: 'u', viteConfig: 'vite.config.ts' };
  const a = list(base);
  assert.equal(a.by.cors.state, 'blocked'); assert.match(a.by.cors.why, /address/);
  const b = list({ ...base, url: 'http://x/ui-contract/preview/mockup.html' });
  assert.equal(b.by.address.state, 'done'); assert.equal(b.by.cors.button.label, 'Add it to vite.config.ts'); assert.equal(b.next, 'cors');
  assert.equal(b.by.compmap.button.act, 'ms:ask-registry'); assert.equal(b.by.check.button.act, 'ms:check');
  const c = list({ ...base, url: 'u', corsOk: true, compMap: true, tokens: true });
  assert.deepEqual(['cors', 'compmap', 'tokens'].map(k => c.by[k].state), ['done', 'done', 'done']);
  assert.equal(c.next, 'check');
  assert.equal(list({ ...base, url: 'u', viteConfig: '' }).by.cors.button, null); // no vite config: nothing to press, the text says what to add by hand
});

test('checklist: the check row is red with its reason and a button until green; busy shows checking', () => {
  const base = { kit: KITROW.current, pageComplete: true, url: 'u' };
  const red = list({ ...base, check: { ok: false, reason: 'CORS: add the line' } });
  assert.equal(red.by.check.state, 'error'); assert.equal(red.by.check.text, 'CORS: add the line'); assert.equal(red.by.check.button.label, 'Check it');
  const green = list({ ...base, check: { ok: true, reason: 'ok' } });
  assert.equal(green.by.check.state, 'done');
  const busy = list({ ...base, checking: true });
  assert.equal(busy.by.check.state, 'checking'); assert.equal(busy.by.check.button, null);
});

test('checklist: no web app or an unreadable codebase blocks the kit row with the reason; the pack and start rows still work', () => {
  const none = list({ hasApp: false, kit: null });
  assert.equal(none.by.kit.state, 'blocked'); assert.match(none.by.kit.why, /No web app/); assert.equal(none.by.kit.button.act, 'ms:force');
  assert.equal(none.by.tokens.button, null);
  const err = list({ error: 'The codebase folder was not found.', hasApp: false, kit: null });
  assert.equal(err.by.kit.why, 'The codebase folder was not found.'); assert.equal(err.by.kit.button, null);
  assert.equal(err.by.start.button.label, 'New screen'); assert.equal(err.by.pack.state, 'todo');
});

test('checklist: the code map row offers Extract only before there is a map; Pick a screen once it has screens', () => {
  assert.equal(list({}).by.codemap.button.label, 'Extract the as-built map');
  assert.equal(list({ asbuilt: true }).by.codemap.button, null);
  const g = list({ asbuilt: true, hasUi: true });
  assert.equal(g.by.codemap.state, 'done'); assert.equal(g.by.start.button2.label, 'Pick a screen on the code map');
  assert.equal(list({}).by.start.button2, null);
});

test('the pack row of the checklist uses Flow.packStep', () => {
  const Flow = require('../renderer/flow.js');
  for (const f of [{ pack: false, registry: true }, { pack: false, registry: false }]) {
    const row = list(f).by.pack, s = Flow.packStep(f);
    assert.deepEqual(row.button, { act: `mg:${s.action}`, label: s.label });
  }
});

test('viteCors only touches a server key that is a direct property of the top-level config object', () => {
  // test.server.deps and a commented-out or quoted server must not match: the line goes at the top level.
  const t = 'export default defineConfig({\n  // server: { port: 1 },\n  /* server: { cors: { origin: true } } */\n  test: { server: { deps: { inline: [] } } },\n  plugins: [],\n});\n';
  const r = MS.viteCors(t);
  assert.match(r.text, /defineConfig\(\{\n {2}server: \{ cors: \{ origin: true \} \},\n {2}\/\/ server/);
  assert.equal(r.text.includes('test: { server: { deps'), true);
  assert.equal(MS.viteCors(r.text).already, true);
  // A real top-level server gets the line inside it, and a nested one does not count as "already".
  assert.match(MS.viteCors('export default {\n  test: { server: { cors: { origin: true } } },\n  server: { port: 1 },\n}').text, /server: \{ cors: \{ origin: true \}, port: 1 \}/);
  assert.equal(MS.viteCors('export default {\n  test: { server: { cors: { origin: true } } },\n}').already, undefined);
  assert.equal(MS.viteCors('export default {\n  // server: { cors: { origin: true } }\n  s: "server: { cors: { origin: true } }",\n}').already, undefined);
  // Ambiguous: two config objects, a server that is not an object, a function config, a different cors.
  assert.match(MS.viteCors('export default defineConfig({});\nexport default {};').error, /by hand/);
  assert.match(MS.viteCors('export default defineConfig({ server: shared })').error, /by hand/);
  assert.match(MS.viteCors('export default defineConfig(({ mode }) => ({ server: {} }))').error, /by hand/);
  assert.match(MS.viteCors('export default defineConfig({ server: { cors: true } })').error, /cors/);
  assert.equal(MS.detect(Io.nodeFsx(tmpWith({ 'package.json': '{}', 'vite.config.ts': 'export default { test: { server: { cors: { origin: true } } } }' }))).apps[0].corsOk, false);
});
function tmpWith(files) { const d = tmp(); put(d, files); return d; }

test('port: only the top-level server block own port counts, not hmr, preview or a nested test server', () => {
  const t = 'export default defineConfig({\n  // server: { port: 1111 },\n  preview: { port: 2222 },\n  test: { server: { port: 3333 } },\n  server: { hmr: { port: 4444 }, port: 5555 },\n});';
  assert.deepEqual(MS.portOf(t, null), { port: 5555, from: 'the vite config' });
  assert.equal(MS.portOf('export default { server: { hmr: { port: 4444 } }, preview: { port: 2222 } }', null).port, 5173);
  assert.equal(MS.portOf('export default { preview: { port: 2222 } }', { scripts: { dev: 'vite --port 3100' } }).port, 3100);
});

test('Check it tests the preview script, not the /@vite/client script Vite injects first, and only on the page origin', async () => {
  const html = '<html><script type="module" src="/@vite/client"></script><script src="x.js"></script><script type="module" src="https://cdn.example/other.js"></script><script src="./mockup-page.tsx" type="module"></script></html>';
  assert.deepEqual(MS.moduleScripts(html), ['/@vite/client', 'https://cdn.example/other.js', './mockup-page.tsx']);
  assert.equal(MS.pickModule(MS.moduleScripts(html), 'http://localhost:5173/ui-contract/preview/mockup.html'), 'http://localhost:5173/ui-contract/preview/mockup-page.tsx');
  assert.equal(MS.pickModule(['/@vite/client', '/src/other.ts'], 'http://localhost:5173/p/mockup.html'), 'http://localhost:5173/src/other.ts');
  assert.equal(MS.pickModule(['/@vite/client'], 'http://localhost:5173/p/mockup.html'), null);
  let cors = false;
  const srv = http.createServer((req, res) => {
    if (req.url === '/p/mockup.html') { res.setHeader('content-type', 'text/html'); return res.end(html.replace('https://cdn.example/other.js', '/other.js').replace('./mockup-page.tsx', '/p/mockup-page.tsx')); }
    if (req.url === '/@vite/client') { res.setHeader('access-control-allow-origin', '*'); return res.end('client'); } // the client script is fine; it must not decide the check
    if (req.url === '/p/mockup-page.tsx') { if (cors) res.setHeader('access-control-allow-origin', 'null'); return res.end('x'); }
    res.statusCode = 404; res.end();
  });
  await new Promise(resolve => srv.listen(0, resolve));
  try {
    const url = `http://localhost:${srv.address().port}/p/mockup.html`;
    assert.match((await Io.checkUrl(url)).reason, /CORS/);
    cors = true; assert.equal((await Io.checkUrl(url)).ok, true);
  } finally { await new Promise(resolve => srv.close(resolve)); }
});

test('readKit refuses a kit with an unreadable file; writeCodebase refuses text that is not a string', async () => {
  const k = tmp(); put(k, KIT);
  fs.rmSync(path.join(k, 'ui-contract/preview/mockup-logic.ts')); fs.mkdirSync(path.join(k, 'ui-contract/preview/mockup-logic.ts'));
  assert.ok(Io.readKit(k).error); // a directory where a file should be: no kit is returned, never a null file
  const d = tmp();
  await assert.rejects(() => Io.writeCodebase(d, 'ui-contract/preview/mockup.html', undefined), /string/);
  await assert.rejects(() => Io.writeCodebase(d, 'ui-contract/preview/mockup.html', { a: 1 }), /string/);
});

test('split repos: a Vite app repo and an API repo are detected together, the web one picked first, paths carry the alias', async () => {
  const d = tmp(), api = path.join(d, 'api'), ui = path.join(d, 'frontend');
  put(api, { 'package.json': JSON.stringify({ name: 'api', dependencies: { express: '4' } }), 'src/index.ts': '' });
  put(ui, { 'package.json': JSON.stringify({ name: 'web', devDependencies: { vite: '5' } }), 'vite.config.ts': VITE });
  const r = Io.detect([{ alias: 'Api', dir: api }, { alias: 'ui', dir: ui }, { alias: 'gone', dir: path.join(d, 'nope') }]);
  assert.deepEqual(r.apps.map(a => a.repo), ['ui', 'Api']);
  assert.equal(r.apps[0].id, 'ui::'); assert.equal(r.apps[0].at, 'ui'); assert.equal(r.apps[0].vite, true); assert.equal(r.apps[0].port, 4321);
  assert.equal(r.apps[1].vite, false); assert.equal(r.nothing, false);
  assert.equal(Io.detect([{ alias: 'gone', dir: path.join(d, 'nope') }]).error.startsWith('The codebase folder was not found'), true);
  // The write lands in the repo main resolves for the alias (codeTarget), confined to it.
  await Io.writeCodebase(ui, 'ui-contract/preview/mockup-logic.ts', 'logic');
  assert.equal(fs.readFileSync(path.join(ui, 'ui-contract/preview/mockup-logic.ts'), 'utf8'), 'logic');
  assert.equal(fs.existsSync(path.join(api, 'ui-contract')), false);
  // The aliased path the view builds is still an allowed one.
  assert.equal(MS.writable('ui/ui-contract/preview/mockup.html'), true);
  assert.equal(MS.writable('Api/apps/web/vite.config.ts'), true);
});

test('main resolves setup reads and writes through codeTarget, and the view keeps the pick per registry', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /handle\('mockupsetup:write'[\s\S]{0,300}codeTarget\(/);
  assert.match(main, /function setupEntries\(\)[\s\S]{0,300}repoRoots\(\)/);
  const view = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mockupsetupview.js'), 'utf8');
  assert.match(view, /MS_APP_KEY/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mockupview.js'), 'utf8'), /function mockupOpen\(name\) \{\s*MV\.name[^\n]*MV\.setup = false/);
});

test('choosing another app drops the previous app\'s kit state and ignores its late status answer', async () => {
  const vm = require('vm');
  const FactoryCheck = require('../renderer/factorycheck.js');
  const pending = {};
  const ctx = vm.createContext({
    FactoryCheck, A: { root: '/r', cfg: { dispatch: { command: 'factory-s2 run' } } }, localStorage: { getItem() { return null; }, setItem() {} },
    renderMockups() {}, esc: s => s, document: { addEventListener() {} }, mvRootKey: () => '/r', MV: {}, MockupSetup: require('../renderer/mockup-setup.js'),
    host: { factoryKit: req => new Promise(resolve => { pending[req.app] = resolve; }) },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/mockupsetupview.js'), 'utf8'), ctx);
  vm.runInContext(`MS.detect = { apps: [{ id: 'a', at: 'a' }, { id: 'b', at: 'b' }] }; MS.app = 'a'; MS.fkAsked = true; MS.fkMsg = { ok: false, text: 'old' }; MS.fkConfirm = true;`, ctx);
  const first = vm.runInContext('msKitStatus()', ctx);
  const switched = vm.runInContext(`msPickApp('b')`, ctx);
  assert.equal(vm.runInContext('MS.fkMsg', ctx), null);
  assert.equal(vm.runInContext('MS.fkConfirm', ctx), false);
  pending.a({ state: 'edited', edited: ['x'] }); await first;
  assert.equal(vm.runInContext('MS.fk', ctx), null); // a's answer is not b's
  await new Promise(resolve => setImmediate(resolve)); // the new app's library and map are loaded first
  pending.b({ state: 'current' }); await switched;
  assert.equal(vm.runInContext('MS.fk.state', ctx), 'current');
});

function kitView(factoryKit, extra = {}) {
  const vm = require('vm');
  const ctx = vm.createContext({
    FactoryCheck: require('../renderer/factorycheck.js'), A: { root: '/r', cfg: { dispatch: { command: 'factory-s2 run' } } }, localStorage: { getItem() { return null; }, setItem() {} },
    renderMockups() {}, esc: s => s, document: { addEventListener() {} }, mvRootKey: () => '/r', MV: {}, MockupSetup: require('../renderer/mockup-setup.js'), host: { factoryKit, mockupSetupDetect: async () => ({ apps: [] }) }, ...extra,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/mockupsetupview.js'), 'utf8'), ctx);
  return { ctx, run: s => vm.runInContext(s, ctx) };
}

test('a kit button pressed for an app or a row that is no longer showing sends nothing', async () => {
  const calls = [];
  const { run } = kitView(async req => { calls.push(req); return req.action === 'status' ? { state: 'edited', edited: ['x'] } : { ok: true }; });
  run(`MS.detect = { apps: [{ id: 'a', at: 'a' }, { id: 'b', at: 'b' }] }; MS.app = 'b'; MS.fk = { state: 'edited', factoryVersion: 4, appVersion: 3, edited: ['x'] }; MS.fkConfirm = true;`);
  await run(`msKitAct('add', true, 'a', 'edited')`);   // drawn for app a, b is chosen now
  assert.deepEqual(calls, []);
  await run(`msKitAct('add', true, 'b', 'missing')`);  // drawn for another row state
  assert.deepEqual(calls, []);
  await run(`msKitAct('add', true, 'b', 'edited')`);
  assert.equal(calls.filter(c => c.action === 'add').length, 1);
});

test('the kit row is cleared before the new app\'s status is awaited', async () => {
  const seen = [];
  let release;
  let run;
  ({ run } = kitView(() => new Promise(resolve => { release = resolve; }), { renderMockups() { seen.push(run('MS.fk')); } }));
  run(`MS.detect = { apps: [{ id: 'b', at: 'b' }] }; MS.app = 'b'; MS.fk = { state: 'edited', edited: ['x'] };`);
  const p = run('msKitStatus()');
  assert.equal(seen[0], null); // rendered with no status before the answer
  release({ state: 'current' }); await p;
});

test('a plain Update on a behind kit that Factory refuses moves to the confirm step with the files it named', async () => {
  const calls = [];
  const { run } = kitView(async req => {
    calls.push(req);
    if (req.action === 'status') return { state: 'behind', factoryVersion: 4, appVersion: 3, edited: [] };
    return req.update ? { ok: true } : { refused: true, state: 'behind', files: ['mockup-page.tsx'], reason: '' };
  });
  run(`MS.detect = { apps: [{ id: 'a', at: 'a' }] }; MS.app = 'a'; MS.fk = { state: 'behind', factoryVersion: 4, appVersion: 3, edited: [] };`);
  await run(`msKitAct('add', false, 'a', 'behind')`);
  assert.equal(calls.find(c => c.action === 'add').update, false);   // not forced on the first press
  assert.equal(run('MS.fkConfirm'), true);
  assert.deepEqual(run('MS.fk.edited'), ['mockup-page.tsx']);
});

test('a path conflict is explained and never offers the overwrite confirm', async () => {
  const { run } = kitView(async req => req.action === 'status' ? { state: 'behind', factoryVersion: 4, appVersion: 3, edited: [] } : { refused: true, state: 'conflict', files: ['ui-contract/preview/mockup-page.tsx'], reason: '' });
  run(`MS.detect = { apps: [{ id: 'a', at: 'a' }] }; MS.app = 'a'; MS.fk = { state: 'behind', factoryVersion: 4, appVersion: 3, edited: [] };`);
  await run(`msKitAct('add', false, 'a', 'behind')`);
  assert.notEqual(run('MS.fkConfirm'), true);
  assert.match(run('MS.fkMsg.text'), /a path in the app is in the way \(ui-contract\/preview\/mockup-page\.tsx\)/);
});

test('the automatic kit status never asks for trust; the pressed button does', async () => {
  const calls = [];
  const { run } = kitView(async req => { calls.push(req); return { untrusted: true }; });
  run(`MS.detect = { apps: [{ id: 'a', at: 'a' }] }; MS.app = 'a';`);
  await run('msKitStatus()');
  assert.equal(calls[0].explicit, false);
  assert.equal(run('MS.fk.untrusted'), true);
  await run(`msKitAct('check', false, 'a', 'untrusted')`);
  assert.equal(calls[1].explicit, true);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /action === 'status' && req\.explicit !== true[\s\S]{0,400}return \{ untrusted: true \}[\s\S]{0,200}quiet: true/);
  assert.match(main, /const auto = action === 'status' && req\.explicit !== true, inh = await inheritList\(auto, !auto\)/);   // the inherited-settings check is quiet too
});

test('an app at a split repo\'s root resolves to the repo, and the Dispatch shortcut has its anchor', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /function kitTarget\(p, rel\)[\s\S]{0,200}hasOwnProperty\.call\(repos, rel\)\) return \{ base: repos\[rel\], rel: '' \}/);
  assert.match(main, /handle\('factory:kit'[\s\S]{0,900}kitTarget\(/);
  const su = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'setupview.js'), 'utf8');
  assert.match(su, /id="suSec-dispatch"><h3>Dispatch<\/h3>/);
  assert.equal((su.match(/id="suSec-dispatch"/g) || []).length, 2);   // the multi-target block carries the anchor too
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mockupsetupview.js'), 'utf8'), /getElementById\('suSec-dispatch'\)/);
});

test('a path conflict shows the Try again button its message names, on a behind and a current kit', async () => {
  for (const state of ['behind', 'current']) {
    const { run } = kitView(async req => req.action === 'status' ? { state, factoryVersion: 4, appVersion: 3, edited: [] } : { refused: true, state: 'conflict', files: ['a.tsx'], reason: '' });
    run(`MS.detect = { apps: [{ id: 'a', at: 'a' }] }; MS.app = 'a'; MS.fk = { state: 'behind', factoryVersion: 4, appVersion: 3, edited: [] };`);
    await run(`msKitAct('add', false, 'a', 'behind')`);
    const html = run('(() => { const m = msKitModel(); return msRowBtn(m.button && { act: "kit:" + m.button.action, label: m.button.label }, { kitState: m.state }); })()');
    assert.match(run('MS.fkMsg.text'), /press Try again/, state);
    assert.match(html, /data-ms-kit-act="retry"[^>]*>Try again</, state);
    assert.doesNotMatch(html, /Update kit/, state);
    // pressing it rechecks the status and drops the message
    await run(`msKitAct('retry', false, 'a', '${state}')`);
    assert.equal(run('MS.fkMsg'), null);
    assert.doesNotMatch(run('(() => { const m = msKitModel(); return msRowBtn(m.button && { act: "kit:" + m.button.action, label: m.button.label }, { kitState: m.state }); })()'), /Try again/);
  }
});

test('checklist: a saved address keeps its input and offers Save whenever the draft differs from it', () => {
  const base = { kit: KITROW.current, pageComplete: true, url: 'http://localhost:5173/ui-contract/preview/mockup.html' };
  assert.equal(list({ ...base, urlDraft: base.url }).by.address.button, null);
  assert.deepEqual(list({ ...base, urlDraft: 'http://localhost:3000/ui-contract/preview/mockup.html' }).by.address.button, { act: 'ms:url', label: 'Save address' });
  assert.equal(list({ ...base, urlDraft: '   ' }).by.address.button, null);
});

test('checklist: an edited kit keeps Factory\'s warning that local edits are lost, also when the three page files are there', () => {
  const edited = { state: 'edited', text: 'Updating replaces these files with Factory\'s copy. Your edits to them are lost.', files: ['mockup-page.tsx'], button: { action: 'add', update: true, label: 'Yes, replace them' } };
  const c = list({ kit: edited, pageComplete: true });
  assert.equal(c.by.kit.state, 'done'); assert.match(c.by.kit.text, /edits to them are lost/);
  assert.equal(c.by.kit.button.act, 'kit:add');
});

test('checklist: Set up anyway with no detected app opens the manual address path', () => {
  const c = list({ hasApp: true, manual: true, kit: null, urlDraft: 'http://localhost:5173/ui-contract/preview/mockup.html' });
  assert.equal(c.by.kit.state, 'done');
  assert.equal(c.by.address.state, 'todo'); assert.equal(c.by.address.button.act, 'ms:url');
  assert.equal(c.by.cors.state, 'blocked'); // waits for the address, not for a kit
  assert.equal(list({ hasApp: true, kit: null }).by.address.state, 'blocked'); // without Set up anyway it still waits for the kit
});

test('opening the setup page runs no Factory command until Check kit is pressed', async () => {
  const calls = [];
  const { run } = kitView(async req => { calls.push(req); return { state: 'current', factoryVersion: 4 }; }, { host: { factoryKit: async req => { calls.push(req); return { state: 'current', factoryVersion: 4 }; }, mockupSetupDetect: async () => ({ apps: [{ id: 'a', at: 'a', url: 'u' }] }) } });
  await run('msDetect()');
  assert.deepEqual(calls, []);
  const m = run('msKitModel()');
  assert.equal(m.state, 'idle'); assert.equal(m.button.label, 'Check kit');
  await run(`msKitAct('check', false, 'a', 'idle')`);
  assert.equal(calls.length, 1); assert.equal(calls[0].explicit, true);
  assert.equal(run('msKitModel().state'), 'current');
  await run('msDetect()'); assert.equal(calls.length, 2); // once asked, later detections refresh the status
});

test('the setup page opening drops its reads when the registry or the tab changed meanwhile', async () => {
  for (const change of ['root', 'tab']) {
    let renders = 0, release;
    const st = { root: '/r', active: 'special:mockups' };
    const { run, ctx } = (() => { const k = kitView(async () => ({ state: 'current' }), { renderMockups() { renders++; }, openSpecial() {}, mvRootKey: () => st.root, host: { mockupSetupDetect: () => new Promise(resolve => { release = resolve; }), mockupSetupReadKit: async () => null, factoryKit: async () => ({}) } }); return k; })();
    ctx.A.active = 'special:mockups';
    const p = run('mockupSetupOpen()');
    const before = renders;
    if (change === 'root') st.root = '/other'; else ctx.A.active = 'special:work';
    release({ apps: [{ id: 'a', at: 'a', url: 'u' }] }); await p;
    assert.equal(renders, before, change);
    if (change === 'root') assert.equal(run('MS.detect'), null);
  }
});

test('a folder switch clears the setup page state (mvReset calls msReset)', () => {
  const { run } = kitView(async () => ({}));
  run(`MS.detect = { apps: [{ id: 'a' }] }; MS.app = 'a'; MS.url = 'u'; MS.kit = { dir: 'k' }; MS.fk = { state: 'current' }; MS.fkAsked = true; MS.force = true; MS.res = { x: 1 }; MV.setup = true;`);
  const g = run('MS.gen'); run('msReset()');
  assert.equal(run('MS.detect'), null); assert.equal(run('MS.app'), ''); assert.equal(run('MS.url'), null); assert.equal(run('MS.kit'), null);
  assert.equal(run('MS.fk'), null); assert.equal(run('MS.fkAsked'), false); assert.equal(run('MS.force'), false); assert.equal(run('MV.setup'), false); assert.equal(run('MS.gen'), g + 1);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mockupview.js'), 'utf8'), /function mvReset\(\)[^\n]*msReset\(\)/);
});

test('a check result belongs to the address it tested: saving another address makes it stale', async () => {
  const t = kitView(async () => ({ state: 'current' }), { host: { mockupSetupCheck: async () => ({ ok: true, reason: 'fine' }), factoryKit: async () => ({ state: 'current' }), mockupSetupDetect: async () => ({ apps: [] }) } });
  t.run(`A.cfg = { ui: { preview: { url: 'http://a/' } } }`);
  await t.run('msCheck()');
  assert.equal(t.run('MS.res.check.url'), 'http://a/'); // the result carries the address it tested
  t.run(`MS.res.check = { ok: true, reason: 'fine', url: 'http://a/' }`);
  assert.equal(t.run('msCheckShown().ok'), true);
  t.run(`A.cfg = { ui: { preview: { url: 'http://b/' } } }`);
  assert.equal(t.run('msCheckShown()'), null);
  assert.equal(t.run('msFacts(null, null, null).check'), null);
  // an in-flight check for A that answers after B was saved is stored with A's address and stays hidden
  t.run(`A.cfg = { ui: { preview: { url: 'http://a/' } } }; host.mockupSetupCheck = () => new Promise(resolve => { globalThis.done = resolve; });`);
  const p = t.run('msCheck()');
  t.run(`A.cfg = { ui: { preview: { url: 'http://b/' } } }`);
  t.run(`globalThis.done({ ok: true, reason: 'late' })`); await p;
  assert.equal(t.run('MS.res.check.url'), 'http://a/');
  assert.equal(t.run('msCheckShown()'), null);
});

test('saving an address drops the check, so going back to a checked address needs a fresh check', async () => {
  let file = '{}';
  const t = kitView(async () => ({ state: 'current' }), {
    MockupSetup: require('../renderer/mockup-setup.js'), readText: async () => file,
    loadSettings: async () => { t.ctx.A.cfg = JSON.parse(file); },
    host: { mockupSetupCheck: async () => ({ ok: true, reason: 'fine' }), write: async (_, text) => { file = text; }, tree: async () => [], factoryKit: async () => ({ state: 'current' }) },
  });
  t.run(`MS.url = 'http://localhost:5173/ui-contract/preview/mockup.html'`); await t.run('msSaveUrl()');
  await t.run('msCheck()'); t.run(`MS.res.check = { ...MS.res.check, ok: true }`); assert.equal(t.run('msCheckShown().ok'), true); // a green needs a map here; plant one
  t.run(`MS.url = 'http://localhost:5174/ui-contract/preview/mockup.html'`); await t.run('msSaveUrl()');
  t.run(`MS.url = 'http://localhost:5173/ui-contract/preview/mockup.html'`); await t.run('msSaveUrl()');
  assert.equal(t.run('msCheckShown()'), null);
  // a check that started before a save answers after it: dropped
  t.run(`host.mockupSetupCheck = () => new Promise(resolve => { globalThis.done = resolve; })`);
  const p = t.run('msCheck()'); await t.run('msSaveUrl()');
  t.run(`globalThis.done({ ok: true, reason: 'late' })`); await p;
  assert.equal(t.run('MS.res.check'), null);
});

test('Check kit pressed, then the registry changed before Factory answered: nothing is drawn for the old one', async () => {
  let release; let renders = 0;
  const t = kitView(() => new Promise(resolve => { release = resolve; }), { renderMockups() { renders++; }, A: { root: '/r', active: 'special:mockups', cfg: { dispatch: { command: 'factory-s2 run' } } } });
  t.run(`MV.setup = true; MS.detect = { apps: [{ id: 'a', at: 'a' }] }; MS.app = 'a'`);
  const p = t.run(`msKitAct('check', false, 'a', 'idle')`);
  await new Promise(resolve => setImmediate(resolve));
  const before = renders;
  t.run('msReset(); MV.setup = true'); // the folder switched while it ran
  release({ state: 'current' }); await p;
  assert.equal(renders, before);
  // and when nothing changed it does draw the answer
  const u = kitView(async () => ({ state: 'current' }), { renderMockups() { renders++; }, A: { root: '/r', active: 'special:mockups', cfg: { dispatch: { command: 'factory-s2 run' } } } });
  u.run(`MV.setup = true; MS.detect = { apps: [{ id: 'a', at: 'a' }] }; MS.app = 'a'`);
  const n = renders; await u.run(`msKitAct('check', false, 'a', 'idle')`);
  assert.ok(renders > n + 1);
});
