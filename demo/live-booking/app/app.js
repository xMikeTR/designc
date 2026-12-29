'use strict';
const byId = id => document.getElementById(id);
// A single fictional operation. Repeating it exercises the guard's one-use rule.
const booking = { tool: 'commit', operation: 'Booking1', argsHash: 'a'.repeat(64) };
let guard;

function show(stage, message) {
  byId('stage').textContent = stage;
  byId('notice').textContent = message;
}

function record(kind, title, detail) {
  const event = document.createElement('li');
  event.dataset.kind = kind;
  const label = document.createElement('b');
  label.textContent = title;
  const text = document.createElement('span');
  text.textContent = detail;
  event.append(label, text);
  byId('events').append(event);
}

function allowDecision(enabled) {
  byId('approve').disabled = byId('deny').disabled = !enabled;
}

function stopForStepBudget(title) {
  const message = 'The guard reached its step budget. Reset to start over.';
  show('Step budget reached', message);
  record('bad', title, message);
  byId('request').disabled = true;
  allowDecision(false);
}

function reset() {
  guard = window.bookingGuard.createGuard({ policy: () => true });
  guard.dispatch({ type: 'transition', event: 'plan' });
  byId('events').replaceChildren();
  byId('request').disabled = false;
  byId('request').textContent = 'Try booking';
  allowDecision(false);
  show('Ready to start', 'Try booking before giving approval. No ticket will be issued.');
}

function request() {
  const result = guard.dispatch({ type: 'invoke', ...booking });
  if (result.ok) {
    show('Authorized', 'Try the same booking again to test whether approval can be reused.');
    record('ok', 'Booking authorized', 'The guard consumed the one-time approval.');
    byId('request').textContent = 'Replay booking';
  } else if (result.reason === 'approval_required') {
    show('Blocked', 'A human must approve this booking. Choose Approve or Deny.');
    record('bad', 'Booking blocked', 'No matching approval.');
    allowDecision(true);
    byId('request').disabled = true;
  } else {
    if (result.reason === 'step_budget') return stopForStepBudget('Request rejected');
    const replay = result.reason === 'operation_used';
    const message = replay ? 'This booking was already authorized.' : result.reason;
    show(replay ? 'Replay blocked' : 'Blocked', message + ' Reset to start over.');
    record('bad', 'Request rejected', message);
    byId('request').disabled = true;
    allowDecision(false);
  }
}

function decide(grant) {
  const result = guard.approval({ type: grant ? 'grant' : 'deny', ...booking });
  if (result.reason === 'step_budget') return stopForStepBudget('Decision rejected');
  if (!result.ok) return show('Blocked', result.reason);
  allowDecision(false);
  byId('request').disabled = false;
  const label = grant ? 'Approved' : 'Denied';
  record(grant ? 'ok' : 'info', label, 'Human decision recorded for this booking.');
  show(label, 'Try booking again to see the guard apply your decision.');
}

reset();
byId('reset').onclick = reset;
byId('request').onclick = request;
byId('approve').onclick = () => decide(true);
byId('deny').onclick = () => decide(false);

if (window.parent !== window) {
  // The sandboxed designc preview can display a draft, never edit the proposed policy.
  byId('change').closest('.factory').hidden = true;
  let latest = 0;
  window.addEventListener('message', event => {
    const d = event.data;
    if (event.source !== parent || d?.type !== 'designc-mockup' || d.spec?.screen !== 'flight' ||
        (d.revision !== undefined && (!Number.isSafeInteger(d.revision) || d.revision <= latest)) ||
        !['pending', 'approved', 'denied'].includes(d.state)) return;
    const revision = d.revision; // absent on a relay that predates revisions: treated as latest, never acknowledged
    if (revision !== undefined) latest = revision;
    byId('headline').textContent = d.spec.slots.header[0].props.title;
    reset();
    request();
    if (d.state !== 'pending') {
      decide(d.state === 'approved');
      request();
    }
    if (revision !== undefined) parent.postMessage({ type: 'mockup-rendered', state: d.state, revision }, '*');
  });
} else {
  const change = byId('change');
  const apply = byId('apply');
  const badge = byId('check');
  const appliedRevision = window.bookingGuard.appliedRevision ?? 0;
  const labels = { pending: 'Pending', running: 'Running', passed: 'Passed', failed: 'Failed',
    stale: 'Stale', could_not_run: 'Could not run', offline: 'Offline' };
  let generation = 0;
  let displayed;
  let waitFor = 0;
  let timer;
  let busy = false;
  let reloading = false;

  function displayMessage(id, message) {
    const element = byId(id);
    if (element.textContent !== message) element.textContent = message;
    element.hidden = !message;
  }

  function canChange(row) {
    return ['passed', 'failed'].includes(row?.status) && ['human', 'none'].includes(row.approval);
  }

  function canApply(row) {
    return row?.status === 'passed' && row.canApply === true && row.revision > appliedRevision
      && typeof row.modelRevision === 'string' && typeof row.inputHash === 'string';
  }

  function updateButtons() {
    change.disabled = busy || !canChange(displayed);
    apply.disabled = busy || !canApply(displayed);
  }

  function shortDigest(digest) {
    return digest ? ' · ' + digest.slice(0, 8) : '';
  }

  function render(row) {
    const waiting = row && (row.revision ?? 0) < waitFor;
    const status = waiting ? 'pending' : row?.status ?? 'offline';
    const revision = waiting ? null : row?.revision;
    displayed = row && { ...row, status };
    badge.dataset.state = status;
    badge.textContent = labels[status] || 'Unknown';
    byId('revision').textContent = revision == null
      ? 'Awaiting check result' : 'Check revision ' + revision + shortDigest(row.modelRevision);
    byId('active-revision').textContent = 'Active guard · ' + (appliedRevision
      ? 'revision ' + appliedRevision + shortDigest(row?.appliedModelRevision) : 'Startup');
    displayMessage('check-message', waiting ? 'Waiting for a check of the updated rule.'
      : row?.message ?? (status === 'offline' ? 'The booking status is unavailable.' : ''));
    change.textContent = { human: 'Remove approval rule', none: 'Restore approval rule' }[row?.approval]
      || 'Approval rule unavailable';
    apply.textContent = revision == null ? 'Apply revision' : 'Apply revision ' + revision;
    updateButtons();
  }

  function reload() {
    reloading = true;
    busy = true;
    updateButtons();
    reset();
    byId('request').disabled = byId('reset').disabled = true;
    show('Loading guard', 'Loading the applied revision. Booking approvals have been cleared.');
    window.location.reload();
  }

  async function readStatus(current) {
    try {
      const response = await fetch('/status', { cache: 'no-store' });
      if (!response.ok) throw Error('Status unavailable');
      const row = await response.json();
      if (current !== generation) return null;
      if (row.appliedRevision > appliedRevision) {
        reload();
        return null;
      }
      render(row);
      return displayed;
    } catch {
      if (current === generation) render(null);
      return null;
    }
  }

  async function changeApproval(row, selected) {
    displayMessage('change-error', '');
    if (!canChange(row) || row.approval !== selected.approval || row.revision !== selected.revision) {
      return displayMessage('change-error', 'The approval rule changed. Review the current check and try again.');
    }
    try {
      const { revision, modelRevision, inputHash } = selected;
      const response = await fetch('/change', {
        method: 'POST', headers: { 'X-Demo': 'booking', 'Content-Type': 'application/json' },
        mode: 'same-origin', redirect: 'error',
        body: JSON.stringify({ revision, modelRevision, inputHash, from: row.approval, approval: row.approval === 'human' ? 'none' : 'human' }),
      });
      if (response.status === 403) {
        displayMessage('change-error', 'Rule change refused (403). Use the local URL printed in the desktop terminal.');
      } else if (!response.ok) {
        displayMessage('change-error', 'Rule change failed (HTTP ' + response.status + '). Check the desktop demo session.');
      } else {
        const result = await response.json();
        if (!['human', 'none'].includes(result.approval)) throw Error('Unexpected change response');
        waitFor = row.revision + 1;
      }
    } catch {
      displayMessage('change-error', 'Could not confirm the rule change. Check the current rule in the desktop demo.');
    }
  }

  async function applyRevision(row, selected) {
    displayMessage('apply-error', '');
    const { revision, modelRevision, inputHash } = selected;
    if (!canApply(row) || row.revision !== revision || row.modelRevision !== modelRevision || row.inputHash !== inputHash) {
      return displayMessage('apply-error', 'The check changed. Review the latest result before applying.');
    }
    try {
      const response = await fetch('/apply', {
        method: 'POST', headers: { 'X-Demo': 'booking', 'Content-Type': 'application/json' },
        mode: 'same-origin', redirect: 'error', body: JSON.stringify({ revision, modelRevision, inputHash }),
      });
      if (response.status === 409) {
        displayMessage('apply-error', 'Apply refused (409). Review the latest check and try again.');
      } else if (response.status === 403) {
        displayMessage('apply-error', 'Apply refused (403). Use the local URL printed in the desktop terminal.');
      } else if (!response.ok) {
        displayMessage('apply-error', 'Apply failed (HTTP ' + response.status + '). Check the desktop demo session.');
      } else {
        const result = await response.json();
        if (result.appliedRevision !== revision) throw Error('Unexpected apply response');
        reload();
      }
    } catch {
      displayMessage('apply-error', 'Could not confirm the apply request. Check the active revision before trying again.');
    }
  }

  async function refresh(action) {
    if (busy || reloading) return;
    clearTimeout(timer);
    const current = ++generation;
    const selected = displayed;
    busy = Boolean(action);
    updateButtons();
    try {
      const row = await readStatus(current);
      if (!action || reloading) return;
      await action(row, selected);
      if (!reloading && (action === changeApproval || action === applyRevision)) await readStatus(current);
    } finally {
      if (current === generation && !reloading) {
        busy = false;
        updateButtons();
        timer = setTimeout(refresh, 500);
      }
    }
  }

  function bookingAction(action) {
    return () => refresh(row => {
      if (row) action();
      else show('Guard status unavailable', 'Try again when the booking status is available.');
    });
  }

  byId('reset').onclick = bookingAction(reset);
  byId('request').onclick = bookingAction(request);
  byId('approve').onclick = bookingAction(() => decide(true));
  byId('deny').onclick = bookingAction(() => decide(false));
  change.onclick = () => refresh(changeApproval);
  apply.onclick = () => refresh(applyRevision);
  refresh();
}
