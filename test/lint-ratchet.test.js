// `npm test` enforces the lint ratchet: no file may gain eslint findings beyond lint-baseline.json (see scripts/lint-ratchet.js).
const test = require('node:test');
const assert = require('node:assert');
const R = require('../scripts/lint-ratchet.js');

test('rises: a higher count or a new file is a rise; a lower or equal count is not', () => {
  const base = { 'a.js': { 'no-undef': 2, 'no-empty': 1 } };
  assert.deepStrictEqual(R.rises(base, { 'a.js': { 'no-undef': 2 } }), []);
  assert.deepStrictEqual(R.rises(base, { 'a.js': { 'no-undef': 3 } }), [{ file: 'a.js', rule: 'no-undef', was: 2, now: 3 }]);
  assert.strictEqual(R.rises(base, { 'b.js': { 'no-empty': 1 } }).length, 1);
  assert.strictEqual(R.rises(base, { 'a.js': { 'no-unused-vars': 1 } }).length, 1);
});

test('lowered: counts only go down and new entries are not added', () => {
  const base = { 'a.js': { x: 3 } };
  assert.deepStrictEqual(R.lowered(base, { 'a.js': { x: 1 }, 'b.js': { x: 1 } }), { 'a.js': { x: 1 } });
  assert.deepStrictEqual(R.lowered(base, { 'a.js': { x: 5 } }), { 'a.js': { x: 3 } });
});

test('the tree does not add eslint findings beyond lint-baseline.json', { skip: !R.eslintAvailable() && 'eslint is not installed', timeout: 120000 }, async () => {
  const up = R.rises(R.readBaseline(), await R.currentCounts());
  assert.deepStrictEqual(up, [], `new lint findings (run npm run lint): ${JSON.stringify(up.slice(0, 10))}`);
});
