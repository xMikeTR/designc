// `designc check --item` (designc-core, and `python -m designc check --item` through the shim) keeps the same clauses as Core.scopedGate.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Work = require('../renderer/work.js');
const { CORE } = require('./helpers/parity.js');

const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

const DSL = `workspace "Q" {
  model {
    s = softwareSystem "Bookings" {
      api = container "Bookings API"
      db = container "Bookings DB"
      mail = container "Mail"
    }
    api -> db "writes" { properties { d.interaction sync } }
    api -> mail "notifies" { properties { d.interaction sync } }
    api -> db "reads" { properties { d.interaction sync } }
  }
}
`;

test('the command-line scoped gate keeps the clauses Core.scopedGate keeps', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-scope-'));
  put(root, 'designc.json', '{}');
  put(root, 'model/workspace.dsl', DSL);
  put(root, 'requirements/R-1.yaml', 'id: R-1\ntitle: t\nversion: 1\nelements: [Bookings API, Bookings DB]\n');
  put(root, 'requirements/R-2.yaml', 'id: R-2\ntitle: t\nversion: 1\nelements: [Nothing]\n');
  const decs = {
    'D-1': 'id: D-1\nstatus: minted\neffect: fix\nbinds: [Bookings DB]\nstatement: a\nchecks: ["true"]\n',
    'D-2': 'id: D-2\nstatus: minted\neffect: fix\nbinds: [Mail]\nstatement: b\nchecks: ["true"]\n',
  };
  for (const [k, t] of Object.entries(decs)) put(root, `decisions/${k}.yaml`, t);
  put(root, 'ledger/designc.jsonl', JSON.stringify({ schema_version: 1, event_id: 'n1', ts: 1, kind: 'needs_decision', by: 't', id: 'N-1', question: 'Which?', status: 'open', element: 'Mail' }) + '\n');
  put(root, 'work/W-api.yaml', 'id: W-api\nrequirement: R-1\nelements: [Bookings API, Bookings DB]\ndone_when:\n  - gate: x\n');

  const model = Core.parse(DSL), diags = Core.check(model, {});
  const decisions = Object.values(decs).map(t => yaml.load(t));
  const requirements = [{ id: 'R-1', elements: ['Bookings API', 'Bookings DB'] }, { id: 'R-2', elements: ['Nothing'] }];
  const ledger = [{ kind: 'needs_decision', id: 'N-1', question: 'Which?', status: 'open', element: 'Mail' }];
  const g = Core.gate({ model, diags, decisions, requirements, ledger });
  const js = Core.scopedGate(g, { model, elements: ['Bookings API', 'Bookings DB'], requirement: 'R-1', decisions });
  assert.ok(js.outside > 0 && js.clauses.length > 0, 'the case must filter something and keep something');

  const r = spawnSync(process.execPath, [CORE, 'check', root, '--item', 'W-api', '--json'], { encoding: 'utf8' });
  const py = JSON.parse(r.stdout);
  assert.equal(py.item, 'W-api');
  assert.equal(py.outside, js.outside);
  assert.deepEqual(py.gate.clauses, js.clauses.map(c => ({ kind: c.kind, text: c.text })));
});

test('an item with several requirements keeps each one\'s requirement clause', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-scope-'));
  put(root, 'designc.json', '{}');
  put(root, 'model/workspace.dsl', DSL);
  put(root, 'requirements/R-1.yaml', 'id: R-1\ntitle: t\nversion: 1\nelements: [Bookings API]\n');
  put(root, 'requirements/R-2.yaml', 'id: R-2\ntitle: t\nversion: 1\nelements: [Nothing]\n');
  put(root, 'requirements/R-3.yaml', 'id: R-3\ntitle: t\nversion: 1\nelements: [Nothing either]\n');
  put(root, 'work/W-both.yaml', 'id: W-both\nrequirement: [R-1, R-2]\nelements: [Bookings API]\ndone_when:\n  - gate: x\n');
  const model = Core.parse(DSL), diags = Core.check(model, {});
  const requirements = [{ id: 'R-1', elements: ['Bookings API'] }, { id: 'R-2', elements: ['Nothing'] }, { id: 'R-3', elements: ['Nothing either'] }];
  const g = Core.gate({ model, diags, decisions: [], requirements, ledger: [] });
  const js = Core.scopedGate(g, { model, elements: ['Bookings API'], requirement: Work.reqs({ requirement: ['R-1', 'R-2'] }), decisions: [] });
  assert.deepEqual(js.clauses.filter(c => c.kind === 'requirement').map(c => c.requirement), ['R-2']);
  assert.ok(g.clauses.some(c => c.requirement === 'R-3'), 'R-3 blocks the whole gate but not this item');
  const r = spawnSync(process.execPath, [CORE, 'check', root, '--item', 'W-both', '--json'], { encoding: 'utf8' });
  const py = JSON.parse(r.stdout);
  assert.equal(py.outside, js.outside);
  assert.deepEqual(py.gate.clauses, js.clauses.map(c => ({ kind: c.kind, text: c.text })));
});

test('check --item refuses an item that is not a repo item', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-scope-'));
  put(root, 'model/workspace.dsl', DSL);
  const r = spawnSync(process.execPath, [CORE, 'check', root, '--item', 'nope', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no repo work item nope/);
});

test('warnings on an item\'s elements do not block; errors do', () => {
  const withRel = rel => `workspace "Q" {\n  model {\n    s = softwareSystem "Bookings" {\n      api = container "Bookings API"\n      bus = container "Bus"\n    }\n    api -> bus "sends" { properties {\n      d.interaction async\n      d.delivery \"at-least-once\"${rel} } }\n  }\n}\n`;
  for (const [idem, ready] of [['\n      d.idempotent no', false], ['', true]]) {
    const dsl = withRel(idem);
    const model = Core.parse(dsl), diags = Core.check(model, {});
    const g = Core.gate({ model, diags, decisions: [], requirements: [{ id: 'R-1', elements: ['Bookings API', 'Bus'] }], ledger: [], acceptance: [{ id: 'AC-1', requirement: 'R-1', verified_by: ['api'], cases: [{ given: 'g', then: 't' }] }] });
    const js = Core.scopedGate(g, { model, elements: ['Bookings API', 'Bus'], requirement: 'R-1', decisions: [] });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-scope-'));
    put(root, 'designc.json', '{}');
    put(root, 'model/workspace.dsl', dsl);
    put(root, 'requirements/R-1.yaml', 'id: R-1\ntitle: t\nversion: 1\nelements: [Bookings API, Bus]\n');
    put(root, 'acceptance/AC-1.yaml', 'id: AC-1\nrequirement: R-1\nverified_by: [api]\ncases:\n  - given: g\n    then: t\n');
    put(root, 'work/W-1.yaml', 'id: W-1\nrequirement: R-1\nelements: [Bookings API, Bus]\ndone_when:\n  - gate: x\n');
    const py = JSON.parse(spawnSync(process.execPath, [CORE, 'check', root, '--item', 'W-1', '--json'], { encoding: 'utf8' }).stdout);
    assert.equal(js.ready, ready, JSON.stringify(js.clauses.map(c => c.text)));
    assert.deepEqual(py.gate.clauses, js.clauses.map(c => ({ kind: c.kind, text: c.text })));
    assert.deepEqual(py.warnings, js.warnings.map(c => c.text));
    assert.equal(js.warnings.length, ready ? 1 : 0, 'the undeclared case warns, the declared no is an error');
  }
});
