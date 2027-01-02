// d.duration, several runs of one job, the four-way comparison (runtime/duration.js, runs.js, fourways.js). Pure, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const Engine = require('../renderer/runtime/engine.js');
const D = require('../renderer/runtime/duration.js');
const R = require('../renderer/runtime/runs.js');
const F4 = require('../renderer/runtime/fourways.js');

const read = d => fs.readFileSync(path.join(__dirname, '..', 'fixtures', d, 'model', 'workspace.dsl'), 'utf8');
const DSL = read('play-duration-registry'), OLD = read('play-job-registry');
const load = dsl => { const m = Core.parse(dsl); assert.deepEqual(m.errors, []); return Runtime.load({ model: m }); };

test('an arrow with d.duration 20..90 takes 20 to 90 s plus the rest of the path; a quick read keeps its own time', () => {
  const rt = load(DSL), q = rt.call('quote');
  assert.equal(q.L, 55040);
  const a = rt.action({ from: 'ui', items: 1 });
  assert.ok(a.minMs >= 20000 && a.minMs < 21000 && a.maxMs >= 90000 && a.maxMs < 91000);
  const quick = rt.action({ from: 'rates', items: 1 });
  assert.equal(quick.maxMs, quick.minMs); assert.ok(quick.ms < 1000);
});

test('the call is not cut at 5 s and the screen says "over 5 s" only at the ceiling', () => {
  assert.equal(D.latText(5000, 5000), 'over 5 s');
  assert.equal(D.latText(1200, 5000), '1,200 ms');
  assert.ok(load(DSL).call('quote').L > Engine.MAXMS);
});

test('d.timeout is checked against the longest duration', () => {
  const rt = load(DSL.replace('"d.timeout" "120000"', '"d.timeout" "60000"'));
  const find = r => r.graph.edges.find(x => x.duration);
  assert.equal(rt.callMax(find(rt)), 90000);
  assert.ok(rt.callMax(find(rt)) > 60000 && rt.callMax(find(rt)) < 120000);
});

test('a person waiting on a sync call that can take over 10 s gets an advisory that suggests push', () => {
  const f = load(DSL).findings().filter(x => /push/.test(x.text || x));
  assert.ok(f.length >= 1);
  assert.ok(!load(OLD).findings().some(x => /d\.notify push/.test(x.text || x)));
});

test('two runs overlap; the second does not reset the first; a run with no room waits', () => {
  const s = {};
  R.add(s, 60, 2); R.tick(s, 20, 2); R.add(s, 60, 2);
  assert.equal(s.runLeft, 40);
  assert.equal(R.running(s), 2);
  R.add(s, 60, 2);
  assert.equal(R.waiting(s), 1);
  assert.equal(R.text(s), '2 running, 1 waiting');
  R.tick(s, 40, 2);
  assert.equal(R.waiting(s), 0);
  assert.equal(R.text({ runLeft: 5 }), '');
});

test('startRun twice on the job keeps both runs', () => {
  const rt = load(DSL);
  assert.equal(rt.startRun('rebuild'), true);
  const first = rt.state.s.rebuild.runLeft;
  rt.startRun('rebuild');
  assert.ok(R.running(rt.state.s.rebuild) + R.waiting(rt.state.s.rebuild) === 2);
  assert.ok(rt.state.s.rebuild.runLeft <= first);
});

test('the job takes its run time from d.duration', () => {
  const j = load(DSL).job();
  assert.equal(j.minS, 20); assert.equal(j.maxS, 90);
  assert.equal(D.span(20, 90), '20 to 90 s');
});

test('the four versions show the same calculation time and differ in how long the person is held', () => {
  const t = F4.compare(load(DSL), { id: 'rebuild' }), row = k => t.rows.find(r => r.key === k).cells;
  assert.equal(t.cols.length, 4);
  const calc = row('calc');
  assert.ok(calc.every(c => c.minS === 20 && c.maxS === 90));
  const blocked = row('blocked');
  assert.ok(blocked[0] > blocked[3]);
  assert.match(F4.html(load(DSL), { id: 'rebuild' }), /equally long in all four/);
});

test('a design without the new properties is unchanged', () => {
  const rt = load(OLD);
  assert.equal(D.ms(null), null);
  assert.ok(!rt.graph.edges.some(e => e.duration));
  assert.ok(rt.call('importRun') === undefined || rt.call('importRun').L <= Engine.MAXMS);
});

test('an arrow with d.duration says how long it takes on the canvas; one without says nothing of it', () => {
  const Overlay = require('../renderer/runtime/overlay.js');
  const rt = load(DSL), ov = Overlay.collect(rt, { rows: 1 });
  const slow = rt.graph.edges.find(e => e.src === 'quote' && e.dst === 'wh'), quick = rt.graph.edges.find(e => e.src === 'rates' && e.dst === 'wh');
  assert.match(ov.edges[slow.id].label, /takes 20 to 90 s/);
  assert.doesNotMatch(ov.edges[quick.id].label, /takes/);
});
