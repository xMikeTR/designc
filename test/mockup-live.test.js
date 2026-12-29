const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Mockup = require('../renderer/mockup');
const { serve } = require('../mockup-serve');
const spec = require('../fixtures/ui-project/ui/specs/bordereaux.json');

test('preview revision tracker deduplicates drafts and only confirms the exact requested state', () => {
  let seq = 0;
  const s = Mockup.previewSession(() => ++seq);
  assert.equal(s.request(spec, 'ready').revision, 1);
  assert.equal(s.request(structuredClone(spec), 'ready').revision, 1);
  assert.equal(s.acknowledge({ type: 'mockup-rendered', revision: 1, state: 'empty' }), false);
  assert.equal(s.acknowledge({ type: 'mockup-rendered', revision: 1, state: 'ready' }), true);
  assert.equal(s.accepts({ revision: 1 }), true);
  assert.equal(s.accepts({}), false);
  assert.equal(s.request(spec, 'empty').revision, 2);
  assert.equal(s.rendered, false);
  assert.equal(s.supported, true);
  assert.equal(s.accepts({ revision: 1 }), false);
  assert.equal(s.acknowledge({ type: 'mockup-rendered', revision: 1, state: 'ready' }), false);
  assert.equal(s.acknowledge({ type: 'mockup-rendered', revision: 2, state: 'empty' }), true);
  assert.equal(s.accepts({ revision: 2 }), true);
  const next = Mockup.previewSession(() => ++seq);
  assert.equal(next.request(spec, 'empty').revision, 3);
  assert.equal(next.accepts({}), true); // legacy fixture, before negotiation
  assert.equal(next.accepts({ revision: 2 }), false);
});

test('the actual relay script routes revisioned snapshots and rejects untrusted or stale messages', () => {
  const page = Mockup.relayPage(spec, 'ready', 'http://localhost:5173/preview.html');
  assert.match(page.csp, /frame-src http:\/\/localhost:5173$/);
  const data = page.html.match(/<script type="application\/json" id="mk-data">([\s\S]*?)<\/script>/)[1];
  const script = page.html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const down = [], up = [], handlers = {};
  const parent = { postMessage: d => up.push(d) }, child = { postMessage: d => down.push(d) };
  const frame = { contentWindow: child, addEventListener: (k, cb) => { handlers[k] = cb; } };
  vm.runInNewContext(script, { parent, document: { getElementById: id => id === 'mk-data' ? { textContent: data } : frame }, addEventListener: (k, cb) => { handlers[k] = cb; } });
  const from = (source, d) => handlers.message({ source, data: d });
  handlers.load();
  assert.equal(down.at(-1).state, 'ready');
  const update = { type: 'mockup-update', spec, state: 'empty', revision: 2 };
  from({}, update);
  assert.equal(down.length, 1);
  from(parent, update);
  assert.equal(down.at(-1).revision, 2);
  assert.equal(down.at(-1).state, 'empty');
  from(parent, { ...update, revision: 1, state: 'ready' });
  from(parent, { ...update, revision: 3, spec: { screen: 'other' } });
  assert.equal(down.length, 2);
  from(child, { type: 'mockup-rendered', revision: 1, state: 'ready' });
  from({}, { type: 'mockup-rendered', revision: 2, state: 'empty' });
  from(child, { type: 'mockup-rendered', revision: 2, state: 'ready' });
  from(child, { type: 'mockup-state', revision: 1, to: 'ready' });
  assert.equal(up.length, 0);
  from(child, { type: 'mockup-rendered', revision: 2, state: 'empty' });
  assert.equal(up.length, 1);
  from(parent, { type: 'mockup-mode', mode: 'select' });
  assert.equal(down.at(-1).revision, 2);
  assert.equal(down.at(-1).mode, 'select');
  handlers.load(); // the child can reload due to HMR and gets the latest snapshot
  assert.equal(down.at(-1).revision, 2);
});

test('real preview protocol refuses schema-invalid drafts before creating a relay', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-live-'));
  try {
    fs.mkdirSync(path.join(root, 'mockups/bordereaux'), { recursive: true });
    const file = path.join(root, 'mockups/bordereaux/spec.json');
    fs.writeFileSync(path.join(root, 'designc.json'), JSON.stringify({ ui: { preview: { url: 'http://localhost:5173/preview.html' } } }));
    fs.writeFileSync(file, JSON.stringify(spec));
    assert.equal(serve(root, 'mockup://m/bordereaux?state=ready&real=1').status, 200);
    fs.writeFileSync(file, JSON.stringify({ ...spec, screen: 'wrong' }));
    assert.equal(serve(root, 'mockup://m/bordereaux?state=ready&real=1').status, 400);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('live preview snapshots are scoped to the open registry', () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
  // onFolder drops every cached draft when the registry changes.
  assert.match(app.slice(app.indexOf('async function onFolder')), /A\.root = info;[^\n]*mvReset\(\)/);
  const grab = n => view.match(new RegExp(`function ${n}\\([^\\n]*\\n`))[0];
  const ctx = { A: { root: { root: '/reg/a' } }, MV: { cache: {}, stacks: {}, agreed: {}, loading: new Set(), rev: 0 } };
  vm.createContext(ctx);
  vm.runInContext(['mvRootKey', 'mvReset', 'mvOwn'].map(grab).join('\n'), ctx);
  ctx.MV.cache.booking = { text: '{}', spec: {}, root: '/reg/a' };
  assert.equal(vm.runInContext('mvOwn(MV.cache.booking)', ctx), true);
  // Switching registry without a reset still never counts the old draft as current.
  ctx.A.root = { root: '/reg/b' };
  assert.equal(vm.runInContext('mvOwn(MV.cache.booking)', ctx), false);
  vm.runInContext('mvReset()', ctx);
  assert.deepEqual(Object.keys(ctx.MV.cache), []);
  // mvSendLive refuses a preview or snapshot from another root before posting.
  assert.match(view, /function mvSendLive\(live, spec, state\) \{\n {2}if \(live\.root !== mvRootKey\(\) \|\| !mvOwn\(MV\.cache\[MV\.name\]\)/);
  assert.match(view, /MV\.cache\[name\] = \{ text, spec: mvParse\(text\), root \}/);
});

test('a write that finishes after a registry switch is discarded, and Reload re-reads the draft first', async () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  const grabBlock = (start, end) => view.slice(view.indexOf(start), view.indexOf(end));
  const code = grabBlock('function mvRootKey', '// The first-run checklist');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const ctx = { A: { root: { root: '/reg/a' }, tree: 'old' }, AG: { approved: new Map() }, Mockup: { push: (s, t) => t, stackOf: t => t },
    mvPath: n => `mockups/${n}/spec.json`, mvLoadAgreed: async () => {},
    host: { read: async () => '{"a":1}', write: () => gate, tree: async () => 'tree-a' } };
  ctx.MV = { cache: {}, stacks: { m: 's' }, agreed: {}, loading: new Set(), rev: 0 };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const pending = vm.runInContext("mvWrite('m', '{\"old\":true}')", ctx);
  ctx.A.root = { root: '/reg/b' }; vm.runInContext('mvReset()', ctx);
  release(); await pending;
  assert.deepEqual(Object.keys(ctx.MV.cache), []);
  assert.equal(ctx.A.tree, 'old');
  assert.match(view, /a === 'reload'\) \{[^\n]*mvReload\(was, seq\)[^\n]*mvRefresh\(\)/);
});

test('mvWrite with no undo stack aborts when the registry changes during the first read', async () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  const code = view.slice(view.indexOf('function mvRootKey'), view.indexOf('// The first-run checklist'));
  let release; const gate = new Promise(resolve => { release = resolve; });
  const writes = [];
  const ctx = { A: { root: { root: '/reg/a' }, tree: 'old' }, AG: { approved: new Map() }, Mockup: { push: (s, t) => t, stackOf: t => t },
    mvPath: n => `mockups/${n}/spec.json`, mvLoadAgreed: async () => {},
    host: { read: () => gate, write: async (p, t) => { writes.push(p); }, tree: async () => 't' } };
  ctx.MV = { cache: {}, stacks: {}, agreed: {}, loading: new Set(), rev: 0 };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const pending = vm.runInContext("mvWrite('m', '{\"old\":1}')", ctx);
  ctx.A.root = { root: '/reg/b' }; vm.runInContext('mvReset()', ctx);
  release('{}'); await pending;
  assert.deepEqual(writes, []);
  assert.deepEqual(Object.keys(ctx.MV.stacks), []);
  assert.deepEqual(Object.keys(ctx.MV.cache), []);
});

test('Reload reconciles through the watcher path and only redraws when still on the Mockups view', () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  assert.match(view, /async function mockupChanged[\s\S]*?await mvReconcile\(name\)/);
  assert.match(view, /function mvRefresh\(\) \{ if \(A\.active === 'special:mockups'\) renderMockups\(\)/);
  assert.doesNotMatch(view, /a === 'reload'[^\n]*renderMockups\(\)/);
});

function mvHarness(extra = {}) {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  const code = view.slice(view.indexOf('const mvPath'), view.indexOf('// The first-run checklist'))
    + view.slice(view.indexOf('async function mockupAgentEdit'), view.indexOf('function mockupsSidebar'));
  const ctx = { A: { root: { root: '/reg/a' }, active: 'x', tree: 'old' }, AG: { approved: new Map() },
    Mockup: { push: (s, t) => ({ at: 0, t }), stackOf: t => ({ at: 0, t }), specPath: n => `mockups/${n}/spec.json`, validName: () => true,
      parseAgreed: t => JSON.parse(t), checkDraft: (n, spec) => ({ text: '{"x":1}', spec, notes: [] }), render: () => ({ newCount: 0 }) },
    Ui: {}, mvPack: () => ({}), mvRefresh() {}, toast() {}, plural: n => String(n), mockupOpen() {}, ...extra };
  ctx.MV = { cache: {}, stacks: {}, agreed: {}, loading: new Set(), rev: 0, name: null };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return ctx;
}

test('edit_mockup captures the registry before the agreement read and reports cancellation', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const writes = [];
  const ctx = mvHarness({ host: { read: () => gate, write: async p => { writes.push(p); }, tree: async () => 't' } });
  const pending = vm.runInContext("mockupAgentEdit({ name: 'm', spec: {} })", ctx);
  ctx.A.root = { root: '/reg/b' }; vm.runInContext('mvReset()', ctx);
  release(null);
  const out = await pending;
  assert.equal(out.error, 'cancelled: registry changed');
  assert.deepEqual(writes, []);
  assert.deepEqual(Object.keys(ctx.MV.agreed), []); // the stale read did not populate the new registry's cache
});

test('edit_mockup stops when the registry changes during the write, and an agreed mockup stays read-only', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const ctx = mvHarness({ host: { read: async p => (p.endsWith('agreed.json') ? null : '{}'), write: () => gate, tree: async () => 't' } });
  const pending = vm.runInContext("mockupAgentEdit({ name: 'm', spec: {} })", ctx);
  await new Promise(resolve => setImmediate(resolve));
  ctx.A.root = { root: '/reg/b' }; vm.runInContext('mvReset()', ctx);
  release();
  assert.equal((await pending).error, 'cancelled: registry changed');
  const agreed = mvHarness({ host: { read: async p => (p.endsWith('agreed.json') ? '{"by":"x"}' : '{}'), write: async () => { throw Error('must not write'); }, tree: async () => 't' } });
  assert.match((await vm.runInContext("mockupAgentEdit({ name: 'm', spec: {} })", agreed)).error, /agreed, so it is read-only/);
});

test('mvWrite reports a cancelled write explicitly', async () => {
  const ctx = mvHarness({ host: { read: async () => null, write: async () => {}, tree: async () => 't' } });
  assert.equal((await vm.runInContext("mvWrite('m', '{}', false)", ctx)).done, true);
  const p = vm.runInContext("mvWrite('m', '{}', false)", ctx);
  ctx.A.root = { root: '/reg/b' };
  assert.equal((await p).cancelled, true);
});

test('while Reload is pending the old frame is ignored', () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  assert.match(view, /a === 'reload'\) \{[^\n]*MV\.reloading = true;/);
  assert.match(view, /window\.addEventListener\('message'[\s\S]*?if \(MV\.reloading && \(e\.source === MV\.retired \|\| MV\.name === MV\.reloadingName\)\) return;[\s\S]*?const live = MV\.preview;/); // behaviour is driven in the test below
  assert.match(view, /mvReset\(\) \{[^\n]*MV\.reloading = false/);
  assert.match(view, /MV\.retired = \(\$\('#mkFrame'\) \|\| \{\}\)\.contentWindow/);
});

test('a second Reload keeps the old frame ignored until the last one settles, and a failed read is shown and cannot leave it stuck', async () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  const fn = n => { const i = view.indexOf(`async function ${n}(`); return view.slice(i, view.indexOf('\n}\n', i) + 3); };
  const click = view.slice(view.indexOf("document.addEventListener('click'"), view.indexOf("document.addEventListener('change'"));
  const handlers = {}, toasts = [], reads = [];
  const ctx = { A: { active: 'special:mockups', root: { root: '/reg/a' } }, Mockup: { stackOf: t => [t], current: s => s[0], push: (s, t) => [...s, t] },
    host: { read: p => { reads.push(p); return Promise.reject(new Error('EACCES: permission denied')); } },
    mvPath: n => `mockups/${n}/spec.json`, mvParse: () => null, mvLoadAgreed: async () => {}, mvRootKey: () => '/reg/a', mvRefresh() {},
    toast: (m, k) => toasts.push({ m, k }), renderMockups() {}, mvPostSel() {}, mockupFromScreen() {}, mockupNew() {}, mockupSetupOpen() {}, mockupOpen() {},
    $: () => ({ contentWindow: {} }), window: { addEventListener() {} },
    document: { addEventListener: (n, f) => { handlers[`doc-${n}`] = f; }, querySelectorAll: () => [] } };
  ctx.MV = { name: 'a', cache: {}, stacks: {}, loadErrors: {}, rev: 0, preview: null, mode: 'use', state: 'ready' };
  vm.createContext(ctx); vm.runInContext(fn('mvLoad') + fn('mvReconcile') + fn('mvReload') + click, ctx);
  const before = reads.length;
  handlers['doc-click']({ target: { closest: s => (s === '[data-mk]' ? { dataset: { mk: 'reload' } } : null) } });
  assert.equal(ctx.MV.reloading, true);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(ctx.MV.reloading, false); // a failed read cannot leave the frame ignored
  assert.equal(toasts.length, 1); // the failure is surfaced, with the file and the reason
  assert.match(toasts[0].m, /mockups\/a\/spec\.json/);
  assert.match(toasts[0].m, /permission denied/);
  assert.equal(reads.length - before, 1); // one read per Reload, no retry loop
});

test('overlapping Reloads: each read outcome goes to the call that started it, and a superseded or other-registry call stays quiet', async () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  const fn = n => { const i = view.indexOf(`async function ${n}(`); return view.slice(i, view.indexOf('\n}\n', i) + 3); };
  const gates = [];
  const mk = () => {
    const ctx = { A: {}, Mockup: { stackOf: t => [t], current: s => s[0], push: (s, t) => [...s, t] }, root: '/reg/a',
      host: { read: () => new Promise((resolve, reject) => gates.push({ resolve, reject })) },
      mvPath: n => `mockups/${n}/spec.json`, mvParse: () => null, mvLoadAgreed: async () => {} };
    ctx.mvRootKey = () => ctx.root;
    ctx.MV = { cache: {}, stacks: {}, loadErrors: {}, rev: 0, reloadSeq: 0 };
    vm.createContext(ctx); vm.runInContext(fn('mvLoad') + fn('mvReconcile') + fn('mvReload'), ctx);
    return ctx;
  };
  const settle = p => p.then(() => 'quiet', e => e.message);
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  // A failed first Reload resumes after a newer, successful one: it must not toast the old error.
  let ctx = mk(); gates.length = 0;
  ctx.MV.reloadSeq = 1; const a = settle(ctx.mvReload('a', 1));
  ctx.MV.reloadSeq = 2; const b = settle(ctx.mvReload('a', 2));
  await tick(); gates[1].resolve('{}'); await tick(); gates[0].reject(new Error('EACCES'));
  assert.equal(await b, 'quiet'); assert.equal(await a, 'quiet');
  // The newest Reload fails while an older one succeeded: the newest reports its own error.
  ctx = mk(); gates.length = 0;
  ctx.MV.reloadSeq = 1; const c = settle(ctx.mvReload('a', 1));
  ctx.MV.reloadSeq = 2; const d = settle(ctx.mvReload('a', 2));
  await tick(); gates[0].resolve('{}'); await tick(); gates[1].reject(new Error('EACCES'));
  assert.equal(await c, 'quiet'); assert.match(await d, /EACCES/);
  // The registry switched while the read was pending: nothing is reported for the old one.
  ctx = mk(); gates.length = 0;
  ctx.MV.reloadSeq = 1; const f = settle(ctx.mvReload('a', 1));
  await tick(); ctx.root = '/reg/b'; gates[0].reject(new Error('EACCES'));
  assert.equal(await f, 'quiet');
});

test('Reload: messages from a remount of the same mockup are ignored until the read settles; another mockup stays interactive', async () => {
  const view = fs.readFileSync(path.join(__dirname, '../renderer/mockupview.js'), 'utf8');
  const listener = view.slice(view.indexOf("window.addEventListener('message'"), view.indexOf('async function mvStep'));
  const click = view.slice(view.indexOf("document.addEventListener('click'"), view.indexOf("document.addEventListener('change'"));
  const handlers = {};
  const frame = { contentWindow: { id: 'old' } };
  let release; const gate = new Promise(resolve => { release = resolve; });
  const renders = [];
  const ctx = { A: { active: 'special:mockups', root: { root: '/reg/a' } }, Mockup: {}, renderMockups: () => renders.push('r'), mvPostSel() {}, mvRefresh() {},
    mvReload: () => gate, mvRootKey: () => '/reg/a', mockupFromScreen() {}, mockupNew() {}, mockupSetupOpen() {}, mockupOpen() {},
    $: () => frame,
    window: { addEventListener: (n, f) => { handlers[n] = f; } },
    document: { addEventListener: (n, f) => { handlers[`doc-${n}`] = f; }, querySelectorAll: () => [] } };
  ctx.MV = { name: 'a', state: 'ready', preview: null, mode: 'use' };
  vm.createContext(ctx); vm.runInContext(listener + click, ctx);
  const msg = (source, to) => ({ source, origin: 'null', data: { type: 'mockup-state', to } });
  handlers.message(msg(frame.contentWindow, 'one'));
  assert.equal(ctx.MV.state, 'one'); // before Reload everything is heard
  handlers['doc-click']({ target: { closest: s => (s === '[data-mk]' ? { dataset: { mk: 'reload' } } : null) } });
  assert.equal(ctx.MV.reloading, true);
  handlers.message(msg(frame.contentWindow, 'two')); // the old frame
  frame.contentWindow = { id: 'remount' };
  handlers.message(msg(frame.contentWindow, 'three')); // same mockup remounted while the read is pending
  assert.equal(ctx.MV.state, 'one');
  ctx.MV.name = 'b'; // another mockup picked meanwhile
  frame.contentWindow = { id: 'other' };
  handlers.message(msg(frame.contentWindow, 'four'));
  assert.equal(ctx.MV.state, 'four');
  ctx.MV.name = 'a'; frame.contentWindow = { id: 'remount2' };
  handlers.message(msg(frame.contentWindow, 'five')); // back on the reloading mockup, still pending
  assert.equal(ctx.MV.state, 'four');
  release(); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(ctx.MV.reloading, false);
  handlers.message(msg(frame.contentWindow, 'six')); // settled: the freshly read draft's frame is heard
  assert.equal(ctx.MV.state, 'six');
});
