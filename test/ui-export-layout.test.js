// G4: `export` on a component manifest, `layout` on a template, the Catalogue agent that fills them, the handover copies, and
// the generated scenario test that renders a default or named page inside the app's optional ui-contract/setup.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const Core = require('../renderer/core.js');
const Ui = require('../renderer/ui.js');
const TS = require('../renderer/test-scenarios.js');
const { load } = require('./helpers/ui.js');
const { fixture, inputs } = require('./helpers/handover-ui.js');

const ROOT = path.join(__dirname, '..');
const L = load();
const comp = () => JSON.parse(L.pack.components.find(c => /Button\.json$/.test(c.path)).text);
const tpl = () => JSON.parse(L.pack.templates.find(c => /list-detail\.json$/.test(c.path)).text);
const msgs = (id, d) => Ui.validate(id, d).map(e => `${e.at}: ${e.msg}`);

test('component manifest: export is optional, default or named, nothing else', () => {
  assert.deepEqual(msgs('ui-component-manifest', comp()), []);
  for (const e of ['default', 'named']) assert.deepEqual(msgs('ui-component-manifest', { ...comp(), export: e }), []);
  assert.ok(msgs('ui-component-manifest', { ...comp(), export: 'Button' }).length);
  assert.ok(msgs('ui-component-manifest', { ...comp(), export: '' }).length);
});

test('template: layout needs a non-empty import and an identifier or default export, and no other key', () => {
  assert.deepEqual(msgs('ui-template', tpl()), []);
  for (const exp of ['default', 'AppLayout', '_Shell$1']) assert.deepEqual(msgs('ui-template', { ...tpl(), layout: { import: '@/layout', export: exp } }), [], exp);
  const bad = l => msgs('ui-template', { ...tpl(), layout: l });
  assert.ok(bad({ import: '@/layout' }).some(m => /export/.test(m)), 'export required');
  assert.ok(bad({ export: 'default' }).some(m => /import/.test(m)), 'import required');
  assert.ok(bad({ import: '', export: 'default' }).length, 'empty import');
  assert.ok(bad({ import: '@/layout', export: 'not an id' }).length, 'export must be an identifier');
  assert.ok(bad({ import: '@/layout', export: '1x' }).length);
  assert.ok(bad({ import: '@/layout', export: 'default', extra: 1 }).length, 'additional property');
});

test('existing packs without the fields still read clean and hash as before', () => {
  const v = Ui.packView(L.pack, Ui.tokenGroups(L.tokens));
  assert.deepEqual(v.problems, []);
  assert.equal(Ui.packHash(Ui.packFiles(L.pack, 'ui/pack/'), Core._shared.hash16), 'ddd5b6403b26e7a4'); // pinned before this change
  const r = Ui.mintCatalogue({ kind: 'component', doc: { ...comp(), status: 'minted', export: 'default' } });
  assert.equal(r.error, undefined);
  assert.equal(JSON.parse(r.text).export, 'default');
  const t = Ui.mintCatalogue({ kind: 'template', doc: { ...tpl(), status: 'minted', layout: { import: '@/AppLayout', export: 'AppLayout' } } });
  assert.equal(t.error, undefined);
  assert.ok(Ui.mintCatalogue({ kind: 'template', doc: { ...tpl(), status: 'minted', layout: { import: '@/x' } } }).error);
});

test('renderer/ui-schemas.js is generated from docs', () => {
  cp.execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-ui-schemas.js'), '--check'], { stdio: 'pipe' });
});

test('handover copies of a manifest and a template carry export and layout unchanged', () => {
  const f = fixture();
  const btn = f.ui.pack.components.find(c => /Button\.json$/.test(c.path));
  const t = f.ui.pack.templates.find(c => /list-detail\.json$/.test(c.path));
  btn.text = JSON.stringify({ ...JSON.parse(btn.text), export: 'default' }, null, 2) + '\n';
  t.text = JSON.stringify({ ...JSON.parse(t.text), layout: { import: '@/AppLayout', export: 'default' } }, null, 2) + '\n';
  const p = Core.handoverPlan(inputs(f));
  const at = rel => p.files.find(x => x.path === `handovers/${p.id}/${rel}`);
  assert.equal(at('ui/pack/components/Button.json').text, btn.text);
  assert.equal(at('ui/pack/templates/list-detail.json').text, t.text);
  assert.equal(JSON.parse(at('ui/pack/components/Button.json').text).export, 'default');
  assert.deepEqual(JSON.parse(at('ui/pack/templates/list-detail.json').text).layout, { import: '@/AppLayout', export: 'default' });
});

test('the ui-pack skill knows export, layout, never inventing a layout, and the small-component rule', () => {
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'agent.js'), 'utf8');
  const line = fs.readFileSync(path.join(ROOT, 'skills', 'ui-pack', 'SKILL.md'), 'utf8');
  assert.match(line, /`export`/);
  assert.match(line, /`layout`/);
  assert.match(line, /never invent/i);
  assert.match(line, /small component in the app/);
  assert.match(line, /do not catalogue a prop the component does not accept/i);
  const tools = src.split('\n').filter(l => /^\s*mint_ui_(component|template):\s*\{ d:/.test(l)).join('\n');
  assert.match(tools, /export/);
  assert.match(tools, /layout/);
});

const compiled = (component = 'OrdersList') => ({ id: 'X-1', path: 'test-scenarios/X-1.yaml', screen: 'orders', component, file: 'src/pages/OrdersList.tsx', state: 'ready',
  cases: [{ title: 'one', request: { method: 'POST', path: '/x', body: {} }, steps: [{ verb: 'click', role: 'button', name: 'Go' }] }] });
test('scenario test: page may be a named or a default export, and renders inside ui-contract/setup when it exists', () => {
  const t = TS.testFile('orders', [compiled()]);
  assert.match(t, /import \* as PageModule from "\.\.\/\.\.\/src\/pages\/OrdersList";/);
  assert.match(t, /\(PageModule as any\)\["OrdersList"\] \?\? \(PageModule as any\)\.default/);
  assert.match(t, /import\.meta\.glob\("\.\.\/setup\.\{tsx,jsx\}", \{ eager: true \}\)/);
  assert.match(t, /<Setup><div data-testid="ui-root"><Page \/><\/div><\/Setup>/);
  assert.match(t, /\(\{ children \}: \{ children: React\.ReactNode \}\) => <>\{children\}<\/>/, 'plain wrapper when there is no setup');
  assert.doesNotMatch(t, /import \{ OrdersList as Page \}/);
});

test('component manifest: prop types node and icon are allowed, an unknown type is not', () => {
  const withProp = t => ({ ...comp(), props: { ...comp().props, extra: { type: t } } });
  for (const t of ['node', 'icon']) assert.deepEqual(msgs('ui-component-manifest', withProp(t)), []);
  assert.ok(msgs('ui-component-manifest', withProp('widget')).length);
});

test('placement check: node and icon props take strings, anything else is refused', () => {
  const G = Ui.tokenGroups(L.tokens), spec = L.specs[0];
  const comps = L.pack.components.map(f => (/Button\.json$/.test(f.path)
    ? { ...f, text: JSON.stringify({ ...JSON.parse(f.text), props: { ...JSON.parse(f.text).props, body: { type: 'node' }, glyph: { type: 'icon' } } }) } : f));
  const pack = Ui.readPack({ components: comps, templates: L.pack.templates }, G);
  const withProps = props => {
    const d = JSON.parse(spec.text);
    const pl = Object.values(d.slots).flat().find(p => p.component === 'Button');
    pl.props = { ...(pl.props || {}), ...props };
    return JSON.stringify(d);
  };
  const run = props => Ui.checkSpec(spec.path, withProps(props), { pack, groups: G }).problems.join('\n');
  assert.doesNotMatch(run({ body: 'Save', glyph: 'save' }), /Expected a string/);
  assert.match(run({ body: 3, glyph: 'save' }), /Expected a string/);
  assert.match(run({ body: 'Save', glyph: true }), /Expected a string/);
});
