/* designc desktop: the P gate, as data. Pure, no I/O, no dependencies, never throws.
   Dual-load like renderer/pmodel.js: <script src="pgate.js"> before core.js in the renderer, require('./renderer/pgate.js') from core.js and tests.
   Three things that tie the P models in behaviour/*.p to the C4 model and to the decisions' checks:
   - d.p.machine: an element names the P machine(s) that model it ("BookingsDb, Writer"). mapped(model) lists them.
   - slicer(model) -> machines => string: the model slice those machines cover (their elements' properties and the relationships touching
     them, canonical), '' when no element maps to them. PRun.plan folds it into a proof's freshness hash, so editing a mapped element or
     relationship makes the proof stale just like editing a .p file. A model with no d.p.machine gives '' always: hashes do not change.
   - problems({model, behaviour, decisions, schedules}) -> [{kind: 'p', code, text, ...}]: warnings for the gate (never blocking): a decision's
     `p check` with too few schedules, a d.p.machine naming no declared machine, and no liveness spec (no spec with a hot state) for a design
     that retries or delivers at-least-once between P-mapped elements. */
const PGate = (() => {
  const PM = typeof require === 'function' && typeof module === 'object' ? require('./pmodel.js') : PModel;
  const KEY = 'd.p.machine';
  // Properties that say where code lives, who it is called or why: they do not change what the P model must prove.
  const IGNORE = new Set(['d.why', 'd.suppress', 'd.code', 'd.repo', 'd.risk', 'd.aka']);
  const names = raw => (raw == null ? [] : [...new Set(String(raw).split(',').map(s => s.trim()).filter(Boolean))]);
  const label = (m, id) => { try { return m.label(id); } catch { return String(id); } };

  // [{id (label), name, machines}] for every element that names a P machine.
  function mapped(model) {
    const out = [];
    try {
      if (!model || !model.elements || typeof model.elements.values !== 'function') return out;
      for (const e of model.elements.values()) { const ms = names(e.props && e.props[KEY]); if (ms.length) out.push({ id: label(model, e.id), name: e.name, elementId: e.id, machines: ms }); }
    } catch { /* nothing mapped */ }
    return out;
  }
  const propLines = props => Object.keys(props || {}).filter(k => !IGNORE.has(k)).sort().map(k => `${k}=${String(props[k]).trim()}`);

  // machines (array/Set of P machine names) -> canonical text of the elements mapped to any of them and the relationships touching those
  // elements; '' when none is mapped. Same text for the same design, whatever the order the file lists things in.
  function slicer(model) {
    const map = mapped(model);
    return machines => {
      try {
        const want = new Set(machines || []), hit = map.filter(x => x.machines.some(n => want.has(n)));
        if (!hit.length) return '';
        const ids = new Set(hit.map(x => x.elementId));
        const els = hit.map(x => { const e = model.elements.get(x.elementId); return `element ${x.id}\u001f${e.kind}\u001f${propLines(e.props).join('\u001f')}`; }).sort();
        const rels = (model.rels || []).filter(r => ids.has(r.src) || ids.has(r.dst))
          .map(r => `rel ${label(model, r.src)} -> ${label(model, r.dst)}\u001f${r.technology || ''}\u001f${propLines(r.props).join('\u001f')}`).sort();
        return [...els, ...rels].join('\n');
      } catch { return ''; }
    };
  }

  // ---- decision checks: schedule count ----
  // The p check commands in a check string and how many schedules each asks for (null: no -s / --schedules).
  // The string is split into simple commands on && || ; | and newlines (not inside quotes), and a command is a P check only when its first
  // word (after VAR=value assignments) is `p` and its second is `check`: `echo p check`, `grep "p check" f` and a quoted "p check" are not.
  // -s N, -s=N, --schedules N and --schedules=N all count; N may carry separators (1,000 or 1_000).
  function shellWords(seg) {
    const out = []; let cur = '', has = false, q = null;
    for (let i = 0; i < seg.length; i++) {
      const c = seg[i];
      if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && i + 1 < seg.length) cur += seg[++i]; else cur += c; continue; }
      if (c === '"' || c === "'") { q = c; has = true; continue; }
      if (c === '\\' && i + 1 < seg.length) { cur += seg[++i]; has = true; continue; }
      if (/\s/.test(c)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
      cur += c;
    }
    if (has || cur) out.push(cur);
    return out;
  }
  function simpleCommands(command) {
    const out = []; let cur = '', q = null;
    for (let i = 0; i < command.length; i++) {
      const c = command[i];
      if (q) { cur += c; if (c === q) q = null; else if (c === '\\' && q === '"' && i + 1 < command.length) cur += command[++i]; continue; }
      if (c === '"' || c === "'") { q = c; cur += c; continue; }
      if (c === '\\' && i + 1 < command.length) { cur += c + command[++i]; continue; }
      if (c === '&' || c === '|' || c === ';' || c === '\n') { out.push(cur); cur = ''; if ((c === '&' || c === '|') && command[i + 1] === c) i++; continue; }
      cur += c;
    }
    out.push(cur);
    return out.map(x => x.trim()).filter(Boolean);
  }
  const countOf = v => (/^\d{1,3}(?:[,_]\d{3})+$|^\d+$/.test(v) ? Number(v.replace(/[,_]/g, '')) : null);
  function pChecks(command) {
    const out = [];
    for (const seg of simpleCommands(String(command == null ? '' : command))) {
      let w = shellWords(seg);
      while (w.length && /^[A-Za-z_]\w*=/.test(w[0])) w = w.slice(1);
      if (w[0] !== 'p' || w[1] !== 'check') continue;
      let schedules = null;
      for (let i = 2; i < w.length; i++) {
        const m = /^(?:-s|--schedules)(?:=(.*))?$/.exec(w[i]);
        if (!m) continue;
        const v = m[1] != null ? m[1] : w[i + 1];
        const n = v == null ? null : countOf(v);
        if (n != null) { schedules = n; break; }
      }
      out.push({ segment: seg.trim(), schedules });
    }
    return out;
  }
  const clip = s => (s.length > 90 ? s.slice(0, 87) + '...' : s);

  // decisions: [{id, status, checks}] (checks: strings or {run}); min: PRun.SCHEDULES.
  function scheduleProblems(decisions, min) {
    const out = [];
    for (const d of Array.isArray(decisions) ? decisions : []) {
      try {
        if (!d || !d.id || d.status === 'superseded' || d.status === 'retired') continue;
        for (const c of Array.isArray(d.checks) ? d.checks : d.checks == null ? [] : [d.checks]) {
          const run = c && typeof c === 'object' ? c.run : c;
          for (const p of pChecks(run)) {
            if (p.schedules != null && p.schedules >= min) continue;
            out.push({ kind: 'p', code: 'schedules', decision: String(d.id), text: p.schedules == null
              ? `${d.id}: check "${clip(p.segment)}" runs p check with no -s, so P explores one schedule. A pass proves little. Add -s ${min}`
              : `${d.id}: check "${clip(p.segment)}" runs p check with -s ${p.schedules}, fewer than ${min}. A pass proves little. Use -s ${min}` });
          }
        }
      } catch { /* a decision we cannot read adds nothing */ }
    }
    return out;
  }

  // ---- d.p.machine against behaviour/*.p ----
  function machineProblems(model, pm) {
    const out = [], declared = new Set(pm.machines.map(m => m.name));
    for (const x of mapped(model)) for (const n of x.machines) if (!declared.has(n)) out.push({ kind: 'p', code: 'machine', element: x.id, about: [x.name], text: `${x.id}: ${KEY} names machine "${n}", which is not declared in behaviour/*.p` });
    return out;
  }

  // ---- liveness ----
  const retries = r => { const p = r.props || {}; return (p['d.retry'] != null && String(p['d.retry']).trim() !== 'none') || String(p['d.delivery'] || '').trim() === 'at-least-once'; };
  function livenessProblems(model, pm) {
    const out = [];
    try {
      if (!pm.specs.length) return out; // no spec at all is the P model's own gap, not this nudge
      const hot = pm.specs.filter(s => s.hot);
      const map = mapped(model), ids = new Set(map.map(x => x.elementId));
      const risky = (model.rels || []).filter(r => ids.has(r.src) && ids.has(r.dst) && retries(r));
      const why = 'only safety is checked. Add a spec with a hot state so P also checks the system makes progress (e.g. every escalated booking eventually gets a decision)';
      if (!hot.length) {
        if (risky.length) {
          const r = risky[0], where = `${label(model, r.src)} -> ${label(model, r.dst)}`;
          out.push({ kind: 'p', code: 'liveness', about: [model.elements.get(r.src).name, model.elements.get(r.dst).name], text: `${where} retries or delivers at-least-once between P-mapped elements, but no spec in behaviour/*.p has a hot state: ${why}` });
        } else out.push({ kind: 'p', code: 'liveness', text: `The P specs in behaviour/*.p have no hot state: ${why}` });
        return out;
      }
      // A hot spec exists: each retrying or at-least-once relationship that names its event (d.message) should be observed by one.
      const seen = new Set();
      for (const r of risky) {
        const ev = r.props && r.props['d.message'] != null ? String(r.props['d.message']).trim() : '';
        if (!ev || seen.has(ev) || hot.some(s => (s.observes || []).includes(ev) || (s.observes || []).includes('e' + ev))) continue;
        seen.add(ev);
        out.push({ kind: 'p', code: 'liveness', about: [model.elements.get(r.src).name, model.elements.get(r.dst).name], text: `${label(model, r.src)} -> ${label(model, r.dst)} retries or delivers at-least-once ${ev}, but no spec with a hot state observes it: P checks safety here, not that the message is eventually handled` });
      }
    } catch { /* nothing to say */ }
    return out;
  }

  function problems({ model, behaviour, decisions, schedules }) {
    const out = [];
    try {
      out.push(...scheduleProblems(decisions, schedules));
      if (Array.isArray(behaviour) && behaviour.length) { const pm = PM.read(behaviour); out.push(...machineProblems(model, pm), ...livenessProblems(model, pm)); }
    } catch { /* nothing to say */ }
    return out;
  }
  return { KEY, mapped, slicer, pChecks, scheduleProblems, machineProblems, livenessProblems, problems };
})();
if (typeof module === 'object' && module.exports) module.exports = PGate;
