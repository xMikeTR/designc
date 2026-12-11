// ===== designc core: gap status, model vs code map (S1) =====
// Part of Core, split out like core-drift.js. Dual-loaded: a classic script in the renderer (after core-operations.js) and required by core.js under Node.
// Pure. Per element: built (the code map matches the model), planned (it differs and an open work item owns the gap) or drift (it differs
// and nobody owns it). "Differs" is only what designc already compares, nothing new:
//   missing     the element has no twin in the code map             (driftModels.missingEls, driftComponents.missingEls)
//   unrealised  a relationship the model has that the code lacks    (driftModels.unrealised, driftComponents.unrealised); on the source
//   undeclared  a relationship the code has that the model lacks    (driftModels.undeclared, driftComponents.undeclared); on the source
//   empty-area  d.code matches no file of the code map              (codeAreaDrift: area.matched === 0)
//   code-only   a code map box with no design element               (unknownEls); a map node, not an element
// Owner: an open work item (a repo item, not done) whose `elements` name the element or an ancestor of it (L7: a container's item covers its
// components), or, for a relationship, either end. Display and advice only: never a gate input (S2 decides that).
(Core => {
  const key = Core.matchKey;

  // gapStatus({ model, codeMap: { built, facts }, workItems, states }) ->
  //   { hasMap, elements: { [elementId]: { status, reasons: [{kind, text, owner?}], owner? } },
  //     nodes: { [builtId]: same, for every box of the code map },
  //     drift: [{ id|null, nodeId|null, name, reasons }], counts: { built, planned, drift } }
  // built: the parsed as-built model (full, with components); facts: facts.json (files, for empty areas) or null.
  // workItems: the work items; states: { itemId: 'backlog'|'active'|'done' } (Work.states). A done item and a target item own nothing.
  function gapStatus({ model, codeMap, workItems = [], states = {} } = {}) {
    const out = { hasMap: false, elements: {}, nodes: {}, drift: [], counts: { built: 0, planned: 0, drift: 0 } };
    if (!model || !codeMap || !codeMap.built || !model.elements || !model.elements.size) return out;
    out.hasMap = true;
    const built = codeMap.built, facts = codeMap.facts || null;
    const els = [...model.elements.values()];
    const byName = new Map();
    for (const e of els) if (e.kind !== 'person' && !byName.has(e.name)) byName.set(e.name, e);
    const dBuilt = Core.atLevel(built, 'container');
    const dm = Core.driftModels(Core.atLevel(model, 'container'), dBuilt);
    const cd = Core.driftComponents(model, built);
    const ca = facts ? Core.codeAreaDrift(model, facts.files) : null;

    // Which design elements each open item names, resolved the way every other part of designc resolves a name.
    const items = (workItems || []).filter(i => i && !i.target && (states || {})[i.id] !== 'done').map(i => ({
      id: String(i.id),
      names: new Set((Array.isArray(i.elements) ? i.elements : []).map(String)),
      ids: new Set((Array.isArray(i.elements) ? i.elements : []).map(n => Core.resolveElement(model, n)).filter(Boolean).map(e => e.id)),
    }));
    const chain = e => { const ids = []; for (let c = e; c; c = c.parent ? model.elements.get(c.parent) : null) ids.push(c.id); return ids; };
    const ownerOf = (...targets) => {
      const ids = new Set(targets.filter(Boolean).flatMap(chain));
      const hit = items.find(i => [...ids].some(id => i.ids.has(id)));
      return hit ? hit.id : undefined;
    };

    const gaps = new Map(), judged = new Set();
    const add = (el, kind, text, ...others) => {
      if (!el) return;
      judged.add(el.id);
      if (!gaps.has(el.id)) gaps.set(el.id, []);
      const list = gaps.get(el.id);
      if (list.some(g => g.kind === kind && g.text === text)) return;
      list.push({ kind, text, owner: ownerOf(el, ...others) });
    };

    // Judged: every leaf of the container level, and the components of a container whose design declares components.
    const hasKid = m => new Set([...m.elements.values()].filter(e => e.parent).map(e => e.parent));
    const dKids = hasKid(Core.atLevel(model, 'container'));
    for (const e of Core.atLevel(model, 'container').elements.values()) if (e.kind !== 'person' && !dKids.has(e.id)) judged.add(e.id);
    for (const bid of cd.scored) { const d = cd.toDesign.get(bid); if (d) for (const e of els) if (e.kind === 'component' && e.parent === d.id) judged.add(e.id); }
    // A component of a container the design gives no components is not judged (driftComponents calls it neutral).

    for (const id of [...judged]) {
      const e = model.elements.get(id);
      const matched = e.kind === 'component' ? cd.toBuilt.has(id) : dm.toBuilt.has(id);
      if (!matched) add(e, 'missing', 'Designed, but not found in the code map.');
    }
    const relText = (a, b, verb) => `${verb} ${a} -> ${b}`;
    for (const u of dm.unrealised) add(model.elements.get(u.rel.src), 'unrealised', relText(u.from, u.to, 'Designed, but not in the code:'), model.elements.get(u.rel.dst));
    for (const u of cd.unrealised) add(model.elements.get(u.rel.src), 'unrealised', relText(u.from, u.to, 'Designed, but not in the code:'), model.elements.get(u.rel.dst));
    for (const u of [...dm.undeclared, ...cd.undeclared]) add(byName.get(u.from), 'undeclared', relText(u.from, u.to, 'In the code, not in the design:'), byName.get(u.to));
    if (ca) for (const a of ca.areas) if (!a.matched) add(model.elements.get(a.id), 'empty-area', `Code area ${a.pattern} matches no file in the code map.`);

    const finish = reasons => {
      if (!reasons.length) return { status: 'built', reasons: [] };
      const owned = reasons.every(r => r.owner);
      return owned ? { status: 'planned', reasons, owner: reasons[0].owner } : { status: 'drift', reasons };
    };
    for (const id of judged) {
      const s = finish(gaps.get(id) || []);
      out.elements[id] = s; out.counts[s.status]++;
      if (s.status === 'drift') { const e = model.elements.get(id); out.drift.push({ id, nodeId: null, name: e.name, reasons: s.reasons }); }
    }

    // The code map's own boxes: a matched box shows its design element's status; a box with no design element is in the code only.
    const mapped = new Map([...cd.toDesign, ...dm.toDesign]);
    for (const b of built.elements.values()) {
      if (b.kind === 'person' || b.kind === 'softwareSystem') continue;
      const d = mapped.get(b.id);
      if (d) { if (out.elements[d.id]) out.nodes[b.id] = out.elements[d.id]; continue; }
      if (b.kind === 'component' && !cd.scored.has(b.parent)) continue; // neutral: the design does not declare components there
      const named = items.find(i => [...i.names].some(n => key(n.split('/').pop()) === key(b.name)));
      const reasons = [{ kind: 'code-only', text: 'In the code, not in the design.', ...(named ? { owner: named.id } : {}) }];
      const s = finish(reasons);
      out.nodes[b.id] = s;
      if (s.status === 'drift') out.drift.push({ id: null, nodeId: b.id, name: b.name, reasons });
    }
    return out;
  }

  Object.assign(Core, { gapStatus });
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
