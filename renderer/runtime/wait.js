/* designc runtime: wait. Who starts a long run, and whether that person is held at the screen while it is polled for. Worked out from the runtime
   as it stands (no ticks), on top of actions.js; it names no kind and no element: a relationship INTO an element whose rule has a duration starts
   that run (the engine marks it `starts`), a node whose rule is a `source` is a person or client, d.schedule says "on demand", d.notify says poll or push.
     wait(rt, {id} | {edge})   null with no job, else {job: rt.job(...), startEdge: {id, name} | null, starter: {id, name} | null, onDemand, present, heldS,
                               alt: {mode, interval, delayMs, polls, pollMs, mustStayOpen, heldS} | null}
                               starter: the first source whose call path (through non-notify edges) reaches the start edge's source.
                               onDemand: d.schedule parses to "on demand". With no d.schedule it is not on demand (Explore assumes any time; that stays its call).
                               present: onDemand, told by poll, and the starter's own path reaches the poller: the person must stay at the screen.
                               heldS: how long they are held, present ? mean run + the worst wait to be told : 0.
                               alt: the same run told the other way (d.notify flipped poll <-> push). A push is 0 s held; a poll holds as present would (on demand, on the starter's path).
     checks(rt, fmtTime)       check rows for overlay.collect: for every run with present true a 'bad' "<starter> held at <poller>" on the poll relationship.
     compare(rt, {id}|{edge})  null unless wait() has a starter and a notify, else {mode, altMode, rows: [{key, label, kind, now, alt}]} as plain data for the
                               "as modelled | as <other way>" table. kind: 'ms' (told after it ends), 'count' (polls), 'load' ({touches, ms} each poll), 'min' (held, in
                               seconds), 'bool' (must keep the window open).
     snapshot(rt)              {notifyEdgeId: {heldS, starter}} for every run whose person is held now (what ▶ keeps as the start).
     fixes(rt, start, fmtTime) 'ok' check rows "Fixed" for every relationship held at the start (snapshot) and not held now, with `label` for the edge.
   Nominal, like actions.js: no failures, retries or timeouts. Pure, no DOM, no I/O.
   Dual-load: <script src="runtime/wait.js"> after actions.js, require() from tests and scripts. */
const RuntimeWait = (() => {
  const node = typeof module === 'object' && module.exports;
  const C = node ? require('../core.js') : Core, E = node ? require('./engine.js') : RuntimeEngine;
  const get = C._shared.get, f = E.fmt;
  const plainTime = ms => (!Number.isFinite(ms) ? '-' : ms >= 1000 ? `${f(ms / 1000, ms < 10000 ? 1 : 0)} s` : `${f(ms)} ms`);

  // every node reachable from `id` along calls (not how someone is told, not the start of a run)
  const reach = (g, id) => { const seen = new Set([id]), q = [id]; while (q.length) for (const e of g.kids(q.shift())) if (!seen.has(e.dst)) { seen.add(e.dst); q.push(e.dst); } return seen; };

  function wait(rt, o = {}) {
    const g = rt.graph, job = rt.job(o); if (!job) return null;
    const se = g.edges.find(e => e.starts && e.dst === job.id) || null;
    const name = e => `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`;
    const starter = se ? g.sources.find(s => !s.down && reach(g, s.id).has(se.src)) || null : null;
    const el = rt.model.elements.get(job.id), sched = el ? get(el, 'd.schedule') : null, onDemand = !!sched && sched.kind === 'demand';
    const ne = job.notify ? g.edges.find(e => e.id === job.notify.edgeId) : null;
    const onPath = !!(starter && ne && reach(g, starter.id).has(ne.src));
    const present = onDemand && !!job.notify && job.notify.mode === 'poll' && onPath;
    const heldOf = nt => (nt.mode === 'poll' && onDemand && onPath ? job.meanS + nt.delayMs / 1000 : 0);
    let alt = null;
    if (job.notify) {
      const a = rt.job({ id: job.id, mode: job.notify.mode === 'poll' ? 'push' : 'poll' }).notify;
      alt = { mode: a.mode, interval: a.interval, delayMs: a.delayMs, polls: a.polls, pollMs: a.pollMs, mustStayOpen: a.mustStayOpen, heldS: heldOf(a) };
    }
    return { job, startEdge: se ? { id: se.id, name: name(se) } : null, starter: starter ? { id: starter.id, name: starter.name } : null, onDemand, present, heldS: present ? heldOf(job.notify) : 0, alt };
  }

  function checks(rt, t = plainTime) {
    const out = [];
    for (const n of rt.graph.nodes.filter(x => x.rule.duration)) {
      const w = wait(rt, { id: n.id }); if (!w || !w.present) continue;
      const nt = w.job.notify, poller = rt.graph.byId.get(rt.graph.edges.find(e => e.id === nt.edgeId).src).name;
      out.push({ key: `held:${nt.edgeId}`, status: 'bad', target: { type: 'edge', id: nt.edgeId }, title: `${w.starter.name} held at ${poller}`,
        why: `${w.starter.name} starts ${w.job.name} on demand and must keep ${poller} open ${f(w.job.minS / 60, 1)} to ${f(w.job.maxS / 60, 1)} min while it polls every ${f(nt.interval)} s (${f(nt.polls)} polls). As push: held ${f(w.alt.heldS / 60, 1)} min, told ${t(w.alt.delayMs)} after it ends.`,
        value: w.heldS * 1000, unit: 'ms' });
    }
    return out;
  }

  const touchesOf = n => (n && n.touches) || [];
  function compare(rt, o = {}) {
    const w = wait(rt, o); if (!w || !w.starter || !w.job.notify || !w.alt) return null;
    const a = rt.job({ id: w.job.id, mode: w.alt.mode }).notify, n = w.job.notify;
    return { mode: n.mode, altMode: a.mode, rows: [
      { key: 'told', label: 'Told after it ends', kind: 'ms', now: n.delayMs, alt: a.delayMs },
      { key: 'polls', label: 'Polls during the run', kind: 'count', now: n.polls, alt: a.polls },
      { key: 'poll', label: 'Each poll loads', kind: 'load', now: { touches: touchesOf(n), ms: n.pollMs }, alt: { touches: touchesOf(a), ms: a.pollMs } },
      { key: 'held', label: `${w.starter.name} held at the screen`, kind: 'min', now: w.heldS, alt: w.alt.heldS },
      { key: 'open', label: 'Must keep the window open', kind: 'bool', now: n.mustStayOpen, alt: a.mustStayOpen }] };
  }

  function snapshot(rt) {
    const out = {};
    for (const n of rt.graph.nodes.filter(x => x.rule.duration)) { const w = wait(rt, { id: n.id }); if (w && w.present) out[w.job.notify.edgeId] = { heldS: w.heldS, starter: w.starter.name }; }
    return out;
  }

  function fixes(rt, start, t = plainTime) {
    const now = snapshot(rt), out = [];
    for (const [id, was] of Object.entries(start || {})) {
      if (!(was.heldS > 0) || (now[id] && now[id].heldS > 0) || !rt.graph.edges.some(e => e.id === id)) continue;
      const label = `${was.starter} held 0 min (was ${f(was.heldS / 60, 1)} min)`;
      out.push({ key: `fix:held:${id}`, status: 'ok', target: { type: 'edge', id }, title: 'Fixed', why: label, label, value: 0, unit: 'ms' });
    }
    return out;
  }

  const m = { wait, checks, compare, snapshot, fixes };
  if (node) module.exports = m;
  return m;
})();
