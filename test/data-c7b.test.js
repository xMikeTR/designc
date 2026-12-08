// C7b: the data level on the code map. Pure pieces: the level model from facts.data, a data touch as a landing, blast radius over
// data edges, the endpoint-to-procedure link, and a data-only extract. Invented data only (fixtures/dbt-shop, fixtures/dbt-shop-api).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const DataLevel = require('../renderer/datalevel.js');
const { link, mentions } = require('../extract/data/link.js');
const { extract } = require('../extract.js');

const ROOT = path.join(__dirname, '..');
const ev = { file: 'm.sql', line: 1, text: 'x' };
const n = (id, kind, name, schema) => ({ id, kind, name, schema, description: '', columns: [{ name: 'id' }], evidence: ev });
const data = {
  nodes: [n('data:p.src', 'source', 'src'), n('data:p.stg', 'model', 'stg'), n('data:p.mart_a', 'model', 'mart_a'), n('data:p.mart_b', 'model', 'mart_b'), n('data:p.other', 'model', 'other'), n('data:p.refresh', 'procedure', 'refresh', 'ops')],
  edges: [
    { from: 'data:p.src', to: 'data:p.stg', kind: 'source', evidence: ev },
    { from: 'data:p.stg', to: 'data:p.mart_a', kind: 'ref', evidence: ev },
    { from: 'data:p.mart_a', to: 'data:p.mart_b', kind: 'ref', evidence: ev },
    { from: 'data:p.refresh', to: 'data:p.mart_b', kind: 'calls', evidence: ev },
  ],
};

test('the data level: one box per data node, arrows upstream to downstream (calls reversed)', () => {
  const m = DataLevel.model(data);
  assert.equal([...m.elements.values()].filter(e => e.dataKind !== 'groupbox').length, 6);   // C7c: schema boxes are extra elements
  assert.equal(m.elements.get('data:p.refresh').kindLabel, 'Procedure');
  const pair = (a, b) => m.rels.some(r => r.src === a && r.dst === b);
  assert.ok(pair('data:p.stg', 'data:p.mart_a'));
  assert.ok(pair('data:p.mart_b', 'data:p.refresh'), 'the procedure is downstream of the model it calls');
  assert.equal(DataLevel.has({ nodes: [] }), false);
  assert.equal(DataLevel.nodeOf(data, 'data:p.stg').name, 'stg');
});

test('a data node is a node: data:<id> resolves with its own status and never becomes a box', () => {
  assert.equal(Landing.dataNode('p.stg'), 'data:p.stg');
  assert.equal(Landing.dataOf('data:p.stg'), 'data:p.stg');
  assert.equal(Landing.dataOf('data:'), null);
  const idx = Landing.buildIndex(Core.parse('workspace "W" {\n model {\n s = softwareSystem "S" {\n a = container "A"\n }\n }\n}'), {});
  const r = Landing.resolve(idx, 'data:p.stg');
  assert.equal(r.status, 'data');
});

test('blast radius follows data edges downstream: staging to marts, model to procedure', () => {
  const m = Core.parse('workspace "W" {\n model {\n s = softwareSystem "S" {\n a = container "A"\n }\n }\n}');
  assert.deepEqual([...Core.affectedSet(m, ['data:p.stg'], { data })].sort(), ['data:p.mart_a', 'data:p.mart_b', 'data:p.refresh']);
  assert.deepEqual([...Core.affectedSet(m, ['data:p.mart_b'], { data })].sort(), ['data:p.refresh']);
  assert.deepEqual([...Core.affectedSet(m, ['data:p.refresh'], { data })], [], 'nothing is downstream of a procedure');
  assert.deepEqual([...Core.affectedSet(m, ['data:p.other'], { data })], []);
  assert.deepEqual([...Core.affectedSet(m, ['data:p.stg'])], [], 'without data, nothing changes from before');
});

test('endpoint-to-procedure link: exact name, case-insensitive, CALL or schema-qualified; a bare word is not a call', () => {
  const files = [{ file: 'api/a.js', text: 'run("CALL OPS.Refresh(?)");\nrun("refresh");\nrun("SELECT * FROM refresh");' }];
  const r = link({ data, files, ownerOf: () => ({ container: 'Api' }) });
  assert.equal(r.links.length, 1);
  assert.equal(r.links[0].to, 'data:p.refresh');
  assert.equal(r.links[0].evidence.line, 1);
  assert.equal(link({ data, files: [{ file: 'a.cs', text: 'x("ops.refresh")' }], ownerOf: () => ({ container: 'Api' }) }).links.length, 1);
  assert.equal(link({ data, files: [{ file: 'a.cs', text: 'x("other.refresh")' }], ownerOf: () => ({ container: 'Api' }) }).links.length, 0, 'wrong schema');
  assert.equal(link({ data, files: [{ file: 'a.test.js', text: 'x("CALL ops.refresh()")' }], ownerOf: () => ({ container: 'Api' }) }).links.length, 0, 'tests do not link');
  assert.deepEqual(mentions('x("not a proc here")'), []);
});

test('two procedures that fit are unresolved, never a guess', () => {
  const two = { nodes: [n('data:a.log', 'procedure', 'log', 'ops'), n('data:b.log', 'procedure', 'log', 'ops')], edges: [] };
  const r = link({ data: two, files: [{ file: 'a.js', text: 'x("CALL log()")' }], ownerOf: () => ({ container: 'Api' }) });
  assert.equal(r.links.length, 0);
  assert.equal(r.unresolved.length, 1);
  assert.match(r.unresolved[0].why, /2 procedures/);
});

test('a data-only folder extracts: no .NET or JS project needed, the data section is written, the link pass adds links', async () => {
  const only = await extract(path.join(ROOT, 'fixtures', 'dbt-shop'));
  assert.ok(!only.error, only.error);
  assert.ok(only.facts.data.nodes.length > 0);
  assert.equal(only.facts.data.links, undefined);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-c7b-'));
  fs.cpSync(path.join(ROOT, 'fixtures', 'dbt-shop'), path.join(dir, 'dbt-shop'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'fixtures', 'dbt-shop-api'), path.join(dir, 'dbt-shop-api'), { recursive: true });
  const r = await extract(dir);
  assert.ok(!r.error, r.error);
  assert.equal(r.facts.data.links.length, 1);
  assert.equal(r.facts.data.links[0].from.container, 'shop-api');
  assert.match(r.facts.data.links[0].to, /^data:.*refresh_order_totals$/);
  const Ajv = require('ajv/dist/2020');
  const v = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'data-facts.schema.json'), 'utf8')));
  assert.ok(v(r.facts.data), JSON.stringify(v.errors));
});
