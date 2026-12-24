// Show checks: steps that state what the screen shows (see, gone). Rooms and bookings, not the orders fixtures.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const yaml = require('js-yaml');
const TS = require('../renderer/test-scenarios.js');
const Records = require('../renderer/records.js');
const Core = require('../renderer/core.js');
const { specs, operations, FILTER, CANCEL } = require('./helpers/rooms-shows.js');

const errs = r => Records.validate('test_scenario', r);
const withSteps = (steps, o = {}) => ({ ...FILTER, steps, ...o });
const compile = (s, over = {}) => TS.compile({ scenario: s, specs, operations, path: `test-scenarios/${s.id}.yaml`, ...over });
const T = { role: 'table', name: 'Bookings' }, FIND = { fill: { role: 'searchbox', name: 'Search guests' }, value: '{guest}' };

test('records: see and gone are steps, a scenario with a show step needs no effect', () => {
  assert.deepEqual(errs(FILTER), []);
  assert.deepEqual(errs(CANCEL), []);
});
test('records: without effect and without a show step the old refusal stays', () => {
  const r = { ...FILTER, steps: [FIND, { click: { role: 'button', name: 'Cancel bookings' } }] };
  assert.match(errs(r).join('\n'), /effect: required, with an operation/);
});
test('records: a request in an example needs an effect', () => {
  const r = { ...FILTER, examples: [{ guest: 'A', request: { x: 1 } }] };
  assert.match(errs(r).join('\n'), /no effect/);
});
test('records: show steps take no value, and contains/lacks only belong to see and must not be blank', () => {
  assert.match(errs(withSteps([{ see: T, value: 'x' }])).join('\n'), /unknown field value/);
  assert.match(errs(withSteps([{ gone: T, contains: 'x' }])).join('\n'), /contains/);
  assert.match(errs(withSteps([{ see: T, contains: ' ' }])).join('\n'), /contains/);
  assert.match(errs(withSteps([{ see: T, lacks: 3 }])).join('\n'), /lacks/);
  assert.match(errs(withSteps([{ see: { role: 'table' } }])).join('\n'), /name/);
  assert.match(errs(withSteps([{ see: T, click: T }])).join('\n'), /exactly one verb/);
});
test('records: a negative check needs a positive see after the last action, and says what to add', () => {
  const gone = errs(withSteps([FIND, { gone: { role: 'row', name: 'x' } }]));
  assert.equal(gone.length, 1); assert.match(gone[0], /steps\[1\].*add a see step/);
  assert.match(errs(withSteps([FIND, { see: T, lacks: 'x' }])).join('\n'), /add a see step/);
  // a see before the last action does not count
  assert.match(errs(withSteps([{ see: T }, FIND, { gone: { role: 'row', name: 'x' } }])).join('\n'), /add a see step/);
  assert.deepEqual(errs(withSteps([FIND, { see: T }, { gone: { role: 'row', name: 'x' } }])), []);
  assert.deepEqual(errs(withSteps([FIND, { see: T, contains: 'x' }, { see: T, lacks: 'y' }])), []);
  // with no action at all, the page as first drawn is the earlier look
  assert.match(errs(withSteps([{ gone: { role: 'row', name: 'x' } }])).join('\n'), /add a see step/);
});

test('compile: show steps fill placeholders and a scenario without effect has no request', () => {
  const c = compile(FILTER);
  assert.equal(c.cases[0].request, null);
  assert.deepEqual(c.cases[0].steps, [{ verb: 'fill', role: 'searchbox', name: 'Search guests', value: 'Ann Lee' },
    { verb: 'see', role: 'table', name: 'Bookings', contains: 'Ann Lee R1' }, { verb: 'see', role: 'table', name: 'Bookings', lacks: 'Bo Chan' },
    { verb: 'gone', role: 'row', name: 'Bo Chan R2 Open' }]);
});
test('compile: a placeholder with no example value, or one that fills to nothing, is a problem', () => {
  const s = withSteps([FIND, { see: T }, { see: T, contains: '{missing}' }]);
  assert.ok(TS.mintProblems(s, { specs, operations }).some(p => p.reason === 'unfilled_placeholder' && /missing/.test(p.message)));
  const blank = withSteps([FIND, { see: T }, { see: T, lacks: '{x}' }], { examples: [{ guest: 'A', x: '' }] });
  assert.ok(TS.mintProblems(blank, { specs, operations }).some(p => p.reason === 'empty_show_text'));
});

test('testFile: matches the golden; every check has a message with the stable marker; a no-effect test waits for no request', () => {
  const text = TS.testFile('bookings', [compile(FILTER), compile(CANCEL)]);
  assert.equal(text, fs.readFileSync(path.join(__dirname, 'golden', 'bookings.scenarios.page.test.tsx'), 'utf8'));
  const first = text.split('test("RM-1-ts-02')[0];
  assert.ok(!/sent/.test(first.split('test("RM-1-ts-01 example 1"')[1].split('test("RM-1-ts-01 example 2"')[0]));
  for (const m of text.match(/message: "[^"]*"/g)) assert.match(m, /^message: "RM-1-ts-0\d example \d: (shows: |POST )/);
});
test('testFile: scenarios without show steps carry no shownText helper', () => {
  assert.ok(!/shownText/.test(TS.testFile('bookings', [compile({ ...CANCEL, steps: CANCEL.steps.slice(0, 2) })])));
});

test('sentences: steps read as plain sentences for a person', () => {
  assert.deepEqual(FILTER.steps.map(TS.stepSentence), ["Type '{guest}' in searchbox 'Search guests'", "Table 'Bookings' shows '{guest} {room}'",
    "Table 'Bookings' does not show '{other}'", "No row '{other} {other_room} Open' is on the screen"]);
  assert.equal(TS.stepSentence({ click: { role: 'button', name: 'Cancel bookings' } }), "Click button 'Cancel bookings'");
  assert.equal(TS.stepSentence({ see: T }), "Table 'Bookings' is on the screen");
});
test('warnings: a static name neither in the spec nor in a placeholder is a warning, not a block', () => {
  const s = withSteps([FIND, { see: { role: 'table', name: 'Bookins' } }, { see: T }, { gone: { role: 'row', name: '{x}' } }]);
  const w = TS.showWarnings(s, { specs });
  assert.equal(w.length, 1); assert.match(w[0], /Bookins/);
  assert.deepEqual(TS.showWarnings(FILTER, { specs }), []);
});

test('handover: a no-effect scenario is generated, its entry in scenarios.json has no operation, a bound one without any show step is still skipped', () => {
  const files = [FILTER, CANCEL, { ...FILTER, id: 'RM-1-ts-03', steps: [FIND], effect: undefined }].map(s => ({ path: `test-scenarios/${s.id}.yaml`, text: yaml.dump(JSON.parse(JSON.stringify(s)), { lineWidth: -1 }) }));
  const api = [{ path: 'contracts/openapi/b.yaml', text: 'openapi: 3.0.0\npaths:\n  /bookings/cancel:\n    post:\n      operationId: cancelBooking\n      responses: { "204": { description: ok } }\n' }];
  const r = Core.handoverScenarioTests({ files, requirementIds: ['RM-1'], uiPart: { screens: ['bookings'] }, specs, apiContracts: api });
  const doc = JSON.parse(r.json.text);
  const [a, b] = doc.screens[0].scenarios;
  assert.equal(a.id, 'RM-1-ts-01'); assert.ok(!('operation' in a));
  assert.deepEqual(b.operation, { id: 'cancelBooking', method: 'POST', path: '/bookings/cancel' });
  assert.deepEqual(doc.skipped.map(s => s.scenario), ['RM-1-ts-03']);
  assert.equal(r.idEntries.length, 2);
});
