'use strict';
// Pause and Cancel for a run, and the question on quit (docs/pipeline-contract.md "Stopping a run").
// 1. `run:control` runs the stop or pause command from designc.json dispatch in the background, with a timeout, and answers with the
//    command's own sentence or its error. It never touches the Terminal: the build occupies that shell, so nothing can be typed there.
// 2. The quit guard holds a quit (or the close of the last window) while the renderer decides whether a build started from designc's own
//    Terminal is still running, and asks about it. It never holds an OS shutdown, a crashed or missing page, or a page that does not answer.
const path = require('path');
const { execFile } = require('child_process');
const RC = require('./renderer/runcontrol.js');
const Dispatch = require('./renderer/dispatch.js');

const TIMEOUT_MS = 30000;
const ANSWER_MS = 2000;   // how long the page has to say it is showing the question, before the quit goes ahead
const ID = /^[A-Za-z0-9._-]+$/;
const first = s => String(s || '').split(/\r?\n/).map(x => x.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim()).find(Boolean) || '';
const clip = (s, n = 400) => (s.length > n ? `${s.slice(0, n)}...` : s);

// The shell a configured line runs in, the way the Terminal starts its own: a login shell on POSIX (so PATH holds what the person's
// own terminal has), PowerShell on Windows. The line is one command, quoted by Dispatch.command.
function shellFor(platform, env) {
  if (platform === 'win32') return { exe: 'powershell.exe', args: l => ['-NoLogo', '-NoProfile', '-Command', l] };
  const sh = env.SHELL || '/bin/sh', name = path.basename(sh);
  return { exe: sh, args: l => (/^(bash|zsh|fish|ksh)$/.test(name) ? ['-l', '-c', l] : ['-c', l]) };
}

// Runs one line; resolves {ok, message}. The message is the first line the command printed (its sentence on success, its error otherwise).
function runLine(line, { cwd, env, platform = process.platform, timeout = TIMEOUT_MS }) {
  const sh = shellFor(platform, env);
  return new Promise(resolve => {
    execFile(sh.exe, sh.args(line), { cwd, env, timeout, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (!err) return resolve({ ok: true, message: clip(first(stdout) || first(stderr)) });
      if (err.code === 'ENOENT') return resolve({ ok: false, message: `${sh.exe} was not found, so the command could not run.` });
      if (err.killed) return resolve({ ok: false, message: `The command did not finish in ${timeout / 1000} seconds. It was stopped, and nothing is confirmed: check the run before trying again.` });
      resolve({ ok: false, message: clip(first(stderr) || first(stdout) || `The command failed (exit ${err.code}).`) });
    });
  });
}

function install({ app, handle, getWin, getRoot, readSettings, ensureTrusted, envFor, enabled = () => true, powerMonitor }) {
  handle('run:control', async req => {
    const root = getRoot();
    if (!root) return { error: 'Open a folder first.' };
    if (!req || typeof req !== 'object' || !['pause', 'cancel'].includes(req.action) || typeof req.run !== 'string' || !ID.test(req.run) || typeof req.handover !== 'string' || !ID.test(req.handover)) return { error: 'The request is not one designc can run.' };
    const settings = readSettings(), section = settings.dispatch;
    const uses = RC.targetsFor(section, req.action).find(t => t.key === req.target || !req.target);
    let legacy = null;
    if (uses && /\{legacy\}/.test(uses.template)) {
      const r = Dispatch.references(settings.references), l = Dispatch.legacy(r && r.refs);
      if ((r && r.error) || (l && l.error)) return { error: (r && r.error) || l.error };
      legacy = l ? (path.isAbsolute(l.path) ? l.path : path.join(root, l.path)) : null;
    }
    const built = RC.lineFor(section, {
      action: req.action, target: req.target || undefined, run: req.run, handover: path.join(root, 'handovers', req.handover),
      repo: typeof req.repo === 'string' ? req.repo : null, registry: root, base: (settings.work || {}).mainBranch || 'main', legacy,
    }, process.platform);
    if (built.error) return { error: built.error };
    const trusted = await ensureTrusted({ button: 'Trust folder and run', title: `${RC.WORD[req.action]}: run this command?`,
      message: 'designc is about to run a command from this folder in the background. It does not use the Terminal.',
      detail: `Only trust ${root} if you trust whoever can edit its designc.json.\n\nCommand:\n${built.line}` });
    if (!trusted) return { trusted: false };
    if (!Dispatch.same(readSettings().dispatch, section)) return { error: 'designc.json changed while this was being checked, so nothing was run. Press the button again.' };
    const r = await runLine(built.line, { cwd: root, env: await envFor(), platform: process.platform });
    return { trusted: true, ...r };
  });

  // ---- the quit guard ----
  let released = false, asking = null, shuttingDown = false;
  const live = () => { const w = getWin(); return w && !w.isDestroyed() && !w.webContents.isDestroyed() && !w.webContents.isCrashed() ? w : null; };
  const finish = how => { clearTimeout(asking && asking.timer); asking = null; released = true; if (how === 'close' && live()) live().close(); else app.quit(); };
  // Asks the page. It answers 'go' (nothing to warn about) or 'shown' (the question is up); anything else, or no answer, lets the quit go.
  function ask(how) {
    const w = live();
    if (!w || released || shuttingDown || !enabled()) return false;
    // A repeat quit while the question is up asks the page again: if it lost the card (a reload) and says nothing, the quit goes ahead.
    if (asking) {
      if (asking.shown) { asking.shown = false; clearTimeout(asking.timer); asking.timer = setTimeout(() => { if (asking && !asking.shown) finish(asking.how); }, ANSWER_MS); w.webContents.send('quit:ask', how); }
      return true;
    }
    asking = { how, timer: setTimeout(() => { if (asking && !asking.shown) finish(asking.how); }, ANSWER_MS) };
    w.webContents.send('quit:ask', how);
    return true;
  }
  handle('quit:answer', c => {
    if (!asking) return false;
    if (c === 'shown') { asking.shown = true; clearTimeout(asking.timer); return true; }
    if (c === 'stay') { clearTimeout(asking.timer); asking = null; return true; }
    if (c === 'go' || c === 'quit') { finish(asking.how); return true; }
    return false;
  });
  if (powerMonitor) app.whenReady().then(() => { try { powerMonitor.on('shutdown', () => { shuttingDown = true; }); } catch { /* not supported here */ } }).catch(e => console.error('run-control: whenReady failed', e));
  return {
    // Called first in before-quit: true means the quit is held (the event is cancelled) while the page decides.
    hold(e) { if (!ask('quit')) return false; e.preventDefault(); return true; },
    // Called for the window: closing the last window quits on Windows and Linux; on macOS the app, and its Terminal, stay.
    attach(win) {
      win.on('session-end', () => { shuttingDown = true; });
      win.on('close', e => { if (process.platform !== 'darwin' && ask('close')) e.preventDefault(); });
      win.on('closed', () => { if (process.platform === 'darwin') released = false; });
    },
  };
}

module.exports = { install, runLine, shellFor, first };
