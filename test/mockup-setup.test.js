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
  for (const label of ['Use another copy…', 'Add the preview page', 'Save address', 'Check it', 'Ask the agent to draft the registry']) assert.ok(wiz.includes(label), label);
  assert.doesNotMatch(wiz, /termInput|typeInTerminal|child_process/);
  const pkg = require('../package.json');
  assert.ok(pkg.build.files.includes('mockup-setup-io.js'));
  const Policy = require('../renderer/policy.js'), Agents = require('../renderer/agents.js');
  assert.ok(Policy.WRITE_TOOLS.includes('propose_preview_file'));
  assert.equal(Policy.verdict(Agents.config('project', {}), 'propose_preview_file'), 'ask');
  assert.equal(Policy.verdict(Agents.config('analyst', {}), 'propose_preview_file'), 'deny');
  assert.match(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), /mockup-setup\.js[\s\S]*mockupsetupview\.js/);
});

test('checklist: each undone step has the one existing button, done rows have none', () => {
  const rows = f => Object.fromEntries(MS.checklist(f).map(r => [r.key, r]));
  const a = rows({ pack: false, registry: false, asbuilt: false, hasUi: false, previewUrl: null });
  assert.deepEqual([a.pack.done, a.map.done, a.real.done], [false, false, false]);
  assert.equal(a.pack.button.act, 'uipack'); assert.equal(a.pack.button.label, 'Set up a UI pack');
  assert.match(a.pack.text, /plain HTML/);
  assert.equal(a.map.button.label, 'Extract the as-built map'); assert.equal(a.real.button.label, 'Set up real components');
  assert.equal(a.start.button.label, 'New screen'); assert.equal(a.start.button2, null);
  const b = rows({ pack: false, registry: true, asbuilt: true, hasUi: true, previewUrl: 'http://x/mockup.html' });
  assert.equal(b.pack.button.act, 'pinui'); assert.equal(b.map.done, true); assert.equal(b.map.button, null);
  assert.equal(b.real.done, true); assert.equal(b.real.button, null); assert.equal(b.start.button2.label, 'Pick a screen on the code map');
  assert.equal(rows({ pack: true }).pack.button, null);
  const c = rows({ asbuilt: true, hasUi: false });
  assert.equal(c.map.done, false); assert.equal(c.map.button, null); // extracted but no screens: nothing to press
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

test('the pack row of the checklist uses Flow.packStep', () => {
  const Flow = require('../renderer/flow.js');
  for (const f of [{ pack: false, registry: true }, { pack: false, registry: false }]) {
    const row = MS.checklist({ ...f, asbuilt: true }).find(r => r.key === 'pack'), s = Flow.packStep(f);
    assert.deepEqual(row.button, { act: s.action, label: s.label });
  }
  assert.equal(MS.checklist({ pack: true }).find(r => r.key === 'pack').button, null);
});

test('choosing another app drops the previous app\'s kit state and ignores its late status answer', async () => {
  const vm = require('vm');
  const FactoryCheck = require('../renderer/factorycheck.js');
  const pending = {};
  const ctx = vm.createContext({
    FactoryCheck, A: { root: '/r', cfg: { dispatch: { command: 'factory-s2 run' } } }, localStorage: { getItem() { return null; }, setItem() {} },
    renderMockups() {}, esc: s => s, document: { addEventListener() {} },
    host: { factoryKit: req => new Promise(resolve => { pending[req.app] = resolve; }) },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/mockupsetupview.js'), 'utf8'), ctx);
  vm.runInContext(`MS.detect = { apps: [{ id: 'a', at: 'a' }, { id: 'b', at: 'b' }] }; MS.app = 'a'; MS.fkMsg = { ok: false, text: 'old' }; MS.fkConfirm = true;`, ctx);
  const first = vm.runInContext('msKitStatus()', ctx);
  const switched = vm.runInContext(`msPickApp('b')`, ctx);
  assert.equal(vm.runInContext('MS.fkMsg', ctx), null);
  assert.equal(vm.runInContext('MS.fkConfirm', ctx), false);
  pending.a({ state: 'edited', edited: ['x'] }); await first;
  assert.equal(vm.runInContext('MS.fk', ctx), null); // a's answer is not b's
  pending.b({ state: 'current' }); await switched;
  assert.equal(vm.runInContext('MS.fk.state', ctx), 'current');
});

function kitView(factoryKit, extra = {}) {
  const vm = require('vm');
  const ctx = vm.createContext({
    FactoryCheck: require('../renderer/factorycheck.js'), A: { root: '/r', cfg: { dispatch: { command: 'factory-s2 run' } } }, localStorage: { getItem() { return null; }, setItem() {} },
    renderMockups() {}, esc: s => s, document: { addEventListener() {} }, host: { factoryKit, mockupSetupDetect: async () => ({ apps: [] }) }, ...extra,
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
    const html = run('msKitRow()');
    assert.match(run('MS.fkMsg.text'), /press Try again/, state);
    assert.match(html, /data-ms-kit-act="retry"[^>]*>Try again</, state);
    assert.doesNotMatch(html, /Update kit/, state);
    // pressing it rechecks the status and drops the message
    await run(`msKitAct('retry', false, 'a', '${state}')`);
    assert.equal(run('MS.fkMsg'), null);
    assert.doesNotMatch(run('msKitRow()'), /Try again/);
  }
});
