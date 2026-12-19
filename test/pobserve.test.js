// What PObserve checks: the handover's `pobserve` list, the logging contract, the check event the Factory writes, and the Build block.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const PObserve = require('../renderer/pobserve.js');
const PModel = require('../renderer/pmodel.js');
const Core = require('../renderer/core.js');
const Ledger = require('../renderer/ledger.js');

const P = `type tD = (id: int);
event eIn: tD;
event eCommitted: int;
event eEffect: int;
event eOther;
machine Api { start state S { entry { announce eCommitted, 1; } on eIn do (d: tD) { announce eEffect, d.id; } } }
machine Worker { start state S { entry { announce eOther; } } }
spec NoLostUpdate observes eCommitted { start state W { on eCommitted do (v: int) { } } }
spec AtMostOnce observes eEffect, eIn { start state W { on eEffect do (v: int) { } } }
spec NeverAnnounced observes eIn { start state W { on eIn do (d: tD) { } } }
spec Quiet observes eOther { start state W { on eOther do { } } }
`;
const files = [{ path: 'behaviour/m.p', text: P }];
const MODEL = `workspace {
  model {
    s = softwareSystem "Bookings" {
      api = container "Fares API" { properties { "d.code" "src/api/**" "d.p.machine" "Api" } }
      wk = container "Worker" { properties { "d.code" "src/wk/**" "d.p.machine" "Worker, Nope" } }
    }
  }
}`;

test('specObserves and machineAnnounces read the .p text', () => {
  const o = PModel.specObserves(files);
  assert.deepEqual(o.map(s => [s.name, s.observes]), [['NoLostUpdate', ['eCommitted']], ['AtMostOnce', ['eEffect', 'eIn']], ['NeverAnnounced', ['eIn']], ['Quiet', ['eOther']]]);
  assert.deepEqual(PModel.machineAnnounces(files).map(m => [m.name, m.announces]), [['Api', ['eCommitted', 'eEffect']], ['Worker', ['eOther']]]);
  assert.deepEqual(PModel.machineAnnounces([{ path: 'a.p', text: 'machine A { // announce eX\n state S { } }' }])[0].announces, []);
  assert.deepEqual(PModel.specObserves(null), []);
});

test('select: every spec observing an event in the vocabulary, by name; events are the observed ones in the vocabulary', () => {
  assert.deepEqual(PObserve.vocabulary(files), ['eCommitted', 'eEffect', 'eOther']);
  assert.deepEqual(PObserve.select({ files }), [
    { spec: 'AtMostOnce', events: ['eEffect'], elements: [] },
    { spec: 'NoLostUpdate', events: ['eCommitted'], elements: [] },
    { spec: 'Quiet', events: ['eOther'], elements: [] },
  ], 'NeverAnnounced observes only eIn, which no code announces');
  assert.deepEqual(PObserve.select({ files: [] }), []);
});

test('select: designc.json p.pobserve.exclude drops a spec', () => {
  assert.deepEqual(PObserve.exclusions({ p: { pobserve: { exclude: ['Quiet', ' ', 3] } } }), ['Quiet', '3']);
  assert.deepEqual(PObserve.exclusions({}), []);
  assert.deepEqual(PObserve.select({ files, exclude: ['Quiet', 'AtMostOnce'] }).map(s => s.spec), ['NoLostUpdate']);
});

test('select: elements come from d.p.machine, and an item handover keeps only specs with an in-scope element', () => {
  const map = [{ element: 'Bookings/Fares API', machines: ['Api'] }, { element: 'Bookings/Worker', machines: ['Worker', 'Nope'] }];
  const all = PObserve.select({ files, mapping: map });
  assert.deepEqual(all.map(s => [s.spec, s.elements]), [['AtMostOnce', ['Bookings/Fares API']], ['NoLostUpdate', ['Bookings/Fares API']], ['Quiet', ['Bookings/Worker']]]);
  const item = PObserve.select({ files, mapping: map, inScope: ['Bookings/Worker'] });
  assert.deepEqual(item.map(s => [s.spec, s.elements]), [['Quiet', ['Bookings/Worker']]]);
  assert.equal(PObserve.select({ files, mapping: [], inScope: ['x'] }).length, 3, 'without a mapping nothing is known about elements: the specs stay');
});

test('mapping reads d.p.machine from a parsed model', () => {
  const m = Core.parse(MODEL);
  assert.deepEqual(PObserve.mapping(m), [{ element: 'Bookings/Fares API', machines: ['Api'] }, { element: 'Bookings/Worker', machines: ['Worker', 'Nope'] }]);
  assert.deepEqual(PObserve.mapping(null), []);
});

const plan = (behaviour, extra = {}) => Core.handoverPlan({ date: '2026-12-19', now: '2026-12-19T09:00:00.000Z', by: 'm', model: { path: 'model/workspace.dsl', text: MODEL }, behaviour, ...extra });
const yamlOf = p => p.files.find(f => /handover\.yaml$/.test(f.path)).text;

test('handover.yaml lists pobserve; it is derived, so it never changes the id', () => {
  const a = plan(files), y = yamlOf(a);
  const line = y.split('\n').find(l => l.startsWith('pobserve: '));
  const list = JSON.parse(line.slice(10));
  assert.deepEqual(list.map(s => s.spec), ['AtMostOnce', 'NoLostUpdate', 'Quiet']);
  assert.deepEqual(list[1], { spec: 'NoLostUpdate', events: ['eCommitted'], elements: ['Bookings/Fares API'] });
  const b = plan(files, { pobserveExclude: ['Quiet'] });
  assert.equal(b.id, a.id);
  assert.deepEqual(JSON.parse(yamlOf(b).split('\n').find(l => l.startsWith('pobserve: ')).slice(10)).map(s => s.spec), ['AtMostOnce', 'NoLostUpdate']);
});

test('handover.yaml: no spec observing a logged event means no pobserve key (a handover without P is unchanged)', () => {
  assert.ok(!/^pobserve:/m.test(yamlOf(plan([]))));
  assert.ok(!/^pobserve:/m.test(yamlOf(plan([{ path: 'behaviour/m.p', text: 'event eX;\nspec S observes eX { start state A { } }' }]))));
  assert.ok(!/^pobserve:/m.test(yamlOf(plan(files, { pobserveExclude: ['AtMostOnce', 'NoLostUpdate', 'Quiet'] }))));
});

test('handover.yaml: an item handover lists only the specs of its in-scope elements', () => {
  const p = plan(files, { item: { id: 'W-1', requirement: [], elements: ['Worker'] } });
  assert.deepEqual(JSON.parse(yamlOf(p).split('\n').find(l => l.startsWith('pobserve: ')).slice(10)).map(s => s.spec), ['Quiet']);
});

test('the logging contract: events per mapped element, with the specs that observe them', () => {
  const map = PObserve.mapping(Core.parse(MODEL));
  const c = PObserve.contract({ files, mapping: map });
  assert.equal(c.mapped, true);
  assert.deepEqual(c.rows.map(r => [r.element, r.events.map(e => e.event)]), [['Bookings/Fares API', ['eCommitted', 'eEffect']], ['Bookings/Worker', ['eOther']]]);
  assert.deepEqual(c.rows[0].events[0].specs, ['NoLostUpdate']);
  assert.deepEqual(c.unmapped, []);
  const bare = PObserve.contract({ files, mapping: [] });
  assert.equal(bare.mapped, false);
  assert.deepEqual(bare.unmapped.map(u => u.event), ['eCommitted', 'eEffect', 'eOther']);
  assert.deepEqual(PObserve.contract({ files, mapping: map, inScope: ['Bookings/Worker'] }).rows.map(r => r.element), ['Bookings/Worker']);
});

test('verdict follows pobserve-check exit codes', () => {
  assert.deepEqual([0, 2, 4, 1, 127].map(PObserve.verdict), ['pass', 'violation', 'malformed', 'error', 'error']);
});

test('checkFields is a valid ledger check event, for a pass and each failure', () => {
  for (const [code, outcome] of [[0, 'pass'], [2, 'fail'], [4, 'fail'], [1, 'fail']]) {
    const f = PObserve.checkFields({ spec: 'NoLostUpdate', handover: '20261219-ab12cd34', run: 'run-7', exitCode: code, ms: 1200, command: 'pobserve-check behaviour NoLostUpdate logs', logs: 'artifacts/test-logs', events: 12, keys: 3 });
    const ev = { schema_version: Ledger.SCHEMA_VERSION, event_id: 'e', ts: 1, by: 'factory', ...f };
    assert.deepEqual(Ledger.validate(ev), [], JSON.stringify(f));
    assert.equal(f.outcome, outcome);
    assert.equal(f.source, 'pipeline');
    assert.equal(f.criterion, 'pobserve/NoLostUpdate');
    assert.equal(f.payload.handover, '20261219-ab12cd34');
  }
  assert.equal(PObserve.checkFields({ spec: 'S', handover: 'h', exitCode: null }).exit_code, 1);
});

test('the same event passes the Python validator (no schema change)', { skip: spawnSync('python3', ['--version']).status !== 0 && 'python3 missing' }, () => {
  const f = PObserve.checkFields({ spec: 'NoLostUpdate', handover: 'h1', run: 'r1', exitCode: 2, command: 'c' });
  const ev = { schema_version: Ledger.SCHEMA_VERSION, event_id: 'e', ts: 1, by: 'factory', ...f };
  const r = spawnSync('python3', ['-c', 'import sys,json; from designc import ledger; print(json.dumps(ledger.validate(json.loads(sys.stdin.read()))))'], { cwd: path.join(__dirname, '..', 'python'), input: JSON.stringify(ev), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), []);
  const bad = spawnSync('python3', ['-c', 'import sys,json; from designc import ledger; print(json.dumps(ledger.validate(json.loads(sys.stdin.read()))))'], { cwd: path.join(__dirname, '..', 'python'), input: JSON.stringify({ ...ev, criterion: undefined }), encoding: 'utf8' });
  assert.notDeepEqual(JSON.parse(bad.stdout), []);
  assert.notDeepEqual(Ledger.validate({ ...ev, criterion: undefined }), []);
});

const row = (spec, code, ts, extra = {}) => ({ _ts: ts, ...PObserve.checkFields({ spec, handover: 'H1', run: 'r1', exitCode: code, ...extra }) });
test('latest: newest result per spec in a run, missing specs named, newest run first', () => {
  const L = [row('A', 2, 100), row('A', 0, 200), row('B', 4, 150), { kind: 'check', criterion: 'AC-1', outcome: 'pass', _ts: 999 },
    { _ts: 300, ...PObserve.checkFields({ spec: 'A', handover: 'H2', run: 'r9', exitCode: 0 }) }];
  const r = PObserve.latest(L, { H1: ['A', 'B', 'C'] });
  assert.deepEqual(r.map(x => [x.handover, x.run]), [['H2', 'r9'], ['H1', 'r1']]);
  assert.deepEqual(r[1].specs.map(s => [s.spec, s.verdict]), [['A', 'pass'], ['B', 'malformed']]);
  assert.deepEqual(r[1].missing, ['C']);
  assert.deepEqual(PObserve.latest([], {}), []);
});

test('blockHtml: empty without a result; escapes; shows each spec and the missing ones', () => {
  assert.equal(PObserve.blockHtml([]), '');
  assert.equal(PObserve.blockHtml([{ kind: 'check', criterion: 'AC-1', outcome: 'pass' }]), '');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const h = PObserve.blockHtml([row('NoLost<Update', 2, 50), row('Quiet', 0, 60)], { esc, expected: { H1: ['Quiet', 'Late'] }, ago: ts => `${ts} ago` });
  assert.match(h, /Runtime conformance \(PObserve\)/);
  assert.match(h, /NoLost&lt;Update: violated/);
  assert.match(h, /Quiet: conforms/);
  assert.match(h, /Late: no result yet/);
  assert.match(h, /60 ago/);
  assert.ok(!/NoLost<Update/.test(h));
});

test('a trail with PObserve checks passes ledger verify', () => {
  const ev = f => ({ schema_version: 1, event_id: 'e' + Math.random(), ts: 1000, by: 'factory', ...f });
  const text = [ev(PObserve.checkFields({ spec: 'S', handover: 'h', exitCode: 2, run: 'r' }))].map(e => JSON.stringify(e)).join('\n') + '\n';
  const r = Ledger.verify([{ path: 'ledger/checks.jsonl', text }], { handovers: [], decisions: [] });
  assert.deepEqual(r.errors, []);
});
