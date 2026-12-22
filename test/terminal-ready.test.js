const { test } = require('node:test');
const assert = require('node:assert/strict');
const { termTrackInput, termReadiness } = require('../renderer/terminalview.js');
const { Terminals, shellNames } = require('../terminal.js');

const typed = (...chunks) => { const tm = { pending: 0, used: false }; for (const c of chunks) termTrackInput(tm, c); return tm; };

test('termTrackInput: characters make unsent text; Enter, Ctrl+C and Ctrl+U clear it', () => {
  assert.equal(typed().pending, 0);
  assert.equal(typed('ls').pending, 2);
  assert.equal(typed('ls', '\r').pending, 0);
  assert.equal(typed('ls', '\r').used, true);
  assert.equal(typed('ls', '\x03').pending, 0);
  assert.equal(typed('ls', '\x15').pending, 0);
  assert.equal(typed('ls', '\x7f', '\x7f').pending, 0, 'Backspace to empty');
  assert.equal(typed('\x7f').pending, 0, 'Backspace on an empty line stays at zero');
  assert.equal(typed('echo hi\r').pending, 0, 'a paste that ends with Enter');
  assert.equal(typed('echo a\recho b').pending, 6, 'text after an Enter in one chunk');
});

test('termTrackInput: history and completion fill the line with text we cannot see, so they count as text; other arrows do not', () => {
  assert.ok(typed('\x1b[A').pending > 0);
  assert.ok(typed('\x1b[B').pending > 0);
  assert.ok(typed('\t').pending > 0);
  assert.ok(typed('\x12').pending > 0);
  assert.equal(typed('\x1b[D').pending, 0, 'Left arrow on an empty line');
  assert.equal(typed('\x1b[A', '\r').pending, 0);
  assert.equal(typed('\x1b[1;5C').pending, 0, 'Ctrl+Right is not text');
});

test('termReadiness: no shell yet, or one that is gone, is ready (a new one starts)', () => {
  assert.deepEqual(termReadiness(null, { id: null, pending: 0 }, 'linux'), { ok: true, fresh: true });
  assert.deepEqual(termReadiness({ alive: false }, { id: 3, pending: 0 }, 'linux'), { ok: true, fresh: true });
});

test('termReadiness: a program running in the shell is refused with its name', () => {
  const r = termReadiness({ alive: true, busy: true, foreground: '/usr/bin/vim' }, { id: 3, pending: 0, used: true }, 'linux');
  assert.match(r.error, /busy running vim/);
  assert.equal(r.ok, undefined);
});

test('termReadiness: an idle shell with half-typed text is refused; an idle clean one is ready', () => {
  assert.match(termReadiness({ alive: true, busy: false }, { id: 3, pending: 4, used: true }, 'linux').error, /not been run/);
  assert.deepEqual(termReadiness({ alive: true, busy: false }, { id: 3, pending: 0, used: true }, 'linux'), { ok: true });
});

test('termReadiness: where busy is unknown (Windows), a used shell is replaced and the note says so; an untouched one is used as it is', () => {
  const unknown = { alive: true, busy: null, foreground: null };
  const r = termReadiness(unknown, { id: 3, pending: 0, used: true }, 'win32');
  assert.equal(r.restart, true);
  assert.match(r.note, /Windows cannot tell/);
  assert.match(r.note, /closes this shell/);
  assert.equal(termReadiness(unknown, { id: 3, pending: 2, used: false }, 'win32').restart, true);
  assert.deepEqual(termReadiness(unknown, { id: 3, pending: 0, used: false }, 'win32'), { ok: true });
});

function fakePty(processName) {
  return { spawn(file, args, opts) { return { get process() { return processName.v; }, write() {}, resize() {}, kill() {}, onData() {}, onExit() {} }; } };
}

test('Terminals.status: the shell itself in the foreground is idle, anything else is busy and named', () => {
  const name = { v: '/bin/bash' };
  const t = new Terminals(fakePty(name), { platform: 'linux' });
  const id = t.open({ cwd: '/', env: { SHELL: '/bin/bash' }, cols: 80, rows: 24, onData() {}, onExit() {} });
  assert.deepEqual(t.status(id), { alive: true, busy: false, foreground: '/bin/bash' });
  name.v = 'bash'; assert.equal(t.status(id).busy, false);
  name.v = '-bash'; assert.equal(t.status(id).busy, false);
  name.v = 'sleep'; assert.deepEqual(t.status(id), { alive: true, busy: true, foreground: 'sleep' });
  name.v = 'claude'; assert.equal(t.status(id).busy, true);
  name.v = ''; assert.deepEqual(t.status(id), { alive: true, busy: null, foreground: null }, 'the pty could not say: unknown, never guessed idle');
  assert.deepEqual(t.status(99), { alive: false });
});

test('Terminals.status: on Windows the pty only names the shell, so busy is unknown', () => {
  const t = new Terminals(fakePty({ v: 'powershell.exe' }), { platform: 'win32' });
  const id = t.open({ cwd: 'C:\\', env: {}, cols: 80, rows: 24, onData() {}, onExit() {} });
  assert.deepEqual(t.status(id), { alive: true, busy: null, foreground: null });
});

test('shellNames: the file name without .exe, and the real file behind a link', () => {
  assert.ok(shellNames('/bin/bash').has('bash'));
  assert.ok(shellNames('powershell.exe').has('powershell'));
});
