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

// U1b: the preview kit row. Same derivation as the check, with `kit` in place of `check`; fake outputs, no Factory.
test('derive kit: the same command as the check, ending in kit', () => {
  assert.deepEqual(FC.derive({ command: `factory-s2 ${RUN}` }, 'kit'), { exe: 'factory-s2', args: ['kit'], from: 'dispatch' });
  assert.deepEqual(FC.derive({ command: `dotnet run --project /f/src/Factory.S2 -- ${RUN}` }, 'kit').args, ['run', '--project', '/f/src/Factory.S2', '--', 'kit']);
  assert.deepEqual(FC.derive({ command: `a ${RUN}`, check: 'dotnet run --project "/my f" -- check' }, 'kit'), { exe: 'dotnet', args: ['run', '--project', '/my f', '--', 'kit'], from: 'check' });
  assert.deepEqual(FC.derive({ check: 'factory-s2 check' }), { exe: 'factory-s2', args: ['check'], from: 'check' });
  assert.equal(FC.derive(undefined, 'kit').unconfigured, true);
});
test('kit argv: fixed arguments, --update only when asked', () => {
  const d = { exe: 'factory-s2', args: ['kit'] };
  assert.deepEqual(FC.kitStatusArgv(d, '/a'), ['kit', 'status', '--app', '/a', '--json']);
  assert.deepEqual(FC.kitAddArgv(d, '/a', false), ['kit', 'add', '--app', '/a', '--json']);
  assert.deepEqual(FC.kitAddArgv(d, '/a', true), ['kit', 'add', '--app', '/a', '--update', '--json']);
});
test('parseKitStatus: the four states, and plain reasons for anything else', () => {
  const j = o => JSON.stringify(o);
  assert.deepEqual(FC.parseKitStatus(j({ state: 'behind', factory_version: 3, app_version: 2, edited: [] }), 0, ''), { state: 'behind', factoryVersion: 3, appVersion: 2, edited: [] });
  assert.deepEqual(FC.parseKitStatus(j({ state: 'missing', factory_version: 3, app_version: null, edited: [] }), 0, ''), { state: 'missing', factoryVersion: 3, appVersion: null, edited: [] });
  assert.deepEqual(FC.parseKitStatus(j({ state: 'edited', factory_version: 3, app_version: 3, edited: ['mockup-page.tsx', 7] }), 0, '').edited, ['mockup-page.tsx']);
  assert.match(FC.parseKitStatus('', 2, 'unknown command kit').unavailable, /refused \(unknown command kit\)/);
  assert.match(FC.parseKitStatus('not json', 0, '').unavailable, /did not print/);
  assert.match(FC.parseKitStatus(j({ state: 'weird' }), 0, '').unavailable, /did not print/);
  assert.match(FC.parseKitStatus('[]', 0, 'boom').unavailable, /\(boom\)/);
  assert.match(FC.parseKitStatus(j({ state: 'current' }), 1, 'bad').unavailable, /did not print/);
});
test('parseKitAdd: ok, refused with the differing files, or unavailable', () => {
  assert.deepEqual(FC.parseKitAdd('{}', 0, ''), { ok: true });
  assert.deepEqual(FC.parseKitAdd(JSON.stringify({ edited: ['a.tsx'] }), 1, '').files, ['a.tsx']);
  assert.deepEqual(FC.parseKitAdd('garbage', 1, 'refused').files, []);
  assert.match(FC.parseKitAdd('', 2, 'missing --app').unavailable, /missing --app/);
});
test('kitRow: what the row says and offers in each state', () => {
  const ok = FC.derive({ command: `factory-s2 ${RUN}` }, 'kit');
  const st = (state, o) => ({ state, factoryVersion: 4, appVersion: 3, edited: [], ...o });
  const none = FC.kitRow(FC.derive(undefined, 'kit'), null);
  assert.equal(none.state, 'nocommand'); assert.equal(none.text, 'Needs the Factory command (Set up, Dispatch)'); assert.equal(none.button.action, 'setup');
  assert.equal(FC.kitRow(ok, null).state, 'loading'); assert.equal(FC.kitRow(ok, null).button, null);
  const un = FC.kitRow(ok, { unavailable: 'nope' }); assert.equal(un.state, 'unavailable'); assert.match(un.text, /nope/); assert.equal(un.button.action, 'retry');
  assert.equal(FC.kitRow(ok, st('missing', { appVersion: null })).button.label, 'Add the preview kit (Factory v4)');
  assert.equal(FC.kitRow(ok, st('missing')).button.update, undefined);
  const beh = FC.kitRow(ok, st('behind')); assert.equal(beh.button.label, 'Update kit (v3 → v4)'); assert.equal(beh.button.action, 'add'); assert.equal(beh.button.update, undefined); // plain add first
  // a behind kit with hand edits lists them and needs a second press before --update
  const behEd = FC.kitRow(ok, st('behind', { edited: ['mockup-page.tsx'] }));
  assert.deepEqual(behEd.files, ['mockup-page.tsx']); assert.equal(behEd.button.action, 'confirm'); assert.equal(behEd.button.update, undefined);
  const behEd2 = FC.kitRow(ok, st('behind', { edited: ['mockup-page.tsx'] }), true); assert.equal(behEd2.button.action, 'add'); assert.equal(behEd2.button.update, true);
  assert.equal(FC.kitRow(ok, st('behind'), true).button.update, true); // after Factory refused the plain add
  const unt = FC.kitRow(ok, { untrusted: true }); assert.equal(unt.state, 'untrusted'); assert.equal(unt.button.action, 'check'); assert.equal(unt.button.label, 'Check the preview kit');
  const ed = FC.kitRow(ok, st('edited', { edited: ['mockup-page.tsx'] }));
  assert.deepEqual(ed.files, ['mockup-page.tsx']); assert.equal(ed.button.action, 'confirm'); assert.equal(ed.button.update, undefined);
  const ed2 = FC.kitRow(ok, st('edited', { edited: ['mockup-page.tsx'] }), true); assert.equal(ed2.button.action, 'add'); assert.equal(ed2.button.update, true);
  const cur = FC.kitRow(ok, st('current', { appVersion: 4 })); assert.equal(cur.state, 'current'); assert.equal(cur.button, null);
});
test('parseKitAdd: a refusal keeps the state Factory reported (behind has no edited files)', () => {
  assert.equal(FC.parseKitAdd(JSON.stringify({ ok: false, state: 'behind', edited: [] }), 1, '').state, 'behind');
  assert.equal(FC.parseKitAdd('garbage', 1, '').state, null);
});

test('parseKitAdd: a path conflict is kept as its own state with the paths Factory named', () => {
  const r = FC.parseKitAdd(JSON.stringify({ state: 'conflict', conflicts: ['ui-contract/preview/mockup-page.tsx'] }), 1, '');
  assert.equal(r.state, 'conflict');
  assert.deepEqual(r.files, ['ui-contract/preview/mockup-page.tsx']);
});
