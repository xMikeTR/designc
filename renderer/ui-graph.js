/* designc desktop: the state graph of one screen spec. Pure, no I/O. Dual-load like renderer/health-overlay.js.
   (renderer/uigraph.js is a different thing, the Code map's UI level; this one is UiStateGraph.)
   docs: docs/ui-state-graph.md

   A screen spec has `states` (one `initial`; others with `pending`, `failed`, `error`, `data`) and `transitions`
   [{from, to, on: {event | click | fill | select: ...}}]. This module reads that graph and returns:
     analyse(spec)  findings [{code, level, states, message, fix}], sorted, and a summary
     toXState(spec) a plain XState v5 machine config (JSON, no xstate import)
     paths(spec)    test paths from the initial state
     mermaid(spec)  stateDiagram-v2 text
   Overlays (new style: a spec with host {screen, anchor, mode} and no host.state) join their page's machine as a second, parallel
   region: toXState(page, {overlays}), paths(page, {overlays}), analyse(page, {overlays}). overlaysOf(specs, screen) picks them.
   Findings are advice. Levels: 'error' for a graph that is broken (the schema checks in ui.js already refuse these),
   'warning' for a graph that is legal but leaves a user stuck or a case unspecified. Nothing here blocks. */
const UiStateGraph = (() => {
  const Writes = typeof module === 'object' && typeof require === 'function' ? require('./ui-writes.js') : UiWrites;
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

  const ORDER = ['UG001', 'UG002', 'UG003', 'UG004', 'UG005', 'UG006', 'UG007', 'UG008', 'UG009', 'UG010', 'UG011', 'UG013'];

  function analyse(spec, opts) {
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
    // 5b. every GET key: some state shows it loading and some state shows it failing (one finding per key; the case above already covers a screen with no error state at all)
    for (const x of loadGaps(g, opts, loads.length > 0 && !g.names.some(n => g.hasError(n)))) {
      const what = x.noPending && x.noFailed ? 'loading or failing' : x.noPending ? 'loading' : 'failing';
      const fix = x.noPending && x.noFailed ? `Add a state that lists '${x.key}' in 'pending' and one that lists it in 'failed' (with an 'error' message), and a transition into each from the state that starts the request.` : x.noPending ? `Add a state that lists '${x.key}' in 'pending', and a transition into it from the state that starts the request.` : `Add a state that lists '${x.key}' in 'failed' (with an 'error' message), and a transition into it from the loading state.`;
      add('UG005', 'warning', [], `'${x.key}' is loaded from ${x.source}, but no state shows it ${what}.`, fix);
    }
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
    // 10. a state whose data says a load failed, but the machine reaches it only through a failed write (a `commits` transition): the screen would show the load error over data that loaded
    if (!isMap(g.sp.host)) {
      const into = n => goodTrans(g).filter(t => t.to === n && t.from !== n);
      const writing = n => g.pendingOf(n).length > 0 && !g.st(n).initial && into(n).length > 0 && into(n).every(t => t.raw.commits === true);
      const dataOf = isMap(g.sp.data) ? g.sp.data : {};
      const readKeys = n => g.failedOf(n).filter(k => isMap(dataOf[k]) && /^\s*GET\b/i.test(String(dataOf[k].source)));
      for (const n of g.names) {
        const ins = into(n), keys = readKeys(n);
        if (!keys.length || g.st(n).initial || !ins.length || !ins.every(t => writing(t.from))) continue;
        const src = [...new Set(ins.map(t => t.from))], k0 = keys[0];
        add('UG010', 'warning', [n, ...src], `Screen '${g.sp.screen}', state '${n}': the data says ${keys.join(', ')} failed to load (${dataOf[k0].source})${g.st(n).error ? `, with the message "${g.st(n).error}"` : ''}. The state machine says '${n}' is reached only from ${src.map(x => `'${x}'`).join(', ')}, a state a commits transition (a write such as Save) starts, so only a failed write gets there. The screen would show the load error in place of ${keys.join(', ')}, which did load.`, `If a write failed, make 'failed' name a data key for that write (source 'POST ...') instead of ${keys.join(', ')}. If a load can fail there, add a transition into '${n}' from the loading state, or use your load-failure state.`);
      }
    }
    // 11. a control that leads to a write while nothing says what it writes (UG011, renderer/ui-writes.js; the Factory refuses the same at plan time)
    if (!isMap(g.sp.host) && g.initial.length === 1) for (const x of controlsWithoutData(g, opts)) {
      const ctl = visible(g, opts, x.control), cm = visible(g, opts, x.commit);
      add('UG011', 'warning', x.states, `'${ctl}' leads to ${cm}, but nothing says what it saves.`, 'Add fields, add a scenario, or remove it.');
      f[f.length - 1].control = x.control; // which control, so a popup can tell the finding is its own (renderer/ui-screen-notes.js)
    }
    // 13. a state where a save is in flight, between an unsaved state and an unsaved failure, that is not itself unsaved: leaving the page now gives no
    //     warning, and the staged changes are lost if the save then fails. A write is a `commits` transition into it or a non-GET key in its `pending`;
    //     a read-only refresh from an unsaved state is not one. Silent when unsure (no commits and no data source to say it writes).
    if (!isMap(g.sp.host)) {
      const dataOf = isMap(g.sp.data) ? g.sp.data : {};
      const writesKey = k => isMap(dataOf[k]) && /^\s*(POST|PUT|PATCH|DELETE)\b/i.test(String(dataOf[k].source));
      for (const n of g.names) {
        if (g.st(n).unsaved === true || g.st(n).initial || !g.pendingOf(n).length) continue;
        const outs = (adj.get(n) || []).filter(t => t.to !== n && g.st(t.to).unsaved === true && g.hasError(t.to));
        const ins = goodTrans(g).filter(t => t.to === n && t.from !== n && g.st(t.from).unsaved === true && (t.raw.commits === true || g.pendingOf(n).some(writesKey)));
        if (!outs.length || !ins.length) continue;
        const u = ins[0].from, bad = outs[0].to;
        add('UG013', 'warning', [n, u, bad], `State '${n}' is where a save is in flight: the user arrives from '${u}' (unsaved) and, if the save fails, lands in '${bad}' (unsaved), but '${n}' itself is not marked unsaved. Leaving the page while it saves gives no warning, and the changes are lost if the save fails.`, `Mark '${n}' with "unsaved": true. The warning then covers the save, and the changes stay safe until it succeeds.`);
      }
    }
    // 12. with overlays: an overlay state that no combined path reaches
    const ovs = overlayList(g, opts);
    if (ovs.length && g.initial.length === 1) {
      const m = combined(g, ovs), seenO = new Set(m.reach().map(x => x.o));
      for (const o of ovs) for (const n of Object.keys(isMap(o.states) ? o.states : {})) {
        const full = `${o.screen}/${n}`;
        if (!seenO.has(full)) add('UG003', 'error', [full], `Overlay state '${full}' cannot be reached from '${g.initial[0]}': no path opens its overlay and gets to it.`, `Open the overlay from a placement of '${g.sp.screen}', or from another overlay, and add a transition into '${n}'.`);
      }
    }
    f.sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code) || cmp(a.states.join(','), b.states.join(',')) || cmp(a.message, b.message));
    const out = { findings: f, summary: summary(g, reach) };
    if (ovs.length) out.summary.overlays = ovs.map(o => o.screen);
    return out;
  }

  // UG005 input: the GET keys of the screen's data and what the states say about them. A state with an `error` message and no `failed` keys is a
  // generic error and covers every load; a failure state that sets the key in its own `data` (null: nothing selected) has said what shows for it. A popup whose page (opts.host) has a data key with the same source leaves that load to the page.
  const sourceOf = d => (isMap(d) ? String(d.source).trim().replace(/\s+/g, ' ').replace(/^get\b/i, 'GET') : '');
  const isGet = d => /^GET\b/.test(sourceOf(d));
  function loadGaps(g, opts, allUncovered) {
    const data = isMap(g.sp.data) ? g.sp.data : {}, host = opts && isMap(opts.host) ? opts.host : null;
    const hostGets = new Set(Object.values(host && isMap(host.data) ? host.data : {}).filter(isGet).map(sourceOf));
    const generic = g.names.some(n => !g.failedOf(n).length && typeof g.st(n).error === 'string' && g.st(n).error !== '');
    const out = [];
    for (const [key, d] of Object.entries(data)) {
      if (!isGet(d) || hostGets.has(sourceOf(d))) continue;
      const pending = g.names.some(n => g.pendingOf(n).includes(key)), failed = generic || g.names.some(n => g.failedOf(n).includes(key) || (g.hasError(n) && isMap(g.st(n).data) && key in g.st(n).data));
      if (pending && failed) continue;
      if (pending && allUncovered) continue; // reported once, for the screen, by the case above
      out.push({ key, source: sourceOf(d), noPending: !pending, noFailed: !failed });
    }
    return out;
  }
  // UG011 input. A screen writes when a transition says `commits` or a data key's source is not a GET (page or overlays); a scenario of the page or
  // an overlay (opts.scenarios, structured records with `steps`) that clicks the control is the data. Findings follow the handover's own paths.
  function controlsWithoutData(g, opts) {
    const ovs = overlayList(g, opts), specs = [g.sp, ...ovs];
    const writes = specs.some(s => arr(s.transitions).some(t => isMap(t) && t.commits === true) || Object.values(isMap(s.data) ? s.data : {}).some(d => isMap(d) && /^\s*(POST|PUT|PATCH|DELETE)\b/i.test(String(d.source))));
    if (!writes) return [];
    const names = new Set(specs.map(s => s.screen));
    const has = pick => new Set(g.names.filter(n => pick(g.st(n))));
    const ctx = {
      pending: has(s => arr(s.pending).length > 0), unsaved: has(s => s.unsaved === true), failed: has(s => arr(s.failed).length > 0),
      acts: Writes.scenarioActs(arr(opts && opts.scenarios).filter(r => isMap(r) && names.has(r.screen))),
    };
    return Writes.dataless(paths(g.sp, opts), ctx);
  }
  // The control's visible label when a placement with that locator has one (props label, text or title), else its accessible name.
  function visible(g, opts, c) {
    for (const s of [g.sp, ...overlayList(g, opts)]) for (const list of Object.values(isMap(s.slots) ? s.slots : {})) for (const pl of arr(list)) {
      if (!isMap(pl) || !isMap(pl.locator) || pl.locator.role !== c.role || pl.locator.name !== c.name || !isMap(pl.props)) continue;
      const label = ['label', 'text', 'title'].map(k => pl.props[k]).find(v => typeof v === 'string' && v.trim());
      if (label) return label.trim();
    }
    return c.name;
  }

  function summary(g, reach) {
    const ok = goodTrans(g);
    return { states: g.names.length, transitions: g.trans.length, reachable: reach ? reach.size : 0, initial: g.initial.length === 1 ? g.initial[0] : null, events: named(g).length, unreachable: reach ? g.names.length - reach.size : null, valid: ok.length === g.trans.length };
  }

  // Findings for a draft that people see as notes: the warnings only (errors are already refused by the schema checks).
  const notes = (spec, opts) => analyse(spec, opts).findings.filter(x => x.level === 'warning').map(x => `${x.message} ${x.fix}`);

  // ---- XState v5 machine config. Plain JSON: {id, initial, states: {name: {on: {EVENT: 'target'}, meta}}}.
  // Config shape per https://stately.ai/docs/machines (id, initial, states, on with a target string) and /docs/states (meta on a state).
  // Each state's meta holds what the spec says about it, plus `events`: EVENT -> {to, on}, the way back to the spec's locator.
  function toXState(spec, opts) {
    const g = read(spec), ovs = overlayList(g, opts);
    if (ovs.length) return combined(g, ovs).machine();
    return plainMachine(g);
  }
  function plainMachine(g) {
    const machine = { id: isMap(g.sp) && typeof g.sp.screen === 'string' ? g.sp.screen : 'screen' };
    if (g.initial.length) machine.initial = g.initial[0];
    machine.states = pageStates(g, named(g));
    return machine;
  }
  // The state nodes of a page for a list of edges [{from, to, event, on}].
  function pageStates(g, ev) {
    const states = {};
    for (const n of g.names) {
      const s = g.st(n), meta = {};
      if (typeof s.description === 'string') meta.description = s.description;
      if (g.pendingOf(n).length) meta.pending = g.pendingOf(n);
      if (g.failedOf(n).length) meta.failed = g.failedOf(n);
      if (typeof s.error === 'string' && s.error) meta.error = s.error;
      if (s.unsaved === true) meta.unsaved = true;
      const mine = ev.filter(e => e.from === n), node = {};
      if (mine.length) { node.on = {}; meta.events = {}; for (const e of mine) { node.on[e.event] = e.to; meta.events[e.event] = { to: e.to, on: e.on }; } }
      if (Object.keys(meta).length) node.meta = meta;
      states[n] = node;
    }
    return states;
  }

  // ---- Overlays. A new-style overlay is a spec with host {screen, anchor, mode?, from?} and no host.state. It is not a page state: it
  // runs in an overlay region next to the page's states. The combined machine is {type: 'parallel', page, overlay}; overlay states are
  // named '<overlay screen>/<state>', plus 'closed'; overlay events '<overlay screen>/<EVENT>' (an open from a page placement is the
  // placement's own click event, e.g. CLICK_MANAGE_TAGS). An overlay transition with `sends: 'x'` is keyed in the page region too: every
  // page transition on {event: 'x'} is keyed on the overlay events that send it, so one event moves both regions. `closes: true` targets
  // 'closed'. No guards, no actions: plain JSON. `host.from` (where it can open) is kept in meta and enforced by paths(), not by the JSON.
  const isNewOverlay = s => isMap(s) && isMap(s.host) && s.host.state === undefined;
  function overlaysOf(specs, screen) {
    return arr(specs).filter(s => isNewOverlay(s) && typeof s.screen === 'string' && s.host.screen === screen && s.screen !== screen).sort((a, b) => cmp(a.screen, b.screen));
  }
  const overlayList = (g, opts) => (opts && Array.isArray(opts.overlays) ? overlaysOf(opts.overlays, g.sp.screen) : []);
  const CLOSED = 'closed';
  function placementOf(spec, id) {
    for (const list of Object.values(isMap(spec.slots) ? spec.slots : {})) for (const pl of arr(list)) if (isMap(pl) && pl.id === id) return pl;
    return null;
  }
  // Every edge of the combined machine, in a fixed order: page edges, opens, replaces, then overlay edges (overlays by screen).
  function combined(g, ovs) {
    const pageEv = named(g), pageNames = g.names, ovName = (o, n) => `${o.screen}/${n}`;
    const initOf = o => { const og = read(o); return og.initial.length ? og.initial[0] : og.names[0]; };
    const own = [], opens = [], replaces = [];
    for (const o of ovs) {
      const og = read(o), h = o.host;
      for (const e of named(og)) {
        const raw = arr(o.transitions)[e.index] || {};
        own.push({ ov: o, from: ovName(o, e.from), key: `${o.screen}/${e.event}`, on: e.on, to: raw.closes === true ? CLOSED : ovName(o, e.to), ...(typeof raw.sends === 'string' && raw.sends ? { sends: raw.sends } : {}), ...(raw.closes === true ? { closes: true } : {}) });
      }
      const anchor = typeof h.anchor === 'string' ? h.anchor : '', slash = anchor.indexOf('/');
      if (slash < 0) {
        const pl = placementOf(g.sp, anchor);
        if (pl && isMap(pl.locator)) opens.push({ ov: o, key: eventName({ click: pl.locator }), on: { click: pl.locator }, to: ovName(o, initOf(o)), pages: Array.isArray(h.from) ? h.from.filter(n => pageNames.includes(n)) : pageNames, restricted: Array.isArray(h.from) });
      } else {
        const src = ovs.find(x => x.screen === anchor.slice(0, slash)), pl = src && placementOf(src, anchor.slice(slash + 1));
        if (src && src !== o && pl && isMap(pl.locator)) for (const n of read(src).names) replaces.push({ ov: o, src, from: ovName(src, n), key: `${src.screen}/${eventName({ click: pl.locator })}`, on: { click: pl.locator }, to: ovName(o, initOf(o)) });
      }
    }
    // Page edges: a transition on {event: x} where some overlay sends x is keyed on those overlay events; the others keep their own key.
    const sentBy = new Map();
    for (const e of own) if (e.sends) { const l = sentBy.get(e.sends) || []; if (!l.includes(e.key)) l.push(e.key); sentBy.set(e.sends, l); }
    const pageEdges = [];
    for (const e of pageEv) {
      const text = isMap(e.on) && typeof e.on.event === 'string' ? e.on.event : null;
      if (text !== null && sentBy.has(text)) for (const key of sentBy.get(text)) pageEdges.push({ from: e.from, to: e.to, event: key, on: e.on, sent: true });
      else pageEdges.push({ from: e.from, to: e.to, event: e.event, on: e.on, sent: false });
    }
    const oStates = ['closed', ...ovs.flatMap(o => Object.keys(isMap(o.states) ? o.states : {}).map(n => ovName(o, n)))];

    function machine() {
      const page = { states: pageStates(g, pageEdges) };
      if (g.initial.length) page.initial = g.initial[0];
      const overlay = { initial: CLOSED, states: {} };
      for (const n of oStates) overlay.states[n] = {};
      const put = (name, key, target, ev) => { const node = overlay.states[name]; (node.on ||= {})[key] = target; (node.meta ||= {}).events ||= {}; node.meta.events[key] = ev; };
      for (const e of opens) put(CLOSED, e.key, e.to, { to: e.to, on: e.on, ...(e.restricted ? { from: e.pages } : {}) });
      for (const e of replaces) if (!(overlay.states[e.from].on || {})[e.key]) put(e.from, e.key, e.to, { to: e.to, on: e.on });
      for (const e of own) put(e.from, e.key, e.to, { to: e.to, on: e.on, ...(e.sends ? { sends: e.sends } : {}), ...(e.closes ? { closes: true } : {}) });
      for (const o of ovs) for (const [n, st] of Object.entries(isMap(o.states) ? o.states : {})) {
        const node = overlay.states[ovName(o, n)], meta = node.meta || (node.meta = {});
        const base = { overlay: o.screen, state: n, ...(typeof o.host.mode === 'string' ? { mode: o.host.mode } : {}) };
        node.meta = { ...base, ...(isMap(st) && typeof st.description === 'string' ? { description: st.description } : {}), ...meta };
      }
      // Escape (modal) and a click outside (anchored) have no event in a spec: every overlay state gets DISMISS -> closed, so a page has one way
      // to close it. The same form the Factory's brief adds (UiBrief.withDismiss), so there it changes nothing. Not in paths: a step cannot act on it.
      for (const o of ovs) for (const n of Object.keys(isMap(o.states) ? o.states : {})) {
        const node = overlay.states[ovName(o, n)];
        if (!(node.on || {}).DISMISS) put(ovName(o, n), 'DISMISS', CLOSED, { to: CLOSED, on: { dismiss: o.host.mode === 'modal' ? 'escape' : 'outside' } });
      }
      return { id: typeof g.sp.screen === 'string' ? g.sp.screen : 'screen', type: 'parallel', states: { page, overlay }, meta: { overlays: ovs.map(o => o.screen) } };
    }

    // Pairs 'page|overlay'. Page triggers of its own need the overlay closed (a modal's page is inert, an anchored overlay closes on any
    // click outside); a page event an overlay sends moves the page too.
    const pairName = (p, o) => `${p}|${o}`;
    function edgesFrom(p, o) {
      const out = [], step = (ev, np, no, extra) => out.push({ from: pairName(p, o), event: ev.key || ev.event, on: ev.on, to: pairName(np, no), from_pair: { page: p, overlay: o }, to_pair: { page: np, overlay: no }, ...extra });
      if (o === CLOSED) {
        for (const e of pageEdges) if (e.from === p && !e.sent) step(e, e.to, CLOSED);
        for (const e of opens) if (e.pages.includes(p)) step(e, p, e.to);
      } else {
        for (const e of replaces) if (e.from === o) step(e, p, e.to);
        for (const e of own) if (e.from === o) {
          const pe = e.sends ? pageEdges.find(x => x.from === p && x.event === e.key) : null;
          step(e, pe ? pe.to : p, e.to, e.sends ? { sends: e.sends } : {});
        }
      }
      return out;
    }
    function bfs() {
      const start = pairName(g.initial[0], CLOSED), via = new Map([[start, []]]), q = [[g.initial[0], CLOSED]], order = [start], edges = [];
      while (q.length) {
        const [p, o] = q.shift(), here = pairName(p, o);
        for (const e of edgesFrom(p, o)) {
          edges.push({ at: here, e });
          if (!via.has(e.to)) { via.set(e.to, [...via.get(here), e]); q.push([e.to_pair.page, e.to_pair.overlay]); order.push(e.to); }
        }
      }
      return { via, order, edges };
    }
    const reach = () => (g.initial.length === 1 ? bfs().order.map(k => { const [p, ...r] = k.split('|'); return { p, o: r.join('|') }; }) : []);
    return { machine, bfs, reach, pairName };
  }

  // ---- Test paths. BFS from the initial state, spec order, so the same spec always gives the same paths.
  // cover 'states': the shortest path to every reachable state (the initial state's path has no steps).
  // cover 'transitions' (default): those, plus for each reachable transition no earlier path took, the shortest path to its
  // source followed by it. Every reachable state and transition is then on at least one path.
  function paths(spec, opts) {
    const cover = opts && opts.cover === 'states' ? 'states' : 'transitions';
    const g = read(spec);
    if (g.initial.length !== 1) return [];
    const ovs = overlayList(g, opts);
    if (ovs.length) return combinedPaths(combined(g, ovs), cover);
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

  // The same two covers over pairs. A step is {from, event, on, to, from_pair, to_pair, sends?}; from, to and target are 'page|overlay'.
  function combinedPaths(m, cover) {
    const { via, order, edges } = m.bfs();
    const step = e => ({ from: e.from, event: e.event, on: e.on, to: e.to, from_pair: e.from_pair, to_pair: e.to_pair, ...(e.sends ? { sends: e.sends } : {}) });
    const tgt = k => { const [p, ...r] = k.split('|'); return { page: p, overlay: r.join('|') }; };
    const mk = (steps, target) => ({ steps, target, target_pair: tgt(target) });
    const out = order.map(n => mk(via.get(n).map(step), n));
    if (cover === 'transitions') {
      const taken = new Set(out.flatMap(p => p.steps.map(s => `${s.from}\0${s.event}`)));
      for (const { at, e } of edges) {
        const k = `${e.from}\0${e.event}`;
        if (taken.has(k)) continue;
        taken.add(k);
        out.push(mk([...via.get(at).map(step), step(e)], e.to));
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

  return { analyse, summary: (spec, opts) => analyse(spec, opts).summary, notes, toXState, paths, mermaid, eventName, overlaysOf, isNewOverlay, LOCATOR_VERBS };
})();
if (typeof module === 'object' && module.exports) module.exports = UiStateGraph;
