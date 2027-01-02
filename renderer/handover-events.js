/* designc desktop: events.json (designc.handover.events/1, docs/handover-events.schema.json). Pure, no I/O, dual-loaded like
   handover-relationships.js: <script src="handover-events.js"> in the renderer, require('./handover-events.js') from core-handover.js
   (so through core.js) and from tests.

   Every event on an in-scope arrow, for whatever generates the publisher's and consumer's types: pack, name, version, the
   elements that publish and consume it, and a fully resolved payload. A value object is not inlined: a field that holds one
   says `object: <Name>` and the named definition sits beside the payload, so a type can be generated once and reused.
   The version is the one on the elements.json interfaces; `version` here makes it cover the definitions too.

   Constraints the domain pack reader drops (min, max, minLength, maxLength, pattern) are not in the file; nothing here
   claims they are enforced. */
const HandoverEvents = (() => {
  const SCHEMA = 'designc.handover.events/1';
  const PRIMITIVES = ['string', 'int', 'decimal', 'bool', 'date', 'datetime', 'money', 'percent', 'id'];
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const isValue = (pack, t) => t != null && !PRIMITIVES.includes(t) && (pack.values || []).some(v => v.name === t);

  // The value objects an event's payload reaches, transitively, as pack definitions sorted by name. A cycle stops at the name seen.
  function definitions(pack, fields) {
    const seen = new Map();
    const visit = fs => { for (const f of fs || []) if (isValue(pack, f.type) && !seen.has(f.type)) { const v = pack.values.find(x => x.name === f.type); seen.set(f.type, v); visit(v.fields); } };
    visit(fields);
    return [...seen.values()].sort((a, b) => cmp(a.name, b.name)).map(v => ({ name: v.name, fields: v.fields }));
  }

  // The interface version: the hash of the fields alone when the payload holds no value object (so every earlier handover
  // keeps its version), else of the fields with the definitions they reach, so a change inside a value object is a new version.
  function version(pack, ev, hash) {
    const defs = definitions(pack, ev.fields);
    return hash(JSON.stringify(defs.length ? { fields: ev.fields, definitions: defs } : ev.fields));
  }

  const field = (pack, f) => (f.ref != null ? { name: f.name, ref: f.ref } : f.oneOf != null ? { name: f.name, oneOf: f.oneOf } : isValue(pack, f.type) ? { name: f.name, object: f.type } : { name: f.name, type: f.type });

  // elementsDoc: the handover's elements.json (with interfaces); packs: the read domain packs ({id, values, events}).
  // An event is listed when an element that publishes or consumes it is in scope (or there is no scope). Null when none is.
  function doc({ elementsDoc, packs }) {
    const by = new Map();
    for (const e of elementsDoc.elements) {
      if (e.in_scope === false) continue;
      for (const i of e.interfaces || []) {
        if (i.kind !== 'event') continue;
        if (!by.has(i.id)) by.set(i.id, { i, publishers: new Set(), consumers: new Set() });
      }
    }
    for (const e of elementsDoc.elements) for (const i of e.interfaces || []) {
      const hit = by.get(i.id);
      if (i.kind === 'event' && hit) (i.role === 'publishes' ? hit.publishers : hit.consumers).add(e.id);
    }
    const events = [...by.values()].map(({ i, publishers, consumers }) => {
      const pack = packs.find(p => (p.id || '') === i.pack), ev = pack.events.find(x => x.name === i.name);
      const defs = definitions(pack, ev.fields);
      return { pack: i.pack, name: i.name, version: i.version, publishers: [...publishers].sort(cmp), consumers: [...consumers].sort(cmp),
        fields: ev.fields.map(f => field(pack, f)), definitions: defs.map(d => ({ name: d.name, fields: d.fields.map(f => field(pack, f)) })) };
    }).sort((a, b) => cmp(a.pack, b.pack) || cmp(a.name, b.name));
    return events.length ? { schema: SCHEMA, events } : null;
  }

  // events.json as a frozen file, or null (no file, no key, no rule). read: Domain.read; packs: {text, load, key} as handoverPlan gets them.
  function file(elementsDoc, packs, read) {
    const reads = (packs || []).map(p => read(p.text, p.load, p.key)).filter(r => r.pack && !r.error).map(r => r.pack);
    const d = doc({ elementsDoc, packs: reads });
    return d ? { path: 'events.json', text: JSON.stringify(d, null, 2) + '\n' } : null;
  }
  // The BUILD.md rule line; returns the new rule count.
  function rule(out, n, on, code) {
    if (!on) return n;
    out.push(`${n + 1}. ${code('events.json')} lists every event on an arrow you build an end of, with its resolved payload and version. Publisher and consumer must use the same payload and version: do not redefine an event type or change its fields; a change is a design change and a new handover.`);
    return n + 1;
  }

  const api = { SCHEMA, PRIMITIVES, definitions, version, doc, file, rule };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
