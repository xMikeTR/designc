const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Mockup = require('../renderer/mockup.js');
const Ui = require('../renderer/ui.js');

const P = path.join(__dirname, '..', 'fixtures', 'ui-project', 'ui');
const read = d => fs.readdirSync(path.join(P, d)).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(P, d, f), 'utf8')));
const spec = JSON.parse(fs.readFileSync(path.join(P, 'specs', 'bordereaux.json'), 'utf8'));
const components = read('pack/components'), templates = read('pack/templates');

test('render: the fixture spec draws every placement with its data-ui-id, in template slot order', () => {
  const r = Mockup.render({ spec, components, templates, state: 'ready' });
  const ids = [...r.html.matchAll(/data-ui-id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, r.placements.length);
  assert.ok(ids.length >= 3);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(r.newCount, 0);
  assert.ok(r.html.startsWith('<!doctype html>'));
  assert.ok(/<table>/.test(r.html), 'table data shown as a table');
});

test('render: a locator becomes a real control with the accessible name', () => {
  const s = { ...spec, slots: { main: [
    { id: 'go', component: 'Button', locator: { role: 'button', name: 'Save' } },
    { id: 'nm', component: 'TextField', locator: { role: 'textbox', name: 'Cedant' } },
    { id: 'hd', component: 'PageHeader', locator: { role: 'heading', name: 'Bordereaux' } },
    { id: 'ck', component: 'Button', locator: { role: 'checkbox', name: 'Only open' } }] } };
  const h = Mockup.render({ spec: s, components, templates }).html;
  assert.match(h, /<button type="button" aria-label="Save">Save<\/button>/);
  assert.match(h, /<input type="text" aria-label="Cedant">/);
  assert.match(h, /<h2 aria-label="Bordereaux">/);
  assert.match(h, /<input type="checkbox" aria-label="Only open">/);
  assert.match(h, /data-role="button" data-name="Save"/);
});

test('render: an unknown component is a placeholder marked new, counted once per component', () => {
  const s = { ...spec, slots: { main: [{ id: 'a', component: 'Heatmap' }, { id: 'b', component: 'Heatmap' }, { id: 'c', component: 'Sparkline' }, { id: 'd', component: 'Button' }] } };
  const r = Mockup.render({ spec: s, components, templates });
  assert.equal(r.newCount, 2);
  assert.deepEqual(r.newComponents, ['Heatmap', 'Sparkline']);
  assert.equal(r.placements.filter(p => p.isNew).length, 3);
  assert.match(r.html, /mk-pl mk-new" data-ui-id="a"/);
  assert.match(r.html, /2 new components/);
});

test('render: with no pack nothing is marked new', () => {
  const r = Mockup.render({ spec, components: [], templates: [] });
  assert.equal(r.newCount, 0);
  assert.doesNotMatch(r.html, /class="mk-pl mk-new"/);
});

test('render: a state switches the data, pending shows loading, failed shows the error', () => {
  const s = { ...spec, states: { ready: { initial: true }, loading: { pending: ['bordereaux'] }, error: { failed: ['bordereaux'], error: 'Cannot load' }, empty: { data: { bordereaux: [] } } } };
  const key = Object.keys(s.slots).find(k => s.slots[k].some(p => p.bind && Object.values(p.bind).includes('bordereaux')));
  assert.ok(key, 'fixture binds bordereaux');
  assert.match(Mockup.render({ spec: s, components, templates, state: 'loading' }).html, /Loading\.\.\./);
  assert.match(Mockup.render({ spec: s, components, templates, state: 'error' }).html, /Cannot load/);
  assert.match(Mockup.render({ spec: s, components, templates, state: 'empty' }).html, /no rows/);
  assert.equal(Mockup.render({ spec: s, components, templates, state: 'nope' }).state, 'ready');
});

test('render: spec text is escaped, and cannot close the data script', () => {
  const s = { ...spec, slots: { main: [{ id: 'x', component: 'Button', props: { label: '<img src=x onerror=1>' }, locator: { role: 'button', name: '</script><b>"' } }] },
    transitions: [{ from: 'ready', to: 'loading', on: { click: { role: 'button', name: '</script><b>"' } } }] };
  const h = Mockup.render({ spec: s, components, templates, state: 'ready' }).html;
  assert.doesNotMatch(h, /<img src=x/);
  assert.doesNotMatch(h, /<\/script><b>/);
  const data = JSON.parse(h.match(/id="mk-data">([^<]*)<\/script>/)[1]);
  assert.equal(data.transitions[0].name, '</script><b>"');
  assert.equal(data.transitions[0].to, 'loading');
});

test('render: a pack role draws a placement with no locator as that control; a spec that is not an object gives a message page', () => {
  const s = { ...spec, slots: { main: [{ id: 'g', component: 'Fancy', props: { label: 'Go' } }] } };
  const h = Mockup.render({ spec: s, components: [...components, { name: 'Fancy', role: 'button' }], templates }).html;
  assert.match(h, /<button type="button" aria-label="Go">Go<\/button>/);
  const e = Mockup.render({ spec: null });
  assert.equal(e.problems.length, 1);
  assert.match(e.html, /no spec yet/);
});

test('render: the frame script is fixed text, with no spec content in it', () => {
  const a = Mockup.render({ spec, components, templates }).html, b = Mockup.render({ spec: { ...spec, intent: 'Something else entirely here' }, components, templates }).html;
  const sc = h => h.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.equal(sc(a), sc(b));
  assert.match(sc(a), /e\.source!==parent/);
});

test('undo and redo: a new version drops the redo tail; equal text is not a step; the list is capped', () => {
  let s = Mockup.stackOf('a');
  s = Mockup.push(s, 'b'); s = Mockup.push(s, 'b'); s = Mockup.push(s, 'c');
  assert.equal(s.versions.length, 3);
  s = Mockup.undo(s); assert.equal(Mockup.current(s), 'b');
  assert.ok(Mockup.canRedo(s));
  s = Mockup.push(s, 'd'); assert.deepEqual(s.versions, ['a', 'b', 'd']); assert.ok(!Mockup.canRedo(s));
  s = Mockup.undo(Mockup.undo(Mockup.undo(s))); assert.equal(Mockup.current(s), 'a'); assert.ok(!Mockup.canUndo(s));
  s = Mockup.redo(s); assert.equal(Mockup.current(s), 'b');
  let big = Mockup.stackOf('0'); for (let i = 1; i < 80; i++) big = Mockup.push(big, String(i));
  assert.equal(big.versions.length, 50); assert.equal(Mockup.current(big), '79');
});

test('checkDraft: the schema decides; the pack is not consulted, so an unknown component passes', () => {
  const ok = Mockup.checkDraft('bordereaux', { ...spec, slots: { main: [{ component: 'NotInAnyPack' }] } }, Ui);
  assert.ok(ok.text, ok.error);
  assert.match(Mockup.checkDraft('other', spec, Ui).error, /must match/);
  assert.match(Mockup.checkDraft('../x', spec, Ui).error, /lower case/);
  assert.match(Mockup.checkDraft('bordereaux', '{nope', Ui).error, /parse/);
  assert.match(Mockup.checkDraft('bordereaux', { ...spec, extra: 1 }, Ui).error, /schema/);
  assert.match(Mockup.checkDraft('bordereaux', { ...spec, states: { a: {}, b: {} } }, Ui).error, /initial/);
});

test('seed: a code map skeleton becomes a valid draft; placements take the pack component by role, else the usual name', () => {
  const skeleton = { screen: 'tags', placements: [{ role: 'button', name: 'Save', from: 'src/A.tsx:4' }, { role: 'textbox', name: 'Tag name', from: 'src/A.tsx:5' }, { role: 'button', name: 'Save', from: 'x' }], states: ['initial'], notes: [] };
  const s = Mockup.seed({ screen: 'Tags Page', skeleton, components: [{ name: 'PrimaryButton', role: 'button' }], templates });
  assert.equal(s.screen, 'tags-page');
  assert.deepEqual(s.slots[Object.keys(s.slots)[0]].map(p => [p.id, p.component]), [['button-save', 'PrimaryButton'], ['textbox-tag-name', 'TextField'], ['button-save-2', 'PrimaryButton']]);
  const c = Mockup.checkDraft('tags-page', s, Ui);
  assert.ok(c.text, c.error);
  assert.equal(Mockup.render({ spec: s, components: [{ name: 'PrimaryButton', role: 'button' }], templates }).newCount, 1);
});

test('blank: a new screen is a valid draft with one empty slot and one initial state', () => {
  const b = Mockup.blank('orders', templates);
  assert.ok(Mockup.checkDraft('orders', b, Ui).text);
  assert.deepEqual(Object.keys(b.states), ['ready']);
});

test('edit_mockup: a tool and a writer in agent.js, allowed with no card for compose, never a policy write tool', () => {
  const Agents = require('../renderer/agents.js'), Policy = require('../renderer/policy.js');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
  assert.match(src, /^  edit_mockup: \{ d: /m);
  assert.match(src, /^  edit_mockup: a => mockupAgentEdit\(a\),/m);
  assert.ok(Agents.ROLE_BASE.compose.allow.includes('edit_mockup'));
  assert.ok(!Policy.WRITE_TOOLS.includes('edit_mockup'));
  assert.equal(Policy.verdict(Agents.config('project', {}), 'edit_mockup'), 'allow');
  // Other roles do not get it.
  assert.equal(Policy.verdict(Agents.config('analyst', {}), 'edit_mockup'), 'deny');
});

test('mockupview: edit_mockup writes only through Mockup.specPath, after checkDraft (static)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'mockupview.js'), 'utf8');
  const fn = src.slice(src.indexOf('async function mockupAgentEdit'), src.indexOf('function mockupsSidebar'));
  assert.match(fn, /Mockup\.checkDraft\(name,/);
  assert.match(fn, /mvWrite\(name, c\.text\)/);
  assert.doesNotMatch(fn, /host\.write\(/);
  assert.match(src, /host\.write\(mvPath\(name\), text\)/);
  // The spec file has one writer. Other writes: agreed.json (a person's Agreed), a requirement stub and the carry-over writers (Start change).
  assert.equal((src.match(/host\.write\(mvPath\(/g) || []).length, 1);
  // Writes: the spec, agreed.json, the carry-over writeFile, and the M4 draft (its path comes from Mockup.draftPath, inside mockups/<name>/acceptance|scenarios).
  assert.equal((src.match(/host\.write\(/g) || []).length, 4);
  assert.match(src, /const path = Mockup\.draftPath\(name, kind, id\);\n  AG\.approved\.set\(path, Date\.now\(\)\);\n  await host\.write\(path, text\)/);
});

test('mockupview: every write stamps AG.approved first, and a failed undo or redo write puts the pointer back (static)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'mockupview.js'), 'utf8');
  assert.match(src, /AG\.approved\.set\(mvPath\(name\), Date\.now\(\)\);[^\n]*\n\s*await host\.write\(mvPath\(name\), text\)/);
  const step = src.slice(src.indexOf('async function mvStep'), src.indexOf("document.addEventListener('click'"));
  assert.match(step, /catch \(e\) \{ MV\.stacks\[name\] = st;/);
});

test('selection: toggling adds then removes a placement, pruning drops gone ids, removeLine takes one exact line', () => {
  const a = { id: 'a' }, b = { id: 'b' };
  let t = Mockup.toggleSel([], a, 'LA ');
  assert.deepEqual(t, { list: [{ id: 'a', line: 'LA ' }], added: 'LA ' });
  t = Mockup.toggleSel(t.list, b, 'LB ');
  assert.deepEqual(t.list.map(x => x.id), ['a', 'b']);
  t = Mockup.toggleSel(t.list, a, 'LA ');
  assert.deepEqual(t, { list: [{ id: 'b', line: 'LB ' }], removed: 'LA ' });
  assert.deepEqual(Mockup.pruneSel([{ id: 'a', line: '' }, { id: 'b', line: '' }], ['b']).map(x => x.id), ['b']);
  assert.deepEqual(Mockup.pruneSel(null, ['b']), []);
  assert.equal(Mockup.removeLine('hello LA LB ', 'LA '), 'hello LB ');
  assert.equal(Mockup.removeLine('edited text', 'LA '), 'edited text');
});

test('the plain page outlines the ids the host sends and no longer outlines locally', () => {
  const { html } = Mockup.render({ spec, components, templates });
  assert.match(html, /mockup-selected/);
  assert.match(html, /\.mk-sel\{outline|\.mk-pl\.mk-sel\{outline/);
  assert.doesNotMatch(html, /querySelectorAll\('\.mk-sel'\)/);
});

test('agreed record: text round trips, status says draft, agreed or in change', () => {
  const t = Mockup.agreedText({ by: 'Mike', at: '2026-12-16T10:00:00Z' });
  const rec = Mockup.parseAgreed(t);
  assert.equal(rec.by, 'Mike');
  assert.equal(Mockup.statusOf(null), 'draft');
  assert.equal(Mockup.statusOf(rec), 'agreed');
  assert.equal(Mockup.statusOf({ ...rec, change: 'orders' }), 'in change');
  assert.equal(Mockup.parseAgreed('not json'), null);
  assert.equal(Mockup.parseAgreed('{"agreed":false,"by":"x"}'), null);
});

test('specFor fills screen, element and requirement; the result is a valid minted spec', () => {
  const out = Mockup.specFor({ ...spec, ticket: 'OLD-1' }, { screen: 'orders', element: 'OrdersPage', requirement: 'QT-1' });
  assert.equal(out.screen, 'orders'); assert.equal(out.component, 'OrdersPage'); assert.equal(out.ticket, 'QT-1'); assert.equal(out.status, 'minted');
  assert.equal(Mockup.specFor(spec, { screen: 'orders', element: 'OrdersPage' }).ticket, undefined);
  assert.equal(Mockup.checkDraft('orders', out, Ui).error, undefined);
});

test('diff: new screen is planned; existing shows added, removed, moved by data-ui-id', () => {
  const a = { slots: { main: [{ id: 'x', component: 'A' }, { id: 'y', component: 'B' }], side: [{ id: 'z', component: 'C' }] } };
  const b = { slots: { main: [{ id: 'x', component: 'A' }, { id: 'n', component: 'D' }, { id: 'z', component: 'C' }] } };
  const d = Mockup.diff(a, b);
  assert.deepEqual([d.added, d.removed, d.moved], [['n'], ['y'], ['z (side to main)']]);
  assert.match(Mockup.diffText(d), /added: n\. removed: y\. moved: z/);
  const p = Mockup.diff(null, b);
  assert.equal(p.planned, true); assert.match(Mockup.diffText(p), /planned: 3 placements/);
  assert.match(Mockup.diffText(Mockup.diff(a, a)), /No difference/);
});

test('diff: a reorder in a slot is moved, a props/locator/data change is changed, and placements without ids are flagged', () => {
  const a = { slots: { main: [{ id: 'x', component: 'A', props: { label: 'One' } }, { id: 'y', component: 'B' }] } };
  const b = { slots: { main: [{ id: 'y', component: 'B' }, { id: 'x', component: 'A', props: { label: 'Two' } }] } };
  const d = Mockup.diff(a, b);
  assert.deepEqual(d.moved, ['y (main 2 to 1)', 'x (main 1 to 2)']);
  const c = Mockup.diff(a, { slots: { main: [{ id: 'x', component: 'A', props: { label: 'Two' } }, { id: 'y', component: 'B' }] } });
  assert.deepEqual(c.changed, ['x (props, locator or data)']);
  assert.deepEqual(Mockup.diff(a, { slots: { main: [{ id: 'x', component: 'A', props: { label: 'One' }, locator: { role: 'button', name: 'Go' } }, { id: 'y', component: 'B' }] } }).changed, ['x (props, locator or data)']);
  assert.ok(!/without data-ui-id/.test(Mockup.diffText(d)));
  const noid = Mockup.diff({ slots: { main: [{ component: 'A' }] } }, { slots: { main: [{ component: 'A' }, { id: 'n', component: 'B' }] } });
  assert.match(Mockup.diffText(noid), /Placements without data-ui-id are compared by position\./);
  assert.match(Mockup.diffText(Mockup.diff(null, { slots: { main: [{ component: 'A' }] } })), /compared by position/);
});

test('plannedFor: drafts a planned manifest for each component the pack lacks, from the slot it sits in', () => {
  const tpl = { name: 'list', slots: { main: { accepts: ['action', 'table'] }, side: { accepts: ['table'] } } };
  const spec = { template: 'list', states: { ready: { initial: true }, weird: {} }, data: { rows: { shape: 'table' } },
    slots: { main: [{ component: 'Known' }, { id: 'e', component: 'ExportMenu', props: { label: 'Export', count: 2, on: true, obj: {} }, bind: { rows: 'rows' } }], side: [{ component: 'ExportMenu' }] } };
  const r = Mockup.plannedFor({ spec, name: 'm', have: ['Known'], templates: [tpl], importFrom: '@acme/ui' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.entries.length, 1);
  const d = r.entries[0].doc;
  assert.deepEqual([d.name, d.status, d.category, d.import, d.states], ['ExportMenu', 'planned', 'table', '@acme/ui', ['ready']]);
  assert.deepEqual(d.props, { label: { type: 'string' }, count: { type: 'number' }, on: { type: 'boolean' } });
  assert.deepEqual(d.data, { rows: { shape: 'table', required: true } });
  assert.equal(Ui.validate('ui-component-manifest', d).length, 0);
  const none = Mockup.plannedFor({ spec: { ...spec, slots: { main: [{ component: 'Zed' }], side: [{ component: 'Zed' }] } }, have: [], templates: [{ name: 'list', slots: { main: { accepts: ['action'] }, side: { accepts: ['table'] } } }] });
  assert.match(none.errors[0], /no pack category fits/);
  assert.match(Mockup.plannedFor({ spec: { template: 'list', slots: { main: [{ component: 'bad-name' }] } }, templates: [tpl] }).errors[0], /not a usable component name/);
});

test('M4 prefill: states, selected locators and element come from the mockup', () => {
  const r = Mockup.render({ spec, components, templates, state: 'ready' });
  const sel = r.placements.filter(p => p.role && p.name).slice(0, 3).map(p => ({ id: p.id }));
  const pre = Mockup.prefill({ spec, sel, placements: r.placements, elements: ['Other', spec.component], rows: ['ready', 'loading', 'empty', 'error'] });
  assert.equal(pre.element, spec.component);
  assert.deepEqual(Object.keys(pre.cases), ['ready', 'loading', 'empty', 'error']);
  assert.equal(pre.locators.length, 2);
  assert.equal(Mockup.prefill({ spec, elements: ['X'], rows: ['ready'] }).element, null);
  assert.match(Mockup.scenarioPrefill({ spec, sel, placements: r.placements }).when, /^the user uses the /);
});

test('M4 scenario: validation and yaml', () => {
  assert.equal(Mockup.validateScenario({ id: 'a', requirement: 'R1', title: 't', given: 'g', when: 'w', then: 'x' }).length, 0);
  assert.ok(Mockup.validateScenario({ id: 'a', requirement: '', title: '', given: '', when: 'w', then: 'x' }, { taken: [] }).length >= 3);
  assert.ok(Mockup.validateScenario({ id: 'a', requirement: 'R', title: 't', given: 'g', when: 'w', then: 'x' }, { taken: ['a'] })[0].includes('already'));
  const y = Mockup.scenarioYaml({ id: 'a', requirement: 'R1', title: 't', given: 'g1\ng2', when: 'w', then: 'x' });
  assert.match(y, /^id: a\nrequirement: "R1"\ntitle: "t"\ngiven:\n  - "g1"\n  - "g2"\nwhen:/);
  assert.match(y, /by: human\n$/);
  assert.deepEqual(Mockup.draftPath('s', 'scenario', 'a'), 'mockups/s/scenarios/a.yaml');
  assert.equal(Mockup.targetPath('acceptance', 'AC-1'), 'acceptance/AC-1.yaml');
});

test('M4 Jira text and key', () => {
  const r = Mockup.render({ spec, components, templates, state: 'ready' });
  const t = Mockup.jiraText({ name: 'bordereaux', spec, r, jira: 'RE-9', acceptance: [{ id: 'AC-1', element: 'A/B', cases: [{ state: 'ready', given: 'g', then: 't' }] }], scenarios: [{ id: 'S1', title: 'x', given: ['g'], when: ['w'], then: ['t'] }] });
  assert.match(t, /^RE-9: Screen bordereaux/);
  assert.match(t, /States: loading, ready/);
  assert.match(t, /- AC-1 \(A\/B\)\n  - ready: Given g, Then t/);
  assert.match(t, /- S1: x\n  - Given g\n  - When w\n  - Then t/);
  assert.equal(Mockup.jiraKeyFor({ spec, items: [{ requirements: ['R1'], jira: 'AB-1' }], reqs: ['R1'] }), 'AB-1');
  assert.equal(Mockup.jiraKeyFor({ spec, items: [], reqs: [] }), spec.ticket);
});

test('M4 retarget points a draft at the chosen requirement', () => {
  assert.equal(Mockup.retarget('id: "AC-1"\nrequirement: "OLD"\nelement: "A"\n', 'RE-9'), 'id: "AC-1"\nrequirement: "RE-9"\nelement: "A"\n');
  assert.equal(Mockup.retarget('id: S1\ntitle: "t"\n', 'RE-9'), 'id: S1\nrequirement: "RE-9"\ntitle: "t"\n');
});

test('M4 carry-over writer copies drafts to the real places and never overwrites (static + run)', async () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'mockupview.js'), 'utf8');
  const i = src.indexOf('MOCKUP_CARRY_OVER.push('), j = src.indexOf('\n});', i) + 4;
  assert.ok(i > 0);
  const drafts = [{ kind: 'acceptance', id: 'AC-1', target: 'acceptance/AC-1.yaml', text: 'id: "AC-1"\nrequirement: "X"\n' }, { kind: 'scenario', id: 'S1', target: 'test-scenarios/S1.yaml', text: 'id: S1\nrequirement: "X"\n' }];
  const existing = new Set(['test-scenarios/S1.yaml']);
  const MOCKUP_CARRY_OVER = [], A = {}, host = { tree: async () => [], exists: async p => existing.has(p) };
  const mockupDrafts = async () => drafts;
  new Function('MOCKUP_CARRY_OVER', 'A', 'host', 'Mockup', 'mockupDrafts', src.slice(i, j))(MOCKUP_CARRY_OVER, A, host, Mockup, mockupDrafts);
  const wrote = {};
  const r = await MOCKUP_CARRY_OVER[0]({ name: 'm', requirement: 'RE-9', write: async (p, t) => { wrote[p] = t; } });
  assert.deepEqual(r.done, ['acceptance/AC-1.yaml']);
  assert.match(wrote['acceptance/AC-1.yaml'], /requirement: "RE-9"/);
  assert.ok(!('test-scenarios/S1.yaml' in wrote));
  assert.match(r.error, /test-scenarios\/S1\.yaml exists already/);
  existing.clear();
  const r2 = await MOCKUP_CARRY_OVER[0]({ name: 'm', requirement: 'RE-9', write: async () => {} });
  assert.equal(r2.error, undefined); assert.equal(r2.done.length, 2);
  assert.match(src, /data-mk="acc"\$\{lock\}/); assert.match(src, /async function mvWriteAcceptance\(\) \{\n  if \(mvIsAgreed/);
});

test('specFor: element (any name) and component are separate; a draft\'s stale element never survives', () => {
  const stale = { ...spec, element: 'old-ui', component: 'OldPage' };
  const a = Mockup.specFor(stale, { screen: 'maps', element: 'workbench-maps-ui', component: 'MapsPage' });
  assert.equal(a.element, 'workbench-maps-ui'); assert.equal(a.component, 'MapsPage');
  assert.equal(Mockup.checkDraft('maps', a, Ui).error, undefined);
  const b = Mockup.specFor(stale, { screen: 'orders', element: 'OrdersPage' });
  assert.equal(b.component, 'OrdersPage'); assert.ok(!('element' in b), 'no element when it equals the component, and the stale one is gone');
  const c = Mockup.specFor(stale, { screen: 'orders', element: 'OrdersPage', component: 'OrdersPage' });
  assert.ok(!('element' in c));
});

test('promote form and mint card: the element is picked apart from the component and a changed mapping is shown', () => {
  const rd = f => require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', f), 'utf8');
  const mv = rd('mockupview.js'), ag = rd('agent.js');
  assert.match(mv, /key: 'component', label: 'React component'/);
  assert.match(mv, /Name the model element the screen realises/);
  assert.ok(!/The element is a component name/.test(mv), 'a kebab-case element is no longer refused as a component name');
  assert.match(ag, /element: \$\{oldSpec && oldEl !== newEl \? `\$\{oldEl \|\| 'none'\} → \$\{newEl\}`/);
  assert.match(ag, /component: \$\{m\.spec\.component\}/);
});

test('prefill picks the model element by element first; the promote diff shows a changed element', () => {
  const mapped = { ...spec, element: 'workbench-maps-ui' };
  assert.equal(Mockup.prefill({ spec: mapped, elements: ['Other', 'workbench-maps-ui', spec.component], rows: ['ready'] }).element, 'workbench-maps-ui');
  assert.equal(Mockup.prefill({ spec: mapped, elements: [spec.component], rows: ['ready'] }).element, null, 'component no longer picks an element the spec overrides');
  const d = Mockup.diff(spec, mapped);
  assert.deepEqual(d.element, { from: spec.component, to: 'workbench-maps-ui' });
  assert.equal(Mockup.diffText(d), `element: ${spec.component} → workbench-maps-ui.`);
  assert.match(Mockup.diffText(Mockup.diff(spec, spec)), /No difference/);
});

test('diff: changing only the React component of a spec with an explicit element is a difference', () => {
  const a = { ...spec, element: 'workbench-maps-ui', component: 'OldPage' }, b = { ...a, component: 'MapsPage' };
  const d = Mockup.diff(a, b);
  assert.equal(d.element, undefined);
  assert.deepEqual(d.component, { from: 'OldPage', to: 'MapsPage' });
  assert.equal(Mockup.diffText(d), 'component: OldPage → MapsPage.');
});
