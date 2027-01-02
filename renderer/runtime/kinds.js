/* designc runtime: kinds. What each d.kind value is comes from the metamodel as data (metamodel/designc.yaml `kinds:`: label, params with
   defaults, how to infer it, which rule runs it). The few behaviours that data cannot say are NAMED functions here (RULES), and the metamodel
   picks one by name. Pure, no DOM, no I/O. Dual-load like renderer/setup.js: <script src="runtime/kinds.js"> in the renderer (after core.js),
   require('../renderer/runtime/kinds.js') from tests and scripts.

   A rule is an object. Every field is optional except where a kind needs it:
     source                 true: emits traffic (its `rps`), has no latency and no queue of its own
     buffers                true: holds work for others (a hand-off ends a sync call here); `unit` names what it holds (default 'req')
     throttle(n, a, dt, c)  how much of the `a` arriving this tick it rejects (429), before anything else
     serve(n, s, a, dt, c)  {cap, buf}: what it can finish this tick and how much it may hold; may keep its own state on `s`
     latency(n, s, c)       {L ms, S success 0..1} when the node ends a call by itself (the engine adds own latency and queue wait otherwise)
     report(n, s, c)        {rows: [[class, text]], stop} extra findings, before the generic ones
     cost(n, s)             what it costs per hour now (summed into the `cost` metric)
     coldStart(s)           what the next first user finds (the one-shot scenario calls it)
   Hooks for actions (actions.js: an action that carries `rows` items) and for work that holds another node's capacity:
     callTime(n, s, c)      ms one call carrying c.rows items takes here (own work plus waiting for a slot); c also has held (slots taken by
                            holders), heldLeftMs (until they let go). A rule without it takes its own latency and queue wait.
     slots(n, c)            how many calls it runs at once (a parallel fan-out is bounded by it); absent: unbounded
     holds(n, s, c)         {slots, leftS} it holds on every node it calls while it runs; engine.step adds them up on the callee as s.held
     sub(n, s, c)           the line under its name in Play (replaces the label and load); c has fmt, p, util 0..1, mult (traffic multiplier)
     live(n, s, c)          the line shown when it is selected in Play
     start(n, s, c)         begin a run (the "start a long run" scenario calls it)
     duration(n, c)         {minS, maxS} how long a run lasts
   `c` is {p(n, param), fmt, kids: the nodes it calls, async: it is the target of an async call, MAXMS}. */
const RuntimeKinds = (() => {
  const R = typeof module === 'object' && module.exports ? require('./runs.js') : RuntimeRuns;
  const fmtDefault = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }) : '-');

  const leftText = (sec, f) => (sec < 60 ? `${f(sec)} s` : `${f(sec / 60, 1)} min`);

  // ---------- named rules ----------
  const passThrough = {
    serve: (n, s, a, dt, c) => ({ cap: c.p(n, 'capacity') * dt, buf: c.async ? c.p(n, 'capacity') * 30 : c.p(n, 'capacity') }),
  };

  const source = {
    source: true,
    serve: () => ({ cap: Infinity, buf: 0 }),
    sub: (n, s, c) => `${n.label} · ${c.fmt(c.p(n, 'rps') * (c.mult || 1))} req/s`,
    live: (n, s, c) => `Sending ${c.fmt(s.inR, 1)} req/s`,
  };

  // Rejects what arrives above its rate limit per second (HTTP 429), then serves like any other node.
  const rateLimit429 = {
    ...passThrough,
    throttle: (n, a, dt, c) => { const limit = c.p(n, 'rateLimit'); return limit > 0 ? Math.max(0, a - limit * dt) : 0; },
    live: (n, s, c) => `In ${c.fmt(s.inR, 1)}/s · rejected ${c.fmt(s.thr, 1)}/s · capacity ${c.fmt(s.cap)}/s`,
    report: (n, s, c) => ({ rows: s.thr > 0.5 ? [['warn', `${n.name} is rejecting ${c.fmt(s.thr)} req/s with 429 (rate limit ${c.fmt(c.p(n, 'rateLimit'))}/s per key)`]] : [], stop: false }),
  };

  // Holds messages up to its buffer and drains at the speed of the consumers it feeds (workers pull); a hand-off costs 1 ms.
  const workerPull = {
    buffers: true,
    unit: 'msgs',
    serve: (n, s, a, dt, c) => ({ cap: c.kids.filter(k => !k.down).reduce((t, k) => t + c.p(k, 'capacity'), 0) * dt, buf: c.p(n, 'buffer') }),
    latency: (n, s) => ({ L: 1, S: 1 - s.fail }),
    sub: (n, s, c) => `${n.label} · depth ${c.fmt(s.backlog)}`,
  };

  // A pool of query slots: slots = concurrency x running clusters; one step of size halves the query time and doubles the credits;
  // clusters start when work waits and stop when it is gone; an idle pool suspends and the next query pays the resume time.
  const slotPool = {
    serve: (n, s, a, dt, c) => {
      const p = c.p, size = p(n, 'size'), qt = p(n, 'queryTime') / 2 ** size, per = p(n, 'concurrency') / qt;
      if (a > 1e-9 || s.backlog > 1e-9) { s.idle = 0; if (s.susp) { s.susp = false; s.resumeLeft = p(n, 'resume'); } }
      else { s.idle = (s.idle || 0) + dt; if (p(n, 'autoSuspend') > 0 && s.idle >= p(n, 'autoSuspend')) s.susp = true; }
      const heldRate = (s.held || 0) / qt;   // slots a running holder keeps, as the queries per second they would have served
      const need = Math.ceil(((s.inR || 0) + s.backlog / 2 + heldRate) / per);
      s.clusters = s.susp ? 0 : Math.min(p(n, 'clusters'), Math.max(1, need));
      const cap = s.resumeLeft > 0 ? 0 : Math.max(0, s.clusters * per - heldRate) * dt;
      if (s.resumeLeft > 0) s.resumeLeft = Math.max(0, s.resumeLeft - dt);
      s.qt = qt; s.full = Math.max(1e-3, Math.max(1, s.clusters) * per - heldRate);
      const opt = n.params.size.options && n.params.size.options[size];
      s.credits = s.susp ? 0 : (opt ? opt.credits : 1) * s.clusters;
      return { cap, buf: 2000 };
    },
    // c.durationMs (d.duration on the arrow into it) replaces the query time for that arrow and is never cut at the ceiling
    latency: (n, s, c) => { const L = (c.durationMs != null ? c.durationMs : (s.qt || c.p(n, 'queryTime')) * 1000) + (s.resumeLeft || 0) * 1000 + s.backlog / Math.max(s.full || 1, 1e-3) * 1000; return { L: c.durationMs != null ? L : Math.min(c.MAXMS, L), S: 1 - s.fail }; },
    // One call carrying c.rows rows: the overhead of the call (round trip, compile, queue, commit) once, the work per row (halved by each size
    // step) for every row, the resume if it is suspended, and the wait for a slot: behind its own queue, or behind a holder that has taken them all.
    callTime: (n, s, c) => {
      const p = c.p, size = p(n, 'size'), slots = p(n, 'concurrency') * p(n, 'clusters'), held = c.held || 0;
      const wait = slots - held <= 0 ? c.heldLeftMs || 0 : (s.backlog || 0) / Math.max(s.full || 1, 1e-3) * 1000;
      const resume = s.susp ? p(n, 'resume') * 1000 : (s.resumeLeft || 0) * 1000;
      return (c.durationMs != null ? c.durationMs : p(n, 'callOverhead') + c.rows * p(n, 'workPerRow') / 2 ** size) + resume + wait;
    },
    slots: (n, c) => Math.max(1, c.p(n, 'concurrency') * c.p(n, 'clusters') - (c.held || 0)),
    sub: (n, s, c) => `${n.params.size.options[n.params.size.value].label} · ${s.susp ? 'suspended' : s.resumeLeft > 0 ? 'resuming' : `${s.clusters || 1}x · ${c.fmt(c.util * 100)}%`}`,
    live: (n, s, c) => `In ${c.fmt(s.inR, 1)} q/s · slots for ${c.fmt(s.full || 0, 1)} q/s · queued ${c.fmt(s.backlog)} · ${c.fmt(s.credits || 0)} credits/h${s.held > 0 ? ` · ${s.held} slots held by a long run` : ''}`,
    cost: (n, s) => s.credits || 0,
    coldStart: s => { s.susp = true; s.resumeLeft = 0; s.idle = 1e9; s.clusters = 0; s.backlog = 0; s.credits = 0; },
    report: (n, s, c) => {
      const f = c.fmt, p = c.p;
      if (s.susp) return { rows: [['ok', `${n.name} is suspended, so the next query waits about ${f(p(n, 'resume'), 1)} s to resume`]], stop: true };
      if (s.resumeLeft > 0) return { rows: [['warn', `${n.name} is resuming; queries wait until it is up`]], stop: true };
      const wait = s.backlog / Math.max(s.full || 1, 1e-3);
      if (s.held > 0) return { rows: [['warn', `${n.name}: ${s.held} of ${p(n, 'concurrency') * p(n, 'clusters')} slots are held by a long run, so queries wait for the rest`]], stop: false };
      if (wait > 1) return { rows: [['warn', `${n.name}: queries wait about ${f(wait, 1)} s for a slot, ${s.clusters} of ${p(n, 'clusters')} clusters running${s.clusters >= p(n, 'clusters') ? ' (at max)' : ''}`]], stop: true };
      return { rows: [], stop: false };
    },
  };

  // A long run: it is not fed by traffic. While it runs it HOLDS `slots` of whatever it calls (the engine adds them up on the callee), so
  // that callee's other work queues behind it. Started by the "start a long run" scenario; it lasts the middle of its shortest and longest.
  const heldBy = (n, c) => c.p(n, 'slots') * c.p(n, 'runs');   // runs at once, each holding `slots`
  // "Running 3 at once," (the runs parameter) or "2 running, 1 waiting, the first" (starts that overlapped) or "Running,"
  const liveHead = (n, s, c) => (R.text(s) ? `${R.text(s)}, the first` : c.p(n, 'runs') > 1 ? `Running ${c.p(n, 'runs')} at once,` : 'Running,');
  const reportText = (n, s, c) => {
    const held = heldBy(n, c) * Math.max(1, R.running(s)), t = leftText(s.runLeft, c.fmt).replace(/ (s|min)$/, " more $1"), more = R.waiting(s) ? ` (${R.text(s)})` : '';
    return c.p(n, 'runs') > 1 ? `${n.name}: ${c.p(n, 'runs')} runs at once for ${t} hold ${held} slots of what it calls${more}` : `${n.name} is running for ${t} and holds ${held} slots of what it calls${more}`;
  };
  const longJob = {
    serve: (n, s, a, dt, c) => { R.tick(s, dt, R.roomOf(n, c.kids, c.p)); return { cap: Infinity, buf: 0 }; },
    start: (n, s, c) => { const d = (c.p(n, 'durationMin') + Math.max(c.p(n, 'durationMin'), c.p(n, 'durationMax'))) / 2 * 60; R.add(s, d, R.roomOf(n, c.kids || [], c.p)); },
    holds: (n, s, c) => (s.runLeft > 0 ? { slots: heldBy(n, c) * Math.max(1, R.running(s)), leftS: R.left(s) } : { slots: 0, leftS: 0 }),
    duration: (n, c) => ({ minS: c.p(n, 'durationMin') * 60, maxS: Math.max(c.p(n, 'durationMin'), c.p(n, 'durationMax')) * 60 }),
    sub: (n, s, c) => (s.runLeft > 0 ? `${n.label} · ${R.text(s) || `${leftText(s.runLeft, c.fmt)} left`}` : `${n.label} · idle`),
    live: (n, s, c) => (s.runLeft > 0 ? `${liveHead(n, s, c)} ${leftText(s.runLeft, c.fmt)} left, holding ${heldBy(n, c)} slots of what it calls${R.text(s) ? " each" : ""}` : `Idle. Start a job and leave runs it for ${c.p(n, 'durationMin')} to ${c.p(n, 'durationMax')} min.`),
    report: (n, s, c) => ({ rows: s.runLeft > 0 ? [['warn', reportText(n, s, c)]] : [], stop: false }),
  };

  const RULES = { source, passThrough, rateLimit429, workerPull, slotPool, longJob };

  // ---------- named converters: a d.* property <-> a parameter (the metamodel's `model: {prop, map}`) ----------
  // read(v, spec): the parameter's value from the property; write(v, spec): the property's value from the parameter;
  // what(name, v, spec, fmt, written): the sentence Keep this shows.
  const BINDS = {
    ms: { read: v => v, write: v => Math.round(v), what: (name, v, q, f) => `${name} latency ${f(v)} ms in the sandbox` },
    msToSeconds: { read: v => v / 1000, write: v => Math.round(v * 1000), what: (name, v, q, f) => `${name} query time ${f(v, 1)} s in the sandbox` },
    perInstance: { read: (v, q) => q.def * v, write: (v, q) => Math.max(1, Math.round(v / q.def)), what: (name, v, q, f, k) => `${name} needed ${f(v)} req/s (${k} x ${f(q.def)} per instance)` },
    count: { read: v => v, write: v => Math.max(1, Math.round(v)), what: (name, v, q, f) => `${name} ${q.label.toLowerCase()} ${f(v)} in the sandbox` },
    availability: { read: v => Math.round((1 - v) * 100000) / 1000, write: v => Math.round((1 - v / 100) * 1e5) / 1e5, what: (name, v, q, f) => `${name} errors ${f(v, 1)} % in the sandbox` },
  };

  // ---------- the kind table ----------
  // Normalises a metamodel `kinds:` table (param `default` becomes `def`) and checks its rule and converter names. Throws naming them.
  function create(table, rules = RULES, binds = BINDS) {
    const kinds = {};
    for (const [name, k] of Object.entries(table || {})) {
      const rule = rules[k.rule];
      if (!rule) throw new Error(`kind ${name}: unknown rule "${k.rule}" (known: ${Object.keys(rules).join(', ')})`);
      const params = {};
      for (const [pk, q] of Object.entries(k.params || {})) {
        if (q.model && !binds[q.model.map]) throw new Error(`kind ${name} param ${pk}: unknown converter "${q.model.map}" (known: ${Object.keys(binds).join(', ')})`);
        const { default: def, ...rest } = q;
        params[pk] = { ...rest, def };
      }
      kinds[name] = { name, label: k.label || name, rule, params, infer: k.infer || null };
    }
    return { table: kinds, names: Object.keys(kinds), binds, has: n => Object.prototype.hasOwnProperty.call(kinds, n), def: n => kinds[n], rule: n => kinds[n].rule };
  }
  const fromMetamodel = mm => create(mm && (mm.KINDS || mm.kinds));

  // ---------- inference ----------
  // The first kind, in table order, whose `infer` matches. `ctx` has `get(element, prop)` and `fed` (a queue or async call feeds it).
  // The first of technology, tags, name that matches a pattern is quoted in the reason.
  const fieldsOf = e => [['technology', e.technology || ''], ['tags', [...e.tags].join(' ')], ['name', e.name]];
  function infer(kinds, e, ctx) {
    const explicit = ctx.get(e, 'd.kind');
    const person = kinds.names.find(n => kinds.def(n).infer && kinds.def(n).infer.person);
    if (e.kind === 'person' && person) return [person, `${kinds.def(person).infer.label || person}, a person in the model`];
    if (explicit && kinds.has(explicit) && !(kinds.def(explicit).infer && kinds.def(explicit).infer.person)) return [explicit, `${kinds.def(explicit).label}, from d.kind`];   // explicit beats inference
    const fallback = kinds.names.find(n => kinds.def(n).infer && kinds.def(n).infer.default);
    for (const name of kinds.names) {
      const inf = kinds.def(name).infer; if (!inf || inf.person || inf.default) continue;
      if (inf.needs === 'fed' && !ctx.fed) continue;
      if (inf.needs === 'unfed' && ctx.fed) continue;
      if (inf.prop) { const [[k, v]] = Object.entries(inf.prop); if (ctx.get(e, k) === String(v)) return [name, `${inf.label}, from ${k}: ${v}`]; }
      if (inf.pattern && (inf.unless == null || e.props[inf.unless] == null)) {
        const re = new RegExp(inf.pattern, 'i'), f = fieldsOf(e).find(([, v]) => re.test(v));
        if (f) return [name, `${inf.label}, from ${f[0]} '${f[1]}'`];
      }
    }
    return fallback ? [fallback, `${kinds.def(fallback).infer.label || fallback}, default`] : [kinds.names[0], 'first kind, no default'];
  }

  // A fresh set of parameter objects for a kind: {min, max, step, unit, def, label, value, from}.
  const paramsOf = (kinds, kind) => Object.fromEntries(Object.entries(kinds.def(kind).params).map(([k, q]) => [k, { ...q, value: q.def, from: 'default' }]));

  // The model value for a parameter, from the design's properties: [value, 'model'] or null.
  function fromDesign(kinds, kind, key, q, props) {
    const b = kinds.def(kind).params[key].model; if (!b) return null;
    const v = props(b.prop); if (v == null) return null;
    return kinds.binds[b.map].read(v, q);
  }

  // ---------- Keep this ----------
  // What Keep this does with one sandbox change: a model edit (element id, d.* property, value) where the parameter has a binding to a
  // property, else a work item text. Pure: the caller shows the proposal, the person accepts it. `ctx.rps` is the traffic.
  function keep(kinds, n, key, ctx = {}, fmt = fmtDefault) {
    if (!n) return null;
    const edit = (prop, value, what) => ({ type: 'edit', id: n.id, name: n.name, prop, value: String(value), title: `Set ${prop} ${value} on ${n.name}`, detail: `Play: ${what}. Approving writes ${prop} ${value} on ${n.name}.` });
    if (key === 'kind') return edit('d.kind', n.kind, `${n.name} behaves as ${kinds.def(n.kind).label} (${n.why}); say so in the model`);
    const q = n.params[key]; if (!q) return null;
    const v = q.value, b = kinds.def(n.kind).params[key].model;
    if (b) { const conv = kinds.binds[b.map], w = conv.write(v, q); return edit(b.prop, w, conv.what(n.name, v, q, fmt, w)); }
    const shown = q.options ? q.options[v].label : `${fmt(v, q.step < 1 ? 1 : 0)} ${q.unit}`.trim();
    const text = `Play: ${n.name} needed ${q.label.toLowerCase()} ${shown}${ctx.rps != null ? ` at ${fmt(ctx.rps)} req/s` : ''}`;
    return { type: 'work', id: n.id, name: n.name, title: text, text, detail: `${text} (found by running the design in the Play sandbox; the model has no property for it).` };
  }

  const m = { RULES, BINDS, create, fromMetamodel, infer, paramsOf, fromDesign, keep };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
