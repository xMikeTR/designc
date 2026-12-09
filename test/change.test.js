const { test } = require('node:test');
const assert = require('node:assert/strict');
const Change = require('../renderer/change.js');
const data = require('./data/change-cases.json');

for (const c of data.cases) {
  test(`change cases: ${c.name}`, () => {
    assert.deepEqual(Change.validate(c.record, { ...data.ctx, ...(c.ctx || {}) }), c.problems);
    assert.deepEqual(Change.unitsOf(c.record), c.units);
  });
}

test('branch names: change/<id> both ways', () => {
  assert.equal(Change.branchOf('orders'), 'change/orders');
  assert.equal(Change.idOfBranch('change/orders'), 'orders');
  assert.equal(Change.idOfBranch('main'), null);
  assert.equal(Change.idOfBranch('change/'), null);
});

test('holderOf finds the other open change that holds a unit', () => {
  const others = [{ id: 'b', status: 'open', units: [{ item: 'wi-x' }] }, { id: 'c', status: 'sent', handover: 'h', units: [{ item: 'wi-y' }] }];
  assert.equal(Change.holderOf({ kind: 'item', id: 'wi-x' }, others), 'b');
  assert.equal(Change.holderOf({ kind: 'item', id: 'wi-x' }, others, 'b'), null);
  assert.equal(Change.holderOf({ kind: 'item', id: 'wi-y' }, others), null);
});

test('toYaml writes a record that reads back the same, and withUnit appends in build order without mutating', () => {
  const jsyaml = require('js-yaml');
  const rec = { id: 'orders-module', base: 'main', units: [{ requirement: 'RE-1' }], status: 'open' };
  const next = Change.withUnit(rec, { kind: 'item', id: 'wi-slow-drag' });
  assert.equal(rec.units.length, 1);
  const text = Change.toYaml(next);
  assert.equal(text, 'id: orders-module\nbase: main\nunits:\n  - requirement: RE-1\n  - item: wi-slow-drag\nstatus: open\n');
  assert.deepEqual(jsyaml.load(text), next);
  assert.deepEqual(jsyaml.load(Change.toYaml({ id: 'a', base: 'release/1', units: [{ item: '12' }], status: 'sent', handover: '2026:x' })), { id: 'a', base: 'release/1', units: [{ item: '12' }], status: 'sent', handover: '2026:x' });
  assert.equal(Change.toYaml({ id: 'a', base: 'main' }), 'id: a\nbase: main\nunits: []\nstatus: open\n');
});

test('change_started is a valid designc.jsonl ledger event', () => {
  const Ledger = require('../renderer/ledger.js');
  const ev = { schema_version: 1, event_id: 'aaaaaaaa-1', ts: 1, by: 'x', kind: 'change_started', change: 'orders', base: 'main', commit: 'abc1234' };
  assert.deepEqual(Ledger.validate(ev), []);
  assert.ok(Ledger.validate({ ...ev, commit: undefined }).length > 0);
});

test('onlyLedgerChanges: ledger files only count as clean', () => {
  const f = (path, index = '.', worktree = 'M') => ({ path, index, worktree });
  assert.equal(Change.onlyLedgerChanges([f('ledger/checks.jsonl'), f('ledger/agents.jsonl'), f('ledger/runs/20261016-1.jsonl', '?', '?')]), true);
  assert.equal(Change.onlyLedgerChanges([f('ledger/checks.jsonl', 'M', '.')]), true);
  assert.equal(Change.onlyLedgerChanges([f('ledger/checks.jsonl'), f('model/orders.dsl')]), false);
  assert.equal(Change.onlyLedgerChanges([f('decisions/D-1.yaml', 'A', '.')]), false);
  assert.equal(Change.onlyLedgerChanges([f('ledger/notes.md')]), false);
  assert.equal(Change.onlyLedgerChanges([]), false);
  assert.equal(Change.onlyLedgerChanges(undefined), false);
});
