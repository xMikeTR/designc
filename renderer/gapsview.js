/* designc desktop: the "Gaps" card of a requirement (renderer/gaps.js decides, this draws). Classic script, shares the renderer's
   global scope with app.js and workview.js. Every button is one that already exists (a flow.js next action, a gate clause's button, an
   Approve or Bind button): the card shows the gap and opens the editor, and the person fills it. Nothing here writes or drafts.
   The builder lens needs a dry run of the real handover build (freezePrepare with dry: true: the same plan a freeze writes, nothing written).
   It is slow next to drawing, so it runs one requirement at a time in the background, is cached until the registry reloads, and the card
   says it is still checking until the answer is in. */
const GV = { cache: {}, queue: [], running: false, idx: null };

function gapsInvalidate() { GV.cache = {}; GV.queue = []; }
function gapsLandingIndex() {
  if (!A.model) return null;
  if (!GV.idx || GV.idx.model !== A.model || GV.idx.facts !== A.facts) GV.idx = { model: A.model, facts: A.facts, index: Landing.buildIndex(A.model, A.facts) };
  return GV.idx.index;
}
// The work item whose handover carries the requirement (the open one), else a stand-in for the requirement alone.
function gapsScopeItem(req) {
  const id = String(req.id), st = workStates(), frozen = Work.frozenBy(A.ledger || []);
  const mine = (A.work || []).filter(i => Work.isRepo(i) && Work.reqs(i).map(String).includes(id));
  return mine.find(i => !frozen[i.id] && st[i.id] !== 'done') || mine.find(i => st[i.id] !== 'done') || { id, requirement: [id], elements: Array.isArray(req.elements) ? req.elements : [] };
}
// A pin clause (not pinned, edited after pinning, changed in its registry): the one a Pin or Re-pin button fixes (same test as clauseActions).
const GAPS_PIN_RE = /No UI pack is pinned|is not pinned|edited after it was pinned|changed in its registry/;
// Memoised: the flow line and the gaps card both ask, for every UI requirement drawn, and each ask parses every spec, scans the ledger
// per spec and runs approveState. The answer is a function of A.ui (replaced by loadUi on any file or preview change), A.ledger (replaced
// by deriveLedger on any append), A.gate (replaced on every recompute) and the text of each spec as the editor holds it (an unsaved
// edit), so those are the key: nothing needs invalidating, a changed input is a miss.
function gapsScreens() {
  const ui = A.ui; if (!ui) return { screens: [], legacy: [] };
  const texts = [...(ui.specs || []), ...(ui.legacy || [])].map(f => textOf(f.path)), k = GV.scr;
  if (k && k.ui === ui && k.ledger === A.ledger && k.gate === A.gate && k.texts.length === texts.length && k.texts.every((x, i) => x === texts[i])) return k.out;
  const out = gapsScreensBuild();
  GV.scr = { ui, ledger: A.ledger, gate: A.gate, texts, out };
  return out;
}
function gapsScreensBuild() {
  const ui = A.ui;
  const read = f => { try { return JSON.parse(textOf(f.path) ?? f.text); } catch { return null; } };
  const clauses = ((A.gate && A.gate.clauses) || []).filter(c => c.kind === 'ui');
  const latest = (kind, screen) => (A.ledger || []).filter(e => e.kind === kind && e.screen === screen).length > 0;
  const screens = (ui.specs || []).map(f => {
    const sp = read(f); if (!sp || !sp.screen) return null;
    const ap = Ui.approveState({ spec: sp, path: f.path, ledger: A.ledger || [], clauses, previews: ui.previews || {}, specHashes: ui.specHashes || {} });
    return { screen: sp.screen, component: sp.component, element: sp.element, path: f.path, bound: sp.status === 'bound', approved: sp.status === 'bound' && latest('ui_preview_approved', sp.screen) && !clauses.some(c => c.screen === sp.screen), rendered: latest('ui_preview_rendered', sp.screen), approvable: !!(ap && ap.enabled), blocked: ap && !ap.enabled ? ap.blocked : null, why: ap && !ap.enabled ? ap.why : '', clause: ap && ap.clause ? ap.clause : null, pin: !!(ap && ap.clause && GAPS_PIN_RE.test(String(ap.clause.text))) };
  }).filter(Boolean);
  const have = new Set((ui.specs || []).map(f => f.path.split('/').pop()));
  const legacy = (ui.legacy || []).filter(f => !have.has(f.path.split('/').pop())).map(f => { const sp = read(f); return sp ? { screen: f.path.split('/').pop().replace(/\.json$/, ''), component: sp.component, element: sp.element } : null; }).filter(Boolean);
  return { screens, legacy };
}
// The blockers a freeze judges. A requirement in an open work item is judged as that item is (itemGate: its scope, its kind, plus the project-wide errors a
// handover ships, the same Work.startState inputs freezePrepare refuses on), so the card never says 0 blocking where Start work says N. A requirement in no item is judged alone.
function gapsScoped(req, state) {
  if (!A.gate || !A.model) return null;
  const it = (A.work || []).length ? gapsScopeItem(req) : null, sg = it && A.work.includes(it) ? itemGate(it) : null;
  if (sg) { const st = Work.startState(sg); return { clauses: [...st.own, ...st.wide] }; }
  return Core.scopedGate(A.gate, { model: A.model, elements: req.elements || [], requirement: [String(req.id)], decisions: A.decisions, settled: state.items.length > 0 && state.items.every(i => i.frozen || i.state === 'done') });
}
function gapsCtx(req, dry) {
  const id = String(req.id), state = flowState(req), flow = Flow.of(state), { screens, legacy } = gapsScreens();
  return {
    requirement: req, state, flow, item: (state.items.find(i => !i.frozen && i.state !== 'done') || {}).id || null,
    scenarioRecs: (A.testScenarios || []).filter(t => !Flow.unfinished('scenario', t.rec)).map(t => ({ ...t.rec, _path: t.path })), // a template nobody filled in is not a scenario
    scoped: gapsScoped(req, state),
    screens, legacy, model: A.model, resolve: n => { const idx = gapsLandingIndex(); return idx ? Landing.resolve(idx, n) : null; },
    ...(dry || {}),
  };
}
// The dry run: the plan a freeze of this requirement's item would write, or the text of why it would refuse. Never writes.
async function gapsDryRun(req) {
  try {
    const p = await freezePrepare(gapsScopeItem(req), { preview: true, dry: true });
    return p.plan ? { plan: p.plan } : { refused: p.refused || 'the handover could not be built' };
  } catch (e) { return { refused: String(e.message || e) }; }
}
async function gapsPump() {
  if (GV.running) return;
  GV.running = true;
  try {
    while (GV.queue.length) {
      const id = GV.queue.shift(), gen = GV.cache, req = (A.requirements || []).find(r => String(r.id) === id);
      if (!req || gen[id]) continue;
      const res = await gapsDryRun(req);
      if (gen !== GV.cache) continue; // the registry reloaded while it ran: that answer is about the old files
      gen[id] = res;
      const rows = Gaps.forRequirement(gapsCtx(req, res), id);
      if (rows.some(r => r.lens === 'builder')) renderAll({ keepEditor: true });
      else if (document.querySelector(`[data-gaps="${CSS.escape(id)}"] [data-gaps-pending]`)) renderAll({ keepEditor: true });
    }
  } finally { GV.running = false; }
}
function gapActionHtml(a, reqId) {
  if (!a) return '';
  const cls = a.secondary ? 'lnk gapalt' : 'lnk';
  if (a.type === 'flow') return `<button class="${cls}" data-flow="${esc(a.action)}" data-req="${esc(reqId)}"${a.item ? ` data-item="${esc(a.item)}"` : ''}${a.element ? ` data-el="${esc(a.element)}"` : ''}>${esc(a.label)}</button>`;
  if (a.type === 'data') return `<button class="${cls}" ${a.attr}="${esc(a.value)}"${a.el ? ` data-el="${esc(a.el)}"` : ''}${a.title ? ` title="${esc(a.title)}"` : ''}>${esc(a.label)}</button>`;
  if (a.type === 'clause') return clauseActions(a.clause);
  return '';
}
function gapsHtml(reqId) {
  const req = (A.requirements || []).find(r => String(r.id) === String(reqId)); if (!req) return '';
  const id = String(req.id), done = GV.cache[id];
  const wants = (req.elements || []).length > 0 && A.model && !done;
  if (wants && !GV.queue.includes(id)) { GV.queue.push(id); setTimeout(gapsPump, 0); }
  const rows = Gaps.forRequirement(gapsCtx(req, done), id), pending = !!wants;
  const lens = (l, list) => {
    const rs = list.filter(r => r.lens === l.key);
    if (!rs.length) return '';
    return `<div class="gapslens desc">${esc(l.title)}</div>` + rs.map(r => `<div class="gaprow" data-gap="${esc(r.key)}"><b>${esc(r.label)}</b> <span class="desc">${esc(r.detail)}</span> ${gapActionHtml(r.action, id)}${(r.alts || (r.alt ? [r.alt] : [])).map(a => ` ${gapActionHtml(a, id)}`).join('')}</div>`).join('');
  };
  // Only what the gate or the real handover build refuses blocks a freeze (row.blocks). Everything else is advice the gate does not enforce, so it is not called critical.
  const blocking = rows.filter(r => r.blocks), advice = rows.filter(r => !r.blocks);
  const group = (title, hint, list, extra) => (list.length || extra) ? `<div class="gapsgroup" data-gapsgroup="${esc(title)}"><div class="gapsgt"><b>${esc(title)}</b> (${list.length})</div><div class="desc">${esc(hint)}</div>${Gaps.LENSES.map(l => lens(l, list)).join('')}${extra || ''}</div>` : '';
  const body = group('Blocks the freeze', 'The gate refuses a freeze until these are fixed.', blocking)
    + group('Worth settling first', 'Advice. The gate does not require these, but a builder would have to guess.', advice, pending ? '<div class="desc" data-gaps-pending>Checking what the builder would guess…</div>' : '')
    + (!rows.length && !pending ? '<div class="gapsnone">No gaps</div>' : '');
  return `<div class="gapscard" data-gaps="${esc(id)}"><div class="gapshead"><b>Gaps</b>${rows.length ? ` (${blocking.length} blocking, ${advice.length} advice)` : ''}</div>${body}</div>`;
}
