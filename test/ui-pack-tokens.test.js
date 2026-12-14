// Token problems show up where they belong: in the kind: ui registry (gate), at mint, and at Pin.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Ui = require('../renderer/ui.js');
const GateInputs = require('../renderer/gate-inputs.js');

const FX = path.join(__dirname, '..', 'fixtures');
const rd = p => fs.readFileSync(path.join(FX, p), 'utf8');
const MODEL = 'workspace { model { s = softwareSystem "S" { a = container "A" } } }';
const comp = (name, token) => JSON.stringify({ ...JSON.parse(rd('ui-pack-registry/ui/components/MetricCard.json')), name, props: { label: { type: 'string', required: true }, gap: { type: 'token', token } } });
const TOKENS = JSON.stringify({ space: { 1: { $value: '1' } }, color: { fg: { $value: '#000' } } });
const run = (cfg, files) => { const a = GateInputs.assemble({ cfg, files: { 'model/workspace.dsl': MODEL, ...files } }); return { a, ...GateInputs.run(a) }; };
const uiClauses = g => g.clauses.filter(c => c.kind === 'ui').map(c => c.text);

test('kind: ui gate: a token prop naming a missing group is reported at ui/components, not ui/pack', () => {
  const { a, gate } = run({ kind: 'ui' }, { 'ui/components/Box.json': comp('Box', 'density'), 'design-tokens/tokens.json': TOKENS });
  assert.ok(a.gateInputs.uiLibrary);
  const t = uiClauses(gate);
  assert.equal(t.length, 1, JSON.stringify(t));
  assert.match(t[0], /^ui\/components\/Box\.json \/props\/gap: Unknown token group 'density'/);
  assert.doesNotMatch(t[0], /ui\/pack/);
});

test('kind: ui gate: no tokens file names the registry, a good file and an empty registry give no clause', () => {
  const t = uiClauses(run({ kind: 'ui' }, { 'ui/components/Box.json': comp('Box', 'space') }).gate);
  assert.equal(t.length, 1);
  assert.match(t[0], /^ui\/components: .*design-tokens\/tokens\.json is missing.* in this registry/);
  assert.deepEqual(uiClauses(run({ kind: 'ui' }, { 'ui/components/Box.json': comp('Box', 'space'), 'design-tokens/tokens.json': TOKENS }).gate), []);
  const none = run({ kind: 'ui' }, {});
  assert.equal(none.a.gateInputs.uiLibrary, null);
  assert.deepEqual(uiClauses(none.gate), []);
});

test('a project registry is unchanged: ui/components there are not judged', () => {
  const { a, gate } = run({}, { 'ui/components/Box.json': comp('Box', 'density'), 'design-tokens/tokens.json': TOKENS });
  assert.equal(a.gateInputs.uiLibrary, null);
  assert.deepEqual(uiClauses(gate), []);
});

test('the app path (Core.gate with uiLibrary) gives the same clauses as the headless path', () => {
  const files = { 'ui/components/Box.json': comp('Box', 'density'), 'design-tokens/tokens.json': TOKENS };
  const { a, gate } = run({ kind: 'ui' }, files);
  const Core = require('../renderer/core.js');
  const lib = { components: [{ path: 'ui/components/Box.json', text: files['ui/components/Box.json'] }], templates: [] };
  const g = Core.gate({ ...a.gateInputs, diags: [], uiLibrary: lib });
  assert.deepEqual(uiClauses(g), uiClauses(gate));
});

test('mint_ui_component tokens: missing group and malformed file refuse; no file is a note', () => {
  const doc = JSON.parse(comp('Box', 'density'));
  const bad = Ui.catalogueTokens(doc, TOKENS);
  assert.match(bad.error, /'density'.*Available groups: space, color/);
  assert.match(Ui.catalogueTokens(doc, '{nope').error, /does not parse/);
  const note = Ui.catalogueTokens(doc, null);
  assert.equal(note.error, undefined);
  assert.match(note.note, /design-tokens\/tokens\.json is still needed in this registry.*density/);
  assert.deepEqual(Ui.catalogueTokens(JSON.parse(comp('Box', 'space')), TOKENS), {});
  assert.deepEqual(Ui.catalogueTokens({ name: 'P', props: { a: { type: 'string' } } }, null), {});
});

const src = { components: [{ path: 'ui/components/Box.json', text: comp('Box', 'space') }], templates: [] };
test('pin: no project tokens, the pack registry has them: copy', () => {
  assert.deepEqual(Ui.pinTokens({ src, projectTokens: null, sourceTokens: TOKENS, registry: 'acme-ui' }), { copy: TOKENS });
});
test('pin: a project file lacking a group is never copied over and names the project file', () => {
  const r = Ui.pinTokens({ src, projectTokens: JSON.stringify({ color: { a: { $value: 'x' } } }), sourceTokens: TOKENS, registry: 'acme-ui' });
  assert.equal(r.where, 'project');
  assert.match(r.error, /This project's design-tokens\/tokens\.json lacks the token group 'space'.*not overwritten/);
  assert.equal(r.copy, undefined);
});
test('pin: neither has a file, the pack registry needs one; a broken pack is the pack registry\'s to fix', () => {
  const r = Ui.pinTokens({ src, projectTokens: null, sourceTokens: null, registry: 'acme-ui' });
  assert.match(r.error, /neither has the pack registry.*acme-ui needs one/s);
  const broken = Ui.pinTokens({ src: { components: [{ path: 'ui/components/X.json', text: '{nope' }], templates: [] }, projectTokens: null, sourceTokens: null, registry: 'acme-ui' });
  assert.equal(broken.where, 'pack');
  assert.match(broken.error, /The pack in acme-ui has problems: ui\/components\/X\.json does not parse.*Fix it there/);
});
test('pin: a pack with no token props never mentions tokens', () => {
  const plain = { components: [{ path: 'ui/components/P.json', text: JSON.stringify({ ...JSON.parse(comp('P', 'space')), props: {} }) }], templates: [] };
  assert.deepEqual(Ui.pinTokens({ src: plain, projectTokens: null, sourceTokens: null, registry: 'r' }), {});
});
test('the fixture pack still pins with its fixture tokens', () => {
  const s = { components: fs.readdirSync(path.join(FX, 'ui-pack-registry/ui/components')).map(f => ({ path: `ui/components/${f}`, text: rd(`ui-pack-registry/ui/components/${f}`) })), templates: [] };
  assert.deepEqual(Ui.pinTokens({ src: s, projectTokens: rd('ui-project/design-tokens/tokens.json'), sourceTokens: null, registry: 'acme-ui' }), {});
});
