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
  // A data source (kind `data`) is marked in its file, so a reference switched to another kind is told to extract again.
  function document(key, facts, kind) {
    const { files, ...rest } = facts || {};
    return { schema: SCHEMA, reference: key, readOnly: true, ...(kind === 'data' ? { kind: 'data' } : {}), ...rest };
  }
  // Whether a map on disk was written for this kind of reference (legacy maps carry no kind).
  const fits = (doc, kind) => !!doc && ((doc.kind === 'data') === (kind === 'data'));

  // The data model of a data source, compact: what an agent needs to name a table and open its file.
  const dataView = doc => {
    const list = v => (Array.isArray(v) ? v : []), at = v => (v ? `${v.file}:${v.line}` : null), d = doc.data || {};
    return {
      nodes: list(d.nodes).map(n => ({ kind: n.kind, schema: n.schema || null, name: n.name, columns: list(n.columns).map(c => c.name), at: at(n.evidence) })),
      unresolved: list(d.unresolved).map(u => `${u.why} (${u.file}:${u.line})`),
    };
  };
  const DATA_NOTE = 'Read-only data source owned by another team: these tables exist there and may be read (name them, query them), but this repo cannot change them. They are not this codebase\'s tables, never drift, and not a gate input.';

  // The agent's view of one reference map: structure only, never compared with the design.
  function summary(doc, kind) {
    const list = v => (Array.isArray(v) ? v : []);
    if (kind === 'data') return { reference: doc.reference, kind: 'data', readOnly: true, repo: doc.repo, extractedAt: doc.extractedAt, note: DATA_NOTE, data: dataView(doc) };
    return {
      reference: doc.reference, readOnly: true, repo: doc.repo, extractedAt: doc.extractedAt,
      note: 'Read-only reference (legacy). Its structure is evidence for parity, never the design: nothing here is drift or a gate input.',
      elements: list(doc.elements).map(e => ({ name: e.name, kind: e.kind, tech: e.tech })),
      dependencies: list(doc.edges).map(e => ({ from: e.from, to: e.to, kind: e.kind, label: e.label, evidence: list(e.evidence).slice(0, 2).map(v => `${v.file}:${v.line}`) })),
      endpoints: list(doc.endpoints).map(p => ({ node: p.node, method: p.method, route: p.route, at: p.evidence ? `${p.evidence.file}:${p.evidence.line}` : null, handler: p.handler ? p.handler.node : null })),
      unresolved: list(doc.unresolved).map(u => `${u.where}: ${u.what} (${u.file}:${u.line})`),
    };
  }

  // What get_code_map answers for the codebase itself (renderer/agent.js and headless/index.js both call this). `base` is what it
  // always returned (elements, dependencies, drift, code areas, unresolved); this adds the codebase's endpoints (the shape a
  // reference map uses) and its data model, kept compact: per node kind, schema, name, column names and file:line, the
  // code-to-procedure links and data.unresolved. Whatever room the base leaves goes to the four sections, each taking what it
  // needs up to an equal share of what is left (a small section gives its unused share to the others). What does not fit is
  // counted in `leftOut`, the first key, so the cap never cuts it, and it says how to ask for the rest: args.section
  // ("endpoints" or "data") and args.match (case-insensitive text on a route, or on a schema, table or column name) answer
  // only that section, filtered. Without them nothing already returned is pushed out.
  function codebaseAnswer(base, facts, args, cap) {
    cap = cap || 24000; args = args || {};
    const list = v => (Array.isArray(v) ? v : []);
    const at = v => (v ? `${v.file}:${v.line}` : null);
    const data = facts && facts.data;
    const want = args.match == null || args.match === '' ? null : String(args.match).toLowerCase();
    const has = (...parts) => !want || parts.some(x => x != null && String(x).toLowerCase().includes(want));
    const sections = [
      ['endpoints', list(facts && facts.endpoints).filter(p => has(p.route)).map(p => ({ node: p.node, method: p.method, route: p.route, at: at(p.evidence), handler: p.handler ? p.handler.node : null }))],
      ['nodes', data ? list(data.nodes).filter(n => has(n.schema, n.name, ...list(n.columns).map(c => c.name))).map(n => ({ kind: n.kind, schema: n.schema || null, name: n.name, columns: list(n.columns).map(c => c.name), at: at(n.evidence) })) : []],
      ['links', data ? list(data.links).filter(l => has(l.to, l.from.container, l.from.component)).map(l => ({ from: l.from.component ? `${l.from.container}/${l.from.component}` : l.from.container, to: l.to, at: at(l.evidence) })) : []],
      ['unresolved', data ? list(data.unresolved).map(u => `${u.why} (${u.file}:${u.line})`).filter(t => has(t)) : []],
    ];
    const one = args.section === 'endpoints' || args.section === 'data' ? args.section : null;
    const asked = !!(one || want);
    const use = sections.filter(([n]) => !one || (one === 'endpoints' ? n === 'endpoints' : n !== 'endpoints'));
    const NOTE = 420; // room kept for leftOut, which is written first and so never cut
    let rest = Math.max(0, asked ? cap - NOTE - 200 : cap - JSON.stringify(base).length - NOTE);
    const size = items => items.reduce((n, it) => n + JSON.stringify(it).length + 1, 2);
    const kept = {}, left = {};
    // smallest first, so a section that needs less than an equal share leaves the rest to the others
    [...use].sort((x, y) => size(x[1]) - size(y[1])).forEach(([name, items], i, all) => {
      const share = rest / (all.length - i), out = [];
      let used = 2;
      for (const it of items) { const n = JSON.stringify(it).length + 1; if (used + n > share) break; out.push(it); used += n; }
      rest -= used;
      kept[name] = out;
      if (out.length < items.length) left[name] = items.length - out.length;
    });
    const label = { endpoints: 'endpoints', nodes: 'data nodes', links: 'code-to-data links', unresolved: 'data scanner problems' };
    const how = 'call get_code_map with section "endpoints" or "data" and match (text on a route, or on a schema, table or column name) to read them, or open asbuilt/facts.json';
    const total = n => use.find(([k]) => k === n)[1].length;
    const leftOut = Object.keys(left).length
      ? `${Object.entries(left).map(([k, n]) => `${n} ${label[k]}`).join(', ')} left out to fit; ${how}; it has them all`
      : null;
    const put = Object.fromEntries(use.map(([k]) => [k, kept[k]]));
    const dataOut = data ? { nodes: put.nodes, links: put.links, unresolved: put.unresolved } : 'no data model found by the data scanner';
    const head = leftOut ? { leftOut } : {};
    if (asked) {
      const o = { ...head, section: one || 'endpoints and data', ...(want ? { match: args.match, matched: use.reduce((n, [k]) => n + total(k), 0) } : {}) };
      if (!one || one === 'endpoints') o.endpoints = put.endpoints;
      if (!one || one === 'data') o.data = dataOut;
      return JSON.stringify(o);
    }
    return JSON.stringify({ ...head, ...base, endpoints: put.endpoints, data: dataOut });
  }

  // get_code_map without a reference: the data sources an agent can ask for, tiny, and nothing when there are none.
  const dataSources = refs => {
    const keys = refs && refs.refs ? refs.refs.filter(r => r.kind === 'data').map(r => r.key) : [];
    return keys.length ? { dataSources: `${keys.join(', ')}: read-only data repos owned by another team; call get_code_map with reference to read their tables` } : {};
  };

  // A data source's answer: its nodes and what the scanner could not read, filtered by args.match (text on a schema, table or
  // column name) and args.section ("data"; "endpoints" has none). What does not fit `cap` is counted in leftOut, the first key.
  function dataAnswer(doc, args, cap) {
    cap = cap || 24000; args = args || {};
    const v = dataView(doc), want = args.match == null || args.match === '' ? null : String(args.match).toLowerCase();
    const has = (...parts) => !want || parts.some(x => x != null && String(x).toLowerCase().includes(want));
    const nodes = v.nodes.filter(n => has(n.schema, n.name, ...n.columns)), unresolved = v.unresolved.filter(t => has(t));
    const head = { reference: doc.reference, kind: 'data', readOnly: true, repo: doc.repo, extractedAt: doc.extractedAt, note: DATA_NOTE };
    if (args.section === 'endpoints') return JSON.stringify({ ...head, section: 'endpoints', endpoints: [], note: 'A data source has no endpoints. Use section "data".' });
    const NOTE = 420, size = items => items.reduce((n, it) => n + JSON.stringify(it).length + 1, 2);
    let rest = Math.max(0, cap - NOTE - JSON.stringify(head).length);
    const kept = {}, left = {};
    [['nodes', nodes], ['unresolved', unresolved]].sort((x, y) => size(x[1]) - size(y[1])).forEach(([name, items], i, all) => {
      const share = rest / (all.length - i), out = [];
      let used = 2;
      for (const it of items) { const n = JSON.stringify(it).length + 1; if (used + n > share) break; out.push(it); used += n; }
      rest -= used; kept[name] = out; if (out.length < items.length) left[name] = items.length - out.length;
    });
    const label = { nodes: 'data nodes', unresolved: 'data scanner problems' };
    const leftOut = Object.keys(left).length ? `${Object.entries(left).map(([k, n]) => `${n} ${label[k]}`).join(', ')} left out to fit; call get_code_map with reference ${doc.reference}, section "data" and match (text on a schema, table or column name) to read them` : null;
    return JSON.stringify({ ...(leftOut ? { leftOut } : {}), ...head, ...(want ? { match: args.match, matched: nodes.length + unresolved.length } : {}), data: kept });
  }

  // The text get_code_map answers for {reference: key}. refs: Dispatch.references(designc.json references);
  // text: the file as read (null when missing). Returns {text} for a map, {msg} for anything else (still a plain answer).
  function answer({ refs, key, text, args, cap }) {
    if (!refs) return { msg: 'designc.json has no references. A person adds one in Set up, Read-only references.' };
    if (refs.error) return { msg: refs.error };
    const keys = refs.refs.map(r => r.key);
    if (!keys.includes(key)) return { msg: `${key} is not a reference in designc.json. References: ${keys.join(', ')}.` };
    if (text == null) return { msg: `The code map of reference ${key} has not been extracted yet. Ask the user to press Extract ${key} code map on the Code map.` };
    let doc;
    try { doc = JSON.parse(text); } catch { return { msg: `${pathOf(key)} does not parse as JSON. Ask the user to extract ${key} again.` }; }
    if (!doc || doc.schema !== SCHEMA || doc.reference !== key) return { msg: `${pathOf(key)} is not a reference map of ${key}. Ask the user to extract ${key} again.` };
    const kind = refs.refs.find(r => r.key === key).kind;
    if (!fits(doc, kind)) return { msg: `${pathOf(key)} was extracted for a different kind of reference than ${key} is now. Ask the user to extract ${key} again.` };
    return { text: kind === 'data' ? dataAnswer(doc, args, cap) : JSON.stringify(summary(doc)) };
  }

  // The keys a person can extract, with whether each has a map on disk (`have`: Set of keys read at load).
  const rows = (refs, have = new Set()) => (refs && refs.refs ? refs.refs.map(r => ({ key: r.key, label: r.label, kind: r.kind, extracted: have.has(r.key) })) : []);

  return { SCHEMA, pathOf, document, fits, summary, dataSources, dataAnswer, codebaseAnswer, answer, rows };
})();
if (typeof module !== 'undefined') module.exports = RefMap;
