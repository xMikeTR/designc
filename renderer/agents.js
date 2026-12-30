/* designc desktop: which agent a folder gets. Pure, no I/O, no dependencies.
   Dual-load like renderer/policy.js: <script src="agents.js"> in the renderer, require('./renderer/agents.js') from main.js, skills.js and tests.
   There is one agent per folder kind, chosen by the app, never by the person. Its tools are the union of what the old
   per-job roles had; the `agents.<role>` keys of designc.json still count (see ROLE_BASE and MERGES). The steps for one job are skills (skills/). */
const Agents = (() => {
  const READ = ['read_model', 'get_findings', 'get_gate', 'list_decisions', 'read_registry_file', 'get_code_map', 'search_codebase', 'read_code', 'get_telemetry', 'get_forecast', 'list_runs', 'explain_run'];
  const NO_TELEMETRY = READ.filter(t => t !== 'get_telemetry');
  // What the UI work reads: the specs, the pinned pack and the code's UI graph. Never ui/holdout/ (policy.js).
  const UI_READ = ['read_ui_spec', 'read_ui_spec_schema', 'read_ui_pack', 'get_ui_graph'];
  const LOAD_SKILL = 'load_skill';

  // The tool lists the old roles had. They are no longer chosen by anyone; they stay because designc.json `agents.<role>` is keyed by them.
  const ROLE_BASE = {
    architect: { allow: [...READ, ...UI_READ], ask: ['propose_model_edit', 'mint_decision', 'write_check', 'set_check', 'move_check_to_model'] },
    grill: { allow: [...NO_TELEMETRY, 'read_import_page', 'read_parity', 'p_ai_help', ...UI_READ], ask: ['p_ai_draft', 'p_ai_verify', 'p_ai_guide', 'p_ai_save', 'propose_model_edit', 'propose_requirement_draft', 'mint_decision', 'mint_acceptance', 'record_model_gap', 'map_requirement', 'propose_landing', 'review_landing', 'mint_test_scenarios', 'fill_repro_scenario', 'mint_quality_scenario', 'propose_parity_cover', 'write_check', 'set_check', 'move_check_to_model', 'propose_cause'] },
    tutor: { allow: [...NO_TELEMETRY, ...UI_READ], ask: [] },
    compose: { allow: [...NO_TELEMETRY, 'read_parity', ...UI_READ, 'draft_legacy', 'edit_mockup'], ask: ['mint_ui_spec', 'add_pack_component', 'add_pack_template', 'request_preview', 'propose_preview_file'] },
    catalogue: { allow: [...NO_TELEMETRY, ...UI_READ], ask: ['mint_ui_component', 'mint_ui_template', 'request_preview'] },
    analyst: { allow: [...READ, 'list_reviews', 'get_system3'], ask: ['mint_proposal', 'group_reviews', 'draft_eval_task'] },
    researcher: { allow: ['read_study'], ask: ['add_source', 'add_finding', 'answer_question'] },
  };
  // The scopes: a project folder (also a domain pack folder), a UI pack folder, a study notebook, and the Analyst's own conversation in Improve.
  // Each lists the old roles whose tools and settings it merges, in the fixed order the model fallback reads them.
  const MERGES = { project: ['architect', 'grill', 'tutor', 'compose'], ui: ['catalogue', 'tutor'], study: ['researcher'], analyst: ['analyst'] };
  const SCOPES = Object.keys(MERGES);
  // Skills (skills/<name>/SKILL.md) each scope lists. A skill grants nothing: tools and approval cards depend on the scope only.
  const SKILLS = {
    project: ['shape-model', 'grill-me', 'requirement-landing', 'acceptance-and-scenarios', 'draft-requirement', 'diagnose-parity', 'compose-screen', 'generate-p', 'explain-design'],
    ui: ['ui-pack', 'explain-design'],
    study: ['study-research'],
    analyst: ['review-past-runs'],
  };

  // The scope of a folder kind ('ui', 'study', anything else is a project) and the conversation (the Analyst is only ever opened by Improve's buttons).
  const scope = (kind, analyst) => kind === 'study' ? 'study' : analyst ? 'analyst' : kind === 'ui' ? 'ui' : 'project';
  // What the ledger and telemetry record as the agent's role and system.
  const ledgerRole = s => s === 'study' ? 'researcher' : s === 'analyst' ? 'analyst' : 'design';
  const system = s => s === 'analyst' ? 'S4' : 'S1';

  const uniq = a => [...new Set(a)];
  const list = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : null;
  // The tool policy of a scope: {allow, ask, deny, extra}. `agentsCfg` is designc.json `agents`.
  // - the allow and ask lists of every merged old role are joined; a role's own allow/ask in settings replaces that role's list first;
  // - `design` (new) may replace the joined allow/ask for a project or UI pack folder;
  // - deny is the join of the deny of `design` and every merged role: deny wins, so a tool an old role denied is denied for the whole agent;
  // - instructions of `design` and of every merged role are appended to the prompt (extra).
  function config(sc, agentsCfg) {
    const s = (agentsCfg && typeof agentsCfg === 'object') ? agentsCfg : {};
    const design = sc === 'project' || sc === 'ui' ? (s.design || {}) : {};
    let allow = [], ask = [], deny = [...(list(design.deny) || [])];
    const extra = [];
    if (typeof design.instructions === 'string' && design.instructions) extra.push(design.instructions);
    for (const role of MERGES[sc]) {
      const o = s[role] || {};
      allow.push(...(list(o.allow) || ROLE_BASE[role].allow)); ask.push(...(list(o.ask) || ROLE_BASE[role].ask)); deny.push(...(list(o.deny) || []));
      if (typeof o.instructions === 'string' && o.instructions) extra.push(o.instructions);
    }
    if (list(design.allow)) allow = design.allow.slice();
    if (list(design.ask)) ask = design.ask.slice();
    return { allow: uniq([...allow, LOAD_SKILL]), ask: uniq(ask), deny: uniq(deny), extra: extra.join('\n') };
  }
  // The model override a scope reads from designc.json `agents`, with where it came from: `design` first, then the old roles in MERGES order.
  // null when none sets one (the picker's llm.model applies). The Analyst reads only its own.
  function modelOverride(sc, agentsCfg) {
    const s = (agentsCfg && typeof agentsCfg === 'object') ? agentsCfg : {};
    for (const key of [...(sc === 'project' || sc === 'ui' ? ['design'] : []), ...MERGES[sc]]) {
      const m = s[key] && s[key].model;
      if (typeof m === 'string' && m.trim()) return { model: m.trim(), from: key };
    }
    return null;
  }

  // The tools of a scope as a set (for tests and for the skills check).
  const tools = (sc, agentsCfg) => { const c = config(sc, agentsCfg); return uniq([...c.allow, ...c.ask]).filter(t => !c.deny.includes(t)); };
  // Every tool name any scope can have.
  const ALL_TOOLS = uniq([...Object.values(ROLE_BASE).flatMap(r => [...r.allow, ...r.ask]), LOAD_SKILL]);

  // The skills block of the prompt, from [{name, description}].
  function skillsBlock(skills) {
    if (!skills || !skills.length) return '';
    return `Skills: each is the steps for one kind of job. Before you start a job one of them covers, call load_skill with its name and follow it; a message that starts with [skill: name] already carries that skill. Several jobs can follow one another in this conversation: load the next skill when the person moves on.\n${skills.map(s => `- ${s.name}: ${s.description}`).join('\n')}`;
  }
  // The skill a button loads together with its request: shown to the model, not to the person.
  const skillMessage = (skills, text) => (skills || []).map(s => `[skill: ${s.name}]\n${s.body}`).join('\n\n') + ((skills || []).length ? '\n\n---\n' : '') + text;

  // A short mixed list for an empty chat, fitted to the folder and the view. Plain actions, no role names.
  function starters(sc, view) {
    if (sc === 'study') return ['Research this topic: find two or three exemplar repositories and what they do well and badly', 'Answer my open questions from the sources', 'What are the bad parts of the patterns found so far?'];
    if (sc === 'analyst') return ['What should change in the factory given the recent escapes?', 'Which lint rule would have caught the most failed runs?', 'Is any rule noisy enough to reconsider?'];
    if (sc === 'ui') return ['Add a manifest for the component in this file', 'Which components in the library have no manifest yet?', 'Propose a template for a list and detail screen'];
    const first = view === 'codemap' ? 'Compare the code map with the design and propose edits for the drift' : 'Why is the gate blocked, and what are my options?';
    return [first, 'Grill me on this design', 'Compose the spec for the screen I have open', 'Explain the findings on my model as if I were new to this'];
  }
  return { READ, UI_READ, LOAD_SKILL, ROLE_BASE, MERGES, SCOPES, SKILLS, scope, ledgerRole, system, config, modelOverride, tools, ALL_TOOLS, skillsBlock, skillMessage, starters };
})();
if (typeof module !== 'undefined') module.exports = Agents;
