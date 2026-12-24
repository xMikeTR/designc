// UG011: a control that leads to a write while nothing says what it saves. Ported from the Factory's UiRoutesTests (the same neutral
// "tickets" screen), so the two tools agree: a data-less staging control, a control with a field before it, one an approved scenario clicks,
// a one-click write, a screen that writes nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const G = require('../renderer/ui-graph.js');
const W = require('../renderer/ui-writes.js');
const Mockup = require('../renderer/mockup.js');
const Ui = require('../renderer/ui.js');

const btn = name => ({ role: 'button', name });
const click = name => ({ click: btn(name) });
const fill = name => ({ fill: { role: 'textbox', name } });
const pl = (id, name, label) => ({ id, component: 'Button', props: { label: label || name }, locator: btn(name) });
const t = (from, to, on, extra) => ({ from, to, on, ...extra });

// "Quick add" stages a write and fills in nothing; "Open form" > fill "Name" > "Add" stages one that has a field. Quick add comes first in the spec,
// so it is on the shortest path to every state, as in the Factory's test.
function tickets(over = {}) {
  return {
    screen: 'tickets', component: 'TicketList', intent: 'Add tickets to the list and save them.', template: 'list', status: 'minted',
    data: { tickets: { shape: 'table', source: 'GET /api/tickets' } },
    slots: { main: [pl('quick', 'Quick add'), pl('open', 'Open form'), pl('add', 'Add'), pl('save', 'Save'), { id: 'name', component: 'Input', props: {}, locator: { role: 'textbox', name: 'Name' } }] },
    states: { loading: { initial: true, pending: ['tickets'] }, ready: {}, form: {}, staging: { unsaved: true }, saving: { pending: ['tickets'] }, failed: { failed: ['tickets'], unsaved: true, error: 'Save failed.' }, error: { failed: ['tickets'], error: 'Could not load.' } },
    transitions: [
      t('loading', 'ready', { event: 'data arrives' }), t('loading', 'error', { event: 'load fails' }),
      t('ready', 'staging', click('Quick add')), t('ready', 'form', click('Open form')),
      t('form', 'form', fill('Name')), t('form', 'staging', click('Add')),
      t('staging', 'saving', click('Save'), { commits: true }), t('saving', 'failed', { event: 'save fails' }), t('saving', 'ready', { event: 'saved' }),
      t('failed', 'staging', click('Quick add')),
    ],
    ...over,
  };
}
const ug11 = (s, o) => G.analyse(s, o).findings.filter(f => f.code === 'UG011');
const scn = (...steps) => ({ id: 'TK-1', screen: 'tickets', steps: ['entry', ...steps] });

test('UG011: a staging control with no field and no scenario is flagged in plain words, as a warning', () => {
  const f = ug11(tickets());
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'warning');
  assert.equal(f[0].message, "'Quick add' leads to Save, but nothing says what it saves.");
  assert.equal(f[0].fix, 'Add fields, add a scenario, or remove it.');
  assert.deepEqual(f[0].states, ['staging']);
  assert.ok(G.notes(tickets()).some(n => /'Quick add' leads to Save, but nothing says what it saves\. Add fields/.test(n)), 'shows wherever the notes do');
});
test('UG011: the control with a field filled on the way (Open form, Name, Add) is silent; only Quick add is named', () => {
  assert.deepEqual(ug11(tickets()).map(f => f.message.split("'")[1]), ['Quick add']);
});
test('UG011: the visible label wins over the accessible name when the placement has one', () => {
  const s = tickets(); s.slots.main[0] = pl('quick', 'Quick add', 'Add quickly'); s.slots.main[3] = pl('save', 'Save', 'Save all');
  assert.equal(ug11(s)[0].message, "'Add quickly' leads to Save all, but nothing says what it saves.");
});
test('UG011: an approved scenario that clicks the control is the data (a structured scenario of the screen)', () => {
  assert.deepEqual(ug11(tickets(), { scenarios: [scn({ click: btn('Quick add') })] }), []);
  assert.equal(ug11(tickets(), { scenarios: [scn({ click: btn('Other') })] }).length, 1, 'another control does not help');
  assert.equal(ug11(tickets(), { scenarios: [{ ...scn({ click: btn('Quick add') }), screen: 'elsewhere' }] }).length, 1, 'a scenario of another screen does not help');
  assert.equal(ug11(tickets(), { scenarios: [scn({ fill: { role: 'textbox', name: 'Quick add' } })] }).length, 1, 'the same name with another verb is another act');
});
test('UG011: a screen that writes nothing says nothing (no commits, only GETs)', () => {
  const s = tickets(); s.transitions.forEach(x => delete x.commits);
  assert.deepEqual(ug11(s), []);
  s.data.tickets.source = 'POST /api/tickets';   // the data says it writes, even with no commits flag
  assert.equal(ug11(s).length, 1);
});
test('UG011: a one-click write (the commit is the write itself) stays silent', () => {
  const s = tickets();
  s.slots.main.push(pl('archive', 'Archive all'));
  s.transitions.push(t('ready', 'saving', click('Archive all')));
  assert.deepEqual(ug11(s).map(f => f.message.split("'")[1]), ['Quick add']);
});
test('UG011: no false alarms for controls that need no input', () => {
  const s = tickets();
  s.slots.main.push(...['Delete', 'Confirm delete', 'Cancel', 'Close', 'Back', 'Retry', 'Select row', 'Bulk archive', 'Open filters'].map(n => pl(n, n)));
  s.states.confirming = {}; s.states.deleting = { pending: ['tickets'] }; s.states.selected = {}; s.states.filters = {};
  s.transitions.push(
    t('ready', 'confirming', click('Delete')), t('confirming', 'ready', click('Cancel')), t('confirming', 'deleting', click('Confirm delete'), { commits: true }),
    t('ready', 'filters', click('Open filters')), t('filters', 'ready', click('Close')), t('filters', 'ready', click('Back')),
    t('error', 'loading', click('Retry')), t('failed', 'saving', click('Retry')),
    t('ready', 'selected', click('Select row')), t('selected', 'deleting', click('Bulk archive'), { commits: true }), t('deleting', 'ready', { event: 'saved' }));
  assert.deepEqual(ug11(s).map(f => f.message.split("'")[1]), ['Quick add'], 'only the control that stages with nothing');
});
test('UG011: a select before the staging click is data too', () => {
  const s = tickets(); s.slots.main.push({ id: 'kind', component: 'Select', props: {}, locator: { role: 'combobox', name: 'Kind' } });
  s.transitions.splice(2, 1, t('ready', 'form', { select: { role: 'combobox', name: 'Kind' } }), t('form', 'staging', click('Quick add')));
  assert.deepEqual(ug11(s), []);
});
test('UG011: an old-style overlay spec on its own, an overlay screen and a spec with no machine say nothing', () => {
  assert.deepEqual(ug11({ ...tickets(), host: { screen: 'other', anchor: 'x', state: 'ready' } }), []);
  assert.deepEqual(ug11({}), []);
  assert.deepEqual(ug11({ screen: 'x', states: { a: {} } }), []);
});
test('UG011: scenarioActs reads click, fill and select steps and ignores the rest', () => {
  const a = W.scenarioActs([{ steps: ['entry', { goto: { path: '/x' } }, { click: btn('A') }, { fill: { role: 'textbox', name: 'B', value: 'v' } }, { press: 'Enter' }] }, null]);
  assert.deepEqual([...a].sort(), ['click\0button\0A', 'fill\0textbox\0B']);
});

// ---- the neutral overlay fixture: the real "Manual apply" case
const REG = path.join(__dirname, '..', 'fixtures', 'scenario-registry');
const spec = n => JSON.parse(fs.readFileSync(path.join(REG, 'ui/specs', `${n}.json`), 'utf8'));
const NAMES = ['orders-grid', 'orders-grid-tags-menu', 'orders-grid-bulk-tag', 'orders-grid-delete-confirm'];
const ovsOf = () => G.overlaysOf(NAMES.map(spec), 'orders-grid');

test('UG011 fixture: the orders grid warns about "Manual apply", the popup control that stages with nothing; Apply, Revert, Delete do not', () => {
  const f = ug11(spec('orders-grid'), { overlays: ovsOf() });
  assert.deepEqual(f.map(x => x.message), ["'Manual apply' leads to Save, but nothing says what it saves."]);
  assert.deepEqual(f[0].states, ['staging']);
});
test('UG011 fixture: a scenario that clicks Manual apply (or a field before it) clears it; the overlay specs alone say nothing', () => {
  const sc = { id: 'G-2', screen: 'orders-grid-tags-menu', steps: ['entry', { click: btn('Manage tags') }, { click: btn('Manual apply') }] };
  assert.deepEqual(ug11(spec('orders-grid'), { overlays: ovsOf(), scenarios: [sc] }), []);
  for (const n of NAMES.slice(1)) assert.deepEqual(ug11(spec(n)), [], n);
});
test('UG011 fixture: without the overlays the page cannot see their controls and says nothing', () => {
  assert.deepEqual(ug11(spec('orders-grid')), []);
});

// ---- where it shows
test('UG011 shows in the Mockups view note and in edit_mockup (checkDraft notes); it never blocks', () => {
  const draft = tickets();
  const r = Mockup.render({ spec: draft });
  assert.ok(r.graphNotes.some(n => /'Quick add' leads to Save/.test(n)));
  const c = Mockup.checkDraft('tickets', draft, Ui);
  assert.equal(c.error, undefined);
  assert.ok(c.notes.some(n => /'Quick add' leads to Save, but nothing says what it saves\./.test(n)));
});
test('UG011: the bundled showcase and fixture specs do not get it, except the orders grid fixture', () => {
  const files = ['demo/showcase/registry/mockups/booking-status/spec.json', 'demo/showcase/live/booking-status.spec.json', 'fixtures/ui-project/ui/specs/bordereaux.json', 'fixtures/scenario-registry/ui/specs/orders.json', 'fixtures/scenario-registry/ui/specs/orders-tag.json'];
  for (const f of files) assert.deepEqual(ug11(JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))), [], f);
});
