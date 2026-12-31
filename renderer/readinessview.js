/* designc desktop: Readiness (special:readiness). Classic script after setupview.js, sharing app.js's global scope.
   gatherReadiness() asks main (through the existing host probes) what this machine and folder have, in parallel and bounded in time,
   hands the facts to the pure Readiness.evaluate (readiness.js) and keeps the answer in A.ready. A probe that fails or times out leaves its
   fact out, which makes the need 'unknown'. It never toasts: it runs in the background. */
const RD_PROBE_MS = 10000, RD_THROTTLE_MS = 60000;
const rdProbe = (fn) => Promise.race([Promise.resolve().then(fn), new Promise((resolve, reject) => setTimeout(() => reject(new Error('timeout')), RD_PROBE_MS))]).catch(() => undefined);

let rdBusy = null, rdBusyRoot = null, rdDirty = false;
function gatherReadiness() {
  if (!A.root) return Promise.resolve(null);
  if (rdBusy && rdBusyRoot === A.root) { rdDirty = true; return rdBusy; }   // same folder: coalesce, but run once more after it
  const root = A.root;
  rdDirty = false; rdBusyRoot = root;
  const run = rdBusy = (async () => {
    const cfg = A.cfg || {}, kind = A.kind || 'design';
    const exe = Readiness.dispatchProgram(cfg.dispatch);
    const modelRel = cfg.model || 'model/workspace.dsl';
    const [cfgExists, modelExists, status, env, acp, cmd, repo, deps, parity, scanners, scannerPlan] = await Promise.all([
      rdProbe(() => host.exists('designc.json')),
      rdProbe(() => host.exists(modelRel)),
      rdProbe(() => host.settingsStatus()),
      rdProbe(() => host.setupEnv(Setup.envNames({ llm: cfg.llm, langfuse: cfg.langfuse }))),
      rdProbe(() => host.acpAgents()),
      exe ? rdProbe(() => host.setupCommand(exe)) : undefined,
      cfg.codebase ? rdProbe(() => host.repoCheck(cfg.codebase)) : undefined,
      cfg.codebase ? rdProbe(() => host.depsCheck()) : undefined,
      rdProbe(() => host.parityTools()),
      cfg.audit && typeof cfg.audit === 'object' ? rdProbe(() => host.setupScanners()) : undefined,
      cfg.audit && typeof cfg.audit === 'object' ? rdProbe(() => host.scannerPlan()) : undefined,
    ]);
    // Reused, not recomputed: the gate's DC015 clauses and the feature reader's FM001 problems already say which named screens have no spec.
    const missingScreens = A.gate ? Readiness.missingScreens({ gate: A.gate, featureProblems: A.featureProblems }) : undefined;
    const specs = A.ui && Array.isArray(A.ui.specs) ? A.ui.specs.map(f => { let o = null; try { o = JSON.parse(f.text); } catch { /* not JSON */ } return { path: f.path, ok: !!o && typeof o === 'object' && !Array.isArray(o) }; }) : undefined;
    const facts = { cfgExists, cfg: A.cfg, kind, modelExists, settingsPending: status ? !!status.needsApproval : undefined, env, acp: acp ? Object.keys(acp) : undefined, specs, missingScreens, cmd, repo, deps, parity, scanners, scannerPlan };
    if (A.root !== root) return null;   // another folder opened meanwhile
    const r = Readiness.evaluate(facts);
    A.ready = { rows: r.rows, groups: r.groups, summary: r.summary, at: Date.now() };
    renderStatus();
    if (A.active === 'special:readiness') renderSpecial();
    if (A.active === 'special:setup' && typeof renderSetup === 'function' && SU.draft) renderSetup();
    return A.ready;
  })().finally(() => {
    if (rdBusy !== run) return;   // a newer folder's gather owns the slot
    rdBusy = null;
    if (rdDirty && A.root) { rdDirty = false; gatherReadiness(); }
  });
  return run;
}

const RD_MARK = { ok: ['✓', 'ok'], missing: ['✗', 'bad'], unknown: ['?', 'unk'] };
function renderReadiness() {
  const el = $('#special');
  const R = A.ready;
  if (!R) { el.innerHTML = '<div class="dash rd"><h1>Readiness</h1><p class="lede">Checking what this folder needs…</p></div>'; gatherReadiness(); return; }
  const s = R.summary;
  const head = s.missing ? `${s.missing} thing${s.missing === 1 ? '' : 's'} still missing for full use.` : s.unknown ? 'Nothing is missing that designc can see. A few things could not be checked.' : 'Everything designc and Factory need here is in place.';
  el.innerHTML = `<div class="dash rd"><h1>Readiness</h1>
    <p class="lede">${esc(head)} designc checks this in the background when a folder opens and when you come back to the window.</p>
    <div class="rd-bar"><button class="btn" data-rd="again">Check again</button><span class="muted">Last checked ${esc(new Date(R.at).toLocaleTimeString())}</span></div>
    ${R.groups.map(g => `<div class="block rd-group"><h3>${esc(g.feature)}</h3>${g.rows.map(r => {
      const [ch, cls] = RD_MARK[r.state];
      return `<div class="rd-row ${cls}" data-rdrow="${esc(r.id)}"><span class="rd-mark" aria-label="${esc(r.state)}">${ch}</span>
        <div class="rd-main"><div class="rd-label">${esc(r.label)}</div><div class="rd-why">${esc(r.why || '')}</div></div>
        <div class="rd-act">${r.fix ? `${r.fix.terminal ? '<span class="rd-tag">needs a terminal</span>' : ''}${r.fix.action ? `<button class="btn" data-rd="fix" data-rdid="${esc(r.id)}">${esc(r.fix.label)}</button>` : `<span class="muted">${esc(r.fix.label)}</span>`}` : ''}</div></div>`;
    }).join('')}</div>`).join('')}</div>`;
}

// A fix action id (readiness.js) -> what the app already does for it. Unknown ids do nothing.
function readinessFix(action) {
  const [id, arg] = String(action).split(/:(.*)/s);
  if (id === 'setup') return arg ? openSetupAt(arg) : openSetup();
  if (id === 'approve') return approveSettings();
  if (id === 'installdeps') return installTestDeps();
  if (id === 'file') return openFile(arg);
  if (id === 'mockup') return typeof mockupNew === 'function' ? mockupNew(arg) : undefined;
  if (id === 'installchromium') return runParity('parity-chromium', {}, null, true);
  if (id === 'installscanner') return runCommand('scanner-install', { tool: arg }, { label: 'Installing', done: `${arg} installed`, fail: `Installing ${arg}`, confirm: true });
  if (id === 'claudelogin') return claudeSignIn();
  if (id === 'chooseprogram') return chooseFactoryProgram();
  return undefined;
}
// Sign in to Claude: `claude login` typed into the app's Terminal on click (it opens a browser and waits, so it needs a real terminal).
// The row stays unknown: whether you are signed in cannot be checked from here.
async function claudeSignIn() {
  const pre = termReadiness(TM.id ? await host.termStatus(TM.id) : null, TM, A.platform);
  if (pre.error) { toast(pre.error, 'error'); return false; }
  if (pre.restart && !confirm('The Terminal is in use. Close it and start a fresh shell to run claude login?')) return false;
  return runInTerminal('claude login', 'Sign in', !!pre.restart);
}
// The Factory program: a native file picker (main), then its absolute path replaces the program in designc.json's dispatch commands,
// saved with the same write as Set up so folder settings approval still applies. Nothing is installed.
async function chooseFactoryProgram() {
  const exe = FactoryCheck.derive((A.cfg || {}).dispatch).exe;
  if (!exe) { toast('Set a Dispatch command first (Set up, Dispatch).', 'warning'); return false; }
  const r = await host.pickProgram().catch(e => ({ error: e.message }));
  if (!r || r.cancelled || r.error) { if (r && r.error) toast(r.error, 'error'); return false; }
  let cfg; try { cfg = JSON.parse(await host.read('designc.json')); } catch { toast('designc.json could not be read, so nothing was changed. Open Set up to fix it.', 'error'); return false; }
  const next = Readiness.withProgram(cfg.dispatch, exe, r.path);
  if (!next) { toast(`designc.json has no Dispatch command that starts with ${exe}, so nothing was changed.`, 'warning'); return false; }
  await host.write('designc.json', JSON.stringify({ ...cfg, dispatch: next }, null, 2) + '\n');
  toast(`Dispatch now runs ${r.path}. designc.json changed, so approve it in Readiness.`, 'info');
  return true;
}
document.addEventListener('click', async ev => {
  const t = ev.target.closest && ev.target.closest('[data-rd]'); if (!t) return;
  if (t.dataset.rd === 'again') { t.disabled = true; await gatherReadiness(); return; }
  if (t.dataset.rd === 'fix') {
    const row = A.ready && A.ready.rows.find(r => r.id === t.dataset.rdid);
    if (!row || !row.fix || !row.fix.action) return;
    await readinessFix(row.fix.action);
    gatherReadiness();
  }
});

// A 60 s throttle on window focus; the folder open and a designc.json change gather at once.
window.addEventListener('focus', () => { if (A.root && (!A.ready || Date.now() - A.ready.at >= RD_THROTTLE_MS)) gatherReadiness(); });

// One line at the top of Set up when something is still missing.
function readinessSetupLink() {
  const n = A.ready ? A.ready.summary.missing : 0;
  return n ? `<p class="rd-link">Still missing for full use: ${n}. <button class="l" data-a="readiness">See Readiness</button></p>` : '';
}
