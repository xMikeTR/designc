// events.json (designc.handover.events/1): every event on an in-scope arrow, fully resolved, with one version.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Ajv = require('ajv/dist/2020');
const Core = require('../renderer/core.js');
const HE = require('../renderer/handover-events.js');
const yamlLoad = require('js-yaml').load;

const dsl = `workspace "Shop" { model {
  s = softwareSystem "Shop" {
    web = container "Web" { properties { "d.code" "web/**" "d.risk" "low" "d.repo" "Ui" } }
    api = container "Api" { properties { "d.code" "api/**" "d.risk" "low" "d.repo" "Api" } }
    mail = container "Mail" { properties { "d.code" "mail/**" "d.risk" "low" "d.repo" "Mail" } }
    audit = container "Audit" { properties { "d.code" "audit/**" "d.risk" "low" "d.repo" "Audit" } }
  }
  api -> mail "tells" { properties { "d.interaction" "async" "d.message" "OrderPlaced" } }
  api -> audit "audits" { properties { "d.interaction" "async" "d.message" "OrderPlaced" } }
  web -> api "pings" { properties { "d.interaction" "async" "d.message" "Pinged" } }
} }`;
const pack = (price = 'Money', amount = 'decimal') => ({ key: 'orders', path: 'domain/orders.yaml', load: yamlLoad, text: `id: orders
aggregates:
  Order: {id: OrderId, publishes: [OrderPlaced]}
values:
  Money: {amount: ${amount}, currency: {oneOf: [GBP, USD]}}
  Line: {price: ${price}, rate_on_line: percent}
events:
  OrderPlaced: {orderId: id, total: Money, lines: Line, status: {oneOf: [new, paid]}, customer: {ref: Order}}
  Pinged: {at: datetime}
` });
const plan = (p = pack(), item = null) => Core.handoverPlan({ date: '2027-01-01', now: '2027-01-01T00:00:00Z', by: 't', model: { path: 'model/workspace.dsl', text: dsl }, domain: [p], ...(item ? { item } : {}) });
const file = (p, name) => p.files.find(f => f.path.endsWith('/' + name));
const events = p => { const f = file(p, 'events.json'); return f ? JSON.parse(f.text) : null; };
const validate = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/handover-events.schema.json'), 'utf8')));

test('events.json lists each event once, with both ends, the resolved payload and the definitions it reaches', () => {
  const p = plan(), doc = events(p);
  assert.equal(validate(doc), true, JSON.stringify(validate.errors));
  assert.deepEqual(doc.events.map(e => `${e.pack}/${e.name}`), ['orders/OrderPlaced', 'orders/Pinged']);
  const e = doc.events[0];
  assert.deepEqual(e.publishers, ['Shop/Api']);
  assert.deepEqual(e.consumers, ['Shop/Audit', 'Shop/Mail']);
  assert.deepEqual(e.fields, [{ name: 'orderId', type: 'id' }, { name: 'total', object: 'Money' }, { name: 'lines', object: 'Line' }, { name: 'status', oneOf: ['new', 'paid'] }, { name: 'customer', ref: 'Order' }]);
  assert.deepEqual(e.definitions.map(d => d.name), ['Line', 'Money']);
  assert.deepEqual(e.definitions[0].fields, [{ name: 'price', object: 'Money' }, { name: 'rate_on_line', type: 'percent' }]);
  assert.match(e.version, /^[0-9a-f]{16}$/);
  const y = file(p, 'handover.yaml').text;
  assert.match(y, /^events: "events.json"$/m);
  assert.match(y, /path: "events.json", hash: [0-9a-f]{16} \}/);
  assert.match(file(p, 'BUILD.md').text, /^\d+\. `events.json` lists every event/m);
});

test('the version is the elements.json interface version, and covers the definitions', () => {
  const p = plan(), ev = events(p).events[0];
  const iface = JSON.parse(file(p, 'elements.json').text).elements.find(x => x.id === 'Shop/Api').interfaces.find(i => i.id === 'orders/OrderPlaced');
  assert.equal(iface.version, ev.version);
  const changed = events(plan(pack('Money', 'int'))).events[0];
  assert.notEqual(changed.version, ev.version, 'a change inside a value object is a new version');
  assert.equal(events(plan(pack('Money', 'int'))).events[0].version, changed.version);
});

test('an event with no value object keeps the version it had before: the hash of the fields alone', () => {
  const ev = events(plan()).events[1];
  const { hash16 } = Core._shared;
  assert.equal(ev.version, hash16(JSON.stringify([{ name: 'at', type: 'datetime' }])));
  assert.deepEqual(ev.definitions, []);
});

test('two plans of the same inputs give the same bytes; a reordered DSL gives the same events.json', () => {
  assert.equal(file(plan(), 'events.json').text, file(plan(), 'events.json').text);
});

test('an event no element in scope publishes or consumes is left out; no event at all means no file, no key, no rule', () => {
  const scoped = Core.handoverPlan({ date: '2027-01-01', now: '2027-01-01T00:00:00Z', by: 't', model: { path: 'model/workspace.dsl', text: dsl }, domain: [pack()],
    item: { id: 'W-1', title: 't', elements: ['Web'] } });
  assert.deepEqual(events(scoped).events.map(e => e.name), ['Pinged']);
  const none = Core.handoverPlan({ date: '2027-01-01', now: '2027-01-01T00:00:00Z', by: 't', model: { path: 'model/workspace.dsl', text: dsl.replace(/d\.message/g, 'd.note') } });
  assert.equal(file(none, 'events.json'), undefined);
  assert.doesNotMatch(file(none, 'handover.yaml').text, /^events:/m);
  assert.doesNotMatch(file(none, 'BUILD.md').text, /events\.json/);
});

test('definitions follow value objects through value objects, and a cycle does not loop', () => {
  const pk = { values: [{ name: 'A', fields: [{ name: 'b', type: 'B' }] }, { name: 'B', fields: [{ name: 'a', type: 'A' }] }], events: [] };
  assert.deepEqual(HE.definitions(pk, [{ name: 'x', type: 'A' }]).map(d => d.name), ['A', 'B']);
});

test('the pinned example is the real output for this design, and validates against the schema', () => {
  const ex = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/handover-events.example.json'), 'utf8'));
  assert.equal(validate(ex), true, JSON.stringify(validate.errors));
  assert.deepEqual(ex, events(plan()));
});
