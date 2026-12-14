// Set up: "Smallest text allowed (px)" is designc.json ux.minTextSize.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Setup = require('../renderer/setup.js');
const Core = require('../renderer/core.js');

const ux = v => ({ ux: { minTextSize: v } });
test('validate: blank is the default; a positive number passes; the rest is refused', () => {
  for (const ok of ['', '  ', '12', '14.5', 10, '1', '100']) assert.deepEqual(Setup.validate(ux(ok)), [], String(ok));
  for (const bad of ['0', '-3', 'abc', '101', '1e9', 'Infinity']) assert.equal(Setup.validate(ux(bad))[0].field, 'ux.minTextSize', bad);
  assert.deepEqual(Setup.validate({}), []);
});
test('merge: writes a number, keeps other keys and other ux keys', () => {
  const cur = { model: 'm.dsl', ux: { other: true }, tags: ['x'] };
  assert.deepEqual(Setup.merge(cur, ux('14')), { model: 'm.dsl', ux: { other: true, minTextSize: 14 }, tags: ['x'] });
});
test('merge: blank removes the key and an emptied ux; the default 12 is not written when unset', () => {
  assert.deepEqual(Setup.merge({ model: 'm.dsl' }, ux('')), { model: 'm.dsl' });
  assert.deepEqual(Setup.merge({ model: 'm.dsl', ux: { minTextSize: 14 } }, ux('')), { model: 'm.dsl' });
  assert.deepEqual(Setup.merge({ ux: { minTextSize: 14, other: 1 } }, ux('')), { ux: { other: 1 } });
});
test('merge: a null or missing ux draft, or a ux that is not an object, leaves the file alone', () => {
  const cur = { ux: { minTextSize: 14 } };
  assert.deepEqual(Setup.merge(cur, { ux: null }), cur);
  assert.deepEqual(Setup.merge(cur, {}), cur);
  assert.deepEqual(Setup.merge({ ux: 'x' }, ux('14')), { ux: 'x' });
});
test('the gate message points to Set up, not to hand editing', () => {
  const g = Core.tokenClauses(JSON.stringify({ font: { size: { body: { $value: '8px' } } } }), 12);
  assert.match(g[0].text, /Smallest text allowed in Set up/);
  assert.doesNotMatch(g[0].text, /designc\.json/);
});
