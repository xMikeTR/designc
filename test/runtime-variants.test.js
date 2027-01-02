// Play variants (renderer/runtime/variants.js): the list, the switch rules and the comparison. Pure, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const V = require('../renderer/runtime/variants.js');

const DSL = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'play-rows-registry', 'model', 'workspace.dsl'), 'utf8');
const SCEN = [{ id: 'QAS-drop-500-rows', artifact: 'Clerk', attribute: 'performance', measure: { metric: 'latency', op: '<=', value: 3, unit: 's', items: 500 } }];
const MP = 'model/workspace.dsl';
const BATCH = DSL.replace('"d.calls" "per-item"', '"d.calls" "once"');
const PUSH = DSL.replace('"d.notify" "poll"', '"d.notify" "push"');
const BROKEN = DSL.replace('ui -> api "Imports one dropped row" {', 'ui -> nowhere-at-all "x" {');
const files = dsl => ({ [MP]: dsl });
const snap = { files: files(DSL), layout: { a: 1 } };
const deps = { parse: f => Core.parse(f[MP]), load: m => Runtime.load({ model: m, scenarios: SCEN }), diags: m => { const d = Core.check(m, {}); return { errors: d.filter(x => x.sev === 'error').length, warnings: d.filter(x => x.sev === 'warn').length }; }, screens: {} };
const run = (items, opts = { clock: 0, settle: 20 }) => { const j = V.compareJob(items, deps, opts); j.step(); assert.ok(j.done); return j.result(); };
const item = (id, name, dsl, changes = 0) => ({ id, name, files: files(dsl), changes });

test('add: names are unique, ids are never reused, five at most', () => {
  let list = [];
  const a = V.add(list, { name: null, files: files(BATCH), layout: null }); list = a.list;
  assert.equal(list[0].name, 'Variant 1'); assert.equal(a.id, 'v1');
  assert.match(V.add(list, { name: 'variant 1', files: {}, layout: null }).error, /already/);
  assert.match(V.add(list, { name: 'As it was', files: {}, layout: null }).error, /already/);
  assert.match(V.add(list, { name: '  ', files: {}, layout: null }).error, /needs a name/);
  list = V.remove(list, 'v1').list; assert.equal(V.add(list, { name: 'x', files: {}, layout: null }).id, 'v1');
  for (let i = 0; i < 5; i++) list = V.add(list, { name: `n${i}`, files: {}, layout: null }).list || list;
  assert.equal(list.length, V.MAX);
  assert.match(V.add(list, { name: 'more', files: {}, layout: null }).error, /5 variants/);
});
test('add copies: editing the source afterwards changes nothing in the variant', () => {
  const f = files(BATCH), r = V.add([], { name: 'B', files: f, layout: { x: 1 } });
  f[MP] = 'changed'; assert.equal(r.list[0].files[MP], BATCH);
});
test('rename keeps the name rules; store replaces a variant only', () => {
  const list = V.add(V.add([], { name: 'Batch', files: {}, layout: null }).list, { name: 'Push', files: {}, layout: null }).list;
  assert.match(V.rename(list, 'v2', 'batch').error, /already/);
  assert.equal(V.rename(list, 'v2', 'Push!').list[1].name, 'Push!');
  assert.equal(V.rename(list, 'v2', 'Push').list[1].name, 'Push');
  const s = V.store(list, 'v1', files('x'), { q: 1 });
  assert.equal(s[0].files[MP], 'x'); assert.deepEqual(s[1], list[1]);
});
test('edited, changes and stopPlan: what differs from "As it was"', () => {
  assert.equal(V.edited(snap, files(DSL), { a: 1 }), false);
  assert.equal(V.edited(snap, files(BATCH), { a: 1 }), true);
  assert.equal(V.edited(snap, files(DSL), { a: 2 }), true, 'a layout-only edit counts');
  const list = [{ id: 'v1', name: 'Batch', files: files(BATCH), layout: { a: 1 } }, { id: 'v2', name: 'Same', files: files(DSL), layout: { a: 1 } }];
  const plan = V.stopPlan(snap, list);
  assert.deepEqual(plan.changed.map(c => c.name), ['Batch']);
  assert.ok(plan.changed[0].n >= 1);
});
test('reselect: a box by id, an arrow by its ends and description, never its id', () => {
  const a = Core.parse(DSL), b = Core.parse(DSL.replace('    ui -> api "Imports one', '    ui -> wh "extra arrow"\n    ui -> api "Imports one'));
  const rel = a.rels.find(r => r.description === 'Asks whether the import is done'), rel2 = b.rels.find(r => r.description === rel.description);
  assert.notEqual(rel.id, rel2.id, 'the extra arrow shifts the positions');
  assert.deepEqual(V.reselect(a, b, { type: 'edge', id: rel.id }), { type: 'edge', id: rel2.id });
  assert.equal(V.reselect(a, Core.parse(DSL.replace('"Asks whether the import is done"', '"Other"')), { type: 'edge', id: rel.id }), null);
  const el = [...a.elements.keys()][0];
  assert.deepEqual(V.reselect(a, b, { type: 'node', id: el }), { type: 'node', id: el });
  assert.equal(V.reselect(a, Core.parse(''), { type: 'node', id: el }), null);
  assert.equal(V.reselect(a, b, null), null);
});
test('stableKey survives an extra arrow that shifts the relationship ids', () => {
  const ex = dsl => { const m = Core.parse(dsl); return { m, rows: require('../renderer/runtime/explore.js').run(Runtime.load({ model: m, scenarios: SCEN })).rows }; };
  const a = ex(DSL), b = ex(DSL.replace('    ui -> api "Imports one', '    ui -> wh "extra arrow"\n    ui -> api "Imports one'));
  const keys = x => new Set(x.rows.map(r => V.stableKey(r, x.m)));
  const ra = a.rows.find(r => /^rows:/.test(r.key)), rb = b.rows.find(r => /^rows:/.test(r.key) && r.target && b.m.rels.find(x => x.id === r.target.id).description === a.m.rels.find(x => x.id === ra.target.id).description);
  assert.ok(ra && rb); assert.notEqual(ra.key, rb.key);
  assert.equal(V.stableKey(ra, a.m), V.stableKey(rb, b.m));
  assert.ok(keys(a).size > 0);
});
test('compare Batch against Push from one design: same checks matched by meaning, no winner', () => {
  const res = run([item('base', 'As it was', DSL), item('v1', 'Batch', BATCH, 1), item('v2', 'Push', PUSH, 1)]);
  assert.deepEqual(res.columns.map(c => c.name), ['As it was', 'Batch', 'Push']);
  assert.ok(res.columns.every(c => !c.error && Number.isFinite(c.metrics.lat)));
  assert.ok(res.table.checks.length > 0);
  for (const row of res.table.checks) assert.deepEqual(Object.keys(row.cells), ['base', 'v1', 'v2']);
  const mixed = res.table.checks.some(r => new Set(Object.values(r.cells).map(c => `${c.state}:${c.value}`)).size > 1);
  assert.ok(mixed, 'the variants differ on at least one check');
  assert.ok(!('winner' in res) && !('score' in res));
  const html = V.tableHtml(res);
  assert.match(html, /Latency/); assert.match(html, /assumptions, not measurements/); assert.match(html, /No variant is marked best/);
});
test('a check a variant lacks is "not applicable", never a pass', () => {
  const res = run([item('base', 'As it was', DSL), item('v1', 'No scenario arrows', DSL.replace(/\n {4}ui -> api "Asks whether the import is done" \{\s*properties \{[^}]*\}\s*\}\n/, '\n'))]);
  const missing = res.table.checks.filter(r => r.cells.v1.state === 'na');
  assert.ok(missing.length, 'the polling arrow is gone');
  for (const r of missing) assert.notEqual(r.cells.base.state, 'na');
  const html = V.tableHtml(res);
  assert.match(html, /not applicable/);
});
test('a "?" stays unknown', () => {
  const res = run([item('base', 'As it was', DSL), item('v1', 'Batch', BATCH)]);
  const unknown = res.table.checks.flatMap(r => Object.values(r.cells)).filter(c => c.state === 'unknown');
  if (unknown.length) assert.match(V.tableHtml(res), /\?/);
});
test('a variant that does not parse shows its error and the others still compare', () => {
  const res = run([item('base', 'As it was', DSL), item('v1', 'Broken', BROKEN), item('v2', 'Push', PUSH)]);
  const broken = res.columns.find(c => c.id === 'v1');
  assert.ok(broken.error); assert.ok(!res.columns.find(c => c.id === 'v2').error);
  assert.ok(res.table.checks.every(r => r.cells.v1.state === 'error'));
  assert.match(V.tableHtml(res), /Does not load/);
});
test('compare is sliced: a tiny budget needs several steps and ends with the same result', () => {
  const items = [item('base', 'As it was', DSL), item('v1', 'Batch', BATCH)];
  const j = V.compareJob(items, deps, { clock: 0, settle: 20 }); let n = 0;
  while (!j.done && n < 100000) { j.step(0.001); n++; }
  assert.ok(j.done); assert.ok(n > 1);
  assert.deepEqual(j.result().table, run(items).table);
});
test('an empty compare is done at once', () => assert.ok(V.compareJob([], deps).done));
test('the chips and the help say what they must', () => {
  const list = V.entries(snap, V.add([], { name: 'Batch', files: {}, layout: null }).list);
  const h = V.chipsHtml(list, 'v1');
  assert.match(h, /data-plv="switch" data-id="base"/); assert.match(h, /pl-chip on/); assert.match(h, /data-plv="compare"/); assert.match(h, /data-plv="rename"/);
  assert.doesNotMatch(V.chipsHtml(V.entries(snap, []), 'base'), /pl-chip/);
  assert.match(V.chipsHtml(V.entries(snap, []), 'base'), /\+ Variant/);
  const full = V.entries(snap, Array.from({ length: 5 }, (_, i) => ({ id: `v${i + 1}`, name: `n${i}`, files: {}, layout: null })));
  assert.match(V.chipsHtml(full, 'base'), /data-plv="add" disabled/);
  const help = V.helpHtml();
  for (const t of [/model/, /Caching is compared as the design says it/, /two algorithms inside one service/, /Mockup drafts are not in the sandbox/, /Undo does not cross variants/]) assert.match(help, t);
  assert.match(V.chipsHtml(list.map(v => ({ ...v, name: '<b>' })), 'base'), /&lt;b&gt;/);
});
