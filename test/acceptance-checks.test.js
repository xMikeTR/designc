// Which UI acceptance cases have a check of their own (renderer/acceptance-checks.js, Core.acceptanceSpecs, Core.handoverPlan).
// A case with no own assertion must not become a passing test: it is test.fixme, and the handover says so as data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const Ajv2020 = require('ajv/dist/2020');
const Core = require('../renderer/core.js');
const AC = require('../renderer/acceptance-checks.js');
const AD = require('../renderer/acceptance-draft.js');

const DSL = `workspace "Q" {
  model {
    s = softwareSystem "Orders" {
      ui = container "Orders UI" {
        tags "UI"
      }
      api = container "Orders API"
    }
    ui -> api "calls" {
      properties {
        d.interaction "sync"
      }
    }
  }
}
`;
const model = Core.parse(DSL);
const locators = { save: { role: 'button', name: 'Save' }, list: { role: 'list', name: 'Orders' } };
const crit = (id, cases, extra = {}) => ({ id, requirement: 'R-1', element: 'Orders/Orders UI', _path: `acceptance/${id}.yaml`, _text: `id: ${id}\n`, states: ['ready'], locators, cases, ...extra });
const c = (state, extra = {}) => ({ state, given: `the ${state} state`, then: `${state} shows`, ...extra });
const specOf = (criteria, f = r => r) => f(Core.acceptanceSpecs({ model, criteria }));
const text = (criteria, n = 0) => specOf(criteria).files.filter(f => /\.spec\.ts$/.test(f.path))[n].text;

test('a case with no uses is test.fixme with a plain reason, not a passing empty test', () => {
  const t = text([crit('AC-1', [c('ready', { uses: ['save'] }), c('loading')])]);
  assert.match(t, /test\("ready", async/);
  assert.match(t, /test\.fixme\("loading", async/);
  assert.match(t, /no check written/);
  assert.doesNotMatch(t, /test\("loading"/);
});

test('uses that name only undeclared locators count as no check', () => {
  const t = text([crit('AC-1', [c('ready', { uses: ['nothing', 'nowhere'] })])]);
  assert.match(t, /test\.fixme\("ready", async/);
  assert.equal(AC.assertions(crit('AC-1', []), c('ready', { uses: ['nothing'] })), 0);
});

test('some cases with checks and some without: the data counts own assertions per case', () => {
  const a = crit('AC-1', [c('ready', { uses: ['save', 'list', 'nothing'] }), c('loading'), c('empty', { uses: ['list'] })]);
  const r = specOf([a]);
  assert.deepEqual(r.checks, [{ criterion: 'AC-1', spec: 'tests/acceptance/orders-orders-ui/AC-1.spec.ts', cases: [
    { index: 0, state: 'ready', test: 'ready', assertions: 2 }, { index: 1, state: 'loading', test: 'loading', assertions: 0 }, { index: 2, state: 'empty', test: 'empty', assertions: 1 }] }]);
});

test('two cases for the same state are titled state and state (2), each with its own count', () => {
  const a = crit('AC-1', [c('ready', { uses: ['save'] }), c('ready')]);
  const t = text([a]);
  assert.match(t, /test\("ready", async/);
  assert.match(t, /test\.fixme\("ready \(2\)", async/);
  assert.deepEqual(specOf([a]).checks[0].cases.map(x => [x.test, x.assertions]), [['ready', 1], ['ready (2)', 0]]);
});

test('a ux block has its own tests; a case stays not written even when ux exists', () => {
  const a = crit('AC-1', [c('ready')], { ux: { keyboard: true } });
  const t = text([a]);
  assert.match(t, /test\.fixme\("ready", async/);
  assert.match(t, /test\("ux: reachable by keyboard", async/);
  assert.match(t, /test\("ux: no accessibility violations", async/);
  assert.deepEqual(specOf([a]).checks[0].cases.map(x => x.assertions), [0]);
  assert.ok(!specOf([a]).checks[0].cases.some(x => /^ux/.test(x.test)), 'ux tests are not cases');
});

test('a holdout case never becomes a passing empty test, and the handover data never lists it', () => {
  const a = crit('AC-1', [c('ready', { uses: ['save'] }), c('error', { holdout: true }), c('empty', { holdout: true, uses: ['list'] })]);
  const hs = i => Core.holdoutSpec({ model, criteria: [a], criterion: 'AC-1', index: i });
  assert.match(hs(1).spec, /test\.fixme\("error", async/);
  assert.doesNotMatch(hs(1).spec, /test\("error"/);
  assert.match(hs(2).spec, /test\("empty", async/);
  const r = specOf([a]), t = text([a]);
  assert.deepEqual(r.checks[0].cases.map(x => x.state), ['ready']);
  assert.doesNotMatch(JSON.stringify(r.checks), /error|empty/);
  assert.doesNotMatch(t, /error shows|empty shows|"error"|"empty"/);
  assert.deepEqual(AC.report([a]), [], 'the one visible case has a check; the holdouts are not reported');
});

test('an api-only criterion has no spec, no entry and no line', () => {
  const api = { id: 'AC-api', requirement: 'R-1', verified_by: ['api'], element: 'Orders/Orders API', _path: 'acceptance/AC-api.yaml', cases: [{ given: 'g', then: 't' }] };
  assert.deepEqual(specOf([api]).checks, []);
  assert.deepEqual(AC.report([api]), []);
});

test('a TODO criterion is left to its own block: no line here', () => {
  const todo = crit('AC-T', [{ state: 'ready', given: 'TODO what the user sees', then: 'TODO' }]);
  assert.deepEqual(AC.report([todo]), []);
  assert.deepEqual(AC.lines(AC.report([todo, crit('AC-1', [c('ready')])])).length, 1);
});

test('one function decides: the generated test, the data and the report agree for every case', () => {
  const a = crit('AC-1', [c('ready', { uses: ['save'] }), c('loading'), c('empty', { uses: ['gone'] }), c('error', { uses: [] }), c('ready')]);
  const t = text([a]), data = specOf([a]).checks[0].cases, rep = AC.report([a])[0];
  for (const x of data) assert.equal(new RegExp(`test\\.fixme\\(${JSON.stringify(x.test).replace(/[()]/g, '\\$&')}`).test(t), x.assertions === 0, x.test);
  assert.deepEqual(rep.missing.map(x => x.test), data.filter(x => x.assertions === 0).map(x => x.test));
});

test('the line is one plain sentence per criterion', () => {
  const a = crit('AC-ORD-1', [c('ready'), c('loading'), c('empty', { uses: ['save'] }), c('error')]);
  assert.deepEqual(AC.lines(AC.report([a])), ["AC-ORD-1: 'ready', 'loading' and 'error' have no check yet, so nothing proves them."]);
  assert.deepEqual(AC.lines(AC.report([crit('AC-2', [c('loading', { uses: ['zz'] })])])), ["AC-2: 'loading' has no check yet, so nothing proves it. Its uses name zz, which the file does not declare."]);
});

const base = { date: '2026-10-12', now: 'n', by: 'm', model: { path: 'model/workspace.dsl', text: DSL } };
test('handoverPlan lists acceptance-checks.json, hashed, outside the id, and an old handover has none', () => {
  const a = crit('AC-1', [c('ready', { uses: ['save'] }), c('loading')]);
  const specs = specOf([a]);
  const old = Core.handoverPlan({ ...base }), withChecks = Core.handoverPlan({ ...base, specs });
  assert.equal(old.id, withChecks.id);
  assert.ok(!old.files.some(f => /acceptance-checks/.test(f.path)) && !/acceptance_checks/.test(old.files[0].text), 'no UI criterion, no file, no key');
  const dir = `handovers/${withChecks.id}/`;
  const f = withChecks.files.find(x => x.path === `${dir}acceptance-checks.json`);
  assert.ok(f);
  assert.match(withChecks.files[0].text, /acceptance_checks: "acceptance-checks\.json"/);
  assert.match(withChecks.files[0].text, /path: "acceptance-checks\.json", hash: [0-9a-f]{16}/);
  assert.deepEqual(JSON.parse(f.text), { schema: 'designc.handover.acceptance-checks/1', criteria: specs.checks });
  // Specs from before this field (no `checks`) freeze as they did: no file, no key.
  const { checks, ...legacy } = specs;
  const noData = Core.handoverPlan({ ...base, specs: legacy });
  assert.ok(!noData.files.some(x => /acceptance-checks/.test(x.path)));
  assert.equal(Core.handoverPlan({ ...base, specs }).files.find(x => /acceptance-checks/.test(x.path)).text, f.text, 'deterministic');
});

test('docs/handover-acceptance-checks: the example validates and is what the code writes; stray fields are refused', () => {
  const docs = n => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', n), 'utf8'));
  const schema = docs('handover-acceptance-checks.schema.json'), example = docs('handover-acceptance-checks.example.json');
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  assert.equal(schema.$id, 'designc.handover.acceptance-checks/1');
  assert.ok(validate(example), JSON.stringify(validate.errors));
  const a = crit('AC-ORD-1', [c('ready', { uses: ['save', 'list'] }), c('loading'), c('empty'), c('error')], { element: 'Orders/Orders UI' });
  assert.deepEqual(AC.doc(specOf([a]).checks), example);
  const bad = f => { const d = JSON.parse(JSON.stringify(example)); f(d); return validate(d); };
  assert.ok(!bad(d => { d.criteria[0].cases[0].extra = 1; }));
  assert.ok(!bad(d => { d.criteria[0].cases[0].assertions = -1; }));
  assert.ok(!bad(d => { delete d.criteria[0].spec; }));
});

const fill = (a, f, text = yaml.dump(a)) => AC.fillText({ text, a, fill: f, roles: Core.LOCATOR_ROLES, parse: yaml.load, dump: yaml.dump, draft: AD });
test('the drafter fills only cases with no check, needs a declared use for each, and never redefines a locator', () => {
  const a = { ...crit('AC-1', [c('ready', { uses: ['save'] }), c('loading'), c('loading')]), locators: { save: { role: 'button', name: 'Save' } } };
  const ok = fill(a, { locators: { spinner: { role: 'status', name: 'Loading' } }, cases: [{ test: 'loading', uses: ['spinner'] }, { test: 'loading (2)', uses: ['save'] }] });
  assert.equal(ok.error, undefined);
  const out = yaml.load(ok.text);
  assert.deepEqual(out.cases.map(x => x.uses), [['save'], ['spinner'], ['save']]);
  assert.deepEqual(out.locators.spinner, { role: 'status', name: 'Loading' });
  assert.deepEqual(ok.added, ['spinner']);
  assert.match(fill(a, { cases: [{ test: 'ready', uses: ['save'] }] }).error, /already has a check/);
  assert.match(fill(a, { cases: [{ test: 'loading', uses: [] }] }).error, /needs uses/);
  assert.match(fill(a, { cases: [{ test: 'loading', uses: ['ghost'] }] }).error, /not in locators/);
  assert.match(fill(a, { locators: { save: { role: 'button', name: 'Other' } }, cases: [{ test: 'loading', uses: ['save'] }] }).error, /do not redefine/);
  assert.match(fill(a, { cases: [{ test: 'forbidden', uses: ['save'] }] }).error, /not a case of AC-1/);
  assert.match(fill(a, { locators: { x: { role: 'input', name: 'X' } }, cases: [{ test: 'loading', uses: ['x'] }] }).error, /role "input"/);
});
