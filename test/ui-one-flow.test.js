// One flow from the project: Compose adds or changes a pack component or template (validation, plan, policy, confinement) and Bind from the project.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Ui = require('../renderer/ui.js');
const Policy = require('../renderer/policy.js');
const Paths = require('../paths.js');
const { load } = require('./helpers/ui.js');

const FX = path.join(__dirname, '..', 'fixtures', 'ui-pack-registry');
const rd = p => fs.readFileSync(path.join(FX, p), 'utf8');
const TOKENS = JSON.stringify({ space: { 1: { $value: '1' } }, color: { fg: { $value: '#000' } }, density: { c: { $value: '1' } }, tone: { a: { $value: '1' } } });
const table = (over = {}) => ({ name: 'Table', import: '@your-org/ui', category: 'table', description: 'A sortable table of many records', useWhen: ['many rows'], avoidWhen: ['one row'], props: { density: { type: 'token', token: 'density' } }, data: { rows: { shape: 'table', required: true } }, states: ['loading', 'empty', 'error', 'ready'], status: 'minted', source: { path: 'src/Table.tsx' }, ...over });
const sourceOf = () => ({ components: fs.readdirSync(path.join(FX, 'ui/components')).map(f => ({ path: `ui/components/${f}`, text: rd(`ui/components/${f}`) })), templates: fs.readdirSync(path.join(FX, 'ui/templates')).map(f => ({ path: `ui/templates/${f}`, text: rd(`ui/templates/${f}`) })) });
const plan = (o = {}) => Ui.planPackEdit({ kind: 'component', doc: table(), source: sourceOf(), pack: sourceOf() && { components: sourceOf().components.map(f => ({ ...f, path: f.path.replace('ui/', 'ui/pack/') })), templates: sourceOf().templates.map(f => ({ ...f, path: f.path.replace('ui/', 'ui/pack/') })) }, sourceTokens: TOKENS, projectTokens: TOKENS, registry: 'acme-ui', ...o });

test('planPackEdit: a new component is written as bound; the agent supplies minted or none, never bound', () => {
  const r = plan();
  assert.equal(r.error, undefined, r.error);
  assert.equal(r.path, 'ui/components/Table.json');
  assert.equal(JSON.parse(r.text).status, 'bound');
  assert.equal(r.before, null);
  assert.equal(r.text, JSON.stringify({ ...table(), status: 'bound' }, null, 2) + '\n');
  const { status: _s, ...none } = table();
  assert.equal(JSON.parse(plan({ doc: none }).text).status, 'bound');
  assert.equal(JSON.parse(plan({ doc: table({ status: 'none' }) }).text).status, 'bound');
  assert.match(plan({ doc: table({ status: 'bound' }) }).error, /never passes bound|status must be/);
  assert.match(plan({ doc: table({ status: 'approved' }) }).error, /status must be/);
});

test('planPackEdit: schema, name and kind are checked before any card', () => {
  assert.match(plan({ doc: { name: 'Odd' } }).error, /fails its schema/);
  assert.match(plan({ doc: table({ name: '../x' }) }).error, /name must be/);
  assert.match(plan({ kind: 'widget' }).error, /kind must be/);
  assert.match(plan({ doc: '{' }).error, /does not parse/);
  assert.match(plan({ doc: [1] }).error, /JSON object/);
  const tpl = JSON.parse(rd('ui/templates/list-detail.json'));
  const t = Ui.planPackEdit({ kind: 'template', doc: { ...tpl, name: 'wide', status: 'minted' }, source: sourceOf(), pack: { components: [], templates: [] }, sourceTokens: TOKENS, projectTokens: TOKENS, registry: 'acme-ui' });
  assert.equal(t.error, undefined, t.error);
  assert.equal(t.path, 'ui/templates/wide.json');
  assert.match(Ui.planPackEdit({ kind: 'template', doc: { name: 'x', status: 'minted' }, source: sourceOf(), registry: 'acme-ui' }).error, /fails its schema/);
});

test('planPackEdit: token groups are checked against the pack registry tokens AND the project tokens', () => {
  const bad = table({ props: { density: { type: 'token', token: 'nope' } } });
  assert.match(plan({ doc: bad }).error, /schema|token group 'nope'/);
  const noDensity = JSON.stringify({ space: { 1: { $value: '1' } }, color: { fg: { $value: '#000' } }, tone: { a: { $value: '1' } } });
  assert.match(plan({ sourceTokens: noDensity }).error, /'density' is not in this registry/);
  assert.match(plan({ projectTokens: noDensity }).error, /This project's design-tokens\/tokens\.json lacks the token group 'density'.*then ask again\./);
  assert.match(plan({ projectTokens: '{' }).error, /does not parse/);
  // The project has none: the pack registry's file is copied when it satisfies the pack; the card says so.
  const copy = plan({ projectTokens: null });
  assert.equal(copy.error, undefined, copy.error);
  assert.equal(copy.copyTokens, true);
  // The pack registry has none: a note on the card (same as Catalogue), and the project's own file decides.
  const note = plan({ sourceTokens: null });
  assert.equal(note.error, undefined, note.error);
  assert.match(note.notes.join(' '), /still needed in this registry/);
  assert.match(plan({ sourceTokens: null, projectTokens: null }).error, /neither has the pack registry/);
});

test('planPackEdit: a change to an existing file carries the registry text for the diff; identical is refused; minted under the same name is replaced', () => {
  const btn = JSON.parse(rd('ui/components/Button.json'));
  const changed = { ...btn, props: { ...btn.props, size: { type: 'enum', values: ['s', 'm'] } }, status: 'minted' };
  const r = plan({ doc: changed });
  assert.equal(r.error, undefined, r.error);
  assert.equal(r.before, rd('ui/components/Button.json'));
  assert.equal(r.replacesMinted, false);
  assert.deepEqual(r.other.changed, []);   // the edited file itself is not "another difference"
  assert.match(plan({ doc: { ...btn, status: 'minted' } }).error, /already exactly this/);
  const src = sourceOf();
  src.components = src.components.map(f => f.path === 'ui/components/Button.json' ? { ...f, text: JSON.stringify({ ...btn, status: 'minted' }, null, 2) + '\n' } : f);
  const m = plan({ doc: changed, source: src });
  assert.equal(m.replacesMinted, true);
  const broken = sourceOf(); broken.components[0] = { ...broken.components[0], text: '{' };
  assert.match(plan({ doc: { ...btn, name: JSON.parse(rd(broken.components[0].path)).name, status: 'minted' }, source: broken }).error, /does not parse/);
});

test('planPackEdit: lists the OTHER differences the re-pin brings (source versus ui/pack)', () => {
  const src = sourceOf(), pack = { components: src.components.map(f => ({ ...f, path: f.path.replace('ui/', 'ui/pack/') })), templates: src.templates.map(f => ({ ...f, path: f.path.replace('ui/', 'ui/pack/') })) };
  pack.components = pack.components.filter(f => !/DataTable/.test(f.path));                           // source has one the project lacks
  pack.components = pack.components.map(f => (/PageHeader/.test(f.path) ? { ...f, text: f.text + ' ' } : f));  // and one that differs
  pack.components.push({ path: 'ui/pack/components/Gone.json', text: '{"name":"Gone"}' });             // and the project has one the source dropped
  const r = plan({ pack });
  assert.equal(r.error, undefined, r.error);
  assert.ok(r.other.added.includes('components/DataTable.json'));
  assert.ok(!r.other.added.includes('components/Table.json'), 'the new file itself is not another difference');
  assert.deepEqual(r.other.removed, ['components/Gone.json']);
});

test('policy: the two tools are Write tools: ask even when allowed, no auto path; only Compose has them', () => {
  for (const t of ['add_pack_component', 'add_pack_template']) {
    assert.ok(Policy.WRITE_TOOLS.includes(t));
    assert.equal(Policy.verdict({ allow: [t], ask: [], deny: [] }, t), 'ask');
    assert.equal(Policy.verdict({ allow: [], ask: [], deny: [] }, t), 'deny');
    assert.equal(Policy.verdict({ allow: [t], ask: [t], deny: [t] }, t), 'deny');
  }
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer/agent.js'), 'utf8');
  const role = n => new RegExp(`\\n  ${n}: \\{[^\\n]*\\n`).exec(src)[0];
  assert.match(role('compose'), /ask: \[[^\]]*'add_pack_component'[^\]]*'add_pack_template'/);
  for (const r of ['catalogue', 'grill', 'architect', 'analyst']) assert.doesNotMatch(role(r), /add_pack_/, r);
});

test('no agent path writes a registry: agent.js, designc-mcp.js and acp.js never name the write', () => {
  for (const f of ['renderer/agent.js', 'designc-mcp.js', 'acp.js', 'renderer/policy.js', 'renderer/dispatch.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.doesNotMatch(src, /registryWrite|registry:writeCatalogue|writeSourceAndRepin|planBind|bindCatalogue|bindFromProject/, f);
  }
  // ACP agents get the tools the way they get mint_ui_spec: from the role's list, through the app (the MCP server holds no tool list).
  const mcp = fs.readFileSync(path.join(__dirname, '..', 'designc-mcp.js'), 'utf8');
  assert.doesNotMatch(mcp, /mint_ui_spec|add_pack_component/);
});

test('registryCatalogueFile: only ui/components/<Name>.json and ui/templates/<name>.json of a kind: ui registry, confined, symlinks included', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oneflow-'));
  try {
    const proj = path.join(dir, 'proj'), reg = path.join(dir, 'reg'), other = path.join(dir, 'other'), outside = path.join(dir, 'outside');
    for (const d of [proj, reg, other, outside]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(reg, 'designc.json'), '{"kind":"ui"}');
    fs.writeFileSync(path.join(other, 'designc.json'), '{"kind":"domain"}');
    const regs = { reg: '../reg', other: '../other', none: '../missing' };
    const body = n => JSON.stringify({ name: n });
    const ok = (key, rel, text) => Paths.registryCatalogueFile(proj, regs, key, rel, text);
    assert.equal(ok('reg', 'ui/components/Table.json', body('Table')), path.join(reg, 'ui/components/Table.json'));
    assert.equal(ok('reg', 'ui/templates/list-detail.json', body('list-detail')), path.join(reg, 'ui/templates/list-detail.json'));
    for (const rel of ['designc.json', 'ledger/x.jsonl', 'ui/specs/a.json', 'ui/pack/components/A.json', 'ui/components/sub/A.json', 'ui/components/../../x.json', '../reg/ui/components/A.json', '/etc/x.json', 'ui/components/A.txt', 'ui/components/.json', 'ui/components/A.json/', 'ui\\components\\A.json', 'ui/components/A.json\n', null])
      assert.throws(() => ok('reg', rel, body('A')), /Only ui\/components/, String(rel));
    assert.throws(() => ok('other', 'ui/components/A.json', body('A')), /not a UI pack registry/);
    assert.throws(() => ok('none', 'ui/components/A.json', body('A')), /does not exist/);
    assert.throws(() => ok('nokey', 'ui/components/A.json', body('A')), /not listed/);
    assert.throws(() => ok('__proto__', 'ui/components/A.json', body('A')), /not listed/);
    assert.throws(() => ok('reg', 'ui/components/A.json', body('B')), /named A/);
    assert.throws(() => ok('reg', 'ui/components/A.json', '[1]'), /JSON object/);
    assert.throws(() => ok('reg', 'ui/components/A.json', '{'), /JSON object/);
    assert.throws(() => ok('reg', 'ui/components/A.json', undefined), /JSON object/);
    // Symlinks: the folder or the file itself pointing outside the registry is refused.
    fs.mkdirSync(path.join(reg, 'ui'), { recursive: true });
    fs.symlinkSync(outside, path.join(reg, 'ui/components'), 'dir');
    assert.throws(() => ok('reg', 'ui/components/A.json', body('A')), /outside/);
    fs.rmSync(path.join(reg, 'ui/components'));
    fs.mkdirSync(path.join(reg, 'ui/components'));
    fs.writeFileSync(path.join(outside, 'secret.json'), '{}');
    fs.symlinkSync(path.join(outside, 'secret.json'), path.join(reg, 'ui/components/B.json'));
    assert.throws(() => ok('reg', 'ui/components/B.json', body('B')), /outside/);
    fs.rmSync(path.join(reg, 'ui'), { recursive: true });
    fs.symlinkSync(outside, path.join(reg, 'ui'), 'dir');
    assert.throws(() => ok('reg', 'ui/components/A.json', body('A')), /outside/);
    // A registry whose designc.json is a symlink out is not trusted either.
    fs.rmSync(path.join(reg, 'ui'));
    fs.rmSync(path.join(reg, 'designc.json'));
    fs.writeFileSync(path.join(outside, 'designc.json'), '{"kind":"ui"}');
    fs.symlinkSync(path.join(outside, 'designc.json'), path.join(reg, 'designc.json'));
    assert.throws(() => ok('reg', 'ui/components/A.json', body('A')), /not a UI pack registry|outside/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the words: with the pack registry reachable the fix is here, otherwise only in the pack registry', () => {
  const base = load(), G = Ui.tokenGroups(base.tokens), spec = base.specs[0];
  const minted = fs => fs.map(f => ({ ...f, text: JSON.stringify({ ...JSON.parse(f.text), status: 'minted' }, null, 2) + '\n' }));
  const pack = Ui.readPack({ components: minted(base.pack.components), templates: minted(base.pack.templates) }, G);
  const near = r => r.problems.filter(p => /not bound/.test(p));
  assert.ok(near(Ui.checkSpec(spec.path, spec.text, { pack, groups: G, reach: true })).every(x => /Bind it in the UI list here \(Bind\), which also re-pins/.test(x)));
  assert.ok(near(Ui.checkSpec(spec.path, spec.text, { pack, groups: G, reach: false })).every(x => /Bind it in the pack registry \(UI list, Bind\), then Re-pin here/.test(x)));
  const withMissing = { ...JSON.parse(spec.text) };
  const first = Object.keys(withMissing.slots)[0]; withMissing.slots = { ...withMissing.slots, [first]: [{ id: 'x', component: 'Table', props: {}, bind: {}, why: 'w' }] };
  const text = JSON.stringify(withMissing);
  const full = Ui.readPack({ components: base.pack.components, templates: base.pack.templates }, G);
  assert.match(Ui.checkSpec(spec.path, text, { pack: full, groups: G, reach: true }).problems.join('\n'), /'Table' is not in the catalogue\. Use a catalogued component, or ask Compose to add the real component to the pack \(add_pack_component\)/);
  assert.match(Ui.checkSpec(spec.path, text, { pack: full, groups: G }).problems.join('\n'), /have the catalogue stage mint a manifest/);
  // clauses(): reachable when the pinned pack's source could be read.
  const clauses = sources => Ui.clauses({ ...base, pack: { components: minted(base.pack.components), templates: minted(base.pack.templates) }, specs: base.specs, sources, hash: base.hash }).clauses.map(c => c.text).filter(t => /not bound/.test(t));
  assert.ok(clauses({ 'acme-ui': { components: [], templates: [] } }).every(t => /UI list here/.test(t)));
  assert.ok(clauses({ 'acme-ui': null }).every(t => /in the pack registry/.test(t)));
  assert.ok(clauses({}).every(t => /in the pack registry/.test(t)));
});
