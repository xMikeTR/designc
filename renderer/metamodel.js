/* designc metamodel: builds the d.* property tables from metamodel/designc.yaml (via the generated metamodel-data.js).
   One source for core.js SPECS (the checker) and canvas/vocabulary.js CORE_PROPS (the inspector).
   Dual-load like renderer/domain.js: <script src="metamodel-data.js"> then <script src="metamodel.js"> before core.js in the
   renderer (global `Metamodel`), require() in Node. A malformed entry throws at load, naming the file, target, key and field. */
const Metamodel = (() => {
  const FILE = 'metamodel/designc.yaml';
  const TARGETS = ['element', 'relationship']; // CORE_PROPS lists relationships first, as the inspector always did
  const KINDS = ['enum', 'int', 'float', 'list', 'str', 'suppress'];
  const FIELDS = ['kind', 'values', 'group', 'doc', 'principle', 'note'];
  const bad = (where, msg) => { throw new Error(`${FILE}: ${where}: ${msg}`); };
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);

  function validate(data) {
    if (!isObj(data)) bad('(file)', 'expected a map with "element" and "relationship"');
    for (const k of Object.keys(data)) if (!TARGETS.includes(k)) bad(k, `unknown top-level key "${k}" (expected element or relationship)`);
    for (const t of TARGETS) {
      if (!isObj(data[t])) bad(t, 'missing or not a map of properties');
      for (const [key, p] of Object.entries(data[t])) {
        const where = `${t} ${key}`;
        if (!/^d\.[a-z][a-z0-9.]*$/.test(key)) bad(where, `"${key}" is not a d.* property name`);
        if (!isObj(p)) bad(where, 'expected a map (kind, values, ...)');
        for (const f of Object.keys(p)) if (!FIELDS.includes(f)) bad(where, `unknown field "${f}" (expected ${FIELDS.join(', ')})`);
        if (!KINDS.includes(p.kind)) bad(where, `field "kind" must be one of ${KINDS.join(' | ')}, got ${JSON.stringify(p.kind)}`);
        if (p.kind === 'enum') { if (!Array.isArray(p.values) || !p.values.length || p.values.some(v => typeof v !== 'string')) bad(where, 'field "values" must be a non-empty list of strings for an enum'); }
        else if ('values' in p) bad(where, 'field "values" is only for kind enum');
        if (('group' in p) !== ('doc' in p)) bad(where, 'fields "group" and "doc" go together (both or neither)');
        for (const f of ['group', 'doc', 'note']) if (f in p && (typeof p[f] !== 'string' || !p[f])) bad(where, `field "${f}" must be a non-empty string`);
        if ('principle' in p && p.principle !== true) bad(where, 'field "principle" must be true when present');
      }
    }
  }

  // Fresh, mutable tables each call (registerProperties adds to SPECS).
  function build(data) {
    validate(data);
    const SPECS = { relationship: {}, element: {} }, CORE_PROPS = [];
    for (const t of TARGETS) for (const [key, p] of Object.entries(data[t])) SPECS[t][key] = p.kind === 'enum' ? { k: 'enum', v: [...p.values] } : { k: p.kind };
    for (const t of ['relationship', 'element']) for (const [key, p] of Object.entries(data[t])) {
      if (p.group) CORE_PROPS.push({ key, target: t, kind: p.kind, values: p.kind === 'enum' ? [...p.values] : null, group: p.group, doc: p.doc, source: 'designc' });
    }
    return { SPECS, CORE_PROPS };
  }
  const load = () => build(typeof require === 'function' && typeof module === 'object' ? require('./metamodel-data.js') : MetamodelData);
  return { build, validate, load };
})();
if (typeof module !== 'undefined') module.exports = Metamodel;
