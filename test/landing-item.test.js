// A change layer per work item (landings/<item>.yaml, item:): each change names the requirement it is for (none on an item with no
// requirement), coverage holds both ways before it counts, it answers `review: landing`, and it travels as landing.json /2.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const Ajv2020 = require('ajv/dist/2020');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const Work = require('../renderer/work.js');
const Ledger = require('../renderer/ledger.js');

const root = path.join(__dirname, '..');
const readDoc = n => JSON.parse(fs.readFileSync(path.join(root, 'docs', n), 'utf8'));

const ITEM = { id: 'W-7', requirement: ['RE-1', 'RE-2'] };
const LAYER = (over = {}) => ({ ...Landing.newItemRecord('W-7'), entry: { kind: 'action', node: 'Api' }, path: [{ stage: 'api', node: 'Api' }],
  changes: [{ node: 'Api/Orders', what: 'filter by code', requirement: 'RE-1' }, { node: 'Api/Export', what: 'export the filtered list', requirement: 'RE-2' }],
  principle: { none: 'plumbing' }, ...over });
function approve(rec) {
  const text = yaml.dump(rec, { lineWidth: -1, noRefs: true });
  const r = Landing.prepareApprove({ rec, loadedText: text, currentText: text, yaml, file: `landings/${Landing.keyOf(rec)}.yaml`, by: 'mike', at: '2026-12-01T10:00:00Z', effects: { callers: [], readers: [], consumers: [], unknown: [] } });
  assert.equal(r.ok, true, r.error);
  return { file: { path: `landings/${Landing.keyOf(rec)}.yaml`, record: r.record, text: r.text }, row: { kind: 'landing_approved', ...r.ledgerRow } };
}

test('an item layer validates; a change naming a requirement on a requirement layer, or both keys, does not', () => {
  assert.deepEqual(Landing.validate(LAYER()), []);
  assert.ok(Landing.validate({ ...LAYER(), requirement: 'RE-1' }).length > 0);
  const req = { ...Landing.newRecord('RE-1'), changes: [{ node: 'Api', what: 'x', requirement: 'RE-1' }] };
  assert.ok(Landing.validate(req).length > 0);
  assert.equal(Landing.keyOf(LAYER()), 'W-7');
  assert.equal(Landing.isItemLayer(LAYER()), true);
});

test('coverage both ways: a change for a requirement the item does not list, a change naming none, a requirement with no change', () => {
  assert.deepEqual(Landing.itemProblems(LAYER(), ITEM), []);
  const p = Landing.itemProblems(LAYER({ changes: [{ node: 'Api/Orders', what: 'x', requirement: 'RE-9' }, { node: 'Api/Export', what: 'y' }] }), ITEM);
  assert.ok(p.some(s => /names RE-9, which W-7 does not list/.test(s)), p.join('|'));
  assert.ok(p.some(s => /names no requirement/.test(s)), p.join('|'));
  assert.ok(p.some(s => /RE-1 has no change on the layer/.test(s)) && p.some(s => /RE-2 has no change/.test(s)), p.join('|'));
});

test('an item with no requirement (a bug, a performance fix): changes name none; an empty layer is refused', () => {
  const bug = { id: 'W-7' };
  assert.deepEqual(Landing.itemProblems(LAYER({ changes: [{ node: 'Api/Orders', what: 'stop the N+1' }] }), bug), []);
  assert.deepEqual(Landing.itemProblems(LAYER({ changes: [] }), bug), ['The layer has no change yet.']);
});

test('approval writes a ledger row naming the item, never the requirement, and the ledger accepts it', () => {
  const a = approve(LAYER());
  assert.equal(a.row.item, 'W-7');
  assert.equal('requirement' in a.row, false);
  assert.deepEqual(Ledger.validate({ ...a.row, by: 'mike', ts: '2026-12-01T10:00:00Z' }).filter(e => !/^(ts|v|id|schema)\b/.test(e)), []);
});

test('forItem: the item\'s own approved layer stands for its requirements\' layers; uncovered is skipped with why', () => {
  const own = approve(LAYER());
  const reqLayer = approve({ ...Landing.newRecord('RE-1'), entry: { kind: 'action', node: 'Api' }, path: [{ stage: 'api', node: 'Api' }], changes: [{ node: 'Api', what: 'x' }], principle: { none: 'plumbing' } });
  const r = Landing.forItem([own.file, reqLayer.file], ITEM, [own.row, reqLayer.row]);
  assert.deepEqual(r.items.map(x => x.key), ['W-7']);
  assert.equal(r.items[0].item, 'W-7');
  assert.equal(r.items[0].requirement, null);
  // Without its own layer the item falls back to its requirements' layers, as before.
  assert.deepEqual(Landing.forItem([reqLayer.file], ITEM, [reqLayer.row]).items.map(x => x.key), ['RE-1']);
  // Approved but not covering RE-2: skipped, with the sentence.
  const half = approve(LAYER({ changes: [{ node: 'Api/Orders', what: 'x', requirement: 'RE-1' }] }));
  const h = Landing.forItem([half.file], ITEM, [half.row]);
  assert.deepEqual(h.items, []);
  assert.match(h.skipped[0].reason, /RE-2 has no change on the layer/);
  assert.equal(h.skipped[0].key, 'W-7');
});

test('Work: the item\'s own approved layer answers review: landing, and the evidence names the item', () => {
  const e = { review: 'landing' };
  assert.equal(Work.landed(ITEM, e, { 'W-7': 'abcdef0123456789' }), true);
  assert.deepEqual(Work.landingEvidence(ITEM, { 'W-7': 'abcdef0123456789' }), ['landing:W-7@abcdef012345']);
  assert.equal(Work.landed({ id: 'W-8' }, e, { 'W-8': 'h' }), true, 'an item with no requirement lands on its own layer');
  assert.equal(Work.landed({ id: 'W-8' }, e, {}), false);
  const item = { ...ITEM, done_when: [e] };
  const p = Work.doneProblems(item, { landings: {}, landingWhy: { 'W-7': 'RE-2 has no change on the layer: draw where it lands, or take it out of W-7.' } });
  assert.match(p.join(' '), /Not approved: W-7 \(RE-2 has no change/);
});

const model = { path: 'model/workspace.dsl', text: `workspace "S" { model { s = softwareSystem "Shop" {
  api = container "Api" { properties { "d.code" "src/Api/**" } }
} } views { container s "C" { include * autoLayout } } }` };
const plan = extra => Core.handoverPlan({ date: '2026-12-01', now: '2026-12-01T10:00:00Z', by: 'tester-name', model, ...extra });
const file = (p, name) => p.files.find(f => f.path.endsWith('/' + name));

test('handover: an item layer travels as landing.json /2, per-change requirements, the id keyed by the item; BUILD.md says what each change is for', () => {
  const own = approve(LAYER());
  const r = Landing.forItem([own.file], ITEM, [own.row]);
  const p = plan({ landings: r.items });
  const doc = JSON.parse(file(p, 'landing.json').text);
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(readDoc('handover-landing-2.schema.json'));
  assert.ok(validate(doc), JSON.stringify(validate.errors));
  assert.deepEqual(doc, readDoc('handover-landing-2.example.json'));
  assert.equal(doc.landings[0].item, 'W-7');
  assert.equal(doc.landings[0].requirement, null);
  assert.deepEqual(doc.landings[0].changes.map(c => c.requirement), ['RE-1', 'RE-2']);
  const brief = file(p, 'BUILD.md').text;
  assert.match(brief, /### Work item `W-7`/);
  assert.match(brief, /- Api\/Orders: filter by code \(for RE-1\)/);
  // A changed layer changes the id.
  const other = approve(LAYER({ principle: { none: 'other' } }));
  assert.notEqual(plan({ landings: Landing.forItem([other.file], ITEM, [other.row]).items }).id, p.id);
});

test('the /1 contract is untouched: requirement layers alone still write /1 with no item key', () => {
  const a = approve({ ...Landing.newRecord('RE-1'), entry: { kind: 'action', node: 'Api' }, path: [{ stage: 'api', node: 'Api' }], changes: [{ node: 'Api', what: 'x' }], principle: { none: 'plumbing' } });
  const doc = JSON.parse(file(plan({ landings: Landing.forHandover([a.file], ['RE-1'], [a.row]).items }), 'landing.json').text);
  assert.equal(doc.schema, 'designc.handover.landing/1');
  assert.equal('item' in doc.landings[0], false);
  assert.equal('requirement' in doc.landings[0].changes[0], false);
});

test('clash on change layers: two items changing the same node, or one inside the other, clash on it before elements', () => {
  const rec = (key, nodes, item = true) => ({ record: { ...(item ? Landing.newItemRecord(key) : Landing.newRecord(key)), changes: nodes.map(n => ({ node: n, what: 'x' })) } });
  const items = [{ id: 'W-1', requirement: ['RE-1'], elements: ['Api'] }, { id: 'W-2', requirement: ['RE-2'], elements: ['Api'] }, { id: 'W-3', requirement: ['RE-3'], elements: ['Ui'] }, { id: 'W-4', requirement: 'RE-4' }];
  const nodes = Landing.changeNodes([rec('W-1', ['Shop.Api/Orders', 'Shop.Api/Orders']), rec('W-2', ['Shop.Api']), rec('W-3', ['Shop.Ui/Cart']), rec('RE-4', ['Shop.Ui/Cart'], false), rec('W-9', ['Shop.Api'])], items);
  assert.deepEqual(nodes, { 'W-1': ['Shop.Api/Orders'], 'W-2': ['Shop.Api'], 'W-3': ['Shop.Ui/Cart'], 'W-4': ['Shop.Ui/Cart'] }, 'own layer, else its requirements\' layers; deduplicated');
  const c = Work.conflicts(items[0], [items[1], items[2]], { nodes });
  assert.deepEqual(c, [{ with: 'W-2', reason: 'landing', detail: 'both change layers change Shop.Api/Orders and Shop.Api' }]);
  assert.deepEqual(Work.conflicts(items[2], [items[3]], { nodes }), [{ with: 'W-4', reason: 'landing', detail: 'both change layers change Shop.Ui/Cart' }]);
  assert.deepEqual(Work.conflicts(items[0], [items[1]]).map(x => x.reason), ['element'], 'without nodes: as before (and as the Python mirror)');
  assert.deepEqual(Work.conflicts({ id: 'W-5', requirement: 'RE-5' }, [items[1]], { nodes }), [], 'an item with no layer has no node clash');
  assert.equal(Work.conflicts({ id: 'W-6' }, [{ id: 'W-7' }], { nodes: { 'W-6': ['Shop.Api2'], 'W-7': ['Shop.Api'] } }).length, 0, 'a name prefix is not a node inside');
});

// D2: the wizard's step 4 reads coverage per requirement, and the one-time move of requirement layers into item layers is planned purely.
const reqLayer = (requirement, changes, o = {}) => ({ requirement, author: 'human', status: 'proposed', entry: null, path: [], changes, principle: null, proposed: {}, correction: {}, approved: {}, ...o });
const itemLayer = (item, changes, o = {}) => ({ item, author: 'human', status: 'proposed', entry: null, path: [], changes, principle: null, proposed: {}, correction: {}, approved: {}, ...o });
const W7 = { id: 'W-7', requirement: ['RE-1', 'RE-3'] };

test('coverage and banner: per requirement, in the item\'s order', () => {
  const cov = Landing.coverage(itemLayer('W-7', [{ node: 'a', what: 'x', requirement: 'RE-1' }]), W7);
  assert.deepEqual(cov.reqs.map(r => [r.id, r.covered]), [['RE-1', true], ['RE-3', false]]);
  assert.equal(Landing.bannerText('W-7', cov), 'W-7 · RE-1 placed · RE-3 has no change yet');
  assert.equal(Landing.bannerText('W-7', Landing.coverage(null, W7)), 'W-7 · RE-1 has no change yet · RE-3 has no change yet');
  const bug = { id: 'W-9' };
  assert.equal(Landing.bannerText('W-9', Landing.coverage(null, bug)), 'W-9 · no change yet');
  assert.equal(Landing.bannerText('W-9', Landing.coverage(itemLayer('W-9', [{ node: 'a', what: 'x' }, { node: 'b', what: 'y' }]), bug)), 'W-9 · 2 changes placed');
});

test('migrationPlan: a requirement layer an item lists moves into the item\'s layer, each change naming the requirement', () => {
  const l = [{ record: reqLayer('RE-1', [{ node: 'a', what: 'x' }]), path: 'landings/RE-1.yaml' }, { record: reqLayer('RE-3', [{ node: 'b', what: 'y' }]), path: 'landings/RE-3.yml' }, { record: reqLayer('RE-8', [{ node: 'c', what: 'z' }]), path: 'landings/RE-8.yaml' }];
  const p = Landing.migrationPlan(l, [W7, { id: 'W-2', requirement: 'RE-5' }]);
  assert.equal(p.moves.length, 1, 'RE-8 is listed by no item; W-2 lists a requirement with no layer');
  assert.equal(p.moves[0].item, 'W-7');
  assert.deepEqual(p.moves[0].from, [{ requirement: 'RE-1', path: 'landings/RE-1.yaml' }, { requirement: 'RE-3', path: 'landings/RE-3.yml' }]);
  assert.deepEqual(p.moves[0].record.changes, [{ node: 'a', what: 'x', requirement: 'RE-1' }, { node: 'b', what: 'y', requirement: 'RE-3' }]);
  assert.equal(p.moves[0].record.status, 'proposed', 'never carried as approved');
  assert.equal(p.moves[0].existing, null);
  assert.deepEqual(Landing.itemProblems(p.moves[0].record, W7), []);
});

test('migrationPlan: once moved it is not offered again; an item layer already there takes only what is missing', () => {
  const src = { record: reqLayer('RE-1', [{ node: 'a', what: 'x' }]), path: 'landings/RE-1.yaml' };
  const first = Landing.migrationPlan([src], [W7]).moves[0];
  assert.deepEqual(Landing.migrationPlan([src, { record: first.record, path: 'landings/W-7.yaml' }], [W7]), { moves: [], blocked: [] });
  const own = { record: itemLayer('W-7', [{ node: 'q', what: 'mine', requirement: 'RE-3' }]), path: 'landings/W-7.yaml' };
  const m = Landing.migrationPlan([src, own], [W7]).moves[0];
  assert.equal(m.existing, 'landings/W-7.yaml');
  assert.deepEqual(m.record.changes.map(c => c.requirement), ['RE-3', 'RE-1']);
});

test('migrationPlan: an agent-written item layer is not edited; the plan says why', () => {
  const src = { record: reqLayer('RE-1', [{ node: 'a', what: 'x' }]), path: 'landings/RE-1.yaml' };
  const own = { record: itemLayer('W-7', [], { author: 'agent' }), path: 'landings/W-7.yaml' };
  const p = Landing.migrationPlan([src, own], [W7]);
  assert.deepEqual(p.moves, []);
  assert.equal(p.blocked[0].item, 'W-7');
  assert.match(p.blocked[0].reason, /agent/);
});

test('migrationPlan: a document item (target) and an item with no requirement are left alone', () => {
  const src = { record: reqLayer('RE-1', [{ node: 'a', what: 'x' }]), path: 'landings/RE-1.yaml' };
  assert.deepEqual(Landing.migrationPlan([src], [{ id: 'W-1', requirement: 'RE-1', target: { document: 'x' } }, { id: 'W-9' }]), { moves: [], blocked: [] });
});
