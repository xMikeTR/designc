'use strict';
// P1: the parity scorecard. Legacy items (screens, then named controls) in four buckets, over fixtures/parity-registry
// (scenarios, baselines, ledger results) and fixtures/parity-legacy (a legacy and a new UI graph).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const ParityScore = require('../renderer/parityscore.js');

const REG = path.join(__dirname, '..', 'fixtures', 'parity-registry');
const LEG = path.join(__dirname, '..', 'fixtures', 'parity-legacy');
const json = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const scenarios = fs.readdirSync(path.join(REG, 'parity/scenarios')).map(f => yaml.load(fs.readFileSync(path.join(REG, 'parity/scenarios', f), 'utf8')));
const baselines = Object.fromEntries(scenarios.map(s => [s.id, json(path.join(REG, `parity/baselines/${s.id}/legacy.json`))]));
const results = fs.readFileSync(path.join(REG, 'ledger/pipeline.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const legacyGraph = json(path.join(LEG, 'ui-graph.json'));
const nextGraph = json(path.join(LEG, 'ui-graph-next.json'));

const feature = { id: 'reports-run', screens: ['reports'], journeys: [{ id: 'run', steps: [{ click: { role: 'button', name: 'Run report' }, state: 'ran' }] }] };
const featureResult = { kind: 'feature_result', feature: 'reports-run', commit: null, outcome: 'pass', journeys: [{ journey: 'run', entry: null, outcome: 'pass' }] };
const decisions = [
  { id: 'drop-settings', kind: 'business', status: 'bound', drops: ['settings'] },
  { id: 'drop-archive', kind: 'business', status: 'bound', drops: ['tags/button "Archive"'] },
  { id: 'drop-purge', kind: 'business', status: 'minted', removes: [{ role: 'button', name: 'Purge', screen: 'tags' }] },
];
const run = o => ParityScore.scorecard({ legacyGraph, nextGraph, scenarios, baselines, results: [...results, featureResult], features: [feature], decisions, ...o });
const byKey = (sc, key) => sc.items.find(i => i.key === key && i.bucket !== 'beyond') || sc.items.find(i => i.key === key);

test('all four buckets, with the proof and a reason for each item', () => {
  const sc = run();
  assert.strictEqual(sc.state, 'ok');
  // matched by the passing tags-apply scenario (join through the graph) and by the passing feature journey
  for (const k of ['tags', 'tags/textbox "Program"', 'tags/button "Bulk apply"', 'tags/button "Export"']) assert.strictEqual(byKey(sc, k).bucket, 'matched', k);
  assert.deepStrictEqual(byKey(sc, 'tags/button "Export"').proof.map(p => p.id), ['tags-apply']);
  assert.strictEqual(byKey(sc, 'reports').bucket, 'matched');
  assert.deepStrictEqual(byKey(sc, 'reports/button "Run report"').proof.map(p => p.id), ['reports-run/run']);
  // missing: recorded nowhere
  for (const k of ['tags/button "Import"', 'audit', 'audit/button "Download audit"']) { const i = byKey(sc, k); assert.strictEqual(i.bucket, 'missing', k); assert.ok(i.reason); }
  // dropped: bound drops, a proposed removes, and a dropped screen takes its controls
  assert.strictEqual(byKey(sc, 'tags/button "Archive"').bucket, 'dropped');
  assert.strictEqual(byKey(sc, 'tags/button "Archive"').decision.proposed, false);
  assert.strictEqual(byKey(sc, 'tags/button "Purge"').decision.proposed, true);
  assert.strictEqual(byKey(sc, 'settings').bucket, 'dropped');
  assert.strictEqual(byKey(sc, 'settings/combobox "Theme"').bucket, 'dropped');
  // beyond: a new screen and a new control on a shared screen
  assert.deepStrictEqual(sc.items.filter(i => i.bucket === 'beyond').map(i => i.key).sort(), ['dashboard', 'dashboard/button "Pin"', 'tags/button "Share link"']);
  assert.deepStrictEqual(sc.counts, { matched: 6, missing: 3, dropped: 4, beyond: 3, legacy: 13 });
  assert.strictEqual(sc.line, 'parity: 6/13 matched · 4 dropped · 3 missing · 3 beyond');
  assert.strictEqual(sc.unnamed, 1, 'a control with no literal name is counted, not inventoried');
});

test('per screen counts add up to the overall counts', () => {
  const sc = run();
  assert.deepStrictEqual(sc.screens.map(s => s.screen), ['tags', 'reports', 'settings', 'audit', 'dashboard']);
  for (const b of ParityScore.BUCKETS) assert.strictEqual(sc.screens.reduce((n, s) => n + s.counts[b], 0), sc.counts[b], b);
  assert.deepStrictEqual(sc.screens[0].counts, { matched: 4, missing: 1, dropped: 2, beyond: 1 });
});

test('a failing scenario is not proof, and the reason names it', () => {
  const sc = run({ results: results.filter(r => r.scenario !== 'tags-apply'), features: [] });
  const i = byKey(sc, 'tags/button "Export"');
  assert.strictEqual(i.bucket, 'missing');
  assert.match(i.reason, /tags-list \(fail\)/);
  assert.strictEqual(byKey(sc, 'reports').bucket, 'missing', 'no feature, no proof');
});

test('the latest result decides', () => {
  const later = [...results, { kind: 'parity_result', scenario: 'tags-apply', outcome: 'fail', failures: [] }];
  assert.strictEqual(byKey(run({ results: later }), 'tags/button "Export"').bucket, 'missing');
});

test('a minted decision counts only while it is not retired, and only when business', () => {
  const d = [{ id: 'x', kind: 'business', status: 'superseded', drops: ['audit'] }, { id: 'y', kind: 'technical', status: 'bound', drops: ['audit'] }];
  assert.strictEqual(byKey(run({ decisions: d }), 'audit').bucket, 'missing');
});

test('matched wins over dropped: a proven item is still in the new system', () => {
  const d = [{ id: 'z', kind: 'business', status: 'bound', drops: ['tags/button "Export"'] }];
  assert.strictEqual(byKey(run({ decisions: d }), 'tags/button "Export"').bucket, 'matched');
});

test('without a next graph there is no beyond; without a legacy graph the state says so', () => {
  assert.strictEqual(run({ nextGraph: null }).counts.beyond, 0);
  const none = ParityScore.scorecard({ legacyGraph: null });
  assert.strictEqual(none.state, 'no_legacy');
  assert.deepStrictEqual(none.items, []);
});

test('draftScenario prefills a reviewable parity scenario that the scenario checks accept', () => {
  const Parity = require('../renderer/parity.js');
  const sc = run();
  const d = ParityScore.draftScenario(byKey(sc, 'tags/button "Import"'), ['tags-import']);
  assert.strictEqual(d.id, 'tags-import-2');
  assert.strictEqual(d.path, 'parity/scenarios/tags-import-2.yaml');
  const o = yaml.load(d.text);
  assert.strictEqual(o.screen, 'tags');
  assert.deepStrictEqual(o.steps[1].click, { role: 'button', name: 'Import' });
  assert.deepStrictEqual(Parity.scenarioProblems(o, {}), []);
  const s = ParityScore.draftScenario(byKey(sc, 'audit'), []);
  assert.strictEqual(yaml.load(s.text).steps.length, 1);
});

test('draftDrop writes a minted business decision that the scorecard then reads as dropped', () => {
  const sc = run();
  const Core = require('../renderer/core.js');
  const d = ParityScore.draftDrop(byKey(sc, 'audit'), { requirement: 'QT-1', taken: [], slugId: Core.slugId });
  const o = yaml.load(d.text);
  assert.strictEqual(o.status, 'minted');
  assert.strictEqual(o.kind, 'business');
  assert.deepStrictEqual(o.drops, ['audit']);
  const again = run({ decisions: [...decisions, o] });
  assert.strictEqual(byKey(again, 'audit').bucket, 'dropped');
  assert.strictEqual(byKey(again, 'audit').decision.proposed, true);
});
