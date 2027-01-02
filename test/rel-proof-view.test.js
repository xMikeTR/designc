const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const HS = require('../renderer/health-status.js');
const View = require('../renderer/rel-proof-view.js');

const dsl = props => `workspace "W" { model {
  rates = softwareSystem "Rates"
  fp = softwareSystem "Fares Platform" { pricing = container "Pricing" { properties { "d.code" "src/pricing/**" } } }
  pricing -> rates "Asks" { properties { ${props} } }
} views { container fp "C" { include * autoLayout } } }`;
const rel = { from: 'Fares Platform/Pricing', to: 'Rates' };
const rows = (props, ledger = [], stale = false) => View.rows({ model: Core.parse(dsl(props)), ledger, value: Core._shared.get, structural: Core._shared.structural, freshFor: () => () => stale, status: HS });
const P = '"d.exercised.by" "QUO-1-ts-01" "d.retry" "fixed" "d.retry.max" "2" "d.timeout" "500"';
const check = (property, outcome, commit = 'c1') => ({ kind: 'check', element: rel.from, property, proof: 'code', commit, outcome, rel, _ts: 1 });

test('an arrow that names d.exercised.by shows retry and timeout as declared until a code proof exists', () => {
  assert.deepEqual(rows(P).map(r => [r.property, r.declared, r.label]), [['retry', 'fixed', 'declared'], ['timeout', '500', 'declared']]);
});
test('an arrow without d.exercised.by is not listed', () => assert.deepEqual(rows('"d.retry" "fixed" "d.retry.max" "2"'), []));
test('a fresh pass is verified in code, a fresh fail is violated, and changed code reads declared again', () => {
  const ledger = [check('retry', 'pass'), check('timeout', 'fail')];
  assert.deepEqual(rows(P, ledger).map(r => r.label), ['verified in code', 'violated']);
  const old = rows(P, ledger, true);
  assert.deepEqual(old.map(r => [r.label, r.stale]), [['declared', true], ['declared', true]]);
});
