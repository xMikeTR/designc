/* designc desktop: filling in the missing checks of UI acceptance cases with the agent (renderer/acceptance-checks.js says which).
   Classic script in the renderer after agent.js, sharing its global scope (A, AG, host, esc, toast, grillInPanel...).
   draftChecks() is the one click: it asks the agent to fill exactly the cases with no check. The agent answers with mint_acceptance
   and `criterion` set (agent.js hands it to fillChecks), which shows a card with the changed cases; the person approves it, and only
   then is the criterion file written. Nobody edits the YAML by hand. */
async function fillChecks(a, S) {
  const crit = (A.acceptance || []).find(x => String(x.id) === String(a.criterion));
  if (!crit) return { error: `No acceptance criterion ${a.criterion}. Read get_gate: acceptance_without_checks names them.` };
  if (!(Core.verifiedBy(crit) || []).includes('ui')) return { error: `${crit.id} is not verified by ui: it has no generated screen test to fill.` };
  if (Ui.unfinished('acceptance', crit)) return { error: `${crit.id} is still a TODO draft: finish it first (its own step), then fill its checks.` };
  const text = (typeof textOf === 'function' ? textOf(crit._path) : null) ?? crit._text;
  const cases = (Array.isArray(a.cases) ? a.cases : []).map(c => ({ test: c && (c.test || c.state), uses: c && c.uses }));
  const r = AcceptanceChecks.fillText({ text, a: crit, fill: { locators: a.locators, cases }, roles: Core.LOCATOR_ROLES, parse: jsyaml.load, dump: o => jsyaml.dump(o, { lineWidth: -1, noRefs: true }), draft: AcceptanceDraft });
  if (r.error) return { error: r.error };
  const path = crit._path;
  const list = r.changed.map(x => `<li><b>${esc(x.test)}</b>: shows ${esc(x.uses.join(', '))}</li>`).join('');
  const note = `<div class="note">Fills the checks of ${esc(String(r.changed.length))} case${r.changed.length === 1 ? '' : 's'} of ${esc(crit.id)}; every other case is left as it is. Each name in uses becomes one visibility assertion in the generated test. ${r.added.length ? `New locators: ${esc(r.added.join(', '))}: check each role and name against what the screen shows. ` : ''}${r.lostComments ? 'Comments in the file are not kept when it is rewritten.' : ''}</div>`;
  return { files: [{ path, text: r.text }], title: `Fill the checks of ${crit.id}`, detail: r.changed.map(x => x.test).join(', '), preview: `${note}<ul>${list}</ul><pre class="yamlprev">${esc(r.text)}</pre>`,
    apply: async () => { AG.approved.set(path, Date.now()); await host.write(path, r.text); await loadRegistry(); recompile(); renderAll(); return `Wrote the checks of ${r.changed.map(x => x.test).join(', ')} into ${path}.`; } };
}

// What the generated spec adds from the approved screen specs (renderer/acceptance-states.js): the page state each case is opened in, and the checks the screen spec itself gives.
// The approved previews' accessibility trees a derived check may come from: only for screens whose approval is current (renderer/acceptance-trees.js).
const approvedTrees = () => (A.ui ? AcceptanceTrees.usable({ ui: A.ui, ledger: A.ledger, texts: A.ui.trees }) : {});
const acceptancePlans = () => AcceptanceStates.plan({ model: A.model, criteria: A.acceptance, specs: (A.ui && A.ui.specs) || [], trees: approvedTrees() });

// The criteria of these requirements that have a case with no check: the one report the Send off row and the work item card both show.
const uncheckedFor = reqs => { const ids = new Set([...reqs].map(String)); return AcceptanceChecks.report((A.acceptance || []).filter(a => ids.has(String(a.requirement))), acceptancePlans()); };
// The line on a work item's card (never blocks): which of its criteria have a case that nothing proves yet.
function uncheckedLine(it, state) {
  if (state === 'done') return '';
  const un = uncheckedFor(Work.reqs(it));
  return un.length ? `<div class="note" data-unchecked>${un.map(x => `<div data-check-criterion="${esc(x.id)}">${esc(AcceptanceChecks.line(x))}</div>`).join('')}</div>` : '';
}

// The one click: ask the agent for exactly the cases with no check. ids limits it to some criteria; none means every criterion shown.
function draftChecks(ids) {
  const rep = AcceptanceChecks.report(A.acceptance, acceptancePlans()).filter(r => !ids || ids.includes(r.id));
  if (!rep.length) return;
  const text = `Fill the missing checks of these UI acceptance cases. A case with no check has no locator in its uses, so the generated test is skipped and nothing proves it. Where a case lists a page state, the generated test already puts the page in that state before it opens (the data source is held open, answers 500 or answers its data, from the approved screen spec): choose locators for what shows once the page is in it, and do not describe how to reach it. A case that says its state is not set up is opened as the page is, so only name what shows straight after opening, or say it cannot be checked that way. For each criterion: read its requirement (read_import_page when a page was imported, and the model), choose the locators the screen shows for that state (role and accessible name; never invent a control the requirement does not mention), then call mint_acceptance with criterion set to its id, locators for the new ones, and cases: [{state, uses}] for ONLY the cases listed (add test when the title is like "ready (2)"). Existing locators and cases that already have a check are never changed. If the requirement does not say what shows for a state, say so and ask the person instead of guessing.\n${rep.map(r => `- ${r.id}: ${r.missing.map(m => m.test + (m.setup ? ` (page state set up: ${m.setup}${m.why ? `; no check could be taken from the approved picture: ${m.why}` : ''})` : m.note ? ` (${m.note})` : '')).join(', ')}`).join('\n')}`;
  if (!grillInPanel(text, ['acceptance-and-scenarios'])) toast('Drafting the checks needs an agent: add an ACP agent or set llm in designc.json.', 'warning');
}
