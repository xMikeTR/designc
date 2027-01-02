// The fake host (test/support/fake-host.js) covers exactly what preload.js exposes, records calls, and delivers events.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fakeHost, hostNames, hostKinds } = require('./support/fake-host.js');

// An independent capture: preload.js in its own vm with a counting stub, not the fake's helper.
function independentCapture() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  let obj = null;
  const noop = () => {};
  const electron = { contextBridge: { exposeInMainWorld: (n, o) => { if (n === 'host') obj = o; } }, ipcRenderer: { invoke: noop, send: noop, on: noop, removeListener: noop } };
  vm.runInNewContext(src, { require: () => electron });
  return { obj, sends: (src.match(/ipcRenderer\.send\(/g) || []).length, ons: (src.match(/^const on = /gm) || []).length };
}

test('the fake has exactly the methods preload.js exposes, with the right kinds', () => {
  const { obj, sends } = independentCapture();
  const names = hostNames();
  assert.ok(names.length > 100, `only ${names.length} names`);
  assert.deepEqual([...names].sort(), Object.keys(obj).sort());
  const host = fakeHost();
  for (const n of names) assert.equal(typeof host[n], 'function', n);
  const kinds = hostKinds();
  assert.equal(Object.values(kinds).filter(k => k === 'send').length, sends);
  assert.equal(kinds.lspSend, 'send');
  assert.equal(kinds.onChanged, 'on');
  assert.equal(kinds.read, 'invoke');
  for (const n of names) if (/^on[A-Z]/.test(n)) assert.equal(kinds[n], 'on', n);
});

test('send-style methods return undefined, invoke-style resolve undefined', async () => {
  const host = fakeHost();
  assert.equal(host.lspSend({}), undefined);
  const p = host.read('a');
  assert.ok(p instanceof Promise);
  assert.equal(await p, undefined);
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

test('each subscription is its own registration: the same fn twice fires twice and unsubscribes are independent', () => {
  const host = fakeHost();
  let n = 0;
  const fn = () => { n++; };
  const off1 = host.onChanged(fn), off2 = host.onChanged(fn);
  host.emit('onChanged', 1);
  assert.equal(n, 2);
  off1();
  host.emit('onChanged', 1);
  assert.equal(n, 3);
  off1();   // a second call removes nothing more
  host.emit('onChanged', 1);
  assert.equal(n, 4);
  off2();
  host.emit('onChanged', 1);
  assert.equal(n, 4);
  assert.equal(host.listeners('onChanged').length, 0);
});
