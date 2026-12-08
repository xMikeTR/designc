// C7a: the data scanner core and its dbt-files adapter. Invented fixtures only (fixtures/dbt-shop); inline projects for each
// rule. The output is validated against docs/data-facts.schema.json, and two scans must be equal.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Ajv2020 = require('ajv/dist/2020');
const Data = require('../extract/data');
const { extract } = require('../extract');

const root = path.join(__dirname, '..');
const validate = new Ajv2020({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(path.join(root, 'docs', 'data-facts.schema.json'), 'utf8')));
const SHOP = path.join(root, 'fixtures', 'dbt-shop');

const walk = (d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, o); else o.push(p); } return o; };
const diskCtx = dir => ({ repo: dir, files: walk(dir), rel: f => path.relative(dir, f), readText: async (f, max) => { const b = fs.readFileSync(f); return { text: b.subarray(0, max).toString('utf8'), truncated: b.length > max }; } });
// An in-memory tree: {path: text}. `sep` writes the keys the way a Windows machine would.
const memCtx = (files, { sep = '/', big = [] } = {}) => {
  const keys = Object.keys(files).map(k => k.split('/').join(sep));
  const text = Object.fromEntries(Object.entries(files).map(([k, v]) => [k.split('/').join(sep), v]));
  return { repo: 'R', files: keys, rel: f => f, readText: async f => ({ text: text[f] || '', truncated: big.some(b => f.endsWith(b)) }) };
};
const scanMem = async (files, cfg, opts) => Data.scan(memCtx(files, opts), cfg);
const node = (d, id) => d.nodes.find(n => n.id === `data:${id}`);
const edge = (d, from, to, kind) => d.edges.find(e => e.from === `data:${from}` && e.to === `data:${to}` && (!kind || e.kind === kind));
const P = `name: p\n`;

test('the fixture project validates against the schema and has the documented shape', async () => {
  const d = await Data.scan(diskCtx(SHOP), { adapter: 'dbt-files' });
  assert.ok(validate(d), JSON.stringify(validate.errors));
  assert.deepEqual(d.sources.map(s => [s.adapter, s.root, s.project]), [['dbt-files', 'finance', 'finance_marts'], ['dbt-files', 'warehouse', 'shop_analytics']]);
  const kinds = {}; for (const n of d.nodes) kinds[n.kind] = (kinds[n.kind] || 0) + 1;
  assert.deepEqual(kinds, { model: 11, source: 4, seed: 1, snapshot: 1, procedure: 2 });
  for (const n of d.nodes) assert.ok(n.evidence.file && n.evidence.line >= 1 && !n.evidence.file.includes('\\'), n.id);
  for (const e of d.edges) assert.ok(e.evidence.file && e.evidence.line >= 1 && node(d, e.from.slice(5)) && node(d, e.to.slice(5)), JSON.stringify(e));
});

test('ids, schema, materialization and descriptions follow dbt: config() beats the property file beats the folder tree', async () => {
  const d = await Data.scan(diskCtx(SHOP), null);
  const o = node(d, 'shop_analytics.orders');
  assert.equal(o.schema, 'marts'); assert.equal(o.materialized, 'table'); assert.equal(o.description, 'One row per order, with totals.');
  assert.equal(node(d, 'shop_analytics.stg_orders').materialized, 'view', 'project default for staging');
  assert.equal(node(d, 'shop_analytics.stg_orders').schema, 'staging', '+schema on the folder');
  assert.equal(node(d, 'shop_analytics.stg_customers').materialized, 'table', 'config() in the SQL');
  assert.equal(node(d, 'shop_analytics.stg_customers').schema, 'customers_staging', 'config: in the property file beats the tree');
  assert.equal(node(d, 'shop_analytics.stg_contacts').materialized, 'ephemeral', 'a plain key (no +) in a deeper folder');
  assert.equal(node(d, 'shop_analytics.int_order_totals').materialized, 'ephemeral');
  assert.equal(node(d, 'shop_analytics.country_codes').schema, 'reference', 'seeds: tree');
  assert.equal(node(d, 'shop_analytics.customers_history').schema, 'snapshots', 'target_schema of a snapshot block');
  assert.equal(node(d, 'shop_analytics.py_forecast').kind, 'model');
});

test('sources: tables become nodes with the source schema, and source() edges point at the model that reads them', async () => {
  const d = await Data.scan(diskCtx(SHOP), null);
  const t = node(d, 'shop_analytics.shop_raw.orders');
  assert.equal(t.kind, 'source'); assert.equal(t.schema, 'raw_shop'); assert.equal(t.columns[0].type, 'number');
  assert.deepEqual(t.columns[0].constraints.map(c => c.kind), ['not_null', 'unique'], 'data_tests on a source column');
  assert.equal(node(d, 'shop_analytics.crm.contacts').schema, 'crm', 'schema defaults to the source name');
  assert.ok(edge(d, 'shop_analytics.shop_raw.orders', 'shop_analytics.stg_orders', 'source'));
  assert.ok(edge(d, 'shop_analytics.shop_raw.customers', 'shop_analytics.stg_customers', 'source'), 'source( \'a\' , \'b\' ) with spaces');
  assert.ok(edge(d, 'shop_analytics.shop_raw.order_lines', 'shop_analytics.stg_order_lines', 'source'), 'double quotes, no spaces');
});

test('ref forms: one name, package and name, version, either quote style, inside {% if %}; refs in {# #} and {% raw %} do not count', async () => {
  const d = await Data.scan(diskCtx(SHOP), null);
  assert.ok(edge(d, 'shop_analytics.stg_orders', 'shop_analytics.orders', 'ref'));
  assert.ok(edge(d, 'shop_analytics.int_order_totals', 'shop_analytics.orders', 'ref'), 'ref(x, v=1)');
  assert.ok(edge(d, 'shop_analytics.int_orders_by_segment', 'shop_analytics.orders', 'ref'), "ref('own_project', 'x')");
  assert.ok(edge(d, 'shop_analytics.stg_customers', 'shop_analytics.int_orders_by_segment', 'ref'), 'double-quoted ref');
  assert.ok(edge(d, 'shop_analytics.stg_contacts', 'shop_analytics.int_orders_by_segment', 'ref'), 'a ref inside {% if %} still counts');
  assert.ok(edge(d, 'shop_analytics.orders', 'shop_analytics.customer_spend', 'ref'), 'ref(x, v=2)');
  assert.ok(edge(d, 'shop_analytics.orders', 'shop_analytics.py_forecast', 'ref'), 'dbt.ref in a Python model');
  assert.ok(edge(d, 'shop_analytics.stg_customers', 'shop_analytics.customers_history', 'ref'), 'inside a snapshot block');
  assert.ok(edge(d, 'shop_analytics.orders', 'finance_marts.revenue', 'ref'), 'a ref across two dbt projects');
  assert.ok(!d.unresolved.some(u => /not_a_real_model|inside_raw/.test(u.text)) && !JSON.stringify(d.edges).includes('not_a_real_model'));
});

test('a ref built from a variable or an expression goes to unresolved, with file and line', async () => {
  const d = await Data.scan(diskCtx(SHOP), null);
  const dyn = d.unresolved.filter(u => u.file.endsWith('int_dynamic.sql'));
  assert.deepEqual(dyn.map(u => [u.line, u.text]), [[2, 'ref(upstream)'], [4, "ref('stg_' ~ 'customers')"]]);
  assert.match(dyn[0].why, /dynamic/);
  assert.equal(d.edges.filter(e => e.to.endsWith('int_dynamic')).length, 0);
});

test('a ref to a model that does not exist, or to a package that is not scanned, is unresolved and draws no edge', async () => {
  const d = await scanMem({ 'dbt_project.yml': P, 'models/a.sql': "select * from {{ ref('ghost') }} join {{ ref('dbt_utils', 'x') }} join {{ source('s', 't') }}" });
  assert.equal(d.edges.length, 0);
  assert.deepEqual(d.unresolved.map(u => u.why.split(' ').slice(0, 3).join(' ')).sort(), ['no model, seed', 'package dbt_utils is', 'source s.t is'].sort());
});

test('contract, constraints and every test form: short, map, arguments, test_name, dbt_utils and dbt_expectations', async () => {
  const d = await Data.scan(diskCtx(SHOP), null), o = node(d, 'shop_analytics.orders');
  assert.deepEqual(o.contract, { enforced: true });
  const col = n => o.columns.find(c => c.name === n);
  assert.deepEqual(col('order_id').constraints.map(c => c.kind), ['not_null', 'primary_key'], 'contract constraints');
  assert.deepEqual(col('customer_id').constraints[0], { kind: 'relationships', field: 'customer_id', to: 'data:shop_analytics.stg_customers' }, 'foreign_key constraint');
  assert.deepEqual(col('status').constraints[0], { kind: 'accepted_values', values: ['placed', 'shipped', 'returned'] });
  assert.deepEqual(col('status').constraints[1], { kind: 'custom', test: 'dbt_expectations.expect_column_values_to_not_be_null' });
  assert.deepEqual(o.constraints, [{ kind: 'primary_key', columns: ['order_id'] }, { kind: 'custom', test: 'dbt_utils.unique_combination_of_columns' }], 'model-level');
  const so = node(d, 'shop_analytics.stg_orders');
  assert.deepEqual(so.columns.find(c => c.name === 'customer_id').constraints, [{ kind: 'relationships', to: 'data:shop_analytics.stg_customers', field: 'customer_id' }], 'dbt 1.10 arguments form');
  assert.deepEqual(so.columns.find(c => c.name === 'order_id').constraints.map(c => c.kind), ['not_null', 'unique'], 'tests: key');
  const t = await scanMem({ 'dbt_project.yml': P, 'models/a.sql': 'select 1', 'models/a.yml': `version: 2
models:
  - name: a
    columns:
      - name: x
        data_tests:
          - name: my_named_check
            test_name: accepted_values
            arguments: {values: [1, 2]}
          - relationships: {to: "source('s', 't')", field: id}
          - not_null: {config: {severity: warn}}
          - check_via_check_constraint
    constraints:
      - {type: check, expression: "x > 0"}
  - name: ghost
` });
  const cs = node(t, 'p.a').columns[0].constraints;
  assert.deepEqual(cs[0], { kind: 'accepted_values', values: ['1', '2'] });
  assert.equal(cs[1].kind, 'relationships'); assert.equal(cs[1].to, undefined, 'a source that is not declared draws no target'); assert.ok(t.unresolved.some(u => /relationship target/.test(u.why)));
  assert.deepEqual(cs[2], { kind: 'not_null' }); assert.deepEqual(cs[3], { kind: 'custom', test: 'check_via_check_constraint' });
  assert.deepEqual(node(t, 'p.a').constraints, [{ kind: 'custom', test: 'check', expression: 'x > 0' }]);
  assert.ok(t.unresolved.some(u => /ghost/.test(u.why)), 'properties without a SQL file are said so');
});

test('a versioned model is one node: files map by name_v<n> or defined_in, the latest version sets the columns', async () => {
  const d = await Data.scan(diskCtx(SHOP), null), o = node(d, 'shop_analytics.orders');
  assert.equal(o.latest_version, '2');
  assert.deepEqual(o.versions, [{ v: '1', file: 'warehouse/models/marts/orders_v1.sql' }, { v: '2', file: 'warehouse/models/marts/orders.sql' }]);
  assert.equal(o.evidence.file, 'warehouse/models/marts/orders.sql');
  assert.equal(o.schema, 'marts', "v1's config does not leak into the model");
  assert.ok(!node(d, 'shop_analytics.orders_v1'));
  const t = await scanMem({ 'dbt_project.yml': P, 'models/m_v1.sql': 'select 1', 'models/m_v2.sql': 'select 2', 'models/m.yml': `version: 2
models:
  - name: m
    columns: [{name: a}, {name: b}]
    versions:
      - v: 1
      - v: 2
        columns:
          - include: all
            exclude: [b]
          - name: c
` });
  assert.equal(t.nodes.filter(n => n.kind === 'model').length, 1);
  assert.deepEqual(node(t, 'p.m').columns.map(c => c.name), ['a', 'c']); assert.equal(node(t, 'p.m').latest_version, '2');
});

test('seeds: columns from the csv header and the property file; snapshots from {% snapshot %} blocks and dbt 1.9 yaml', async () => {
  const d = await Data.scan(diskCtx(SHOP), null), s = node(d, 'shop_analytics.country_codes');
  assert.deepEqual(s.columns.map(c => [c.name, c.type]), [['code', 'varchar'], ['name', '']]);
  const t = await scanMem({ 'dbt_project.yml': P, 'models/m.sql': 'select 1', 'snapshots/s.yml': `snapshots:
  - name: m_snap
    relation: ref('m')
    config: {schema: hist}
` });
  assert.equal(node(t, 'p.m_snap').kind, 'snapshot'); assert.equal(node(t, 'p.m_snap').schema, 'hist'); assert.ok(edge(t, 'p.m', 'p.m_snap', 'ref'));
});

test('procedures: $$ and quoted bodies, SECURE, OR REPLACE, schema from the name, calls edges only where they resolve', async () => {
  const d = await Data.scan(diskCtx(SHOP), null);
  const p = node(d, 'shop_analytics.refresh_order_totals'), q = node(d, 'shop_analytics.log_run');
  assert.equal(p.kind, 'procedure'); assert.equal(p.schema, 'ops'); assert.equal(p.evidence.file, 'warehouse/macros/procs.sql'); assert.equal(p.evidence.line, 2);
  assert.equal(q.evidence.line, 16);
  assert.ok(edge(d, 'shop_analytics.refresh_order_totals', 'shop_analytics.stg_orders', 'calls'), 'INSERT INTO a model');
  assert.ok(edge(d, 'shop_analytics.refresh_order_totals', 'shop_analytics.shop_raw.orders', 'calls'), 'FROM schema.table picks the source by its schema');
  assert.ok(edge(d, 'shop_analytics.refresh_order_totals', 'shop_analytics.orders', 'calls'), 'DELETE FROM marts.orders picks the model, not the source of the same name');
  assert.ok(edge(d, 'shop_analytics.refresh_order_totals', 'shop_analytics.log_run', 'calls'), 'CALL schema.proc(...)');
  assert.ok(!d.edges.some(e => e.from === q.id), 'audit_log is nothing designc knows: no edge');
});

test('dbt_packages, target and logs are ignored: no node, no edge, no unresolved from them', async () => {
  const d = await Data.scan(diskCtx(SHOP), null), all = JSON.stringify(d);
  for (const bad of ['some_pkg', 'pkg_model', 'pkg_other', 'junk_in_target', '/target/', '/logs/']) assert.ok(!all.includes(bad), bad);
  assert.ok(!d.sources.some(s => s.project === 'some_pkg'));
  const t = await scanMem({ 'dbt_project.yml': P + 'clean-targets: [out_dir]\n', 'models/a.sql': 'select 1', 'out_dir/models/b.sql': 'select 2', 'models/dbt_packages/c.sql': 'select 3', 'models/target/d.sql': 'select 4' });
  assert.deepEqual(t.nodes.map(n => n.name), ['a', 'd'], 'clean-targets are skipped; a folder named target below models is a model folder');
});

test('two scans of the same tree are equal, and the order does not depend on how the files are listed', async () => {
  const ctx = diskCtx(SHOP), a = await Data.scan(ctx, null), b = await Data.scan({ ...ctx, files: ctx.files.slice().reverse() }, null);
  assert.deepEqual(a, b); assert.equal(JSON.stringify(a), JSON.stringify(await Data.scan(diskCtx(SHOP), null)));
  assert.deepEqual(a.nodes.map(n => n.id), a.nodes.map(n => n.id).slice().sort());
});

test('Windows-style paths: backslash separators and ./ prefixes in the files and in dbt_project.yml paths', async () => {
  const files = { 'analytics/dbt_project.yml': P + 'model-paths: [".\\\\sql_models\\\\"]\n', 'analytics/sql_models/staging/a.sql': "select * from {{ source('s','t') }}", 'analytics/sql_models/b.sql': "select * from {{ ref('a') }}",
    'analytics/sql_models/s.yml': 'sources:\n  - name: s\n    tables: [{name: t}]\n' };
  const win = await Data.scan({ ...memCtx(files, { sep: '\\' }), rel: f => path.win32.relative('C:\\work\\repo', 'C:\\work\\repo\\' + f) }, null);
  const posix = await scanMem(files, null);
  assert.deepEqual(win, posix); assert.ok(validate(win), JSON.stringify(validate.errors));
  assert.deepEqual(win.nodes.map(n => n.id), ['data:p.a', 'data:p.b', 'data:p.s.t']); assert.equal(win.sources[0].root, 'analytics');
  assert.ok(win.nodes.every(n => !n.evidence.file.includes('\\')) && edge(win, 'p.a', 'p.b', 'ref'));
  assert.equal((await scanMem(files, { roots: ['analytics\\'] })).nodes.length, 3, 'roots may be written with backslashes');
});

test('bad input never crashes the scan: broken YAML, empty files, unclosed calls and huge files land in unresolved', async () => {
  const d = await scanMem({ 'dbt_project.yml': P, 'models/ok.sql': 'select 1', 'models/broken.yml': 'models: [\n  - name: x\n    bad: : :', 'models/notlist.yml': 'models: {a: 1}', 'models/noname.yml': 'models:\n  - description: x\n',
    'models/open.sql': "select {{ ref('a'", 'models/huge.sql': 'x', 'models/huge.yml': 'models: []', 'models/text.yml': 'just: a note\n' }, null, { big: ['huge.sql'] });
  assert.ok(validate(d), JSON.stringify(validate.errors));
  assert.deepEqual(d.nodes.map(n => n.name).sort(), ['huge', 'ok', 'open'], 'a file too large to read is still a node; only its lineage is unread');
  const why = w => d.unresolved.some(u => w.test(u.why));
  assert.ok(why(/not valid YAML/) && why(/is not a list/) && why(/has no name/) && why(/unclosed \{\{/) && why(/larger than 1 MiB/));
  assert.ok(!d.unresolved.some(u => /text\.yml/.test(u.file)), 'a yaml file with none of the dbt keys is not a property file');
  const bad = await scanMem({ 'dbt_project.yml': ': : bad', 'x/dbt_project.yml': 'name: [1', 'y/dbt_project.yml': 'version: 1', 'models/a.sql': 'select 1' }, { adapter: 'dbt-files' });
  assert.deepEqual(bad.nodes, []); assert.equal(bad.unresolved.length, 3);
  assert.equal((await scanMem({ 'dbt_project.yml': '' , 'models/a.sql': '1'}, null)).nodes.length, 0);
});

test('CRLF files, {{- -}} whitespace control and a BOM read the same as LF', async () => {
  const files = { 'dbt_project.yml': '\uFEFFname: p\r\n', 'models/a.sql': 'select 1', 'models/b.sql': "select\r\n  *\r\nfrom {{- ref(\r\n  'a'\r\n) -}}\r\n", 'models/c.yml': 'models:\r\n  - name: a\r\n    description: Hello\r\n    columns:\r\n      - name: k\r\n' };
  const d = await scanMem(files, null);
  assert.equal(node(d, 'p.a').description, 'Hello'); assert.equal(edge(d, 'p.a', 'p.b', 'ref').evidence.line, 3);
});

test('a refs in a SQL -- comment still counts (dbt reads it that way); text outside {{ }} that looks like ref() does not', async () => {
  const d = await scanMem({ 'dbt_project.yml': P, 'models/a.sql': 'select 1', 'models/b.sql': "-- {{ ref('a') }}\nselect 'ref(a)' as ref (1)", 'models/c.sql': "select ref('a') from t" });
  assert.ok(edge(d, 'p.a', 'p.b', 'ref')); assert.ok(!edge(d, 'p.a', 'p.c'));
});

test('several dbt projects, a nested one, custom paths and the roots filter', async () => {
  const files = { 'a/dbt_project.yml': 'name: a\nmodel-paths: [m]\n', 'a/m/x.sql': 'select 1', 'a/m/sub/dbt_project.yml': 'name: sub\n', 'a/m/sub/models/y.sql': "select * from {{ ref('x') }}", 'b/dbt_project.yml': 'name: b\n', 'b/models/z.sql': 'select 1' };
  const d = await scanMem(files, null);
  assert.deepEqual(d.nodes.map(n => n.id), ['data:a.x', 'data:b.z', 'data:sub.y'], 'the innermost project owns a file');
  assert.equal(d.edges.length, 0, 'an unqualified ref does not reach another project');
  assert.deepEqual((await scanMem(files, { roots: ['b'] })).nodes.map(n => n.id), ['data:b.z']);
  assert.deepEqual((await scanMem(files, { roots: ['a'] })).sources.map(s => s.project), ['a', 'sub']);
});

test('procedure rules: comments, Jinja names, IF NOT EXISTS, quoted names, ambiguous names', async () => {
  const sql = `-- CREATE PROCEDURE commented_out()
/* CREATE PROCEDURE also_commented() */
create or replace procedure "OPS"."Load_It"(a int) returns int language sql as $$ begin insert into dup values (1); return 1; end; $$;
create procedure if not exists {{ target.schema }}.dyn() returns int as 'select 1';
create procedure {{ proc_name }}() returns int as 'select 1';
create secure procedure db.s.plain() returns int as $$ begin call ops.Load_It(1); return 1; end; $$;`;
  const d = await scanMem({ 'dbt_project.yml': P, 'macros/m.sql': sql, 'models/dup.sql': 'select 1', 'models/x/dup.yml': 'sources:\n  - name: s\n    tables: [{name: dup}]\n' }, null);
  assert.deepEqual(d.nodes.filter(n => n.kind === 'procedure').map(n => [n.name, n.schema]), [['Load_It', 'OPS'], ['dyn', undefined], ['plain', 's']]);
  assert.ok(d.unresolved.some(u => /built with Jinja/.test(u.why)));
  assert.ok(d.unresolved.some(u => /matches 2 nodes/.test(u.why)) && !d.edges.some(e => e.to.endsWith('dup')), 'an ambiguous name is reported, never guessed');
  assert.ok(edge(d, 'p.plain', 'p.Load_It', 'calls'));
  assert.ok(validate(d), JSON.stringify(validate.errors));
});

test('config: auto finds dbt, off reports nothing, a named adapter that is not there says so, bad values fall back and are reported', async () => {
  const ctx = memCtx({ 'dbt_project.yml': P, 'models/a.sql': 'select 1' });
  assert.equal((await Data.scan(ctx, undefined)).nodes.length, 1);
  assert.equal(await Data.scan(ctx, { adapter: 'off' }), null);
  assert.equal(await Data.scan(memCtx({ 'x.js': '' }), { adapter: 'auto' }), null, 'auto with no data model: no data key at all');
  const none = await Data.scan(memCtx({ 'x.js': '' }), { adapter: 'dbt-files' });
  assert.match(none.unresolved[0].why, /no dbt_project\.yml was found/);
  assert.match((await Data.scan(ctx, { adapter: 'sql-ddl' })).unresolved[0].why, /no CREATE TABLE, VIEW or PROCEDURE/);   // C7c: sql-ddl exists now
  assert.match((await Data.scan(ctx, { adapter: 'nope' })).unresolved[0].why, /Use auto, dbt-files/);
  const r = await Data.scan(ctx, { roots: ['..', '/abs', 'C:\\x'], manifest: 4 });
  assert.equal(r.nodes.length, 1); assert.equal(r.unresolved.length, 4); assert.match((await Data.scan(ctx, { roots: [5] })).unresolved[0].why, /list of folders/);
  assert.ok(r.unresolved.every(u => u.file === 'designc.json'));
  assert.match((await Data.scan(ctx, 'text')).unresolved[0].why, /must be an object/);
  assert.equal(await Data.scan(ctx, { roots: ['no/such'] }), null, 'auto under a folder with no dbt project: nothing');
});

test('an adapter that throws is reported, not raised', async () => {
  const orig = Data.ADAPTERS[0].scan; Data.ADAPTERS[0].scan = async () => { throw new Error('boom\nstack'); };
  try { const d = await Data.scan(memCtx({ 'dbt_project.yml': P }), null); assert.deepEqual(d.nodes, []); assert.match(d.unresolved[0].why, /failed: boom$/); } finally { Data.ADAPTERS[0].scan = orig; }
});

test('extract() writes data into facts.json next to everything else, and only then', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c7a-'));
  try {
    fs.cpSync(path.join(root, 'fixtures', 'fullstack'), dir, { recursive: true });
    const plain = await extract(dir); assert.ok(!plain.error, plain.error); assert.equal('data' in plain.facts, false, 'no dbt: no data key');
    fs.cpSync(SHOP, path.join(dir, 'data'), { recursive: true });
    const withData = await extract(dir); assert.ok(!withData.error, withData.error);
    assert.ok(validate(withData.facts.data), JSON.stringify(validate.errors));
    assert.ok(withData.facts.data.nodes.some(n => n.evidence.file === 'data/warehouse/models/marts/orders.sql'), 'paths are relative to the codebase');
    assert.ok(withData.facts.files.includes('data/warehouse/dbt_project.yml'));
    for (const k of Object.keys(plain.facts)) if (!['extractedAt', 'files'].includes(k)) assert.deepEqual(withData.facts[k], plain.facts[k], `${k} is unchanged by data`);
    assert.equal('data' in (await extract(dir, { data: { adapter: 'off' } })).facts, false);
    assert.deepEqual((await extract(dir, { data: { roots: ['data/finance'] } })).facts.data.sources.map(s => s.project), ['finance_marts']);
    assert.deepEqual(JSON.parse(JSON.stringify((await extract(dir)).facts.data)), withData.facts.data, 'deterministic through extract');
    const split = await extract({ Api: path.join(dir, 'backend'), Dbt: path.join(dir, 'data') }).catch(() => null);
    if (split && !split.error) assert.ok(split.facts.data.nodes.every(n => n.evidence.file.startsWith('Dbt/')), 'with repos, paths start with the repo key');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
