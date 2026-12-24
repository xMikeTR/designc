/* designc desktop: which UI acceptance cases have a check of their own. Pure, no I/O, dual-loaded like acceptance-draft.js:
   <script src="acceptance-checks.js"> in the renderer (before core-handover.js), require('./renderer/acceptance-checks.js') from tests.
   A case has an own assertion when its `uses` names a locator the criterion declares: the generated spec holds one
   expect(...).toBeVisible() per such name and nothing else. ownUses() is the ONE place that decides this; the spec generator
   (Core.caseTest), the handover data (acceptance-checks.json), the Send off line and the agent/CLI output all call it.
   With no own assertion the generated test is test.fixme (visibly not written), and Playwright skips the whole test, shared
   fixture included, so nothing in it runs. (In a test that does run, the fixture only proves the page runs clean: no console error, no failed
   API call, no serious axe violation. That is not the criterion either.)
   A criterion's `ux` block has its own tests; they never count for a case. Holdout cases are never listed here. */
const AcceptanceChecks = (() => {
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const locs = a => (a && a.locators && typeof a.locators === 'object' && !Array.isArray(a.locators) ? a.locators : {});
  const core = () => (typeof Core !== 'undefined' ? Core : require('./core.js'));
  const ui = () => (typeof Ui !== 'undefined' ? Ui : require('./ui.js'));
  const str = v => (v == null ? '' : String(v));
  const isHoldout = c => !!c && c.holdout === true;

  // The locator names of c.uses that a.locators declares, in order: what the generated test asserts. The count is the case's own assertions.
  const ownUses = (a, c) => (Array.isArray(c && c.uses) ? c.uses : []).filter(u => own(locs(a), u));
  const assertions = (a, c) => ownUses(a, c).length;
  // The names c.uses lists that a.locators does not declare (they assert nothing).
  const undeclared = (a, c) => (Array.isArray(c && c.uses) ? c.uses : []).filter(u => !own(locs(a), u));

  // The cases a handover carries as tests, in file order, each with its place in the file (`at`), its place among the visible cases (`index`)
  // and the test title: the state, or `state (n)` for the nth case of the same state.
  function visibleCases(a) {
    const seen = new Map(), out = [];
    (Array.isArray(a && a.cases) ? a.cases : []).forEach((c, at) => {
      if (!c || !c.state || isHoldout(c)) return;
      const n = (seen.get(c.state) || 0) + 1; seen.set(c.state, n);
      out.push({ c, at, index: out.length, n, state: String(c.state), title: n === 1 ? String(c.state) : `${c.state} (${n})` });
    });
    return out;
  }

  // Checks the generated spec adds from the screen spec (renderer/acceptance-states.js, never written into the criterion file). `plans` is its
  // plan() or absent; they count with the case's own assertions, so a case with either has a check.
  const caseInfo = (plans, a, title) => ((plans && plans[String(a.id)]) || { cases: {} }).cases[title] || {};
  const derived = (plans, a, title) => { const p = plans && plans[String(a.id)], c = p && p.cases[title]; return c ? c.checks.length : 0; };
  const total = (plans, a, v) => assertions(a, v.c) + derived(plans, a, v.title);

  // The data of one criterion's spec: [{index, state, test, assertions}], visible cases only.
  const caseRows = (a, plans) => visibleCases(a).map(v => ({ index: v.index, state: v.state, test: v.title, assertions: total(plans, a, v) }));

  // For designc and agents: the UI criteria of `criteria` with at least one visible case that has no check. A criterion that is still a
  // TODO draft is left to its own block (UI.unfinished), so it is never said twice. Returns
  // [{id, path, element, cases: [{at, index, state, test, assertions, undeclared}], missing: [the cases with 0]}], missing non-empty only.
  // `plans` (AcceptanceStates.plan) adds the checks the generated spec derives from the screen spec; each case then also carries `setup`.
  function report(criteria, plans) {
    const C = core(), out = [];
    for (const a of Array.isArray(criteria) ? criteria : []) {
      if (!a || !a.id || !Array.isArray(a.cases)) continue;
      if (!(C.verifiedBy(a) || []).includes('ui')) continue;
      if (ui().unfinished('acceptance', a)) continue;
      const cases = visibleCases(a).map(v => ({ at: v.at, index: v.index, state: v.state, test: v.title, assertions: total(plans, a, v), undeclared: undeclared(a, v.c), setup: caseInfo(plans, a, v.title).setup || '', note: caseInfo(plans, a, v.title).note || '', why: caseInfo(plans, a, v.title).why || '' }));
      const missing = cases.filter(x => x.assertions === 0);
      if (missing.length) out.push({ id: String(a.id), path: a._path || `acceptance/${a.id}.yaml`, element: a.element == null ? null : String(a.element), cases, missing });
    }
    return out;
  }

  const quoteList = xs => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  // One plain line per criterion.
  function line(r) {
    const names = r.missing.map(m => `'${m.test}'`);
    const bad = [...new Set(r.missing.flatMap(m => m.undeclared))];
    return `${r.id}: ${quoteList(names)} ${names.length === 1 ? 'has' : 'have'} no check yet, so nothing proves ${names.length === 1 ? 'it' : 'them'}.${r.missing.filter(m => m.why).map(m => ` For '${m.test}': ${m.why}.`).join('')}${bad.length ? ` Its uses name ${quoteList(bad)}, which the file does not declare.` : ''}`;
  }
  const lines = rep => rep.map(line);

  // The handover data (docs/handover-acceptance-checks.schema.json): one entry per UI criterion that has a spec, from acceptanceSpecs.
  const SCHEMA = 'designc.handover.acceptance-checks/1';
  const doc = entries => ({ schema: SCHEMA, criteria: entries.slice().sort((x, y) => (x.spec < y.spec ? -1 : x.spec > y.spec ? 1 : 0)) });

  // The criterion file with the named cases' checks filled in. `fill` is {locators: {name: {role, name}}, cases: [{test, uses}]}, where `test` is the
  // title the report gives. Only cases with no check now may change; every named case must end with at least one declared use; an existing
  // locator is never redefined. `dump` writes YAML (the app passes jsyaml.dump); `parse` reads it. Returns {error} or
  // {text, changed: [{test, uses}], added: [locator names], lostComments}.
  function fillText({ text, a, fill, roles, parse, dump, draft }) {
    const have = visibleCases(a), changes = [];
    const want = Array.isArray(fill && fill.cases) ? fill.cases : [];
    if (!want.length) return { error: 'name the cases to fill: cases is empty.' };
    for (const w of want) {
      const v = have.find(x => x.title === str(w && w.test)) || have.find(x => x.state === str(w && w.state) && !w.test && x.n === 1);
      if (!v) return { error: `Case "${str(w && (w.test || w.state))}" is not a case of ${a.id} (its cases: ${have.map(x => x.title).join(', ')}).` };
      if (assertions(a, v.c) > 0) return { error: `Case "${v.title}" of ${a.id} already has a check; this only fills cases with none.` };
      changes.push({ v, uses: Array.isArray(w.uses) ? w.uses.map(str) : [] });
    }
    const current = locs(a), given = fill.locators && typeof fill.locators === 'object' ? draft.locators(fill.locators) : {};
    for (const [k, l] of Object.entries(given)) if (own(current, k) && (current[k].role !== l.role || current[k].name !== l.name)) return { error: `Locator ${k} already exists as ${current[k].role} "${current[k].name}"; do not redefine it. Use another name.` };
    const all = { ...current, ...given };
    const probs = draft.problems({ locators: all, cases: changes.map(x => ({ state: x.v.title, uses: x.uses })), roles, requireUses: true });
    if (probs.length) return { error: probs.join(' ') };
    const doc = parse(text);
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.cases)) return { error: `${a.id} could not be read again to change it.` };
    for (const x of changes) doc.cases[x.v.at].uses = x.uses;
    doc.locators = all;
    const added = Object.keys(given).filter(k => !own(current, k));
    return { text: dump(doc), changed: changes.map(x => ({ test: x.v.title, uses: x.uses })), added, lostComments: /^\s*#/m.test(text) };
  }

  return { SCHEMA, derived, ownUses, assertions, undeclared, visibleCases, caseRows, report, line, lines, doc, fillText };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AcceptanceChecks;
