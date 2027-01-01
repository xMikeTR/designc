/* designc calibration: mapping. Which design element a piece of telemetry belongs to, read from the d.telemetry.* properties. Pure, no DOM,
   no I/O. Dual-load like renderer/runtime/kinds.js: <script src="calibration/mapping.js">, require() from tests and scripts.
   `elements` is [{key, kind, props}], key the element id (the key Play's sandbox overrides use), props {'d.telemetry.service': '...'}.
   Two elements that claim the same value make it ambiguous: nothing maps to either and the claim is reported. Warehouse names compare
   upper-case (Snowflake names are not case sensitive); services, APIM api ids and query tags compare exactly. */
const CalibrationMapping = (() => {
  const FIELDS = { service: 'd.telemetry.service', api: 'd.telemetry.apim.api', warehouse: 'd.telemetry.warehouse', queryTag: 'd.telemetry.query_tag' };
  const norm = (field, v) => (field === 'warehouse' ? String(v).trim().toUpperCase() : String(v).trim());

  function build(elements) {
    const claims = {};   // field -> Map value -> [keys]
    for (const field of Object.keys(FIELDS)) {
      claims[field] = new Map();
      for (const e of elements) {
        const raw = e.props && e.props[FIELDS[field]];
        if (raw == null || String(raw).trim() === '') continue;
        const v = norm(field, raw);
        if (!claims[field].has(v)) claims[field].set(v, []);
        if (!claims[field].get(v).includes(e.key)) claims[field].get(v).push(e.key);
      }
    }
    const ambiguous = [];
    for (const [field, map] of Object.entries(claims)) for (const [value, keys] of map) if (keys.length > 1) ambiguous.push({ field, value, keys: [...keys] });
    const kindOf = new Map(elements.map(e => [e.key, e.kind]));
    // the element key for a value, or null when nothing (or more than one element) claims it
    const lookup = (field, value) => {
      if (value == null || String(value).trim() === '') return null;
      const keys = claims[field].get(norm(field, value));
      return keys && keys.length === 1 ? keys[0] : null;
    };
    return { lookup, ambiguous, kindOf: k => kindOf.get(k) };
  }

  // Relationships derived from both ends: an element whose query_tag is on queries that ran on a warehouse an element claims gives
  // "<tagElement> -> <warehouseElement>". Returns Map "<A> -> <B>" -> number of such queries. Rows are QUERY_HISTORY-like.
  function relationships(rows, index) {
    const out = new Map();
    for (const r of rows) {
      const a = index.lookup('queryTag', r.QUERY_TAG), b = index.lookup('warehouse', r.WAREHOUSE_NAME);
      if (!a || !b || a === b) continue;
      const k = `${a} -> ${b}`;
      out.set(k, (out.get(k) || 0) + 1);
    }
    return out;
  }

  // The ambiguity as the strings that go in a calibration file's `unmapped`.
  const ambiguousNotes = index => index.ambiguous.map(a => `ambiguous ${a.field} "${a.value}": claimed by ${a.keys.join(', ')}`);

  // ---- suggest: which element a telemetry name probably belongs to, for elements that have no d.telemetry.* property yet ----
  // Which element kinds a field's name may be proposed for (the kinds of metamodel/designc.yaml d.kind).
  const KIND_FIT = { warehouse: ['snowflake'], api: ['apim'], service: ['service', 'worker', 'frontdoor', 'apim', 'db'], queryTag: ['job', 'worker', 'service'] };
  const squash = v => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]/g, '');
  // 2 = the same after squashing, 1 = one contains the other and the shorter is 4+ characters, 0 = no match
  function strengthOf(value, label) {
    const a = squash(value), b = squash(label);
    if (!a || !b) return 0;
    if (a === b) return 2;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    return s.length >= 4 && l.includes(s) ? 1 : 0;
  }

  // names: [{field, value, count}] as a source's names(data) gives; elements: [{key, kind, name, props}]; fit: optional {field: [kind]} replacing KIND_FIT.
  // Returns {suggestions: [{field, value, key, prop, strength: 'strong'|'weak', count}], unsure: [{field, value, keys}]}. A suggestion needs exactly
  // one best candidate at the best strength; a name already claimed by an element, or a field an element already sets, is left alone.
  function suggest(names, elements, fit) {
    const kindFit = fit || KIND_FIT, index = build(elements || []), out = { suggestions: [], unsure: [] }, seen = new Set(), drafts = [];
    for (const n of names || []) {
      if (!n || !FIELDS[n.field] || n.value == null || String(n.value).trim() === '') continue;
      const id = `${n.field}\u0000${norm(n.field, n.value)}`; if (seen.has(id)) continue; seen.add(id);
      if (index.lookup(n.field, n.value) || index.ambiguous.some(a => a.field === n.field && a.value === norm(n.field, n.value))) continue;
      const cands = (elements || []).filter(e => (kindFit[n.field] || []).includes(e.kind) && !(e.props && e.props[FIELDS[n.field]] != null && String(e.props[FIELDS[n.field]]).trim() !== ''))
        .map(e => ({ e, s: Math.max(strengthOf(n.value, e.key), strengthOf(n.value, e.name)) })).filter(c => c.s > 0);
      if (!cands.length) continue;
      const best = Math.max(...cands.map(c => c.s)), top = cands.filter(c => c.s === best);
      drafts.push({ field: n.field, value: String(n.value).trim(), keys: top.map(c => c.e.key), strength: best === 2 ? 'strong' : 'weak', count: n.count || 0 });
    }
    // two names proposing the same element for the same field cannot both be right: both become unsure
    const taken = new Map();
    for (const d of drafts) if (d.keys.length === 1) { const k = `${d.field}\u0000${d.keys[0]}`; taken.set(k, (taken.get(k) || 0) + 1); }
    for (const d of drafts) {
      if (d.keys.length === 1 && taken.get(`${d.field}\u0000${d.keys[0]}`) === 1) out.suggestions.push({ field: d.field, value: d.value, key: d.keys[0], prop: FIELDS[d.field], strength: d.strength, count: d.count });
      else out.unsure.push({ field: d.field, value: d.value, keys: d.keys });
    }
    return out;
  }

  const m = { FIELDS, KIND_FIT, build, relationships, ambiguousNotes, suggest };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
