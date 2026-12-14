/* designc desktop: the change layer on the code map. Classic script, shares the renderer's global scope with app.js and
   codemapview.js (loaded after both; nothing here runs at load except two document listeners).
   A landing (landings/<item>.yaml for a work item, landings/<requirement>.yaml from before items had layers; see landing.js) is drawn over the code map as a layer. This file owns the loader
   for that folder, the layer bar, the drawing hooks codemapview calls, the side panel and Save. It never mutates
   A.asbuilt, A.asbuiltFull or A.facts: the layer is drawn on a copy of the view model. Buttons only, all HTML through esc(). */
A.landings = []; A.landingErrors = [];
A.layer = { req: null, draft: null, loadedText: null, file: null, dirty: false, typed: '', what: '', stage: '', pick: null, pickFor: null, selSeen: null, saving: false, bad: null, root: null, gstep: null, chk: new Set(), adv: false };
A.reqLayer = { on: false, req: null, item: null, opened: false };
let lyCache = null, lyIdxKey = null, lyIdx = null, lySig = null;

// ---------------------------------------------------------------- load
// landings/ is read in its own loader (not REG_DIRS, not a gate clause). A bad file is named in the layer panel.
async function loadLandings() {
  const good = [], bad = [];
  let files = [];
  try { files = await host.list('landings', ['.yaml', '.yml']); } catch { files = []; }
  // One requirement with both X.yaml and X.yml: neither is drawn or editable (which one is meant?). The panel names both.
  const byBase = new Map();
  for (const f of files) { const b = String(f.path).replace(/^.*\//, '').replace(/\.ya?ml$/i, ''); byBase.set(b, [...(byBase.get(b) || []), f]); }
  for (const [b, fs_] of byBase) {
    if (fs_.length > 1) { const names = fs_.map(f => f.path).join(' and '); bad.push({ path: names, requirement: b, errors: [`${names} both exist for ${b}. designc cannot tell which one is meant, so neither is drawn or editable. Remove one of them.`] }); continue; }
    const f = fs_[0], text = textOf(f.path) ?? f.text;
    const r = Landing.parseFile(f.path, text, jsyaml.load);
    if (r.record) good.push(r); else bad.push({ path: f.path, errors: r.errors, requirement: r.requirement });
  }
  good.sort((a, b) => String(Landing.keyOf(a.record)).localeCompare(String(Landing.keyOf(b.record))));
  A.landings = good; A.landingErrors = bad;
  const L = A.layer, rootKey = A.root ? JSON.stringify(A.root) : null;
  const sig = JSON.stringify([good.map(g => [g.path, g.text]), bad.map(x => [x.path, x.errors])]);
  const changed = sig !== lySig; lySig = sig;
  if (L.root !== rootKey) { rlRestore(); Object.assign(L, { req: null, draft: null, loadedText: null, file: null, dirty: false, typed: '', what: '', stage: '', pick: null, pickFor: null, selSeen: null, bad: null, root: rootKey }); }
  // A reload that changed nothing redraws nothing (it would drop focus from the box being typed in). One that did keeps the typing.
  else if (!changed) return;
  if (L.req && !L.dirty) { const keep = { typed: L.typed, what: L.what, stage: L.stage, pick: L.pick, pickFor: L.pickFor }; lyOpen(L.req); Object.assign(L, keep); }
  if (A.active === 'special:wizard' && typeof renderWizard === 'function') renderWizard();
  else if (A.active === 'special:codemap' && typeof renderCodemap === 'function' && $('#cmcanvas')) renderCodemap();
}
// A layer's key is its work item's id or, for a layer drawn before items had layers, its requirement's (Landing.keyOf).
const lyFind = key => A.landings.find(x => Landing.keyOf(x.record) === key) || null;
const lyBadFor = req => A.landingErrors.find(x => x.requirement === req || String(x.path).replace(/^.*\//, '').replace(/\.ya?ml$/i, '') === req) || null;
const lyWorkItem = key => (A.work || []).find(i => String(i.id) === String(key)) || null;
// Open a layer as the working draft (a copy: the loaded record is never edited in place). A work item with no file gets an item layer.
function lyOpen(req) {
  const L = A.layer; L.req = req || null; L.dirty = false; L.pick = null; L.pickFor = null; L.typed = ''; L.what = ''; L.stage = ''; L.bad = null; L.file = null; L.selSeen = A.cmSel; L.gstep = null; L.chk = new Set();
  if (!req) { L.draft = null; L.loadedText = null; return; }
  const bad = lyBadFor(req);
  if (bad) { L.draft = null; L.loadedText = null; L.bad = bad; return; }
  const hit = lyFind(req);
  if (hit) { L.draft = JSON.parse(JSON.stringify(hit.record)); L.loadedText = hit.text; L.file = hit.path; return; }
  L.draft = lyWorkItem(req) ? Landing.newItemRecord(req) : Landing.newRecord(req); L.loadedText = null;
}
function lyIndex() {
  const key = A.asbuiltFull || A.asbuilt;
  if (!key) return null;
  if (lyIdxKey !== key || (lyIdx && lyIdx.facts !== A.facts)) { lyIdx = Landing.buildIndex(key, A.facts); lyIdx.facts = A.facts; lyIdxKey = key; }
  return lyIdx;
}
const lyOn = () => !!(A.layer.req && A.layer.draft && lyIndex());

// ---------------------------------------------------------------- the bar
// The layer is edited in the wizard. Outside it, the code map shows the open layer read-only and offers the way in.
const lyEditing = () => A.active === 'special:wizard' && !!A.layer.req && A.wizard.item === A.layer.req;
function lyBar() {
  if (A.cmLevel === 'ui' || A.cmLevel === 'data' || !A.asbuilt) return typeof chgDataBar === 'function' ? chgDataBar() : '';
  if (rlActive()) return rlBar();
  if (typeof chgBar === 'function') { const b = chgBar(); if (b) return b; }
  if (!A.layer.req) return '';
  const L = A.layer, wi = lyWorkItem(L.req);
  return `<span class="chk" data-ly-readonly>Layer <b>${esc(L.req)}</b> (read only)</span>${wi ? ` <button class="btn" data-a="ly-wizard" data-id="${esc(L.req)}">Edit in the wizard</button>` : ''} <button class="btn" data-a="ly-hide">Hide</button>`;
}

// ---------------------------------------------------------------- drawing hooks (called from codemapview)
// The view model with the layer's own boxes added, on a copy. Returns the input unchanged with no layer.
function lyPrepare(view) {
  lyCache = null;
  if (typeof chgActive === 'function' && chgActive() && lyIndex()) { const m = chgPrepare(view); if (m) return m; }
  const rl = rlActive() && A.cmLevel !== 'ui' && A.cmLevel !== 'data' && lyIndex() ? rlTarget() : null;
  if (rl) {
    const idx = lyIndex(), layer = Landing.layerFor(idx, rl.record, A.cmLevel, view, { scope: A.cmScope });
    const likely = Landing.likelyBoxes(idx, rl.elements, [A.cdrift && A.cdrift.toBuilt, A.drift && A.drift.toBuilt], view);
    const pic = Landing.picture(layer, likely, rl.label), m = Landing.augment(view, layer);
    const n = $('[data-rl-count]'); if (n) n.textContent = pic.line;
    lyCache = { layer, view: m, pic };
    return m;
  }
  if (!lyOn() || A.cmLevel === 'ui' || A.cmLevel === 'data') return view;
  const layer = Landing.layerFor(lyIndex(), A.layer.draft, A.cmLevel, view, { scope: A.cmScope });
  const m = Landing.augment(view, layer);
  lyCache = { layer, view: m };
  return m;
}
function lyStyle(base) {
  return e => {
    const st = base(e);
    if (!lyCache) return st;
    const pic = lyCache.pic;
    if (pic && pic.chg) return chgStyle(st, e, pic);
    if (pic) {
      const on = A.cmSel === e.id;
      if (pic.fresh.has(e.id)) return { ...st, fill: 'var(--chgfill)', stroke: 'var(--chg)', sw: on ? 3 : 2.2, dash: '5 3', note: '', badge: null };
      if (pic.change.has(e.id)) return { ...st, fill: 'var(--chgfill)', stroke: 'var(--chg)', sw: on ? 3.2 : 2.6 };
      if (pic.likely.has(e.id)) return { ...st, fill: 'var(--chglikely)', stroke: 'var(--chg)', sw: 1.6, dash: '2 3' };
      return st;
    }
    const own = e.layerBox ? lyCache.layer.own.find(o => o.id === e.id) : null;
    if (!own && !lyCache.layer.boxes.has(e.id)) return st;
    const on = A.cmSel === e.id;
    // The short note is drawn inside the box by lyDecorate, so nothing here sits under the box where it could overlap a neighbour.
    if (own) return { ...st, stroke: 'var(--accent)', sw: on ? 3 : 2, dash: '5 3', note: '', badge: null };
    return { ...st, stroke: 'var(--accent)', sw: on ? 3.2 : 2.6 };
  };
}
// Add what drawModel does not know: the layer edges between path steps, and the short note inside each highlighted box (its full
// text is the tooltip and the panel). Edge numbers sit just outside the box the edge leaves, never on a box or a note.
function lyDecorate(svg, L) {
  if (!lyCache) return svg;
  const lay = lyCache.layer;
  const rect = id => { const n = L.nodes.get(id); if (n) return n; const g = L.groups.find(x => x.el.id === id); return g || null; };
  const clip = (t, n) => (t.length > n ? t.slice(0, Math.max(1, n - 1)) + '…' : t);
  const sources = [...lay.boxes].map(([id, notes]) => ({ id, notes, isNew: false })).concat(lay.own.map(o => ({ id: o.id, notes: o.notes, isNew: !!o.notOnMap })));
  for (const { id, notes, isNew } of sources) {
    const g = L.groups.find(x => x.el.id === id), n = g ? null : L.nodes.get(id), r = g || n; if (!r) continue;
    const tg = lyCache.pic && lyCache.pic.tags && lyCache.pic.tags.get(id);
    const short = clip(tg && tg.length ? tg.map(k => k.replace(/^[a-z]+:/, '')).join(' ') : Landing.shortNote(notes, { isNew }), Math.max(6, Math.floor((r.w - 14) / 5.6)));
    const full = (isNew ? 'not on the map\n' : '') + Landing.fullNote(notes);
    const open = g ? `<g data-cmg="${esc(id)}">` : `<g class="node" data-cm="${esc(id)}">`, i = svg.indexOf(open); if (i < 0) continue;
    const j = svg.indexOf('</g>', i);
    const text = g
      ? `<text x="${r.x + r.w - 10}" y="${r.y + r.h - 8}" text-anchor="end" font-size="10" font-weight="700" fill="var(--accent)" data-ly-note="${esc(id)}"><title>${esc(full)}</title>${esc(short)}</text>`
      : `<text x="${r.x + r.w / 2}" y="${r.y + r.h - 7}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--accent)" data-ly-note="${esc(id)}"${tg && tg.length ? ` data-chg-tag="${esc(tg.join(' '))}"` : ''}>${esc(short)}</text>`;
    let body = svg.slice(i, j);
    if (g) body = body.replace('stroke="var(--ink3)" stroke-width="1.2"', () => `stroke="${lyCache.pic ? 'var(--chg)' : 'var(--accent)'}" stroke-width="2.6"`);
    else body = body.replace('</title>', () => `\n${esc(full)}</title>`);
    svg = svg.slice(0, i) + body + text + svg.slice(j);
  }
  // A likely group (a container drawn around its components) gets a thin dashed outline in the same colour.
  if (lyCache.pic) for (const id of lyCache.pic.likely) {
    const i = svg.indexOf(`<g data-cmg="${esc(id)}">`); if (i < 0) continue;
    const j = svg.indexOf('</g>', i);
    svg = svg.slice(0, i) + svg.slice(i, j).replace('stroke="var(--ink3)" stroke-width="1.2"', () => 'stroke="var(--chg)" stroke-width="1.6" stroke-dasharray="2 3"') + svg.slice(j);
  }
  if (lyCache.pic && lyCache.pic.chg) svg = chgDecorate(svg, L);
  const clipTo = (r, tx, ty) => {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = tx - cx, dy = ty - cy;
    if (!dx && !dy) return [cx, cy];
    const k = Math.min(dx ? (r.w / 2 + 4) / Math.abs(dx) : Infinity, dy ? (r.h / 2 + 4) / Math.abs(dy) : Infinity);
    return [cx + dx * k, cy + dy * k];
  };
  let h = `<defs><marker id="ly-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${Landing.EDGE_STYLE.color}"/></marker></defs>`;
  for (const ed of lay.edges) {
    const a = rect(ed.from), b = rect(ed.to); if (!a || !b) continue;
    const ac = [a.x + a.w / 2, a.y + a.h / 2], bc = [b.x + b.w / 2, b.y + b.h / 2];
    const p1 = clipTo(a, bc[0], bc[1]), p2 = clipTo(b, ac[0], ac[1]);
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1, d = len > 48 ? 15 : len / 2;
    const mx = p1[0] + (p2[0] - p1[0]) / len * d, my = p1[1] + (p2[1] - p1[1]) / len * d;
    h += `<g data-ly-edge="${ed.n}"><title>${esc(ed.label)}</title><line x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" stroke="${Landing.EDGE_STYLE.color}" stroke-width="${Landing.EDGE_STYLE.width}" stroke-dasharray="${Landing.EDGE_STYLE.dash}" marker-end="url(#ly-arrow)"/>`
      + `<circle cx="${mx}" cy="${my}" r="9" fill="var(--accent)"/><text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--onaccent)">${ed.n}</text></g>`;
  }
  const at = svg.indexOf('<g class="node"');
  return at < 0 ? svg.replace(/<\/svg>$/, () => h + '</svg>') : svg.slice(0, at) + h + svg.slice(at);
}


// ---------------------------------------------------------------- the guided card
// Augmented, not automated: the person draws the landing, one plain question at a time. Every suggestion is a chip they press; nothing
// here drafts anything. It edits the same record as the typed editor (Landing.setEntry/addStep/setNodeChange...), so the file is the same.
const LY_STEPS = [
  { n: 1, title: 'Where does it start?', help: 'The screen the user is on, or the endpoint a caller hits.' },
  { n: 2, title: 'What does it go through?', help: 'Each box the request passes, in order: screen → API → handler → store.' },
  { n: 3, title: 'What will you change?', help: 'Tick every box you will change, and say what changes in it.' },
];
// The design elements this layer is about (the item's, and those of each requirement it covers), as objects with a name and technology.
function lyAboutElements(rec) {
  const wi = Landing.isItemLayer(rec) ? lyWorkItem(rec.item) : null;
  const reqs = wi ? Landing.itemReqs(wi) : rec.requirement ? [String(rec.requirement)] : [];
  const names = [...(wi && wi.elements || [])];
  for (const r of reqs) { const q = (A.requirements || []).find(x => String(x.id) === r); if (q) names.push(...(q.elements || [])); }
  return [...new Set(names)].map(n => A.model && Core.resolveElement(A.model, n)).filter(Boolean);
}
const lyChip = (a, c, extra = '') => `<button class="btn ly-chip" data-a="${a}" data-node="${esc(c.node)}" ${extra} title="${esc(c.why || c.node)}">${esc(c.label)} <span class="desc">${esc(c.kind)}</span></button>`;
const lyNone = '<span class="muted" data-ly-nosuggest>No suggestion here. Click a box on the code map, or search by name.</span>';
// The box selected on the map (or an endpoint row picked), as a chip, when it can be a node.
function lySelChip(idx, a, skip) {
  const tg = lyTarget(); if (!tg || !tg.node || tg.how === 'typed' || skip.includes(tg.node)) return '';
  return lyChip(a, { node: tg.node, label: Landing.nodeLabel(idx, tg.node), kind: 'selected on the map', why: 'the box you selected on the code map' });
}
const lyFindBox = (a) => `<div style="margin:6px 0"><input data-ly-find data-for="${a}" type="text" placeholder="Search a box by name" aria-label="Search a box by name" autocomplete="off" style="width:100%;box-sizing:border-box"><div data-ly-found style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px"></div></div>`;
function lyStepBody(n, rec, idx) {
  const lab = nd => esc(Landing.nodeLabel(idx, nd));
  if (n === 1) {
    const e = rec.entry;
    const cur = e ? `<div data-ly-g-entry class="evrow"><span class="tag">Starts at</span> <b>${lab(e.node)}</b> <span class="desc">${esc(e.kind)}</span> <button class="lnk" data-a="ly-g-del" data-kind="entry" aria-label="Remove the start">×</button></div>
      ${Landing.entryKindSure(idx, e.node) ? '' : `<label class="chk" data-ly-g-kindask>This is a guess, what kind of start is it? <select data-ly-g-kind aria-label="Kind of start">${Landing.ENTRY_KINDS.map(k => `<option ${k === e.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></label>`}` : '';
    const likely = [...Landing.likelyBoxes(idx, lyAboutElements(rec), [A.cdrift && A.cdrift.toBuilt, A.drift && A.drift.toBuilt], A.asbuiltFull || A.asbuilt)];
    const chips = Landing.startChips(idx, { likelyIds: likely, elements: lyAboutElements(rec) });
    const sel = lySelChip(idx, 'ly-g-start', chips.map(c => c.node));
    return `${cur}<div class="muted">Suggested starts</div><div data-ly-chips="start" style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0">${chips.map(c => lyChip('ly-g-start', c)).join('') + sel || lyNone}</div>${lyFindBox('ly-g-start')}`;
  }
  if (n === 2) {
    const path = rec.path || [];
    const list = path.map((s, i) => `<div class="evrow" data-ly-g-path="${i}"><span class="tag">${i + 1}</span> <b>${lab(s.node)}</b> <span class="desc">${esc(s.stage)}</span>
      <button class="lnk" data-a="ly-g-move" data-i="${i}" data-dir="-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="lnk" data-a="ly-g-move" data-i="${i}" data-dir="1" aria-label="Move down" ${i === path.length - 1 ? 'disabled' : ''}>↓</button><button class="lnk" data-a="ly-g-del" data-kind="path" data-i="${i}" aria-label="Remove from the path">×</button></div>`).join('');
    const from = path.length ? path[path.length - 1].node : rec.entry && rec.entry.node;
    if (!from) return '<p class="muted">Pick where it starts first (step 1).</p>';
    const exclude = path.map(s => s.node);
    const hops = Landing.nextHops(idx, A.asbuiltFull || A.asbuilt, from, { exclude });
    const sel = lySelChip(idx, 'ly-g-add', [...exclude, ...hops.map(h => h.node)]);
    return `${list || '<div class="muted">Nothing on the path yet.</div>'}<div class="muted" style="margin-top:6px">Next, after ${lab(from)}</div><div data-ly-chips="next" style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0">${hops.map(c => lyChip('ly-g-add', c)).join('') + sel || lyNone}</div>${lyFindBox('ly-g-add')}`;
  }
  const rows = Landing.changeRows(idx, rec);
  if (!rows.length) return '<p class="muted">Pick where it starts first. Its boxes then appear here to tick.</p>';
  return rows.map((r, i) => {
    const on = r.change >= 0 || A.layer.chk.has(r.node);
    return `<div class="evrow" data-ly-g-row="${i}" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><label class="chk"><input type="checkbox" data-ly-g-chk data-node="${esc(r.node)}" ${on ? 'checked' : ''} aria-label="I change this: ${esc(r.label)}"> I change this</label> <b>${esc(r.label)}</b>${r.isNew ? ' <span class="tag warning" data-ly-g-new>NEW</span>' : ''}
      ${on ? `<input data-ly-g-what data-node="${esc(r.node)}" type="text" placeholder="what changes" aria-label="what changes in ${esc(r.label)}" value="${esc(r.what)}" style="flex:1;min-width:140px;box-sizing:border-box">` : ''}
      ${r.isNew ? '<div class="desc" style="flex-basis:100%">new box: the design review will be required</div>' : ''}</div>`;
  }).join('');
}
function lyStepSummary(n, rec, idx) {
  const lab = nd => Landing.nodeLabel(idx, nd);
  if (n === 1) return rec.entry ? `Starts at ${lab(rec.entry.node)}` : 'not chosen yet';
  if (n === 2) return (rec.path || []).length ? (rec.path || []).map(s => lab(s.node)).join(' → ') : 'nothing yet';
  const c = (rec.changes || []).length; return c ? `${c} change${c === 1 ? '' : 's'}` : 'nothing marked yet';
}
const lyAutoStep = rec => (!rec.entry ? 1 : !(rec.path || []).length ? 2 : 3);
function lyPreviewHtml(rec, idx) {
  return Landing.preview(idx, rec).map(p => {
    const ids = [...new Set(p.nodes.map(nd => Landing.boxChain(idx, nd).join('|')).filter(Boolean))];
    return `<div class="desc" data-ly-sent="${esc(p.key)}" data-ids="${esc(ids.join(' '))}" style="cursor:default">${esc(p.text)}</div>`;
  }).join('');
}
const lyPreview = (rec, idx) => `<div data-ly-preview style="margin:8px 0"><h4>In plain words</h4><div data-ly-preview-body>${lyPreviewHtml(rec, idx)}</div></div>`;
function lyGuided(rec, idx) {
  const L = A.layer, cur = L.gstep || lyAutoStep(rec);
  const steps = LY_STEPS.map(st => {
    const open = st.n === cur;
    return `<section data-ly-step="${st.n}" data-open="${open}" style="margin:6px 0;padding:6px 8px;border:1px solid var(--line, #8884);border-radius:6px">
      <button class="lnk" data-a="ly-g-open" data-step="${st.n}" aria-expanded="${open}"><b>${st.n}. ${st.title}</b></button>${open ? `<div class="desc">${st.help}</div>${lyStepBody(st.n, rec, idx)}${st.n < 3 ? `<div style="margin-top:6px"><button class="btn" data-a="ly-g-open" data-step="${st.n + 1}">Next: ${LY_STEPS[st.n].title}</button></div>` : ''}` : ` <span class="desc" data-ly-g-sum>${esc(lyStepSummary(st.n, rec, idx))}</span>`}</section>`;
  }).join('');
  return `<div data-ly-guided>${steps}<div style="margin:6px 0"><button class="lnk" data-a="ly-g-adv">Advanced: type a node yourself</button></div></div>`;
}
// Hovering a plain sentence lights the boxes it speaks of on the code map: the same dim-the-rest highlight the wizard uses (CSS .hl .node.hot).
function lyHover(ids) {
  const c = document.querySelector('#cmcanvas'); if (!c) return;
  c.querySelectorAll('.node.hot').forEach(n => n.classList.remove('hot'));
  c.classList.toggle('hl', ids.length > 0);
  // each entry is one node's boxes, most specific first: the first one drawn at this level is lit
  for (const chain of ids) { const hit = chain.split('|').map(id => [...c.querySelectorAll('.node[data-cm]')].find(n => n.getAttribute('data-cm') === id)).find(Boolean); if (hit) hit.classList.add('hot'); }
}
document.addEventListener('mouseover', e => { const t = e.target.closest && e.target.closest('[data-ly-sent]'); if (t) lyHover((t.dataset.ids || '').split(' ').filter(Boolean)); });
document.addEventListener('mouseout', e => { const t = e.target.closest && e.target.closest('[data-ly-sent]'); if (t && !(e.relatedTarget && t.contains(e.relatedTarget))) lyHover([]); });
// Typing in a "what changes" line edits the record at once but does not redraw (a redraw would drop the cursor).
function lyQuiet(rec) {
  const L = A.layer; L.draft = rec; L.dirty = true;
  document.querySelectorAll('[data-a="ly-save"], [data-a="ly-discard"]').forEach(b => { b.disabled = false; });
  const pv = document.querySelector('[data-ly-preview-body]'), idx = lyIndex(); if (pv && idx) pv.innerHTML = lyPreviewHtml(rec, idx);
  const h = document.querySelector('[data-ly-panel] h3'); if (h && !h.querySelector('[data-ly-unsaved]')) h.insertAdjacentHTML('beforeend', ' <span class="tag warning" data-ly-unsaved>unsaved</span>');
}

// ---------------------------------------------------------------- the side panel
// A new selection starts a new target: the typed node and the stage chosen for the previous target are dropped.
function lySyncSel() {
  const L = A.layer;
  if (L.selSeen !== A.cmSel) { L.selSeen = A.cmSel; L.typed = ''; L.stage = ''; L.pick = null; L.pickFor = null; }
}
// What the buttons act on: the typed node, a picked row, or the selected box. node is null when the selected box has no node
// of its own (its name is shared), which disables the buttons.
function lyTarget() {
  lySyncSel();
  const L = A.layer, idx = lyIndex();
  if (L.typed.trim()) return { node: L.typed.trim(), how: 'typed' };
  if (L.pick && L.pickFor === A.cmSel) return { node: L.pick, how: 'row' };
  if (!A.cmSel) return null;
  const own = lyCache && lyCache.layer.own.find(o => o.id === A.cmSel);
  if (own) return { node: own.node, how: 'box' };
  const node = Landing.nodeOfBox(idx, A.cmSel);
  if (node) return { node, how: 'box' };
  const e = idx.els.get(A.cmSel), isType = !e && [...idx.typesOf.values()].some(ts => ts.some(t => t.id === A.cmSel));
  return { node: null, how: (e && (e.kind === 'container' || e.kind === 'component')) || isType ? 'shared' : 'nonode' };
}
const lyWhyNot = tg => tg.how === 'shared' ? 'name is shared: select its component' : "this box can't be a node: select a container, component or type";
function lyResText(r) {
  if (r.status === 'new') return 'not on the map';
  if (r.status === 'ambiguous') return `ambiguous: ${r.candidates.length} matches, so it is not drawn. Pick a more specific node.`;
  return `on the map (${r.kind})`;
}
const lyMark = (role, i) => {
  const it = lyCache && lyCache.layer.items.find(x => x.role === role && (role === 'entry' || x.i === i));
  return it && it.mark ? ` <span class="tag warning" data-ly-mark>${esc(it.mark)}</span>` : '';
};
function lyRows(idx) {
  const sel = A.cmSel && (A.asbuiltFull || A.asbuilt).elements.get(A.cmSel);
  if (!sel || (sel.kind !== 'container' && sel.kind !== 'component')) return '';
  const eps = Landing.endpointsOf(idx, sel.kind === 'component' ? { component: sel.id } : { container: sel.id });
  if (!eps.length) return '';
  const row = (node, label, ev) => `<div class="evrow"><button class="lnk" data-a="ly-pick" data-node="${esc(node)}" ${A.layer.pick === node && A.layer.pickFor === A.cmSel ? 'aria-pressed="true"' : ''}>${esc(label)}</button>${ev ? ` <span class="lnk" data-code="${esc(ev.file)}" data-line="${ev.line}">${esc(ev.file)}:${ev.line}</span>` : ''}</div>`;
  return `<h4>Endpoints and handlers (${eps.length})</h4>` + eps.map(ep => row(ep.node, Landing.endpointLabel(ep) + (ep.not_implemented ? ' (not implemented)' : ''), ep.evidence) + (ep.handler ? row(Landing.handlerNode(ep), `↳ handler${ep.handler.kind === 'inline' ? ' (inline)' : ''}`, ep.handler.file ? { file: ep.handler.file, line: ep.handler.line } : null) : '')).join('');
}
function lyLines(rec, ro) {
  const x = (kind, i) => ro ? '' : ` <button class="lnk" data-a="ly-del" data-kind="${kind}" data-i="${i}" aria-label="Remove this line">Remove</button>`;
  const e = rec.entry ? `<div class="evrow" data-ly-line="entry"><span class="tag">Entry</span> <b>${esc(rec.entry.node)}</b> <span class="desc">${esc(rec.entry.kind)}</span>${lyMark('entry', 0)}${x('entry', 0)}</div>` : '';
  const p = (rec.path || []).map((s, i) => `<div class="evrow" data-ly-line="path"><span class="tag">${i + 1}</span> <span class="desc">${esc(s.stage)}</span> <b>${esc(s.node)}</b>${lyMark('path', i)}${x('path', i)}</div>`).join('');
  // On an item layer each change says which requirement it is for (read-only here: the wizard fixes it when the change is added).
  const rs = Landing.isItemLayer(rec) ? Landing.itemReqs(lyWorkItem(rec.item)) : [];
  const forOf = (s, i) => !Landing.isItemLayer(rec) || (!rs.length && !s.requirement) ? '' : ` <span class="tag" data-ly-for="${i}">for ${esc(s.requirement || 'none')}</span>`;
  const c = (rec.changes || []).map((s, i) => `<div class="evrow" data-ly-line="change"><span class="tag warning">Change</span> <b>${esc(s.node)}</b>: ${esc(s.what)}${forOf(s, i)}${lyMark('change', i)}${x('change', i)}</div>`).join('');
  return e + (p ? `<h4>Path, in order</h4>${p}` : '') + (c ? `<h4>Changes</h4>${c}` : '') || '<p class="muted">Nothing drawn yet.</p>';
}
// Long node names wrap inside the panel; the panel never scrolls sideways.
const LY_PANEL = 'class="cm-layer" data-ly-panel style="overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%"';
function lyPanel() {
  const L = A.layer, idx = lyIndex();
  const badList = A.landingErrors.length ? `<h4>Landings that cannot be read (${A.landingErrors.length})</h4>${A.landingErrors.map(b => `<div class="evrow" data-ly-bad="${esc(b.path)}"><b>${esc(b.path)}</b><div class="desc">${esc(b.errors.join(' '))}</div></div>`).join('')}<div class="muted">A file that cannot be read is skipped. It is not a gate finding.</div>` : '';
  if (!L.req) return badList ? `<div ${LY_PANEL}><h3>Layer</h3>${badList}</div>` : '';
  if (L.bad) return `<div ${LY_PANEL}><h3>Layer ${esc(L.req)}</h3><p style="color:var(--warn)">${esc(L.bad.path)} cannot be read, so it is not drawn and cannot be edited here: ${esc(L.bad.errors.join(' '))}</p>${badList}</div>`;
  const rec = L.draft; if (!rec || !idx) return '';
  const here = lyEditing(), ro = !Landing.editable(rec);
  const wi = Landing.isItemLayer(rec) ? lyWorkItem(rec.item) : null, wreqs = Landing.isItemLayer(rec) ? Landing.itemReqs(wi) : [];
  // Coverage both ways (Landing.itemProblems): an item's layer counts for its handover and its landing review only when it holds.
  const cover = Landing.isItemLayer(rec) ? Landing.itemProblems(rec, wi || { id: rec.item }) : [];
  const itemHead = Landing.isItemLayer(rec) ? `<div class="desc" data-ly-item>Work item${wi && wi.title ? `: ${esc(wi.title)}` : wi ? '' : ' (not in work/)'} · ${wreqs.length ? `requirements ${esc(wreqs.join(', '))}` : 'no requirement'}</div>`
    + (cover.length ? `<div data-ly-cover style="color:var(--warn)">${cover.map(p => `<div class="desc">${esc(p)}</div>`).join('')}</div>` : (rec.changes || []).length ? '<div class="desc" data-ly-cover="ok">Every change says what it is for, and every requirement has a change.</div>' : '') : '';
  const head = `<h3>Layer ${esc(L.req)}${L.dirty ? ' <span class="tag warning" data-ly-unsaved>unsaved</span>' : ''}</h3><div class="muted" data-ly-status>${esc(Landing.statusText(rec, A.ledger))}${lyFind(L.req) ? '' : ' · not saved yet'}</div>${itemHead}`;
  const saved = !!lyFind(L.req);
  const ask = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0">${saved ? '<button class="btn" data-a="ly-ask-review">Ask the agent to review</button>' : '<button class="btn" data-a="ly-ask-propose">Ask the agent to propose</button>'}</div>`;
  const rv = Landing.reviewFor(A.landingReviews, L.req, rec);
  const review = rv ? `<h4>Agent review</h4><div class="muted">Kept for this session only; it is not saved to disk.</div>${rv.map(f => `<div class="evrow" data-ly-review>${f.node ? `<b>${esc(f.node)}</b>: ` : ''}${esc(f.text)}</div>`).join('')}` : '';
  const fx = Landing.effects(idx, A.asbuiltFull || A.asbuilt, rec);
  const names = l => l.map(x => x.name).join(', ');
  const effects = `<div data-ly-effects><h4>Effects</h4>${[['callers', fx.callers], ['readers', fx.readers], ['consumers', fx.consumers]].map(([k, l]) => `<div class="desc" data-ly-fx="${k}">${l.length} ${k}${l.length ? `: ${esc(names(l))}` : ''}</div>`).join('')}${fx.unknown.map(u => `<div class="desc" data-ly-fx="unknown" style="color:var(--warn)">unknown: ${esc(u.node)}, ${esc(u.why)}</div>`).join('')}</div>`;
  const can_ = Landing.approvable(rec, { model: A.model, proposals: A.proposals }), isCor = Landing.corrected(rec);
  const why = !saved ? 'Save the note first.' : L.dirty ? 'Save your edits first.' : cover.length ? 'Cover every requirement first (see above).' : !can_.ok ? can_.why : '';
  const done = Landing.isApproved(rec, A.ledger);
  const banner = here && Landing.isItemLayer(rec) && wi ? `<div data-wz-banner>${esc(Landing.bannerText(rec.item, Landing.coverage(rec, wi)))}</div>` : '';
  const approve = `<div style="margin:10px 0"><button class="btn primary" data-a="ly-approve" ${why || done ? 'disabled' : ''} ${why ? `title="${esc(why)}"` : ''}>Approve</button>${why ? ` <span class="muted" data-ly-why>${esc(why)}</span>` : ''}</div>`;
  if (!here) return `<div ${LY_PANEL}>${head}<p class="muted">Read only here. ${wi ? 'Change it in the wizard.' : 'It was drawn before work items had layers.'}</p>${lyLines(rec, true)}${effects}${badList}</div>`;
  if (ro) return `<div ${LY_PANEL}>${head}<p>This landing was written by an agent. It is shown read-only. Correct makes an editable copy of it.</p><div style="margin:6px 0"><button class="btn" data-a="ly-correct">Correct</button></div>${ask}${lyLines(rec, true)}${review}${effects}${saved ? approve : ''}${badList}</div>`;
  const tg = lyTarget(), r = tg && tg.node ? Landing.resolve(idx, tg.node) : null;
  const stage = L.stage || (tg && tg.node ? Landing.defaultStage(idx, tg.node, rec) : 'ui');
  const target = tg && tg.node ? `<div data-ly-target><span class="muted">Target</span> <b>${esc(tg.node)}</b> <span class="desc">${esc(lyResText(r))}</span></div>`
    : tg ? `<div data-ly-target style="color:var(--warn)">${lyWhyNot(tg)}</div>`
    : '<div class="muted" data-ly-target>Select a box or a row below, or type a node.</div>';
  const can = r && r.status !== 'ambiguous' ? '' : 'disabled';
  const draw = `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0">
      <button class="btn" data-a="ly-entry" ${can}>Entry</button>
      <button class="btn" data-a="ly-step" ${can}>Add to path</button>
      <label class="chk">as <select data-ly-stage aria-label="Stage">${Landing.STAGES.map(s => `<option ${s === stage ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
    <div style="display:flex;gap:6px;align-items:center;margin:6px 0"><input data-ly-what type="text" placeholder="What changes here" aria-label="What changes here" value="${esc(L.what)}" style="flex:1;min-width:0;box-sizing:border-box"><button class="btn" data-a="ly-change" ${can}>Change here</button></div>
    <div style="margin:6px 0"><input data-ly-node type="text" placeholder="Or type a node, for example Shop.Api/DiscountFilter" aria-label="Node" value="${esc(L.typed)}" style="width:100%;box-sizing:border-box"></div>`;
  const save = `<div style="display:flex;gap:6px;margin:10px 0"><button class="btn primary" data-a="ly-save" ${L.dirty ? '' : 'disabled'}>Save</button><button class="btn" data-a="ly-discard" ${L.dirty ? '' : 'disabled'}>Discard</button></div>`;
  const pr = isCor && rec.correction && rec.correction.principle || {};
  const corr = isCor ? `<div data-ly-correction><h4>Correction</h4><div class="muted">You changed what the agent proposed. Say what the next proposal should learn: a principle in the model, or a rule proposal.</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0"><select data-ly-cprop aria-label="Principle">${Landing.PRINCIPLE_PROPS.map(x => `<option ${x === pr.prop ? 'selected' : ''}>${x}</option>`).join('')}</select><input data-ly-celem type="text" placeholder="Design element" aria-label="Design element" value="${esc(pr.element || '')}" style="flex:1;min-width:0;box-sizing:border-box"><button class="btn" data-a="ly-cprinciple">Use this principle</button></div>
      <div class="muted">Edit the model first: the principle counts once the element has it.</div>
      <div style="margin:6px 0"><button class="btn" data-a="ly-draftrule">Draft rule proposal</button>${rec.correction && rec.correction.proposal ? ` <span class="desc">${esc(rec.correction.proposal)}</span>` : ''}</div></div>` : '';
  if (!L.adv) return `<div ${LY_PANEL}>${head}${banner}${lyGuided(rec, idx)}${lyPreview(rec, idx)}${save}${ask}${review}${corr}${effects}${approve}${badList}<hr></div>`;
  return `<div ${LY_PANEL}>${head}${banner}<div style="margin:6px 0"><button class="btn" data-a="ly-g-adv" data-back="1">Back to the guided steps</button></div>${target}${draw}${save}${ask}${lyLines(rec, false)}${lyPreview(rec, idx)}${review}${corr}${effects}${approve}${lyRows(idx)}${badList}<hr></div>`;
}
// The requirement a new change is for: the wizard's focus, else the first with no change yet, else the first. None for an item with no requirement.
function lyForReq(rec, reqs) {
  if (!reqs.length) return null;
  const f = A.wizard && A.wizard.focus;
  if (f && reqs.includes(f)) return f;
  return reqs.find(r => !(rec.changes || []).some(c => c.requirement === r)) || reqs[0];
}
// Called after the side panel is drawn: puts the layer panel above it.
function lyDecorateSide() {
  const side = $('#cmside'); if (!side || A.cmLevel === 'ui' || A.cmLevel === 'data' || rlActive()) return;
  const h = typeof chgActive === 'function' && chgActive() ? chgPanel() : lyPanel(); if (!h) return;
  side.insertAdjacentHTML('afterbegin', h);
  // With a layer on, the evidence rows below wrap too: the panel never scrolls sideways.
  if (side.querySelectorAll) side.querySelectorAll('.evrow, .evfile').forEach(x => { x.style.overflowWrap = 'anywhere'; x.style.minWidth = '0'; });
}

// ---------------------------------------------------------------- editing
function lyEdit(fn) {
  const L = A.layer; if (!L.draft || !Landing.editable(L.draft)) return;
  const next = fn(L.draft, lyIndex()); if (next === L.draft) return;
  L.draft = next; L.dirty = true; L.typed = ''; L.what = ''; L.stage = ''; L.pick = null; if (A.wizard) A.wizard.focus = null;
  renderCodemap();
}
const lyMsg = e => String((e && e.message) || e);
async function lySave() {
  const L = A.layer; if (!L.draft || !L.dirty || L.saving) return;
  const req = L.req, snap = L.draft, loadedText = L.loadedText, loadedFile = L.file;
  const file = Landing.saveFile(req, loadedFile);
  if (!file) return toast('The requirement id is not safe to use as a file name.', 'error');
  L.saving = true;
  try {
    // The file is reread first; if it cannot be read, nothing is written (we could not tell whether it changed).
    let cur = null;
    try { cur = (await host.exists(file)) ? await host.read(file) : null; }
    catch (e) { return toast(`Could not read ${file} to check it did not change (${lyMsg(e)}). Nothing was saved.`, 'error'); }
    const r = Landing.prepareSave({ draft: snap, loadedText, currentText: cur, yaml: jsyaml, file: loadedFile });
    if (!r.ok) return toast(r.error, 'error');
    try { await host.write(r.path, r.text); }
    catch (e) { return toast(`Could not write ${r.path} (${lyMsg(e)}). The layer is still unsaved.`, 'error'); }
    // Only what was written counts as saved: an edit made while the write ran keeps the layer dirty.
    const here = A.layer.req === req, same = here && A.layer.draft === snap;
    if (here) { A.layer.loadedText = r.text; A.layer.file = r.path; }
    if (same) { A.layer.dirty = false; A.layer.draft = JSON.parse(JSON.stringify(r.record)); }
    await loadLandings(); renderCodemap();
    toast(`Saved ${r.path}.${same || !here ? '' : ' Edits made while saving are not saved yet.'}`);
  } finally { L.saving = false; }
}
// Approve: a person only. The file is written first, then the ledger row; the note is approved only once both exist.
async function lyApprove() {
  const L = A.layer; if (!L.draft || L.dirty || L.saving || !L.file) return;
  const req = L.req, rec = L.draft;
  let cur = null;
  try { cur = (await host.exists(L.file)) ? await host.read(L.file) : null; }
  catch (e) { return toast(`Could not read ${L.file} to check it did not change (${lyMsg(e)}). Nothing was approved.`, 'error'); }
  const fx = Landing.effects(lyIndex(), A.asbuiltFull || A.asbuilt, rec);
  // map_commit is null: the extracted facts record no commit.
  const r = Landing.prepareApprove({ rec, loadedText: L.loadedText, currentText: cur, yaml: jsyaml, file: L.file, by: A.user, at: new Date().toISOString(), mapCommit: null, effects: fx, model: A.model, proposals: A.proposals });
  if (!r.ok) return toast(r.error, 'error');
  if (!confirm(`Approve the landing for ${req}? You, ${A.user}, say this is where it lands${r.ledgerRow.corrected ? ', as you corrected it' : ''}. Editing the note afterwards undoes the approval.`)) return;
  L.saving = true;
  try {
    try { await host.write(r.path, r.text); } catch (e) { return toast(`Could not write ${r.path} (${lyMsg(e)}). Nothing was approved.`, 'error'); }
    await recordEvent('landing_approved', r.ledgerRow);
    await loadLandings(); lyOpen(req); renderCodemap();
    toast(`Approved ${r.path}.`);
  } finally { L.saving = false; }
  await lyOfferElements(req, r.record);
}
// After Approve: the design elements the note touches that the requirement does not list yet, offered as the same update map_requirement makes.
async function lyOfferElements(req, rec) {
  const q = (A.requirements || []).find(x => String(x.id) === String(req)), idx = lyIndex();
  if (!q || !q._path || !idx || !A.drift || !A.drift.toDesign) return;
  const nodes = [...(rec.entry ? [rec.entry.node] : []), ...(rec.path || []).map(x => x.node), ...(rec.changes || []).map(x => x.node)];
  const have = new Set(q.elements || []), miss = new Set();
  for (const n of nodes) { const d = A.drift.toDesign.get(Landing.resolve(idx, n).container); if (d && !have.has(d.name)) miss.add(d.name); }
  if (!miss.size) return;
  if (!confirm(`${req} does not list ${[...miss].join(', ')} as ${miss.size === 1 ? 'an element' : 'elements'} it concerns. Add ${miss.size === 1 ? 'it' : 'them'} to the requirement? Cancel leaves the requirement as it is.`)) return;
  const text = await readText(q._path), next = text == null ? null : RequirementImport.setElements(text, [...have, ...miss]);
  if (next == null) return toast(`${q._path} lists elements in a shape designc cannot edit safely. Edit it by hand.`, 'warning');
  await host.write(q._path, next); A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll({ keepEditor: true });
}
function lyCorrect() { const L = A.layer; if (!L.draft) return; L.draft = Landing.correct(L.draft); L.dirty = true; renderCodemap(); }
function lySetCorrection(corr) { lyEdit(rec => ({ ...rec, status: 'proposed', approved: {}, correction: corr })); }
async function lyDraftRule() {
  const L = A.layer; if (!L.draft) return;
  const d = Landing.draftProposal(L.draft, { taken: (A.proposals || []).map(x => x.id) });
  if (!d) return toast('Only a corrected note has something to learn from.', 'warning');
  try { if (await host.exists(d.path)) return toast(`${d.path} already exists.`, 'error'); await host.write(d.path, d.text); }
  catch (e) { return toast(`Could not write ${d.path} (${lyMsg(e)}).`, 'error'); }
  A.tree = await host.tree(); await loadRegistry();
  lySetCorrection({ proposal: d.id });
  await lySave();
}
function lyDiscard() { const L = A.layer; if (L.req) lyOpen(L.req); renderCodemap(); }

document.addEventListener('click', e => {
  const r = e.target.closest && e.target.closest('[data-a^="rl-"]');
  if (r && !r.disabled && r.dataset.a === 'rl-off') return rlOff();
  if (r && !r.disabled && r.dataset.a === 'rl-place') return rlPlace();
  const t = e.target.closest && e.target.closest('[data-a^="ly-"]'); if (!t || t.disabled) return;
  const a = t.dataset.a, L = A.layer, idx = lyIndex();
  if (a === 'ly-pick') { lySyncSel(); L.pick = t.dataset.node; L.pickFor = A.cmSel; L.typed = ''; L.stage = ''; return renderCmSide(); }
  if (a === 'ly-save') return lySave();
  if (a === 'ly-discard') return lyDiscard();
  if (a === 'ly-approve') return lyApprove();
  if (a === 'ly-correct') return lyCorrect();
  if (a === 'ly-draftrule') return lyDraftRule();
  if (a === 'ly-ask-propose') return askLanding(L.req, 'propose');
  if (a === 'ly-ask-review') return askLanding(L.req, 'review');
  if (a === 'ly-wizard') return wizardOpen(t.dataset.id, 'lands');
  if (a === 'ly-hide') { lyOpen(null); A.cmSel = null; return renderCodemap(); }
  if (a === 'ly-cprinciple') { const pe = document.querySelector('[data-ly-cprop]'), el = document.querySelector('[data-ly-celem]'); if (!el || !String(el.value).trim()) return toast('Name the design element first.', 'warning'); return lySetCorrection({ principle: { prop: pe.value, element: el.value.trim() } }); }
  if (a.startsWith('ly-g-')) return lyGuidedClick(a, t, idx);
  const tg = lyTarget(); if (!(tg && tg.node) && !/ly-del/.test(a)) return;
  const stage = () => { const s = document.querySelector('[data-ly-stage]'); return s ? s.value : undefined; };
  if (a === 'ly-entry') return lyEdit(rec => Landing.setEntry(idx, rec, tg.node));
  if (a === 'ly-step') { const st = stage(); return lyEdit(rec => Landing.addStep(idx, rec, tg.node, st)); }
  if (a === 'ly-change') {
    const w = document.querySelector('[data-ly-what]'), what = w ? w.value : L.what; if (!String(what).trim()) { toast('Write what changes here first.', 'warning'); return; }
    return lyEdit(rec => Landing.addChange(rec, tg.node, what, lyForReq(rec, Landing.isItemLayer(rec) ? Landing.itemReqs(lyWorkItem(rec.item)) : [])));
  }
  if (a === 'ly-del') { const i = +t.dataset.i, k = t.dataset.kind; return lyEdit(rec => k === 'entry' ? Landing.clearEntry(rec) : k === 'path' ? Landing.removeStep(rec, i) : Landing.removeChange(rec, i)); }
});
function lyGuidedClick(a, t, idx) {
  const L = A.layer, node = t.dataset.node;
  if (a === 'ly-g-open') { L.gstep = +t.dataset.step; return renderCmSide(); }
  if (a === 'ly-g-adv') { L.adv = !L.adv; return renderCmSide(); }
  if (a === 'ly-g-start') { L.gstep = Landing.entryKindSure(idx, node) ? 2 : 1; // a guessed kind is asked about here, in step 1
    return lyEdit(rec => Landing.setEntry(idx, rec, node)); }
  if (a === 'ly-g-add') { L.gstep = 2; return lyEdit(rec => Landing.addStep(idx, rec, node)); }
  if (a === 'ly-g-del') { const i = +t.dataset.i; return lyEdit(rec => t.dataset.kind === 'entry' ? Landing.clearEntry(rec) : Landing.removeStep(rec, i)); }
  if (a === 'ly-g-move') { const i = +t.dataset.i, d = +t.dataset.dir; return lyEdit(rec => Landing.moveStep(rec, i, d)); }
}
document.addEventListener('change', e => {
  const t = e.target; if (!t || !t.matches) return;
  if (t.matches('[data-ly-stage]')) A.layer.stage = t.value;
  else if (t.matches('[data-ly-g-kind]')) { const idx = lyIndex(); lyEdit(rec => rec.entry ? Landing.setEntry(idx, rec, rec.entry.node, t.value) : rec); }
  else if (t.matches('[data-ly-g-chk]')) {
    const node = t.dataset.node, L = A.layer;
    if (t.checked) { L.chk.add(node); renderCmSide(); }
    else { L.chk.delete(node); if (L.draft && L.draft.changes.some(c => c.node === node)) lyEdit(rec => Landing.clearNodeChange(rec, node)); else renderCmSide(); }
  }
});
document.addEventListener('input', e => {
  const t = e.target; if (!t || !t.matches) return;
  if (t.matches('[data-ly-g-what]')) {
    const L = A.layer, rec = L.draft; if (!rec || !Landing.editable(rec)) return;
    const next = Landing.setNodeChange(rec, t.dataset.node, t.value, Landing.isItemLayer(rec) ? lyForReq(rec, Landing.itemReqs(lyWorkItem(rec.item))) : null);
    if (next !== rec) lyQuiet(next);
  }
  else if (t.matches('[data-ly-find]')) {
    const idx = lyIndex(), box = t.parentNode.querySelector('[data-ly-found]'), rec = A.layer.draft; if (!idx || !box || !rec) return;
    const skip = t.dataset.for === 'ly-g-add' ? (rec.path || []).map(s => s.node) : [];
    const hits = Landing.searchNodes(idx, t.value, { skip });
    box.innerHTML = hits.length ? hits.map(c => lyChip(t.dataset.for, c)).join('') : (t.value.trim() ? '<span class="muted">No box has that name. Use Advanced to type a node.</span>' : '');
  }
  else if (t.matches('[data-ly-node]')) { lySyncSel(); A.layer.typed = t.value; lyTypedRefresh(); }
  else if (t.matches('[data-ly-what]')) A.layer.what = t.value;
});
// Typing a node updates the target line and enables the buttons without redrawing the inputs (which would drop focus).
function lyTypedRefresh() {
  const idx = lyIndex(), tg = lyTarget(), rec = A.layer.draft; if (!idx || !rec) return;
  const r = tg && tg.node ? Landing.resolve(idx, tg.node) : null;
  const el = document.querySelector('[data-ly-target]');
  if (el) el.innerHTML = tg && tg.node ? `<span class="muted">Target</span> <b>${esc(tg.node)}</b> <span class="desc">${esc(lyResText(r))}</span>` : tg ? lyWhyNot(tg) : 'Select a box or a row below, or type a node.';
  const off = !(r && r.status !== 'ambiguous');
  document.querySelectorAll('[data-a="ly-entry"], [data-a="ly-step"], [data-a="ly-change"]').forEach(b => { b.disabled = off; });
  const st = document.querySelector('[data-ly-stage]'); if (st && r && !A.layer.stage) st.value = Landing.defaultStage(idx, tg.node, rec);
}

// ---------------------------------------------------------------- the requirement picture (read only)
// "Show on code map" on a requirement in the Design sidebar (or a work item's card) draws that requirement's (or item's) layer on the
// code map in the middle, in yellow: boxes that will change, fainter boxes that are likely (from d.code, while nothing is placed),
// dashed boxes that are new. Editing stays in the wizard's step 4 (Place changes). Nothing here writes a file or touches A.asbuilt,
// A.asbuiltFull or A.facts. Whether it is on, and what it shows, is remembered per registry in localStorage.
const rlKey = () => `designc.reqlayer:${A.root ? JSON.stringify(A.root) : ''}`;
function rlRemember() { try { localStorage.setItem(rlKey(), JSON.stringify({ on: A.reqLayer.on, req: A.reqLayer.req, item: A.reqLayer.item })); } catch { /* no storage: it is off at the next start */ } }
function rlRestore() {
  let s = null; try { s = JSON.parse(localStorage.getItem(rlKey()) || 'null'); } catch { s = null; }
  Object.assign(A.reqLayer, { on: !!(s && s.on), req: s && s.req ? String(s.req) : null, item: s && s.item ? String(s.item) : null, opened: false });
}
const rlActive = () => A.reqLayer.on && !!(A.reqLayer.req || A.reqLayer.item) && A.active === 'special:codemap' && !!A.asbuilt;
// What is drawn: {record, label, elements (design elements it touches)}, or null when there is no layer to draw.
function rlTarget() {
  const R = A.reqLayer, st = typeof workStates === 'function' ? workStates() : {};
  const byOpen = (a, b) => (st[a.id] === 'done') - (st[b.id] === 'done');
  const named = names => (names || []).map(n => A.model && Core.resolveElement(A.model, n)).filter(Boolean);
  if (R.item) {
    const it = lyWorkItem(R.item), hit = it ? Landing.forWholeItem(A.landings, it) : null;
    return { record: hit ? hit.record : { requirement: R.item, changes: [], path: [], entry: null }, label: R.item, elements: named(it && it.elements) };
  }
  const req = (A.requirements || []).find(r => String(r.id) === R.req);
  const mine = (A.work || []).filter(i => Work.isRepo(i) && Work.reqs(i).map(String).includes(R.req)).sort(byOpen);
  const hit = Landing.forRequirement(A.landings, R.req, mine);
  return { record: hit ? hit.record : { requirement: R.req, changes: [], path: [], entry: null }, label: R.req, elements: named(req && req.elements) };
}
function rlBar() {
  const R = A.reqLayer, id = R.item || R.req;
  return `<span class="chk" data-rl-bar><i class="lg chg"></i><b data-rl-count>${esc(id)}</b></span><span class="legend"><i class="lg chg"></i>will change <i class="lg chg likely"></i>likely, from d.code <i class="lg chg new"></i>new</span> <button class="btn" data-a="rl-place">${R.item ? 'Edit in the wizard' : 'Place changes'}</button> <button class="btn" data-a="rl-off">Hide</button>`;
}
// Show this requirement's (or item's) layer, or hide it again (pressing the same one twice). Turning it on opens the code map in the
// middle without leaving the Design sidebar; turning it off closes the tab it opened.
function rlShow(kind, id, force) {
  const R = A.reqLayer, same = R.on && R[kind] === String(id) && A.active === 'special:codemap' && !force;
  if (same) return rlOff();
  Object.assign(R, { on: true, req: kind === 'req' ? String(id) : null, item: kind === 'item' ? String(id) : null });
  rlRemember();
  if (A.active !== 'special:codemap') { R.opened = !A.tabs.includes('special:codemap'); openSpecial('special:codemap'); } else renderCodemap();
  if (A.activity === 'design') renderSidebar();
  if (!A.asbuilt) toast('Extract the code map first: the layer is drawn over it.', 'warning');
}
async function rlOff() {
  const R = A.reqLayer, close = R.opened && A.active === 'special:codemap';
  Object.assign(R, { on: false, opened: false }); rlRemember();
  if (close) await closeTab('special:codemap'); else if (A.active === 'special:codemap') renderCodemap();
  if (A.activity === 'design') renderSidebar();
}
// Place changes: the wizard's step 4 for the requirement's item, or New item when it has none. Both are the flow's own actions.
function rlPlace() {
  const R = A.reqLayer;
  if (R.item) return wizardOpen(R.item, 'lands');
  const open = (A.work || []).some(i => Work.isRepo(i) && Work.reqs(i).map(String).includes(R.req) && workStates()[i.id] !== 'done');
  return flowNext(open ? 'land' : 'item', R.req);
}
// Next was pressed on a requirement's row: the picture follows, so it is the one for the requirement being worked (it is only redrawn
// when the code map is showing).
function rlFollow(req) {
  const R = A.reqLayer; if (!R.on || !req || R.req === String(req)) return;
  Object.assign(R, { req: String(req), item: null }); rlRemember();
  if (A.active === 'special:codemap') renderCodemap();
}
