const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Work = require('../renderer/work.js');
const RemovePlan = require('../renderer/remove-plan.js');

const MODEL = 'model/workspace.dsl';
const DSL = `workspace "Shop" {
  model {
    buyer = person "Buyer"
    shop = softwareSystem "Shop" {
      web = container "Web" "" "React"
      api = container "Api" "" "C#" {
        db = component "Db Layer" "" "C#"
      }
      lonely = container "Lonely" "" "C#"
    }
    buyer -> web "Browses"
    web -> api "Calls"
    api -> db "Reads"
  }
}
`;
const base = () => ({
  [MODEL]: DSL,
  'requirements/R-1.yaml': '# keep me\nid: R-1\ntitle: Buy\nelements: [Web, Api]   # who\n',
  'requirements/R-2.yaml': 'id: R-2\ntitle: Other\nelements: [Web]\n',
  'acceptance/AC-1.yaml': 'id: AC-1\nrequirement: R-1\nelement: "Shop/Api"\ncases: []\n',
  'acceptance/AC-2.yaml': 'id: AC-2\nrequirement: R-1\nelement: "Shop/Web"\ncases: []\n',
  'scenarios/QS-1.yaml': 'id: QS-1\nrequirement: R-1\nartifact: "Shop/Api"\n',
  'test-scenarios/TS-1.yaml': 'id: TS-1\nrequirement: R-1\nrepro_of: W-b#B1\n',
  'work/W-a.yaml': 'id: W-a\ntitle: A\nrequirement: R-1\nelements:\n  - Api\n  - Web\ndone_when:\n  - gate: "true"\n',
  'work/W-b.yaml': 'id: W-b\ntitle: B\nkind: bug\nrequirement: [R-1, R-2]\nelements: [Web]\nevidence:\n  - { bug: "A", id: "B1" }\n  - { bug: "B", id: "B2" }\ndone_when:\n  - gate: "true"\n',
  'decisions/D-1.yaml': 'id: D-1\ntitle: d\nrequirement: R-1\nstatus: draft\n',
  'features/F-1.yaml': 'id: F-1\nelements: [Web, Api]\nrequirements: [R-1, R-2]\nacceptance: [AC-1, AC-2]\ntest_scenarios: [TS-1]\n',
  'parity/scenarios/P-1.yaml': 'id: P-1\ntest_scenarios: [TS-1, TS-9]\n',
});
const ctxOf = (texts, extra = {}) => ({ texts, modelPath: MODEL, model: Core.parse(texts[MODEL]), yamlLoad: yaml.load, ...extra });
const apply = (texts, changes) => { const t = { ...texts }; for (const c of changes) { if (c.after === null) delete t[c.path]; else t[c.path] = c.after; } return t; };
const byPath = r => Object.fromEntries(r.changes.map(c => [c.path, c.after]));
const del = (t, p) => !(p in t);

// After the plan is applied, nothing names what went.
function dangling(texts) {
  const m = Core.parse(texts[MODEL]), reqIds = Object.keys(texts).filter(p => p.startsWith('requirements/')).map(p => yaml.load(texts[p]).id);
  const bad = [];
  for (const [p, t] of Object.entries(texts)) {
    if (!/^(acceptance|scenarios|test-scenarios|work|requirements|features)\//.test(p)) continue;
    const o = yaml.load(t);
    for (const e of [].concat(o.elements || [], o.element || [], o.artifact || [])) if (!Core.resolveElement(m, String(e))) bad.push(`${p}: element ${e}`);
    for (const r of [].concat(o.requirement || [], o.requirements || [])) if (!reqIds.includes(String(r)) && !p.startsWith('requirements/')) bad.push(`${p}: requirement ${r}`);
  }
  const ids = k => Object.keys(texts).filter(p => p.startsWith(k)).map(p => yaml.load(texts[p]).id);
  const f = texts['features/F-1.yaml'] && yaml.load(texts['features/F-1.yaml']);
  if (f) {
    for (const a of f.acceptance || []) if (!ids('acceptance/').includes(a)) bad.push(`F-1 acceptance ${a}`);
    for (const a of f.test_scenarios || []) if (!ids('test-scenarios/').includes(a)) bad.push(`F-1 ts ${a}`);
    for (const a of f.requirements || []) if (!reqIds.includes(a)) bad.push(`F-1 req ${a}`);
  }
  return bad;
}

test('requirement: its file, ACs, test and quality scenarios go; work items and decisions let go of it; no dangling reference', () => {
  const t = base(), r = RemovePlan.plan({ kind: 'requirement', id: 'R-1' }, ctxOf(t));
  assert.equal(r.error, undefined);
  const p = byPath(r);
  for (const f of ['requirements/R-1.yaml', 'acceptance/AC-1.yaml', 'acceptance/AC-2.yaml', 'scenarios/QS-1.yaml', 'test-scenarios/TS-1.yaml']) assert.equal(p[f], null, f);
  assert.equal(r.changes[0].path, 'requirements/R-1.yaml');
  assert.ok(!/^requirement:/m.test(p['work/W-a.yaml']));
  assert.match(p['work/W-b.yaml'], /^requirement: \[R-2\]$/m);
  assert.ok(!/^requirement:/m.test(p['decisions/D-1.yaml']));
  assert.match(p['features/F-1.yaml'], /requirements: \[R-2\]/);
  assert.match(p['features/F-1.yaml'], /acceptance: \[\]/);
  assert.match(p['features/F-1.yaml'], /test_scenarios: \[\]/);
  assert.match(p['parity/scenarios/P-1.yaml'], /test_scenarios: \[TS-9\]/);
  assert.match(r.detail, /2 acceptance criteria/);
  const after = apply(t, r.changes);
  assert.deepEqual(dangling(after), []);
  assert.deepEqual(Work.validate(yaml.load(after['work/W-b.yaml']), { requirements: [{ id: 'R-2', elements: ['Web'] }], items: [] }).filter(m => /requirement/.test(m)), []);
});

test('requirement with nothing on it is one change', () => {
  const t = base(); delete t['acceptance/AC-1.yaml']; delete t['acceptance/AC-2.yaml'];
  const r = RemovePlan.plan({ kind: 'requirement', id: 'R-2' }, ctxOf(t));
  assert.equal(r.changes[0].after, null);
  assert.ok(r.changes.some(c => c.path === 'work/W-b.yaml'));
});

test('AC, test scenario and quality scenario: the file goes and lists naming it let go', () => {
  const t = base();
  const ac = RemovePlan.plan({ kind: 'ac', id: 'AC-1' }, ctxOf(t));
  assert.deepEqual(r2(ac), { 'acceptance/AC-1.yaml': null, 'features/F-1.yaml': 1 });
  assert.match(byPath(ac)['features/F-1.yaml'], /acceptance: \[AC-2\]/);
  const ts = RemovePlan.plan({ kind: 'ts', id: 'TS-1' }, ctxOf(t));
  assert.deepEqual(Object.keys(byPath(ts)).sort(), ['features/F-1.yaml', 'parity/scenarios/P-1.yaml', 'test-scenarios/TS-1.yaml']);
  const q = RemovePlan.plan({ kind: 'qas', id: 'QS-1' }, ctxOf(t));
  assert.equal(q.changes.length, 1);
  assert.match(RemovePlan.plan({ kind: 'ac', id: 'nope' }, ctxOf(t)).error, /not a acceptance criterion|nope/);
  function r2(r) { return Object.fromEntries(r.changes.map(c => [c.path, c.after === null ? null : 1])); }
});

test('element: the model edit, then every record that names it; ACs and quality scenarios on it are deleted by default', () => {
  const t = base(), r = RemovePlan.plan({ kind: 'element', id: 'api' }, ctxOf(t));
  assert.equal(r.error, undefined);
  const p = byPath(r);
  assert.equal(r.changes[0].path, MODEL);
  assert.ok(!/api = container|Db Layer|-> api|-> db/.test(p[MODEL]));
  assert.match(p['requirements/R-1.yaml'], /elements: \[Web\]   # who/);   // the comment survives
  assert.match(p['requirements/R-1.yaml'], /^# keep me/);
  assert.match(p['work/W-a.yaml'], /elements:\n  - Web\n/);
  assert.ok(!/- Api/.test(p['work/W-a.yaml']));
  assert.equal(p['acceptance/AC-1.yaml'], null);
  assert.equal(p['scenarios/QS-1.yaml'], null);
  assert.ok(!('acceptance/AC-2.yaml' in p));
  assert.match(p['features/F-1.yaml'], /elements: \[Web\]/);
  assert.match(p['features/F-1.yaml'], /acceptance: \[AC-2\]/);
  assert.match(r.detail, /1 element inside it/);
  assert.match(r.detail, /1 element calls it: Web\./);
  assert.ok(r.dependents >= 4);
  assert.deepEqual(dangling(apply(t, r.changes)), []);
});

test('element: re-point sends ACs and quality scenarios to the parent; no parent means they are deleted, and the choice is only asked when needed', () => {
  const t = base(), ctx = ctxOf(t, { choice: 'repoint' });
  assert.deepEqual(RemovePlan.choiceFor({ kind: 'element', id: 'api' }, ctx), { parent: 'Shop', count: 2, acs: 1, qas: 1 });
  const r = RemovePlan.plan({ kind: 'element', id: 'api' }, ctx), p = byPath(r);
  assert.match(p['acceptance/AC-1.yaml'], /^element: "Shop"$/m);
  assert.match(p['scenarios/QS-1.yaml'], /^artifact: "Shop"$/m);
  assert.match(p['acceptance/AC-1.yaml'], /^requirement: R-1$/m);
  assert.match(p['features/F-1.yaml'], /acceptance: \[AC-1, AC-2\]/);   // re-pointed, so still listed
  assert.deepEqual(dangling(apply(t, r.changes)), []);
  // the system has no parent element
  const top = RemovePlan.plan({ kind: 'element', id: 'shop' }, ctxOf(t, { choice: 'repoint' }));
  assert.equal(RemovePlan.choiceFor({ kind: 'element', id: 'shop' }, ctxOf(t)), null);
  assert.equal(byPath(top)['acceptance/AC-1.yaml'], null);
  // nothing sits on it: no question
  assert.equal(RemovePlan.choiceFor({ kind: 'element', id: 'lonely' }, ctxOf(t)), null);
});

test('element: nested elements go with it, and so do records naming them', () => {
  const t = base(); t['acceptance/AC-3.yaml'] = 'id: AC-3\nrequirement: R-2\nelement: "Shop/Api/Db Layer"\n';
  const r = RemovePlan.plan({ kind: 'element', id: 'api' }, ctxOf(t)), p = byPath(r);
  assert.equal(p['acceptance/AC-3.yaml'], null);
  assert.ok(!/db = component/.test(p[MODEL]));
  assert.equal(RemovePlan.choiceFor({ kind: 'element', id: 'api' }, ctxOf(t)).count, 3);
});

test('element with no dependents: only the model changes, dependents is 0', () => {
  const t = base(), r = RemovePlan.plan({ kind: 'element', id: 'lonely' }, ctxOf(t));
  assert.equal(r.changes.length, 1);
  assert.equal(r.dependents, 0);
  assert.equal(r.changes[0].path, MODEL);
});

test('bug line: it becomes a removed tombstone, its repro test goes, the id is not reused', () => {
  const t = base(), r = RemovePlan.plan({ kind: 'bug', item: 'W-b', line: 'B1' }, ctxOf(t)), p = byPath(r);
  assert.equal(r.error, undefined);
  assert.deepEqual(yaml.load(p['work/W-b.yaml']).evidence, [{ id: 'B1', removed: true }, { bug: 'B', id: 'B2' }]);
  assert.equal(p['test-scenarios/TS-1.yaml'], null);
  assert.match(p['features/F-1.yaml'], /test_scenarios: \[\]/);
  const item = yaml.load(p['work/W-b.yaml']);
  assert.deepEqual(Work.bugLines(item).map(l => l.id), ['B2']);
  assert.deepEqual(Work.movedIds(item), ['B1']);
  assert.deepEqual(Work.validate(item, { requirements: [{ id: 'R-1', elements: ['Web'] }, { id: 'R-2', elements: ['Web'] }], items: [] }).filter(m => /evidence/.test(m)), []);
});

test('bug line: a test scenario that also repros another line only drops this name', () => {
  const t = base(); t['test-scenarios/TS-1.yaml'] = 'id: TS-1\nrequirement: R-1\nrepro_of: [W-b#B1, W-b#B2]\n';
  const p = byPath(RemovePlan.plan({ kind: 'bug', item: 'W-b', line: 'B1' }, ctxOf(t)));
  assert.match(p['test-scenarios/TS-1.yaml'], /repro_of: \[W-b#B2\]/);
});

test('a plan made from other files is a different plan (the card refuses when they differ)', () => {
  const t = base(), a = RemovePlan.plan({ kind: 'requirement', id: 'R-1' }, ctxOf(t));
  t['work/W-a.yaml'] += '# edited meanwhile\n';
  const b = RemovePlan.plan({ kind: 'requirement', id: 'R-1' }, ctxOf(t));
  assert.notEqual(JSON.stringify(a.changes), JSON.stringify(b.changes));
  assert.equal(JSON.stringify(a.changes), JSON.stringify(RemovePlan.plan({ kind: 'requirement', id: 'R-1' }, ctxOf(base())).changes));
});

test('comments and order survive; a layout it cannot edit safely is refused with a way out', () => {
  const t = base(), p = byPath(RemovePlan.plan({ kind: 'requirement', id: 'R-2' }, ctxOf(t)));
  assert.match(p['features/F-1.yaml'], /^id: F-1\nelements: \[Web, Api\]\nrequirements: \[R-1\]\n/);
  t['work/W-a.yaml'] = 'id: W-a\nrequirement: >\n  R-1\n';
  assert.match(RemovePlan.plan({ kind: 'requirement', id: 'R-1' }, ctxOf(t)).error, /by hand/);
  assert.equal(RemovePlan.dropRef('a: 1\nb: [x, "y, z"]\n', 'b', v => v === 'y, z'), 'a: 1\nb: [x]\n');
  assert.equal(RemovePlan.dropRef('a: 1\nb:\n  - x\n  - y\nc: 2\n', 'b', v => v === 'x'), 'a: 1\nb:\n  - y\nc: 2\n');
  assert.equal(RemovePlan.dropRef('a: 1\nb: x\n', 'b', v => v === 'x'), 'a: 1\n');
});
