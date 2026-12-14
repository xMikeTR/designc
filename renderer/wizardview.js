/* designc desktop: the work item wizard, the view. Classic script, shares the renderer's global scope (loaded after workview.js and
   designreviewview.js; nothing here runs at load except one document listener). Two panes in one tab: the left runs the step (its actions
   are the ones the Design sidebar and the Work card already have), the right is the design's C4 sheet, highlighted for the step.
   Step 4 is where a change is placed: the right pane is the code map in the item's layer, the left holds the banner, the requirements and
   the layer's panel (landingview.js). Step 6 shows the real BUILD.md before Freeze. The step it was left at is remembered per item in
   localStorage; the wizard writes to the registry only through the buttons the steps name. Pure logic is renderer/wizard.js. */
A.wizard = { item: null, step: null, focus: null, authReq: null };
const wzDeclined = new Set(); // items whose move-into-item card was declined this session

const wzKey = id => `designc.wizard:${A.root ? JSON.stringify(A.root) : ''}:${id}`;
const wzRemembered = id => { try { return localStorage.getItem(wzKey(id)); } catch { return null; } };
const wzRemember = (id, step) => { try { localStorage.setItem(wzKey(id), step); } catch { /* no storage: the wizard opens at the current step */ } };
const wzItem = () => (A.work || []).find(i => i.id === A.wizard.item) || null;

// Open the wizard on a work item, at a step (default: where it was left, else the step the item is at).
function wizardOpen(id, step) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  if (A.layer.dirty && A.layer.req && A.layer.req !== id && !confirm(`Discard the unsaved changes to ${A.layer.req}?`)) return;
  const w = wzCompute(it);
  const keep = wzRemembered(id);
  A.wizard = { item: id, step: Wizard.KEYS.includes(step) ? step : Wizard.KEYS.includes(keep) ? keep : w.current.step, focus: null };
  A.cmZoom = 'fit';
  wzRemember(id, A.wizard.step);
  openSpecial('special:wizard');
  if (A.active === 'special:wizard') renderSpecial();
  wzOfferMigration(it, false);
}
// The diagram on the right is fitted to its pane on each step change.
function wzGo(step) {
  if (!Wizard.KEYS.includes(step)) return;
  A.wizard.step = step; A.cmZoom = 'fit'; wzRemember(A.wizard.item, step); renderSpecial();
}

// ---- the one-time move of a requirement's change layer into the item's layer (an approval card; requirement files stay as they are)
const wzMigration = it => Landing.migrationPlan(A.landings || [], A.work || []).moves.find(m => m.item === String(it.id)) || null;
async function wzOfferMigration(it, force) {
  const mv = wzMigration(it); if (!mv || (!force && wzDeclined.has(it.id))) return;
  const own = mv.existing ? (A.landings || []).find(l => l.path === mv.existing) : null;
  const r = Landing.prepareSave({ draft: mv.record, loadedText: own ? own.text : null, currentText: own ? own.text : null, yaml: jsyaml, file: mv.existing });
  if (!r.ok) return toast(r.error, 'warning');
  const ids = mv.from.map(f => f.requirement), paths = mv.from.map(f => f.path);
  const out = await proposeCard('move_into_item', {
    title: `Move the change layer of ${ids.join(', ')} into ${it.id}`,
    detail: `${it.id} now carries its own layer; each change keeps the requirement it is for. ${paths.join(', ')} ${paths.length === 1 ? 'is' : 'are'} left as ${paths.length === 1 ? 'it is' : 'they are'}. The moved layer is a proposal: approve it again in the wizard.`,
    preview: fileDiffHtml(r.path, own ? own.text : '', r.text),
    apply: async () => {
      AG.approved.set(r.path, Date.now()); await host.write(r.path, r.text);
      A.tree = await host.tree(); await loadLandings(); wzDeclined.delete(it.id);
      if (A.layer.req === String(it.id)) lyOpen(String(it.id));
      if (A.active === 'special:wizard') renderWizard();
      return `Wrote ${r.path} from ${paths.join(', ')}. Review it in step 4 and approve it there.`;
    } });
  if (out == null) { wzDeclined.add(it.id); if (A.active === 'special:wizard') renderWizard(); }
}

// The item's layer as the wizard sees it: the open draft (unsaved edits count), else the saved file.
const wzRecord = it => (A.layer.req === String(it.id) && A.layer.draft) || ((typeof lyFind === 'function' ? lyFind(String(it.id)) : null) || {}).record || null;
// What Wizard.of reads: each requirement's flow (flowState, workview.js), and the item's own layer, review and freeze.
function wzCompute(it) {
  const ids = Work.reqs(it).map(String), found = ids.map(id => (A.requirements || []).find(r => String(r.id) === id));
  const cov = Landing.coverage(wzRecord(it), it);
  const reqs = found.map((r, n) => r && { r, id: ids[n] }).filter(Boolean)
    .map(({ r, id }) => ({ id, flow: Flow.of(flowState(r)), elements: Array.isArray(r.elements) ? r.elements : [], title: r.text || r.title || '', covered: !!(cov.reqs.find(x => x.id === id) || {}).covered }));
  const lr = Landing.forItem(A.landings || [], it, A.ledger || []);
  const approved = lr.items.length > 0 && Work.landed(it, { review: 'landing' }, Object.fromEntries(lr.items.map(x => [x.key, x.hash])));
  const drawn = lr.skipped.length > 0 || (A.landings || []).some(l => l && l.record && String(l.record.item) === String(it.id));
  const w = Wizard.of({
    item: { id: it.id, kind: Work.kindOf(it), elements: it.elements || [], reason: it.reason, evidence: it.evidence },
    requirements: reqs, missing: ids.filter((id, n) => !found[n]), changes: cov.changes, landing: approved ? 'approved' : drawn ? 'proposed' : 'none',
    review: drFlow(it), frozen: !!workFrozen()[it.id], done: workStates()[it.id] === 'done',
  });
  w.reqs = reqs; w.cov = cov;
  return w;
}

const wzNodeStyle = (e, hot, blast, B) => (hot.has(e.id) ? { stroke: 'var(--accent)', sw: 3.4 } : blast.has(e.id) ? { stroke: B[blast.get(e.id)][1], sw: 2, badge: B[blast.get(e.id)][0], badgeColor: B[blast.get(e.id)][1] } : { stroke: 'var(--ink3)', sw: 1.1 });

// ---- step 3: badges and right-click authoring (Wizard.badges is the pure part)
const wzReqIds = it => Work.reqs(it).map(String);
// What an element carries for this item, folded onto the box the sheet draws it in: Map(drawn element id -> {count, state}).
function wzBadgeMap(it, drawn) {
  const m = A.model; if (!m) return new Map();
  const lines = typeof Work.bugLines === 'function' ? Work.bugLines(it) : [];
  const raw = Wizard.badges({
    requirements: wzReqIds(it), repros: [String(it.id), ...lines.flatMap(l => [Work.lineRef(it, l), l.key, l.source].filter(Boolean))],
    acceptance: A.acceptance || [], scenarios: A.scenarios || [], testScenarios: (A.testScenarios || []).map(t => t.rec),
    resolve: n => { const e = Core.resolveElement(m, n); return e ? e.id : null; }, behaviour: A.behaviourFiles || [], ledger: A.ledger || [],
  });
  const out = new Map();
  for (const [id, b] of Object.entries(raw)) { const d = drawn(id); if (!d) continue; const o = out.get(d) || { count: 0, state: 'neutral' }; o.count += b.count; if (b.state === 'fail') o.state = 'fail'; out.set(d, o); }
  return out;
}
// The requirement a right-click authors for: the one the person chose, else the wizard's current one, else the first.
function wzAuthReq(it, w) {
  const ids = wzReqIds(it).filter(id => (A.requirements || []).some(r => String(r.id) === id));
  const st = w.steps.find(x => x.key === 'behaviour');
  return [A.wizard.authReq, st && st.req, ids[0]].find(id => id && ids.includes(id)) || null;
}
// What each + entry needs, said plainly when it cannot be offered.
function wzAddOptions(it, w, el) {
  const req = wzAuthReq(it, w), lines = Work.bugLines(it);
  const why = 'A criterion belongs to a requirement, and this item has none. Add a requirement to it first.';
  return [
    { kind: 'ac', label: '+ Acceptance criterion', off: req ? null : why },
    { kind: 'ts', label: '+ Test scenario', off: req || lines.length ? null : `A test scenario proves a requirement or reproduces a bug line, and ${it.id} has neither.` },
    { kind: 'qas', label: '+ Quality scenario', off: req ? null : why },
  ].map(o => ({ ...o, req, el }));
}
let wzMenuEl = null;
function wzCloseMenu() { if (wzMenuEl) { wzMenuEl.remove(); wzMenuEl = null; } }
function wzOpenMenu(x, y, it, w, el) {
  wzCloseMenu();
  const opts = wzAddOptions(it, w, el), req = opts[0].req;
  const d = document.createElement('div'); d.className = 'wz-menu'; d.setAttribute('role', 'menu'); d.dataset.wzMenu = el.id;
  d.innerHTML = `<div class="wz-menu-h">${esc(el.name)}${req ? ` · for ${esc(req)}` : ` · for ${esc(it.id)}`}</div>${opts.map(o => `<button role="menuitem" class="wz-menu-i" data-wz-add="${o.kind}" ${o.off ? 'disabled' : ''} title="${esc(o.off || '')}">${esc(o.label)}</button>${o.off ? `<div class="wz-menu-why">${esc(o.off)}</div>` : ''}`).join('')}`;
  d.style.left = Math.min(x, innerWidth - 240) + 'px'; d.style.top = Math.min(y, innerHeight - 190) + 'px';
  document.body.appendChild(d); wzMenuEl = d;
}
// The addition, pre-filled with the element and the requirement, opened as the + Add snippet: nothing is written until Save.
async function wzAdd(kind, elId) {
  const it = wzItem(), m = A.model; if (!it || !m) return;
  const w = wzCompute(it), el = m.elements.get(elId); if (!el) return;
  const req = wzAuthReq(it, w), rec = req && (A.requirements || []).find(r => String(r.id) === req);
  const ctx = { element: m.label(el.id) };
  if (rec) ctx.requirement = rec;
  else if (kind === 'ts') {
    const lines = Work.bugLines(it);
    let line = lines.length === 1 ? lines[0] : null;
    if (!line && lines.length) {
      const pick = await askChoice('Which bug line does the test reproduce?', [...lines.map(l => ({ label: `${l.id} ${String(l.summary || l.key || '').slice(0, 60)}`, value: l.id })), { label: 'Cancel', value: null }]);
      line = lines.find(l => l.id === pick) || null;
    }
    if (!line) return;
    Object.assign(ctx, { item: it, line });
  } else return toast('A criterion or quality scenario belongs to a requirement, and this item has none.', 'warning');
  return addSnippet(kind, ctx);
}

// The right pane: the C4 sheet, with what the step is about in the accent colour. Highlight only: nothing on it is clickable.
function wzDiagram(it, w, step) {
  const m = A.model;
  if (!m || !m.elements.size) return { html: '<div class="empty">The wizard draws the design once it has elements.</div>', names: [] };
  const st = w.steps.find(x => x.key === step.key) || step;
  const byId = new Map(w.reqs.map(r => [r.id, r]));
  const focus = st.req || (st.perReq && st.perReq[0] && st.perReq[0].id) || null;
  const itemNames = [...new Set([...(it.elements || []), ...(!(it.elements || []).length ? w.reqs.flatMap(r => r.elements) : [])].map(String))];
  const perReq = (step.key === 'map' || step.key === 'behaviour') && focus && byId.get(focus) && byId.get(focus).elements.length;
  const names = (perReq ? byId.get(focus).elements : itemNames).map(String);
  const L = layout(m);
  const drawn = id => { for (let e = m.elements.get(id), n = 0; e && n < 20; e = e.parent ? m.elements.get(e.parent) : null, n++) if (L.nodes.has(e.id)) return e.id; return null; };
  const hot = new Set(names.map(n => Core.resolveElement(m, n)).filter(Boolean).map(e => drawn(e.id)).filter(Boolean));
  // The review step shows who is hurt if the item's elements misbehave.
  const blast = new Map();
  if (step.key === 'review') for (const id of hot) { const br = Core.blastRadius(m, id, { mode: 'misbehaves' }); for (const [k, l] of [['down', br.down], ['degraded', br.degraded]]) for (const x of l) if (!hot.has(x.id) && blast.get(x.id) !== 'down') blast.set(x.id, k); }
  const B = { down: ['down', 'var(--err)'], degraded: ['deg', 'var(--warn)'] };
  const bad = step.key === 'behaviour' ? wzBadgeMap(it, drawn) : new Map();
  const svg = drawModel(m, L, {
    attr: 'wzel', zoom: 1,
    edgeStyle: r => ({ color: hot.has(r.src) || hot.has(r.dst) ? 'var(--accent)' : 'var(--ink3)', width: hot.has(r.src) && hot.has(r.dst) ? 2.2 : 1.2, dash: Core.interaction(r) === 'async' ? '6 4' : '', label: r.description }),
    nodeStyle: e => (bad.has(e.id) ? { ...wzNodeStyle(e, hot, blast, B), badge: String(bad.get(e.id).count), badgeColor: bad.get(e.id).state === 'fail' ? 'var(--err)' : 'var(--ink2)' } : wzNodeStyle(e, hot, blast, B)),
  });
  // The highlight is the accent outline on what the step is about, and the rest dimmed (CSS, .wz-right.hl).
  const marked = svg.replace(/<g class="node" data-wzel="([^"]*)">/g, (x, id) => {
    const h = [...hot].some(k => esc(k) === id), b = [...bad].find(([k]) => esc(k) === id);
    return `<g class="node${h ? ' hot' : ''}${b ? ` badged${b[1].state === 'fail' ? ' failing' : ''}` : ''}" data-wzel="${id}"${b ? ` data-wz-count="${b[1].count}" data-wz-state="${b[1].state}"` : ''}>`;
  });
  return { html: marked, names: [...hot].map(id => m.elements.get(id).name) };
}

const WZ_ABOUT = {
  scope: 'The item, its kind and what it is for. The diagram shows the elements it changes.',
  map: 'Each requirement is mapped to the design elements it changes. The diagram shows the current requirement\'s elements.',
  behaviour: 'Acceptance criteria, test scenarios and quality scenarios for each requirement, drafted by the agent and approved by you.',
  lands: 'Where in the code each requirement changes. Click a box on the code map, say what changes there, and approve once every requirement has a change.',
  review: 'A design review of the change before it is handed over. The diagram shows who is hurt if the changed elements misbehave.',
  handover: 'The handover: what an agent builds from. Freeze writes it, once.',
};
// Step 3's hint: right-click an element to author for the requirement named here; the badge says what is already there.
function wzAuthHint(it, w) {
  const req = wzAuthReq(it, w), ids = wzReqIds(it);
  const pick = ids.length > 1 ? ` ${ids.map(id => `<button class="btn${id === req ? ' primary' : ''}" data-wz="authreq" data-wzreq="${esc(id)}">${esc(id)}</button>`).join('')}` : '';
  return `<div class="note" data-wz-auth>Right-click an element on the diagram to add an acceptance criterion, test scenario or quality scenario for ${req ? `<b>${esc(req)}</b>` : `<b>${esc(it.id)}</b> (it has no requirement, so only a test scenario for a bug line is offered)`}. The badge on an element counts what ${esc(it.id)} already has there; it is red when a P criterion on it fails.${pick ? `<div class="acts">Author for:${pick}</div>` : ''}</div>`;
}
const wzMark = s => (s === 'done' ? '✓' : s === 'skipped' ? '–' : '○');

// A button that runs a Flow or wizard action (wizardClick below runs it).
function wzBtn(n, extra = '', primary = true) {
  if (!n || n.action === 'kind') return '';
  return `<button class="btn${primary ? ' primary' : ''}" data-wz="act" data-wzact="${esc(n.action)}"${n.req ? ` data-wzreq="${esc(n.req)}"` : ''}${n.item ? ` data-wzitem="${esc(n.item)}"` : ''}${n.element ? ` data-wzel="${esc(n.element)}"` : ''}${extra}>${esc(n.label)}</button>${Flow.altsOf(n).map(a => ` ${wzBtn(a, '', false)}`).join('')}`;
}
function wzReqRows(w, st, keys) {
  if (!w.reqs.length) return `<div class="note">No requirement: this item is for its own reason${w.item ? '' : ''}. The steps run once, for it.</div>`;
  return `<ul class="wz-reqs">${st.perReq.map(p => {
    const r = w.reqs.find(x => x.id === p.id), f = r && r.flow;
    const dots = keys && f ? ` <span class="reqflow">${keys.map(k => { const x = f.steps.find(s => s.key === k); return x ? `<span class="flowdot ${x.state === 'done' ? 'done' : x.state === 'skipped' ? 'skipped' : ''}" title="${esc(`${x.label}: ${x.state}${x.reason ? `, ${x.reason}` : ''}`)}">${wzMark(x.state) === '✓' ? '●' : wzMark(x.state) === '–' ? '–' : '○'}</span>` : ''; }).join('')}</span>` : '';
    return `<li data-wz-req="${esc(p.id)}" data-state="${esc(p.state)}"${st.req === p.id ? ' class="cur"' : ''}><b>${esc(p.id)}</b>${dots} <span class="desc">${p.state === 'done' ? 'done' : keys && p.key ? esc((f.steps.find(s => s.key === p.key) || {}).label || p.key) : 'open'}</span>${p.state === 'open' && p.next ? ` ${wzBtn(p.next)}` : ''}</li>`;
  }).join('')}</ul>`;
}
function wzStepBody(it, w, st) {
  const id = esc(it.id);
  if (st.key === 'scope') {
    const kind = Work.kindOf(it);
    return `<div class="note">${it.title ? `<b>${esc(it.title)}</b><br>` : ''}Kind: ${kind ? `<span class="tag" data-kind="${esc(kind)}">${esc(kind)}</span>` : 'not confirmed'}${w.reqs.length ? `<br>Requirements: ${w.reqs.map(r => esc(r.id)).join(', ')}` : `<br>${esc(it.reason || (Array.isArray(it.evidence) && it.evidence[0]) || 'no requirement, no reason written')}`}<br>Elements: ${esc((it.elements || []).join(', ') || 'none named')}</div>${kind ? '' : kindChipHtml(it)}${(st.missing || []).map(r => `<div class="note" data-wz-missing="${esc(r)}" style="color:var(--err)"><b>${esc(r)}</b> is listed by ${id} but is not in the registry. Remove it from ${id}, or import it.<div class="acts"><button class="btn" data-wz="rmreq" data-wzreq="${esc(r)}">Remove ${esc(r)} from ${id}</button><button class="btn" data-wz="import">Import requirements</button></div></div>`).join('')}<div class="acts"><button class="btn" data-file="${esc(it._path)}">Open file</button></div>`;
  }
  if (st.key === 'map') return wzReqRows(w, st, ['mapped']) + (!w.reqs.length ? (st.state === 'done' ? '' : `<div class="acts">${wzBtn(st.next)}</div>`) : '');
  if (st.key === 'behaviour') return wzReqRows(w, st, ['specified', 'screened', 'described', 'qualified']) + w.reqs.map(r => { const q = (A.requirements || []).find(x => String(x.id) === r.id); return q ? `<div class="note"><b>${esc(r.id)}</b></div>${depthHtml(q, { reqId: r.id })}` : ''; }).join('') + wzAuthHint(it, w) + (st.skips.length ? `<div class="note">${st.skips.map(x => `${esc(x.req)}: ${esc(x.label)} skipped, ${esc(x.reason)}`).join('<br>')}</div>` : '');
  if (st.key === 'lands') {
    const ids = w.reqs.map(r => r.id), rec = wzRecord(it) || {}, cur = ids.length ? lyForReq(rec, ids) : null;
    const rows = w.reqs.length ? `<ul class="wz-reqs">${w.cov.reqs.filter(x => ids.includes(x.id)).map(x => `<li data-wz-req="${esc(x.id)}" data-state="${x.covered ? 'done' : 'open'}"${x.id === cur ? ' class="cur"' : ''}><b>${esc(x.id)}</b> <span class="desc">${x.covered ? `${x.changes} change${x.changes === 1 ? '' : 's'} placed` : 'no change yet'}</span>${x.id === cur ? ' <span class="tag">next change is for this</span>' : ` <button class="btn" data-wz="focus" data-wzreq="${esc(x.id)}">Place a change for ${esc(x.id)}</button>`}</li>`).join('')}</ul>` : '<div class="note">No requirement: this item is for its own reason. Its changes name none.</div>';
    const mv = wzMigration(it);
    const mig = mv ? `<div class="note" data-wz-migrate>${esc(mv.from.map(f => f.requirement).join(', '))} ${mv.from.length === 1 ? 'has' : 'have'} a change layer from before work items had their own. <button class="btn" data-wz="migrate">Move it into ${id}</button></div>` : '';
    const blocked = Landing.migrationPlan(A.landings || [], A.work || []).blocked.filter(b => b.item === String(it.id)).map(b => `<div class="note" style="color:var(--warn)">${esc(b.reason)}</div>`).join('');
    const hint = st.state === 'done' ? '' : w.next && w.next.action === 'place' ? `<div class="note" data-wz-hint>Click a box on the map, then say what changes there${cur ? ` for ${esc(cur)}` : ''}.</div>` : '';
    return `<div class="wz-banner" data-wz-banner>${esc(Landing.bannerText(it.id, w.cov))}</div>${rows}${mig}${blocked}${hint}${A.asbuilt ? '' : '<div class="note">Extract the code map first: it is where the change is placed.</div>'}<aside class="cm-side wz-side" id="cmside"></aside>`;
  }
  if (st.key === 'review') return designReviewHtml(it, 'active') || `<div class="note">${st.state === 'skipped' ? `Skipped: ${esc(st.reason)}.` : 'Nothing to review.'}</div>`;
  // handover: the real BUILD.md, prepared by the same code Freeze runs, before the person confirms.
  const sg = itemGate(it), froze = workFrozen()[it.id];
  const clauses = sg && sg.clauses ? sg.clauses : [];
  const can = sg && sg.ready && sg.freezable !== false;
  return `${froze ? `<div class="note">Frozen as <button class="lnk" data-file="handovers/${esc(froze.handover)}/BUILD.md">BUILD.md</button> in <button class="lnk" data-file="handovers/${esc(froze.handover)}/handover.yaml">${esc(froze.handover)}</button> at ${esc(froze.revision)}.</div>` : ''}`
    + (clauses.length ? `<div class="note" style="color:var(--warn)"><b>${clauses.length} blocking item${clauses.length === 1 ? '' : 's'} before ${id} can freeze:</b><ul>${clauses.slice(0, 8).map(c => `<li>${esc(c.text || c.kind)}${c.kind === 'finding' && c.finding ? ` ${batchBtn(c.finding, sg, it.id)}` : ''}</li>`).join('')}</ul></div>` : '')
    + (can ? '<div data-wz-preview class="wz-preview"><div class="note">Preparing the preview of the handover…</div></div>' : '')
    + `<div class="acts"><button class="btn primary" data-wz="freeze" data-wzitem="${id}" disabled ${can ? '' : 'title="Clear the blocking items first"'}>${froze ? 'Freeze again' : `Freeze ${id}`}</button></div>`;
}
// Fill the preview once freezePrepare has built the plan. It writes nothing; Freeze below runs the same code again and writes.
let wzPreviewTok = 0;
async function wzLoadPreview(it) {
  const tok = ++wzPreviewTok;
  let p; try { p = await freezePrepare(it, { preview: true }); } catch (e) { p = { refused: String(e.message || e) }; }
  const box = document.querySelector('[data-wz-preview]');
  if (tok !== wzPreviewTok || !box || A.wizard.item !== it.id || A.wizard.step !== 'handover') return;
  if (p.refused) { box.innerHTML = `<div class="note" data-wz-refused>${esc(p.refused)}</div>`; return; }
  const build = p.plan.files.find(f => /(^|\/)BUILD\.md$/.test(f.path));
  box.innerHTML = `<div class="note" data-wz-confirm style="white-space:pre-wrap">${esc(p.confirmText)}</div><h4>BUILD.md, as it will be written</h4><pre class="wz-build" data-wz-build>${esc(build ? build.text : '')}</pre><div class="muted">Freeze asks for nothing more: this is the confirmation.</div>`;
  const b = document.querySelector('[data-wz="freeze"]'); if (b && !b.title) b.disabled = false;
}

// Step 4's right pane: the code map in the item's layer (the same drawing and hooks as the Code map tab; its side panel is on the left).
function wzMapPane() {
  if (!A.asbuilt) return `<div class="empty">${cmCodeLabel() ? '<button class="btn primary" data-a="extract"' + (A.extracting ? ' disabled' : '') + `>${A.extracting ? 'Extracting…' : 'Extract the code map'}</button>` : '<button class="btn primary" data-a="choosecode">Choose codebase folder</button>'}</div>`;
  const has = cmHasComponents(), hasCode = cmHasCode();
  const b = (lv, name) => `<button class="${A.cmLevel === lv ? 'on' : ''}" data-a="cmlevel" data-level="${lv}" ${lv === 'component' && !has ? 'disabled' : ''} ${lv === 'code' && !hasCode ? 'disabled' : ''}>${name}</button>`;
  return `<div class="cm"><div class="cm-bar"><span class="cm-seg">${b('context', 'Context')}${b('container', 'Containers')}${b('component', 'Components')}${b('code', 'Code')}${cmHasData() ? b('data', 'Data') : ''}</span><span class="spacer"></span><button class="btn" data-a="cmfit">Fit</button><button class="btn" data-a="extract" ${A.extracting ? 'disabled' : ''}>${A.extracting ? 'Extracting…' : 'Re-extract'}</button></div><div class="cm-main"><div class="cm-canvas sheetscroll" id="cmcanvas"></div></div></div>`;
}
function renderWizard() {
  const el = $('#special'), it = wzItem();
  if (!it) {
    el.innerHTML = '<div class="dash"><h1>Work item wizard</h1><p class="lede">Open a work item\'s wizard from its card in Work.</p><button class="btn primary" data-wz="work">Open Work</button></div>';
    return;
  }
  const key0 = Wizard.KEYS.includes(A.wizard.step) ? A.wizard.step : null;
  if (key0 === 'lands') { if (A.layer.req !== String(it.id)) lyOpen(String(it.id)); if (A.cmLevel === 'ui') A.cmLevel = 'container'; }
  const w = wzCompute(it);
  const key = key0 || w.current.step, i = Wizard.indexOf(key), st = w.steps[i];
  const old = el.querySelector('.wz-left'), same = old && el.querySelector('.wz') && el.querySelector('.wz').dataset.wizard === it.id && el.querySelector('.wz').dataset.wizardStep === key;
  const top = same ? old.scrollTop : 0;
  const lands = key === 'lands';
  const dia = lands ? { html: '', names: [] } : wzDiagram(it, w, st);
  const rail = w.steps.map((s, n) => `<li><button class="wz-rail-step ${s.key === key ? 'on' : ''}" data-wz="go" data-wzstep="${esc(s.key)}" data-state="${esc(s.state)}" ${s.key === key ? 'aria-current="step"' : ''} title="${esc(s.state === 'skipped' ? `skipped: ${s.reason}` : s.state)}"><span class="wz-n">${n + 1}</span> ${esc(s.label)} <span class="wz-mark">${wzMark(s.state)}</span></button></li>`).join('');
  el.innerHTML = `<div class="wz" data-wizard="${esc(it.id)}" data-wizard-step="${esc(key)}">
    <div class="wz-left">
      <h2><span class="id">${esc(it.id)}</span> ${esc(it.title || '')}</h2>
      <ol class="wz-rail" aria-label="Steps">${rail}</ol>
      <div class="wz-step" data-wz-step="${esc(key)}">
        <h3>${i + 1} · ${esc(st.label)}${w.current.step === key && !w.finished && w.current.req ? ` · <span class="desc">${esc(w.current.req)}</span>` : ''} <span class="tag ${st.state === 'done' ? 'pass' : ''}">${esc(st.state)}</span></h3>
        <p class="desc">${esc(WZ_ABOUT[key])}</p>
        ${st.state === 'skipped' ? `<div class="note">Skipped: ${esc(st.reason)}.</div>` : ''}
        ${wzStepBody(it, w, st)}
      </div>
      <div class="wz-nav"><button class="btn" data-wz="back" ${i === 0 ? 'disabled' : ''}>Back</button><span class="spacer"></span><button class="btn primary" data-wz="next" ${i === w.steps.length - 1 ? 'disabled' : ''}>Next</button></div>
    </div>
    ${lands ? `<div class="wz-right cmode" data-wz-map aria-label="Code map, in the change layer of ${esc(it.id)}">${wzMapPane()}</div>`
      : `<div class="wz-right${dia.names.length ? ' hl' : ''}" data-wz-hl="${esc(dia.names.join(','))}" aria-label="Design, highlighted for this step"><div>${dia.html}</div></div>`}
  </div>`;
  if (top) el.querySelector('.wz-left').scrollTop = top;
  if (lands && A.asbuilt) requestAnimationFrame(drawCodemap);
  if (key === 'handover') wzLoadPreview(it);
}

// Scope's fix for a requirement the registry lacks: take its id out of the item's file (nothing else in the file changes).
async function wzRemoveRequirement(id) {
  const it = wzItem(); if (!it) return;
  const text = await readText(it._path), next = text == null ? null : Work.removeRequirement(text, id);
  if (next == null) return toast(`${it._path} lists its requirements in a shape designc cannot edit safely. Remove ${id} by hand.`, 'warning', [{ label: 'Open file', run: () => openFile(it._path) }]);
  if (next !== text) { await host.write(it._path, next); A.tree = await host.tree(); await loadWork(); recompile(); renderAll({ keepEditor: true }); }
  toast(`Removed ${id} from ${it.id}.`);
}

document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-wz]'); if (!t || t.disabled) return;
  const a = t.dataset.wz;
  if (a === 'open') { e.stopPropagation(); return wizardOpen(t.dataset.id, t.dataset.wzstep); }
  if (a === 'work') return showActivity('work');
  if (a === 'go') return wzGo(t.dataset.wzstep);
  if (a === 'back' || a === 'next') { const i = Wizard.indexOf(A.wizard.step); return wzGo(Wizard.KEYS[Math.max(0, Math.min(Wizard.KEYS.length - 1, i + (a === 'next' ? 1 : -1)))]); }
  if (a === 'authreq') { A.wizard.authReq = t.dataset.wzreq; return renderWizard(); }
  if (a === 'focus') { A.wizard.focus = t.dataset.wzreq; return renderWizard(); }
  if (a === 'migrate') { const it = wzItem(); return it && wzOfferMigration(it, true); }
  if (a === 'import') return importRequirements();
  if (a === 'rmreq') return wzRemoveRequirement(t.dataset.wzreq);
  if (a === 'freeze') { const it = wzItem(); return it && freezeHandover(it, { confirmed: true }); }
  if (a === 'act') {
    e.stopPropagation();
    const d = t.dataset, it = (A.work || []).find(i => i.id === (d.wzitem || A.wizard.item)), act = d.wzact;
    if (act === 'file') return it && openFile(it._path);
    if (act === 'freeze') return it && freezeHandover(it);
    return flowNext(act, d.wzreq, d.wzitem, d.wzel, true);
  }
});

// Right-click an element in step 3: the three additions. Elsewhere the browser's own menu is left alone.
document.addEventListener('contextmenu', e => {
  const g = e.target.closest && e.target.closest('.wz-right [data-wzel]');
  const host = g && g.closest('.wz[data-wizard-step="behaviour"]');
  if (!host || !A.model) return;
  const it = wzItem(), el = it && A.model.elements.get(g.dataset.wzel); if (!el) return;
  e.preventDefault();
  wzOpenMenu(e.clientX, e.clientY, it, wzCompute(it), el);
});
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-wz-add]');
  if (b && wzMenuEl && !b.disabled) { const id = wzMenuEl.dataset.wzMenu; wzCloseMenu(); wzAdd(b.dataset.wzAdd, id); return; }
  if (wzMenuEl && !(e.target.closest && e.target.closest('.wz-menu'))) wzCloseMenu();
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') wzCloseMenu(); });
