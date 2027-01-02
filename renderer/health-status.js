/* designc desktop: health overlay, property status. Pure, no I/O, no dependencies.
   Dual-load like renderer/pathpattern.js. docs: "designc health overlay: schema and first slice".

   One computed status per (element, property), from the design model's claim plus the evidence in health.json.
   Status is never stored. Only a person creates a claim; only an executable check produces verified. */
const HealthStatus = (() => {
  const UNKNOWN = 'unknown', INFERRED = 'inferred', DECLARED = 'declared', VERIFIED = 'verified', VIOLATED = 'violated';
  const VERIFIED_MODEL = 'verified in model'; // the P model's spec monitor held on the test case the element names (d.idempotent.p)
  const NOT_APPLICABLE = 'not-applicable'; // not a sixth status: the property makes no sense here and is left off the map

  // Evidence the schema does not allow is ignored, never guessed at.
  const isStatic = e => e && e.kind === 'static' && (e.result === 'supports' || e.result === 'contradicts');
  const isCheck = e => e && e.kind === 'check' && (e.result === 'pass' || e.result === 'fail');

  /* input:
       claim            truthy when the design model claims the property (a person put it there)
       applicable       property.applicable from health.json; false -> not-applicable. Absent means applicable.
       evidence         property.evidence from health.json
       changedSince     (commit) => boolean: did any file under the element's paths change after `commit`?
                        The caller owns git; this function stays pure. Missing means "cannot tell", which counts as changed.
     A check is *fresh* when no file under the element's paths changed since its commit. A stale check, pass or fail,
     says nothing about the code as it is now, so it does not move the status.
     A contradicting static finding is not tied to freshness: the doc ties only verified to a commit. */
  /* Two proofs, one badge: declared -> verified in model -> verified in code (furthest fresh wins), violated on any fresh fail.
     Evidence says which with `proof`: 'model' (a P run; fresh while its `p_hash` is the model's current `pHash`) or anything else
     (code: fresh while no file under the element's paths changed since its `commit`, as before). A caller that passes no model
     evidence gets exactly the old answer. */
  function detail({ claim = false, applicable = true, evidence = [], changedSince, pHash } = {}) {
    const none = { status: NOT_APPLICABLE, model: 'none', code: 'none' };
    if (applicable === false) return none;
    const list = Array.isArray(evidence) ? evidence : [];
    const stale = e => !e.commit || typeof changedSince !== 'function' || changedSince(e.commit) !== false;
    const isModel = e => e.proof === 'model';
    const staleModel = e => !e.p_hash || !pHash || e.p_hash !== pHash;
    const checks = list.filter(isCheck);
    const sub = (mine, isStale) => { // 'none' no evidence, 'stale' only old evidence, else the fresh result
      if (!mine.length) return 'none';
      const fresh = mine.filter(e => !isStale(e));
      return !fresh.length ? 'stale' : fresh.some(e => e.result === 'fail') ? 'fail' : 'pass';
    };
    const model = sub(checks.filter(isModel), staleModel), code = sub(checks.filter(e => !isModel(e)), stale);
    const statics = list.filter(isStatic);

    if (!claim) return { status: statics.length ? INFERRED : UNKNOWN, model, code }; // inference never promotes itself to declared
    let status = DECLARED;
    if (model === 'fail' || code === 'fail' || statics.some(e => e.result === 'contradicts')) status = VIOLATED;
    else if (code === 'pass') status = VERIFIED;
    else if (model === 'pass') status = VERIFIED_MODEL;
    return { status, model, code };
  }
  const compute = input => detail(input).status;

  // An arrow's proof names its rel; a property proof of the element itself has none. Asking for one never returns the other.
  const sameRel = (a, b) => (!a && !b) || !!(a && b && a.from === b.from && a.to === b.to);
  // Ledger `check` events for one element property, as evidence for compute(): the latest event per proof wins (a rerun replaces the last run).
  // `element` is the elements.json id. proof: model -> p_hash; proof: code -> commit. Events with other proofs or none are not about a proof.
  function fromLedger(ledger, element, property, rel) {
    const latest = {};
    for (const e of Array.isArray(ledger) ? ledger : []) {
      if (!e || e.kind !== 'check' || e.element !== element || e.property !== property || !sameRel(e.rel, rel) || (e.proof !== 'model' && e.proof !== 'code')) continue;
      if (!latest[e.proof] || (e._ts || 0) >= (latest[e.proof]._ts || 0)) latest[e.proof] = e;
    }
    return Object.values(latest).map(e => ({ kind: 'check', by: 'ledger', result: e.outcome === 'pass' ? 'pass' : 'fail', proof: e.proof, ...(e.p_hash ? { p_hash: e.p_hash } : {}), ...(e.commit ? { commit: e.commit } : {}) }));
  }
  // The words on the badge: the plain status, except that a verified property says in what.
  const label = (status, proved = false) => (status === VERIFIED && proved ? 'verified in code' : status);

  // Code evidence is fresh by commit, and only git can say. Git is async, so the answers are fetched ahead and read here
  // synchronously: ask({commit, paths, repo}) => Promise<true|false|null> (the host's git:changedSince). One answer per
  // commit + paths + repo is kept for the session; anything not yet fetched, and null, read as "cannot tell" (stale).
  // expire() marks every answer old (HEAD may have moved): old answers still read, until load() asks again.
  const freshKey = (commit, paths, repo) => JSON.stringify([commit, [...(paths || [])].sort(), repo || null]);
  function freshness(ask) {
    const known = new Map(), pending = new Set(), old = new Set();
    const read = (commit, paths, repo) => known.get(freshKey(commit, paths, repo));
    return {
      key: freshKey,
      get: read,
      // changedSince for detail(): the commit's answer for one element's paths; not fetched yet counts as changed.
      forPaths: (paths, repo) => commit => { const v = read(commit, paths, repo); return v === undefined ? null : v; },
      // Fetch what is not known (or has expired); resolves with how many answers are new or differ, so a caller redraws only then.
      async load(items) {
        const todo = []; let changed = 0;
        for (const { commit, paths, repo } of items) {
          const k = freshKey(commit, paths, repo);
          if (!commit || !Array.isArray(paths) || !paths.length || pending.has(k) || (known.has(k) && !old.has(k))) continue;
          pending.add(k);
          todo.push(Promise.resolve().then(() => ask({ commit, paths, repo })).then(v => (v === true || v === false ? v : null), () => null)
            .then(v => { if (known.get(k) !== v || !known.has(k)) changed++; known.set(k, v); old.delete(k); pending.delete(k); }));
        }
        await Promise.all(todo);
        return changed;
      },
      expire() { for (const k of known.keys()) old.add(k); },
    };
  }

  // Applicable properties not yet verified: the headline number on the map. `statuses` is a list of compute() results.
  const unverified = statuses => statuses.filter(s => s !== NOT_APPLICABLE && s !== VERIFIED).length;

  return { compute, detail, fromLedger, freshness, label, unverified, VERIFIED_MODEL, UNKNOWN, INFERRED, DECLARED, VERIFIED, VIOLATED, NOT_APPLICABLE };
})();
if (typeof module !== 'undefined') module.exports = HealthStatus;
