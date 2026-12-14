// Bind in a kind: ui registry: the pure parts (rows, plan, texts) and that no agent path can bind.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Ui = require('../renderer/ui.js');
const Policy = require('../renderer/policy.js');

const FX = path.join(__dirname, '..', 'fixtures', 'ui-pack-registry');
const rd = p => fs.readFileSync(path.join(FX, p), 'utf8');
const TOKENS = JSON.stringify({ space: { 1: { $value: '1' } }, color: { fg: { $value: '#000' } }, density: { c: { $value: '1' } }, tone: { a: { $value: '1' } } });
const withStatus = (text, status) => JSON.stringify({ ...JSON.parse(text), status }, null, 2) + '\n';
const lib = (over = {}) => ({
  components: [{ path: 'ui/components/Button.json', text: withStatus(rd('ui/components/Button.json'), 'minted') }, { path: 'ui/components/MetricCard.json', text: withStatus(rd('ui/components/MetricCard.json'), 'bound') }],
  templates: [{ path: 'ui/templates/list-detail.json', text: withStatus(rd('ui/templates/list-detail.json'), 'minted') }],
  ...over,
});
const texts = (l, tokens = TOKENS) => Ui.libraryClauses(l, tokens).map(c => c.text);

test('libraryRows: components then templates, with name, kind, status, category and the problems naming the file', () => {
  const l = lib(), rows = Ui.libraryRows(l, texts(l));
  assert.deepEqual(rows.map(r => [r.kind, r.name, r.status, r.bindable]), [['component', 'Button', 'minted', true], ['component', 'MetricCard', 'bound', false], ['template', 'list-detail', 'minted', true]]);
  assert.equal(rows[0].category, JSON.parse(l.components[0].text).category);
  const bad = lib({ components: [{ path: 'ui/components/Broken.json', text: '{' }, ...lib().components] });
  const r = Ui.libraryRows(bad, texts(bad)).find(x => x.path === 'ui/components/Broken.json');
  assert.equal(r.status, null);
  assert.equal(r.bindable, false);
  assert.match(r.problems[0], /does not parse/);
  assert.equal(r.readable, false);
  const bare = { path: 'ui/components/NoStatus.json', text: JSON.stringify({ name: 'NoStatus', category: 'action' }) };
  const l2 = lib({ components: [bare] }), nr = Ui.libraryRows(l2, texts(l2))[0];
  assert.deepEqual([nr.readable, nr.status, nr.bindable], [true, null, false]);
  assert.ok(nr.problems.some(t => /schema/.test(t)), JSON.stringify(nr.problems));
  assert.match(Ui.planBind({ lib: l2, tokensText: TOKENS, paths: [bare.path] }).skipped[0].reason, /only a minted file/);
  // Catalogue may mint it again over a file with no status, but never over a bound one.
  const doc = JSON.parse(withStatus(rd('ui/components/Button.json'), 'minted'));
  assert.ok(Ui.mintCatalogue({ kind: 'component', doc, existing: bare.text }).path);
  assert.match(Ui.mintCatalogue({ kind: 'component', doc, existing: withStatus(rd('ui/components/Button.json'), 'bound') }).error, /is bound/);
  assert.deepEqual(Ui.libraryRows({ components: [], templates: [] }, []), []);
});

test('planBind: only status changes, the rest of the file and its final newline stay', () => {
  const l = lib(), plan = Ui.planBind({ lib: l, tokensText: TOKENS, paths: ['ui/components/Button.json'] });
  assert.equal(plan.skipped.length, 0);
  assert.deepEqual(JSON.parse(plan.bind[0].text), { ...JSON.parse(l.components[0].text), status: 'bound' });
  assert.equal(plan.bind[0].text, l.components[0].text.replace('"minted"', '"bound"'));
  const noNl = lib({ templates: [{ path: 'ui/templates/list-detail.json', text: l.templates[0].text.trimEnd() }] });
  assert.ok(!Ui.planBind({ lib: noNl, tokensText: TOKENS, paths: ['ui/templates/list-detail.json'] }).bind[0].text.endsWith('\n'));
});

test('planBind refuses, with the reason: unsaved, gone, unparseable, already bound, fails its schema, has a gate problem', () => {
  const broken = { path: 'ui/components/Broken.json', text: '{' };
  const noSchema = { path: 'ui/components/Odd.json', text: JSON.stringify({ name: 'Odd', status: 'minted' }) };
  const badToken = { path: 'ui/components/Tok.json', text: JSON.stringify({ ...JSON.parse(lib().components[0].text), name: 'Tok', props: { gap: { type: 'token', token: 'nope' } } }) };
  const l = lib({ components: [...lib().components, broken, noSchema, badToken] });
  const reason = p => Ui.planBind({ lib: l, tokensText: TOKENS, paths: [p], dirty: ['ui/templates/list-detail.json'] }).skipped[0].reason;
  assert.match(reason('ui/templates/list-detail.json'), /unsaved/);
  assert.match(reason('ui/components/Gone.json'), /not in this registry/);
  assert.match(reason('ui/components/Broken.json'), /does not parse/);
  assert.match(reason('ui/components/MetricCard.json'), /is bound, only a minted file/);
  assert.match(reason('ui/components/Odd.json'), /schema/);
  assert.match(reason('ui/components/Tok.json'), /schema|Unknown token group/);
});

test('planBind: Bind all binds the valid ones and names the skipped, judged on what is on disk now', () => {
  const broken = { path: 'ui/components/Broken.json', text: '{' };
  const l = lib({ components: [...lib().components, broken] });
  const plan = Ui.planBind({ lib: l, tokensText: TOKENS, paths: l.components.concat(l.templates).map(f => f.path) });
  assert.deepEqual(plan.bind.map(b => b.path), ['ui/components/Button.json', 'ui/templates/list-detail.json']);
  assert.deepEqual(plan.skipped.map(s => s.path), ['ui/components/MetricCard.json', 'ui/components/Broken.json']);
  const confirm = Ui.bindConfirmText(plan, 'Mike');
  assert.match(confirm, /Mike/);
  assert.match(confirm, /ui\/components\/Button\.json/);
  assert.match(confirm, /accept/);
  assert.match(confirm, /Not bound: .*Broken\.json/);
  assert.match(Ui.bindResultText(plan), /Pin \(or Re-pin\)/);
});

test('a minted component or template in a project says where to bind it', () => {
  const { load } = require('./helpers/ui.js');
  const base = load(), G = Ui.tokenGroups(base.tokens);
  const spec = base.specs[0];
  const minted = fs => fs.map(f => ({ ...f, text: withStatus(f.text, 'minted') }));
  const pack = Ui.readPack({ components: minted(base.pack.components), templates: minted(base.pack.templates) }, G);
  const r = Ui.checkSpec(spec.path, spec.text, { pack, groups: G });
  const t = r.problems.filter(p => /not bound/.test(p));
  assert.ok(t.length >= 2, JSON.stringify(r.problems));
  for (const x of t) assert.match(x, /is minted, not bound\. Bind it in the pack registry \(UI list, Bind\), then Re-pin here/);
});

test('an agent cannot bind: a ui/ catalogue write must stay minted, for components and templates', () => {
  const wv = (role, rel, content) => Policy.writeVerdict(role, rel, content);
  for (const rel of ['ui/components/Button.json', 'ui/templates/list-detail.json']) {
    assert.deepEqual(wv('catalogue', rel, withStatus(rd(rel), 'minted')), { ok: true });
    assert.match(wv('catalogue', rel, withStatus(rd(rel), 'bound')).error, /minted/);
    for (const role of ['compose', 'architect', 'grill', 'analyst']) assert.match(wv(role, rel, withStatus(rd(rel), 'bound')).error, /may not write|minted/, `${role} ${rel}`);
  }
  assert.match(Ui.mintCatalogue({ kind: 'template', doc: JSON.parse(withStatus(rd('ui/templates/list-detail.json'), 'bound')) }).error, /minted/);
});

test('nothing an agent can call knows how to bind a catalogue file', () => {
  for (const f of ['renderer/agent.js', 'designc-mcp.js', 'renderer/policy.js', 'renderer/dispatch.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.doesNotMatch(src, /planBind|bindCatalogue/, f);
  }
});
