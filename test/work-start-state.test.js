const { test } = require('node:test');
const assert = require('node:assert/strict');
const Work = require('../renderer/work.js');

const c = text => ({ kind: 'finding', text });
test('ready: no clauses, no project-wide problems', () => {
  assert.deepEqual(Work.startState({ clauses: [], projectWide: [], warnings: [] }), { ready: true, own: [], wide: [], count: 0, deferred: 0 });
});
test('N things first counts the item clauses', () => {
  const st = Work.startState({ clauses: [c('a'), c('b')], projectWide: [], warnings: [] });
  assert.equal(st.ready, false); assert.equal(st.count, 2); assert.equal(st.own.length, 2);
});
test('a project-wide problem alone stops the start and is listed apart', () => {
  const st = Work.startState({ clauses: [], projectWide: [c('tokens')], warnings: [] });
  assert.equal(st.ready, false); assert.equal(st.count, 1); assert.equal(st.own.length, 0); assert.equal(st.wide[0].text, 'tokens');
});
test('deferred merge warnings are counted and never block', () => {
  const st = Work.startState({ clauses: [], projectWide: [], warnings: [{ text: 'x', deferred: 'merge' }, { text: 'y' }, { text: 'z', deferred: 'merge' }] });
  assert.equal(st.ready, true); assert.equal(st.deferred, 2);
});
