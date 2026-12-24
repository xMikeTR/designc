/* designc desktop: what an agent may put in a drafted acceptance criterion beyond states and cases. Pure, no I/O, dual-loaded
   like test-scenarios.js: <script src="acceptance-draft.js"> in the renderer, require('./renderer/acceptance-draft.js') from tests.
   Locators ({name: {role, name}}) and each case's `uses` are what turn the generated Playwright spec from comments into
   assertions (Core.acceptanceSpecs: one expect(...).toBeVisible() per used locator). An agent drafts them from the requirement
   page or its images; a person reviews them on the card. `source_image` records which image and region a case came from.
   The checks here are the same the gate makes on the file (Core.acceptanceClauses), run before the card is shown. */
const AcceptanceDraft = (() => {
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => typeof v === 'string' && v.trim() !== '';
  const KEY = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
  const q = v => JSON.stringify(String(v));

  // The drafted locators, trimmed; {} when none.
  function locators(raw) {
    if (!isObj(raw)) return {};
    const out = {};
    for (const [k, l] of Object.entries(raw)) if (isObj(l)) out[k] = { role: String(l.role || '').trim(), name: String(l.name || '').trim() };
    return out;
  }

  // Every reason the draft is refused, as sentences; [] when it may be shown. roles: Core.LOCATOR_ROLES. images: the page's
  // image names when a case cites one (null when none does; [] when the page has none or could not be read).
  function problems({ locators: raw, cases = [], roles = [], images = null, requireUses = false }) {
    const out = [];
    if (raw != null && !isObj(raw)) out.push('locators must map a name to {role, name}.');
    const locs = locators(raw);
    for (const [k, l] of Object.entries(locs)) {
      if (!KEY.test(k)) out.push(`Locator name "${k}" must start with a letter and use letters, digits, "_" or "-".`);
      if (!roles.includes(l.role)) out.push(`Locator ${k}: role "${l.role}" is not one of ${roles.join(', ')}.`);
      if (!str(l.name)) out.push(`Locator ${k}: give the accessible name the screen shows.`);
    }
    cases.forEach((c, i) => {
      if (!c) return;
      if (c.uses != null && !(Array.isArray(c.uses) && c.uses.every(str))) out.push(`Case ${i + 1}: uses must list locator names.`);
      for (const u of Array.isArray(c.uses) ? c.uses : []) if (str(u) && !Object.prototype.hasOwnProperty.call(locs, u)) out.push(`Case ${i + 1} (${c.state}) uses locator "${u}", which is not in locators.`);
      if (requireUses && !(Array.isArray(c.uses) && c.uses.some(u => str(u) && Object.prototype.hasOwnProperty.call(locs, u)))) out.push(`Case ${i + 1} (${c.state}) needs uses: name at least one locator it shows.`);
      if (c.image != null) {
        if (!isObj(c.image) || !str(c.image.file) || !str(c.image.region)) out.push(`Case ${i + 1}: image needs file and region.`);
        else if (!Array.isArray(images) || !images.includes(c.image.file)) out.push(`Case ${i + 1}: "${c.image.file}" is not an image of the requirement page${Array.isArray(images) && images.length ? ` (its images: ${images.join(', ')})` : ' (it has none, or its page cannot be read: choose the import folder first)'}.`);
      }
    });
    return out;
  }

  // The `locators:` block of the file: `locators: {}` when none, else one flow mapping per line, in the order given.
  function locatorsYaml(locs) {
    const e = Object.entries(locs || {});
    return e.length ? `locators:\n${e.map(([k, l]) => `  ${k}: { role: ${l.role}, name: ${q(l.name)} }`).join('\n')}` : 'locators: {}';
  }

  // A case's extra lines after `then:` (uses, source_image), each starting with a newline; '' when none.
  function caseExtras(c) {
    let s = '';
    if (Array.isArray(c.uses) && c.uses.length) s += `\n    uses: [${c.uses.map(u => String(u)).join(', ')}]`;
    if (isObj(c.image) && str(c.image.file)) s += `\n    source_image: { file: ${q(c.image.file)}, region: ${q(c.image.region)} }`;
    return s;
  }

  // The element a drafted criterion is about when the agent did not name one. Candidates are the elements of the work
  // items (the caller passes the open ones) that cover the requirement; with none, the requirement's own elements. One
  // candidate is the default; none or several is an error naming the choices (never a guess). Returns {element} or {error}.
  function pickElement({ requirement, items = [], requirements = [] }) {
    const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map(String);
    let c = [...new Set(items.filter(i => i && list(i.requirement).includes(String(requirement))).flatMap(i => list(i.elements)))];
    if (!c.length) { const r = requirements.find(x => x && x.id === requirement); c = [...new Set(list(r && r.elements))]; }
    if (c.length === 1) return { element: c[0] };
    if (!c.length) return { error: `element is required: name the element this criterion is about (its elements.json id). No work item or element is in scope for requirement ${requirement}.` };
    return { error: `element is required and requirement ${requirement} has more than one in scope. Set element to one of: ${c.join(', ')}.` };
  }

  return { pickElement, problems, locators, locatorsYaml, caseExtras };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AcceptanceDraft;
