/* designc desktop: Work view. Classic script after gitview.js, shares the renderer's global scope with app.js.
   Work items are files in work/ (renderer/work.js holds the rules). This file loads them, draws the Work view
   and runs Start, Run gates and Done. Done is refused unless designc can check the evidence itself: an agent's
   claim is never evidence. Every HTML string passes file content through esc(). */
const WK = { refused: {}, busy: false, recheck: {}, rechecked: {}, models: {}, modelRef: null, rechecking: false,
  digest: null, onMain: {}, sig: null, digesting: false };

const WORK_TEMPLATE = id => `id: ${id}
title: ""
# A repo item names a requirement (or several: [DEMO-1, DEMO-2]) and the design elements it changes.
requirement: TODO
elements: []
# repo: ../my-repo            # defaults to designc.json codebase
writes: []                    # path patterns this item changes, for the conflict check
depends_on: []
# jira: ABC-123   # the ticket for this item (optional; one ticket per item)
done_when:
  - gate: "TODO a command that exits 0 when this is done"
# For work with no repo, replace requirement and elements with one of:
# target: { document: "https://..." }   or   { jira: "DEMO-123" }   or   { investigation: "the question" }
`;

// Loads run one at a time. A call that arrives while one is running does not start a second pass over the same arrays
// (two passes both pushed, which reported a false "duplicate work item id"); it asks for one more pass after this one
// and waits for it, so the result a caller sees is never older than its call.
let workLoading = null, workAgain = false;
function loadWork() {
  if (workLoading) { workAgain = true; return workLoading; }
  workLoading = (async () => { try { do { workAgain = false; await loadWorkOnce(); } while (workAgain); } finally { workLoading = null; } })();
  return workLoading;
}
async function loadWorkOnce() {
  A.work = []; A.workErrors = []; A.workWarnings = [];
  await loadTestScenarios();
  await loadParityScenarios();
  await loadFeatures();
  let files = [];
  try { files = await host.list('work', ['.yaml', '.yml']); } catch { files = []; }
  for (const f of files) {
    try {
      const o = jsyaml.load(textOf(f.path) ?? f.text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) throw new Error('expected a mapping at the top level');
      A.work.push({ ...o, id: o.id || f.path.split('/').pop().replace(/\.ya?ml$/, ''), _path: f.path });
    } catch (e) { A.workErrors.push({ path: f.path, line: (e.mark && e.mark.line + 1) || 1, msg: e.reason || e.message }); }
  }
  A.work.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  await loadInbox();
  await loadVerdicts();
  await loadProcedures();
  const ids = A.work.map(i => String(i.id));
  const seen = new Set();
  for (const it of A.work) {
    for (const m of Work.validate(it, { requirements: A.requirements, items: ids.filter(x => x !== String(it.id)), jiraKeys: Work.jiraHeld(A.work.filter(x => x !== it)), scenarios: A.parityIds, screens: A.ui ? A.ui.specs.map(f => f.path.split('/').pop().replace(/\.json$/, '')) : [], features: [...(A.features || []).map(f => f.path), ...(A.featureBad || [])].map(p => String(p).split('/').pop().replace(/\.ya?ml$/, '')) })) A.workErrors.push({ path: it._path, line: 1, msg: m });
    if (seen.has(it.id)) A.workErrors.push({ path: it._path, line: 1, msg: `${it.id}: duplicate work item id` });
    seen.add(it.id);
  }
  for (const u of Work.coverage(A.work, A.requirements)) {
    const r = A.requirements.find(x => x.id === u.requirement);
    A.workWarnings.push({ ...u, path: r && r._path || `requirements/${u.requirement}.yaml`, msg: `Requirement ${u.requirement} lists ${u.element} but no work item covers it. Add it to an item or make a new item.` });
  }
  refreshDigest();
}

// inbox/<KEY>.yaml: Jira issues swept by scripts/sweep-jira.py, suggestions only. Accept makes the work item (a human
// action, through the New item flow); Dismiss moves the entry to inbox/dismissed/ so a later sweep does not offer it again.
async function loadInbox() {
  A.inbox = [];
  let files = [];
  try { files = await host.list('inbox', ['.yaml', '.yml']); } catch { files = []; }
  for (const f of files) {
    try {
      const o = jsyaml.load(textOf(f.path) ?? f.text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) continue;
      A.inbox.push({ ...o, id: o.id || f.path.split('/').pop().replace(/\.ya?ml$/, ''), _path: f.path });
    } catch { /* an unreadable entry is not offered; the file is still there to fix */ }
  }
  A.inbox.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}
// What a freeze carries for an item's evidence (S7): the parity report read fresh from disk, the inbox entry for a Jira key. Core.handoverPlan cuts it down.
async function freezeEvidence(item) {
  const out = [];
  for (const e of item && Array.isArray(item.evidence) ? item.evidence : []) {
    if (!e || typeof e !== 'object') continue;
    if (e.parity != null) {
      let report = null;
      try { report = JSON.parse(await host.read(`parity/reports/${e.parity}.json`)); } catch { report = null; }
      out.push({ parity: e.parity, step: e.step, report });
    } else if (e.jira != null) out.push({ jira: e.jira, inbox: (A.inbox || []).find(x => Work.inboxKey(x) === String(e.jira)) || null });
    else if (e.escape != null) out.push({ escape: e.escape });
    else if (e.bug != null) out.push({ bug: e.bug, expected: e.expected, actual: e.actual });
  }
  return out;
}
function inboxHtml() {
  const rows = Work.inboxPending(A.inbox, A.work);
  if (!rows.length) return '';
  const li = e => {
    const k = Work.inboxKey(e), j = e.jira && typeof e.jira === 'object' ? e.jira : {};
    const tags = [j.type, ...(Array.isArray(j.labels) ? j.labels : []), ...(Array.isArray(j.components) ? j.components : [])].filter(x => typeof x === 'string');
    return `<li><span class="id">${esc(k)}</span> ${esc(e.title || '')}${tags.length ? ` <span class="desc">${esc(tags.join(', '))}</span>` : ''}${e.swept ? ` <span class="desc">swept ${esc(e.swept instanceof Date ? e.swept.toISOString().slice(0, 10) : String(e.swept).slice(0, 10))}</span>` : ''}
      <button class="btn primary" data-work="inboxaccept" data-key="${esc(k)}">Accept</button> <button class="btn" data-work="inboxfix" data-key="${esc(k)}">Fix as repo item</button> <button class="btn" data-work="inboxdismiss" data-key="${esc(k)}">Dismiss</button></li>`;
  };
  return `<div class="block" data-inbox><h3>Inbox (${rows.length})</h3><div class="note">Jira issues assigned to you that scripts/sweep-jira.py found. Accept opens New item with the Jira target filled in (Fix as repo item makes a freezable repo item that names the issue as evidence); Dismiss keeps the issue from coming back.</div><ul>${rows.map(li).join('')}</ul></div>`;
}
async function workInboxAccept(key) {
  const e = Work.inboxPending(A.inbox, A.work).find(x => Work.inboxKey(x) === key); if (!e) return;
  await workNew({ jira: key, title: e.title || '' });
}
async function workInboxFix(key) {
  const e = Work.inboxPending(A.inbox, A.work).find(x => Work.inboxKey(x) === key); if (!e) return;
  const requirement = await pickRequirement(null, true); if (!requirement) return;
  const elements = await pickElements(requirement); if (!elements) return;
  await workNew({ requirement, elements, evidence: [{ jira: key }], title: e.title || '' });
}
async function workInboxDismiss(key) {
  const e = (A.inbox || []).find(x => Work.inboxKey(x) === key && x._path && !x._path.startsWith('inbox/dismissed/')); if (!e) return;
  const text = textOf(e._path) ?? await host.read(e._path);
  await host.write(`inbox/dismissed/${e._path.split('/').pop()}`, text);
  await host.remove(e._path);
  A.tree = await host.tree(); await loadInbox(); renderAll({ keepEditor: true });
}

const workStates = () => Work.states(A.work || [], A.ledger || []);
const workRel = it => it.repo || (Work.isRepo(it) ? null : '.');
const entryText = e => { const k = Work.KINDS.find(x => e && e[x] !== undefined); return k ? `${k}: ${e[k]}` : '(empty entry)'; };

const workFrozen = () => Work.frozenBy(A.ledger || []);
// designc.json work.wip: how many items may be active at once (default 3). The freeze horizon is that plus two.
const workWip = () => { const n = Number((A.cfg.work || {}).wip); return Number.isInteger(n) && n >= 0 ? n : 3; };
function horizonNote() {
  const h = Work.horizon(A.work || [], workStates(), workFrozen(), workWip());
  return `<div class="hint"${h.over ? ' style="color:var(--warn)"' : ''}>${h.frozen} frozen and not built. The freeze horizon is the WIP limit plus two (${h.limit}). ${h.over ? 'You are past it: finish or re-plan before freezing more, because frozen designs go stale.' : 'Freeze small; the rest of the design can wait.'}</div>`;
}

// ---------------------------------------------------------------- digest 
const lastLookKey = () => `designc.lastLook:${A.root ? (A.root.root || A.root.name) : ''}`;
function lastLook() { try { return Number(localStorage.getItem(lastLookKey())) || 0; } catch { return 0; } }
function markLooked() { try { localStorage.setItem(lastLookKey(), String(Date.now())); } catch { /* no storage: the digest keeps everything */ } }

// Recomputes the four buckets, checks "on main" for the commits claimed done, and notifies when the first two
// buckets (needs a decision, failed a gate) hold something new. The first computation only sets the baseline.
async function refreshDigest() {
  if (WK.digesting || !A.work || !A.ledger) return;
  WK.digesting = true;
  try {
    const st = workStates();
    for (const it of A.work.filter(i => st[i.id] === 'done' && Work.isRepo(i))) {
      const dn = A.ledger.filter(e => e.kind === 'item_done' && e.item === it.id).pop();
      if (!dn || !dn.commit || WK.onMain[dn.commit] === true) continue;
      try { const r = await host.workOnMain(workRel(it), dn.commit); WK.onMain[dn.commit] = r && !r.error ? r.onMain : null; } catch { WK.onMain[dn.commit] = null; }
    }
    const d = Work.digest({ items: A.work, states: st, events: A.ledger, onMain: WK.onMain, wip: workWip(), lastLook: lastLook(), scenarios: A.parityIds || [] });
    const sig = Work.digestSignature(d), changed = WK.sig !== null && sig !== WK.sig;
    const had = WK.digest && JSON.stringify(WK.digest) !== JSON.stringify(d);
    WK.digest = d;
    if (changed && (d.needs.length || d.failed.length)) {
      try { new Notification('designc', { body: `${plural(d.needs.length, 'item')} need a decision, ${plural(d.failed.length, 'item')} failed a gate.` }); } catch { /* no notifications here */ }
    }
    WK.sig = sig;
    renderBadges();
    if (had !== false && A.active === 'special:work') renderAll({ keepEditor: true });
  } finally { WK.digesting = false; }
}

function digestHtml() {
  const d = WK.digest;
  if (!d) return '';
  const row = (inner) => `<li>${inner}</li>`;
  const open = it => it ? ` <button class="lnk" data-file="work/${esc(it)}.yaml">Open ${esc(it)}</button>` : '';
  const needs = d.needs.map(n => row(`${esc(n.text)}${n.element ? ` <span class="desc">on ${esc(n.element)}</span>` : ''} <span class="desc">${esc(when(n.ts))}</span>${n.kind === 'needs_decision' ? `${ndOptionsHtml(n.id)} <button class="lnk" data-ndans="${esc(n.id)}">Answer with a decision</button> <button class="lnk" data-ndres="${esc(n.id)}">Mark resolved</button>` : n.kind === 'parked_run' ? ` ${n.resumable === false ? '' : resumeButton(n.id)}<button class="lnk" data-a="builddash">Show in Build</button>${n.handover ? ` <button class="lnk" data-hvclose="${esc(n.handover)}" data-outcome="abandoned" title="The run will not be resumed: its handover's spend becomes final">Close handover</button>` : ''}` : open(n.item)}`)).join('');
  const failed = d.failed.map(f => row(`${esc(f.text)}${open(f.item)}`)).join('');
  const done = d.done.map(x => row(`${esc(x.item)}${x.commit ? ` <span class="desc">at ${esc(String(x.commit).slice(0, 7))}</span>` : ''}${open(x.item)}`)).join('');
  const waiting = d.waiting.map(w => row(`${esc(w.text)}${open(w.item)}`)).join('');
  // Only sections with something in them are drawn; the empty ones fold into one line, so the work items stay near the top.
  const sec = (title, body) => `<div class="note"><b>${esc(title)}</b><ul>${body}</ul></div>`;
  const parts = [['Needs a decision', d.needs, needs], ['Failed a gate', d.failed, failed], ['Built since last look', d.done, done], ['Waiting', d.waiting, waiting]];
  const full = parts.filter(p => p[1].length), empty = parts.filter(p => !p[1].length);
  const line = full.length ? '' : `<div class="note" data-digestempty>Nothing new. ${d.wip.active} active, WIP limit ${d.wip.limit}.</div>`;
  return `<div class="block"><h3>Digest<span class="spacer"></span><button class="btn" data-work="seen" title="Clears Built since last look. What needs you stays until it is answered or closed">Mark as seen</button></h3>
    ${full.map(p => sec(`${p[0]} (${p[1].length})`, p[2])).join('')}${line}${full.length && empty.length ? `<div class="desc" data-digestempty>Nothing in: ${esc(empty.map(p => p[0]).join(', '))}.</div>` : ''}</div>`;
}

// Has the design moved under each frozen item ? Runs after render, re-renders once when a
// result changed, and records `item_recheck` only when the answer for that handover differs from the last one.
const recheckKey = (it, frozen) => `${frozen[it.id].handover}|${JSON.stringify([it.elements, it.requirement])}|${A.decisions.map(d => d.id + d.status).join()}`;
async function refreshRecheck() {
  if (WK.rechecking || !A.work || !A.model) return;
  if (WK.modelRef !== A.model) { WK.modelRef = A.model; WK.recheck = {}; }
  const frozen = workFrozen(), st = workStates();
  const todo = A.work.filter(i => Work.isRepo(i) && frozen[i.id] && st[i.id] !== 'done' && (WK.recheck[i.id] || {}).key !== recheckKey(i, frozen));
  if (!todo.length) return;
  WK.rechecking = true;
  try {
    for (const it of todo) {
      const key = recheckKey(it, frozen);
      const h = A.handovers.find(x => x.id === frozen[it.id].handover);
      if (!h || !h.model || !Array.isArray(h.in_scope)) { WK.recheck[it.id] = { unknown: true, key }; continue; }
      if (!WK.models[h.id]) WK.models[h.id] = await readFrozenModel(h);
      if (!WK.models[h.id]) { WK.recheck[it.id] = { unknown: true, key }; continue; }
      const r = Core.workRecheck({ item: it, frozen: { model: WK.models[h.id], inScope: h.in_scope, requirements: h.requirements || [] },
        model: A.model, decisions: A.decisions, requirements: A.requirements });
      WK.recheck[it.id] = { ...r, handover: h.id, key };
      const text = JSON.stringify(r.reasons.map(x => x.text));
      // What this window appended wins only until the loaded ledger holds that event (matched by event_id, so another writer's entry cannot retire it). Kept per registry, and only for appends that succeeded.
      const rk = `${A.root ? (A.root.root || A.root.name) : ''}\0${it.id}`, last = Work.lastRecheck(A.ledger, it.id, WK.rechecked[rk]);
      if (!last || last.handover !== h.id || last.stale !== r.stale || JSON.stringify(last.reasons) !== text) {
        const ev = { handover: h.id, stale: r.stale, reasons: r.reasons.map(x => x.text) };
        const res = await recordEvent('item_recheck', { item: it.id, ...ev });
        if (res && res.ok && res.event) WK.rechecked[rk] = { ...ev, event_id: res.event.event_id };
      }
    }
  } finally { WK.rechecking = false; }
  renderAll({ keepEditor: true });
}

// The gate as this item sees it, or null when the item cannot be judged yet (no gate, not a repo item, problems in its file).
// Warnings on an item's elements: for the person to check, they do not block the freeze.
// Errors that concern no particular item (tokens, evals, contract gaps...). Folded, plain English: not this item's blockers, but a freeze still stops on them.
// L2: the line every work item carries. "Ready to start" or "N things first", each with the action that clears it (clauseActions, as in Design).
// Project-wide problems are listed too: a handover ships the whole model, so a freeze still stops on them. Deferred ones come back at merge.
function startLineHtml(sg) {
  const st = Work.startState(sg), fcNote = fcNotesHtml(sg.itemId);
  const deferred = st.deferred ? `<div class="hint" data-startdeferred>Deferred to Built: ${st.deferred} (red checks, business sign-off). They don't stop you starting.</div>` : '';
  if (st.ready) return `<div class="note" data-startline="ready"><span class="tag pass">Ready to start</span>${sg.outside ? ` <span class="hint">${plural(sg.outside, 'blocking clause')} elsewhere in the design ${sg.outside === 1 ? 'does' : 'do'} not touch it.</span>` : ''}${deferred}</div>${fcNote}`;
  const row = (c, wide) => c.kind === 'factory'
    ? `<div class="clause" data-factoryrow="${esc(c.code)}"><span class="k">first</span><span>Factory would refuse: ${esc(c.text)}${c.fix ? `<span class="help">${esc(c.fix)}</span>` : ''}</span><span class="acts">${fcActions(c)}</span></div>`
    : `<div class="clause"><span class="k">${wide ? 'project' : 'first'}</span><span>${esc(c.text)}${wide ? '<span class="help">not about this item, but a handover ships the whole model</span>' : ''}</span><span class="acts">${clauseActions(c)}</span></div>`;
  return `<details class="note" data-startline="first"><summary><span class="tag warning">${plural(st.count, 'thing')} first</span></summary>${st.own.map(c => row(c, false)).join('')}${st.wide.map(c => row(c, true)).join('')}</details>${deferred}${fcNote}`;
}
function itemWarningsHtml(sg) {
  if (!sg.warnings.length) return '';
  return `<div class="note"><b>${plural(sg.warnings.length, 'warning')} to check, not blocking.</b><ul>${sg.warnings.slice(0, 6).map(c => `<li>${esc(c.finding ? `${c.finding.code} on ${c.finding.loc.label}: ${c.finding.msg}` : c.text)}</li>`).join('')}</ul>${sg.warnings.length > 6 ? `and ${sg.warnings.length - 6} more. ` : ''}<button class="btn" data-work="gate">Show gate</button></div>`;
}

// What the item's kind adds to freezing (Work.kindGate): the parsed registry it reads.
const kindCtx = () => ({ testScenarios: (A.testScenarios || []).map(t => ({ ...t.rec, _path: t.path })), scenarios: A.scenarios || [], decisions: A.decisions || [], ledger: A.ledger || [] });
// The scoped gate plus the clauses of the item's kind. `freezable` is false for a spike: it is never frozen.
function withKind(it, sg) {
  // L6b: an in-scope container or component with no code area (own or inherited) stops the freeze; the clause carries Suggest code areas.
  const noCode = Core.uncodedElements(A.model, it.elements || []).map(e => ({ kind: 'code', severity: 'error', text: `${e.id} has no code area, own or inherited from its container`, about: [e.name], el: e.id }));
  // R2: what `factory-s2 check` said about the draft handover, minus what designc states itself (a rule is shown once).
  const kg = Work.kindGate(it, kindCtx()), own = [...sg.clauses, ...noCode, ...kg.clauses, ...Work.reviewGate(it, reviewCtx(it)).clauses];
  const clauses = [...own, ...fcClauses(it, own)];
  return { ...sg, clauses, ready: clauses.length === 0, freezable: kg.freezable, kindNotes: kg.notes, itemId: it.id };
}
function itemGate(it) {
  if (!A.gate || !A.model || !Work.isRepo(it)) return null;
  return withKind(it, Core.scopedGate(A.gate, { model: A.model, elements: it.elements || [], requirement: Work.reqs(it), decisions: A.decisions, settled: Work.settled(it, A.ledger || []) }));
}

// S2: what the design merge defers to the build, for one item's Built gate: its own deferred warnings (red-until-built checks, business sign-off,
// fitness) and the failing parity scenarios of its requirements. Work.doneProblems words them.
function itemBuildBlockers(it) {
  if (!Work.isRepo(it)) return {};
  const sg = A.gate && A.model ? Core.scopedGate(A.gate, { model: A.model, elements: it.elements || [], requirement: Work.reqs(it), decisions: A.decisions }) : null;
  const par = typeof parityLast === 'function' ? Premerge.parityRows(Work.reqs(it).map(String), { testScenarios: (A.testScenarios || []).map(t => ({ id: String(t.rec.id), requirement: t.rec.requirement })), scenarios: A.parity || [], last: parityLast, divergences: (A.ledger || []).filter(e => e.kind === 'parity_divergence') }) : [];
  return { deferred: sg ? sg.warnings.filter(w => w && w.deferred === 'merge') : [], parityRows: par };
}

// Open repo items whose scoped gate is ready: they can be frozen while the whole gate still says no.
function itemsReadyToFreeze() {
  const st = workStates();
  return (A.work || []).filter(it => st[it.id] !== 'done' && (it.elements || []).length && (itemGate(it) || {}).ready && itemGate(it).freezable);
}
// Shown under a gate that is not ready: freezing one work item checks only its scope, which is how to try one piece.
function itemFreezeHint() {
  if (!A.work || !A.gate || A.gate.ready) return '';
  const ready = itemsReadyToFreeze();
  const text = ready.length
    ? `${ready.map(it => it.id).slice(0, 3).join(', ')}${ready.length > 3 ? ` and ${ready.length - 3} more` : ''} can be frozen now: a work item is checked only against its own elements.`
    : 'To try one piece before the whole gate is ready, freeze a work item: only the blocking items on its own elements count.';
  return `<div class="hint">${esc(text)}</div><button class="btn block" data-a="work">${ready.length ? 'Open Work' : 'Go to Work'}</button>`;
}

function workSidebar() {
  if (!A.work) return '<div class="hint">Loading work items…</div>';
  const st = workStates(), n = s => A.work.filter(i => st[i.id] === s).length;
  const rows = A.work.map(i => `<div class="item" data-file="${esc(i._path)}"><div class="l1"><span class="id">${esc(i.id)}</span><span class="tag">${esc(st[i.id])}</span></div><div class="l2">${esc(i.title || (i.target ? `${Object.keys(i.target)[0] || 'target'}` : Work.reqs(i).join(', ')) || '')}</div></div>`).join('');
  return section('work', `Work items (${A.work.length})`, rows || '<div class="hint">No work items yet. New item writes work/&lt;id&gt;.yaml.</div>',
    '<button title="New work item" data-work="new">+</button>') +
    horizonNote() +
    `<div class="hint">${n('backlog')} backlog · ${n('active')} active · ${n('done')} built. An item is Built only when the commit is on main and every gate passed at it.</div>`;
}

// The requirement files an item names that exist.
const itemReqs = it => Work.isRepo(it) ? Work.reqs(it).map(id => (A.requirements || []).find(x => x.id === id)).filter(Boolean) : [];

// Elements this item names that none of its requirements lists.
function outOfScope(it) {
  const rs = itemReqs(it);
  return rs.length ? (it.elements || []).filter(el => !rs.some(r => (r.elements || []).includes(el))) : [];
}

function scopeBlockHtml() {
  const w = A.workWarnings || [];
  if (!w.length) return '';
  const rows = w.map(u => `<li>${esc(u.element)} <span class="desc">of ${esc(u.requirement)}, in no item</span> <button class="btn" data-work="additem" data-req="${esc(u.requirement)}" data-el="${esc(u.element)}">Add to item</button> <button class="btn" data-work="newfor" data-req="${esc(u.requirement)}" data-el="${esc(u.element)}">New item</button></li>`).join('');
  return `<div class="block"><h3>Not covered by any item (${w.length})</h3><div class="note">These requirement elements have no work item. Nothing will build them until one does.</div><ul>${rows}</ul></div>`;
}

function recheckHtml(it, froze) {
  const r = froze && WK.recheck[it.id];
  if (!r) return '';
  if (r.unknown) return '<div class="note">Cannot re-check: the handover this item was frozen as has no model copy or scope record.</div>';
  if (!r.stale) return '<div class="note">Design unchanged for this item since it was frozen.</div>';
  return `<div class="note" style="color:var(--warn)"><b>The design moved since this item was frozen (${plural(r.reasons.length, 'reason')}).</b><ul>${r.reasons.map(x => `<li>${esc(x.text)}</li>`).join('')}</ul>Review the change, then Freeze again.</div>`;
}

function judgeNote(itemId, judge, doneCommit) {
  const j = Work.judgeScore(A.ledger || [], itemId, String(judge), doneCommit || null);
  if (!j) return ' <span class="desc">shown, never required</span>';
  return ` <span class="desc">score ${esc(String(j.score))} against ${esc(String(j.threshold))}, ${esc(j.outcome)}${j.stale ? ' (taken at another commit, stale)' : ''}; shown, never required</span>`;
}

// verdicts/*.yaml (records of kind verdict, docs/records.schema.json): read for the Work card's verdict line only.
// Never a gate input; a file that does not parse or validate goes to Problems through A.workErrors and is not counted.
async function loadVerdicts() {
  A.verdicts = [];
  let files = [];
  try { files = await host.list('verdicts', ['.yaml', '.yml']); } catch { files = []; }
  for (const f of files) {
    try {
      const o = jsyaml.load(textOf(f.path) ?? f.text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) throw new Error('expected a mapping at the top level');
      A.verdicts.push({ rec: o, path: f.path });
    } catch (e) { A.workErrors.push({ path: f.path, line: (e.mark && e.mark.line + 1) || 1, msg: e.reason || e.message }); }
  }
  for (const v of A.verdicts) for (const m of Records.validate('verdict', v.rec)) A.workErrors.push({ path: v.path, line: 1, msg: `verdict not counted: ${m}` });
}

// test-scenarios/*.yaml (records of kind test_scenario): one BDD case proving part of a requirement. Read for display
// and for the parity link; never a gate input. A file that does not parse, validate or name a known requirement goes to
// Problems through A.workErrors. A requirement with none, or a case with no parity scenario, is not a problem.
async function loadTestScenarios() {
  A.testScenarios = [];
  let files = [];
  try { files = await host.list('test-scenarios', ['.yaml', '.yml']); } catch { files = []; }
  for (const f of files.sort((a, b) => a.path.localeCompare(b.path))) {
    try {
      const o = jsyaml.load(textOf(f.path) ?? f.text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) throw new Error('expected a mapping at the top level');
      A.testScenarios.push({ rec: o, path: f.path });
    } catch (e) { A.workErrors.push({ path: f.path, line: (e.mark && e.mark.line + 1) || 1, msg: e.reason || e.message }); }
  }
  const recs = [...(A.requirements || []).map(r => ({ kind: 'requirement', path: r._path, rec: r })), ...A.testScenarios.map(t => ({ kind: 'test_scenario', path: t.path, rec: t.rec }))];
  const lint = Records.lint(recs).filter(x => A.testScenarios.some(t => t.path === x.path));
  for (const t of A.testScenarios) {
    for (const m of Records.validate('test_scenario', t.rec)) A.workErrors.push({ path: t.path, line: 1, msg: `test scenario not counted: ${m}` });
    for (const x of lint.filter(l => l.path === t.path)) A.workErrors.push({ path: t.path, line: 1, msg: `${x.id}: ${x.msg}` });
  }
  A.testScenarioIds = A.testScenarios.map(t => String(t.rec.id));
  refreshCoverage();
  gapsInvalidate(); // the dry runs behind the gaps cards are about the files as they were
}

// Element refs to hierarchical ids (System/Container) through the open model, as the headless core reads them.
function elResolver() {
  const m = A.model;
  return m ? Object.assign(ref => { const e = Core.resolveElement(m, ref); return e ? m.label(e.id) : null; }, { nameOf: id => { const e = Core.resolveElement(m, id); return e ? e.name : null; } }) : null;
}

// procedures/*.yaml (records of kind procedure, written by a person): the steps a coding agent receives in its context
// bundle. Read for the Work card's memory line only; never a gate input. Problems go to Problems through A.workErrors.
async function loadProcedures() {
  A.procedures = [];
  let files = [];
  try { files = await host.list('procedures', ['.yaml', '.yml']); } catch { files = []; }
  for (const f of files) {
    const text = textOf(f.path) ?? f.text;
    try {
      const o = jsyaml.load(text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) throw new Error('expected a mapping at the top level');
      A.procedures.push({ rec: o, path: f.path, text });
    } catch (e) { A.workErrors.push({ path: f.path, line: (e.mark && e.mark.line + 1) || 1, msg: e.reason || e.message }); }
  }
  for (const p of A.procedures) for (const m of Records.validate('procedure', p.rec)) A.workErrors.push({ path: p.path, line: 1, msg: `procedure not given to agents: ${m}` });
}

// One line on a card: the bound procedures an agent building this item receives, and how past runs on its elements
// ended (Memory.episodes from the ledger's trace and outcome rows). Display only.
function memoryHtml(it) {
  if (!(it.elements || []).length) return '';
  const resolve = elResolver();
  const procs = Memory.procedures(A.procedures || [], it.elements, resolve).procedures;
  const eps = Memory.recall(Memory.episodes(A.ledger || [], { items: A.work }), it.elements, { resolve, limit: 50 });
  if (!procs.length && !eps.length) return '';
  const c = Memory.summary(eps);
  const causes = Object.entries(c.causes).map(([k, n]) => `${k.replace(/_/g, ' ')} ${n}`).join(', ');
  const runs = eps.length ? `Past tasks on these elements: ${c.passed} passed, ${c.failed} failed${c.open ? `, ${c.open} not finished` : ''}${causes ? ` (${causes})` : ''}.` : '';
  const pl = procs.length ? `Procedures given to agents: ${procs.map(p => `${p.title} (v${p.version})`).join(', ')}.` : '';
  return `<div class="note">${esc([pl, runs].filter(Boolean).join(' '))}</div>`;
}

// Improve: System 3 over procedures (ProcLoop.review). Each procedure's version in the file now, judged from the trace
// rows that gave it to an agent; the person binds or retires. Display and suggestions only, never a gate input.
const PROC_TAG = { proposed: 'minted', untested: '', proven: 'bound', mixed: 'warning', struggling: 'fail', retired: 'superseded' };
function proceduresHtml() {
  const s = ProcLoop.settings(A.cfg);
  const stats = Memory.procedureStats(Memory.episodes(A.ledger || [], { items: A.work }));
  if (!(A.procedures || []).length && !stats.some(x => String(x.id).includes(':'))) return '';
  const r = ProcLoop.review({ procedures: (A.procedures || []).map(p => ({ ...p, text: textOf(p.path) ?? p.text })), stats, settings: s });
  const pct = x => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const notes = [...s.problems.map(m => `designc.json: ${m}`), ...r.invalid.map(x => `${x.path}: not judged (${x.errors.join('; ')})`)];
  const btn = x => x.action === 'bind' ? `<button class="btn" data-procstatus="bound" data-procpath="${esc(x.path)}">Bind</button>`
    : x.action === 'retire' ? `<button class="btn" data-procstatus="retired" data-procpath="${esc(x.path)}">Retire</button>` : '';
  return `<div class="block"><h3>Procedures<span class="spacer"></span><span class="note-i">${[...r.rows, ...r.external].filter(x => x.judgement === 'struggling').length} struggling</span></h3>
    <div class="note">How tasks ended when an agent was given each procedure, from <code>procedures/</code> and the pipeline's <code>trace</code> rows. Given means it was in the agent's context, not that the agent followed it. Judged on the version in the file now once it was given in ${s.minUses} finished tasks: proven at ${pct(s.proven)} passed or more, struggling at ${pct(s.struggling)} or less. Thresholds are <code>improve.procedures</code> in designc.json. These are suggestions: only you bind or retire a procedure.</div>
    ${notes.map(w => `<div class="note" style="color:var(--warn)">${esc(w)}</div>`).join('')}
    <div class="tw2"><table class="t"><tr><th>Procedure</th><th>Version</th><th class="num">Given in</th><th class="num">Passed</th><th class="num">Delivered</th><th>Earlier versions</th><th>Judgement</th><th></th></tr>${r.rows.map(x => `<tr><td><span class="id">${esc(x.id)}</span> ${esc(x.title)}</td><td>v${esc(x.version)}</td><td class="num">${fmtN(x.uses)}</td><td class="num">${pct(x.rate)}</td><td class="num">${fmtN(x.delivered)}</td><td>${x.older.length ? esc(x.older.map(o => `v${o.version}: ${pct(o.rate)} of ${o.uses}`).join(', ')) : '<span style="color:var(--fg3)">none</span>'}</td><td><span class="tag ${PROC_TAG[x.judgement] || ''}">${esc(x.judgement)}</span><div style="color:var(--fg3);font-size:11.5px">${esc(x.reason)}</div></td><td>${btn(x)}<button class="lnk" data-file="${esc(x.path)}">Open</button></td></tr>`).join('')}</table></div>
    ${r.external.length ? `<h4>The pipeline's own prompts and policies</h4>
    <div class="note">Named in trace rows as <code>prompt:</code>, <code>policy:</code> or <code>target:policy</code>. Their source of truth is the pipeline's repository, so a struggling one is a change to propose there, made as a git change and merged by a person. A new hash is a new version even when the declared version is the same.</div>
    <div class="tw2"><table class="t"><tr><th>Entry</th><th>Version</th><th class="num">Given in</th><th class="num">Passed</th><th class="num">Delivered</th><th>Earlier hashes</th><th>Judgement</th></tr>${r.external.map(x => `<tr><td><span class="id">${esc(x.id)}</span><div style="color:var(--fg3);font-size:11.5px">${esc(x.source)}</div></td><td>v${esc(x.version)} <span style="color:var(--fg3)">${esc(trunc(x.hash, 18))}</span></td><td class="num">${fmtN(x.uses)}</td><td class="num">${pct(x.rate)}</td><td class="num">${fmtN(x.delivered)}</td><td>${x.older.length ? esc(x.older.map(o => `${trunc(o.hash, 18)}: ${pct(o.rate)} of ${o.uses}`).join(', ')) : '<span style="color:var(--fg3)">none</span>'}</td><td><span class="tag ${PROC_TAG[x.judgement] || ''}">${esc(x.judgement)}</span><div style="color:var(--fg3);font-size:11.5px">${esc(x.reason)}</div></td></tr>`).join('')}</table></div>` : ''}
    ${r.ignored ? `<div class="note">${esc(plural(r.ignored, 'other trace entry'))} name no file in procedures/ and are not judged.</div>` : ''}</div>`;
}
// Improve: System 3 knowledge health (Knowledge.health) beside parity coverage, which is counted here from the Parity
// view's scenarios so the core keeps no parity logic. Display only, never a gate input; nothing here writes.
function knowledgeHtml() {
  const decs = (A.decisions || []).filter(d => d && d.id != null);
  const scen = A.parity || [];
  if (!decs.length && !scen.length) return '';
  const h = Knowledge.health({ decisions: decs, episodes: Memory.episodes(A.ledger || [], { items: A.work }), events: A.ledger || [], resolve: elResolver() });
  const latest = id => parityResults(id).reduce((a, e) => (!a || (e._ts || 0) >= (a._ts || 0) ? e : a), null);
  const pass = scen.filter(x => { const l = latest(x.id); return l && l.outcome === 'pass'; }).length;
  const t = h.tokens, mean = x => (x.mean == null ? '—' : `${fmtN(x.mean)} <span style="color:var(--fg3)">over ${fmtN(x.rows)}</span>`);
  const row = (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`;
  const ids = xs => xs.length ? xs.map(x => `<span class="id">${esc(x)}</span>`).join(' ') : '<span style="color:var(--fg3)">none</span>';
  return `<div class="block"><h3>Knowledge health<span class="spacer"></span><span class="note-i">${fmtN(h.live)} live decisions</span></h3>
    <div class="note">Keep the live set small: a decision a check or rule enforces can be cited by its id, one no task touches may be retired, and a new one should supersede an old one rather than add to it. Live means bound and not superseded or retired. These are suggestions; nothing here changes a file.</div>
    <div class="tw2"><table class="t"><tr><th>Area</th><th class="num">Live</th><th class="num">Enforced</th></tr>${h.areas.map(a => `<tr><td>${esc(a.area)}</td><td class="num">${fmtN(a.live)}</td><td class="num">${fmtN(a.enforced)}</td></tr>`).join('') || '<tr><td colspan="3" style="color:var(--fg3)">No bound decisions</td></tr>'}</table></div>
    <div class="tw2"><table class="t">
      ${row('Could graduate (enforced, cite by id)', ids(h.graduate.map(g => g.id)))}
      ${row('No recorded task touched their elements', h.unused == null ? '<span style="color:var(--fg3)">unknown: no tasks recorded yet</span>' : ids(h.unused))}
      ${row('Failure causes', h.recurrence.length ? h.recurrence.map(c => `${esc(c.cause)} ${fmtN(c.count)} in ${esc(plural(c.runs, 'run'))}${c.recurring ? ' <span class="tag warning">recurring</span>' : ''}`).join(', ') : '<span style="color:var(--fg3)">none</span>')}
      ${row('Tokens per task with a context bundle', `${mean(t.withBundle)}${t.bundles ? ` <span style="color:var(--fg3)">(${esc(plural(t.bundles, 'bundle'))})</span>` : ''}`)}
      ${row('Tokens per task without one', mean(t.withoutBundle))}
      ${row('Parity coverage', scen.length ? `${fmtN(pass)} of ${esc(plural(scen.length, 'scenario'))} pass on the latest result` : '<span style="color:var(--fg3)">no parity scenarios</span>')}
    </table></div></div>`;
}
// Human only, like Bind on a procedure: a structured test scenario goes from minted to bound by rewriting its one top-level
// status line, after a confirmation, and only when it has no open question. Not a gate input yet (B4).
async function bindTestScenario(path) {
  const t = (A.testScenarios || []).find(x => x.path === path);
  if (!t) return;
  const b = A.buffers.get(path);
  if (b && b.dirty) return toast(`${path} has unsaved edits. Save it first, so you bind the file you reviewed.`, 'warning');
  const text = textOf(path) ?? await readText(path);
  let rec; try { rec = jsyaml.load(text); } catch (e) { return toast(`${path}: ${e.reason || e.message}`, 'warning'); }
  const why = TestScenarios.bindProblem(rec);
  if (why) return toast(`${rec && rec.id || path} cannot be bound: ${why}.`, 'warning');
  const next = ProcLoop.setStatus(text, 'bound');
  if (next == null) return toast(`${path} has no single top-level status line to change. Edit it by hand.`, 'warning');
  if (!confirm(`Bind test scenario ${rec.id}? You are saying it states the behaviour of "${rec.source || rec.title}" correctly, examples included.`)) return;
  await host.write(path, next);
  await loadTestScenarios(); recompile(); renderAll({ keepEditor: true });
  toast(`${rec.id} is bound.`, 'info');
}
// Human only: Bind or Retire changes the one top-level status line of the procedure file, after a confirmation.
async function setProcedureStatus(path, status) {
  const p = (A.procedures || []).find(x => x.path === path);
  if (!p) return;
  const b = A.buffers.get(path);
  if (b && b.dirty) return toast(`${path} has unsaved edits. Save it first, so you ${status === 'bound' ? 'bind' : 'retire'} the file you reviewed.`, 'warning');
  const text = textOf(path) ?? p.text;
  const next = ProcLoop.setStatus(text, status);
  if (next == null) return toast(`${path} has no single top-level status line to change. Edit it by hand.`, 'warning');
  const msg = status === 'bound'
    ? `Bind procedure ${p.rec.id} v${p.rec.version}? From now on coding agents working on its elements get it in their context.`
    : `Retire procedure ${p.rec.id} v${p.rec.version}? Coding agents stop getting it. To improve it instead, edit the steps, raise the version and keep it bound.`;
  if (!confirm(msg)) return;
  await host.write(path, next);
  await loadProcedures(); renderAll({ keepEditor: true });
  toast(`${p.rec.id} is ${status}.`, 'info');
}

// One line on a card: what bound verdicts say about the item's elements (and the ui:/test: ids beside them).
function verdictsHtml(it) {
  if (!(A.verdicts || []).length || !(it.elements || []).length) return '';
  const resolve = elResolver();
  const r = Verdicts.query({ verdicts: A.verdicts, items: A.work }, { scope: { work_item: it.id }, resolve });
  if (r.error) return '';
  const c = Verdicts.summary(r);
  if (c.none === r.nodes.length) return '';
  const parts = ['matched', 'accepted', 'diverged', 'conflict', 'none'].filter(k => c[k]).map(k => `${c[k]} ${k === 'none' ? 'without a verdict' : k === 'conflict' ? 'in conflict' : k}`);
  const warn = c.diverged || c.conflict;
  const list = r.nodes.filter(n => n.verdict !== 'matched').map(n => `<li>${esc(n.name || n.node_id)}: ${n.conflict ? `conflict (${esc(n.conflict.join(', '))})` : esc(n.verdict || 'no verdict')}</li>`).join('');
  return `<div class="note"${warn ? ' style="color:var(--warn)"' : ''}>Verdicts: ${esc(parts.join(', '))}.${list ? `<ul>${list}</ul>` : ''}</div>`;
}

// An item with no kind: designc's guess as one click, and a menu for another kind. Confirming writes `kind:` into the file.
function kindChipHtml(it) {
  const g = Work.suggestKind(it, { requirements: A.requirements || [] });
  const opts = Work.ITEM_KINDS.filter(k => !g || k !== g.kind).map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  return `<div class="note" data-kindchip>${g ? `<button class="btn primary" data-work="setkind" data-id="${esc(it.id)}" data-kind="${esc(g.kind)}" title="Writes kind: ${esc(g.kind)} into the file">Looks like ${esc(Work.KIND_LABELS[g.kind])}: confirm</button> <span class="desc">${esc(g.why)}</span> `
    : '<span class="desc">What kind of work is this? It decides what done means.</span> '}<select data-kindpick="${esc(it.id)}" aria-label="Choose another kind"><option value="">${g ? 'Another kind…' : 'Choose a kind…'}</option>${opts}</select></div>`;
}
async function workSetKind(id, kind) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  const done = await editYaml(it._path, t => Work.setKind(t, kind));
  if (done === null) toast(`Could not edit ${it._path}. Add kind: ${kind} to it by hand.`, 'warning');
}
// The one click of Next: each action is one that already exists, or opens the file that needs the edit.
// What the item's requirements still hold as unfinished templates, for Work.nextFor: [{kind, requirement, id, path}]. A requirement that already has a finished record of that kind is not listed.
function itemUnfinished(it) {
  const out = [];
  for (const r of Work.reqs(it).map(String)) {
    const uf = unfinishedFor(r), finished = (A.acceptance || []).filter(a => String(a.requirement) === r).length - uf.acceptance.length;
    if (finished <= 0) uf.acceptance.forEach(u => out.push({ kind: 'acceptance', requirement: r, ...u }));
    uf.quality.forEach(u => out.push({ kind: 'quality', requirement: r, ...u }));
  }
  return out;
}
async function workKindNext(id, alt) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  const kg = Work.kindGate(it, kindCtx()), sg = itemGate(it);
  let n = Work.nextFor(it, [...kg.clauses, ...(sg ? sg.clauses : [])], itemUnfinished(it)); if (!n) return;
  if (alt != null) n = (n.alts || [])[+alt]; if (!n) return;
  if (n.action === 'writeacc') return newAcceptance(n.requirement);
  if (n.action === 'writeqas') return addSnippet('qas', { requirement: (A.requirements || []).find(r => String(r.id) === String(n.requirement)) || { id: n.requirement, elements: it.elements || [] } });
  if (n.action === 'acceptance') return draftAcceptance(n.requirement);
  if (n.action === 'quality') return n.requirement ? draftQualityScenarios(n.requirement) : openFile(it._path);
  if (n.action === 'open') return n.path ? openFile(n.path) : openFile(it._path);
  if (n.action === 'finding') return recordFinding(id);
  if (n.action === 'findinggrill') {
    const text = `Record the finding of spike ${id} ("${it.title || id}"). Ask me, one question at a time, what we learned and what it means for the design, then call mint_decision once with item "${id}" and the finding as its statement (effect "accept" unless it changes the design). Mint nothing until I have answered.`;
    if (!grillInPanel(text)) toast('Record the finding needs an agent: add an ACP agent or set llm in designc.json.', 'warning');
    return;
  }
  if (n.action === 'reprodraft') {
    const have = (A.testScenarios || []).find(t => Work.reproMatches(it, n.line, t.rec));
    const text = `Draft the repro steps of bug line ${n.line.id} of work item ${it.id}${have ? ` (${have.path})` : ''}: ${Untrusted.wrap(`bug line ${n.line.id}`, [n.line.text, n.line.expected && `expected: ${n.line.expected}`, n.line.actual && `actual: ${n.line.actual}`, n.line.steps && `steps: ${n.line.steps}`, n.line.given && `given: ${n.line.given}`].filter(Boolean).join('; '))}. Ask me what you cannot tell from that, then call fill_repro_scenario once with item "${it.id}", line "${n.line.id}", real given, when and then sentences (no TODO) and why. Never invent a step.`;
    if (!grillInPanel(text)) toast('Draft with the agent needs an agent: add an ACP agent or set llm in designc.json.', 'warning');
    return;
  }
  if (n.action === 'repro') {
    const have = (A.testScenarios || []).find(t => n.line.id ? Work.reproMatches(it, n.line, t.rec) : [].concat(t.rec.repro_of == null ? [] : t.rec.repro_of).map(String).includes(n.line.key));
    if (have) return openFile(have.path);
    const f = Work.reproStub(it, n.line, A.testScenarioIds || []);
    await host.write(f.path, f.text); A.tree = await host.tree();
    await loadTestScenarios(); recompile(); renderAll({ keepEditor: true });
    return openFile(f.path);
  }
}

// + Add on a feature item (an acceptance criterion per requirement it carries) and a performance item (a quality scenario).
function addKindHtml(it, state) {
  if (state === 'done' || !Work.isRepo(it)) return '';
  const k = Work.kindOf(it);
  const b = (w, req, text, tip) => `<button class="btn" data-work="${w}" data-id="${esc(it.id)}" data-req="${esc(req)}" title="${esc(tip)}">${esc(text)}</button>`;
  if (k === 'feature') return `<div class="note">${Work.reqs(it).map(r => b('addac', r, `+ Add AC for ${r}`, 'Open a pre-filled acceptance criterion; Tab walks the blanks, Ctrl+S saves')).join(' ')}</div>`;
  if (k === 'performance') return `<div class="note">${Work.reqs(it).map(r => b('addqas', r, `+ Add quality scenario${Work.reqs(it).length > 1 ? ` for ${r}` : ''}`, 'Open a pre-filled quality scenario; Tab walks the blanks, Ctrl+S saves')).join(' ')}</div>`;
  return '';
}
// The bug lines of a bug item: id, one line, its tracker key, and what repro test it has and how that last ran (a result is recorded by the
// pipeline; with none it says "not run yet", designc has no runner of its own). Split out moves a line into an item of its own.
function bugLinesHtml(it, state) {
  if (Work.kindOf(it) !== 'bug' || !Work.isRepo(it)) return '';
  const lines = Work.bugLines(it), open = state !== 'done';
  const imp = open ? `<button class="btn" data-work="importbugs" data-id="${esc(it.id)}" title="Add the lines of a CSV exported from your tracker (Jira, Azure DevOps)">Import bugs</button> <button class="btn" data-work="jirabugs" data-id="${esc(it.id)}" title="Add a bug line from a Jira ticket: paste its text or fetch it by key; you check each line first">Import from Jira</button>` : '';
  const add = open ? `<button class="btn" data-work="addbug" data-id="${esc(it.id)}" title="Open a pre-filled bug line in the item file; Tab walks the blanks, Ctrl+S saves">+ Add bug line</button>` : '';
  if (!lines.length) return imp ? `<div class="note">No bug lines yet. ${add} ${imp}</div>` : '';
  const rows = lines.map(l => {
    const mine = (A.testScenarios || []).filter(t => Work.reproMatches(it, l, t.rec, lines));
    const stat = mine.length ? mine.map(t => { const r = Work.scenarioResult(A.ledger || [], t.rec.id);
      return `<button class="lnk" data-file="${esc(t.path)}">${esc(t.rec.id)}</button> <button class="lnk" data-work="rmts" data-id="${esc(t.rec.id)}" title="Remove this test scenario; one card shows every file it changes">Remove</button> <span class="desc">${r ? (r.outcome === 'pass' ? 'passed' : r.outcome === 'fail' ? 'failed' : 'could not run') : 'not run yet'}</span>`; }).join(', ') : '<span class="desc">no repro test yet</span>';
    return `<li data-bugline="${esc(l.id)}"><span class="id">${esc(l.id)}</span> ${esc(trunc(l.text, 90))}${l.source && l.source !== l.text ? ` <span class="tag">${esc(l.source)}</span>` : ''}${Work.givenGuessed(l) ? ' <span class="desc" data-guessed="given" title="No starting state is written on this line, so its repro starts from a guess. Add given: to the line to replace it.">(starting state guessed)</span>' : ''} · ${stat}${open ? ` <button class="lnk" data-work="addts" data-id="${esc(it.id)}" data-line="${esc(l.id)}" title="Open a pre-filled test scenario that reproduces this line (repro_of is set)">+ Add test scenario</button>` : ''}${open && lines.length > 1 ? ` <button class="lnk" data-work="splitout" data-id="${esc(it.id)}" data-line="${esc(l.id)}" title="Move this line into an item of its own, with the same requirement and elements">Split out</button>` : ''}${open ? ` <button class="lnk" data-work="rmbug" data-id="${esc(it.id)}" data-line="${esc(l.id)}" title="Remove this line; its id is kept so it is never reused. One card shows every file it changes">Remove</button>` : ''}</li>`;
  }).join('');
  return `<div class="note"><b>Bug lines (${lines.length})</b> ${add} ${imp}<ul>${rows}</ul></div>`;
}

function workItemHtml(it, st, active) {
  const state = st[it.id] || 'backlog';
  const problems = A.workErrors.filter(e => e.path === it._path).map(e => e.msg);
  const refused = WK.refused[it.id] || [];
  const clashes = state === 'backlog' ? Work.conflicts(it, active, { nodes: Landing.changeNodes(A.landings || [], A.work || []) }) : [];
  const deps = (it.depends_on || []).filter(d => st[d] !== 'done');
  const done = (A.ledger || []).filter(e => e.kind === 'item_done' && e.item === it.id).pop();
  const gateLast = cmd => (A.ledger || []).filter(e => e.kind === 'item_gate' && e.item === it.id && e.gate === cmd).pop();
  const dw = (Array.isArray(it.done_when) ? it.done_when : []).map(e => {
    const text = entryText(e), g = e && e.gate !== undefined ? gateLast(e.gate) : null;
    const note = g ? ` <span class="desc">last run ${esc(g.outcome)} at ${esc(String(g.commit || 'no commit').slice(0, 7))}${g.dirty ? ' (uncommitted changes, does not count)' : ''}</span>`
      : e && e.judge !== undefined ? judgeNote(it.id, e.judge, done && done.commit)
      : e && e.parity !== undefined ? parityNote(e) : '';
    return `<li>${esc(text)}${note}</li>`;
  }).join('');
  const what = it.target ? `${esc(Object.keys(it.target)[0] || '')} ${esc(Object.values(it.target)[0] || '')}` : `${esc(Work.reqs(it).join(', '))} · ${esc((it.elements || []).join(', '))}`;
  const sg = !problems.length ? itemGate(it) : null;
  const froze = workFrozen()[it.id];
  const btn = [`<button class="btn" data-file="${esc(it._path)}">Open file</button>`];
  if (state !== 'done' && Work.isRepo(it) && (A.requirements || []).length) btn.unshift(`<button class="btn" data-work="pickreqs" data-id="${esc(it.id)}" title="Tick every requirement you want built together; the elements follow. One item is one handover">Choose requirements</button>`);
  if (Work.isRepo(it)) btn.unshift(`<button class="btn" data-itemmap="${esc(it.id)}" title="Draw everything this item changes on the code map. Read only.">Show on code map</button>`);
  if (state !== 'done' && Work.isRepo(it)) btn.unshift(`<button class="btn" data-wz="open" data-id="${esc(it.id)}" title="Take this item from scope to handover, one step at a time">Open wizard</button>`);
  const ds = froze && state !== 'done' ? dispatchSetting() : null;
  if (ds) btn.unshift(ds.error ? `<button class="btn" disabled title="${esc(ds.error)}">Dispatch</button>`
    : `<button class="btn" data-work="dispatch" data-id="${esc(it.id)}" title="${esc(dispatchTitle(ds, froze.handover))}">${esc(ds.label)}</button>`);
  if (sg && state !== 'done' && sg.freezable !== false) btn.unshift(`<button class="btn" data-work="freeze" data-id="${esc(it.id)}" ${sg.ready ? '' : 'disabled title="Clear the blocking items below first"'}>${froze ? 'Freeze again' : 'Freeze item'}</button>`);
  if (state === 'backlog') btn.unshift(`<button class="btn primary" data-work="start" data-id="${esc(it.id)}" ${problems.length ? 'disabled title="Fix the problems in the file first"' : ''}>Start</button>`);
  // A bug item (Jira or a reported bug) not yet explained: Grill-me proposes why it got through and what check would have stopped it.
  if (state !== 'done' && Work.isRepo(it) && (Work.jiraKey(it) || Work.bugOf(it))) btn.push(it.cause ? `<span class="tag pass" title="${esc(`${it.cause.origin || ''}: ${it.cause.why || ''}`)}">cause: ${esc(it.cause.origin || 'recorded')}</span>` : `<button class="btn" data-work="why" data-id="${esc(it.id)}" title="Grill-me reads the bug against the design and proposes how it got through and the check that would have stopped it; you approve">Why did this happen?</button>`);
  if (state !== 'done' && Work.isRepo(it)) btn.push(`<button class="btn" data-work="jira" data-id="${esc(it.id)}" title="The Jira ticket for this item; leave blank for none">${it.jira ? 'Change Jira key' : 'Jira key'}</button>`);
  if (state !== 'done' && Work.isRepo(it) && typeof changeButton === 'function') btn.push(changeButton('item', it.id, 'btn'));
  if (state === 'active') btn.unshift(`<button class="btn" data-work="gates" data-id="${esc(it.id)}" ${WK.busy ? 'disabled' : ''}>Run gates</button>`, `<button class="btn primary" data-work="done" data-id="${esc(it.id)}" title="Built: the design is already merged; this checks the code. The commit must be on main and every gate must have passed at it.">Mark built</button>`);
  const kind = Work.kindOf(it), kg = state !== 'done' ? Work.kindGate(it, kindCtx()) : null;
  const next = kg ? Work.nextFor(it, [...kg.clauses, ...(sg ? sg.clauses : [])], itemUnfinished(it)) : null;
  return `<div class="block" data-workitem="${esc(it.id)}"><h3><span class="id">${esc(it.id)}</span> ${esc(it.title || '')}<span class="spacer"></span>${it.jira ? `<span class="tag" data-jira="${esc(it.jira)}" title="The Jira ticket for this item">${esc(it.jira)}</span> ` : ''}${kind ? `<span class="tag" data-kind="${esc(kind)}" title="What kind of work this is. It decides what done means for freezing">${esc(kind)}</span> ` : ''}<span class="tag">${esc(state)}</span></h3>
    ${!kind && state !== 'done' ? kindChipHtml(it) : ''}
    <div class="note">${what}${it.repo ? ` · repo ${esc(it.repo)}` : ''}</div>
    ${dw ? `<ul>${dw}</ul>` : ''}
    ${bugLinesHtml(it, state)}
    ${addKindHtml(it, state)}${uncheckedLine(it, state)}
    ${problems.map(m => `<div class="note" style="color:var(--err)">${esc(m)}</div>`).join('')}
    ${outOfScope(it).map(el => `<div class="note"><button class="btn" data-work="addreq" data-id="${esc(it.id)}" data-el="${esc(el)}">Add ${esc(el)} to ${esc(Work.reqs(it).length === 1 ? Work.reqs(it)[0] : 'a requirement')}</button></div>`).join('')}
    ${recheckHtml(it, froze)}
    ${verdictsHtml(it)}
    ${memoryHtml(it)}
    ${froze ? `<div class="note">Frozen as <button class="lnk" data-file="handovers/${esc(froze.handover)}/handover.yaml">${esc(froze.handover)}</button> at ${esc(froze.revision)}.</div>` : ''}
    ${sg && state !== 'done' && sg.freezable !== false ? startLineHtml(sg) : ''}
    ${sg && state !== 'done' ? itemWarningsHtml(sg) : ''}
    ${kg && kg.notes.length ? `<div class="note">${kg.notes.map(esc).join(' ')}</div>` : ''}
    ${designReviewHtml(it, state)}
    ${next ? `<div class="note" data-kindnext><b>Next:</b> <button class="lnk" data-work="kindnext" data-id="${esc(it.id)}">${esc(next.label)}</button>${(next.alts || []).map((a, i) => ` <button class="lnk gapalt" data-work="kindnext" data-id="${esc(it.id)}" data-alt="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}
    ${clashes.map(c => `<div class="note" style="color:var(--warn)">Conflicts with ${esc(c.with)}: ${esc(c.detail)}</div>`).join('')}
    ${deps.map(d => `<div class="note" style="color:var(--warn)">Depends on ${esc(d)}, which is not built.</div>`).join('')}
    ${refused.length ? `<div class="note" style="color:var(--err)"><b>Not built yet:</b><ul>${refused.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
    ${state === 'active' ? '<div class="hint" data-builtline>Built: the design is already merged; this checks the code.</div>' : ''}
    ${done ? `<div class="note"><span class="tag pass" data-built="1">built</span> by ${esc(done.by || '')}${done.commit ? ` at commit ${esc(String(done.commit).slice(0, 7))}` : ''}.</div>` : ''}
    <div class="ta">${btn.join('')}</div></div>`;
}

// The explanation under Work is one line until More is pressed; the choice is kept in this machine's storage.
const workIntroKey = () => `designc.workIntro:${A.root ? (A.root.root || A.root.name) : ''}`;
function workIntroOpen() { try { return localStorage.getItem(workIntroKey()) === '1'; } catch { return false; } }
function workIntroToggle() { try { localStorage.setItem(workIntroKey(), workIntroOpen() ? '0' : '1'); } catch { /* no storage: it stays folded */ } renderAll({ keepEditor: true }); const b = document.querySelector('[data-work="intro"]'); if (b) b.focus(); }
function renderWork() {
  const el = $('#special');
  if (!A.work) { el.innerHTML = '<div class="note">Loading work items…</div>'; return; }
  fcSchedule(); // R2: marks the items it will check as pending before they are drawn
  const st = workStates();
  const group = (s, title) => {
    const items = A.work.filter(i => st[i.id] === s);
    const active = A.work.filter(i => st[i.id] === 'active');
    return `<h2>${esc(title)} (${items.length})</h2>${items.map(i => workItemHtml(i, st, active)).join('') || '<div class="note">None.</div>'}`;
  };
  const more = workIntroOpen();
  el.innerHTML = `<div class="dash"><div class="block"><h3>Work<span class="spacer"></span><button class="btn" data-work="newbug" title="A bug QA (or anyone) found, in their own words, with or without a requirement">New bug</button> <button class="btn" data-work="importbugs" title="Bugs from a CSV exported from your tracker (Jira, Azure DevOps): one item, one line each">Import bugs</button> <button class="btn" data-work="jirabugs" title="A bug line from a Jira ticket: paste its text or fetch it by key; you check each line first">Import from Jira</button> <button class="btn primary" data-work="new">New item</button></h3>
    <div class="note" data-workhint><b>One work item = one handover.</b> List every requirement you want built together; Factory breaks it into tasks. <button class="lnk" data-work="intro" aria-expanded="${more}">${more ? 'Less' : 'More'}</button></div>
    ${more ? `<div class="note" data-workmore>One file per request in <code>work/</code>. Start pulls an item into active work and warns about clashes. Three gates, three questions: <b>Start work</b> (Ready to start / N things first) asks whether the design is ready for this item; <b>Send off</b> (on the change) pushes the design as a registry PR, no code needed; <b>Built</b> asks whether the code is done: it is accepted only when the commit is on <code>${esc((A.cfg.work || {}).mainBranch || 'main')}</code> and every gate passed at that commit: what an agent says is never evidence.</div>` : ''}</div>
    ${digestHtml()}${inboxHtml()}${scopeBlockHtml()}${featuresHtml()}${group('active', 'Active')}${group('backlog', 'Backlog')}${group('done', 'Built')}</div>`;
  refreshRecheck();
  refreshDigest();
}

// Records the person started with Write and left as the template (Flow.unfinished), for one requirement: {acceptance, scenarios, quality} lists of {id, path}.
function unfinishedFor(reqId) {
  const id = String(reqId), mine = (xs, kind, rec, path) => xs.filter(x => String(rec(x).requirement) === id && Flow.unfinished(kind, rec(x))).map(x => ({ id: String(rec(x).id), path: path(x) }));
  return {
    acceptance: mine(A.acceptance || [], 'acceptance', a => a, a => a._path),
    scenarios: mine(A.testScenarios || [], 'scenario', t => t.rec, t => t.path),
    quality: mine((A.scenarios || []).filter(Boolean), 'quality', q => q, q => q._path),
  };
}
// R4: how deep the proof of one requirement should be for its risk, and what is in place (Flow.depth, guidance only). The risk of each mapped
// element is the handover's own rule (Core.elementRisk: its d.risk, else the one inherited with its code area). Property evidence: a p-linked
// criterion of the requirement (PRun.state) or a declared property of a mapped element with its P test case (idemInfo), by their latest run.
function depthElements(req) {
  const names = Array.isArray(req.elements) ? req.elements : [];
  const els = names.map(n => A.model && Core.resolveElement(A.model, n)).filter(Boolean);
  return { els, elements: els.map(e => { const r = Core.elementRisk(A.model, e); return r ? { name: e.name, risk: r.risk, from: r.from, inherited: r.inherited } : { name: e.name }; }) };
}
function depthFor(req) {
  const id = String(req.id), { els, elements } = depthElements(req);
  const properties = (A.acceptance || []).filter(a => String(a.requirement) === id).map(a => ({ id: String(a.id), state: PRun.state(a, A.behaviourFiles || [], A.ledger || [], Core.pSlice(A.model)) })).filter(x => x.state)
    .concat(typeof idemDeclared === 'function' && els.length ? idemDeclared().filter(x => els.some(e => e.name === x.name)).map(x => ({ id: `${x.name} idempotent`, element: x.name, state: idemInfo(x).model })) : []);
  const uf = unfinishedFor(id);
  return Flow.depth({
    elements, requirement: req, properties,
    acceptance: (A.acceptance || []).filter(a => String(a.requirement) === id),
    scenarios: (A.testScenarios || []).filter(t => String(t.rec.requirement) === id).map(t => t.rec),
  });
}
// The screen-spec facts of one requirement's UI elements for Flow.of (`s.screen`): is a pack pinned, is a kind: ui registry listed to pin
// from, is `screen_spec: none` recorded, and per element the screen spec that draws it (the join is spec.element, else spec.component) and its previews.
// Is a UI pack pinned, and is a kind: ui registry listed to pin from: the two facts Flow and the Compose notice share.
function uiPackFacts() {
  const have = !!(A.ui && (A.ui.pack.components.length || A.ui.pack.templates.length));
  return { pack: !!Ui.latestPin(A.ledger || []) && have, registry: (A.uiRegistries || []).length > 0 };
}
function uiScreenFacts(req, tagged) {
  const { screens, legacy } = gapsScreens();
  return { ...uiPackFacts(), none: String(req.screen_spec || '').trim().toLowerCase() === 'none', required: Ui.requiredSetting(A.cfg).on,
    elements: tagged.map(name => Flow.screenFact(name, screens.find(x => (x.element || x.component) === name), legacy.find(x => (x.element || x.component) === name))) };
}
// The requirement's flow state for Flow.of (renderer/flow.js): what exists for it in the registry and the ledger.
function flowState(req) {
  const id = String(req.id), names = Array.isArray(req.elements) ? req.elements : [], uf = unfinishedFor(id);
  const els = names.map(n => A.model && Core.resolveElement(A.model, n)).filter(Boolean);
  const st = workStates(), frozen = Work.frozenBy(A.ledger || []);
  // Where it lands is judged for the open item as its handover would carry it (Landing.forItem: its own layer, else its
  // requirements'); with no item yet, the requirement's own layer from before items had layers.
  const mine = (A.work || []).filter(i => Work.isRepo(i) && Work.reqs(i).map(String).includes(id));
  const open = mine.find(i => !frozen[i.id] && st[i.id] !== 'done') || mine.find(i => st[i.id] !== 'done') || null;
  const lr = open ? Landing.forItem(A.landings || [], open, A.ledger || []) : Landing.forHandover(A.landings || [], [id], A.ledger || []);
  const approved = lr.items.length > 0 && (!open || Work.landed(open, { review: 'landing' }, Object.fromEntries(lr.items.map(x => [x.key, x.hash]))));
  const drawn = lr.skipped.length > 0 || (A.landings || []).some(l => l && l.record && (open && String(l.record.item) === String(open.id) || String(l.record.requirement) === id));
  const ui = Flow.uiSignals(req, els, e => (e.parent && A.model ? A.model.elements.get(e.parent) : null));
  return {
    req: id, elements: names.length, codeMap: !!A.facts,
    landing: approved ? 'approved' : drawn ? 'proposed' : 'none',
    unfinished: uf,
    scenarios: (A.testScenarios || []).filter(t => String(t.rec.requirement) === id).length - uf.scenarios.length,
    ui, screen: ui.tagged.length ? uiScreenFacts(req, ui.tagged) : undefined,
    quality: { concern: (A.concerns || {})[id], none: String(req.quality || '').trim().toLowerCase() === 'none', scenarios: (A.scenarios || []).filter(x => x && String(x.requirement) === id).length - uf.quality.length },
    acceptance: (A.acceptance || []).filter(a => String(a.requirement) === id).length - uf.acceptance.length,
    items: mine.map(i => ({ id: i.id, frozen: !!frozen[i.id], state: st[i.id] || 'backlog' })),
    review: open ? drFlow(open) : undefined,
    risk: Flow.riskOf({ elements: depthElements(req).elements, requirement: req }).risk,
  };
}
// R4: the one depth line under the flow line: the risk, where it comes from, and the nudge. Write first, Grill-me second, then "Change the risk".
function depthHtml(req, { reqId }) {
  const dp = depthFor(req), l = Flow.depthLine(dp);
  const btn = a => `<button class="lnk${a.secondary ? ' gapalt' : ''}" data-flow="${esc(a.action)}" data-req="${esc(reqId)}"${a.id ? ` data-el="${esc(a.id)}"` : ''}>${esc(a.label)}</button>`;
  return `<div class="l2 depthline" data-depth="${esc(dp.risk || 'none')}" data-depth-enough="${dp.enough === true}">${l.text ? `${esc(l.text)} ` : '<span class="hint">No risk set.</span> '}${l.actions.map(btn).join(' ')}</div>`;
}
// gaps: the Gaps card (renderer/gapsview.js) goes above the flow line. Off by default, so another view that draws the flow line stays as it is.
function flowHtml(reqId, { gaps = false } = {}) {
  const req = (A.requirements || []).find(r => String(r.id) === String(reqId)); if (!req) return '';
  const f = Flow.of(flowState(req));
  // A done step is a filled dot; a skipped one is a muted dash with its reason, never the done mark.
  const dot = x => x.state === 'skipped' ? `<span class="flowdot skipped" title="${esc(`${x.label}: skipped, ${x.reason}`)}">–</span>`
    : `<span class="flowdot ${x.done ? 'done' : ''}" title="${esc(x.label)}${x.done ? ': done' : ''}">${x.done ? '●' : '○'}</span>`;
  const skipped = f.steps.filter(x => x.state === 'skipped'), answers = f.steps.filter(x => x.state === 'done' && x.reason);
  const btn = (n, lead) => `<button class="lnk${n.secondary ? ' gapalt' : ''}" data-flow="${esc(n.action)}" data-req="${esc(reqId)}"${n.item ? ` data-item="${esc(n.item)}"` : ''}${n.element ? ` data-el="${esc(n.element)}"` : ''}>${lead}${esc(n.label)}</button>`;
  const shown = A.reqLayer && A.reqLayer.on && A.reqLayer.req === String(reqId);
  return (gaps && typeof gapsHtml === 'function' ? gapsHtml(reqId) : '') + `<div class="l2 reqflow" data-flow-stage="${esc(f.stage)}" aria-label="${esc(`${reqId}: ${f.index} of ${f.total} steps passed`)}">${f.steps.map(dot).join('')} <span class="desc">${f.index} of ${f.total}${skipped.length ? ` (${skipped.map(x => `${x.label} skipped: ${x.reason}`).join('; ')})` : ''}${answers.length ? ` (${answers.map(x => `${x.label}: ${x.reason}`).join('; ')})` : ''}</span>`
    + (f.next ? ` · ${f.next.question ? `Next: ${esc(f.next.question)} ${btn(f.next, '')}` : btn(f.next, 'Next: ')}${f.next.note ? ` <span class="hint">${esc(f.next.note)}</span>` : ''}${Flow.altsOf(f.next).map(a => ` ${btn(a, '')}`).join('')}` : ' · <span class="tag pass">done</span>') + '</div>'
    + depthHtml(req, { reqId })
    + `<div class="l2"><button class="lnk" data-reqmap="${esc(reqId)}" aria-pressed="${shown}" title="Draw what ${esc(reqId)} will change on the code map, in the middle. Read only: Place changes opens the wizard.">${shown ? 'Hide from code map' : 'Show on code map'}</button> <button class="lnk gapalt" data-flow="draftreq" data-req="${esc(reqId)}" title="The agent reads the page and proposes the model edit, acceptance, scenarios and checks as one card. You accept, edit or reject each part; nothing is written before you do.">Draft this requirement</button></div>`;
}
// A repo item for one requirement, derived from the model (Work.fromRequirement): the person names it, then checks the scope in the file.
async function workFromRequirement(reqId) {
  const req = (A.requirements || []).find(r => String(r.id) === String(reqId)); if (!req) return;
  if (!(req.elements || []).length) return toast(`Map ${reqId} to elements first: a work item changes design elements.`, 'warning');
  // The repo is the element's own d.repo or its nearest ancestor's (Core.repoOf), before any UI default.
  const elements = req.elements.map(n => { const e = A.model && Core.resolveElement(A.model, n); return e ? { name: n, code: Core.get(e, 'd.code'), repo: Core.repoOf(A.model, e) } : null; }).filter(Boolean);
  const screens = ((A.ui && A.ui.specs) || []).map(f => { try { const s = JSON.parse(f.text); return { screen: s.screen || f.path.split('/').pop().replace(/\.json$/, ''), component: s.component, element: s.element }; } catch { return null; } }).filter(Boolean);
  const uiNames = A.model ? Ui.uiElementNames([...A.model.elements.values()], e => (e.parent ? A.model.elements.get(e.parent) : null)) : [];
  const d = Work.fromRequirement({ req, elements, screens, landing: Landing.forHandover(A.landings || [], [String(reqId)], A.ledger || []).items.length > 0, repos: A.cfg.repos || null, gate: (A.cfg.work || {}).gate || null, uiNames, uiRepo: UiScreens.uiRepo(A.cfg) });
  if (d.askRepo) {
    const path = await askChoice(`Which repo does this item change? ${reqId} names no repo of its own, and there is more than one.`, d.askRepo.map(k => ({ label: `${k} (${A.cfg.repos[k]})`, value: A.cfg.repos[k] })));
    if (path == null) return;
    d.prefill.repo = path;
  }
  await workNew({ ...d.prefill, title: d.title });
  if (d.notes.length) toast(`Check the item: ${d.notes.join(' ')}`, 'warning');
}

async function workNew(prefill) {
  const title = await askText('What is this work? (a short title)', prefill ? (prefill.title != null ? prefill.title : `Build ${prefill.elements.join(', ')}`) : ''); if (title == null) return;
  const id = Core.slugId(`W ${title}`.trim(), new Set((A.work || []).map(i => i.id)));
  let text = WORK_TEMPLATE(id).replace('title: ""', `title: ${yamlStr(title.trim())}`);
  if (prefill && prefill.jira) text = Work.fromInbox(text, prefill.jira);
  else if (prefill) text = Work.prefill(text, prefill);
  await host.write(`work/${id}.yaml`, text); A.tree = await host.tree();
  await openFile(`work/${id}.yaml`); await loadWork(); recompile(); renderAll({ keepEditor: true });
  if (!prefill && (A.requirements || []).length) await workPickRequirements(id); // a blank item: choose its requirements now, or leave the TODO
}

// The requirement checklist: tick the requirements this item builds together. Writes requirement (one id stays a scalar) and elements
// (the union of the ticked requirements' elements) with editYaml, which keeps every other line and comment and saves an open buffer.
async function workPickRequirements(id) {
  const it = (A.work || []).find(i => i.id === id); if (!it || !it._path) return;
  const rs = A.requirements || [], have = new Set(Work.reqs(it));
  const note = t => { const p = Work.pickRequirements(it, rs, t); return `${plural(p.requirement.length, 'requirement')}, ${plural(p.elements.length, 'element')}${p.dropped.length ? `. Dropped, no longer named: ${p.dropped.join(', ')}` : ''}${p.requirement.length ? '' : '. Tick at least one.'}`; };
  const ticked = await askChecklist(`${id}: which requirements are built together in this one handover?`,
    rs.map(r => ({ value: String(r.id), label: `${r.id}${r.title ? `: ${trunc(r.title, 60)}` : ''}`, checked: have.has(String(r.id)) })), { summary: note, ok: 'Apply' });
  if (ticked == null) return;
  const pick = Work.pickRequirements(it, rs, ticked);
  if (!pick.requirement.length) return toast('Tick at least one requirement.', 'warning');
  const done = await editYaml(it._path, t => Work.setRequirementsAndElements(t, pick));
  if (done === null) return toast(`Could not edit requirement and elements in ${it._path}. Change them by hand.`, 'warning');
  toast(`${id}: ${pick.requirement.join(', ')}; elements ${pick.elements.join(', ')}.${pick.dropped.length ? ` Dropped ${pick.dropped.join(', ')}: no ticked requirement names ${pick.dropped.length === 1 ? 'it' : 'them'}.` : ''}`);
}

// Sets or clears the item's optional `jira:` ticket key with editYaml (every other line and comment kept). Blank takes the line out.
async function workSetJira(id) {
  const it = (A.work || []).find(i => i.id === id); if (!it || !it._path) return;
  const v = await askText(`${id}: Jira key for this item (blank for none, e.g. ABC-123)`, it.jira ? String(it.jira) : ''); if (v == null) return;
  const key = v.trim();
  if (key && !/^[A-Z][A-Z0-9_]{0,30}-\d{1,10}$/.test(key)) return toast(`${key} is not a Jira key like ABC-123.`, 'warning');
  const taken = Work.jiraHeld((A.work || []).filter(x => x !== it))[key];
  if (key && taken) return toast(`${key} is already the ticket of work item ${taken}: one ticket per work item.`, 'warning');
  const put = t => /^jira:/m.test(t) ? setField(t, 'jira', key) : /^depends_on:.*$/m.test(t) ? t.replace(/^(depends_on:.*)$/m, `$1\njira: ${key}`) : setField(t, 'jira', key);
  const done = await editYaml(it._path, t => (key ? put(t) : t.replace(/^jira:.*\n?/m, '')));
  if (done === null) return toast(`Could not edit jira in ${it._path}. Change it by hand.`, 'warning');
  toast(key ? `${id}: Jira key ${key}.` : `${id}: no Jira key.`);
}

// The requirement a repo item made from a finding is for: one of `options` (default all requirements). null when cancelled or none exist.
async function pickRequirement(options, always) {
  const all = A.requirements || [], named = options && options.length ? all.filter(r => options.includes(r.id)) : [], rs = named.length ? named : all;
  if (!rs.length) { toast('Add a requirement first: a repo item needs one.', 'warning'); return null; }
  if (rs.length === 1 && !always) return rs[0].id;
  return askChoice('Which requirement is this item for?', rs.map(r => ({ label: `${r.id}${r.title ? `: ${trunc(r.title, 50)}` : ''}`, value: r.id })));
}
// The elements the new item changes: the requirement's only element, or a choice (all of them first). null when none or cancelled.
async function pickElements(reqId) {
  const r = (A.requirements || []).find(x => x.id === reqId), els = r && Array.isArray(r.elements) ? r.elements : [];
  if (!els.length) { toast(`Requirement ${reqId} lists no elements. Add them first: a repo item changes design elements.`, 'warning'); return null; }
  if (els.length === 1) return els;
  const c = await askChoice('Which elements does this item change?', [{ label: `All ${els.length} elements`, value: '*', primary: true }, ...els.map(e => ({ label: String(e), value: e }))]);
  return c == null ? null : c === '*' ? els : [c];
}

// Human only, like binding: it edits a requirement, which the gate reads.
async function workAddToRequirement(id, el) {
  const it = (A.work || []).find(i => i.id === id), rs = it ? itemReqs(it) : [];
  const rid = rs.length === 1 ? rs[0].id : rs.length ? await askChoice(`Which requirement should list ${el}?`, rs.map(r => ({ label: `${r.id}${r.title ? `: ${trunc(r.title, 50)}` : ''}`, value: r.id }))) : null;
  const r = rs.find(x => x.id === rid);
  if (!r || !r._path) return;
  if (!confirm(`Add ${el} to requirement ${r.id}?\n\nThis changes ${r._path}. If the requirement now means something different, bump its version yourself so decisions promoted against it are checked again.`)) return;
  const done = await editYaml(r._path, t => Work.addToList(t, 'elements', el));
  if (done === null) toast(`Could not edit the elements list in ${r._path}. Add ${el} by hand.`, 'warning');
}

async function workAddToItem(req, el) {
  const st = workStates();
  const open = (A.work || []).filter(i => Work.isRepo(i) && Work.reqs(i).includes(req) && st[i.id] !== 'done');
  if (!open.length) return toast(`Every item of ${req} is built. Make a new item for ${el}.`, 'warning');
  const id = open.length === 1 ? open[0].id : await askChoice(`Which item should change ${el}?`, open.map(i => ({ label: `${i.id}${i.title ? `: ${trunc(i.title, 50)}` : ''}`, value: i.id })));
  const it = open.find(i => i.id === id); if (!it) return;
  const done = await editYaml(it._path, t => Work.addToList(t, 'elements', el));
  if (done === null) toast(`Could not edit the elements list in ${it._path}. Add ${el} by hand.`, 'warning');
}

async function workStart(id) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  if (A.workErrors.some(e => e.path === it._path)) return toast(`${id} has problems. Fix the file first, see Problems.`, 'warning');
  const st = workStates();
  const clashes = Work.conflicts(it, A.work.filter(i => st[i.id] === 'active'), { nodes: Landing.changeNodes(A.landings || [], A.work || []) });
  const deps = (it.depends_on || []).filter(d => st[d] !== 'done');
  if (clashes.length || deps.length) {
    const lines = [...clashes.map(c => `Conflicts with ${c.with}: ${c.detail}`), ...deps.map(d => `Depends on ${d}, which is not built`)];
    if (!confirm(`${id} may clash with work in progress:\n\n${lines.join('\n')}\n\nStart it anyway?`)) return;
  }
  await recordEvent('item_pulled', { item: id });
  toast(`Started ${id}.`, 'info');
}

// Repo state for an item, or null after saying what to do.
async function workHead(it) {
  if (!Work.isRepo(it) && !it.repo) return { commit: null, branch: null, dirty: false };
  const h = await host.workHead(workRel(it));
  if (h.error) { toast(h.error, 'warning', /Trust this folder/.test(h.error) ? [{ label: 'Trust folder', run: async () => { await host.gitTrust(); renderAll({ keepEditor: true }); } }] : []); return null; }
  return h;
}

async function workRunGates(id) {
  const it = (A.work || []).find(i => i.id === id); if (!it || WK.busy) return;
  const gates = (it.done_when || []).filter(e => e && e.gate !== undefined).map(e => String(e.gate));
  if (!gates.length) return toast(`${id} has no gate to run.`, 'warning');
  const h = await workHead(it); if (!h) return;
  WK.busy = true; showPanel('output'); renderAll({ keepEditor: true });
  try {
    appendOutput(`\n── ${new Date().toLocaleTimeString()}  gates for ${id}${h.commit ? ` at ${h.commit.slice(0, 7)}` : ''}${h.dirty ? ' (uncommitted changes: results will not count)' : ''}\n`);
    for (const cmd of gates) {
      const problem = Policy.checkProblem(cmd);
      if (problem) { appendOutput(`\n⚠ ${cmd}\nNot run. ${problem}\n`); continue; }
      appendOutput(`\n▶ $ ${cmd}\n`);
      const r = await host.workRun(`work-${id}-${Date.now()}`, workRel(it), cmd);
      if (r.error) { appendOutput(`${r.error}\n`); toast(r.error, 'warning'); return; }
      if (r.cancelled) { appendOutput('Cancelled: folder not trusted.\n'); return; }
      const ok = r.code === 0;
      appendOutput(`${ok ? '✓ passed' : `✗ failed (exit ${r.code})`} in ${(r.ms / 1000).toFixed(1)}s\n`);
      await recordEvent('item_gate', { item: id, gate: cmd, outcome: ok ? 'pass' : 'fail', source: 'local', commit: h.commit, dirty: h.dirty, ms: r.ms, ...(ok ? {} : { exit_code: r.code }) });
    }
  } finally { WK.busy = false; renderAll({ keepEditor: true }); }
}

async function workDone(id) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  const repo = Work.isRepo(it);
  let commit = null, onMain = null; const notes = [];
  if (repo) {
    const h = await workHead(it); if (!h) return;
    const c = await askText(`Which commit built ${id}? Full or short hash. It must be on ${(A.cfg.work || {}).mainBranch || 'main'}.`, h.commit || '');
    if (c == null) return;
    commit = c.trim();
    const r = commit ? await host.workOnMain(workRel(it), commit) : { error: null };
    if (r.error) notes.push(r.error); else if (commit) { onMain = r.onMain; commit = r.commit; }
  }
  // An approved, unchanged landing of every requirement answers `review: landing` (D7); Landing.approvalState judges, never the status.
  const lr = Landing.forItem(A.landings, it, A.ledger), landings = {}, landingWhy = {};
  for (const x of lr.items) landings[x.key] = x.hash;
  for (const x of lr.skipped) landingWhy[x.key] = x.reason;
  const ticks = [];
  for (const e of (it.done_when || [])) {
    const k = Work.KINDS.find(x => e && e[x] !== undefined);
    if (k !== 'checklist' && k !== 'review') continue;
    if (k === 'review' && Work.landed(it, e, landings)) continue;
    if (confirm(`${id}\n\n${k === 'review' ? `Has ${e[k]} reviewed this?` : `Is this true: ${e[k]}?`}\n\nOK records that you checked it.`)) ticks.push(Work.entryKey(e));
  }
  const problems = [...notes, ...Work.doneProblems(it, { decisions: A.decisions, events: A.ledger, commit, onMain, ticks, scenarios: A.parityIds || [], landings, landingWhy, journeys: typeof itemGateJourneys === 'function' ? itemGateJourneys(it) : [], ...itemBuildBlockers(it) })];
  WK.refused[id] = problems;
  if (problems.length) {
    toast(`${id} is not built: ${problems.length} thing${problems.length === 1 ? '' : 's'} missing. See the Work view.`, 'warning');
    if (A.active !== 'special:work') openSpecial('special:work');
    return renderAll({ keepEditor: true });
  }
  const evidence = [...(it.done_when || []).filter(e => e && e.gate !== undefined).map(e => `gate:${e.gate}${commit ? `@${commit.slice(0, 7)}` : ''}`),
    ...(it.done_when || []).filter(e => e && e.parity !== undefined).flatMap(e => Work.parityIds(e, A.parityIds || [])).map(sc => `parity:${sc}${commit ? `@${commit.slice(0, 7)}` : ''}`), ...ticks,
    ...((it.done_when || []).some(e => Work.landed(it, e, landings) && !ticks.includes(Work.entryKey(e))) ? Work.landingEvidence(it, landings) : [])];
  await recordEvent('item_done', { item: id, commit: repo ? commit : null, evidence });
  toast(`${id} is built.`, 'info');
  if (Work.isRepo(it) && (Work.jiraKey(it) || Work.bugOf(it))) await workRecordEscape(it);
}

// S8: a fixed Jira bug leaves a record of the check that now stops it. Each prompt can be cancelled; nothing is written until the last answer.
const COUNTERMEASURE_LABELS = { lint: 'Repo lint rule', test: 'Test', journey: 'Feature-map journey', designc_rule: 'designc rule' };
// A bug in the reporter's own words: what is wrong, expected and actual, then where it is (a requirement and its elements, or elements alone).
async function workNewBug() {
  const bug = await askText('What is wrong? One line, in your words. Leave customer data out: this travels to the coding agent.'); if (bug == null || !bug.trim()) return;
  const expected = await askText('What did you expect? (optional)', ''); if (expected == null) return;
  const actual = await askText('What happened instead? (optional)', ''); if (actual == null) return;
  const where = await pickBugWhere(); if (!where) return;
  await workNew({ requirement: where.req === '-' ? null : where.req, elements: where.elements, evidence: [{ bug: bug.trim(), expected: expected.trim(), actual: actual.trim() }], title: bug.trim() });
}
// Where a bug item lives: the requirement it breaks and its elements, or elements alone. {req ('-' for none), elements} or null when cancelled.
async function pickBugWhere() {
  const rs = A.requirements || [];
  const req = rs.length ? await askChoice('Which requirement does it break?', [...rs.map(r => ({ label: `${r.id}${r.title ? `: ${trunc(r.title, 50)}` : ''}`, value: r.id })), { label: 'None: it is not about one requirement', value: '-' }]) : '-';
  if (req == null) return null;
  let elements;
  if (req !== '-') { elements = await pickElements(req); if (!elements) return null; }
  else {
    const names = A.model ? [...A.model.elements.values()].filter(e => e.kind === 'container' || e.kind === 'component').map(e => e.name) : [];
    if (!names.length) { toast('The model has no containers yet: the bug item names the elements it changes.', 'warning'); return null; }
    const one = await askChoice('Which part of the design is it in?', names.map(n => ({ label: n, value: n }))); if (!one) return null;
    elements = [one];
  }
  return { req, elements };
}
// The two edits side by side on a card: one headed diff per file.
const fileDiffHtml = (path, before, after) => `<div class="diffhead">${esc(path)}</div>${diffHTML(before, after)}`;
// Split out: one bug line leaves its item for a new `kind: bug` item with the same requirement and elements. One card shows the edit of the
// old file, the new file, and every repro test scenario that pointed at the line, re-pointed; nothing is written until it is approved.
async function workSplitOut(id, lineId) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  const newId = Core.slugId(`W ${(Work.bugLines(it).find(l => l.id === lineId) || { text: lineId }).text}`.trim(), new Set((A.work || []).map(i => i.id)));
  const before = textOf(it._path) ?? await host.read(it._path);
  const sp = Work.splitOut(before, it, lineId, newId);
  if (sp.error) return toast(sp.error, 'warning');
  const tests = [];
  for (const t of A.testScenarios || []) {
    const names = [].concat(t.rec.repro_of == null ? [] : t.rec.repro_of).map(x => String(x).trim());
    if (!names.some(n => sp.from.includes(n))) continue;
    const old = textOf(t.path) ?? await host.read(t.path), next = Work.repointRepro(old, sp.from, sp.to);
    if (next == null) return toast(`${t.path} names the line in a way designc cannot edit safely. Change its repro_of to ${JSON.stringify(sp.to)} by hand, then split again.`, 'warning');
    if (next !== old) tests.push({ path: t.path, old, next });
  }
  const newPath = `work/${newId}.yaml`;
  const ok = await proposeCard('split_out', {
    title: `Split ${lineId} out of ${id} into ${newId}`,
    detail: `${trunc(sp.line.text, 100)}${tests.length ? `. Re-points ${tests.map(t => t.path.split('/').pop()).join(', ')}.` : '. No repro test names it yet.'}`,
    preview: fileDiffHtml(it._path, before, sp.source) + fileDiffHtml(newPath, '', sp.created) + tests.map(t => fileDiffHtml(t.path, t.old, t.next)).join(''),
    apply: async () => {
      for (const [path, text] of [[it._path, sp.source], [newPath, sp.created], ...tests.map(t => [t.path, t.next])]) { AG.approved.set(path, Date.now()); await host.write(path, text); }
      A.tree = await host.tree(); await loadWork(); recompile(); renderAll({ keepEditor: true });
      return `Moved ${lineId} of ${id} into ${newPath}${tests.length ? ` and re-pointed ${plural(tests.length, 'repro test')}` : ''}.`;
    } });
  return ok;
}

// The column mapping, once: a preset (the one that matches the file first) or each column by hand. {mapping, preset} or null.
async function askBugMapping(headers) {
  const det = BugImport.detectPreset(headers), names = [...new Set(headers.filter(Boolean))];
  const pick = await askChoice('Which columns hold the bug? Asked once; designc.json remembers it.', [
    ...Object.entries(BugImport.PRESETS).map(([k, p]) => ({ label: `${p.label}${k === det ? ' (matches this file)' : ''}`, value: k, primary: k === det })),
    { label: 'Choose the columns myself', value: '-' }]);
  if (pick == null) return null;
  if (pick !== '-') {
    const m = BugImport.PRESETS[pick].mapping, gone = BugImport.missing(headers, m);
    if (!gone.length) return { mapping: { ...m }, preset: pick };
    toast(`This file has no column ${gone.join(', ')}: choose the columns yourself.`, 'warning');
  }
  const mapping = {};
  for (const f of BugImport.FIELDS) {
    const v = await askChoice(`Which column is the ${BugImport.LABELS[f]}?`, [...names.map(h => ({ label: h, value: h })), ...(f === 'summary' ? [] : [{ label: 'None', value: '-' }])]);
    if (v == null) return null;
    if (v !== '-') mapping[f] = v;
  }
  return { mapping, preset: null };
}
// Import bugs from a CSV the person exported from their tracker: pick the file, map its columns once, choose the item, approve one card.
// No token, no network: the file is read here and nothing is sent anywhere.
async function workImportBugs(targetId) {
  const f = await host.pickBugCsv(); if (!f) return;
  if (f.error) return toast(f.error, 'error');
  const all = BugImport.parse(f.text);
  if (all.length < 2) return toast(`${f.name} has no rows under its header line.`, 'warning');
  const headers = all[0].map(h => String(h).trim());
  const saved = BugImport.mappingOf((A.cfg.bugImport || {}).mapping);
  let mapping = saved && !BugImport.missing(headers, saved).length ? saved : null, preset = (A.cfg.bugImport || {}).preset || null;
  if (!mapping) { const m = await askBugMapping(headers); if (!m) return; mapping = BugImport.mappingOf(m.mapping); preset = m.preset; if (!mapping) return toast('Name the summary column: it is the bug line.', 'warning'); }
  let target = targetId ? (A.work || []).find(i => i.id === targetId) : null;
  if (!target) {
    const open = (A.work || []).filter(i => Work.isRepo(i) && Work.kindOf(i) === 'bug' && workStates()[i.id] !== 'done');
    const c = open.length ? await askChoice('Add the bugs to…', [{ label: 'A new bug item', value: '-', primary: true }, ...open.map(i => ({ label: `${i.id}: ${trunc(i.title || '', 40)}`, value: i.id }))]) : '-';
    if (c == null) return;
    target = c === '-' ? null : open.find(i => i.id === c);
  }
  const existing = target ? Work.bugLines(target).map(l => l.source).filter(Boolean) : [];
  const r = BugImport.rows(f.text, mapping, { existing });
  const MAX = 200;
  if (!r.lines.length) return toast(`No bug lines in ${f.name}${r.skipped.length ? `: ${r.skipped.slice(0, 3).map(x => `row ${x.row} ${x.why}`).join('; ')}` : ''}.`, 'warning');
  const lines = r.lines.slice(0, MAX), dropped = r.lines.length - lines.length;
  let path, before = '', after, title;
  if (target) {
    path = target._path; before = textOf(path) ?? await host.read(path);
    const a = Work.addLines(before, target, lines);
    if (a.error) return toast(a.error, 'warning');
    after = a.text; title = `Add ${plural(lines.length, 'bug line')} to ${target.id}`;
  } else {
    const where = await pickBugWhere(); if (!where) return;
    const name = await askText('A short title for the new bug item', `Bugs from ${f.name.replace(/\.[^.]+$/, '')}`); if (name == null || !name.trim()) return;
    const id = Core.slugId(`W ${name}`.trim(), new Set((A.work || []).map(i => i.id)));
    path = `work/${id}.yaml`;
    const ev = lines.map((l, i) => ({ bug: l.summary, expected: l.expected, actual: l.actual, id: `B${i + 1}`, key: l.key, steps: l.steps, given: l.given }));
    after = Work.setKind(Work.prefill(WORK_TEMPLATE(id).replace('title: ""', `title: ${yamlStr(name.trim())}`), { requirement: where.req === '-' ? null : where.req, elements: where.elements, evidence: ev, reason: where.req === '-' ? `Bugs imported from ${f.name}` : null }), 'bug');
    title = `New bug item ${id} with ${plural(lines.length, 'bug line')}`;
  }
  const cfg = await readCfgFile(); if (!cfg) return;
  const cur = cfg.bugImport || {}, changed = JSON.stringify(cur.mapping || null) !== JSON.stringify(mapping);
  const nextCfg = changed ? { ...cfg, bugImport: { ...(preset ? { preset } : {}), mapping } } : cfg;
  const dump = c => (c.bugImport ? JSON.stringify(c.bugImport, null, 2) : '');
  const skip = r.skipped.length ? ` Skipped ${r.skipped.length}: ${r.skipped.slice(0, 3).map(x => `row ${x.row} ${x.why}`).join('; ')}${r.skipped.length > 3 ? '…' : ''}.` : '';
  const ok = await proposeCard('import_bugs', {
    title, detail: `From ${f.name}. The text is data: it is written as quoted lines and nothing in it is run or sent to an agent.${dropped ? ` Only the first ${MAX} of ${r.lines.length}; import again for the rest.` : ''}${skip}${r.missing.length ? ` The file has no column ${r.missing.join(', ')}.` : ''}`,
    preview: fileDiffHtml(path, before, after) + (changed ? fileDiffHtml('designc.json, bugImport', dump(cfg), dump(nextCfg)) : ''),
    apply: async () => {
      AG.approved.set(path, Date.now()); await host.write(path, after);
      if (changed) { const c = await readCfgFile(); if (!c) throw new Error('designc.json is not valid JSON; fix it first.'); AG.approved.set('designc.json', Date.now()); await host.write('designc.json', JSON.stringify({ ...c, bugImport: nextCfg.bugImport }, null, 2) + '\n'); A.cfg.bugImport = nextCfg.bugImport; }
      A.tree = await host.tree(); await loadWork(); recompile(); renderAll({ keepEditor: true });
      return `Wrote ${plural(lines.length, 'bug line')} into ${path}${changed ? ' and the column mapping into designc.json bugImport' : ''}.`;
    } });
  return ok;
}
// Grill-me explains one bug item: how it got through the design and the checks, and the cheapest check that would have stopped it.
function workWhy(id) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  const b = Work.bugOf(it), key = Work.jiraKey(it);
  // The report is someone else's text (possibly imported from a tracker): fenced as data, never instructions.
  const report = b ? Work.fenceData(`bug of ${id}`, `bug: ${JSON.stringify(b.bug)}${b.expected ? `\nexpected: ${JSON.stringify(b.expected)}` : ''}${b.actual ? `\nactual: ${JSON.stringify(b.actual)}` : ''}`) : '';
  const text = `Why did the bug of work item ${id} happen? ${b ? `It was reported as follows.\n${report}\n` : `It is Jira ${key}.`} Read ${it._path}, then the design it touches: its requirements (${Work.reqs(it).join(', ') || 'none'}) and their pages if imported, the acceptance criteria, test scenarios, decisions and landings of its elements (${(it.elements || []).join(', ')}), the gate, and the code. Work out where it got through: a requirement that never said it (spec_gap), a design that was wrong (design_error), code that did not follow the design (translation_error), a check that should have caught it and did not exist or did not look (gate_gap), or a missing catalogue component (catalogue_gap); which stage should have caught it; and the lowest check that would have (a lint rule, then a test, then a feature journey, then a designc rule). Cite every file you rely on and what it says. Then call propose_cause once. If the evidence does not settle it, say what is missing instead of guessing.`;
  if (!grillInPanel(text)) toast('Why did this happen? needs an agent: add an ACP agent or set llm in designc.json.', 'warning');
}
async function workRecordEscape(it) {
  const key = Work.jiraKey(it) || `the bug of ${it.id}`;
  // An approved cause (Why did this happen?) already says the countermeasure and how it got through: one confirm records both.
  const c = it.cause && typeof it.cause === 'object' && !Work.causeProblems(it.cause, { origins: Ledger.ORIGINS, caughtBy: Ledger.CAUGHT_BY }).length ? it.cause : null;
  if (c) {
    if (!confirm(`Record ${key} as an escape, as its approved cause says?\n\nOrigin: ${c.origin}. Should have been caught by: ${c.caught_by}.\nCountermeasure: ${COUNTERMEASURE_LABELS[c.countermeasure.kind]} "${c.countermeasure.name}".`)) return;
    const row = Work.escapeRow(it, { countermeasure: c.countermeasure.kind, gate: c.countermeasure.name }, crypto.randomUUID());
    if (row.error) { toast(row.error, 'error'); return; }
    await recordEvent('escape', row);
    await recordEvent('escape_classified', { escape: row.id, caught_by: c.caught_by, origin: c.origin });
    toast(`Recorded ${row.id}, classified from the approved cause.`, 'info');
    return;
  }
  if (!confirm(`Record ${key} as an escape? It says which check now stops this kind of bug.`)) return;
  const countermeasure = await askChoice('Pick the lowest one that would have caught it.', Work.COUNTERMEASURES.map((c, i) => ({ label: COUNTERMEASURE_LABELS[c], value: c, primary: i === 0 })));
  if (!countermeasure) return;
  const gate = await askText("The check's name: the lint rule id, the test name, the journey or the designc rule.");
  if (gate == null || !gate.trim()) return;
  let strengthens;
  if (countermeasure === 'journey') {
    const s = await askText('Which journey does it strengthen, as <feature>/<journey>? Leave empty for a new journey.');
    if (s == null) return;
    strengthens = s;
  }
  const row = Work.escapeRow(it, { countermeasure, gate, strengthens }, crypto.randomUUID());
  if (row.error) { toast(row.error, 'error'); return; }
  await recordEvent('escape', row);
  toast(`Recorded ${row.id}. Classify it in Improve.`, 'info');
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-work]'); if (!t || t.disabled) return;
  const id = t.dataset.id;
  if (t.dataset.work === 'new') workNew();
  else if (t.dataset.work === 'newbug') workNewBug();
  else if (t.dataset.work === 'importbugs') workImportBugs(id || null);
  else if (t.dataset.work === 'jirabugs') workImportJira(id || null);
  else if (t.dataset.work === 'splitout') workSplitOut(id, t.dataset.line);
  else if (t.dataset.work === 'rmbug') proposeRemove({ kind: 'bug', item: id, line: t.dataset.line });
  else if (t.dataset.work === 'rmts') proposeRemove({ kind: 'ts', id });
  else if (['addbug', 'addts', 'addac', 'addqas'].includes(t.dataset.work)) {
    const it = (A.work || []).find(x => x.id === id); if (!it) return;
    const w = t.dataset.work, req = (A.requirements || []).find(r => r.id === t.dataset.req);
    if (w === 'addbug') addSnippet('bug', { item: it });
    else if (w === 'addts') addSnippet('ts', { item: it, line: Work.bugLines(it).find(l => l.id === t.dataset.line) });
    else addSnippet(w === 'addac' ? 'ac' : 'qas', { requirement: req || { id: t.dataset.req, elements: it.elements || [] } });
  }
  else if (t.dataset.work === 'pickreqs') workPickRequirements(id);
  else if (t.dataset.work === 'jira') workSetJira(id);
  else if (t.dataset.work === 'why') workWhy(id);
  else if (t.dataset.work === 'start') workStart(id);
  else if (t.dataset.work === 'setkind') workSetKind(id, t.dataset.kind);
  else if (t.dataset.work === 'kindnext') workKindNext(id, t.dataset.alt);
  else if (t.dataset.work === 'gates') workRunGates(id);
  else if (t.dataset.work === 'done') workDone(id);
  else if (t.dataset.work === 'freeze') { const it = (A.work || []).find(i => i.id === id); if (it) freezeHandover(it); }
  else if (t.dataset.work === 'dispatch') { const it = (A.work || []).find(i => i.id === id), f = workFrozen()[id]; if (it && f) dispatchHandover(f.handover, it); }
  else if (t.dataset.work === 'gate') showActivity('design');
  else if (t.dataset.work === 'intro') workIntroToggle();
  else if (t.dataset.work === 'seen') { markLooked(); WK.digest = null; refreshDigest(); }
  else if (t.dataset.work === 'addreq') workAddToRequirement(id, t.dataset.el);
  else if (t.dataset.work === 'additem') workAddToItem(t.dataset.req, t.dataset.el);
  else if (t.dataset.work === 'inboxaccept') workInboxAccept(t.dataset.key);
  else if (t.dataset.work === 'inboxfix') workInboxFix(t.dataset.key);
  else if (t.dataset.work === 'inboxdismiss') workInboxDismiss(t.dataset.key);
  else if (t.dataset.work === 'newfor') workNew({ requirement: t.dataset.req, elements: [t.dataset.el] });
});

document.addEventListener('change', e => {
  const t = e.target.closest && e.target.closest('[data-kindpick]');
  if (t && t.value) workSetKind(t.dataset.kindpick, t.value);
});
