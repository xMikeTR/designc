'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isOwnSender, ownIndexUrl } = require('../ipc-guard');

const idx = ownIndexUrl('/opt/designc/renderer/index.html');
const top = url => ({ url, parent: null });

test('own top-level page is accepted, with or without a hash or query', () => {
  for (const suffix of ['', '#x', '?a=1']) {
    assert.ok(isOwnSender(top(idx + suffix), idx),
      `ipc-guard.js isOwnSender must accept own top-level page with suffix '${suffix}' (url ${idx + suffix})`);
  }
});
test('sub-frames are rejected even at our own URL', () => {
  assert.equal(isOwnSender({ url: idx, parent: {} }, idx), false,
    'ipc-guard.js isOwnSender must reject a sub-frame (parent set) even at our own URL');
});
test('other pages, schemes and a gone frame are rejected', () => {
  const senders = [
    ['mockup scheme', top('mockup://x/index.html')],
    ['https origin', top('https://evil.example/')],
    ['other local file', top('file:///tmp/other.html')],
    ['path-suffix trick', top('file:///opt/designc/renderer/index.html.evil/../x')],
    ['unparseable url', top('not a url')],
    ['null sender (gone frame)', null],
    ['sender without url', {}],
  ];
  for (const [label, sender] of senders) {
    assert.equal(isOwnSender(sender, idx), false,
      `ipc-guard.js isOwnSender must reject ${label}: ${JSON.stringify(sender)}`);
  }
});

test('one file in different spellings is accepted: percent-encoding, and on Windows the drive letter case', () => {
  const own = 'file:///C:/Program%20Files/designc/resources/app.asar/renderer/index.html';
  assert.equal(isOwnSender({ url: 'file:///c:/Program Files/designc/resources/app.asar/renderer/index.html', parent: null }, own, true), true,
    'ipc-guard.js isOwnSender(win32) must accept unencoded spaces and a lower-case drive letter');
  assert.equal(isOwnSender({ url: 'file:///c:/Program%20Files/designc/resources/app.asar/renderer/index.html', parent: null }, own, false), false,
    'ipc-guard.js isOwnSender(non-win32) must stay case-sensitive on the drive letter');
  assert.equal(isOwnSender({ url: 'file:///C:/Program%20Files/designc/resources/app.asar/renderer/other.html', parent: null }, own, true), false,
    'ipc-guard.js isOwnSender(win32) must reject a different file in the same directory');
  assert.equal(isOwnSender({ url: 'file://server/share/designc/renderer/index.html', parent: null }, 'file://server/share/designc/renderer/index.html', true), true,
    'ipc-guard.js isOwnSender(win32) must accept the same UNC host and path');
  assert.equal(isOwnSender({ url: 'file://evil/share/designc/renderer/index.html', parent: null }, 'file://server/share/designc/renderer/index.html', true), false,
    'ipc-guard.js isOwnSender(win32) must reject a different UNC host');
});
