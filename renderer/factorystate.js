/* designc: where the Factory is with a change that was sent off (F2 H2). Pure and dual-loaded like leadtime.js: a classic script in the renderer,
   require() from Node. Read-only: it never writes the ledger.
   It reads only what the Factory really puts in the registry (pipeline.jsonl, via the run ledger projector): run_started, run_stage and
   run_ended rows, each naming the run and the handover, and handover_closed. A checkpoint is projected as run_ended status "parked" whose
   reason is the Factory's own message; the kind of checkpoint and the failed unit are read from that wording (Checkpoint.cs), because no
   row carries them as fields. The Factory's run-ledger-only rows (checkpoint, registry_approved, code_merged, registry_checked) are not
   in the registry, so they are not used.
   derive({handover, sent, events, onMain, moved}) -> { state, label, ... }
     state: 'draft' (not sent) | 'awaiting' | 'building' | 'checkpoint' | 'parked' | 'built' | 'failed' | 'done'
     checkpoint also has kind: 'unit' | 'full_check' | 'drift' | 'replan', unit (for kind 'unit'), findings, runId, resent (sent again after it parked) */
const FactoryState = (() => {
  const str = v => (typeof v === 'string' ? v : '');

  // The Factory's wording (Checkpoint.cs UnitMessage, FullCheckMessage, DriftMessage, PlanMessage). First match wins.
  function classifyPark(reason) {
    const r = str(reason).trim();
    let m;
    if ((m = /^unit (\S+) failed its gates \(([\s\S]*?)\)\. Earlier units stay on /.exec(r)) || (m = /^unit (\S+) failed its gates \(([\s\S]*)\)/.exec(r))) return { kind: 'unit', unit: m[1], findings: m[2] };
    if ((m = /^the full check of the units built so far against the re-approved design \S+ failed \(([\s\S]*?)\)\. Next:/.exec(r))) return { kind: 'full_check', findings: m[1] };
    if (/^registry main has moved since this design was approved/.test(r)) return { kind: 'drift', findings: r.replace(/\. Next: [\s\S]*$/, '') };
    if (/^the design change needs a re-plan:/.test(r)) return { kind: 'replan', findings: r.replace(/^the design change needs a re-plan: /, '').replace(/\. Built units are not rebuilt[\s\S]*$/, '') };
    return null;
  }

  // Rows of this handover, oldest first. A row names the handover itself, or only its run (a later run_stage).
  function rowsOf(handover, events) {
    const list = (events || []).map((e, i) => ({ e, i })).filter(x => x.e && typeof x.e === 'object');
    const runs = new Set(list.filter(x => x.e.kind === 'run_started' && x.e.handover === handover && str(x.e.run)).map(x => x.e.run));
    return list.filter(x => (x.e.handover === handover && /^(run_started|run_stage|run_ended|handover_closed)$/.test(x.e.kind)) || (runs.has(x.e.run) && /^(run_stage|run_ended)$/.test(x.e.kind)))
      .sort((a, b) => ((Number.isFinite(a.e._ts) && Number.isFinite(b.e._ts) && a.e._ts !== b.e._ts) ? a.e._ts - b.e._ts : a.i - b.i)).map(x => x.e);
  }

  function resumeCommand(runId) { return `dotnet run --project src/Factory.S2 -- run <the options of the first run> --run-id ${runId}`; }

  function derive({ handover, sent, events, onMain, moved, lastSentTs } = {}) {
    if (!sent) return { state: 'draft', label: 'Not sent off yet' };
    const rows = handover ? rowsOf(handover, events) : [];
    const closed = rows.some(e => e.kind === 'handover_closed');
    if (onMain || closed) return { state: 'done', label: 'Done: registry main holds this design', how: onMain ? 'handover on main' : 'handover_closed' };
    const marks = rows.filter(e => e.kind === 'run_started' || e.kind === 'run_ended');
    const last = marks[marks.length - 1];
    if (!last) return { state: 'awaiting', label: 'Sent, awaiting build' };
    const runId = str(last.run);
    if (last.kind === 'run_started') {
      const stage = [...rows].reverse().find(e => e.kind === 'run_stage' && e.run === runId && (!Number.isFinite(e._ts) || !Number.isFinite(last._ts) || e._ts >= last._ts));
      return { state: 'building', label: 'Building', runId, stage: stage ? str(stage.stage) : null, detail: stage ? str(stage.detail) : '' };
    }
    const resent = Number.isFinite(lastSentTs) && Number.isFinite(last._ts) && lastSentTs > last._ts;
    if (last.status === 'succeeded') return { state: 'built', label: 'Built: the code is merged; the registry PR is still to complete', runId };
    if (last.status === 'parked') {
      const k = classifyPark(last.reason);
      if (k) return { state: 'checkpoint', label: k.kind === 'drift' ? 'Checkpoint: main moved' : 'Checkpoint', ...k, runId, resent, reason: str(last.reason), resume: resumeCommand(runId) };
      return { state: 'parked', label: 'Parked', runId, reason: str(last.reason) };
    }
    return { state: 'failed', label: `Run ${str(last.status) || 'ended'}`, runId, reason: str(last.reason) };
  }

  return { derive, classifyPark, rowsOf, resumeCommand };
})();
if (typeof module !== 'undefined') module.exports = FactoryState;
