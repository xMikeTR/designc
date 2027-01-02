// The fake host (test/support/fake-host.js) covers exactly what preload.js exposes, records calls, and delivers events.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeHost, hostNames } = require('./support/fake-host.js');

test('the fake has exactly the methods preload.js exposes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  const block = src.slice(src.indexOf("exposeInMainWorld('host', {"));
  const lines = block.split('\n').filter(l => /^ {2}[A-Za-z_]\w*:/.test(l)).length;
  const names = hostNames();
  assert.ok(names.length > 100, `only ${names.length} names`);
  assert.equal(new Set(names).size, names.length, 'duplicate names');
  assert.equal(names.length, lines);
  const host = fakeHost();
  for (const n of names) assert.equal(typeof host[n], 'function', n);
});

test('calls are recorded with their arguments, and invoke-style defaults resolve undefined', async () => {
  const host = fakeHost();
  assert.equal(await host.write('a.txt', 'hi'), undefined);
  await host.read('a.txt');
  assert.deepEqual(host.calls, [{ name: 'write', args: ['a.txt', 'hi'] }, { name: 'read', args: ['a.txt'] }]);
  assert.deepEqual(host.callsTo('read'), [{ name: 'read', args: ['a.txt'] }]);
});

test('an override replaces one method and its calls are still recorded', async () => {
  const host = fakeHost({ read: rel => Promise.resolve(`text of ${rel}`) });
  assert.equal(await host.read('x'), 'text of x');
  assert.equal(host.callsTo('read').length, 1);
  assert.equal(await host.exists('x'), undefined);
});

test('an unknown override name throws', () => {
  assert.throws(() => fakeHost({ reed: () => {} }), /no host method "reed"/);
});

test('on... methods store the listener, emit fires it, and unsubscribe stops it', () => {
  const host = fakeHost();
  const seen = [];
  const off = host.onChanged(p => seen.push(p));
  assert.equal(typeof off, 'function');
  host.emit('onChanged', ['designc.json']);
  assert.deepEqual(seen, [['designc.json']]);
  off();
  host.emit('onChanged', ['again']);
  assert.equal(seen.length, 1);
  host.emit('onLsp', 'nobody listening');
});
