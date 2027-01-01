/* designc desktop: relationships.json (designc.handover.relationships/1, docs/handover-relationships.schema.json). Pure, no I/O,
   dual-loaded like invariants.js: <script src="handover-relationships.js"> in the renderer, require('./handover-relationships.js')
   from core-handover.js (so through core.js) and from tests.

   The design values drawn on the arrows, for the build: one entry per arrow that has an end with code (own or inherited) and
   declares at least one property the metamodel flags `handover: true`. Ends are elements.json ids as drawn (never lifted to
   the code owner), so the Factory shows each value at the element it was drawn on. Structural arrows (parent to child) and
   arrows to or from a person are skipped. Values are typed as the checker reads them (numbers stay numbers, lists stay
   arrays); a value the checker cannot read is left out, and nothing is filled in by default. */
const HandoverRelationships = (() => {
  const SCHEMA = 'designc.handover.relationships/1';
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // model: a parsed model (Core.parse); elementsDoc: the handover's elements.json document; carried: the flagged names
  // (Metamodel HANDOVER); value(rel, name): the typed value or null (Core.get); structural(model, rel): a parent-child arrow.
  // Returns null when no arrow qualifies, so the handover has no file and no `relationships:` key.
  function doc({ model: m, elementsDoc, carried, value, structural }) {
    const coded = new Set(elementsDoc.elements.filter(e => e.code && e.code.length).map(e => e.id));
    const out = [];
    for (const r of m.rels) {
      const src = m.elements.get(r.src), dst = m.elements.get(r.dst);
      if (!src || !dst || structural(m, r) || src.kind === 'person' || dst.kind === 'person') continue;
      const from = m.label(r.src), to = m.label(r.dst);
      if (!coded.has(from) && !coded.has(to)) continue;
      const properties = {};
      for (const name of [...carried].sort(cmp)) {
        if (r.props == null || r.props[name] == null) continue;
        const v = value(r, name);
        if (v !== null && v !== undefined) properties[name] = v;
      }
      if (Object.keys(properties).length) out.push({ from, to, label: r.description || '', properties });
    }
    const key = e => [e.from, e.to, e.label, JSON.stringify(e.properties)];
    out.sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) { const c = cmp(x[i], y[i]); if (c) return c; } return 0; });
    return out.length ? { schema: SCHEMA, relationships: out } : null;
  }

  const api = { SCHEMA, doc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
