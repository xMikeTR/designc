const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Mockup = require('../renderer/mockup.js');
const ME = require('../renderer/mockup-edit.js');
const Ui = require('../renderer/ui.js');

const P = path.join(__dirname, '..', 'fixtures', 'ui-project', 'ui');
const read = d => fs.readdirSync(path.join(P, d)).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(P, d, f), 'utf8')));
const spec0 = { ...JSON.parse(fs.readFileSync(path.join(P, 'specs', 'bordereaux.json'), 'utf8')), screen: 'edit-me' };
const components = read('pack/components'), templates = read('pack/templates');
const byName = n => components.find(c => c.name === n);
const ids = s => ME.list(s).map(p => p.id);
const valid = s => { const c = Mockup.checkDraft('edit-me', s, Ui); assert.equal(c.error, undefined, c.error); };

test('add: a table from the pack goes before a placement, gets an id, binds a data key of its shape and stays valid', () => {
  const ref = ME.list(spec0).find(p => p.slot === 'main');
  const r = ME.add(spec0, { component: 'DataTable', slot: 'main', ref: ref.id, where: 'before', manifest: byName('DataTable') });
  assert.ok(r.id);
  const at = ME.find(r.spec, r.id);
  assert.equal(at.slot, 'main');
  assert.equal(at.pl.bind.rows, 'bordereaux');
  assert.ok(ids(r.spec).indexOf(r.id) < ids(r.spec).indexOf(ref.id));
  valid(r.spec);
  assert.equal(ME.list(spec0).length, ME.list(r.spec).length - 1, 'the input is not changed');
});

test('add: a component the pack lacks is a placeholder the renderer marks new; end of slot and before/after work', () => {
  const a = ME.add(spec0, { component: 'Heatmap', slot: 'aside' });
  assert.deepEqual(ids(a.spec).slice(-1), [a.id]);
  const r = Mockup.render({ spec: a.spec, components, templates });
  assert.deepEqual(r.newComponents, ['Heatmap']);
  const first = ME.list(spec0)[0];
  const after = ME.add(spec0, { component: 'Button', slot: first.slot, ref: first.id, where: 'after', manifest: byName('Button') });
  assert.equal(ids(after.spec)[1], after.id);
  assert.equal(after.spec.slots[first.slot].find(p => p.id === after.id).props.variant, 'primary');
  assert.match(ME.add(spec0, { component: 'bad name', slot: 'main' }).error, /component name/);
  assert.match(ME.add(spec0, { component: 'Button', slot: 'main', ref: 'nope', where: 'before' }).error, /not in slot/);
});

test('palette: pack components first, placed unknowns marked new, and a table is always offered', () => {
  const s = ME.add(spec0, { component: 'Heatmap', slot: 'aside' }).spec;
  const p = ME.palette({ components, spec: s });
  assert.ok(p.find(x => x.name === 'DataTable' && !x.isNew));
  assert.ok(p.find(x => x.name === 'Heatmap' && x.isNew));
  const noTable = ME.palette({ components: components.filter(c => c.category !== 'table'), spec: spec0 });
  assert.ok(noTable.find(x => x.name === 'DataTable' && x.isNew));
  assert.deepEqual(ME.palette({ components: [], spec: spec0 }).filter(x => !x.isNew), []);
});

test('moveBy and moveToSlot: order inside a slot, edges stay put, another slot takes it at the end or beside a placement', () => {
  const s = ME.add(ME.add(spec0, { component: 'Button', slot: 'main' }).spec, { component: 'Select', slot: 'main' }).spec;
  const main = s.slots.main.map(p => p.id), last = main[main.length - 1];
  const up = ME.moveBy(s, last, -1);
  assert.equal(up.moved, true);
  assert.equal(up.spec.slots.main[main.length - 2].id, last);
  assert.equal(ME.moveBy(s, last, 1).moved, false);
  assert.equal(ME.moveBy(s, main[0], -1).moved, false);
  const to = ME.moveToSlot(s, last, 'aside');
  assert.equal(ME.find(to.spec, last).slot, 'aside');
  assert.equal(ME.list(to.spec).length, ME.list(s).length);
  valid(to.spec);
  assert.match(ME.moveBy(s, 'ghost', 1).error, /no placement/);
});

test('duplicate and remove: the copy follows the original with a new id; remove names a neighbour to select', () => {
  const [a] = ME.list(spec0);
  const d = ME.duplicate(spec0, a.id);
  assert.notEqual(d.id, a.id);
  assert.equal(ids(d.spec)[ids(d.spec).indexOf(a.id) + 1], d.id);
  assert.equal(new Set(ids(d.spec)).size, ids(d.spec).length);
  const r = ME.remove(d.spec, d.id);
  assert.equal(ids(r.spec).includes(d.id), false);
  const inSlot = r.spec.slots[a.slot].map(x => x.id);
  assert.equal(r.next, inSlot[inSlot.indexOf(a.id) + 1] || a.id);
  assert.equal(ME.remove(spec0, 'ghost').error, 'There is no placement ghost.');
});

test('setProps: sets, removes on empty, types by manifest, renames the component; placements without ids get stable ids', () => {
  const noIds = { ...spec0, slots: { main: [{ component: 'Button', props: { label: 'A' } }, { component: 'Button', props: { label: 'B' } }] } };
  const r = ME.setProps(noIds, 'main-2', { label: 'Save', variant: 'primary', size: '', count: '3' }, { types: { count: 'number' } });
  assert.deepEqual(r.spec.slots.main.map(p => p.id), ['main-1', 'main-2']);
  assert.deepEqual(r.spec.slots.main[1].props, { label: 'Save', variant: 'primary', count: 3 });
  assert.equal(ME.setProps(r.spec, 'main-2', { label: '', variant: '', count: '' }).spec.slots.main[1].props, undefined);
  assert.equal(ME.setProps(r.spec, 'main-1', {}, { component: 'Link' }).spec.slots.main[0].component, 'Link');
});

test('switchTemplate: placements in a slot the new template lacks go to its first slot, none are dropped, and the result is valid', () => {
  const pf = templates.find(t => t.name === 'popover-form'), ld = templates.find(t => t.name === 'list-detail');
  const before = ids(spec0).slice().sort();
  const r = ME.switchTemplate(spec0, 'popover-form', pf);
  assert.equal(r.spec.template, 'popover-form');
  assert.deepEqual(ids(r.spec).slice().sort(), before);
  const valid_ = Mockup.slotOrder(pf, { slots: {} });
  for (const p of ME.list(r.spec)) assert.ok(valid_.includes(p.slot), `${p.id} is in ${p.slot}`);
  assert.ok(r.moved.length > 0);
  assert.match(r.notice, /moved to /);
  assert.equal(Mockup.render({ spec: r.spec, components, templates }).placements.length, before.length);
  valid(r.spec);
  const back = ME.switchTemplate(r.spec, 'list-detail', ld);
  assert.deepEqual(ids(back.spec).slice().sort(), before);
  const same = ME.switchTemplate(spec0, 'list-detail', ld);
  assert.deepEqual(same.moved, []);
  assert.equal(same.notice, '');
});

test('undo depth: one edit is one step on the undo stack, and undo returns the exact earlier text', () => {
  const t0 = JSON.stringify(spec0, null, 2) + '\n';
  let st = Mockup.stackOf(t0);
  const edits = [s => ME.add(s, { component: 'DataTable', slot: 'main', manifest: byName('DataTable') }), s => ME.moveBy(s, s.slots.main[s.slots.main.length - 1].id, -1), s => ME.switchTemplate(s, 'popover-form', templates.find(t => t.name === 'popover-form'))];
  let spec = spec0;
  for (const e of edits) { spec = e(spec).spec; st = Mockup.push(st, JSON.stringify(spec, null, 2) + '\n'); }
  assert.equal(st.versions.length, 4);
  assert.equal(st.at, 3);
  for (let i = 0; i < 3; i++) st = Mockup.undo(st);
  assert.equal(Mockup.current(st), t0);
  assert.equal(Mockup.canUndo(st), false);
});

test('fieldsFor: manifest props become typed fields, enums carry their values, props only on the placement are added', () => {
  const f = ME.fieldsFor(byName('Button'), { props: { label: 'x', extra: 1 } });
  assert.deepEqual(f.find(x => x.key === 'variant'), { key: 'variant', type: 'enum', values: ['primary', 'secondary', 'ghost'] });
  assert.equal(f.find(x => x.key === 'onClick').type, 'other');
  assert.ok(f.find(x => x.key === 'extra'));
});

test('setLocator: renames the control, keeps the role, leaves a placement without a locator alone', () => {
  const withLoc = { ...spec0, slots: { main: [{ id: 'go', component: 'Button', locator: { role: 'button', name: 'Save' } }, { id: 'tbl', component: 'DataTable' }] } };
  assert.deepEqual(ME.setLocator(withLoc, 'go', 'Export').spec.slots.main[0].locator, { role: 'button', name: 'Export' });
  assert.deepEqual(ME.setLocator(withLoc, 'go', ' ').spec.slots.main[0].locator, { role: 'button', name: 'Save' });
  assert.equal(ME.setLocator(withLoc, 'tbl', 'x').spec.slots.main[1].locator, undefined);
});

test('withIds: explicit ids are reserved before implicit ones are given', () => {
  const s = { slots: { main: [{ component: 'A' }, { component: 'B' }], side: [{ id: 'main-2', component: 'C' }] } };
  const o = ME.withIds(s);
  assert.equal(o.slots.side[0].id, 'main-2');
  assert.equal(o.slots.main[0].id, 'main-1');
  assert.notEqual(o.slots.main[1].id, 'main-2');
});

test('no-op operations return the original spec', () => {
  const s = { slots: { main: [{ component: 'A' }, { component: 'B', locator: { role: 'button', name: 'Go' } }], side: [] } };
  assert.equal(ME.moveBy(s, 'main-1', -1).spec, s);
  assert.equal(ME.moveBy(s, 'main-2', 1).spec, s);
  assert.equal(ME.setLocator(s, 'main-2', '  ').spec, s);
  assert.equal(ME.moveToSlot(s, 'main-2', 'main').spec, s);
  assert.equal(ME.moveToSlot(s, 'main-1', 'main', { ref: 'main-2', where: 'before' }).spec, s);
  assert.notEqual(ME.moveToSlot(s, 'main-1', 'main').spec, s);
});

test('fieldsFor: props outside the manifest are typed from their value; enum choices map back to typed values', () => {
  const f = ME.fieldsFor({ props: {} }, { props: { n: 3, b: true, s: 'x', o: { a: 1 } } });
  assert.deepEqual(f.map(x => x.type), ['number', 'boolean', 'string', 'other']);
  const r = ME.setProps({ slots: { m: [{ id: 'p', component: 'C' }] } }, 'p', { size: '2' }, { types: { size: 'enum' }, enums: { size: [1, 2, 3] } });
  assert.strictEqual(r.spec.slots.m[0].props.size, 2);
});
