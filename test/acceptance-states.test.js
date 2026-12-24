// Page states in generated acceptance specs: which screen a criterion joins, how each state is set up, which checks are derived
// from the screen spec, and what the handover says about them (docs/acceptance-checks.md).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const AS = require('../renderer/acceptance-states.js');
const AC = require('../renderer/acceptance-checks.js');
const F = require('./helpers/acceptance-states-fixtures.js');

const planOf = (specs = F.specs(), c = F.four()) => AS.plan({ model: F.model, criteria: [c], specs });
const cases = (specs, c) => (planOf(specs, c)['AC-1'] || { cases: {} }).cases;
const gen = (screens, c = F.four()) => Core.acceptanceSpecs({ model: F.model, criteria: [c], screens });
const spec = r => r.files.find(f => /\/AC-1\.spec\.ts$/.test(f.path)).text;
const fixture = r => r.files.find(f => /\/fixture\.ts$/.test(f.path)).text;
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

test('derived checks: ready rows and error text only; loading and empty are left to their own checks', () => {
  const c = cases();
  assert.deepEqual(c.ready.checks.map(x => x.text), ['R-100', 'R-101', 'S-200']);
  assert.deepEqual(c.error.checks.map(x => x.text), ['Items could not be loaded']);
  assert.deepEqual(c.loading.checks, []);
  assert.deepEqual(c.empty.checks, []);
});

test('a derived check must be able to fail: text the page shows in other states is dropped', () => {
  const s = F.screen(); s.states.error.error = 'Items';           // also a label and a title elsewhere on the page
  assert.deepEqual(cases(F.specs(s)).error.checks, []);
  const t = F.screen(); t.data.items.sample = [{ Ref: 'Items' }, { Ref: 'Items' }];   // text that the page title already shows
  assert.deepEqual(cases(F.specs(t)).ready.checks, []);
});

test('the spec sets up the case, then opens the page; titles stay state and state (n)', () => {
  const r = gen(F.specs());
  const t = spec(r);
  assert.match(t, /import \{ test, expect, type PageState \} from '\.\.\/fixture'/);
  assert.match(t, /SETUP: Record<string, PageState>/);
  assert.match(t, /await setUp\(SETUP\[testInfo\.title\]\);\s+await page\.goto/);
  for (const title of ['ready', 'loading', 'empty', 'error']) assert.match(t, new RegExp('test\\("' + title + '"'));
  const two = gen(F.specs(), F.criterion([F.caseOf('ready'), F.caseOf('ready')]));
  assert.match(spec(two), /test\("ready \(2\)"/);
});

test('without screen specs the output is what it was: no setup, same fixture', () => {
  const bare = gen([]), none = Core.acceptanceSpecs({ model: F.model, criteria: [F.four()] });
  assert.deepEqual(bare.files, none.files);
  assert.doesNotMatch(spec(bare), /setUp|SETUP/);
  assert.doesNotMatch(fixture(bare), /setUp|declared/);
  assert.match(fixture(gen(F.specs())), /setUp/);
});

test('the fixture excuses only the failure a case set up', () => {
  const f = fixture(gen(F.specs()));
  assert.match(f, /declared\.some\(d => d\.method === r\.request\(\)\.method\(\)/);   // method and URL, not "any 500"
  assert.match(f, /problems\.push\('API call failed/);                                 // every other 4xx/5xx still fails
  assert.match(f, /problems\.push\('console error: ' \+ m\.text\(\)\)/);               // every other console error still fails
  assert.match(f, /unrouteAll/);                                                      // held-open requests do not hang teardown
});

test('acceptance-checks.json counts derived assertions; the shape is unchanged', () => {
  const c = checks(gen(F.specs()));
  assert.deepEqual(Object.keys(c[0]), ['criterion', 'spec', 'cases']);
  assert.deepEqual(Object.keys(c[0].cases[0]), ['index', 'state', 'test', 'assertions']);
  assert.deepEqual(c[0].cases.map(x => [x.test, x.assertions]), [['ready', 3], ['loading', 1], ['empty', 1], ['error', 1]]);
  assert.deepEqual(checks(gen([]))[0].cases.map(x => [x.test, x.assertions]), [['ready', 0], ['loading', 1], ['empty', 1], ['error', 0]]);
});

test('the report counts a derived check as written, so Send off does not call it missing', () => {
  const crit = [F.four()];
  assert.deepEqual(AC.report(crit, planOf()).filter(x => x).length >= 0, true);
  const rep = AC.report(crit, planOf());
  const missing = rep.reduce((n, a) => n + (a.cases || []).filter(k => !k.assertions).length, 0);
  assert.equal(missing, 0);
  const without = AC.report(crit, {});
  assert.equal(without.reduce((n, a) => n + (a.cases || []).filter(k => !k.assertions).length, 0), 2);
});
