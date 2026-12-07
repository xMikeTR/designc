const { test } = require('node:test');
const assert = require('node:assert/strict');
const UiScreens = require('../renderer/ui-screens.js');

const flat = e => e.entries.map(x => `${x.form}:${x.repo}:${x.name}:${x.patterns.join('|')}`);

test('flat form keeps meaning the codebase', () => {
  const r = UiScreens.entries({ tags: ['src/pages/Tags/**'], one: 'src/One.tsx' }, []);
  assert.deepEqual(flat(r), ['flat:codebase:tags:src/pages/Tags/**', 'flat:codebase:one:src/One.tsx']);
  assert.deepEqual(r.issues, []);
});

test('screen-first form (one list per repo) is unchanged', () => {
  const r = UiScreens.entries({ tags: { codebase: ['a/**'], legacy: 'b.jsx' } }, ['legacy']);
  assert.deepEqual(flat(r), ['screen:codebase:tags:a/**', 'screen:legacy:tags:b.jsx']);
});

test('repo-first form groups screens under a known repo key', () => {
  const r = UiScreens.entries({ Web: { Orders: ['src/pages/Orders/**'], Settings: ['src/views/Settings/**'] } }, ['Web', 'Api']);
  assert.deepEqual(flat(r), ['repo:Web:Orders:src/pages/Orders/**', 'repo:Web:Settings:src/views/Settings/**']);
});

test('disambiguation: a key that is not a repo is a screen; an unknown inner key is reported', () => {
  const r = UiScreens.entries({ Orders: { Web: ['x/**'] }, Mystery: { Nowhere: ['y/**'] } }, ['Web']);
  assert.deepEqual(flat(r), ['screen:Web:Orders:x/**']);
  assert.equal(r.issues.length, 1);
  assert.match(r.issues[0].what, /ui\.screens\.Mystery\.Nowhere: "Nowhere" is not a designc\.json references key/);
});

test('all three forms mix; a malformed value is reported, not thrown', () => {
  const r = UiScreens.entries({ a: ['p'], b: { codebase: ['q'] }, codebase: { c: ['r'] }, bad: 3 }, []);
  assert.deepEqual(flat(r), ['flat:codebase:a:p', 'screen:codebase:b:q', 'repo:codebase:c:r']);
  assert.match(r.issues[0].what, /ui\.screens\.bad must be/);
});

test('add: repo-first group, existing names skipped, other forms untouched', () => {
  const cur = { tags: ['src/Tags/**'] };
  const r = UiScreens.add(cur, ['Web'], 'Web', { Orders: ['o/**'], tags: ['t/**'] });
  assert.deepEqual(r.screens, { tags: ['src/Tags/**'], Web: { Orders: ['o/**'] } });
  assert.deepEqual([r.added, r.skipped], [['Orders'], ['tags']]);
  assert.deepEqual(cur, { tags: ['src/Tags/**'] }, 'the input is not mutated');
  const again = UiScreens.add(r.screens, ['Web'], 'Web', { Orders: ['o/**'] });
  assert.equal(again.screens, r.screens);
  assert.match(UiScreens.add({ Web: 3 }, ['Web'], 'Web', { A: ['a'] }).error, /edit designc\.json by hand/);
});

test('candidates: detected screens not already named, in detection order', () => {
  const found = { Web: { screens: { Orders: ['src/pages/Orders/**'], Settings: ['src/views/Settings/**'] } }, codebase: { screens: { orders: ['x/**'], Cart: ['c/**'] } } };
  const names = c => c.map(x => `${x.repo}:${x.name}`);
  assert.deepStrictEqual(names(UiScreens.candidates({}, ['Web'], found)), ['Web:Orders', 'Web:Settings', 'codebase:Cart']);
  assert.deepStrictEqual(names(UiScreens.candidates({ Web: { Orders: ['a/**'] } }, ['Web'], found)), ['Web:Settings', 'codebase:Cart']);
  assert.deepStrictEqual(UiScreens.candidates(undefined, [], {}), []);
  assert.deepStrictEqual(UiScreens.candidates({}, ['Web'], { Web: { screens: { A: ['a/**'] } } })[0].patterns, ['a/**']);
});

test('check: says why a typed screen cannot be added', () => {
  const sc = { Web: { Orders: ['a/**'] } };
  assert.match(UiScreens.check(sc, ['Web'], ['Web'], 'Web', ' ', 'x/**'), /name/);
  assert.match(UiScreens.check(sc, ['Web'], ['Web'], 'Web', 'Cart', ''), /folder/);
  assert.match(UiScreens.check(sc, ['Web'], ['Web'], 'Nope', 'Cart', 'c/**'), /repo/);
  assert.match(UiScreens.check(sc, ['Web'], ['Web'], 'Web', 'orders', 'c/**'), /already/);
  assert.strictEqual(UiScreens.check(sc, ['Web'], ['Web'], 'Web', 'Cart', 'c/**'), null);
});
