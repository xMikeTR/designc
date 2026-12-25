/* designc desktop: Pause, Cancel and Resume on a run in the Build view, the one-click set-up for them, and the question on quit.
   Classic script after terminalview.js. Human only: no agent tool reaches it. The commands run in the main process in the background
   (main: run:control), never in the Terminal, because the running build occupies that shell. What decides what is shown is the pure
   RunControl (runcontrol.js); this file draws it and sends the clicks. */
const RCV = { pending: RunControl.pendingStore(), launches: [], timer: null, quit: null };

const rcRows = () => Ledger.liveRuns(A.ledger);
// The Build view is the special page, drawn by renderSpecial.
const rcRefresh = () => { if (A.active === 'special:build') renderSpecial(); };
// A re-render is also due when a pending state turns "stuck", which no ledger row announces.
function rcTick(action) {
  clearTimeout(RCV.timer);
  RCV.timer = setTimeout(rcRefresh, RunControl.STUCK_MS[action] + 500);
}

// Records that a Build or Resume line was sent from designc's own Terminal, so quitting can tell its run from one started elsewhere.
function rcLaunched(m) { if (TM.id) RCV.launches.push({ terminal: TM.id, handover: m.handover, run: m.run || null, target: m.target || null, at: Date.now() }); }

// The Pause and Cancel buttons (or what stands in for them) under a running run's row.
function rcControls(r) {
  if (r.status !== 'running') return '';
  const off = RunControl.offered(A.cfg.dispatch), p = RCV.pending.view(r);
  if (!off.pause && !off.cancel) {
    const setup = RunControl.setupFor(A.cfg.dispatch);
    return `<div class="note" data-run-nostop>${setup
      ? 'Pause and Cancel need two commands in designc.json. <button class="lnk" data-rc-setup>Set up Pause and Cancel</button>'
      : 'There is no Pause or Cancel command for this run. <button class="lnk" data-rc-open>Add stop and pause in Set up</button>'}</div>`;
  }
  const busy = p && p.phase === 'sending';
  const can = (k, a) => off[k] && !busy && !(p && p.phase === 'sent' && !p.stuck && (p.action === a || p.action === 'cancel'));
  const btn = (a, label, ok) => (ok ? `<button class="btn" data-rc-${a}="${esc(r.run)}">${label}</button>` : '');
  const state = p && p.label ? `<span data-run-pending="${esc(p.action)}" role="status">${esc(p.label)}</span>` : '';
  const msg = p && p.phase === 'sent' && p.sentence ? ` <span class="hint" data-run-sentence>${esc(p.sentence)}</span>` : '';
  const note = p && p.stuck ? `<div class="hint" data-run-stuck role="alert">${esc(p.message)}</div>` : '';
  const err = p && p.error ? `<div class="hint" data-run-error role="alert" style="color:var(--warn)">${esc(p.error)}</div>` : '';
  return `<div class="note" data-run-controls="${esc(r.run)}">${btn('pause', 'Pause', can('pause', 'pause'))} ${btn('cancel', 'Cancel', can('cancel', 'cancel'))} ${state}${msg}</div>${note}${err}`;
}
// The note under a run's row: its reason, Resume where it helps, and the controls of a running run.
function rcRunNote(r) {
  const resume = RunControl.resumable(r) ? resumeButton(r.run) : '';
  return (r.reason || resume ? `<div class="note">${esc(r.reason || '')}${resume ? ` ${resume}` : ''}</div>` : '') + rcControls(r);
}

// Sends Pause or Cancel for a run. No confirm here (Cancel asked before this). Resolves {ok, message}. Never throws.
async function rcSend(run, action, target) {
  const row = rcRows().find(x => x.run === run);
  if (!row || row.status !== 'running') return { ok: false, quiet: true, message: `Run ${run} is not running.` };
  if (!RCV.pending.begin(run, action)) return { ok: false, message: 'Already on its way.', quiet: true };
  rcRefresh();
  const fail = message => { RCV.pending.failed(run, message); rcRefresh(); return { ok: false, message }; };
  try {
    const ts = RunControl.targetsFor(A.cfg.dispatch, action), t = ts.find(x => x.key === target) || (ts.length === 1 ? ts[0] : null);
    if (!t) return fail('Choose which dispatch target runs this.');
    let repo = null;
    if (/\{repo\}/.test(t.template)) { const rr = RunControl.repoOf(A.ledger, run); if (rr.error) return fail(rr.error); repo = rr.repo; }
    const res = await host.runControl({ action, run, handover: row.handover, repo, target: t.key });
    if (res.trusted === false) { toast('Not trusted, so nothing was run.', 'warning'); return fail('Not trusted, so nothing was run.'); }
    if (res.error) return fail(res.error);
    if (!res.ok) return fail(res.message || 'The command failed.');
    RCV.pending.sent(run, res.message);
    rcTick(action); rcRefresh();
    return { ok: true, message: res.message };
  } catch (e) { return fail(`The command could not be started: ${e.message}`); }
}
// Which dispatch target to use: the only one, or the person's choice. Null when cancelled.
async function rcTarget(action, label) {
  const ts = RunControl.targetsFor(A.cfg.dispatch, action);
  if (!ts.length) { toast(`No dispatch target has a ${action === 'pause' ? 'pause' : 'stop'} command. Add one in Set up, Dispatch.`, 'warning'); return null; }
  return ts.length === 1 ? ts[0].key : askChoice(`${label} with`, ts.map(t => ({ label: t.label, value: t.key })));
}
async function rcPause(run) {
  const target = await rcTarget('pause', `Pause ${run}`);
  if (target) await rcSend(run, 'pause', target);
}
// The Cancel card: what happens, and that a cancelled run can be resumed. Focus starts on the safe choice; Escape closes.
function rcAskCancel(run) {
  return new Promise(resolve => {
    const back = document.activeElement, el = document.createElement('div'); el.className = 'askbox'; el.dataset.cancelRun = '';
    el.innerHTML = `<div class="askcard" style="width:520px;max-width:92vw" role="dialog" aria-modal="true" aria-label="Cancel run"><label><b>Cancel run ${esc(run)}?</b></label>
      <div class="hint">The run stops now. A merge already in progress is finished first. Tasks that finished are kept, and you can resume the run later.</div>
      <div class="ta"><button type="button" class="btn" data-ask="no">Keep running</button><button type="button" class="btn primary" data-ask="ok">Cancel run</button></div></div>`;
    let settled = false;
    const done = v => { if (settled) return; settled = true; el.remove(); if (back && back.focus && document.contains(back)) back.focus(); resolve(v); };
    el.addEventListener('click', e => { const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation(); done(b.dataset.ask === 'ok'); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
    document.body.appendChild(el); el.querySelector('[data-ask=no]').focus();
  });
}
async function rcCancel(run) {
  const target = await rcTarget('cancel', `Cancel ${run}`);
  if (!target || !(await rcAskCancel(run))) return;
  await rcSend(run, 'cancel', target);
}

// "Set up Pause and Cancel": writes both lines for the target that runs factory-s2, keeping the program path that command uses. The
// file is read and written the way Set up does (host.write, then reloadAll), so the commands count as changed and folder trust asks at the next click.
async function rcSetup() {
  const t = await readText('designc.json');
  let cur = null; try { cur = t ? JSON.parse(t) : null; } catch { /* reported below */ }
  if (!cur || typeof cur !== 'object') { toast('designc.json could not be read, so nothing was changed. Open Set up.', 'error'); return; }
  const s = RunControl.setupFor(cur.dispatch);
  if (!s) { toast('This command does not run factory-s2 in a form designc can copy. Add the stop and pause lines in Set up.', 'warning'); return openSetup(); }
  try {
    await host.write('designc.json', JSON.stringify({ ...cur, dispatch: s.section }, null, 2) + '\n');
    await reloadAll();
    toast('Pause and Cancel are set up. designc will ask you to trust the changed commands the first time you use one.');
  } catch (e) { toast(`Couldn't save designc.json: ${e.message}. Check the folder is writable and try again.`, 'error'); }
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-rc-pause],[data-rc-cancel],[data-rc-setup],[data-rc-open]'); if (!b) return;
  e.stopPropagation();
  if (b.dataset.rcPause) return rcPause(b.dataset.rcPause);
  if (b.dataset.rcCancel) return rcCancel(b.dataset.rcCancel);
  if ('rcSetup' in b.dataset) return rcSetup();
  return openSetup();
});

// ---- quit ---------------------------------------------------------------------------------------------------------------------
// The pause target of a run designc started: the target its line came from, else the only one with a pause command.
function rcPauseTarget(run) {
  const ts = RunControl.targetsFor(A.cfg.dispatch, 'pause'), l = [...RCV.launches].reverse().find(x => x.handover === run.handover);
  return (l && ts.find(t => t.key === l.target)) || (ts.length === 1 ? ts[0] : null);
}
async function rcOwned() {
  const st = TM.id ? await host.termStatus(TM.id).catch(() => null) : null;
  return RunControl.ownedRuns(rcRows(), RCV.launches, st && st.alive ? { id: TM.id, alive: st.alive, busy: st.busy } : null);
}
// Main holds the quit and asks here. Nothing of designc's running: 'go'. Else the card: Stay (the default, and Escape), Pause and quit, Quit anyway.
async function rcQuitAsk() {
  // The card is already up (also while it waits for the run to end): say so again and put focus back on Stay. One card only.
  if (RCV.quit) { if (RCV.quit.el) { await host.quitAnswer('shown'); const st = RCV.quit.el.querySelector('[data-quit=stay]'); if (st) st.focus(); } return; }
  RCV.quit = {};                                   // set before the first await, so two asks close together draw one card
  const owned = await rcOwned();
  const plan = RunControl.quitPlan(owned, owned.length > 0 && owned.every(r => rcPauseTarget(r)));
  if (!plan.ask) { RCV.quit = null; return host.quitAnswer('go'); }
  RCV.quit.owned = owned;
  await host.quitAnswer('shown');
  const el = document.createElement('div'); RCV.quit.el = el; el.className = 'askbox'; el.dataset.quitCard = '';
  const body = (text, err, choices) => {
    el.innerHTML = `<div class="askcard" style="width:520px;max-width:92vw" role="dialog" aria-modal="true" aria-label="${esc(plan.title)}"><label><b>${esc(plan.title)}</b></label>
      <div class="hint" data-quit-text>${esc(text)}</div>${err ? `<div class="hint" data-quit-error role="alert" style="color:var(--warn)">${esc(err)}</div>` : ''}
      <div class="ta">${choices.map(c => `<button type="button" class="btn${c.id === 'stay' ? ' primary' : ''}" data-quit="${c.id}">${esc(c.label)}</button>`).join('')}</div></div>`;
    const stay = el.querySelector('[data-quit=stay]'); if (stay) stay.focus();
  };
  const ids = plan.runs.join(', ');
  const ask = err => body(`${plan.runs.length > 1 ? 'Runs' : 'Run'} ${ids} started in this Terminal ${plan.runs.length > 1 ? 'are' : 'is'} still going. Quitting stops ${plan.runs.length > 1 ? 'them' : 'it'}; the work finished so far is kept, and you can resume later.`, err, plan.choices);
  let timer = null;
  const close = () => { clearInterval(timer); el.remove(); RCV.quit = null; };
  const wait = () => {
    body('Finishing the current task, then quitting.', '', [{ id: 'stay', label: 'Stay' }, { id: 'quit', label: 'Quit now' }]);
    timer = setInterval(async () => { if (!(await rcOwned()).some(r => plan.runs.includes(r.run))) { close(); host.quitAnswer('quit'); } }, 1000);
  };
  el.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); host.quitAnswer('stay'); } });
  el.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-quit]'); if (!b) return; ev.stopPropagation();
    if (b.dataset.quit === 'stay') { close(); return host.quitAnswer('stay'); }
    if (b.dataset.quit === 'quit') { close(); return host.quitAnswer('quit'); }
    body('Pausing the run.', '', []);
    const results = await Promise.all(owned.map(async r => ({ r, res: await rcSend(r.run, 'pause', (rcPauseTarget(r) || {}).key) })));
    const bad = results.filter(x => !x.res.ok && !x.res.quiet);
    if (bad.length) return ask(`Could not pause run ${bad[0].r.run}: ${bad[0].res.message} Not quitting.`);
    wait();
  });
  document.body.appendChild(el); ask('');
}
if (typeof host !== 'undefined' && host.onQuitAsk) host.onQuitAsk(() => rcQuitAsk());
