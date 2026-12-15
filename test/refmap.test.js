// Code maps of read-only references (renderer/refmap.js), and get_code_map {reference} served headless.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const RefMap = require('../renderer/refmap.js');
const Dispatch = require('../renderer/dispatch.js');
const Headless = require('../headless/index.js');
const { extract } = require('../extract');

const APP = path.resolve(__dirname, '..');
const refs = Dispatch.references({ legacy: { kind: 'legacy', path: '../legacy-app' } });

test('pathOf: plain keys only', () => {
  assert.equal(RefMap.pathOf('legacy'), 'asbuilt/facts-legacy.json');
  for (const bad of ['../x', 'a/b', '', null, 3]) assert.equal(RefMap.pathOf(bad), null);
});

test('document: stamps the reference, drops the file list, keeps the rest', () => {
  const d = RefMap.document('legacy', { repo: 'L', extractedAt: 't', elements: [], edges: [], files: ['a.cs'], code: { types: [] } });
  assert.equal(d.schema, RefMap.SCHEMA); assert.equal(d.reference, 'legacy'); assert.equal(d.readOnly, true);
  assert.ok(!('files' in d)); assert.deepEqual(d.code, { types: [] });
});

test('answer: every refusal is a plain sentence, never a throw', () => {
  assert.match(RefMap.answer({ refs: null, key: 'legacy', text: null }).msg, /no references/);
  assert.match(RefMap.answer({ refs, key: 'other', text: null }).msg, /not a reference.*References: legacy/);
  assert.match(RefMap.answer({ refs, key: 'legacy', text: null }).msg, /not been extracted yet/);
  assert.match(RefMap.answer({ refs, key: 'legacy', text: '{' }).msg, /does not parse/);
  assert.match(RefMap.answer({ refs, key: 'legacy', text: JSON.stringify({ schema: RefMap.SCHEMA, reference: 'wpf' }) }).msg, /not a reference map of legacy/);
});

test('summary: structure and endpoints, no drift or code areas', () => {
  const doc = RefMap.document('legacy', {
    repo: 'L', extractedAt: 't',
    elements: [{ name: 'Api', kind: 'container', tech: '.NET', key: 'api' }],
    edges: [{ from: 'Api', to: 'Db', kind: 'sync', label: 'reads', evidence: [{ file: 'a.cs', line: 3 }, { file: 'b.cs', line: 4 }, { file: 'c.cs', line: 5 }] }],
    endpoints: [{ node: 'Api/GET /orders', method: 'GET', route: '/orders', evidence: { file: 'o.cs', line: 9 }, handler: { node: 'Api/OrdersController' } }],
    unresolved: [{ where: 'Api', what: 'x', file: 'a.cs', line: 1 }],
  });
  const m = JSON.parse(RefMap.answer({ refs, key: 'legacy', text: JSON.stringify(doc) }).text);
  assert.equal(m.reference, 'legacy'); assert.equal(m.readOnly, true);
  assert.deepEqual(m.elements, [{ name: 'Api', kind: 'container', tech: '.NET' }]);
  assert.deepEqual(m.dependencies[0].evidence, ['a.cs:3', 'b.cs:4']);
  assert.deepEqual(m.endpoints, [{ node: 'Api/GET /orders', method: 'GET', route: '/orders', at: 'o.cs:9', handler: 'Api/OrdersController' }]);
  for (const k of ['drift', 'codeAreas', 'declaredIntent']) assert.ok(!(k in m), k);
});

test('rows: one per reference with its extracted state', () => {
  assert.deepEqual(RefMap.rows(refs, new Set(['legacy'])), [{ key: 'legacy', label: 'legacy', kind: 'legacy', extracted: true }]);
  assert.deepEqual(RefMap.rows(null), []);
});

test('headless get_code_map {reference}: the extracted legacy map, and the codebase map unchanged without it', async () => {
  const reg = fs.mkdtempSync(path.join(os.tmpdir(), 'refmap-'));
  fs.mkdirSync(path.join(reg, 'model'));
  fs.copyFileSync(path.join(APP, 'sample-registry/model/workspace.dsl'), path.join(reg, 'model/workspace.dsl'));
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ references: { legacy: { kind: 'legacy', path: path.join(APP, 'sample-codebase') } } }));
  assert.match(Headless.callTool(reg, 'get_code_map', { reference: 'legacy' }).text, /not been extracted yet/);
  const r = await extract(path.join(APP, 'sample-codebase'), {});
  fs.mkdirSync(path.join(reg, 'asbuilt'));
  fs.writeFileSync(path.join(reg, RefMap.pathOf('legacy')), JSON.stringify(RefMap.document('legacy', r.facts)));
  const out = Headless.callTool(reg, 'get_code_map', { reference: 'legacy' });
  assert.equal(out.isError, false);
  const m = JSON.parse(out.text);
  assert.deepEqual(m.elements.map(e => e.name), r.facts.elements.map(e => e.name));
  assert.equal(m.dependencies.length, r.facts.edges.length);
  // The codebase's own map is untouched by a reference map on disk.
  assert.equal(Headless.callTool(reg, 'get_code_map').text, 'No codebase is configured.');
});

test('the renderer loads refmap.js before the views that use it', () => {
  const html = fs.readFileSync(path.join(APP, 'renderer/index.html'), 'utf8');
  const at = n => html.indexOf(`<script src="${n}"></script>`);
  assert.ok(at('refmap.js') > at('dispatch.js') && at('dispatch.js') >= 0);
  assert.ok(at('refmap.js') < at('app.js'));
});
