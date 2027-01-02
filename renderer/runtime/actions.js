/* designc runtime: actions. What one thing a person does costs end to end, worked out from the design as it stands (no ticks):
     action({from, items, batch})   one action carrying `items` rows from an element: {ms, calls, path}
     sweep({from, items: [..]})     the same for each count, as modelled and with every per-item edge flipped to one call (batch)
     job({id})                      one long run: how long, who is told and when, the polls made while waiting, whether the window must stay open
   Counts come from the caller (a scenario), behaviour from the rules (kinds.js: callTime, slots, holds, duration), the shape from the model
   (d.calls, d.fanout on a relationship, d.notify and d.poll.interval). Nothing here names a kind. Nominal: no failures, retries or timeouts.
   Pure, no DOM, no I/O. Dual-load: <script src="runtime/actions.js"> after engine.js, require() from tests and scripts. */
const RuntimeActions = (() => {
  const E = typeof module === 'object' && module.exports ? require('./engine.js') : RuntimeEngine;
  const D = typeof module === 'object' && module.exports ? require('./duration.js') : RuntimeDuration;
  const CA = typeof module === 'object' && module.exports ? require('./cache.js') : RuntimeCache;
  const { p, MAXMS } = E;
  const DEFAULT_ROWS = [1, 10, 50, 100, 500, 1000];
  const DEFAULT_POLL_S = 10;   // d.poll.interval when the relationship says nothing

  // Time of one call into `id` carrying `rows`: {ms, calls, touched (ids of nodes whose rule times calls by rows)}. `o.batch` makes every
  // per-item edge one call. `o.hold` ({id: {slots, leftMs}}) overrides what is held now, to ask "while the long run is going".
  // `dur` (ms) is a d.duration on the arrow into `id`: it replaces the callee's own time for this arrow only. `o.dur` ('min' | 'mid' | 'max') picks which end.
  function timeCall(g, state, id, rows, o, seen = new Set(), dur) {
    const n = g.byId.get(id), s = state.s[id] || { backlog: 0 };
    if (n.down) return { ms: MAXMS, calls: 1, touched: [] };
    const h = (o.hold && o.hold[id]) || { slots: s.held || 0, leftMs: s.heldLeftMs || 0 };
    const c = { p, rows, MAXMS, held: h.slots, heldLeftMs: h.leftMs, durationMs: dur };
    if (n.rule.latency && !n.rule.callTime) return { ms: n.rule.latency(n, s, { p, MAXMS, durationMs: dur }).L, calls: 1, touched: [] };
    const own = n.rule.callTime ? n.rule.callTime(n, s, c) : n.rule.source ? 0 : D.or(dur, p(n, 'latency')) + s.backlog / Math.max(p(n, 'capacity'), 1) * 1000;
    const times = []; let calls = 1; const touched = n.rule.callTime ? [id] : [];
    const next = new Set(seen).add(id);
    for (const e of g.kids(id)) {
      if (e.handoff) { times.push(1); continue; }   // a hand-off ends the call
      if (next.has(e.dst)) continue;
      if (e.calls === 'per-item' && !o.batch) {
        const d = D.ms(e.duration, o.dur), one = timeCall(g, state, e.dst, 1, o, next, d);
        const par = (e.fanout || (n.parallel ? 'parallel' : 'sequential')) === 'parallel';
        // A holder's remaining time (and a cold pool's resume) is waited out once, when the chain starts: after that a slot is free for every call. So take the wait
        // out of each call and add it once (the same call with the holder's time left at 0 is the call without the wait).
        const keep = {}; for (const k of [e.dst, ...one.touched]) { const sl = (o.hold && o.hold[k]) || { slots: (state.s[k] || {}).held || 0 }; keep[k] = { slots: sl.slots, leftMs: 0 }; }
        // A suspended pool resumes once too: the first call wakes it, the rest find it running.
        const warm = { ...state, s: { ...state.s } }; for (const k of Object.keys(keep)) if (warm.s[k]) warm.s[k] = { ...warm.s[k], susp: false, resumeLeft: 0 };
        const free = timeCall(g, warm, e.dst, 1, { ...o, hold: { ...(o.hold || {}), ...keep } }, next, d), wait = Math.max(0, one.ms - free.ms);
        // all at once, but no more than the slowest-to-grow pool beneath the callee runs together. Once the holder's time is waited out its slots are free again
        const slots = Math.min(Infinity, ...[e.dst, ...one.touched].map(k => {
          const t = g.byId.get(k), hh = (o.hold && o.hold[k]) || { slots: (state.s[k] || {}).held || 0 };
          return t.rule.slots ? t.rule.slots(t, { p, held: wait > 0 ? 0 : hh.slots }) : Infinity;
        }));
        times.push(wait + (par ? Math.ceil(rows / Math.max(1, slots)) * free.ms : rows * free.ms));
        calls += rows * one.calls; touched.push(...one.touched);
      } else {
        const k = timeCall(g, state, e.dst, rows, o, next, D.ms(e.duration, o.dur));
        times.push(CA.action(e, k.ms, o.hit)); calls += k.calls; touched.push(...k.touched);
      }
    }
    const kids = n.parallel ? times.reduce((x, y) => Math.max(x, y), 0) : times.reduce((x, y) => x + y, 0);
    return { ms: own + kids, calls, touched: [...new Set(touched)] };
  }

  const entryOf = (g, from) => (from != null ? g.byId.get(from) : g.sources.find(n => !n.down)) || null;

  function action(g, state, { from, items = 1, batch = false, hold } = {}) {
    const n = entryOf(g, from); if (!n) return null;
    const r = timeCall(g, state, n.id, items, { batch, hold });
    const range = D.range(g, (k) => timeCall(g, state, n.id, items, { batch, hold, dur: k }).ms);   // d.duration: the shortest and the longest case
    const path = [n.name]; let at = n.id;
    for (const seen = new Set([at]); ;) { const e = g.kids(at).find(x => !x.handoff && !seen.has(x.dst)); if (!e) break; at = e.dst; seen.add(at); path.push(g.byId.get(at).name); }
    return { from: n.id, items, ms: r.ms, cachedMs: CA.cachedMs(g, () => timeCall(g, state, n.id, items, { batch, hold, hit: true }).ms), calls: r.calls, path, ...(range || {}) };
  }

  // The per-item edges on the path an action takes, as "A → B" (what the batch alternative flips).
  function perItemEdges(g, from) {
    const n = entryOf(g, from), out = [], seen = new Set();
    const walk = id => { if (seen.has(id)) return; seen.add(id); for (const e of g.kids(id)) { if (e.handoff) continue; if (e.calls === 'per-item') out.push({ id: e.id, name: `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`, fanout: e.fanout || (g.byId.get(e.src).parallel ? 'parallel' : 'sequential') }); walk(e.dst); } };
    if (n) walk(n.id);
    return out;
  }

  function sweep(g, state, { from, items = DEFAULT_ROWS, limits = [] } = {}) {
    const n = entryOf(g, from); if (!n) return null;
    const rows = items.map(k => { const a = action(g, state, { from: n.id, items: k }), b = action(g, state, { from: n.id, items: k, batch: true }); return { items: k, ms: a.ms, calls: a.calls, batchMs: b.ms, batchCalls: b.calls }; });
    return { from: n.id, name: n.name, rows, edges: perItemEdges(g, n.id), limits };
  }

  // One long run on the first node whose rule has a duration (or `id`). While it runs it holds slots on what it calls; the first
  // d.notify relationship (a poll one first) says how the person is told: a poll is a real call to the callee every interval, and
  // is timed with the slots held (a poll behind a run that holds every slot waits until it ends).
  // The d.notify relationship that tells about job `jobId`: one from the job, or touching what it calls (from or to something it reaches);
  // a poll one first. With one job in the design, a notify edge that touches nothing it reaches still tells about it.
  function notifyEdge(g, jobId) {
    const ne = g.edges.filter(e => e.notify); if (!ne.length) return null;
    const reach = new Set([jobId]), q = [jobId];
    while (q.length) { const cur = q.shift(); for (const e of g.edges) if (e.src === cur && !e.notify && !reach.has(e.dst)) { reach.add(e.dst); q.push(e.dst); } }
    let mine = ne.filter(e => reach.has(e.src) || reach.has(e.dst));
    if (!mine.length && g.nodes.filter(n => n.rule.duration).length === 1) mine = ne;
    return mine.find(x => x.notify === 'poll') || mine[0] || null;
  }

  // `id` names the job; `edge` (a d.notify relationship id) finds the job it tells about; with neither, the first job. `mode` ('poll' | 'push') tells it as that instead of as d.notify says (the alternative side by side).
  function job(g, state, { id, edge, mode } = {}) {
    const jobs = g.nodes.filter(n => n.rule.duration);
    const j = id != null ? g.byId.get(id) : edge != null ? jobs.find(n => { const e = notifyEdge(g, n.id); return e && e.id === edge; }) : jobs[0];
    if (!j || !j.rule.duration) return null;
    const d = j.rule.duration(j, { p }), meanS = (d.minS + d.maxS) / 2;
    const h = j.rule.holds ? j.rule.holds(j, { runLeft: meanS }, { p }) : { slots: 0, leftS: 0 };
    const hold = {}; if (h.slots > 0) for (const e of g.kids(j.id)) hold[e.dst] = { slots: h.slots, leftMs: h.leftS * 1000 };
    const heldNames = Object.keys(hold).map(k => g.byId.get(k).name);
    const out = { id: j.id, name: j.name, minS: d.minS, maxS: d.maxS, meanS, holds: { slots: h.slots, on: heldNames }, notify: null };
    const e = notifyEdge(g, j.id);
    if (!e) return out;
    const free = {}; for (const k of Object.keys(hold)) free[k] = { slots: 0, leftMs: 0 };
    // idle = after the run has ended (whatever the run state is now), so the notify delay never depends on when it is read
    const after = { ...state, s: { ...state.s } }; for (const k of Object.keys(hold)) after.s[k] = { ...state.s[k], held: 0, heldLeftMs: 0, backlog: 0 };   // queued work the run caused is gone
    const idle = timeCall(g, after, e.dst, 1, { hold: free }), busy = timeCall(g, state, e.dst, 1, { hold });
    const how = mode === 'poll' || mode === 'push' ? mode : e.notify, poll = how === 'poll', every = poll ? (e.pollEvery > 0 ? e.pollEvery : DEFAULT_POLL_S) : null;
    out.notify = {
      mode: how, edgeId: e.id, edge: `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`, interval: every,
      delayMs: poll ? every * 1000 + idle.ms : idle.ms,   // worst case: the run ends just after a poll, the next one lands a whole interval later
      expectedMs: poll ? every * 500 + idle.ms : idle.ms,
      queuedMs: Math.max(0, busy.ms - idle.ms),
      polls: poll ? Math.floor(meanS / every) : 0, pollMs: idle.ms, pollMsDuringRun: busy.ms,
      touches: idle.touched.map(k => g.byId.get(k).name),
      mustStayOpen: poll,
    };
    return out;
  }

  const m = { DEFAULT_ROWS, DEFAULT_POLL_S, action, sweep, job, notifyEdge, timeCall, perItemEdges };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
