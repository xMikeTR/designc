/* designc runtime: the engine. A fluid model of a design running: one tick is 0.1 s. It knows ticks, backlogs, drops, calls (sync latency adds
   up along the path, an async hand-off ends it), retries, timeouts and fan-out. It never names a kind: what a node does comes from the
   rule its kind points at (kinds.js), and the kind table is handed in. Pure, no DOM, no I/O. Dual-load: <script src="runtime/engine.js"> in the
   renderer (after core.js), require('../renderer/runtime/engine.js') from tests and scripts.
   Nothing here is calibrated: numbers are uncalibrated kind defaults unless the design says otherwise (d.latency.max, d.instances,
   d.availability, d.timeout, d.retry.max, d.fanout). The model is never changed: `overrides` ({nodeId: {param: value}}) are the sandbox,
   applied on top when the graph is built. */
const RuntimeEngine = (() => {
  const C = typeof module === 'object' && module.exports ? require('../core.js') : Core;
  const K = typeof module === 'object' && module.exports ? require('./kinds.js') : RuntimeKinds;
  const D = typeof module === 'object' && module.exports ? require('./duration.js') : RuntimeDuration;
  const CA = typeof module === 'object' && module.exports ? require('./cache.js') : RuntimeCache;
  const get = C._shared.get;

  const DT = 0.1, MAXMS = 5000;
  const ema = (a, b, k = 0.15) => a + (b - a) * k;
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }) : '-');
  const sumTries = (f, n) => Array.from({ length: n + 1 }, (_, i) => f ** i).reduce((x, y) => x + y, 0);

  // ---------- the graph ----------
  // `kinds` is a kinds.create(...) table. The graph has nodes (with their kind, the reason, parameters and rule), edges, a topological
  // `order` (back edges of a depth-first walk from the sources are cycle edges: they carry no flow), and `sources`.
  function build(model, kinds, overrides = {}) {
    const m = C.atLevel(model, 'container');
    const all = [...m.elements.values()], parents = new Set(all.map(e => e.parent).filter(Boolean));
    const els = all.filter(e => !parents.has(e.id)), ids = new Set(els.map(e => e.id));
    const rels = m.rels.filter(r => ids.has(r.src) && ids.has(r.dst) && r.src !== r.dst);
    const asyncIn = new Set(rels.filter(r => get(r, 'd.interaction') === 'async').map(r => r.dst));
    const first = new Map(els.map(e => [e.id, K.infer(kinds, e, { get, fed: false })]));
    const buffers = kind => !!kinds.rule(kind).buffers;
    const fedBy = new Set(rels.filter(r => buffers(first.get(r.src)[0])).map(r => r.dst));
    const nodes = els.map(e => {
      const [kind, why] = K.infer(kinds, e, { get, fed: asyncIn.has(e.id) || fedBy.has(e.id) });
      const ov = overrides[e.id] || {};
      const params = K.paramsOf(kinds, kind);
      for (const [k, q] of Object.entries(params)) {
        const v = K.fromDesign(kinds, kind, k, q, prop => get(e, prop));
        if (v != null) { q.value = v; q.from = 'model'; }
      }
      D.applyJob(params, get(e, 'd.duration'));   // an element's d.duration; measured times and the sandbox (overrides) win over it
      for (const [k, v] of Object.entries(ov)) if (params[k] && Number.isFinite(+v)) { params[k].value = +v; params[k].from = 'sandbox'; }
      return { id: e.id, name: e.name, kind, label: kinds.def(kind).label, rule: kinds.rule(kind), why, explicit: /from d\.kind$/.test(why), params, parallel: get(e, 'd.fanout') === 'parallel', down: !!ov.down, line: e.line };
    });
    const byId = new Map(nodes.map(n => [n.id, n]));
    const edges = rels.map(r => {
      const dst = byId.get(r.dst), retryOff = get(r, 'd.retry') === 'none';
      const async = get(r, 'd.interaction') === 'async' || !!dst.rule.buffers;
      const starts = !!dst.rule.duration;   // a relationship into a long run starts it: the call returns once the run is accepted
      return { id: r.id, src: r.src, dst: r.dst, async, starts, handoff: async || starts || !!byId.get(r.src).rule.buffers, label: r.description || '', calls: get(r, 'd.calls') === 'per-item' ? 'per-item' : 'once', fanout: get(r, 'd.fanout') || null, notify: get(r, 'd.notify') || null, pollEvery: get(r, 'd.poll.interval') != null ? Number(get(r, 'd.poll.interval')) : null, timeout: get(r, 'd.timeout'), duration: D.edge(get(r, 'd.duration')), retries: retryOff ? 0 : get(r, 'd.retry.max') || 0, cache: CA.read(get, r, CA.context(get, rels, m.elements, r, async || starts || !!byId.get(r.src).rule.buffers)) };
    });
    edges.push(...edges.flatMap(e => CA.attach(e.cache, e, nodes, edges) || []));   // a cache the design draws (d.cache.in) is looked up by a call of its own
    const out = id => edges.filter(e => e.src === id), col = {}, cyc = new Set();
    const dfs = id => { col[id] = 1; for (const e of out(id)) { if (col[e.dst] === 1) cyc.add(e); else if (!col[e.dst]) dfs(e.dst); } col[id] = 2; };
    const sources = nodes.filter(n => n.rule.source);
    sources.forEach(n => col[n.id] || dfs(n.id));
    nodes.forEach(n => col[n.id] || dfs(n.id));
    const live = edges.filter(e => !cyc.has(e) && !e.notify && !e.starts);   // a d.notify edge is how someone is told, a starts edge begins a run: neither is traffic (actions.js and wait.js read them)
    const indeg = Object.fromEntries(nodes.map(n => [n.id, 0]));
    live.forEach(e => indeg[e.dst]++);
    const q = nodes.filter(n => !indeg[n.id]).map(n => n.id), order = [];
    while (q.length) { const id = q.shift(); order.push(id); live.filter(e => e.src === id).forEach(e => { if (!--indeg[e.dst]) q.push(e.dst); }); }
    const asyncTarget = new Set(edges.filter(e => e.async && !byId.get(e.dst).rule.buffers).map(e => e.dst));
    return { nodes, byId, edges, live, order, cyc, asyncTarget, kids: id => live.filter(e => e.src === id), sources, kinds: nodes.map(n => ({ id: n.id, name: n.name, kind: n.kind, why: n.why })) };
  }
  const p = (n, k) => (n.params[k] ? n.params[k].value : 0);

  function newState(g) {
    const s = {};
    for (const n of g.nodes) s[n.id] = { kind: n.kind, backlog: 0, inR: 0, util: 0, fail: 0, drop: 0, cap: 0, thr: 0, flow: 0, held: 0, heldLeftMs: 0 };
    return { t: 0, mult: 1, s, e: Object.fromEntries(g.edges.map(e => [e.id, { fail: 0 }])) };
  }

  // ---------- one call ----------
  // Latency, success and per-attempt failure of each call, from the current state. Sync calls add latency in sequence (or the slowest, for
  // a node that fans out in parallel); a node whose rule ends the call by itself (a hand-off) says its own latency.
  // `mode` 'mid' (default) takes the middle of each d.duration, 'max' its longest. A d.duration on an arrow is the callee's time for that arrow only (`dur`, ms):
  // such a call is never cut at the ceiling (`long`), and a d.timeout is checked against the longest case.
  function walk(g, state, mode = 'mid') {
    const memo = new Map(), attempt = {}, worst = new Map();
    let longest = null;
    const visit = (id, dur = null) => {
      const key = dur == null ? id : `${id}|${dur}`;
      if (memo.has(key)) return memo.get(key);
      const n = g.byId.get(id), s = state.s[id] || { backlog: 0, fail: 0 };
      let r;
      if (n.down) r = { L: MAXMS, S: 0 };
      else if (n.rule.latency) r = { ...n.rule.latency(n, s, { p, fmt, MAXMS, durationMs: dur }), long: dur != null };
      else {
        const times = []; let S = 1 - s.fail, slow = null, long = dur != null;
        for (const e of g.kids(id)) {
          if (e.handoff) { times.push(1); S *= 1 - state.s[e.dst].fail; continue; }
          const c = visit(e.dst, D.ms(e.duration, mode)), cm = e.duration && e.timeout != null && mode !== 'max' ? (longest || (longest = walk(g, state, 'max'))).visit(e.dst, D.ms(e.duration, 'max')) : c;
          const late = e.timeout != null && cm.L > e.timeout;
          const a = late ? 0 : c.S, f = 1 - a, tries = sumTries(f, e.retries);
          long = long || !!c.long;
          attempt[e.id] = { fail: f, tries, late, L: late ? cm.L : c.L };
          const x = CA.apply(e, state.e[e.id], tries * (e.timeout != null ? Math.min(c.L, e.timeout) : c.L), 1 - f ** (e.retries + 1)), t = x.t;
          times.push(t); if (!slow || t > slow.t) slow = { t, to: e.dst };
          S *= x.S;
        }
        if (slow) worst.set(id, slow.to);
        const kidMs = n.parallel ? times.reduce((x, y) => Math.max(x, y), 0) : times.reduce((x, y) => x + y, 0);
        const qd = n.rule.source ? 0 : s.backlog / Math.max(p(n, 'capacity'), 1) * 1000;
        const own = dur != null ? dur : n.rule.source ? 0 : p(n, 'latency'), L = own + qd + kidMs;
        r = { L: long ? L : Math.min(MAXMS, L), S, long };
      }
      memo.set(key, r); return r;
    };
    g.sources.forEach(n => visit(n.id));   // fills `attempt` for every call a source can reach
    return { visit, attempt, worst };
  }

  // ---------- holders ----------
  // A node whose rule `holds` slots keeps them on every node it calls while it runs: the callee finds them as s.held (and s.heldLeftMs,
  // until the last holder lets go) and its other work queues behind them. Recomputed every tick from what the holders say.
  function applyHolds(g, state) {
    for (const n of g.nodes) { const s = state.s[n.id]; s.held = 0; s.heldLeftMs = 0; }
    for (const n of g.nodes) {
      if (!n.rule.holds || n.down) continue;
      const h = n.rule.holds(n, state.s[n.id], { p });
      if (!(h.slots > 0)) continue;
      for (const e of g.kids(n.id)) { const t = state.s[e.dst]; t.held += h.slots; t.heldLeftMs = Math.max(t.heldLeftMs, h.leftS * 1000); }
    }
  }
  // Begins a run on every node whose rule has one (the "start a long run" scenario). Returns how many started.
  function startRuns(g, state) {
    const ns = g.nodes.filter(n => n.rule.start && !n.down);
    ns.forEach(n => n.rule.start(n, state.s[n.id], { p, kids: g.kids(n.id).map(e => g.byId.get(e.dst)) }));
    applyHolds(g, state); return ns.length;
  }

  // Begins the run on one node (by id) through its rule's start. Returns whether it started.
  function startRun(g, state, id) {
    const n = g.byId.get(id); if (!n || !n.rule.start || n.down) return false;
    n.rule.start(n, state.s[id], { p, kids: g.kids(id).map(e => g.byId.get(e.dst)) }); applyHolds(g, state); return true;
  }

  // ---------- one tick ----------
  function step(g, state, dt = DT) {
    applyHolds(g, state);
    const arr = {}, w = walk(g, state);
    g.nodes.forEach(n => arr[n.id] = 0);
    g.sources.filter(n => !n.down).forEach(n => arr[n.id] += p(n, 'rps') * (state.mult || 1) * dt);
    for (const id of g.order) {
      const n = g.byId.get(id), s = state.s[id], a = arr[id], rule = n.rule;
      const thr = rule.throttle && !n.down ? rule.throttle(n, a, dt, { p }) : 0;
      const total = s.backlog + a - thr;
      const kids = g.kids(id);
      let { cap, buf } = rule.serve(n, s, a, dt, { p, fmt, kids: kids.map(e => g.byId.get(e.dst)), async: g.asyncTarget.has(id), MAXMS });
      if (n.down) { cap = 0; buf = 0; }
      const proc = Math.min(total, cap);
      let back = total - proc; const drop = Math.max(0, back - buf); back -= drop;
      const err = proc * p(n, 'errors') / 100, ok = proc - err;
      s.backlog = back; s.cap = cap / dt;
      for (const e of kids) {
        const at = w.attempt[e.id], es = state.e[e.id];
        if (at) es.fail = ema(es.fail, at.fail, 0.2);
        // A failed call is retried: the callee sees 1 + f + f^2 ... calls for every one that was made.
        const amp = !e.handoff && e.retries ? sumTries(es.fail, e.retries) : 1;
        arr[e.dst] += ok * amp * CA.miss(e, es, ok, dt);   // a cache on the call lets only its misses through
      }
      s.inR = ema(s.inR, a / dt);
      s.util = cap === Infinity ? 0 : ema(s.util, cap > 0 ? proc / cap : (a > 0 ? 1 : 0));
      s.fail = ema(s.fail, a > 1e-9 ? Math.min(1, (drop + err + thr) / a) : 0);
      s.thr = ema(s.thr, thr / dt); s.drop = ema(s.drop, drop / dt); s.flow = ema(s.flow, ok / dt);
    }
    state.t += dt;
  }

  // ---------- read-outs ----------
  // {lat ms, ok %, thr successful req/s, lag s (worst buffer), cost per hour}. lat and ok are NaN with no source.
  function metrics(g, state) {
    const w = walk(g, state), cl = g.sources.filter(n => !n.down), tot = cl.reduce((t, n) => t + p(n, 'rps'), 0) || 1;
    let lat = 0, ok = 0, thr = 0;
    for (const n of cl) { const f = p(n, 'rps') / tot, r = w.visit(n.id); lat += f * r.L; ok += f * r.S; thr += p(n, 'rps') * (state.mult || 1) * r.S; }
    let lag = 0;
    for (const n of g.nodes.filter(x => x.rule.buffers || g.asyncTarget.has(x.id))) {
      const s = state.s[n.id]; lag = Math.max(lag, s.backlog < 1 ? 0 : s.cap > 0 ? s.backlog / s.cap : Infinity);
    }
    const cost = g.nodes.reduce((t, n) => t + (n.rule.cost ? n.rule.cost(n, state.s[n.id]) : 0), 0);
    return { lat: cl.length ? lat : NaN, ok: cl.length ? ok * 100 : NaN, thr, lag, cost };
  }

  // One element's call as the sim sees it now: {L ms, S 0..1, path: names along the slowest sync call chain from it}. null if unknown.
  function callOf(g, state, id) {
    const n = g.byId.get(id); if (!n) return null;
    const w = walk(g, state), r = w.visit(id), path = [n.name];
    for (let at = id, seen = new Set([id]); w.worst.has(at) && !seen.has(w.worst.get(at)); at = w.worst.get(at)) { seen.add(w.worst.get(at)); path.push(g.byId.get(w.worst.get(at)).name); }
    return { L: r.L, S: r.S, path };
  }

  // The longest time (ms) one arrow's callee can take: its d.duration at the longest end, else as the sim sees it now. d.timeout is checked against it.
  const callMax = (g, state, e) => walk(g, state, 'max').visit(e.dst, D.ms(e.duration, 'max')).L;

  function findings(g, state) {
    const out = [], w = walk(g, state);
    if (!g.sources.length) out.push(['bad', 'No person in the model sends traffic, so nothing runs. Add a person that calls a container.']);
    for (const e of g.cyc) out.push(['bad', `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name} closes a call cycle (not simulated)`]);
    for (const n of g.nodes) {
      const s = state.s[n.id]; if (!s) continue;
      if (n.down) { out.push(['warn', `${n.name} is failed (you switched it off)`]); continue; }
      const own = n.rule.report ? n.rule.report(n, s, { p, fmt }) : { rows: [], stop: false };
      out.push(...own.rows);
      if (own.stop) continue;
      const held = n.rule.buffers || g.asyncTarget.has(n.id);
      if (s.drop > 0.5) out.push(['warn', `${n.name} is dropping ${fmt(s.drop)} ${n.rule.unit || 'req'}/s`]);
      else if (held && s.backlog > 1 && s.cap > 0 && s.backlog / s.cap > 5) out.push(['warn', `${n.name} is backing up: ${fmt(s.backlog / s.cap)} s behind`]);
      else if (s.util > 0.9 && !n.rule.source) out.push(['warn', `${n.name} is running at ${fmt(s.util * 100)}% of capacity`]);
    }
    for (const e of g.live) {
      const at = w.attempt[e.id]; if (!at) continue;
      const name = `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`;
      if (at.late) out.push(['warn', `${name} takes about ${fmt(at.L)} ms but d.timeout is ${fmt(e.timeout)} ms, so these calls count as failures`]);
      if (e.retries && state.e[e.id].fail > 0.05) out.push(['warn', `${name} is failing ${fmt(state.e[e.id].fail * 100)}% and is retried up to ${e.retries}x: ${g.byId.get(e.dst).name} sees ${fmt(at.tries, 1)}x the load`]);
    }
    out.push(...D.findings(g, state, walk));
    if (!out.length) out.push(['ok', 'Nothing is under stress']);
    return out;
  }

  // The first user of the morning: every node whose rule can go cold does, the next call pays for it.
  function coldStart(g, state) { for (const n of g.nodes) if (n.rule.coldStart) n.rule.coldStart(state.s[n.id]); CA.coldAll(g, state); }

  // Better or worse than a pinned baseline. dir: +1 higher is better, -1 lower is better.
  const BETTER = { lat: -1, ok: 1, thr: 1, lag: -1, cost: -1 };
  function delta(key, base, now) {
    const dir = BETTER[key] || 1;
    if (!Number.isFinite(base) && !Number.isFinite(now)) return { text: '', cls: 'same' };
    if (!Number.isFinite(now)) return { text: 'no longer settles', cls: dir < 0 ? 'worse' : 'better' };
    if (!Number.isFinite(base)) return { text: 'now settles', cls: dir < 0 ? 'better' : 'worse' };
    const d = now - base, tol = Math.max(Math.abs(base) * 0.005, 0.05);
    if (Math.abs(d) < tol) return { text: 'same', cls: 'same' };
    return { text: `${d > 0 ? '+' : '-'}${fmt(Math.abs(d), Math.abs(d) < 10 ? 1 : 0)}`, cls: d * dir > 0 ? 'better' : 'worse' };
  }

  const m = { DT, MAXMS, walk, callMax, build, newState, step, metrics, callOf, findings, coldStart, startRuns, startRun, applyHolds, delta, fmt, p, sumTries };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
