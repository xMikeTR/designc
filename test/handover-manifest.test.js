// C5: a change goes off as one handover. The manifest (handover.yaml) names the change and its units and has its first schema; the id covers
// the units; a one-item freeze is byte for byte what it was; change_sent and the handover event's change/units are valid ledger events.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const Ajv2020 = require('ajv/dist/2020');
const Core = require('../renderer/core.js');
const Ledger = require('../renderer/ledger.js');

const root = path.join(__dirname, '..');
const validate = new Ajv2020({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(path.join(root, 'docs', 'handover-manifest.schema.json'), 'utf8')));
const model = { path: 'model/workspace.dsl', text: `workspace "S" { model { s = softwareSystem "Shop" {
  api = container "Api" { properties { "d.code" "src/Api/**" } }
  db = container "Db" { properties { "d.code" "src/Db/**" } }
} } views { container s "C" { include * autoLayout } } }` };
const req = { path: 'requirements/RE-1.yaml', text: 'id: RE-1\ntitle: Orders list\n' };
const base = { date: '2026-12-01', now: '2026-12-01T10:00:00Z', by: 'tester-name', model, requirements: [req] };
const UNITS = [
  { id: 'wi-b', kind: 'item', order: 2, jira: 'ORD-2', requirements: [], elements: ['Db'], touches: ['Db'] },
  { id: 'RE-1', kind: 'requirement', order: 1, requirements: ['RE-1'], elements: ['Api'], in_scope: ['Api'], touches: ['Api'] },
];
const planOf = extra => Core.handoverPlan({ ...base, change: 'orders-module', units: UNITS, ...extra });
const manifest = p => yaml.load(p.files.find(f => f.path.endsWith('/handover.yaml')).text);

test('a change handover manifest follows the contract and validates against the schema', () => {
  const m = manifest(planOf());
  assert.ok(validate(m), JSON.stringify(validate.errors));
  assert.equal(m.change, 'orders-module');
  assert.equal(m.work_item, undefined);
  assert.deepEqual(m.units.map(u => [u.id, u.kind, u.order]), [['RE-1', 'requirement', 1], ['wi-b', 'item', 2]], 'sorted by order');
  assert.deepEqual(m.units[1], { id: 'wi-b', kind: 'item', order: 2, jira: 'ORD-2', requirements: [], elements: ['Db'], in_scope: ['Db'], touches: ['Db'] });
  assert.equal(m.units[0].jira, undefined, 'jira is optional');
});

test('Factory\'s multi-unit fixture validates against the same schema', () => {
  const m = yaml.load(fs.readFileSync(path.join(__dirname, 'fixtures', 'handover-manifest-units.yaml'), 'utf8'));
  assert.ok(validate(m), JSON.stringify(validate.errors));
  assert.equal(m.units.length, 3);
});

test('the schema refuses a half manifest: units without change, work_item with change, a unit of another kind, no touches', () => {
  const m = manifest(planOf());
  const bad = o => !validate(o);
  assert.ok(bad({ ...m, change: undefined }));
  assert.ok(bad({ ...m, units: undefined }));
  assert.ok(bad({ ...m, work_item: 'wi-a' }));
  assert.ok(bad({ ...m, units: [{ ...m.units[0], kind: 'bug' }] }));
  const { touches, ...noTouches } = m.units[0];
  assert.ok(bad({ ...m, units: [noTouches] }));
});

test('the handover id covers the units and the change name', () => {
  const a = planOf().id;
  assert.equal(planOf().id, a, 'deterministic');
  assert.equal(planOf({ units: [...UNITS].reverse() }).id, a, 'input order does not matter, `order` does');
  assert.notEqual(planOf({ units: [{ ...UNITS[0], order: 1 }, { ...UNITS[1], order: 2 }] }).id, a, 'a different build order is a different handover');
  assert.notEqual(planOf({ units: [UNITS[0], { ...UNITS[1], touches: ['Api', 'Db'] }] }).id, a, 'touches count');
  assert.notEqual(planOf({ units: [{ ...UNITS[0], jira: 'ORD-9' }, UNITS[1]] }).id, a, 'jira counts');
  assert.notEqual(planOf({ change: 'other' }).id, a);
});

test('a change handover scopes the model to the union of its units and says so in BUILD.md', () => {
  const p = planOf();
  assert.match(p.files.find(f => f.path.endsWith('/BUILD.md')).text, /Change `orders-module`, 2 units in build order: `RE-1` \(requirement\), `wi-b` \(item\)/);
});

test('a change needs units of a known kind', () => {
  assert.throws(() => planOf({ units: [] }), /at least one unit/);
  assert.throws(() => planOf({ units: [{ id: 'x', kind: 'bug' }] }), /requirement or item/);
});

test('a one-item freeze and a whole-model freeze are byte for byte what they were before C5', () => {
  const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'handover-item-golden.json'), 'utf8'));
  const out = o => ({ id: o.id, files: Object.fromEntries(o.files.map(f => [f.path, f.text])) });
  assert.deepEqual(out(Core.handoverPlan({ ...base, item: { id: 'wi-a', requirement: ['RE-1'], elements: ['Api'] } })), golden.item);
  assert.deepEqual(out(Core.handoverPlan({ ...base })), golden.whole);
});

test('change_sent and the handover event\'s change and units: the same cases in JS and Python', () => {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'change-sent-cases.json'), 'utf8')).cases;
  for (const c of cases) assert.deepEqual(Ledger.validate({ schema_version: 1, event_id: 'aaaaaaaa-1', ts: 1, ...c.event }), c.errors, c.name);
  assert.equal(Ledger.KINDS.change_sent.stream, 'designc.jsonl');
});

test('item_done is keyed by the unit id, and a requirement id is a unit id', () => {
  const done = { schema_version: 1, event_id: 'aaaaaaaa-2', ts: 1, by: 'dev', kind: 'item_done', commit: 'abc1234', evidence: ['gate:dotnet test'] };
  assert.deepEqual(Ledger.validate({ ...done, item: 'wi-b' }), []);
  assert.deepEqual(Ledger.validate({ ...done, item: 'RE-1' }), []);
  const Work = require('../renderer/work.js');
  const states = Work.states ? Work.states([{ id: 'RE-1' }], [{ kind: 'item_pulled', item: 'RE-1' }, { ...done, item: 'RE-1' }]) : null;
  if (states) assert.equal(states['RE-1'], 'done');
});

// F2 H2: a change re-sent after a Factory checkpoint keeps its handover folder name: reuseId names the folder and the BUILD.md, and
// sameHandover tells a changed design from an unchanged one without being fooled by who froze it or when.
test('reuseId keeps the handover name for a changed design; sameHandover ignores created and by', () => {
  const first = planOf();
  const edited = planOf({ requirements: [{ path: 'requirements/RE-1.yaml', text: 'id: RE-1\ntitle: Orders list, with filters\n' }] });
  assert.notEqual(edited.id, first.id, 'a changed design is a new id by content');
  const kept = planOf({ requirements: [{ path: 'requirements/RE-1.yaml', text: 'id: RE-1\ntitle: Orders list, with filters\n' }], reuseId: first.id });
  assert.equal(kept.id, first.id);
  assert.ok(kept.files.every(f => f.path.startsWith(`handovers/${first.id}/`)), 'every file is in the same folder');
  assert.match(manifest(kept).id, new RegExp(first.id));
  const head = p => p.files[0].text;
  assert.equal(Core.sameHandover(head(first), head(planOf({ now: '2026-12-02T09:00:00Z', by: 'someone-else' }))), true);
  assert.equal(Core.sameHandover(head(first), head(kept)), false, 'a changed design is not the same handover');
  assert.equal(Core.sameHandover(head(planOf({ reuseId: first.id })), head(first)), true, 'reuse of an unchanged design is byte for byte the same');
});
