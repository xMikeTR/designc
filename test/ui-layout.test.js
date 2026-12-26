// Page layout, step D1: which file each popup belongs in (renderer/ui-layout.js). Pure, so plain tables; invented library domain.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../renderer/ui-layout.js');

const page = (screen, file, component = screen) => ({ screen, component, file });
const pop = (screen, host, component, extra = {}) => ({ screen, component, host: { screen: host, anchor: 'a', mode: 'modal' }, ...extra });
const files = r => Object.fromEntries(Object.entries(r.popups).map(([k, v]) => [k, v.file]));

test('setting: absent is on, "own" is off, an unknown value reads as absent and says so', () => {
  for (const [cfg, on, problem] of [[undefined, true, false], [{}, true, false], [{ ui: {} }, true, false], [{ ui: { layout: 'own' } }, false, false],
    [{ ui: { layout: 'tidy' } }, true, true], [{ ui: { layout: true } }, true, true], [{ ui: [] }, true, false]]) {
    const r = L.setting(cfg); assert.equal(r.on, on); assert.equal(!!r.problem, problem);
  }
});

test('feature folder: own folder when named after the screen or component, else <folder>/<screen>', () => {
  for (const [file, screen, comp, want] of [
    ['src/books-list/BooksPage.tsx', 'books-list', 'BooksList', 'src/books-list'],
    ['src/Booking_View/Page.tsx', 'x', 'BookingView', 'src/Booking_View'],
    ['src/pages/Loans.tsx', 'loans-screen', 'Loans', 'src/pages/loans-screen'],
    ['App.tsx', 'loans', 'Loans', 'loans'], // repo root: no leading slash
  ]) assert.equal(L.featureFolder(page(screen, file, comp)), want);
});

test('popup file: <feature folder>/<Component><page extension>; the popup\'s own file wins; the page is never listed', () => {
  const specs = [page('loans', 'src/pages/Loans.vue'), pop('loans-renew', 'loans', 'RenewDialog'), pop('loans-fine', 'loans', 'FineDialog', { file: 'src/custom\\Fine.vue' })];
  const r = L.plan({ specs });
  assert.deepEqual(r.popups, { 'loans-fine': { file: 'src/custom/Fine.vue', shared: false }, 'loans-renew': { file: 'src/pages/loans/RenewDialog.vue', shared: false } });
  assert.deepEqual(r.outside, []);
});

test('shared: same component on two different pages goes under the closest common parent; same page twice is not shared', () => {
  const specs = [page('loans', 'src/loans/Loans.tsx'), page('holds', 'src/holds/Holds.tsx'), page('fines', 'src/billing/fines/Fines.tsx'),
    pop('loans-confirm', 'loans', 'ConfirmDialog'), pop('holds-confirm', 'holds', 'ConfirmDialog'), pop('loans-note', 'loans', 'NoteDialog'), pop('loans-note2', 'loans', 'NoteDialog')];
  const r = L.plan({ specs });
  assert.deepEqual(r.popups['loans-confirm'], { file: 'src/shared/ConfirmDialog.tsx', shared: true });
  assert.deepEqual(r.popups['holds-confirm'], r.popups['loans-confirm']);
  assert.equal(r.popups['loans-note'].shared, false);
  // The deeper page pulls the shared folder up; specs outside the handover still count because all are passed in.
  const r2 = L.plan({ specs: [...specs, pop('fines-confirm', 'fines', 'ConfirmDialog')] });
  assert.equal(r2.popups['fines-confirm'].file, 'src/shared/ConfirmDialog.tsx');
});

test('popup in a popup belongs to the top page; cycles, missing hosts and old-style popups get nothing', () => {
  const specs = [page('loans', 'src/loans/Loans.tsx'), pop('a', 'loans', 'A'), pop('b', 'a', 'B'),
    pop('c1', 'c2', 'C1'), pop('c2', 'c1', 'C2'), pop('lost', 'nowhere', 'L'),
    { screen: 'old', component: 'Old', host: { screen: 'loans', anchor: 'x', state: 'open' } }];
  assert.deepEqual(files(L.plan({ specs })), { a: 'src/loans/A.tsx', b: 'src/loans/B.tsx' });
});

test('one component is one file; a path the spec names is kept and the default gives way, whatever the input order', () => {
  const twice = [page('loans', 'src/loans/Loans.tsx'), pop('z-edit', 'loans', 'Edit'), pop('a-edit', 'loans', 'Edit')];
  assert.deepEqual(files(L.plan({ specs: twice })), { 'a-edit': 'src/loans/Edit.tsx', 'z-edit': 'src/loans/Edit.tsx' });
  const specs = [page('loans', 'src/loans/Loans.tsx'), pop('a-edit', 'loans', 'Edit'), pop('m', 'loans', 'M', { file: 'src/loans/Edit.tsx' })];
  const r = L.plan({ specs });
  assert.deepEqual(files(r), { 'a-edit': 'src/loans/Edit-a-edit.tsx', m: 'src/loans/Edit.tsx' });
  assert.deepEqual(L.plan({ specs: [...specs].reverse() }), r);
});

test('code area: a page with any popup outside d.code gets no list and each path is named; no patterns or no page file never block', () => {
  const specs = [page('loans', 'src/loans/Loans.tsx'), pop('l1', 'loans', 'One'), pop('l2', 'loans', 'Two', { file: 'lib/Two.tsx' }),
    page('holds', 'src/holds/Holds.tsx'), pop('h1', 'holds', 'Three'), page('bare', undefined), pop('b1', 'bare', 'Four')];
  const codeOf = c => (c === 'loans' ? ['src/loans/**'] : c === 'holds' ? ['src/**'] : null);
  const r = L.plan({ specs, codeOf });
  assert.deepEqual(files(r), { h1: 'src/holds/Three.tsx' });
  assert.deepEqual(r.outside, [{ page: 'loans', popup: 'l2', file: 'lib/Two.tsx' }]);
  assert.deepEqual(files(L.plan({ specs })), { h1: 'src/holds/Three.tsx', l1: 'src/loans/One.tsx', l2: 'lib/Two.tsx' });
  assert.deepEqual(L.plan({ specs, codeOf: () => [] }).outside, []);
});

test('bad input gives an empty plan', () => {
  for (const specs of [undefined, null, [], [null, 3, 'x']]) assert.deepEqual(L.plan({ specs }), { popups: {}, outside: [] });
  assert.deepEqual(L.plan(), { popups: {}, outside: [] });
});

test('the same popup on pages of two different repos is not shared; pages of one repo still share', () => {
  const specs = [page('loans', 'a/src/loans/LoansPage.tsx', 'Loans'), page('holds', 'a/src/holds/HoldsPage.tsx', 'Holds'), page('fines', 'b/src/fines/FinesPage.tsx', 'Fines'),
    pop('loans-ok', 'loans', 'ConfirmDialog'), pop('holds-ok', 'holds', 'ConfirmDialog'), pop('fines-ok', 'fines', 'ConfirmDialog')];
  const repoOf = n => (n === 'Fines' ? 'b' : 'a');
  const r = L.plan({ specs, repoOf });
  assert.deepEqual(r.popups['loans-ok'], { file: 'a/src/shared/ConfirmDialog.tsx', shared: true });
  assert.deepEqual(r.popups['holds-ok'], r.popups['loans-ok']);
  assert.deepEqual(r.popups['fines-ok'], { file: 'b/src/fines/ConfirmDialog.tsx', shared: false });
  assert.equal(L.plan({ specs }).popups['fines-ok'].shared, true); // without repoOf nothing changes
});
