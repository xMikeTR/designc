/* designc desktop: code maps of read-only references (legacy repos). Pure, no I/O, dual-loaded like dispatch.js:
   <script src="refmap.js"> in the renderer, require('./renderer/refmap.js') from main, headless and tests.
   A reference is never the design: its map has no drift, no code areas and no gate input. It exists so an agent
   can see the legacy structure (containers, dependencies, endpoints) next to the new one, for parity work.
   main.js writes asbuilt/facts-<key>.json when a person presses Extract on a reference (reference:extract);
   get_code_map {reference: key} reads it (renderer/agent.js and headless/index.js give the same text). */
const RefMap = (() => {
  const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
  const SCHEMA = 'designc.reference.map/1';
  // The registry path of a reference's map; null for a key that is not a plain name (references() validates keys too).
  const pathOf = key => (typeof key === 'string' && KEY.test(key) ? `asbuilt/facts-${key}.json` : null);

  // What main writes: the extracted facts plus who they belong to. `files` (every path) is dropped: it is the
  // codebase's code-area input and is large; `code` (types, methods) is kept for the code level.
  function document(key, facts) {
    const { files, ...rest } = facts || {};
    return { schema: SCHEMA, reference: key, readOnly: true, ...rest };
  }

  // The agent's view of one reference map: structure only, never compared with the design.
  function summary(doc) {
    const list = v => (Array.isArray(v) ? v : []);
    return {
      reference: doc.reference, readOnly: true, repo: doc.repo, extractedAt: doc.extractedAt,
      note: 'Read-only reference (legacy). Its structure is evidence for parity, never the design: nothing here is drift or a gate input.',
      elements: list(doc.elements).map(e => ({ name: e.name, kind: e.kind, tech: e.tech })),
      dependencies: list(doc.edges).map(e => ({ from: e.from, to: e.to, kind: e.kind, label: e.label, evidence: list(e.evidence).slice(0, 2).map(v => `${v.file}:${v.line}`) })),
      endpoints: list(doc.endpoints).map(p => ({ node: p.node, method: p.method, route: p.route, at: p.evidence ? `${p.evidence.file}:${p.evidence.line}` : null, handler: p.handler ? p.handler.node : null })),
      unresolved: list(doc.unresolved).map(u => `${u.where}: ${u.what} (${u.file}:${u.line})`),
    };
  }

  // The text get_code_map answers for {reference: key}. refs: Dispatch.references(designc.json references);
  // text: the file as read (null when missing). Returns {text} for a map, {msg} for anything else (still a plain answer).
  function answer({ refs, key, text }) {
    if (!refs) return { msg: 'designc.json has no references. A person adds one in Set up, Read-only references.' };
    if (refs.error) return { msg: refs.error };
    const keys = refs.refs.map(r => r.key);
    if (!keys.includes(key)) return { msg: `${key} is not a reference in designc.json. References: ${keys.join(', ')}.` };
    if (text == null) return { msg: `The code map of reference ${key} has not been extracted yet. Ask the user to press Extract ${key} code map on the Code map.` };
    let doc;
    try { doc = JSON.parse(text); } catch { return { msg: `${pathOf(key)} does not parse as JSON. Ask the user to extract ${key} again.` }; }
    if (!doc || doc.schema !== SCHEMA || doc.reference !== key) return { msg: `${pathOf(key)} is not a reference map of ${key}. Ask the user to extract ${key} again.` };
    return { text: JSON.stringify(summary(doc)) };
  }

  // The keys a person can extract, with whether each has a map on disk (`have`: Set of keys read at load).
  const rows = (refs, have = new Set()) => (refs && refs.refs ? refs.refs.map(r => ({ key: r.key, label: r.label, extracted: have.has(r.key) })) : []);

  return { SCHEMA, pathOf, document, summary, answer, rows };
})();
if (typeof module !== 'undefined') module.exports = RefMap;
