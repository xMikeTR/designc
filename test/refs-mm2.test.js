// MM2: typed references, one resolver (Core.resolveRef), one lint (DC015), rename across record kinds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Core = require('../renderer/core.js');
const Refactor = require('../renderer/refactor.js');
const Headless = require('../headless/index.js');
const { tmp, write, read, stateOf, applyEdits } = require('./helpers/l2-registry.js');

const DSL = `workspace "Bookings" {
  model {
    reseller = person "Reseller"
    bookings = softwareSystem "Bookings" {
      api = container "Bookings API" "Prices a booking" "ASP.NET Core" {
        properties {
          "d.code" "src/**"
          "d.risk" "low"
        }
      }
      db = container "Bookings DB" "Stores" "Postgres" {
        properties {
          "d.code" "db/**"
          "d.risk" "low"
        }
      }
    }
    other = softwareSystem "Billing" {
      db2 = container "Bookings DB" "Billing copy" "Postgres" {
        properties {
          "d.code" "billing/**"
          "d.risk" "low"
        }
      }
    }
    reseller -> api "Requests a booking" "HTTPS" {
      properties {
        "d.interaction" "sync"
      }
    }
  }
}
`;
function registry(extra = {}) {
  const dir = tmp();
  write(dir, 'designc.json', '{"model":"model/workspace.dsl"}');
  write(dir, 'model/workspace.dsl', DSL);
  write(dir, 'requirements/QT-1.yaml', 'id: QT-1\ntitle: Book\nsource: ""\nversion: 1\nelements: [Bookings API]\n');
  write(dir, 'acceptance/AC-1.yaml', 'id: AC-1\nrequirement: QT-1\nelement: Bookings API\nverified_by: [api]\ncases:\n  - given: a\n    when: b\n    then: c\n');
  write(dir, 'decisions/D-1.yaml', 'id: D-1\nstatus: proposed\nkind: technical\ntitle: Use it\nbinds: [Bookings API]\n');
  for (const [p, t] of Object.entries(extra)) write(dir, p, t);
  return dir;
}
const refClauses = dir => stateOf(dir).s.gate.clauses.filter(c => c.kind === 'ref');

test('inventory: every entry has a record, field and target; lint kinds are named', () => {
  assert.ok(Core.REFS.length >= 40);
  for (const r of Core.REFS) { assert.ok(r.record && r.field && r.target, JSON.stringify(r)); assert.ok(['gate', 'warn', 'existing', 'off'].includes(r.lint)); }
  assert.ok(Core.REFS.some(r => r.record === 'acceptance' && r.field === 'element'));
});

test('resolver: name, identifier path, aka, ambiguous and unresolved', () => {
  const m = Core.parseDsl ? Core.parseDsl(DSL) : null;
  const model = m || stateOf(registry()).model;
  const reg = { model, requirements: [{ id: 'QT-1' }, { id: 'QT-1', _path: 'requirements/b.yaml' }], decisions: [{ id: 'D-1' }], work: [], workIds: ['W-1'] };
  assert.equal(Core.resolveRef(reg, 'element', 'Bookings API').target.name, 'Bookings API');
  assert.equal(Core.resolveRef(reg, 'element', 'Bookings/Bookings API').target.name, 'Bookings API');
  assert.equal(Core.resolveRef(reg, 'element', 'Nope').unresolved, true);
  const amb = Core.resolveRef(reg, 'element', 'Bookings DB');
  assert.equal(amb.ambiguous, true); assert.equal(amb.candidates.length, 2);
  assert.equal(Core.resolveRef(reg, 'element', 'Bookings/Bookings DB').target.name, 'Bookings DB');
  assert.equal(Core.resolveRef(reg, 'element', 'bookingsapi', { by: 'name' }).unresolved, true, 'by name is exact');
  assert.equal(Core.resolveRef(reg, 'decision', 'D-1').target.id, 'D-1');
  assert.equal(Core.resolveRef(reg, 'requirement', 'QT-1').ambiguous, true);
  assert.equal(Core.resolveRef(reg, 'work', 'W-1').target.id, 'W-1');
  assert.equal(Core.resolveRef(reg, 'work', 'W-2').unresolved, true);
  assert.equal(Core.resolveRef(reg, 'element', '').unresolved, true);
  assert.throws(() => Core.resolveRef(reg, 'feature', 'x'));
  assert.equal(Core.resolveElement(model, 'Bookings API').name, 'Bookings API', 'resolveElement keeps its contract');
});

test('DC015: a clean registry has no ref clause; unresolved and ambiguous refs are blocking and name file, field, value', () => {
  assert.deepEqual(refClauses(registry()), []);
  const dir = registry({
    'decisions/D-2.yaml': 'id: D-2\nstatus: proposed\nkind: technical\ntitle: x\nbinds: [Bookings AP, Bookings DB]\nrequirement: QT-9\n',
    'acceptance/AC-2.yaml': 'id: AC-2\nrequirement: QT-1\nelement: Bookings API\nverified_by: [api]\ncases: []\n',
  });
  const cs = refClauses(dir), s = stateOf(dir).s;
  assert.equal(s.gate.ready, false);
  const by = f => cs.find(c => c.ref.field === f && c.file === 'decisions/D-2.yaml');
  assert.match(by('binds').text, /^DC015 decisions\/D-2\.yaml: binds "Bookings AP"/);
  assert.equal(cs.filter(c => c.ref.field === 'binds').length, 2);
  const typo = cs.find(c => c.ref.value === 'Bookings AP');
  assert.equal(typo.ref.kind, 'unresolved'); assert.deepEqual(typo.ref.candidates, []);
  const amb = cs.find(c => c.ref.value === 'Bookings DB');
  assert.equal(amb.ref.kind, 'ambiguous'); assert.equal(amb.ref.candidates.length, 2);
  assert.equal(amb.ref.fix, null, 'two candidates: no one-click fix');
  assert.ok(cs.every(c => c.code === 'DC015'));
  assert.ok(by('requirement') || cs.find(c => c.ref.field === 'requirement'));
});

test('DC015: exactly one candidate offers the fix; superseded decisions and lint: off kinds are not judged', () => {
  const dir = registry({
    'decisions/D-3.yaml': 'id: D-3\nstatus: proposed\nkind: technical\ntitle: x\nbinds: [bookingsapi]\n',
    'decisions/D-old.yaml': 'id: D-old\nstatus: superseded\nkind: technical\ntitle: x\nbinds: [Gone]\n',
    'decisions/D-4.yaml': 'id: D-4\nstatus: proposed\nkind: build\ntitle: x\nwork: W-404\nitem: W-404\n',
  });
  const cs = refClauses(dir);
  assert.equal(cs.length, 1, cs.map(c => c.text).join('\n'));
  assert.deepEqual(cs[0].ref.fix, { field: 'binds', from: 'bookingsapi', to: 'Bookings API' });
});

test('DC015: feature, test scenario, ui spec, parity and proposal refs block; each good ref passes', () => {
  const good = registry({
    'ui/specs/orders.json': JSON.stringify({ screen: 'orders', component: 'Bookings API' }),
    'features/F-1.yaml': 'id: F-1\ntitle: t\nelements: [Bookings API]\nrequirements: [QT-1]\nacceptance: [AC-1]\nscreens: [orders]\ntest_scenarios: [QT-1-ts-01]\n',
    'test-scenarios/QT-1-ts-01.yaml': 'id: QT-1-ts-01\nrequirement: QT-1\nscreen: orders\nelement: Bookings API\n',
    'parity/scenarios/P-1.yaml': 'id: P-1\nscreen: orders\nsteps: []\n',
    'proposals/P-1.yaml': 'id: P-1\nstatus: minted\nelements: [Bookings API]\nbinds: [Bookings API]\n',
  });
  assert.deepEqual(refClauses(good).map(c => c.text), []);
  const bad = registry({
    'ui/specs/orders.json': JSON.stringify({ screen: 'orders', component: 'Gone Component' }),
    'features/F-1.yaml': 'id: F-1\ntitle: t\nelements: [Gone]\nrequirements: [QT-9]\nacceptance: [AC-9]\nscreens: [nope]\ntest_scenarios: [TS-9]\n',
    'test-scenarios/TS-1.yaml': 'id: TS-1\nrequirement: QT-9\nscreen: nope\nelement: Gone\n',
    'parity/scenarios/P-1.yaml': 'id: P-1\nscreen: nope\nsteps: []\n',
    'proposals/P-1.yaml': 'id: P-1\nstatus: minted\nelements: [Gone]\nbinds: [Gone]\n',
  });
  // The ui spec's component (exempt: a spec may be minted before its element, or name an overlay) is not judged.
  const cs = refClauses(bad);
  assert.deepEqual(cs.map(c => `${c.file} ${c.ref.field}=${c.ref.value}`).sort(), [
    'features/F-1.yaml acceptance=AC-9', 'features/F-1.yaml elements=Gone', 'features/F-1.yaml requirements=QT-9', 'features/F-1.yaml screens=nope', 'features/F-1.yaml test_scenarios=TS-9',
    'parity/scenarios/P-1.yaml screen=nope', 'proposals/P-1.yaml binds=Gone', 'proposals/P-1.yaml elements=Gone',
    'test-scenarios/TS-1.yaml element=Gone', 'test-scenarios/TS-1.yaml requirement=QT-9', 'test-scenarios/TS-1.yaml screen=nope'].sort());
  assert.ok(stateOf(bad).s.gate.clauses.some(c => c.kind === 'ref') && !stateOf(bad).s.gate.ready);
});

test('DC015: a screen ref is not judged in a registry with no ui/specs at all', () => {
  const dir = registry({ 'parity/scenarios/P-1.yaml': 'id: P-1\nscreen: tags\nsteps: []\n', 'features/F-1.yaml': 'id: F-1\ntitle: t\nscreens: [tags]\n' });
  assert.deepEqual(refClauses(dir), []);
});

test('DC015: a ledger row naming something that is gone is a warning, once per value, and never blocks', () => {
  const row = (o, i) => JSON.stringify({ ts: `2026-12-0${i}T00:00:00Z`, kind: 'needs_decision', ...o });
  const dir = registry({ 'ledger/x.jsonl': [row({ element: 'Old Service' }, 1), row({ element: 'Old Service' }, 2), row({ element: 'Bookings API' }, 3)].join('\n') + '\n' });
  const g = stateOf(dir).s.gate;
  assert.deepEqual(g.clauses.filter(c => c.kind === 'ref'), []);
  const w = g.warnings.filter(c => c.kind === 'ref');
  assert.equal(w.length, 1, JSON.stringify(g.warnings));
  assert.match(w[0].text, /2 ledger rows with element "Old Service" refer to an element that no longer exists/);
});

test('DC015: a model that does not parse reports no element ref clauses (the model error comes first)', () => {
  const dir = registry();
  write(dir, 'model/workspace.dsl', 'workspace { model { broken ');
  const s = Headless.checkState(dir, {});
  const gate = s.gate || (s.s && s.s.gate);
  assert.ok(!(gate && gate.clauses || []).some(c => c.kind === 'ref'));
});

test('every example and fixture registry: DC015 blocks only the one fixture that dangles by design (feature, test scenario, parity, proposal refs included)', () => {
  const ROOT = path.join(__dirname, '..');
  const found = [], warned = [];
  (function walk(d, depth) {
    if (depth > 4 || /node_modules|\.git$|app-work/.test(d)) return;
    if (fs.existsSync(path.join(d, 'designc.json'))) {
      let st; try { st = Headless.checkState(d, {}); } catch { return; }
      const g = st && (st.gate || (st.s && st.s.gate));
      const n = g ? g.clauses.filter(c => c.kind === 'ref').length : 0;
      if (n) found.push(path.relative(ROOT, d));
      // MM2b: the ledger refs are advisory; the one fixture whose ledger names elements its model lacks warns and still never blocks.
      if (g && (g.warnings || []).some(w => w.kind === 'ref')) warned.push(path.relative(ROOT, d));
      return;
    }
    for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
  })(ROOT, 0);
  assert.deepEqual(found, ['fixtures/records-convert']);
  assert.deepEqual(warned, ['fixtures/system3-registry']);
});

test('rename: an element rename rewrites decision, requirement, acceptance refs together, lists the files, and the gate stays green', () => {
  const dir = registry(), st = stateOf(dir);
  const el = [...st.model.elements.values()].find(e => e.name === 'Bookings API');
  const pos = el.defs ? null : null;
  const def = st.model.symbols.defs.find(d => d.id === el.id);
  const p = Refactor.renamePlan({ files: st.files, cfgModel: st.cfgModel, at: { path: 'model/workspace.dsl', line0: def.nameAt.line - 1, character: def.nameAt.c + 2 }, newName: 'Pricing API' });
  assert.equal(p.error, undefined, p.error);
  assert.deepEqual(p.files, ['acceptance/AC-1.yaml', 'decisions/D-1.yaml', 'model/workspace.dsl', 'requirements/QT-1.yaml']);
  const after = applyEdits(st.files, p.edits);
  for (const f of p.files) write(dir, f, after[f]);
  assert.match(read(dir, 'acceptance/AC-1.yaml'), /element: Pricing API/);
  assert.match(read(dir, 'decisions/D-1.yaml'), /binds: \[Pricing API\]/);
  assert.match(read(dir, 'requirements/QT-1.yaml'), /elements: \[Pricing API\]/);
  assert.deepEqual(refClauses(dir), []);
});

test('rename: path-form refs keep their form, a renamed parent changes its segment, and an ambiguous name is refused', () => {
  const dir = registry({ 'decisions/D-5.yaml': 'id: D-5\nstatus: proposed\nkind: technical\ntitle: x\nbinds: [Bookings API]\n',
    'acceptance/AC-5.yaml': 'id: AC-5\nrequirement: QT-1\nelement: Bookings/Bookings API\nverified_by: [api]\ncases: []\n' });
  const st = stateOf(dir);
  const plan = (name, newName) => {
    const el = [...st.model.elements.values()].find(e => e.name === name), def = st.model.symbols.defs.find(d => d.id === el.id);
    return Refactor.renamePlan({ files: st.files, cfgModel: st.cfgModel, at: { path: 'model/workspace.dsl', line0: def.nameAt.line - 1, character: def.nameAt.c + 2 }, newName });
  };
  let p = plan('Bookings API', 'Pricing API');
  assert.equal(p.error, undefined, p.error);
  let after = applyEdits(st.files, p.edits);
  assert.match(after['acceptance/AC-5.yaml'], /element: Bookings\/Pricing API/);
  assert.match(after['decisions/D-5.yaml'], /binds: \[Pricing API\]/);
  p = plan('Bookings', 'Reservations');
  assert.equal(p.error, undefined, p.error);
  after = applyEdits(st.files, p.edits);
  assert.match(after['acceptance/AC-5.yaml'], /element: Reservations\/Bookings API/);
  assert.match(after['decisions/D-5.yaml'], /binds: \[Bookings API\]/);
  assert.match(plan('Bookings DB', 'Store').error, /2 elements/);
});

test('delete: removing an element makes the gate name the dangling ref', () => {
  const dir = registry();
  write(dir, 'model/workspace.dsl', DSL.replace(/      api = container[\s\S]*?\n      }\n/, '').replace(/    reseller -> api[\s\S]*?\n    }\n(?=  })/, ''));
  const cs = refClauses(dir);
  assert.ok(cs.some(c => c.file === 'decisions/D-1.yaml' && c.ref.value === 'Bookings API'), cs.map(c => c.text).join('\n'));
});

test('the canvas rename goes through Refactor.renamePlan and reads the record folders from the inventory', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer/mergedview.js'), 'utf8');
  assert.match(src, /Refactor\.renamePlan\(/);
  assert.doesNotMatch(src, /setField\(A\.modelText, \{ kind: 'element', ref: mmRef\(d\) \}, 'name'/);
  const dirs = /for \(const dir of \[([^\]]+)\]\)/.exec(src)[1].split(',').map(x => x.trim().replace(/'/g, ''));
  const inv = [...new Set(Core.REFS.filter(r => r.target === 'element' && r.rewrite !== false && !r.field.includes('[')).map(r => r.dir))].sort();
  assert.deepEqual(dirs.slice().sort(), inv, 'the canvas rename reads exactly the folders the inventory rewrites');
  const cv = fs.readFileSync(path.join(__dirname, '..', 'renderer/canvas/canvas.js'), 'utf8');
  assert.match(cv, /host\.renameElement/);
});
