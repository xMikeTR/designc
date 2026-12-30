/* designc desktop: invariants (IC3). Pure, no I/O, dual-loaded like gaps.js: <script src="invariants.js"> in the renderer,
   require('./renderer/invariants.js') from tests.

   invariants.yaml at the registry root holds one list, `invariants:`. Each entry is a taste rule the model owns:
     id         a plain name (INV-003)
     severity   hard (a new breach fails the Factory gate) or soft (advisory)
     why        one line: why the rule exists
     fix        one line: what to do instead
     scope      element ids (elements.json ids; a plain element name also works) the rule covers; empty means every element
     rule       one kind from the CLOSED menu RULES below. It is a name, never rule code: the Factory carries each kind out per
                language, so a new kind is a code change there, and the model stays language-free.
   The list is frozen into the handover as invariants.json (designc.handover.invariants/1) and sits inside the handover id. */
const Invariants = (() => {
  const FILE = 'invariants.yaml';
  const SCHEMA = 'designc.handover.invariants/1';
  // The menu. Keep it in step with the Factory (Factory.Core Invariants.fs): a kind the Factory does not know is refused there.
  const RULES = { 'structured-logging': 'No string-built log calls: a constant message, values as structured fields.' };
  const SEVERITIES = ['hard', 'soft'];
  const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
  // What a value is, for a sentence: never JSON.stringify a value from the file (a cyclic YAML alias would throw).
  const kindOf = v => (v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'object' ? 'a mapping' : `a ${typeof v}`);
  const KEYS = ['id', 'severity', 'why', 'fix', 'scope', 'rule'];
  const text = v => (typeof v === 'string' ? v.trim() : '');
  const scopeOf = e => (e && e.scope == null ? [] : Array.isArray(e && e.scope) ? e.scope.map(s => String(s).trim()) : [String(e.scope).trim()]);

  // The registry file text -> { list, error }. An absent or empty file is an empty list; a file that is not a mapping with a list is an error.
  function parse(fileText, load) {
    // A file that exists but could not be read (refused symlink, permissions) is an error, never "no invariants".
    if (fileText && typeof fileText === 'object' && fileText.unreadable) return { list: [], error: { line: 1, msg: `could not be read (${fileText.unreadable})`, unreadable: true } };
    if (fileText == null || !String(fileText).trim()) return { list: [], error: null };
    let o;
    try { o = load(fileText); } catch (e) { return { list: [], error: { line: (e.mark && e.mark.line + 1) || 1, msg: e.reason || e.message } }; }
    if (o == null) return { list: [], error: null };
    if (typeof o !== 'object' || Array.isArray(o)) return { list: [], error: { line: 1, msg: 'expected a mapping with an invariants: list at the top level' } };
    if (o.invariants == null) return { list: [], error: { line: 1, msg: 'expected an invariants: list (a misspelt key, or invariants: with nothing under it; write invariants: [] for none)' } };
    if (!Array.isArray(o.invariants)) return { list: [], error: { line: 1, msg: 'invariants: must be a list' } };
    return { list: o.invariants.map(e => (e && typeof e === 'object' && !Array.isArray(e) ? { ...e } : e)), error: null };
  }

  // An element is named by its elements.json id (System/Container/Component); a bare name counts only when exactly one element carries it.
  function scopeIndex(elements) {
    const ids = new Set(elements.map(e => e.id)), names = new Map();
    for (const e of elements) names.set(e.name, (names.get(e.name) || 0) + 1);
    return { ids, names };
  }
  // A model's elements as this file wants them: {id: the elements.json id, name}. Shared by the app and the headless gate.
  const elementsOf = model => (model && model.elements ? [...model.elements.values()].map(e => ({ id: model.label(e.id), name: e.name })) : []);

  // Plain sentences, each saying what to change. elements: [{id, name}] of the model (id is the elements.json id).
  function validate(list, { elements = [] } = {}) {
    const out = [], seen = new Set();
    const { ids, names } = scopeIndex(elements);
    (list || []).forEach((e, i) => {
      if (!e || typeof e !== 'object' || Array.isArray(e)) { out.push(`Invariant ${i + 1} is not a mapping.`); return; }
      const id = text(e.id) || `(entry ${i + 1})`;
      if (!text(e.id)) out.push(`Invariant ${i + 1} has no id.`);
      else if (!ID.test(text(e.id))) out.push(`${id}: the id must be a plain name (letters, digits, dot, dash, underscore).`);
      else if (seen.has(text(e.id))) out.push(`${id}: duplicate invariant id.`);
      seen.add(text(e.id));
      if (!SEVERITIES.includes(e.severity)) out.push(`${id}: severity must be hard or soft${e.severity == null ? '' : typeof e.severity === 'string' ? `, not ${JSON.stringify(e.severity)}` : `, got ${kindOf(e.severity)}`}.`);
      if (!text(e.why)) out.push(`${id}: say why the rule exists (one line).`);
      if (!text(e.fix)) out.push(`${id}: say what to do instead (one line).`);
      if (typeof e.rule !== 'string') out.push(`${id}: rule must be a string${e.rule == null ? ' (none given)' : `, got ${kindOf(e.rule)}`}; the menu is ${Object.keys(RULES).join(', ')}.`);
      else if (!Object.prototype.hasOwnProperty.call(RULES, e.rule)) out.push(`${id}: unknown rule ${JSON.stringify(e.rule)}; the menu is ${Object.keys(RULES).join(', ')}.`);
      if (e.scope != null && !Array.isArray(e.scope) && typeof e.scope !== 'string') out.push(`${id}: scope must be a list of element ids.`);
      else for (const s of scopeOf(e)) {
        if (ids.has(s) || names.get(s) === 1) continue;
        out.push(names.get(s) > 1 ? `${id}: scope names ${JSON.stringify(s)}, which more than one element carries; write the System/Container path.` : `${id}: scope names ${JSON.stringify(s)}, which is not an element of the design.`);
      }
      for (const k of Object.keys(e)) if (!KEYS.includes(k)) out.push(`${id}: ${k} is not an invariant field (${KEYS.join(', ')}).`);
    });
    return out;
  }

  // invariants.json: sorted by id, scope as elements.json ids (a plain name is resolved), null when the list is empty.
  function doc(list, { elements = [] } = {}) {
    if (!list || !list.length) return null;
    const { names } = scopeIndex(elements);
    const label = new Map(elements.flatMap(e => [[e.id, e.id], ...(names.get(e.name) === 1 ? [[e.name, e.id]] : [])]));
    const invariants = list.map(e => ({
      id: text(e.id), severity: e.severity, rule: e.rule, why: text(e.why), fix: text(e.fix),
      scope: [...new Set(scopeOf(e).map(s => label.get(s) || s))].sort(),
    })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { schema: SCHEMA, invariants };
  }

  // The file text for a list (the editor writes this), fields in a fixed order.
  function toYaml(list, dump) {
    return dump({ invariants: (list || []).filter(e => e && typeof e === 'object').map(e => ({ id: text(e.id), severity: e.severity, rule: e.rule, why: text(e.why), fix: text(e.fix), scope: scopeOf(e).filter(Boolean) })) }, { lineWidth: 120, noRefs: true });
  }

  // The registry errors of a parsed file against the model, as {path, line, msg}: the parse error, else each validation sentence.
  function registryErrors(parsed, model) {
    if (parsed.error && parsed.error.unreadable) return [{ path: FILE, line: 1, msg: parsed.error.msg, text: `${FILE}: ${parsed.error.msg}` }];
    if (parsed.error) return [{ path: FILE, line: parsed.error.line, msg: parsed.error.msg }];
    return validate(parsed.list, { elements: elementsOf(model) }).map(msg => ({ path: FILE, line: 1, msg, text: `${FILE}: ${msg}` }));
  }

  // The scope text of the form ("A/B, C/D", blank = all) -> a list.
  const splitScope = s => String(s == null ? '' : s).split(/[,\n]/).map(x => x.trim()).filter(Boolean);

  const api = { FILE, SCHEMA, RULES, SEVERITIES, parse, validate, registryErrors, doc, toYaml, splitScope, scopeOf, elementsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
