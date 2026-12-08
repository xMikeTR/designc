/* designc desktop: the merged map (C3). Pure, no I/O, dual-loaded like premerge.js:
   <script src="mergedmap.js"> in the renderer (after core.js and pathpattern.js), require('./renderer/mergedmap.js') from tests.
   One map per level, built from the code map: each box of the as-built view is matched to the design through the drift's
   toDesign / toBuilt (name or d.aka), plus a link a person wrote (d.code). It adds nothing to the model files: it says which
   boxes are solid (in both), planned (design only), code only (built, not designed), and which boxes an agent's pending DSL
   proposal would add or change. mergedview.js draws it and does the editing through canvas/dsl-edit.js. */
const MergedMap = (() => {
  const CORE = typeof Core !== 'undefined' ? Core : (typeof require !== 'undefined' ? require('./core.js') : null);
  const PP = typeof PathPattern !== 'undefined' ? PathPattern : (typeof require !== 'undefined' ? require('./pathpattern.js') : null);
  const list = v => (Array.isArray(v) ? v : []);
  const key = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const PREFIX = 'mm:';
  const KIND_AT = { container: 'container', component: 'component' };

  // The d.code pattern a built box's files suggest: the folder they share, with /**, or the one file.
  function patternFor(files) {
    const fs_ = list(files).filter(Boolean).map(f => String(f).replace(/\\/g, '/'));
    if (!fs_.length) return null;
    const dirs = fs_.map(f => f.split('/').slice(0, -1));
    let common = dirs[0];
    for (const d of dirs) { let i = 0; while (i < common.length && i < d.length && common[i] === d[i]) i++; common = common.slice(0, i); }
    if (common.length) return common.join('/') + '/**';
    return fs_.length === 1 ? fs_[0] : null;
  }
  // Does a design element's d.code cover any of a built box's files? (the link a person wrote)
  function covers(designEl, files) {
    const raw = designEl && designEl.props && designEl.props['d.code']; if (raw == null) return false;
    const pats = String(raw).split(',').map(s => PP.create(s)).filter(p => p.ok).map(p => p.value);
    return list(files).some(f => pats.some(p => PP.matches(p, String(f).replace(/\\/g, '/'))));
  }

  // The merge of design and as-built at one level.
  //   design: the parsed design model; view: the as-built view model drawn at this level; drift: A.drift (container) or A.cdrift (component);
  //   level: 'container' | 'component'; filesOf(builtId): the repo-relative files behind a built box (for links).
  // Returns { matched: Map builtId -> designId, codeOnly: Set builtId, planned: [{id, name, kind, designId, parent, description, technology}],
  //           linked: Map builtId -> designId, rels: [{id, src, dst, description, technology, designRel}] } or null with nothing to compare.
  function merge({ design, view, drift, level, filesOf }) {
    if (!design || !view || !drift || !KIND_AT[level]) return null;
    const want = KIND_AT[level];
    const viewEls = [...view.elements.values()];
    const hasKids = new Set(viewEls.filter(e => e.parent).map(e => e.parent));
    const dKids = new Set([...design.elements.values()].filter(e => e.parent).map(e => e.parent));
    const matched = new Map(), codeOnly = new Set(), linked = new Map();
    const toBuilt = new Map(drift.toBuilt);
    for (const e of viewEls) {
      if (e.kind === 'person' || e.layerBox || hasKids.has(e.id) || e.kind !== want) continue;
      const d = drift.toDesign.get(e.id);
      if (d) { matched.set(e.id, d.id); continue; }
      if (drift.neutral && drift.neutral.has(e.id)) continue;
      codeOnly.add(e.id);
    }
    // A link: an unmatched design element whose d.code covers the files of an unmatched built box.
    const files = filesOf || (() => []);
    const free = [...design.elements.values()].filter(d => d.kind === want && !dKids.has(d.id) && !toBuilt.has(d.id));
    for (const d of free) {
      const b = [...codeOnly].find(id => !linked.has(id) && covers(d, files(id)));
      if (b) { linked.set(b, d.id); toBuilt.set(d.id, b); }
    }
    for (const [b, d] of linked) { codeOnly.delete(b); matched.set(b, d); }
    // Design-only elements: planned, placed beside their parent's built box (or the box named like it).
    const nameBox = name => viewEls.find(e => e.kind !== 'person' && !e.layerBox && key(e.name) === key(name));
    const boxOf = d => toBuilt.get(d.id) || (nameBox(d.name) || {}).id || null;
    const planned = [];
    for (const d of free) {
      if (toBuilt.has(d.id)) continue;
      const p = d.parent ? design.elements.get(d.parent) : null;
      let parent = p ? boxOf(p) : null;
      if (parent && !view.elements.has(parent)) parent = null;
      if (want === 'component' && !parent) continue;   // a component with no drawn container has nowhere to sit
      planned.push({ id: PREFIX + d.id, name: d.name, kind: d.kind, designId: d.id, parent, description: d.description || null, technology: d.technology || null });
    }
    const plannedBy = new Map(planned.map(p => [p.designId, p.id]));
    const end = id => plannedBy.get(id) || toBuilt.get(id) || null;
    const rels = [];
    for (const r of design.rels) {
      if (!plannedBy.has(r.src) && !plannedBy.has(r.dst)) continue;
      const s = end(r.src), t = end(r.dst);
      if (s && t && s !== t) rels.push({ id: PREFIX + r.id, src: s, dst: t, description: r.description || '', technology: r.technology || null, designRel: r.id });
    }
    return { matched, codeOnly, planned, linked, rels };
  }

  // A copy of the view model with the planned boxes (and the pending ones) added. The input is never touched.
  function augment(view, m, pending) {
    const els = new Map(view.elements), rels = view.rels.slice();
    const box = (id, name, kind, parent, extra) => els.set(id, { id, ident: id, name, kind, tags: new Set(['Element']), technology: extra.technology || null, description: extra.description || null, parent: parent || null, props: {}, line: 0, file: null, kindLabel: extra.label, layerBox: true, mmBox: extra.state });
    for (const p of m ? m.planned : []) box(p.id, p.name, p.kind, p.parent, { label: 'planned', state: 'planned', technology: p.technology, description: p.description });
    for (const r of m ? m.rels : []) rels.push({ id: r.id, src: r.src, dst: r.dst, description: r.description, technology: r.technology, line: 0, file: null, props: {}, mmRel: true });
    for (const p of pending ? pending.added : []) if (!els.has(p.id)) box(p.id, p.name, p.kind, p.parent, { label: 'proposed', state: 'pending' });
    return CORE._shared.makeModel(view.name, els, rels, view.errors);
  }

  // What a DSL text the agent proposes would add or change, against the current one: {added: [{id, name, kind, parent}], changedBoxes: Set builtId}.
  // beforeModel/afterText parse with the same resolver as the page; a proposal that does not parse draws nothing (the card still shows its diff).
  function pendingFrom({ beforeModel, afterText, parseOpts, view, m, design }) {
    let after; try { after = CORE.parse(afterText, parseOpts); } catch { return { added: [], changedBoxes: new Set(), error: 'The proposal does not parse.' }; }
    if (after.errors && after.errors.length && !(beforeModel.errors && beforeModel.errors.length)) return { added: [], changedBoxes: new Set(), error: 'The proposal does not parse.' };
    const diff = CORE.diffModels(beforeModel, after);
    const viewEls = [...view.elements.values()];
    const boxByName = name => viewEls.find(e => e.kind !== 'person' && !e.layerBox && key(e.name) === key(name));
    const added = [], changedBoxes = new Set();
    for (const e of diff.elements) {
      if (e.change === 'removed') continue;
      const a = after.elements.get(e.afterId); if (!a || a.kind === 'person') continue;
      if (e.change === 'added') {
        const p = a.parent ? after.elements.get(a.parent) : null;
        let parent = null;
        if (p) { const dp = design && CORE.resolveElement(design, p.name); parent = (dp && m && (m.matched && [...m.matched].find(([, d]) => d === dp.id) || [])[0]) || (boxByName(p.name) || {}).id || null; }
        if (a.kind === 'component' && !parent) continue;
        if (a.kind !== 'container' && a.kind !== 'component') continue;
        added.push({ id: PREFIX + 'pending:' + a.id, name: a.name, kind: a.kind, parent });
      } else { const b = boxByName(a.name); if (b) changedBoxes.add(b.id); }
    }
    return { added, changedBoxes };
  }

  const isMerged = id => String(id).startsWith(PREFIX);
  const designIdOf = id => { const s = String(id); return s.startsWith(PREFIX + 'pending:') ? null : s.startsWith(PREFIX) ? s.slice(PREFIX.length) : null; };

  // The kind of one box on the merged map: 'planned' | 'pending' | 'matched' | 'code-only' | null.
  function stateOf(id, m, pending) {
    if (pending && pending.added.some(p => p.id === id)) return 'pending';
    if (m && m.planned.some(p => p.id === id)) return 'planned';
    if (m && m.matched.has(id)) return 'matched';
    if (m && m.codeOnly.has(id)) return 'code-only';
    return null;
  }

  // Link suggestions an agent could make as cards: a planned box and a code-only box of the same kind whose names contain one another.
  function suggestLinks(m, view) {
    if (!m) return [];
    const out = [], used = new Set();
    for (const p of m.planned) {
      const kp = key(p.name); if (!kp) continue;
      const b = [...m.codeOnly].map(id => view.elements.get(id)).find(e => e && !used.has(e.id) && e.kind === p.kind && (key(e.name).includes(kp) || kp.includes(key(e.name))));
      if (b) { used.add(b.id); out.push({ designId: p.designId, name: p.name, builtId: b.id, builtName: b.name }); }
    }
    return out;
  }

  return { merge, augment, pendingFrom, stateOf, suggestLinks, patternFor, covers, isMerged, designIdOf, PREFIX };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = MergedMap;
