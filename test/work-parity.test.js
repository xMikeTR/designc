// The Python file rules for work items (python/designc/work.py) say the same as renderer/work.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');
const Work = require('../renderer/work.js');

const PY = path.join(__dirname, '..', 'python');
const skip = spawnSync('python3', ['-c', 'import yaml']).status === 0 ? false : 'python3 with PyYAML is not installed';
const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

const FILES = {
  'perf': 'id: perf\nreason: The orders list takes 4 s to load\nelements: [Fares API]\ndone_when:\n  - gate: dotnet test\n',
  'bug': 'id: bug\nelements: [Fares API]\nevidence:\n  - { bug: "Tagging A- tags B-100", expected: "only A-", actual: 3 }\n  - { bug: "x", step: 2 }\ndone_when:\n  - gate: dotnet test\n',
  'why-not': 'id: why-not\nelements: [Fares API]\nreason: 5\ndone_when:\n  - checklist: looked\n',
  'ok': 'id: ok\nrequirement: DEMO-1\nelements: [Fares API]\nwrites: ["src/Api/**"]\ndone_when:\n  - gate: dotnet test\n  - judge: clarity\n',
  'no-gate': 'id: no-gate\nrequirement: DEMO-1\nelements: [Bookings DB]\ndone_when:\n  - checklist: Note\n',
  'judge-alone': 'id: judge-alone\ntarget: { document: "https://x/y" }\ndone_when:\n  - judge: clarity\n',
  'both': 'id: both\nrequirement: DEMO-1\nelements: [A]\ntarget: { jira: DEMO-9 }\ndone_when:\n  - gate: x\n',
  'neither': 'id: neither\ndone_when:\n  - checklist: a\n',
  'bad-target': 'id: bad-target\ntarget: { ticket: DEMO-9 }\ndone_when:\n  - checklist: a\n',
  'unknowns': 'id: unknowns\nrequirement: DEMO-404\nelements: []\ndepends_on: [nope]\nwrites: ["../etc/**"]\ndone_when:\n  - gate: x\n',
  'entries': 'id: entries\nrequirement: DEMO-1\nelements: [A]\ndone_when:\n  - gate: x\n    review: y\n  - smoke: y\n  - review: ""\n',
  'empty': 'id: empty\nrequirement: DEMO-1\nelements: [A]\ndone_when: []\n',
  'clash': 'id: clash\nrequirement: DEMO-1\nelements: [Fares API]\nwrites: ["src/Api/Bookings/*.cs"]\ndone_when:\n  - gate: x\n',
  'doc-a': 'id: doc-a\ntarget: { document: "https://c/p/1" }\ndone_when:\n  - checklist: a\n',
  'multi': 'id: multi\nrequirement: [DEMO-1, DEMO-2]\nelements: [Fares API, Bookings DB]\ndone_when:\n  - gate: x\n',
  'multi-out': 'id: multi-out\nrequirement: [DEMO-1, DEMO-2]\nelements: [Mail]\ndone_when:\n  - gate: x\n',
  'multi-missing': 'id: multi-missing\nrequirement: [DEMO-1, DEMO-404]\nelements: [Fares API]\ndone_when:\n  - gate: x\n',
  'doc-b': 'id: doc-b\ntarget: { document: "https://c/p/1" }\ndone_when:\n  - checklist: a\n',
  'parity-ok': 'id: parity-ok\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\n  - parity: all\n  - parity: tags-list\n',
  'parity-unknown': 'id: parity-unknown\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\n  - parity: nope\n',
  'parity-alone': 'id: parity-alone\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - parity: all\n',
  'parity-target': 'id: parity-target\ntarget: { jira: DEMO-7 }\ndone_when:\n  - checklist: a\n  - parity: all\n',
  'ev-ok': 'id: ev-ok\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\nevidence:\n  - { parity: tags-list, step: 2 }\n  - { jira: RE-1234 }\n  - { escape: E-0012 }\n',
  'ev-not-list': 'id: ev-not-list\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\nevidence: RE-1\n',
  'ev-target': 'id: ev-target\ntarget: { jira: DEMO-8 }\ndone_when:\n  - checklist: a\nevidence:\n  - { jira: RE-1 }\n  - { escape: E-1 }\n',
  'ev-keys': 'id: ev-keys\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\nevidence:\n  - { parity: tags-list, step: 1, why: x }\n  - { jira: RE-1, step: 1 }\n  - { jira: RE-1, escape: E-1 }\n  - plain\n  - { escape: "" }\n',
  'ev-step': 'id: ev-step\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\nevidence:\n  - { parity: tags-list }\n  - { parity: tags-list, step: 0 }\n  - { parity: tags-list, step: "3" }\n  - { parity: tags-list, step: 2.5 }\n  - { parity: tags-list, step: 3.0 }\n  - { parity: tags-list, step: true }\n',
  'ev-scenario': 'id: ev-scenario\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\nevidence:\n  - { parity: nope, step: 1 }\n  - { parity: all, step: 1 }\n',
  'ev-jira': 'id: ev-jira\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\nevidence:\n  - { jira: abc }\n  - { jira: "RE-1\\n" }\n',
  'ev-empty-list': 'id: ev-empty-list\nrequirement: DEMO-1\nelements: [Fares API]\ndone_when:\n  - gate: x\nevidence: []\n',
};

test('the Python work report matches renderer/work.js on the same files', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-work-'));
  put(root, 'model/workspace.dsl', 'workspace { model { a = person "A" } }');
  put(root, 'requirements/DEMO-1.yaml', 'id: DEMO-1\ntitle: t\nversion: 1\nelements: [Fares API]\n');
  put(root, 'requirements/DEMO-2.yaml', 'id: DEMO-2\ntitle: t\nversion: 1\nelements: [Bookings DB]\n');
  for (const [name, text] of Object.entries(FILES)) put(root, `work/${name}.yaml`, text);
  put(root, 'parity/scenarios/tags-list.yaml', 'id: tags-list\nsteps:\n  - goto: { path: /tags }\n');
  put(root, 'parity/scenarios/no-id.yaml', 'steps:\n  - goto: { path: /x }\n');
  const items = Object.entries(FILES).map(([name, text]) => ({ ...yaml.load(text), _path: `work/${name}.yaml` }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const ids = items.map(i => i.id);
  // clash and ok are active; the rest are backlog.
  const events = ['ok', 'clash', 'doc-a', 'doc-b'].map((item, i) => ({ kind: 'item_pulled', item, ts: 1000 + i, schema_version: 1, event_id: `e${i}`, by: 't' }));
  put(root, 'ledger/designc.jsonl', events.map(e => JSON.stringify(e)).join('\n') + '\n');

  const r = spawnSync('python3', ['-m', 'designc', 'work', root, '--json'], { cwd: PY, encoding: 'utf8' });
  const py = JSON.parse(r.stdout);
  const reqs = [{ id: 'DEMO-1', elements: ['Fares API'] }, { id: 'DEMO-2', elements: ['Bookings DB'] }];
  assert.deepEqual(py.uncovered, Work.coverage(items, reqs), 'uncovered');
  const st = Work.states(items, events.map(e => ({ ...e, _ts: e.ts })));
  const active = items.filter(i => st[i.id] === 'active');
  assert.deepEqual(py.items.map(x => x.id), ids);
  for (const it of items) {
    const row = py.items.find(x => x.id === it.id);
    const js = Work.validate(it, { requirements: reqs, items: ids.filter(x => x !== it.id), scenarios: ['tags-list'] });
    assert.deepEqual(row.problems, js, `problems for ${it.id}`);
    assert.equal(row.state, st[it.id], `state for ${it.id}`);
    assert.deepEqual(row.conflicts.map(c => [c.with, c.reason, c.detail]), Work.conflicts(it, active).map(c => [c.with, c.reason, c.detail]), `conflicts for ${it.id}`);
  }
  const evp = id => py.items.find(x => x.id === id).problems.filter(m => /evidence/.test(m));
  assert.deepEqual([evp('ev-ok'), evp('ev-empty-list')], [[], []]);
  assert.deepEqual([evp('ev-not-list').length, evp('ev-target').length, evp('ev-keys').length, evp('ev-step').length, evp('ev-scenario').length, evp('ev-jira').length], [1, 1, 5, 5, 2, 1]);
  assert.equal(r.status, 1, 'problems give exit 1');
  assert.deepEqual(py.errors, [{ path: 'parity/scenarios/no-id.yaml', msg: 'parity/scenarios/no-id.yaml has no id; a parity scenario is recorded and judged by its id.' }]);
  assert.ok(py.items.find(x => x.id === 'clash').conflicts.length >= 1);
});

test('designc work exits 0 for a sound folder and 2 for a missing one', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-work-'));
  put(root, 'requirements/DEMO-1.yaml', 'id: DEMO-1\ntitle: t\nversion: 1\nelements: [Fares API]\n');
  put(root, 'work/a.yaml', FILES.ok);
  assert.equal(spawnSync('python3', ['-m', 'designc', 'work', root], { cwd: PY, encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('python3', ['-m', 'designc', 'work', path.join(root, 'nope')], { cwd: PY, encoding: 'utf8' }).status, 2);
});
