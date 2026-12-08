// C3: the merged map. Design and as-built merged by state (solid / planned / code only), a link written as d.code, and the
// boxes an agent's pending DSL proposal would add. Pure: no files, invented data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const MergedMap = require('../renderer/mergedmap.js');
const D = require('../renderer/canvas/dsl-edit.js');

const dsl = body => `workspace "W" {\n  model {\n    s = softwareSystem "Shop" {\n${body}\n    }\n  }\n}\n`;
const BUILT = dsl('      api = container "Orders API" "" "C#"\n      web = container "Storefront" "" "React"\n      legacy = container "Legacy Batch" "" "C#"');
const DESIGN = dsl('      api = container "Orders API" "" "C#"\n      web = container "Storefront" "" "React"\n      queue = container "Order Queue" "" "Service Bus"');
const world = (designText = DESIGN) => {
  const design = Core.parse(designText), builtFull = Core.parse(BUILT), built = Core.atLevel(builtFull, 'container');
  const drift = Core.driftModels(Core.atLevel(design, 'container'), built);
  return { design, builtFull, built, drift, view: Core.view(builtFull, { level: 'container', scope: null }) };
};
const byName = (m, n) => [...m.elements.values()].find(e => e.name === n);

test('merge: boxes in both are matched, design only is planned, built only is code only', () => {
  const w = world(), m = MergedMap.merge({ design: w.design, view: w.view, drift: w.drift, level: 'container' });
  assert.deepEqual([...m.matched.keys()].map(id => w.view.elements.get(id).name).sort(), ['Orders API', 'Storefront']);
  assert.deepEqual([...m.codeOnly].map(id => w.view.elements.get(id).name), ['Legacy Batch']);
  assert.deepEqual(m.planned.map(p => [p.name, p.kind]), [['Order Queue', 'container']]);
  assert.equal(MergedMap.stateOf(m.planned[0].id, m), 'planned');
  assert.equal(MergedMap.stateOf([...m.codeOnly][0], m), 'code-only');
  assert.equal(MergedMap.stateOf(byName(w.view, 'Storefront').id, m), 'matched');
});

test('merge: a planned box sits beside its parent system, and its design relationships come along', () => {
  const text = DESIGN.replace('    }\n  }\n}', '    }\n    api -> queue "Publishes"\n  }\n}');
  const w = world(text), m = MergedMap.merge({ design: w.design, view: w.view, drift: w.drift, level: 'container' });
  const sys = [...w.view.elements.values()].find(e => e.name === 'Shop');
  assert.equal(m.planned[0].parent, sys ? sys.id : null);
  assert.equal(m.rels.length, 1);
  assert.equal(m.rels[0].dst, m.planned[0].id);
  const aug = MergedMap.augment(w.view, m, null);
  assert.ok(aug.elements.get(m.planned[0].id).layerBox);
  assert.equal(aug.elements.get(m.planned[0].id).mmBox, 'planned');
  assert.equal(w.view.elements.has(m.planned[0].id), false, 'the input view is never touched');
});

test('link: Link to writes d.code on the design element, and the two then merge as one solid box', () => {
  const w = world(DESIGN);
  const m0 = MergedMap.merge({ design: w.design, view: w.view, drift: w.drift, level: 'container' });
  const legacy = byName(w.view, 'Legacy Batch');
  const files = id => (id === legacy.id ? ['Legacy.Batch/Program.cs', 'Legacy.Batch/Jobs/Run.cs'] : []);
  assert.equal(MergedMap.patternFor(files(legacy.id)), 'Legacy.Batch/**');
  const q = byName(w.design, 'Order Queue');
  const r = D.setProperty(DESIGN, { kind: 'element', ref: q.ident }, 'd.code', MergedMap.patternFor(files(legacy.id)));
  assert.match(r.text, /"d\.code" "Legacy\.Batch\/\*\*"/);
  const w2 = world(r.text), m1 = MergedMap.merge({ design: w2.design, view: w2.view, drift: w2.drift, level: 'container', filesOf: files });
  assert.equal(m0.codeOnly.size, 1);
  assert.equal(m1.codeOnly.size, 0);
  assert.equal(m1.planned.length, 0);
  assert.equal(m1.linked.get(byName(w2.view, 'Legacy Batch').id), byName(w2.design, 'Order Queue').id);
  assert.equal(MergedMap.stateOf(byName(w2.view, 'Legacy Batch').id, m1), 'matched');
});

test('suggestLinks pairs a planned box with a code-only box of the same kind by name', () => {
  const w = world(dsl('      api = container "Orders API" "" "C#"\n      b = container "Batch" "" "C#"').replace('Batch', 'Legacy Batch Job'));
  const m = MergedMap.merge({ design: w.design, view: w.view, drift: w.drift, level: 'container' });
  assert.deepEqual(MergedMap.suggestLinks(m, w.view).map(s => [s.name, s.builtName]), [['Legacy Batch Job', 'Legacy Batch']]);
});

test('pending: a proposed DSL draws as a new box and an outline on a changed one, until it is applied', () => {
  const w = world(), m = MergedMap.merge({ design: w.design, view: w.view, drift: w.drift, level: 'container' });
  const sys = byName(w.design, 'Shop');
  const r = D.addElement(DESIGN, { kind: 'container', name: 'Audit Log', technology: 'Go', parent: D.ensureIdent(DESIGN, { line: sys.line, name: sys.name }).ident });
  const p = MergedMap.pendingFrom({ beforeModel: w.design, afterText: r.text, view: w.view, m, design: w.design });
  assert.deepEqual(p.added.map(x => [x.name, x.kind]), [['Audit Log', 'container']]);
  assert.equal(MergedMap.stateOf(p.added[0].id, m, p), 'pending');
  assert.equal(MergedMap.augment(w.view, m, p).elements.get(p.added[0].id).mmBox, 'pending');
  // once the proposal is approved it is the design: nothing is pending, the box is planned
  const w2 = world(r.text), m2 = MergedMap.merge({ design: w2.design, view: w2.view, drift: w2.drift, level: 'container' });
  assert.deepEqual(m2.planned.map(x => x.name).sort(), ['Audit Log', 'Order Queue']);
  const p2 = MergedMap.pendingFrom({ beforeModel: w2.design, afterText: r.text, view: w2.view, m: m2, design: w2.design });
  assert.deepEqual(p2.added, []);
  // a renamed element outlines its existing box
  const p3 = MergedMap.pendingFrom({ beforeModel: w.design, afterText: DESIGN.replace('"C#"', '"C# 12"'), view: w.view, m, design: w.design });
  assert.deepEqual([...p3.changedBoxes].map(id => w.view.elements.get(id).name), ['Orders API']);
});
