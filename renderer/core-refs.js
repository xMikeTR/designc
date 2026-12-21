// ===== designc core: typed references, one resolver, one lint (MM2) =====
// Part of Core, split out like core-drift.js. Dual-loaded: a classic script in the renderer (after core-drift.js) and required by core.js under Node.
// The inventory of record fields that name an element or another record is metamodel/designc.yaml `refs:` (built by renderer/metamodel.js).
// resolveRef is the one lookup; refProblems is DC015 (the gate clause); renameRewrite is what the rename reads (renderer/refactor.js).
(Core => {
  const MMod = typeof require === 'function' && typeof module === 'object' ? require('./metamodel.js') : Metamodel;
  const REFS = MMod.load().REFS;
  const key = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const list = v => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const RESOLVABLE = ['element', 'requirement', 'decision', 'work', 'screen', 'acceptance', 'test_scenario'];
  // The id lists the non-element targets are looked up in. screen: the ui/specs files (reg.ui.specs, or reg.screens); the others are records.
  const screenNames = reg => reg.screens || ((reg.ui && reg.ui.specs) || []).map(f => String(f.path).split('/').pop().replace(/\.json$/, ''));
  const recsFor = (reg, target) => (target === 'requirement' ? reg.requirements : target === 'decision' ? reg.decisions : target === 'acceptance' ? reg.acceptance : target === 'test_scenario' ? reg.testScenarios : reg.work);

  // resolveRef(reg, target, value, {by}) -> {target: <element | record | {id}>} | {unresolved: true} | {ambiguous: true, candidates: [..]}.
  // reg: {model, requirements, decisions, work, workIds}. A name, an identifier path (System/Container) or, for records, an id.
  function resolveRef(reg, target, value, { by = 'any' } = {}) {
    if (!RESOLVABLE.includes(target)) throw new Error(`resolveRef cannot look up a ${target}`);
    if (value == null || String(value).trim() === '') return { unresolved: true };
    if (target === 'element') {
      const r = Core.resolveElementDetail(reg.model, value, { by });
      return r.element ? { target: r.element } : r.ambiguous ? r : { unresolved: true };
    }
    const text = String(value);
    if (target === 'screen') return screenNames(reg).includes(text) ? { target: { id: text } } : { unresolved: true };
    const recs = recsFor(reg, target);
    const hits = (recs || []).filter(x => x && x.id != null && String(x.id) === text);
    if (hits.length > 1) return { ambiguous: true, candidates: hits.map(x => x._path || String(x.id)) };
    if (hits.length) return { target: hits[0] };
    if (target === 'work' && (reg.workIds || []).some(id => String(id) === text)) return { target: { id: text } };
    return { unresolved: true };
  }

  // What the value could have meant: [{value, label}] for an unresolved or ambiguous ref (the card offers it when there is exactly one).
  function candidatesFor(reg, entry, value, res) {
    if (res.ambiguous) return res.candidates.map(c => ({ value: c, label: c }));
    const text = String(value), k = key(text);
    if (entry.target === 'element') {
      const r = Core.resolveElementDetail(reg.model, text);
      if (r.element) return [{ value: r.element.name, label: pathOfLabel(reg.model, r.element) }];
      return [];
    }
    const recs = entry.target === 'screen' ? screenNames(reg).map(id => ({ id })) : recsFor(reg, entry.target);
    const ids = [...new Set([...(recs || []).filter(x => x && x.id != null).map(x => String(x.id)), ...(entry.target === 'work' ? (reg.workIds || []).map(String) : [])])];
    return k ? ids.filter(id => key(id) === k).map(id => ({ value: id, label: id })) : [];
  }
  const pathOfLabel = (m, e) => (m.label ? m.label(e.id) : e.name);

  // The ref entries that apply to one record (when / unless read on the record), for the gate's lint kinds.
  const applies = (entry, rec) => {
    for (const [mode, cond] of [['when', entry.when], ['unless', entry.unless]]) {
      if (!cond) continue;
      const [[f, v]] = Object.entries(cond);
      const have = rec[f] == null && f === 'kind' ? 'technical' : rec[f];
      if (mode === 'when' ? have !== v : have === v) return false;
    }
    return true;
  };

  // The records of each kind that holds a gate or warn ref. A ui spec is a JSON file: its record is the parsed object with the screen as id.
  const uiSpecRecs = reg => ((reg.ui && reg.ui.specs) || []).map(f => { try { const o = JSON.parse(f.text); return o && typeof o === 'object' && !Array.isArray(o) ? { ...o, id: String(f.path).split('/').pop().replace(/\.json$/, ''), _path: f.path } : null; } catch { return null; } }).filter(Boolean);
  const recordsOf = reg => ({ requirement: reg.requirements, decision: reg.decisions, work: reg.work, feature: reg.features, test_scenario: reg.testScenarios, proposal: reg.proposals, parity_scenario: reg.parityScenarios, ui_spec: uiSpecRecs(reg), ledger_event: reg.ledger });

  // DC015: every value of a lint: gate (blocks) or lint: warn (advisory, `advisory: true`) ref that does not resolve to exactly one target. [{code, file, record, id, field, value, target, kind, candidates, fix, text}]
  // reg: {model, decisions, requirements, work, workIds}. A superseded or retired decision is history: its binds are not judged.
  function refProblems(reg) {
    const out = [], recsOf = recordsOf(reg), seen = new Map();
    for (const entry of REFS) {
      if ((entry.lint !== 'gate' && entry.lint !== 'warn') || entry.field.includes('[')) continue;
      const advisory = entry.lint === 'warn';
      if (entry.target === 'element' && !(reg.model && reg.model.elements)) continue;
      // A registry with no ui/specs at all (a parity-only or ui-library registry) has no screens to name: a screen ref there cannot be judged.
      if (entry.target === 'screen' && !screenNames(reg).length) continue;
      for (const rec of recsOf[entry.record] || []) {
        if (!rec || typeof rec !== 'object' || !applies(entry, rec)) continue;
        if (entry.record === 'decision' && (rec.status === 'superseded' || rec.status === 'retired')) continue;
        for (const v of list(rec[entry.field])) {
          if (v == null || typeof v === 'object' || String(v).trim() === '') continue;
          const res = resolveRef(reg, entry.target, v, { by: entry.by || 'any' });
          if (res.target) continue;
          const kind = res.ambiguous ? 'ambiguous' : 'unresolved', cands = candidatesFor(reg, entry, v, res);
          const noun = entry.target === 'work' ? 'work item' : entry.target === 'test_scenario' ? 'test scenario' : entry.target;
          if (advisory) {
            // The ledger is append-only: a row cannot be fixed. One warning per field and value, with the number of rows.
            const k = `${entry.field}|${v}`, hit = seen.get(k);
            if (hit) { hit.rows++; continue; }
            const p = { code: 'DC015', file: entry.dir, record: entry.record, id: null, field: entry.field, value: String(v), target: entry.target, kind, candidates: [], fix: null, advisory: true, rows: 1 };
            seen.set(k, p); out.push(p); continue;
          }
          const file = rec._path || `${entry.dir}/${rec.id}.yaml`;
          const text = res.ambiguous
            ? `DC015 ${file}: ${entry.field} "${v}" matches ${res.candidates.length} ${noun}s (${res.candidates.join(', ')}); name one of them`
            : `DC015 ${file}: ${entry.field} "${v}" is not ${noun === 'element' ? 'an element in the model' : `a ${noun} in the registry`}${cands.length ? ` (candidate${cands.length > 1 ? 's' : ''}: ${cands.map(c => c.value).join(', ')})` : ''}`;
          out.push({ code: 'DC015', file, record: entry.record, id: rec.id == null ? null : String(rec.id), field: entry.field, value: String(v), target: entry.target, kind, candidates: cands.map(c => c.value), fix: cands.length === 1 && !res.ambiguous ? { field: entry.field, from: String(v), to: cands[0].value } : null, text });
        }
      }
    }
    for (const p of out) if (p.advisory) p.text = `DC015 ${p.file}: ${p.rows} ledger row${p.rows === 1 ? '' : 's'} with ${p.field} "${p.value}" ${p.rows === 1 ? 'refers' : 'refer'} to ${p.target === 'element' ? 'an element' : `a ${p.target}`} that no longer exists. The ledger is history and is never rewritten; nothing to fix`;
    return out;
  }

  // The gate clause for a problem. It carries what scopedGate and the cards read: requirement / decision / about.
  function refClause(p, reg) {
    const rec = p.record === 'requirement' ? { requirement: p.id } : p.record === 'decision' ? { decision: p.id } : {};
    const w = p.record === 'work' ? (reg.work || []).find(x => x && String(x.id) === p.id) : null;
    const wreq = w ? list(w.requirement).map(String).filter(Boolean)[0] : null;
    return { kind: 'ref', code: 'DC015', text: p.text, file: p.file, ...rec, ...(wreq ? { requirement: wreq } : {}), ref: { field: p.field, value: p.value, target: p.target, kind: p.kind, candidates: p.candidates, fix: p.fix } };
  }

  // What the rename reads: the ref entries a registry folder's YAML files hold at the top level and that a rename may rewrite.
  // [{record, field, by, list}] for an element target in `dir`; the keys refactor.js scans for.
  const renameKeys = dir => REFS.filter(r => r.target === 'element' && r.rewrite !== false && r.dir === dir && !r.field.includes('[')).map(r => ({ record: r.record, field: r.field, by: r.by || 'any', list: !!r.list }));

  Object.assign(Core, { REFS, resolveRef, refProblems, refClause, renameKeys });
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
