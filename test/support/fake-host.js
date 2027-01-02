// The second adapter behind window.host (the first is preload.js, over Electron IPC). A test passes fakeHost(...) to a renderer module as `host`, so
// the module runs against a seam instead of Electron. Method names and kinds are captured by running preload.js against a stub electron, so the
// fake cannot drift: a new preload method is in the fake with no edit here.
//   const host = fakeHost({ read: rel => Promise.resolve('text') });   // overrides replace single methods; an unknown name throws
//   host.calls / host.callsTo('write')      -> [{ name, args }]   every call, overrides included, in order
//   host.emit('onChanged', ['designc.json']) -> calls every listener a module registered with host.onChanged(fn)
// Defaults by how preload.js implements the method: invoke resolves undefined, send (ipcRenderer.send) returns undefined, on stores the listener
// (one registration per call) and returns an unsubscribe that removes only that registration.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// preload.js runs in a vm context with a stub electron. exposeInMainWorld captures the object; each method is then called once with dummy
// arguments against a recording ipcRenderer, which says whether it uses invoke, send or on. Keys come from Object.keys, so quoting or layout
// in preload.js cannot hide one.
function capture() {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'preload.js'), 'utf8');
  let exposed = null, used;
  const rec = kind => () => { used = kind; };
  const ipcRenderer = { invoke: rec('invoke'), send: rec('send'), on: rec('on'), removeListener: () => {}, once: rec('on') };
  const electron = { contextBridge: { exposeInMainWorld: (name, obj) => { if (name === 'host') exposed = obj; } }, ipcRenderer };
  const sandbox = { require: id => { if (id === 'electron') return electron; throw new Error(`fake-host: preload.js requires "${id}"`); }, console };
  vm.runInNewContext(src, sandbox, { filename: 'preload.js' });
  if (!exposed) throw new Error("fake-host: preload.js did not call exposeInMainWorld('host', ...)");
  const kinds = {};
  for (const name of Object.keys(exposed)) {
    used = null;
    try { exposed[name]('a', 'b', 'c'); } catch { /* a method that needs real arguments: kind from what it reached */ }
    kinds[name] = used || 'invoke';
  }
  return { exposed, kinds };
}

let cached = null;
const captured = () => cached || (cached = capture());
const hostNames = () => Object.keys(captured().kinds);
const hostKinds = () => ({ ...captured().kinds });

function fakeHost(overrides = {}) {
  const kinds = captured().kinds, names = Object.keys(kinds);
  for (const k of Object.keys(overrides)) if (!names.includes(k)) throw new Error(`fake-host: no host method "${k}" in preload.js`);
  const calls = [], listeners = new Map();   // name -> array of registrations, one per subscribe call
  const host = {
    calls,
    callsTo: name => calls.filter(c => c.name === name),
    emit: (name, ...args) => { for (const reg of [...(listeners.get(name) || [])]) reg.fn(...args); },
    listeners: name => (listeners.get(name) || []).map(r => r.fn),
  };
  for (const name of names) {
    const kind = kinds[name];
    const impl = overrides[name] || (kind === 'on' ? fn => {
      const reg = { fn };
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(reg);
      return () => { const l = listeners.get(name), i = l.indexOf(reg); if (i >= 0) l.splice(i, 1); };
    } : kind === 'send' ? () => undefined : () => Promise.resolve());
    host[name] = (...args) => { calls.push({ name, args }); return impl(...args); };
  }
  return host;
}

module.exports = { fakeHost, hostNames, hostKinds };
