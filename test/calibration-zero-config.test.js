// Calibration without hand configuration: exports in telemetry/ are detected by shape, telemetry names are read per source, and names are
// matched to elements that have no d.telemetry.* property yet. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const Map_ = require('../renderer/calibration/mapping.js');
const Snow = require('../renderer/calibration/snowflake.js');
const AppI = require('../renderer/calibration/appinsights.js');
const NR = require('../renderer/calibration/newrelic.js');
const Io = require('../calibration-io.js');

const TEL = path.join(__dirname, '..', 'sample-registry', 'telemetry');
const SNOW = path.join(TEL, 'snowflake-query-history-sample.json'), APPI = path.join(TEL, 'appinsights-sample.json'), NRS = path.join(TEL, 'newrelic-spans-sample.json');
const FIX = path.join(__dirname, '..', 'fixtures', 'calibration-detect');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dc-zc-'));
function folder(files) {
  const root = tmp(); fs.mkdirSync(path.join(root, 'telemetry'));
  for (const [n, src] of Object.entries(files)) fs.writeFileSync(path.join(root, 'telemetry', n), typeof src === 'string' && fs.existsSync(src) ? fs.readFileSync(src) : src);
  return root;
}

test('detect: each export is recognised by shape, an unknown file gets a note', () => {
  const d = Io.detect(FIX);
  assert.deepEqual(Object.fromEntries(Object.entries(d.found).map(([k, v]) => [k, v.file])), { snowflake: 'telemetry/snowflake-query-history-sample.json', appinsights: 'telemetry/appinsights-sample.json', newrelic: 'telemetry/newrelic-spans-sample.json' });
  assert.deepEqual(d.notes, ['telemetry/other.json: not a Snowflake, App Insights or New Relic export']);
});

test('detect: a bare array of rows, {rows}, an NRQL results export, and near misses', () => {
  const root = folder({ 'a.json': JSON.stringify([{ QUERY_ID: 'q' }]), 'b.json': '[]', 'c.json': JSON.stringify([{ a: 1 }]), 'd.json': '{not json' });
  const d = Io.detect(root);
  assert.deepEqual(Object.keys(d.found), ['snowflake']);   // [] and [{a:1}] are not span exports
  assert.equal(d.notes.filter(n => /not a Snowflake/.test(n)).length, 2);
  assert.ok(d.notes.some(n => /^telemetry\/d\.json: skipped/.test(n)));
  const r2 = folder({ 'x.json': JSON.stringify({ rows: [{ WAREHOUSE_NAME: 'W' }] }), 'y.json': JSON.stringify({ results: [{ events: [{ 'service.name': 's', 'span.kind': 'server' }] }] }) });
  assert.deepEqual(Object.keys(Io.detect(r2).found).sort(), ['newrelic', 'snowflake']);
  assert.deepEqual(Io.detect(tmp()), { found: {}, notes: [] });   // no telemetry folder
});

test('detect: two of one source, the most recently modified wins and the note names the other', () => {
  const root = folder({ 'old.json': SNOW, 'new.json': SNOW });
  fs.utimesSync(path.join(root, 'telemetry', 'old.json'), new Date('2026-01-01'), new Date('2026-01-01'));
  fs.utimesSync(path.join(root, 'telemetry', 'new.json'), new Date('2026-02-01'), new Date('2026-02-01'));
  const d = Io.detect(root);
  assert.equal(d.found.snowflake.file, 'telemetry/new.json');
  assert.ok(d.notes.some(n => n.includes('telemetry/old.json') && /ignoring/.test(n)));
});

test('detect: a file that is a symlink pointing outside the folder is skipped with a note', () => {
  const root = folder({ 'ok.json': SNOW });
  const out = tmp(); fs.copyFileSync(APPI, path.join(out, 'ai.json'));
  fs.symlinkSync(path.join(out, 'ai.json'), path.join(root, 'telemetry', 'linked.json'));
  const d = Io.detect(root);
  assert.deepEqual(Object.keys(d.found), ['snowflake']);
  assert.ok(d.notes.some(n => n.startsWith('telemetry/linked.json: skipped')));
});

test('load: sources are the configured ones plus the detected ones, notes come along', () => {
  const root = folder({ 'q.json': SNOW, 'z.json': '{"x":1}' });
  const l = Io.load(root, { calibration: { appinsights: { sampleFile: 'telemetry/none.json' } } });
  assert.deepEqual(l.sources.sort(), ['appinsights', 'snowflake']);
  assert.equal(l.notes.length, 1);
  assert.deepEqual(Io.load(root, {}).sources, ['snowflake']);
});

test('refresh: a detected export works with no designc.json block; a configured sampleFile beats detection; neither says where to put one', async () => {
  const root = folder({ 'detected.json': SNOW });
  const els = [{ key: 'wh', kind: 'snowflake', name: 'Warehouse', props: { 'd.telemetry.warehouse': 'PRICING_WH' } }];
  const r = await Io.refresh(root, {}, 'snowflake', els);
  assert.equal(r.error, undefined); assert.equal(r.file.source.file, 'detected.json');
  fs.writeFileSync(path.join(root, 'telemetry', 'chosen.json'), fs.readFileSync(SNOW));
  const r2 = await Io.refresh(root, { calibration: { snowflake: { sampleFile: 'telemetry/chosen.json' } } }, 'snowflake', els);
  assert.equal(r2.file.source.file, 'chosen.json');
  const none = await Io.refresh(tmp(), {}, 'newrelic', els);
  assert.equal(none.error, 'No newrelic export: put one in telemetry/ or set designc.json calibration.newrelic.sampleFile');
});

test('refresh returns suggestions computed from the source names and the elements, and writes none of them', async () => {
  const root = folder({ 'q.json': SNOW });
  const els = [{ key: 'pricingWh', kind: 'snowflake', name: 'Warehouse', props: {} }, { key: 'importRun', kind: 'job', name: 'Import Run', props: {} }];
  const r = await Io.refresh(root, {}, 'snowflake', els);
  assert.deepEqual(r.suggest.suggestions.map(s => [s.field, s.value, s.key, s.prop]), [['warehouse', 'PRICING_WH', 'pricingWh', 'd.telemetry.warehouse'], ['queryTag', 'import-run', 'importRun', 'd.telemetry.query_tag']]);
  assert.ok(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, 'play/calibration/snowflake.json'), 'utf8'))).includes('suggest'));
});

test('names: what each source saw, with counts', () => {
  const rows = JSON.parse(fs.readFileSync(SNOW, 'utf8')).rows || JSON.parse(fs.readFileSync(SNOW, 'utf8'));
  const sn = Snow.names(rows);
  assert.ok(sn.some(n => n.field === 'warehouse' && n.value === 'PRICING_WH' && n.count > 1));
  assert.ok(sn.some(n => n.field === 'queryTag' && n.value === 'import-run'));
  assert.ok(sn.every(n => n.value !== ''));
  const ai = AppI.names(JSON.parse(fs.readFileSync(APPI, 'utf8')));
  assert.ok(ai.some(n => n.field === 'service' && n.value === 'pricing-api'));
  assert.ok(ai.some(n => n.field === 'api' && n.value === 'quotes-api'));
  const nr = NR.names(JSON.parse(fs.readFileSync(NRS, 'utf8')));
  assert.ok(nr.length && nr.every(n => n.field === 'service'));
  assert.ok(nr.some(n => n.value === 'pricing-api'));
  assert.deepEqual(Snow.names([{ WAREHOUSE_NAME: '', QUERY_TAG: null }]), []);
});

const el = (key, kind, name, props = {}) => ({ key, kind, name, props });
const names = (...xs) => xs.map(([field, value, count = 1]) => ({ field, value, count }));

test('suggest: a strong match on the key or the name, a weak containment, and the d.telemetry property to set', () => {
  const r = Map_.suggest(names(['service', 'pricing-api', 5], ['warehouse', 'ORDERS_WH'], ['api', 'quotes']), [el('pricingApi', 'service', 'Orders API'), el('wh', 'snowflake', 'Orders WH'), el('gw', 'apim', 'Quotes API gateway')]);
  assert.deepEqual(r.suggestions, [
    { field: 'service', value: 'pricing-api', key: 'pricingApi', prop: 'd.telemetry.service', strength: 'strong', count: 5 },
    { field: 'warehouse', value: 'ORDERS_WH', key: 'wh', prop: 'd.telemetry.warehouse', strength: 'strong', count: 1 },
    { field: 'api', value: 'quotes', key: 'gw', prop: 'd.telemetry.apim.api', strength: 'weak', count: 1 },
  ]);
  assert.deepEqual(r.unsure, []);
});

test('suggest: a weak match needs the shorter side to be 4 characters', () => {
  assert.deepEqual(Map_.suggest(names(['service', 'api']), [el('pricingApi', 'service', 'Pricing')]).suggestions, []);
  assert.equal(Map_.suggest(names(['service', 'pricing']), [el('pricingApi', 'service', 'Pricing API')]).suggestions[0].strength, 'weak');
});

test('suggest: a kind that does not fit is skipped', () => {
  assert.deepEqual(Map_.suggest(names(['warehouse', 'PRICING_WH']), [el('pricingWh', 'service', 'Pricing WH')]), { suggestions: [], unsure: [] });
  assert.deepEqual(Map_.suggest(names(['queryTag', 'import-run']), [el('importRun', 'snowflake', 'Import Run')]).suggestions, []);
});

test('suggest: a name an element already claims, and an element that already has the field, are left alone', () => {
  const claimed = [el('a', 'service', 'Pricing', { 'd.telemetry.service': 'pricing' }), el('pricing', 'service', 'Pricing Copy')];
  assert.deepEqual(Map_.suggest(names(['service', 'pricing']), claimed).suggestions, []);
  assert.deepEqual(Map_.suggest(names(['service', 'pricing-api']), [el('pricingApi', 'service', 'x', { 'd.telemetry.service': 'other' })]).suggestions, []);
});

test('suggest: two equally good elements are listed as unsure, not picked; a best match beats a weaker one', () => {
  const r = Map_.suggest(names(['service', 'pricing']), [el('pricing', 'service', 'Pricing service'), el('pricingWorker', 'worker', 'Pricing worker')]);
  assert.deepEqual(r.suggestions.map(s => s.key), ['pricing']);   // the strong one wins over the weak
  const amb = Map_.suggest(names(['service', 'pricing']), [el('pricingApi', 'service', 'Pricing API'), el('pricingWorker', 'worker', 'Pricing worker')]);
  assert.deepEqual(amb, { suggestions: [], unsure: [{ field: 'service', value: 'pricing', keys: ['pricingApi', 'pricingWorker'] }] });
});

test('suggest: two names that pick the same element for one field are both unsure', () => {
  const r = Map_.suggest(names(['service', 'pricing-api'], ['service', 'pricingapi-v2']), [el('pricingApi', 'service', 'Pricing API')]);
  assert.equal(r.suggestions.length, 0); assert.equal(r.unsure.length, 2);
});
