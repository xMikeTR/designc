// G3: with dbt chosen by `auto`, .sql files that declare tables, views or procedures outside every dbt project are said
// to be skipped, once, in data.unresolved. Invented names only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Data = require('../extract/data');

const memCtx = files => ({ repo: 'R', files: Object.keys(files), rel: f => f, readText: async f => ({ text: files[f] ?? '', truncated: false }) });
const DBT = {
  'wh/dbt_project.yml': 'name: widgets\nversion: "1.0"\nprofile: p\nmodel-paths: ["models"]\n',
  'wh/models/stg_widgets.sql': 'select 1 as id',
  'wh/models/schema.yml': 'version: 2\nmodels:\n  - name: stg_widgets\n    columns:\n      - name: id\n',
};
const DDL = n => `-- comment\nCREATE TABLE ops.gadget_${n} (id INT);\n`;
const skipped = d => d.unresolved.filter(u => /outside every dbt project/.test(u.why));

test('SQL files with CREATE outside every dbt project are counted, named and pointed at the setting', async () => {
  const d = await Data.scan(memCtx({ ...DBT, 'legacy/a.sql': DDL(1), 'legacy/b.sql': 'create or replace view v_b as select 1', 'legacy/c.sql': 'CREATE PROCEDURE ops.p()\nRETURNS INT AS $$ select 1 $$;', 'legacy/d.sql': DDL(4), 'legacy/e.sql': DDL(5) }), null);
  assert.equal(d.sources[0].adapter, 'dbt-files');
  const rows = skipped(d);
  assert.equal(rows.length, 1, 'one row, not one per file');
  assert.match(rows[0].why, /5 \.sql files/);
  assert.match(rows[0].why, /legacy\/a\.sql, legacy\/b\.sql, legacy\/c\.sql/);
  assert.doesNotMatch(rows[0].why, /legacy\/d\.sql/, 'only the first few are listed');
  assert.match(rows[0].why, /Settings > Data scanner > .*SQL files.* reads them instead/);
  assert.equal(rows[0].file, 'legacy/a.sql');
});

test('nothing is said when every CREATE file is inside a dbt project, is a plain select, is excluded by roots, or is in a skipped folder', async () => {
  const inside = { ...DBT, 'wh/models/x.sql': DDL(1), 'wh/analyses/y.sql': DDL(2), 'other/select.sql': 'select 1', 'node_modules/z/q.sql': DDL(3) };
  assert.deepEqual(skipped(await Data.scan(memCtx(inside), null)), []);
  const outsideRoots = await Data.scan(memCtx({ ...DBT, 'legacy/a.sql': DDL(1) }), { roots: ['wh'] });
  assert.deepEqual(skipped(outsideRoots), []);
});

test('an explicit adapter, and sql-ddl itself, do not add the row', async () => {
  const files = { ...DBT, 'legacy/a.sql': DDL(1) };
  assert.deepEqual(skipped(await Data.scan(memCtx(files), { adapter: 'dbt-files' })), []);
  assert.deepEqual(skipped(await Data.scan(memCtx({ 'legacy/a.sql': DDL(1) }), null)), []);
});
