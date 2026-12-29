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
