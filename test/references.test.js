const { test } = require('node:test');
const assert = require('node:assert/strict');
const Dispatch = require('../renderer/dispatch.js');
const Core = require('../renderer/core.js');

const MODEL = 'workspace { model { s = softwareSystem "Bookings" { api = container "Booking API" { properties { "d.code" "api/**"\n "d.risk" "low" } } } } }';
const plan = extra => Core.handoverPlan({ date: '2026-10-18', now: '2026-10-18T10:00:00Z', by: 'mike', model: { path: 'model/workspace.dsl', text: MODEL }, ...extra });
const file = (p, name) => p.files.find(f => f.path.endsWith('/' + name));

test('references: absent is null', () => {
  assert.equal(Dispatch.references(undefined), null);
  assert.equal(Dispatch.references(null), null);
});

test('references: a legacy reference gets its key, kind, path and a label defaulting to the key', () => {
  const r = Dispatch.references({ wpf: { kind: 'legacy', path: '../legacy-wpf', label: 'Booking desk (WPF)' }, old: { kind: 'legacy', path: '/srv/old' } });
  assert.deepEqual(r.refs, [
    { key: 'wpf', kind: 'legacy', label: 'Booking desk (WPF)', path: '../legacy-wpf' },
    { key: 'old', kind: 'legacy', label: 'old', path: '/srv/old' },
  ]);
});

test('references: problems say what to fix', () => {
  assert.match(Dispatch.references([]).error, /object/);
  assert.match(Dispatch.references({ 'a b': { kind: 'legacy', path: 'x' } }).error, /a b/);
  assert.match(Dispatch.references({ wpf: { kind: 'sibling', path: 'x' } }).error, /legacy/);
  assert.match(Dispatch.references({ wpf: { kind: 'legacy', path: ' ' } }).error, /path/);
  assert.match(Dispatch.references({ wpf: { kind: 'legacy', path: 'a\nb' } }).error, /one line/);
  assert.match(Dispatch.references({ __proto__x: 1 }).error, /__proto__x/);
});

test('legacy: the one legacy reference gives its path; none or two is an error naming the keys', () => {
  const one = Dispatch.references({ wpf: { kind: 'legacy', path: '../w' } }).refs;
  assert.deepEqual(Dispatch.legacy(one), { path: '../w' });
  assert.equal(Dispatch.legacy(null), null);
  const two = Dispatch.references({ a: { kind: 'legacy', path: '1' }, b: { kind: 'legacy', path: '2' } }).refs;
  assert.match(Dispatch.legacy(two).error, /a, b/);
});

test('command: {legacy} is filled and quoted; without a value it is an error', () => {
  const v = { handover: 'h', legacy: "/srv/it's" };
  assert.equal(Dispatch.command('run {handover} --legacy {legacy}', v, 'linux'), "run 'h' --legacy '/srv/it'\\''s'");
  assert.equal(Dispatch.command('run --legacy {legacy}', v, 'win32'), "run --legacy '/srv/it''s'");
  assert.match(Dispatch.command('run {legacy}', { handover: 'h' }, 'linux').error, /legacy/);
  assert.match(Dispatch.command('run {x}', v, 'linux').error, /\{legacy\}/);
});

test('handoverPlan: references are listed without paths, and only when given', () => {
  const none = plan({});
  const withRef = plan({ references: [{ key: 'wpf', kind: 'legacy', label: 'Booking desk (WPF)', path: '/secret/place' }] });
  assert.doesNotMatch(file(none, 'handover.yaml').text, /references:/);
  const y = file(withRef, 'handover.yaml').text;
  assert.match(y, /references: \[\{"key":"wpf","kind":"legacy"\}\]/);
  assert.ok(!withRef.files.some(f => f.text.includes('/secret/place')));
});

test('handoverPlan: adding a reference changes the id; omitting it leaves output as before', () => {
  const none = plan({});
  assert.equal(plan({ references: [] }).id, none.id);
  assert.notEqual(plan({ references: [{ key: 'wpf', kind: 'legacy' }] }).id, none.id);
});

test('BUILD.md: names the read-only reference and says not to write it', () => {
  const none = file(plan({}), 'BUILD.md').text;
  const b = file(plan({ references: [{ key: 'wpf', kind: 'legacy' }] }), 'BUILD.md').text;
  assert.doesNotMatch(none, /Read-only references/);
  assert.match(b, /Read-only references/);
  assert.match(b, /`wpf` \(legacy\)/);
  assert.match(b, /never write/i);
});

// ---- reference code maps travel in the handover (references/<key>.map.json) ----
const RefMap = require('../renderer/refmap.js');
const DOC = { schema: RefMap.SCHEMA, reference: 'wpf', readOnly: true, repo: 'legacy-wpf', extractedAt: '2026-11-29T10:00:00Z',
  elements: [{ name: 'Desk', kind: 'container', tech: 'WPF' }], edges: [{ from: 'Desk', to: 'Db', kind: 'uses', label: 'reads' }], endpoints: [], unresolved: [] };
const reordered = d => JSON.parse(JSON.stringify(d, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
const withMap = (doc = DOC) => plan({ references: [{ key: 'wpf', kind: 'legacy' }], referenceMaps: { wpf: RefMap.summary(doc) } });
const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;

test('reference map: frozen as references/<key>.map.json with the agent summary, sorted keys, trailing newline', () => {
  const p = withMap(), f = file(p, 'references/wpf.map.json');
  assert.ok(f, 'map file is in the plan');
  assert.equal(f.text, JSON.stringify(sorted(RefMap.summary(DOC)), null, 2) + '\n');
  assert.deepEqual(JSON.parse(f.text).elements, [{ kind: 'container', name: 'Desk', tech: 'WPF' }]);
  const y = file(p, 'handover.yaml').text;
  assert.match(y, /references: \[\{"key":"wpf","kind":"legacy","map":"references\/wpf\.map\.json"\}\]/);
  assert.match(y, /path: "references\/wpf\.map\.json", hash: /);
  assert.match(file(p, 'BUILD.md').text, /references\/wpf\.map\.json/);
  assert.deepEqual(p.notes, []);
});

test('reference map: without a map the entry is {key, kind}, a note names it, nothing blocks', () => {
  const p = plan({ references: [{ key: 'wpf', kind: 'legacy' }], referenceMaps: {} });
  assert.match(file(p, 'handover.yaml').text, /references: \[\{"key":"wpf","kind":"legacy"\}\]/);
  assert.ok(!p.files.some(f => f.path.includes('/references/')));
  assert.equal(p.notes.length, 1);
  assert.match(p.notes[0], /wpf/);
  assert.equal(p.id, plan({ references: [{ key: 'wpf', kind: 'legacy' }] }).id);
  assert.doesNotMatch(file(p, 'BUILD.md').text, /\.map\.json/);
});

test('reference map: deterministic, key order of the input does not matter, a map changes the id', () => {
  const a = withMap(), b = withMap(), c = withMap(reordered(DOC));
  assert.deepEqual(a, b);
  assert.deepEqual(a.files, c.files);
  assert.equal(a.id, c.id);
  assert.notEqual(a.id, plan({ references: [{ key: 'wpf', kind: 'legacy' }] }).id);
  assert.notEqual(a.id, withMap({ ...DOC, elements: [] }).id);
  assert.equal(plan({}).id, plan({ references: [], referenceMaps: {} }).id);
});

test('reference map: a key that is not a plain name never reaches a path', () => {
  for (const key of ['../x', 'a/b', '..']) assert.throws(() => plan({ references: [{ key, kind: 'legacy' }], referenceMaps: { [key]: {} } }), /handover refused/);
});
