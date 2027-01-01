// Calibration slice 1b: the main-process I/O (calibration-io.js) and how the measured layer reaches the runtime (renderer/calibration/play.js).
// Synthetic data only. The engine files are not touched: the layer goes in through `overrides`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const Shape = require('../renderer/calibration/shape.js');
const CalPlay = require('../renderer/calibration/play.js');
const Io = require('../calibration-io.js');

const DSL = `workspace { model {
 u = person "User"
 s = softwareSystem "S" {
  api = container "Pricing API" "" ".NET"
  wh = container "Warehouse" "" "Snowflake" {
   properties {
    "d.telemetry.warehouse" "PRICING_WH"
    "d.latency.max" "900"
   }
  }
  job = container "Import" "" "Stored procedure" {
   properties {
    "d.kind" "job"
    "d.telemetry.query_tag" "import-run"
   }
  }
 }
 u -> api "calls"
 api -> wh "queries"
 api -> job "starts"
} }`;
const model = () => { const m = Core.parse(DSL); assert.deepEqual(m.errors, []); return m; };
const SAMPLE = path.join(__dirname, '..', 'sample-registry', 'telemetry', 'snowflake-query-history-sample.json');
const elements = () => CalPlay.elementsOf(Runtime.load({ model: model() }).graph, model());

function folder(settings) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-cal-'));
  fs.mkdirSync(path.join(root, 'telemetry'));
  fs.copyFileSync(SAMPLE, path.join(root, 'telemetry', 'rows.json'));
  return { root, settings: settings || { calibration: { snowflake: { sampleFile: 'telemetry/rows.json' } } } };
}

test('refresh: the sample rows become play/calibration/snowflake.json (atomic write, valid, returned)', async () => {
  const { root, settings } = folder();
  const r = await Io.refresh(root, settings, 'snowflake', elements());
  assert.equal(r.error, undefined, JSON.stringify(r));
  assert.equal(r.path, 'play/calibration/snowflake.json');
  const onDisk = JSON.parse(fs.readFileSync(path.join(root, r.path), 'utf8'));
  assert.deepEqual(onDisk, r.file);
  assert.ok(onDisk.elements.wh.queryTime.value > 0);
  assert.equal(fs.readdirSync(path.join(root, 'play', 'calibration')).filter(n => /tmp$/.test(n)).length, 0);
  const l = Io.load(root, settings);
  assert.deepEqual(l.files.map(f => f.name), ['snowflake.json']); assert.deepEqual(l.sources, ['snowflake']); assert.deepEqual(l.bad, []);
});

test('refresh: a sampleFile outside the folder (path, symlink) or a secret file is refused, and nothing is written', async () => {
  const { root } = folder(), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-out-'));
  fs.copyFileSync(SAMPLE, path.join(outside, 'rows.json'));
  fs.symlinkSync(outside, path.join(root, 'link'));
  fs.writeFileSync(path.join(root, '.env'), '{"rows":[]}');
  for (const sampleFile of ['../' + path.basename(outside) + '/rows.json', outside + '/rows.json', 'link/rows.json', '.env', '']) {
    const r = await Io.refresh(root, { calibration: { snowflake: { sampleFile } } }, 'snowflake', elements());
    assert.ok(r.error, sampleFile); assert.ok(!fs.existsSync(path.join(root, 'play')), sampleFile);
  }
});

test('refresh: unknown source, missing config, a bad rows file; load tolerates a broken file and reports it', async () => {
  const { root, settings } = folder();
  assert.match((await Io.refresh(root, settings, '../x', elements())).error, /unknown calibration source/);
  // no designc.json block: the export in telemetry/ is detected; with none there the error says where to put one
  assert.equal((await Io.refresh(root, {}, 'snowflake', elements())).error, undefined);
  assert.match((await Io.refresh(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-none-')), {}, 'snowflake', elements())).error, /No snowflake export: put one in telemetry\//);
  fs.writeFileSync(path.join(root, 'telemetry', 'bad.json'), '{"nope":1}');
  assert.match((await Io.refresh(root, { calibration: { snowflake: { sampleFile: 'telemetry/bad.json' } } }, 'snowflake', elements())).error, /array of rows/);
  fs.writeFileSync(path.join(root, 'telemetry', 'arr.json'), JSON.stringify(require(SAMPLE).rows));
  assert.equal((await Io.refresh(root, { calibration: { snowflake: { sampleFile: 'telemetry/arr.json' } } }, 'snowflake', elements())).error, undefined);   // a bare array works too
  fs.writeFileSync(path.join(root, 'play', 'calibration', 'other.json'), '{not json');
  const l = Io.load(root, settings);
  assert.deepEqual(l.files.map(f => f.name), ['snowflake.json']); assert.equal(l.bad.length, 1); assert.equal(l.bad[0].name, 'other.json');
  assert.deepEqual(Io.load(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-none-')), settings).files, []);
});

const file = (params, extra) => ({ version: 1, source: { kind: 'snowflake', file: 'q.json', from: '2026-09-01', to: '2026-09-28' }, elements: { wh: params }, relationships: {}, unmapped: [], ...extra });

const loadWith = (dsl, overrides) => Runtime.load({ model: Core.parse(dsl), overrides });
const resolveOn = (dsl, files, start) => { const m = Core.parse(dsl), rt0 = Runtime.load({ model: m }); return CalPlay.resolve({ graph0: rt0.graph, model: m, kinds: rt0.kinds, files: files.map((f, i) => ({ name: `f${i}.json`, file: f })), start }); };
const startOf = dsl => CalPlay.modelParams(loadWith(dsl).graph);

test('layering: measured beats the model, a sandbox edit beats the measurement, and the runtime only ever sees overrides', () => {
  const f = file({ queryTime: { value: 2.5, unit: 's', stat: 'mean', n: 70 } });
  assert.equal(loadWith(DSL).graph.byId.get('wh').params.queryTime.value, 0.9);   // the model says 900 ms
  const cal = resolveOn(DSL, [f], startOf(DSL));
  assert.deepEqual(cal.overrides, { wh: { queryTime: 2.5 } });
  assert.equal(Shape.describe(cal.provenance.wh.queryTime), 'measured from snowflake over 28 days (n=70)');
  assert.equal(Shape.describe(cal.provenance.wh.resume), 'default');
  assert.equal(loadWith(DSL, cal.overrides).graph.byId.get('wh').params.queryTime.value, 2.5);
  // the person edits d.latency.max to 700 ms in the sandbox: that value wins over the measurement, for that param only
  const edited = DSL.replace('"900"', '"700"');
  const cal2 = resolveOn(edited, [f], startOf(DSL));
  assert.equal(cal2.provenance.wh.queryTime.layer, 'sandbox');
  assert.equal(cal2.overrides.wh, undefined);
  assert.equal(loadWith(edited, cal2.overrides).graph.byId.get('wh').params.queryTime.value, 0.7);
  // no calibration: nothing is overridden
  assert.deepEqual(resolveOn(DSL, [], startOf(DSL)).overrides, {});
});

test('layering: an invalid file (unknown element, wrong unit) is ignored with its errors, a valid one still applies; unmapped is carried', () => {
  const bad = file({ queryTime: { value: 2, unit: 'ms', stat: 'mean', n: 1 } });
  const ghost = { ...file({}), elements: { nope: { queryTime: { value: 1, unit: 's', stat: 'mean', n: 1 } } } };
  const good = file({ resume: { value: 4, unit: 's', stat: 'mean', n: 9 } }, { unmapped: ['ambiguous warehouse "X": claimed by a, b'] });
  const cal = resolveOn(DSL, [bad, ghost, good], startOf(DSL));
  assert.equal(cal.bad.length, 2); assert.match(cal.bad[0].errors.join(' '), /unit/); assert.match(cal.bad[1].errors.join(' '), /not in the design/);
  assert.deepEqual(cal.overrides, { wh: { resume: 4 } });
  assert.equal(cal.unmapped.length, 1);
});

test('layering: the engine files carry no calibration (the layer is not their business): none names the calibration modules', () => {
  for (const f of ['kinds', 'engine', 'actions', 'wait', 'scenarios', 'index']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'runtime', f + '.js'), 'utf8'), /calibration\/|Calibration[A-Z]/, f);
});

test('Keep this: a measured bound param is a d.latency.max edit that says it was measured; an unbound one is a work item that stays in calibration', () => {
  const f = file({ queryTime: { value: 2.5, unit: 's', stat: 'mean', n: 70 }, callOverhead: { value: 120, unit: 'ms', stat: 'mean', n: 70 } });
  const cal = resolveOn(DSL, [f], startOf(DSL)), rt = loadWith(DSL, cal.overrides);
  assert.ok(Shape.promotable(rt.kinds, 'snowflake', 'queryTime')); assert.ok(!Shape.promotable(rt.kinds, 'snowflake', 'callOverhead'));
  const k1 = CalPlay.keep(rt, 'wh', 'queryTime', cal.provenance.wh.queryTime, Runtime.fmt);
  assert.equal(k1.type, 'edit'); assert.equal(k1.prop, 'd.latency.max'); assert.equal(k1.value, '2500');
  assert.match(k1.detail, /^Measured from snowflake over 28 days \(n=70\)\. Play: .*Approving writes d\.latency\.max 2500 on Warehouse\./);
  const k2 = CalPlay.keep(rt, 'wh', 'callOverhead', cal.provenance.wh.callOverhead, Runtime.fmt);
  assert.equal(k2.type, 'work'); assert.equal(k2.name, 'Warehouse');
  assert.match(k2.title, /^Play: Warehouse measured .*overhead.* 120 ms from snowflake over 28 days \(n=70\); the model has no property for it$/i);
  assert.match(k2.detail, /Measured, stays in calibration; add a d\.\* property only if a design decision depends on it\./);
});

test('rows: Play lists the params that are not the default, with evidence as p50/p95', () => {
  const f = file({ queryTime: { value: 2.5, unit: 's', stat: 'mean', n: 70, p50: 2, p95: 6 } });
  const cal = resolveOn(DSL, [f], startOf(DSL)), rt = loadWith(DSL, cal.overrides), rows = CalPlay.rows(cal, rt.graph, 'wh');
  assert.deepEqual(rows.map(r => [r.key, r.layer]), [['queryTime', 'calibration']]);
  assert.deepEqual(rows[0].evidence, { p50: 2, p95: 6 });
  assert.deepEqual(CalPlay.rows(cal, rt.graph, 'api'), []);
});
