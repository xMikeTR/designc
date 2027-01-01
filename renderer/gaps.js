/* designc desktop: the critical gaps of one requirement, in two lenses. Pure, no I/O, dual-loaded like flow.js: <script src="gaps.js"> in
   the renderer, require('./renderer/gaps.js') from tests. Display and navigation only: never a gate input, never a record. It shows the
   gap and names the existing editor or action for it; the person fills it. Nothing here drafts or writes: Write opens an editor; Draft with the agent (an alt, shown less prominently) is the optional agent draft.

   Lens "po" (For the PO / tester) reads what flow.js already worked out (ctx.flow, from Flow.of) plus the registry facts it was given.
   Lens "builder" (What the builder would guess) reads the output of a DRY RUN of the real handover build (Core.handoverPlan, the call
   freeze makes, run with nothing written): a hole is somewhere that output has to leave the Factory build agent guessing.

   ctx (everything the renderer can read; each part may be absent and its rows are then left out):
     requirement: the requirement record ({id, elements: [names], ui, quality, images})
     state: the flowState() input of Flow.of; flow: the Flow.of(state) result; item: the open work item id or null
     scenarioRecs: every test scenario record, with _path (TestScenarios.existingFor reads them)
     scoped: Core.scopedGate(...) for the requirement (errors only; warnings are advisory and never listed)
     screens: [{screen, component, path, bound: bool, approved: bool, rendered: bool, approvable: bool, blocked: 'fix'|'render'|null (Ui.approveState), why, clause, pin: bool}], legacy: [{screen, component}]
     model: the parsed model (Core.parse); resolve: node => Landing.resolve(index, node) (to find an ambiguous landing node)
     plan: the dry run's Core.handoverPlan result, or refused: its refusal text; neither: the dry run has not finished (builder rows wait)
   Returns [{lens: 'po'|'builder', key, label, detail, action, alt?, blocks?}] (blocks: true only for what the gate or the real build refuses; every other row is advice and never stops a freeze) where action is null (no editor exists for it) or
     {type: 'flow', action, label, item?, element?}   a flow.js `next` action (flowNext in app.js runs it),
     {type: 'data', attr, value, label, title?}       a button the document click handler already runs (data-file, data-tsbind, ...),
     {type: 'clause', clause}                         a gate clause: the view draws the buttons clauseActions() gives it. */
const Gaps = (() => {
  const TS = typeof TestScenarios !== 'undefined' ? TestScenarios : require('./test-scenarios.js');
  const LENSES = [{ key: 'po', title: 'For the PO / tester' }, { key: 'builder', title: 'What the builder would guess' }];
  const MAX_GATE = 3; // a long list of blockers is the gate's to show: the card names the first few and points at the rest
  // alt: one secondary action, or a list of them (alt is then the first, alts all).
  const row = (lens, key, label, detail, action, alt) => { const l = (Array.isArray(alt) ? alt : alt ? [alt] : []).filter(Boolean); return { lens, key, label, detail, action: action || null, ...(l.length ? { alt: l[0] } : {}), ...(l.length > 1 ? { alts: l } : {}) }; };
  const altsOf = n => (n && Array.isArray(n.alts) ? n.alts : n && n.alt ? [n.alt] : []);
  const flowAct = (n, fallbackLabel) => (n ? { type: 'flow', action: n.action, label: n.label || fallbackLabel, ...(n.secondary ? { secondary: true } : {}), ...(n.item ? { item: n.item } : {}), ...(n.element ? { element: n.element } : {}) } : null);
  // The one button for a screen that is not approved. Another UI clause first: take the person to it (a pin clause has its Pin or Re-pin
  // button, any other opens the spec); rendering again would not help. Else approve a render that is current, else render.
  const screenAct = (sp, hint) => sp.blocked === 'fix' ? (sp.pin ? { type: 'clause', clause: sp.clause } : { type: 'data', attr: 'data-file', value: sp.path, label: 'Open the spec' })
    : sp.approvable ? { type: 'data', attr: 'data-uiapprove', value: sp.screen, label: 'Approve previews' }
    : { type: 'data', attr: 'data-uirender', value: sp.screen, label: 'Render previews', ...(hint ? { title: "Runs the Factory's preview command and shows its output" } : {}) };
  const file = (plan, name) => (plan && Array.isArray(plan.files) ? plan.files.find(f => f.path.endsWith('/' + name)) : null);
  const json = (plan, name) => { const f = file(plan, name); if (!f) return null; try { return JSON.parse(f.text); } catch { return null; } };

  function poRows(ctx, reqId) {
    const out = [], s = ctx.state || {}, flow = ctx.flow, by = (flow && flow.nextBy) || {};
    const step = k => (flow && flow.steps ? flow.steps.find(x => x.key === k) : null);
    if (!(s.elements > 0)) out.push(row('po', 'mapped', 'Not mapped to any element', `${reqId} names no design element, so nothing says what it changes.`, flowAct(by.mapped), altsOf(by.mapped).map(a => flowAct(a))));
    const left = (s.unfinished || {}), fin = (k, action) => (Array.isArray(left[k]) && left[k].length ? { type: 'flow', action, label: `Finish ${left[k][0].id}` } : null);
    if (!(s.acceptance > 0)) out.push(row('po', 'acceptance', fin('acceptance', 'finishacc') ? 'Acceptance criteria not finished' : 'No acceptance criteria', fin('acceptance', 'finishacc') ? `${left.acceptance[0].id} is still the template: fill in what it says.` : 'Nothing says what "done" looks like, so there is nothing to check the build against.', fin('acceptance', 'finishacc') || { type: 'data', attr: 'data-gapwrite', value: `acceptance|${reqId}`, label: 'Write', title: 'Opens the acceptance editor for this requirement' }, { type: 'flow', action: 'acceptance', label: 'Draft with the agent', secondary: true }));
    const ex = TS.existingFor(ctx.scenarioRecs || [], reqId);
    if (ex.total === 0) out.push(row('po', 'scenarios', fin('scenarios', 'finishscn') ? 'Test scenarios not finished' : 'No test scenarios', fin('scenarios', 'finishscn') ? `${left.scenarios[0].id} is still the template: fill in what it says.` : 'No example of the behaviour is written down for the tester or the builder.', fin('scenarios', 'finishscn') || { type: 'data', attr: 'data-gapwrite', value: `scenarios|${reqId}`, label: 'Write', title: 'Opens a new test scenario file for this requirement' }, { type: 'flow', action: 'scenarios', label: 'Draft with the agent', secondary: true }));
    // Screens: only when there is a UI. `ui: none` is the person's answer; an element that merely looks like UI is asked, not assumed.
    const u = s.ui && typeof s.ui === 'object' ? s.ui : null;
    const shown = new Set(); // UI element names a row above already speaks for: a required gate clause about them is not listed again
    if (u && u.none) { /* recorded: no UI here, so no screen is missing */ }
    else if (u && u.tagged.length && s.screen && s.screen.none && !s.screen.required) { /* recorded `screen_spec: none`: no screen spec is wanted, so none is missing */ }
    else if (u && u.tagged.length && s.screen && !s.screen.pack) {
      // No pack: ONE row for the requirement, instead of a "no screen" or "preview not approved" row per element. A handed-over item is not reopened.
      const scr = step('screened');
      if (!scr || scr.state === 'open') { u.tagged.forEach(n => shown.add(n)); out.push(row('po', 'uipack', 'No UI pack pinned', `${reqId} changes a screen, but without a pinned UI pack no spec, previews or page tests run. The build will not check how it looks.`, flowAct(by.screened), altsOf(by.screened).map(a => flowAct(a)))); }
    }
    else if (u && u.tagged.length) {
      for (const name of u.tagged) {
        const sp = (ctx.screens || []).find(x => (x.element || x.component) === name);
        if (!sp) {
          shown.add(name);
          const lg = (ctx.legacy || []).find(x => (x.element || x.component) === name);
          out.push(row('po', `screen:${name}`, `${name} has no screen`, `No ui/specs file draws ${name}${lg ? `; a legacy spec (${lg.screen}) can be copied as the start` : ''}.`, lg ? { type: 'data', attr: 'data-uicopy', value: lg.screen, label: 'Copy legacy spec' } : null));
        } else if (!sp.approved) {
          shown.add(name);
          out.push(row('po', `screen:${name}`, `${name}: preview not approved`, sp.blocked === 'fix' ? `Screen ${sp.screen} cannot be approved yet. ${sp.why}` : `Screen ${sp.screen} has no approved preview. ${sp.rendered ? 'Look at the rendered pictures, then approve.' : 'Render the previews first.'}`, screenAct(sp, true)));
        }
      }
    } else if (u && (u.likely.length || u.images)) out.push(row('po', 'ui', 'Is there a UI?', u.likely.length ? `${u.likely[0]} looks like a web front end but is not tagged UI.` : 'The page has mock-ups but no UI element is mapped.', flowAct(by.specified), altsOf(by.specified).map(a => flowAct(a))));
    const q = step('qualified');
    if (q && q.state === 'open') out.push(row('po', 'quality', 'Quality not answered', 'Speed, volume and availability needs are neither written as scenarios nor recorded as "none".', flowAct(by.qualified), altsOf(by.qualified).map(a => flowAct(a))));
    // The gate's own words for a gap already listed above (unmapped, no acceptance criteria) are not listed twice.
    const all = (ctx.scoped && ctx.scoped.clauses) || [];
    // An item's gate also holds its sibling requirements' clauses: a row of this requirement speaks only for its own (a sibling's keeps its own gate row and button).
    const mineC = c => c.requirement == null || String(c.requirement) === String(reqId);
    const hidden = c => (c.kind === 'ui' && c.required && (c.about || []).length && c.about.every(n => shown.has(n))) || (mineC(c) && ((c.kind === 'requirement' && !(s.elements > 0)) || (c.kind === 'acceptance' && /no acceptance criteria/i.test(String(c.text)) && !(s.acceptance > 0)) || (c.kind === 'acceptance' && c.todo && !(s.acceptance > 0))));
    const clauses = all.filter(c => !hidden(c));
    // A clause the card shows as a friendlier row above still refuses a freeze: that row blocks.
    const spoken = all.filter(hidden), mark = (k, yes) => { if (yes) out.forEach(r => { if (r.key === k) r.blocks = true; }); };
    mark('mapped', spoken.some(c => c.kind === 'requirement'));
    mark('acceptance', spoken.some(c => c.kind === 'acceptance'));
    for (const c of spoken) if (c.kind === 'ui') { mark('uipack', true); (c.about || []).forEach(n => mark(`screen:${n}`, true)); }
    clauses.slice(0, MAX_GATE).forEach((c, i) => out.push({ ...row('po', c.kind === 'code' && c.el ? `code:${c.el}` : `gate:${i}:${c.kind}`, 'Blocking error in its scope', String(c.text || c.kind), { type: 'clause', clause: c }), blocks: true }));
    // A sibling requirement's missing criteria: the generic clause button would open the editor with no requirement, so it gets the one that names it.
    out.forEach(r => { const c = r.action && r.action.clause; if (c && c.kind === 'acceptance' && c.requirement != null && /^\S+ has no acceptance criteria$/.test(String(c.text))) r.action = { type: 'data', attr: 'data-gapwrite', value: `acceptance|${c.requirement}`, label: 'Write', title: 'Opens the acceptance editor for this requirement' }; });
    // The overflow row is counted in forRequirement, once the builder lens has had its say (a code clause it also shows is one blocker, not two).
    if (clauses.length > MAX_GATE) out.push({ ...row('po', 'gate:more', '', 'The gate in Design lists them all.', null), blocks: true, over: clauses.slice(MAX_GATE) });
    const landed = step('landed');
    if (landed && landed.state === 'open') out.push(row('po', 'landing', s.landing === 'proposed' ? 'Where it lands is not approved' : 'Not placed on the code map', s.landing === 'proposed' ? 'The change is drawn but nobody has approved it, so the handover carries no landing.' : 'Nothing says where the change goes in the code.', flowAct(by.landed)));
    return out;
  }

  // The nearest container (or the system) an element sits in, to tell a call that stays inside one container from one that crosses.
  function homeOf(model, id) {
    for (let e = model.elements.get(id), n = 0; e && n < 50; e = e.parent ? model.elements.get(e.parent) : null, n++) if (e.kind === 'container' || e.kind === 'softwareSystem') return e.id;
    return id;
  }

  function builderRows(ctx, reqId) {
    const out = [], plan = ctx.plan, req = ctx.requirement || {}, mine = new Set((req.elements || []).map(String));
    if (ctx.refused) {
      const msg = String(ctx.refused).replace(/^handover refused:\s*/i, '');
      let m;
      if ((m = /screen (\S+) is not bound/.exec(msg)) || (m = /screen (\S+) has no approved previews/.exec(msg))) {
        const sp = (ctx.screens || []).find(x => x.screen === m[1]);
        out.push(row('builder', `screen:${sp ? (sp.element || sp.component) : m[1]}`, `Screen ${m[1]} would stop the handover`, msg, sp ? screenAct(sp, false) : null));
      } else if ((m = /scenario (\S+?):/.exec(msg)) && (ctx.scenarioRecs || []).some(r => String(r.id) === m[1] && r._path)) {
        out.push(row('builder', `scn:${m[1]}`, `Scenario ${m[1]} would stop the handover`, msg, { type: 'data', attr: 'data-file', value: ctx.scenarioRecs.find(r => String(r.id) === m[1]).path || ctx.scenarioRecs.find(r => String(r.id) === m[1])._path, label: 'Open scenario' }));
      } else if (/no code area, own or inherited/.test(msg)) {
        for (const [, id] of msg.matchAll(/'([^']+)'/g)) out.push(row('builder', `code:${id}`, `${id} has no code area`, 'Neither the element nor its container declares d.code, so the handover is refused: the build cannot succeed without somewhere to write.', { type: 'data', attr: 'data-a', value: 'suggestcode', el: id, label: 'Suggest code areas', title: 'Matches designed elements to the code map by name; you see every area before anything is written' }));
      } else out.push(row('builder', 'refused', 'The handover cannot be built', msg, null));
      out.forEach(r => { r.blocks = true; }); // the real build refused: these stop a freeze
      return out;
    }
    if (!plan) return out;
    const recOf = id => (ctx.scenarioRecs || []).find(r => String(r.id) === String(id));
    // 1. A scenario or its examples the handover leaves out: the builder gets no test from it, so it must invent the behaviour.
    const scn = json(plan, 'scenarios.json');
    for (const k of scn ? scn.skipped || [] : []) {
      const r = recOf(k.scenario);
      if (!r || String(r.requirement) !== String(reqId)) continue;
      const p = r._path || r.path;
      const bind = /^(minted|not bound)/.test(k.reason);
      out.push(row('builder', `scn:${k.scenario}`, bind ? `${k.scenario} is not bound` : `${k.scenario} gives the builder no test`, k.reason, p ? (bind ? { type: 'data', attr: 'data-tsbind', value: p, label: 'Bind' } : { type: 'data', attr: 'data-file', value: p, label: 'Open scenario' }) : null));
    }
    // 2. A touched container or component with no code area (d.code): the builder must guess where its code goes.
    const els = json(plan, 'elements.json');
    for (const e of els ? els.elements || [] : []) {
      if (!e.in_scope || !mine.has(e.name) || !(e.kind === 'container' || e.kind === 'component') || (e.code && e.code.length)) continue;
      out.push(row('builder', `code:${e.id}`, `${e.id} has no code area`, 'The element declares no d.code, so the builder must guess which folder holds its code.', { type: 'data', attr: 'data-a', value: 'suggestcode', el: e.id, label: 'Suggest code areas', title: 'Matches designed elements to the code map by name; you see every area before anything is written' }));
    }
    // 3. A relationship the requirement crosses, between containers, that names no operation or event: no interface reached either end.
    if (els && ctx.model) {
      const m = ctx.model, covered = new Set();
      for (const e of els.elements || []) for (const i of e.interfaces || []) covered.add(`${i.rel.from}\0${i.rel.to}`);
      const seen = new Set();
      for (const r of m.rels || []) {
        const a = m.elements.get(r.src), b = m.elements.get(r.dst);
        if (!a || !b || a.kind === 'person' || b.kind === 'person' || m.isAncestor(r.src, r.dst) || m.isAncestor(r.dst, r.src)) continue;
        if (!mine.has(a.name) && !mine.has(b.name)) continue;
        if ((a.tags && a.tags.has && a.tags.has('External')) || (b.tags && b.tags.has && b.tags.has('External'))) continue; // the contract of someone else's system is not ours to pin
        if (homeOf(m, r.src) === homeOf(m, r.dst)) continue; // inside one container: a call, not a contract
        const from = m.label(r.src), to = m.label(r.dst), k = `${from}\0${to}`;
        if (covered.has(k) || seen.has(k)) continue;
        seen.add(k);
        out.push(row('builder', `rel:${from}->${to}`, `${from} to ${to} has no contract`, 'The relationship names no operation (d.operation) or event (d.message) that resolves, so the builder must guess the request or payload.', null));
      }
    }
    // 4. A landing node that is ambiguous: two answers fit, and the builder would pick one.
    const land = json(plan, 'landing.json');
    if (land && typeof ctx.resolve === 'function') {
      const seen = new Set();
      for (const l of land.landings || []) {
        const nodes = [l.entry && l.entry.node, ...(l.path || []).map(p => p && p.node), ...(l.changes || []).filter(c => c.requirement == null || String(c.requirement) === String(reqId)).map(c => c.node)].filter(Boolean);
        for (const n of nodes) {
          if (seen.has(n)) continue; seen.add(n);
          const res = ctx.resolve(n);
          if (res && res.status === 'ambiguous') out.push(row('builder', `land:${n}`, `${n} is ambiguous`, `More than one place on the code map fits it (${(res.candidates || []).slice(0, 3).join(', ')}).`, { type: 'flow', action: 'reviewland', label: 'Review where it lands', ...(ctx.item ? { item: ctx.item } : {}) }));
        }
      }
    }
    return out;
  }

  // The card's rows, the first lens first. A key never appears twice (the same hole seen by both lenses is shown once, under the PO lens).
  function forRequirement(ctx, reqId) {
    const seen = new Set(), out = [];
    // A requirement with nothing left to do has nothing for the builder to guess.
    const finished = ctx.flow && ctx.flow.next === null;
    for (const r of [...poRows(ctx, reqId), ...(finished ? [] : builderRows(ctx, reqId))]) { if (seen.has(r.key)) { if (r.blocks) { const k = out.find(x => x.key === r.key); if (k) k.blocks = true; } continue; } seen.add(r.key); out.push(r); }
    // "N more": only the overflow blockers no other row already shows. A code clause the dry run lists by the same key is that row, which then blocks.
    const more = out.find(r => r.key === 'gate:more');
    if (more) {
      const left = more.over.filter(c => { const k = c.kind === 'code' && c.el ? `code:${c.el}` : null, v = k && out.find(x => x.key === k); if (v) v.blocks = true; return !v; });
      delete more.over;
      if (left.length) more.label = `${left.length} more blocking errors in its scope`; else out.splice(out.indexOf(more), 1);
    }
    return out;
  }
  return { forRequirement, LENSES };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Gaps;
