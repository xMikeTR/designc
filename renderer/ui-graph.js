/* designc desktop: the state graph of one screen spec. Pure, no I/O. Dual-load like renderer/health-overlay.js.
   (renderer/uigraph.js is a different thing, the Code map's UI level; this one is UiStateGraph.)
   docs: docs/ui-state-graph.md

   A screen spec has `states` (one `initial`; others with `pending`, `failed`, `error`, `data`) and `transitions`
   [{from, to, on: {event | click | fill | select: ...}}]. This module reads that graph and returns:
     analyse(spec)  findings [{code, level, states, message, fix}], sorted, and a summary
     toXState(spec) a plain XState v5 machine config (JSON, no xstate import)
     paths(spec)    test paths from the initial state
     mermaid(spec)  stateDiagram-v2 text
   Findings are advice. Levels: 'error' for a graph that is broken (the schema checks in ui.js already refuse these),
   'warning' for a graph that is legal but leaves a user stuck or a case unspecified. Nothing here blocks. */
const UiStateGraph = (() => {
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const arr = v => (Array.isArray(v) ? v : []);
  const show = v => (typeof v === 'string' ? v : JSON.stringify(v));
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const LOCATOR_VERBS = ['click', 'fill', 'select'];

  // Normalised view of a spec: state names (spec order), state objects, transitions that are objects.
  function read(spec) {
    const sp = isMap(spec) ? spec : {};
    const states = isMap(sp.states) ? sp.states : {};
    const names = Object.keys(states);
    const st = n => (isMap(states[n]) ? states[n] : {});
    const trans = arr(sp.transitions).map((t, i) => ({ i, t })).filter(x => isMap(x.t)).map(x => ({ i: x.i, from: x.t.from, to: x.t.to, on: isMap(x.t.on) ? x.t.on : {}, raw: x.t }));
    const initial = names.filter(n => st(n).initial === true);
    const pendingOf = n => arr(st(n).pending).filter(k => typeof k === 'string');
    const failedOf = n => arr(st(n).failed).filter(k => typeof k === 'string');
    const hasError = n => failedOf(n).length > 0 || (typeof st(n).error === 'string' && st(n).error !== '');
    return { sp, states, names, st, trans, initial, pendingOf, failedOf, hasError };
  }
  const known = (g, n) => typeof n === 'string' && g.names.includes(n);
  const goodTrans = g => g.trans.filter(t => known(g, t.from) && known(g, t.to));

  function adjacency(g) {
    const m = new Map(g.names.map(n => [n, []]));
    for (const t of goodTrans(g)) m.get(t.from).push(t);
    return m;
  }
  function reachableFrom(g, start, adj = adjacency(g)) {
    const seen = new Set([start]), q = [start];
    while (q.length) for (const t of adj.get(q.shift()) || []) if (!seen.has(t.to)) { seen.add(t.to); q.push(t.to); }
    return seen;
  }

  // The event name for one `on`: {event: 'data arrives'} -> DATA_ARRIVES; {click: {role, name}} -> CLICK_REFRESH_STATUS.
  const SHOUT = s => String(s).trim().toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
  function eventName(on) {
    if (!isMap(on)) return 'EVENT';
    const keys = Object.keys(on).sort(cmp);
    if (!keys.length) return 'EVENT';
    const k = keys[0], v = on[k];
    let label;
    if (k === 'event') label = typeof v === 'string' ? v : show(v);
    else if (isMap(v) && v.name !== undefined) label = `${k} ${v.name}`;
    else if (typeof v === 'string') label = `${k} ${v}`;
    else label = `${k} ${show(v)}`;
    return SHOUT(label) || SHOUT(k) || 'EVENT';
  }

  // Transitions with their unique-per-source event names. Same source + same name + same target + same `on` is one transition;
  // same name with another target or locator gets _2, _3 ... in spec order.
  function named(g) {
    const used = new Map(), out = [];
    for (const t of goodTrans(g)) {
      const base = eventName(t.on), key = t.from, u = used.get(key) || new Map();
      used.set(key, u);
      const sig = JSON.stringify([t.to, t.on]);
      let n = base, k = 1, hit = null;
      for (;;) {
        const prev = u.get(n);
        if (!prev) { u.set(n, sig); break; }
        if (prev === sig) { hit = true; break; }
        k += 1; n = `${base}_${k}`;
      }
      if (hit) continue;
      out.push({ index: t.i, from: t.from, to: t.to, event: n, on: JSON.parse(JSON.stringify(t.on)) });
    }
    return out;
  }

  function placementLocators(sp) {
    const set = new Set();
    for (const list of Object.values(isMap(sp.slots) ? sp.slots : {})) for (const pl of arr(list)) if (isMap(pl) && isMap(pl.locator)) set.add(`${pl.locator.role}|${pl.locator.name}`);
    return set;
  }

  const ORDER = ['UG001', 'UG002', 'UG003', 'UG004', 'UG005', 'UG006', 'UG007', 'UG008', 'UG009'];

  function analyse(spec) {
    const g = read(spec), f = [];
    const add = (code, level, states, message, fix) => f.push({ code, level, states: [...states], message, fix });
    const adj = adjacency(g);
    // 1. initial state
    if (g.initial.length !== 1) add('UG001', 'error', g.initial, g.initial.length ? `${g.initial.length} states are marked initial (${g.initial.join(', ')}); a screen starts in exactly one.` : 'No state is marked initial, so the screen has no starting point.', 'Mark exactly one state with "initial": true.');
    // 2. unknown states
    for (const t of g.trans) for (const end of ['from', 'to']) if (!known(g, t[end])) add('UG002', 'error', [], `Transition ${t.i} names ${end} state ${show(t[end])}, which the spec does not define.`, `Use one of: ${g.names.join(', ') || '(no states yet)'}.`);
    // 3. unreachable
    const reach = g.initial.length === 1 ? reachableFrom(g, g.initial[0], adj) : null;
    if (reach) for (const n of g.names) if (!reach.has(n)) add('UG003', 'error', [n], `State '${n}' cannot be reached from '${g.initial[0]}'. No user path shows it.`, `Add a transition into '${n}', or remove the state.`);
    // 4. dead ends the spec itself marks as bad
    for (const n of g.names) {
      if ((adj.get(n) || []).length) continue;
      if (g.pendingOf(n).length) add('UG004', 'warning', [n], `State '${n}' is loading and has no way out, so the user waits forever.`, `Add a transition out of '${n}' for when the data arrives and one for when the request fails.`);
      else if (g.hasError(n)) add('UG004', 'warning', [n], `State '${n}' shows a failure and has no way out (no retry, no back), so the user is stuck there.`, `Add a transition out of '${n}', for example a Retry click back to the loading state.`);
    }
    // 5. missing error path
    const loads = g.names.filter(n => g.pendingOf(n).length);
    if (loads.length && !g.names.some(n => g.hasError(n))) add('UG005', 'warning', loads, 'The screen loads data but no state shows a failed request. What does the user see when the request fails?', "Add an error state with 'failed' (and an 'error' message) and a transition into it from the loading state.");
    // 6. loading without completion
    for (const n of loads) {
      const keys = g.pendingOf(n);
      const from = reachableFrom(g, n, adj);
      const done = [...from].filter(s => s !== n && !keys.some(k => g.pendingOf(s).includes(k) || g.failedOf(s).includes(k)));
      // A loading state with no way out is already UG004; this is a loading state that can move but never reaches its data.
      if (!done.length && (adj.get(n) || []).length) add('UG006', 'warning', [n], `State '${n}' waits for ${keys.join(', ')} but no state reachable from it has that data present.`, 'Add a transition (for example "data arrives") to a state that does not mark those keys pending or failed.');
    }
    // 7. click/fill/select locators that match no placement
    const locs = placementLocators(g.sp);
    for (const t of goodTrans(g)) for (const v of LOCATOR_VERBS) {
      const l = t.on[v];
      if (isMap(l) && typeof l.role === 'string' && typeof l.name === 'string' && !locs.has(`${l.role}|${l.name}`))
        add('UG007', 'warning', [t.from, t.to], `Transition ${t.i} (${t.from} to ${t.to}) uses ${v} on ${l.role} '${l.name}', but no placement in slots has that locator.`, 'Give a placed control that locator, or change the transition to match a control that exists.');
    }
    // 8. one event leading two places
    const seen = new Map();
    for (const t of goodTrans(g)) {
      const k = `${t.from}\0${JSON.stringify(t.on)}`;
      if (seen.has(k) && seen.get(k) !== t.to) add('UG008', 'warning', [t.from, seen.get(k), t.to], `In '${t.from}' the same trigger leads to both '${seen.get(k)}' and '${t.to}'.`, 'Give each transition its own trigger, or keep one.');
      else if (!seen.has(k)) seen.set(k, t.to);
    }
    // 9. a failure state whose only transitions loop back to itself is stuck too
    for (const n of g.names) {
      const out = adj.get(n) || [];
      if (out.length && g.hasError(n) && !g.pendingOf(n).length && out.every(t => t.to === n)) add('UG009', 'warning', [n], `State '${n}' shows a failure and its only transitions lead back to itself, so the user is stuck there.`, `Add a transition from '${n}' to another state.`);
    }
    f.sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code) || cmp(a.states.join(','), b.states.join(',')) || cmp(a.message, b.message));
    return { findings: f, summary: summary(g, reach) };
  }

  function summary(g, reach) {
    const ok = goodTrans(g);
    return { states: g.names.length, transitions: g.trans.length, reachable: reach ? reach.size : 0, initial: g.initial.length === 1 ? g.initial[0] : null, events: named(g).length, unreachable: reach ? g.names.length - reach.size : null, valid: ok.length === g.trans.length };
  }

  // Findings for a draft that people see as notes: the warnings only (errors are already refused by the schema checks).
  const notes = spec => analyse(spec).findings.filter(x => x.level === 'warning').map(x => `${x.message} ${x.fix}`);

  // ---- XState v5 machine config. Plain JSON: {id, initial, states: {name: {on: {EVENT: 'target'}, meta}}}.
  // Config shape per https://stately.ai/docs/machines (id, initial, states, on with a target string) and /docs/states (meta on a state).
  // Each state's meta holds what the spec says about it, plus `events`: EVENT -> {to, on}, the way back to the spec's locator.
  function toXState(spec) {
    const g = read(spec), ev = named(g), states = {};
    for (const n of g.names) {
      const s = g.st(n), meta = {};
      if (typeof s.description === 'string') meta.description = s.description;
      if (g.pendingOf(n).length) meta.pending = g.pendingOf(n);
      if (g.failedOf(n).length) meta.failed = g.failedOf(n);
      if (typeof s.error === 'string' && s.error) meta.error = s.error;
      const mine = ev.filter(e => e.from === n), node = {};
      if (mine.length) { node.on = {}; meta.events = {}; for (const e of mine) { node.on[e.event] = e.to; meta.events[e.event] = { to: e.to, on: e.on }; } }
      if (Object.keys(meta).length) node.meta = meta;
      states[n] = node;
    }
    const machine = { id: isMap(g.sp) && typeof g.sp.screen === 'string' ? g.sp.screen : 'screen' };
    if (g.initial.length) machine.initial = g.initial[0];
    machine.states = states;
    return machine;
  }

  // ---- Test paths. BFS from the initial state, spec order, so the same spec always gives the same paths.
  // cover 'states': the shortest path to every reachable state (the initial state's path has no steps).
  // cover 'transitions' (default): those, plus for each reachable transition no earlier path took, the shortest path to its
  // source followed by it. Every reachable state and transition is then on at least one path.
  function paths(spec, opts) {
    const cover = opts && opts.cover === 'states' ? 'states' : 'transitions';
    const g = read(spec);
    if (g.initial.length !== 1) return [];
    const ev = named(g), by = new Map(g.names.map(n => [n, []]));
    for (const e of ev) by.get(e.from).push(e);
    const step = e => ({ from: e.from, event: e.event, on: e.on, to: e.to });
    const start = g.initial[0], via = new Map([[start, []]]), q = [start];
    while (q.length) { const n = q.shift(); for (const e of by.get(n)) if (!via.has(e.to)) { via.set(e.to, [...via.get(n), step(e)]); q.push(e.to); } }
    const order = [start, ...[...via.keys()].filter(n => n !== start)];
    const out = order.map(n => ({ steps: via.get(n), target: n }));
    if (cover === 'transitions') {
      const taken = new Set(out.flatMap(p => p.steps.map(s => `${s.from}\0${s.event}`)));
      for (const n of order) for (const e of by.get(n)) {
        const k = `${e.from}\0${e.event}`;
        if (taken.has(k)) continue;
        taken.add(k);
        out.push({ steps: [...via.get(n), step(e)], target: e.to });
      }
    }
    return out;
  }

  // ---- Mermaid stateDiagram-v2. State names are aliased (s0, s1...) so any spec name draws; labels lose characters Mermaid reads as syntax.
  function mermaid(spec) {
    const g = read(spec), ev = named(g), id = n => `s${g.names.indexOf(n)}`;
    const label = e => { const k = Object.keys(e.on || {}).sort(cmp)[0]; if (k === undefined) return e.event; const v = e.on[k]; return typeof v === 'string' ? (k === 'event' ? v : `${k} ${v}`) : isMap(v) && v.name !== undefined ? `${k} ${v.name}` : e.event; };
    const clean = s => String(s).replace(/[:;#"\n\r]+/g, ' ').trim();
    const lines = ['stateDiagram-v2'];
    for (const n of g.names) lines.push(`  state "${clean(n)}" as ${id(n)}`);
    if (g.initial.length === 1) lines.push(`  [*] --> ${id(g.initial[0])}`);
    for (const e of ev) lines.push(`  ${id(e.from)} --> ${id(e.to)}: ${clean(label(e))}`);
    return lines.join('\n') + '\n';
  }

  return { analyse, summary: spec => analyse(spec).summary, notes, toXState, paths, mermaid, eventName, LOCATOR_VERBS };
})();
if (typeof module === 'object' && module.exports) module.exports = UiStateGraph;
