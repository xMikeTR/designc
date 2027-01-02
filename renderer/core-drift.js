// ===== designc core: drift: designed vs as-built =====
// Part of Core, split out of core.js with no behaviour change. Dual-loaded like core.js: a classic script in the
// renderer (after core.js) and required by core.js under Node. It reads what it needs from Core and adds its functions to it.
(Core => {
  const { get, PP } = Core._shared;
  // ---------- drift: designed vs as-built ----------
  const key = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  // An element a pipeline names: its elements.json id (System/Container/Component, as `m.label` and handoverElements write it) first, then a
  // name or d.aka that exactly one element carries. Null when unknown or ambiguous.
  // resolveElementDetail(m, ref, {by}) says why as well: {element} | {unresolved: true} | {ambiguous: true, candidates: [System/Container paths]}.
  // by 'any' (default): the path first, then a name or d.aka compared without case and punctuation. by 'name': the exact element name only
  // (what a decision's binds are matched to findings by). resolveElement below is the same lookup, with the null for both failures.
  const pathOf = (m, e) => { const parts = []; for (let c = e; c; c = c.parent ? m.elements.get(c.parent) : null) parts.unshift(c.name); return parts.join('/'); };
  function resolveElementDetail(m, ref, { by = 'any' } = {}) {
    if (ref == null || ref === '') return { unresolved: true };
    const text = String(ref);
    const all = [...m.elements.values()];
    const out = list => (list.length === 1 ? { element: list[0] } : list.length ? { ambiguous: true, candidates: list.map(e => pathOf(m, e)) } : { unresolved: true });
    if (by === 'name') return out(all.filter(e => e.name === text));
    const byId = all.filter(e => pathOf(m, e) === text);
    if (byId.length === 1) return { element: byId[0] };
    const k = key(text);
    if (!k) return { unresolved: true };
    const named = all.filter(e => [e.name, ...(get(e, 'd.aka') || [])].some(n => key(n) === k));
    return out(named.length ? named : byId);
  }
  function resolveElement(m, ref) { const r = resolveElementDetail(m, ref); return r.element || null; }

  function drift(m, ledger) {
    const find = ref => { const e = resolveElement(m, ref); return e && e.kind !== 'person' ? e : null; };
    const built = ledger.filter(e => e.kind === 'asbuilt_edge');
    if (!built.length) return null;
    const unknownEls = new Set(), undeclared = [], seen = new Set(), mapped = new Set();
    const designed = new Set(m.rels.filter(r => m.elements.get(r.src).kind !== 'person').map(r => r.src + '>' + r.dst));
    for (const b of built) {
      const s = find(b.from), d = find(b.to);
      if (!s) unknownEls.add(b.from); if (!d) unknownEls.add(b.to);
      if (!s || !d) continue;
      mapped.add(s.id); mapped.add(d.id); seen.add(s.id + '>' + d.id);
      if (!designed.has(s.id + '>' + d.id)) undeclared.push({ from: s.name, to: d.name });
    }
    const unrealised = m.rels.filter(r => designed.has(r.src + '>' + r.dst) && mapped.has(r.src) && !seen.has(r.src + '>' + r.dst))
      .map(r => ({ from: m.elements.get(r.src).name, to: m.elements.get(r.dst).name }));
    return { undeclared, unrealised, unknownEls: [...unknownEls] };
  }

  // ---------- drift: designed model vs extracted as-built model ----------
  function driftModels(design, built) {
    const idx = new Map();
    for (const e of design.elements.values()) {
      if (e.kind === 'person') continue;
      [e.name, ...(get(e, 'd.aka') || [])].forEach(n => { if (!idx.has(key(n))) idx.set(key(n), e); });
    }
    const hasKids = m => new Set([...m.elements.values()].filter(e => e.parent).map(e => e.parent));
    const bKids = hasKids(built), dKids = hasKids(design);
    const toDesign = new Map(), unknownEls = [];
    for (const b of built.elements.values()) {
      if (bKids.has(b.id)) continue;
      const d = idx.get(key(b.name));
      if (d) toDesign.set(b.id, d); else unknownEls.push(b.name);
    }
    const toBuilt = new Map([...toDesign].map(([b, d]) => [d.id, b]));
    const designed = new Map(design.rels.filter(r => design.elements.get(r.src).kind !== 'person').map(r => [r.src + '>' + r.dst, r]));
    const relStatus = new Map(), undeclared = [], seen = new Set();
    for (const r of built.rels) {
      const s = toDesign.get(r.src), d = toDesign.get(r.dst);
      if (!s || !d) { relStatus.set(r.id, 'unmapped'); continue; }
      const k = s.id + '>' + d.id; seen.add(k);
      if (designed.has(k)) relStatus.set(r.id, 'matched');
      else { relStatus.set(r.id, 'undeclared'); undeclared.push({ from: s.name, to: d.name, builtRel: r.id }); }
    }
    const unrealised = [...designed.entries()].filter(([k, r]) => toBuilt.has(r.src) && !seen.has(k))
      .map(([, r]) => ({ from: design.elements.get(r.src).name, to: design.elements.get(r.dst).name, src: toBuilt.get(r.src), dst: toBuilt.get(r.dst), rel: r }));
    const missingEls = [...design.elements.values()].filter(e => e.kind !== 'person' && !dKids.has(e.id) && !toBuilt.has(e.id)).map(e => e.name);
    // An extracted single-page app whose design match is not tagged UI: the UI-facing rules (acceptance criteria) would skip it.
    const uiUntagged = [...toDesign].filter(([b, d]) => /\bSPA\b/.test(String(built.elements.get(b).technology || '')) && !d.tags.has('UI')).map(([, d]) => d.name);
    return { toDesign, toBuilt, relStatus, undeclared, unrealised, unknownEls, missingEls, uiUntagged };
  }

  // ---------- drift: designed vs extracted, one level down ----------
  // Components are only judged inside a container whose design declares components ("scored"). Everywhere
  // else they are neutral, so a container-only design never shows component warnings.
  // d.code against every file the extraction walk listed (facts.files, repo-relative). Display only: never a finding or a
  // gate clause, because the codebase is not a gate input. null when there is no file list (extracted before it).
  // Split repos: with designc.json repos, facts.files are "<Repo>/<path>" and an element's d.code is relative to the repo its
  // d.repo names (own or nearest ancestor's). An element with no d.repo is matched against the whole path, as before.
  function codeAreaDrift(model, files) {
    if (!Array.isArray(files)) return null;
    const repoOf = e => { for (let c = e; c; c = c.parent ? model.elements.get(c.parent) : null) if (c.props['d.repo'] != null) return String(c.props['d.repo']).trim() || null; return null; };
    const inArea = (a, f) => !a.repo ? PP.matches(a.pattern, f) : f.startsWith(a.repo + '/') && PP.matches(a.pattern, f.slice(a.repo.length + 1));
    const areas = [];
    for (const e of model.elements.values()) {
      if (e.props['d.code'] == null) continue;
      const repo = repoOf(e);
      for (const s of String(e.props['d.code']).split(',')) {
        const p = PP.create(s);
        if (!p.ok) continue;
        const a = { id: e.id, name: e.name, pattern: p.value, ...(repo ? { repo } : {}) };
        a.matched = files.filter(f => inArea(a, f)).length;
        // An exact path matches one file of that name only (the path pattern contract); say so when it names a folder.
        const pre = repo ? repo + '/' : '';
        const under = a.matched || /[*?]/.test(p.value) ? 0 : files.filter(f => f.startsWith(pre + p.value + '/')).length;
        if (under) a.hint = `${p.value} is a folder with ${under} file${under === 1 ? '' : 's'}; an exact path matches a single file. Did you mean ${p.value}/**?`;
        areas.push(a);
      }
    }
    const unclaimed = areas.length ? files.filter(f => !areas.some(a => inArea(a, f))).sort() : [];
    return { areas, unclaimed, files: files.length };
  }

  // Declared intent (facts.intent: the depends_on list a repo document declares, see extract/intent.js) against the model.
  // An entry is present when its normalised name is an element's name or d.aka; no fuzzy matching, so an alias is the fix.
  // Display only, like codeAreaDrift: the document is the codebase's, not a gate input. null when none is configured.
  function intentDrift(model, intent) {
    if (!intent) return null;
    if (intent.error) return { file: intent.file, error: intent.error, declared: 0, missing: [] };
    const have = new Set();
    for (const e of model.elements.values()) [e.name, ...(get(e, 'd.aka') || [])].forEach(n => have.add(key(n)));
    const declared = [...new Set(intent.depends_on || [])];
    return { file: intent.file, declared: declared.length, missing: declared.filter(n => !have.has(key(n))) };
  }

  function driftComponents(design, built) {
    const cmap = driftModels(Core.atLevel(design, 'container'), Core.atLevel(built, 'container'));
    const kids = (m, id) => [...m.elements.values()].filter(e => e.kind === 'component' && e.parent === id);
    const scored = new Set(), adoptable = [], neutral = new Set(), unknownEls = [], missingEls = [];
    const toDesign = new Map(cmap.toDesign);
    for (const c of built.elements.values()) {
      if (c.kind !== 'container') continue;
      const d = cmap.toDesign.get(c.id), bk = kids(built, c.id);
      if (!d) continue;
      const dk = kids(design, d.id);
      if (!dk.length) { if (bk.length) adoptable.push({ built: c.id, design: d.id }); for (const b of bk) neutral.add(b.id); continue; }
      scored.add(c.id);
      const idx = new Map();
      for (const x of dk) [x.name, ...(get(x, 'd.aka') || [])].forEach(n => { if (!idx.has(key(n))) idx.set(key(n), x); });
      for (const b of bk) { const x = idx.get(key(b.name)); if (x) toDesign.set(b.id, x); else unknownEls.push(b.name); }
      for (const x of dk) if (![...toDesign.values()].includes(x)) missingEls.push(x.name);
    }
    for (const c of built.elements.values()) if (c.kind === 'component' && !toDesign.has(c.parent)) neutral.add(c.id);
    const toBuilt = new Map([...toDesign].map(([b, d]) => [d.id, b]));
    const mapEnd = id => {
      const e = built.elements.get(id);
      if (e.kind !== 'component') return toDesign.get(id) || null;
      return scored.has(e.parent) ? toDesign.get(id) || null : toDesign.get(e.parent) || null;
    };
    const anc = (m, e) => { while (e && e.kind === 'component') e = m.elements.get(e.parent); return e; };
    const designed = new Set(design.rels.map(r => r.src + '>' + r.dst));
    const relStatus = new Map(), undeclared = [], seen = new Set();
    for (const r of built.rels) {
      const se = built.elements.get(r.src), de = built.elements.get(r.dst);
      if (se.kind !== 'component' && de.kind !== 'component') continue;
      const s = mapEnd(r.src), d = mapEnd(r.dst);
      if (!s || !d) { relStatus.set(r.id, 'unmapped'); continue; }
      const intra = se.kind === 'component' && de.kind === 'component' && se.parent === de.parent;
      if (s === d || (intra && !scored.has(se.parent))) { relStatus.set(r.id, 'neutral'); continue; }
      const direct = designed.has(s.id + '>' + d.id);
      const ok = intra ? direct : direct || designed.has(anc(design, s).id + '>' + anc(design, d).id);
      if (ok) { relStatus.set(r.id, 'matched'); seen.add(s.id + '>' + d.id); }
      else { relStatus.set(r.id, 'undeclared'); undeclared.push({ from: s.name, to: d.name, builtRel: r.id }); }
    }
    const unrealised = design.rels.filter(r => design.elements.get(r.src).kind === 'component' && design.elements.get(r.dst).kind === 'component'
        && toBuilt.has(r.src) && toBuilt.has(r.dst) && !seen.has(r.src + '>' + r.dst))
      .map(r => ({ from: design.elements.get(r.src).name, to: design.elements.get(r.dst).name, src: toBuilt.get(r.src), dst: toBuilt.get(r.dst), rel: r }));
    return { toDesign, toBuilt, relStatus, undeclared, unrealised, unknownEls, missingEls, neutral, scored, adoptable };
  }

  // A finding raised only by what the code map wrote: every element and relationship it points at has an as-built twin
  // (same normalised names) carrying exactly the same d.* properties, so nobody has declared anything there yet. Where the
  // code lives and what else it is called (d.code, d.risk, d.aka) say nothing about behaviour and are left out. Display
  // only: it tells the person the finding is about the extractor's defaults, not about a choice they made.
  const IDENTITY = new Set(['d.code', 'd.risk', 'd.aka']);
  function fromExtraction(f, design, built) {
    if (!f || !f.loc || !design || !built) return false;
    const props = x => JSON.stringify(Object.keys(x.props || {}).filter(k => k.startsWith('d.') && !IDENTITY.has(k)).sort().map(k => [k, x.props[k]]));
    const twins = new Map();
    for (const e of built.elements.values()) if (!twins.has(key(e.name))) twins.set(key(e.name), e);
    const sameEl = e => { const b = e && twins.get(key(e.name)); return !!b && props(e) === props(b); };
    const sameRel = r => {
      const s = twins.get(key(design.elements.get(r.src).name)), d = twins.get(key(design.elements.get(r.dst).name));
      return !!s && !!d && sameEl(design.elements.get(r.src)) && sameEl(design.elements.get(r.dst)) && built.rels.some(b => b.src === s.id && b.dst === d.id && props(b) === props(r));
    };
    return [f.loc, ...(f.related || [])].every(l => {
      if (l.kind === 'relationship') { const r = design.rels.find(x => x.id === l.id); return !!r && sameRel(r); }
      if (l.kind === 'element') return sameEl(design.elements.get(l.id));
      return false;
    });
  }

  Object.assign(Core, { drift, driftModels, driftComponents, codeAreaDrift, intentDrift, resolveElement, resolveElementDetail, fromExtraction, matchKey: key });
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
if (typeof module === 'object') require('./core-interaction-drift.js'); // advisory call-style drift, part of the same drift family
