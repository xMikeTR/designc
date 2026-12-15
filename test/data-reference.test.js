// Data source references: kind `data` in designc.json references, read for its data model only (never app code), shown read-only on the
// Data tab, answered to agents by get_code_map {reference}, and carried in the handover. Invented names only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Dispatch = require('../renderer/dispatch.js');
const RefMap = require('../renderer/refmap.js');
const DataLevel = require('../renderer/datalevel.js');
const Setup = require('../renderer/setup.js');
const Flow = require('../renderer/flow.js');
const Core = require('../renderer/core.js');
const Headless = require('../headless/index.js');
const { extractData, extract } = require('../extract');

const APP = path.resolve(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dataref-'));
const put = (root, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); } return root; };

// ---- Dispatch
test('references: kind legacy and data both accepted; legacy() counts only legacy', () => {
  const r = Dispatch.references({ old: { kind: 'legacy', path: '../old' }, wh: { kind: 'data', path: '../wh' } });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.refs.map(x => [x.key, x.kind]), [['old', 'legacy'], ['wh', 'data']]);
  assert.equal(Dispatch.legacy(r.refs).path, '../old');
  assert.equal(Dispatch.legacy(Dispatch.references({ wh: { kind: 'data', path: '../wh' } }).refs), null);
  assert.equal(Dispatch.references({ x: { kind: 'other', path: 'p' } }).error, 'designc.json references.x.kind must be legacy or data.');
});

test('references: an existing legacy entry keeps the exact shape it had (no data key)', () => {
  const r = Dispatch.references({ old: { kind: 'legacy', path: '../old', label: 'Old' } });
  assert.deepEqual(r.refs[0], { key: 'old', kind: 'legacy', label: 'Old', path: '../old' });
});

test('references: a data source reader and folders are validated; the default is automatic', () => {
  assert.equal(Dispatch.references({ wh: { kind: 'data', path: 'p' } }).refs[0].data, undefined, 'no setting means automatic, whole folder');
  assert.deepEqual(Dispatch.references({ wh: { kind: 'data', path: 'p', data: {} } }).refs[0].data, { adapter: 'auto', roots: [] });
  assert.deepEqual(Dispatch.references({ wh: { kind: 'data', path: 'p', data: { adapter: 'sql-ddl', roots: ['db'] } } }).refs[0].data, { adapter: 'sql-ddl', roots: ['db'] });
  assert.ok(Dispatch.references({ wh: { kind: 'data', path: 'p', data: { adapter: 'nope' } } }).error);
  assert.ok(Dispatch.references({ wh: { kind: 'data', path: 'p', data: { roots: 'models' } } }).error);
});

// ---- Set up
test('setup merge: rows keep their kind; a data row writes its reader and folders; legacy rows drop data; auto leaves no data key', () => {
  const cur = { references: { old: { kind: 'legacy', path: '../old', label: 'Old' } } };
  const out = Setup.merge(cur, { references: [{ key: 'old', path: '../old', kind: 'legacy' }, { key: 'wh', path: '../wh', kind: 'data', adapter: 'dbt-files', roots: 'analytics/dbt, db' }, { key: 'plain', path: '../p', kind: 'data', adapter: 'auto', roots: '' }] });
  assert.deepEqual(out.references.old, { kind: 'legacy', path: '../old', label: 'Old' });
  assert.deepEqual(out.references.wh, { kind: 'data', path: '../wh', data: { adapter: 'dbt-files', roots: ['analytics/dbt', 'db'] } });
  assert.deepEqual(out.references.plain, { kind: 'data', path: '../p' });
  const back = Setup.merge(out, { references: [{ key: 'wh', path: '../wh', kind: 'legacy' }] });
  assert.deepEqual(back.references.wh, { kind: 'legacy', path: '../wh' });
});

test('setup validate: a folder inside the source only, and a name for every row', () => {
  assert.deepEqual(Setup.validate({ references: [{ key: 'wh', path: '../wh', kind: 'data', adapter: 'auto', roots: 'models' }] }), []);
  const bad = Setup.validate({ references: [{ key: 'wh', path: '../wh', kind: 'data', adapter: 'auto', roots: '../other' }] });
  assert.equal(bad.length, 1);
  assert.equal(bad[0].field, 'references.0.roots');
});

// ---- RefMap
const FACTS = {
  repo: 'wh', extractedAt: '2026-12-01T00:00:00.000Z',
  data: {
    nodes: [
      { id: 'orders', kind: 'table', schema: 'sales', name: 'orders', columns: [{ name: 'id' }, { name: 'total' }], evidence: { file: 'db/orders.sql', line: 3 } },
      { id: 'v_orders', kind: 'view', schema: 'sales', name: 'v_orders', columns: [], evidence: { file: 'db/v.sql', line: 1 } },
    ],
    edges: [{ from: 'v_orders', to: 'orders', kind: 'reads', evidence: { file: 'db/v.sql', line: 1 } }],
    unresolved: [{ why: 'dynamic sql', file: 'db/x.sql', line: 9 }],
  },
};
const refsMixed = Dispatch.references({ old: { kind: 'legacy', path: '../old' }, wh: { kind: 'data', path: '../wh' } });

test('refmap: a data map is stamped kind data and fits only a data reference', () => {
  const d = RefMap.document('wh', FACTS, 'data');
  assert.equal(d.kind, 'data');
  assert.ok(RefMap.fits(d, 'data') && !RefMap.fits(d, 'legacy'));
  const l = RefMap.document('old', { repo: 'old', elements: [] });
  assert.ok(RefMap.fits(l, 'legacy') && !RefMap.fits(l, 'data'));
  assert.equal(JSON.stringify(l).includes('"kind"'), false, 'a legacy map file is the same bytes as before');
});

test('refmap: the legacy summary is byte-identical and never carries data', () => {
  const doc = RefMap.document('old', { repo: 'old', extractedAt: 'T', elements: [{ name: 'A', kind: 'container', tech: 'x' }], data: FACTS.data });
  const s = JSON.stringify(RefMap.summary(doc));
  assert.equal(s, JSON.stringify(RefMap.summary(doc, 'legacy')));
  assert.equal(s.includes('orders'), false);
  assert.equal(Object.keys(RefMap.summary(doc)).includes('data'), false);
});

test('refmap: the data summary is compact and says it is read-only', () => {
  const s = RefMap.summary(RefMap.document('wh', FACTS, 'data'), 'data');
  assert.equal(s.kind, 'data');
  assert.equal(s.readOnly, true);
  assert.match(s.note, /another team/);
  assert.deepEqual(s.data.nodes[0], { kind: 'table', schema: 'sales', name: 'orders', columns: ['id', 'total'], at: 'db/orders.sql:3' });
  assert.deepEqual(s.data.unresolved, ['dynamic sql (db/x.sql:9)']);
});

test('refmap answer: match and section filter; a big map reports what was left out', () => {
  const text = JSON.stringify(RefMap.document('wh', FACTS, 'data'));
  const a = JSON.parse(RefMap.answer({ refs: refsMixed, key: 'wh', text, args: { match: 'total' } }).text);
  assert.equal(a.data.nodes.length, 1);
  assert.equal(a.matched, 2 - 1 + 0);
  assert.deepEqual(JSON.parse(RefMap.answer({ refs: refsMixed, key: 'wh', text, args: { section: 'endpoints' } }).text).endpoints, []);
  const many = { ...FACTS, data: { nodes: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, kind: 'table', schema: 's', name: `table_${i}`, columns: [{ name: 'a' }], evidence: { file: 'f.sql', line: i + 1 } })), edges: [], unresolved: [] } };
  const big = RefMap.answer({ refs: refsMixed, key: 'wh', text: JSON.stringify(RefMap.document('wh', many, 'data')), cap: 4000 }).text;
  assert.ok(big.length <= 4000 + 400);
  const j = JSON.parse(big);
  assert.match(j.leftOut, /data nodes left out/);
  assert.equal(Object.keys(j)[0], 'leftOut');
});

test('refmap answer: a map extracted as another kind asks for a new extract', () => {
  const text = JSON.stringify(RefMap.document('wh', FACTS, 'data'));
  const r = RefMap.answer({ refs: Dispatch.references({ wh: { kind: 'legacy', path: 'p' } }), key: 'wh', text });
  assert.match(r.msg, /extract wh again/);
});

test('refmap dataSources: names the data sources only, and nothing without one', () => {
  assert.match(RefMap.dataSources(refsMixed).dataSources, /^wh: /);
  assert.deepEqual(RefMap.dataSources(Dispatch.references({ old: { kind: 'legacy', path: 'p' } })), {});
  assert.deepEqual(RefMap.dataSources(null), {});
});

// ---- Data tab view
test('DataLevel.withReferences: namespaced, read-only, legacy never contributes, nothing mutated', () => {
  const code = { nodes: [{ id: 'orders', kind: 'table', name: 'orders', schema: 'dbo', columns: [], evidence: { file: 'a.sql', line: 1 } }], edges: [], links: [{ from: 'x', to: 'orders' }], unresolved: [] };
  const frozen = JSON.stringify(code);
  const out = DataLevel.withReferences(code, [{ key: 'wh', kind: 'data', data: FACTS.data }, { key: 'old', kind: 'legacy', data: FACTS.data }]);
  assert.equal(JSON.stringify(code), frozen);
  assert.equal(JSON.stringify(FACTS).includes('ref:'), false);
  assert.deepEqual(out.nodes.map(n => n.id), ['orders', 'ref:wh:orders', 'ref:wh:v_orders']);
  assert.ok(out.nodes.slice(1).every(n => n.ref === 'wh' && n.readOnly && n.evidence.ref === 'wh'));
  assert.equal(out.nodes[0].ref, undefined);
  assert.deepEqual(out.edges[0].from, 'ref:wh:v_orders');
  assert.equal(out.links, code.links);
  const m = DataLevel.model(out);
  assert.ok([...m.elements.values()].some(e => /wh \(read-only\)/.test(e.name || '')), 'group label names the reference');
});

test('DataLevel.withReferences: no source leaves the code data as it was; a source alone still gives a view', () => {
  const code = { nodes: [{ id: 'a', kind: 'table', name: 'a', columns: [], evidence: null }], edges: [], links: [], unresolved: [] };
  assert.equal(DataLevel.withReferences(code, []), code);
  assert.equal(DataLevel.withReferences(code, [{ key: 'old', kind: 'legacy', data: FACTS.data }]), code);
  assert.equal(DataLevel.withReferences(null, []), null);
  assert.equal(DataLevel.withReferences(null, [{ key: 'wh', kind: 'data', data: FACTS.data }]).nodes.length, 2);
});

// ---- Extract: only the data scanner
const DBT_FILES = {
  'dbt_project.yml': 'name: shop\nversion: "1.0"\nprofile: p\nmodel-paths: ["models"]\n',
  'models/stg_orders.sql': 'select 1 as id',
  'models/schema.yml': 'version: 2\nmodels:\n  - name: stg_orders\n    columns:\n      - name: id\n',
};

test('extractData: a mixed repo (app code and data code) succeeds and reads only the data model', async () => {
  const repo = put(tmp(), { ...DBT_FILES, 'App/App.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', 'App/Program.cs': 'class P { static void Main() {} }', 'web/package.json': '{"name":"web"}' });
  try {
    const r = await extractData(repo, { adapter: 'auto', roots: [] });
    assert.equal(r.error, undefined);
    assert.deepEqual(r.facts.data.nodes.map(n => n.name), ['stg_orders']);
    assert.equal(r.facts.elements, undefined, 'no app code is read');
    assert.equal(r.facts.dependencies, undefined);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('extractData: a folder of loose .sql files only succeeds', async () => {
  const repo = put(tmp(), { 'ddl/a.sql': 'CREATE TABLE ops.gadget (id INT);\n' });
  try {
    const r = await extractData(repo, { adapter: 'sql-ddl', roots: [] });
    assert.equal(r.error, undefined);
    assert.equal(r.facts.data.nodes[0].name, 'gadget');
    const auto = await extractData(repo, {});
    assert.equal(auto.error, undefined, 'auto falls back to loose SQL');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('extractData: data.roots limits the folders read', async () => {
  const repo = put(tmp(), { 'wanted/a.sql': 'CREATE TABLE s.wanted (id INT);', 'other/b.sql': 'CREATE TABLE s.unwanted (id INT);' });
  try {
    const all = await extractData(repo, { adapter: 'sql-ddl', roots: [] });
    assert.deepEqual(all.facts.data.nodes.map(n => n.name).sort(), ['unwanted', 'wanted']);
    const some = await extractData(repo, { adapter: 'sql-ddl', roots: ['wanted'] });
    assert.deepEqual(some.facts.data.nodes.map(n => n.name), ['wanted']);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('extractData: a dbt models folder chosen by mistake names the folder to choose', async () => {
  const parent = put(tmp(), { ...DBT_FILES });
  try {
    const r = await extractData(path.join(parent, 'models'), {});
    assert.ok(r.error);
    assert.match(r.error, /dbt_project\.yml/);
    assert.match(r.error, /Choose .* as this data source's folder/);
    assert.ok(!r.facts);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('extractData: no data model says what it looks for', async () => {
  const repo = put(tmp(), { 'README.md': 'hello', 'src/a.cs': 'class A {}' });
  try {
    const r = await extractData(repo, {});
    assert.match(r.error, /dbt_project\.yml/);
    assert.match(r.error, /CREATE TABLE, VIEW or PROCEDURE/);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('legacy extraction is unchanged: the same repo still needs a .NET or JS project', async () => {
  const repo = put(tmp(), { 'README.md': 'x' });
  try { const r = await extract(repo, {}); assert.match(r.error, /No \.NET projects/); } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// ---- Headless get_code_map
test('headless get_code_map: a data reference answers its tables; without a reference it names the data sources, once there is one', () => {
  const reg = tmp();
  try {
    fs.mkdirSync(path.join(reg, 'model'), { recursive: true });
    fs.copyFileSync(path.join(APP, 'sample-registry/model/workspace.dsl'), path.join(reg, 'model/workspace.dsl'));
    fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ references: { old: { kind: 'legacy', path: '../old' }, wh: { kind: 'data', path: '../wh' } } }));
    put(reg, { 'asbuilt/facts-wh.json': JSON.stringify(RefMap.document('wh', FACTS, 'data')) });
    const a = JSON.parse(Headless.callTool(reg, 'get_code_map', { reference: 'wh', match: 'v_ord' }).text);
    assert.equal(a.kind, 'data');
    assert.deepEqual(a.data.nodes.map(n => n.name), ['v_orders']);
    assert.match(Headless.callTool(reg, 'get_code_map').text, /Data sources: wh: /);
    fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ references: { old: { kind: 'legacy', path: '../old' } } }));
    assert.doesNotMatch(Headless.callTool(reg, 'get_code_map').text, /Data sources/);
  } finally { fs.rmSync(reg, { recursive: true, force: true }); }
});

// ---- Handover
const hin = o => ({ date: '2026-12-14', now: '2026-12-14T09:00:00.000Z', by: 'mike', model: { path: 'model/workspace.dsl', text: 'workspace {}' }, requirements: [{ path: 'requirements/D-1.yaml', text: 'id: D-1\nversion: 1\n' }], decisions: [], behaviour: [], vocabulary: [], ...o });

test('handover: a data reference carries key, kind and its map; it changes the id like any reference, and none leaves ids as they were', () => {
  const none = Core.handoverPlan(hin({}));
  const empty = Core.handoverPlan(hin({ references: [], referenceMaps: {} }));
  assert.equal(none.id, empty.id);
  const map = RefMap.summary(RefMap.document('wh', FACTS, 'data'), 'data');
  const withData = Core.handoverPlan(hin({ references: [{ key: 'wh', kind: 'data' }], referenceMaps: { wh: map } }));
  assert.notEqual(withData.id, none.id);
  const doc = require('js-yaml').load(withData.files.find(f => f.path.endsWith('/handover.yaml')).text);
  assert.deepEqual(doc.references, [{ key: 'wh', kind: 'data', map: 'references/wh.map.json' }]);
  const frozen = JSON.parse(withData.files.find(f => f.path.endsWith('references/wh.map.json')).text);
  assert.equal(frozen.kind, 'data');
  assert.equal(frozen.data.nodes[0].name, 'orders');
  const build = withData.files.find(f => f.path.endsWith('/BUILD.md')).text;
  assert.match(build, /`wh` is a data source owned by another team/);
  const legacy = Core.handoverPlan(hin({ references: [{ key: 'old', kind: 'legacy' }] }));
  assert.doesNotMatch(legacy.files.find(f => f.path.endsWith('/BUILD.md')).text, /data source/);
});

// ---- Compose notice: one decision shared with the screen step
test('Flow.packStep: set up when no pack registry is listed, pin when one is', () => {
  assert.deepEqual(Flow.packStep({ registry: false }), { action: 'uipack', label: 'Set up a UI pack' });
  assert.deepEqual(Flow.packStep({ registry: true }), { action: 'pinui', label: 'Pin the UI pack' });
});

test('extractData: a folder outside the source in roots is ignored, never read', async () => {
  const outer = put(tmp(), { 'secret/s.sql': 'CREATE TABLE s.secret (id INT);', 'src/a.sql': 'CREATE TABLE s.ok (id INT);' });
  try {
    const r = await extractData(path.join(outer, 'src'), { adapter: 'sql-ddl', roots: ['../secret'] });
    assert.ok(!(r.facts && r.facts.data.nodes.some(n => n.name === 'secret')));
  } finally { fs.rmSync(outer, { recursive: true, force: true }); }
});
