// ===== designc core: interaction drift: designed sync/async against the call kind in the code =====
// Part of Core, split out like core-drift.js. Dual-loaded: a classic script in the renderer (after core-drift.js) and required by core.js under Node.
// driftModels matches names and the existence of an edge; this judges what the arrow means for the arrows it already matches.
// Advisory: display only (Code map Drift section, get_code_map, amber on the edge). Never in gapStatus or the gate.
(Core => {
  const { get } = Core._shared;
  const KINDS = new Set(['sync', 'async']);

  // Design elements by normalised name or d.aka (as driftModels indexes them); people are never built.
  function indexDesign(design) {
    const idx = new Map();
    for (const e of design.elements.values()) {
      if (e.kind === 'person') continue;
      [e.name, ...(get(e, 'd.aka') || [])].forEach(n => { if (!idx.has(Core.matchKey(n))) idx.set(Core.matchKey(n), e); });
    }
    return idx;
  }

  // facts.edges grouped by the pair of design elements their ends map to: "srcId>dstId" -> [fact edge].
  function codeEdgesByPair(idx, facts) {
    const out = new Map();
    for (const e of facts.edges || []) {
      const s = idx.get(Core.matchKey(e.from)), d = idx.get(Core.matchKey(e.to));
      if (!s || !d || s === d) continue;
      const k = s.id + '>' + d.id;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(e);
    }
    return out;
  }

  // One designed arrow against the code edges of its pair. Null when there is nothing to say: undeclared or other
  // call style, no code edge, a realtime or data edge on the pair (the pair cannot be judged as sync or async), a code edge of the designed kind.
  function judge(design, r, edges) {
    const designed = get(r, 'd.interaction');
    if (!KINDS.has(designed) || !edges || !edges.length || !edges.every(e => KINDS.has(e.kind)) || edges.some(e => e.kind === designed)) return null;
    const built = edges[0].kind;
    const evidence = edges.filter(e => e.kind === built).flatMap(e => e.evidence || []).slice(0, 3).map(v => ({ file: v.file, line: v.line }));
    return { from: design.elements.get(r.src).name, to: design.elements.get(r.dst).name, designed, built, evidence, builtFrom: edges[0].from, builtTo: edges[0].to };
  }

  // interactionDrift(design, facts): [{from, to, designed, built, evidence:[{file, line}], builtFrom, builtTo}], in design order.
  // design is judged at container level, like driftModels; facts is the extraction (asbuilt/facts.json). null without facts.
  function interactionDrift(design, facts) {
    if (!design || !facts || !Array.isArray(facts.edges)) return null;
    const d = Core.atLevel(design, 'container'), pairs = codeEdgesByPair(indexDesign(d), facts);
    return d.rels.filter(r => d.elements.get(r.src).kind !== 'person').map(r => judge(d, r, pairs.get(r.src + '>' + r.dst))).filter(Boolean);
  }

  // The finding for one drawn as-built arrow (its two element names), or undefined. Lets the canvas colour the edge.
  const interactionFor = (list, fromName, toName) => (list || []).find(f => Core.matchKey(f.builtFrom) === Core.matchKey(fromName) && Core.matchKey(f.builtTo) === Core.matchKey(toName));
  const interactionText = f => `${f.from} -> ${f.to}: designed ${f.designed}, built ${f.built}${f.evidence.length ? ` (${f.evidence.map(v => `${v.file}:${v.line}`).join(', ')})` : ''}`;

  // What the agent's drift context carries: {} when there is nothing, so a run without findings is unchanged.
  const interactionDriftContext = list => (list && list.length ? { callStyleDiffers: list.map(interactionText) } : {});

  Object.assign(Core, { interactionDrift, interactionFor, interactionText, interactionDriftContext });
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
