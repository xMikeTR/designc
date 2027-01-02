// Play focus: when the layout is on (pure), and the button text. The layout itself is checked by e2e/play-focus.spec.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const PF = require('../renderer/playfocus.js');

test('focus applies only while playing, switched on, with the canvas showing', () => {
  assert.equal(PF.wanted(true, true, true), true);
  assert.equal(PF.wanted(false, true, true), false);
  assert.equal(PF.wanted(true, false, true), false);
  assert.equal(PF.wanted(true, true, false), false);
});
test('the button says which way it is', () => {
  assert.equal(PF.buttonText(true), 'Focus: on');
  assert.equal(PF.buttonText(false), 'Focus: off');
});
