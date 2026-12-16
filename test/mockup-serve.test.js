const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { serve } = require('../mockup-serve.js');
const Headless = require('../headless');

const APP = path.resolve(__dirname, '..');
const spec = fs.readFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), 'utf8');

function registry(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-mockup-'));
  const reg = path.join(dir, 'reg');
  fs.cpSync(path.join(APP, 'fixtures/ui-project'), reg, { recursive: true });
  fs.mkdirSync(path.join(reg, 'mockups/bordereaux'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'mockups/bordereaux/spec.json'), spec);
  if (extra.settings) fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')), ...extra.settings }));
  return { dir, reg };
}

test('mockup: serves the generated page for a mockup name with a strict CSP, and the state query picks the state', () => {
  const { dir, reg } = registry();
  try {
    const r = serve(reg, 'mockup://m/bordereaux?state=ready');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /text\/html/);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.doesNotMatch(r.headers['content-security-policy'], /connect-src|frame-src/);
    assert.match(r.body, /data-ui-id="hdr"/);
    assert.match(serve(reg, 'mockup://m/bordereaux?state=loading').body, /Loading\.\.\./);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('mockup: only a plain name under mockups/ is served; traversal, other hosts and other schemes are refused', () => {
  const { dir, reg } = registry();
  fs.writeFileSync(path.join(dir, 'secret.json'), '{}');
  try {
    for (const u of ['mockup://m/..%2f..%2fsecret', 'mockup://m/../secret', 'mockup://m/bordereaux/spec.json', 'mockup://m/Bordereaux', 'mockup://m/', 'mockup://evil/bordereaux', 'mockup://m/missing', 'file:///etc/passwd', 'not a url', 'mockup://m/bordereaux%00', 'mockup://m/.designc'])
      assert.ok(serve(reg, u).status >= 400, u);
    assert.equal(serve(null, 'mockup://m/bordereaux').status, 404);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('mockup: real mode needs ui.preview.url; the page frames only that origin and posts the spec there', () => {
  const none = registry();
  try { assert.equal(serve(none.reg, 'mockup://m/bordereaux?real=1').status, 404); } finally { fs.rmSync(none.dir, { recursive: true, force: true }); }
  const bad = registry({ settings: { ui: { preview: { url: 'javascript:alert(1)' } } } });
  try { assert.equal(serve(bad.reg, 'mockup://m/bordereaux?real=1').status, 400); } finally { fs.rmSync(bad.dir, { recursive: true, force: true }); }
  const ok = registry({ settings: { ui: { preview: { url: 'http://localhost:5173/preview.html' } } } });
  try {
    const r = serve(ok.reg, 'mockup://m/bordereaux?real=1&state=ready');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-security-policy'], /frame-src http:\/\/localhost:5173$/);
    assert.match(r.body, /<iframe id="mk-real" src="http:\/\/localhost:5173\/preview.html">/);
    assert.match(r.body, /designc-mockup/);
    // The child frame inherits the sandbox, so its origin is opaque: the relay targets the window ('*'), never the app's origin.
    assert.match(r.body, /selected:sel\},'\*'\)/);
    assert.doesNotMatch(r.body, /D\.origin\)|e\.origin/);
  } finally { fs.rmSync(ok.dir, { recursive: true, force: true }); }
});

test('mockups/ is never read by the gate: a registry with a broken mockup reports exactly what it does without one', () => {
  const { dir, reg } = registry();
  try {
    const without = path.join(dir, 'plain');
    fs.cpSync(reg, without, { recursive: true });
    fs.rmSync(path.join(without, 'mockups'), { recursive: true });
    fs.mkdirSync(path.join(reg, 'mockups/broken'), { recursive: true });
    fs.writeFileSync(path.join(reg, 'mockups/broken/spec.json'), '{not json');
    const a = Headless.check(reg), b = Headless.check(without);
    assert.ok(a.report && b.report, JSON.stringify(a.error || b.error));
    assert.deepEqual(a.report, b.report);
    assert.deepEqual(Object.keys(a.state.files).filter(k => /mockups/.test(k)), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('mockups/ is named only by the mockup modules: gate, freeze and handover sources never mention it', () => {
  const allowed = new Set(['renderer/mockup.js', 'renderer/mockupview.js', 'renderer/mockupsetupview.js', 'mockup-serve.js', 'renderer/agent.js', 'renderer/app.js', 'renderer/codemapview.js']);
  const hits = [];
  const walk = d => { for (const n of fs.readdirSync(path.join(APP, d), { withFileTypes: true })) {
    const rel = d ? `${d}/${n.name}` : n.name;
    if (n.isDirectory()) { if (!/^(node_modules|test|e2e|docs|fixtures|sample-registry|sample-codebase|python|audit|dev|demo|tests|\.git)$/.test(n.name)) walk(rel); }
    else if (/\.js$/.test(n.name) && /mockups\//.test(fs.readFileSync(path.join(APP, rel), 'utf8')) && !allowed.has(rel)) hits.push(rel);
  } };
  walk('');
  assert.deepEqual(hits, []);
  const app = fs.readFileSync(path.join(APP, 'renderer/app.js'), 'utf8');
  const lines = app.split('\n').filter(l => /mockups\//.test(l));
  assert.ok(lines.every(l => !/freeze|handover|gate/i.test(l)), lines.join('\n'));
});

test('the page CSP allows frames from mockup: only', () => {
  const html = fs.readFileSync(path.join(APP, 'renderer/index.html'), 'utf8');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /frame-src mockup:(;|$)/);
  assert.doesNotMatch(csp, /frame-src[^;]*(http|\*)/);
});
