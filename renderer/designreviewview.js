/* designc desktop: the design review card of a work item. Classic script after workview.js, shares the renderer's global scope.
   renderer/design-review.js holds the rules (what is structural, what the findings are). This file gathers their inputs from the
   app state, draws the card on the item, runs the one-click conversions and records the review as a `design_reviewed` ledger event.
   A conversion opens the same approval card an agent's proposal does (runTool with person: true); nothing is written until it is approved.
   Judgements (converted, accepted, dismissed) are kept in memory until the review is recorded: recording needs every finding judged. */
const DRV = { open: {}, judged: {}, before: { id: null, model: null, loading: false }, cache: {}, idx: { model: null, facts: null, index: null } };

// The layer(s) that say where the item lands: its own, else its requirements' (as Landing.forItem reads them).
function drLandings(it) {
  const all = (A.landings || []).filter(l => l && l.record);
  const own = all.filter(l => Landing.isItemLayer(l.record) && String(l.record.item) === String(it.id));
  const reqs = Work.reqs(it).map(String);
  return (own.length ? own : all.filter(l => !Landing.isItemLayer(l.record) && reqs.includes(String(l.record.requirement)))).map(l => l.record);
}
// The model the item is compared with: the latest handover's. Loaded once per handover; awaited by the freeze.
async function drEnsureBefore() {
  const b = Core.latestHandoverModel(A.handovers || []), want = b ? b.id : null, cur = DRV.before;
  if (cur.id === want && !cur.loading) return cur.model;
  if (cur.loading) return cur.model;
  cur.loading = true;
  try { const h = want && (A.handovers || []).find(x => x.id === want); cur.model = h ? await readFrozenModel(h) : null; cur.id = want; } catch { cur.model = null; cur.id = want; } finally { cur.loading = false; }
  DRV.cache = {};
  return cur.model;
}
function drStructure(it) {
  if (!A.model || !Work.isRepo(it)) return null;
  const b = Core.latestHandoverModel(A.handovers || []);
  if ((b ? b.id : null) !== DRV.before.id && !DRV.before.loading) drEnsureBefore().then(() => { if (A.active === 'special:work' || document.querySelector('.reqflow')) renderAll({ keepEditor: true }); }).catch(e => toast(`Could not load the design before this change: ${e && e.message || e}`, 'warning'));
  const recs = drLandings(it);
  const key = [it.id, A.modelText && A.modelText.length, (A.modelText || '').slice(-64), DRV.before.id, JSON.stringify(recs), JSON.stringify(it.elements || [])].join('|');
  if (DRV.cache[it.id] && DRV.cache[it.id].key === key) return DRV.cache[it.id].st;
  if (DRV.idx.model !== A.model || DRV.idx.facts !== A.facts) DRV.idx = { model: A.model, facts: A.facts, index: Object.assign(Landing.buildIndex(A.model, A.facts), { hasFacts: !!A.facts }) };
  const st = DesignReview.structure({ landing: recs, index: DRV.idx.index, before: DRV.before.model, after: A.model, item: it });
  DRV.cache[it.id] = { key, st };
  return st;
}
// The latest recorded review of the item that came after its last freeze (a re-freeze after the design moved needs a new one).
function drRecorded(it) {
  const led = A.ledger || [], freezes = led.filter(e => e.kind === 'handover' && e.item === it.id);
  const since = freezes.length ? Math.max(...freezes.map(e => e._ts || 0)) : 0;
  return led.filter(e => e.kind === 'design_reviewed' && e.item === it.id && (e._ts || 0) >= since).pop() || null;
}
// For Work.reviewGate (through withKind): {structural, recorded}.
function reviewCtx(it) {
  const st = drStructure(it);
  return st ? { structural: st.structural, recorded: !!drRecorded(it) } : null;
}
// For Flow.of: the open item's review state.
function drFlow(it) {
  const st = drStructure(it);
  if (!st) return undefined;
  // placed: the landing names at least one node, and no unit of the open change is left unplaced. Without it "no structural change" is only an absence.
  let placed = st.evidence.placed > 0;
  if (placed && typeof changeNow === 'function' && changeNow()) {
    const cf = Landing.forChange(A.landings, changeNow(), A.work || [], A.requirements || []), reqs = Work.reqs(it).map(String);
    if (cf.units.some(u => !u.placed && (u.kind === 'item' ? u.id === String(it.id) : reqs.includes(u.id)))) placed = false;
  }
  return { structural: st.structural, performance: it.kind === 'performance', recorded: !!drRecorded(it), placed, existing: st.evidence.existing };
}
function drFindings(it) {
  const st = drStructure(it);
  const req = Work.reqs(it).map(String)[0] || null;
  return DesignReview.findings(A.model, it, { structure: st, review: DesigncCanvas.review, requirement: req, concern: req ? (A.concerns || {})[req] || null : null });
}

const drChip = { converted: 'Converted', accepted: 'Accepted', dismissed: 'Dismissed' };
function designReviewHtml(it, state) {
  if (state === 'done' || !Work.isRepo(it) || !A.model) return '';
  const st = drStructure(it), rec = drRecorded(it);
  if (!st) return '';
  const s = DesignReview.stateOf({ structural: st.structural, performance: it.kind === 'performance', recorded: !!rec });
  if (rec) return `<div class="note" data-dr="recorded">Design review: ${rec.outcome === 'not_needed' ? 'not needed, recorded' : `recorded, ${plural((rec.findings || []).length, 'finding')} judged`}.</div>`;
  if (!s.applies) return '';
  const id = esc(it.id), reasons = st.reasons.map(r => `<li>${esc(r.text)}</li>`).join('');
  const head = `<b>${s.required ? 'Design review required before freezing' : 'Design review offered'}.</b> ${st.structural ? 'This change alters the structure of the design:' : 'This is a performance item.'}${reasons ? `<ul>${reasons}</ul>` : ''}`;
  if (!DRV.open[it.id]) return `<div class="note" data-dr="card" style="color:var(--warn)">${head}<button class="btn primary" data-dr="open" data-id="${id}">Review the design of ${id}</button>${s.required ? '' : ` <button class="btn" data-dr="notneeded" data-id="${id}">Not needed</button>`}</div>`;
  const fs = drFindings(it), judged = DRV.judged[it.id] || {};
  const row = f => {
    const j = judged[f.id], fid = esc(f.id);
    const verdict = j ? `<span class="tag pass" data-dr-verdict="${esc(j.verdict)}">${drChip[j.verdict]}</span>${j.reason ? ` <span class="desc">${esc(j.reason)}</span>` : ''} <button class="lnk" data-dr="undo" data-id="${id}" data-f="${fid}">Change</button>`
      : `<button class="btn" data-dr="convert" data-id="${id}" data-f="${fid}">${esc(convertLabel(f))}</button> <button class="btn" data-dr="accept" data-id="${id}" data-f="${fid}">Accept</button> <button class="btn" data-dr="dismiss" data-id="${id}" data-f="${fid}">Dismiss</button>`;
    return `<li data-finding="${fid}"><span class="tag">${esc(f.source)}</span> ${esc(f.title)}<div class="desc">${esc(f.principle)} ${esc(f.ask)}</div><div>${verdict}</div></li>`;
  };
  const left = DesignReview.unjudged(fs, judged).length;
  const rec2 = `<button class="btn primary" data-dr="record" data-id="${id}" ${left ? `disabled title="${esc(plural(left, 'finding'))} still to judge"` : ''}>Record the review</button>`;
  return `<div class="note" data-dr="card" style="color:var(--warn)">${head}
    ${fs.length ? `<ul class="drfindings">${fs.map(row).join('')}</ul>` : '<div class="desc">The model shows nothing to ask about this change. Recording the review says you looked.</div>'}
    ${rec2} ${s.required ? '' : `<button class="btn" data-dr="notneeded" data-id="${id}">Not needed</button> `}<button class="lnk" data-dr="close" data-id="${id}">Close</button></div>`;
}
const convertLabel = f => (f.convert.tool === 'mint_quality_scenario' ? 'Propose a quality scenario' : f.convert.tool === 'mint_decision' ? 'Make it a decision' : 'Ask the agent');

async function drRecord(it, outcome) {
  const st = drStructure(it), fs = outcome === 'reviewed' ? drFindings(it) : [], judged = DRV.judged[it.id] || {};
  if (outcome === 'reviewed' && DesignReview.unjudged(fs, judged).length) { toast('Judge every finding first: convert it, or accept or dismiss it with a reason.', 'warning'); return; }
  await recordEvent('design_reviewed', DesignReview.eventOf(it, st, fs, judged, outcome));
  delete DRV.judged[it.id]; delete DRV.open[it.id];
  await loadLedger();
  renderAll({ keepEditor: true });
  toast(outcome === 'reviewed' ? `Design review of ${it.id} recorded.` : `Design review of ${it.id}: not needed, recorded.`);
}
async function drConvert(it, fid) {
  const f = drFindings(it).find(x => x.id === fid); if (!f) return;
  const set = v => { (DRV.judged[it.id] = DRV.judged[it.id] || {})[fid] = v; renderAll({ keepEditor: true }); };
  if (f.convert.tool) {
    if (!designChat()) return;
    toggleAgent(true);
    const r = await runTool(agentScope(), f.convert.tool, f.convert.args, chat(), { person: true });
    toast(r.ok ? r.out : r.out.replace(/^Rejected before asking the user: /, ''), r.ok ? 'info' : 'warning');
    if (r.ok) set({ verdict: 'converted' });
  } else if (grillInPanel(f.convert.grill)) set({ verdict: 'converted' });
}
async function drJudge(it, fid, verdict) {
  const reason = await askText(`Why ${verdict === 'accepted' ? 'accept the risk' : 'dismiss it'}? (one line, kept in the ledger)`);
  if (reason == null) return;
  if (!reason.trim()) { toast('A reason is required.', 'warning'); return; }
  (DRV.judged[it.id] = DRV.judged[it.id] || {})[fid] = { verdict, reason: reason.trim() };
  renderAll({ keepEditor: true });
}
// The flow's "Review the design of ..." and the freeze block both land here: open the card on the item.
function designReviewOpen(id) {
  DRV.open[id] = true; if (A.active !== 'special:wizard') showActivity('work');
  renderAll({ keepEditor: true });
  setTimeout(() => { const n = document.querySelector(`[data-workitem="${CSS.escape(id)}"]`); if (n) n.scrollIntoView({ block: 'center' }); }, 50);
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-dr]'); if (!t || t.disabled) return;
  const id = t.dataset.id, it = (A.work || []).find(i => i.id === id); if (!it) return;
  const a = t.dataset.dr;
  if (a === 'open') designReviewOpen(id);
  else if (a === 'close') { delete DRV.open[id]; renderAll({ keepEditor: true }); }
  else if (a === 'convert') drConvert(it, t.dataset.f);
  else if (a === 'accept') drJudge(it, t.dataset.f, 'accepted');
  else if (a === 'dismiss') drJudge(it, t.dataset.f, 'dismissed');
  else if (a === 'undo') { delete (DRV.judged[id] || {})[t.dataset.f]; renderAll({ keepEditor: true }); }
  else if (a === 'record') drRecord(it, 'reviewed');
  else if (a === 'notneeded') drRecord(it, 'not_needed');
});
