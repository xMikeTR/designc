/* designc desktop: the pre-merge check of a change (C4). Pure, no I/O, dual-loaded like change.js:
   <script src="premerge.js"> in the renderer (after core.js, change.js, parity.js, design-review.js), require('./renderer/premerge.js') from tests.
   Joins what the other modules already know about a change (the scoped gate, the design review, parity results, git) into one verdict:
   which conditions block Send off, each as one line a person can act on. It decides nothing by itself and writes nothing: changeview.js
   gathers the inputs, draws the section and records the two human events (change_reviewed, parity_divergence). */
const Premerge = (() => {
  const CORE = typeof Core !== 'undefined' ? Core : (typeof require !== 'undefined' ? require('./core.js') : null);
  const list = v => (Array.isArray(v) ? v : []);
  const str = v => (v == null ? '' : String(v)).trim();
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const uniq = a => [...new Set(a)];

  // The gate over the union of the units' elements and requirements, with the problems listed per unit.
  // units: [{key, id, elements: [names], requirements: [ids]}]; g: Core.gate's result; scoped defaults to Core.scopedGate.
  // Returns {ready, clauses (the union's), perUnit: [{key, id, clauses}], shared: clauses that name no unit's own element or requirement}.
  // A clause belongs to every unit whose own scoped gate keeps it; model-wide clauses (parse, registry, duplicate ids) belong to none, so they
  // are `shared`, listed once, and still block. Clauses that concern no unit at all (tokens, evals, contract gaps...) come back as `projectWide`: advice here, stopped at freeze.
  // Design-time warnings tagged deferred: 'merge' (a check or fitness function not green yet) are promoted to blockers here: after the build they must be green.
  // Same effect as Core.gate({phase: 'merge'}) without a second gate run over inputs this module does not hold.
  function gate(units, { g, model, decisions = [], scoped: sc = CORE.scopedGate } = {}) {
    if (!g || !model) return { ready: false, clauses: [], perUnit: [], shared: [], missing: true };
    const scoped = (...a) => { const r = sc(...a), up = list(r.warnings).filter(w => w && w.deferred === 'merge'); return up.length ? { ...r, clauses: [...r.clauses, ...up], ready: false, warnings: list(r.warnings).filter(w => !up.includes(w)) } : r; };
    const us = list(units), key = c => `${c.kind}|${c.text}`;
    const union = scoped(g, { model, elements: uniq(us.flatMap(u => list(u.elements))), requirement: uniq(us.flatMap(u => list(u.requirements))), decisions });
    const wide = new Set(['parse', 'registry', 'duplicate']);
    const perUnit = us.map(u => {
      const mine = scoped(g, { model, elements: list(u.elements), requirement: list(u.requirements), decisions });
      const keep = new Set(mine.clauses.filter(c => !wide.has(c.kind)).map(key));
      return { key: u.key, id: u.id, clauses: union.clauses.filter(c => keep.has(key(c))) };
    });
    const owned = new Set(perUnit.flatMap(p => p.clauses.map(key)));
    return { ready: union.clauses.length === 0, clauses: union.clauses, projectWide: union.projectWide || [], perUnit, shared: union.clauses.filter(c => !owned.has(key(c))) };
  }

  // Does a unit have something to build from? Touches (a placed landing change) or a design diff on one of its elements.
  // diff: Core.diffModels' result or null (no base model to compare with).
  function unitHasWork(unit, diff) {
    if (unit.placed > 0) return { touches: true, design: false };
    const names = new Set(list(unit.elements));
    const hit = !!diff && (list(diff.elements).some(e => names.has(e.name) || (e.renamedFrom && names.has(e.renamedFrom))) || list(diff.rels).some(r => list(r.ends).some(n => names.has(n))));
    return { touches: false, design: hit };
  }

  // The scenarios that prove the change's requirements: each parity scenario that lists a test scenario of one of them, with its latest
  // result and whether a person said it differs on purpose. Rows are sorted by scenario id.
  //   requirements: ids; testScenarios: [{id, requirement}]; scenarios: [{id, test_scenarios}]; last(id): the latest parity_result or null;
  //   divergences: [{scenario, requirement, reason, by}] (parity_divergence events).
  // state: pass | fail | diverges | none (no result yet, or could not run). `diverges` is a fail a person tied to a requirement of this change.
  function parityRows(requirements, { testScenarios = [], scenarios = [], last = () => null, divergences = [] } = {}) {
    const reqs = list(requirements).map(String), rows = new Map();
    for (const r of reqs) {
      const mine = list(testScenarios).filter(t => String(t.requirement) === r).map(t => String(t.id));
      for (const s of list(scenarios)) {
        if (!Array.isArray(s.test_scenarios) || !s.test_scenarios.some(t => mine.includes(String(t)))) continue;
        const row = rows.get(s.id) || { scenario: s.id, requirements: [], result: last(s.id) || null };
        if (!row.requirements.includes(r)) row.requirements.push(r);
        rows.set(s.id, row);
      }
    }
    return [...rows.values()].sort((a, b) => (a.scenario < b.scenario ? -1 : 1)).map(row => {
      const outcome = row.result ? row.result.outcome : null;
      const div = outcome === 'fail' ? list(divergences).filter(d => d.scenario === row.scenario && row.requirements.includes(String(d.requirement))).pop() || null : null;
      const state = outcome === 'pass' ? 'pass' : outcome === 'fail' ? (div ? 'diverges' : 'fail') : 'none';
      return { ...row, outcome, state, divergence: div, failure: row.result && list(row.result.failures)[0] ? str(row.result.failures[0].msg) : '' };
    });
  }

  // The latest change_reviewed for this change, or null. approvals: the events (any change).
  const latestReview = (events, change) => list(events).filter(e => e && e.kind === 'change_reviewed' && e.change === change).sort((a, b) => (a._ts || 0) - (b._ts || 0)).pop() || null;

  // Is the approval at or after the last commit? tip: the branch's commit; review: its latest change_reviewed; changed: the registry files
  // that differ between review.commit and tip (null when git could not say). Recording the review writes a ledger line the person then
  // commits, so a tip that differs only in ledger/ files still counts: the design did not move.
  function reviewState(review, tip, changed) {
    if (!review) return { approved: false, why: 'The design has not been approved.' };
    if (!tip || review.commit === tip) return { approved: true, review };
    if (changed == null) return { approved: false, review, why: 'The branch has moved since the approval and git could not say how.' };
    const moved = list(changed).filter(f => !/^ledger\//.test(str(f.path)));
    return moved.length ? { approved: false, review, why: `The branch has ${plural(moved.length, 'changed file')} since the approval (${moved.slice(0, 3).map(f => f.path).join(', ')}${moved.length > 3 ? ', ...' : ''}).` } : { approved: true, review };
  }

  // ---------- journeys through screens (C6) ----------
  // A feature journey that passes a screen the change touches is a GATE: it blocks Send off until its latest result passes, and the unit's
  // done needs it. One that passes only an affected screen (the blast radius of the touches) is ADVICE: listed, never blocking.
  const norm = x => String(x == null ? '' : x).toLowerCase().replace(/[^a-z0-9]/g, '');
  const FM = () => (typeof FeatureMap !== 'undefined' ? FeatureMap : require('./featuremap.js'));
  // The latest feature_result that ran the journey, as one state: fail if any entry failed, could_not_run if any could not run, else pass;
  // `none` when no result names it. The registry's ledger has no app commit to match, like parity: the latest wins.
  function journeyResult(events, feature, journey) {
    const last = list(events).filter(e => e && e.kind === 'feature_result' && e.feature === feature && list(e.journeys).some(j => j && j.journey === journey))
      .sort((a, b) => (a._ts || 0) - (b._ts || 0)).pop();
    if (!last) return { state: 'none', commit: null };
    const o = list(last.journeys).filter(j => j && j.journey === journey).map(j => j.outcome);
    return { state: o.includes('fail') ? 'fail' : o.includes('could_not_run') ? 'could_not_run' : 'pass', commit: last.commit || null };
  }
  // features: [{record}] (the feature files); touched: Map screen -> unit keys; affected: Set of screens; events: the ledger.
  // Rows {key: 'feature/journey', feature, journey, mode: gate|advice, screens, units, state, commit}, sorted by key.
  function journeyRows({ features = [], touched = new Map(), affected = new Set(), events = [] } = {}) {
    const T = new Map([...touched].map(([k, v]) => [norm(k), { name: k, units: v }])), Af = new Map([...affected].map(k => [norm(k), k])), rows = [];
    for (const f of list(features)) {
      const rec = f && f.record; if (!rec || typeof rec.id !== 'string') continue;
      for (const j of list(rec.journeys)) {
        if (!j || typeof j.id !== 'string') continue;
        const ss = FM().journeyScreens(rec, j), hit = ss.filter(s => T.has(norm(s))), soft = ss.filter(s => Af.has(norm(s)) && !T.has(norm(s)));
        if (!hit.length && !soft.length) continue;
        const gate = hit.length > 0, res = journeyResult(events, rec.id, j.id);
        rows.push({ key: `${rec.id}/${j.id}`, feature: rec.id, journey: j.id, mode: gate ? 'gate' : 'advice', screens: gate ? hit.map(s => T.get(norm(s)).name) : soft.map(s => Af.get(norm(s))),
          units: gate ? uniq(hit.flatMap(s => T.get(norm(s)).units)) : [], state: res.state, commit: res.commit });
      }
    }
    return rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
  const journeyWhy = s => (s === 'none' ? 'has no result yet' : s === 'fail' ? 'failed' : 'could not run');
  // The gate rows that are not passing, as the sentence a person acts on. who: 'this change' / 'this item'.
  const journeyText = (r, who = 'this change') => `Journey ${r.key} goes through ${r.screens.join(', ')}, which ${who} touches, and ${journeyWhy(r.state)}.`;

  // Everything, in one call. Returns {ready, blockers: [{key, text}], gate, parity, journeys, review, units}.
  //   units: [{key, kind, id, elements, requirements, placed}]
  //   gate: {g, model, decisions}; diff: the design diff or null; diffKnown: false while it is still being read (then no unit is called empty)
  //   journeys: journeyRows' input (features, touched, affected, events), or null; its gate rows that do not pass block
  //   parity: parityRows' input minus requirements; review: {events, change, tip, changed}; git: {moved, inProgress, base, error}
  function evaluate({ units = [], gate: gin = {}, diff = null, diffKnown = true, parity = {}, review = {}, git = {}, journeys = null } = {}) {
    const blockers = [], us = list(units);
    const gt = gate(us, gin);
    if (gt.missing) blockers.push({ key: 'gate', text: 'The gate has not been computed: open a model first.' });
    else if (!gt.ready) blockers.push({ key: 'gate', text: `The gate is not green: ${plural(gt.clauses.length, 'blocking item')}.` });
    const rs = reviewState(latestReview(review.events, review.change), review.tip, review.changed);
    if (!rs.approved) blockers.push({ key: 'review', text: `No review approval at or after the last commit. ${rs.why}` });
    const rows = parityRows(uniq(us.flatMap(u => list(u.requirements))), parity);
    for (const r of rows.filter(x => x.state === 'fail')) blockers.push({ key: `parity:${r.scenario}`, text: `Parity scenario ${r.scenario} fails with no divergence (${r.requirements.join(', ')}).` });
    const jrows = journeys ? journeyRows(journeys) : [];
    for (const r of jrows.filter(x => x.mode === 'gate' && x.state !== 'pass')) blockers.push({ key: `journey:${r.key}`, text: journeyText(r) });
    if (git.inProgress) blockers.push({ key: 'rebase', text: 'A rebase is stopped on a conflict. Resolve it or abort it.' });
    else if (git.moved) blockers.push({ key: 'rebase', text: `${git.base || 'The base'} moved: rebase this change onto it.` });
    else if (git.error) blockers.push({ key: 'rebase', text: `Git could not say whether ${git.base || 'the base'} moved: ${git.error}` });
    if (diffKnown) for (const u of us) { const w = unitHasWork(u, diff); if (!w.touches && !w.design) blockers.push({ key: `unit:${u.key}`, text: `${u.id} has no touches and no design diff.` }); }
    if (!us.length) blockers.push({ key: 'units', text: 'The change has no units.' });
    return { ready: blockers.length === 0, blockers, gate: gt, parity: rows, journeys: jrows, review: rs, units: us.map(u => ({ ...u, ...unitHasWork(u, diff) })) };
  }

  return { gate, unitHasWork, parityRows, journeyRows, journeyResult, journeyText, latestReview, reviewState, evaluate };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Premerge;
