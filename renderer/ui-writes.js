/* designc desktop: UG011, a control that leads to a write but whose data nothing says. Pure, no I/O, dual-load like renderer/ui-graph.js.
   docs: docs/ui-state-graph.md (UG011)

   The same test the Factory makes at plan time (Factory.Core UiRoutes.fs: UI_CONTROL_STAGES_NO_DATA), run over the same test paths
   (UiStateGraph.paths, which is what the handover carries). On a path, the first COMMIT is a click that arrives at a page state waiting
   on a request (a state with `pending`). The STAGING SEGMENT before it starts after the last arrival at a clean page state (not pending,
   `unsaved` or `failed`; a fill or select never restarts it). Its last click is the CONTROL. The control supplies data when
     - the commit has no staging click before it (the commit is the write itself: Delete with its own confirm, Retry, Refresh), or
     - a fill or select is in the segment (fields bound on the way), or
     - an approved scenario of the screen or its overlays clicks that same control (role and name).
   Otherwise nothing says what the control saves: one finding per control. */
const UiWrites = (() => {
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const arr = v => (Array.isArray(v) ? v : []);
  const pageOf = s => String(s).split('|')[0];
  const VERBS = ['click', 'fill', 'select'];

  // What a step does to a control: {verb, role, name}, or null for an event step or one with no locator. The first key of `on` decides.
  function act(step) {
    const on = step && isMap(step.on) ? step.on : {};
    const k = Object.keys(on)[0];
    if (k === undefined || k === 'event') return null;
    const v = on[k];
    return isMap(v) && typeof v.role === 'string' && typeof v.name === 'string' ? { verb: k, role: v.role, name: v.name } : null;
  }
  const key = a => `${a.verb}\0${a.role}\0${a.name}`;
  const verbIs = (v, step) => { const a = act(step); return !!a && a.verb === v; };
  const isClick = s => verbIs('click', s);
  const isData = s => verbIs('fill', s) || verbIs('select', s);

  // The acts of structured scenarios (test-scenarios records with `steps`): a Set of act keys. Other step kinds (entry, goto, press, check) are no acts.
  function scenarioActs(scenarios) {
    const out = new Set();
    for (const rec of arr(scenarios)) for (const st of arr(isMap(rec) ? rec.steps : [])) {
      if (!isMap(st)) continue;
      for (const v of VERBS) if (isMap(st[v]) && typeof st[v].role === 'string' && typeof st[v].name === 'string') out.add(key({ verb: v, role: st[v].role, name: st[v].name }));
    }
    return out;
  }

  // ctx: {pending, unsaved, failed: Set of page state names, acts: Set from scenarioActs}.
  // Findings: [{control: {role, name}, commit: {role, name}, states: [page states the commit leaves], paths: [1-based path numbers]}], in path order.
  function dataless(paths, ctx) {
    const clean = to => { const p = pageOf(to); return !(ctx.pending.has(p) || ctx.unsaved.has(p) || ctx.failed.has(p)); };
    const isCommit = s => isClick(s) && ctx.pending.has(pageOf(s.to));
    const out = new Map();
    arr(paths).forEach((p, pi) => {
      const steps = arr(p && p.steps), c = steps.findIndex(isCommit);
      if (c < 0) return;
      let start = 0;
      steps.slice(0, c).forEach((s, i) => { if (!isData(s) && clean(s.to)) start = i + 1; });
      const seg = steps.slice(start, c);
      if (seg.some(isData)) return;
      const ctl = seg.filter(isClick).pop();
      const a = ctl && act(ctl);
      if (!a || ctx.acts.has(key(a))) return;
      const commit = act(steps[c]), k = key(a), at = pageOf(steps[c].from);
      const row = out.get(k) || { control: { role: a.role, name: a.name }, commit: { role: commit.role, name: commit.name }, states: [], paths: [] };
      if (!row.states.includes(at)) row.states.push(at);
      row.paths.push(pi + 1);
      out.set(k, row);
    });
    return [...out.values()];
  }

  return { dataless, scenarioActs, act };
})();
if (typeof module === 'object' && module.exports) module.exports = UiWrites;
