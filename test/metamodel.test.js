// MM1: the d.* property profile is defined once, in metamodel/designc.yaml; core.js SPECS and vocabulary.js CORE_PROPS are built from it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const yaml = require('js-yaml');
const MM = require('../renderer/metamodel.js');
const snap = require('./fixtures/metamodel-snapshot.json'); // SPECS and CORE_PROPS as they were written by hand, before MM1
const ROOT = path.join(__dirname, '..');

test('built tables deep-equal the pre-MM1 hand-written SPECS and CORE_PROPS', () => {
  const b = MM.load();
  assert.deepEqual(b.SPECS, snap.SPECS);
  assert.deepEqual(b.CORE_PROPS, snap.CORE_PROPS);
});

test('the runtime kinds table (kinds: in the YAML) is the one the snapshot pins: params, defaults, rules, inference', () => {
  assert.deepEqual(MM.load().KINDS, snap.KINDS);
});

test('vocabulary CORE_PROPS and core specs come from the same file', () => {
  const V = require('../renderer/canvas/vocabulary.js');
  assert.deepEqual(V.CORE_PROPS, snap.CORE_PROPS);
  const Core = require('../renderer/core.js');
  for (const t of ['element', 'relationship']) for (const [k, s] of Object.entries(snap.SPECS[t])) assert.deepEqual(Core.specsFor(t)[k], s, `${t} ${k}`);
});

test('each load is a fresh copy (registerProperties cannot leak into the next load)', () => {
  const a = MM.load(); a.SPECS.element['d.x'] = { k: 'str' }; a.SPECS.element['d.critical'].v.push('maybe');
  assert.equal(MM.load().SPECS.element['d.x'], undefined);
  assert.deepEqual(MM.load().SPECS.element['d.critical'].v, ['yes', 'no']);
});

test('DC000 behaviour is unchanged: unknown and badly valued d.* properties', () => {
  const Core = require('../renderer/core.js');
  const dsl = `workspace {\n model {\n  s = softwareSystem "S" {\n   a = container "A" { properties { "d.critcal" "yes" "d.critical" "maybe" } }\n  }\n }\n}\n`;
  const msgs = Core.check(Core.parse(dsl), {}).filter(d => d.code === 'DC000').map(d => d.msg + '|' + d.hint);
  assert.ok(msgs.some(m => m.includes('unknown design property "d.critcal"') && m.includes('did you mean "d.critical"?')), msgs.join('\n'));
  assert.ok(msgs.some(m => m.includes('"d.critical" = "maybe"') && m.includes('expected yes | no')), msgs.join('\n'));
});

test('renderer/metamodel-data.js is generated from the YAML and not stale', () => {
  cp.execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-metamodel.js'), '--check'], { stdio: 'pipe' });
  assert.deepEqual(require('../renderer/metamodel-data.js'), yaml.load(fs.readFileSync(path.join(ROOT, 'metamodel', 'designc.yaml'), 'utf8')));
});

test('a malformed or unknown key fails loudly, naming the key', () => {
  const good = () => yaml.load(fs.readFileSync(path.join(ROOT, 'metamodel', 'designc.yaml'), 'utf8'));
  const fails = (mut, re) => { const d = good(); mut(d); assert.throws(() => MM.build(d), re); };
  fails(d => { d.element['d.critical'].kind = 'bool'; }, /element d\.critical: field "kind" must be one of/);
  fails(d => { d.element['d.critical'].valuez = ['a']; }, /element d\.critical: unknown field "valuez"/);
  fails(d => { delete d.element['d.risk'].values; }, /element d\.risk: field "values" must be a non-empty list/);
  fails(d => { d.element['d.zone'].values = ['a']; }, /element d\.zone: field "values" is only for kind enum/);
  fails(d => { delete d.element['d.zone'].doc; }, /element d\.zone: fields "group" and "doc" go together/);
  fails(d => { d.element['zone'] = { kind: 'str' }; }, /element zone: "zone" is not a d\.\* property name/);
  fails(d => { d.relationship['d.retry'] = 'sync'; }, /relationship d\.retry: expected a map/);
  fails(d => { d.nodes = {}; }, /unknown top-level key "nodes"/);
  fails(d => { delete d.relationship; }, /relationship: missing/);
});

test('the generator rejects a bad YAML key and names it', () => {
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mm-'));
  fs.mkdirSync(path.join(tmp, 'metamodel')); fs.mkdirSync(path.join(tmp, 'scripts')); fs.mkdirSync(path.join(tmp, 'renderer'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'gen-metamodel.js'), path.join(tmp, 'scripts', 'gen-metamodel.js'));
  fs.copyFileSync(path.join(ROOT, 'renderer', 'metamodel.js'), path.join(tmp, 'renderer', 'metamodel.js'));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'));
  fs.writeFileSync(path.join(tmp, 'metamodel', 'designc.yaml'), 'element:\n  d.oops: {kind: enum}\nrelationship: {}\n');
  const r = cp.spawnSync(process.execPath, [path.join(tmp, 'scripts', 'gen-metamodel.js')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /element d\.oops/);
});

test('MM2 refs: the inventory is validated and defaulted', () => {
  const base = () => yaml.load(fs.readFileSync(path.join(ROOT, 'metamodel/designc.yaml'), 'utf8'));
  assert.ok(MM.load().REFS.length >= 40);
  const bad = patch => { const d = base(); patch(d); assert.throws(() => MM.build(d)); };
  bad(d => { d.refs[0].target = 'nonsense'; });
  bad(d => { d.refs.push({ ...d.refs[0] }); });
  bad(d => { d.refs.push({ record: 'x', dir: 'x', field: 'f', target: 'element', lint: 'off' }); });
});
