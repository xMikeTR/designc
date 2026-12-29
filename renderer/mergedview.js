/* designc desktop: the merged map (C3), the drawing and the editing. Classic script, shares the renderer's global scope with app.js,
   codemapview.js, landingview.js and changeview.js (loaded after them; nothing here runs at load except one document listener).
   The merged map is the code map with the design on it: a box in both is solid, a design-only box is dashed ("planned"), a built box
   the design does not know is grey dotted, and what an agent proposes as DSL is a yellow outline until it is approved (mergedmap.js
   decides which; this file draws). Editing is the canvas's operations (canvas/dsl-edit.js) through canvasHostFor, written to the
   model buffer exactly as the canvas does, so with a change open they land on the change branch's DSL. Buttons only, all HTML through esc(). */
const MM = { m: null, pend: null, sig: '' };

// The Canvas view opens this map when there is a code map to put the design on, and the classic canvas otherwise.
const mmAvailable = () => !!(A.asbuilt && A.asbuiltFull && A.model && A.model.elements.size && !modelSpans());
const mmActive = () => A.active === 'special:codemap' && mmAvailable() && (A.cmLevel === 'container' || A.cmLevel === 'component');

// The repo-relative files behind a built box: a component's files, a container's project folder.
function mmFiles(id) {
  const f = A.facts, e = A.asbuiltFull && A.asbuiltFull.elements.get(id); if (!f || !e) return [];
  const c = (f.components || []).find(x => x.id === id); if (c) return c.files || [];
  const x = (f.elements || []).find(y => y.name === e.name);
  return x ? (x.project ? [x.project] : (x.evidence || []).map(v => v.file)) : [];
}
// Agent DSL proposals waiting on a card: the canvas's Move into, a link suggestion, an agent's write to the model file.
function mmWaiting() {
  if (typeof AG === 'undefined') return [];
  return Object.values(AG.chats).flatMap(c => c.items.filter(it => it.status === 'waiting' && it.card && it.card.dsl && it.card.dsl.after != null));
}
function mmPending(view) {
  const out = { added: [], changedBoxes: new Set() };
  for (const it of mmWaiting()) {
    const p = MergedMap.pendingFrom({ beforeModel: A.model, afterText: it.card.dsl.after, parseOpts: { path: A.cfg.model, resolve: modelSrc().resolve }, view, m: MM.m, design: A.model });
    for (const a of p.added) if (!out.added.some(x => x.name === a.name && x.kind === a.kind)) out.added.push(a);
    for (const b of p.changedBoxes) out.changedBoxes.add(b);
  }
  return out;
}
// Called from drawCodemap with the (possibly change-layered) view: the same view with the planned and proposed boxes added.
function mmPrepare(view) {
  MM.m = null; MM.pend = null;
  if (!mmActive()) return view;
  const d = A.cmLevel === 'container' ? A.drift : A.cdrift; if (!d) return view;
  MM.m = MergedMap.merge({ design: A.model, view, drift: d, level: A.cmLevel, filesOf: mmFiles });
  MM.pend = mmPending(view);
  return MergedMap.augment(view, MM.m, MM.pend);
}
const mmDiffAdded = designId => {
  if (typeof changeNow !== 'function' || !changeNow() || CH.hide || typeof chgDiffEnsure !== 'function') return false;
  const dd = chgDiffEnsure(), diff = dd && dd.diff;
  return !!(diff && diff.elements.some(x => x.change === 'added' && x.afterId === designId));
};
function mmStyle(base) {
  return e => {
    const st = base(e);
    if (!MM.m) return st;
    const on = A.cmSel === e.id;
    if (e.mmBox === 'pending') return { ...st, fill: 'var(--chglikely)', stroke: 'var(--chg)', sw: on ? 3.4 : 3, dash: '5 3', note: 'proposed' };
    if (e.mmBox === 'planned') {
      const yellow = mmDiffAdded(MergedMap.designIdOf(e.id));
      return yellow ? { ...st, fill: 'var(--chgfill)', stroke: 'var(--chg)', sw: on ? 3.2 : 2.4, dash: '6 3', note: 'planned · design change' } : { ...st, stroke: on ? 'var(--accent)' : 'var(--ink)', sw: on ? 2.8 : 1.6, dash: '6 3', note: 'planned' };
    }
    if (MM.pend && MM.pend.changedBoxes.has(e.id)) return { ...st, stroke: 'var(--chg)', sw: 3, dash: '5 3' };
    if (MM.m.codeOnly.has(e.id) && !st.fill) return { ...st, stroke: on ? 'var(--accent)' : 'var(--ink3)', sw: on ? 2.8 : 1.5, dash: '2 3', note: 'code only' };
    return st;
  };
}
const mmEdge = base => r => (r.mmRel ? { color: 'var(--ink3)', width: 1.3, dash: '6 4', label: `${r.description} (planned)` } : base(r));

// ---------------------------------------------------------------- the bar and the side panel
function mmBar() {
  if (!mmActive() || A.cmLevel === 'data') return '';
  return `<span class="legend" data-mm-legend><i class="lg ok"></i>in both <i class="lg ghost"></i>code only <i class="lg chg"></i>proposed · dashed: planned (design only)</span>
    <button class="btn" data-mm="add" title="Add a box to the design here: it is written to the model's DSL">+ Box</button> <button class="btn" data-mm="suggest" title="Pair planned boxes with code-only boxes that look like the same thing, as cards you approve">Suggest links</button> <button class="btn" data-mm="dsl" title="Open the DSL text">DSL</button>`;
}
const mmSelDesign = () => {
  if (!MM.m || !A.cmSel) return null;
  const did = MergedMap.designIdOf(A.cmSel) || MM.m.matched.get(A.cmSel);
  return did ? A.model.elements.get(did) || null : null;
};
function mmDecorateSide() {
  const side = $('#cmside'); if (!side || !MM.m || A.cmLevel === 'ui' || A.cmLevel === 'data') return;
  const st = A.cmSel ? MergedMap.stateOf(A.cmSel, MM.m, MM.pend) : null, d = mmSelDesign();
  const name = d ? d.name : A.cmSel && A.asbuiltFull && A.asbuiltFull.elements.get(A.cmSel) ? A.asbuiltFull.elements.get(A.cmSel).name : MM.pend && MM.pend.added.find(p => p.id === A.cmSel) ? MM.pend.added.find(p => p.id === A.cmSel).name : '';
  const label = { matched: 'in the design and in code', planned: 'planned: in the design, not in code yet', 'code-only': 'in code, not in the design', pending: 'proposed by an agent, waiting for approval' };
  const btn = (act, text, title) => `<button class="btn" data-mm="${act}" title="${esc(title)}">${text}</button>`;
  const acts = !st ? '' : st === 'pending' ? '<div class="muted">Approve or decline it on the card in the agent panel.</div>'
    : `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0">${d ? btn('arrow', 'Arrow to…', 'Draw a relationship from this box to another') + btn('rename', 'Rename', 'Rename the design element') + btn('moveinto', 'Move into…', 'Move it into another parent, behind a diff card') + btn('delete', 'Delete', 'Delete the design element') : ''}${st !== 'matched' ? btn('link', 'Link to…', 'Say which box in the other state this is: writes d.code on the design element') : ''}</div>`;
  const n = { both: MM.m.matched.size, planned: MM.m.planned.length, code: MM.m.codeOnly.size };
  side.insertAdjacentHTML('afterbegin', `<div data-mm-panel><h3>Merged map</h3><div class="muted" data-mm-counts>${n.both} in both · ${n.planned} planned · ${n.code} code only${MM.pend && MM.pend.added.length ? ` · ${MM.pend.added.length} proposed` : ''}</div>${st ? `<div class="desc" data-mm-state="${esc(st)}"><b>${esc(name)}</b> ${esc(label[st])}</div>${acts}` : '<div class="muted">Select a box to rename it, draw an arrow, move it or link it. + Box adds one to the design.</div>'}<hr></div>`);
}

// ---------------------------------------------------------------- editing: the canvas's operations on the model text
const mmDsl = () => DesigncCanvas.dsl;
const mmRef = el => el.ident || { line: el.line, name: el.name };
// Write the new text where the canvas writes it (the model buffer), then redraw from the fresh parse. The save is the usual one.
function mmWrite(text, label) {
  const host = canvasHostFor(); host.setText(text, { label });
  A.modelText = text; recompile(); renderAll({ keepEditor: true }); renderCodemap();
}
const mmPick = ident => A.model && [...A.model.elements.values()].find(x => x.ident === ident);
function mmSelectDesign(el) { if (el) { A.cmSel = MM.m && MM.m.planned.some(p => p.designId === el.id) ? MergedMap.PREFIX + el.id : A.cmSel; } }
// The design container or system a new box goes into: the selected element's own parent, else the scope's container, else the first system.
function mmParent() {
  const d = mmSelDesign(), want = A.cmLevel === 'component' ? 'container' : 'softwareSystem';
  const up = e => { for (let c = e; c; c = c.parent ? A.model.elements.get(c.parent) : null) if (c.kind === want) return c; return null; };
  if (d && up(d)) return up(d);
  if (A.cmLevel === 'component' && A.cmScope && A.cdrift) { const x = A.cdrift.toDesign.get(A.cmScope); if (x) return x; }
  return [...A.model.elements.values()].find(e => e.kind === want) || null;
}
async function mmAdd() {
  const kind = A.cmLevel === 'component' ? 'component' : 'container', parent = mmParent();
  if (!parent) return toast(`Add a ${kind === 'component' ? 'container' : 'software system'} to the design first: a ${kind} goes inside one.`, 'warning');
  const name = await askText(`Name the new ${kind}. It is added inside ${parent.name} in ${A.cfg.model}.`, '');
  if (!name || !name.trim()) return;
  try {
    const text = A.modelText, D = mmDsl(), p = D.ensureIdent(text, mmRef(parent));
    const r = D.addElement(p.text, { kind, name: name.trim(), parent: p.ident });
    mmWrite(r.text, `Add ${name.trim()}`);
    const el = mmPick(r.ident); if (el) { mmSelectDesign(el); renderCodemap(); }
  } catch (e) { toast(`Can't add it here: ${e.message}`, 'warning'); }
}
async function mmArrow() {
  const d = mmSelDesign(); if (!d) return;
  const targets = [...A.model.elements.values()].filter(e => e.id !== d.id && e.kind !== 'person' && e.kind === d.kind);
  if (!targets.length) return toast(`There is no other ${d.kind} to draw an arrow to.`, 'warning');
  const i = await askChoice(`Arrow from ${d.name} to`, targets.map((t, k) => ({ value: k, label: t.name })));
  if (i == null) return;
  try { const r = mmDsl().addRelationship(A.modelText, { src: mmRef(d), dst: mmRef(targets[i]), description: 'Uses' }); mmWrite(r.text, `Connect ${d.name}`); }
  catch (e) { toast(`Can't draw it: ${e.message}`, 'warning'); }
}
// Rename goes through Refactor.renamePlan (the editor's F2 path): the declaration and every inventoried ref in decisions, requirements, work,
// proposals, scenarios and acceptance change together, an ambiguous name is refused, and the files touched are listed.
async function mmRenameFiles() {
  const files = { ...(A.modelFiles || {}), [A.cfg.model]: A.modelText };
  for (const dir of ['decisions', 'requirements', 'work', 'proposals', 'scenarios', 'acceptance'])
    for (const f of await host.list(dir, ['.yaml', '.yml'])) files[f.path] = textOf(f.path) ?? f.text;
  return files;
}
async function mmRename() {
  const d = mmSelDesign(); if (!d) return;
  const name = await askText(`Rename ${d.name}`, d.name); if (!name || !name.trim() || name.trim() === d.name) return;
  return renameWithRefs(d, name);
}
async function renameWithRefs(d, name) {
  try {
    const files = await mmRenameFiles(), def = A.model.symbols && A.model.symbols.defs.find(x => x.id === d.id);
    if (!def) throw new Error('this element has no declaration to rename');
    const at = { path: def.nameAt.file || A.cfg.model, line0: def.nameAt.line - 1, character: def.nameAt.c + 1 };
    const plan = Refactor.renamePlan({ files, cfgModel: A.cfg.model, at, newName: name.trim() });
    if (plan.error) throw new Error(plan.error);
    const after = Refactor.applyEdits(files, plan.edits);
    const others = plan.files.filter(f => f !== A.cfg.model);
    for (const f of others) {
      const b = A.buffers.get(f);
      if (b) { b.model.pushEditOperations([], [{ range: b.model.getFullModelRange(), text: after[f] }], () => null); await save(f); }
      else await host.write(f, after[f]);
    }
    if (others.length) await onDiskChanged(others);
    // the model is saved with the records so the registry is never half renamed on disk
    if (plan.files.includes(A.cfg.model)) { mmWrite(after[A.cfg.model], `Rename ${d.name}`); await save(A.cfg.model); }
    const el = [...A.model.elements.values()].find(x => d.ident ? x.ident === d.ident : x.name === name.trim()); mmSelectDesign(el); renderCodemap();
    toast(`Updated ${plan.edits.length} reference${plan.edits.length === 1 ? '' : 's'} in: ${plan.files.join(', ')}`, 'info');
  } catch (e) { toast(`Can't rename it: ${e.message}`, 'warning'); }
}
async function mmMoveInto() {
  const d = mmSelDesign(), D = mmDsl(); if (!d) return;
  let targets; try { targets = D.legalParents(A.modelText, mmRef(d)); } catch (e) { return toast(e.message, 'warning'); }
  if (!targets.length) return toast(`${d.name} has nowhere else to go.`, 'warning');
  const i = await askChoice(`Move ${d.name} into`, targets.map((t, k) => ({ value: k, label: t.name }))); if (i == null) return;
  const before = A.modelText; let r;
  try { r = D.moveInto(before, mmRef(d), targets[i].ident || { line: targets[i].line, name: targets[i].name }); } catch (e) { return toast(e.message, 'warning'); }
  const ok = await canvasHostFor().propose({ title: `Move ${d.name} into ${targets[i].name}`, detail: r.warnings.length ? `Check before approving: ${r.warnings.join('; ')}.` : `${d.name}, with everything inside it, goes into ${targets[i].name}. Relationships keep pointing at it.`, before, after: r.text });
  if (!ok) return renderCodemap();
  if (A.modelText !== before) return toast('The model changed while the card was open. Try the move again.', 'warning');
  mmWrite(r.text, `Move ${d.name}`);
}
async function mmDelete() {
  const d = mmSelDesign(); if (!d) return;
  const h = await canvasHostFor().removeElement({ ident: d.ident, line: d.line, name: d.name });
  if (h && h.handled) { if (await h.done) { A.cmSel = null; recompile(); renderAll({ keepEditor: true }); renderCodemap(); } return; }
  if (!confirm(`Delete ${d.name} and everything inside it?`)) return;
  try { const r = mmDsl().deleteElement(A.modelText, mmRef(d)); A.cmSel = null; mmWrite(r.text, `Delete ${d.name}`); } catch (e) { toast(`Can't delete it: ${e.message}`, 'warning'); }
}
// "Link to…": write d.code on the design element so the built box with those files is the same thing. From a planned box, pick a code-only box;
// from a code-only box, pick a planned one. The d.code is the folder the built box's files share.
async function mmLink() {
  if (!MM.m || !A.cmSel) return;
  const st = MergedMap.stateOf(A.cmSel, MM.m, MM.pend), view = (A.asbuiltFull || A.asbuilt).elements;
  let designEl, builtId;
  if (st === 'planned') {
    designEl = mmSelDesign();
    const opts = [...MM.m.codeOnly].map(id => ({ value: id, label: view.get(id).name }));
    if (!opts.length) return toast('Nothing in the code is unmatched at this level to link to.', 'info');
    builtId = await askChoice(`${designEl.name} is built as`, opts);
  } else if (st === 'code-only') {
    builtId = A.cmSel;
    const opts = MM.m.planned.map(p => ({ value: p.designId, label: p.name }));
    if (!opts.length) return toast('Nothing in the design is unmatched at this level to link to.', 'info');
    const did = await askChoice(`${view.get(builtId).name} is the design's`, opts); designEl = did && A.model.elements.get(did);
  }
  if (!designEl || !builtId) return;
  const pat = MergedMap.patternFor(mmFiles(builtId));
  if (!pat) return toast(`designc found no files behind ${view.get(builtId).name} to point d.code at. Set d.code by hand on ${designEl.name}.`, 'warning');
  const have = designEl.props['d.code'] != null ? String(designEl.props['d.code']) : '';
  if (have.split(',').map(s => s.trim()).includes(pat)) return toast(`${designEl.name} already has d.code ${pat}.`, 'info');
  try {
    const r = mmDsl().setProperty(A.modelText, { kind: 'element', ref: mmRef(designEl) }, 'd.code', have ? `${have}, ${pat}` : pat);
    mmWrite(r.text, `Link ${designEl.name}`);
    toast(`Linked: ${designEl.name} has d.code ${pat}.`, 'info');
  } catch (e) { toast(`Can't link it: ${e.message}`, 'warning'); }
}
// Link suggestions as pending cards (no model call): one card per pair, Approve writes the d.code. They draw as proposals until decided.
async function mmSuggest() {
  if (!MM.m) return;
  const view = (A.asbuiltFull || A.asbuilt), list = MergedMap.suggestLinks(MM.m, view);
  if (!list.length) return toast('No planned box looks like a code-only box here.', 'info');
  for (const s of list) {
    const d = A.model.elements.get(s.designId), pat = MergedMap.patternFor(mmFiles(s.builtId));
    if (!d || !pat || d.props['d.code'] != null) continue;
    let after; try { after = mmDsl().setProperty(A.modelText, { kind: 'element', ref: mmRef(d) }, 'd.code', pat).text; } catch { continue; }
    const before = A.modelText;
    proposeCard('canvas_edit', {
      title: `Link ${s.name} to ${s.builtName}`, detail: `They look like the same thing. Approving writes d.code ${pat} on ${s.name}, so the planned box and the built box become one.`,
      dsl: { before, after },
      preview: `<div class="diffhead">${esc(A.cfg.model)}</div>${diffHTML(...croppedDiff(before, after))}`,
      apply: async () => { if (A.modelText !== before) throw new Error('The model changed since this was proposed. Ask again.'); mmWrite(after, `Link ${s.name}`); return `Linked ${s.name} to ${s.builtName}`; },
    }).then(() => { MM.sig = ''; if (A.active === 'special:codemap') renderCodemap(); }).catch(e => toast(`Could not link ${s.name}: ${e && e.message || e}`, 'warning'));
  }
  renderCodemap();
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-mm]'); if (!t) return;
  const k = t.dataset.mm;
  if (k === 'add') return mmAdd();
  if (k === 'arrow') return mmArrow();
  if (k === 'rename') return mmRename();
  if (k === 'moveinto') return mmMoveInto();
  if (k === 'delete') return mmDelete();
  if (k === 'link') return mmLink();
  if (k === 'suggest') return mmSuggest();
  if (k === 'dsl') return openFile(A.cfg.model);
});

// The agent panel redraws on every change to a card. When the set of waiting DSL proposals changes, the map redraws too.
function mmPendingChanged() {
  if (A.active !== 'special:codemap' || !mmAvailable()) return;
  const sig = mmWaiting().map(it => it.card.dsl.after.length + ':' + it.card.title).join('|');
  if (sig === MM.sig) return; MM.sig = sig;
  requestAnimationFrame(() => { if (A.active === 'special:codemap') renderCodemap(); });
}
