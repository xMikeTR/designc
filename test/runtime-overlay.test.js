// The Play overlay (renderer/runtime/overlay.js): what is written on the canvas, which checks become marks, and how a fork's changes are counted. Pure, so no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const Overlay = require('../renderer/runtime/overlay.js');

const FX = path.join(__dirname, '..', 'fixtures', 'play-rows-registry');
const DSL = fs.readFileSync(path.join(FX, 'model', 'workspace.dsl'), 'utf8');
const SCEN = [
  { id: 'QAS-drop-500-rows', artifact: 'Clerk', attribute: 'performance', measure: { metric: 'latency', op: '<=', value: 3, unit: 's', items: 500 } },
  { id: 'QAS-told-after-job', artifact: 'Nightly Order Import', attribute: 'performance', measure: { metric: 'notify delay', op: '<=', value: 5, unit: 's' } },
];
const play = (dsl, secs = 5, jobs = false) => {
  const m = Core.parse(dsl); assert.deepEqual(m.errors, []);
  const rt = Runtime.load({ model: m, scenarios: SCEN }); if (jobs) rt.startRuns();
  for (let i = 0; i < secs / Runtime.DT; i++) rt.step();
  return { rt, m, ov: Overlay.collect(rt, { rows: 500 }) };
};
const idOf = (m, name) => [...m.elements.values()].find(e => e.name === name).id;
const relId = (m, desc) => m.rels.find(r => r.description === desc).id;
const IMPORT = 'Imports one dropped row';

test('a per-item edge reads "x500 calls" with its time, and is marked not met', () => {
  const { m, ov } = play(DSL), e = ov.edges[relId(m, IMPORT)];
  assert.match(e.label, /×500 calls · 16\d s/);
  assert.equal(e.mark.status, 'bad');
  assert.equal(e.mark.glyph, '✗');
  assert.equal(ov.nodes[idOf(m, 'Clerk')].mark.status, 'bad');   // the scenario's artifact
});

test('a job shows the slots it holds and who holds them', () => {
  const { m, ov } = play(DSL, 5, true), lines = ov.nodes[idOf(m, 'Orders Warehouse')].lines.map(l => l.text).join(' | ');
  assert.match(lines, /\d+\/\d+ slots/);
  assert.match(lines, /held by Nightly Order Import/);
  assert.ok(ov.nodes[idOf(m, 'Nightly Order Import')].lines.some(l => /running/.test(l.text)));
});

test('d.calls once clears the mark: the scenario is met and the time is seconds', () => {
  const { m, ov } = play(DSL.replace(/("d\.calls"\s+)"per-item"/, '$1"once"'));
  assert.equal(ov.nodes[idOf(m, 'Clerk')].mark.status, 'ok');
  assert.equal(ov.nodes[idOf(m, 'Clerk')].mark.glyph, '✓');
  const e = ov.edges[relId(m, IMPORT)];
  assert.ok(!e.mark || e.mark.status !== 'bad');
  assert.doesNotMatch(e.label, /×500/);
});

test('what the model does not say is ? and not a pass: no scenario, no verdict', () => {
  const { m, ov } = (() => { const m = Core.parse(DSL), rt = Runtime.load({ model: m, scenarios: [] }); rt.startRuns(); rt.step(); return { m, ov: Overlay.collect(rt, { rows: 500 }) }; })();
  assert.equal(ov.edges[relId(m, IMPORT)].mark.status, 'unknown');                         // a per-item edge no scenario covers
  assert.equal(ov.edges[relId(m, 'Asks whether the import is done')].mark.status, 'unknown');   // a poll edge with no notify scenario
  assert.ok(ov.checks.every(c => c.status !== 'ok'));
});

test('the same marks come out of the same run: collect is deterministic', () => {
  const a = play(DSL).ov, b = play(DSL).ov;
  assert.deepEqual(a.checks.map(c => [c.key, c.status]), b.checks.map(c => [c.key, c.status]));
});

test('forkDiff counts the lines that changed, per file', () => {
  assert.deepEqual(Overlay.forkDiff({ a: 'x\ny' }, { a: 'x\ny' }), { count: 0, files: [] });
  assert.equal(Overlay.forkDiff({ a: 'x\ny\nz' }, { a: 'x\nY\nz' }).count, 1);
  assert.equal(Overlay.forkDiff({ a: '1\n2', b: 'q' }, { a: '1\n2\n3\n4', b: '' }).count, 3);   // two lines added to a, one changed in b
  assert.deepEqual(Overlay.forkDiff({ a: 'x' }, { a: 'x' }).files, []);
});

test('the popover for a per-item edge carries the sweep and the before/after of a pinned baseline', () => {
  const { rt, m, ov } = play(DSL), t = { type: 'edge', id: relId(m, IMPORT) };
  const html = Overlay.popoverHtml(rt, t, ov, { rows: 500 });
  assert.match(html, /id="plCurve"/); assert.match(html, /500 rows/);
  const fixed = play(DSL.replace(/("d\.calls"\s+)"per-item"/, '$1"once"'));
  const html2 = Overlay.popoverHtml(fixed.rt, { type: 'node', id: idOf(fixed.m, 'Clerk') }, fixed.ov, { rows: 500, base: { m: rt.metrics(), values: ov.values } });
  assert.match(html2, /before/);
});

test('a sequential chain waits out a running job once, not once per call', () => {
  const idle = play(DSL, 5, false), busy = play(DSL, 5, true);
  const a = idle.rt.action({ from: idOf(idle.m, 'Clerk'), items: 500 }), b = busy.rt.action({ from: idOf(busy.m, 'Clerk'), items: 500 });
  const left = busy.rt.state.s[idOf(busy.m, 'Nightly Order Import')].runLeft * 1000;
  assert.ok(left > 60000, 'the job is still running');
  assert.ok(b.ms > a.ms, 'it does wait');
  assert.ok(b.ms <= a.ms + left + 1000, `about the job's time left plus the idle time, not 500 times it (${b.ms} vs ${a.ms} + ${left})`);
});
