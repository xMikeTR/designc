/* Build > Factory source session. Attach to one already running Factory session by its ID.
   The renderer holds display state only. The main process owns the attachment and the browser action. */
let factorySessionView = {};
function resetFactorySessionView() { factorySessionView = {}; }

function factorySessionValidation(result, attached, stale) {
  const check = result?.validation;
  if (!check && !result?.validationUnavailable) return '';
  const scope = '<div class="note">Advisory · As last reported by Factory; covers only the check’s declared inputs. Design compliance and release gates are evaluated separately.</div>';
  if (!check) return `<h4>Experimental source check</h4>${scope}
    <div class="note">${esc(result.validationUnavailable)}</div>`;
  const live = attached && !stale && ['starting', 'ready'].includes(result.status);
  const labels = {
    pending: 'Pending', running: 'Running', passed: 'Passed', failed: 'Failed',
    could_not_run: 'Could not run', stale: 'Stale',
  };
  const label = live ? labels[check.status] : `Last reported: ${labels[check.status].toLowerCase()}`;
  const tone = live && result.status === 'ready' && !result.manualRefresh && check.status === 'passed' ? ' pass'
    : live && check.status === 'failed' ? ' fail' : '';
  const showHash = value => value ? `<code title="${esc(value)}">${esc(value.slice(0, 12))}…</code>` : '—';
  const model = check.modelInput
    ? `Saved model <code>${esc(check.modelInput)}</code> · Sampled SHA-256 ${check.modelRevision ? showHash(check.modelRevision) : 'not available'}`
    : `Pinned model digest ${check.modelRevision ? showHash(check.modelRevision) : 'not supplied'}
      · The open design draft can change independently.`;
  return `<h4>Experimental source check</h4>${scope}
    <div class="note"><span class="tag${tone}">${esc(label)}</span> ${esc(check.name)} · Revision ${esc(check.revision)}
      ${live && result.manualRefresh ? ' · At last refresh' : ''}
      ${check.durationMs === null ? '' : ` · Elapsed ${esc(check.durationMs)} ms`}
      ${check.exitCode === null ? '' : ` · Exit code ${esc(check.exitCode)}`}</div>
    <div class="note">Input hash ${showHash(check.inputHash)} · Check profile hash ${showHash(check.harnessHash)}</div>
    <div class="note">${model}</div>
    ${check.message ? `<div class="note">${esc(check.message)}</div>` : ''}`;
}

function factorySessionContents() {
  const { busy, attached, result, error, stale } = factorySessionView;
  const actions = attached
    ? `<button class="btn" data-factory-session="refresh" ${busy ? 'disabled' : ''}>Refresh status</button>
       <button class="btn" data-factory-session="detach">Detach</button>`
    : `<button class="btn" data-factory-session="attach" ${busy ? 'disabled' : ''}>Attach to session</button>`;
  const preview = stale ? '' : result?.url
    ? `<button class="btn" data-factory-session="open" ${busy ? 'disabled' : ''}>Open runtime in browser</button>`
    : result?.status === 'ready'
      ? '<div class="note">The Factory startup probe passed. This session has no browser preview endpoint.</div>' : '';
  const status = result?.sessionId ? `<div class="note"><span class="tag">${esc(result.status)}</span> ${esc(result.sandbox)} ·
      <code>${esc(result.sessionId)}</code>${result.updatedAt ? ` · ${esc(new Date(result.updatedAt).toLocaleTimeString())}` : ''}</div>
      ${result.worktree ? `<div class="note">Source worktree <code>${esc(result.worktree)}</code></div>` : ''}
      ${result.commit ? `<div class="note">Starting commit <code>${esc(result.commit)}</code></div>` : ''}
      ${result.message ? `<div class="note">${esc(result.message)}</div>` : ''}` : '';
  return `<h3>Factory source session</h3>
    ${attached ? '<div class="note">Runtime output is in the Factory terminal.</div>'
      : '<div class="note">Start a source session in Factory, then attach with the session ID it prints.</div>'}
    <div role="status">${status}${stale ? '<div class="note">Showing the last available status.</div>' : ''}
      ${factorySessionValidation(result, attached, stale)}
      ${busy ? '<div class="note">Reading the Factory session…</div>' : ''}
      ${error ? `<div class="note">${esc(error)}</div>` : ''}</div>
    ${actions} ${preview}`;
}

function factorySessionBlock() {
  return `<div class="block" id="factorySourceSession">${factorySessionContents()}</div>`;
}

function refreshFactorySessionBlock() {
  if (A.active !== 'special:build') return;
  const block = $('#factorySourceSession');
  if (block) block.innerHTML = factorySessionContents();
}

function updateFactorySessionView(view, result) {
  view.error = result.unavailable || null;
  view.stale = Boolean(view.result && result.unavailable);
  if (result.reattach) view.attached = false;
  if (result.manualRefresh !== undefined) view.manualRefresh = result.manualRefresh; // known even when the read failed (no result yet)
  if (!result.unavailable) {
    view.result = result;
    view.attached = true;
  } else if (result.attached) view.attached = true; // main holds the session; only this read failed, so Refresh and Detach stay
}

/* The open action's reply: the refreshed snapshot is always applied, then the browser-action error shows beside it. */
function applyFactorySessionOpen(view, response) {
  if (!response.snapshot) { if (response.unavailable) updateFactorySessionView(view, response); return; }
  updateFactorySessionView(view, response.snapshot);
  if (!response.snapshot.unavailable && response.unavailable) view.error = response.unavailable;
}

async function pollFactorySession(manual) {
  const view = factorySessionView;
  if (!view.attached || view.busy) return;
  if (view.polling) { if (manual) view.queued = true; return; } // a Refresh during an automatic poll gets one fresh read after it
  view.polling = true;
  const previous = JSON.stringify([view.result, view.error]);
  if (manual) {
    view.busy = true;
    refreshFactorySessionBlock();
  }
  try { updateFactorySessionView(view, await host.factorySessionStatus()); }
  catch { updateFactorySessionView(view, { unavailable: 'Could not read Factory session status. Try refreshing.' }); }
  if (manual) view.busy = false; // only a manual poll set it; a background poll must not release an Open or Attach in flight
  view.polling = false;
  if (view === factorySessionView && (manual || JSON.stringify([view.result, view.error]) !== previous)) refreshFactorySessionBlock();
  if (view === factorySessionView && view.queued) { view.queued = false; return pollFactorySession(true); }
}

async function attachFactorySession() {
  const view = factorySessionView;
  const supplied = await askText('Session ID from Factory');
  if (view !== factorySessionView || supplied == null) return;
  const id = supplied.trim();
  if (!/^[a-f0-9]{32}$/.test(id)) {
    view.error = 'Use the 32-character session ID printed by Factory.';
    return refreshFactorySessionBlock();
  }
  view.busy = true;
  view.error = null;
  refreshFactorySessionBlock();
  try {
    const result = await host.factorySessionAttach(id);
    if (!result.canceled) {
      // Main has replaced any earlier attachment, so none of its snapshot (or its refresh mode) may stand in for this one.
      for (const key of ['attached', 'result', 'error', 'stale', 'manualRefresh', 'queued']) delete view[key];
      updateFactorySessionView(view, result);
    }
  } catch { view.error = 'Could not attach to Factory. Try again.'; }
  view.busy = false;
  if (view === factorySessionView) refreshFactorySessionBlock();
}

document.addEventListener('click', async event => {
  const action = event.target.closest('button[data-factory-session]')?.dataset.factorySession;
  const view = factorySessionView;
  if (action === 'attach') return attachFactorySession();
  if (action === 'refresh') return pollFactorySession(true);
  if (action === 'detach') {
    resetFactorySessionView();
    refreshFactorySessionBlock();
    await host.factorySessionDetach();
  }
  if (action === 'open') {
    view.busy = true;
    refreshFactorySessionBlock();
    let response;
    try { response = await host.factorySessionOpen(); }
    catch { response = { unavailable: 'Could not open the Factory runtime.' }; }
    applyFactorySessionOpen(view, response);
    view.busy = false;
    if (view === factorySessionView) refreshFactorySessionBlock();
  }
});

setInterval(() => {
  const { result, attached, manualRefresh } = factorySessionView;
  // An attached session with no snapshot yet (the first read failed) keeps retrying; `dotnet run` stays manual.
  if (A.active === 'special:build' && attached && !manualRefresh && (!result || ['starting', 'ready'].includes(result.status))) {
    pollFactorySession(false);
  }
}, 5000);
