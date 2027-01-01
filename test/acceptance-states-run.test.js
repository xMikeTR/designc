// The generated page-state specs, run for real with Playwright against a small neutral page (no mock of Playwright, no model).
// For each page variant: which of the four cases pass and which fail. The correct page passes all; a page that ignores one state fails
// that state's case; any unrelated console error or unrelated 500 fails every case, including the one that sets up its own 500.
// Needs a Chromium (CHROME_PATH, or a ~/.cache/ms-playwright download); without one the test says so and skips. The axe-core package is
// replaced by a stub: it is not what this proves. The stub takes 200 ms, like a real scan, so a held request released before the checks end would show.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const Core = require('../renderer/core.js');
const F = require('./helpers/acceptance-states-fixtures.js');

function chrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const root = path.join(os.homedir(), '.cache', 'ms-playwright');
  let dirs = []; try { dirs = fs.readdirSync(root).filter(d => /^chromium-\d+$/.test(d)).sort().reverse(); } catch { /* none */ }
  for (const d of dirs) for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-win/chrome.exe', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) { const p = path.join(root, d, rel); if (fs.existsSync(p)) return p; }
  return null;
}
const pw = path.join(__dirname, '..', 'node_modules');
const haveRunner = fs.existsSync(path.join(pw, '@playwright', 'test', 'cli.js'));

const ROWS = [{ Ref: 'R-100', Owner: 'Ada' }, { Ref: 'R-101', Owner: 'Ada' }, { Ref: 'S-200', Owner: 'Bo' }, { Ref: 'S-201', Owner: 'Cy' }];
// An app shell with other content around the page; the rows carry a hidden id; the empty text is split over two elements. The first path
// segment picks the variant. `cross` asks an API on another port with a header that forces a preflight; `no-call` never asks for the data.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Items</title></head><body>
<header><nav><a href="/">Home</a> <a href="/reports">Reports</a></nav><p>Signed in as Ada. Items could not be found? Ask support.</p></header>
<aside><h2>Shortcuts</h2><ul><li>Recent items</li><li>Items appear in reports</li></ul></aside>
<main id="root"></main><footer>Items v1</footer><script>
const V = location.pathname.split('/')[1], root = document.getElementById('root'), API = V === 'cross' ? '__API__' : '';
const put = h => { root.innerHTML = '<h1>Items</h1><button>Save</button>' + h; };
put(V === 'no-loading' ? '' : '<p role="status" aria-label="Loading items">Loading items</p>');
if (V === 'noise') console.error('something unrelated broke');
if (V === 'other-500') fetch('/api/other');
if (V !== 'no-call') fetch(API + '/api/items', V === 'cross' ? { headers: { 'x-trace': '1' } } : undefined).then(async r => {
  if (!r.ok) { if (V === 'logs-error') console.error('load failed'); return put(V === 'ignore-error' ? '' : '<p role="alert">Items could not be loaded</p>'); }
  const rows = await r.json();
  if (!rows.length) return put(V === 'ignore-empty' ? '' : '<div><p>No items yet</p><p>Items appear here when they are added.</p></div>');
  put('<table>' + rows.map((x, i) => '<tr><td style="display:none">id-' + i + '</td><td>' + x.Ref + '</td><td>' + x.Owner + '</td></tr>').join('') + '</table>');
});
</script></body></html>`;

function serve(api) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = req.url.split('?')[0];
      if (u === '/api/items' && req.method === 'GET') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(ROWS)); }
      if (u === '/api/other') { res.statusCode = 500; return res.end('{}'); }
      if (u === '/favicon.ico') { res.statusCode = 204; return res.end(); }
      res.setHeader('content-type', 'text/html'); res.end(PAGE.replace('__API__', api || ''));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

// Another port with an API that knows no cross-origin headers (and answers 404 to the preflight): only the interception can make the page work.
const other = () => new Promise(resolve => { const srv = http.createServer((req, res) => { res.statusCode = 404; res.end('no'); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); });

// The generated files of the four-case criterion in a project folder that has Playwright (the repo's own) and the axe stub.
function project(dir, files) {
  for (const f of files) { const p = path.join(dir, f.path); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.text); }
  fs.mkdirSync(path.join(dir, 'node_modules', '@axe-core', 'playwright'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@axe-core', 'playwright', 'package.json'), '{"name":"@axe-core/playwright","main":"index.js"}');
  fs.writeFileSync(path.join(dir, 'node_modules', '@axe-core', 'playwright', 'index.js'), 'class AxeBuilder { async analyze() { await new Promise(r => setTimeout(r, 200)); return { violations: [] }; } }\nmodule.exports = AxeBuilder;\nmodule.exports.default = AxeBuilder;\n');
  fs.mkdirSync(path.join(dir, 'node_modules', '@playwright'), { recursive: true });
  for (const n of ['@playwright/test', 'playwright', 'playwright-core']) fs.symlinkSync(fs.realpathSync(path.join(pw, n)), path.join(dir, 'node_modules', n), 'dir');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"neutral","private":true}');
  fs.writeFileSync(path.join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'tests/acceptance', timeout: 15000, reporter: [['json', { outputFile: 'result.json' }]], use: { baseURL: process.env.CFG_BASE_URL ?? process.env.DESIGNC_BASE_URL, launchOptions: { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } } });\n`);
}
function run(dir, base, cfgBase) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const p = spawn('nice', ['-n', '19', process.execPath, path.join(pw, '@playwright', 'test', 'cli.js'), 'test', '--workers=1'], { cwd: dir, env: { ...process.env, DESIGNC_BASE_URL: base, ...(cfgBase ? { CFG_BASE_URL: cfgBase } : {}), CHROME_PATH: chrome(), PW_TEST_HTML_REPORT_OPEN: 'never' } });
    let log = ''; p.stdout.on('data', d => { log += d; }); p.stderr.on('data', d => { log += d; });
    const kill = setTimeout(() => p.kill('SIGKILL'), 90000);
    p.on('close', () => {
      clearTimeout(kill);
      let r = {}; try { r = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')); } catch { /* reported below */ }
      const got = {}, errs = {}, walk = s => { for (const sp of s.specs || []) { got[sp.title] = sp.tests.map(t => t.results.map(x => x.status).pop() || t.status).pop(); errs[sp.title] = sp.tests.flatMap(t => t.results.flatMap(x => (x.errors || []).map(e => String(e.message).replace(/\u001b\[[0-9;]*m/g, '')))).join('\n'); } (s.suites || []).forEach(walk); };
      (r.suites || []).forEach(walk);
      resolve({ got, errs, log, ms: Date.now() - t0 });
    });
  });
}

const P = 'passed', X = 'failed';
// [variant path, what each of the four cases does, config baseURL when it differs from the page's]
const EXPECT = {
  ok: { ready: P, loading: P, empty: P, error: P },
  'ignore-error': { ready: P, loading: P, empty: P, error: X },
  'ignore-empty': { ready: P, loading: P, empty: X, error: P },     // caught by a check derived from the approved picture, not by one the person wrote
  'no-loading': { ready: P, loading: X, empty: P, error: P },
  noise: { ready: X, loading: X, empty: X, error: X },
  'other-500': { ready: X, loading: X, empty: X, error: X },
  'logs-error': { ready: P, loading: P, empty: P, error: X },
  cross: { ready: P, loading: P, empty: P, error: P },              // the API is on another port: the answers carry the cross-origin headers and the preflight is answered
  'no-call': { ready: X, loading: P, empty: X, error: X },          // the page never asks: it says so where the case fails, and the case that passes anyway stays passing
};

test('generated page-state specs, run in a browser: right page passes, a page that ignores a state or breaks elsewhere fails', { skip: !chrome() ? 'no Chromium found (set CHROME_PATH)' : !haveRunner ? 'no @playwright/test installed' : false, timeout: 600000 }, async () => {
  const { files } = Core.acceptanceSpecs({ model: F.model, criteria: [F.four()], screens: F.specs(), trees: F.approved() });
  assert.ok(files.some(f => /\/page-state\.ts$/.test(f.path)), 'the specs come with page-state.ts');
  const api = await other(), srv = await serve(`http://127.0.0.1:${api.address().port}`), dirs = [];
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const out = []; // one browser at a time: other tests in the suite are timing-sensitive
    const runs = [...Object.keys(EXPECT).map(v => [v, v, null]), ['ok, config baseURL elsewhere', 'ok', 'http://127.0.0.1:9']];
    for (const [name, v, cfg] of runs) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-states-')); dirs.push(dir);
      project(dir, files);
      out.push([name, v, await run(dir, `${base}/${v}/`, cfg)]);
    }
    for (const [name, v, r] of out) assert.deepEqual(r.got, EXPECT[v], `page variant "${name}" (${r.ms} ms)\n${r.log.slice(-1500)}`);
    const never = /the page never called GET \/api\/items, so the state could not be set up/;
    const noCall = out.find(x => x[0] === 'no-call')[2];
    for (const t of ['ready', 'empty', 'error']) assert.match(noCall.errs[t], never, `${t} says the state could not be set up`);
    assert.doesNotMatch(noCall.errs.loading, never);
    for (const [name, v, r] of out) if (v !== 'no-call') for (const e of Object.values(r.errs)) assert.doesNotMatch(e, never, `${name} did call the API`);
  } finally { srv.close(); api.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
});

const skipBrowser = !chrome() ? 'no Chromium found (set CHROME_PATH)' : !haveRunner ? 'no @playwright/test in node_modules' : false;

test('a tree captured from real Chromium with names that Playwright writes quoted is read whole', { skip: skipBrowser }, async () => {
  const AT = require('../renderer/acceptance-trees.js');
  const { chromium } = require(path.join(pw, 'playwright-core'));
  const b = await chromium.launch({ executablePath: chrome(), args: ['--no-sandbox'] });
  try {
    const page = await b.newPage();
    await page.setContent(`<main><h1>Items</h1><table><tr aria-label="A: b"><td>Status: open</td><td>Bo's "x": y</td></tr><tr><td>R-1</td><td>Ada</td></tr></table><button>Save: now</button><p>Note: all is well</p></main>`);
    const yml = await page.locator('body').ariaSnapshot();
    assert.match(yml, /^\s*- '/m, 'Playwright wrote at least one key quoted:\n' + yml);
    const items = AT.parse(yml);
    assert.ok(items, 'the whole tree is readable:\n' + yml);
    const texts = items.map(x => x.text);
    for (const t of ['A: b', 'Status: open', 'Save: now', 'R-1']) assert.ok(texts.some(x => x.includes(t)), `${t} is read:\n${yml}`);
    assert.ok(texts.some(x => x.includes('Bo\'s "x": y')), 'the apostrophe and quotes survive:\n' + yml);
  } finally { await b.close(); }
});

test('a holdout spec with a page state runs in a folder that has fixture.ts and no page-state.ts', { skip: skipBrowser }, async () => {
  const visible = Core.acceptanceSpecs({ model: F.model, criteria: [F.criterion([F.caseOf('staging', { uses: ['busy'] }), F.caseOf('empty', { holdout: true })])], screens: F.specs(), trees: F.approved() });
  assert.deepEqual(visible.files.map(f => path.basename(f.path)).sort(), ['AC-1.spec.ts', 'fixture.ts']);
  const h = Core.holdoutSpec({ model: F.model, criteria: [F.criterion([F.caseOf('staging', { uses: ['busy'] }), F.caseOf('empty', { holdout: true })])], criterion: 'AC-1', index: 1, screens: F.specs(), trees: F.approved(), consoleAllow: [] });
  const specPath = visible.files.find(f => /AC-1\.spec\.ts$/.test(f.path)).path;
  const api = await other(), srv = await serve(`http://127.0.0.1:${api.address().port}`), dirs = [];
  try {
    const out = {};
    for (const v of ['ok', 'ignore-empty']) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-hold-')); dirs.push(dir);
      project(dir, [...visible.files.filter(f => /fixture\.ts$/.test(f.path)), { path: specPath, text: h.spec }]);
      assert.ok(!fs.existsSync(path.join(dir, 'tests/acceptance/page-state.ts')));
      out[v] = await run(dir, `http://127.0.0.1:${srv.address().port}/${v}/`);
    }
    assert.deepEqual(out.ok.got, { empty: P }, out.ok.log.slice(-1500));
    assert.deepEqual(out['ignore-empty'].got, { empty: X }, out['ignore-empty'].log.slice(-1500)); // caught by the check derived from the approved picture
  } finally { srv.close(); api.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
});
