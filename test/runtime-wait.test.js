// Who starts a long run and whether they are held at the screen polling for it (renderer/runtime/wait.js). Pure, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');
const Overlay = require('../renderer/runtime/overlay.js');
const Ex = require('../renderer/runtime/explore.js');

const DSL = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'play-job-registry', 'model', 'workspace.dsl'), 'utf8');
const load = dsl => { const m = Core.parse(dsl); assert.deepEqual(m.errors, []); return Runtime.load({ model: m }); };
const held = rt => Overlay.collect(rt).checks.filter(c => /^held:/.test(c.key));

test('the relationship into the job starts it and is not traffic', () => {
  const rt = load(DSL), w = rt.wait();
  assert.equal(w.startEdge.name, 'Orders API → Import Run');
  const e = rt.graph.edges.find(x => x.id === w.startEdge.id);
  assert.ok(e.starts && e.handoff);
  assert.ok(!rt.graph.live.includes(e));
});

test('the starter is the person whose path reaches it; on demand and polled means held', () => {
  const w = load(DSL).wait();
  assert.equal(w.starter.name, 'Clerk');
  assert.equal(w.onDemand, true);
  assert.equal(w.present, true);
  assert.ok(Math.abs(w.heldS - (w.job.meanS + w.job.notify.delayMs / 1000)) < 1e-9);
});

test('the alternative is push: nobody held', () => {
  const a = load(DSL).wait().alt;
  assert.equal(a.mode, 'push'); assert.equal(a.polls, 0); assert.equal(a.mustStayOpen, false); assert.equal(a.heldS, 0);
  assert.ok(a.delayMs > 0 && a.delayMs < 1000);
});

test('the held check is bad, on the poll relationship, and reads as a sentence', () => {
  const rt = load(DSL), [c] = held(rt), w = rt.wait();
  assert.equal(held(rt).length, 1);
  assert.equal(c.status, 'bad');
  assert.deepEqual(c.target, { type: 'edge', id: w.job.notify.edgeId });
  assert.equal(c.title, 'Clerk held at Orders UI');
  assert.match(c.why, /keep Orders UI open 5\.0 to 10\.0 min while it polls every 10 s \(45 polls\)\. As push: held 0\.0 min/);
  assert.equal(c.value, w.heldS * 1000);
});

test('push instead of poll: not held, and the alternative is the poll', () => {
  const rt = load(DSL.replace('"d.notify" "poll"', '"d.notify" "push"')), w = rt.wait();
  assert.equal(w.present, false); assert.equal(w.heldS, 0);
  assert.equal(held(rt).length, 0);
  assert.equal(w.alt.mode, 'poll'); assert.equal(w.alt.mustStayOpen, true); assert.equal(w.alt.interval, 10); assert.ok(w.alt.heldS > w.job.meanS);
});

test('a scheduled job is not on demand: nobody is held', () => {
  const rt = load(DSL.replace('"d.schedule" "on demand"', '"d.schedule" "daily 02:00"')), w = rt.wait();
  assert.equal(w.onDemand, false); assert.equal(w.present, false);
  assert.equal(held(rt).length, 0);
});

test('a poller off the starter\'s path holds nobody', () => {
  const dsl = DSL.replace('clerk -> ui "starts an import"', 'clerk -> ui "starts an import"\n    other = person "Auditor"').replace('ui -> gw "Asks whether the import is done"', 'other -> gw "Asks whether the import is done"');
  const rt = load(dsl), w = rt.wait();
  assert.equal(w.starter.name, 'Clerk'); assert.equal(w.present, false);
  assert.equal(held(rt).length, 0);
});

test('no job, no wait; startRun starts one job', () => {
  assert.equal(load('workspace "x" {\n model {\n u = person "U"\n s = softwareSystem "S" { a = container "A" "" "API" }\n u -> a "calls"\n }\n views { container s { include * } }\n}').wait(), null);
  const rt = load(DSL); assert.equal(rt.startRun('importRun'), true);
  assert.ok(rt.state.s.importRun.runLeft > 0); assert.equal(rt.startRun('nope'), false);
});

test('Explore still reports the held check', () => {
  const r = Ex.run(load(DSL)), row = r.rows.find(x => /^held:/.test(x.key));
  assert.ok(row); assert.equal(row.status, 'bad'); assert.equal(row.title, 'Clerk held at Orders UI');
});

// ---- compare, snapshot, fixes ----
const pushDSL = DSL.replace('"d.notify" "poll"', '"d.notify" "push"');
const edgeOf = rt => rt.wait().job.notify.edgeId;

test('compare gives the poll and push columns as plain data', () => {
  const rt = load(DSL), c = require('../renderer/runtime/wait.js').compare(rt, {});
  assert.equal(c.mode, 'poll'); assert.equal(c.altMode, 'push');
  const by = Object.fromEntries(c.rows.map(r => [r.key, r]));
  assert.deepEqual(Object.keys(by), ['told', 'polls', 'poll', 'held', 'open']);
  assert.ok(by.told.now > by.told.alt); assert.equal(by.polls.now, 45); assert.equal(by.polls.alt, 0);
  assert.equal(by.open.now, true); assert.equal(by.open.alt, false); assert.equal(by.held.alt, 0); assert.ok(by.held.now > 0);
  assert.equal(require('../renderer/runtime/wait.js').compare(rt, { edge: edgeOf(rt) }).mode, 'poll');
});

test('snapshot names the held edge; push holds nobody', () => {
  const W = require('../renderer/runtime/wait.js'), rt = load(DSL), s = W.snapshot(rt);
  assert.deepEqual(Object.keys(s), [edgeOf(rt)]); assert.equal(s[edgeOf(rt)].starter, 'Clerk'); assert.ok(s[edgeOf(rt)].heldS > 0);
  assert.deepEqual(W.snapshot(load(pushDSL)), {});
});

test('fixes: a held person who is not held now is a Fixed tick; nothing when nothing changed', () => {
  const W = require('../renderer/runtime/wait.js'), a = load(DSL), start = W.snapshot(a), b = load(pushDSL);
  assert.deepEqual(W.fixes(a, start), []);
  const [c] = W.fixes(b, start);
  assert.equal(c.key, `fix:held:${edgeOf(a)}`); assert.equal(c.status, 'ok'); assert.equal(c.title, 'Fixed');
  assert.match(c.why, /^Clerk held 0 min \(was 7\.\d min\)$/);
});

test('collect with start.held ticks the edge and reads the fix on its label', () => {
  const a = load(DSL), start = { held: Overlay.collect(a).held }, b = load(pushDSL), ov = Overlay.collect(b, { start }), id = edgeOf(a);
  assert.ok(ov.checks.some(c => c.key === `fix:held:${id}`));
  assert.equal(ov.edges[id].mark.status, 'ok'); assert.match(ov.edges[id].label, /Clerk held 0 min \(was 7\.\d min\)/);
  assert.equal(Overlay.collect(a, { start }).edges[id].mark.status, 'bad');
});

test('the poll edge label says who is held', () => {
  const rt = load(DSL), ov = Overlay.collect(rt);
  assert.match(ov.edges[edgeOf(rt)].label, /poll every 10 s · told ≤ 10 s · Clerk held 7\.\d min/);
});

test('popover: #plWait with both columns beside #plJob; without a starter only #plJob', () => {
  const rt = load(DSL), ov = Overlay.collect(rt), html = Overlay.popoverHtml(rt, { type: 'edge', id: edgeOf(rt) }, ov);
  assert.match(html, /id="plWait"/); assert.match(html, /as modelled \(poll\)/); assert.match(html, /as push/); assert.match(html, /id="plJob"/);
  const jn = Overlay.popoverHtml(rt, { type: 'node', id: rt.wait().job.id }, ov); assert.match(jn, /id="plWait"/);
  assert.equal(Overlay.waitHtml(rt, { id: 'nope' }), '');
});
