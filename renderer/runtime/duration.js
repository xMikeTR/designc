/* designc runtime: duration. How long a calculation takes, from d.duration (a range of seconds, "20..90"). Pure, no DOM, no I/O.
     edge(range)               the d.duration of an arrow as {minS, maxS, midMs, maxMs, minMs}, or null
     ms(edge, mode)            the milliseconds one arrow adds for 'min' | 'mid' | 'max' (null without d.duration)
     applyJob(params, range)   d.duration on a job: its shortest and longest run, as the kind's parameters (minutes); true when it did
     span(minS, maxS)          "20 to 90 s" or "5.0 to 10.0 min"
     label(edge)               the arrow's label part: ["takes 20 to 90 s"], or [] without d.duration
     latText(ms, ceiling)      a latency for the read-out: "over 5 s" at the engine's ceiling, never "5,000 ms"
     findings(g, state, walk)  advisory rows: a person waits on a synchronous call that can take over PATIENCE_MS (the longest duration is used)
   A d.duration on an arrow replaces the callee's own time for that arrow only (engine.js walk, actions.js timeCall); on a job it is the run's length.
   Measured times win: calibration reaches the engine as overrides, which are applied after this. Dual-load: <script src="runtime/duration.js"> before
   engine.js, require() from tests and scripts. */
const RuntimeDuration = (() => {
  const PATIENCE_MS = 10000;   // how long a person waits before giving up: the limit Play already uses (screens.js)
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }) : '-');

  const edge = r => (r && Number.isFinite(r.min) && Number.isFinite(r.max) ? { minS: r.min, maxS: r.max, minMs: r.min * 1000, midMs: (r.min + r.max) / 2 * 1000, maxMs: r.max * 1000 } : null);
  const ms = (e, mode = 'mid') => (e ? (mode === 'min' ? e.minMs : mode === 'max' ? e.maxMs : e.midMs) : null);

  function applyJob(params, r) {
    if (!r || !params.durationMin || !params.durationMax) return false;
    for (const [k, v] of [['durationMin', r.min / 60], ['durationMax', r.max / 60]]) { params[k].value = v; params[k].from = 'model'; }
    return true;
  }

  const span = (minS, maxS) => (maxS >= 120 ? `${fmt(minS / 60, 1)} to ${fmt(maxS / 60, 1)} min` : `${fmt(minS)} to ${fmt(maxS)} s`);
  const latText = (v, ceiling) => (!Number.isFinite(v) ? '-' : v >= ceiling - 0.5 && v <= ceiling + 0.5 ? `over ${fmt(ceiling / 1000)} s` : v > ceiling ? `${fmt(v / 1000, v < 100000 ? 1 : 0)} s` : `${fmt(v)} ms`);

  function findings(g, state, walk) {
    if (!g.edges.some(e => e.duration)) return [];
    const w = walk(g, state, 'max'), out = [];
    for (const e of g.live) {
      if (e.handoff || !g.byId.get(e.src).rule.source) continue;
      const r = w.visit(e.dst, ms(e.duration, 'max'));
      if (r.long && r.L > PATIENCE_MS) out.push(['warn', `${g.byId.get(e.src).name} waits on ${g.byId.get(e.dst).name}, a synchronous call that can take ${fmt(r.L / 1000, r.L < 100000 ? 1 : 0)} s, over the ${fmt(PATIENCE_MS / 1000)} s a person waits. Consider a job that tells them with d.notify push.`]);
    }
    return out;
  }

  const or = (dur, own) => (dur != null ? dur : own);   // an arrow's d.duration, else the callee's own time
  const label = e => (e.duration ? [`takes ${span(e.duration.minS, e.duration.maxS)}`] : []);
  const range = (g, timeAt) => (g.edges.some(e => e.duration) ? { minMs: timeAt('min'), maxMs: timeAt('max') } : null);   // the shortest and longest case, when any arrow has a d.duration
  const m = { PATIENCE_MS, edge, ms, applyJob, span, label, latText, findings, or, range };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
