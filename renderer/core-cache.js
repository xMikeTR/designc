// ===== designc core: DC017 Cache =====
// Part of Core, split out like core-double-start.js. Dual-loaded: a classic script in the renderer and required by core.js under Node.
// It registers one rule through Core.registerRules. Pure: it reads d.cache* off the relationships, no engine runs.
(Core => {
  const { get, structural, D, interaction } = Core._shared;
  const MODES = ['memory', 'shared', 'browser'];
  const cached = r => MODES.includes(get(r, 'd.cache'));
  const writes = r => String(get(r, 'd.writes') || '').trim() !== '';
  // Every relationship reachable downstream of an element, through non-structural arrows.
  function downstream(m, id) {
    const seen = new Set([id]), queue = [id], out = [];
    while (queue.length) {
      const cur = queue.shift();
      for (const r of m.rels) if (r.src === cur && !structural(m, r)) { out.push(r); if (!seen.has(r.dst)) { seen.add(r.dst); queue.push(r.dst); } }
    }
    return out;
  }
  // A browser cache in front of a shared one, where something writes to the store behind them and nothing says what empties them.
  function twoLayerWrite(m, r) {
    if (get(r, 'd.cache') !== 'browser' || get(r, 'd.cache.clear')) return null;
    for (const inner of downstream(m, r.dst).filter(x => get(x, 'd.cache') === 'shared' && !get(x, 'd.cache.clear'))) {
      const w = m.rels.find(y => y.dst === inner.dst && writes(y));
      if (w) return w;
    }
    return null;
  }
  function one(m, r) {
    const out = [], at = m.locRel(r), mode = get(r, 'd.cache');
    if (writes(r) || interaction(r) === 'async') out.push(D('DC017', 'warning', `a ${mode} cache on ${writes(r) ? 'an arrow that writes' : 'an async arrow'} answers from memory what should reach the callee`, at, { hint: 'cache the read arrow; leave writes and async messages uncached' }));
    const keepsFor = mode === 'browser' ? get(r, 'd.cache.keep') : get(r, 'd.cache.ttl');
    if (keepsFor == null || keepsFor === '') out.push(D('DC017', 'warning', `the ${mode} cache has no ${mode === 'browser' ? 'd.cache.keep' : 'd.cache.ttl'}, so nothing says how old an answer can be`, at, { hint: `set ${mode === 'browser' ? 'd.cache.keep' : 'd.cache.ttl'} in seconds` }));
    const w = twoLayerWrite(m, r);
    if (w) out.push(D('DC017', 'warning', `the browser cache sits in front of a shared cache and ${m.elements.get(w.src).name} writes behind them, with no d.cache.clear: a person can keep seeing the old answer`, at, { hint: 'set d.cache.clear: on-write or ttl-only on the cache arrows, so the design says what empties them' }));
    return out;
  }

  Core.registerRules([{ code: 'DC017', title: 'Cache', source: 'Mike caching brief 2027-01-01 (concept, not yet incident-backed)',
    doc: 'A cache (d.cache: memory, shared or browser) on a relationship that writes or is async, a cache with no d.cache.ttl (d.cache.keep for a browser cache), and a browser cache in front of a shared cache where a write reaches the same store and nothing sets d.cache.clear. Play reads the same properties to work out the hit rate.',
    fn: m => m.rels.filter(cached).flatMap(r => one(m, r)) }]);
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
