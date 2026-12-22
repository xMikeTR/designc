// Integrated terminal, main process. Human only: no agent tool, ACP request or MCP call reaches it.
// node-pty is passed in so tests can use a fake; main.js passes the real one.

function shellFor(platform, env) {
  if (platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'] };
  return { file: env.SHELL || '/bin/bash', args: ['-l'] };
}

const path = require('path');
const fs = require('fs');

// The names the idle shell shows as its foreground process: the shell's file name, and its real file when that is a link (sh -> dash).
function shellNames(file) {
  const base = f => path.basename(String(f)).replace(/\.exe$/i, '').toLowerCase();
  const names = new Set([base(file)]);
  try { names.add(base(fs.realpathSync(file))); } catch { /* a bare name found on PATH */ }
  return names;
}

const size = (n, dflt) => (Number.isInteger(n) && n >= 2 && n <= 1000 ? n : dflt);

class Terminals {
  constructor(pty, { platform = process.platform } = {}) { this.pty = pty; this.platform = platform; this.live = new Map(); this.seq = 0; this.names = new Set(); }

  // The shell starts in cwd with env as given (the user's own environment, by their choice) and TERM set for xterm.js.
  open({ cwd, env, cols, rows, onData, onExit }) {
    const { file, args } = shellFor(this.platform, env);
    const p = this.pty.spawn(file, args, { name: 'xterm-256color', cwd, env: { ...env, TERM: 'xterm-256color' }, cols: size(cols, 80), rows: size(rows, 24) });
    for (const n of shellNames(file)) this.names.add(n);
    const id = ++this.seq;
    this.live.set(id, p);
    p.onData(s => onData(s));
    p.onExit(e => { this.live.delete(id); onExit(e && e.exitCode); });
    return id;
  }

  // Whether the shell is free to take a command. The foreground process of the pty tells on Linux and macOS: the shell itself means
  // idle, anything else is running (`busy` true, with its name). On Windows the pty only ever names the shell, so `busy` is null:
  // unknown, never guessed. Half-typed text on the command line is not visible here at all (the renderer keeps track of its own typing).
  status(id) {
    const p = this.live.get(id); if (!p) return { alive: false };
    if (this.platform === 'win32') return { alive: true, busy: null, foreground: null };
    let fg = null;
    try { fg = String(p.process || ''); } catch { /* the pty could not say */ }
    if (!fg) return { alive: true, busy: null, foreground: null };
    const shell = this.names.has(path.basename(fg).replace(/^-/, '').replace(/\.exe$/i, '').toLowerCase());
    return { alive: true, busy: !shell, foreground: fg };
  }

  input(id, s) { const p = this.live.get(id); if (!p || typeof s !== 'string') return false; p.write(s); return true; }

  resize(id, cols, rows) {
    const p = this.live.get(id); if (!p) return false;
    const c = size(cols, 0), r = size(rows, 0);
    if (c && r) p.resize(c, r);
    return true;
  }

  close(id) { const p = this.live.get(id); if (!p) return false; this.live.delete(id); try { p.kill(); } catch { /* already gone */ } return true; }
  closeAll() { for (const id of [...this.live.keys()]) this.close(id); }
  count() { return this.live.size; }
}

module.exports = { shellFor, shellNames, Terminals };
