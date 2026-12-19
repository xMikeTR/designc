/* designc desktop: the artifact index. Pure, no DOM, no I/O, no dependencies of its own.
   Dual-load like change.js: <script src="artifact-index.js"> in the renderer (after core.js), require('./renderer/artifact-index.js') from tests.
   build() turns what loadRegistry() already loads (A.decisions, A.requirements, ...) into one row per artifact, with a per-kind
   attention rule (needs you / settled / archived) and lookups over the rows. Never persisted: rebuilt on load and on recompile.
   Each kind is one small adapter below. An adapter reads only fields the kind already has, and a record that is not an object is skipped. */
const ArtifactIndex = (() => {
  // Core, Records and PRun are read lazily: in the renderer this file may load before core.js; under Node they are required on first use.
  const core = () => (typeof Core !== 'undefined' ? Core : require('./core.js'));
  const recs = () => (typeof Records !== 'undefined' ? Records : require('./records.js'));
  const prun = () => (typeof PRun !== 'undefined' ? PRun : require('./prun.js'));

  const ATTENTION = ['needs', 'settled', 'archived'];
  const isMap = v => v != null && typeof v === 'object' && !Array.isArray(v);
  const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
  const str = v => (v == null ? '' : String(v).trim());
  const strs = v => list(v).map(str).filter(Boolean);
  const oneLine = (v, n = 120) => { const s = str(v).replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const ref = (kind, ids) => strs(ids).map(id => ({ kind, id }));
  const isoDay = v => { const s = v instanceof Date ? v.toISOString() : String(v == null ? '' : v); const m = /^(\d{4}-\d{2}-\d{2})/.exec(s); return m ? m[1] : null; };
  const row = (kind, o, f) => ({ kind, id: str(o.id), title: '', path: str(o._path), status: '', attention: 'settled', why: '', elements: [], requirement: '', refs: [], ...f });
  const needs = why => ({ attention: 'needs', why });

  // ---------- adapters: (record, ctx) -> row fields. ctx: {ledger, model, now, today, acceptance, evals, behaviour} ----------

  // decision: archived when superseded or retired; needs you while minted or checked (a person binds it), and when bound but an
  // assumption is past its review_by, there is no check, or the latest check result is missing or failing. The check rule mirrors
  // Core.gate: a business decision, and an accept/build decision with no real (non-TODO) check, need none. Else settled.
  function decision(d, ctx) {
    const status = str(d.status) || 'minted', business = d.kind === 'business', binds = strs(d.binds);
    const f = { title: oneLine(d.statement), status,
      elements: business ? [] : binds, requirement: str(d.requirement) || (business ? binds[0] || '' : ''),
      refs: [...ref('decision', d.supersedes), ...ref('decision', d.relies_on), ...ref('requirement', d.requirement), ...ref('work', d.work), ...(business && !d.requirement ? ref('requirement', binds) : [])] };
    if (status === 'superseded' || status === 'retired') return { ...f, attention: 'archived' };
    if (status === 'minted') return { ...f, ...needs('minted: waiting to be checked and bound') };
    if (status === 'checked') return { ...f, ...needs('checked: waiting for a person to bind it') };
    const late = list(d.assumptions).find(a => isMap(a) && isoDay(a.review_by) && isoDay(a.review_by) < ctx.today);
    if (late) return { ...f, ...needs(`assumption due for review on ${isoDay(late.review_by)}`) };
    const runs = recs().runs(d), real = runs.some(c => c && !/^TODO/.test(c));
    // fix/build are receipts: the gate gives them no check clauses, so neither does the index.
    if (!business && d.effect !== 'fix' && d.effect !== 'build' && !(d.effect === 'accept' && !real)) {
      if (!runs.length) return { ...f, ...needs('no check') };
      const last = core().latestCheck(ctx.ledger, d.id);
      // As in the gate at design time: an unmet check is expected until built, so a label but not "Needs you".
      if (!last || last.outcome !== 'pass') return { ...f, why: core().checkVerdict(ctx.ledger, d) === 'regressed' ? 'regression?' : 'not green yet' };
    }
    return f;
  }

  // requirement: needs you when it maps to no element or has no acceptance criterion; settled when mapped and covered. No status field.
  function requirement(r, ctx) {
    const elements = strs(r.elements), covered = ctx.acceptance.some(a => str(a.requirement) === str(r.id));
    const f = { title: oneLine(r.title), elements, requirement: str(r.id) };
    if (!elements.length) return { ...f, ...needs('unmapped: no elements') };
    if (!covered) return { ...f, ...needs('no acceptance criterion') };
    return f;
  }

  // acceptance: a criterion verified by P is judged by its latest check event (criterion = its id): never run or failing needs you.
  // When `behaviour` (behaviour/* files) is passed, PRun.state is used instead, which also catches a run against changed files.
  // A criterion verified some other way (ui, api...) has no run signal in the ledger, so it is settled.
  function acceptance(a, ctx) {
    const f = { title: oneLine(a.title), status: str(a.status), elements: strs(a.element), requirement: str(a.requirement), refs: ref('requirement', a.requirement) };
    if (!list(a.verified_by).includes('p')) return f;
    if (ctx.behaviour) {
      const s = prun().state(a, ctx.behaviour, ctx.ledger, ctx.model ? core().pSlice(ctx.model) : undefined);
      if (s === 'pass' || s === null) return f;
      return { ...f, ...needs({ none: 'P test case never run', fail: 'P test case failing', unrunnable: 'P test case could not run', stale: 'P files changed since the last pass' }[s] || 'P test case not passing') };
    }
    const last = ctx.ledger.filter(e => e.kind === 'check' && e.criterion === a.id).sort((x, y) => (y._ts || 0) - (x._ts || 0))[0];
    if (!last) return { ...f, ...needs('P test case never run') };
    return last.outcome === 'pass' ? f : { ...f, ...needs('P test case failing') };
  }

  // scenario (quality attribute scenario, scenarios/*.yaml): needs you with no measure or a proposed one (measure_status: proposed); else agreed.
  function scenario(s) {
    const f = { title: oneLine(s.title), status: str(s.measure_status), elements: strs(s.artifact), requirement: str(s.requirement), refs: ref('requirement', s.requirement) };
    if (!isMap(s.measure)) return { ...f, ...needs('no measure') };
    if (s.measure_status === 'proposed') return { ...f, ...needs('proposed measure: not yet agreed') };
    return f;
  }

  // test scenario (test-scenarios/*.yaml): needs you while a structured scenario is minted (a person binds it before a test is generated).
  // A plain given/when/then one with no status is settled. The plan has no row for this kind; this is the rule the bind button uses.
  function testScenario(t) {
    const f = { title: oneLine(t.title), status: str(t.status), requirement: str(t.requirement), refs: ref('requirement', t.requirement) };
    const minted = t.status === 'minted' || (t.status !== 'bound' && recs().isStructuredScenario(t));
    return minted ? { ...f, ...needs('minted: not yet bound') } : f;
  }

  // eval: judged by Core.evalReport, which rates the agents that name it (d.agent.eval). Any agent whose eval is not passing (failing,
  // stale, unchecked, missing) makes it needs-you, and so does an invalid definition (Core.evalProblems). An eval no agent names is settled.
  function evalRow(e, ctx) {
    const f = { title: oneLine(e.title) || oneLine(e.agent), status: str(e.status), elements: strs(e.agent) };
    const problems = core().evalProblems(e);
    if (problems.length) return { ...f, ...needs(`invalid: ${problems[0]}`) };
    let rows = [];
    try { rows = core().evalReport({ model: ctx.model, evals: ctx.evals, ledger: ctx.ledger, now: ctx.now }).filter(r => str(r.evalId) === str(e.id)); } catch { rows = []; }
    const bad = rows.find(r => r.status !== 'passing');
    return bad ? { ...f, ...needs(bad.reason || bad.status) } : f;
  }

  // proposal: needs you while minted or checked; archived once bound (applied), rejected or superseded.
  function proposal(p) {
    const status = str(p.status) || 'minted', f = { title: oneLine(p.statement), status };
    return ['bound', 'rejected', 'superseded'].includes(status) ? { ...f, attention: 'archived' } : { ...f, ...needs(`${status}: open`) };
  }

  // handover: a frozen record, never changed, so always settled. Its refs are what it froze (requirements, decisions, scenarios,
  // acceptance, evals, work item). It has no title or status; the work item, if any, stands in as the title.
  function handover(h) {
    const evals = isMap(h.evals) ? Object.keys(h.evals) : h.evals;
    return { title: str(h.work_item), requirement: strs(h.requirements)[0] || '', elements: strs(h.in_scope),
      refs: [...ref('requirement', h.requirements), ...ref('decision', h.decisions), ...ref('scenario', h.scenarios), ...ref('acceptance', h.acceptance), ...ref('eval', evals), ...ref('work', h.work_item)] };
  }

  // Finding codes a record answers (decision.resolves): searchable, but not a row field.
  const codesOf = (kind, o) => (kind === 'decision' ? strs(o.resolves) : []);

  // A test-scenario entry may be the parsed record or {rec, path} as app.js keeps A.testScenarios.
  const plain = t => (isMap(t) && isMap(t.rec) ? { ...t.rec, _path: t.path } : t);

  // input: {decisions, requirements, acceptance, scenarios, testScenarios, evals, proposals, handovers, ledger, model}, all optional,
  // plus optional now (ms) and behaviour ([{path, text}] of behaviour/*, for the P state of acceptance). Never throws on missing input.
  function build(input) {
    const o = isMap(input) ? input : {};
    const arr = v => (Array.isArray(v) ? v.filter(isMap) : []);
    const now = Number.isFinite(o.now) ? o.now : Date.now();
    const ctx = { ledger: arr(o.ledger), model: o.model && o.model.elements ? o.model : null, now, today: new Date(now).toISOString().slice(0, 10),
      acceptance: arr(o.acceptance), evals: arr(o.evals), behaviour: Array.isArray(o.behaviour) ? o.behaviour : null };
    const rows = [], codes = new Map();
    const add = (kind, items, adapter) => {
      for (const rec of items) {
        if (!str(rec.id)) continue;
        const r = row(kind, rec, adapter(rec, ctx));
        rows.push(r); codes.set(r, codesOf(kind, rec));
      }
    };
    add('decision', arr(o.decisions), decision);
    add('requirement', arr(o.requirements), requirement);
    add('acceptance', ctx.acceptance, acceptance);
    add('scenario', arr(o.scenarios), scenario);
    add('test-scenario', (Array.isArray(o.testScenarios) ? o.testScenarios : []).map(plain).filter(isMap), testScenario);
    add('eval', ctx.evals, evalRow);
    add('proposal', arr(o.proposals), proposal);
    add('handover', arr(o.handovers), handover);
    return lookups(rows, codes);
  }

  const lc = v => str(v).toLowerCase();
  function lookups(rows, codes) {
    const by = pick => { const m = new Map(); for (const r of rows) for (const k of pick(r)) { if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return k => (m.get(str(k)) || []).slice(); };
    const kinds = by(r => [r.kind]), elements = by(r => r.elements), reqs = by(r => (r.requirement ? [r.requirement] : [])), cited = by(r => [...new Set(r.refs.map(x => x.id))]);
    const hay = new Map(rows.map(r => [r, [r.id, r.title, ...r.elements, r.requirement, ...codes.get(r)].map(lc).filter(Boolean)]));
    return {
      rows,
      byKind: kinds,
      byElement: elements,
      byRequirement: reqs,
      // The rows that cite this id in refs (optionally only refs of the given kind).
      refsTo: (id, kind) => cited(id).filter(r => !kind || r.refs.some(x => x.id === str(id) && x.kind === kind)),
      // Case-insensitive substring match over id, title, elements, requirement and finding codes; every word must match somewhere. Empty query: no rows.
      search: query => { const words = lc(query).split(/\s+/).filter(Boolean); return words.length ? rows.filter(r => words.every(w => hay.get(r).some(h => h.includes(w)))) : []; },
    };
  }

  // ---------- sidebar grouping (A3): pure, so the sidebar renders rows and holds no rules of its own ----------
  // Every kind has a default group-by, taken from its row fields; the person's pick (kept per registry) overrides it.
  //   element      row.elements (a decision's binds, a quality scenario's artifact, an eval's agent); a decision with none falls back to its requirement
  //   requirement  row.requirement
  //   status       row.status
  //   sub          row.sub, a second key the caller may add to a row (a proposal's kind, a scenario's attribute); rows without it are not linked
  //   none         one flat list
  const GROUP_BYS = ['none', 'element', 'requirement', 'status', 'sub'];
  const DEFAULT_GROUP = { decision: 'element', requirement: 'none', acceptance: 'requirement', scenario: 'element', eval: 'element', proposal: 'sub' };
  const defaultGroup = kind => DEFAULT_GROUP[kind] || 'none';
  // Settled is folded by default, except for requirements: a settled requirement still carries its next step (test scenarios, work item), which attention does not track.
  const settledFolded = kind => kind !== 'requirement';
  const NOT_LINKED = 'Not linked yet';
  const keysOf = (r, by) => {
    if (by === 'element') return r.elements.length ? r.elements : r.kind === 'decision' && r.requirement ? [r.requirement] : [];
    if (by === 'requirement') return r.requirement ? [r.requirement] : [];
    if (by === 'status') return r.status ? [r.status] : [];
    if (by === 'sub') return r.sub ? [str(r.sub)] : [];
    return [];
  };
  // rows -> [{key, label, rows, needs, settled, archived, total}] in order: "Not linked yet" first (key ''), then by name. An artifact with several
  // keys appears under each. 'none', an unknown by, or no row with any key at all (nothing to group on) gives one group with key null and no label.
  // needs/settled/archived are the group's rows split by attention, in the order given; total counts what is not archived.
  function groupRows(rows, by) {
    const split = (key, label, rs) => ({ key, label, rows: rs, needs: rs.filter(r => r.attention === 'needs'), settled: rs.filter(r => r.attention === 'settled'), archived: rs.filter(r => r.attention === 'archived'),
      total: rs.filter(r => r.attention !== 'archived').length });
    if (!GROUP_BYS.includes(by) || by === 'none' || !rows.some(r => keysOf(r, by).length)) return [split(null, '', rows)];
    const m = new Map();
    for (const r of rows) for (const k of (keysOf(r, by).length ? keysOf(r, by) : [''])) { if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    const keys = [...m.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, undefined, { numeric: true })));
    return keys.map(k => split(k, k || NOT_LINKED, m.get(k)));
  }
  // `Decisions (7 need you · 65)`; with nothing needing you, `Decisions (65)`. The count is of rows not archived, each counted once.
  const headerText = (label, rows) => {
    const live = rows.filter(r => r.attention !== 'archived'), n = live.filter(r => r.attention === 'needs').length;
    return n ? `${label} (${n} need you · ${live.length})` : `${label} (${live.length})`;
  };

  return { ATTENTION, GROUP_BYS, NOT_LINKED, defaultGroup, settledFolded, groupRows, headerText, build, adapters: { decision, requirement, acceptance, scenario, testScenario, eval: evalRow, proposal, handover } };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ArtifactIndex;
