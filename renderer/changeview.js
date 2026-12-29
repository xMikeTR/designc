/* designc desktop: changes (C1). Classic script after gitview.js, shares the renderer's global scope with app.js.
   A change is a git branch of the registry (change/<id>) with one record, changes/<id>.yaml, holding work units. The rules
   are in change.js; this file reads the records (the open branch from disk, the others through git show), draws the
   status bar chip and the Design sidebar section, and runs Start change, Add to change and the switch. Every write is a
   button the person pressed: the record is written, staged and committed by these functions, never edited by hand. */
const CH = { open: [], others: [], current: null, sel: null, sig: '', focus: null, hide: false, diff: null, card: null, pendingSel: false, pm: null, pmSig: '', approved: new Set() };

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
  let others = [], current = null, pm = null;
  if (changeGitReady()) {
    // A rebase stopped on a conflict leaves HEAD detached; git remembers the branch, so the change stays open and Abort stays reachable.
    const rb = await host.gitRebaseState();
    const branch = s.branch || (rb && rb.inProgress ? rb.branch : null);
    const cur = Change.idOfBranch(branch);
    const recs = await host.gitChangeRecords(), mine = [];
    for (const f of Array.isArray(recs) ? recs : []) {
      const rec = parseChange(f.text);
      if (!rec) continue;
      if (f.branch !== branch) others.push(rec); else mine.push(rec);
    }
    if (cur) {
      const rec = parseChange(await readText(`changes/${cur}.yaml`)) || mine[0] || null;
      current = { id: cur, branch, path: `changes/${cur}.yaml`, rec, missing: !rec };
      pm = await premergeRead(Change.read(rec), branch, rb);
    }
  }
  // Assigned together after the awaits, so an overlapping refresh never draws a half-loaded state.
  CH.others = others; CH.current = current; CH.diff = null; CH.pm = pm;
  CH.open = [...(current && current.rec ? [current.rec] : []), ...others].filter(r => Change.read(r).status === 'open');
  const sig = JSON.stringify([current && [current.id, current.rec && Change.unitsOf(current.rec).map(Change.unitKey)], CH.open.map(r => [Change.read(r).id, Change.unitsOf(r).length]), pm]);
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
  await changeCommitLedger();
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
  // Main as the rest of the app finds it: the local branch, else origin's (switching to that one makes the local branch).
  const bases = BaseRef.pickable({ branches: G.branches, remotes: G.remotes }, ['main', ...(changeNow() ? [changeNow().base] : [])], here);
  const opts = [
    ...bases.map(b => ({ label: `⎇ ${b.name}${b.current ? ' (current)' : b.remote ? ' (from origin)' : ''}`, value: b.name })),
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
  return host.gitCommit(message, paths);
};

// A commit or an agent turn appends to ledger/*.jsonl, which would leave the tree "dirty" for every guard below.
// When ledger files are the only changes, commit them (append-only, merge=union) so the guard sees a clean tree.
async function changeCommitLedger() {
  const files = G.state.files || [];
  if (!Change.onlyLedgerChanges(files)) return;
  const c = await changeStageCommit(files.map(f => f.path), 'Record ledger');
  if (c && c.error) return;
  await gitRefresh();
}

// Whether Start change can run now, before anything is written. Returns a message when it cannot, else null. `except` lists path
// prefixes the caller commits itself first (a mockups folder, a requirement stub), so they do not count as dirty.
async function changeCanStart(unit, { except = [] } = {}) {
  if (!changeGitReady()) return 'Trust this folder and use a git repository first: a change is a git branch of the registry.';
  if (!G.state.branch) return 'Switch to a branch first: a change starts from a branch.';
  if (CH.current) return `You are on ${CH.current.branch}. Add to it, or switch to main to start another change.`;
  if (dirtyBuffers()) return 'Save or close your unsaved edits first.';
  const held = unit ? Change.holderOf(unit, CH.open) : null;
  if (held) return `${changeUnitText(unit)} is already in the open change ${held}.`;
  await gitRefresh();
  const other = (G.state.files || []).filter(f => !/^ledger\//.test(f.path) && !except.some(x => f.path === x || f.path.startsWith(x.endsWith('/') ? x : `${x}/`)));
  if (other.length) return `Commit or stash your ${plural(other.length, 'changed file')} first (Source control): a change starts from a clean tree.`;
  return null;
}

// Start change: a branch, its record and the ledger line. `unit` is the first unit, {kind, id}.
async function changeStart(unit, opts = {}) {
  const why = await changeCanStart(unit); if (why) return toast(why, 'warning');
  await changeCommitLedger();
  if ((G.state.files || []).length) return toast(`Commit or stash your ${plural(G.state.files.length, 'changed file')} first (Source control): a change starts from a clean tree.`, 'warning');
  const s = G.state;
  const suggest = opts.suggest || String(unit.id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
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
  return { id, branch: Change.branchOf(id) };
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
  return `<button class="${cls}" data-chg="start" data-kind="${esc(kind)}" data-id="${esc(unit.id)}" title="Start a change: a branch of the registry that holds this ${kind} and more, sent as one handover (Send off)">Start change</button>`;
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
    <div class="hint" style="display:flex;gap:6px"><button class="btn" data-chg="addreq">Add requirement</button><button class="btn" data-chg="additem">Add item</button></div>${flow}${premergeHtml()}`;
  return section('change', `Change · ${CH.current.branch.slice(7)} (${units.length})`, body);
}

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-chg],[data-git="changes"]'); if (!t) return;
  if (t.dataset.git === 'changes') return changePick();
  const k = t.dataset.chg, unit = { kind: t.dataset.kind, id: t.dataset.id };
  if (k === 'start') return changeStart(unit);
  if (k === 'add') return changeAdd(unit);
  if (k === 'addreq') return changePickUnit('requirement');
  if (k === 'additem' || k === 'addunit') return changePickUnit('item');
  if (k === 'select') { CH.sel = t.dataset.key; renderSidebar(); return chgFocus(t.dataset.key); }
  if (k === 'hide' || k === 'show') { CH.hide = k === 'hide'; return renderCodemap(); }
  if (k === 'unfocus') { CH.focus = null; return renderCodemap(); }
  if (k === 'touch') return chgTouch();
  if (k === 'approve') return premergeApprove();
  if (k === 'draft-checks') return draftChecks();
  if (k === 'diverge') return premergeDiverge(t.dataset.scenario, (t.dataset.reqs || '').split(',').filter(Boolean));
  if (k === 'rebase') return premergeRebase();
  if (k === 'rebase-abort') return premergeAbort();
  if (k === 'sendoff') return changeSendoff();
  if (k === 'bring-main') return changeBringInMain();
  if (k === 'fs-refresh') return changeCheckFactory();
  if (k === 'approve-pr') return changeApproveOnPr();
  if (k === 'pr-approval-check') { CH.prAppr = null; return renderSidebar(); }
  if (k === 'fs-copy') { const el = t.closest('[data-fs-resume]'); const txt = el && el.querySelector('code') ? el.querySelector('code').textContent : ''; return navigator.clipboard.writeText(txt).then(() => toast('Resume command copied.'), () => toast('Could not copy. Select the command and copy it by hand.', 'warning')); }
  if (k === 'open-file') return openFile(t.dataset.file);
});

// ---------------------------------------------------------------- the change on the code map (C2)
// With a change open the code map draws the change layer: the union of every unit's landing (solid yellow, tagged with the unit; a
// unit with nothing placed shows its likely boxes), the design diff against the base (yellow fill, removed struck through) and the
// affected boxes (faint dotted outline: the blast radius of the touched ones). landingview.js calls these hooks; nothing here
// edits A.asbuilt, A.asbuiltFull or A.facts. The only write is the "Touches" button, through the landing writer.
const chgActive = () => !!(changeNow() && !CH.hide && A.active === 'special:codemap' && A.asbuilt && A.cmLevel !== 'ui' && A.cmLevel !== 'data' && !(typeof rlActive === 'function' && rlActive()));
const chgDiffTotal = d => (d ? d.summary.added + d.summary.removed + d.summary.changed + d.summary.relsAdded + d.summary.relsRemoved + d.summary.relsChanged : 0);

// main's model (git show <base>:<model>) against the branch's, read once per branch state. Asks git for the base's hash (show takes a
// full hash), reads the model file and every file it includes, then redraws when the answer arrives.
function chgDiffEnsure() {
  const c = changeNow(); if (!c || !A.model) return null;
  const key = `${c.base}|${CH.current.branch}`;
  if (CH.diff && CH.diff.key === key && CH.diff.model === A.model) return CH.diff;
  const mine = CH.diff = { key, model: A.model, diff: null, error: null, pending: true };
  (async () => {
    try {
      const refs = await host.gitRefs(), b = BaseRef.find(refs, c.base);
      if (!b) { mine.error = `The base branch ${c.base} is not here, so the design diff is not drawn.`; return; }
      const files = {}, paths = [A.cfg.model, ...Object.keys(A.modelFiles || {})];
      for (const p of paths) { const r = await host.gitShow(b.hash, p); if (r && r.text != null) files[p] = r.text; }
      if (files[A.cfg.model] == null) { mine.diff = null; return; }
      const r = Landing.designDiff(files[A.cfg.model], A.model, { path: A.cfg.model, resolve: p => files[p] ?? null });
      mine.diff = r.diff; mine.error = r.error;
    } catch (e) { mine.error = `The design diff could not be read: ${(e && e.message) || e}`; }
    finally { mine.pending = false; if (CH.diff === mine && chgActive()) renderCodemap(); if (CH.diff === mine && A.activity === 'design') renderSidebar(); }
  })();
  return mine;
}

// The view model with the change layer on it, or null. Sets lyCache like lyPrepare does for the other layers.
function chgPrepare(view) {
  const idx = lyIndex(), c = changeNow(); if (!idx || !c) return null;
  const cf = Landing.forChange(A.landings, c, A.work || [], A.requirements || []);
  const layer = Landing.layerFor(idx, cf.record, A.cmLevel, view, { scope: A.cmScope });
  const tb = [A.cdrift && A.cdrift.toBuilt, A.drift && A.drift.toBuilt];
  const named = ns => (ns || []).map(n => A.model && Core.resolveElement(A.model, n)).filter(Boolean);
  const likely = new Map();
  for (const k of cf.unplaced) { const u = cf.units.find(x => x.key === k); likely.set(k, Landing.likelyBoxes(idx, named(u.elements), tb, view)); }
  const touched = new Set([...layer.boxes.keys(), ...layer.own.filter(o => !o.notOnMap).map(o => o.parent)]);
  const full = A.asbuiltFull || A.asbuilt;
  const affected = new Set([...Core.affectedSet(full, touched), ...chgDataCodeIds(full)].filter(id => view.elements.has(id)));
  const dd = chgDiffEnsure(), diff = dd && dd.diff, db = Landing.designBoxes(idx, diff, tb, view);
  const pic = Landing.changePicture(layer, { label: CH.current.branch, likely, affected, designIds: db.changed, removedIds: db.removed, designCount: chgDiffTotal(diff) });
  pic.chg = true; pic.focus = CH.focus; pic.cf = cf; pic.diff = diff; pic.diffError = dd && dd.error;
  const m = Landing.augment(view, layer);
  lyCache = { layer, view: m, pic };
  if (CH.pendingSel && CH.focus) { CH.pendingSel = false; const hit = [...pic.tags].find(([, ks]) => ks.includes(CH.focus)); if (hit) A.cmSel = hit[0]; }
  const n = $('[data-rl-count]'); if (n) n.textContent = pic.line;
  return m;
}
function chgStyle(st, e, pic) {
  const on = A.cmSel === e.id, tags = pic.tags.get(e.id), dim = !!(pic.focus && tags && !tags.includes(pic.focus));
  const loud = (x, sw) => (dim ? { ...x, fill: 'var(--chglikely)', stroke: 'var(--chg)', sw: 1.2 } : { ...x, sw });
  if (pic.fresh.has(e.id)) return loud({ ...st, fill: 'var(--chgfill)', stroke: 'var(--chg)', dash: '5 3', note: '', badge: null }, on ? 3 : 2.2);
  if (pic.change.has(e.id)) return loud({ ...st, fill: 'var(--chgfill)', stroke: 'var(--chg)' }, on ? 3.2 : 2.6);
  if (pic.likely.has(e.id)) return loud({ ...st, fill: 'var(--chglikely)', stroke: 'var(--chg)', dash: '2 3' }, 1.6);
  if (pic.removed.has(e.id)) return { ...st, stroke: 'var(--warn)', sw: 2, dash: '6 3', note: 'removed in the design' };
  if (pic.design.has(e.id)) return { ...st, fill: 'var(--chgfill)', stroke: 'var(--chg)', sw: 2, dash: '', note: 'design change' };
  if (pic.affected.has(e.id)) return { ...st, stroke: 'var(--chg)', sw: 1.4, dash: '1 4' };
  return st;
}
// A strike through each box whose design element was removed, and the unit tag on a likely box (a placed box gets its tag from lyDecorate).
function chgDecorate(svg, L) {
  const pic = lyCache.pic; let add = '';
  for (const id of pic.removed) { const r = L.nodes.get(id); if (r) add += `<line data-chg-removed="${esc(id)}" x1="${r.x + 8}" y1="${r.y + r.h / 2}" x2="${r.x + r.w - 8}" y2="${r.y + r.h / 2}" stroke="var(--warn)" stroke-width="2.4"/>`; }
  for (const id of pic.likely) { const r = L.nodes.get(id), tg = pic.tags.get(id); if (r && tg) add += `<text x="${r.x + r.w / 2}" y="${r.y + r.h - 7}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--chg)" data-chg-tag="${esc(tg.join(' '))}" data-chg-likely="${esc(id)}">${esc(tg.map(k => k.replace(/^[a-z]+:/, '')).join(' '))}?</text>`; }
  return add ? svg.replace(/<\/svg>\s*$/, () => add + '</svg>') : svg;
}
function chgBar() {
  if (!changeNow()) return '';
  if (CH.hide) return A.cmLevel === 'ui' || !A.asbuilt ? '' : `<button class="btn" data-chg="show">Show change</button>`;
  if (!chgActive()) return '';
  const foc = CH.focus ? ` <span class="tag" data-chg-focus>${esc(CH.focus.replace(/^[a-z]+:/, ''))}</span> <button class="btn" data-chg="unfocus">Show all units</button>` : '';
  return `<span class="chk" data-rl-bar><i class="lg chg"></i><b data-rl-count>${esc(CH.current.branch)}</b></span><span class="legend"><i class="lg chg"></i>touches <i class="lg chg likely"></i>likely, unit not placed <i class="lg chg new"></i>new · yellow fill: design change · struck: removed · dotted: affected</span>${foc} <button class="btn" data-chg="hide">Hide change</button>`;
}
// Clicking a unit in the sidebar: the code map opens (extracted first) and the unit's part is picked out; the rest is dimmed.
function chgFocus(key) {
  CH.focus = key; CH.pendingSel = true;
  if (!A.asbuilt) return toast('Extract the code map first: the change is drawn over it.', 'warning');
  CH.hide = false;
  if (A.active !== 'special:codemap') openSpecial('special:codemap'); else renderCodemap();
}
// The side panel with a change open: the units, the node picked, the Touches menu, the last write as a diff card, the design diff.
function chgPanel() {
  const c = changeNow(), pic = lyCache && lyCache.pic; if (!c || !pic) return '';
  const idx = lyIndex(), units = Change.unitsOf(CH.current.rec), cf = pic.cf;
  const rows = cf.units.map(u => `<div class="desc" data-chg-row="${esc(u.key)}"><b>${esc(u.id)}</b> <span class="tag">${esc(u.kind)}</span> ${u.placed ? `${u.placed} touch${u.placed === 1 ? '' : 'es'}` : '<span style="color:var(--warn)">nothing placed</span>'}</div>`).join('');
  const own = A.cmSel && lyCache.layer.own.find(o => o.id === A.cmSel);
  const node = own ? own.node : A.cmSel ? Landing.nodeOfBox(idx, A.cmSel) : null;
  const pick = (CH.focus && units.some(u => Change.unitKey(u) === CH.focus)) ? CH.focus : units[0] && Change.unitKey(units[0]);
  const menu = !A.cmSel ? '<div class="muted" data-chg-menu>Select a box to say which unit touches it.</div>'
    : !node ? '<div class="muted" data-chg-menu style="color:var(--warn)">This box has no node of its own (its name is shared): select its component.</div>'
    : `<div data-chg-menu><span class="muted">Node</span> <b>${esc(node)}</b>
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0"><label class="chk">Touches → <select data-chg-pick aria-label="Unit that touches this node">${units.map(u => `<option value="${esc(Change.unitKey(u))}" ${Change.unitKey(u) === pick ? 'selected' : ''}>${esc(u.id)} (${esc(u.kind)})</option>`).join('')}</select></label>
      <input data-chg-what type="text" placeholder="What changes here" aria-label="What changes here" style="flex:1;min-width:0;box-sizing:border-box"><button class="btn" data-chg="touch" data-chg-node="${esc(node)}">Touches</button></div></div>`;
  const card = CH.card ? `<div data-chg-card class="note"><b>${esc(CH.card.file)}</b> now has, for ${esc(CH.card.unit)}:<pre style="margin:4px 0;white-space:pre-wrap">${CH.card.added.map(l => `<div style="color:var(--ok)">+ ${esc(l)}</div>`).join('')}</pre></div>` : '';
  const d = pic.diff, dl = d ? [...d.elements.map(x => `${x.change} ${x.kind} <b>${esc(x.name)}</b>`), ...d.rels.map(x => `${x.change} relationship ${esc(x.label)}`)] : [];
  const design = pic.diffError ? `<div class="desc" style="color:var(--warn)">${esc(pic.diffError)}</div>` : dl.length
    ? `<h4>Design changes vs ${esc(c.base)} (${dl.length})</h4>${dl.map(l => `<div class="desc" data-chg-design>${/^removed/.test(l) ? `<s>${l}</s>` : l}</div>`).join('')}` : '';
  return `<div data-chg-panel><h3>${esc(CH.current.branch)}</h3>${rows}${menu}${card}${design}<hr></div>`;
}
// "Touches": add this node to that unit's landing, through the landing writer (prepareSave: the file is reread, a changed one is not
// overwritten, and the note is the person's). A requirement unit with no layer of its own writes landings/<requirement>.yaml.
async function chgTouch() {
  const node = ($('[data-chg="touch"]') || {}).dataset && $('[data-chg="touch"]').dataset.chgNode, sel = $('[data-chg-pick]'), what = (($('[data-chg-what]') || {}).value || '').trim() || 'changes here';
  if (!node || !sel) return;
  if (/^ref:/.test(node)) return toast('That table belongs to a read-only data source. This repo cannot change it, so it cannot be added to a work unit.', 'warning');
  const unit = Change.unitsOf(CH.current.rec).find(u => Change.unitKey(u) === sel.value); if (!unit) return;
  const t = Landing.unitTarget(A.landings, unit, A.work || []);
  if (!Landing.editable(t.rec)) return toast(`${t.existing.path} was written by an agent. Correct it in the wizard before adding to it.`, 'warning');
  if ((t.rec.changes || []).some(c => c && c.node === node)) return toast(`${Change.unitText(unit)} already touches ${node}.`, 'info');
  const next = Landing.addChange(t.rec, node, what, t.requirement || null);
  let cur = null;
  const file = t.existing ? t.existing.path : Landing.fileFor(t.key);
  try { cur = (await host.exists(file)) ? await host.read(file) : null; }
  catch (e) { return toast(`Could not read the landing file to check it did not change (${(e && e.message) || e}). Nothing was written.`, 'error'); }
  const r = Landing.prepareSave({ draft: next, loadedText: t.existing ? t.existing.text : null, currentText: cur, yaml: jsyaml, file: t.existing ? t.existing.path : null });
  if (!r.ok) return toast(r.error, 'error');
  try { await host.write(r.path, r.text); } catch (e) { return toast(`Could not write ${r.path} (${(e && e.message) || e}).`, 'error'); }
  const had = new Map(); for (const l of String(t.existing ? t.existing.text : '').split('\n')) had.set(l, (had.get(l) || 0) + 1);
  const added = r.text.split('\n').filter(l => { if (!l.trim()) return false; const n = had.get(l) || 0; if (n) { had.set(l, n - 1); return false; } return true; });
  CH.card = { file: r.path, unit: Change.unitText(unit), added };
  await loadLandings(); renderCodemap(); if (A.activity === 'design') renderSidebar();
  toast(`${Change.unitText(unit)} now touches ${node} (${r.path}).`);
}

// ---------------------------------------------------------------- data nodes (C7b)
// A data node (a dbt model, source, seed, snapshot or procedure the code map's data level draws) is a node `data:<project>.<name>`:
// "Touches" writes it to the unit's landing like any node, so C4 (every unit has touches) and C5 (the manifest's touches) count it
// unchanged. What is downstream of a touched node in the data model (Core.dataAffected: a mart that refs a staging model, a procedure
// that calls a model) is affected: the faint dotted outline. Nothing here edits A.facts.
function chgDataState() {
  const c = changeNow(); if (!c || CH.hide || !A.facts || !A.facts.data) return null;
  const cf = Landing.forChange(A.landings, c, A.work || [], A.requirements || []), known = new Set(A.facts.data.nodes.map(n => n.id));
  const touched = new Map();
  for (const u of cf.units) for (const n of u.nodes) if (known.has(n)) { const a = touched.get(n) || []; if (!a.includes(u.key)) a.push(u.key); touched.set(n, a); }
  return { touched, affected: Core.dataAffected(A.facts.data, [...touched.keys()]), cf };
}
// C7c, data to code: the code elements (container and component ids of the full model) that call a touched or affected procedure.
// A link names its container and component as the extractor knew them; each is matched by id, else by name. Empty without data facts.
function chgDataCodeIds(full) {
  const st = full && A.facts && A.facts.data && A.facts.data.links ? chgDataState() : null; if (!st) return new Set();
  const by = ref => { if (!ref) return null; if (full.elements.has(ref)) return ref; const e = [...full.elements.values()].find(x => x.name === ref); return e ? e.id : null; };
  const out = new Set();
  for (const f of Core.dataCallers(A.facts.data, [...st.touched.keys(), ...st.affected])) for (const r of [f.container, f.component]) { const id = by(r); if (id) out.add(id); }
  return out;
}
function chgDataBar() {
  const st = changeNow() && A.asbuilt && A.cmLevel === 'data' ? chgDataState() : null; if (!st) return '';
  return `<span class="chk" data-rl-bar><i class="lg chg"></i><b data-rl-count>${esc(CH.current.branch)}</b> ${st.touched.size} data touch${st.touched.size === 1 ? '' : 'es'} · ${st.affected.size} affected</span><span class="legend"><i class="lg chg"></i>touches · dotted: downstream, affected</span>`;
}
// The side panel at the data level: the units, and Touches for the selected node.
function chgDataPanel(n) {
  const c = changeNow(), st = c ? chgDataState() : null; if (!st) return '';
  const units = Change.unitsOf(CH.current.rec), pick = CH.focus && units.some(u => Change.unitKey(u) === CH.focus) ? CH.focus : units[0] && Change.unitKey(units[0]);
  const rows = st.cf.units.map(u => `<div class="desc" data-chg-row="${esc(u.key)}"><b>${esc(u.id)}</b> <span class="tag">${esc(u.kind)}</span> ${u.placed ? `${u.placed} touch${u.placed === 1 ? '' : 'es'}` : '<span style="color:var(--warn)">nothing placed</span>'}</div>`).join('');
  const mine = n ? st.touched.get(n.id) : null;
  const menu = !n ? '<div class="muted" data-chg-menu>Select a data node to say which unit touches it.</div>'
    : `<div data-chg-menu><span class="muted">Node</span> <b>${esc(n.id)}</b>${mine ? ` <span class="tag" data-chg-touched>touched by ${esc(mine.map(k => k.replace(/^[a-z]+:/, '')).join(', '))}</span>` : st.affected.has(n.id) ? ' <span class="tag" data-chg-affected>affected</span>' : ''}
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0"><label class="chk">Touches → <select data-chg-pick aria-label="Unit that touches this node">${units.map(u => `<option value="${esc(Change.unitKey(u))}" ${Change.unitKey(u) === pick ? 'selected' : ''}>${esc(u.id)} (${esc(u.kind)})</option>`).join('')}</select></label>
      <input data-chg-what type="text" placeholder="What changes here" aria-label="What changes here" style="flex:1;min-width:0;box-sizing:border-box"><button class="btn" data-chg="touch" data-chg-node="${esc(n.id)}">Touches</button></div></div>`;
  const card = CH.card ? `<div data-chg-card class="note"><b>${esc(CH.card.file)}</b> now has, for ${esc(CH.card.unit)}:<pre style="margin:4px 0;white-space:pre-wrap">${CH.card.added.map(l => `<div style="color:var(--ok)">+ ${esc(l)}</div>`).join('')}</pre></div>` : '';
  const aff = [...st.affected].map(id => DataLevel.nodeOf(A.facts.data, id)).filter(Boolean);
  return `<div data-chg-panel><h3>${esc(CH.current.branch)}</h3>${rows}${menu}${card}${aff.length ? `<h4>Affected, downstream (${aff.length})</h4>${aff.map(x => `<div class="evrow" data-cmsel="${esc(x.id)}" data-chg-affected-row><b>${esc(x.name)}</b> <span class="tag">${esc(x.kind)}</span></div>`).join('')}` : ''}<hr></div>`;
}

// ---------------------------------------------------------------- screens and journeys (C6)
// A screen (a UI spec the code map's ui level reads) is a node `ui:<Screen>`: "Touches" writes it to the unit's landing like any node. A
// feature journey that passes a touched screen is a gate of the change (pre-merge blocks on it, and the unit's done needs it); one that
// passes only an affected screen (its container is touched or in the blast radius) is advice. Rules: Landing.screenPicture, Premerge.journeyRows.
// What the change says about each screen: {touched: Map screen -> unit keys, affected: Set, names}. Touched needs only the landings; affected
// needs the code map (the container each screen sits in). `names` are the screens the ui level shows.
function chgScreenState() {
  const c = changeNow(); if (!c) return null;
  const cf = Landing.forChange(A.landings, c, A.work || [], A.requirements || []);
  const g = A.facts && A.facts.ui, names = g && g.screens ? g.screens.map(x => x.name) : [], idx = lyIndex();
  const o = { names };
  const full = A.asbuiltFull || A.asbuilt;
  if (idx && full && g) {
    const view = Core.view(full, { level: 'container' }), layer = Landing.layerFor(idx, cf.record, 'container', view, {});
    const touchedIds = new Set([...layer.boxes.keys(), ...layer.own.filter(x => !x.notOnMap).map(x => x.parent)]);
    o.idx = idx; o.homes = Landing.screenHomes(g, A.facts.projects); o.touchedIds = touchedIds; o.affectedIds = new Set([...Core.affectedSet(full, touchedIds), ...chgDataCodeIds(full)]);
  }
  return { ...Landing.screenPicture(cf, o), names, cf };
}
// The journeys a change gates or advises, with each one's latest result.
function chgJourneys(st) {
  st = st || chgScreenState();
  return st ? Premerge.journeyRows({ features: A.features || [], touched: st.touched, affected: st.affected, events: A.ledger || [] }) : [];
}
// The gate journeys of one work item: those through the screens its own layer touches (its done needs them). [] when it touches no screen.
function itemGateJourneys(it) {
  const whole = Landing.forWholeItem(A.landings, it); if (!whole) return [];
  const touched = new Map(Landing.screensOfNodes((whole.record.changes || []).map(x => x && x.node)).map(sc => [sc, [`item:${it.id}`]]));
  return touched.size ? Premerge.journeyRows({ features: A.features || [], touched, events: A.ledger || [] }).filter(r => r.mode === 'gate') : [];
}
const journeyTag = st => `<span class="tag ${st === 'pass' ? 'pass' : st === 'fail' ? 'fail' : 'open'}">${esc(st === 'none' ? 'not run' : st.replace(/_/g, ' '))}</span>`;
// The ui level with a change open: one chip per screen (yellow: touched, dotted: affected), above the controls. Clicking a chip picks the screen.
function chgDecorateUi(box) {
  const st = changeNow() && !CH.hide ? chgScreenState() : null; if (!st || !st.names.length) return;
  const chip = n => {
    const t = st.touched.get(n), a = st.affected.has(n), on = n === A.cmScreen;
    return `<button class="btn" data-chg-screen="${esc(n)}" data-chg-state="${t ? 'touched' : a ? 'affected' : 'plain'}" ${on ? 'aria-pressed="true"' : ''} style="${t ? 'background:var(--chgfill);border:2px solid var(--chg)' : a ? 'border:1.5px dotted var(--chg)' : ''}">${esc(n)}${t ? ` <span class="tag">${esc(t.map(k => k.replace(/^[a-z]+:/, '')).join(', '))}</span>` : a ? ' <span class="tag">affected</span>' : ''}</button>`;
  };
  box.insertAdjacentHTML('afterbegin', `<div data-chg-screens style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px"><b>${esc(CH.current.branch)}</b>${st.names.map(chip).join('')}</div>`);
}
// The side panel at the ui level: Touches for the selected screen, and the journeys through it.
function chgUiPanel() {
  const c = changeNow(), st = c && !CH.hide ? chgScreenState() : null; if (!st || !A.cmScreen) return '';
  const units = Change.unitsOf(CH.current.rec), pick = CH.focus && units.some(u => Change.unitKey(u) === CH.focus) ? CH.focus : units[0] && Change.unitKey(units[0]);
  const mine = (st.touched.get(A.cmScreen) || []);
  const rows = chgJourneys(st).filter(r => r.screens.includes(A.cmScreen));
  const row = r => `<div class="desc" data-chg-journey="${esc(r.key)}" data-mode="${r.mode}"><b>${esc(r.key)}</b> ${journeyTag(r.state)}</div>`;
  const card = CH.card ? `<div data-chg-card class="note"><b>${esc(CH.card.file)}</b> now has, for ${esc(CH.card.unit)}:<pre style="margin:4px 0;white-space:pre-wrap">${CH.card.added.map(l => `<div style="color:var(--ok)">+ ${esc(l)}</div>`).join('')}</pre></div>` : '';
  return `<div data-chg-panel><h4>${esc(CH.current.branch)}</h4>
    <div data-chg-menu><span class="muted">Screen</span> <b>${esc(A.cmScreen)}</b>${mine.length ? ` <span class="tag" data-chg-touched>touched by ${esc(mine.map(k => k.replace(/^[a-z]+:/, '')).join(', '))}</span>` : st.affected.has(A.cmScreen) ? ' <span class="tag">affected</span>' : ''}
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0"><label class="chk">Touches → <select data-chg-pick aria-label="Unit that touches this screen">${units.map(u => `<option value="${esc(Change.unitKey(u))}" ${Change.unitKey(u) === pick ? 'selected' : ''}>${esc(u.id)} (${esc(u.kind)})</option>`).join('')}</select></label>
      <input data-chg-what type="text" placeholder="What changes here" aria-label="What changes here" style="flex:1;min-width:0;box-sizing:border-box"><button class="btn" data-chg="touch" data-chg-node="${esc(Landing.screenNode(A.cmScreen))}">Touches</button></div></div>
    ${card}
    ${rows.length ? `<h4>Journeys through ${esc(A.cmScreen)}</h4>${rows.map(row).join('')}<div class="desc">A journey through a touched screen gates the change; through an affected one it is advice.</div>` : ''}<hr></div>`;
}
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-chg-screen]'); if (!t) return;
  A.cmScreen = t.dataset.chgScreen; renderCodemap();
});

// ---------------------------------------------------------------- pre-merge (C4)
// What a change must show before it can be sent off: the scoped gate over its units, the design review (Approve), the parity scenarios that
// prove its requirements (Diverges by <requirement>), and whether main moved (Rebase). renderer/premerge.js holds the rules and says each
// missing condition; this part reads git and the ledger, draws it, and records the two human events. Send off is C5: here it is only the
// button, disabled, with the reasons beside it.

// The git facts of the open change: its tip, whether the base moved, a stopped rebase, and the files changed since the last approval.
async function premergeRead(c, branch, rb) {
  const out = { tip: null, moved: false, base: c.base, error: null, inProgress: !!(rb && rb.inProgress), conflicts: (rb && rb.conflicts) || [], changed: {} };
  const refs = await host.gitRefs(), b = ((refs && refs.branches) || []).find(x => x.name === branch);
  out.tip = b ? b.hash : null;
  if (CH.pm && CH.pm.tip === out.tip) out.changed = CH.pm.changed; // same tip: keep what was asked (pmAsked would never ask it again, and the review would turn stale)
  if (!out.inProgress) {
    const m = await host.gitBaseMoved(c.base, branch);
    if (m && m.error) out.error = m.error; else out.moved = !!(m && m.moved);
  }
  // After a send off: what the remote's base holds (moved past the branch? the handover on it?). No fetch here; "Check the Factory" fetches.
  out.main = null;
  if (c.status === 'sent') { const ms = await host.gitMainState(c.base, branch, c.handover); out.main = ms && !ms.error ? ms : null; }
  return out;
}
// The files changed between the commit that was approved and the tip, asked once per pair. The ledger may load after git does, so this
// is asked when the check first needs it, not when git is read.
const pmAsked = new Set();
async function premergeFetchChanged(commit, tip) {
  const k = `${commit}..${tip}`; if (pmAsked.has(k)) return; pmAsked.add(k);
  const d = await host.gitDiffNames(commit, tip);
  if (CH.pm && CH.pm.tip === tip) { CH.pm.changed = { ...CH.pm.changed, [commit]: Array.isArray(d) ? d : null }; if (A.activity === 'design') renderSidebar(); }
  else pmAsked.delete(k); // the tip moved while git was answering (an approval commits the ledger): the answer is stale, so the next render asks again
}

// The units as Premerge wants them: the elements and requirements each carries, and how many touches its landing places.
function premergeUnits() {
  const cf = Landing.forChange(A.landings, changeNow(), A.work || [], A.requirements || []);
  return cf.units.map(u => {
    const it = u.kind === 'item' ? (A.work || []).find(i => String(i.id) === u.id) : null;
    return { key: u.key, kind: u.kind, id: u.id, elements: u.elements, requirements: u.kind === 'requirement' ? [u.id] : it ? Work.reqs(it).map(String) : [], placed: u.placed };
  });
}
// Advice on the registry screens this change touches (UiScreenNotes): a screen whose spec text differs from the base branch's, or is new there.
// Asked from git once per base, branch and set of spec texts; until it answers there is no row. Only touched screens are listed, so old approved screens add no noise.
function chgUiAdvice() {
  const c = changeNow(), files = (A.ui && A.ui.specs) || []; if (!c || !files.length) return null;
  const texts = files.map(f => `${f.path}\0${textOf(f.path) ?? f.text}`).join('\u0001'), key = `${c.base}|${CH.current.branch}|${texts}`;
  if (!CH.uiTouched || CH.uiTouched.key !== key) {
    const mine = CH.uiTouched = { key, screens: null };
    (async () => {
      try {
        const refs = await host.gitRefs(), b = BaseRef.find(refs, c.base), screens = new Set();
        for (const f of files) { const r = b ? await host.gitShow(b.hash, f.path) : null; if (!r || r.text == null || r.text !== (textOf(f.path) ?? f.text)) screens.add(f.path.split('/').pop().replace(/\.json$/, '')); }
        mine.screens = screens;
      } catch { mine.screens = new Set(); } finally { if (CH.uiTouched === mine && A.activity === 'design') renderSidebar(); }
    })();
  }
  return CH.uiTouched.screens ? UiScreenNotes.forTouched(UiScreenNotes.parse(files, textOf), CH.uiTouched.screens, A.testScenarios, A.ui && A.ui.pack) : null;
}

// The gate as Send off sees it: questions that belong to an earlier build, whose handover differs from what a freeze would carry now, do not block (earlier-questions.js).
function sendGate() {
  if (EarlierQuestions.candidates(A.ledger || []).length) EarlierInputs.refresh(); // an answer that changes redraws once, through onChange below
  return EarlierQuestions.gateFor(A.gate, A.ledger || [], EarlierInputs.verdicts());
}

// New verdicts: one redraw of everything that reads them (status bar, badges, title block, and the Design or Build list), unless a field is being typed in.
function earlierVerdictsRedraw() {
  if (!A.root) return;
  renderStatus(); renderBadges(); renderSheet();
  const ae = document.activeElement;
  if ((A.activity === 'design' || A.activity === 'build') && !(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.closest('#sbBody'))) renderSidebar();
}
EarlierInputs.onChange(earlierVerdictsRedraw);
// The same rule for every view that counts open questions (status bar, badges, Gate): earlier builds' questions are not open.
const viewGate = () => sendGate().gate;
const openNeedsNow = () => EarlierQuestions.split(A.ledger || [], EarlierInputs.verdicts()).blocking;

function premergeCheck() {
  const c = changeNow(); if (!c || !CH.pm) return null;
  const units = premergeUnits(), dd = chgDiffEnsure();
  const rev = Premerge.latestReview(A.ledger || [], c.id);
  if (rev && CH.pm.tip && rev.commit !== CH.pm.tip && CH.pm.changed[rev.commit] === undefined) premergeFetchChanged(rev.commit, CH.pm.tip);
  const result = Premerge.evaluate({
    units, gate: { g: sendGate().gate, model: A.model, decisions: A.decisions || [] }, diff: dd && dd.diff, diffKnown: !(dd && dd.pending),
    parity: { testScenarios: (A.testScenarios || []).map(t => ({ id: String(t.rec.id), requirement: t.rec.requirement })), scenarios: A.parity || [], last: parityLast,
      divergences: (A.ledger || []).filter(e => e.kind === 'parity_divergence') },
    review: { events: A.ledger || [], change: c.id, tip: CH.pm.tip, changed: rev && rev.commit !== CH.pm.tip ? CH.pm.changed[rev.commit] : [] },
    git: { moved: CH.pm.moved, inProgress: CH.pm.inProgress, base: c.base, error: CH.pm.error },
    gaps: A.model ? Core.gapStatus({ model: A.model, codeMap: { built: A.asbuiltFull, facts: A.facts }, workItems: A.work || [], states: typeof workStates === 'function' ? workStates() : {} }) : null,
    journeys: (() => { const st = chgScreenState(); return st ? { features: A.features || [], touched: st.touched, affected: st.affected, events: A.ledger || [] } : null; })(),
  });
  const findings = A.model ? DesignReview.findings(A.model, units.map(u => ({ id: u.id, elements: u.elements })), { structure: { diff: dd && dd.diff }, review: typeof DesigncCanvas !== 'undefined' ? DesigncCanvas.review : null }) : [];
  return { ...result, findings, diffError: dd && dd.error, c, uiAdvice: chgUiAdvice(), earlier: sendGate().earlier };
}

function premergeHtml() {
  const c = changeNow(); if (!c) return '';
  const r = premergeCheck();
  if (!r) return `<h4 class="hint" data-pm-head>Send off</h4><div class="hint">Checking git…</div>`;
  const tag = (cls, t) => `<span class="tag ${cls}">${esc(t)}</span>`;
  const row = (key, label, status, detail) => `<div class="item" data-pm="${key}"><div class="l1"><b>${esc(label)}</b> ${status}</div>${detail ? `<div class="l2" style="white-space:normal">${detail}</div>` : ''}</div>`;
  // gate
  const gt = r.gate, cl = x => `<li>${esc(x.text)}</li>`;
  const gateDetail = (gt.ready ? '' : `<ul>${gt.perUnit.filter(p => p.clauses.length).map(p => `<li><b>${esc(p.id)}</b><ul>${p.clauses.map(cl).join('')}</ul></li>`).join('')}${gt.shared.length ? `<li><b>the whole model</b><ul>${gt.shared.map(cl).join('')}</ul></li>` : ''}</ul>`)
    + ((gt.projectWide || []).length ? `<details class="note"><summary><b>Project-wide (${gt.projectWide.length})</b>: not about these units, but a freeze still stops on ${gt.projectWide.length === 1 ? 'it' : 'them'}.</summary><ul>${gt.projectWide.map(cl).join('')}</ul></details>` : '');
  // review
  const rs = r.review, fs = r.findings;
  const revDetail = `${fs.length ? `<ul data-pm-findings>${fs.map(f => `<li data-finding="${esc(f.id)}"><span class="tag">${esc(f.source)}</span> ${esc(f.title)}</li>`).join('')}</ul>` : '<div>The model shows nothing to ask about this change.</div>'}${r.diffError ? `<div style="color:var(--warn)">${esc(r.diffError)}</div>` : ''}`
    + (rs.approved ? `<div>Approved by ${esc(rs.review.by || '?')} at ${esc(String(rs.review.commit).slice(0, 7))}.</div>` : `<div style="color:var(--warn)">${esc(rs.why)}</div>`)
    + `<button class="btn ${rs.approved ? '' : 'primary'}" data-chg="approve">${rs.approved ? 'Approve again' : 'Approve the design'}</button>`;
  // parity
  const pr = r.parity;
  const parDetail = pr.length ? pr.map(p => `<div data-pm-parity="${esc(p.scenario)}"><b>${esc(p.scenario)}</b> ${p.state === 'pass' ? tag('pass', 'pass') : p.state === 'diverges' ? tag('open', 'intended difference') : p.state === 'fail' ? tag('fail', 'fail') : tag('', 'no result')} <span class="desc">${esc(p.requirements.join(', '))}</span>`
    + (p.state === 'fail' ? `<div class="desc">${esc(p.failure || 'no reason recorded')}</div><button class="btn" data-chg="diverge" data-scenario="${esc(p.scenario)}" data-reqs="${esc(p.requirements.join(','))}">Diverges by ${esc(p.requirements.join(' / '))}</button>` : '')
    + (p.state === 'diverges' ? `<div class="desc">${esc(p.divergence.reason)} (${esc(p.divergence.requirement)}, ${esc(p.divergence.by || '?')})</div>` : '') + '</div>').join('') : '<div>No parity scenario proves this change\'s requirements.</div>';
  // journeys (C6)
  const jr = r.journeys || [], jg = jr.filter(x => x.mode === 'gate'), ja = jr.filter(x => x.mode === 'advice');
  const jrow = x => `<div data-pm-journey="${esc(x.key)}" data-mode="${x.mode}"><b>${esc(x.key)}</b> ${journeyTag(x.state)} <span class="desc">through ${esc(x.screens.join(', '))}${x.units.length ? `, touched by ${esc(x.units.map(k => k.replace(/^[a-z]+:/, '')).join(', '))}` : ''}</span></div>`;
  const jDetail = `${jg.length ? `<div>Needed for the unit's Built, not for Send off.</div>${jg.map(jrow).join('')}` : ''}${ja.length ? `<div>Advice (never blocks): the screen is only affected.</div>${ja.map(jrow).join('')}` : ''}`;
  // rebase
  const pm = CH.pm;
  const rebaseStatus = pm.inProgress ? tag('fail', 'conflict') : pm.moved ? tag('fail', `${c.base} moved`) : pm.error ? tag('open', 'unknown') : tag('pass', 'up to date');
  const rebaseDetail = pm.inProgress
    ? `<div>Stopped on a conflict. Nothing was resolved for you.</div><ul data-pm-conflicts>${pm.conflicts.map(f => `<li>${esc(f)} <button class="lnk" data-chg="open-file" data-file="${esc(f)}">Open</button></li>`).join('')}</ul><button class="btn" data-chg="rebase-abort">Abort rebase</button><div class="desc" data-pm-agent>Agent-proposed resolution: skipped for now (not built yet).</div>`
    : pm.moved ? `<div>${esc(c.base)} has commits this branch lacks.</div><button class="btn" data-chg="rebase">Rebase onto ${esc(c.base)}</button>` : pm.error ? `<div style="color:var(--warn)">${esc(pm.error)}</div>` : '';
  // After a send off: the PR and what it shows. The record says sent, the ledger holds the PR url and the pushed commit.
  const last = (A.ledger || []).filter(e => e.kind === 'change_sent' && e.change === c.id).pop();
  const sent = Change.read(CH.current.rec).status === 'sent';
  const sendDetail = sent ? `<div data-pm-sent>Sent, awaiting build${last && last.pr ? `: PR ${/^https?:\/\//.test(last.pr) ? `<a href="${esc(last.pr)}" target="_blank" rel="noreferrer" data-pm-pr="${esc(last.pr)}">${esc(last.pr)}</a>` : esc(last.pr)}${last.commit ? ` at ${esc(String(last.commit).slice(0, 7))}` : ''}` : ''}. The design merges into ${esc(c.base)} when the Factory has built it. Commit more on this branch and Send off again to update the PR.</div>` : '';
  // Cases with no check of their own (never blocks): one line per criterion, one click to draft them with the agent.
  const reqs = new Set(premergeUnits().flatMap(u => u.requirements)), unchecked = uncheckedFor(reqs);
  const units = r.units.filter(u => !u.touches && !u.design).map(u => `<li>${esc(u.id)}</li>`).join('');
  const factoryDetail = sent ? factoryPane(c, last, CH.pm) : '';
  return `<h4 class="hint" data-pm-head>Send off</h4><div data-pm-body>
    <div class="desc" data-pm-checked>Checked: the gate (errors), design review, base up to date, every gap this change creates owned by a work item.</div>
    ${row('gate', 'Gate', gt.ready ? tag('pass', 'green') : tag('fail', plural(gt.clauses.length, 'blocking item')), gateDetail)}
    ${(r.earlier || []).length ? row('earlier', 'Questions from the earlier build', tag('', plural(r.earlier.length, 'question')), `<ul data-pm-earlier>${r.earlier.map(e => `<li data-earlier-nd="${esc(e.nd.id)}">${esc(e.nd.id)}: ${esc(e.nd.question || '')} <span class="desc">raised on an earlier build (run ${esc(e.run)}, handover ${esc(e.handover)}); it does not block this design, which has changed since.</span></li>`).join('')}</ul>`) : ''}
    ${row('review', 'Design review', rs.approved ? tag('pass', 'approved') : rs.pending ? tag('open', 'checking') : tag('fail', 'not approved'), revDetail)}
    ${row('parity', 'Parity (blocks Built, not Send off)', pr.some(p => p.state === 'fail') ? tag('open', 'failing') : tag(pr.length ? 'pass' : '', pr.length ? 'ok' : 'none'), parDetail)}
    ${jr.length ? row('journeys', 'Journeys', jg.some(x => x.state !== 'pass') ? tag('open', 'not passing') : jg.length ? tag('pass', 'gate passing') : tag('', 'advice only'), jDetail) : ''}
    ${r.uiAdvice && (r.uiAdvice.items.length || r.uiAdvice.skipped.length) ? row('uiadvice', 'Screen advice', tag('', plural(r.uiAdvice.items.length, 'warning')), UiScreenNotes.html(r.uiAdvice, esc, 'Advice, for the screens this change touches. It never blocks Send off.')) : ''}
    ${typeof sentenceAdviceHtml === 'function' ? sentenceAdviceHtml(reqs) : ''}
    ${unchecked.length ? row('checks', 'Checks written', tag('open', plural(unchecked.length, 'criterion') + ' with no check'), `<ul data-pm-checks>${unchecked.map(x => `<li data-check-criterion="${esc(x.id)}">${esc(AcceptanceChecks.line(x))}</li>`).join('')}</ul><button class="btn" data-chg="draft-checks" title="The agent drafts the locators and uses for exactly these cases; you approve the draft before anything is written.">Draft the missing checks</button><div class="desc">Advice, it never blocks Send off. A case with no check is skipped in the generated tests (marked not written), so nothing in that test runs.</div>`) : ''}
    ${row('rebase', 'Base', rebaseStatus, rebaseDetail)}
    ${sendDetail}
    ${factoryDetail}
    ${r.unowned.length || A.asbuiltFull ? row('gaps', 'Gaps owned', r.unowned.length ? tag('fail', `${r.unowned.length} with no owner`) : tag('pass', 'all owned'), r.unowned.length ? `<ul>${r.unowned.map(g => `<li data-pm-gap="${esc(g.name)}"><b>${esc(g.name)}</b> <span class="desc">${esc(g.reasons.map(x => x.text).join(' '))}</span></li>`).join('')}</ul>` : '<div>Every element this change touches either matches the code or has an open work item owning the difference.</div>') : ''}
    ${units ? row('units', 'Units with no work', tag('open', 'none placed'), `<ul>${units}</ul><div class="desc">Advice. Built needs a commit on main and passing gates.</div>`) : ''}
    <div class="item" data-pm="sendoff"><button class="btn primary" data-chg="sendoff" ${r.ready && !A.freezing ? '' : 'disabled'} title="${r.ready ? 'Freeze the change as one handover, push the branch and open a PR into ' + esc(c.base) + '. Nothing is merged until it is built.' : esc(plural(r.blockers.length, 'thing')) + ' to fix first.'}">${sent ? 'Send off again' : 'Send off'}</button>
      ${r.blockers.length ? `<ul data-pm-blockers>${r.blockers.map(b => `<li data-blocker="${esc(b.key)}">${esc(b.text)}${b.action ? ` <button class="lnk" data-chg="addunit" data-el="${esc(b.action.element)}">${esc(b.action.label)}</button>` : ''}</li>`).join('')}</ul>` : '<div class="desc" data-pm-ready>Nothing blocks. Merge design freezes one handover, merges the change into ' + esc(c.base) + ' and deletes the branch.</div>'}
      <div class="desc" data-pm-after>Code is not checked here; it blocks Built on the work items:  failing parity scenarios, red-until-built checks, business sign-off, fitness functions, and journeys through the screens they touch.</div></div></div>`;
}

// The words every registry PR carries: a person approves it and stops there (the Factory checks the approval at run start and merges the PR after the build).
const REGISTRY_PR_NOTE = 'APPROVE ONLY. Do not merge or complete this PR, and do not set auto-merge or auto-complete. The Factory merges it after the build.';

// The PR head designc sent that the person approved here (or found already approved), this session. The ledger holds no row for an approval:
// it lives on the PR, which is read when Approve on PR opens. A restart forgets it, and the button then reads the PR again and says "already approved".
const prApprovedKey = last => (last && last.pr ? `${last.pr}@${last.commit || ''}` : null);
// After a run that parked or failed, the handover was sent again: the PR has a new head the Factory has not been approved to build.
function resentNote(fs, lastSent) {
  const key = prApprovedKey(lastSent), ok = key && CH.approved.has(key);
  return `<div data-fs-resent>You sent the handover again after this run ended: the PR has a new commit${lastSent && lastSent.commit ? ` (${esc(String(lastSent.commit).slice(0, 7))})` : ''}. ${ok
    ? 'You approved it. Next: build it with the Factory.' : 'Next: approve it on the PR, then build it with the Factory.'}</div>${ok ? '' : approveOnPrButton(lastSent)}`;
}
// What the PR itself shows about approval (pr-approval.js), read when the Factory pane first opens, when the window regains focus and on "Check again".
// Not polled. Read-only: it never posts and holds no token.
async function prApprovalRead(last) {
  const key = prApprovedKey(last), st = CH.prAppr = { key, busy: true, sum: null, at: Date.now() };
  const r = await host.registryPrInspect({ pr: last.pr, sent: last.commit || null, peek: true });
  if (CH.prAppr !== st) return;
  st.busy = false; st.at = Date.now(); st.sum = PrApproval.summarize(r, last.commit || null);
  if (st.sum.state === 'approved') CH.approved.add(key);
  if (A.activity === 'design') renderSidebar();
}
function prApprovalRow(last) {
  const key = prApprovedKey(last); if (!key) return '';
  if (!CH.prAppr || CH.prAppr.key !== key) prApprovalRead(last);
  const st = CH.prAppr && CH.prAppr.key === key ? CH.prAppr : { busy: true, sum: null };
  const tagc = !st.sum ? '' : { approved: 'pass', older: 'fail', none: 'open', moved: 'fail', closed: '', unknown: 'open' }[st.sum.state];
  return `<div data-pr-approval data-pr-approval-state="${st.sum ? esc(st.sum.state) : 'checking'}"><span class="tag ${tagc}">${st.sum ? esc({ approved: 'approved', older: 'older commit', none: 'not approved', moved: 'PR moved', closed: 'PR closed', unknown: 'unknown' }[st.sum.state]) : 'checking'}</span> ${st.sum ? esc(st.sum.text) : 'Reading the PR...'} <button class="lnk" data-chg="pr-approval-check" ${st.busy ? 'disabled' : ''}>Check again</button></div>`;
}
window.addEventListener('focus', () => {
  const c = CH.current && CH.prAppr && CH.prAppr.sum && !CH.prAppr.busy && Date.now() - CH.prAppr.at > 10000 && A.activity === 'design' && changeNow();
  if (!c) return;
  const last = (A.ledger || []).filter(e => e.kind === 'change_sent' && e.change === c.id).pop();
  if (last && last.pr && prApprovedKey(last) === CH.prAppr.key) prApprovalRead(last);
});
function approveOnPrButton(last) {
  return last && last.pr ? `<div><button class="btn primary" data-chg="approve-pr" title="Approve this PR at the commit that was sent, from here. Nothing is merged.">Approve on PR</button> <span class="desc">Approve only. Do not merge or complete the PR.</span></div>` : '';
}

// The confirm: the PR, the commit that will be approved, a reason. Resolves to {action: 'post', reason} | {action: 'copy'} | {action: 'refresh'} | null (Cancel).
// `m`: {r (the PR as inspected, or null), say: [sentences shown above], error, line (a comment to copy), reason, canPost}.
function askApproveOnPr(m) {
  return new Promise(resolve => {
    const r = m.r, el = document.createElement('div'); el.className = 'askbox'; el.dataset.approvePr = '';
    const short = h => String(h).slice(0, 7);
    const pr = r ? `<div data-ap-pr><b>PR ${esc(r.number)}</b>: ${esc(r.title)} <a href="${esc(r.url)}" target="_blank" rel="noreferrer">${esc(r.url)}</a></div>
      <div data-ap-commit>Commit to approve: <code>${esc(r.head)}</code> (${esc(short(r.head))})</div>` : '';
    const say = (m.say || []).map(t => `<div data-ap-note>${esc(t)}</div>`).join('');
    const err = m.error ? `<div role="alert" data-ap-error style="color:var(--warn)">${esc(m.error)}</div>` : '';
    const line = m.line ? `<div class="hint">Or post this comment yourself on the PR:</div><div><code data-ap-line>${esc(m.line)}</code></div>` : '';
    const form = m.canPost ? `<label style="display:grid;gap:3px">Reason (goes in the approval)<input data-ap-reason value="${esc(m.reason || '')}" spellcheck="false" aria-label="Reason"></label>
      <div class="hint">Approve only. Do not merge, complete or set auto-merge: the Factory merges this PR after the build.</div>` : '';
    el.innerHTML = `<form class="askcard" style="width:600px;max-width:92vw" role="dialog" aria-label="Approve on PR"><label><b>Approve on PR</b></label>${pr}${say}${err}${form}${line}
      <div class="ta"><button type="button" class="btn" data-ask="no">${m.canPost ? 'Cancel' : 'Close'}</button>${m.line ? '<button type="button" class="btn" data-ask="copy">Copy comment</button>' : ''}${m.canPost ? '<button class="btn primary" data-ask="post">Post approval</button>' : ''}</div></form>`;
    const input = el.querySelector('[data-ap-reason]'), done = v => { el.remove(); resolve(v); };
    el.querySelector('form').addEventListener('submit', e => { e.preventDefault(); if (m.canPost) done({ action: 'post', reason: input.value }); });
    el.querySelector('[data-ask=no]').addEventListener('click', e => { e.stopPropagation(); done(null); });
    const cp = el.querySelector('[data-ask=copy]');
    if (cp) cp.addEventListener('click', e => { e.stopPropagation(); const t = m.line.replace('<reason>', (input && input.value.trim()) || '<reason>'); navigator.clipboard.writeText(t).then(() => toast('Approval comment copied.')).catch(() => toast('Could not copy. Select the comment and copy it by hand.', 'warning')); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); (input || el.querySelector('button')).focus();
  });
}

// Approve on PR. Human only: this is the one place that asks main to post. It reads the PR when it opens and main reads it again before posting;
// a PR that moved, merged, closed or was already approved is never posted to.
async function changeApproveOnPr() {
  const c = changeNow(); if (!c) return;
  const last = (A.ledger || []).filter(e => e.kind === 'change_sent' && e.change === c.id).pop();
  if (!last || !last.pr) return toast('This change has no sent PR yet. Send off first.', 'warning');
  let notice = [], reason = '';
  for (let round = 0; round < 6; round++) {
    const r = await host.registryPrInspect({ pr: last.pr, sent: last.commit || null });
    if (!r || r.error) { await askApproveOnPr({ r: null, say: [], error: (r && r.error) || 'The PR could not be read.', canPost: false }); return; }
    const say = [...notice];
    let block = null;
    if (r.state === 'merged') block = 'The PR is already merged. There is nothing to approve.';
    else if (r.state === 'closed') block = 'The PR is closed. Send the change off again to open a new PR.';
    else if (!r.sentMatches) block = `The PR is at ${r.head.slice(0, 7)}, but designc sent ${String(r.sent).slice(0, 7)}. The Factory would refuse it. Send off again, then approve.`;
    else if (r.alreadyApproved) { CH.approved.add(prApprovedKey(last)); renderSidebar(); block = `You already approved ${r.head.slice(0, 7)} on this PR.`; }
    if (!block && r.autoMerge) say.push('Auto-merge or auto-complete is set on this PR. Turn it off: it would merge the PR before the build, and the Factory refuses a PR that has it.');
    if (block) { await askApproveOnPr({ r, say: [...say, block], canPost: false }); return; }
    const ans = await askApproveOnPr({ r, say, reason, canPost: true, line: r.line });
    if (!ans) return;
    reason = ans.reason || '';
    if (!reason.trim()) { notice = ['A reason is required: it goes in the approval.']; continue; }
    const res = await host.registryPrApprove({ token: r.token, reason });
    if (res && res.posted) {
      CH.approved.add(prApprovedKey(last)); CH.prAppr = null;
      await loadLedger(); renderSidebar();
      return toast(`Approved ${res.head.slice(0, 7)} on PR ${r.number}.${res.note ? ' ' + res.note : ''} Do not merge it: the Factory merges it after the build.`, res.note ? 'warning' : 'info');
    }
    if (res && res.refused === 'moved') { notice = [res.message]; continue; } // ask again, showing the new commit
    if (res && res.refused) { await askApproveOnPr({ r, say: [res.message], canPost: false }); return; }
    const line = (res && res.line) || r.line.replace('<reason>', reason.trim());
    await askApproveOnPr({ r, say: [], error: (res && res.error) || 'The approval could not be posted.', canPost: false, line });
    return;
  }
}

// The Factory's own account of a run that did not stop on the design: why, whose problem it is, what to do. Text only (it can quote model output).
function factoryWhy(x, withNext = false) {
  return `<div data-fs-why>${esc(x.summary)} <b>Fix in:</b> ${esc(Explain.who(x.fix_in))}</div>${withNext && x.next.length ? `<div>What to do: ${x.next.map((t, i) => `${i + 1}. ${esc(t)}`).join(' ')}</div>` : ''}`;
}
// F2 H2: where the Factory is with a sent change, read from the registry ledger (renderer/factorystate.js), and what to do about it.
function factoryPane(c, lastSent, pm) {
  const fs = FactoryState.derive({ handover: c.handover, sent: true, events: A.ledger || [], onMain: !!(pm && pm.main && pm.main.done), lastSentTs: lastSent ? lastSent._ts : null, platform: A.platform });
  const tagc = { awaiting: 'open', building: 'open', checkpoint: 'fail', parked: 'fail', failed: 'fail', built: 'pass', done: 'pass' }[fs.state] || '';
  const branch = CH.current.branch, code = t => `<code>${esc(t)}</code>`;
  let body = '', showApprove = false;
  if (fs.state === 'awaiting') body = `<div>No Factory run has started for handover ${esc(c.handover)}. Approve the PR (at the commit sent); the Factory builds it from that commit. Approve only: do not merge or complete the PR, the Factory does that after the build.</div>${approveOnPrButton(lastSent)}`;
  else if (fs.state === 'building') body = `<div>Run ${esc(fs.runId)} is building${fs.stage ? `: ${esc(fs.stage)}${fs.detail ? ` (${esc(fs.detail)})` : ''}` : ''}.</div>`;
  else if (fs.state === 'checkpoint') {
    const what = fs.kind === 'unit' ? `Unit <b>${esc(fs.unit)}</b> failed its gates in run ${esc(fs.runId)}.`
      : fs.kind === 'full_check' ? `The full check of the built units against the re-approved design failed in run ${esc(fs.runId)}.`
      : fs.kind === 'drift' ? `Registry ${esc(c.base)} has moved since this design was approved (run ${esc(fs.runId)}).`
      : `The Factory needs a re-plan for run ${esc(fs.runId)}.`;
    // The Factory says whose problem it is (run_ended.payload.explanation.fix_in). "Fix the design" is advice only when it is the design; otherwise its own steps.
    const x = fs.explanation, plan = Explain.checkpointPlan({ x, kind: fs.kind, branch, handover: c.handover, runId: fs.runId });
    const steps = plan.steps.map(esc); showApprove = plan.showApprove;
    body = `<div data-fs-findings>${what}${fs.findings ? ` <span class="desc">${esc(fs.findings)}</span>` : ''}</div>${x ? factoryWhy(x) : ''}
      <div>${fs.resent ? 'You sent again after this. ' : ''}${steps.length ? `What to do: ${steps.map((t, i) => `${i + 1}. ${t}`).join(' ')}` : ''}${esc(plan.tail)}</div>
      ${plan.showResume ? `<div data-fs-resume>${code(fs.resume)} <button class="lnk" data-chg="fs-copy" title="Copy the resume command">Copy</button></div>` : ''}${plan.altDesign ? `<div data-fs-design-route>${esc(plan.altDesign)}</div>` : ''}${plan.showApprove ? approveOnPrButton(lastSent) : ''}`;
  } else if (fs.state === 'parked') body = `<div>Run ${esc(fs.runId)} is parked: ${esc(fs.reason)}</div>${fs.explanation ? factoryWhy(fs.explanation, true) : ''}${fs.resent ? resentNote(fs, lastSent) : ''}`;
  else if (fs.state === 'failed') body = `<div>Run ${esc(fs.runId)} ended ${esc(fs.label.replace(/^Run /, ''))}${fs.reason ? `: ${esc(fs.reason)}` : ''}.</div>${fs.explanation ? factoryWhy(fs.explanation, true) : ''}${fs.resent ? resentNote(fs, lastSent) : ''}`;
  else if (fs.state === 'built') body = `<div>The Factory merged the code (run ${esc(fs.runId)})${fs.codePr ? `: <span data-fs-code-pr>${esc(fs.codePr)}</span>` : ''}. Registry ${esc(c.base)} gets the design when the registry PR completes.</div>`;
  else if (fs.state === 'done') body = `<div>Registry ${esc(c.base)} holds handover ${esc(c.handover)}. The change is built and merged.</div>`;
  // Whenever Approve on PR is not offered, one plain line says why.
  const offered = fs.state === 'awaiting' || showApprove || (fs.resent && (fs.state === 'parked' || fs.state === 'failed'));
  if (lastSent && lastSent.pr && !['built', 'done'].includes(fs.state)) body += prApprovalRow(lastSent);
  const why = offered ? null : EarlierQuestions.approveWhy({ state: fs.state, resent: fs.resent, hasPr: !!(lastSent && lastSent.pr), showApprove, blockers: (premergeCheck() || { gate: { clauses: [] } }).gate.clauses.length });
  if (why) body += `<div class="desc" data-fs-approve-why>${esc(why)}</div>`;
  // Drift seen from git: the remote's base has commits this branch lacks.
  const mv = pm && pm.main && pm.main.moved && fs.state !== 'done';
  const drift = mv ? `<div data-pm-main-moved>origin/${esc(c.base)} has ${plural(pm.main.total, 'commit')} this branch lacks:<ul>${pm.main.commits.map(x => `<li>${esc(x)}</li>`).join('')}</ul><button class="btn" data-chg="bring-main">Bring in main</button> <span class="desc">Merges origin/${esc(c.base)} into ${esc(branch)} here; nothing is pushed. Then Send off again.</span></div>` : '';
  const conf = CH.mainConflicts && CH.mainConflicts.length ? `<div style="color:var(--warn)" data-pm-main-conflicts>Bringing in main stopped on ${plural(CH.mainConflicts.length, 'conflicting file')}; the merge was given up and nothing changed. Resolve by hand (merge origin/${esc(c.base)} in a terminal, fix these, commit):<ul>${CH.mainConflicts.map(f => `<li>${esc(f)}</li>`).join('')}</ul></div>` : '';
  return `<div class="item" data-pm="factory" data-fs-state="${esc(fs.state)}"><div class="l1"><b>Factory</b> <span class="tag ${tagc}">${esc(fs.label)}</span></div><div class="l2" style="white-space:normal">${body}${drift}${conf}<div><button class="lnk" data-chg="fs-refresh" title="Fetch ${esc(c.base)} from origin and read the ledger again">Check the Factory</button></div></div></div>`;
}
async function changeBringInMain() {
  const c = changeNow(); if (!c || !changeGitReady()) return;
  if (dirtyBuffers()) return toast('Save or close your unsaved edits before bringing in main.', 'warning');
  await changeCommitLedger();
  if ((G.state.files || []).length) return toast(`Commit or stash your ${plural(G.state.files.length, 'changed file')} first (Source control): a merge needs a clean tree.`, 'warning');
  G.busy = true;
  const r = await host.gitBringInMain(c.base);
  G.busy = false;
  CH.mainConflicts = r && r.conflicts ? r.conflicts : null;
  await onFolder(A.root); showActivity('design');
  if (r && r.conflicts) return toast(`Bring in main stopped: ${plural(r.conflicts.length, 'file')} conflict. Nothing was resolved for you and nothing changed. Resolve them by hand.`, 'warning');
  if (!r || r.error) return toast(`Bring in main: ${(r && r.error) || 'failed'}`, 'warning');
  toast(r.upToDate ? `${CH.current.branch} already has everything on ${c.base}.` : `Brought ${c.base} into ${CH.current.branch} (not pushed). Send off again to update the PR.`);
}
async function changeCheckFactory() {
  const c = changeNow(); if (!c) return;
  const r = await host.gitFetchBase(c.base);
  if (r && r.error) toast(r.error, 'warning');
  await onFolder(A.root); showActivity('design');
}

// Commit the ledger line a record just made, so the tree stays clean and switching away works. A ledger that git ignores stays out.
async function premergeCommitLedger(kind, message) {
  await changeStageCommit([ledgerFileFor(kind)], message);
}
async function premergeAfter() {
  await loadLedger(); await gitRefresh(); renderSidebar();
}

async function premergeApprove() {
  const c = changeNow(); if (!c || !CH.pm) return;
  if (dirtyBuffers()) return toast('Save or close your unsaved edits first: the approval is for what is committed.', 'warning');
  await changeCommitLedger();
  if ((G.state.files || []).length) return toast(`Commit or stash your ${plural(G.state.files.length, 'changed file')} first (Source control): the approval names the commit you reviewed.`, 'warning');
  const r = premergeCheck(); if (!r) return;
  // The tip as it is now, not as it was when git was last read: the approval names the commit that was reviewed.
  const refs = await host.gitRefs(), tipNow = (((refs && refs.branches) || []).find(x => x.name === CH.current.branch) || {}).hash;
  if (!tipNow) return toast(`Approve: git could not find ${CH.current.branch}.`, 'warning');
  const e = await recordEvent('change_reviewed', { change: c.id, commit: tipNow, findings: r.findings.map(f => ({ id: f.id, source: f.source })) });
  if (!e || !e.ok) return;
  await premergeCommitLedger('change_reviewed', `Record review of change ${c.id}`);
  await premergeAfter();
  toast(`Approved the design of ${CH.current.branch} at ${tipNow.slice(0, 7)}.`);
}

async function premergeDiverge(scenario, reqs) {
  const c = changeNow(); if (!c || !scenario || !reqs.length) return;
  let req = reqs[0];
  if (reqs.length > 1) { req = await askChoice(`${scenario} differs from legacy by which requirement?`, reqs.map(x => ({ label: x, value: x }))); if (req == null) return; }
  const reason = await askText(`Why does ${scenario} differ from legacy on purpose (${req})? One line, kept in the ledger.`);
  if (reason == null) return;
  if (!reason.trim()) return toast('A reason is required.', 'warning');
  const e = await recordEvent('parity_divergence', { scenario, requirement: req, reason: reason.trim() });
  if (!e || !e.ok) return;
  await premergeCommitLedger('parity_divergence', `Record that ${scenario} diverges by ${req}`);
  await premergeAfter();
  toast(`${scenario} is now an intended difference (${req}).`);
}

async function premergeRebase() {
  const c = changeNow(); if (!c || !changeGitReady()) return;
  if (dirtyBuffers()) return toast('Save or close your unsaved edits before rebasing.', 'warning');
  await changeCommitLedger();
  if ((G.state.files || []).length) return toast(`Commit or stash your ${plural(G.state.files.length, 'changed file')} first (Source control). A rebase needs a clean tree.`, 'warning');
  G.busy = true;
  const r = await host.gitRebase(c.base);
  G.busy = false;
  await onFolder(A.root); showActivity('design');
  if (r && r.conflicts) return toast(`Rebase stopped: ${plural(r.conflicts.length, 'file')} conflict. Nothing was resolved for you. Open each one, or Abort rebase.`, 'warning');
  if (r && r.error) return toast(`Rebase: ${r.error}`, 'warning');
  toast(`Rebased ${CH.current ? CH.current.branch : 'the change'} onto ${c.base}.`);
}
async function premergeAbort() {
  const r = await host.gitRebaseAbort();
  await onFolder(A.root); showActivity('design');
  toast(r && r.error ? `Abort rebase: ${r.error}` : 'Rebase aborted: the branch is as it was.', r && r.error ? 'warning' : 'info');
}

// ---------------------------------------------------------------- send off (C5, F2 H1)
// The change goes off as one handover: freeze it on the branch (one commit), mark the record sent (one commit), push the branch and open
// (or update) the registry PR into the base through az or gh, then record change_sent with the PR and the pushed commit. Nothing is merged
// and the branch stays: registry main holds only designs that were built, so the Factory completes the PR after the code is built.
// Each step is a commit, so a stop in the middle leaves the work in git. Sending again after more commits pushes them and updates the PR.
// change_sent is committed on the branch but not pushed: the PR keeps showing the commit that was sent, and the next send carries it.
const CH_JIRA_KEY = /^[A-Z][A-Z0-9_]{0,30}-\d{1,10}$/;
// The change as freezePrepare wants it: {id, base, units: [{id, kind, order, jira?, requirements, elements, in_scope, touches}]}.
function sendoffChange(c) {
  const cf = Landing.forChange(A.landings, c, A.work || [], A.requirements || []);
  const units = cf.units.map((u, i) => {
    const it = u.kind === 'item' ? (A.work || []).find(x => String(x.id) === u.id) : null;
    const jira = it ? (it.jira || (it.target && typeof it.target === 'object' ? it.target.jira : null)) : CH_JIRA_KEY.test(u.id) ? u.id : null;
    return { id: u.id, kind: u.kind, order: i + 1, ...(jira ? { jira: String(jira) } : {}), requirements: u.kind === 'requirement' ? [u.id] : it ? Work.reqs(it).map(String) : [], elements: u.elements.map(String), in_scope: u.elements.map(String), touches: u.nodes };
  });
  return { id: c.id, base: c.base, units };
}
async function changeSendoff() {
  const c = changeNow(); if (!c || !CH.pm || !CH.current || A.freezing) return;
  await EarlierInputs.refresh(true); // earlier questions are judged against the design as it is now, not as it was at the last render
  const r = premergeCheck();
  if (!r || !r.ready) return toast(`Send off is blocked: ${r ? plural(r.blockers.length, 'thing') + ' to fix first' : 'git has not been read yet'}.`, 'warning');
  if (dirtyBuffers()) return toast('Save or close your unsaved edits first: a handover copies what is committed.', 'warning');
  await changeCommitLedger();
  if ((G.state.files || []).length) return toast(`Commit or stash your ${plural(G.state.files.length, 'changed file')} first (Source control): Send off pushes a clean branch.`, 'warning');
  const branch = CH.current.branch, ch = sendoffChange(c);
  // Sent before: the handover keeps its name, so the Factory run that names it can resume (F2 H2).
  if (CH.current.rec.status === 'sent' && CH.current.rec.handover) ch.reuse = String(CH.current.rec.handover);
  A.freezing = true;
  try {
    const p = await freezePrepare(null, { change: ch });
    let id;
    if (p.refused && !p.already) return;
    if (p.already) id = p.already; // frozen on an earlier try that stopped part way: carry on from there
    else {
      if (!confirm(p.confirmText)) return;
      if (p.reuse) {
        const rp = await host.handoverReplace(p.reuse, p.plan.files);
        if (!rp || rp.error) return toast(`Not sent: ${(rp && rp.error) || 'the handover could not be re-frozen'}`, 'error');
      }
      if ((p.plan.binaryCopies || []).length) {
        try { await host.uiCopyPreviews(p.plan.binaryCopies); } catch (e) { return toast(`Not sent: ${String(e.message || e)}`, 'error'); }
      }
      if (!p.reuse) for (const f of p.plan.files) await host.write(f.path, f.text);
      const rev = p.plan.files[0].text.match(/^revision: r-(\w+)/m)[1];
      id = p.plan.id;
      const ev = await recordEvent('handover', { handover: id, revision: rev, commit: p.st.repo ? p.st.head || null : null, dirty: false, change: c.id, units: ch.units.map(u => u.id) });
      if (!ev || !ev.ok) return;
      await host.gitStage([`handovers/${id}`, ledgerFileFor('handover')]);
      const f = await host.gitCommit(p.reuse ? `Re-freeze handover ${id}` : `Freeze handover ${id}`);
      if (f.error) { toast(`Send off: the handover ${id} is written but not committed (${f.error}). Commit it in Source control, then Send off again.`, 'error'); return gitRefresh(); }
    }
    // The record says sent, on the branch, so the PR carries it.
    const rec = { ...CH.current.rec, status: 'sent', handover: id };
    if (CH.current.rec.status !== 'sent' || CH.current.rec.handover !== id) {
      await host.write(CH.current.path, Change.toYaml(rec));
      const sent = await changeStageCommit([CH.current.path], `Send off change ${c.id} as handover ${id}`);
      if (sent.error) { toast(`Send off: the record of ${c.id} was not committed (${sent.error}).`, 'error'); return gitRefresh(); }
    }
    const pr = await host.registryPrSend({ branch, base: c.base, title: `Design change ${c.id} (handover ${id})`,
      body: `Registry change ${c.id}, handover ${id}.\n\nUnits in build order: ${ch.units.map(u => u.id).join(', ')}.\n\nSent from designc.\n\n${REGISTRY_PR_NOTE}` });
    if (!pr || !pr.ok) { toast(`Send off: ${(pr && pr.error) || 'the PR could not be opened'}. The handover is frozen on ${branch}; send off again once that is fixed.`, 'error'); return onFolder(A.root); }
    await recordEvent('change_sent', { change: c.id, handover: id, pr: pr.url, commit: pr.commit });
    await changeStageCommit([ledgerFileFor('change_sent')], `Record change ${c.id} sent`);
    await onFolder(A.root); showActivity('design');
    toast(pr.updated ? `PR updated: ${c.id} (handover ${id}) is pushed to the open PR ${pr.url}. Sent, awaiting build.` : `Sent: ${c.id} as handover ${id}. PR opened at ${pr.url}. Awaiting build; ${branch} stays.`);
  } finally { A.freezing = false; if (A.activity === 'design') renderSidebar(); }
}
