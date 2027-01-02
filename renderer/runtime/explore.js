/* designc runtime: explore. The model says what can happen; this walks it, the way a model checker walks orderings, and reports the worst case it found
   for each check, with the conditions to replay it. Nothing is typed in: the clock, the jobs, the cold warehouse, the traffic and the item counts all
   come from the model (d.schedule, d.active, d.peak, d.items, d.autoSuspend-style params of the kind table, quality scenarios).
     const ex = Explore.start(rt, {screens})   an exploration that can be stepped (ex.step(budgetMs) until ex.done) so a view stays responsive;
     Explore.run(rt, {screens})                the same, to the end. Both give ex.result():
       {rows: [{key, status: 'bad'|'unknown'|'ok', title, why, text, value, unit, limit, limitText, target, assumed,
                conditions: {t, timeText, rows, jobs: [{id, name, leftS, slots, total}], cold: [name], coldIds, traffic} | null}],
        unknowns: [text], timeline: {day, sources, jobs, peaks, cold}, stats: {evaluations, times, rows, ms}}
     Explore.world(rt)                         what the model says about time: sources + their d.active / d.peak, jobs + d.schedule, the cold-able nodes
     Explore.conditionAt(world, t, {assumed})  {t, jobs: [{id, leftS}], traffic} at minute t of the day (jobs the model has no schedule for run only when `assumed`)
     Explore.apply(rt, cond, {cold})           put a running Runtime into that condition (clock-driven runs, replay)
   The condition space (one simulated day): times = a 15-minute grid + every schedule start and end + every window and peak edge + every first use after
   a quiet gap long enough to suspend a warehouse; per time, which jobs run (each with how long is left), which cold-able nodes are cold, the traffic
   multiplier; per item count, the ends of every d.items range, every scenario's items, and log steps between. For each condition every check the
   canvas overlay computes is evaluated on a scratch runtime (overlay.collect), so a check here is the one drawn there. A check only counts at a time one
   of the people who start it is active. What the model does not say is listed, never read as fine: a job with no d.schedule is assumed to run any
   time a person uses the system. Bounded to MAX_EVAL conditions; deterministic. Pure, no DOM, no I/O.
   Dual-load: <script src="runtime/explore.js"> after screens.js, require() from tests and scripts. */
const RuntimeExplore = (() => {
  const node = typeof module === 'object' && module.exports;
  const C = node ? require('../core.js') : Core, SCH = node ? require('../schedule.js') : Schedule, R = node ? require('./index.js') : Runtime;
  const A = node ? require('./actions.js') : RuntimeActions, E = node ? require('./engine.js') : RuntimeEngine, O = node ? require('./overlay.js') : RuntimeOverlay, S = node ? require('./scenarios.js') : RuntimeScenarios;
  const RS = node ? require('./screens.js') : RuntimeScreens;
  const CA = node ? require('./cache.js') : RuntimeCache;
  const get = C._shared.get, { p } = E;
  const DAY = 1440, GRID = 15, MAX_EVAL = 5000, SETTLE_TICKS = 100, DEFAULT_ROWS = 50;
  const RANK = { bad: 3, unknown: 2, ok: 1 };
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const f = E.fmt, tm = O.fmtTime, hh = SCH.hhmm;

  // [from, to) in minutes of the day -> segments inside [0, DAY)
  const segs = (from, to) => { const a = ((from % DAY) + DAY) % DAY; const len = Math.min(DAY, to - from); if (len >= DAY) return [[0, DAY]]; return a + len <= DAY ? [[a, a + len]] : [[a, DAY], [0, a + len - DAY]]; };
  const win = w => segs(w.from, w.to <= w.from ? w.to + DAY : w.to);   // a window that wraps midnight ends the next day
  const merge = list => { const s = list.map(x => [...x]).sort((x, y) => x[0] - y[0]); const out = []; for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push(x); } return out; };
  const inSegs = (list, t) => list.some(([a, b]) => t >= a && t < b);

  // ---------- what the model says about time ----------
  function world(rt) {
    const g = rt.graph, M = rt.model, unknowns = [];
    const props = id => { const e = M.elements.get(id); return e && e.props ? e : { props: {} }; };
    const reach = new Map();
    const reachOf = id => {
      if (reach.has(id)) return reach.get(id);
      const seen = new Set([id]), q = [id];
      while (q.length) { const cur = q.shift(); for (const e of g.edges) if (e.src === cur && !e.notify && !seen.has(e.dst)) { seen.add(e.dst); q.push(e.dst); } }
      reach.set(id, seen); return seen;
    };
    const bad = (id, key) => { const raw = props(id).props[key]; return raw != null && get(props(id), key) == null ? raw : null; };
    const sources = g.nodes.filter(n => n.rule.source).map(n => {
      const e = props(n.id), active = get(e, 'd.active'), peak = get(e, 'd.peak');
      const b1 = bad(n.id, 'd.active'), b2 = bad(n.id, 'd.peak');
      if (b1) unknowns.push(`${n.name}: d.active "${b1}" is not understood, so it is assumed to use the system at any time`);
      else if (!active) unknowns.push(`${n.name} has no d.active: assumed to use the system at any time`);
      if (b2) unknowns.push(`${n.name}: d.peak "${b2}" is not understood, so no peak is explored`);
      return { id: n.id, name: n.name, active: active || null, peak: peak || null, reach: reachOf(n.id) };
    });
    const usage = sources.some(s => !s.active) || !sources.length ? [[0, DAY]] : merge(sources.flatMap(s => win(s.active)));
    const usageText = sources.length && sources.every(s => s.active) ? `while ${sources.map(s => `${s.name} is active (${hh(s.active.from)}-${hh(s.active.to)})`).join(' and ')}` : 'at any time';
    // on demand: someone can start it while a person who reaches it is active
    const demandOcc = id => {
      const who = sources.filter(x => x.reach.has(id));
      return who.length && who.every(x => x.active) ? merge(who.flatMap(x => win(x.active))) : [[0, DAY]];
    };
    const jobs = g.nodes.filter(n => n.rule.duration).map(n => {
      const e = props(n.id), sched = get(e, 'd.schedule'), d = n.rule.duration(n, { p }), D = (d.minS + d.maxS) / 2, Dm = D / 60;
      const badRaw = bad(n.id, 'd.schedule');
      let starts = [], occ, mode = sched ? sched.kind : 'none';
      if (!sched) {
        occ = usage;
        unknowns.push(badRaw ? `${n.name}: d.schedule "${badRaw}" is not understood: assumed it can run ${usageText}` : `${n.name} has no d.schedule: assumed it can run ${usageText}`);
      } else if (sched.kind === 'daily') { starts = [sched.at]; occ = merge(segs(sched.at, sched.at + Dm)); }
      else if (sched.kind === 'every') { for (let s = 0; s < DAY; s += sched.every) starts.push(s); occ = merge(starts.flatMap(s => segs(s, s + Dm))); }
      else if (sched.kind === 'window') occ = merge(win(sched));
      else occ = demandOcc(n.id);
      // when a run ends (null: any time, so it can end while anyone is around)
      const ends = sched && sched.kind === 'window' ? [sched.to % DAY] : starts.length ? starts.map(s => (s + Dm) % DAY) : null;
      return { id: n.id, name: n.name, mode, sched: sched || null, assumed: !sched, D, Dm, starts, ends, occ, calls: g.kids(n.id).map(k => k.dst) };
    });
    // per-item edges and the item counts they can carry
    const edges = g.edges.filter(e => e.calls === 'per-item').map(e => {
      const rel = M.rels.find(x => x.id === e.id) || { props: {} }, raw = rel.props['d.items'], r = get(rel, 'd.items');
      if (r == null) unknowns.push(raw != null ? `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}: d.items "${raw}" is not understood` : `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name} makes one call per item and has no d.items: the item count is assumed from the scenarios`);
      return { id: e.id, src: e.src, dst: e.dst, range: r || null };
    });
    // nodes that can go cold: when they are first used after a gap long enough to suspend them
    const users = id => [
      ...sources.filter(s => s.reach.has(id)).map(s => (s.active ? win(s.active) : [[0, DAY]])),
      ...jobs.filter(j => j.calls.some(k => k === id || reachOf(k).has(id))).map(j => j.occ)].flat();
    const cold = [];
    const subjects = [...g.nodes.filter(n => n.rule.coldStart && n.params.autoSuspend && p(n, 'autoSuspend') > 0).map(n => ({ id: n.id, by: n.id, name: n.name, gapMin: p(n, 'autoSuspend') / 60 })), ...CA.coldSubjects(g)];
    for (const { id, by, name, gapMin } of subjects) {
      const busy = merge(users(by)); if (!busy.length) continue;
      const first = [];
      busy.forEach(([a], i) => {
        const prevEnd = busy.length === 1 ? (busy[0][1] >= DAY && busy[0][0] <= 0 ? null : busy[0][1] - DAY) : (i ? busy[i - 1][1] : busy[busy.length - 1][1] - DAY);
        if (prevEnd == null) return;
        if (busy.length > 1 && i === 0 && busy[busy.length - 1][1] >= DAY && a <= 0) return;   // the busy run wraps midnight: not a first use
        if (a - prevEnd >= gapMin) first.push(a);
      });
      if (first.length) cold.push({ id, name, at: first });
    }
    unknowns.push(...CA.unknowns(g));
    return { sources, jobs, edges, cold, usage, usageText, unknowns, g, reachOf };
  }

  // the jobs running at minute t, each with how long is left; `assumed` lets the jobs the model gives no schedule run
  function conditionAt(w, t, { assumed = false } = {}) {
    const jobs = [];
    for (const j of w.jobs) {
      if (j.assumed && !assumed) continue;
      let left = 0;
      if (j.starts.length) for (const s of [...j.starts, ...j.starts.map(x => x - DAY)]) { if (s <= t) left = Math.max(left, j.D - (t - s) * 60); }
      else if (inSegs(j.occ, t)) left = j.D;
      if (left > 0) jobs.push({ id: j.id, leftS: left });
    }
    let mult = 1;
    for (const s of w.sources) if (s.peak && SCH.inWindow(s.peak, t) && s.peak.mult > mult) mult = s.peak.mult;
    return { t, jobs, traffic: mult };
  }
  const coldAt = (w, t) => w.cold.filter(c => c.at.includes(t)).map(c => c.id);

  // Put a running Runtime in a condition: the traffic, each job running with its time left (or not running), and the cold nodes cold.
  function apply(rt, cond, { cold = [] } = {}) {
    const g = rt.graph, st = rt.state, run = new Map((cond.jobs || []).map(j => [j.id, j.leftS]));
    st.mult = cond.traffic || 1;
    for (const n of g.nodes) if (n.rule.duration) { const s = st.s[n.id]; s.runLeft = run.get(n.id) || 0; }
    for (const id of cold) CA.cold(g, st, id);
    E.applyHolds(g, st);
    return rt;
  }

  // ---------- the item counts ----------
  function rowsList(w, scenarios) {
    const out = new Set(), scItems = scenarios.map(s => s.measure && s.measure.items).filter(n => typeof n === 'number' && n >= 1);
    const logs = (a, b) => { for (let x = 1; x <= b; x *= 10) if (x > a && x < b) out.add(x); };
    for (const e of w.edges) if (e.range) { out.add(e.range.min); out.add(e.range.max); logs(e.range.min, e.range.max); }
    for (const n of scItems) out.add(n);
    if (!w.edges.length || w.edges.some(e => !e.range)) out.add(Math.max(DEFAULT_ROWS, ...scItems));
    let list = [...out].sort((a, b) => a - b);
    while (list.length > 10) { const next = list.filter((x, i) => i === 0 || i === list.length - 1 || i % 2 === 0 || scItems.includes(x)); if (next.length === list.length) break; list = next; }
    return list;
  }

  // ---------- the exploration ----------
  function start(rt, { screens = {}, maxEval = MAX_EVAL } = {}) {
    const t0 = now();
    const sc = R.load({ model: rt.model, scenarios: rt.scenarios, overrides: rt.overrides });
    const g = sc.graph, w = world(sc), scenarios = rt.scenarios || [], rowsL = rowsList(w, scenarios);
    // times
    const must = new Set(), fine = new Set(), grid = [];
    for (let t = 0; t < DAY; t += GRID) grid.push(t);
    const edge = x => must.add(((Math.round(x) % DAY) + DAY) % DAY);
    for (const s of w.sources) { if (s.active) { edge(s.active.from); edge(s.active.to); } if (s.peak) { edge(s.peak.from); edge(s.peak.to); } }
    for (const j of w.jobs) { for (const [a, b] of j.occ) if (a > 0 || b < DAY) { edge(a); edge(b); } if (j.starts.length <= 48) for (const s of j.starts) { fine.add(s); fine.add(Math.round(s + j.Dm) % DAY); } else fine.add(0); }
    for (const c of w.cold) for (const a of c.at) edge(a);
    let times = [...new Set([...grid, ...must, ...fine])].sort((a, b) => a - b);
    while (times.length * rowsL.length > maxEval && times.length > must.size + 4) { const keep = t => must.has(t) || fine.has(t) || t % (GRID * 2) === 0; const next = times.filter(keep); const cut = next.length < times.length ? next : times.filter((t, i) => must.has(t) || i % 2 === 0); if (cut.length === times.length) break; times = cut; }
    const conds = [];
    for (const t of times) for (const r of rowsL) conds.push({ t, r });
    // the scenario-covered per-item edges: a count at or under the scenario's own is judged by it; a bigger one nothing speaks for
    const covered = new Map();
    for (const s of scenarios) {
      const m = s.measure || {}; if (typeof m.items !== 'number') continue;
      const el = g.nodes.find(n => n.name === s.artifact || n.id === s.artifact); if (!el) continue;
      const sw = sc.sweep({ from: el.id, items: [m.items] });
      for (const e of (sw ? sw.edges : [])) covered.set(e.id, Math.max(covered.get(e.id) || 0, m.items));
    }
    const settled = new Map();
    const settle = (mult, ids) => {
      const key = `${mult}|${ids.join(',')}`; if (settled.has(key)) return settled.get(key);
      const st = E.newState(g); st.mult = mult;
      for (const id of ids) { const n = g.byId.get(id); n.rule.start(n, st.s[id], { p }); }
      E.applyHolds(g, st); for (let i = 0; i < SETTLE_TICKS; i++) E.step(g, st);
      settled.set(key, st); return st;
    };
    const variant = (cond, coldIds) => {
      const base = settle(cond.traffic, cond.jobs.map(j => j.id).sort()), v = { t: base.t, mult: base.mult, s: {}, e: CA.cloneE(base.e) };
      for (const id of Object.keys(base.s)) v.s[id] = { ...base.s[id] };
      const run = new Map(cond.jobs.map(j => [j.id, j.leftS]));
      for (const n of g.nodes) if (n.rule.duration) v.s[n.id].runLeft = run.get(n.id) || 0;
      E.applyHolds(g, v);
      CA.coldAll(g, v);   // scenarios are judged on the not-cached figure whatever the hour
      for (const id of coldIds) CA.cold(g, v, id);
      return v;
    };
    const applicable = (c, t) => {
      if (!c.target) return true;
      const id = c.target.type === 'node' ? c.target.id : (g.edges.find(e => e.id === c.target.id) || {}).src;
      // who is affected: whoever reaches the target; for a job, whoever uses what the job calls (they are the ones it holds up or tells)
      // a notify check (the poller or edge is the target) is about the job that edge reports on
      const ed = c.target.type === 'edge' ? g.edges.find(e => e.id === c.target.id) : null;
      const job = w.jobs.find(j => j.id === id) || (ed && ed.notify ? w.jobs.find(j => { const ne = A.notifyEdge(g, j.id); return ne && ne.id === ed.id; }) : undefined), actors = w.sources.filter(s => s.id === id || s.reach.has(id) || (job && job.calls.some(k => s.reach.has(k))));
      // a check on a job is about when it ends (that is when someone is told or let go): it applies only if someone is around then
      const here = s => !s.active || (SCH.inWindow(s.active, t) && (!job || !job.ends || job.ends.some(x => SCH.inWindow(s.active, x))));
      if (job && job.ends && actors.length && !actors.some(s => !s.active || job.ends.some(x => SCH.inWindow(s.active, x)))) { skipped.set(c.key, { c, job, actors }); return false; }
      return !actors.length || actors.some(here);
    };
    const skipped = new Map();
    const worst = new Map(), order = [];
    const better = (a, b) => (!a || RANK[b.c.status] > RANK[a.c.status] || (RANK[b.c.status] === RANK[a.c.status] && Number.isFinite(b.c.value) && (!Number.isFinite(a.c.value) || (b.c.unit === '%' ? b.c.value < a.c.value : b.c.value > a.c.value))));
    const note = (c, cond, rows, jobs, coldIds) => {
      const cur = worst.get(c.key); if (!cur) order.push(c.key);
      const cand = { c, cond: { t: cond.t, rows, jobs, coldIds, traffic: cond.traffic } };
      if (better(cur, cand)) worst.set(c.key, cand);
    };
    let i = 0, evaluations = 0; const seen = new Set();
    const stepOne = () => {
      const { t, r } = conds[i++], cond = conditionAt(w, t, { assumed: true }), coldIds = coldAt(w, t);
      // the same situation at another time of day is the same answer (the earliest time is kept): skip it
      const sig = `${r}|${cond.traffic}|${coldIds}|${cond.jobs.map(j => `${j.id}:${Math.round(j.leftS)}`)}|${w.sources.map(s => (!s.active || SCH.inWindow(s.active, t) ? 1 : 0))}`;
      if (seen.has(sig)) return; seen.add(sig);
      const v = variant(cond, coldIds);
      sc.state = v; evaluations++;
      const extra = [];
      for (const [name, spec] of Object.entries(screens)) {
        const tl = RS.timeline(sc, spec, { rows: r });
        if (tl && tl.edge) for (const m of RS.missing(tl, spec)) extra.push({ key: `screen:${name}:${m.kind}`, status: 'bad', target: { type: 'edge', id: tl.edge.id }, title: `Screen ${name}`, why: m.why, value: null, screen: name });
      }
      const res = O.collect(sc, { rows: r, extra });
      const jobs = cond.jobs.map(j => { const n = g.byId.get(j.id), h = n.rule.holds ? n.rule.holds(n, { runLeft: j.leftS }, { p }) : { slots: 0 }, callee = g.kids(n.id).map(e => g.byId.get(e.dst)).find(k => k.rule.slots); return { id: n.id, name: n.name, leftS: j.leftS, slots: h.slots, total: callee ? callee.rule.slots(callee, { p, held: 0 }) : null, on: callee ? callee.name : null }; });
      for (const c of res.checks) {
        if (/^(fd|fix|pi):/.test(c.key) || /^sc:[^:]+:/.test(c.key) || !applicable(c, t)) continue;
        const own = /^sc:/.test(c.key) ? (scenarios.find(s => `sc:${s.id}` === c.key) || {}).measure : null;
        note(c, cond, own && typeof own.items === 'number' ? own.items : /^screen:/.test(c.key) ? r : null, jobs, coldIds);
      }
      for (const e of w.edges) {
        if (e.range && (r < e.range.min || r > e.range.max)) continue;
        if (r <= (covered.get(e.id) || 0)) continue;
        const a = sc.action({ from: e.src, items: r }), nm = `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`;
        const c = { key: `rows:${e.id}`, status: 'unknown', target: { type: 'edge', id: e.id }, title: 'Per-item calls', why: `No quality scenario says how long ${f(r)} rows may take through ${nm}`, value: a ? a.ms : null, unit: 'ms' };
        if (applicable(c, t)) note(c, cond, r, jobs, coldIds);
      }
    };
    const m = {
      done: !conds.length, total: conds.length,
      step(budgetMs = Infinity) { const end = now() + budgetMs; while (i < conds.length && now() < end) stepOne(); m.done = i >= conds.length; return m; },
      result() { return finish(m, sc, w, g, scenarios, worst, order, skipped, { evaluations, conditions: conds.length, times: times.length, rows: rowsL, ms: Math.round(now() - t0) }); },
      world: w, rowsList: rowsL,
    };
    return m;
  }

  function finish(ex, sc, w, g, scenarios, worst, order, skipped, stats) {
    const rows = order.map(key => {
      const { c, cond } = worst.get(key), s = scenarios.find(x => `sc:${x.id}` === key), m = s && s.measure;
      const ms = c.unit === 'ms';
      const limit = m && typeof m.value === 'number' ? (ms ? S.toMs(m.value, m.unit) : m.value) : null;
      const val = x => (ms ? tm(x) : `${f(x, 2)} %`);
      const limitText = limit == null ? null : `${m.op === '>=' || m.op === '>' ? 'need ≥' : 'limit'} ${val(limit)}`;
      const t = `${hh(cond.t)}`;
      const jobsT = cond.jobs.map(j => (j.slots > 0 ? `${j.name} holds ${f(j.slots)}${j.total ? `/${f(j.total)}` : ''} slots` : `${j.name} runs`)), coldT = cond.coldIds.map(id => `${CA.coldName(g, id)} is cold`), trT = cond.traffic > 1 ? [`traffic ×${f(cond.traffic, 1)}`] : [];
      const clause = [...jobsT, ...coldT, ...trT];
      const head = `${t} · ${cond.rows != null ? `${f(cond.rows)} rows` : c.title}${clause.length ? ` while ${clause.join(', ')}` : ''}`;
      const text = Number.isFinite(c.value) ? `${head} → ${val(c.value)}${limitText ? ` (${limitText})` : c.status === 'unknown' ? ' (no limit in the model)' : ''}` : c.why;
      return { key, status: c.status, title: c.title, why: c.why, text, value: Number.isFinite(c.value) ? c.value : null, unit: c.unit || null, limit, limitText, target: c.target || null, screen: c.screen || null, assumed: cond.jobs.some(j => (w.jobs.find(x => x.id === j.id) || {}).assumed),
        conditions: { t: cond.t, timeText: t, rows: cond.rows, jobs: cond.jobs, cold: cond.coldIds.map(id => CA.coldName(g, id)), coldIds: cond.coldIds, traffic: cond.traffic } };
    });
    // a check that rests on an assumption the model does not make is also a question: say so in the row
    for (const r of rows) if (r.assumed) r.text += ' · assumed: no d.schedule';
    rows.sort((a, b) => RANK[b.status] - RANK[a.status] || (b.value || 0) - (a.value || 0));
    // a check that never applies in the simulated day is said, not dropped: nobody is around when the job ends
    for (const [key, { c, job, actors }] of skipped) if (!worst.has(key)) rows.push({ key, status: 'ok', title: c.title, why: c.why,
      text: `${c.title}: does not apply · ${job.name} ends at ${job.ends.map(hh).join(', ')}, when ${actors.map(a => `${a.name} is away (active ${hh(a.active.from)}-${hh(a.active.to)})`).join(' and ')}`,
      value: null, unit: null, limit: null, limitText: null, target: c.target || null, screen: null, assumed: false, notApplicable: true, conditions: null });
    const unknowns = w.unknowns.map(text => ({ key: `unk:${text}`, status: 'unknown', title: 'The model does not say', why: text, text, value: null, unit: null, limit: null, limitText: null, target: null, screen: null, assumed: false, conditions: null }));
    const all = [...rows.filter(r => r.status === 'bad'), ...unknowns, ...rows.filter(r => r.status !== 'bad')];
    const timeline = {
      day: DAY,
      sources: w.sources.map(s => ({ name: s.name, segs: s.active ? win(s.active) : [[0, DAY]], assumed: !s.active })),
      jobs: w.jobs.map(j => ({ name: j.name, segs: j.occ, assumed: j.assumed, mode: j.mode })),
      peaks: w.sources.filter(s => s.peak).flatMap(s => win(s.peak).map(([a, b]) => ({ from: a, to: b, mult: s.peak.mult, name: s.name }))),
      cold: w.cold.flatMap(c => c.at.map(at => ({ t: at, name: c.name }))),
    };
    return { rows: all, unknowns: unknowns.map(u => u.text), timeline, stats: { ...stats, rows: stats.rows }, world: w };
  }
  const run = (rt, opts) => { const ex = start(rt, opts); ex.step(Infinity); return ex.result(); };

  const m = { hhmm: hh, start, run, world, conditionAt, coldAt, apply, rowsList, DAY, GRID, MAX_EVAL };
  if (node) module.exports = m;
  return m;
})();
