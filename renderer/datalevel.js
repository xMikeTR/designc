/* designc desktop: the Data level (C7b) of the Code map. Pure, no I/O. Dual-loaded like renderer/codelevel.js.
   Turns facts.data (nodes and edges from extract/data) into the model shape the shared layout and drawModel already draw.
   A data node is one box; a ref, source or calls edge is one arrow, drawn from upstream to downstream so the layout
   reads like the code map's. Procedure links (facts.data.links) tell which code elements call a procedure. */
const DataLevel = (() => {
  const LABEL = { model: 'Model', source: 'Source', seed: 'Seed', snapshot: 'Snapshot', procedure: 'Procedure', view: 'View', table: 'Table' };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const has = data => !!(data && data.nodes && data.nodes.length);

  // C7c: grouping. A node belongs to the group of its schema ("project · schema" when the facts hold several projects; a node with no
  // schema is in "(no schema)"). Plain boxes around each group, laid out by the shared layout in clustered mode. A group of a map with a
  // single group is not drawn at all. A big warehouse collapses: groups, largest first, become one box each (with the node count) until
  // at most `cap` boxes remain; `collapsed` (a Set of group ids the user toggled) overrides the automatic choice either way.
  const CAP = 150;
  // A node of a data source (a `data` reference) carries `ref: <key>`: it is read-only here, and groups under the key.
  const projectOf = id => String(id).replace(/^data:/, '').split('.')[0];
  const groupOf = (n, multi) => { if (n.ref) { const sc = n.schema || '(no schema)'; return { id: `grp:ref:${n.ref}/${sc}`, name: `${n.ref} (read-only) · ${sc}` }; } const sch = n.schema || '(no schema)', proj = projectOf(n.id); return { id: `grp:${multi ? proj + '/' : ''}${sch}`, name: multi ? `${proj} · ${sch}` : sch }; };
  function groups(data, opts = {}) {
    const nodes = (data && data.nodes) || [], cap = opts.cap || CAP;
    const multi = new Set(nodes.filter(n => !n.ref).map(n => projectOf(n.id))).size > 1;
    const by = new Map();
    for (const n of nodes) { const g = groupOf(n, multi); if (!by.has(g.id)) by.set(g.id, { ...g, members: [] }); by.get(g.id).members.push(n.id); }
    const list = [...by.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const drawn = list.length > 1 || nodes.some(n => n.ref);
    const auto = new Set(); let visible = nodes.length;
    if (drawn) for (const g of [...list].sort((a, b) => b.members.length - a.members.length || (a.id < b.id ? -1 : 1))) { if (visible <= cap) break; if (g.members.length > 1) { auto.add(g.id); visible -= g.members.length - 1; } }
    const toggled = opts.toggled || new Set();
    const collapsed = new Set(list.filter(g => drawn && g.members.length > 1 && (toggled.has(g.id) ? !auto.has(g.id) : auto.has(g.id))).map(g => g.id));
    return { list, drawn, collapsed, byNode: new Map(list.flatMap(g => g.members.map(m => [m, g.id]))) };
  }

  // opts: { cap, toggled: Set of group ids the user flipped from their automatic state }.
  function model(data, opts = {}) {
    const nodes = (data && data.nodes) || [], edges = (data && data.edges) || [];
    const G = groups(data, opts), elements = new Map(), shown = new Map();   // node id -> element id it is drawn as
    for (const g of G.list) {
      if (!G.drawn) break;
      if (G.collapsed.has(g.id)) { elements.set(g.id, { id: g.id, kind: 'component', kindLabel: 'Group', name: g.name, technology: `${plural(g.members.length, 'node')}, collapsed: click to open`, parent: null, tags: new Set(), props: {}, dataKind: 'group', schema: '', members: g.members }); for (const m of g.members) shown.set(m, g.id); }
      else elements.set(g.id, { id: g.id, kind: 'container', kindLabel: 'Schema', groupLabel: 'Schema', name: `${g.name} (${g.members.length})`, technology: '', parent: null, tags: new Set(), props: {}, dataKind: 'groupbox', schema: '' });
    }
    for (const n of nodes) {
      const gid = G.byNode.get(n.id);
      if (G.collapsed.has(gid)) continue;
      const cols = (n.columns || []).length;
      elements.set(n.id, { id: n.id, kind: 'component', kindLabel: LABEL[n.kind] || 'Data', name: n.name,
        technology: [n.materialized, n.kind === 'procedure' ? null : plural(cols, 'column')].filter(Boolean).join(', '),
        parent: G.drawn ? gid : null, tags: new Set(), props: {}, dataKind: n.kind, schema: n.schema || '', ...(n.ref ? { ref: n.ref } : {}) });
      shown.set(n.id, n.id);
    }
    // calls runs from the procedure to what it names; the arrow is drawn the other way so every arrow reads upstream to downstream.
    // An arrow into or out of a collapsed group is drawn to the group's box, once per pair and kind.
    const seen = new Set(), rels = [];
    edges.forEach((e, i) => {
      const a = shown.get(e.from), b = shown.get(e.to); if (!a || !b || a === b) return;
      const calls = e.kind === 'calls', src = calls ? b : a, dst = calls ? a : b;
      const agg = G.collapsed.has(G.byNode.get(e.from)) || G.collapsed.has(G.byNode.get(e.to));
      const key = `${src}\u0000${dst}\u0000${e.kind}`; if (agg) { if (seen.has(key)) return; seen.add(key); }
      rels.push({ id: `dr${i}`, src, dst, description: calls ? 'called by' : e.kind, technology: '', props: {}, evidence: e.evidence, dataKind: e.kind });
    });
    const isAncestor = (a, b) => { for (let x = elements.get(b); x && x.parent; x = elements.get(x.parent)) if (x.parent === a) return true; return false; };
    return { elements, rels, relById: new Map(rels.map(r => [r.id, r])), isAncestor, errors: [], grouped: G.drawn, groupInfo: G };
  }

  // The code's data facts plus the nodes of the data sources, as one view. Pure: nothing passed in is changed, and the codebase's
  // facts.data is never written to. refs: [{key, kind, data}]. Only kind `data` counts: a legacy reference never contributes, even
  // if its facts hold data. A source node's id is `ref:<key>:<id>` (so an equal id in the codebase and in a source stay two nodes),
  // it carries `ref` and `readOnly`, and its evidence names the key so a click opens the file in that repo. Links stay the
  // codebase's (no code-to-table linking across repos). null when neither side has data.
  function withReferences(code, refs) {
    const src = (refs || []).filter(r => r && r.kind === 'data' && has(r.data));
    if (!src.length) return has(code) ? code : null;
    const base = code || {}, tag = (key, ev) => (ev ? { ...ev, ref: key } : ev), ns = (key, id) => `ref:${key}:${id}`;
    const nodes = [...((base.nodes) || [])], edges = [...((base.edges) || [])], unresolved = [...((base.unresolved) || [])];
    for (const r of src) {
      for (const n of r.data.nodes) nodes.push({ ...n, id: ns(r.key, n.id), ref: r.key, readOnly: true, evidence: tag(r.key, n.evidence) });
      for (const e of r.data.edges || []) edges.push({ ...e, from: ns(r.key, e.from), to: ns(r.key, e.to), ref: r.key, evidence: tag(r.key, e.evidence) });
    }
    return { ...base, nodes, edges, links: base.links, unresolved };
  }

  const nodeOf = (data, id) => ((data && data.nodes) || []).find(n => n.id === id) || null;
  // The code elements that call a procedure: [{container, component?, evidence}].
  const callersOf = (data, id) => ((data && data.links) || []).filter(l => l.to === id);
  // Edges in and out of a node, for the side panel.
  const edgesOf = (data, id) => ({
    upstream: ((data && data.edges) || []).filter(e => (e.kind === 'calls' ? e.from : e.to) === id).map(e => ({ id: e.kind === 'calls' ? e.to : e.from, kind: e.kind, evidence: e.evidence })),
    downstream: ((data && data.edges) || []).filter(e => (e.kind === 'calls' ? e.to : e.from) === id).map(e => ({ id: e.kind === 'calls' ? e.from : e.to, kind: e.kind, evidence: e.evidence })),
  });

  return { has, model, groups, withReferences, nodeOf, callersOf, edgesOf, LABEL, CAP };
})();
if (typeof module !== 'undefined') module.exports = DataLevel;
