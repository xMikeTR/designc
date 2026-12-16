/* designc desktop: the forms where the person does the step by hand (augment-audit B3-B5). Pure, no I/O, dual-loaded:
   <script src="by-hand.js"> in the renderer (after core.js), require('./renderer/by-hand.js') from tests. The dialogs live in app.js
   (askForm); everything that decides what is valid and what is written lives here. The agent drafts only as the other way.

   modelEditFrom(q)            a Grill-me question -> {element, key, value, why} prefill (key/value from suggested_edit when it parses)
   validateModelEdit(f, keys)  [problems]; key must be a d.* property, not d.why itself, and nothing may be empty
   findingDraft({item, learned, means, elements}) -> args for Decisions.draft (a decision with item:), or {errors}
   validateFinding(f)          [problems]
   acceptanceForm(...)         the states and what each needs; validateAcceptance(f, {forbidden}) -> [problems]
   acceptanceYaml(f, {elementPath, forbidden}) -> the file text (never a TODO) */
const ByHand = (() => {
  const Core_ = typeof Core !== 'undefined' ? Core : require('./core.js');
  const REQUIRED_STATES = ['ready', 'loading', 'empty', 'error'];
  const q = s => JSON.stringify(String(s));
  const has = s => s != null && String(s).trim() !== '';

  // ---------------------------------------------------------------- B3: Grill-me answer -> d.* on the element
  // suggested_edit is free text such as "d.availability: 99.9; d.why: payments must stay up". The first d.* pair that is not d.why
  // fills key and value; a d.why pair fills the reason. Anything that does not parse leaves key and value empty for the person.
  function parseSuggested(text) {
    const out = { key: '', value: '', why: '' };
    for (const m of String(text || '').matchAll(/\b(d\.[A-Za-z0-9_.]+)\s*(?::|=)\s*("[^"]*"|'[^']*'|[^;\n]+?)\s*(?=;|\n|,\s*d\.|$)/g)) {
      const v = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
      if (m[1] === 'd.why') { if (!out.why) out.why = v; } else if (!out.key) { out.key = m[1]; out.value = v; }
    }
    return out;
  }
  const whyText = answer => `Chosen by the user.${has(answer) ? ` ${String(answer).trim()}` : ''}`;
  function modelEditFrom(qn) {
    const p = parseSuggested(qn && qn.suggested_edit);
    return { element: (qn && qn.element) || '', key: p.key, value: p.value, why: whyText(qn && qn.answer) };
  }
  function validateModelEdit(f, keys) {
    const out = [];
    if (!has(f.element)) out.push('Pick the element.');
    if (!has(f.key)) out.push('Pick the property to set.');
    else if (!/^d\.[A-Za-z0-9_.]+$/.test(f.key.trim())) out.push('The property must start with d. (for example d.availability).');
    else if (f.key.trim() === 'd.why') out.push('d.why is the reason box below; pick the property it explains.');
    else if (keys && keys.length && !keys.includes(f.key.trim())) out.push(`${f.key.trim()} is not a property designc knows. Pick one from the list.`);
    if (!has(f.value)) out.push('Give the value.');
    if (!has(f.why)) out.push('Give the reason (it is kept as d.why).');
    return out;
  }

  // ---------------------------------------------------------------- B4: a spike's finding
  function validateFinding(f) { return has(f && f.learned) ? [] : ['Say what you learned.']; }
  function findingDraft({ item, learned, means = '', elements = [] }) {
    const errors = validateFinding({ learned });
    if (errors.length) return { errors };
    return { statement: String(learned).trim(), effect: 'accept', binds: elements, resolves: [], rationale: has(means) ? String(means).trim() : `Finding of spike ${item}.`, item };
  }

  // ---------------------------------------------------------------- B5: acceptance by hand
  const slug = s => { const w = String(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean); return w.map((x, i) => i ? x[0].toUpperCase() + x.slice(1) : x[0].toLowerCase() + x.slice(1)).join('') || 'locator'; };
  const stateRows = forbidden => [...REQUIRED_STATES.map(state => ({ state, required: true })), { state: 'forbidden', required: !!forbidden }];
  // f = {id, requirement, element, cases: {state: {given, when, then}}, locators: [{role, name}]}
  function validateAcceptance(f, { forbidden = false, taken = [] } = {}) {
    const out = [], id = String(f.id || '').trim();
    if (!id || id === 'AC-') out.push('Give the criterion an id.');
    else if (!/^[A-Za-z0-9._-]+$/.test(id)) out.push('The id may use letters, digits, ".", "_" and "-".');
    else if (taken.includes(id)) out.push(`${id} is already used.`);
    if (!has(f.requirement)) out.push('Pick the requirement.');
    if (!has(f.element)) out.push('Pick the element.');
    for (const r of stateRows(forbidden)) {
      const c = (f.cases || {})[r.state] || {}, any = has(c.given) || has(c.when) || has(c.then);
      if (!r.required && !any) continue;
      if (!has(c.given)) out.push(`${r.state}: say what is given.`);
      if (!has(c.then)) out.push(`${r.state}: say what must be true then.`);
    }
    const seen = new Set();
    (f.locators || []).forEach((l, i) => {
      const r = has(l.role), n = has(l.name);
      if (!r && !n) return;
      if (!r || !n) return out.push(`Locator ${i + 1}: give both the role and the name.`);
      if (!Core_.LOCATOR_ROLES.includes(l.role)) out.push(`Locator ${i + 1}: ${l.role} is not a role designc knows.`);
      const k = String(l.name).trim().toLowerCase(); if (seen.has(k)) out.push(`Locator ${i + 1}: "${l.name}" is listed twice.`); seen.add(k);
    });
    return out;
  }
  function acceptanceYaml(f, { elementPath, forbidden = false } = {}) {
    const rows = stateRows(forbidden).filter(r => { const c = (f.cases || {})[r.state] || {}; return r.required || has(c.given) || has(c.then); });
    const locs = (f.locators || []).filter(l => has(l.role) && has(l.name));
    const used = new Set(), locKey = l => { let k = slug(l.name), n = 2; while (used.has(k)) k = slug(l.name) + n++; used.add(k); return k; };
    const lines = [`id: ${q(String(f.id).trim())}`, `requirement: ${q(String(f.requirement).trim())}`, `element: ${q(elementPath || f.element)}`, `states: [${rows.map(r => r.state).join(', ')}]`];
    if (locs.length) { lines.push('locators:'); for (const l of locs) lines.push(`  ${locKey(l)}: { role: ${l.role}, name: ${q(String(l.name).trim())} }`); }
    lines.push('cases:');
    for (const r of rows) {
      const c = f.cases[r.state];
      lines.push(`  - state: ${r.state}`, `    given: ${q(String(c.given).trim())}`);
      if (has(c.when)) lines.push(`    when: ${q(String(c.when).trim())}`);
      lines.push(`    then: ${q(String(c.then).trim())}`);
    }
    return lines.join('\n') + '\n';
  }

  return { REQUIRED_STATES, parseSuggested, modelEditFrom, validateModelEdit, whyText, validateFinding, findingDraft, stateRows, validateAcceptance, acceptanceYaml };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ByHand;
