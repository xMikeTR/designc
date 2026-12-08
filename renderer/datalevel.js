/* designc desktop: the Data level (C7b) of the Code map. Pure, no I/O. Dual-loaded like renderer/codelevel.js.
   Turns facts.data (nodes and edges from extract/data) into the model shape the shared layout and drawModel already draw.
   A data node is one box; a ref, source or calls edge is one arrow, drawn from upstream to downstream so the layout
   reads like the code map's. Procedure links (facts.data.links) tell which code elements call a procedure. */
const DataLevel = (() => {
  const LABEL = { model: 'Model', source: 'Source', seed: 'Seed', snapshot: 'Snapshot', procedure: 'Procedure', view: 'View', table: 'Table' };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const has = data => !!(data && data.nodes && data.nodes.length);

  function model(data) {
    const nodes = (data && data.nodes) || [], edges = (data && data.edges) || [];
    const elements = new Map();
    for (const n of nodes) {
      const cols = (n.columns || []).length;
      elements.set(n.id, { id: n.id, kind: 'component', kindLabel: LABEL[n.kind] || 'Data', name: n.name,
        technology: [n.materialized, n.kind === 'procedure' ? null : plural(cols, 'column')].filter(Boolean).join(', '),
        parent: null, tags: new Set(), props: {}, dataKind: n.kind, schema: n.schema || '' });
    }
    // calls runs from the procedure to what it names; the arrow is drawn the other way so every arrow reads upstream to downstream.
    const rels = edges.filter(e => elements.has(e.from) && elements.has(e.to) && e.from !== e.to)
      .map((e, i) => e.kind === 'calls'
        ? { id: `dr${i}`, src: e.to, dst: e.from, description: 'called by', technology: '', props: {}, evidence: e.evidence, dataKind: 'calls' }
        : { id: `dr${i}`, src: e.from, dst: e.to, description: e.kind, technology: '', props: {}, evidence: e.evidence, dataKind: e.kind });
    return { elements, rels, relById: new Map(rels.map(r => [r.id, r])), isAncestor: () => false, errors: [] };
  }

  const nodeOf = (data, id) => ((data && data.nodes) || []).find(n => n.id === id) || null;
  // The code elements that call a procedure: [{container, component?, evidence}].
  const callersOf = (data, id) => ((data && data.links) || []).filter(l => l.to === id);
  // Edges in and out of a node, for the side panel.
  const edgesOf = (data, id) => ({
    upstream: ((data && data.edges) || []).filter(e => (e.kind === 'calls' ? e.from : e.to) === id).map(e => ({ id: e.kind === 'calls' ? e.to : e.from, kind: e.kind, evidence: e.evidence })),
    downstream: ((data && data.edges) || []).filter(e => (e.kind === 'calls' ? e.to : e.from) === id).map(e => ({ id: e.kind === 'calls' ? e.from : e.to, kind: e.kind, evidence: e.evidence })),
  });

  return { has, model, nodeOf, callersOf, edgesOf, LABEL };
})();
if (typeof module !== 'undefined') module.exports = DataLevel;
