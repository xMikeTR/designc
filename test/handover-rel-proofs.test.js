const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const RP = require('../renderer/handover-rel-proofs.js');

// Pricing (serves createQuote) -> Rates (external). The arrow carries the policy under test.
const dsl = props => `workspace "W" { model {
  rates = softwareSystem "Rates"
  fp = softwareSystem "Fares Platform" {
    pricing = container "Pricing" { properties { "d.code" "src/pricing/**" "d.risk" "low" } }
  }
  pricing -> rates "Asks for rates" { properties { ${props} } }
} views { container fp "C" { include * autoLayout } } }`;
const doc = { elements: [
  { id: 'Fares Platform/Pricing', in_scope: true, interfaces: [{ kind: 'operation', role: 'serves', id: 'createQuote' }] },
  { id: 'Rates', in_scope: true, interfaces: [] }] };
const scenarios = [{ id: 'QUO-1-ts-01', operation: { id: 'createQuote', method: 'post', path: '/quotes' } }];
const run = (props, over = {}) => {
  const model = Core.parse(dsl(props));
  return RP.entries({ model, elementsDoc: over.doc || doc, scenarios: over.scenarios || scenarios, value: Core._shared.get, structural: Core._shared.structural });
};
const EX = '"d.exercised.by" "QUO-1-ts-01"';
const rel = { from: 'Fares Platform/Pricing', to: 'Rates' };

test('a backoff retry of 3 and a 2000 ms timeout on an exercised arrow give a retry and a timeout entry', () => {
  const r = run(`${EX} "d.retry" "backoff" "d.retry.max" "3" "d.timeout" "2000"`);
  assert.deepEqual(r.entries, [
    { element: 'Fares Platform/Pricing', property: 'retry', operation: 'createQuote', rel, retries: 3 },
    { element: 'Fares Platform/Pricing', property: 'timeout', operation: 'createQuote', rel, timeout_ms: 2000 }]);
  assert.deepEqual(r.notes, []);
});

test('d.retry none is retries 0, and a fixed retry is an entry too', () => {
  assert.equal(run(`${EX} "d.retry" "none"`).entries[0].retries, 0);
  assert.equal(run(`${EX} "d.retry" "fixed" "d.retry.max" "1"`).entries[0].retries, 1);
});

test('without d.exercised.by nothing is generated and nothing is said: the badge stays declared', () => {
  const r = run('"d.retry" "backoff" "d.retry.max" "3" "d.timeout" "2000"');
  assert.deepEqual(r, { entries: [], notes: [] });
});

test('a retry with no d.retry.max is never guessed: its entry is left out and a note says why; the timeout still stands', () => {
  const r = run(`${EX} "d.retry" "backoff" "d.timeout" "500"`);
  assert.deepEqual(r.entries.map(e => e.property), ['timeout']);
  assert.match(r.notes[0], /d\.retry backoff has no d\.retry\.max/);
});

test('an unknown scenario, or one the source does not serve, gives no entry and a note', () => {
  const unknown = run(`"d.exercised.by" "NOPE" "d.timeout" "500"`);
  assert.deepEqual(unknown.entries, []);
  assert.match(unknown.notes[0], /'NOPE'.*not an API scenario/);
  const other = run(`${EX} "d.timeout" "500"`, { scenarios: [{ id: 'QUO-1-ts-01', operation: { id: 'cancelQuote' } }] });
  assert.deepEqual(other.entries, []);
  assert.match(other.notes[0], /does not serve cancelQuote/);
});

test('a destination that is not in elements.json gives a note, because the Factory refuses an arrow it cannot place', () => {
  const r = run(`${EX} "d.timeout" "500"`, { doc: { elements: [doc.elements[0]] } });
  assert.deepEqual(r.entries, []);
  assert.match(r.notes[0], /Rates is not an element of elements\.json/);
});

test('d.exercised.by is not carried to the build: the brief and relationships.json are as before', () => {
  const plan = Core.handoverPlan({ date: '2027-01-01', now: '2027-01-01T00:00:00Z', by: 't', model: { path: 'model/workspace.dsl', text: dsl(`${EX} "d.retry" "backoff" "d.retry.max" "3"`) } });
  const rels = plan.files.find(f => f.path.endsWith('/relationships.json'));
  assert.ok(!JSON.parse(rels.text).relationships.some(r => 'd.exercised.by' in r.properties));
  assert.ok(!/property_tests/.test(plan.files.find(f => f.path.endsWith('/handover.yaml')).text));
  assert.ok(plan.notes.some(n => /not an API scenario/.test(n)));
});

// The property_tests contract: docs/handover-property-tests.schema.json, with its example pinned.
test('the property_tests schema accepts the example and the entries this slice generates, and refuses a half-stated arrow', () => {
  const fs = require('node:fs'), path = require('node:path');
  const Ajv = require('ajv/dist/2020');
  const validate = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/handover-property-tests.schema.json'), 'utf8')));
  const ex = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/handover-property-tests.example.json'), 'utf8'));
  assert.equal(validate(ex), true, JSON.stringify(validate.errors));
  const made = run(`${EX} "d.retry" "backoff" "d.retry.max" "3" "d.timeout" "2000"`).entries;
  assert.equal(validate(made), true, JSON.stringify(validate.errors));
  assert.equal(validate([{ element: 'A', property: 'retry', operation: 'op', retries: 2 }]), false, 'retry needs its rel');
  assert.equal(validate([{ element: 'A', property: 'timeout', operation: 'op', rel: { from: 'A', to: 'B' } }]), false, 'timeout needs timeout_ms');
});
