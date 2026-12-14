// The requirement flow (renderer/flow.js) and the work item derived from the model (Work.fromRequirement).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Flow = require('../renderer/flow.js');
const Work = require('../renderer/work.js');

const TAGGED = { tagged: ['Orders UI'], likely: [], images: false, none: false };
// These tests are about the other steps: the screen spec of the UI element is bound and approved, so that step is done.
const SCREENED = { pack: true, registry: true, none: false, elements: [{ element: 'Orders UI', spec: 'bound', screen: 'orders', legacy: null, previews: 'approved' }] };
const base = { screen: SCREENED, elements: 0, codeMap: true, landing: 'none', scenarios: 0, ui: TAGGED, acceptance: 0, items: [], quality: { concern: null, none: true, scenarios: 0 }, review: { structural: false, performance: false, recorded: false, placed: true, existing: 1 } };
const next = s => Flow.of({ ...base, ...s }).next;

test('flow: each step names the one next action, in order', () => {
  assert.deepEqual(next({}), { action: 'map', label: 'Map to elements', alts: [{ action: 'mapgrill', label: 'Suggest with the agent', secondary: true }] }, 'by hand first: Grill-me only suggests, second');
  assert.equal(next({ elements: 2 }).action, 'writeacc', 'acceptance criteria come second, before the test scenarios; written by hand first');
  assert.deepEqual(next({ elements: 2 }).alts, [{ action: 'acceptance', label: 'Draft with the agent', secondary: true }]);
  assert.equal(next({ elements: 2, acceptance: 1 }).action, 'writescn');
  assert.deepEqual(next({ elements: 2, acceptance: 1 }).alts, [{ action: 'scenarios', label: 'Draft with the agent', secondary: true }]);
  assert.equal(next({ elements: 2, scenarios: 1, acceptance: 1 }).action, 'item');
  // The item comes before its change layer: the layer is drawn for the item, one for all its requirements.
  const W1 = [{ id: 'W-1', frozen: false, state: 'backlog' }];
  assert.equal(next({ elements: 2, scenarios: 1, acceptance: 1, items: W1, codeMap: false }).action, 'extract');
  assert.deepEqual(next({ elements: 2, scenarios: 1, acceptance: 1, items: W1 }), { action: 'land', label: 'Propose where W-1 lands', item: 'W-1' });
  assert.deepEqual(next({ elements: 2, scenarios: 1, acceptance: 1, items: W1, landing: 'proposed' }), { action: 'reviewland', label: 'Review where W-1 lands', item: 'W-1' });
  assert.deepEqual(next({ elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: [{ id: 'W-1', frozen: false, state: 'backlog' }] }), { action: 'freeze', label: 'Freeze W-1', item: 'W-1' });
  assert.equal(next({ elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: [{ id: 'W-1', frozen: true, state: 'active' }] }).action, 'work');
  const done = Flow.of({ ...base, elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: [{ id: 'W-1', frozen: true, state: 'done' }] });
  assert.equal(done.next, null);
  assert.equal(done.stage, 'done');
  assert.equal(done.index, done.total);
});

test('flow: acceptance criteria are asked of every requirement, UI or not; the stage is the last step done in order', () => {
  assert.equal(next({ elements: 1, scenarios: 1, ui: false }).action, 'writeacc', 'a plain false still means no UI element, and it still needs criteria');
  assert.equal(next({ elements: 1, scenarios: 1, ui: false, acceptance: 1 }).action, 'item');
  const f = Flow.of({ ...base, ui: false, elements: 1, acceptance: 2 });
  assert.equal(f.stage, 'specified', 'acceptance is the second step, so it moves the stage on');
  assert.equal(f.steps.find(s => s.key === 'specified').done, true);
  assert.deepEqual(Flow.STEPS.map(s => s.key), ['mapped', 'specified', 'screened', 'described', 'qualified', 'itemised', 'landed', 'reviewed', 'frozen', 'done']);
});

const sig = o => ({ tagged: [], likely: [], images: false, none: false, ...o });
const step = (f, k) => f.steps.find(x => x.key === k);

test('flow: a tagged UI element makes acceptance criteria required', () => {
  const f = Flow.of({ ...base, elements: 1, scenarios: 1 });
  assert.equal(step(f, 'specified').state, 'open');
  assert.equal(f.next.action, 'writeacc');
  assert.equal(step(Flow.of({ ...base, elements: 1, scenarios: 1, acceptance: 1 }), 'specified').state, 'done');
});

test('flow: an untagged React element is a maybe: the step is open and offers the tag, and No UI here', () => {
  const f = Flow.of({ ...base, elements: 1, scenarios: 1, ui: sig({ likely: ['Orders SPA'] }) });
  assert.equal(step(f, 'specified').state, 'open');
  assert.deepEqual(f.next, { action: 'tagui', label: 'Tag Orders SPA as UI?', element: 'Orders SPA', alt: { action: 'noui', label: 'No UI here' } });
  assert.equal(f.stage, 'mapped', 'acceptance is the second step and is still open, so the stage stays at mapped');
  // Once tagged it is yes, and the next step is the acceptance criteria.
  assert.equal(next({ elements: 1, scenarios: 1, ui: sig({ tagged: ['Orders SPA'] }) }).action, 'writeacc');
});

test('flow: images only is a maybe that asks to map a UI element', () => {
  const n = next({ elements: 1, scenarios: 1, ui: sig({ images: true }) });
  assert.equal(n.action, 'map');
  assert.match(n.label, /mock-ups but no UI element is mapped/);
  assert.deepEqual(n.alts.map(a => a.action), ['noui', 'mapgrill']);
});

test('flow: with no UI the step is never skipped: it is open until a criterion exists, and no UI element does not make it done', () => {
  const none = Flow.of({ ...base, elements: 1, scenarios: 1, ui: sig({ none: true, likely: ['Orders SPA'], images: true }) });
  assert.deepEqual([step(none, 'specified').state, step(none, 'specified').done], ['open', false]);
  assert.equal(none.next.action, 'writeacc');
  assert.equal(none.index, 1);
  const noneDone = Flow.of({ ...base, elements: 1, scenarios: 1, acceptance: 1, ui: sig({ none: true, likely: ['Orders SPA'] }) });
  assert.equal(step(noneDone, 'specified').state, 'done');
  assert.equal(noneDone.next.action, 'item');
  const back = Flow.of({ ...base, elements: 1, scenarios: 1, ui: sig({}) });
  assert.deepEqual([step(back, 'specified').state, step(back, 'specified').reason], ['open', undefined]);
  assert.equal(step(Flow.of({ ...base, elements: 1 }), 'mapped').state, 'done');
  // an unanswered maybe still asks first, even with criteria written
  assert.equal(next({ elements: 1, scenarios: 1, acceptance: 1, ui: sig({ likely: ['Orders SPA'] }) }).action, 'tagui');
});

test('uiSignals: tagged, likely by technology, images, and the recorded answer', () => {
  const E = (name, technology, tags = [], parent = null) => ({ name, technology, tags: new Set(tags), parent });
  const root = E('Shop', null, ['UI']), child = E('Cart', 'ASP.NET Core', [], root);
  const r = Flow.uiSignals({ images: ['mock.png'], ui: 'none' }, [child, E('Orders SPA', 'React SPA'), E('Billing API', 'ASP.NET Core')]);
  assert.deepEqual(r, { tagged: ['Cart'], likely: ['Orders SPA'], images: true, none: true }, 'an ancestor tagged UI counts');
  assert.deepEqual(Flow.uiSignals({}, []), { tagged: [], likely: [], images: false, none: false });
  for (const t of ['React', 'Blazor WebAssembly', 'Single-page SPA', 'Angular 17', 'Vue 3', 'Next.js', 'Svelte', 'Web front end', 'react-native']) assert.ok(Flow.UI_TECH.test(t), t);
  for (const t of ['ASP.NET Core', 'PostgreSQL', 'Kafka', 'Python', '']) assert.equal(Flow.UI_TECH.test(t), false, t);
  assert.deepEqual(Flow.uiSignals({}, [E('X', 'React', ['UI'])]).likely, [], 'a tagged element is not also likely');
});

test('tagUiLine adds the UI tag to an element declaration, padding missing strings, keeping the rest', () => {
  assert.equal(Flow.tagUiLine('      web = container "Web" "Shop" "React"'), '      web = container "Web" "Shop" "React" "UI"');
  assert.equal(Flow.tagUiLine('web = container "Web" "Shop" "React" "Old" {'), 'web = container "Web" "Shop" "React" "Old,UI" {');
  assert.equal(Flow.tagUiLine('web = container "Web"'), 'web = container "Web" "" "" "UI"');
  assert.equal(Flow.tagUiLine('s = softwareSystem "Shop" "d"'), 's = softwareSystem "Shop" "d" "UI"');
  assert.equal(Flow.tagUiLine('web = container "Web" "d" "React" "UI"'), null, 'already tagged');
  assert.equal(Flow.tagUiLine('a -> b "uses"'), null);
});

const T = id => `id: ${id}\ntitle: ""\n# A repo item names a requirement (or several: [DEMO-1, DEMO-2]) and the design elements it changes.\nrequirement: TODO\nelements: []\n# repo: ../my-repo            # defaults to designc.json codebase\nwrites: []                    # path patterns this item changes, for the conflict check\ndepends_on: []\ndone_when:\n  - gate: "TODO a command that exits 0 when this is done"\n`;
const REQ = { id: 'ORD-1', title: 'Tag matching orders', elements: ['OrdersList', 'Orders API'] };

test('work item from a requirement: writes from d.code, repo from d.repo, ui from its screens, landing review, gate from designc.json', () => {
  const d = Work.fromRequirement({ req: REQ, elements: [{ name: 'OrdersList', code: ['src/ui/**'], repo: 'Ui' }, { name: 'Orders API', code: ['src/api/**', 'src/shared/**'], repo: 'Ui' }],
    screens: [{ screen: 'orders', component: 'OrdersList' }, { screen: 'other', component: 'Elsewhere' }], landing: true, repos: { Ui: '../ui' }, gate: 'npm test' });
  assert.deepEqual(d.notes, []);
  assert.equal(d.title, 'Tag matching orders');
  const item = yaml.load(Work.prefill(T('w-tag'), d.prefill));
  assert.deepEqual([item.requirement, item.elements, item.repo, item.writes], ['ORD-1', ['OrdersList', 'Orders API'], '../ui', ['src/ui/**', 'src/api/**', 'src/shared/**']]);
  assert.deepEqual(item.done_when, [{ gate: 'npm test' }, { ui: 'orders' }, { review: 'landing' }]);
  assert.deepEqual(Work.validate(item, { requirements: [REQ], items: [], screens: ['orders'] }), []);
});

test('work item from a requirement: what the model does not settle stays for the person, said plainly, never guessed', () => {
  const d = Work.fromRequirement({ req: { ...REQ, elements: ['OrdersList', 'Orders API', 'Ghost'] }, elements: [{ name: 'OrdersList', code: null, repo: 'Ui' }, { name: 'Orders API', code: ['src/api/**'], repo: 'Api' }], repos: { Ui: '../ui', Api: '../api' } });
  assert.equal(d.notes.length, 4);
  assert.match(d.notes[0], /Not in the model: Ghost/);
  assert.match(d.notes[1], /No code area \(d\.code\) on OrdersList/);
  assert.match(d.notes[2], /2 repos \(Ui, Api\)/);
  assert.match(d.notes[3], /done_when needs a gate/);
  const item = yaml.load(Work.prefill(T('w-x'), d.prefill));
  assert.equal(item.repo, undefined, 'no repo picked when the elements disagree');
  assert.deepEqual(item.done_when, [{ gate: 'TODO a command that exits 0 when this is done' }, { review: 'landing' }], 'the TODO gate stays when there is no configured one; the item always asks for its landing');
});

// ---- the recommended registry layout (Set up)
const Setup = require('../renderer/setup.js');
const RP = require('../paths');
test('layout: missing folders get a placeholder, pages/ a README the importer never reads, and .gitignore keeps pages/ out once', () => {
  const p = Setup.layoutPlan({ exists: d => d === 'decisions', gitignore: 'node_modules/' });
  assert.deepEqual(p.create.map(f => f.path), ['requirements/.gitkeep', 'acceptance/.gitkeep', 'test-scenarios/.gitkeep', 'landings/.gitkeep', 'work/.gitkeep', 'pages/README.txt']);
  assert.equal(p.gitignore, 'node_modules/\n# requirement pages: may be confidential (designc Set up)\n/pages/\n');
  assert.equal(Setup.layoutPlan({ exists: () => true, gitignore: 'x\npages/\n' }).gitignore, null, 'already ignored: .gitignore untouched');
  assert.deepEqual(Setup.layoutPlan({ exists: () => true, gitignore: '/pages/' }), { create: [], gitignore: null });
  assert.match(Setup.layoutPlan({}).gitignore, /^# requirement pages/);
  // The README in pages/ is not a page: the importer reads .html and .md only.
  const fs = require('fs'), os = require('os'), path = require('path');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-'));
  const readme = p.create.find(f => f.path === 'pages/README.txt');
  fs.writeFileSync(path.join(d, 'README.txt'), readme.text);
  assert.deepEqual(RP.readPages(d).pages, []);
});

test('a requirement may record ui: none and nothing else for ui', () => {
  const Records = require('../renderer/records.js');
  assert.deepEqual(Records.validate('requirement', { id: 'x', title: 't', ui: 'none' }), []);
  assert.equal(Records.validate('requirement', { id: 'x', title: 't', ui: 'yes' }).length, 1);
});

const Q = { concern: 'The list loads within 2 seconds.', scenarios: 0 };
test('flow: qualified is open with a concern and no scenario, done once one names the requirement, skipped with a reason without a concern', () => {
  const open = Flow.of({ ...base, elements: 1, acceptance: 1, scenarios: 1, quality: Q });
  assert.equal(step(open, 'qualified').state, 'open');
  assert.deepEqual(open.next, { action: 'writeqas', label: 'Write quality scenarios', alts: [{ action: 'quality', label: 'Draft with the agent', secondary: true }] });
  assert.equal(open.stage, 'described');
  const done = Flow.of({ ...base, elements: 1, acceptance: 1, scenarios: 1, quality: { ...Q, scenarios: 1 } });
  assert.equal(step(done, 'qualified').state, 'done');
  assert.equal(done.next.action, 'item');
  // base records `quality: none`, an answer: done with its reason, not skipped.
  const none = Flow.of({ ...base, elements: 1, scenarios: 1 });
  assert.deepEqual([step(none, 'qualified').state, step(none, 'qualified').reason, step(none, 'qualified').done], ['done', 'recorded: no quality need', true]);
  // No keyword and no `quality:` field is not an answer: the step asks one question.
  const ask = Flow.of({ ...base, req: 'RE-1', elements: 1, acceptance: 1, scenarios: 1, quality: { concern: null, scenarios: 0 } });
  assert.deepEqual([step(ask, 'qualified').state, step(ask, 'qualified').done], ['open', false]);
  assert.deepEqual(ask.next, { action: 'qualityno', label: 'No', question: 'Any speed, volume or availability need for RE-1?', alts: [{ action: 'writeqas', label: 'Yes, write one' }, { action: 'quality', label: 'Not sure: draft with Grill-me', secondary: true }] });
  assert.equal(ask.stage, 'described');
  // A keyword match is today's behaviour even when `quality: none` is not recorded.
  assert.deepEqual(Flow.of({ ...base, elements: 1, acceptance: 1, scenarios: 1, quality: { ...Q, none: false } }).next, { action: 'writeqas', label: 'Write quality scenarios', alts: [{ action: 'quality', label: 'Draft with the agent', secondary: true }] });
  const unread = Flow.of({ ...base, elements: 1, acceptance: 1, scenarios: 1, quality: { scenarios: 0 } });
  assert.deepEqual([step(unread, 'qualified').state, step(unread, 'qualified').done], ['open', false]);
  assert.deepEqual(unread.next, { action: 'readpage', label: 'Choose the import folder to check the page for quality concerns' });
  assert.equal(unread.stage, 'described');
});

test('qualityConcern: finds a stated quality concern, not plain behaviour', () => {
  for (const t of ['The list must load within 2 seconds.', 'It must handle month-end volumes.', 'The service must be 99.9% available.', 'Search should be fast.', 'Data is encrypted at rest.', 'Peak load is 500 users.'])
    assert.ok(Flow.qualityConcern(`Intro line.\n${t} Other.`), t);
  assert.equal(Flow.qualityConcern('Intro. The service must be 99.9% available. Other.'), 'The service must be 99.9% available.');
  for (const t of ['The user clicks Save and sees a confirmation.', 'When the order is empty, show the empty state.', 'The Save button is available when the form is valid.', 'Each order has a customer and a list of lines.', '', null])
    assert.equal(Flow.qualityConcern(t), null, String(t));
});

test('flow: the design review is required for a structural item, offered for a performance item, skipped otherwise', () => {
  const W = [{ id: 'W-1', frozen: false, state: 'backlog' }];
  const at = review => Flow.of({ ...base, elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: W, review });
  const step = f => f.steps.find(x => x.key === 'reviewed');
  const rv = o => ({ structural: false, performance: false, recorded: false, placed: true, existing: 3, ...o });
  const none = at(rv());
  assert.equal(step(none).state, 'skipped');
  assert.equal(step(none).reason, 'edits 3 existing components; no new container, endpoint or call', 'the skip cites its evidence');
  assert.equal(none.next.action, 'freeze', 'a skipped review never stands between the item and the freeze');
  // No evidence is not a skip: nothing placed (or a unit of the change unplaced, or the review unknown) asks for the landing.
  for (const x of [rv({ placed: false }), undefined]) {
    const f = at(x);
    assert.equal(step(f).state, 'open');
    assert.deepEqual(f.next, { action: 'land', label: 'Place this change on the code map first', item: 'W-1' });
  }
  assert.equal(Flow.of({ ...base, elements: 2, landing: 'proposed', scenarios: 1, acceptance: 1, items: W, review: rv({ placed: false }) }).next.action, 'reviewland');
  const s = at(rv({ structural: true }));
  assert.equal(step(s).state, 'open');
  assert.equal(s.stage, 'landed');
  assert.deepEqual(s.next, { action: 'review', label: 'Review the design of W-1', item: 'W-1' }, 'a structural review has no way round it');
  const p = at(rv({ performance: true }));
  assert.equal(step(p).state, 'open');
  assert.deepEqual(p.next.alt, { action: 'noreview', label: 'Not needed', item: 'W-1' });
  const done = at(rv({ structural: true, recorded: true }));
  assert.equal(step(done).state, 'done');
  assert.equal(done.next.action, 'freeze');
  const frozen = Flow.of({ ...base, elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: [{ id: 'W-1', frozen: true, state: 'active' }], review: { structural: true, recorded: false } });
  assert.equal(step(frozen).state, 'done', 'an item already frozen is past its review');
});

test('records: a requirement may record quality: none and nothing else for quality', () => {
  const Records = require('../renderer/records.js');
  assert.deepEqual(Records.validate('requirement', { id: 'x', title: 't', quality: 'none' }), []);
  assert.equal(Records.validate('requirement', { id: 'x', title: 't', quality: 'fast' }).length, 1);
});

test('flow: a new node in the landing is required, an unplaced landing never skips, and every remaining skip carries its reason', () => {
  const W = [{ id: 'W-1', frozen: false, state: 'backlog' }];
  const f = review => Flow.of({ ...base, elements: 2, landing: 'approved', scenarios: 1, acceptance: 1, items: W, review });
  const r = f({ structural: true, performance: false, recorded: false, placed: true, existing: 1 });
  assert.equal(r.steps.find(x => x.key === 'reviewed').state, 'open');
  assert.equal(r.next.action, 'review');
  for (const x of [undefined, { structural: false, placed: false }, {}]) assert.notEqual(f(x).steps.find(y => y.key === 'reviewed').state, 'skipped');
  for (const x of [f(base.review), f(undefined)]) for (const st of x.steps) if (st.state === 'skipped') assert.ok(st.reason, st.key);
});

// Write leaves a template of TODOs: it is not written until the person has filled it in (Flow.unfinished is the one rule).
const AC_TEMPLATE = { id: 'AC-1', requirement: 'R', element: 'A/B', states: ['ready'], locators: { heading: { role: 'heading', name: 'TODO' } }, cases: [{ state: 'ready', given: 'TODO', then: 'TODO' }] };
const TS_TEMPLATE = { id: 'R-ts-01', requirement: 'R', title: 'TODO', given: ['TODO'], when: ['TODO'], then: ['TODO'], by: 'human' };
test('unfinished: the full template is unfinished, partly filled still is, fully filled is not', () => {
  assert.equal(Flow.unfinished('acceptance', AC_TEMPLATE), true);
  const part = { ...AC_TEMPLATE, locators: { heading: { role: 'heading', name: 'Orders' } }, cases: [{ state: 'ready', given: 'a list', then: 'TODO' }] };
  assert.equal(Flow.unfinished('acceptance', part), true);
  const full = { ...AC_TEMPLATE, locators: { heading: { role: 'heading', name: 'Orders' } }, cases: [{ state: 'ready', given: 'a list', then: 'it shows rows' }] };
  assert.equal(Flow.unfinished('acceptance', full), false);
  assert.equal(Flow.unfinished('scenario', TS_TEMPLATE), true);
  assert.equal(Flow.unfinished('scenario', { ...TS_TEMPLATE, title: 'Order shipped', given: ['an order'], when: ['TODO'], then: ['it ships'] }), true);
  assert.equal(Flow.unfinished('scenario', { ...TS_TEMPLATE, title: 'Order shipped', given: ['an order'], when: ['it is paid'], then: ['it ships'] }), false);
});
test('unfinished: the word TODO inside real prose is not a placeholder; a value that starts with it is', () => {
  const ok = { ...TS_TEMPLATE, title: 'Clear the TODO list', given: ['a page with a TODO list'], when: ['the user ticks it'], then: ['the item is struck out'] };
  assert.equal(Flow.unfinished('scenario', ok), false);
  assert.equal(Flow.unfinished('scenario', { ...ok, then: ['TODO what happens'] }), true);
  assert.equal(Flow.unfinished('scenario', { ...ok, then: ['  TODO'] }), true);
});
test('unfinished: a quality scenario left with the snippet words or TODOs is unfinished; one Grill-me drafted (proposed measure) is not', () => {
  const snippet = { id: 'QAS-R-1', attribute: 'attribute', title: 'attribute', artifact: 'Api', stimulus: 'stimulus', environment: 'environment', response: 'response', measure: { metric: 'metric', op: '<=', value: 0, unit: 'unit' }, measure_status: 'proposed', requirement: 'R' };
  assert.equal(Flow.unfinished('quality', snippet), true);
  assert.equal(Flow.unfinished('quality', { ...snippet, id: 'QAS-2', title: 'TODO', attribute: 'availability', stimulus: 'TODO', response: 'TODO' }), true);
  const drafted = { id: 'QAS-R-2', attribute: 'latency', title: 'Search is quick', artifact: 'Api', stimulus: 'a user searches', environment: 'peak', response: 'results show', measure: { metric: 'p95', op: '<=', value: 2, unit: 's' }, measure_status: 'proposed', requirement: 'R' };
  assert.equal(Flow.unfinished('quality', drafted), false);
});
test('unfinished: records with questions or open points (Grill-me drafts) and junk input count as before', () => {
  assert.equal(Flow.unfinished('scenario', { id: 'x', requirement: 'R', title: 'T', screen: 's', steps: [{ click: { name: 'Go' } }], questions: ['Who approves?'], status: 'minted' }), false);
  for (const v of [null, undefined, 'x', 3, []]) for (const k of ['acceptance', 'scenario', 'quality', 'nope']) assert.equal(Flow.unfinished(k, v), false);
});
test('flow: an unfinished template keeps the step open and Finish leads, with Draft with the agent second', () => {
  const un = (k, id) => ({ [k]: [{ id, path: `x/${id}.yaml` }] });
  let n = next({ elements: 1, landing: 'approved', scenarios: 0, acceptance: 1, unfinished: un('scenarios', 'R-ts-01') });
  assert.deepEqual([n.action, n.label, n.path], ['finishscn', 'Finish R-ts-01', 'x/R-ts-01.yaml']);
  assert.deepEqual(n.alts.map(a => [a.action, a.label]), [['scenarios', 'Draft with the agent']]);
  n = next({ elements: 1, landing: 'approved', scenarios: 1, acceptance: 0, unfinished: un('acceptance', 'AC-1') });
  assert.deepEqual([n.action, n.label], ['finishacc', 'Finish AC-1']);
  assert.deepEqual(n.alts.map(a => a.action), ['acceptance']);
  n = next({ elements: 1, landing: 'approved', scenarios: 1, acceptance: 1, quality: { concern: 'latency', none: false, scenarios: 0 }, unfinished: un('quality', 'QAS-1') });
  assert.deepEqual([n.action, n.label], ['finishqas', 'Finish QAS-1']);
  // nothing unfinished: Write as before; and once finished (counted) the step is done
  assert.equal(next({ elements: 1, landing: 'approved', scenarios: 0, acceptance: 1 }).action, 'writescn');
  assert.notEqual(next({ elements: 1, landing: 'approved', scenarios: 1, acceptance: 1, unfinished: { scenarios: [] } }).action, 'writescn');
});
