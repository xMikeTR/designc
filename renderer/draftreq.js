/* designc desktop: R5, "Draft this requirement". Pure, no I/O, no dependencies. Dual-load like renderer/factorycheck.js.
   The agent proposes one change set for a requirement with propose_requirement_draft: parts of four kinds, each one the
   arguments of a tool that already exists (model_edit = propose_model_edit, acceptance = mint_acceptance, scenarios =
   mint_test_scenarios, check = write_check). This file holds what needs no app state: reading the shape, the order parts are
   applied in, the overlay (the registry as it would be), what the gate says new about it, the per-part decisions and the apply
   loop that stops at the first failure. renderer/agent.js does the validating (the writers) and the writing. */
const DraftReq = (() => {
  const UT = typeof Untrusted !== 'undefined' ? Untrusted : require('./untrusted.js');
  // Apply order is model -> acceptance -> scenarios -> checks: each part may name something an earlier kind created.
  const KINDS = {
    model_edit: { tool: 'propose_model_edit', order: 0, label: 'Model edit' },
    acceptance: { tool: 'mint_acceptance', order: 1, label: 'Acceptance criterion' },
    scenarios: { tool: 'mint_test_scenarios', order: 2, label: 'Test scenarios' },
    check: { tool: 'write_check', order: 3, label: 'Decision check' },
  };
  const MAX_PARTS = 12;
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

  // The tool call's arguments -> {requirement, parts: [{n, kind, tool, args}]} (n = the 1-based place in what the agent sent) or {error}.
  // A part is {kind, ...arguments of its tool}. acceptance and scenarios take the draft's requirement; naming another is an error.
  function shape(a) {
    if (!isObj(a)) return { error: 'Give requirement and parts.' };
    const requirement = a.requirement == null ? '' : String(a.requirement).trim();
    if (!requirement) return { error: 'requirement is missing: the id of the imported requirement this draft is for.' };
    if (!Array.isArray(a.parts) || !a.parts.length) return { error: 'parts is empty. Give at least one part: model_edit, acceptance, scenarios or check.' };
    if (a.parts.length > MAX_PARTS) return { error: `parts has ${a.parts.length} entries; send at most ${MAX_PARTS} so one person can review them in one sitting.` };
    const parts = [];
    for (let i = 0; i < a.parts.length; i++) {
      const p = a.parts[i], n = i + 1;
      if (!isObj(p)) return { error: `Part ${n} must be an object with a kind.` };
      const k = KINDS[p.kind];
      if (!k) return { error: `Part ${n}: kind must be one of ${Object.keys(KINDS).join(', ')}.` };
      const { kind, ...args } = p;
      if (kind === 'acceptance' || kind === 'scenarios') {
        if (args.requirement != null && String(args.requirement) !== requirement) return { error: `Part ${n} (${kind}) names requirement ${args.requirement}, but this draft is for ${requirement}. One draft is one requirement.` };
        args.requirement = requirement;
      }
      parts.push({ n, kind, tool: k.tool, args });
    }
    return { requirement, parts };
  }
  const label = kind => (KINDS[kind] || {}).label || kind;
  // Stable: kinds in apply order, each kind in the order the agent sent.
  const ordered = parts => parts.map((p, i) => [p, i]).sort((x, y) => (KINDS[x[0].kind].order - KINDS[y[0].kind].order) || (x[1] - y[1])).map(x => x[0]);

  // ---- overlay: the registry as it would be after the parts are applied.
  // files with `extra` laid over them: same path replaces, a new path is added.
  function merged(files, extra) {
    if (!extra || !extra.length) return files;
    const by = new Map(files.map(f => [f.path, f]));
    for (const f of extra) by.set(f.path, { path: f.path, text: f.text });
    return [...by.values()];
  }
  // One YAML file as the registry loads it (renderer/app.js loadYamlDir): the mapping plus id, _path and _text. {error} when it is not a mapping.
  function record(file, load) {
    let o;
    try { o = load(file.text) || {}; } catch (e) { return { error: `${file.path}: ${e.reason || e.message}` }; }
    if (!isObj(o)) return { error: `${file.path}: expected a mapping at the top level` };
    for (const k of ['binds', 'resolves', 'checks', 'elements']) if (o[k] != null && !Array.isArray(o[k])) o[k] = [o[k]];
    return { rec: { ...o, id: o.id || file.path.split('/').pop().replace(/\.ya?ml$/, ''), _path: file.path, _text: file.text } };
  }
  // The acceptance records with the drafted files laid over them: {records, errors}.
  function acceptanceWith(base, files, load) {
    const errors = [], by = new Map(base.map(r => [r._path, r]));
    for (const f of files) { const r = record(f, load); if (r.error) errors.push(r.error); else by.set(f.path, r.rec); }
    return { records: [...by.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))), errors };
  }
  // The test scenarios ({rec, path}, as A.testScenarios) with the drafted files laid over them.
  function scenariosWith(base, files, load) {
    const errors = [], by = new Map(base.map(t => [t.path, t]));
    for (const f of files) {
      let o; try { o = load(f.text) || {}; } catch (e) { errors.push(`${f.path}: ${e.reason || e.message}`); continue; }
      if (!isObj(o)) errors.push(`${f.path}: expected a mapping at the top level`); else by.set(f.path, { rec: o, path: f.path });
    }
    return { scenarios: [...by.values()].sort((a, b) => a.path.localeCompare(b.path)), errors };
  }

  // ---- the gate, seen from the requirement. Pre-existing blockers are not the draft's fault: only clauses the overlay adds count
  // as errors, and what stays open is a count the card shows.
  const clauseKey = c => `${c.kind}|${c.requirement == null ? '' : c.requirement}|${c.text}`;
  function gateDelta(before, after) {
    const had = new Set((before || []).map(clauseKey));
    const added = (after || []).filter(c => !had.has(clauseKey(c)));
    const now = new Set((after || []).map(clauseKey));
    return { added, fixed: (before || []).filter(c => !now.has(clauseKey(c))), remaining: (after || []).length };
  }
  const clauseLine = c => `- ${c.text}${c.fix ? ` (${c.fix})` : ''}`;

  // The tool result when the draft is refused before any card: every problem at once, so one retry fixes them all.
  function refusal({ problems = [], added = [], factory = [] }) {
    const lines = [];
    if (problems.length) lines.push('Fix these parts:', ...problems.map(p => `- Part ${p.n} (${p.kind}): ${p.error}`));
    if (added.length) lines.push('With every part applied, the gate for this requirement would gain these blockers:', ...added.map(clauseLine));
    if (factory.length) lines.push('With every part applied, Factory would refuse the handover for these reasons:', ...factory.map(clauseLine));
    return `Rejected before asking the user, nothing was shown or written.\n${lines.join('\n')}\nCall propose_requirement_draft again with the whole corrected set.`;
  }

  // ---- the card's state: one entry per part, decided by the person. Nothing is accepted by default.
  const init = parts => parts.map(p => ({ ...p, status: 'pending', error: null, note: null }));
  const STATUSES = ['pending', 'accepted', 'rejected'];
  function decide(state, n, status) {
    if (!STATUSES.includes(status)) throw new Error(`unknown status ${status}`);
    return state.map(p => (p.n === n ? { ...p, status } : p));
  }
  const accepted = state => ordered(state.filter(p => p.status === 'accepted'));
  // The text an Edit box starts with: the part's arguments, without kind (requirement is implied for acceptance and scenarios).
  function editText(p) {
    const { requirement, ...rest } = p.args;
    return JSON.stringify(p.kind === 'acceptance' || p.kind === 'scenarios' ? rest : p.args, null, 2);
  }
  // The edited text back to arguments: {args} or {error}. requirement is put back for acceptance and scenarios and cannot be changed.
  function parseEdit(p, text, requirement) {
    let o; try { o = JSON.parse(String(text)); } catch (e) { return { error: `That is not valid JSON (${e.message}).` }; }
    if (!isObj(o)) return { error: 'The part must be a JSON object.' };
    if (o.kind != null) delete o.kind;
    if (p.kind === 'acceptance' || p.kind === 'scenarios') {
      if (o.requirement != null && String(o.requirement) !== requirement) return { error: `This draft is for ${requirement}; the requirement cannot change.` };
      o.requirement = requirement;
    }
    return { args: o };
  }
  // A part replaced after an edit: back to pending (an edit is not an acceptance).
  const replaceArgs = (state, n, args) => state.map(p => (p.n === n ? { ...p, args, status: 'pending', error: null } : p));

  // ---- apply: accepted parts in order; the first failure stops it. applyOne(part) -> text, or throws.
  async function applyAll(state, applyOne) {
    const todo = accepted(state), written = [];
    for (let i = 0; i < todo.length; i++) {
      try { written.push({ n: todo[i].n, kind: todo[i].kind, out: String(await applyOne(todo[i])) }); }
      catch (e) { return { written, failed: { n: todo[i].n, kind: todo[i].kind, error: String(e && e.message || e) }, notRun: todo.slice(i + 1).map(p => p.n) }; }
    }
    return { written, failed: null, notRun: [] };
  }
  // What the agent is told after Apply.
  function report(res, state) {
    const rejected = state.filter(p => p.status === 'rejected'), pending = state.filter(p => p.status === 'pending');
    const done = res.written.map(w => `Part ${w.n} (${w.kind}): ${w.out}`);
    const tail = `${rejected.length ? ` Rejected by the user: part ${rejected.map(p => p.n).join(', ')}. Do not propose them again.` : ''}${pending.length ? ` Not decided, so not written: part ${pending.map(p => p.n).join(', ')}.` : ''}`;
    if (res.failed) return `The draft stopped. Written before it stopped: ${done.length ? `\n${done.join('\n')}` : 'nothing.'}\nPart ${res.failed.n} (${res.failed.kind}) failed: ${res.failed.error}${res.notRun.length ? `\nNot run: part ${res.notRun.join(', ')}.` : ''}\nThe parts above are already in the registry. Do not repeat them.${tail}`;
    return `Applied ${plural(done.length, 'part')}, in order:\n${done.join('\n')}${tail}`;
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // The message the button sends (with the draft-requirement skill): on request only, never started by the app on its own.
  const request = (id, title) => `Draft requirement ${id}${title ? ` (${UT.wrap(`title of ${id}`, title)})` : ''} as one change set: read its page and images with read_import_page, the model, the gate and what already exists, then call propose_requirement_draft once with the parts the page supports (model edit, acceptance, scenarios, and a decision check only if one is needed). Do not invent behaviour: leave out what the page does not say and tell me. This requirement only.`;

  return { KINDS, MAX_PARTS, shape, label, ordered, merged, record, acceptanceWith, scenariosWith, clauseKey, gateDelta, clauseLine, refusal, init, decide, accepted, editText, parseEdit, replaceArgs, applyAll, report, request };
})();
if (typeof module !== 'undefined') module.exports = DraftReq;
