/* designc: where the Factory is with a change that was sent off (F2 H2). Pure and dual-loaded like leadtime.js: a classic script in the renderer,
   require() from Node. Read-only: it never writes the ledger.
   It reads only what the Factory really puts in the registry (pipeline.jsonl, via the run ledger projector): run_started, run_stage,
   run_ended and code_merged rows, each naming the run, and handover_closed. A checkpoint is run_ended status "parked"; the kind of
   checkpoint and the failed unit come from its `checkpoint` field ({kind, unit?, findings?}). A row from before F2 slice C has no such
   field, so the kind and unit are then read from the Factory's wording in `reason` (Checkpoint.cs), as a fallback. `code_merged`
   ({run, code_pr, registry_pr?, registry_commit?}) gives the built state its code PR. A checkpoint's resume command is the whole command
   when run_started carries `resume.args` (F2 C2), else a fallback that says "<the options of the first run>".
   derive({handover, sent, events, onMain, moved}) -> { state, label, ... }
     state: 'draft' (not sent) | 'awaiting' | 'building' | 'checkpoint' | 'parked' | 'built' | 'failed' | 'done'
     parked, checkpoint and failed also have explanation (Explain.read of run_ended.payload.explanation, or null).
     checkpoint also has kind: 'unit' | 'full_check' | 'drift' | 'replan', unit (for kind 'unit'), findings, runId, resent (sent again after it parked) */
const FactoryState = (() => {
  const str = v => (typeof v === 'string' ? v : '');
  // run_ended.payload.explanation (renderer/explain.js: a global in the renderer, a module in Node): the Factory's account of a run that did not succeed, or null.
  const explanationOf = row => (typeof Explain !== 'undefined' ? Explain : require('./explain.js')).read(row && row.payload && row.payload.explanation);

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

  // run_ended.checkpoint, when it is well formed. The Factory's findings are its whole message, so the "Next: ..." advice is dropped here
  // (the pane says what to do itself), as the text fallback does.
  function fromField(cp) {
    if (!cp || typeof cp !== 'object' || !/^(unit|full_check|drift|replan)$/.test(cp.kind)) return null;
    const findings = str(cp.findings).replace(/\. Next: [\s\S]*$/, '');
    return { kind: cp.kind, ...(str(cp.unit) ? { unit: cp.unit } : {}), findings };
  }

  // Rows of this handover, oldest first. A row names the handover itself, or only its run (a later run_stage).
  function rowsOf(handover, events) {
    const list = (events || []).map((e, i) => ({ e, i })).filter(x => x.e && typeof x.e === 'object');
    const runs = new Set(list.filter(x => x.e.kind === 'run_started' && x.e.handover === handover && str(x.e.run)).map(x => x.e.run));
    return list.filter(x => (x.e.handover === handover && /^(run_started|run_stage|run_ended|handover_closed)$/.test(x.e.kind)) || (runs.has(x.e.run) && /^(run_stage|run_ended|code_merged)$/.test(x.e.kind)))
      .sort((a, b) => ((Number.isFinite(a.e._ts) && Number.isFinite(b.e._ts) && a.e._ts !== b.e._ts) ? a.e._ts - b.e._ts : a.i - b.i)).map(x => x.e);
  }

  // An arg with a space or a quote is wrapped in single quotes (a single quote inside is written '\'' ).
  const shellQuote = a => (/[\s'"]/.test(a) ? `'${a.replace(/'/g, `'\\''`)}'` : a);
  // PowerShell (the work shell on Windows): single quotes around an arg with whitespace or a character it treats specially; an inner ' is doubled.
  const pwshQuote = a => (/[\s'"`$;&|(){}<>,@#]/.test(a) ? `'${a.replace(/'/g, "''")}'` : a);

  // The `run` command line the Factory recorded on the run's run_started (resume.args), or null (older rows, a malformed field).
  function resumeArgsOf(rows, runId) {
    const start = [...rows].reverse().find(e => e.kind === 'run_started' && e.run === runId && e.resume && Array.isArray(e.resume.args));
    const a = start && start.resume.args;
    return a && a.length && a.every(x => typeof x === 'string') ? a : null;
  }

  // The whole resume command when the Factory recorded the first run's options; else the fallback text with a placeholder.
  function resumeCommand(runId, args, platform) {
    const quote = platform === 'win32' ? pwshQuote : shellQuote;
    return args ? `dotnet run --project src/Factory.S2 -- ${args.map(quote).join(' ')}`
      : `dotnet run --project src/Factory.S2 -- run <the options of the first run> --run-id ${runId}`;
  }

  function derive({ handover, sent, events, onMain, moved, lastSentTs, platform } = {}) {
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
    if (last.status === 'succeeded') {
      const cm = [...rows].reverse().find(e => e.kind === 'code_merged' && e.run === runId);
      return { state: 'built', label: 'Built: the code is merged; the registry PR is still to complete', runId, ...(cm ? { codePr: str(cm.code_pr), registryPr: str(cm.registry_pr), registryCommit: str(cm.registry_commit) } : {}) };
    }
    if (last.status === 'parked') {
      const k = fromField(last.checkpoint) || classifyPark(last.reason);
      if (k) return { state: 'checkpoint', label: k.kind === 'drift' ? 'Checkpoint: main moved' : 'Checkpoint', ...k, runId, resent, reason: str(last.reason), resume: resumeCommand(runId, resumeArgsOf(rows, runId), platform), explanation: explanationOf(last) };
      return { state: 'parked', label: 'Parked', runId, resent, reason: str(last.reason), explanation: explanationOf(last) };
    }
    return { state: 'failed', label: `Run ${str(last.status) || 'ended'}`, runId, resent, reason: str(last.reason), explanation: explanationOf(last) };
  }

  return { derive, classifyPark, rowsOf, resumeCommand };
})();
if (typeof module !== 'undefined') module.exports = FactoryState;
