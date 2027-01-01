/* designc metamodel: builds the d.* property tables from metamodel/designc.yaml (via the generated metamodel-data.js).
   One source for core.js SPECS (the checker) and canvas/vocabulary.js CORE_PROPS (the inspector).
   Dual-load like renderer/domain.js: <script src="metamodel-data.js"> then <script src="metamodel.js"> before core.js in the
   renderer (global `Metamodel`), require() in Node. A malformed entry throws at load, naming the file, target, key and field. */
const Metamodel = (() => {
  const FILE = 'metamodel/designc.yaml';
  const TARGETS = ['element', 'relationship']; // CORE_PROPS lists relationships first, as the inspector always did
  const KINDS = ['enum', 'int', 'float', 'list', 'str', 'suppress', 'schedule', 'window', 'range', 'peak'];
  const FIELDS = ['kind', 'values', 'group', 'doc', 'principle', 'note', 'handover'];
  const REF_TARGETS = ['element', 'requirement', 'decision', 'work', 'feature', 'screen', 'acceptance', 'test_scenario', 'parity_scenario', 'aggregate', 'operation', 'event'];
  const REF_FIELDS = ['record', 'dir', 'field', 'target', 'list', 'by', 'when', 'unless', 'lint', 'rewrite', 'note'];
  const KIND_FIELDS = ['label', 'rule', 'infer', 'params'];
  const INFER_FIELDS = ['label', 'pattern', 'prop', 'unless', 'needs', 'person', 'default'];
  const PARAM_FIELDS = ['min', 'max', 'step', 'unit', 'default', 'label', 'model', 'options'];
  const bad = (where, msg) => { throw new Error(`${FILE}: ${where}: ${msg}`); };
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);

  function validate(data) {
    if (!isObj(data)) bad('(file)', 'expected a map with "element" and "relationship"');
    for (const k of Object.keys(data)) if (!TARGETS.includes(k) && k !== 'refs' && k !== 'kinds') bad(k, `unknown top-level key "${k}" (expected element, relationship, refs or kinds)`);
    validateRefs(data.refs);
    validateKinds(data.kinds);
    for (const t of TARGETS) {
      if (!isObj(data[t])) bad(t, 'missing or not a map of properties');
      for (const [key, p] of Object.entries(data[t])) {
        const where = `${t} ${key}`;
        if (!/^d\.[a-z][a-z0-9._]*$/.test(key)) bad(where, `"${key}" is not a d.* property name`);
        if (!isObj(p)) bad(where, 'expected a map (kind, values, ...)');
        for (const f of Object.keys(p)) if (!FIELDS.includes(f)) bad(where, `unknown field "${f}" (expected ${FIELDS.join(', ')})`);
        if (!KINDS.includes(p.kind)) bad(where, `field "kind" must be one of ${KINDS.join(' | ')}, got ${JSON.stringify(p.kind)}`);
        if (p.kind === 'enum') { if (!Array.isArray(p.values) || !p.values.length || p.values.some(v => typeof v !== 'string')) bad(where, 'field "values" must be a non-empty list of strings for an enum'); }
        else if ('values' in p) bad(where, 'field "values" is only for kind enum');
        if (('group' in p) !== ('doc' in p)) bad(where, 'fields "group" and "doc" go together (both or neither)');
        for (const f of ['group', 'doc', 'note']) if (f in p && (typeof p[f] !== 'string' || !p[f])) bad(where, `field "${f}" must be a non-empty string`);
        if ('principle' in p && p.principle !== true) bad(where, 'field "principle" must be true when present');
        if ('handover' in p && typeof p.handover !== 'boolean') bad(where, 'field "handover" must be true or false');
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

  // kinds: the optional runtime kind table (Play and renderer/runtime/). Shape only here; the rule and converter names are checked
  // against their registries by renderer/runtime/kinds.js, which owns them.
  function validateKinds(kinds) {
    if (kinds === undefined) return;
    if (!isObj(kinds)) bad('kinds', 'expected a map of kind name to definition');
    for (const [name, k] of Object.entries(kinds)) {
      const where = `kinds ${name}`;
      if (!/^[a-z][a-z0-9]*$/.test(name)) bad(where, `"${name}" is not a kind name (lower case letters and digits)`);
      if (!isObj(k)) bad(where, 'expected a map (label, rule, infer, params)');
      for (const f of Object.keys(k)) if (!KIND_FIELDS.includes(f)) bad(where, `unknown field "${f}" (expected ${KIND_FIELDS.join(', ')})`);
      for (const f of ['label', 'rule']) if (typeof k[f] !== 'string' || !k[f]) bad(where, `field "${f}" must be a non-empty string`);
      if (!isObj(k.params)) bad(where, 'field "params" must be a map of parameters');
      if (k.infer !== undefined) {
        if (!isObj(k.infer)) bad(where, 'field "infer" must be a map');
        for (const f of Object.keys(k.infer)) if (!INFER_FIELDS.includes(f)) bad(where, `infer: unknown field "${f}" (expected ${INFER_FIELDS.join(', ')})`);
        if (k.infer.pattern !== undefined) { try { new RegExp(k.infer.pattern, 'i'); } catch (e) { bad(where, `infer: pattern is not a regular expression: ${e.message}`); } }
        if (k.infer.prop !== undefined && (!isObj(k.infer.prop) || Object.keys(k.infer.prop).length !== 1)) bad(where, 'infer: "prop" must be a one-key map such as {d.store: yes}');
      }
      for (const [pk, p] of Object.entries(k.params)) {
        const pw = `${where} param ${pk}`;
        if (!isObj(p)) bad(pw, 'expected a map (min, max, step, unit, default, label)');
        for (const f of Object.keys(p)) if (!PARAM_FIELDS.includes(f)) bad(pw, `unknown field "${f}" (expected ${PARAM_FIELDS.join(', ')})`);
        for (const f of ['min', 'max', 'step', 'default']) if (typeof p[f] !== 'number') bad(pw, `field "${f}" must be a number`);
        if (typeof p.unit !== 'string') bad(pw, 'field "unit" must be a string (empty when there is none)');
        if (typeof p.label !== 'string' || !p.label) bad(pw, 'field "label" must be a non-empty string');
        if (p.min > p.max || p.default < p.min || p.default > p.max) bad(pw, 'needs min <= default <= max');
        if (p.model !== undefined && (!isObj(p.model) || typeof p.model.prop !== 'string' || typeof p.model.map !== 'string')) bad(pw, 'field "model" must be {prop, map}');
        if (p.options !== undefined && (!Array.isArray(p.options) || !p.options.every(isObj))) bad(pw, 'field "options" must be a list of maps');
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
    const REFS = (data.refs || []).map(r => ({ list: false, by: r.target === 'element' ? 'any' : null, lint: 'gate', rewrite: true, ...r }));
    const KINDS = JSON.parse(JSON.stringify(data.kinds || {}));
    // The relationship properties a handover carries (relationships.json), in file order.
    const HANDOVER = Object.entries(data.relationship).filter(([, p]) => p.handover === true).map(([key]) => key);
    return { SPECS, CORE_PROPS, REFS, KINDS, HANDOVER };
  }
  const load = () => build(typeof require === 'function' && typeof module === 'object' ? require('./metamodel-data.js') : MetamodelData);
  return { build, validate, load };
})();
if (typeof module !== 'undefined') module.exports = Metamodel;
