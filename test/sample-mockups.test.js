// The mockups showcase (File > Open Mockups Sample): sample-mockups/ is self-contained and every file in it is in the shape its writer makes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Mockup = require('../renderer/mockup.js');
const Ui = require('../renderer/ui.js');
const Ledger = require('../renderer/ledger.js');
const Headless = require('../headless/index.js');

const S = path.join(__dirname, '..', 'sample-mockups');
const rd = rel => fs.readFileSync(path.join(S, rel), 'utf8');
const walk = d => fs.readdirSync(path.join(S, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name).split(path.sep).join('/')]));
const files = walk('.');
const cfg = JSON.parse(rd('designc.json'));

test('self-contained: designc.json names nothing outside the folder', () => {
  assert.equal(cfg.registries, undefined);
  assert.equal(cfg.codebase, undefined);
  assert.equal(cfg.references, undefined);
  assert.ok(files.includes(cfg.model));
  assert.ok(!files.some(f => f.startsWith('.git/')), 'the folder ships without .git: main.js makes the repo on the copy');
});

test('the gate has no errors and no findings on open', () => {
  const r = Headless.check(S);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.report.errors, []);
  assert.deepEqual(r.report.findings, []);
  assert.deepEqual(r.report.gate.clauses.map(c => c.kind), ['ui']);
  assert.match(r.report.gate.clauses[0].text, /spec not bound/);
});

test('the requirement maps to an element of the model', () => {
  const req = yaml.load(rd('requirements/RE-2001.yaml'));
  assert.equal(req.id, 'RE-2001');
  const model = Core.parse(rd(cfg.model)), names = [...model.elements.values()].map(e => e.name);
  for (const e of req.elements) assert.ok(names.includes(e), `${e} is in the model`);
});

const jsonDocs = d => files.filter(f => f.startsWith(d) && f.endsWith('.json')).map(f => ({ path: f, text: rd(f) }));
const groups = Ui.tokenGroups(rd('design-tokens/tokens.json'));

test('the minted spec passes the screen spec schema and the pack, and names the requirement', () => {
  const pack = Ui.readPack({ components: jsonDocs('ui/pack/components/'), templates: jsonDocs('ui/pack/templates/') }, groups);
  assert.deepEqual(pack.problems, []);
  const text = rd('ui/specs/bordereaux.json'), spec = JSON.parse(text);
  const c = Ui.checkSpec('ui/specs/bordereaux.json', text, { pack, groups });
  assert.deepEqual(c.problems, []);
  assert.equal(spec.status, 'minted');
  assert.equal(spec.ticket, 'RE-2001');
  assert.equal(spec.component, 'BordereauxPortal');
  const planned = JSON.parse(rd('ui/pack/components/ExportMenu.json'));
  assert.equal(planned.status, 'planned');
  assert.ok(Object.values(spec.slots).flat().some(p => p.component === 'ExportMenu'));
});

test('both mockups are valid drafts: v1 agreed with its change, v2 not agreed and one component further', () => {
  const comps = jsonDocs('ui/pack/components/').map(f => JSON.parse(f.text)), templates = jsonDocs('ui/pack/templates/').map(f => JSON.parse(f.text));
  const v1 = JSON.parse(rd('mockups/bordereaux/spec.json')), v2 = JSON.parse(rd('mockups/bordereaux-v2/spec.json'));
  for (const [name, spec] of [['bordereaux', v1], ['bordereaux-v2', v2]]) {
    assert.equal(spec.screen, name);
    const c = Mockup.checkDraft(name, spec, Ui);
    assert.equal(c.error, undefined, c.error);
  }
  const ag = Mockup.parseAgreed(rd('mockups/bordereaux/agreed.json'));
  assert.equal(ag.agreed, true);
  assert.equal(ag.change, 'bordereaux');
  assert.equal(ag.requirement, 'RE-2001');
  assert.equal(Mockup.statusOf(ag), 'in change');
  assert.ok(!files.includes('mockups/bordereaux-v2/agreed.json'));
  const r1 = Mockup.render({ spec: v1, components: comps, templates, name: 'bordereaux' }), r2 = Mockup.render({ spec: v2, components: comps, templates, name: 'bordereaux-v2' });
  assert.equal(r1.newCount, 0, 'ExportMenu is planned in the pack now');
  assert.deepEqual(r2.newComponents, ['SavedViewsMenu']);
  for (const s of ['ready', 'loading', 'empty', 'error']) assert.ok(r2.states.includes(s));
});

test('the carried-over files are what Start change writes: the drafts, aimed at the requirement', () => {
  for (const [kind, id, target] of [['acceptance', 'AC-RE2001-1', 'acceptance/AC-RE2001-1.yaml'], ['scenario', 'TS-RE2001-1', 'test-scenarios/TS-RE2001-1.yaml']]) {
    const draft = rd(Mockup.draftPath('bordereaux', kind, id));
    assert.equal(Mockup.targetPath(kind, id), target);
    assert.equal(rd(target), Mockup.retarget(draft, 'RE-2001'));
    assert.equal(yaml.load(rd(target)).requirement, 'RE-2001');
  }
});

test('the ledger lines are valid events, all marked sample', () => {
  const lines = rd('ledger/designc.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l));
  assert.deepEqual(lines.map(l => l.kind), ['ui_pinned', 'mockup_agreed', 'change_started']);
  for (const l of lines) { assert.equal(l.sample, true); assert.deepEqual(Ledger.validate(l), []); }
});
