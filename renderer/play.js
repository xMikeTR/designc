/* designc desktop: Play mode, the runtime simulation of the loaded design. Pure, no I/O, no dependencies beyond Core.
   Dual-load like renderer/setup.js: <script src="play.js"> in the renderer (after core.js), require('./renderer/play.js') from tests.
   A fluid model, one tick = 0.1 s. Nothing here is calibrated: the numbers are uncalibrated kind defaults unless the
   design says otherwise (d.latency.max, d.instances, d.availability, d.timeout, d.retry.max, d.fanout). The model is never
   changed: `overrides` ({nodeId: {param: value}}) are the sandbox, applied on top when the sim graph is built. */
const Play = (() => {
  const C = typeof module === 'object' && module.exports ? require('./core.js') : Core;
  const get = C._shared.get;

  // Parameter specs per behaviour kind: min, max, step, unit, default, label.
  const P = (min, max, step, unit, def, label) => ({ min, max, step, unit, def, label });
  const CAP = (def) => P(10, 20000, 10, 'req/s', def, 'Capacity (per instance)');
  const LAT = (def, max = 1000) => P(1, max, 1, 'ms', def, 'Own latency');
  const ERR = (def) => P(0, 50, 0.1, '%', def, 'Errors');
  const SPECS = {
    client: { label: 'Client', params: { rps: P(0, 1500, 1, 'req/s', 20, 'Traffic') } },
    frontdoor: { label: 'Front Door', params: { capacity: CAP(10000), latency: LAT(8, 100), errors: ERR(0.1) } },
    apim: { label: 'APIM', params: { capacity: CAP(1000), latency: LAT(15, 200), errors: ERR(0.1), rateLimit: P(0, 5000, 5, 'req/s', 50, 'Rate limit per key') } },
    service: { label: 'Service', params: { capacity: CAP(300), latency: LAT(40, 500), errors: ERR(0.5) } },
    queue: { label: 'Queue', params: { buffer: P(100, 50000, 100, 'msgs', 10000, 'Buffer') } },
    worker: { label: 'Worker', params: { capacity: CAP(200), latency: LAT(80, 1000), errors: ERR(0.5) } },
    db: { label: 'Database', params: { capacity: CAP(600), latency: LAT(15, 300), errors: ERR(0.1) } },
    snowflake: { label: 'Snowflake', params: {
      size: P(0, 3, 1, '', 0, 'Warehouse size'), clusters: P(1, 10, 1, 'max', 1, 'Max clusters'), concurrency: P(1, 32, 1, 'queries', 8, 'Concurrency per cluster'),
      queryTime: P(0.1, 30, 0.1, 's', 1.5, 'Query time on XS'), autoSuspend: P(0, 600, 10, 's', 60, 'Auto-suspend after idle'), resume: P(0, 10, 0.5, 's', 2, 'Resume time') } },
  };
  const SIZES = ['XS', 'S', 'M', 'L'], CREDITS = [1, 2, 4, 8];

  const DT = 0.1, MAXMS = 5000;
  const ema = (a, b, k = 0.15) => a + (b - a) * k;
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }) : '-');

  // ---------- inference ----------
  // The first of technology, tags, name that matches a kind's pattern is quoted in `why`.
  const fieldsOf = e => [['technology', e.technology || ''], ['tags', [...e.tags].join(' ')], ['name', e.name]];
  function infer(e, workerHint) {
    const pick = (kind, label, re) => { const f = fieldsOf(e).find(([, v]) => re.test(v)); return f ? [kind, `${label}, from ${f[0]} '${f[1]}'`] : null; };
    if (e.kind === 'person') return ['client', 'client, a person in the model'];
    const dk = get(e, 'd.kind'); if (dk && SPECS[dk] && dk !== 'client') return [dk, `${SPECS[dk].label}, from d.kind`];   // explicit beats inference
    return pick('apim', 'APIM', /api management|apim/i) || pick('frontdoor', 'Front Door', /front ?door/i) || pick('snowflake', 'Snowflake', /snowflake/i)
      || pick('queue', 'queue', /queue|service bus|topic|kafka|event ?hub/i)
      || (get(e, 'd.store') === 'yes' ? ['db', 'database, from d.store: yes'] : null)
      || (e.props['d.store'] == null ? pick('db', 'database', /sql|database|postgres|cosmos|mongo/i) : null)
      || (workerHint ? pick('worker', 'worker (fed by a queue or async calls)', /worker|function|job/i) : null)
      || ['service', 'service, default'];
  }

  // ---------- the sim graph ----------
  function fromModel(model, overrides = {}) {
    const m = C.atLevel(model, 'container');
    const all = [...m.elements.values()], parents = new Set(all.map(e => e.parent).filter(Boolean));
    const els = all.filter(e => !parents.has(e.id)), ids = new Set(els.map(e => e.id));
    const rels = m.rels.filter(r => ids.has(r.src) && ids.has(r.dst) && r.src !== r.dst);
    const asyncIn = new Set(rels.filter(r => get(r, 'd.interaction') === 'async').map(r => r.dst));
    const first = new Map(els.map(e => [e.id, infer(e, false)]));
    const queueIn = new Set(rels.filter(r => first.get(r.src)[0] === 'queue').map(r => r.dst));
    const nodes = els.map(e => {
      const [kind, why] = infer(e, asyncIn.has(e.id) || queueIn.has(e.id));
      const lat = get(e, 'd.latency.max'), inst = get(e, 'd.instances'), av = get(e, 'd.availability'), ov = overrides[e.id] || {};
      const params = {};
      for (const [k, s] of Object.entries(SPECS[kind].params)) params[k] = { ...s, value: s.def, from: 'default' };
      const setModel = (k, v) => { if (params[k] && v != null) { params[k].value = v; params[k].from = 'model'; } };
      setModel(kind === 'snowflake' ? 'queryTime' : 'latency', kind === 'snowflake' ? (lat == null ? null : lat / 1000) : lat);
      setModel(kind === 'snowflake' ? 'clusters' : 'capacity', inst == null ? null : kind === 'snowflake' ? inst : params.capacity && params.capacity.def * inst);
      setModel('errors', av == null ? null : Math.round((1 - av) * 100000) / 1000);
      for (const [k, v] of Object.entries(ov)) if (params[k] && Number.isFinite(+v)) { params[k].value = +v; params[k].from = 'sandbox'; }
      return { id: e.id, name: e.name, kind, why, explicit: /from d\.kind$/.test(why), params, parallel: get(e, 'd.fanout') === 'parallel', down: !!ov.down, line: e.line };
    });
    const byId = new Map(nodes.map(n => [n.id, n]));
    const edges = rels.map(r => {
      const dst = byId.get(r.dst), retryOff = get(r, 'd.retry') === 'none';
      const async = get(r, 'd.interaction') === 'async' || dst.kind === 'queue';
      return { id: r.id, src: r.src, dst: r.dst, async, handoff: async || byId.get(r.src).kind === 'queue', label: r.description || '', timeout: get(r, 'd.timeout'), retries: retryOff ? 0 : get(r, 'd.retry.max') || 0 };
    });
    // Back edges of a depth-first walk from the clients are cycle edges: they carry no flow, so the rest has an order.
    const out = id => edges.filter(e => e.src === id), col = {}, cyc = new Set();
    const dfs = id => { col[id] = 1; for (const e of out(id)) { if (col[e.dst] === 1) cyc.add(e); else if (!col[e.dst]) dfs(e.dst); } col[id] = 2; };
    nodes.filter(n => n.kind === 'client').forEach(n => col[n.id] || dfs(n.id));
    nodes.forEach(n => col[n.id] || dfs(n.id));
    const live = edges.filter(e => !cyc.has(e));
    const indeg = Object.fromEntries(nodes.map(n => [n.id, 0]));
    live.forEach(e => indeg[e.dst]++);
    const q = nodes.filter(n => !indeg[n.id]).map(n => n.id), order = [];
    while (q.length) { const id = q.shift(); order.push(id); live.filter(e => e.src === id).forEach(e => { if (!--indeg[e.dst]) q.push(e.dst); }); }
    const asyncTarget = new Set(edges.filter(e => e.async && byId.get(e.dst).kind !== 'queue').map(e => e.dst));
    return { nodes, byId, edges, live, order, cyc, asyncTarget, kids: id => live.filter(e => e.src === id), clients: nodes.filter(n => n.kind === 'client'), kinds: nodes.map(n => ({ id: n.id, name: n.name, kind: n.kind, why: n.why })) };
  }
  const p = (n, k) => (n.params[k] ? n.params[k].value : 0);

  function newState(sim) {
    const s = {};
    for (const n of sim.nodes) s[n.id] = { kind: n.kind, backlog: 0, inR: 0, util: 0, fail: 0, drop: 0, cap: 0, thr: 0, flow: 0 };
    return { t: 0, mult: 1, s, e: Object.fromEntries(sim.edges.map(e => [e.id, { fail: 0 }])) };
  }

  // Latency, success and per-attempt failure of each call, from the current state. Sync calls add latency in sequence
  // (or the slowest, for a node that fans out in parallel); a queue or async hand-off costs 1 ms and ends the path.
  function walk(sim, state) {
    const memo = new Map(), attempt = {};
    const visit = id => {
      if (memo.has(id)) return memo.get(id);
      const n = sim.byId.get(id), s = state.s[id] || { backlog: 0, fail: 0 };
      let r;
      if (n.down) r = { L: MAXMS, S: 0 };
      else if (n.kind === 'queue') r = { L: 1, S: 1 - s.fail };
      else if (n.kind === 'snowflake') r = { L: Math.min(MAXMS, (s.qt || p(n, 'queryTime')) * 1000 + (s.resumeLeft || 0) * 1000 + s.backlog / Math.max(s.full || 1, 1e-3) * 1000), S: 1 - s.fail };
      else {
        const times = []; let S = 1 - s.fail;
        for (const e of sim.kids(id)) {
          if (e.handoff) { times.push(1); S *= 1 - state.s[e.dst].fail; continue; }
          const c = visit(e.dst), late = e.timeout != null && c.L > e.timeout;
          const a = late ? 0 : c.S, f = 1 - a, tries = Array.from({ length: e.retries + 1 }, (_, i) => f ** i).reduce((x, y) => x + y, 0);
          attempt[e.id] = { fail: f, tries, late, L: c.L };
          times.push(tries * (e.timeout != null ? Math.min(c.L, e.timeout) : c.L));
          S *= 1 - f ** (e.retries + 1);
        }
        const kidMs = n.parallel ? times.reduce((x, y) => Math.max(x, y), 0) : times.reduce((x, y) => x + y, 0);
        const qd = n.kind === 'client' ? 0 : s.backlog / Math.max(p(n, 'capacity'), 1) * 1000;
        r = { L: Math.min(MAXMS, (n.kind === 'client' ? 0 : p(n, 'latency')) + qd + kidMs), S };
      }
      memo.set(id, r); return r;
    };
    sim.clients.forEach(n => visit(n.id));   // fills `attempt` for every call a client can reach
    return { visit, attempt };
  }

  function step(sim, state, dt = DT) {
    const arr = {}, w = walk(sim, state);
    sim.nodes.forEach(n => arr[n.id] = 0);
    sim.clients.filter(n => !n.down).forEach(n => arr[n.id] += p(n, 'rps') * (state.mult || 1) * dt);
    for (const id of sim.order) {
      const n = sim.byId.get(id), s = state.s[id], a = arr[id];
      const limit = n.kind === 'apim' ? p(n, 'rateLimit') : 0;
      const thr = limit > 0 && !n.down ? Math.max(0, a - limit * dt) : 0;
      const total = s.backlog + a - thr;
      let cap, buf;
      if (n.kind === 'client') { cap = Infinity; buf = 0; }
      else if (n.kind === 'snowflake') {
        const qt = p(n, 'queryTime') / 2 ** p(n, 'size'), per = p(n, 'concurrency') / qt;
        if (a > 1e-9 || s.backlog > 1e-9) { s.idle = 0; if (s.susp) { s.susp = false; s.resumeLeft = p(n, 'resume'); } }
        else { s.idle = (s.idle || 0) + dt; if (p(n, 'autoSuspend') > 0 && s.idle >= p(n, 'autoSuspend')) s.susp = true; }
        const need = Math.ceil(((s.inR || 0) + s.backlog / 2) / per);
        s.clusters = s.susp ? 0 : Math.min(p(n, 'clusters'), Math.max(1, need));
        cap = s.resumeLeft > 0 ? 0 : s.clusters * per * dt;
        if (s.resumeLeft > 0) s.resumeLeft = Math.max(0, s.resumeLeft - dt);
        buf = 2000; s.qt = qt; s.full = Math.max(1, s.clusters) * per;
        s.credits = s.susp ? 0 : CREDITS[p(n, 'size')] * s.clusters;
      } else if (n.kind === 'queue') { cap = sim.kids(id).map(e => sim.byId.get(e.dst)).filter(c => !c.down).reduce((t, c) => t + p(c, 'capacity'), 0) * dt; buf = p(n, 'buffer'); }
      else { cap = p(n, 'capacity') * dt; buf = sim.asyncTarget.has(id) ? p(n, 'capacity') * 30 : p(n, 'capacity'); }
      if (n.down) { cap = 0; buf = 0; }
      const proc = Math.min(total, cap);
      let back = total - proc; const drop = Math.max(0, back - buf); back -= drop;
      const err = proc * p(n, 'errors') / 100, ok = proc - err;
      s.backlog = back; s.cap = cap / dt;
      for (const e of sim.kids(id)) {
        const at = w.attempt[e.id], es = state.e[e.id];
        if (at) es.fail = ema(es.fail, at.fail, 0.2);
        // A failed call is retried: the callee sees 1 + f + f^2 ... calls for every one that was made.
        const amp = !e.handoff && e.retries ? Array.from({ length: e.retries + 1 }, (_, i) => es.fail ** i).reduce((x, y) => x + y, 0) : 1;
        arr[e.dst] += ok * amp;
      }
      s.inR = ema(s.inR, a / dt);
      s.util = cap === Infinity ? 0 : ema(s.util, cap > 0 ? proc / cap : (a > 0 ? 1 : 0));
      s.fail = ema(s.fail, a > 1e-9 ? Math.min(1, (drop + err + thr) / a) : 0);
      s.thr = ema(s.thr, thr / dt); s.drop = ema(s.drop, drop / dt); s.flow = ema(s.flow, ok / dt);
    }
    state.t += dt;
  }

  // {lat ms, ok %, thr successful req/s, lag s (worst queue), cost credits/h}. lat and ok are NaN with no client.
  function metrics(sim, state) {
    const w = walk(sim, state), cl = sim.clients.filter(n => !n.down), tot = cl.reduce((t, n) => t + p(n, 'rps'), 0) || 1;
    let lat = 0, ok = 0, thr = 0;
    for (const n of cl) { const f = p(n, 'rps') / tot, r = w.visit(n.id); lat += f * r.L; ok += f * r.S; thr += p(n, 'rps') * (state.mult || 1) * r.S; }
    let lag = 0;
    for (const n of sim.nodes.filter(x => x.kind === 'queue' || sim.asyncTarget.has(x.id))) {
      const s = state.s[n.id]; lag = Math.max(lag, s.backlog < 1 ? 0 : s.cap > 0 ? s.backlog / s.cap : Infinity);
    }
    const cost = sim.nodes.filter(n => n.kind === 'snowflake').reduce((t, n) => t + (state.s[n.id].credits || 0), 0);
    return { lat: cl.length ? lat : NaN, ok: cl.length ? ok * 100 : NaN, thr, lag, cost };
  }

  function findings(sim, state) {
    const out = [], w = walk(sim, state);
    if (!sim.clients.length) out.push(['bad', 'No person in the model sends traffic, so nothing runs. Add a person that calls a container.']);
    for (const e of sim.cyc) out.push(['bad', `${sim.byId.get(e.src).name} → ${sim.byId.get(e.dst).name} closes a call cycle (not simulated)`]);
    for (const n of sim.nodes) {
      const s = state.s[n.id]; if (!s) continue;
      if (n.down) { out.push(['warn', `${n.name} is failed (you switched it off)`]); continue; }
      if (s.thr > 0.5) out.push(['warn', `${n.name} is rejecting ${fmt(s.thr)} req/s with 429 (rate limit ${fmt(p(n, 'rateLimit'))}/s per key)`]);
      if (n.kind === 'snowflake') {
        if (s.susp) { out.push(['ok', `${n.name} is suspended, so the next query waits about ${fmt(p(n, 'resume'), 1)} s to resume`]); continue; }
        if (s.resumeLeft > 0) { out.push(['warn', `${n.name} is resuming; queries wait until it is up`]); continue; }
        const wait = s.backlog / Math.max(s.full || 1, 1e-3);
        if (wait > 1) { out.push(['warn', `${n.name}: queries wait about ${fmt(wait, 1)} s for a slot, ${s.clusters} of ${p(n, 'clusters')} clusters running${s.clusters >= p(n, 'clusters') ? ' (at max)' : ''}`]); continue; }
      }
      if (s.drop > 0.5) out.push(['warn', `${n.name} is dropping ${fmt(s.drop)} ${n.kind === 'queue' ? 'msgs' : 'req'}/s`]);
      else if ((n.kind === 'queue' || sim.asyncTarget.has(n.id)) && s.backlog > 1 && s.cap > 0 && s.backlog / s.cap > 5) out.push(['warn', `${n.name} is backing up: ${fmt(s.backlog / s.cap)} s behind`]);
      else if (s.util > 0.9 && n.kind !== 'client') out.push(['warn', `${n.name} is running at ${fmt(s.util * 100)}% of capacity`]);
    }
    for (const e of sim.live) {
      const at = w.attempt[e.id]; if (!at) continue;
      const name = `${sim.byId.get(e.src).name} → ${sim.byId.get(e.dst).name}`;
      if (at.late) out.push(['warn', `${name} takes about ${fmt(at.L)} ms but d.timeout is ${fmt(e.timeout)} ms, so these calls count as failures`]);
      if (e.retries && state.e[e.id].fail > 0.05) out.push(['warn', `${name} is failing ${fmt(state.e[e.id].fail * 100)}% and is retried up to ${e.retries}x: ${sim.byId.get(e.dst).name} sees ${fmt(at.tries, 1)}x the load`]);
    }
    if (!out.length) out.push(['ok', 'Nothing is under stress']);
    return out;
  }

  // The first user of the morning: every Snowflake warehouse is suspended, the next query waits for the resume.
  function coldStart(state) {
    for (const s of Object.values(state.s)) if (s.kind === 'snowflake') { s.susp = true; s.resumeLeft = 0; s.idle = 1e9; s.clusters = 0; s.backlog = 0; s.credits = 0; }
  }

  // The scenario toolbox: system-design situations to try on the running sandbox, as data, so the Play view's controls come from this
  // list and a later slice can load more (scenarios/*.yaml) without touching the view. One entry:
  //   {id, label, what: one line shown as the tooltip,
  //    traffic: {multiply: n}   a held scenario: toggled on and off, every client sends n times as much while on,
  //    coldStart: true}         a one-shot: suspends every Snowflake warehouse, the next query pays the resume time.
  // A held scenario has `traffic` (state it keeps); a one-shot has `coldStart` (an action it runs once).
  const SCENARIOS = [
    { id: 'traffic3', label: 'Traffic ×3', what: 'Every client sends three times as much while this is on (a spike)', traffic: { multiply: 3 } },
    { id: 'coldstart', label: 'First user of the morning', what: 'Suspend every Snowflake warehouse: the next query pays the resume time', coldStart: true },
  ];
  const scenarioControls = () => SCENARIOS.map(sc => ({ id: sc.id, label: sc.label, what: sc.what, mode: sc.coldStart ? 'once' : 'toggle' }));
  const trafficOf = active => SCENARIOS.filter(sc => sc.traffic && active.has(sc.id)).reduce((t, sc) => t * (sc.traffic.multiply || 1), 1);
  // Press a scenario: a held one flips in `active` (a Set of ids) and the state's traffic follows; a one-shot runs now.
  function runScenario(id, state, active) {
    const sc = SCENARIOS.find(x => x.id === id); if (!sc) return;
    if (sc.coldStart) coldStart(state);
    if (sc.traffic) { active.has(id) ? active.delete(id) : active.add(id); state.mult = trafficOf(active); }
  }

  // What Keep this does with one sandbox change: a model edit (element id, d.* property, value) where the model has a clean
  // property for it, else a work item text. Pure: the caller shows the proposal, the person accepts it. `ctx.rps` is the traffic.
  function keep(sim, id, key, ctx = {}) {
    const n = sim.byId.get(id); if (!n) return null;
    const edit = (prop, value, what) => ({ type: 'edit', id, name: n.name, prop, value: String(value), title: `Set ${prop} ${value} on ${n.name}`, detail: `Play: ${what}. Approving writes ${prop} ${value} on ${n.name}.` });
    if (key === 'kind') return edit('d.kind', n.kind, `${n.name} behaves as ${SPECS[n.kind].label} (${n.why}); say so in the model`);
    const q = n.params[key]; if (!q) return null;
    const v = q.value, per = SPECS[n.kind].params.capacity;
    if (key === 'latency') return edit('d.latency.max', Math.round(v), `${n.name} latency ${fmt(v)} ms in the sandbox`);
    if (key === 'queryTime') return edit('d.latency.max', Math.round(v * 1000), `${n.name} query time ${fmt(v, 1)} s in the sandbox`);
    if (key === 'capacity' && per) { const k = Math.max(1, Math.round(v / per.def)); return edit('d.instances', k, `${n.name} needed ${fmt(v)} req/s (${k} x ${fmt(per.def)} per instance)`); }
    if (key === 'clusters') return edit('d.instances', Math.max(1, Math.round(v)), `${n.name} max clusters ${fmt(v)} in the sandbox`);
    if (key === 'errors') return edit('d.availability', Math.round((1 - v / 100) * 1e5) / 1e5, `${n.name} errors ${fmt(v, 1)} % in the sandbox`);
    const shown = key === 'size' ? SIZES[v] : `${fmt(v, q.step < 1 ? 1 : 0)} ${q.unit}`.trim();
    const text = `Play: ${n.name} needed ${q.label.toLowerCase()} ${shown}${ctx.rps != null ? ` at ${fmt(ctx.rps)} req/s` : ''}`;
    return { type: 'work', id, name: n.name, title: text, text, detail: `${text} (found by running the design in the Play sandbox; the model has no property for it).` };
  }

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

  const m = { keep, delta, SCENARIOS, scenarioControls, trafficOf, runScenario, SPECS, SIZES, CREDITS, DT, infer, fromModel, newState, step, metrics, findings, coldStart, fmt };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
