// ===== designc core: DC016 Double start =====
// Part of Core, split out like core-refs.js. Dual-loaded: a classic script in the renderer (after core-refs.js) and required by core.js under Node.
// It registers one rule through Core.registerRules, so the rule set and check() are unchanged.
(Core => {
  const { get, structural, D, interaction } = Core._shared;
  const MMod = typeof require === 'function' && typeof module === 'object' ? require('./metamodel.js') : Metamodel;
  const KD = () => (typeof require === 'function' && typeof module === 'object' ? require('./runtime/kinds.js') : RuntimeKinds); // lazy: the renderer loads kinds.js after core.js

  // The elements Play runs as a long job: the runtime's own inference (explicit d.kind, or the metamodel's pattern), not fed by an async call. No engine runs.
  function jobIds(m) {
    const K = KD(), kinds = K.fromMetamodel({ KINDS: MMod.load().KINDS });
    if (!kinds.has('job')) return new Set();
    const asyncIn = new Set(m.rels.filter(r => interaction(r) === 'async').map(r => r.dst));
    return new Set([...m.elements.values()].filter(e => K.infer(kinds, e, { get, fed: asyncIn.has(e.id) })[0] === 'job').map(e => e.id));
  }
  const guarded = o => get(o, 'd.idempotent') === 'yes' || get(o, 'd.guard') === 'single-run';
  // The persons that are the element, or have a path of non-structural relationships to it.
  function personsReaching(m, id) {
    const seen = new Set([id]), queue = [id], people = [];
    while (queue.length) {
      const cur = queue.shift(), e = m.elements.get(cur);
      if (e.kind === 'person') people.push(e);
      for (const r of m.rels) if (r.dst === cur && !seen.has(r.src) && !structural(m, r)) { seen.add(r.src); queue.push(r.src); }
    }
    return people;
  }

  Core.registerRules([{ code: 'DC016', title: 'Double start', source: 'Mike job riff 2027-01-01 (concept, not yet incident-backed)',
    doc: 'A relationship into a long job starts it. When more than one person (a role such as Clerk stands for many people) can reach that start, two of them can start the same job for the same item, unless the job or the starting relationship declares d.idempotent: yes or d.guard: single-run. Whether a second start is rejected, attached to the running job or queued is a design choice; proof of it belongs in the P model (d.idempotent.p).',
    fn(m) {
      const out = [], jobs = jobIds(m);
      for (const r of m.rels) {
        if (!jobs.has(r.dst) || interaction(r) === 'async' || structural(m, r)) continue;
        const job = m.elements.get(r.dst);
        if (guarded(r) || guarded(job)) continue;
        const people = personsReaching(m, r.src);
        if (!people.length) continue;
        const more = people.length > 1 ? ` and ${people.length - 1} more` : '';
        out.push(D('DC016', 'warning', `two ${people[0].name}s${more} can start "${job.name}" for the same item`, m.locRel(r), { hint: 'set d.idempotent: yes with d.idempotency.key (e.g. the work item id), or a single-run guard (d.guard: single-run)' }));
      }
      return out;
    } }]);
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
