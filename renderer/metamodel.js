/* designc metamodel: builds the d.* property tables from metamodel/designc.yaml (via the generated metamodel-data.js).
   One source for core.js SPECS (the checker) and canvas/vocabulary.js CORE_PROPS (the inspector).
   Dual-load like renderer/domain.js: <script src="metamodel-data.js"> then <script src="metamodel.js"> before core.js in the
   renderer (global `Metamodel`), require() in Node. A malformed entry throws at load, naming the file, target, key and field. */
const Metamodel = (() => {
  const FILE = 'metamodel/designc.yaml';
  const TARGETS = ['element', 'relationship']; // CORE_PROPS lists relationships first, as the inspector always did
  const KINDS = ['enum', 'int', 'float', 'list', 'str', 'suppress'];
  const FIELDS = ['kind', 'values', 'group', 'doc', 'principle', 'note'];
  const REF_TARGETS = ['element', 'requirement', 'decision', 'work', 'feature', 'screen', 'acceptance', 'test_scenario', 'parity_scenario', 'aggregate', 'operation', 'event'];
  const REF_FIELDS = ['record', 'dir', 'field', 'target', 'list', 'by', 'when', 'unless', 'lint', 'rewrite', 'note'];
  const bad = (where, msg) => { throw new Error(`${FILE}: ${where}: ${msg}`); };
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);

  function validate(data) {
    if (!isObj(data)) bad('(file)', 'expected a map with "element" and "relationship"');
    for (const k of Object.keys(data)) if (!TARGETS.includes(k) && k !== 'refs') bad(k, `unknown top-level key "${k}" (expected element, relationship or refs)`);
    validateRefs(data.refs);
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

  // refs: the optional inventory of record fields that name an element or another record (MM2). A bad entry throws, naming it.
  function validateRefs(refs) {
    if (refs === undefined) return;
    if (!Array.isArray(refs)) bad('refs', 'expected a list of entries');
    const seen = new Set();
    refs.forEach((r, i) => {
      const where = `refs[${i}]${isObj(r) && r.record ? ` ${r.record}.${r.field}` : ''}`;
      if (!isObj(r)) bad(where, 'expected a map (record, dir, field, target, ...)');
      for (const f of Object.keys(r)) if (!REF_FIELDS.includes(f)) bad(where, `unknown field "${f}" (expected ${REF_FIELDS.join(', ')})`);
      for (const f of ['record', 'dir', 'field']) if (typeof r[f] !== 'string' || !r[f]) bad(where, `field "${f}" must be a non-empty string`);
      if (!REF_TARGETS.includes(r.target)) bad(where, `field "target" must be one of ${REF_TARGETS.join(' | ')}, got ${JSON.stringify(r.target)}`);
      if ('list' in r && typeof r.list !== 'boolean') bad(where, 'field "list" must be true or false');
      if ('rewrite' in r && typeof r.rewrite !== 'boolean') bad(where, 'field "rewrite" must be true or false');
      if ('by' in r && (r.target !== 'element' || !['name', 'any'].includes(r.by))) bad(where, 'field "by" is name or any, and only for an element target');
      if ('lint' in r && !['gate', 'warn', 'existing', 'off'].includes(r.lint)) bad(where, 'field "lint" must be gate, warn, existing or off');
      if ((r.lint === 'existing' || r.lint === 'off') && !r.note) bad(where, `field "note" is required when lint is ${r.lint} (say what checks it, or why not)`);
      for (const f of ['when', 'unless']) if (f in r && (!isObj(r[f]) || Object.keys(r[f]).length !== 1)) bad(where, `field "${f}" must be a one-key map such as {kind: business}`);
      const key = `${r.record}|${r.field}|${r.target}|${JSON.stringify(r.when || null)}|${JSON.stringify(r.unless || null)}`;
      if (seen.has(key)) bad(where, 'listed twice');
      seen.add(key);
    });
  }

  // Fresh, mutable tables each call (registerProperties adds to SPECS).
  function build(data) {
    validate(data);
    const SPECS = { relationship: {}, element: {} }, CORE_PROPS = [];
    for (const t of TARGETS) for (const [key, p] of Object.entries(data[t])) SPECS[t][key] = p.kind === 'enum' ? { k: 'enum', v: [...p.values] } : { k: p.kind };
    for (const t of ['relationship', 'element']) for (const [key, p] of Object.entries(data[t])) {
      if (p.group) CORE_PROPS.push({ key, target: t, kind: p.kind, values: p.kind === 'enum' ? [...p.values] : null, group: p.group, doc: p.doc, source: 'designc' });
    }
    const REFS = (data.refs || []).map(r => ({ list: false, by: r.target === 'element' ? 'any' : null, lint: 'gate', rewrite: true, ...r }));
    return { SPECS, CORE_PROPS, REFS };
  }
  const load = () => build(typeof require === 'function' && typeof module === 'object' ? require('./metamodel-data.js') : MetamodelData);
  return { build, validate, load };
})();
if (typeof module !== 'undefined') module.exports = Metamodel;
