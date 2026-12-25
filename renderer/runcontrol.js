/* designc desktop: Pause, Cancel and Resume for a run (docs/pipeline-contract.md "Stopping a run"). Pure, no I/O.
   Dual-load like renderer/dispatch.js: a classic script in the renderer, require() from Node (main.js, tests).
   What it decides: which repo a run builds in, the stop or pause line for a dispatch target, whether a run can be resumed,
   the pending "Pausing" and "Cancelling" state of a run, which runs belong to designc's own terminal, and what quitting asks. */
const RunControl = (() => {
  const D = typeof Dispatch !== 'undefined' ? Dispatch : require('./dispatch.js');
  const X = typeof Explain !== 'undefined' ? Explain : require('./explain.js');
  const ABS = /^([\\/]|[A-Za-z]:[\\/])/;
  const KEYS = { pause: 'pause', cancel: 'stop' };   // the dispatch field each action runs
  const WORD = { pause: 'Pause', cancel: 'Cancel' };
  // After this long with no run_ended row, a pending Pause or Cancel says so and lets the person try again. A pause waits for the
  // current task (minutes), a cancel stops now.
  const STUCK_MS = { pause: 15 * 60 * 1000, cancel: 2 * 60 * 1000 };
  // A run that began this much before the Terminal line was sent still counts as that line's run (the two clocks are one machine's).
  const SLACK_MS = 5000;

  // ---- the run's repo -------------------------------------------------------------------------------------------------------
  // `factory-s2 stop` reads the run's ledger in the code repo, so --repo must be the repo the run really built in. The Factory records
  // the run's command (run_started resume.args); a work item may name its own repo, so {repo} is never taken from designc.json.
  // Only an absolute path is certain: a relative one depends on where the command ran. Returns {repo} or {error}.
  function repoOf(events, run) {
    const start = [...(events || [])].reverse().find(e => e && e.kind === 'run_started' && e.run === run);
    const args = start && start.resume && Array.isArray(start.resume.args) ? start.resume.args.filter(a => typeof a === 'string') : null;
    if (!args || !args.length) return { error: `designc cannot tell which repo run ${run} builds in: the run did not record its command. Cancel or pause it in the terminal it runs in, or with factory-s2 stop ${run} --repo <the repo>.` };
    let found = null;
    args.forEach((a, i) => { if (a === '--repo') found = args[i + 1]; else if (a.startsWith('--repo=')) found = a.slice(7); });
    if (found === null) return { error: `designc cannot tell which repo run ${run} builds in: its command names none. Use factory-s2 stop ${run} --repo <the repo>.` };
    if (!ABS.test(found)) return { error: `designc cannot tell which repo run ${run} builds in: it was started with --repo ${found}, a relative path. Use factory-s2 stop ${run} --repo <the full path>.` };
    return { repo: found };
  }

  // The repo a Resume fills {repo} with: the one the run recorded when it is absolute, else `fallback` (the configured codebase), as before.
  const resumeRepo = (events, run, fallback) => repoOf(events, run).repo || fallback;

  // ---- the line ---------------------------------------------------------------------------------------------------------------
  // The targets of a dispatch section that have the command for an action ('pause' or 'cancel'): [{key, label, template}].
  function targetsFor(section, action) {
    const s = D.settings(section);
    if (!s || s.error || !KEYS[action]) return [];
    return s.targets.filter(t => t[KEYS[action]]).map(t => ({ key: t.key, label: t.label, template: t[KEYS[action]] }));
  }

  // What the Build view can offer, from the dispatch section: {pause, cancel} (is there a command), {targets} (any target at all).
  function offered(section) {
    const s = D.settings(section);
    if (!s || s.error) return { pause: false, cancel: false, targets: 0 };
    return { pause: s.targets.some(t => t.pause), cancel: s.targets.some(t => t.stop), targets: s.targets.length };
  }

  // The filled line for one action. `section` is the dispatch section as it is on disk; `a` is {action, target?, run, handover, repo,
  // registry, base, legacy?}. {repo} must be given when the template uses it. Returns {line, target} or {error}.
  function lineFor(section, a, platform) {
    if (a.action !== 'pause' && a.action !== 'cancel') return { error: 'The action is pause or cancel.' };
    const all = targetsFor(section, a.action);
    const t = a.target ? all.find(x => x.key === a.target) : all.length === 1 ? all[0] : null;
    if (!t) return { error: all.length ? `Choose which dispatch target ${a.action === 'pause' ? 'pauses' : 'cancels'} the run.` : `designc.json has no ${a.action === 'pause' ? 'pause' : 'stop'} command for a dispatch target.` };
    if (typeof a.run !== 'string' || !/^[A-Za-z0-9._-]+$/.test(a.run)) return { error: 'The run id is not one designc can pass to a command.' };
    if (/\{repo\}/.test(t.template) && !ABS.test(String(a.repo || ''))) return { error: 'designc cannot tell which repo this run builds in, so nothing was run.' };
    const line = D.command(t.template, { handover: a.handover, repo: a.repo, registry: a.registry, base: a.base, run: a.run, legacy: a.legacy }, platform);
    return line.error ? line : { line, target: t.key };
  }

  // ---- one-click setup ----------------------------------------------------------------------------------------------------
  // The text of a command line cut into tokens that keep their position and quoting, so a prefix can be reused as typed.
  function tokens(cmd) {
    const out = []; const re = /"[^"]*"|'[^']*'|\S+/g; let m;
    while ((m = re.exec(String(cmd || '')))) out.push({ raw: m[0], at: m.index, text: m[0].replace(/^(["'])(.*)\1$/, '$2') });
    return out;
  }
  const baseName = p => String(p).replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  // The pause and stop lines for a command that runs factory-s2: everything the command has before `run` (an env prefix, a quoted
  // program path, `dotnet run --project <dir> --`), then `stop {run} --repo {repo}` and the same with --pause. Null when the command is
  // not a plain factory-s2 run (a pipe, && or ; in it, or another program), so the person is sent to Setup instead of a guess.
  function setupLines(command) {
    if (typeof command !== 'string' || !command.trim() || /[\r\n]/.test(command)) return null;
    const t = tokens(command);
    if (t.some(x => /^["']/.test(x.raw) === false && /[;|&<>`]|\$\(/.test(x.raw))) return null;
    let i = 0;
    while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i].raw)) i++;
    const prog = t[i];
    if (!prog) return null;
    let at = -1;
    if (baseName(prog.text) === 'factory-s2') at = t.findIndex((x, j) => j > i && x.text === 'run');
    else if (baseName(prog.text) === 'dotnet') {
      const dd = t.findIndex(x => x.raw === '--');
      if (dd > i && t[dd + 1] && t[dd + 1].text === 'run' && t.slice(i, dd).some(x => /factory[.-]s2/i.test(x.text))) at = dd + 1;
    }
    if (at < 0) return null;
    const prefix = command.slice(0, t[at].at).trim();
    return { stop: `${prefix} stop {run} --repo {repo}`, pause: `${prefix} stop {run} --pause --repo {repo}` };
  }

  // The first target whose command runs factory-s2 and has no stop or pause yet: {key, lines, section} (the section with both lines
  // added, everything else as it was), or null when none can be set up. Used by the one-click "Set up Pause and Cancel".
  function setupFor(section) {
    const s = D.settings(section);
    if (!s || s.error || !section || typeof section !== 'object') return null;
    const flat = 'command' in section || 'label' in section;
    for (const t of s.targets) {
      if (t.stop || t.pause) continue;
      const lines = setupLines(t.command);
      if (!lines) continue;
      const next = flat ? { ...section, stop: lines.stop, pause: lines.pause } : { ...section, [t.key]: { ...section[t.key], stop: lines.stop, pause: lines.pause } };
      return { key: t.key, lines, section: next };
    }
    return null;
  }

  // ---- resume ---------------------------------------------------------------------------------------------------------------
  // The Factory ends a paused run as parked with a reason that starts "paused by you" (and explanation.cause "paused").
  const isPaused = r => !!r && r.status === 'parked' && (/^paused by you/i.test(String(r.reason || '')) || !!(r.explanation && r.explanation.cause === 'paused'));
  // Whether Resume is shown for a run row (Ledger.liveRuns). Paused and cancelled runs: yes. Parked on something else: unless the
  // explanation says it needs a new run id (Explain.resumable). Failed: only when the Factory's own advice names this run id.
  function resumable(r) {
    if (!r) return false;
    if (r.status === 'cancelled' || isPaused(r)) return true;
    if (r.status === 'parked') return X.resumable(r.explanation);
    if (r.status === 'failed') {
      const x = r.explanation;
      return !!x && X.resumable(x) && x.next.some(n => new RegExp(`--run-id\\s+${String(r.run).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w.-])`).test(n));
    }
    return false;
  }

  // ---- pending state ----------------------------------------------------------------------------------------------------------
  // What each run is waiting for after Pause or Cancel was pressed, kept outside the DOM so a re-render keeps it, and keyed by run id so it
  // belongs to that run only. begin() marks the send; sent() the command's success; failed() restores the buttons with its message.
  function pendingStore() {
    const m = new Map();
    return {
      begin(run, action, now = Date.now()) {
        const p = m.get(run);
        if (p && p.phase === 'sending') return false;                 // no double send
        if (p && p.phase === 'sent' && p.action === 'cancel' && !(now - p.at > STUCK_MS.cancel)) return false;   // a cancel is already on its way
        if (p && p.phase === 'sent' && p.action === action && !(now - p.at > STUCK_MS[action])) return false;
        m.set(run, { phase: 'sending', action, at: now, before: p && p.phase === 'sent' ? p : null });
        return true;
      },
      sent(run, message, now = Date.now()) { const p = m.get(run); if (p) m.set(run, { phase: 'sent', action: p.action, at: now, message: message || '', started: p.started }); },
      failed(run, message) { const p = m.get(run); if (!p) return; if (p.before) m.set(run, { ...p.before, error: message }); else m.set(run, { phase: 'failed', action: p.action, error: message }); },
      // For a run row (Ledger.liveRuns): null, or {phase, action, label, error?, stuck?}. Drops the entry once the run has ended or began again.
      view(row, now = Date.now()) {
        const p = row && m.get(row.run);
        if (!p) return null;
        if (row.status !== 'running' || (Number.isFinite(row.started) && Number.isFinite(p.at) && p.phase !== 'failed' && row.started > p.at)) { m.delete(row.run); return null; }
        if (p.phase === 'sending') return { phase: 'sending', action: p.action, label: p.action === 'pause' ? 'Pausing' : 'Cancelling' };
        if (p.phase === 'failed') return { phase: 'failed', action: p.action, error: p.error };
        const stuck = now - p.at > STUCK_MS[p.action];
        const label = p.action === 'pause' ? 'Pausing: finishing the current task' : 'Cancelling';
        return stuck ? { phase: 'sent', action: p.action, label, sentence: p.message, stuck: true, message: `The run has not ended after ${Math.round(STUCK_MS[p.action] / 60000)} minutes. It may have stopped without saying so, or may still be working: try again, or check its process in the Terminal.`, error: p.error }
          : { phase: 'sent', action: p.action, label, sentence: p.message, error: p.error };
      },
      clear(run) { m.delete(run); },
    };
  }

  // ---- the run that belongs to designc's terminal ---------------------------------------------------------------------------
  // A run is designc's own when a Build or Resume line sent from designc's Terminal is followed by that run's run_started (same handover,
  // same run id for Resume), the run has no end in the ledger, the shell is still alive, and it is not idle (busy false means the line
  // finished, so a run still "open" in the ledger was killed). Windows cannot tell busy (null): the ledger alone decides there.
  // `launches` [{handover, run?, at, terminal}]; `shell` {id, alive, busy}; `runs` is Ledger.liveRuns. Returns the run rows.
  function ownedRuns(runs, launches, shell) {
    if (!shell || !shell.alive || shell.busy === false) return [];
    return (runs || []).filter(r => r.status === 'running' && Number.isFinite(r.started) && (launches || []).some(l =>
      l.terminal === shell.id && l.handover === r.handover && (l.run == null || l.run === r.run) && r.started >= l.at - SLACK_MS));
  }

  // What quitting asks. `owned` is ownedRuns, `pauseSet` whether the dispatch has a pause command. {ask: false} when nothing of designc's
  // is running; else the question and its choices in order, Stay last and the default (also Escape).
  function quitPlan(owned, pauseSet) {
    if (!owned || !owned.length) return { ask: false };
    const choices = [];
    if (pauseSet) choices.push({ id: 'pause', label: 'Pause and quit' });
    choices.push({ id: 'quit', label: 'Quit anyway' }, { id: 'stay', label: 'Stay' });
    return { ask: true, title: 'A build is running', runs: owned.map(r => r.run), choices, default: 'stay' };
  }

  return { repoOf, resumeRepo, targetsFor, offered, lineFor, tokens, setupLines, setupFor, isPaused, resumable, pendingStore, ownedRuns, quitPlan, STUCK_MS, WORD, KEYS };
})();
if (typeof module !== 'undefined') module.exports = RunControl;
