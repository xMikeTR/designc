// Screens fed by the model (renderer/runtime/screens.js): the states a bound screen goes through, worked out from the runtime. Pure, so no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const Screens = require('../renderer/runtime/screens.js');

const FX = path.join(__dirname, '..', 'fixtures', 'play-rows-registry');
const DSL = fs.readFileSync(path.join(FX, 'model', 'workspace.dsl'), 'utf8');
const SCEN = [{ id: 'QAS-drop-500-rows', artifact: 'Clerk', attribute: 'performance', measure: { metric: 'latency', op: '<=', value: 3, unit: 's', items: 500 } }];
const play = (dsl, secs = 5, over, jobs = false) => {
  const m = Core.parse(dsl); assert.deepEqual(m.errors, []);
  const rt = Runtime.load({ model: m, scenarios: SCEN, overrides: over }); if (jobs) rt.startRuns();
  for (let i = 0; i < secs / Runtime.DT; i++) rt.step();
  return rt;
};
const bound = ref => ({ source: { relationship: ref }, states: { loading: { initial: true, pending: ['orders'] }, ready: {} } });
const IMPORT = 'Orders UI -> Orders API: Imports one dropped row';

test('per-row import: loading for the modelled 168 s, then ready; the screen rests on loading', () => {
  const rt = play(DSL), tl = Screens.timeline(rt, bound(IMPORT), { rows: 500 });
  assert.deepEqual(tl.steps.map(s => s.kind), ['loading', 'ready']);
  assert.ok(tl.steps[0].ms > 160000 && tl.steps[0].ms < 175000, String(tl.steps[0].ms));
  const h = Screens.headline(tl);
  assert.equal(h.kind, 'loading');
  assert.match(Screens.chip(tl, h), /^loading · 16\d s$/);
  assert.equal(tl.risk.kind, 'error');                       // 500 calls: one of them failing is likely
  assert.ok(tl.risk.p > 0.5, String(tl.risk.p));
  assert.match(Screens.riskChip(tl), /^or error · \d+ % of runs$/);
  assert.deepEqual(Screens.missing(tl, bound(IMPORT)).map(x => x.kind), ['error']);
});

test('d.calls once: ready after about 2.9 s', () => {
  const rt = play(DSL.replace(/("d\.calls"\s+)"per-item"/, '$1"once"')), tl = Screens.timeline(rt, bound(IMPORT), { rows: 500 });
  const h = Screens.headline(tl);
  assert.equal(h.kind, 'ready');
  assert.match(Screens.chip(tl, h), /^ready after 2\.\d s$/);
  assert.ok(tl.risk && tl.risk.p < 0.1, String(tl.risk && tl.risk.p));                   // one call: it can still fail, so the screen still wants an error state
});

test('the relationship resolves by id, "From -> To: description", description or "From -> To"', () => {
  const rt = play(DSL), rel = Screens.resolve(rt, IMPORT);
  for (const ref of [rel.id, 'Imports one dropped row', IMPORT]) assert.equal(Screens.resolve(rt, ref).id, rel.id);
  assert.equal(Screens.resolve(rt, 'Orders UI -> Orders API').src, rel.src);
  assert.equal(Screens.resolve(rt, 'nope'), null);
  const tl = Screens.timeline(rt, bound('nope'));
  assert.equal(tl.edge, null); assert.match(tl.reason, /no relationship/);
  assert.equal(Screens.timeline(rt, { states: {} }), null);
});

test('a gateway over its rate limit ends in the error state, named 429', () => {
  const dsl = `workspace { model {
u = person "U" { properties { "d.rps" "200" } }
s = softwareSystem "S" {
  gw = container "Gateway" "" "Azure API Management"
  a = container "A" "" ""
}
u -> gw "calls"
gw -> a "Lists orders"
} }`;
  const m = Core.parse(dsl), id = [...m.elements.values()].find(e => e.name === 'U').id;
  const rt = play(dsl, 30, { [id]: { rps: 200 } });
  const tl = Screens.timeline(rt, bound('Lists orders'), { rows: 1 }), mid = Screens.timeline(rt, bound('calls'), { rows: 1 });
  const hit = [tl, mid].find(x => x && x.final === 'error');
  assert.ok(hit, JSON.stringify([tl && tl.steps, mid && mid.steps]));
  assert.match(hit.reason, /429 from Gateway/);
});

test('a d.notify relationship waits out the run, says the window must stay open, then is told', () => {
  const rt = play(DSL, 5, undefined, true), tl = Screens.timeline(rt, bound('Asks whether the import is done'));
  assert.deepEqual(tl.steps.map(s => s.kind), ['waiting', 'ready']);
  assert.equal(tl.mustStayOpen, true);
  assert.match(Screens.chip(tl, Screens.headline(tl)), /^waiting · 7\.5 min · keep this window open$/);
  assert.match(Screens.chip(tl, tl.steps[1]), /^told after /);
});

test('state kinds come from the spec data, and missing() names what the screen does not design', () => {
  const spec = bound(IMPORT);
  assert.equal(Screens.stateKind(spec, 'loading'), 'loading');
  assert.equal(Screens.stateKind({ states: { x: { failed: ['a'] } } }, 'x'), 'error');
  assert.equal(Screens.stateKind({ states: { oops: {} } }, 'oops'), 'ready');
  assert.equal(Screens.stateFor(spec, 'ready'), 'ready');
  assert.equal(Screens.stateFor(spec, 'error'), null);
  const tl = { steps: [{ kind: 'loading' }, { kind: 'error' }], reason: '429 from Gateway' };
  const miss = Screens.missing(tl, spec);
  assert.deepEqual(miss.map(x => x.kind), ['error']);
  assert.match(miss[0].why, /429 from Gateway/);
});

test('the play-through takes at most 5 s however long the modelled wait', () => {
  const rt = play(DSL), tl = Screens.timeline(rt, bound(IMPORT), { rows: 500 }), sc = Screens.schedule(tl);
  const total = sc.reduce((a, s) => a + s.realMs, 0);
  assert.ok(total <= 5000 && total > 0, String(total));
  assert.ok(Screens.schedule(null).length === 0);
});

test('screensFor finds the specs a canvas edge or node feeds', () => {
  const rt = play(DSL), rel = Screens.resolve(rt, IMPORT), specs = { a: bound(IMPORT), b: { states: {} } };
  assert.deepEqual(Screens.screensFor(rt, specs, { type: 'edge', id: rel.id }), ['a']);
  assert.deepEqual(Screens.screensFor(rt, specs, { type: 'node', id: rel.dst }), ['a']);
  assert.deepEqual(Screens.screensFor(rt, specs, { type: 'node', id: rel.src }), []);
});

test('source is a draft-only key: checkDraft accepts it, setSource and addState keep the draft valid', () => {
  const Mockup = require('../renderer/mockup.js'), MockupEdit = require('../renderer/mockup-edit.js'), Ui = require('../renderer/ui.js');
  const base = JSON.parse(fs.readFileSync(path.join(FX, 'mockups', 'import-orders', 'spec.json'), 'utf8'));
  const okd = s => { const r = Mockup.checkDraft('import-orders', s, Ui); assert.ok(!r.error, r.error); return r; };
  okd(base);
  assert.ok(Mockup.checkDraft('import-orders', { ...base, source: { relationship: '' } }, Ui).error);
  assert.equal(Mockup.specFor(base, { screen: 'import-orders', element: 'Orders UI' }).source, undefined);
  const noSource = MockupEdit.setSource(base, '').spec; assert.equal(noSource.source, undefined);
  const err = MockupEdit.addState(base, 'error'); okd(err.spec);
  assert.deepEqual(err.spec.states.error.failed, Object.keys(base.data));
  assert.ok(MockupEdit.addState(err.spec, 'error').error);
  okd(MockupEdit.addState(base, 'waiting').spec); okd(MockupEdit.addState(base, 'empty').spec);
  assert.equal(Screens.stateFor(err.spec, 'error'), 'error');
});

// ---- the run started from the screen ----
const JOBDIR = path.join(__dirname, '..', 'fixtures', 'play-job-registry');
const JOBDSL = fs.readFileSync(path.join(JOBDIR, 'model', 'workspace.dsl'), 'utf8');
const JOBSPEC = JSON.parse(fs.readFileSync(path.join(JOBDIR, 'mockups', 'import-run', 'spec.json'), 'utf8'));
const jobTl = (dsl = JOBDSL, spec = JOBSPEC) => Screens.timeline(Runtime.load({ model: Core.parse(dsl), scenarios: [] }), spec, {});

test('a relationship that starts a job: waiting for the run, then told; job as plain data', () => {
  const tl = jobTl();
  assert.deepEqual(tl.steps.map(s => s.kind), ['waiting', 'ready']);
  assert.equal(tl.mustStayOpen, true);
  assert.equal(tl.job.id, 'importRun'); assert.equal(tl.job.meanS, 450); assert.equal(tl.job.interval, 10); assert.equal(tl.job.polls, 45);
  assert.equal(tl.job.starter, 'Clerk'); assert.ok(tl.job.heldS > 450);
  assert.deepEqual({ mode: tl.job.alt.mode, open: tl.job.alt.mustStayOpen, held: tl.job.alt.heldS }, { mode: 'push', open: false, held: 0 });
  assert.equal(JSON.stringify(tl.job), JSON.stringify(JSON.parse(JSON.stringify(tl.job))));
  assert.equal(Screens.missing(tl, JOBSPEC).length, 0);
});

test('the notify relationship gets the same job; a call without a job has none', () => {
  const tl = jobTl(JOBDSL, { source: { relationship: 'Orders UI -> Gateway: Asks whether the import is done' } });
  assert.equal(tl.job && tl.job.id, 'importRun');
  const plain = Screens.timeline(play(DSL), bound(IMPORT), { rows: 5 });
  assert.equal(plain.job, null);
});

test('running: waiting with polls on the model clock, then told', () => {
  const tl = jobTl(), at = s => Screens.running(tl, s);
  assert.equal(at(0).kind, 'waiting'); assert.equal(at(0).pollsSoFar, 0); assert.equal(at(0).leftS, 450);
  assert.equal(at(144).text, 'waiting · 2.4 of 7.5 min · poll 14 · keep this window open');
  assert.equal(at(144).pollsSoFar, 14); assert.equal(at(144).leftS, 306);
  assert.equal(at(452).kind, 'waiting'); assert.match(at(452).text, /ended, not told yet/);
  assert.equal(at(470).kind, 'ready'); assert.equal(at(470).text, 'told after 7.7 min');
  assert.equal(Screens.running(null, 5), null);
});

test('altChip says the other way: push closes the window, poll keeps it open', () => {
  assert.equal(Screens.altChip(jobTl()), 'as push: window can close · told 55 ms after it ends');
  assert.equal(Screens.altChip(jobTl(JOBDSL.replace('"d.notify" "poll"', '"d.notify" "push"'))), 'as poll: keep this window open · told ≤ 10 s after it ends');
  assert.equal(Screens.altChip(null), '');
});
