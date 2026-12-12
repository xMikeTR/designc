/* designc desktop: the work item wizard, where one work item is on the way from scope to handover, and the one next action at the
   step you are on. Pure, no I/O, dual-loaded like flow.js: <script src="wizard.js"> in the renderer, require('./renderer/wizard.js')
   from tests. Display and navigation only: never a gate input, never a record. It joins the per-requirement flows (Flow.of) into six
   item-level steps. A per-requirement step (Map, Behaviour, Where it lands) is open until every requirement of the item passes it;
   `req` is the first requirement still open there. An item with no requirement (a bug, a performance fix) runs those steps once,
   for the item's own reason. Every `next` names an action the app already has (Flow's actions, the kind, the review, the freeze). */
const Wizard = (() => {
  const STEPS = [
    { key: 'scope', label: 'Scope' },
    { key: 'map', label: 'Map' },
    { key: 'behaviour', label: 'Behaviour' },
    { key: 'lands', label: 'Where it lands' },
    { key: 'review', label: 'Design review' },
    { key: 'handover', label: 'Handover' },
  ];
  // The Flow steps each per-requirement wizard step is made of, in Flow's order.
  const FLOW_KEYS = { map: ['mapped'], behaviour: ['specified', 'screened', 'described', 'qualified'] };
  const KEYS = STEPS.map(s => s.key);
  const list = v => (Array.isArray(v) ? v : []);
  const str = v => (v == null ? '' : String(v)).trim();

  // s: {item: {id, kind, elements: [names], reason?, evidence?},
  //     requirements: [{id, flow: Flow.of(...), covered?: bool (is this requirement's change placed; absent: the item's layer decides)}],
  //     landing: 'none'|'proposed'|'approved' (the item's layer), changes?: n (changes on it, for an item with no requirement), review: {structural, performance, recorded} | undefined (not known: skipped),
  //     missing: [id] (requirements the item lists that the registry lacks: Scope stays open and says so), frozen: bool, done: bool}.
  // Returns {item: id, steps: [{key, label, state: 'done'|'open'|'skipped', reason?, req: id|null (first requirement still open here),
  //   perReq: [{id, state, key?: the Flow step it waits on, next?}] (per-requirement steps only), skips: [{req, label, reason}] (Flow steps skipped
  //   inside a passed step), next: {action, label, item?, req?, element?, alt?} | null}],
  //   current: {step: key, req: id|null}, index, finished: bool, next: the current step's next}.
  function of(s) {
    const item = s.item || {}, id = str(item.id), reqs = list(s.requirements);
    const landing = s.landing || 'none', frozen = !!s.frozen || !!s.done;
    const elements = list(item.elements).filter(Boolean);
    // A step the requirement's flow does not have (`screened`, for a requirement with no UI) does not hold the wizard.
    const flowStep = (r, k) => (r.flow && r.flow.steps ? r.flow.steps.find(x => x.key === k) || { state: 'done' } : null) || { state: 'open' };
    // The next action of a requirement, when the Flow's own next belongs to this wizard step.
    const flowNextFor = (r, keys) => {
      const f = r.flow; if (!f || !f.next || !f.steps) return null;
      const first = f.steps.find(x => !x.done);
      return first && keys.includes(first.key) ? { ...f.next, req: r.id } : null;
    };
    const out = [];
    // 1 Scope: the item exists; done when its kind is confirmed and every requirement it lists is in the registry (never dropped silently).
    const missing = list(s.missing).map(String).filter(Boolean);
    out.push({ ...STEPS[0], state: str(item.kind) && !missing.length ? 'done' : 'open', missing,
      next: !str(item.kind) ? { action: 'kind', label: 'Confirm what kind of work this is', item: id } : missing.length ? { action: 'missing', label: `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in the registry`, item: id } : null });

    // 2 Map and 3 Behaviour: per requirement; with none, once for the item.
    for (const key of ['map', 'behaviour']) {
      const step = STEPS[KEYS.indexOf(key)], keys = FLOW_KEYS[key];
      if (!reqs.length) {
        if (key === 'map') out.push({ ...step, state: elements.length ? 'done' : 'open', req: null, perReq: [], next: elements.length ? null : { action: 'file', label: 'Name the elements this change touches, in the item file', item: id } });
        else out.push({ ...step, state: 'skipped', reason: `no requirement: ${str(item.reason) || 'the reason and evidence on the item'} stands in`, req: null, perReq: [], next: null });
        continue;
      }
      const perReq = reqs.map(r => {
        const sts = keys.map(k => flowStep(r, k)), open = sts.findIndex(x => x.state === 'open');
        return { id: r.id, state: open >= 0 ? 'open' : 'done', ...(open >= 0 ? { key: keys[open], next: flowNextFor(r, keys) } : {}) };
      });
      const firstOpen = perReq.findIndex(p => p.state === 'open');
      const skips = [];
      for (const r of reqs) for (const k of keys) { const x = flowStep(r, k); if (x.state === 'skipped') skips.push({ req: r.id, label: x.label || k, reason: x.reason || '' }); }
      const allSkipped = reqs.every(r => keys.every(k => flowStep(r, k).state === 'skipped'));
      out.push({
        ...step, state: firstOpen >= 0 ? 'open' : allSkipped ? 'skipped' : 'done',
        ...(firstOpen < 0 && allSkipped ? { reason: skips[0] ? skips[0].reason : '' } : {}),
        req: firstOpen >= 0 ? reqs[firstOpen].id : null, perReq, skips, next: firstOpen >= 0 ? flowNextFor(reqs[firstOpen], keys) : null,
      });
    }

    // 4 Where it lands: the item's layer, every requirement's change placed and approved.
    {
      const perReq = reqs.map(r => ({ id: r.id, state: (r.covered === undefined ? landing === 'approved' : !!r.covered) ? 'done' : 'open' }));
      const firstOpen = perReq.findIndex(p => p.state === 'open');
      const done = landing === 'approved' && firstOpen < 0;
      const place = firstOpen >= 0 || (!reqs.length && (s.changes === undefined ? landing === 'none' : s.changes === 0));
      out.push({
        ...STEPS[3], state: done ? 'done' : 'open', req: !done && firstOpen >= 0 ? reqs[firstOpen].id : null, perReq,
        // Placing happens on the code map beside this step: a click on a node adds a change for `req`; Approve comes once every requirement has one.
        next: done ? null : place ? { action: 'place', label: firstOpen >= 0 ? `Place where ${reqs[firstOpen].id} changes` : `Place where ${id} changes`, item: id, ...(firstOpen >= 0 ? { req: reqs[firstOpen].id } : {}) }
          : { action: 'approve', label: `Approve where ${id} lands`, item: id },
      });
    }

    // 5 Design review: required for a structural change, offered for a performance item, skipped otherwise.
    {
      const rv = s.review;
      const recorded = !!(rv && rv.recorded), unplaced = !(rv && rv.placed), applies = !!(rv && (rv.structural || rv.performance));
      out.push({
        ...STEPS[4], state: recorded ? 'done' : applies || unplaced ? 'open' : 'skipped', ...(!recorded && !applies && !unplaced ? { reason: `edits ${rv.existing || 0} existing component${rv.existing === 1 ? '' : 's'}; no new container, endpoint or call` } : {}), req: null,
        next: unplaced && !recorded ? { action: 'land', label: 'Place this change on the code map first', item: id } : applies && !recorded ? { action: 'review', label: `Review the design of ${id}`, item: id, ...(rv.structural ? {} : { alt: { action: 'noreview', label: 'Not needed', item: id } }) } : null,
      });
    }

    // 6 Handover: BUILD.md, then Freeze.
    out.push({ ...STEPS[5], state: frozen ? 'done' : 'open', req: null, next: frozen ? null : { action: 'freeze', label: `Freeze ${id}`, item: id } });

    // A frozen item has passed everything it needed to: nothing that does not apply is shown as open.
    const steps = out.map(x => {
      const y = { req: null, perReq: [], skips: [], ...x };
      if (frozen && y.state === 'open') { y.state = 'done'; y.next = null; y.req = null; }
      if (y.next === undefined) y.next = null;
      return withReqClean(y);
    });
    let index = steps.findIndex(x => x.state === 'open');
    const finished = index < 0;
    if (finished) index = steps.length - 1;
    const cur = steps[index];
    return { item: id, steps, index, finished, current: { step: cur.key, req: finished ? null : cur.req }, next: finished ? null : cur.next };
  }
  function withReqClean(y) { if (y.next && y.next.req === undefined) delete y.next.req; return y; }
  const indexOf = key => KEYS.indexOf(key);
  // The wizard step a Design-sidebar flow action belongs to (an action of `itemised` onward), or null for one that stays in the sidebar.
  const stepForAction = action => ({ extract: 'lands', land: 'lands', reviewland: 'lands', review: 'review', noreview: 'review', freeze: 'handover', work: 'handover' })[action] || null;
  // Step 3's badges: what is written against each element for this item. Pure.
  //   s: {requirements: [ids of the item], repros: [refs a test scenario's repro_of may name for the item], acceptance, scenarios (quality), testScenarios: records,
  //       resolve: name -> element key | null, behaviour: [{path,text}], ledger}
  // Counts a criterion (its requirement is the item's, its element resolves), a quality scenario (artifact), and a test scenario (an element it names,
  // and a requirement of the item or a repro_of of the item). Returns {[element key]: {count, ac, ts, qas, state: 'fail'|'neutral', failing: [criterion ids], stale: [...]}}.
  // fail: a p-linked criterion bound to the element whose last run failed (PRun.state, the rule the gate clauses use). Stale or unrunnable stays neutral.
  function badges(s) {
    const PR = typeof PRun !== 'undefined' ? PRun : require('./prun.js');
    const reqs = new Set(list(s.requirements).map(String)), repros = new Set(list(s.repros).map(String));
    const out = {}, resolve = s.resolve || (() => null);
    const at = name => { const k = name == null || name === '' ? null : resolve(String(name)); if (k == null) return null; return out[k] || (out[k] = { count: 0, ac: 0, ts: 0, qas: 0, state: 'neutral', failing: [], stale: [] }); };
    for (const a of list(s.acceptance)) {
      if (!a || typeof a !== 'object' || !reqs.has(String(a.requirement))) continue;
      const b = at(a.element); if (!b) continue;
      b.ac++; b.count++;
      const st = PR.state(a, list(s.behaviour), list(s.ledger));
      if (st === 'fail') { b.state = 'fail'; b.failing.push(String(a.id)); } else if (st === 'stale') b.stale.push(String(a.id));
    }
    for (const q of list(s.scenarios)) {
      if (!q || typeof q !== 'object' || !reqs.has(String(q.requirement))) continue;
      const b = at(q.artifact); if (b) { b.qas++; b.count++; }
    }
    for (const t of list(s.testScenarios)) {
      if (!t || typeof t !== 'object') continue;
      const mine = reqs.has(String(t.requirement)) || (t.repro_of != null && [].concat(t.repro_of).some(r => repros.has(String(r))));
      const b = mine ? at(t.element) : null; if (b) { b.ts++; b.count++; }
    }
    return out;
  }
  return { STEPS, KEYS, of, indexOf, stepForAction, badges };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Wizard;
