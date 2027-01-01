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

  const m = { FIELDS, build, relationships, ambiguousNotes };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
