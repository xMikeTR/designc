/* designc desktop: changes (C1). Classic script after gitview.js, shares the renderer's global scope with app.js.
   A change is a git branch of the registry (change/<id>) with one record, changes/<id>.yaml, holding work units. The rules
   are in change.js; this file reads the records (the open branch from disk, the others through git show), draws the
   status bar chip and the Design sidebar section, and runs Start change, Add to change and the switch. Every write is a
   button the person pressed: the record is written, staged and committed by these functions, never edited by hand. */
const CH = { open: [], others: [], current: null, sel: null, sig: '' };

const changeUnitText = u => Change.unitText(u);
const parseChange = text => { try { const o = jsyaml.load(text); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
const changeCtx = () => ({
  requirements: (A.requirements || []).map(r => String(r.id)),
  items: A.work ? A.work.map(i => String(i.id)) : undefined,
  others: CH.others,
});
const changeGitReady = () => !!(G.state && G.state.repo && G.state.trusted && !G.state.error);

// Re-read every change record. Called by gitRefresh, so the chip and the sidebar follow the branch.
async function loadChanges() {
  const s = G.state || {};
  let others = [], current = null;
  if (changeGitReady()) {
    const cur = Change.idOfBranch(s.branch);
    const recs = await host.gitChangeRecords();
    for (const f of Array.isArray(recs) ? recs : []) {
      const rec = parseChange(f.text);
      if (rec && f.branch !== s.branch) others.push(rec);
    }
    if (cur) {
      const rec = parseChange(await readText(`changes/${cur}.yaml`));
      current = { id: cur, branch: s.branch, path: `changes/${cur}.yaml`, rec, missing: !rec };
    }
  }
  // Assigned together after the awaits, so an overlapping refresh never draws a half-loaded state.
  CH.others = others; CH.current = current;
  CH.open = [...(current && current.rec ? [current.rec] : []), ...others].filter(r => Change.read(r).status === 'open');
  const sig = JSON.stringify([current && [current.id, current.rec && Change.unitsOf(current.rec).map(Change.unitKey)], CH.open.map(r => [Change.read(r).id, Change.unitsOf(r).length])]);
  const moved = sig !== CH.sig; CH.sig = sig;
  if (moved && A.activity === 'design') renderSidebar();
}

// The open change's record as the rest of the code reads it, or null.
const changeNow = () => (CH.current && CH.current.rec ? Change.read(CH.current.rec) : null);

// The text of the branch button: `⎇ change/<id> · N units` on a change branch, else null (gitStatusButton keeps its own).
function changeChipText() {
  const c = changeNow(); if (!c) return null;
  return `⎇ ${CH.current.branch} · ${plural(Change.unitsOf(CH.current.rec).length, 'unit')}`;
}
const changeHasOpen = () => !!(CH.current || CH.open.length);

// ---------------------------------------------------------------- switching
const changeRepoNote = () => {
  const top = G.state.top, here = A.root.root;
  return top && top !== here ? `the git repository at ${top}, which holds this registry (${A.root.name}) and everything beside it` : `the git repository at ${here}`;
};

async function changeSwitch(branch) {
  if (!changeGitReady() || branch === G.state.branch) return;
  if (dirtyBuffers()) return toast('Save or close your unsaved edits before switching.', 'warning');
  const n = (G.state.files || []).length;
  if (n) return toast(`Commit or stash your ${plural(n, 'changed file')} first (Source control). Switching needs a clean tree.`, 'warning');
  G.busy = true;
  const r = await host.gitSwitch(branch);
  G.busy = false;
  if (r && r.error) { toast(`Switch to ${branch}: ${r.error}`, 'warning'); return gitRefresh(); }
  await onFolder(A.root); showActivity('design');
  toast(`Switched to ${branch}.`);
}

// The status bar quick-pick: main (the branch a change started from) and every open change. Picking one switches.
async function changePick() {
  if (!changeGitReady()) return;
  const here = G.state.branch, names = new Set((G.branches || []).map(b => b.name));
  const bases = [...new Set(['main', ...(changeNow() ? [changeNow().base] : [])])].filter(b => names.has(b));
  const opts = [
    ...bases.map(b => ({ label: `⎇ ${b}${b === here ? ' (current)' : ''}`, value: b })),
    ...CH.open.map(r => { const c = Change.read(r), br = Change.branchOf(c.id); return { label: `⎇ ${br} · ${plural(Change.unitsOf(r).length, 'unit')}${br === here ? ' (current)' : ''}`, value: br }; }).filter(o => names.has(o.value)),
    { label: 'Source control…', value: '\0scm' },
  ];
  const pick = await askChoice(`Switch branch. This moves ${changeRepoNote()}, not only this registry. It needs a clean tree.`, opts);
  if (pick == null) return;
  if (pick === '\0scm') { showActivity('scm'); return gitRefresh(); }
  return changeSwitch(pick);
}

// ---------------------------------------------------------------- writing the record
const changeStageCommit = async (paths, message) => {
  const s = await host.gitStage(paths); if (s.error) return s;
  return host.gitCommit(message);
};

// Start change: a branch, its record and the ledger line. `unit` is the first unit, {kind, id}.
async function changeStart(unit) {
  if (!changeGitReady()) return toast('Trust this folder and use a git repository first: a change is a git branch of the registry.', 'warning');
  const s = G.state;
  if (!s.branch) return toast('Switch to a branch first: a change starts from a branch.', 'warning');
  if (CH.current) return toast(`You are on ${CH.current.branch}. Add to it, or switch to main to start another change.`, 'warning');
  if (dirtyBuffers()) return toast('Save or close your unsaved edits first.', 'warning');
  if ((s.files || []).length) return toast(`Commit or stash your ${plural(s.files.length, 'changed file')} first (Source control): a change starts from a clean tree.`, 'warning');
  const held = Change.holderOf(unit, CH.open);
  if (held) return toast(`${changeUnitText(unit)} is already in the open change ${held}.`, 'warning');
  const suggest = String(unit.id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const name = await askText('Name this change (lowercase letters, digits and hyphens). It becomes the branch change/<name>.', suggest); if (name == null) return;
  const id = name.trim();
  const rec = { id, base: s.branch, units: [{ [unit.kind]: unit.id }], status: 'open' };
  const bad = Change.validate(rec, { ...changeCtx(), others: CH.open });
  if (bad.length) return toast(bad[0], 'warning');
  if ((G.branches || []).some(b => b.name === Change.branchOf(id))) return toast(`The branch ${Change.branchOf(id)} exists already. Pick another name.`, 'warning');
  const b = await host.gitBranch(Change.branchOf(id));
  if (b.error) return toast(`Start change: ${b.error}`, 'warning');
  await host.write(`changes/${id}.yaml`, Change.toYaml(rec));
  const c = await changeStageCommit([`changes/${id}.yaml`], `Start change ${id}`);
  if (c.error) { toast(`Start change: the branch ${Change.branchOf(id)} is made, but its record was not committed (${c.error}). Commit changes/${id}.yaml in Source control.`, 'error'); return gitRefresh(); }
  await recordEvent('change_started', { change: id, base: s.branch, commit: c.hash });
  // The ledger line is on the branch too, so the tree is clean and switching away works at once. A ledger that git ignores stays out.
  await changeStageCommit([ledgerFileFor('change_started')], `Record change ${id} started`);
  await onFolder(A.root); showActivity('design');
  toast(`Started ${Change.branchOf(id)} with ${changeUnitText(unit)}.`);
}

// Add to change: one unit appended to the open change's record and committed on its branch.
async function changeAdd(unit) {
  const cur = changeNow();
  if (!changeGitReady() || !cur) return toast('Open a change first: Start change, or switch to one.', 'warning');
  if ((G.state.files || []).some(f => f.index !== '.' && f.index !== '?')) return toast('Commit or unstage what is staged first (Source control): adding to a change commits its record.', 'warning');
  if (Change.unitsOf(CH.current.rec).some(u => Change.unitKey(u) === Change.unitKey(unit))) return toast(`${changeUnitText(unit)} is already in ${CH.current.branch}.`, 'warning');
  const held = Change.holderOf(unit, CH.open, cur.id);
  if (held) return toast(`${changeUnitText(unit)} is already in the open change ${held}.`, 'warning');
  const next = Change.withUnit(CH.current.rec, unit);
  const bad = Change.validate(next, changeCtx());
  if (bad.length) return toast(bad[0], 'warning');
  if (dirtyBuffers() && (A.buffers.get(CH.current.path) || {}).dirty) return toast(`${CH.current.path} has unsaved edits. Save or close it first.`, 'warning');
  await host.write(CH.current.path, Change.toYaml(next));
  const c = await changeStageCommit([CH.current.path], `Add ${changeUnitText(unit)} to change ${cur.id}`);
  if (c.error) toast(`Add to change: the record is written but not committed (${c.error}). Commit ${CH.current.path} in Source control.`, 'error');
  else toast(`Added ${changeUnitText(unit)} to ${CH.current.branch}.`);
  CH.sel = Change.unitKey(unit);
  await gitRefresh();
}

// Which requirements or items can still join: not in any open change.
const changeCandidates = kind => (kind === 'requirement' ? (A.requirements || []) : (A.work || []))
  .filter(x => !Change.holderOf({ kind, id: String(x.id) }, CH.open) && !(CH.current && CH.current.rec && Change.unitsOf(CH.current.rec).some(u => u.kind === kind && u.id === String(x.id))));

async function changePickUnit(kind) {
  const c = changeCandidates(kind);
  if (!c.length) return toast(`No ${kind} is free: each one is already in an open change.`, 'warning');
  const id = await askChoice(`Add which ${kind} to ${CH.current.branch}?`, c.map(x => ({ label: `${x.id}${x.title ? ` · ${trunc(String(x.title), 40)}` : ''}`, value: String(x.id) })));
  if (id != null) return changeAdd({ kind, id });
}

// ---------------------------------------------------------------- the buttons
// On a requirement row and on a work card: Start change when none is open, Add to change when one is.
function changeButton(kind, id, cls = 'lnk') {
  if (!changeGitReady()) return '';
  const unit = { kind, id: String(id) };
  const cur = changeNow();
  const where = Change.holderOf(unit, CH.open, cur ? cur.id : null);
  if (cur && Change.unitsOf(CH.current.rec).some(u => Change.unitKey(u) === Change.unitKey(unit))) return `<span class="tag pass" title="In ${esc(CH.current.branch)}">in change</span>`;
  if (where) return `<span class="tag" title="This ${kind} is in the open change ${esc(where)}">in ${esc(where)}</span>`;
  if (cur) return `<button class="${cls}" data-chg="add" data-kind="${esc(kind)}" data-id="${esc(unit.id)}" title="Add this ${kind} to ${esc(CH.current.branch)}">Add to change</button>`;
  return `<button class="${cls}" data-chg="start" data-kind="${esc(kind)}" data-id="${esc(unit.id)}" title="Start a change: a branch of the registry that holds this ${kind} and more, sent off as one handover">Start change</button>`;
}

// The Design sidebar, top: the open change's units, each with its state, and the existing requirement flow for the selected one.
function changeSection() {
  const c = changeNow(); if (!c) return '';
  const units = Change.unitsOf(CH.current.rec);
  const problems = Change.validate(CH.current.rec, changeCtx());
  const stateOf = u => {
    if (u.kind === 'item') { const it = (A.work || []).find(i => String(i.id) === u.id); return it ? (workStates()[it.id] || 'backlog') : 'missing'; }
    const r = (A.requirements || []).find(x => String(x.id) === u.id); if (!r) return 'missing';
    const f = Flow.of(flowState(r)); return `${f.index} of ${f.total} steps`;
  };
  const titleOf = u => { const x = (u.kind === 'item' ? A.work || [] : A.requirements || []).find(y => String(y.id) === u.id); return x ? x.title || '' : ''; };
  const sel = units.find(u => Change.unitKey(u) === CH.sel) || units[0];
  const rows = units.map((u, i) => `<div class="item" data-chg="select" data-key="${esc(Change.unitKey(u))}" data-chg-unit="${esc(Change.unitKey(u))}" ${sel && sel === u ? 'aria-current="true"' : ''}>
      <div class="l1"><span class="id">${i + 1}. ${esc(u.id)}</span><span class="tag">${esc(u.kind)}</span><span class="tag ${stateOf(u) === 'missing' ? 'open' : ''}">${esc(stateOf(u))}</span></div>
      <div class="l2">${esc(titleOf(u))}</div></div>`).join('') || '<div class="hint">No units yet. Add a requirement or an item.</div>';
  const flow = sel && sel.kind === 'requirement' && (A.requirements || []).some(r => String(r.id) === sel.id) ? `<div class="hint">${esc(sel.id)}, step by step</div>${flowHtml(sel.id)}` : '';
  const body = `<div class="hint">${esc(CH.current.branch)}, from <b>${esc(c.base)}</b>. Units build in this order. Committed on the branch; switch with the branch button in the status bar.</div>
    ${problems.length ? `<div class="note" style="color:var(--warn)"><ul>${problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
    ${rows}
    <div class="hint" style="display:flex;gap:6px"><button class="btn" data-chg="addreq">Add requirement</button><button class="btn" data-chg="additem">Add item</button></div>${flow}`;
  return section('change', `Change · ${CH.current.branch.slice(7)} (${units.length})`, body);
}

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-chg],[data-git="changes"]'); if (!t) return;
  if (t.dataset.git === 'changes') return changePick();
  const k = t.dataset.chg, unit = { kind: t.dataset.kind, id: t.dataset.id };
  if (k === 'start') return changeStart(unit);
  if (k === 'add') return changeAdd(unit);
  if (k === 'addreq') return changePickUnit('requirement');
  if (k === 'additem') return changePickUnit('item');
  if (k === 'select') { CH.sel = t.dataset.key; return renderSidebar(); }
});
