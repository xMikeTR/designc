/* designc desktop: the work item wizard, the view. Classic script, shares the renderer's global scope (loaded after workview.js and
   designreviewview.js; nothing here runs at load except one document listener). Two panes in one tab: the left runs the step (its actions
   are the ones the Design sidebar and the Work card already have), the right is the design's C4 sheet, highlighted for the step.
   The step it was left at is remembered per item in localStorage; nothing is written to the registry. Pure logic is renderer/wizard.js. */
A.wizard = { item: null, step: null };

const wzKey = id => `designc.wizard:${A.root ? JSON.stringify(A.root) : ''}:${id}`;
const wzRemembered = id => { try { return localStorage.getItem(wzKey(id)); } catch { return null; } };
const wzRemember = (id, step) => { try { localStorage.setItem(wzKey(id), step); } catch { /* no storage: the wizard opens at the current step */ } };
const wzItem = () => (A.work || []).find(i => i.id === A.wizard.item) || null;

// Open the wizard on a work item, at a step (default: where it was left, else the step the item is at).
function wizardOpen(id, step) {
  const it = (A.work || []).find(i => i.id === id); if (!it) return;
  const w = wzCompute(it);
  const keep = wzRemembered(id);
  A.wizard = { item: id, step: Wizard.KEYS.includes(step) ? step : Wizard.KEYS.includes(keep) ? keep : w.current.step };
  wzRemember(id, A.wizard.step);
  openSpecial('special:wizard');
  if (A.active === 'special:wizard') renderSpecial();
}
function wzGo(step) {
  if (!Wizard.KEYS.includes(step)) return;
  A.wizard.step = step; wzRemember(A.wizard.item, step); renderSpecial();
}

// What Wizard.of reads: each requirement's flow (flowState, workview.js), and the item's own layer, review and freeze.
function wzCompute(it) {
  const reqs = Work.reqs(it).map(String).map(id => (A.requirements || []).find(r => String(r.id) === id)).filter(Boolean)
    .map(r => ({ id: String(r.id), flow: Flow.of(flowState(r)), elements: Array.isArray(r.elements) ? r.elements : [], title: r.text || r.title || '' }));
  const lr = Landing.forItem(A.landings || [], it, A.ledger || []);
  const approved = lr.items.length > 0 && Work.landed(it, { review: 'landing' }, Object.fromEntries(lr.items.map(x => [x.key, x.hash])));
  const drawn = lr.skipped.length > 0 || (A.landings || []).some(l => l && l.record && String(l.record.item) === String(it.id));
  const w = Wizard.of({
    item: { id: it.id, kind: Work.kindOf(it), elements: it.elements || [], reason: it.reason, evidence: it.evidence },
    requirements: reqs, landing: approved ? 'approved' : drawn ? 'proposed' : 'none',
    review: drFlow(it), frozen: !!workFrozen()[it.id], done: workStates()[it.id] === 'done',
  });
  w.reqs = reqs;
  return w;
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
  const svg = drawModel(m, L, {
    attr: 'wzel', zoom: 1,
    edgeStyle: r => ({ color: hot.has(r.src) || hot.has(r.dst) ? 'var(--accent)' : 'var(--ink3)', width: hot.has(r.src) && hot.has(r.dst) ? 2.2 : 1.2, dash: Core.interaction(r) === 'async' ? '6 4' : '', label: r.description }),
    nodeStyle: e => hot.has(e.id) ? { stroke: 'var(--accent)', sw: 3.4 } : blast.has(e.id) ? { stroke: B[blast.get(e.id)][1], sw: 2, badge: B[blast.get(e.id)][0], badgeColor: B[blast.get(e.id)][1] } : { stroke: 'var(--ink3)', sw: 1.1 },
  });
  return { html: svg, names: [...hot].map(id => m.elements.get(id).name) };
}

const WZ_ABOUT = {
  scope: 'The item, its kind and what it is for. The diagram shows the elements it changes.',
  map: 'Each requirement is mapped to the design elements it changes. The diagram shows the current requirement\'s elements.',
  behaviour: 'Acceptance criteria, test scenarios and quality scenarios for each requirement, drafted by Grill-me and approved by you.',
  lands: 'Where in the code the change goes. The change layer is drawn on the code map for now.',
  review: 'A design review of the change before it is handed over. The diagram shows who is hurt if the changed elements misbehave.',
  handover: 'The handover: what an agent builds from. Freeze writes it, once.',
};
const wzMark = s => (s === 'done' ? '✓' : s === 'skipped' ? '–' : '○');

// A button that runs a Flow or wizard action (wizardClick below runs it).
function wzBtn(n, extra = '', primary = true) {
  if (!n || n.action === 'kind') return '';
  return `<button class="btn${primary ? ' primary' : ''}" data-wz="act" data-wzact="${esc(n.action)}"${n.req ? ` data-wzreq="${esc(n.req)}"` : ''}${n.item ? ` data-wzitem="${esc(n.item)}"` : ''}${n.element ? ` data-wzel="${esc(n.element)}"` : ''}${extra}>${esc(n.label)}</button>${n.alt ? ` ${wzBtn(n.alt, '', false)}` : ''}`;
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
    return `<div class="note">${it.title ? `<b>${esc(it.title)}</b><br>` : ''}Kind: ${kind ? `<span class="tag" data-kind="${esc(kind)}">${esc(kind)}</span>` : 'not confirmed'}${w.reqs.length ? `<br>Requirements: ${w.reqs.map(r => esc(r.id)).join(', ')}` : `<br>${esc(it.reason || (Array.isArray(it.evidence) && it.evidence[0]) || 'no requirement, no reason written')}`}<br>Elements: ${esc((it.elements || []).join(', ') || 'none named')}</div>${kind ? '' : kindChipHtml(it)}<div class="acts"><button class="btn" data-file="${esc(it._path)}">Open file</button></div>`;
  }
  if (st.key === 'map') return wzReqRows(w, st, ['mapped']) + (!w.reqs.length ? (st.state === 'done' ? '' : `<div class="acts">${wzBtn(st.next)}</div>`) : '');
  if (st.key === 'behaviour') return wzReqRows(w, st, ['specified', 'described', 'qualified']) + (st.skips.length ? `<div class="note">${st.skips.map(x => `${esc(x.req)}: ${esc(x.label)} skipped, ${esc(x.reason)}`).join('<br>')}</div>` : '');
  if (st.key === 'lands') {
    return `${wzReqRows(w, st, null)}<div class="note">Today the change is drawn on the code map, in the layer of ${id}. The wizard sends you there; come back to it from the tab or the Work card.</div><div class="acts">${wzBtn(st.next, '', st.state !== 'done')}${st.state === 'done' ? `<button class="btn" data-wz="act" data-wzact="layer" data-wzitem="${id}">Open the change layer</button>` : ''}</div>`;
  }
  if (st.key === 'review') return designReviewHtml(it, 'active') || `<div class="note">${st.state === 'skipped' ? `Skipped: ${esc(st.reason)}.` : 'Nothing to review.'}</div>`;
  // handover
  const sg = itemGate(it), froze = workFrozen()[it.id];
  const clauses = sg && sg.clauses ? sg.clauses : [];
  return `${froze ? `<div class="note">Frozen as <button class="lnk" data-file="handovers/${esc(froze.handover)}/BUILD.md">BUILD.md</button> in <button class="lnk" data-file="handovers/${esc(froze.handover)}/handover.yaml">${esc(froze.handover)}</button> at ${esc(froze.revision)}.</div>` : ''}`
    + (clauses.length ? `<div class="note" style="color:var(--warn)"><b>${clauses.length} blocking item${clauses.length === 1 ? '' : 's'} before ${id} can freeze:</b><ul>${clauses.slice(0, 8).map(c => `<li>${esc(c.text || c.kind)}</li>`).join('')}</ul></div>` : sg && !froze ? '<div class="note">Nothing blocks the freeze. Freezing asks you to confirm, then writes the handover and its BUILD.md.</div>' : '')
    + `<div class="acts"><button class="btn primary" data-work="freeze" data-id="${id}" ${sg && sg.ready && sg.freezable !== false ? '' : 'disabled title="Clear the blocking items first"'}>${froze ? 'Freeze again' : `Freeze ${id}`}</button></div>`;
}

function renderWizard() {
  const el = $('#special'), it = wzItem();
  if (!it) {
    el.innerHTML = '<div class="dash"><h1>Work item wizard</h1><p class="lede">Open a work item\'s wizard from its card in Work.</p><button class="btn primary" data-wz="work">Open Work</button></div>';
    return;
  }
  const w = wzCompute(it);
  const key = Wizard.KEYS.includes(A.wizard.step) ? A.wizard.step : w.current.step, i = Wizard.indexOf(key), st = w.steps[i];
  const dia = wzDiagram(it, w, st);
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
    <div class="wz-right" data-wz-hl="${esc(dia.names.join(','))}" aria-label="Design, highlighted for this step"><div>${dia.html}</div></div>
  </div>`;
}

document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-wz]'); if (!t || t.disabled) return;
  const a = t.dataset.wz;
  if (a === 'open') { e.stopPropagation(); return wizardOpen(t.dataset.id, t.dataset.wzstep); }
  if (a === 'work') return setActivity('work');
  if (a === 'go') return wzGo(t.dataset.wzstep);
  if (a === 'back' || a === 'next') { const i = Wizard.indexOf(A.wizard.step); return wzGo(Wizard.KEYS[Math.max(0, Math.min(Wizard.KEYS.length - 1, i + (a === 'next' ? 1 : -1)))]); }
  if (a === 'act') {
    e.stopPropagation();
    const d = t.dataset, it = (A.work || []).find(i => i.id === (d.wzitem || A.wizard.item)), act = d.wzact;
    if (act === 'layer') return flowNext(A.facts ? 'reviewland' : 'extract', d.wzreq, d.wzitem, null, true);
    if (act === 'file') return it && openFile(it._path);
    if (act === 'freeze') return it && freezeHandover(it);
    return flowNext(act, d.wzreq, d.wzitem, d.wzel, true);
  }
});
