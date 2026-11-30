const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const FeatureRun = require('../scripts/feature-run.js');

const model = { path: 'model/workspace.dsl', text: `workspace "S" { model { s = softwareSystem "Shop" {
  api = container "Api" { properties { "d.code" "src/Api/**" } }
  other = container "Other" { properties { "d.code" "src/Other/**" } }
} } views { container s "C" { include * autoLayout } } }` };
const req = id => ({ path: `requirements/${id}.yaml`, text: `id: ${id}\ntitle: t\n` });
const feat = (id, extra = '') => ({ path: `features/${id}.yaml`, text: `id: ${id}\ntitle: ${id}\nintent: A user does a thing.\n${extra}journeys: []\n` });
const spec = screen => ({ path: `ui/specs/${screen}.json`, text: JSON.stringify({ screen, status: 'draft' }) + '\n' });
const item = { id: 'W-1', requirement: ['R-1'], elements: ['Api'] };
const plan = extra => Core.handoverPlan({ date: '2026-11-30', now: '2026-11-30T00:00:00Z', by: 't', model, ...extra });
const at = (p, name) => p.files.find(f => f.path.endsWith('/' + name));
const frozen = p => p.files.map(f => f.path.replace(/^handovers\/[^/]+\//, '')).filter(f => f.startsWith('features/')).sort();
const ui = specs => ({ specs, pack: { components: [], templates: [] }, pin: null, previews: [], holdouts: {} });
const H = require('./helpers/handover-ui.js');

const byEl = feat('by-el', 'elements: [Api]\n'), byId = feat('by-id', 'elements: [Shop/Api]\n'), byReq = feat('by-req', 'requirements: [R-1]\n'),
  out = feat('out', 'elements: [Other]\nrequirements: [R-9]\nscreens: [s9]\n'), bare = feat('bare');

test('(c) a feature is frozen by a screen this handover freezes', () => {
  const f = H.fixture(), only = feat('only-screen', 'screens: [bordereaux]\n');
  const mk = (elements, extra) => Core.handoverPlan(H.inputs(f, { item: { id: 'W-1', requirement: ['R-1'], elements }, features: [only, out], ...extra }));
  assert.deepEqual(frozen(mk(['BordereauxList'])), ['features/only-screen.yaml']);
  assert.deepEqual(frozen(mk(['Bordereaux API'])), [], 'the ui part does not take the screen, so the feature is out');
  assert.deepEqual(mk(['BordereauxList']).notes, []);
});

test('with a work item, a feature is frozen by element (name or id), requirement or screen; others are not', () => {
  const p = plan({ item, requirements: [req('R-1')], features: [byEl, byId, byReq, out, bare] });
  assert.deepEqual(frozen(p), ['features/by-el.yaml', 'features/by-id.yaml', 'features/by-req.yaml']);
  assert.equal(at(p, 'features/by-el.yaml').text, byEl.text, 'byte for byte');
  const head = at(p, 'handover.yaml').text;
  assert.match(head, /^features: \["features\/by-el.yaml","features\/by-id.yaml","features\/by-req.yaml"\]$/m);
  assert.match(head, /path: "features\/by-el.yaml", hash: /);
  assert.match(at(p, 'BUILD.md').text, /`features\/` lists the user journeys that prove the work; do not edit them\./);
});

test('a whole-registry freeze takes every feature, parseable or not', () => {
  const junk = { path: 'features/junk.yaml', text: ': : [' };
  const p = plan({ features: [out, bare, junk] });
  assert.deepEqual(frozen(p), ['features/bare.yaml', 'features/junk.yaml', 'features/out.yaml']);
});

test('with a work item, an unparseable or field-less feature is not frozen', () => {
  const p = plan({ item, features: [bare, { path: 'features/junk.yaml', text: ': : [' }] });
  assert.deepEqual(frozen(p), []);
  assert.doesNotMatch(at(p, 'handover.yaml').text, /^features:/m);
});

test('a frozen feature carries its screen spec even when the ui part would not take it', () => {
  const p = plan({ item, features: [feat('f', 'elements: [Api]\nscreens: [s1]\n')], ui: ui([spec('s1'), spec('s2')]) });
  assert.ok(at(p, 'ui/specs/s1.json'), 'spec copied');
  assert.equal(at(p, 'ui/specs/s2.json'), undefined, 'an unrelated spec is not');
  assert.match(at(p, 'handover.yaml').text, /path: "ui\/specs\/s1.json", hash: /);
  assert.deepEqual(p.notes, []);
});

test('a missing screen spec is a note, not a throw', () => {
  const p = plan({ features: [feat('f', 'screens: [ghost]\n')] });
  assert.equal(frozen(p).length, 1);
  assert.equal(p.notes.length, 1);
  assert.match(p.notes[0], /f.*ghost/);
});

test('FM problems never block a freeze', () => {
  const bad = { path: 'features/Bad_Id.yaml', text: 'id: Bad Id!\ntitle: x\nelements: [Api]\njourneys: [{id: j, steps: [{nonsense: 1}]}]\n' };
  assert.deepEqual(frozen(plan({ item, features: [bad] })), ['features/Bad_Id.yaml']);
});

test('refreeze is byte-identical, input order is irrelevant, and the id counts the features', () => {
  const a = plan({ features: [byEl, out, bare] }), b = plan({ features: [bare, out, byEl] });
  assert.equal(a.id, b.id);
  assert.deepEqual(a.files, b.files);
  assert.notEqual(a.id, plan({}).id);
  assert.notEqual(a.id, plan({ features: [byEl, out, { ...bare, text: bare.text + '# x\n' }] }).id);
});

test('no features: output is the same as before', () => {
  const a = plan({}), b = plan({ features: [] });
  assert.deepEqual(a, b);
  assert.deepEqual(a.notes, []);
  assert.doesNotMatch(at(a, 'handover.yaml').text, /features/);
  assert.doesNotMatch(at(a, 'BUILD.md').text, /features\//);
});

test('feature-run resolves a frozen handover folder as its registry (fixture adapter, no browser)', async () => {
  const FX = path.join(__dirname, 'fixtures', 'feature-run');
  const text = fs.readFileSync(path.join(FX, 'registry', 'features', 'orders-export.yaml'), 'utf8');
  const p = plan({ features: [{ path: 'features/orders-export.yaml', text }], ui: ui([spec('orders')]) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'handover-features-'));
  try {
    for (const f of p.files) { const to = path.join(dir, f.path.replace(/^handovers\/[^/]+\//, '')); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, f.text); }
    assert.ok(fs.existsSync(path.join(dir, 'ui', 'specs', 'orders.json')), 'the feature screen resolves to its spec');
    // A handover does not carry verify.ready (it is run config, not design): whoever runs the journeys supplies designc.json beside it.
    fs.copyFileSync(path.join(FX, 'registry', 'designc.json'), path.join(dir, 'designc.json'));
    const loaded = FeatureRun.loadFeatures(dir);
    assert.deepEqual(loaded.map(l => [l.id, l.problems]), [['orders-export', []]]);
    const out = [], err = [];
    const code = await FeatureRun.main(['--registry', dir, '--feature', 'all', '--adapter', `fixture:${path.join(FX, 'app.json')}`], { log: s => out.push(s), err: s => err.push(s) });
    assert.equal(code, 0, out.concat(err).join('\n'));
    assert.match(out.join('\n'), /orders-export: pass/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
