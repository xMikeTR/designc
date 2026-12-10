/* designc desktop: the design review of a work item. Pure, no I/O, dual-loaded like work.js and patterns.js:
   <script src="design-review.js"> in the renderer (after core.js, landing.js and patterns.js), require('./renderer/design-review.js') from tests.
   structure() says whether a change alters the design's structure, from the item's landing and from the model before and after;
   findings() lists what a senior would ask about it, each from evidence in the model, with the one click that converts it.
   Neither is a gate by itself: Work.reviewGate blocks a freeze only until the person has judged the findings and recorded the review.
   Kept out of core-blast.js: that file answers questions about one model, this one joins a landing and two models, and is review-only. */
const DesignReview = (() => {
  const CORE = typeof Core !== 'undefined' ? Core : (typeof require !== 'undefined' ? require('./core.js') : null);
  const LANDING = typeof Landing !== 'undefined' ? Landing : (typeof require !== 'undefined' ? require('./landing.js') : null);
  const P = typeof Patterns !== 'undefined' ? Patterns : (typeof require !== 'undefined' ? require('./patterns.js') : null);
  const list = v => (Array.isArray(v) ? v : []);
  const str = v => (v == null ? '' : String(v)).trim();
  const METHOD_ROUTE = /^[A-Za-z]+\s+\//;
  const VERDICTS = ['converted', 'accepted', 'dismissed'];

  const zoneOf = (m, id) => { let c = m.elements.get(id); while (c) { const z = CORE.get(c, 'd.zone'); if (z) return z; c = c.parent ? m.elements.get(c.parent) : null; } return null; };
  const under = (m, id, anc) => { for (let c = m.elements.get(id), n = 0; c && n < 50; c = c.parent ? m.elements.get(c.parent) : null, n++) if (c.id === anc) return true; return false; };
  const byName = (m, name) => [...m.elements.values()].find(e => e.name === name) || null;
  // One item, or a list of them (a change's units, each {id, elements}). Everything below reads the list.
  const itemsOf = x => (Array.isArray(x) ? x.filter(Boolean) : x ? [x] : []);
  const elementsOf = x => [...new Set(itemsOf(x).flatMap(i => list(i.elements)))];
  const isAgent = e => !!(e && e.tags && e.tags.has && e.tags.has('Agent'));

  // What the landing says is new. record: the item's layer(s) (an array of landing records, or one); index: Landing.buildIndex(model, facts).
  // A new container, a new endpoint, or a call between two containers the model has no relationship between. A new component or type
  // in a container that already exists is code level, and is not counted.
  function landingReasons(records, index, after) {
    const out = [], recs = list(Array.isArray(records) ? records : [records]).filter(Boolean);
    if (!recs.length || !index) return out;
    const seen = new Set();
    const add = (kind, text) => { if (!seen.has(text)) { seen.add(text); out.push({ kind, text, source: 'landing' }); } };
    for (const rec of recs) {
      const nodes = [rec.entry && rec.entry.node, ...list(rec.path).map(p => p && p.node), ...list(rec.changes).map(c => c && c.node)].map(str).filter(Boolean);
      for (const n of nodes) {
        const r = LANDING.resolve(index, n);
        if (r.status !== 'new') continue;
        if (r.newContainer) add('element', `the landing adds a new container, ${r.containerName || n}`);
        else if (index.hasFacts !== false && r.rest && METHOD_ROUTE.test(r.rest) && !n.endsWith('#handler')) add('element', `the landing adds a new endpoint, ${r.rest}, on ${r.containerName}`);
      }
      // A step from one container to another with no relationship between them in the model is a new call.
      const steps = list(rec.path).map(p => p && str(p.node)).filter(Boolean).map(n => LANDING.resolve(index, n)).filter(r => r.status === 'mapped' || r.newContainer);
      for (let i = 1; i < steps.length; i++) {
        const a = steps[i - 1], b = steps[i], ka = a.container || a.containerName, kb = b.container || b.containerName;
        if (!ka || !kb || ka === kb) continue;
        const nameOf = r => (r.container ? (index.els.get(r.container) || {}).name : r.containerName) || '?';
        const known = a.container && b.container && after && after.rels.some(x => (under(after, x.src, a.container) && under(after, x.dst, b.container)) || (under(after, x.src, b.container) && under(after, x.dst, a.container)));
        if (!known) add('relationship', `the landing adds a call from ${nameOf(a)} to ${nameOf(b)}, which the model has no relationship for`);
      }
    }
    return out;
  }

  // What the landing places: {placed: distinct nodes it names, existing: how many of them are already in the model (a container,
  // component or endpoint that exists)}. The positive evidence behind "no structural change": with placed 0 nothing is known.
  function landingEvidence(records, index) {
    const recs = list(Array.isArray(records) ? records : [records]).filter(Boolean), nodes = new Set();
    for (const rec of recs) for (const n of [rec.entry && rec.entry.node, ...list(rec.path).map(p => p && p.node), ...list(rec.changes).map(c => c && c.node)].map(str).filter(Boolean)) nodes.add(n);
    const existing = index ? [...nodes].filter(n => LANDING.resolve(index, n).status === 'mapped').length : 0;
    return { placed: nodes.size, existing };
  }

  // What the model says changed. before may be null (no earlier handover to compare with): then nothing is claimed from the model.
  // scope(item, before, after): the names of the item's own elements and their direct parents and children, in either model.
  function scopeNames(item, before, after) {
    const names = new Set();
    for (const m of [before, after]) {
      if (!m) continue;
      for (const n of elementsOf(item)) {
        const e = byName(m, n); if (!e) continue;
        names.add(e.name);
        const p = e.parent ? m.elements.get(e.parent) : null; if (p) names.add(p.name);
        for (const c of m.elements.values()) if (c.parent === e.id) names.add(c.name);
      }
    }
    return names;
  }

  // item null: every change in the model counts. With an item: only a change on one of its elements (or their parents or children),
  // or on a relationship with one end among them, so a change elsewhere does not make this item structural.
  function modelReasons(before, after, item = null) { // item: null, one item, or a list of units
    const out = [];
    if (!before || !after) return { reasons: out, diff: null };
    let diff = CORE.diffModels(before, after);
    if (item) {
      const sc = scopeNames(item, before, after);
      diff = { ...diff, elements: diff.elements.filter(e => sc.has(e.name) || (e.renamedFrom && sc.has(e.renamedFrom))), rels: diff.rels.filter(r => r.ends.some(n => sc.has(n))) };
    }
    const add = (kind, text) => out.push({ kind, text, source: 'model' });
    for (const e of diff.elements) {
      const a = e.afterId != null ? after.elements.get(e.afterId) : null;
      if (e.change === 'added') add(isAgent(a) ? 'agent' : 'element', `${isAgent(a) ? 'agent' : 'element'} ${e.name} is added`);
      else if (e.change === 'removed') add('element', `element ${e.name} is removed`);
      else add(isAgent(a) ? 'agent' : 'element', `${isAgent(a) ? 'agent' : 'element'} ${e.name} changes ${e.fields.map(f => f.field).join(', ')}`);
    }
    for (const r of diff.rels) {
      add('relationship', `relationship ${r.label} is ${r.change}${r.change === 'changed' ? ` (${r.fields.map(f => f.field).join(', ')})` : ''}`);
      if (r.change === 'removed') continue;
      const rel = after.rels.find(x => (after.elements.get(x.src) || {}).name === r.ends[0] && (after.elements.get(x.dst) || {}).name === r.ends[1]);
      if (!rel) continue;
      const zs = zoneOf(after, rel.src), zd = zoneOf(after, rel.dst);
      if (zs && zd && zs !== zd) add('boundary', `${r.label} crosses a trust boundary (${zs} to ${zd})`);
      for (const id of [rel.src, rel.dst]) if (isAgent(after.elements.get(id))) { add('agent', `agent ${after.elements.get(id).name} has a ${r.change === 'added' ? 'new' : 'changed'} connection`); break; }
    }
    return { reasons: out, diff };
  }

  // {structural, reasons: [{kind: element|relationship|boundary|agent, text, source: landing|model}], known: {landing, model}, diff}.
  // landing: the item's layer record(s); index: Landing.buildIndex(after, facts); before / after: parsed models (before may be null).
  function structure({ landing = null, index = null, before = null, after = null, item = null } = {}) {
    const lr = landingReasons(landing, index, after), mr = modelReasons(before, after, item);
    const reasons = [...lr, ...mr.reasons];
    return { structural: reasons.length > 0, reasons, known: { landing: !!index && list(Array.isArray(landing) ? landing : [landing]).filter(Boolean).length > 0, model: !!before }, evidence: landingEvidence(landing, index), diff: mr.diff };
  }

  // The elements and relationships the change touches, for the findings: the own elements of the item (or of every unit in a list), plus
  // what the diff added or changed. Exported: the change's pre-merge review (C4) reads it for the union of its units.
  function touched(model, item, diff) {
    const ids = new Set(), rels = new Set();
    for (const n of elementsOf(item)) { const e = CORE.resolveElement ? CORE.resolveElement(model, n) : byName(model, n); if (e) ids.add(e.id); }
    if (diff) {
      for (const e of diff.elements) if (e.change !== 'removed' && e.afterId != null) ids.add(e.afterId);
      for (const r of diff.rels) {
        if (r.change === 'removed') continue;
        for (const x of model.rels) if ((model.elements.get(x.src) || {}).name === r.ends[0] && (model.elements.get(x.dst) || {}).name === r.ends[1]) { rels.add(x); ids.add(x.src); ids.add(x.dst); }
      }
    }
    // With no diff, the relationships on the item's own elements are what it can change.
    if (!diff) for (const x of model.rels) if (ids.has(x.src) || ids.has(x.dst)) rels.add(x);
    return { ids, rels };
  }

  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const nameOf = (m, id) => (m.elements.get(id) || {}).name || '?';

  // The findings, each from evidence in the model: {id, source: lint|blast|stride|capacity|question, title, principle, ask, evidence, convert}.
  // convert is the one click: {tool: 'mint_decision'|'mint_quality_scenario', args} (the card the person approves) or {grill: text} (Grill-me, pre-filled).
  // model: the current model. item: the work item, or a list of units ({id, elements}) for a whole change. structure: structure()'s result (for its diff). review: DesigncCanvas.review (generate, capacity),
  // optional; requirement: a requirement id for a decision or scenario; concern: the page sentence a quality scenario quotes, or null.
  function findings(model, item, { structure: st = null, review = null, requirement = null, concern = null } = {}) {
    if (!model) return [];
    const out = [], t = touched(model, item, st && st.diff);
    const kind = Array.isArray(item) ? null : item && item.kind;
    const who = itemsOf(item).map(i => i.id).join(', ');
    const grill = text => ({ grill: text });
    // 1. Lint findings on what the change touches, with the principle and the question behind each rule.
    const live = CORE.check(model).filter(d => !d.suppressed && (d.sev === 'error' || d.sev === 'warn'));
    for (const d of live) {
      const p = P.principleFor(d.code); if (!p) continue;
      const rel = d.loc.kind === 'element' ? null : model.relById.get(d.loc.id);
      const hit = d.loc.kind === 'element' ? t.ids.has(d.loc.id) : !!rel && (t.ids.has(rel.src) || t.ids.has(rel.dst));
      if (hit) out.push({ id: `lint:${d.code}:${slug(d.loc.label)}`, source: 'lint', title: `${d.code} on ${d.loc.label}: ${d.msg}`, principle: p.principle, ask: p.ask, evidence: `${d.code} on ${d.loc.label}`, convert: grill(`Design review finding ${d.code} on ${d.loc.label}: ${d.msg} ${p.ask} Ask me one question at a time.`) });
    }
    // 2. Blast radius of each touched element: who is hurt when it misbehaves.
    const bp = P.principleFor('DC003');
    for (const id of t.ids) {
      const e = model.elements.get(id); if (!e || e.kind === 'person') continue;
      const r = CORE.blastRadius(model, id, { mode: 'misbehaves' });
      const hurt = r && !r.error ? [...r.down, ...r.degraded] : [];
      if (!hurt.length) continue;
      const names = hurt.map(x => x.name).slice(0, 5).join(', ') + (hurt.length > 5 ? ` and ${hurt.length - 5} more` : '');
      out.push({ id: `blast:${slug(e.name)}`, source: 'blast', title: `If ${e.name} misbehaves, ${hurt.length} other ${hurt.length === 1 ? 'element is' : 'elements are'} affected: ${names}`, principle: bp.principle, ask: bp.ask, evidence: `blast radius of ${e.name}`,
        convert: grill(`Design review: if ${e.name} misbehaves, ${names} are affected. ${bp.ask} Ask me one question at a time.`) });
    }
    // 3. STRIDE for each touched relationship that crosses a trust boundary. Only Spoofing and Tampering have a gap the model can show;
    //    the other four are always open, so they are not findings.
    for (const r of t.rels) {
      const zs = zoneOf(model, r.src), zd = zoneOf(model, r.dst);
      if (!zs || !zd || zs === zd) continue;
      const flow = `${nameOf(model, r.src)} → ${nameOf(model, r.dst)}`, dst = nameOf(model, r.dst);
      const gaps = [['Spoofing', CORE.get(r, 'd.authenticated') !== 'yes', 'authenticated', `${dst} authenticates its callers on ${flow}`], ['Tampering', CORE.get(r, 'd.encrypted') !== 'yes', 'encrypted', `${flow} is encrypted in transit`]];
      for (const [cat, gap, prop, claim] of gaps) {
        if (!gap) continue;
        const p = P.strideFor(cat);
        out.push({ id: `stride:${cat.toLowerCase()}:${slug(flow)}`, source: 'stride', title: `${cat}: ${flow} crosses ${zs} to ${zd} and d.${prop} is not yes`, principle: p.principle, ask: p.ask, evidence: `d.${prop} on ${flow}`,
          convert: { grill: `${p.principle} ${p.ask} On ${flow} (${zs} to ${zd}), d.${prop} is not yes. Is it meant to be? If so, propose a model edit that sets d.${prop} on that relationship with d.why; if the risk is deliberately accepted, say so and mint an accept decision. ${requirement ? `Requirement ${requirement}. ` : ''}Design review of ${who}.` } });
      }
    }
    // 4. A performance item: the capacity estimate (with its assumptions stated) and the open performance questions on its elements.
    if (kind === 'performance' && review) {
      const cap = review.capacity({}), first = list(item.elements).find(n => byName(model, n)), peak = Math.ceil(cap.peakRps);
      if (first && peak > 0) {
        const c = cap.input, assume = `${c.dailyActiveUsers} daily users, ${c.requestsPerUserPerDay} requests each, peak ${c.peakFactor} times the average`;
        const id = `QAS-${slug(item.id)}-peak`.slice(0, 60);
        out.push({ id: 'capacity:peak', source: 'capacity', title: `At the default assumptions (${assume}) the peak is about ${peak} requests per second on ${first}`, principle: 'Size from a stated load, not a feeling.', ask: `What load must ${first} carry at peak, and what does the person who owns it say is acceptable?`, evidence: `capacity estimate, assumptions: ${assume}`,
          convert: requirement && concern
            ? { tool: 'mint_quality_scenario', args: { requirement, id, title: `Peak load on ${first}`, attribute: 'performance', artifact: first, stimulus: `About ${peak} requests per second at peak (an estimate from default assumptions)`, environment: `Peak load, assuming ${assume}`, response: `${first} serves the load within its agreed limits`, measure: { metric: 'peak requests per second', op: '>=', value: peak, unit: 'req/s' }, importance: 'medium', difficulty: 'medium', quote: concern, proposed: true } }
            : grill(`Design review of ${item.id}: at the default assumptions (${assume}) the peak load on ${first} is about ${peak} requests per second. What load and latency does it have to meet? Ask me one question at a time; never invent a number.`) });
      }
      const g = review.generate(CORE, model, []);
      for (const q of g.quality) {
        const e = byName(model, q.element); if (!e || !t.ids.has(e.id)) continue;
        for (const x of q.questions) if (['Performance', 'Scalability', 'Availability'].includes(x.attr) && x.status === 'open')
          out.push({ id: `question:${slug(q.element)}:${slug(x.attr)}`, source: 'question', title: `${q.element}, ${x.attr.toLowerCase()}: ${x.question}`, principle: 'A quality target nobody wrote down cannot be checked.', ask: x.question, evidence: `${x.prop} is not set on ${q.element}`, convert: grill(`Design review of ${item.id}: ${q.element} has no ${x.attr.toLowerCase()} target (${x.prop} is not set). ${x.question} Ask me one question at a time; never invent a number.`) });
      }
    }
    return out;
  }

  // judged: {findingId: {verdict, reason?}}. Accepted and dismissed need a reason; converted does not (the record it made is the reason).
  const judgementProblem = j => (!j || !VERDICTS.includes(j.verdict) ? 'not judged' : j.verdict !== 'converted' && !str(j.reason) ? 'a reason is required' : null);
  const unjudged = (fs, judged) => list(fs).filter(f => judgementProblem((judged || {})[f.id]));
  // The state of one item's review. recorded: a design_reviewed event exists for it. Required means structural: it blocks the freeze.
  function stateOf({ structural = false, performance = false, recorded = false } = {}) {
    return { required: !!structural && !recorded, offered: !structural && !!performance && !recorded, recorded: !!recorded, applies: !!structural || !!performance };
  }
  // The ledger event fields for a recorded review. outcome: reviewed | not_needed.
  function eventOf(item, st, fs, judged, outcome) {
    return { item: item.id, outcome, structural: !!(st && st.structural), basis: list(st && st.reasons).map(r => r.text),
      findings: outcome === 'reviewed' ? list(fs).map(f => ({ id: f.id, source: f.source, verdict: judged[f.id].verdict, ...(judged[f.id].reason ? { reason: str(judged[f.id].reason) } : {}) })) : [] };
  }

  return { VERDICTS, structure, touched, findings, judgementProblem, unjudged, stateOf, eventOf, landingReasons, landingEvidence, modelReasons };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DesignReview;
