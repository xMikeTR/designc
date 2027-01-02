/* designc runtime: runs. Several runs of one job at once. A job's state keeps the first run as `runLeft` (seconds, what Play, Explore and the canvas read)
   and any others as `more`: [{left, total, wait}]. Each running run holds the job's slots of what it calls; a run that finds no room waits, and starts
   when one ends. `room` is how many runs the callee's slots allow at once (at least 1; Infinity when the callee has no slots). Pure, no DOM, no I/O.
     add(s, durS, room)   a start: the first run when idle, else another (waiting when room is taken)
     tick(s, dt, room)    time passes: runs count down, a finished first run is replaced by the next one, waiting runs start when there is room
     running(s), waiting(s), left(s)   how many run, how many wait, the most seconds any running run has left
     roomOf(n, kids, p)   how many runs the callee's slots hold at once
     text(s, fmt)         "3 running, 2 waiting" or '' when at most one run exists
   Dual-load: <script src="runtime/runs.js"> before kinds.js, require() from tests and scripts. */
const RuntimeRuns = (() => {
  const more = s => s.more || (s.more = []);
  const running = s => (s.runLeft > 0 ? 1 : 0) + (s.more || []).filter(r => !r.wait).length;
  const waiting = s => (s.more || []).filter(r => r.wait).length;
  const left = s => Math.max(s.runLeft || 0, ...(s.more || []).filter(r => !r.wait).map(r => r.left));

  function add(s, durS, room = Infinity) {
    if (!(s.runLeft > 0) && !(s.more || []).length) { s.runLeft = durS; s.runTotal = durS; return; }
    more(s).push({ left: durS, total: durS, wait: running(s) >= room });
  }

  function tick(s, dt, room = Infinity) {
    if (s.runLeft > 0) s.runLeft = Math.max(0, s.runLeft - dt);
    const list = more(s);
    for (const r of list) if (!r.wait) r.left = Math.max(0, r.left - dt);
    s.more = list.filter(r => r.wait || r.left > 0);
    if (!(s.runLeft > 0) && s.more.length) {   // the first run is over: the next one takes its place
      const i = Math.max(0, s.more.findIndex(r => !r.wait)), [r] = s.more.splice(i, 1);
      s.runLeft = r.left; s.runTotal = r.total;
    }
    for (const r of s.more) if (r.wait && running(s) < room) r.wait = false;
  }

  function roomOf(n, kids, p) {
    const want = Math.max(1, p(n, 'slots')), caps = kids.filter(k => k.rule.slots).map(k => k.rule.slots(k, { p, held: 0 }));
    return caps.length ? Math.max(1, Math.floor(Math.min(...caps) / want)) : Infinity;
  }

  const text = s => (running(s) + waiting(s) > 1 || waiting(s) ? `${running(s)} running, ${waiting(s)} waiting` : '');

  const m = { add, tick, running, waiting, left, roomOf, text };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
