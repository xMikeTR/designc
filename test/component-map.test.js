// The deterministic component map (match the pack's names to the library's exports) and the honest check's report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const MS = require('../renderer/mockup-setup.js');
const Io = require('../mockup-setup-io.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mk-map-'));
function put(base, files) { for (const [rel, text] of Object.entries(files)) { const abs = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); } }

test('libraryChoices: one likely library is chosen, several are left to Mike, tooling is never offered', () => {
  const one = MS.libraryChoices({ dependencies: ['@acme/ui', 'react', 'lodash', '@types/node'] }, []);
  assert.deepEqual(one.strong.map(c => c.name), ['@acme/ui']);
  assert.deepEqual(one.others.map(c => c.name), ['lodash']);
  assert.equal(one.chosen.name, '@acme/ui');
  const two = MS.libraryChoices({ dependencies: ['@acme/ui', 'design-kit'] }, []);
  assert.equal(two.chosen, null);
  assert.equal(MS.libraryChoices({ dependencies: ['react', 'vite'] }, []).strong.length, 0);
});

test('exportNames: reads named exports and re-exports, skips types and lower-case names', () => {
  const r = MS.exportNames('export const Button = 1;\nexport function Card() {}\nexport class Modal {}\nexport { A as TextField, type T, helper };\nexport * from "./more";\nexport type Props = {};\n');
  assert.deepEqual(r.names, ['Button', 'Card', 'Modal', 'TextField']);
  assert.deepEqual(r.stars, ['./more']);
});

test('matchNames: exact, then case-folded; an ambiguous fold is never guessed', () => {
  const r = MS.matchNames(['Button', 'card', 'Foo', 'Tab'], ['Button', 'Card', 'TAB', 'tab'].filter(n => /^[A-Z]/.test(n)).concat(['Tab']));
  assert.deepEqual(r.matched.map(x => [x.pack, x.lib, x.how]), [['Button', 'Button', 'exact'], ['card', 'Card', 'case'], ['Tab', 'Tab', 'exact']]);
  assert.deepEqual(r.unmatched.map(u => [u.name, u.reason]), [['Foo', 'none']]);
  const amb = MS.matchNames(['Card'], ['CARD', 'card2']);
  assert.equal(amb.matched.length, 1);
  const amb2 = MS.matchNames(['dialog'], ['Dialog', 'DIALOG']);
  assert.equal(amb2.matched.length, 0);
  assert.equal(amb2.unmatched[0].reason, 'ambiguous');
  assert.deepEqual(amb2.unmatched[0].options.sort(), ['DIALOG', 'Dialog']);
});

test('registryDraft / registryKeys / registryAdd: a whole file, its keys, and an extension that keeps what is there', () => {
  const d = MS.registryDraft({ pkg: '@acme/ui', matched: [{ pack: 'Button', lib: 'Button', how: 'exact' }, { pack: 'card', lib: 'Card', how: 'case' }], templates: ['Home'] });
  assert.match(d, /import \{ Button, Card \} from "@acme\/ui";/);
  assert.match(d, /"card": Card|card: Card/);
  assert.deepEqual(MS.registryKeys(d).sort(), ['Button', 'card']);
  const add = MS.registryAdd(d, { pkg: '@acme/ui', matched: [{ pack: 'TextField', lib: 'TextField', how: 'exact' }] });
  assert.ok(add.text, add.error);
  assert.deepEqual(MS.registryKeys(add.text).sort(), ['Button', 'TextField', 'card']);
  assert.match(add.text, /import \{ TextField \} from "@acme\/ui";/);
  assert.equal(MS.registryKeys('export const x = 1;'), null);
});

test('unmatchedPrompt names only the names left over', () => {
  const p = MS.unmatchedPrompt('apps/web', ['Foo', 'Bar'], '@acme/ui');
  assert.match(p, /Foo/); assert.match(p, /Bar/); assert.match(p, /@acme\/ui/);
});

test('seconds: one decimal, never negative', () => { assert.equal(MS.seconds(1000, 3550), 2.6); assert.equal(MS.seconds(5, 1), 0); });

test('verdict carries a code per failure', () => {
  assert.equal(MS.verdict({ error: 'ECONNREFUSED' }).code, 'unreachable');
  assert.equal(MS.verdict({ error: 'timed out' }).code, 'timeout');
  assert.equal(MS.verdict({ status: 404 }, '/mockup.html').code, 'not-found');
});

const OK = { ok: true };
test('checkReport: green when the map covers the pack and the screen draws', () => {
  const r = MS.checkReport({ http: OK, hasMap: true, mapKeys: ['A', 'B'], packNames: ['A', 'B'], screen: 'Home', used: ['A'], mounted: { state: 'ok', failed: [] } });
  assert.equal(r.ok, true); assert.deepEqual(r.reasons, []);
});
test('checkReport: every red reason says which row fixes it', () => {
  const rows = c => MS.checkReport({ http: OK, hasMap: true, mapKeys: ['A'], packNames: ['A'], ...c }).reasons.map(x => [x.code, x.fix]);
  assert.deepEqual(rows({ hasMap: false, mapKeys: null }), [['no-map', 'compmap']]);
  assert.deepEqual(rows({ packNames: ['A', 'B'] }), [['unmapped', 'compmap']]);
  assert.deepEqual(rows({ used: ['A', 'Z'], screen: 'Home', mounted: { state: 'ok' } }), [['unmapped', 'compmap']]);
  assert.deepEqual(rows({ screen: 'Home', used: ['A'], mounted: { state: 'timeout' } }), [['no-render', 'kit']]);
  assert.deepEqual(rows({ screen: 'Home', used: ['A'], mounted: { state: 'ok', failed: ['A'] } }), [['render-failed', 'compmap']]);
  const http = code => MS.checkReport({ http: { ok: false, code, reason: 'r' }, hasMap: true, mapKeys: ['A'], packNames: ['A'] }).reasons[0].fix;
  assert.deepEqual(['unreachable', 'timeout', 'status', 'not-html', 'not-found', 'no-script', 'cors'].map(http), ['address', 'address', 'address', 'address', 'kit', 'kit', 'cors']);
});
test('checkReport: no mockup to mount is a note, not a pass of the mount', () => {
  const r = MS.checkReport({ http: OK, hasMap: true, mapKeys: ['A'], packNames: ['A'], screen: null });
  assert.equal(r.ok, true); assert.ok(r.notes.length);
});

test('checklist component map row: draft from the library, then ask the agent only about the left over', () => {
  const KIT = { state: 'current', text: 'ok', files: [], button: null };
  const row = f => MS.checklist({ hasApp: true, kit: KIT, urlDraft: 'http://localhost:5173/x.html', ...f }).rows.find(r => r.key === 'compmap');
  const lib = { name: '@acme/ui' };
  const none = row({ lib, libChoices: true });
  assert.equal(none.state, 'todo'); assert.equal(none.button.act, 'ms:map'); assert.match(none.button.label, /@acme\/ui/);
  const part = row({ lib, libChoices: true, compMap: true, mapInfo: { mapped: 1, total: 3, missing: ['B', 'C'] } });
  assert.equal(part.state, 'todo'); assert.match(part.text, /1 of 3/); assert.equal(part.button.act, 'ms:map');
  const left = row({ lib, libChoices: true, compMap: true, mapInfo: { mapped: 1, total: 3, missing: ['B', 'C'] }, unmatched: ['B', 'C'] });
  assert.ok([left.button, left.button2].some(b => b && b.act === 'ms:ask-unmatched'));
  const full = row({ lib, libChoices: true, compMap: true, mapInfo: { mapped: 3, total: 3, missing: [] } });
  assert.equal(full.state, 'done');
  assert.equal(row({}).button.act, 'ms:ask-registry');
});

test('libraryExports: a library in node_modules, with an export * and a default-less index', () => {
  const d = tmp();
  put(d, {
    'package.json': JSON.stringify({ name: 'shop', dependencies: { '@acme/ui': '1' } }),
    'node_modules/@acme/ui/package.json': JSON.stringify({ name: '@acme/ui', types: 'dist/index.d.ts' }),
    'node_modules/@acme/ui/dist/index.d.ts': 'export declare const Button: any;\nexport * from "./forms";\n',
    'node_modules/@acme/ui/dist/forms.d.ts': 'export declare function TextField(): any;\nexport declare const Card: any;\n',
  });
  const r = Io.libraryExports(Io.nodeFsx ? [{ at: '.', dir: d }] : [], '.', { name: '@acme/ui' });
  assert.deepEqual(r.error || r.names, ['Button', 'Card', 'TextField']);
  const none = Io.libraryExports([{ at: '.', dir: d }], '.', { name: 'missing-lib' });
  assert.ok(none.error);
});

test('the library read is wired through main, preload, and the ledger knows the timing event', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('main.js'), /mockupsetup:library/);
  assert.match(read('preload.js'), /mockupsetup:library/);
  const L = require('../renderer/ledger.js');
  const ok = L.validate('components_step', { step: 'compmap', seconds: 1.2, outcome: 'done' });
  assert.ok(!ok || ok.ok !== false, JSON.stringify(ok));
});

// ---- review fixes: library reads, registry parsing, honest report, the draft's write ----

test('libraryExports: a symlink that leaves the codebase is refused for the entry and a re-export', () => {
  const d = tmp(), out = tmp();
  put(out, { 'secret.d.ts': 'export declare const Leak: any;\n', 'pkg/package.json': JSON.stringify({ name: 'evil', types: 'index.d.ts' }), 'pkg/index.d.ts': 'export declare const Out: any;\n' });
  put(d, {
    'package.json': '{}',
    'node_modules/linked/package.json': JSON.stringify({ name: 'linked', types: 'index.d.ts' }),
    'node_modules/linked/index.d.ts': 'export declare const Ok: any;\nexport * from "./escape";\n',
    'node_modules/viaentry/package.json': JSON.stringify({ name: 'viaentry', types: 'index.d.ts' }),
  });
  fs.symlinkSync(path.join(out, 'secret.d.ts'), path.join(d, 'node_modules/linked/escape.d.ts'));
  fs.symlinkSync(path.join(out, 'secret.d.ts'), path.join(d, 'node_modules/viaentry/index.d.ts'));
  fs.symlinkSync(path.join(out, 'pkg'), path.join(d, 'node_modules/wholepkg'));
  const ent = [{ at: '.', dir: d }];
  const re = Io.libraryExports(ent, '.', { name: 'linked' });
  assert.deepEqual(re.names, ['Ok']); // the re-export outside the codebase adds nothing
  assert.ok(Io.libraryExports(ent, '.', { name: 'viaentry' }).error); // the entry itself is outside
  assert.ok(Io.libraryExports(ent, '.', { name: 'wholepkg' }).error); // so is a package folder that is a link out
});

test('libraryExports: a package.json that is a symlink out of the codebase is refused, though the entry beside it is loadable', () => {
  const d = tmp(), out = tmp();
  put(out, { 'package.json': JSON.stringify({ name: 'manifest-only', types: 'index.d.ts' }) });
  put(d, { 'node_modules/manifest-only/index.d.ts': 'export declare const Inside: any;\n' }); // in the repo and readable as the default entry
  const control = Io.libraryExports([{ at: '.', dir: d }], '.', { name: 'manifest-only' });
  fs.symlinkSync(path.join(out, 'package.json'), path.join(d, 'node_modules/manifest-only/package.json'));
  const r = Io.libraryExports([{ at: '.', dir: d }], '.', { name: 'manifest-only' });
  assert.ok(r.error, JSON.stringify(r)); // the manifest is outside, so the package is not read at all
  assert.ok(!r.names || !r.names.includes('Inside'));
  assert.ok(control.names || control.error); // (the control only documents what the entry alone gives)
});

test('libraryExports: ./forms.js re-exports resolve to forms.d.ts, forms.ts and forms.tsx', () => {
  for (const ext of ['d.ts', 'ts', 'tsx']) {
    const d = tmp();
    put(d, { 'node_modules/lib/package.json': JSON.stringify({ name: 'lib', types: 'index.d.ts' }), 'node_modules/lib/index.d.ts': 'export * from "./forms.js";\n', [`node_modules/lib/forms.${ext}`]: 'export declare const TextField: any;\n' });
    assert.deepEqual(Io.libraryExports([{ at: '.', dir: d }], '.', { name: 'lib' }).names, ['TextField'], ext);
  }
});

test('libraryExports: a name that two export * sources both bring in is ambiguous and left out unless exported explicitly', () => {
  const d = tmp();
  put(d, {
    'node_modules/lib/package.json': JSON.stringify({ name: 'lib', types: 'index.d.ts' }),
    'node_modules/lib/index.d.ts': 'export * from "./a";\nexport * from "./b";\nexport declare const Own: any;\n',
    'node_modules/lib/a.d.ts': 'export declare const Dup: any;\nexport declare const OnlyA: any;\nexport declare const Own: any;\n',
    'node_modules/lib/b.d.ts': 'export declare const Dup: any;\nexport declare const OnlyB: any;\n',
  });
  assert.deepEqual(Io.libraryExports([{ at: '.', dir: d }], '.', { name: 'lib' }).names, ['OnlyA', 'OnlyB', 'Own']);
  const e = tmp();
  put(e, {
    'node_modules/lib/package.json': JSON.stringify({ name: 'lib', types: 'index.d.ts' }),
    'node_modules/lib/index.d.ts': 'export * from "./a";\nexport * from "./b";\nexport { Dup } from "./a";\n',
    'node_modules/lib/a.d.ts': 'export declare const Dup: any;\n', 'node_modules/lib/b.d.ts': 'export declare const Dup: any;\n',
  });
  assert.deepEqual(Io.libraryExports([{ at: '.', dir: e }], '.', { name: 'lib' }).names, ['Dup']);
});

test('registryAdd: a multiline import does not split the new import; registryKeys skips comments before keys', () => {
  const text = 'import {\n  A,\n  B,\n} from "./x";\nimport type { T } from "y";\n\nexport const components = {\n  A,\n};\n';
  const r = MS.registryAdd(text, { pkg: '@acme/ui', matched: [{ pack: 'Button', lib: 'Button', how: 'exact' }] });
  assert.ok(!r.error, r.error);
  assert.ok(r.text.indexOf('import { Button }') > r.text.indexOf('import type { T } from "y";'), r.text);
  assert.ok(r.text.startsWith('import {\n  A,\n  B,\n} from "./x";\n'), r.text);
  const multi = 'import {\n  A,\n} from "./x";\nexport const components = {\n};\n';
  const r2 = MS.registryAdd(multi, { pkg: '@acme/ui', matched: [{ pack: 'Button', lib: 'Button', how: 'exact' }] });
  assert.ok(r2.text.startsWith('import {\n  A,\n} from "./x";\nimport'), r2.text);
  const keys = MS.registryKeys('export const components = {\n  // Button: nope,\n  /* Card, */ Card,\n  Real: X, // Tail: y\n  /* a */ "Quoted": Q,\n};\n');
  assert.deepEqual(keys, ['Card', 'Real', 'Quoted']);
});

test('report: unreadable registry keys are not verified, not green', () => {
  const rep = MS.checkReport({ url: 'http://localhost:5173/x.html', hasMap: true, mapKeys: null, packNames: ['A'], probe: { name: 'm', used: ['A'] }, mounted: { state: 'ok', reported: true, failed: [] }, reach: { ok: true, status: 200 } });
  assert.ok((rep.reasons || []).some(r => r.code === 'map-unverified' && r.fix === 'compmap'), JSON.stringify(rep));
  assert.ok(!rep.ok);
});

test('checkReport: an unreadable first mockup is a failure with a reason, not "no mockup"; an ack without a failed list proves only the screen', () => {
  const base = { url: 'http://localhost:5173/x.html', hasMap: true, mapKeys: ['A'], packNames: ['A'], reach: { ok: true, status: 200 } };
  const bad = MS.checkReport({ ...base, probe: {}, probeError: 'The first mockup (m) could not be read: boom.', mounted: null });
  assert.ok(!bad.ok);
  assert.ok(bad.reasons.some(r => r.code === 'screen-unreadable' && r.fix === 'start' && /boom/.test(r.text)), JSON.stringify(bad));
  assert.ok(!JSON.stringify(bad).includes('No mockup was drawn'));
  const none = MS.checkReport({ ...base, probe: {}, mounted: null });
  assert.ok(!none.reasons.some(r => r.code === 'screen-unreadable'));
  const ack = MS.checkReport({ ...base, probe: { name: 'm', used: ['A'] }, mounted: { state: 'ok', failed: [] } });
  assert.ok(!/drew with/.test(JSON.stringify(ack)), JSON.stringify(ack));
  assert.match(JSON.stringify(ack), /acknowledged/);
  const full = MS.checkReport({ ...base, probe: { name: 'm', used: ['A'] }, mounted: { state: 'ok', reported: true, failed: [] } });
  assert.match(JSON.stringify(full), /drew with/);
});

function mapView(extra = {}) {
  const vm = require('vm');
  const log = { written: [], recorded: [] };
  const ctx = vm.createContext({
    FactoryCheck: require('../renderer/factorycheck.js'), A: { root: '/r', cfg: { codebase: '/code' } }, localStorage: { getItem() { return null; }, setItem() {} },
    renderMockups() {}, esc: s => s, document: { addEventListener() {} }, mvRootKey: () => '/r', MV: {}, MockupSetup: MS, plural: (n, w) => `${n} ${w}`, fileDiffHtml: () => '',
    mvPack: () => ({ components: [{ name: 'Button' }], templates: [] }), msDetect: async () => {},
    host: { mockupSetupLibrary: async () => ({ names: ['Button'] }), readCode: async () => null, mockupSetupWrite: async (rel, t) => { log.written.push([rel, t]); }, mockupSetupDetect: async () => ({ apps: [] }), factoryKit: async () => ({ state: 'current' }) },
    ...extra,
  });
  if (extra.host) ctx.host = { mockupSetupDetect: async () => ({ apps: [] }), factoryKit: async () => ({ state: 'current' }), ...extra.host };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/mockupsetupview.js'), 'utf8'), ctx);
  vm.runInContext(`MS.detect = { apps: [{ id: 'a', at: 'a', registry: true }, { id: 'b', at: 'b', registry: true }] }; MS.app = 'a'; MS.lib = { name: '@acme/ui' };`, ctx);
  return { ctx, log, run: s => vm.runInContext(s, ctx) };
}
const approve = async (_k, card) => { try { return await card.apply(); } catch { return null; } };

test('msMapDraft: the write is refused when the registry changed or appeared since the diff, and written when it did not', async () => {
  const same = mapView({ proposeCard: approve });
  assert.equal(await same.run('msMapDraft()'), 'done');
  assert.equal(same.log.written.length, 1);
  const appeared = mapView({ proposeCard: approve, host: { mockupSetupLibrary: async () => ({ names: ['Button'] }), readCode: async () => 'export const components = {};\n', mockupSetupWrite: async () => { throw new Error('should not write'); } } });
  assert.equal(await appeared.run('msMapDraft()'), 'failed');
  assert.match(appeared.run('MS.res.map.text'), /changed since the diff/);
  const text = 'import { A } from "x";\nexport const components = {\n  A,\n};\n';
  let now = text; const writes = [];
  const changed = mapView({ proposeCard: approve, host: { mockupSetupLibrary: async () => ({ names: ['Button'] }), readCode: async () => now, mockupSetupWrite: async (...a) => { writes.push(a); } } });
  changed.run(`MS.reg = { file: 'a/ui-contract/registry.ts', text: ${JSON.stringify(text)}, keys: ['A'] }`);
  now = text + '// edited\n';
  assert.equal(await changed.run('msMapDraft()'), 'failed');
  assert.equal(writes.length, 0);
  assert.match(changed.run('MS.res.map.text'), /fresh diff/);
});

test('msMapDraft and msAddCors: a declined card is cancelled, a write that throws is failed', async () => {
  const declined = mapView({ proposeCard: async () => null });
  assert.equal(await declined.run('msMapDraft()'), 'cancelled');
  const broken = mapView({ proposeCard: approve, host: { mockupSetupLibrary: async () => ({ names: ['Button'] }), readCode: async () => null, mockupSetupWrite: async () => { throw new Error('disk full'); } } });
  assert.equal(await broken.run('msMapDraft()'), 'failed');
  assert.match(broken.run('MS.res.map.text'), /disk full/);
  const cors = host => mapView({ proposeCard: approve, host });
  const vite = 'export default {\n  plugins: [],\n  server: { port: 1 },\n};\n';
  const c1 = cors({ readCode: async () => vite, mockupSetupWrite: async () => { throw new Error('ro'); } });
  c1.run(`MS.detect.apps[0].viteConfig = 'vite.config.ts'`);
  assert.equal(await c1.run('msAddCors()'), 'failed');
  const c2 = mapView({ proposeCard: async () => null, host: { readCode: async () => vite } });
  c2.run(`MS.detect.apps[0].viteConfig = 'vite.config.ts'`);
  assert.equal(await c2.run('msAddCors()'), 'cancelled');
});

test('msPickApp: the old app\'s library, registry and unmatched names go at once; its late read is discarded', async () => {
  const pending = {}, started = [];
  const t = mapView({ host: { readCode: (_root, rel) => new Promise(resolve => { started.push(rel); pending[rel] = resolve; }), factoryKit: async () => ({ state: 'current' }) } });
  t.run(`MS.reg = { file: 'a/old.ts', text: 'x', keys: ['Old'] }; MS.map = { pkg: 'p' }; MS.libs = {}; MS.lib = { name: 'old' }; MS.detect.libraries = []`);
  const toB = t.run(`msPickApp('b')`);
  assert.equal(t.run('MS.reg'), null); assert.equal(t.run('MS.map'), null); assert.notEqual(t.run('MS.lib && MS.lib.name'), 'old');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, ['b/ui-contract/registry.ts']); // B's read started before the switch back
  const toA = t.run(`msPickApp('a')`); // the person changes their mind before B's registry arrives
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(started.includes('a/ui-contract/registry.ts'));
  pending['a/ui-contract/registry.ts']('export const components = {\n  A,\n};\n');
  await new Promise(resolve => setImmediate(resolve));
  pending['b/ui-contract/registry.ts']('export const components = {\n  Stale,\n};\n'); // B answers last
  await Promise.all([toB, toA]);
  assert.equal(t.run('MS.app'), 'a');
  assert.equal(t.run('JSON.stringify(MS.reg.keys)'), '["A"]');
  assert.equal(t.run('MS.reg.file'), 'a/ui-contract/registry.ts');
});
