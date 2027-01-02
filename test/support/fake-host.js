// The second adapter behind window.host (the first is preload.js, over Electron IPC). A test passes fakeHost(...) to a renderer module as `host`, so
// the module runs against a seam instead of Electron. Method names are read from preload.js (the keys of exposeInMainWorld('host', {...})), so the
// fake cannot drift: a new preload method is in the fake with no edit here.
//   const host = fakeHost({ read: rel => Promise.resolve('text') });   // overrides replace single methods; an unknown name throws
//   host.calls / host.callsTo('write')      -> [{ name, args }]   every call, overrides included, in order
//   host.emit('onChanged', ['designc.json']) -> calls every listener a module registered with host.onChanged(fn)
// A default invoke-style method returns Promise.resolve(undefined). A default on... method stores the listener and returns an unsubscribe function.
const fs = require('fs');
const path = require('path');

function hostNames() {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'preload.js'), 'utf8');
  const start = src.indexOf("exposeInMainWorld('host', {");
  if (start < 0) throw new Error("fake-host: no exposeInMainWorld('host', {...}) in preload.js");
  const rest = src.slice(start + "exposeInMainWorld('host', {".length);
  const end = rest.search(/^\}\);/m); // the object closes at column 0; keys after it belong to something else
  const body = end < 0 ? rest : rest.slice(0, end);
  const names = [];
  // A method starts a line at two-space indent: `name: ...`. Deeper lines (multi-line bodies) are indented further.
  for (const m of body.matchAll(/^ {2}([A-Za-z_]\w*):/gm)) names.push(m[1]);
  return names;
}

function fakeHost(overrides = {}) {
  const names = hostNames();
  for (const k of Object.keys(overrides)) if (!names.includes(k)) throw new Error(`fake-host: no host method "${k}" in preload.js`);
  const calls = [], listeners = new Map();
  const host = {
    calls,
    callsTo: name => calls.filter(c => c.name === name),
    emit: (name, ...args) => { for (const fn of [...(listeners.get(name) || [])]) fn(...args); },
    listeners: name => [...(listeners.get(name) || [])],
  };
  for (const name of names) {
    const impl = overrides[name] || (/^on[A-Z]/.test(name) ? fn => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    } : () => Promise.resolve());
    host[name] = (...args) => { calls.push({ name, args }); return impl(...args); };
  }
  return host;
}

module.exports = { fakeHost, hostNames };
