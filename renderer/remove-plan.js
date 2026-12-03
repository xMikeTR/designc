/* designc desktop: Remove with one blast-radius card (F2b). Pure, no I/O. Dual-loaded like add-snippets.js: <script src="remove-plan.js"> in the
   renderer (after core.js, work.js, canvas/dsl-edit.js), require('./renderer/remove-plan.js') from tests.
   RemovePlan.plan(target, ctx) answers what removing one thing changes, every file it touches, as texts computed from the current texts:
   {title, detail, dependents, changes: [{path, before, after}]} (after: null means the file is deleted), or {error}. Nothing is written
   here; the app shows the changes on one approval card and, on Approve, plans again from the files as they are and writes only if the plan is
   the same (app.js proposeRemove). YAML is edited as text, so comments and order survive.
   target: {kind: 'element', id} | {kind: 'requirement', id} | {kind: 'ac' | 'ts' | 'qas', id} | {kind: 'bug', item, line}.
   ctx: {texts: {path: text} (the model and every file of the folders in DIRS), modelPath, model (Core.parse of the model text),
         yamlLoad, choice?: 'delete' | 'repoint' (an element's ACs and quality scenarios; default delete)}.
   RemovePlan.choiceFor(target, ctx) says whether that choice must be asked first: {parent, count} or null. */
const RemovePlan = (() => {
  const C = () => (typeof Core !== 'undefined' ? Core : require('./core.js'));
  const W = () => (typeof Work !== 'undefined' ? Work : require('./work.js'));
  const D = () => (typeof DesigncCanvas !== 'undefined' ? DesigncCanvas.dsl : require('./canvas/dsl-edit.js'));
  // The folders whose files a removal can touch: records, work items, feature maps and the parity scenarios that list test scenarios.
  const DIRS = ['requirements', 'work', 'decisions', 'acceptance', 'scenarios', 'test-scenarios', 'features', 'parity/scenarios'];
  const list = v => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const num = (k, w, many) => `${k} ${k === 1 ? w : many || `${w}s`}`;
  const short = (names, n = 4) => (names.length > n ? `${names.slice(0, n).join(', ')} and ${names.length - n} more` : names.join(', '));

  // ---- YAML text edits (top-level keys only; null means "written in a way this cannot edit safely")
  const unq = t => {
    const v = String(t).trim();
    if (v[0] === '"') { const m = /^("(?:[^"\\]|\\.)*")\s*(#.*)?$/.exec(v); if (!m) return null; try { return JSON.parse(m[1]); } catch { return null; } }
    if (v[0] === "'") { const m = /^('(?:[^']|'')*')\s*(#.*)?$/.exec(v); return m ? m[1].slice(1, -1).replace(/''/g, "'") : null; }
    return v.replace(/\s+#.*$/, '').trim();
  };
  // The tokens of a flow list's inside, split at commas outside quotes; null when a quote is left open.
  function flowTokens(inner) {
    const toks = []; let cur = '', q = null;
    for (const ch of inner) { if (q) { cur += ch; if (ch === q) q = null; } else if (ch === '"' || ch === "'") { q = ch; cur += ch; } else if (ch === ',') { toks.push(cur); cur = ''; } else cur += ch; }
    if (q) return null;
    if (cur.trim() !== '' || toks.length) toks.push(cur);
    return toks.filter(t => t.trim() !== '');
  }
  // The text with every entry of the top-level `key` for which hit(value) is true taken out: a scalar goes with its line, a flow or block list
  // keeps the others (and becomes `key: []` when none are left). The same text when nothing matches.
  function dropRef(text, key, hit) {
    const lines = String(text).split('\n');
    const at = lines.findIndex(l => l.startsWith(`${key}:`));
    if (at < 0) return String(text);
    const rest = lines[at].slice(key.length + 1);
    if (/^\s*[|>&*!]/.test(rest)) return null;
    if (/^\s*(#.*)?$/.test(rest)) {   // block list
      const drop = []; let total = 0;
      for (let i = at + 1; i < lines.length; i++) {
        const m = /^\s*-\s+(.*)$/.exec(lines[i]); if (!m) break;
        total++; const v = unq(m[1]); if (v != null && hit(v)) drop.push(i);
      }
      if (!drop.length) return String(text);
      const out = lines.filter((_, i) => !drop.includes(i));
      if (drop.length === total) out[at] = `${key}: []`;
      return out.join('\n');
    }
    if (/^\s*\[/.test(rest)) {   // flow list
      const m = /^\s*\[(.*)\](\s*#.*)?\s*$/.exec(rest); if (!m) return null;
      const toks = flowTokens(m[1]); if (!toks) return null;
      const keep = toks.filter(t => { const v = unq(t); return !(v != null && hit(v)); });
      if (keep.length === toks.length) return String(text);
      lines[at] = `${key}: [${keep.map(t => t.trim()).join(', ')}]${m[2] || ''}`;
      return lines.join('\n');
    }
    const v = unq(rest); if (v == null) return null;
    if (!hit(v)) return String(text);
    lines.splice(at, 1);
    return lines.join('\n');
  }
  // The text with the one-line top-level scalar `key` set to value (a JSON string), other lines kept.
  function setScalar(text, key, value) {
    const lines = String(text).split('\n');
    const at = lines.findIndex(l => l.startsWith(`${key}:`));
    if (at < 0) return null;
    const rest = lines[at].slice(key.length + 1);
    if (/^\s*([|>&*!#[]|$)/.test(rest)) return null;
    lines[at] = `${key}: ${JSON.stringify(value)}`;
    return lines.join('\n');
  }

  // The parsed files of one folder: {...record, id, _path}, in path order. A file that does not parse is left out (nothing is edited in it).
  function recordsOf(ctx, dir) {
    return Object.keys(ctx.texts).filter(p => p.startsWith(`${dir}/`) && /^[^/]+\.ya?ml$/.test(p.slice(dir.length + 1))).sort().map(path => {
      try {
        const o = ctx.yamlLoad(ctx.texts[path]);
        if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
        return { ...o, id: o.id != null ? o.id : path.split('/').pop().replace(/\.ya?ml$/, ''), _path: path };
      } catch { return null; }
    }).filter(Boolean);
  }

  // One plan in progress: the texts as they are, the edits made so far, and the files that go.
  function session(ctx) {
    const cur = { ...ctx.texts }, gone = new Set(), touched = [], problems = [];
    const touch = p => { if (!touched.includes(p)) touched.push(p); };
    return {
      problems,
      edit(path, fn) {
        if (gone.has(path)) return;
        const next = fn(cur[path]);
        if (next == null) { problems.push(path); return; }
        cur[path] = next; touch(path);
      },
      del(path) { gone.add(path); touch(path); },
      isGone: path => gone.has(path),
      changes: () => touched.map(path => ({ path, before: ctx.texts[path], after: gone.has(path) ? null : cur[path] })).filter(c => c.after !== c.before),
    };
  }
  const handEdit = problems => ({ error: `${problems.join(', ')} ${problems.length === 1 ? 'names' : 'name'} it in a style designc cannot edit safely. Take it out by hand, then remove again.` });

  // Feature maps and parity scenarios list ids of what is removed: take them out. gone: {requirements, acceptance, test_scenarios, elements: hit fn}.
  function dropFromLists(s, ctx, gone) {
    const drop = (dir, key, hit) => { if (!hit) return; for (const r of recordsOf(ctx, dir)) if (list(r[key]).some(v => hit(String(v).trim()))) s.edit(r._path, t => dropRef(t, key, hit)); };
    const ids = set => (set && set.size ? v => set.has(v) : null);
    drop('features', 'requirements', ids(gone.requirements));
    drop('features', 'acceptance', ids(gone.acceptance));
    drop('features', 'test_scenarios', ids(gone.test_scenarios));
    drop('parity/scenarios', 'test_scenarios', ids(gone.test_scenarios));
    drop('features', 'elements', gone.elements);
  }

  // ---- element
  const doomedOf = (model, root) => {
    const out = new Set();
    for (const e of model.elements.values()) for (let c = e; c; c = c.parent ? model.elements.get(c.parent) : null) if (c.id === root.id) { out.add(e.id); break; }
    return out;
  };
  // What sits on the element and what it holds, by the record's `field` naming it: {rec, field}.
  function onElements(ctx, doomed) {
    const hit = v => { const e = C().resolveElement(ctx.model, v); return !!e && doomed.has(e.id); };
    return {
      hit,
      acs: recordsOf(ctx, 'acceptance').filter(r => r.element != null && r.element !== '' && hit(String(r.element))),
      qas: recordsOf(ctx, 'scenarios').filter(r => r.artifact != null && r.artifact !== '' && hit(String(r.artifact))),
    };
  }
  function choiceFor(target, ctx) {
    if (!target || target.kind !== 'element') return null;
    const el = ctx.model.elements.get(target.id), parent = el && el.parent ? ctx.model.elements.get(el.parent) : null;
    if (!el || !parent) return null;
    const on = onElements(ctx, doomedOf(ctx.model, el));
    const count = on.acs.length + on.qas.length;
    return count ? { parent: parent.name, count, acs: on.acs.length, qas: on.qas.length } : null;
  }
  function planElement(target, ctx) {
    const { model } = ctx, el = model.elements.get(target.id);
    if (!el) return { error: 'That element is not in the model any more.' };
    if (el.file && el.file !== ctx.modelPath) return { error: `${el.name} is declared in ${el.file}. Delete it there; this removes elements declared in ${ctx.modelPath}.` };
    const doomed = doomedOf(model, el), names = [...doomed].map(id => model.elements.get(id).name);
    const s = session(ctx);
    let deleted;
    try { deleted = D().deleteElement(ctx.texts[ctx.modelPath], el.ident || { line: el.line, name: el.name }); } catch (e) { return { error: e.message }; }
    s.edit(ctx.modelPath, () => deleted.text);
    const rels = model.rels.filter(r => doomed.has(r.src) || doomed.has(r.dst)).length;
    const on = onElements(ctx, doomed), parent = el.parent ? model.elements.get(el.parent) : null;
    const repoint = ctx.choice === 'repoint' && parent;
    const gone = { elements: on.hit, acceptance: new Set(), test_scenarios: new Set(), requirements: new Set() };
    const parts = [];
    let dependents = 0;
    for (const [dir, label] of [['requirements', 'requirement'], ['work', 'work item']]) {
      const hits = recordsOf(ctx, dir).filter(r => list(r.elements).some(v => on.hit(String(v))));
      hits.forEach(r => s.edit(r._path, t => dropRef(t, 'elements', on.hit)));
      if (hits.length) parts.push(`drops it from ${num(hits.length, label)} (${short(hits.map(r => r.id))})`);
    }
    const label = parent ? model.label(parent.id) : null;
    for (const [recs, field, what, key] of [[on.acs, 'element', 'acceptance criterion', 'acceptance'], [on.qas, 'artifact', 'quality scenario', 'scenarios']]) {
      for (const r of recs) {
        if (repoint) s.edit(r._path, t => setScalar(t, field, label));
        else { s.del(r._path); if (key === 'acceptance') gone.acceptance.add(String(r.id)); }
      }
      if (recs.length) parts.push(`${repoint ? 're-points' : 'deletes'} ${num(recs.length, what, what === 'acceptance criterion' ? 'acceptance criteria' : undefined)}${repoint ? ` to ${parent.name}` : ''} (${short(recs.map(r => r.id))})`);
    }
    dropFromLists(s, ctx, gone);
    if (s.problems.length) return handEdit(s.problems);
    const changes = s.changes();
    dependents = changes.filter(c => c.path !== ctx.modelPath).length;
    // Who calls it at runtime: information only, nothing here changes them.
    const callers = new Map();
    for (const id of doomed) {
      const r = C().blastRadius(model, id, { mode: 'misbehaves' });
      for (const x of [...(r.down || []), ...(r.degraded || []), ...(r.unknown || [])]) if (!doomed.has(x.id)) callers.set(x.id, x.name);
    }
    const inside = names.length - 1;
    const lead = `Deletes ${el.name}${inside ? ` and the ${num(inside, 'element')} inside it` : ''} and ${num(rels, 'relationship')} from ${ctx.modelPath}`;
    const call = callers.size ? ` ${num(callers.size, 'element')} call${callers.size === 1 ? 's' : ''} it: ${short([...callers.values()])}.` : '';
    return { title: `Remove ${el.name}`, detail: `${lead}${parts.length ? `; ${parts.join('; ')}` : ''}.${call}`, dependents, callers: [...callers.values()], changes };
  }

  // ---- requirement
  function planRequirement(target, ctx) {
    const id = String(target.id), req = recordsOf(ctx, 'requirements').find(r => String(r.id) === id);
    if (!req) return { error: `${id} is not a requirement in this registry.` };
    const s = session(ctx), gone = { requirements: new Set([id]), acceptance: new Set(), test_scenarios: new Set() };
    s.del(req._path);
    const parts = [];
    const mine = (dir, key = 'requirement') => recordsOf(ctx, dir).filter(r => String(r[key]) === id);
    for (const [dir, label, set] of [['acceptance', 'acceptance criterion', gone.acceptance], ['test-scenarios', 'test scenario', gone.test_scenarios], ['scenarios', 'quality scenario', null]]) {
      const recs = mine(dir);
      for (const r of recs) { s.del(r._path); if (set) set.add(String(r.id)); }
      if (recs.length) parts.push(`deletes ${num(recs.length, label, label === 'acceptance criterion' ? 'acceptance criteria' : undefined)} (${short(recs.map(r => r.id))})`);
    }
    const items = recordsOf(ctx, 'work').filter(w => [...W().reqs(w), ...list(w.requirements).map(v => String(v).trim())].includes(id));
    for (const w of items) for (const key of ['requirement', 'requirements']) s.edit(w._path, t => dropRef(t, key, v => v === id));
    if (items.length) parts.push(`takes it off ${num(items.length, 'work item')} (${short(items.map(w => w.id))})`);
    const decs = recordsOf(ctx, 'decisions').filter(d => String(d.requirement) === id);
    for (const d of decs) s.edit(d._path, t => dropRef(t, 'requirement', v => v === id));
    if (decs.length) parts.push(`clears requirement on ${num(decs.length, 'decision')} (${short(decs.map(d => d.id))})`);
    dropFromLists(s, ctx, gone);
    if (s.problems.length) return handEdit(s.problems);
    const changes = s.changes();
    return { title: `Remove requirement ${id}`, detail: `Deletes ${req._path}${parts.length ? `; ${parts.join('; ')}` : ''}.`, dependents: changes.length - 1, changes };
  }

  // ---- one acceptance criterion, test scenario or quality scenario
  const RECORDS = { ac: ['acceptance', 'acceptance criterion'], ts: ['test-scenarios', 'test scenario'], qas: ['scenarios', 'quality scenario'] };
  function planRecord(target, ctx) {
    const [dir, label] = RECORDS[target.kind], id = String(target.id);
    const rec = recordsOf(ctx, dir).find(r => String(r.id) === id);
    if (!rec) return { error: `${id} is not a ${label} in this registry.` };
    const s = session(ctx);
    s.del(rec._path);
    dropFromLists(s, ctx, { acceptance: target.kind === 'ac' ? new Set([id]) : null, test_scenarios: target.kind === 'ts' ? new Set([id]) : null });
    if (s.problems.length) return handEdit(s.problems);
    const changes = s.changes(), lists = changes.slice(1).map(c => c.path);
    return { title: `Remove ${label} ${id}`, detail: `Deletes ${rec._path}${lists.length ? `; takes it out of ${short(lists)}` : ''}.`, dependents: lists.length, changes };
  }

  // ---- a bug line
  function planBug(target, ctx) {
    const item = recordsOf(ctx, 'work').find(w => String(w.id) === String(target.item));
    if (!item) return { error: `${target.item} is not a work item in this registry.` };
    const r = W().removeLine(ctx.texts[item._path], item, target.line);
    if (r.error) return r;
    const s = session(ctx);
    s.edit(item._path, () => r.source);
    const names = new Set([W().lineRef(item, r.line), r.line.key, ...(r.line.source ? [r.line.source] : [])].map(String));
    const gone = { test_scenarios: new Set() }, hit = v => names.has(v);
    const tests = recordsOf(ctx, 'test-scenarios').filter(t => list(t.repro_of).map(x => String(x).trim()).some(hit));
    for (const t of tests) {
      if (list(t.repro_of).map(x => String(x).trim()).every(hit)) { s.del(t._path); gone.test_scenarios.add(String(t.id)); } else s.edit(t._path, x => dropRef(x, 'repro_of', hit));
    }
    dropFromLists(s, ctx, gone);
    if (s.problems.length) return handEdit(s.problems);
    const changes = s.changes();
    return { title: `Remove ${r.line.id} from ${item.id}`, detail: `${r.line.text.length > 90 ? `${r.line.text.slice(0, 89)}…` : r.line.text}. The line stays in ${item._path} as a removed id, so ${r.line.id} is never reused${tests.length ? `; deletes or edits ${num(tests.length, 'repro test')} (${short(tests.map(t => t.id))})` : ''}.`, dependents: changes.length - 1, changes };
  }

  function plan(target, ctx) {
    if (!target || !ctx || !ctx.texts) return { error: 'Say what to remove.' };
    if (target.kind === 'element') return planElement(target, ctx);
    if (target.kind === 'requirement') return planRequirement(target, ctx);
    if (RECORDS[target.kind]) return planRecord(target, ctx);
    if (target.kind === 'bug') return planBug(target, ctx);
    return { error: `designc cannot remove a ${target.kind}.` };
  }

  return { plan, choiceFor, dropRef, DIRS };
})();
if (typeof module !== 'undefined') module.exports = RemovePlan;
