// Page states in generated acceptance specs: which screen a criterion joins, how each state is set up, which checks are derived
// from the screen spec, and what the handover says about them (docs/acceptance-checks.md).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const AS = require('../renderer/acceptance-states.js');
const AC = require('../renderer/acceptance-checks.js');
const AT = require('../renderer/acceptance-trees.js');
const origin = require('node:child_process').execFileSync('git', ['show', 'origin/main:renderer/core-handover.js'], { cwd: require('node:path').join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const F = require('./helpers/acceptance-states-fixtures.js');

const planOf = (specs = F.specs(), c = F.four(), trees = F.approved()) => AS.plan({ model: F.model, criteria: [c], specs, trees });
const cases = (specs, c, trees) => (planOf(specs, c, trees)['AC-1'] || { cases: {} }).cases;
const gen = (screens, c = F.four(), trees = F.approved()) => Core.acceptanceSpecs({ model: F.model, criteria: [c], screens, trees });
const spec = r => r.files.find(f => /\/AC-1\.spec\.ts$/.test(f.path)).text;
const fixture = r => r.files.find(f => /\/fixture\.ts$/.test(f.path)).text;
const pageState = r => (r.files.find(f => /\/page-state\.ts$/.test(f.path)) || {}).text;
const checks = r => r.checks;

test('source strings split into method and path; no method is not a source', () => {
  assert.deepEqual(AS.parseSource('GET /api/items'), { method: 'GET', path: '/api/items' });
  assert.deepEqual(AS.parseSource('post /api/items/:id'), { method: 'POST', path: '/api/items/:id' });
  assert.equal(AS.parseSource('/api/items'), null);
  assert.equal(AS.parseSource(''), null);
});

test('each state is set up the way the screen spec says (pending, failed, data)', () => {
  const c = cases();
  assert.deepEqual(c.loading.routes.map(r => [r.method, r.path, r.answer]), [['GET', '/api/items', 'never']]);
  assert.deepEqual(c.error.routes.map(r => [r.method, r.path, r.answer]), [['GET', '/api/items', 'fail']]);
  assert.deepEqual(c.empty.routes[0].body, []);
  assert.equal(c.ready.routes[0].answer, 'json');
  assert.equal(c.ready.routes[0].body.length, 4);
});

test('states only the user reaches are not set up, and the note says so', () => {
  const c = cases(undefined, F.criterion([F.caseOf('staging'), F.caseOf('saving'), F.caseOf('failed')]));
  for (const s of ['staging', 'saving', 'failed']) {
    assert.deepEqual(c[s].routes, [], s);
    assert.match(c[s].note, /reached by user steps/, s);
  }
});

test('no screen spec, an unbound one, an ambiguous one or an unknown state: nothing is set up', () => {
  assert.deepEqual(cases([]), {});
  assert.deepEqual(cases(F.specs(F.screen({ status: 'draft' }))), {});
  const two = [...F.specs(), ...F.specs(F.screen({ screen: 'items-list-2' }))];
  assert.deepEqual(cases(two), {});
  const noEmpty = F.screen(); delete noEmpty.states.empty;
  assert.equal((cases(F.specs(noEmpty)).empty || { routes: [] }).routes.length, 0);
});

test('a source with no sample and no state data is never guessed', () => {
  const s = F.screen(); delete s.data.items.sample; s.states.empty = {};
  const c = cases(F.specs(s));
  assert.deepEqual(c.ready.routes, []);
  assert.deepEqual(c.empty.routes, []);
  assert.equal(c.error.routes[0].answer, 'fail');
});

test('derived checks come from the approved trees: what one state shows that the others do not', () => {
  const c = cases();
  assert.deepEqual(c.ready.checks.map(x => [x.role, x.text]), [['row', 'R-100 Ada'], ['row', 'R-101 Ada'], ['row', 'S-200 Bo']]);
  assert.deepEqual(c.empty.checks.map(x => [x.role, x.text]), [[undefined, 'No items yet Items appear here when they are added.']]);
  assert.deepEqual(c.error.checks.map(x => x.text), ['Items could not be loaded']);
  assert.deepEqual(c.loading.checks, []);
});

test('loading: nothing distinct in the approved picture is not proof, and the reason says what to add to the design', () => {
  const c = cases();
  assert.match(c.loading.why, /^the approved picture shows nothing readable while loading, so nothing can be checked; add a visible or labelled loading indicator to the design$/);
  const t = gen(F.specs(), F.criterion([F.caseOf('loading')]));
  assert.match(spec(t), /test\.fixme\("loading"/);
  assert.match(spec(t), /no check derived from the approved previews: the approved picture shows nothing readable while loading/);
  const rep = AC.report([F.criterion([F.caseOf('loading')])], planOf(F.specs(), F.criterion([F.caseOf('loading')])));
  assert.match(AC.lines(rep)[0], /For 'loading': the approved picture shows nothing readable while loading/);
});

test('no tree, or previews not approved for the current spec: no derived check, no sample-value guess', () => {
  for (const trees of [{}, F.approved({ ready: F.trees().ready }), AT.usable({ ...F.approval(), ledger: [] }), AT.usable({ ...F.approval(), ui: { ...F.approval().ui, specHashes: { 'items-list': 'edited' } } })]) {
    const c = cases(undefined, undefined, trees);
    for (const s of ['ready', 'empty', 'error']) assert.deepEqual(c[s].checks, [], s);
    assert.ok(c.ready.routes.length, 'the state is still set up');
  }
  const approval = F.approval(), changed = { ...approval, texts: { 'items-list': { ...F.trees(), error: F.trees().error + '- text: more\n' } } };
  assert.equal((AT.usable(changed)['items-list'] || {}).error, undefined, 'a tree that is not the approved bytes is not used');
});

test('a state the page could open in must also be readable, else nothing is derived; user-step states are not asked', () => {
  const t = F.trees(); t.error = 'this is\n  not: an aria tree: [\n';
  const c = cases(undefined, undefined, F.approved(t));
  assert.deepEqual(c.ready.checks, []);
  assert.match(c.ready.why, /could not be read/);
});

test('a check must be able to fail: content another state shows too is dropped, whatever the role and spacing', () => {
  const t = F.trees(); t.error = HEAD() + '- alert: Items appear here   when they are added.\n';
  assert.deepEqual(cases(undefined, undefined, F.approved(t)).error.checks, [], 'the empty tree already says it');
  const u = F.trees(); u.empty = HEAD() + '- text: Save\n';
  assert.match(cases(undefined, undefined, F.approved(u)).empty.why, /nothing that tells it from the other states/);
});
const HEAD = () => '- heading "Items" [level=1]\n- button "Save"\n';

test('the tree parser is strict: a line it cannot read gives no tree', () => {
  assert.equal(AT.parse('- heading "A" [level=1]\n  - weird\u0000 stuff {\n'), null);
  assert.equal(AT.parse('- button "Save"\n - text: odd indent\n'), null);
  assert.equal(AT.parse('- text: [flow\n'), null);
  assert.deepEqual(AT.parse('- link "Home":\n  - /url: /\n- text: "quoted: yes"\n'), [{ kind: 'role', role: 'link', text: 'Home' }, { kind: 'text', text: 'quoted: yes' }]);
  assert.deepEqual(AT.parse('- text: a\n  b'.split('\n')[0]), [{ kind: 'text', text: 'a' }]);
});

test('the spec sets up the case, then opens the page; titles stay state and state (n)', () => {
  const r = gen(F.specs());
  const t = spec(r);
  assert.match(t, /import \{ test, expect, expectText, type PageState \} from '\.\.\/page-state'/);
  assert.match(t, /SETUP: Record<string, PageState>/);
  assert.match(t, /await setUp\(SETUP\[testInfo\.title\]\);\s+await page\.goto/);
  for (const title of ['ready', 'loading', 'empty', 'error']) assert.match(t, new RegExp('test\\("' + title + '"'));
  const two = gen(F.specs(), F.criterion([F.caseOf('ready'), F.caseOf('ready')]));
  assert.match(spec(two), /test\("ready \(2\)"/);
});

test('without screen specs the output is what it was: no setup, no page-state.ts', () => {
  const bare = gen([]), none = Core.acceptanceSpecs({ model: F.model, criteria: [F.four()] });
  assert.deepEqual(bare.files, none.files);
  assert.doesNotMatch(spec(bare), /setUp|SETUP|page-state/);
  assert.equal(pageState(bare), undefined);
});

test('fixture.ts is the same bytes with or without page states; the state support is a separate constant file', () => {
  const withStates = gen(F.specs()), without = gen([]), unapproved = gen(F.specs(), F.four(), {});
  assert.equal(fixture(withStates), fixture(without));
  assert.equal(fixture(unapproved), fixture(without));
  assert.doesNotMatch(fixture(withStates), /setUp|declared|expectText/);
  assert.equal(pageState(withStates), pageState(unapproved), 'set-up states alone decide it, not the trees');
  // one more criterion with set-up states, and different checks: the same path never gets different bytes
  const other = gen(F.specs(), F.criterion([F.caseOf('ready')], { id: 'AC-9' }), {});
  assert.equal(pageState(other), pageState(withStates));
  const paths = new Map();
  for (const r of [withStates, without, unapproved, other]) for (const f of r.files) { if (!/\/(fixture|page-state)\.ts$/.test(f.path)) continue; paths.set(f.path, [...(paths.get(f.path) || []), f.text]); }
  for (const [pth, texts] of paths) assert.equal(new Set(texts).size, 1, pth);
  // only ux.consoleAllow changes either file
  const allow = Core.acceptanceSpecs({ model: F.model, criteria: [F.four()], screens: F.specs(), trees: F.approved(), consoleAllow: ['noise'] });
  assert.match(pageState(allow), /"noise"/);
  assert.equal(pageState(allow).replace('"noise"', ''), pageState(withStates));
});

test('fixture.ts is byte-identical to what origin/main generates for the same design', { skip: !origin ? 'no origin/main to compare with' : false }, () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-main-'));
  try {
    fs.cpSync(path.join(__dirname, '..', 'renderer'), path.join(dir, 'renderer'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'renderer', 'core-handover.js'), origin);
    const Old = require(path.join(dir, 'renderer', 'core.js'));
    const old = Old.acceptanceSpecs({ model: Old.parse(require('node:fs').readFileSync(path.join(__dirname, 'helpers', 'acceptance-states-fixtures.js'), 'utf8').match(/const DSL = `([\s\S]*?)`;/)[1]), criteria: [F.four()], consoleAllow: ['a', 'b'] });
    const now = Core.acceptanceSpecs({ model: F.model, criteria: [F.four()], screens: F.specs(), trees: F.approved(), consoleAllow: ['a', 'b'] });
    assert.equal(fixture(now), old.files.find(f => /\/fixture\.ts$/.test(f.path)).text);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('page-state.ts excuses only the failure a case set up, matches any host, answers the preflight and says when a state was never asked for', () => {
  const f = pageState(gen(F.specs()));
  assert.match(f, /declared\.some\(d => d\.fails && d\.method === r\.request\(\)\.method\(\)/);   // method and URL, not "any 500"
  assert.match(f, /problems\.push\('API call failed/);                                 // every other 4xx/5xx still fails
  assert.match(f, /problems\.push\('console error: ' \+ m\.text\(\)\)/);               // every other console error still fails
  assert.match(f, /unrouteAll/);                                                      // held-open requests do not hang teardown
  assert.match(f, /!r\.origin \|\| u\.origin === r\.origin/);                          // a source with no host matches any host
  assert.doesNotMatch(f, /baseURL/);
  assert.match(f, /access-control-request-method/);                                   // the preflight
  assert.match(f, /the page never called ' \+ d\.method \+ ' ' \+ d\.path \+ ', so the state could not be set up/);
  assert.match(f, /problems\.length \|\| testInfo\.status !== testInfo\.expectedStatus/);   // only when the case fails anyway
});

test('acceptance-checks.json counts derived assertions; the shape is unchanged', () => {
  const c = checks(gen(F.specs()));
  assert.deepEqual(Object.keys(c[0]), ['criterion', 'spec', 'cases']);
  assert.deepEqual(Object.keys(c[0].cases[0]), ['index', 'state', 'test', 'assertions']);
  assert.deepEqual(c[0].cases.map(x => [x.test, x.assertions]), [['ready', 3], ['loading', 1], ['empty', 1], ['error', 1]]);
  assert.deepEqual(checks(gen([]))[0].cases.map(x => [x.test, x.assertions]), [['ready', 0], ['loading', 1], ['empty', 0], ['error', 0]]);
});

test('the report counts a derived check as written, so Send off does not call it missing', () => {
  const crit = [F.four()];
  assert.deepEqual(AC.report(crit, planOf()).filter(x => x).length >= 0, true);
  const rep = AC.report(crit, planOf());
  const missing = rep.reduce((n, a) => n + (a.cases || []).filter(k => !k.assertions).length, 0);
  assert.equal(missing, 0);
  const without = AC.report(crit, {});
  assert.equal(without.reduce((n, a) => n + (a.cases || []).filter(k => !k.assertions).length, 0), 3);
});

const holdCrit = () => F.criterion([F.caseOf('staging', { uses: ['busy'] }), F.caseOf('empty', { holdout: true })]);
const hold = (over = {}) => Core.holdoutSpec({ model: F.model, criteria: [holdCrit()], criterion: 'AC-1', index: 1, screens: F.specs(), trees: F.approved(), consoleAllow: ['zzz'], ...over });

test('a holdout case with a page state to set up carries the fixture in itself (the handover has no page-state.ts for it)', () => {
  const r = Core.acceptanceSpecs({ model: F.model, criteria: [holdCrit()], screens: F.specs(), trees: F.approved() });
  assert.equal(pageState(r), undefined, 'case (a): only the holdout case has a set-up, so the handover has no page-state.ts');
  const s = hold().spec;
  assert.doesNotMatch(s, /from '\.\.\/(page-state|fixture)'/, 'no import of a file the Factory does not write');
  assert.equal((s.match(/^import /gm) || []).length, 2, 'one import of test and expect, one of AxeBuilder');
  assert.match(s, /^import \{ test as base, expect \} from '@playwright\/test';$/m);
  assert.match(s, /^import AxeBuilder from '@axe-core\/playwright';$/m);
  assert.doesNotMatch(s, /^export /m, 'a spec exports nothing');
  assert.match(s, /const ALLOWED_CONSOLE = \["zzz"\]/, 'the handover\'s ux.consoleAllow');
  assert.match(s, /async function expectText/); assert.match(s, /const test = base\.extend/); assert.match(s, /type PageState/);
  assert.match(s, /test\("empty"/);
});

test('a holdout case with nothing to set up is the same text as before', { skip: !origin ? 'no origin/main to compare with' : false }, () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-main-'));
  try {
    fs.cpSync(path.join(__dirname, '..', 'renderer'), path.join(dir, 'renderer'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'renderer', 'core-handover.js'), origin);
    const Old = require(path.join(dir, 'renderer', 'core.js'));
    const model = Old.parse(fs.readFileSync(path.join(__dirname, 'helpers', 'acceptance-states-fixtures.js'), 'utf8').match(/const DSL = `([\s\S]*?)`;/)[1]);
    const c = F.criterion([F.caseOf('ready', { uses: ['busy'] }), F.caseOf('loading', { uses: ['busy'], holdout: true })]);
    const old = Old.holdoutSpec({ model, criteria: [c], criterion: 'AC-1', index: 1 });
    assert.equal(Core.holdoutSpec({ model: F.model, criteria: [c], criterion: 'AC-1', index: 1, consoleAllow: ['zzz'] }).spec, old.spec);
    assert.match(old.spec, /from '\.\.\/fixture'/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a tree whose key is YAML-quoted (a name with ": " or an apostrophe) is read; any other quoted line stays unreadable', () => {
  const t = AT.parse("- 'cell \"Status: open\"'\n- 'row \"A: b\"':\n  - cell \"A\"\n- 'button \"it''s: x\" [disabled]'\n- heading \"H\" [level=1]\n");
  assert.deepEqual(t.map(x => x.text), ['Status: open', 'A: b', 'A', "it's: x", 'H']);
  assert.equal(AT.parse("- 'x: y'\n"), null);
  assert.equal(AT.parse("- 'unterminated\n"), null);
  assert.equal(AT.parse("- 'cell \"a\"' trailing\n"), null);
});
