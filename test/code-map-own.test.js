// G2: get_code_map shows this codebase's own endpoints and data model, within its cap, headless and in the app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Headless = require('../headless/index.js');
const RefMap = require('../renderer/refmap.js');

const APP = path.resolve(__dirname, '..');
const ev = (file, line) => ({ file, line, text: 'x' });
const endpoint = i => ({ node: `Api.Widgets${i}`, method: i % 2 ? 'GET' : 'DELETE', route: `/api/widgets${i}/{}`, evidence: ev('Api/Widgets.cs', i + 1), handler: { node: `Api.WidgetsHandler${i}` } });
const dataNode = i => ({ id: `data:shop.t${i}`, kind: i % 2 ? 'table' : 'procedure', name: `t${i}`, schema: 'ops', description: 'long description that must not be repeated', columns: [{ name: 'id', type: 'int', description: '', constraints: [] }, { name: `c${i}`, type: 'text', description: '', constraints: [] }], evidence: ev(`db/t${i}.sql`, 3) });

function registry(facts) {
  const reg = fs.mkdtempSync(path.join(os.tmpdir(), 'own-map-'));
  fs.mkdirSync(path.join(reg, 'model')); fs.mkdirSync(path.join(reg, 'asbuilt'));
  fs.copyFileSync(path.join(APP, 'sample-registry/model/workspace.dsl'), path.join(reg, 'model/workspace.dsl'));
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ codebase: '/nowhere' }));
  fs.writeFileSync(path.join(reg, 'asbuilt/facts.json'), JSON.stringify({ repo: 'shop', extractedAt: 'now', elements: [], edges: [], unresolved: [], files: [], ...facts }));
  return reg;
}
const ask = facts => Headless.callTool(registry(facts), 'get_code_map');

test('get_code_map lists the codebase\'s endpoints and its data model, compactly', () => {
  const data = { sources: [], edges: [], nodes: [dataNode(1), dataNode(2)],
    links: [{ from: { container: 'Api', component: 'c1' }, to: 'data:shop.t2', evidence: ev('Api/Repo.cs', 9) }],
    unresolved: [{ file: 'db/bad.sql', line: 4, text: 'x', why: 'cannot read this' }] };
  const r = ask({ endpoints: [endpoint(1), endpoint(2)], data });
  assert.equal(r.isError, false);
  const m = JSON.parse(r.text);
  assert.deepEqual(m.endpoints[1], { node: 'Api.Widgets2', method: 'DELETE', route: '/api/widgets2/{}', at: 'Api/Widgets.cs:3', handler: 'Api.WidgetsHandler2' });
  assert.deepEqual(m.data.nodes[0], { kind: 'table', schema: 'ops', name: 't1', columns: ['id', 'c1'], at: 'db/t1.sql:3' });
  assert.deepEqual(m.data.links, [{ from: 'Api/c1', to: 'data:shop.t2', at: 'Api/Repo.cs:9' }]);
  assert.deepEqual(m.data.unresolved, ['cannot read this (db/bad.sql:4)']);
  assert.equal('leftOut' in m, false);
  for (const k of ['repo', 'elements', 'dependencies', 'drift', 'declaredIntent', 'codeAreas', 'unresolved']) assert.ok(k in m, k);
});

test('a codebase with no endpoints or data model says so', () => {
  const m = JSON.parse(ask({}).text);
  assert.deepEqual(m.endpoints, []);
  assert.match(m.data, /no data model/);
});

test('past the cap the extras are cut with a count and a pointer to facts.json, and nothing already returned is lost', () => {
  const endpoints = Array.from({ length: 400 }, (_, i) => endpoint(i));
  const data = { sources: [], edges: [], links: [], unresolved: [], nodes: Array.from({ length: 400 }, (_, i) => dataNode(i)) };
  const unresolved = Array.from({ length: 30 }, (_, i) => ({ where: 'Ui', what: `call ${i} has no provider`, file: 'ui/a.ts', line: i + 1 }));
  const r = ask({ endpoints, data, unresolved });
  const m = JSON.parse(r.text); // still whole JSON, not cut mid-way
  assert.ok(r.text.length <= 24000);
  assert.equal(m.unresolved.length, 30);
  assert.ok(m.endpoints.length > 0 && m.endpoints.length < 400);
  assert.ok(m.data.nodes.length > 0 && m.data.nodes.length < 400);
  const lost = 400 - m.endpoints.length, lostNodes = 400 - m.data.nodes.length;
  assert.ok(m.leftOut.includes(`${lost} endpoints`) && m.leftOut.includes(`${lostNodes} data nodes`), m.leftOut);
  assert.match(m.leftOut, /asbuilt\/facts\.json/);
  assert.match(m.leftOut, /section "endpoints" or "data" and match/);
  assert.equal(Object.keys(m)[0], 'leftOut', 'first, so the cap cannot cut it');
});

test('the app handler adds the same extras as the headless one, and both descriptions name them', () => {
  const src = fs.readFileSync(path.join(APP, 'renderer/agent.js'), 'utf8'), head = fs.readFileSync(path.join(APP, 'headless/index.js'), 'utf8');
  const call = /RefMap\.codebaseAnswer\([^\n]*\)/;
  assert.equal(call.exec(src)[0].replace(/A\.facts/, 'facts').replace(/, a\)/, ', args)'), call.exec(head)[0]);
  assert.ok(Headless.mcpTools().find(t => t.name === 'get_code_map').description.includes('leftOut'));
  assert.ok(src.includes('Anything that did not fit is counted in leftOut'));
});

const ask2 = (facts, args) => Headless.callTool(registry(facts), 'get_code_map', args);
const bigData = n => ({ sources: [], edges: [], links: [], unresolved: [], nodes: Array.from({ length: n }, (_, i) => dataNode(i)) });

test('a section with nothing to show leaves its room to the others', () => {
  const endpoints = Array.from({ length: 120 }, (_, i) => endpoint(i));
  const m = JSON.parse(ask({ endpoints }).text);
  assert.equal(m.endpoints.length, 120, 'no data, so all of the room goes to the endpoints');
  assert.equal('leftOut' in m, false);
});

test('when the base alone fills the cap, leftOut still comes first and says how to ask', () => {
  const unresolved = Array.from({ length: 600 }, (_, i) => ({ where: 'Ui', what: `call number ${i} has no provider anywhere in this repo`, file: 'ui/a.ts', line: i + 1 }));
  const r = ask({ endpoints: [endpoint(1), endpoint(2)], data: bigData(3), unresolved });
  assert.ok(r.text.startsWith('{"leftOut":"2 endpoints, 3 data nodes'), r.text.slice(0, 160));
  assert.match(r.text.slice(0, 600), /section \\"endpoints\\" or \\"data\\"/);
});

test('section and match read one section, filtered, whole and under the cap', () => {
  const endpoints = Array.from({ length: 600 }, (_, i) => endpoint(i));
  const facts = { endpoints, data: bigData(600) };
  const e = JSON.parse(ask2(facts, { section: 'endpoints', match: 'WIDGETS59' }).text);
  assert.deepEqual(e.endpoints.map(x => x.route), ['/api/widgets59/{}', '/api/widgets590/{}', '/api/widgets591/{}', '/api/widgets592/{}', '/api/widgets593/{}', '/api/widgets594/{}', '/api/widgets595/{}', '/api/widgets596/{}', '/api/widgets597/{}', '/api/widgets598/{}', '/api/widgets599/{}']);
  assert.equal('data' in e, false); assert.equal('elements' in e, false); assert.equal(e.matched, 11);
  const d = JSON.parse(ask2(facts, { section: 'data', match: 'c59' }).text);
  assert.deepEqual(d.data.nodes.map(x => x.name), ['t59', 't590', 't591', 't592', 't593', 't594', 't595', 't596', 't597', 't598', 't599']);
  assert.equal('endpoints' in d, false);
  const all = ask2(facts, { section: 'endpoints' });
  assert.ok(all.text.length <= 24000);
  const m = JSON.parse(all.text);
  assert.ok(m.endpoints.length < 600 && m.leftOut.includes(`${600 - m.endpoints.length} endpoints`) && /match/.test(m.leftOut));
  const none = JSON.parse(ask2(facts, { match: 'zzz' }).text);
  assert.deepEqual([none.endpoints, none.data.nodes, none.matched], [[], [], 0]);
});

test('the tool takes section and match in the app and headless, with the same description', () => {
  const src = fs.readFileSync(path.join(APP, 'renderer/agent.js'), 'utf8');
  const t = Headless.mcpTools().find(x => x.name === 'get_code_map');
  assert.deepEqual(Object.keys(t.inputSchema.properties), ['reference', 'section', 'match']);
  assert.ok(src.includes("section: { type: 'string'") && src.includes("match: { type: 'string'"));
});
