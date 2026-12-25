// A screen's preview pictures, listed by state name, with a plain hint when two states drew the same picture (by content hash; never a finding).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Ui = require('../renderer/ui.js');
const FS = require('../renderer/factorystate.js');

const A = 'a'.repeat(64), B = 'b'.repeat(64);

test('previewStates names each picture by its state, in file order, and ignores placements, trees and non-pictures', () => {
  const r = Ui.previewStates({ 'ready-chromium-linux.png': A, 'empty-chromium-linux.png': B, 'ready.aria.yml': A, 'placements/ready__h-chromium-linux.png': A });
  assert.deepEqual(r.map(x => [x.rel, x.state, x.label, x.same]), [['empty-chromium-linux.png', 'empty', 'empty', []], ['ready-chromium-linux.png', 'ready', 'ready', []]]);
});

test('two states with the same content hash say so, each naming the other; different pictures say nothing', () => {
  const r = Ui.previewStates({ 'editing-chromium-linux.png': A, 'invalid-chromium-linux.png': A, 'saved-chromium-linux.png': B });
  const by = Object.fromEntries(r.map(x => [x.state, x.same]));
  assert.deepEqual(by, { editing: ['invalid'], invalid: ['editing'], saved: [] });
  assert.equal(Ui.sameText(r[0]), 'Looks the same as invalid');
  assert.equal(Ui.sameText(r[2]), '');
});

test('three identical states list the other two; one state in two browsers is not "the same as" itself', () => {
  const r = Ui.previewStates({ 'a-chromium-linux.png': A, 'b-chromium-linux.png': A, 'c-chromium-linux.png': A, 'x-chromium-linux.png': B, 'x-firefox-linux.png': B });
  assert.equal(Ui.sameText(r.find(x => x.state === 'a')), 'Looks the same as b and c');
  assert.deepEqual(r.filter(x => x.state === 'x').map(x => x.same), [[], []]);
  assert.deepEqual(r.filter(x => x.state === 'x').map(x => x.label), ['x-chromium-linux', 'x-firefox-linux'], 'a repeated state name is told apart by its file');
});

test('FactoryState: a parked or failed run says whether the handover was sent again after it', () => {
  const H = 'h-1', t = n => 1000 + n;
  const ev = [{ kind: 'run_started', handover: H, run: 'r', _ts: t(1) }, { kind: 'run_ended', handover: H, run: 'r', status: 'parked', reason: 'waiting on a decision D-0007', _ts: t(2) }];
  const d = (events, lastSentTs) => FS.derive({ handover: H, sent: true, events, lastSentTs });
  assert.equal(d(ev, t(3)).resent, true); assert.equal(d(ev, t(3)).state, 'parked');
  assert.equal(d(ev, t(1)).resent, false); assert.equal(d(ev).resent, false);
  const failed = [ev[0], { ...ev[1], status: 'failed' }];
  assert.equal(d(failed, t(3)).state, 'failed'); assert.equal(d(failed, t(3)).resent, true); assert.equal(d(failed, t(1)).resent, false);
});

const head = 'These states have identical pictures: ';
const tail = '. Check that is what you want: a person could not tell them apart.';


test('sameWarning: none alike gives nothing', () => {
  assert.equal(Ui.sameWarning({ 'a-desktop-chromium.png': 'h1', 'b-desktop-chromium.png': 'h2' }), '');
  assert.equal(Ui.sameWarning(undefined), '');
});
test('sameWarning: one pair', () => {
  assert.equal(Ui.sameWarning({ 'editing-desktop-chromium.png': 'h', 'invalid-desktop-chromium.png': 'h', 'ready-desktop-chromium.png': 'x' }), `${head}editing and invalid${tail}`);
});
test('sameWarning: two groups', () => {
  const f = { 'editing-d-c.png': 'h', 'invalid-d-c.png': 'h', 'loading-d-c.png': 'k', 'saving-d-c.png': 'k' };
  assert.equal(Ui.sameWarning(f), `${head}editing and invalid; loading and saving${tail}`);
});
test('sameWarning: three alike', () => {
  assert.equal(Ui.sameWarning({ 'a-d-c.png': 'h', 'b-d-c.png': 'h', 'c-d-c.png': 'h' }), `${head}a, b and c${tail}`);
});
test('sameWarning: the same state in two browsers is not a warning', () => {
  assert.equal(Ui.sameWarning({ 'ready-d-chromium.png': 'h', 'ready-d-firefox.png': 'h' }), '');
});
