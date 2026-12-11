// R2: the command derived from the Dispatch setting, R1's JSON read, and what is merged into the item's clauses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const FC = require('../renderer/factorycheck.js');
const Dispatch = require('../renderer/dispatch.js');
const Setup = require('../renderer/setup.js');

const RUN = 'run --handover {handover} --repo {repo} --registry {registry} --base {base}';

test('derive: the dispatch command with run turned into check', () => {
  assert.deepEqual(FC.derive({ command: `factory-s2 ${RUN}` }), { exe: 'factory-s2', args: ['check'], from: 'dispatch' });
  assert.deepEqual(FC.derive({ command: `dotnet run --project /f/src/Factory.S2 -- ${RUN}` }), { exe: 'dotnet', args: ['run', '--project', '/f/src/Factory.S2', '--', 'check'], from: 'dispatch' });
  assert.deepEqual(FC.derive({ command: `dotnet run --project "/my f/src/Factory.S2" -- ${RUN}` }).args, ['run', '--project', '/my f/src/Factory.S2', '--', 'check']);
});
test('derive: the first enabled named target is used', () => {
  assert.equal(FC.derive({ off: { command: `x ${RUN}`, enabled: false }, main: { command: `factory-s2 ${RUN}` } }).exe, 'factory-s2');
});
test('derive: dispatch.check wins, and must end with check without placeholders', () => {
  assert.deepEqual(FC.derive({ command: `a ${RUN}`, check: 'factory-s2 check' }), { exe: 'factory-s2', args: ['check'], from: 'check' });
  assert.match(FC.derive({ check: 'factory-s2' }).error, /end with check/);
  assert.match(FC.derive({ check: 'factory-s2 check {handover}' }).error, /placeholders/);
});
test('derive: no way to derive it is an error naming the fix', () => {
  assert.match(FC.derive(undefined).error, /No Dispatch command/);
  assert.equal(FC.derive(undefined).unconfigured, true); assert.equal(FC.derive({ label: 'x', command: 'y' }).unconfigured, undefined);
  assert.match(FC.derive({ command: 'my-build --handover {handover}' }).error, /no run to turn into check/);
  assert.match(FC.derive({ command: 'dotnet run --project X' }).error, /no run to turn into check/);
  assert.match(FC.derive({ command: `{tool} ${RUN}` }).error, /placeholder/);
});
test('argv: folder, registry, optional repo, json', () => {
  const d = FC.derive({ command: `factory-s2 ${RUN}` });
  assert.deepEqual(FC.argv(d, { dir: '/t/h', registry: '/reg', repo: '/repo' }), ['check', '/t/h', '--registry', '/reg', '--repo', '/repo', '--json']);
  assert.deepEqual(FC.argv(d, { dir: '/t/h', registry: '/reg', repo: null }), ['check', '/t/h', '--registry', '/reg', '--json']);
});

const bad = { ok: false, errors: [{ code: 'NO_CODE_AREA', element: 'api', message: 'api has no code area', fix: 'Suggest code areas' }, { code: 'REFERENCE_UNBOUND', element: 'wpf', message: 'wpf unbound', fix: 'Add it' }], warnings: [{ code: 'STALE_HANDOVER', message: 'newer exists', fix: 'Freeze again' }] };
test('parse: exit 1 with JSON is an answer; exit 2 and junk are unavailable', () => {
  const r = FC.parse(JSON.stringify(bad), 1, '');
  assert.equal(r.ok, false); assert.equal(r.errors.length, 2); assert.equal(r.warnings[0].code, 'STALE_HANDOVER');
  assert.equal(FC.parse('{"ok":true,"errors":[]}', 0, '').ok, true);
  assert.match(FC.parse('', 2, 'usage: check <dir>\nmore').unavailable, /usage: check <dir>/);
  assert.match(FC.parse('Unhandled exception', 1, 'boom').unavailable, /did not print the check's JSON \(boom\)/);
});
test('clauses: designc already says NO_CODE_AREA for that element, so it is not repeated', () => {
  const r = FC.parse(JSON.stringify(bad), 1, '');
  const own = [{ kind: 'code', el: 'api', text: 'api has no code area' }];
  const c = FC.clauses(r, own);
  assert.deepEqual(c.map(x => x.code), ['REFERENCE_UNBOUND']);
  assert.equal(c[0].kind, 'factory'); assert.equal(c[0].action, 'references'); assert.equal(c[0].fix, 'Add it');
  assert.deepEqual(FC.clauses(r, []).map(x => x.action), ['suggestcode', 'references']);
});
test('dedupe: the same code and element once; a different element stays', () => {
  const e = (code, element) => ({ code, element, decision: null, message: 'm', fix: '' });
  assert.equal(FC.dedupe([e('A', 'x'), e('A', 'x'), e('A', 'y')], []).length, 2);
});
test('notes: warnings only, none when unavailable', () => {
  assert.equal(FC.notes(FC.parse(JSON.stringify(bad), 1, ''), []).length, 1);
  assert.deepEqual(FC.notes({ unavailable: 'x' }, []), []);
  assert.deepEqual(FC.clauses({ unavailable: 'x' }, []), []);
});

test('a dispatch with only a check command is no Dispatch button, and the setup page keeps it', () => {
  assert.equal(Dispatch.settings({ check: 'factory-s2 check' }), null);
  assert.equal(Dispatch.settings({ command: 'f run', check: 'factory-s2 check' }).targets[0].command, 'f run');
  const out = Setup.merge({ model: 'm.dsl' }, { kind: 'design', model: 'm.dsl', llm: null, langfuse: null, references: [], dispatch: { label: '', command: '', resume: '', check: ' factory-s2 check ' }, data: null });
  assert.deepEqual(out.dispatch, { check: 'factory-s2 check' });
  const cleared = Setup.merge(out, { kind: 'design', model: 'm.dsl', llm: null, langfuse: null, references: [], dispatch: { label: '', command: '', resume: '', check: '' }, data: null });
  assert.equal(cleared.dispatch, undefined);
});
test('setup judges the check command', () => {
  const d = c => ({ kind: 'design', model: 'm.dsl', llm: null, langfuse: null, references: [], dispatch: { label: '', command: '', resume: '', check: c }, data: null });
  assert.equal(Setup.validate(d('factory-s2 check')).some(e => e.field === 'dispatch.check'), false);
  assert.equal(Setup.validate(d('factory-s2')).some(e => e.field === 'dispatch.check'), true);
});
