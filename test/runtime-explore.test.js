// The explorer (renderer/runtime/explore.js): the worst case the model allows, from what the model says. Pure, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const Ex = require('../renderer/runtime/explore.js');

const FX = path.join(__dirname, '..', 'fixtures', 'play-rows-registry');
const DSL = fs.readFileSync(path.join(FX, 'model', 'workspace.dsl'), 'utf8');
const SCEN = [{ id: 'QAS-drop-500-rows', artifact: 'Clerk', attribute: 'performance', measure: { metric: 'latency', op: '<=', value: 3, unit: 's', items: 500 } }];
const explore = dsl => { const m = Core.parse(dsl); assert.deepEqual(m.errors, []); return Ex.run(Runtime.load({ model: m, scenarios: SCEN })); };
const withSched = s => DSL.replace('nightly = container "Nightly Order Import" "Reloads the order history; runs 5 to 10 minutes" "Scheduled job"', `nightly = container "Nightly Order Import" "Reloads the order history; runs 5 to 10 minutes" "Scheduled job" { properties { "d.schedule" "${s}" } }`);
const sc = r => r.rows.find(x => x.key === 'sc:QAS-drop-500-rows');

test('a job with no schedule: the overlap is the worst case, and the gap is reported', () => {
  const r = explore(DSL), w = sc(r);
  assert.equal(w.status, 'bad');
  assert.ok(w.conditions.jobs.some(j => j.name === 'Nightly Order Import' && j.slots === 8), w.text);
  assert.ok(w.value > 3000);
  assert.ok(r.unknowns.some(u => /Nightly Order Import has no d\.schedule/.test(u)));
  assert.ok(r.rows.some(x => x.status === 'unknown' && /no d\.schedule/.test(x.text)));
});
test('daily 02:00 with a clerk active 08:00-18:00: no overlap, the unknown clears', () => {
  const r = explore(withSched('daily 02:00')), w = sc(r);
  assert.ok(!w.conditions.jobs.length, w.text);
  assert.ok(!r.unknowns.some(u => /Nightly Order Import/.test(u)));
});
test('every 1h: the overlap is found at a job start', () => {
  const w = sc(explore(withSched('every 1h')));
  assert.ok(w.conditions.jobs.length, w.text);
  assert.equal(w.conditions.t % 60, 0);
});
test('the first use of the warehouse after the quiet night is cold, at the window opening', () => {
  const w = sc(explore(withSched('daily 02:00')));
  assert.deepEqual(w.conditions.cold, ['Orders Warehouse']);
  assert.equal(w.conditions.timeText, '08:00');
});
test('the rows range is explored to its maximum', () => {
  const r = explore(DSL);
  assert.ok(r.stats.rows.includes(5000) && r.stats.rows.includes(500));
  assert.ok(r.rows.some(x => /5,000 rows/.test(x.text) && x.status === 'unknown'));
});
test('bounded and deterministic', () => {
  const a = explore(DSL), b = explore(DSL);
  assert.ok(a.stats.evaluations <= Ex.MAX_EVAL);
  assert.deepEqual(a.rows.map(x => x.text), b.rows.map(x => x.text));
});
test('a cold warehouse is resumed once per drop, not once per row', () => {
  const w = sc(explore(withSched('daily 02:00')));
  assert.deepEqual(w.conditions.cold, ['Orders Warehouse']);
  // warm: 500 × (300 ms + 5 ms) = 152.5 s plus the API; cold adds the 2 s resume once
  assert.ok(w.value > 160000 && w.value < 180000, w.text);
});
const SCEN2 = [...SCEN, { id: 'QAS-told-after-job', artifact: 'Nightly Order Import', attribute: 'responsiveness', measure: { metric: 'notification delay after the job ends', op: '<=', value: 5, unit: 's' } }];
const explore2 = dsl => { const m = Core.parse(dsl); assert.deepEqual(m.errors, []); return Ex.run(Runtime.load({ model: m, scenarios: SCEN2 })); };
const told = r => r.rows.find(x => x.key === 'sc:QAS-told-after-job');
test('a check on a job applies only if someone is around when it ends', () => {
  const away = told(explore2(withSched('daily 02:00')));
  assert.equal(away.status, 'ok'); assert.ok(away.notApplicable);
  assert.match(away.text, /does not apply · Nightly Order Import ends at 02:\d\d, when Clerk is away \(active 08:00-18:00\)/);
  const hourly = told(explore2(withSched('every 1h')));
  assert.equal(hourly.status, 'bad'); assert.equal(hourly.conditions.timeText, '08:00');
  assert.equal(told(explore2(DSL)).status, 'bad');
});

test('a window that wraps midnight is two segments, for d.active and d.peak', () => {
  const night = DSL.replace('"d.active" "08:00-18:00"', '"d.active" "22:00-06:00"\n        "d.peak" "x3 23:00-01:00"');
  const r = explore(night), clerk = r.timeline.sources.find(s => s.name === 'Clerk');
  assert.deepEqual(clerk.segs, [[1320, 1440], [0, 360]]);
  assert.deepEqual(r.timeline.peaks.map(k => [k.from, k.to]), [[1380, 1440], [0, 60]]);
  assert.ok(r.timeline.sources.every(s => s.segs.every(([a, b]) => b > a)), 'no inverted segment');
});
test('rowsList ends when a pass removes nothing (12 scenarios with distinct item counts)', () => {
  const scen = Array.from({ length: 12 }, (_, i) => ({ id: `S${i}`, artifact: 'Clerk', measure: { items: 100 + i } }));
  const list = Ex.rowsList({ edges: [] }, scen);
  assert.ok(list.length >= 12 && list.includes(111));
});
test('a notify check on a poll edge is skipped when nobody is around as the job ends', () => {
  const r = explore(withSched('daily 02:00'));
  const nt = r.rows.filter(x => x.title === 'Told when the job ends');
  assert.ok(nt.length, 'the check is there');
  assert.ok(nt.every(x => x.notApplicable && /does not apply/.test(x.text)), nt.map(x => x.text).join('\n'));
  assert.ok(!r.rows.some(x => x.status === 'unknown' && /Told when the job ends.*08:00/.test(x.text)));
});
const demand = (noActive) => withSched('on demand').replace('    nightly -> wh "Loads order history"', '    nightly -> wh "Loads order history"\n    ui -> nightly "Starts the import"').replace(noActive ? '"d.active" "08:00-18:00"' : '\0', '"d.x" "1"');
const jobOcc = dsl => Ex.world(Runtime.load({ model: Core.parse(dsl), scenarios: SCEN })).jobs.find(j => j.name === 'Nightly Order Import').occ;
test('an on-demand job can run while a person who reaches it is active', () => {
  assert.deepEqual(jobOcc(demand(false)), [[480, 1080]]);
});
test('an on-demand job reached by someone with no d.active can run any time', () => {
  assert.deepEqual(jobOcc(demand(true)), [[0, Ex.DAY]]);
});
