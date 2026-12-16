// Gate producer check (R4b): a rel's d.message must be an event its source publishes (d.owns aggregate in the same pack) or a P model announces.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const yamlLoad = require('js-yaml').load;

const PACK = { key: 'orders', path: 'domain/orders.yaml', load: yamlLoad, text: `id: orders
aggregates:
  Order: {id: OrderId, publishes: [OrderPlaced]}
  Cart: {id: CartId}
events:
  OrderPlaced: {orderId: string}
` };
const dsl = (ownerProps, rel = '"d.interaction" "async" "d.message" "OrderPlaced"') => `workspace { model { s = softwareSystem "S" {
  shop = container "Shop" { properties { ${ownerProps} }
    cmp = component "Checkout" }
  mail = container "Mail"
}
  shop -> mail "sends" { properties { ${rel} } }
} }`;
const gate = (text, extra = {}) => Core.gate({ model: Core.parse(text), diags: [], decisions: [], requirements: [], ledger: [], domains: { listed: ['orders'], packs: [PACK], behaviour: [] }, ...extra });
const prod = g => g.clauses.filter(c => c.kind === 'domain' && /names d\.message/.test(c.text));

test('the source owns the aggregate that publishes the event: no clause', () => {
  assert.deepEqual(prod(gate(dsl('"d.owns" "Order"'))), []);
});
test('the source owns an aggregate that does not publish it: clause names the rel and event', () => {
  const cs = prod(gate(dsl('"d.owns" "Cart"')));
  assert.equal(cs.length, 1);
  assert.match(cs[0].text, /Shop → Mail names d\.message orders\/OrderPlaced, but Shop owns no aggregate that publishes it/);
  assert.deepEqual(cs[0].about, ['Shop', 'Mail']);
  assert.ok(cs[0].rel);
});
test('owned by a descendant component of the source: ok', () => {
  const t = dsl('"d.risk" "low"').replace('cmp = component "Checkout"', 'cmp = component "Checkout" { properties { "d.owns" "Order" } }');
  assert.deepEqual(prod(gate(t)), []);
});
test('owned by an ancestor of the source: ok', () => {
  const t = `workspace { model { s = softwareSystem "S" { properties { "d.owns" "Order" }
    shop = container "Shop"
    mail = container "Mail" }
    shop -> mail "x" { properties { "d.interaction" "async" "d.message" "OrderPlaced" } } } }`;
  assert.deepEqual(prod(gate(t)), []);
});
test('not owned, but a P model announces eOrderPlaced: ok', () => {
  const g = gate(dsl('"d.risk" "low"'), { domains: { listed: ['orders'], packs: [PACK], behaviour: [{ path: 'behaviour/a.p', text: 'machine M { state S { entry { announce eOrderPlaced; } } }' }] } });
  assert.deepEqual(prod(g), []);
  assert.equal(prod(gate(dsl('"d.risk" "low"'))).length, 1);
});
test('a d.message that does not resolve: no producer clause (DC011 and coverage own it)', () => {
  assert.deepEqual(prod(gate(dsl('"d.risk" "low"', '"d.interaction" "async" "d.message" "Nope"'))), []);
});
test('no domains: none', () => {
  assert.deepEqual(prod(gate(dsl('"d.risk" "low"'), { domains: null })), []);
});
test('scopedGate keeps the clause by about, drops it otherwise', () => {
  const text = dsl('"d.owns" "Cart"');
  const g = gate(text), model = Core.parse(text);
  const n = els => Core.scopedGate(g, { model, elements: els, requirement: null, decisions: [] }).clauses.filter(c => /names d\.message/.test(c.text)).length;
  assert.equal(n(['Mail']), 1);
  assert.equal(n(['Elsewhere']), 0);
});

test('scopedGate: clauses that concern no item go to projectWide, parse stays in clauses', () => {
  const model = Core.parse(dsl('"d.owns" "Cart"'));
  const g = {
    clauses: [
      { kind: 'tokens', text: 'design-tokens/tokens.json: bad' },
      { kind: 'eval', text: 'eval with no about' },
      { kind: 'parse', text: 'parse error' },
      { kind: 'finding', text: 'on Mail', about: ['Mail'] },
    ],
  };
  const s = Core.scopedGate(g, { model, elements: ['Mail'], requirement: null, decisions: [] });
  assert.deepEqual(s.clauses.map(c => c.kind).sort(), ['finding', 'parse']);
  assert.deepEqual(s.projectWide.map(c => c.kind).sort(), ['eval', 'tokens']);
  const other = Core.scopedGate(g, { model, elements: ['Elsewhere'], requirement: null, decisions: [] });
  assert.deepEqual(other.clauses.map(c => c.kind), ['parse']);
  const clean = Core.scopedGate({ clauses: [g.clauses[0], g.clauses[1]] }, { model, elements: ['Mail'], requirement: null, decisions: [] });
  assert.equal(clean.ready, true);
  assert.equal(clean.projectWide.length, 2);
});

test('gateByRequirement: one group per requirement, the rest apart, every clause once', () => {
  const model = Core.parse(dsl('"d.owns" "Cart"'));
  const mk = (c, i) => ({ c, i });
  const items = [
    { kind: 'finding', text: 'on Mail', about: ['Mail'] },
    { kind: 'acceptance', text: 'R-2 has none', requirement: 'R-2' },
    { kind: 'tokens', text: 'tokens' },
    { kind: 'requirement', text: 'R-1 untraced', requirement: 'R-1' },
    { kind: 'finding', text: 'on nothing', about: ['Elsewhere'] },
    { kind: 'parse', text: 'parse' },
  ].map(mk);
  const requirements = [{ id: 'R-1', title: 'Send mail', elements: ['Mail'] }, { id: 'R-2', elements: [] }];
  const by = Core.gateByRequirement(items, { model, requirements });
  assert.deepEqual(by.groups.map(g => [g.requirement, g.title, g.items.map(x => x.i)]), [['R-1', 'Send mail', [0, 3]], ['R-2', '', [1]]]);
  assert.deepEqual(by.rest.map(x => x.i), [2, 4, 5]);
  assert.equal(by.groups.reduce((n, g) => n + g.items.length, 0) + by.rest.length, items.length);
  assert.deepEqual(Core.gateByRequirement(items.slice(2, 3), { model, requirements }), { groups: [], rest: [items[2]], restFirst: true });
});

test('gateByRequirement: restFirst only when the first item is project-wide', () => {
  const model = Core.parse(dsl('"d.owns" "Cart"'));
  const requirements = [{ id: 'R-1', elements: [] }];
  const a = { c: { kind: 'parse', text: 'p' }, i: 0 }, b = { c: { kind: 'requirement', text: 'r', requirement: 'R-1' }, i: 1 };
  assert.equal(Core.gateByRequirement([a, b], { model, requirements }).restFirst, true);
  assert.equal(Core.gateByRequirement([b, a], { model, requirements }).restFirst, false);
});
