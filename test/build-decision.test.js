'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const jsyaml = require('js-yaml');
const Core = require('../renderer/core.js');
const { CORE } = require('./helpers/parity.js');

// An effect: build decision acknowledges a finding that the code has to answer. It covers the finding while its work
// item is open, and the finding blocks again once the item is done and the model still raises it.
const DSL = `workspace {
  model {
    s = softwareSystem "S" {
      top = container "Top"
      a = container "A"
      b = container "B"
      c = container "C"
      top -> a "calls"
      a -> b "calls"
      b -> c "calls"
      c -> a "calls"
    }
  }
}
`;
const OPTS = { chainHops: 3 };
const m = Core.parse(DSL);
const diags = Core.check(m, OPTS);
const f = diags.find(d => d.code === 'DC003');
const dec = (o = {}) => ({
  id: 'build-dc003', status: 'bound', kind: 'technical', effect: 'build', work: 'W-1', binds: f.loc.names, resolves: ['DC003'], checks: [],
  promoted_against: f.loc.names.map(n => { const e = [...m.elements.values()].find(x => x.name === n); return { element: e.id, name: e.name, hash: Core.fingerprint(m, e.id).hash }; }), ...o });
// Warnings do not block, but a decision still covers or fails to cover one: look at both lists.
const gate = (d, workStates, only = false) => { const g = Core.gate({ model: m, diags, decisions: d ? [d] : [], requirements: [], ledger: [], workStates }); return (only ? g.clauses : [...g.clauses, ...g.warnings]).map(c => c.text); };
const finding = t => /neither fixed nor accepted/.test(t);

test('the finding is open with no decision', () => {
  assert.ok(gate(null, {}).some(finding));
});

test('a bound build decision covers the finding while its item is open', () => {
  for (const st of ['backlog', 'active']) assert.deepEqual(gate(dec(), { 'W-1': st }).filter(t => finding(t) || /build-dc003/.test(t)), []);
});

test('a done item stops covering it, and the decision says why', () => {
  const out = gate(dec(), { 'W-1': 'done' });
  assert.ok(out.some(finding));
  assert.ok(out.includes('build-dc003 says DC003 is built, but the model still raises it'));
  assert.ok(!gate(dec(), { 'W-1': 'done' }, true).includes('build-dc003 says DC003 is built, but the model still raises it'), 'a warning, not a blocker');
});

test('a build decision is a receipt: no work-item, bind, check or fingerprint clauses; only the finding blocks', () => {
  const out = gate(dec({ work: undefined, status: 'minted', promoted_against: undefined }), {});
  assert.deepEqual(out.filter(t => !finding(t)), []);
  assert.ok(out.some(finding));
  assert.deepEqual(gate(dec({ work: 'W-9' }), {}).filter(t => !finding(t)), []);
});

test('an unbound build decision does not cover the finding', () => {
  assert.ok(gate(dec({ status: 'minted' }), { 'W-1': 'active' }).some(finding));
});

test('the Python CLI reaches the same blocking clauses (warnings are not clauses)', () => {
  const states = { missing: null, backlog: [], active: [{ kind: 'item_pulled', item: 'W-1' }], done: [{ kind: 'item_pulled', item: 'W-1' }, { kind: 'item_done', item: 'W-1', commit: 'abc', evidence: [] }] };
  for (const [name, events] of Object.entries(states)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-'));
    for (const d of ['model', 'decisions', 'work', 'ledger']) fs.mkdirSync(path.join(dir, d));
    fs.writeFileSync(path.join(dir, 'model', 'workspace.dsl'), DSL);
    fs.writeFileSync(path.join(dir, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', chainHops: 3 }));
    fs.writeFileSync(path.join(dir, 'decisions', 'build-dc003.yaml'), jsyaml.dump(dec()));
    if (events !== null) fs.writeFileSync(path.join(dir, 'work', 'W-1.yaml'), 'id: W-1\ntitle: t\nrequirement: R-1\nelements: []\ndone_when:\n  - gate: "true"\n');
    if (events && events.length) fs.writeFileSync(path.join(dir, 'ledger', 'designc.jsonl'), events.map((e, i) => JSON.stringify({ schema_version: 1, event_id: `e${i}`, ts: 1000 + i, by: 'x', ...e })).join('\n') + '\n');
    const r = spawnSync(process.execPath, [CORE, 'check', dir, '--json'], { encoding: 'utf8' });
    const py = JSON.parse(r.stdout).gate.clauses.map(c => c.text).filter(t => /build-dc003|DC003/.test(t)).sort();
    const js = gate(dec(), { 'W-1': events === null ? undefined : name === 'missing' ? undefined : name }, true).filter(t => /build-dc003|DC003/.test(t)).sort();
    assert.deepEqual(py, js, name);
  }
});
