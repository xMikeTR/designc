/* designc desktop: integrated terminal (bottom panel, beside Problems and Output). Classic script after app.js.
   One shell per window, started in the registry folder on first show, kept alive across panel switches (the xterm
   element is hidden, not re-rendered). Human only: no agent tool reaches it. Shell output is written to xterm.js,
   which renders text, never HTML. */
// `pending`: how many characters the person typed on the command line that no Enter has run yet (the pty cannot tell us this);
// `used`: something has been run in this shell; `building`: a Build or Resume is being confirmed or sent (one at a time).
const TM = { term: null, fit: null, id: null, starting: false, lastData: 0, pending: 0, used: false, building: false };

// Follows what the person types into the shell, to know whether the command line holds unsent text. Enter, Ctrl+C and Ctrl+U clear it;
// a character adds one, Backspace takes one off; Up, Down, Tab and Ctrl+R can fill the line with text we cannot see, so they count as text.
function termTrackInput(tm, s) {
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\r' || c === '\n') { tm.pending = 0; tm.used = true; }
    else if (c === '\x03' || c === '\x15') tm.pending = 0;
    else if (c === '\x7f' || c === '\b') tm.pending = Math.max(0, tm.pending - 1);
    else if (c === '\x1b') {
      const seq = /^\x1b(?:\[[0-9;?]*[ -\/]*[@-~]|O.|.)/.exec(s.slice(i));
      if (seq && (seq[0] === '\x1b[A' || seq[0] === '\x1b[B' || seq[0] === '\x1bOA' || seq[0] === '\x1bOB')) tm.pending = Math.max(tm.pending, 1);
      i += (seq ? seq[0].length : 1) - 1;
    } else if (c === '\t' || c === '\x12') tm.pending = Math.max(tm.pending, 1);
    else if (c >= ' ') tm.pending++;
  }
}

// Whether a command can be run in the Terminal now. `st` is the main process's `term:status` answer for the shell. Returns {ok, fresh?,
// restart?, note?} or {error}. `restart`: this machine cannot tell whether the shell is busy, and it has been used, so a fresh shell is
// started for the build (the card says so before anything is closed).
function termReadiness(st, tm, platform) {
  if (!tm.id || !st || !st.alive) return { ok: true, fresh: true };
  if (st.busy === true) return { error: `The Terminal is busy running ${String(st.foreground).replace(/^.*[\\/]/, '')}. Let it finish or stop it with Ctrl+C there, then try again.` };
  if (st.busy === null) {
    if (tm.used || tm.pending) return { ok: true, restart: true, note: `${platform === 'win32' ? 'Windows' : 'This system'} cannot tell whether this Terminal is busy or has unsent text. Confirming closes this shell, so anything running in it stops, and runs the command in a fresh one.` };
    return { ok: true };
  }
  if (tm.pending) return { error: 'There is text on the Terminal\'s command line that has not been run. Clear it (Ctrl+C there), then try again.' };
  return { ok: true };
}

function termTheme() {
  const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
  return { background: v('--editor'), foreground: v('--fg'), cursor: v('--accent'), cursorAccent: v('--editor'), selectionBackground: v('--sel') };
}

// The clipboard keys the terminal keeps from the shell: Ctrl+Shift+C/V (Cmd+C/V on macOS). Plain Ctrl+C stays an interrupt.
function termClipboardKey(e, platform) {
  const k = (e.key || '').toLowerCase();
  if (k !== 'c' && k !== 'v') return null;
  const mac = platform === 'darwin';
  const held = mac ? e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey : e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey;
  return held ? (k === 'c' ? 'copy' : 'paste') : null;
}

// Returns false so xterm does not also send the key to the shell.
function termClipboard(e) {
  const action = termClipboardKey(e, A.platform);
  if (!action) return true;
  if (e.type === 'keydown') {
    e.preventDefault();
    if (action === 'copy') {
      const text = TM.term.getSelection();
      if (text) navigator.clipboard.writeText(text).catch(() => toast('Could not copy the selection.', 'warning'));
    } else {
      navigator.clipboard.readText().then(t => { if (t) TM.term.paste(t); }).catch(() => toast('Could not read the clipboard.', 'warning'));
    }
  }
  return false;
}

function termFit() {
  if (!TM.term || $('#termBody').hidden) return;
  try { TM.fit.fit(); } catch { /* not laid out yet */ }
}

// A second caller while a shell is starting waits for the same start, so Dispatch can type once the shell exists.
function termStart() {
  if (TM.id) return Promise.resolve();
  if (TM.starting) return TM.starting;
  if (!A.root) { TM.term.writeln('Open a folder to start a shell in it.'); return Promise.resolve(); }
  TM.starting = (async () => {
    const r = await host.termOpen(TM.term.cols, TM.term.rows);
    TM.starting = false;
    if (r.error) { TM.term.writeln(`\r\n${r.error}`); return; }
    if (r.cancelled) { TM.term.writeln('\r\nNo shell was started because this folder is not trusted. Press Enter to be asked again.'); return; }
    TM.id = r.id; TM.pending = 0; TM.used = false; TM.lastData = 0;
  })();
  return TM.starting;
}

async function termShow() {
  if (!TM.term) {
    if (typeof Terminal === 'undefined') { $('#termBody').textContent = 'The terminal library did not load. Run npm install and restart designc.'; return; }
    TM.term = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace', fontSize: 12, cursorBlink: true, theme: termTheme(), scrollback: 5000 });
    TM.fit = new FitAddon.FitAddon();
    TM.term.loadAddon(TM.fit);
    TM.term.open($('#termBody'));
    TM.term.attachCustomKeyEventHandler(termClipboard);
    // With no shell running, Enter starts one; otherwise every keystroke goes to the shell.
    TM.term.onData(s => { if (TM.id) { termTrackInput(TM, s); host.termInput(TM.id, s); } else if (s === '\r') termStart(); });
    TM.term.onResize(({ cols, rows }) => { if (TM.id) host.termResize(TM.id, cols, rows); });
    new ResizeObserver(() => termFit()).observe($('#termBody'));
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { TM.term.options.theme = termTheme(); });
    host.onTermData((id, s) => { if (id === TM.id) { TM.lastData = Date.now(); TM.term.write(s); } });
    host.onTermExit((id, code) => {
      if (id !== TM.id) return;
      TM.id = null;
      TM.term.writeln(`\r\n[The shell exited${code != null ? ` with code ${code}` : ''}. Press Enter to start a new one in ${A.root ? A.root.root : 'the open folder'}.]`);
    });
  }
  termFit();
  await termStart();
  TM.term.focus();
}

// Dispatch (Build): fills the person's own build command (designc.json dispatch) for a frozen handover and shows it on a confirm card
// (handover, repo, builder, the exact line). On Confirm it types that same line into the visible Terminal and presses Enter; Cancel does
// nothing. With several targets it asks which first. Confirm every time. Human only: no agent tool reaches it.
function dispatchSetting() { return Dispatch.settings(A.cfg.dispatch); }
function dispatchTitle(s, id) {
  return `${s.targets.length > 1 ? 'Asks which build command, then shows it' : 'Shows your build command'} for ${id} and runs it in the Terminal once you confirm.`;
}
function dispatchAbs(p) { return !p || /^([\\/]|[A-Za-z]:[\\/])/.test(p) ? p : `${A.root.root}/${p}`; }
// The {legacy} path, only when the command uses it: absolute, from the one legacy reference in designc.json.
function dispatchLegacy(template) {
  if (!/\{legacy\}/.test(template)) return { value: null };
  const r = Dispatch.references(A.cfg.references);
  if (r && r.error) return { error: r.error };
  const l = Dispatch.legacy(r && r.refs);
  if (l && l.error) return { error: l.error };
  return { value: l ? dispatchAbs(l.path) : null };
}
async function dispatchHandover(id, item) {
  if (TM.building) return;   // one Build or Resume at a time: a second click waits for the first card to close
  TM.building = true;
  try { return await dispatchHandoverRun(id, item); } finally { TM.building = false; }
}
async function dispatchHandoverRun(id, item) {
  const s = dispatchSetting();
  if (!s) return;
  if (s.error) { toast(s.error, 'error'); return; }
  const target = s.targets.length === 1 ? s.targets[0]
    : await askChoice(`Build ${id} with`, s.targets.map(t => ({ label: t.label, value: t })));
  if (!target) return;
  const lg = dispatchLegacy(target.command);
  if (lg.error) { toast(lg.error, 'error'); return; }
  if (/\{repo\}/.test(target.command) && !(await dispatchRepoReady(item))) return;
  const repo = dispatchAbs((item && item.repo) || A.cfg.codebase || null);
  const cmd = Dispatch.command(target.command, {
    handover: dispatchAbs(`handovers/${id}`), registry: A.root.root, legacy: lg.value,
    repo, base: (A.cfg.work || {}).mainBranch || 'main',
  }, A.platform);
  if (cmd.error) { toast(cmd.error, 'error'); return; }
  return confirmAndRun({ verb: 'Build', handover: id, target: target.key, repo: /\{repo\}/.test(target.command) ? repo : null, builder: target.label, line: cmd });
}
// A build needs a git repo with a base commit to work in. If there is none, offer to create one (or pick one) before typing the command.
async function dispatchRepoReady(item) {
  const rel = (item && item.repo) || A.cfg.codebase || null;
  const st = rel ? await host.repoCheck(rel) : null;
  if (st && st.repo && st.base) return true;
  const what = !rel ? 'There is no repo to build into yet.' : !st.exists ? `${rel} does not exist.` : !st.repo ? `${rel} is not a git repo.` : `${rel} has no commits yet.`;
  const pick = await askChoice(`${what} Factory builds in a git repo.`, [{ label: 'Create a new repo…', value: 'new' }, { label: 'Choose an existing repo…', value: 'pick' }]);
  if (!pick) return false;
  let p = null;
  if (pick === 'new') {
    const r = await host.createRepo();
    if (!r) return false;
    if (r.error) { toast(r.error, 'error'); return false; }
    p = r.path;
  } else {
    p = await host.chooseCodebase();
    if (!p) return false;
    const s = await host.repoCheck(p);
    if (!s.repo || !s.base) { toast('That folder is not a git repo with a commit. Use Create a new repo to set it up.', 'error'); return false; }
  }
  if (item && item.repo) { toast(`Repo ready at ${p}, but this work item names ${item.repo}. Change repo on the work item to use it.`, 'warning'); return false; }
  if (!(await setCodebase(p))) return false;
  toast(`Repo ready at ${p}. It is set as the codebase.`);
  return true;
}
// Runs one of the designc commands that used to be typed into the Terminal (Render previews, the Parity recorder): the main process
// starts it with a fixed argument list, no shell, and streams the output to the Output pane with the exact command in its header and a
// finished line with the exit code. `btn` (optional) is disabled and relabelled while it runs; a second press of the same kind says so.
// Resolves to the main process's {code, command} or null (refused, busy, or failed to start). Build and Resume use confirmAndRun.
const TOOL_BUSY = new Set();
async function runCommand(kind, params, { label = 'Running', done = 'Done', fail = 'The command', btn = null, confirm = false } = {}) {
  if (TOOL_BUSY.has(kind)) { toast(`${label}... it is still running. Its output is in the Output pane.`, 'warning'); return null; }
  TOOL_BUSY.add(kind);
  const text = btn ? btn.textContent : null;
  if (btn) { btn.disabled = true; btn.textContent = `${label}…`; }
  showPanel('output');
  let r;
  try { r = await host.toolRun(kind, params, confirm); } catch (e) { r = { error: String(e && e.message || e) }; }
  finally { TOOL_BUSY.delete(kind); if (btn && document.contains(btn)) { btn.disabled = false; btn.textContent = text; } }
  if (!r || r.error) { toast(r && r.error ? r.error : 'Nothing was run.', 'error'); return null; }
  if (r.busy) { toast(`${label}... it is already running.`, 'warning'); return null; }
  if (r.cancelled) { toast('Nothing was run.', 'info'); return null; }
  toast(r.code === 0 ? `${done}.` : `${fail} failed with exit code ${r.code}. See the Output pane.`, r.code === 0 ? undefined : 'error');
  return r;
}
// The confirm card for Build and Resume: what runs, where, with which builder, and (behind "Show command") the exact line. Resolves true on
// Confirm, false on Cancel or Escape. Focus starts on Cancel and returns to where it was; Escape and the backdrop rules are those of the other cards.
function askBuild(m) {
  return new Promise(resolve => {
    const back = document.activeElement, el = document.createElement('div'); el.className = 'askbox'; el.dataset.build = '';
    const row = (k, label, v) => `<div data-build-${k}>${esc(label)}: <code>${esc(v)}</code></div>`;
    el.innerHTML = `<div class="askcard" style="width:600px;max-width:92vw" role="dialog" aria-modal="true" aria-label="${esc(m.verb)}"><label><b>${esc(m.verb)} ${esc(m.handover)}?</b></label>
      ${row('handover', 'Handover', m.handover)}${m.repo ? row('repo', 'Repo it will change', m.repo) : '<div data-build-repo>Repo: this command does not name one.</div>'}${row('builder', 'Builder', m.builder)}
      ${m.note ? `<div class="hint" data-build-note role="alert" style="color:var(--warn)">${esc(m.note)}</div>` : ''}
      <div><button type="button" class="lnk" data-build-toggle aria-expanded="false">Show command</button></div>
      <div data-build-linebox hidden><code data-build-line style="white-space:pre-wrap;word-break:break-all">${esc(m.line)}</code></div>
      <div class="hint">Confirm runs this in the Terminal: it types the line and presses Enter.</div>
      <div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn primary" data-ask="ok">Confirm</button></div></div>`;
    let settled = false;
    const done = v => { if (settled) return; settled = true; el.remove(); if (back && back.focus && document.contains(back)) back.focus(); resolve(v); };
    el.addEventListener('click', e => {
      const t = e.target.closest('[data-build-toggle]');
      if (t) { e.stopPropagation(); const box = el.querySelector('[data-build-linebox]'); box.hidden = !box.hidden; t.setAttribute('aria-expanded', String(!box.hidden)); t.textContent = box.hidden ? 'Show command' : 'Hide command'; return; }
      const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation(); done(b.dataset.ask === 'ok');
    });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
    document.body.appendChild(el); el.querySelector('[data-ask=no]').focus();
  });
}
// Asks, then runs. Everything shown on the card is what is sent: `line` is built once, before the card, and the same string goes to the shell.
async function confirmAndRun(m) {
  const ok = Dispatch.runnable(m.line);
  if (ok.error) { toast(ok.error, 'error'); return false; }
  const pre = termReadiness(TM.id ? await host.termStatus(TM.id) : null, TM, A.platform);
  if (pre.error) { toast(pre.error, 'error'); return false; }
  if (!(await buildTrusted(m))) return false;
  if (!(await askBuild({ ...m, note: pre.note }))) return false;
  if (!(await buildTrusted(m))) return false;   // the card can sit open: ask again at the moment of sending
  const ran = await runInTerminal(m.line, m.verb, !!pre.restart);
  if (ran) rcLaunched(m);   // so quitting can tell this run from one started elsewhere
  return ran;
}
// Folder trust at the click, not only when the shell opened: a pull or checkout may have changed the commands since. The main process
// rescans (and asks when they changed), and returns the dispatch section on disk; the line was built from A.cfg, so they must agree.
async function buildTrusted(m) {
  const r = await host.buildTrust(m.line, m.verb);
  if (!r || !r.trusted) { toast(`Not trusted, so nothing was run.`, 'warning'); return false; }
  if (!Dispatch.same(r.dispatch, A.cfg.dispatch)) { toast('designc.json changed on disk since it was loaded, so nothing was run. Reload the folder and press the button again.', 'warning'); return false; }
  return true;
}
// Runs one line in the visible Terminal: types it and presses Enter. It checks again that the shell is free right now (a card can sit
// open), starts a fresh one when there is none or when `restart` was shown on the card, and waits for a new shell to finish its prompt.
async function runInTerminal(line, verb, restartShown) {
  const ok = Dispatch.runnable(line);
  if (ok.error) { toast(ok.error, 'error'); return false; }
  const state = async () => termReadiness(TM.id ? await host.termStatus(TM.id) : null, TM, A.platform);
  const now = await state();
  if (now.error) { toast(now.error, 'error'); return false; }
  if (!!now.restart !== !!restartShown) { toast('The Terminal changed while the card was open. Nothing was run: press the button again.', 'warning'); return false; }
  showPanel('terminal');
  if (now.restart) { const old = TM.id; TM.id = null; TM.pending = 0; TM.used = false; TM.term && TM.term.writeln('\r\n[Closed for a fresh shell to run the command.]'); await host.termClose(old); }
  const fresh = !TM.id;
  await termShow();
  if (!TM.id) { toast(`No shell is running, so nothing was run. Start one in the Terminal and press ${verb} again.`, 'warning'); return false; }
  if (fresh) {   // a shell that has just started is still printing its prompt: wait for output to start and go quiet
    for (const t0 = Date.now(); Date.now() - t0 < 5000 && !(TM.lastData && Date.now() - TM.lastData > 300);) await new Promise(r => setTimeout(r, 50));
    if (!(TM.lastData && Date.now() - TM.lastData > 300)) { toast('The shell is not ready yet, so nothing was run. Try again in a moment.', 'warning'); return false; }
  }
  const again = await state();
  if (again.error || (!fresh && again.restart)) { toast(again.error || 'The Terminal changed while the card was open. Nothing was run: press the button again.', again.error ? 'error' : 'warning'); return false; }
  if (!(await host.termInput(TM.id, line)) || !(await host.termInput(TM.id, '\r'))) { toast('The shell went away, so the command may not have run. Check the Terminal.', 'error'); return false; }
  TM.used = true; TM.pending = 0; TM.term.focus();
  toast(`${verb} started in the Terminal.`);
  return true;
}
// Resume on a parked run, when a dispatch target says how to resume one.
function resumeButton(run) {
  const s = dispatchSetting();
  return s && !s.error && s.targets.some(t => t.resume) ? `<button class="lnk" data-resume="${esc(run)}" title="Checks what the run waits on is answered, then shows the resume command and runs it in the Terminal once you confirm">Resume</button>` : '';
}
// Resumes a parked run with the person's own resume command, only once what it waits on is answered in a form
// the pipeline accepts (Ledger.resumeCheck) and every decision an answer names exists. Then the same confirm card as Build.
async function resumeRun(run) {
  if (TM.building) return;
  TM.building = true;
  try { return await resumeRunRun(run); } finally { TM.building = false; }
}
async function resumeRunRun(run) {
  const s = dispatchSetting();
  if (s && s.error) { toast(s.error, 'error'); return; }
  const targets = s ? s.targets.filter(t => t.resume) : [];
  if (!targets.length) { toast('No dispatch target says how to resume a run. Add "resume" to one in designc.json, for example "my-build --handover {handover} --run-id {run}".', 'warning'); return; }
  const chk = Ledger.resumeCheck(A.ledger, run);
  const missing = chk.decisions.filter(id => !A.decisions.some(d => d.id === id)).map(id => `The answer names decision ${id}, which is not in decisions/: record it, or answer the question again.`);
  const blockers = [...chk.blockers, ...missing];
  if (blockers.length) { toast(`Not resumed. ${blockers.join(' ')}`, 'error'); return; }
  if (chk.confirm.length && !confirm(`${chk.confirm.join('\n')}\n\nResume run ${run} anyway?`)) return;
  const target = targets.length === 1 ? targets[0] : await askChoice(`Resume ${run} with`, targets.map(t => ({ label: t.label, value: t })));
  if (!target) return;
  const lg = dispatchLegacy(target.resume);
  if (lg.error) { toast(lg.error, 'error'); return; }
  const repo = RunControl.resumeRepo(A.ledger, run, dispatchAbs(A.cfg.codebase || null));   // the run's own repo, else the codebase
  const cmd = Dispatch.command(target.resume, {
    handover: dispatchAbs(`handovers/${chk.handover}`), registry: A.root.root, run, legacy: lg.value,
    repo, base: (A.cfg.work || {}).mainBranch || 'main',
  }, A.platform);
  if (cmd.error) { toast(cmd.error, 'error'); return; }
  return confirmAndRun({ verb: 'Resume', handover: chk.handover, run, target: target.key, repo: /\{repo\}/.test(target.resume) ? repo : null, builder: `${target.label} (run ${run})`, line: cmd });
}
if (typeof module !== 'undefined') module.exports = { termClipboardKey, termTrackInput, termReadiness };
