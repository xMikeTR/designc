// A planned pack entry: a draft written by Start change for a component a mockup places that does not exist yet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Ui = require('../renderer/ui.js');
const { load } = require('./helpers/ui.js');
const { fixture, inputs } = require('./helpers/handover-ui.js');

const planIn = (pack, name) => ({ ...pack, components: pack.components.map(f => { const m = JSON.parse(f.text); return m.name === name ? { ...f, text: JSON.stringify({ ...m, status: 'planned' }, null, 2) + '\n' } : f; }) });
const usedName = specObj => Object.values(specObj.slots).flat()[0].component;

test('checkSpec: a planned component is a note, a minted one is still an error, and binding skips planned', () => {
  const b = load(), spec = b.specs[0], name = usedName(JSON.parse(spec.text));
  const groups = Ui.tokenGroups(b.tokens);
  const check = status => {
    const pack = { ...b.pack, components: b.pack.components.map(f => { const m = JSON.parse(f.text); return m.name === name ? { ...f, text: JSON.stringify({ ...m, status }) } : f; }) };
    return Ui.checkSpec(spec.path, spec.text, { pack: Ui.readPack(pack, groups), groups });
  };
  const p = check('planned');
  assert.deepEqual(p.problems, []);
  assert.ok(p.notes.some(n => n.includes(`'${name}' is planned`)));
  assert.ok(check('minted').problems.some(x => x.includes('not bound')));
  const lib = { components: planIn(b.pack, name).components.map(x => ({ ...x, path: x.path.replace('ui/pack/', 'ui/') })), templates: [] };
  const plan = Ui.planBind({ lib, tokensText: b.tokens, paths: lib.components.map(x => x.path) });
  assert.ok(!plan.bind.some(x => x.name === name));
  assert.ok(plan.skipped.some(x => /only a minted file/.test(x.reason)));
});

test('a planned entry is outside the pinned pack: the hash and the pack diff ignore it', () => {
  const b = load();
  const extra = { path: 'ui/pack/components/Newish.json', text: JSON.stringify({ name: 'Newish', status: 'planned' }) };
  const withExtra = { ...b.pack, components: [...b.pack.components, extra] };
  assert.equal(Ui.isPlanned(extra), true);
  assert.equal(Ui.packHash(Ui.packFiles(Ui.withoutPlanned(withExtra), 'ui/pack/'), b.hash), Ui.packHash(Ui.packFiles(b.pack, 'ui/pack/'), b.hash));
  const m = Core.parse('workspace { model { a = person "A"\n b = softwareSystem "B"\n a -> b "uses" } }');
  const gate = pack => Core.gate({ model: m, diags: [], decisions: [], requirements: [], ledger: b.ledger, tokens: b.tokens, ui: { pack, specs: b.specs, holdouts: b.holdouts, scenarios: b.scenarios } });
  assert.ok(!gate(withExtra).clauses.some(x => /edited after it was pinned/.test(x.text)));
  assert.ok(gate({ ...b.pack, components: [...b.pack.components, { path: 'ui/pack/components/Other.json', text: '{}' }] }).clauses.some(x => /edited after it was pinned/.test(x.text)));
});

test('handover: ui.json marks a planned component and BUILD.md lists it as a build item first', () => {
  const f = fixture(), name = usedName(f.specObj);
  const planned = { ...f.ui, pack: planIn(f.ui.pack, name) };
  const p = Core.handoverPlan(inputs(f, { ui: planned }));
  const doc = JSON.parse(p.files.find(x => x.path.endsWith('/ui.json')).text);
  const comps = doc.screens[0].components;
  assert.equal(comps.find(c => c.name === name).status, 'planned');
  assert.ok(comps.filter(c => c.name !== name).every(c => c.status === undefined));
  const brief = p.files.find(x => x.path.endsWith('/BUILD.md')).text;
  assert.match(brief, new RegExp(`Build these components first[^\\n]*${name}`));
  const plain = Core.handoverPlan(inputs(f));
  assert.ok(!/Build these components first/.test(plain.files.find(x => x.path.endsWith('/BUILD.md')).text));
});
