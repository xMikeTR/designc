const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Work = require('../renderer/work.js');
const Records = require('../renderer/records.js');
const UiScreens = require('../renderer/ui-screens.js');
const AS = require('../renderer/add-snippets.js');

// Expands a Monaco snippet template the way the editor does once every stop is filled: `fill` gives the text of a stop by number
// (a choice takes its first option when none is given, a placeholder keeps its default), and `\$`, `\}`, `\\` unescape.
function expand(template, fill = {}) {
  let out = '', i = 0;
  const seen = new Map();
  const text = n => (fill[n] != null ? fill[n] : seen.get(n));
  while (i < template.length) {
    const c = template[i];
    if (c === '\\' && /[\\$}]/.test(template[i + 1] || '')) { out += template[i + 1]; i += 2; continue; }
    if (c === '$') {
      let m;
      if ((m = /^\$\{(\d+)\|([^|]*)\|\}/.exec(template.slice(i)))) { const v = fill[m[1]] != null ? fill[m[1]] : m[2].split(',')[0]; seen.set(m[1], v); out += v; i += m[0].length; continue; }
      if ((m = /^\$\{(\d+):/.exec(template.slice(i)))) {
        let j = i + m[0].length, d = '';
        while (template[j] !== '}') { if (template[j] === '\\') { d += template[j + 1]; j += 2; } else d += template[j++]; }
        const v = fill[m[1]] != null ? fill[m[1]] : d; seen.set(m[1], v); out += v; i = j + 1; continue;
      }
      if ((m = /^\$(\d+)/.exec(template.slice(i)))) { out += m[1] === '0' ? '' : text(m[1]) || ''; i += m[0].length; continue; }
    }
    out += c; i++;
  }
  return out;
}

const dsl = `workspace "Bookings" {
  model {
    reseller = person "Reseller"
    s = softwareSystem "Bookings" {
      ui = container "Booking UI" "" "React" "UI"
      api = container "Bookings API" "" "C#"
    }
    reseller -> ui "Uses" "HTTPS" {
      properties {
        d.authenticated "yes"
      }
    }
    ui -> api "Calls" "HTTPS"
  }
}`;
const model = Core.parse(dsl);
const requirement = { id: 'R-1', elements: ['Bookings API', 'Booking UI'] };

// --- acceptance criterion
test('ac: a UI element is preferred, gets a case for every state the gate wants, and passes acceptanceClauses once filled', () => {
  const b = AS.build('ac', { requirement, model, taken: [] });
  assert.deepEqual([b.path, b.mode], ['acceptance/R-1-ac-01.yaml', 'new']);
  const rec = yaml.load(expand(b.template));
  assert.deepEqual([rec.id, rec.requirement, rec.element, rec.verified_by], ['R-1-ac-01', 'R-1', 'Bookings/Booking UI', ['ui']]);
  assert.deepEqual(rec.states, ['ready', 'loading', 'empty', 'error', 'forbidden']);
  assert.deepEqual(Core.acceptanceClauses({ model, acceptance: [rec], requirements: [requirement] }), []);
  // verified_by is a choice with the guess first
  assert.match(b.template, /verified_by: \[\$\{1\|ui,api,event,p\|\}\]/);
});
test('ac: a non-UI element is guessed api, with one case, and passes', () => {
  const b = AS.build('ac', { requirement: { id: 'R-2', elements: ['Bookings API'] }, model, taken: [] });
  assert.match(b.template, /\$\{1\|api,ui,event,p\|\}/);
  const rec = yaml.load(expand(b.template));
  assert.deepEqual([rec.verified_by, rec.cases.length, rec.element], [['api'], 1, 'Bookings/Bookings API']);
  assert.deepEqual(Core.acceptanceClauses({ model, acceptance: [rec], requirements: [{ id: 'R-2', elements: ['Bookings API'] }] }), []);
});
test('ac: the id is the next free one, whatever case the taken ids are in', () => {
  const b = AS.build('ac', { requirement, model, taken: ['r-1-ac-01', 'R-1-ac-02'] });
  assert.equal(b.path, 'acceptance/R-1-ac-03.yaml');
});
test('ac: a requirement with no mapped element in the model, or none at all, is an error', () => {
  assert.match(AS.build('ac', { requirement: { id: 'R-3', elements: ['Nowhere'] }, model, taken: [] }).error, /no mapped element/);
  assert.match(AS.build('ac', { requirement: { id: 'R-3', elements: [] }, model, taken: [] }).error, /no mapped element/);
  assert.match(AS.build('ac', { model, taken: [] }).error, /no requirement/);
});
test('escaping: $, } and \\ in a requirement id and element name are escaped and come back unchanged', () => {
  const nasty = Core.parse('workspace "W" {\n  model {\n    s = softwareSystem "S" {\n      a = container "Pay ${x} \\ y}" "" "C#"\n    }\n  }\n}');
  const name = [...nasty.elements.values()].find(e => e.kind === 'container').name;
  const b = AS.build('ac', { requirement: { id: 'R$1}', elements: [name] }, model: nasty, taken: [] });
  assert.ok(!b.error, b.error);
  const rec = yaml.load(expand(b.template));
  assert.equal(rec.requirement, 'R$1}');
  assert.equal(rec.element.split('/').pop(), name);
});

// --- test scenario
test('ts: a requirement scenario is the flat layout, by qa, and validates', () => {
  const b = AS.build('ts', { requirement, taken: ['R-1-ts-01'] });
  assert.equal(b.path, 'test-scenarios/R-1-ts-02.yaml');
  const rec = yaml.load(expand(b.template, { 1: 'Filtered', 2: 'fares exist', 3: 'a code is sent', 4: 'only discounted fares return' }));
  assert.deepEqual([rec.id, rec.requirement, rec.by, rec.repro_of], ['R-1-ts-02', 'R-1', 'qa', undefined]);
  assert.deepEqual(Records.validate('test_scenario', rec), []);
});
const bugItem = (o = {}) => ({ id: 'W-bug', title: 'T', kind: 'bug', requirement: 'R-1', elements: ['Bookings API'], done_when: [{ gate: 'true' }], evidence: [{ bug: 'A', id: 'B1' }, { id: 'B2', moved_to: 'W-other' }], _path: 'work/W-bug.yaml', ...o });
test('ts: for a bug line it names the line in repro_of, and the item matches it as a repro', () => {
  const item = bugItem();
  const b = AS.build('ts', { item, line: Work.bugLines(item)[0], taken: [] });
  assert.equal(b.path, 'test-scenarios/R-1-ts-01.yaml');
  const rec = yaml.load(expand(b.template));
  assert.equal(rec.repro_of, 'W-bug#B1');
  assert.deepEqual(Records.validate('test_scenario', rec), []);
  assert.ok(Work.reproMatches(item, Work.bugLines(item)[0], rec));
});
test('ts: a bug with no requirement is named by its line, like a repro stub, and still validates', () => {
  const item = bugItem({ requirement: undefined });
  const b = AS.build('ts', { item, line: Work.bugLines(item)[0], taken: ['W-bug-repro-B1'] });
  assert.equal(b.path, 'test-scenarios/W-bug-repro-B1-2.yaml');
  const rec = yaml.load(expand(b.template));
  assert.equal(rec.requirement, undefined);
  assert.deepEqual(Records.validate('test_scenario', rec), []);
});
test('ts: no requirement and no bug item is an error; a bug item without a line is too', () => {
  assert.match(AS.build('ts', { taken: [] }).error, /no requirement/);
  assert.match(AS.build('ts', { item: bugItem(), taken: [] }).error, /bug line/);
});

// --- quality scenario
test('qas: artifact is the first mapped element, the measure is a proposal, and it clears the gate checks', () => {
  const b = AS.build('qas', { requirement, model, taken: ['QAS-R-1-01'] });
  assert.equal(b.path, 'scenarios/QAS-R-1-02.yaml');
  const rec = yaml.load(expand(b.template, { 1: 'latency', 2: 'a booking is requested', 3: 'peak load', 4: 'it is confirmed', 5: 'p95', 6: '<=', 7: '800', 8: 'ms' }));
  assert.deepEqual([rec.id, rec.artifact, rec.attribute, rec.title, rec.requirement, rec.measure_status], ['QAS-R-1-02', 'Bookings API', 'latency', 'latency', 'R-1', 'proposed']);
  assert.deepEqual(rec.measure, { metric: 'p95', op: '<=', value: 800, unit: 'ms' });
  const gate = Core.gate({ model, diags: [], decisions: [], requirements: [requirement], ledger: [], scenarios: [rec] });
  assert.deepEqual(gate.clauses.filter(c => c.kind === 'scenario'), []);
  assert.equal(Core.scenarioReport({ model, scenarios: [rec] })[0].status, 'resolved');
  // Core.qualityScenario takes the same fields once its page-only ones (rating, quote) are added
  const made = Core.qualityScenario({ ...rec, importance: 'high', difficulty: 'low', quote: 'q', id: 'QAS-R-1-09' }, { model, pageText: 'q', taken: [], requirements: ['R-1'] });
  assert.ok(!made.error, made.error);
});
test('qas: the operator is a choice and every one of them is a valid op', () => {
  const b = AS.build('qas', { requirement, model, taken: [] });
  const m = /\$\{6\|([^|]*)\|\}/.exec(b.template);
  for (const op of m[1].split(',')) assert.ok(['>=', '<=', '>', '<', '=='].includes(op));
  assert.match(AS.build('qas', { requirement: { id: 'R-9', elements: [] }, model, taken: [] }).error, /no mapped element/);
});

// --- bug line
const itemText = `id: W-bug
title: "T"
kind: bug
requirement: R-1
elements: ["Bookings API"]
evidence:
  - { bug: "A", id: "B1" }
  - { id: "B2", moved_to: "W-other" }
done_when:
  - gate: "true"
`;
const insertAt = (text, b) => text.slice(0, b.offset) + expand(b.template, { 1: 'Total is wrong', 2: 'it shows 0' }) + text.slice(b.offset);
test('bug: appended to the evidence block at the next free id, never reusing a tombstone, and the item still validates', () => {
  const item = yaml.load(itemText);
  const b = AS.build('bug', { item: { ...item, _path: 'work/W-bug.yaml' }, text: itemText });
  assert.deepEqual([b.path, b.mode], ['work/W-bug.yaml', 'append']);
  const next = insertAt(itemText, b);
  const rec = yaml.load(next);
  assert.deepEqual(rec.evidence[2], { bug: 'Total is wrong', actual: 'it shows 0', id: 'B3' });
  assert.deepEqual(Work.validate(rec, { requirements: [{ id: 'R-1', elements: ['Bookings API'] }], items: [] }), []);
  assert.deepEqual(Work.bugLines(rec).map(l => l.id), ['B1', 'B3']);
  assert.equal(next.replace(/  - \{ bug: "Total.*\n/, ''), itemText);
});
test('bug: an item with no evidence yet gets an evidence block before done_when', () => {
  const text = 'id: W-b\ntitle: "T"\nkind: bug\nrequirement: R-1\nelements: ["Bookings API"]\ndone_when:\n  - gate: "true"\n';
  const b = AS.build('bug', { item: { ...yaml.load(text), _path: 'work/W-b.yaml' }, text });
  const rec = yaml.load(insertAt(text, b));
  assert.deepEqual(rec.evidence, [{ bug: 'Total is wrong', actual: 'it shows 0', id: 'B1' }]);
});
test('bug: a file with the evidence at the very end gets the line appended after it', () => {
  const text = 'id: W-b\ntitle: "T"\nkind: bug\nrequirement: R-1\nelements: ["Bookings API"]\ndone_when:\n  - gate: "true"\nevidence:\n  - { bug: "A" }';
  const b = AS.build('bug', { item: { ...yaml.load(text), _path: 'work/W-b.yaml' }, text });
  const rec = yaml.load(insertAt(text, b));
  assert.deepEqual(rec.evidence.map(e => e.bug), ['A', 'Total is wrong']);
  assert.equal(rec.evidence[1].id, 'B2');
});
test('bug: only a repo item takes lines; a style addLines cannot edit safely is an error', () => {
  const t = { id: 'W-t', title: 'T', target: { investigation: 'x' }, done_when: [{ gate: 'true' }], _path: 'work/W-t.yaml' };
  assert.match(AS.build('bug', { item: t, text: 'id: W-t\n' }).error, /not a repo item/);
  const odd = 'id: W-b\nrequirement: R-1\nelements: [A]\nevidence: [{ bug: "A" }]\ndone_when:\n  - gate: "true"\n';
  assert.match(AS.build('bug', { item: { ...yaml.load(odd), _path: 'work/W-b.yaml' }, text: odd }).error, /by hand/);
  assert.match(AS.build('bug', {}).error, /bug item/);
});

// --- screen
const added = (text, ctx = {}, fill = { 1: 'Tags', 2: 'src/pages/Tags/**' }) => {
  const b = AS.build('screen', { text, ...ctx });
  assert.ok(!b.error, b.error);
  assert.deepEqual([b.path, b.mode], ['designc.json', 'append']);
  return JSON.parse(text.slice(0, b.offset) + expand(b.template, fill) + text.slice(b.offset));
};
test('screen: flat stays flat', () => {
  const cfg = added('{\n  "model": "m.dsl",\n  "ui": {\n    "screens": {\n      "Home": ["src/Home/**"]\n    }\n  }\n}\n');
  assert.deepEqual(cfg.ui.screens, { Home: ['src/Home/**'], Tags: ['src/pages/Tags/**'] });
});
test('screen: a repo-grouped config gets the screen in the group (the one in view, else the first)', () => {
  const text = '{\n  "repos": { "api": "../a", "web": "../w" },\n  "ui": {\n    "screens": {\n      "api": { "Home": ["h/**"] },\n      "web": { "Cart": ["c/**"] }\n    }\n  }\n}\n';
  assert.deepEqual(added(text).ui.screens.api, { Home: ['h/**'], Tags: ['src/pages/Tags/**'] });
  const cfg = added(text, { repo: 'web' });
  assert.deepEqual(Object.keys(cfg.ui.screens.web), ['Cart', 'Tags']);
  assert.deepEqual(UiScreens.entries(cfg.ui.screens, ['api', 'web']).entries.map(e => [e.name, e.repo]).sort(), [['Cart', 'web'], ['Home', 'api'], ['Tags', 'web']]);
});
test('screen: nothing yet creates ui.screens, grouped by repo when the config reads split repos', () => {
  assert.deepEqual(added('{\n  "model": "m.dsl"\n}\n').ui.screens, { Tags: ['src/pages/Tags/**'] });
  assert.deepEqual(added('{\n  "repos": { "api": "../a", "web": "../w" }\n}\n').ui.screens, { api: { Tags: ['src/pages/Tags/**'] } });
  assert.deepEqual(added('{\n  "repos": { "api": "../a", "web": "../w" }\n}\n', { repo: 'web' }).ui.screens, { web: { Tags: ['src/pages/Tags/**'] } });
  assert.deepEqual(added('{"model":"m"}').ui.screens, { Tags: ['src/pages/Tags/**'] });
});
test('screen: empty objects, one-line objects and a ui with no screens', () => {
  assert.deepEqual(added('{ "ui": { "screens": {} } }').ui.screens, { Tags: ['src/pages/Tags/**'] });
  assert.deepEqual(added('{ "ui": { "screens": { "Home": ["h"] } } }').ui.screens, { Home: ['h'], Tags: ['src/pages/Tags/**'] });
  assert.deepEqual(Object.keys(added('{\n  "ui": {\n    "roles": {}\n  }\n}\n').ui), ['roles', 'screens']);
});
test('screen: a name with $ } or a quote in a glob keeps the file valid JSON', () => {
  const b = AS.build('screen', { text: '{}' });
  assert.doesNotMatch(b.template, /[^\\]\$\{[^12]/);
  const cfg = JSON.parse(expand(b.template, { 1: 'A$B}', 2: 'src/**' }).replace(/^/, '{') + '}');
  assert.deepEqual(Object.keys(cfg.ui.screens), ['A$B}']);
});
test('screen: a file that is not JSON, or has ui.screens of the wrong type, is an error', () => {
  assert.match(AS.build('screen', { text: '{ nope' }).error, /not valid JSON/);
  assert.match(AS.build('screen', { text: '{ "ui": { "screens": [] } }' }).error, /not an object/);
  assert.match(AS.build('screen', {}).error, /could not be read/);
});
test('an unknown kind is an error', () => assert.match(AS.build('nope', {}).error, /Unknown kind/));

// --- an element picked on the wizard's diagram replaces the requirement's own guess
test('element: the picked element wins over the requirement\'s mapped elements, for ac, qas and ts', () => {
  const ac = AS.build('ac', { requirement, model, taken: [], element: 'Bookings API' });
  const rec = yaml.load(expand(ac.template));
  assert.deepEqual([rec.element, rec.verified_by, rec.cases.length], ['Bookings/Bookings API', ['api'], 1], 'the UI element mapped to R-1 is not preferred over the one picked');
  const q = yaml.load(expand(AS.build('qas', { requirement, model, taken: [], element: 'Booking UI' }).template));
  assert.equal(q.artifact, 'Booking UI');
  const ts = yaml.load(expand(AS.build('ts', { requirement, model, taken: [], element: 'Bookings API' }).template, { 1: 't' }));
  assert.deepEqual([ts.requirement, ts.element], ['R-1', 'Bookings/Bookings API']);
  assert.deepEqual(Records.validate('test_scenario', ts), []);
});
test('element: a requirement with nothing mapped can still author for a picked element; an unknown one falls back', () => {
  assert.ok(!AS.build('ac', { requirement: { id: 'R-9', elements: [] }, model, taken: [], element: 'Bookings API' }).error);
  assert.match(AS.build('ac', { requirement: { id: 'R-9', elements: [] }, model, taken: [], element: 'Nowhere' }).error, /no mapped element/);
  assert.doesNotMatch(AS.build('ts', { requirement, model, taken: [] }).template, /element:/, 'no element, the old file byte for byte');
});

// --- an untouched + Add criterion is a TODO and blocks the freeze (docs/changes/2026-12-13-add-criterion-placeholder.md)
const blockTexts = (acceptance, req, els) => {
  const g = Core.gate({ model, diags: [], decisions: [], requirements: [req], ledger: [], acceptance });
  return Core.scopedGate(g, { model, elements: els, requirement: req.id, decisions: [] }).clauses.filter(c => c.criterion === acceptance[0].id).map(c => c.text);
};
test('ac: the snippet left untouched (UI and API element) blocks the item with exactly one entry for the criterion', () => {
  for (const els of [['Booking UI'], ['Bookings API']]) {
    const req = { id: 'R-1', elements: els };
    const rec = yaml.load(expand(AS.build('ac', { requirement: req, model, taken: [] }).template));
    assert.match(JSON.stringify(rec.cases), /TODO given/);
    assert.deepEqual(blockTexts([rec], req, els), [`${rec.id} is still a TODO: write what must be true and how it is checked`]);
  }
});
test('ac: bare given/when/then (the old snippet), or one leftover bare when, blocks; filled values and prose pass', () => {
  const req = { id: 'R-2', elements: ['Bookings API'] };
  const mk = c => [{ id: 'R-2-ac-01', requirement: 'R-2', verified_by: ['api'], element: 'Bookings API', cases: [c] }];
  assert.equal(blockTexts(mk({ given: 'given', when: 'when', then: 'then' }), req, req.elements).length, 1);
  assert.equal(blockTexts(mk({ given: 'a booking', when: ' When ', then: 'it saves' }), req, req.elements).length, 1);
  assert.equal(blockTexts(mk({ given: ['a booking', 'given'], then: 'it saves' }), req, req.elements).length, 1);
  assert.equal(blockTexts(mk({ given: 'given a booking', when: 'when they book', then: 'then it saves' }), req, req.elements).length, 0);
  assert.equal(blockTexts(mk({ given: 'a booking', when: 'they book', then: 'it saves' }), req, req.elements).length, 0);
});
test('a test scenario with bare given/when/then is not an unfinished record', () => {
  const Ui = require('../renderer/ui.js');
  assert.equal(Ui.unfinished('scenario', { title: 't', given: ['given'], when: ['when'], then: ['then'] }), false);
  assert.equal(Ui.unfinished('quality', { attribute: 'a', stimulus: 'stimulus' }), true); // unchanged: its own existing rule
});

test('ac: a quote becomes source, with the snippet characters escaped, and the file stays valid for the gate', () => {
  const q = 'Pay $5 {max}\\ on "day" one.';
  const b = AS.build('ac', { requirement, model, taken: [], quote: q });
  const rec = yaml.load(expand(b.template));
  assert.equal(rec.source, q);
  assert.deepEqual(Core.acceptanceClauses({ model, acceptance: [rec], requirements: [requirement] }), []);
  assert.equal(yaml.load(expand(AS.build('ac', { requirement, model, taken: [] }).template)).source, undefined);
});
