// S1: per element built / planned / drift, from the model against the code map. Pure; nothing here reads a file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');

const dsl = (extra = '', apiProps = '') => `workspace "W" {\n  model {\n    s = softwareSystem "S" {\n      web = container "Web" "" "React"\n      api = container "Api" "" ".NET" {\n${apiProps}        orders = component "Orders"\n      }\n${extra}    }\n    web -> api "Calls"\n  }\n}\n`;
const mk = t => Core.parse(t);
// The code has Web, Api (with Orders) and a Legacy box; Web -> Api is there.
const BUILT = `workspace "B" {\n  model {\n    s = softwareSystem "S" {\n      web = container "Web"\n      api = container "Api" {\n        orders = component "Orders"\n        extra = component "Extra"\n      }\n      legacy = container "Legacy"\n    }\n    web -> api "Calls"\n  }\n}\n`;
const map = (built = BUILT, files = null) => ({ built: mk(built), facts: files ? { files } : null });
const item = (id, elements, o = {}) => ({ id, elements, requirement: 'R1', ...o });

test('no code map gives no statuses', () => {
  const g = Core.gapStatus({ model: mk(dsl()), codeMap: null });
  assert.equal(g.hasMap, false); assert.deepEqual(g.elements, {});
});

test('an element the code map matches is built', () => {
  const g = Core.gapStatus({ model: mk(dsl()), codeMap: map() });
  assert.equal(g.elements.web.status, 'built');
  assert.equal(g.elements.api.status, 'built');
  assert.deepEqual(g.elements.web.reasons, []);
});

test('a designed element with no code is drift, and planned once an open item names it', () => {
  const model = mk(dsl('      loyalty = container "Loyalty"\n'));
  const g0 = Core.gapStatus({ model, codeMap: map() });
  assert.equal(g0.elements.loyalty.status, 'drift');
  assert.equal(g0.elements.loyalty.reasons[0].kind, 'missing');
  const g1 = Core.gapStatus({ model, codeMap: map(), workItems: [item('W1', ['Loyalty'])], states: { W1: 'backlog' } });
  assert.equal(g1.elements.loyalty.status, 'planned');
  assert.equal(g1.elements.loyalty.owner, 'W1');
  assert.deepEqual(g1.counts, { built: 3, planned: 1, drift: 0 });
});

test('a done item, and a target item, own nothing', () => {
  const model = mk(dsl('      loyalty = container "Loyalty"\n'));
  const done = Core.gapStatus({ model, codeMap: map(), workItems: [item('W1', ['Loyalty'])], states: { W1: 'done' } });
  assert.equal(done.elements.loyalty.status, 'drift');
  const doc = Core.gapStatus({ model, codeMap: map(), workItems: [{ id: 'W2', elements: ['Loyalty'], target: { document: 'x' } }], states: {} });
  assert.equal(doc.elements.loyalty.status, 'drift');
});

test('L7: an item that names the container owns its components', () => {
  const model = mk(dsl('', '').replace('orders = component "Orders"', 'orders = component "Orders"\n        billing = component "Billing"'));
  const g0 = Core.gapStatus({ model, codeMap: map() });
  assert.equal(g0.elements.billing.status, 'drift');
  assert.equal(g0.elements.billing.reasons[0].kind, 'missing');
  const g1 = Core.gapStatus({ model, codeMap: map(), workItems: [item('W1', ['S/Api'])] });
  assert.equal(g1.elements.billing.status, 'planned');
  assert.equal(g1.elements.billing.owner, 'W1');
});

test('a relationship the model has and the code lacks is a gap on its source, owned through either end', () => {
  const model = mk(dsl('      db = container "Db"\n').replace('web -> api "Calls"', 'web -> api "Calls"\n    api -> db "Saves"'));
  const built = BUILT.replace('legacy = container "Legacy"', 'db = container "Db"');
  const g0 = Core.gapStatus({ model, codeMap: map(built) });
  assert.equal(g0.elements.api.status, 'drift');
  assert.ok(g0.elements.api.reasons.some(r => r.kind === 'unrealised' && /Api -> Db/.test(r.text)));
  const g1 = Core.gapStatus({ model, codeMap: map(built), workItems: [item('W1', ['Db'])] });
  assert.equal(g1.elements.api.status, 'planned');
});

test('a relationship the code has and the model lacks is a gap on the source', () => {
  const built = BUILT.replace('web -> api "Calls"', 'web -> api "Calls"\n    api -> web "Pushes"');
  const g = Core.gapStatus({ model: mk(dsl()), codeMap: map(built) });
  assert.equal(g.elements.api.status, 'drift');
  assert.ok(g.elements.api.reasons.some(r => r.kind === 'undeclared'));
});

test('a code area that matches no file differs; with files it matches, the element is built', () => {
  const model = mk(dsl('', '        properties {\n          "d.code" "src/api/**"\n        }\n'));
  const none = Core.gapStatus({ model, codeMap: map(BUILT, ['src/web/a.js']) });
  assert.equal(none.elements.api.status, 'drift');
  assert.ok(none.elements.api.reasons.some(r => r.kind === 'empty-area'));
  const some = Core.gapStatus({ model, codeMap: map(BUILT, ['src/api/a.js']) });
  assert.equal(some.elements.api.status, 'built');
});

test('code-map boxes: a matched box mirrors its element; a box only in the code is drift, planned when an item names it', () => {
  const g = Core.gapStatus({ model: mk(dsl()), codeMap: map() });
  assert.equal(g.nodes.web.status, 'built');
  assert.equal(g.nodes.legacy.status, 'drift');
  assert.equal(g.nodes.legacy.reasons[0].kind, 'code-only');
  assert.ok(g.drift.some(d => d.nodeId === 'legacy' && d.id === null));
  const p = Core.gapStatus({ model: mk(dsl()), codeMap: map(), workItems: [item('W1', ['Legacy'])] });
  assert.equal(p.nodes.legacy.status, 'planned');
});

test('persons and elements the comparison does not judge get no status', () => {
  const m = mk(dsl().replace('web = container', 'u = person "User"\n      web = container'));
  const g = Core.gapStatus({ model: m, codeMap: map() });
  assert.equal(g.elements.u, undefined);
  assert.equal(g.elements.s, undefined);
});
