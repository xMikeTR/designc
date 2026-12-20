'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isOwnSender, ownIndexUrl } = require('../ipc-guard');

const idx = ownIndexUrl('/opt/designc/renderer/index.html');
const top = url => ({ url, parent: null });

test('own top-level page is accepted, with or without a hash or query', () => {
  assert.ok(isOwnSender(top(idx), idx));
  assert.ok(isOwnSender(top(idx + '#x'), idx));
  assert.ok(isOwnSender(top(idx + '?a=1'), idx));
});
test('sub-frames are rejected even at our own URL', () => {
  assert.equal(isOwnSender({ url: idx, parent: {} }, idx), false);
});
test('other pages, schemes and a gone frame are rejected', () => {
  assert.equal(isOwnSender(top('mockup://x/index.html'), idx), false);
  assert.equal(isOwnSender(top('https://evil.example/'), idx), false);
  assert.equal(isOwnSender(top('file:///tmp/other.html'), idx), false);
  assert.equal(isOwnSender(top('file:///opt/designc/renderer/index.html.evil/../x'), idx), false);
  assert.equal(isOwnSender(top('not a url'), idx), false);
  assert.equal(isOwnSender(null, idx), false);
  assert.equal(isOwnSender({}, idx), false);
});

test('one file in different spellings is accepted: percent-encoding, and on Windows the drive letter case', () => {
  const own = 'file:///C:/Program%20Files/designc/resources/app.asar/renderer/index.html';
  assert.equal(isOwnSender({ url: 'file:///c:/Program Files/designc/resources/app.asar/renderer/index.html', parent: null }, own, true), true);
  assert.equal(isOwnSender({ url: 'file:///c:/Program%20Files/designc/resources/app.asar/renderer/index.html', parent: null }, own, false), false);
  assert.equal(isOwnSender({ url: 'file:///C:/Program%20Files/designc/resources/app.asar/renderer/other.html', parent: null }, own, true), false);
  assert.equal(isOwnSender({ url: 'file://server/share/designc/renderer/index.html', parent: null }, 'file://server/share/designc/renderer/index.html', true), true);
  assert.equal(isOwnSender({ url: 'file://evil/share/designc/renderer/index.html', parent: null }, 'file://server/share/designc/renderer/index.html', true), false);
});
