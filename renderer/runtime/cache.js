/* designc runtime: cache. A cache on a relationship (d.cache): the answer of the call is kept, so only the misses reach the callee. The engine never
   names a technology; it reads the generic cache this file builds from the arrow's properties:
     d.cache            memory (each instance has its own) | shared (such as Redis) | browser
     d.cache.ttl        seconds an entry lives (memory, shared)        d.cache.keep   seconds an answer is kept after the last screen using it closes (browser)
     d.cache.keys       how many different things are asked for       d.cache.keys.each   how many of them one person works with
     d.cache.hit        hit rate in percent, when measured: wins over the estimate      d.people (on the person) how many use it
     d.cache.in         the element that holds a shared cache, if it is drawn          d.cache.clear  on-write | ttl-only (the coding agent, and a finding)
   Hit rate: stated, else estimated from the traffic on the arrow (requests per key x ttl / (1 + that)); a browser cache 1 - e^(-visits per key x keep); anything
   missing makes it UNKNOWN and the arrow runs as uncached, never an invented rate. Assumes requests spread evenly over the keys, arrive at random, and an
   entry lives for the TTL from when it was stored.
   The engine calls: read/attach at build, miss() each tick (the share that reaches the callee, and the refill after a cold start), apply() in a call's
   latency and success, cold*() for "First user of the morning", label/popover for the screen. Pure, no DOM, no I/O.
   Dual-load: <script src="runtime/cache.js"> before engine.js, require() from tests and scripts. */
const RuntimeCache = (() => {
  const MODES = ['memory', 'shared', 'browser'];
  const LOOKUP_MS = 1;   // the lookup of a cache that is not drawn: a small assumption
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }) : '-');
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const isBrowser = c => c.mode === 'browser';

  // ---------- reading the arrow ----------
  // The cache of a relationship, or null: no d.cache, an async arrow or one that writes (a write is not answered from a cache; a finding says so).
  function read(get, r, ctx = {}) {
    const mode = get(r, 'd.cache');
    const w = get(r, 'd.writes');
    if (!MODES.includes(mode) || ctx.async || (Array.isArray(w) ? w.length : w)) return null;
    const hit = num(get(r, 'd.cache.hit'));
    return {
      mode, ttl: num(get(r, 'd.cache.ttl')), keep: num(get(r, 'd.cache.keep')), keys: num(get(r, 'd.cache.keys')),
      keysEach: num(get(r, 'd.cache.keys.each')) ?? ctx.keysEach ?? null, stated: hit != null && hit >= 0 && hit <= 100 ? hit : null,
      inName: get(r, 'd.cache.in') || null, clear: get(r, 'd.cache.clear') || null,
      people: ctx.people || null, instances: ctx.instances || null, inId: null, lookupMs: LOOKUP_MS, lookupDrawn: false,
    };
  }

  // Who reaches `id`: its ancestors over the relationships (ids), for the people and the browser layer in front of it.
  function ancestors(rels, id) {
    const seen = new Set([id]), q = [id];
    while (q.length) { const cur = q.shift(); for (const r of rels) if (r.dst === cur && !seen.has(r.src)) { seen.add(r.src); q.push(r.src); } }
    return seen;
  }
  // Context for one relationship: the people who reach its caller (d.people, summed), the caller's instances, and the d.cache.keys.each of a browser cache in front.
  function context(get, rels, elements, r, async) {
    const up = ancestors(rels, r.src), els = [...up].map(id => elements.get(id)).filter(Boolean);
    const people = els.reduce((t, e) => t + (num(get(e, 'd.people')) || 0), 0);
    const front = rels.find(x => x !== r && up.has(x.dst) && get(x, 'd.cache') === 'browser' && num(get(x, 'd.cache.keys.each')) != null);
    return { async, people: people || null, instances: num(get(elements.get(r.src) || { props: {} }, 'd.instances')), keysEach: front ? num(get(front, 'd.cache.keys.each')) : null };
  }

  // Finds the element that holds a shared cache (d.cache.in, an id or a name). A plain arrow from the caller to it is the lookup (and is charged as one
  // call per request); with none drawn, the lookup is a call of its own: `lookup` says it (the engine adds that edge). Returns the extra edge or null.
  function attach(c, r, nodes, edges) {
    if (!c || !c.inName) return null;
    const want = c.inName.toLowerCase(), n = nodes.find(x => x.id === c.inName) || nodes.find(x => x.name.toLowerCase() === want);
    if (!n) return null;
    c.inId = n.id; c.lookupMs = 0; c.lookupDrawn = true;
    if (edges.some(e => e.src === r.src && e.dst === n.id && !e.cache)) return null;
    return { id: `${r.id}~lookup`, src: r.src, dst: n.id, async: false, starts: false, handoff: false, label: `cache lookup (${r.id})`, calls: 'once', fanout: null, notify: null, pollEvery: null, timeout: undefined, retries: 0, cache: null, synthetic: true };
  }

  // ---------- the hit rate ----------
  const keysUsed = (c) => (c.keysEach && c.people && c.keys ? c.keys * (1 - Math.exp(-c.people * c.keysEach / c.keys)) : c.keys);
  // {hit 0..1 | null, source: 'stated' | 'estimated' | 'unknown', rpk: requests per key per second (refill speed) | null, why}
  function rate(c, traffic) {
    const unknown = why => ({ hit: null, source: 'unknown', rpk: null, why });
    if (c.stated != null) return { hit: c.stated / 100, source: 'stated', rpk: null, why: 'measured and stated in the model' };
    const t = Number.isFinite(traffic) ? Math.max(0, traffic) : 0;
    if (isBrowser(c)) {
      if (!Number.isFinite(c.keep) || !(c.keep >= 0) || !(c.keysEach > 0) || !(c.people > 0)) return unknown('a browser cache needs d.cache.keep, d.cache.keys.each and d.people');
      const visits = t / c.people / c.keysEach;
      return { hit: 1 - Math.exp(-visits * c.keep), source: 'estimated', rpk: visits, why: `each person opens a key ${fmt(visits * 60, 2)} times a minute and the answer is kept ${fmt(c.keep)} s after the last screen closes` };
    }
    if (!(c.ttl > 0) || !(c.keys > 0)) return unknown('d.cache.ttl and d.cache.keys are needed to estimate it');
    const per = c.mode === 'memory' ? t / (c.instances || 1) : t, k = keysUsed(c), rpk = per / k, x = rpk * c.ttl;
    return { hit: x / (1 + x), source: 'estimated', rpk, why: `${fmt(per, 2)} requests/s over ${fmt(k)} keys, each entry kept ${fmt(c.ttl)} s${c.mode === 'memory' ? `, spread over ${fmt(c.instances || 1)} instance${(c.instances || 1) === 1 ? '' : 's'}` : ''}` };
  }

  // ---------- per tick ----------
  // Called by the engine when `ok` requests leave the caller this tick: stores the hit rate the call latency reads (es.hit), refills a cold cache
  // (es.warm 0..1: the share of keys loaded again; each key is asked for rpk times a second) and returns the share that reaches the callee.
  function miss(e, es, ok, dt) {
    if (!e.cache) return 1;
    const r = rate(e.cache, ok / dt), warm = es.warm == null ? 1 : es.warm;
    es.hit = r.hit == null ? 0 : r.hit * warm;
    es.warm = warm + (1 - warm) * Math.min(1, (r.rpk == null ? 1 : r.rpk) * dt);
    return 1 - es.hit;
  }
  // The time and success of a call through the cache, from the call as it would be without: a hit costs the lookup, a miss the lookup and the call.
  function apply(e, es, t, S) {
    if (!e.cache || !known(e.cache)) return { t, S };
    const h = es.hit || 0;
    return { t: e.cache.lookupMs + (1 - h) * t, S: h + (1 - h) * S };
  }

  // ---------- the first user of the morning ----------
  const coldEdge = (state, id) => { const es = state.e[id]; if (es) { es.warm = 0; es.hit = 0; } };
  const coldAll = (g, state) => { for (const e of g.edges) if (e.cache) coldEdge(state, e.id); };
  // One cold id: an element (its rule says what goes cold) or 'cache:<edge id>'.
  function cold(g, state, id) {
    const n = g.byId.get(id);
    if (n) { if (n.rule.coldStart) n.rule.coldStart(state.s[id]); return; }
    coldEdge(state, String(id).replace(/^cache:/, ''));
  }
  const coldName = (g, id) => { const n = g.byId.get(id); return n ? n.name : (coldSubjects(g).find(s => s.id === id) || {}).name || String(id); };
  const cloneE = e => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, { ...v }]));
  // What the explorer asks of the graph: each cache has a cold moment at the first use after a quiet gap longer than its ttl (or keep).
  function coldSubjects(g) { return g.edges.filter(e => e.cache && (e.cache.ttl || e.cache.keep) > 0).map(e => ({
    id: `cache:${e.id}`, by: e.src, name: `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name} cache`, gapMin: (e.cache.ttl || e.cache.keep) / 60 })); }
  // The two figures of one call (actions.js): `ms` is the call through a cache (hit: the lookup alone; else the lookup and the call). A cache whose hit rate is unknown changes nothing.
  const known = c => rate(c, 1).hit != null;
  const action = (e, ms, hit) => (e.cache && known(e.cache) ? e.cache.lookupMs + (hit ? 0 : ms) : ms);
  const cachedMs = (g, run) => (g.edges.some(e => e.cache && known(e.cache)) ? run() : null);
  // What the model does not say about a cache, for the explorer's list.
  function unknowns(g) {
    const out = [];
    for (const e of g.edges.filter(x => x.cache)) {
      const nm = `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`, r = rate(e.cache, 1);
      if (r.hit == null) out.push(`${nm}: the cache hit rate is unknown (${r.why}), so Play runs it as uncached`);
      const d = g.byId.get(e.dst);
      if (d.rule.coldStart && d.params.autoSuspend) out.push(`${nm}: a cache can leave ${d.name} idle long enough to suspend, so the next miss also waits for it to resume; Play treats load as a steady trickle and claims neither that saving nor those extra cold starts`);
    }
    return out;
  }

  // ---------- what the screen says ----------
  const dur = s => (s >= 3600 ? `${fmt(s / 3600, s % 3600 ? 1 : 0)} h` : s >= 120 ? `${fmt(s / 60, s % 60 ? 1 : 0)} min` : `${fmt(s)} s`);
  function age(c) {
    if (isBrowser(c)) return 'as old as the screen has been open';
    return c.ttl > 0 ? `up to ${dur(c.ttl)} old` : 'never expires as far as the model says';
  }
  const SRC = { stated: 'stated', estimated: 'estimated', unknown: '?' };
  // The arrow's label part: "cache 97% (estimated) · up to 5 min old", "cache ? · ..." when the hit rate is unknown.
  function label(e, es, traffic) {
    if (!e.cache) return [];
    const r = rate(e.cache, traffic), h = r.hit == null ? null : r.hit * (es && es.warm != null ? es.warm : 1);
    return [`cache ${h == null ? '?' : `${fmt(h * 100)}% (${SRC[r.source]})`} · ${age(e.cache)}`];
  }
  // Popover rows for one arrow: cached and not-cached time (the action from its caller), queries saved an hour, and the assumptions.
  function popover(e, es, traffic, act, esc) {
    if (!e || !e.cache) return '';
    const c = e.cache, r = rate(c, traffic), h = r.hit == null ? null : r.hit * (es && es.warm != null ? es.warm : 1);
    const ms = v => (v >= 1000 ? `${fmt(v / 1000, 1)} s` : `${fmt(v)} ms`);
    const rows = [`<li><b>${c.mode} cache</b>: hit rate ${h == null ? '? (unknown, run as uncached)' : `${fmt(h * 100, 1)}% ${SRC[r.source]}`}${r.hit == null ? `: ${esc(r.why)}` : r.source === 'estimated' ? ` (${esc(r.why)})` : ''}</li>`,
      `<li>Freshness: ${esc(age(c))}${c.clear ? `; cleared ${c.clear === 'on-write' ? 'when something is saved' : 'only by the ttl'}` : ''}</li>`];
    if (act && Number.isFinite(act.cachedMs)) rows.push(`<li>One call: <b>${ms(act.cachedMs)}</b> cached, <b>${ms(act.ms)}</b> not cached (the second is what scenarios are judged on)</li>`);
    if (h != null) rows.push(`<li>${fmt(traffic * h * 3600)} calls an hour saved (${fmt(traffic * (1 - h) * 3600)} an hour still reach the callee)</li>`);
    const assume = ['Requests are spread evenly over the keys and arrive at random; an entry lives for the ttl from when it was stored.'];
    if (!c.lookupDrawn && !isBrowser(c)) assume.push(`The lookup is assumed to take ${LOOKUP_MS} ms (d.cache.in is not drawn).`);
    if (c.mode === 'memory' && !c.instances) assume.push('The caller has no d.instances: one instance is assumed.');
    if (isBrowser(c)) assume.push('A screen that stays open keeps its data however old it gets; nothing is shared between people.');
    return `<ul class="pl-cache">${rows.join('')}</ul><div class="note">${assume.map(esc).join(' ')}</div>`;
  }
  // The loading chip's note on a call that can be cached: "(cached 120 ms)".
  const cachedOf = a => (a ? a.cachedMs : null);
  const chipNote = (step, t) => (Number.isFinite(step.cachedMs) && step.cachedMs < step.ms ? ` (cached ${t(step.cachedMs)})` : '');

  const m = { MODES, LOOKUP_MS, read, context, attach, rate, miss, apply, cold, coldAll, coldEdge, coldName, coldSubjects, cloneE, unknowns, known, action, cachedMs, label, popover, age, cachedOf, chipNote, ancestors, keysUsed };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
