const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Ajv = require('ajv/dist/2020');
const Core = require('../renderer/core.js');
const Metamodel = require('../renderer/metamodel.js');

// Pricing (coded) -> Weather Feed Adapter (inherits the Platform's code area) -> Weather Vendor (external, no code).
const dsl = (rels, extra = '') => `workspace "W" { model {
  user = person "User"
  vendor = softwareSystem "Weather Vendor"
  other = softwareSystem "Other"
  fp = softwareSystem "Fares Platform" {
    pricing = container "Pricing" { properties { "d.code" "src/pricing/**" "d.risk" "low" } }
    wfa = container "Weather Feed Adapter" { properties { "d.code" "src/weather/**" "d.risk" "low" } }
    ${extra}
  }
  ${rels.join('\n  ')}
} views { container fp "C" { include * autoLayout } } }`;
const FORECASTS = 'wfa -> vendor "Fetches forecasts" { properties { "d.interaction" "sync" "d.retry" "backoff" "d.retry.max" "3" "d.timeout" "2000" } }';
const plan = t => Core.handoverPlan({ date: '2027-01-01', now: '2027-01-01T00:00:00Z', by: 't', model: { path: 'model/workspace.dsl', text: t } });
const file = (p, name) => p.files.find(f => f.path.endsWith('/' + name));
const rels = t => { const f = file(plan(t), 'relationships.json'); return f ? JSON.parse(f.text) : null; };
const validate = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/handover-relationships.schema.json'), 'utf8')));

test('an external call with retry backoff, max 3 and timeout 2000 carries those values, typed, in a valid relationships.json', () => {
  const p = plan(dsl([FORECASTS])), doc = JSON.parse(file(p, 'relationships.json').text);
  assert.equal(validate(doc), true, JSON.stringify(validate.errors));
  assert.deepEqual(doc, { schema: 'designc.handover.relationships/1', relationships: [
    { from: 'Fares Platform/Weather Feed Adapter', to: 'Weather Vendor', label: 'Fetches forecasts', properties: { 'd.interaction': 'sync', 'd.retry': 'backoff', 'd.retry.max': 3, 'd.timeout': 2000 } }] });
  const y = file(p, 'handover.yaml').text;
  assert.match(y, /^dependencies: "dependencies.json"\nrelationships: "relationships.json"$/m);
  assert.match(y, /path: "relationships.json", hash: [0-9a-f]{16} \}/);
  assert.match(file(p, 'BUILD.md').text, /^\d+\. `relationships.json` lists the values the design decided on its arrows/m);
});

test('the pinned example validates against the schema', () => {
  const ex = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/handover-relationships.example.json'), 'utf8'));
  assert.equal(validate(ex), true, JSON.stringify(validate.errors));
});

test('the metamodel flags exactly the carried properties', () => {
  assert.deepEqual([...Metamodel.load().HANDOVER].sort(), ['d.authenticated', 'd.cache', 'd.cache.clear', 'd.cache.hit', 'd.cache.in', 'd.cache.keep', 'd.cache.key', 'd.cache.keys', 'd.cache.keys.each', 'd.cache.ttl', 'd.calls', 'd.concurrency', 'd.delivery', 'd.duration', 'd.encrypted', 'd.fanout', 'd.idempotent', 'd.interaction',
    'd.notify', 'd.poll.interval', 'd.retry', 'd.retry.max', 'd.timeout', 'd.why', 'd.writes']);
});

test('every flagged property is carried when declared and no unflagged one is', () => {
  const data = require('../renderer/metamodel-data.js').relationship;
  const sample = p => (p.kind === 'enum' ? p.values[0] : p.kind === 'int' ? '7' : p.kind === 'list' ? 'Order, Line' : p.kind === 'range' ? '1..5' : 'text');
  const props = Object.entries(data).filter(([k]) => k !== 'd.suppress').map(([k, p]) => `"${k}" "${sample(p)}"`).join(' ');
  const doc = rels(dsl([`wfa -> vendor "All" { properties { ${props} } }`]));
  const carried = Object.keys(doc.relationships[0].properties);
  assert.deepEqual(carried, [...Metamodel.load().HANDOVER].sort());
  for (const k of ['d.operation', 'd.message', 'd.suppress', 'd.items']) assert.ok(!carried.includes(k), k);
  assert.deepEqual(doc.relationships[0].properties['d.writes'], ['Order', 'Line']);
  assert.equal(doc.relationships[0].properties['d.poll.interval'], 7);
});

test('structural arrows, arrows with a person, arrows with no coded end and arrows with no carried value are skipped; none means no file, no key, no rule', () => {
  const t = dsl(['user -> pricing "Uses" { properties { "d.timeout" "5" } }', 'fp -> pricing "Owns" { properties { "d.timeout" "5" } }',
    'vendor -> other "Talks" { properties { "d.timeout" "5" } }', 'pricing -> wfa "Reads" { properties { "d.operation" "getWeather" } }', 'pricing -> vendor "Plain"']);
  const p = plan(t);
  assert.equal(file(p, 'relationships.json'), undefined);
  assert.doesNotMatch(file(p, 'handover.yaml').text, /^relationships:/m);
  assert.doesNotMatch(file(p, 'BUILD.md').text, /relationships\.json/);
});

test('every arrow is its own entry, with ends as drawn, sorted by from, to, label and properties; an unreadable value is left out, never defaulted', () => {
  const doc = rels(dsl([FORECASTS, 'wfa -> vendor "Fetches warnings" { properties { "d.timeout" "500" "d.why" "Warnings must be fresh." } }',
    'pricing -> wfa "Publishes fare changes" { properties { "d.interaction" "async" "d.delivery" "at-least-once" } }',
    'pricing -> vendor "Polls" { properties { "d.timeout" "soon" "d.retry" "none" } }']));
  assert.deepEqual(doc.relationships.map(r => [r.from, r.to, r.label]), [
    ['Fares Platform/Pricing', 'Fares Platform/Weather Feed Adapter', 'Publishes fare changes'],
    ['Fares Platform/Pricing', 'Weather Vendor', 'Polls'],
    ['Fares Platform/Weather Feed Adapter', 'Weather Vendor', 'Fetches forecasts'],
    ['Fares Platform/Weather Feed Adapter', 'Weather Vendor', 'Fetches warnings']]);
  assert.deepEqual(doc.relationships[0].properties, { 'd.delivery': 'at-least-once', 'd.interaction': 'async' });
  assert.deepEqual(doc.relationships[1].properties, { 'd.retry': 'none' });
  assert.deepEqual(doc.relationships[3].properties, { 'd.timeout': 500, 'd.why': 'Warnings must be fresh.' });
});

test('the allowed edges (dependencies.json) are the same with and without carried values', () => {
  const bare = 'wfa -> vendor "Fetches forecasts"';
  const deps = t => file(plan(t), 'dependencies.json').text;
  assert.equal(deps(dsl([FORECASTS, 'pricing -> wfa "Publishes"'])), deps(dsl([bare, 'pricing -> wfa "Publishes"'])));
});

test('the metamodel refuses a handover flag that is not a boolean', () => {
  const data = JSON.parse(JSON.stringify(require('../renderer/metamodel-data.js')));
  data.relationship['d.timeout'].handover = 'yes';
  assert.throws(() => Metamodel.validate(data), /relationship d\.timeout: field "handover" must be true or false/);
});
