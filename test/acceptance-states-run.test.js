// The generated page-state specs, run for real with Playwright against a small neutral page (no mock of Playwright, no model).
// For each page variant: which of the four cases pass and which fail. The correct page passes all; a page that ignores one state fails
// that state's case; any unrelated console error or unrelated 500 fails every case, including the one that sets up its own 500.
// Needs a Chromium (CHROME_PATH, or a ~/.cache/ms-playwright download); without one the test says so and skips. The axe-core package is
// replaced by a stub: it is not what this proves.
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
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Items</title></head><body><main id="root"></main><script>
const V = location.pathname.split('/')[1], root = document.getElementById('root');
const put = h => { root.innerHTML = h; };
put(V === 'no-loading' ? '' : '<p role="status" aria-label="Loading items">Loading items</p>');
if (V === 'noise') console.error('something unrelated broke');
if (V === 'other-500') fetch('/api/other');
fetch('/api/items').then(async r => {
  if (!r.ok) { if (V === 'logs-error') console.error('load failed'); return put(V === 'ignore-error' ? '' : '<p role="alert">Items could not be loaded</p>'); }
  const rows = await r.json();
  if (!rows.length) return put(V === 'ignore-empty' ? '' : '<p role="status" aria-label="No items yet">No items yet</p>');
  put('<table>' + rows.map(x => '<tr><td>' + x.Ref + '</td><td>' + x.Owner + '</td></tr>').join('') + '</table>');
});
</script></body></html>`;

function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = req.url.split('?')[0];
      if (u === '/api/items' && req.method === 'GET') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(ROWS)); }
      if (u === '/api/other') { res.statusCode = 500; return res.end('{}'); }
      if (u === '/favicon.ico') { res.statusCode = 204; return res.end(); }
      res.setHeader('content-type', 'text/html'); res.end(PAGE);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

// The generated files of the four-case criterion in a project folder that has Playwright (the repo's own) and the axe stub.
function project(dir, files) {
  for (const f of files) { const p = path.join(dir, f.path); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.text); }
  fs.mkdirSync(path.join(dir, 'node_modules', '@axe-core', 'playwright'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@axe-core', 'playwright', 'package.json'), '{"name":"@axe-core/playwright","main":"index.js"}');
  fs.writeFileSync(path.join(dir, 'node_modules', '@axe-core', 'playwright', 'index.js'), 'class AxeBuilder { async analyze() { return { violations: [] }; } }\nmodule.exports = AxeBuilder;\nmodule.exports.default = AxeBuilder;\n');
  fs.mkdirSync(path.join(dir, 'node_modules', '@playwright'), { recursive: true });
  for (const n of ['@playwright/test', 'playwright', 'playwright-core']) fs.symlinkSync(fs.realpathSync(path.join(pw, n)), path.join(dir, 'node_modules', n), 'dir');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"neutral","private":true}');
  fs.writeFileSync(path.join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'tests/acceptance', timeout: 15000, reporter: [['json', { outputFile: 'result.json' }]], use: { baseURL: process.env.DESIGNC_BASE_URL, launchOptions: { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } } });\n`);
}
function run(dir, base) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const p = spawn('nice', ['-n', '19', process.execPath, path.join(pw, '@playwright', 'test', 'cli.js'), 'test', '--workers=1'], { cwd: dir, env: { ...process.env, DESIGNC_BASE_URL: base, CHROME_PATH: chrome(), PW_TEST_HTML_REPORT_OPEN: 'never' } });
    let log = ''; p.stdout.on('data', d => { log += d; }); p.stderr.on('data', d => { log += d; });
    const kill = setTimeout(() => p.kill('SIGKILL'), 90000);
    p.on('close', () => {
      clearTimeout(kill);
      let r = {}; try { r = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')); } catch { /* reported below */ }
      const got = {}, walk = s => { for (const sp of s.specs || []) got[sp.title] = sp.tests.map(t => t.results.map(x => x.status).pop() || t.status).pop(); (s.suites || []).forEach(walk); };
      (r.suites || []).forEach(walk);
      resolve({ got, log, ms: Date.now() - t0 });
    });
  });
}

const P = 'passed', X = 'failed';
const EXPECT = {
  ok: { ready: P, loading: P, empty: P, error: P },
  'ignore-error': { ready: P, loading: P, empty: P, error: X },
  'ignore-empty': { ready: P, loading: P, empty: X, error: P },
  'no-loading': { ready: P, loading: X, empty: P, error: P },
  noise: { ready: X, loading: X, empty: X, error: X },
  'other-500': { ready: X, loading: X, empty: X, error: X },
  'logs-error': { ready: P, loading: P, empty: P, error: X },
};

test('generated page-state specs, run in a browser: right page passes, a page that ignores a state or breaks elsewhere fails', { skip: !chrome() ? 'no Chromium found (set CHROME_PATH)' : !haveRunner ? 'no @playwright/test installed' : false, timeout: 300000 }, async () => {
  const { files } = Core.acceptanceSpecs({ model: F.model, criteria: [F.four()], screens: F.specs() });
  const srv = await serve(), port = srv.address().port, dirs = [];
  try {
    const out = []; // one browser at a time: other tests in the suite are timing-sensitive
    for (const v of Object.keys(EXPECT)) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-states-')); dirs.push(dir);
      project(dir, files);
      out.push([v, await run(dir, `http://127.0.0.1:${port}/${v}/`)]);
    }
    for (const [v, r] of out) assert.deepEqual(r.got, EXPECT[v], `page variant "${v}" (${r.ms} ms)\n${r.log.slice(-1500)}`);
  } finally { srv.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
});
