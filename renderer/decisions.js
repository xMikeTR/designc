/* designc desktop: recording decisions for findings. Pure, no I/O.
   Dual-load like renderer/work.js: <script src="decisions.js"> in the renderer, require('./renderer/decisions.js') from tests.
   One place that turns a finding and what the person wrote into a decision file, so the single Record decision and the
   batch one write the same bytes (the format is Refactor.decisionDraft's; verify, handover and Factory read it unchanged).

   batchFor(gate, clause, {decisions}) -> [{finding, label}]  the findings in the gate (errors and worth-a-look) with the clause's code
   draft(opts, taken) -> {id, path, text}                    one decision file; `taken` is every id already used
   buildBatch({entries, statement, taken}) -> [{id, path, text}]  one per entry {finding, because}, ids kept apart */
const Decisions = (() => {
  const Core_ = typeof Core !== 'undefined' ? Core : require('./core.js');
  const RC_ = typeof Records !== 'undefined' ? Records : require('./records.js');
  const Refactor_ = typeof Refactor !== 'undefined' ? Refactor : require('./refactor.js');

  // The same code on 2 or more elements is a batch. A finding that already has a live decision is not offered again.
  function batchFor(gate, clause, { decisions = [] } = {}) {
    const f = clause && (clause.finding || (clause.code && clause.loc ? clause : null));
    if (!f) return [];
    const all = [...((gate && gate.clauses) || []), ...((gate && gate.warnings) || [])];
    const seen = new Set(), out = [];
    for (const c of all) {
      const x = c.finding; if (!x || x.code !== f.code || seen.has(x)) continue;
      seen.add(x);
      if (Core_.decisionsFor(x, decisions).length) continue;
      out.push({ finding: x, label: x.loc.label });
    }
    return out;
  }

  // Exactly what app.js recordDecision writes for a finding (or, without one, for a bare statement).
  function draft({ finding, statement = '', effect = 'fix', binds, resolves, checks = [], rationale = '', kind = 'technical', relies_on = [], informed_by = [], idFrom, work, item, status } = {}, taken = []) {
    const id = Core_.slugId(idFrom || statement || (finding ? `${finding.code} ${(finding.loc.names || [])[0] || ''}` : 'decision'), taken);
    if (finding) { binds = binds || finding.loc.names.slice(0, finding.loc.kind === 'element' ? 1 : 2); resolves = resolves || [finding.code]; }
    return { id, path: `decisions/${id}.yaml`, text: Refactor_.decisionDraft({ id, statement, effect, binds, resolves, checks, rationale, kind, relies_on, informed_by, work, item, status }) };
  }

  // n ticked entries make n drafts, each the single-mode output for that finding with its own because as the rationale.
  function buildBatch({ entries, statement = '', taken = [] }) {
    const used = [...taken], out = [];
    for (const e of entries) {
      const r = draft({ finding: e.finding, statement, rationale: e.because || '' }, used);
      used.push(r.id); out.push(r);
    }
    return out;
  }

  // The model covers it: the live technical decisions with effect fix or build. Accept, business, superseded and retired are never offered.
  const coverable = decisions => (decisions || []).filter(d => d && (d.effect === 'fix' || d.effect === 'build') && d.kind !== 'business' && d.status !== 'superseded' && d.status !== 'retired');
  // Is this fix/build decision really covered by the model? {covered, reason, detail}. First reason that applies wins:
  // still_raised (the gate's own test: a resolved code still raised on a bound element), work_open (build, work item not done),
  // todo_check (an old TODO check would be lost: move it to the model first), unverifiable (nothing to resolve or bind, so nothing to check), covered.
  function coverStatus(d, { diags = [], workStates = {} } = {}) {
    const still = Core_.stillRaised(diags, d);
    if (still.length) {
      const codes = [...new Set(still.map(f => f.code))], els = [...new Set(still.flatMap(f => (d.binds || []).filter(b => f.loc.names.includes(b))))];
      return { covered: false, reason: 'still_raised', detail: `model still raises ${codes.join(', ')} on ${els.join(', ')}` };
    }
    if (d.effect === 'build' && workStates[d.work] !== 'done') return { covered: false, reason: 'work_open', detail: `work in progress${d.work ? ` (${d.work})` : ''}` };
    if (RC_.runs(d).some(c => /^TODO/.test(c || ''))) return { covered: false, reason: 'todo_check', detail: 'move its TODO to the model first' };
    if (!(d.resolves || []).length || !(d.binds || []).length) return { covered: false, reason: 'unverifiable', detail: 'nothing to check against: read it before retiring' };
    return { covered: true, reason: 'covered', detail: `model no longer raises ${d.resolves.join(', ')}` };
  }
  // The d.why text for one decision: its statement and rationale on one line, cut at a word boundary.
  function whyText(d, max = 240) {
    const t = [d.statement, d.rationale].map(x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
    if (t.length <= max) return t;
    const cut = t.slice(0, max - 1), sp = cut.lastIndexOf(' ');
    return (sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[\s,;:.]+$/, '') + '…';
  }
  // What ticking `picked` writes: {writes: [{element, text, decision}], kept: [{element, decision}]}. d.why is only written where the element has none
  // (hasWhy(name)); the first decision to reach an element wins, a later one for the same element is kept out.
  function planWhy(picked, hasWhy) {
    const writes = [], kept = [], seen = new Set();
    for (const d of picked) for (const name of (d.binds || []).map(String)) {
      if (seen.has(name)) { kept.push({ element: name, decision: d.id }); continue; }
      seen.add(name);
      if (hasWhy(name)) kept.push({ element: name, decision: d.id }); else writes.push({ element: name, text: whyText(d), decision: d.id });
    }
    return { writes, kept };
  }

  return { batchFor, draft, buildBatch, coverable, coverStatus, whyText, planWhy };
})();
if (typeof module !== 'undefined') module.exports = Decisions;
