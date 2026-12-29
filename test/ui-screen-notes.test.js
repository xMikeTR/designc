// The state-graph warnings for a registry screen (renderer/ui-screen-notes.js): a popup resolves to its page, a page to its popups and scenarios.
// Uses fixtures/scenario-registry, where 'Manual apply' (in the tags popup of orders-grid) leads to Save and nothing says what it saves.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const N = require('../renderer/ui-screen-notes.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'scenario-registry', 'ui', 'specs');
const files = fs.readdirSync(DIR).map(f => ({ path: `ui/specs/${f}`, text: fs.readFileSync(path.join(DIR, f), 'utf8') }));
const specs = N.parse(files);
const MANUAL = "'Manual apply' leads to Save, but nothing says what it saves.";
const codes = r => r.items.map(x => [x.code, x.screen]);
const clickManual = { id: 'ORD-1-ts-01', screen: 'orders-grid-tags-menu', steps: ['entry', { click: { role: 'button', name: 'Manage tags' } }, { click: { role: 'button', name: 'Manual apply' } }] };

test('opening the popup that holds the control shows Manual apply, with its page and a path to go to', () => {
  const r = N.forScreen(specs, 'orders-grid-tags-menu', []);
  assert.deepEqual(codes(r), [['UG011', 'orders-grid-tags-menu']]);
  assert.match(r.items[0].message, /^'Manual apply' leads to Save, but nothing says what it saves\.$/);
  assert.equal(r.items[0].page, 'orders-grid');
  assert.equal(r.items[0].path, 'ui/specs/orders-grid-tags-menu.json');
});
test('opening an unrelated popup of the same page does not show it, nor the page-only warning; a popup shows only its own', () => {
  assert.deepEqual(N.forScreen(specs, 'orders-grid-delete-confirm', []).items, []);
  assert.deepEqual(codes(N.forScreen(specs, 'orders-grid-bulk-tag', [])), [['UG005', 'orders-grid-bulk-tag']]); // it loads 'tags' itself and shows no loading or failing
});
test('opening the page shows all of them: the page warning and the popup one', () => {
  const r = N.forScreen(specs, 'orders-grid', []);
  assert.deepEqual(codes(r), [['UG010', 'orders-grid'], ['UG011', 'orders-grid-tags-menu'], ['UG005', 'orders-grid-bulk-tag']]);
});
test('a scenario that clicks the control clears it, on the page and on the popup (the scenario may be of either screen)', () => {
  assert.deepEqual(N.forScreen(specs, 'orders-grid-tags-menu', [clickManual]).items, []);
  assert.deepEqual(N.forScreen(specs, 'orders-grid-tags-menu', [{ rec: clickManual, path: 'test-scenarios/x.yaml' }]).items, []);
  assert.deepEqual(codes(N.forScreen(specs, 'orders-grid', [clickManual])), [['UG010', 'orders-grid'], ['UG005', 'orders-grid-bulk-tag']]);
  // A scenario of some other screen does not clear it.
  assert.equal(N.forScreen(specs, 'orders-grid', [{ ...clickManual, screen: 'orders' }]).items.length, 3);
});
test('scenarios not in memory: UG011 is left out and says so, instead of calling every control data-less', () => {
  const r = N.forScreen(specs, 'orders-grid-tags-menu', null);
  assert.deepEqual(r.items, []);
  assert.deepEqual(r.skipped, ['UG011']);
  assert.match(N.agentText(r), /UG011 not checked/);
});
test('the touched-screens filter: only touched screens are listed, a touched popup brings its page only for findings that involve it', () => {
  assert.deepEqual(codes(N.forTouched(specs, new Set(['orders-grid-bulk-tag']), [])), [['UG005', 'orders-grid-bulk-tag']]);
  assert.deepEqual(codes(N.forTouched(specs, new Set(['orders-grid-tags-menu']), [])), [['UG011', 'orders-grid-tags-menu']]); // not the page's UG010
  assert.deepEqual(codes(N.forTouched(specs, new Set(['orders-grid']), [])), [['UG010', 'orders-grid'], ['UG011', 'orders-grid-tags-menu'], ['UG005', 'orders-grid-bulk-tag']]);
  // Both touched: each finding once.
  assert.equal(N.forTouched(specs, new Set(['orders-grid', 'orders-grid-tags-menu']), []).items.length, 3);
  assert.deepEqual(N.forTouched(specs, new Set(), []).items, []);
  assert.deepEqual(N.forTouched(specs, new Set(['nothing-here']), []).items, []);
});
test('a spec the agent proposes is checked as if it were written; the others stay as they are', () => {
  const popup = JSON.parse(files.find(f => f.path.endsWith('orders-grid-tags-menu.json')).text);
  assert.deepEqual(codes(N.forDraft(specs, popup, [])), [['UG011', 'orders-grid-tags-menu']]);
  assert.deepEqual(N.forDraft(specs, popup, [clickManual]).items, []);
  assert.deepEqual(N.forDraft(specs, null, []).items, []);
});
test('what the person and the agent read: plain words, advice only, a go-to link, no raw html from spec text', () => {
  const r = N.forScreen(specs, 'orders-grid-tags-menu', []);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const h = N.html(r, esc);
  assert.match(h, /data-ug="UG011"/);
  assert.match(h, /data-open="ui\/specs\/orders-grid-tags-menu\.json"/);
  assert.doesNotMatch(N.html(r, esc, undefined, 'orders-grid-tags-menu'), /Go to|popup of/); // on its own row it needs neither
  assert.match(h, /Advice only: nothing is blocked\./);
  assert.match(N.agentText(r), /State graph advice \(Advice only: nothing is blocked\.\)\n- orders-grid-tags-menu: UG011 'Manual apply' leads to Save/);
  assert.equal(N.agentText({ items: [], skipped: [] }), '');
  assert.equal(N.html({ items: [], skipped: [] }, esc), '');
  assert.ok(N.agentNotes(r)[0].includes(MANUAL));
});
test('specs that do not parse, and a screen that is not there, give nothing', () => {
  assert.deepEqual(N.screen([{ path: 'ui/specs/x.json', text: '{nope' }], null, 'x', []).items, []);
  assert.deepEqual(N.forScreen(specs, 'missing', []).items, []);
  assert.deepEqual(N.forScreen([], 'orders-grid', []).items, []);
});
test('textOf (an open buffer) wins over the file text', () => {
  const edited = files.map(f => f.path.endsWith('orders-grid-bulk-tag.json') ? { ...f, text: '{broken' } : f);
  assert.ok(N.screen(edited, p => (p.endsWith('orders-grid-bulk-tag.json') ? files.find(f => f.path === p).text : null), 'orders-grid-tags-menu', []).items.length === 1);
});

test('UG014: a popup whose planned file is outside the page code area warns, with the path and the way out; none when the setting is off', () => {
  const UL = require('../renderer/ui-layout.js'), Core = require('../renderer/core.js');
  const model = Core.parse('workspace "lib" { model { s = softwareSystem "Library" { loans = container "Loans" { tags "UI"\n properties { "d.code" "src/loans/LoansPage.tsx" } } } } }');
  const lib = [{ screen: 'loans', component: 'Loans', file: 'src/loans/LoansPage.tsx', template: 't', slots: {}, status: 'bound' },
    { screen: 'renew', component: 'RenewDialog', template: 't', slots: {}, status: 'bound', host: { screen: 'loans', anchor: 'a', mode: 'modal' } }];
  const find = () => N.forScreen(lib, 'renew', []).items.filter(x => x.code === 'UG014');
  try {
    N.useLayout(sp => UL.planFor(model, sp, true));
    const [g] = find();
    assert.ok(g && g.screen === 'renew' && g.page === 'loans');
    assert.match(N.text(g), /src\/loans\/RenewDialog\.tsx/);
    assert.match(N.text(g), /d\.code.*"file"/);
    assert.match(N.text(g), /handover names no popup files for loans/);
    // a page that names its model element: the warning names the element, not the component
    const el = lib.map(x => (x.screen === 'loans' ? { ...x, component: 'LoansPage', element: 'Loans' } : x));
    assert.match(N.text(N.forScreen(el, 'renew', []).items.find(x => x.code === 'UG014')), /outside the code area of Loans\./);
    assert.equal(N.forScreen(lib, 'loans', []).items.filter(x => x.code === 'UG014').length, 1); // the page row shows it too
    N.useLayout(sp => UL.planFor(model, sp, false));
    assert.deepEqual(find(), []);
    assert.equal(N.forScreen(lib, 'renew', []).layout, null);
  } finally { N.useLayout(null); }
});
test('the popup row shows its planned file when the layout is on', () => {
  const UL = require('../renderer/ui-layout.js'), Core = require('../renderer/core.js');
  const model = Core.parse('workspace "lib" { model { s = softwareSystem "Library" { loans = container "Loans" { tags "UI"\n properties { "d.code" "src/**" } } } } }');
  const lib = [{ screen: 'loans', component: 'Loans', file: 'src/loans/LoansPage.tsx', template: 't', slots: {}, status: 'bound' },
    { screen: 'renew', component: 'RenewDialog', template: 't', slots: {}, status: 'bound', host: { screen: 'loans', anchor: 'a', mode: 'modal' } }];
  try {
    N.useLayout(sp => UL.planFor(model, sp, true));
    const r = N.forScreen(lib, 'renew', []);
    assert.deepEqual(r.layout, { file: 'src/loans/RenewDialog.tsx', shared: false });
    assert.match(N.html(r, String, undefined, 'renew'), /Planned file: src\/loans\/RenewDialog\.tsx/);
    assert.doesNotMatch(N.html(r, String), /Planned file/);
  } finally { N.useLayout(null); }
});
