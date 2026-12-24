/* designc desktop: questions that belong to an earlier build (pure, no I/O, dual-loaded like premerge.js).
   When a build stops, its open needs-decisions (ND-xxxx) stay open in the ledger. They were raised against the design that build ran on.
   Sending a design that has changed since is the answer to them, so for Send off they no longer block: they are listed as the earlier build's,
   still readable, never closed or rewritten (the ledger is append-only and nothing here writes). A question still blocks when:
     - its run is still going (run_started with no later run_ended), or
     - it was raised on the design being sent (same model revision), or
     - the ledger cannot say which design it was raised on (no run, no run record, or no handover event): unknown means keep blocking.
   The design is the model revision (`handover` events carry it: r- plus 8 hex of the model text and its included files). A re-freeze keeps the
   handover's name, so the revision is read from the latest `handover` event at or before the question, not from the name. */
const EarlierQuestions = (() => {
  const str = v => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const ts = e => (typeof e._ts === 'number' ? e._ts : typeof e.ts === 'number' ? e.ts : null);
  const runOf = nd => str(nd.run_id) || str(nd.run) || (nd.payload && typeof nd.payload === 'object' ? str(nd.payload.run_id) : '');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // The design an open question was raised on: {run, handover, revision, alive} or null when the ledger cannot say.
  function origin(nd, ledger) {
    const run = runOf(nd); if (!run) return null;
    const own = ledger.map((e, i) => ({ e, i })).filter(x => (x.e.kind === 'run_started' || x.e.kind === 'run_ended') && x.e.run === run)
      .sort((a, b) => ((ts(a.e) ?? 0) - (ts(b.e) ?? 0)) || a.i - b.i).map(x => x.e);
    if (!own.length) return null;
    const last = own[own.length - 1], handover = str(last.handover) || str(own[0].handover);
    if (!handover) return null;
    const at = ts(nd);
    const hs = ledger.map((e, i) => ({ e, i })).filter(x => x.e.kind === 'handover' && x.e.handover === handover && str(x.e.revision) && (at == null || ts(x.e) == null || ts(x.e) <= at))
      .sort((a, b) => ((ts(a.e) ?? 0) - (ts(b.e) ?? 0)) || a.i - b.i);
    if (!hs.length) return null;
    return { run, handover, revision: str(hs[hs.length - 1].e.revision), alive: last.kind === 'run_started' };
  }

  // The open needs-decisions of the ledger, split for sending the design whose model revision is `revision`:
  // {blocking: [nd], earlier: [{nd, run, handover, revision}]}.
  function split(ledger, revision) {
    const led = Array.isArray(ledger) ? ledger : [], now = str(revision), blocking = [], earlier = [];
    for (const nd of led.filter(e => e && e.kind === 'needs_decision' && e.status === 'open')) {
      const o = now ? origin(nd, led) : null;
      if (!o || o.alive || o.revision === now) blocking.push(nd); else earlier.push({ nd, run: o.run, handover: o.handover, revision: o.revision });
    }
    return { blocking, earlier };
  }

  // The gate as Send off sees it: the same gate without the `needs` clauses of earlier builds. {gate, earlier}; the very same gate object when none.
  function gateFor(g, ledger, revision) {
    if (!g || !Array.isArray(g.clauses)) return { gate: g, earlier: [] };
    const { earlier } = split(ledger, revision), drop = new Set(earlier.map(x => x.nd));
    const kept = g.clauses.filter(c => !(c.kind === 'needs' && c.needs && drop.has(c.needs)));
    if (kept.length === g.clauses.length) return { gate: g, earlier: [] };
    return { gate: { ...g, clauses: kept, ready: kept.length === 0 }, earlier };
  }

  // One plain line when Approve on PR is not offered, null when it is. s: {state (FactoryState), resent, hasPr, showApprove (checkpoint), blockers}
  function approveWhy({ state, resent, hasPr, showApprove, blockers = 0 } = {}) {
    if (state === 'building') return 'Approve on PR is not offered: a run is building this handover now.';
    if (state === 'built') return 'Approve on PR is not offered: the code is built and merged.';
    if (state === 'done') return 'Approve on PR is not offered: the change is built and merged.';
    if (!hasPr) return 'Approve on PR is not offered: no PR is recorded for this send. Send off again.';
    if (state === 'awaiting') return null;
    if (state === 'parked' || state === 'failed' || state === 'checkpoint') {
      if (resent) return state === 'checkpoint' && showApprove === false ? 'Approve on PR is not offered for this checkpoint: follow the steps above.' : null;
      return `Approve on PR is offered once you Send off again: the PR still holds the commit the stopped run used.${blockers ? ` Send off is blocked by ${plural(blockers, 'thing')}; they are listed under Send off.` : ''}`;
    }
    return null;
  }

  return { split, gateFor, approveWhy, origin };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EarlierQuestions;
