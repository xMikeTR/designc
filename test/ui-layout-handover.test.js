// Page layout, step D2: handoverUi writes each popup's file (renderer/ui-layout.js) into ui.json. Invented library domain (loans, holds).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const Core = require('../renderer/core.js');
const { fixture } = require('./helpers/scenario-handover.js');

const DSL = (loansCode = 'src/**', holdsCode = 'src/**', loansRepo = '') => `workspace "lib" { model {
  sys = softwareSystem "Library" {
    web = container "Web" {
      tags "UI"
      properties { "d.code" "src/**" }
    }
    loans = container "Loans" {
      tags "UI"
      properties { "d.code" "${loansCode}" ${loansRepo ? `"d.repo" "${loansRepo}"` : ''} }
    }
    holds = container "Holds" {
      tags "UI"
      properties { "d.code" "${holdsCode}" }
    }
  }
} }`;
const base = () => JSON.parse(fixture().ordersFile.text);
const page = (screen, component, file) => ({ ...base(), screen, component, file, status: 'bound' });
const popup = (screen, host, component, extra = {}) => ({ screen, component, template: base().template, slots: {}, status: 'bound', host: { screen: host, anchor: 'a', mode: 'modal' }, ...extra });
const run = (specs, { dsl = DSL(), layout = true } = {}) => {
  const f = fixture(), files = specs.map(s => ({ path: `ui/specs/${s.screen}.json`, text: JSON.stringify(s) }));
  const previews = specs.map(s => ({ screen: s.screen, approved_ts: 1, files: { 'a.png': 'a'.repeat(64) } }));
  const ui = { ...f.ui, specs: files, previews, ...(layout === null ? {} : { layout }) };
  const r = Core.handoverUi({ model: Core.parse(dsl), ui, inScope: null });
  return { ...r, doc: JSON.parse(r.json.text) };
};
const lay = r => Object.fromEntries(r.doc.screens.map(s => [s.screen, s.layout]));
const SPECS = [page('loans', 'Loans', 'src/loans/LoansPage.tsx'), page('holds', 'Holds', 'src/holds/HoldsPage.tsx'),
  popup('renew', 'loans', 'RenewDialog'), popup('loans-confirm', 'loans', 'ConfirmDialog'), popup('holds-confirm', 'holds', 'ConfirmDialog')];

test('layout: a popup gets its file, a shared one goes to shared/, pages get none', () => {
  const l = lay(run(SPECS));
  assert.deepEqual(l.renew, { file: 'src/loans/RenewDialog.tsx', shared: false });
  assert.equal(l.loans, undefined); assert.equal(l.holds, undefined);
  assert.equal(l['loans-confirm'].shared, true);
  assert.equal(l['loans-confirm'].file, 'src/shared/ConfirmDialog.tsx');
  assert.equal(l['holds-confirm'].file, l['loans-confirm'].file);
});
test('layout: a shared popup is found even when its other page is out of scope', () => {
  const r = run(SPECS);
  const f = fixture(), files = SPECS.map(s => ({ path: `ui/specs/${s.screen}.json`, text: JSON.stringify(s) }));
  const ui = { ...f.ui, specs: files, previews: SPECS.map(s => ({ screen: s.screen, approved_ts: 1, files: { 'a.png': 'a'.repeat(64) } })), layout: true };
  const only = Core.handoverUi({ model: Core.parse(DSL()), ui, inScope: ['Loans'] }), d = JSON.parse(only.json.text);
  assert.deepEqual(d.screens.map(s => s.screen).sort(), ['loans', 'loans-confirm', 'renew']);
  assert.equal(d.screens.find(s => s.screen === 'loans-confirm').layout.shared, true);
  assert.ok(r.doc.screens.length === 5);
});
test('layout: "own" (or no setting passed) is byte-identical to a handover without layouts, ids included', () => {
  const on = run(SPECS), off = run(SPECS, { layout: false }), none = run(SPECS, { layout: null });
  assert.equal(off.json.text, none.json.text);
  assert.ok(!off.json.text.includes('"layout"'));
  assert.deepEqual(off.idEntries, none.idEntries);
  assert.ok(on.idEntries.length > off.idEntries.length && on.json.text !== off.json.text);
});
test('layout: a popup outside the page code area leaves its page without a list; an old-style popup gets none', () => {
  const l = lay(run(SPECS, { dsl: DSL('lib/**') }));
  assert.equal(l.renew, undefined); assert.equal(l['loans-confirm'], undefined);
  const old = popup('old', 'loans', 'OldPop'); old.host = { screen: 'loans', state: 'ready', anchor: 'a', mode: 'modal' };
  assert.equal(lay(run([SPECS[0], old])).old, undefined);
});
test('layout: the id changes when a layout path changes', () => {
  const a = run(SPECS), b = run([...SPECS.slice(0, 2), { ...SPECS[2], file: 'src/loans/Renew.tsx' }, ...SPECS.slice(3)]);
  assert.equal(lay(b).renew.file, 'src/loans/Renew.tsx');
  assert.notDeepEqual(a.idEntries, b.idEntries);
});
test('layout: split repos use the form of the page file, with and without the repo key', () => {
  const dsl = DSL('src/**', 'src/**', 'web-repo');
  const pre = lay(run([page('loans', 'Loans', 'web-repo/src/loans/LoansPage.tsx'), popup('renew', 'loans', 'RenewDialog')], { dsl }));
  assert.equal(pre.renew.file, 'web-repo/src/loans/RenewDialog.tsx');
  const bare = lay(run([page('loans', 'Loans', 'src/loans/LoansPage.tsx'), popup('renew', 'loans', 'RenewDialog')], { dsl }));
  assert.equal(bare.renew.file, 'src/loans/RenewDialog.tsx');
});
test('layout: the output validates against the schema', () => {
  const Ajv2020 = require('ajv/dist/2020'), schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'handover-ui.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  assert.ok(validate(run(SPECS).doc), JSON.stringify(validate.errors));
});
