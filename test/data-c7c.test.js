// C7c: the dbt-manifest and sql-ddl adapters, their agreement with dbt-files, data-to-code blast, grouping on the data level, the auto
// choice. Invented fixtures only (fixtures/dbt-shop, fixtures/sql-shop).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Ajv2020 = require('ajv/dist/2020');
const Data = require('../extract/data');
const Core = require('../renderer/core.js');
const DataLevel = require('../renderer/datalevel.js');
const { extract } = require('../extract');

const root = path.join(__dirname, '..');
const validate = new Ajv2020({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(path.join(root, 'docs', 'data-facts.schema.json'), 'utf8')));
const SHOP = path.join(root, 'fixtures', 'dbt-shop'), SQL = path.join(root, 'fixtures', 'sql-shop');
const walk = (d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, o); else o.push(p); } return o; };
const diskCtx = dir => ({ repo: dir, files: walk(dir), rel: f => path.relative(dir, f).split(path.sep).join('/'), readText: async f => ({ text: fs.readFileSync(f, 'utf8'), truncated: false }) });
const memCtx = (files, { sep = '/' } = {}) => {
  const text = Object.fromEntries(Object.entries(files).map(([k, v]) => [k.split('/').join(sep), v]));
  return { repo: 'R', files: Object.keys(text), rel: f => f, readText: async f => ({ text: text[f] ?? text[String(f).replace(/^R[\\/]/, '')] ?? '', truncated: false }) };
};
const MAN = 'warehouse/manifests/manifest.json';
const man = (extra = {}) => ({ metadata: { dbt_schema_version: 'https://schemas.getdbt.com/dbt/manifest/v12.json', project_name: 'p' }, nodes: {}, sources: {}, ...extra });
const mnode = (name, dep = []) => ({ resource_type: 'model', package_name: 'p', name, schema: 's', original_file_path: `models/${name}.sql`, depends_on: { nodes: dep }, config: { materialized: 'table' }, columns: {} });
const scanMan = (doc, cfg = {}) => Data.scan(memCtx({ 'target/manifest.json': typeof doc === 'string' ? doc : JSON.stringify(doc) }), { adapter: 'dbt-manifest', manifest: 'target/manifest.json', ...cfg });

test('dbt-manifest reads only the manifest it is given, never target/manifest.json by itself', async () => {
  const none = await Data.scan(diskCtx(SHOP), { adapter: 'dbt-manifest' });
  assert.deepEqual(none.nodes, []); assert.ok(none.unresolved.length, 'a note says why');
  const d = await Data.scan(diskCtx(SHOP), { adapter: 'dbt-manifest', manifest: MAN });
  assert.ok(validate(d), JSON.stringify(validate.errors)); assert.ok(d.nodes.length > 10);
  assert.equal(d.sources[0].adapter, 'dbt-manifest'); assert.equal(d.sources[0].version, 'schema v12');
  assert.equal(Data.config({ data: { adapter: 'dbt-manifest' } }).manifest || null, null, 'no default path');
});

test('dbt-manifest: other packages and disabled nodes are skipped, versions collapse, tests become constraints', async () => {
  const d = await Data.scan(diskCtx(SHOP), { adapter: 'dbt-manifest', manifest: MAN });
  assert.ok(!d.nodes.some(n => /dbt_utils/.test(n.id)), 'package models are skipped');
  const o = d.nodes.find(n => n.name === 'orders'); assert.ok(o.latest_version != null && o.versions.length >= 2);
  const cons = o.columns.flatMap(c => c.constraints.map(x => x.kind));
  for (const k of ['not_null', 'accepted_values', 'relationships']) assert.ok(cons.includes(k), k);
  for (const n of d.nodes) assert.ok(n.evidence.file && !n.evidence.file.includes('\\'));
});

test('dbt-manifest: schema versions 10 to 12 read cleanly, unknown or missing versions are tried and noted', async () => {
  for (const v of [10, 11, 12]) {
    const d = await scanMan(man({ metadata: { dbt_schema_version: `https://schemas.getdbt.com/dbt/manifest/v${v}.json`, project_name: 'p' }, nodes: { 'model.p.a': mnode('a') } }));
    assert.equal(d.nodes.length, 1); assert.ok(validate(d)); assert.deepEqual(d.unresolved, [], `v${v}`);
  }
  const f = await scanMan(man({ metadata: { dbt_schema_version: 'https://schemas.getdbt.com/dbt/manifest/v99.json', project_name: 'p' }, nodes: { 'model.p.a': mnode('a') } }));
  assert.equal(f.nodes.length, 1); assert.match(f.unresolved.map(u => u.why).join(' '), /may be incomplete/);
  const m = await scanMan(man({ metadata: { project_name: 'p' }, nodes: { 'model.p.a': mnode('a') } }));
  assert.equal(m.nodes.length, 1); assert.ok(m.unresolved.length);
});

test('dbt-manifest: bad input is a note, not a crash; Windows and absolute paths work', async () => {
  for (const bad of ['', '{nope', '[]']) { const d = await scanMan(bad); assert.deepEqual(d.nodes, []); assert.ok(d.unresolved.length, JSON.stringify(bad)); assert.ok(validate(d)); }
  const win = memCtx({ 'warehouse/target/manifest.json': JSON.stringify(man({ nodes: { 'model.p.a': mnode('a'), 'model.q.x': { ...mnode('x'), package_name: 'q' }, 'model.p.b': mnode('b', ['model.p.a']) } })) }, { sep: '\\' });
  win.repo = 'C:\\R'; const rd = win.readText; win.readText = f => rd(f.replace('C:\\R\\', ''));
  const d = await Data.scan(win, { adapter: 'dbt-manifest', manifest: 'warehouse\\target\\manifest.json' });
  assert.deepEqual(d.nodes.map(n => n.name), ['a', 'b']); assert.equal(d.edges.length, 1); assert.equal(d.edges[0].kind, 'ref');
  assert.ok(validate(d));
});

test('sql-ddl: tables, views, procedures, constraints and edges on the invented fixture', async () => {
  const d = await Data.scan(diskCtx(SQL), { adapter: 'sql-ddl' });
  assert.ok(validate(d), JSON.stringify(validate.errors));
  const ids = d.nodes.map(n => n.id.replace('data:sql-shop.', ''));
  for (const i of ['core.orders', 'core.customers', 'core.v_customer_orders', 'ops.refresh_order_totals', 'ops.log_run', 'audit.run_log']) assert.ok(ids.includes(i), i);
  const o = d.nodes.find(n => n.id.endsWith('core.orders'));
  assert.ok(o.columns.find(c => c.name === 'customer_id').constraints.some(c => c.kind === 'relationships'));
  assert.ok(o.constraints.some(c => c.kind === 'primary_key'));
  const has = (a, b, k) => d.edges.some(e => e.from === `data:sql-shop.${a}` && e.to === `data:sql-shop.${b}` && e.kind === k);
  assert.ok(has('core.orders', 'core.v_customer_orders', 'ref'));
  assert.ok(has('ops.refresh_order_totals', 'core.orders', 'calls') && has('ops.refresh_order_totals', 'ops.log_run', 'calls'));
  const why = d.unresolved.map(u => u.why).join('\n');
  assert.match(why, /template/); assert.match(why, /orders matches 2 objects/, 'an ambiguous name makes no edge');
  assert.ok(!d.edges.some(e => e.to.endsWith('v_bare') || e.from.endsWith('v_bare')));
});

test('sql-ddl: Windows separators, quoted names, $$ bodies and CREATE OR REPLACE TRANSIENT', async () => {
  const sql = 'CREATE OR REPLACE TRANSIENT TABLE "S"."T" (id NUMBER NOT NULL PRIMARY KEY);\nCREATE OR REPLACE SECURE PROCEDURE s.p() RETURNS STRING LANGUAGE SQL AS $$ BEGIN INSERT INTO s.t SELECT 1; END; $$;';
  const d = await Data.scan(memCtx({ 'sql/a.sql': sql }, { sep: '\\' }), { adapter: 'sql-ddl' });
  assert.ok(validate(d)); assert.deepEqual(d.nodes.map(n => n.kind).sort(), ['procedure', 'table']);
  assert.equal(d.edges.length, 1); assert.equal(d.edges[0].kind, 'calls');
  assert.deepEqual(d.nodes.find(n => n.kind === 'table').columns[0].constraints.map(c => c.kind).sort(), ['not_null', 'primary_key']);
});

test('agreement: dbt-files and dbt-manifest give the same nodes and edges for the dbt-shop warehouse project', async () => {
  const m = await Data.scan(diskCtx(SHOP), { adapter: 'dbt-manifest', manifest: MAN });
  const f = await Data.scan(diskCtx(SHOP), { adapter: 'dbt-files', roots: ['warehouse'] });
  // Allowed differences: (1) procedures come only from files (macros/procs.sql); a manifest has no procedures, so neither do their calls
  // edges; (2) the manifest resolves the dynamic ref of int_dynamic that files report as unresolved, so it holds two more ref edges;
  // (3) a model whose schema only dbt can compute (no config in the files) has a schema in the manifest and none from files; (4) the finance project is outside this manifest (and outside roots here). Nothing else may differ.
  const nk = x => x.id + ' ' + x.kind, ek = e => `${e.from}>${e.to} ${e.kind}`;
  const fn = f.nodes.filter(n => n.kind !== 'procedure'), fe = f.edges.filter(e => e.kind !== 'calls');
  assert.deepEqual(m.nodes.map(nk).sort(), fn.map(nk).sort());
  const only = (a, b) => a.filter(x => !b.includes(x)).sort();
  assert.deepEqual(only(fe.map(ek), m.edges.map(ek)), [], 'every files edge is in the manifest');
  assert.deepEqual(only(m.edges.map(ek), fe.map(ek)), ['data:shop_analytics.stg_customers>data:shop_analytics.int_dynamic ref', 'data:shop_analytics.stg_orders>data:shop_analytics.int_dynamic ref']);
  for (const n of fn) { const x = m.nodes.find(y => y.id === n.id); if (n.schema) assert.equal(x.schema, n.schema, n.id); assert.equal(x.materialized, n.materialized, n.id); assert.deepEqual(x.columns.map(c => c.name).sort(), n.columns.map(c => c.name).sort(), n.id); }
});

test('auto: dbt-files for a dbt project, sql-ddl for loose CREATE files, nothing otherwise; never the manifest', async () => {
  assert.equal((await Data.scan(diskCtx(SHOP), null)).sources[0].adapter, 'dbt-files');
  const s = await Data.scan(diskCtx(SQL), null); assert.equal(s.sources[0].adapter, 'sql-ddl');
  assert.equal(await Data.scan(memCtx({ 'a.sql': 'select 1', 'readme.md': 'x' }), null), null);
  assert.equal(await Data.scan(memCtx({ 'target/manifest.json': JSON.stringify(man({ nodes: { 'model.p.a': mnode('a') } })) }), null), null, 'a manifest alone is never auto-read');
  assert.equal(await Data.scan(diskCtx(SQL), { adapter: 'off' }), null);
});

test('extract() reads a data-only folder through sql-ddl and through an explicit manifest', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c7c-'));
  try {
    fs.cpSync(SQL, dir, { recursive: true });
    const r = await extract(dir); assert.ok(!r.error, r.error); assert.ok(validate(r.facts.data)); assert.equal(r.facts.data.sources[0].adapter, 'sql-ddl');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const r = await extract(SHOP, { data: { adapter: 'dbt-manifest', manifest: MAN } });
  assert.ok(!r.error, r.error); assert.ok(validate(r.facts.data)); assert.equal(r.facts.data.sources[0].adapter, 'dbt-manifest');
});

test('a touched procedure marks the code elements that call it', () => {
  const data = { nodes: [{ id: 'data:p.proc', kind: 'procedure' }, { id: 'data:p.m', kind: 'model' }], links: [{ from: { container: 'api', component: 'orders' }, to: 'data:p.proc' }, { from: { container: 'web' }, to: 'data:p.m' }] };
  assert.deepEqual(Core.dataCallers(data, ['data:p.proc']), [{ container: 'api', component: 'orders' }]);
  assert.deepEqual(Core.dataCallers(data, ['data:p.m']), [], 'only procedures');
  assert.deepEqual(Core.dataCallers(null, ['x']), []);
});

test('data level grouping: by schema, by project when several, collapsed past the cap with counts', () => {
  const nd = (id, schema) => ({ id, kind: 'model', name: id.split('.').pop(), schema, description: '', columns: [] });
  const one = { nodes: [nd('data:p.a', 's1'), nd('data:p.b', 's1'), nd('data:p.c', 's2')], edges: [{ from: 'data:p.a', to: 'data:p.c', kind: 'ref' }] };
  const m = DataLevel.model(one);
  assert.equal(m.grouped, true); assert.equal(m.elements.get('data:p.a').parent, 'grp:s1');
  assert.match(m.elements.get('grp:s1').name, /s1 \(2\)/); assert.ok(m.isAncestor('grp:s1', 'data:p.a'));
  assert.equal(DataLevel.model({ nodes: [nd('data:p.a', 's1'), nd('data:p.b', 's1')], edges: [] }).grouped, false, 'a single group is not drawn');
  const two = DataLevel.model({ nodes: [nd('data:p.a', 's'), nd('data:q.a', 's')], edges: [] });
  assert.ok(two.elements.has('grp:p/s') && two.elements.has('grp:q/s'), 'project and schema');
  const big = { nodes: [], edges: [] };
  for (let i = 0; i < 300; i++) big.nodes.push(nd(`data:p.m${i}`, `s${i % 3}`));
  big.edges.push({ from: 'data:p.m0', to: 'data:p.m1', kind: 'ref' });
  const bm = DataLevel.model(big, { cap: 150 });
  assert.ok(bm.elements.size <= 160, `readable: ${bm.elements.size}`);
  const col = [...bm.elements.values()].find(e => e.dataKind === 'group'); assert.match(col.technology, /100 nodes, collapsed/);
  assert.ok(bm.rels.length >= 1, 'arrows to a collapsed group survive');
  const open = DataLevel.model(big, { cap: 150, toggled: new Set(bm.groupInfo.collapsed) });
  assert.ok(open.elements.size > bm.elements.size, 'a toggled group opens');
});
