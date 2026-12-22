/* designc: what happened to a run that did not succeed (Debug in Build, D2 and D3). Pure and dual-loaded like factorystate.js: a classic
   script in the renderer, require() from Node (ledger.js, headless/index.js, tests). Read-only: it shows what the Factory worked out and never
   works anything out itself.
   The Factory writes `payload.explanation` on a run_ended row of a run that did not succeed: {version, cause, fix_in, summary, task?, evidence[],
   next[], timeline[{ts, text}], files[]}. Older rows have none. Everything in it is untrusted text (it can quote model output): callers render
   it as text only. read() never throws and never drops a row: a missing or malformed explanation is null, an unknown cause or fix_in is kept
   as written (fix_in 'unknown' for the advice), an unknown version is read the same way and flagged.
   read(payloadExplanation) -> {version, cause, fix_in, summary, task, evidence, next, timeline, files, newer} | null
   report(run) -> plain text; listText(runs) / explainText(runs, id) -> what the agent tools answer. `run` is a Ledger.liveRuns row. */
const Explain = (() => {
  const FIX_IN = ['factory', 'design', 'code', 'setup', 'unknown'];
  const WHO = {
    factory: 'The Factory. Your design is not the problem.',
    design: 'The design. Fix it, then send the change off again.',
    code: 'The code the Factory built.',
    setup: 'The setup on this machine.',
    unknown: 'Not clear yet. Read the evidence.',
  };
  // A running run with no news for this long is called silent (it may have been killed).
  const SILENT_MS = 10 * 60 * 1000;
  const MAX = { text: 600, list: 30, timeline: 60, files: 10 };

  const clip = (v, n = MAX.text) => { const s = String(v).replace(/\r/g, ''); return s.length > n ? s.slice(0, n) + '…' : s; };
  const strs = (v, n = MAX.list) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).slice(0, n).map(x => clip(x)) : []);

  function read(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const summary = typeof x.summary === 'string' ? x.summary.trim() : '';
    if (!summary) return null;
    const version = Number.isFinite(x.version) ? x.version : null;
    const timeline = Array.isArray(x.timeline) ? x.timeline.filter(t => t && typeof t === 'object' && typeof t.text === 'string').slice(0, MAX.timeline).map(t => ({ ts: Number.isFinite(t.ts) ? t.ts : null, text: clip(t.text, 300) })) : [];
    return {
      version, newer: version !== null && version > 1,
      cause: typeof x.cause === 'string' && x.cause ? clip(x.cause, 60) : 'unknown',
      fix_in: FIX_IN.includes(x.fix_in) ? x.fix_in : 'unknown',
      summary: clip(summary, 800),
      task: typeof x.task === 'string' && x.task ? clip(x.task, 80) : null,
      evidence: strs(x.evidence), next: strs(x.next), timeline, files: strs(x.files, MAX.files),
    };
  }

  const who = fixIn => WHO[FIX_IN.includes(fixIn) ? fixIn : 'unknown'];
  const stamp = ts => (Number.isFinite(ts) ? new Date(ts).toISOString().slice(11, 19) : '--:--:--');
  const minutes = ms => Math.max(1, Math.round(ms / 60000));

  // How long a running run has been quiet, in whole minutes, or null when it is not silent. `news` is the latest row about it.
  function silentFor(run, now = Date.now()) {
    if (!run || run.status !== 'running' || !Number.isFinite(run.news)) return null;
    const quiet = now - run.news;
    return quiet >= SILENT_MS ? minutes(quiet) : null;
  }

  const ended = run => run && run.status !== 'running' && run.status !== 'succeeded';

  function report(run, now = Date.now()) {
    if (!run) return '';
    const x = run.explanation;
    const out = [`Run ${run.run} (handover ${run.handover}): ${run.status}`];
    if (!x) {
      if (run.reason) out.push(`Reason: ${run.reason}`);
      const q = silentFor(run, now);
      if (q) out.push(`No update for ${q} min. The run may have stopped without saying so.`);
      if (ended(run) && !run.reason) out.push('The pipeline gave no reason.');
      if (ended(run)) out.push('This row carries no explanation from the Factory, so the reason above is all there is.');
      return out.join('\n');
    }
    out.push('', `What happened: ${x.summary}`);
    if (x.task) out.push(`Task: ${x.task}`);
    out.push(`Cause: ${x.cause}`, `Who has to fix it: ${who(x.fix_in)}`);
    if (x.newer) out.push('(This explanation is from a newer Factory than designc knows; some of it may be missing.)');
    if (x.next.length) out.push('', 'What to do:', ...x.next.map((t, i) => `${i + 1}. ${t}`));
    if (x.evidence.length) out.push('', 'Evidence:', ...x.evidence.map(t => `- ${t}`));
    if (x.timeline.length) out.push('', 'Timeline:', ...x.timeline.map(t => `- ${stamp(t.ts)} ${t.text}`));
    if (x.files.length) out.push('', 'Log files (in the code repo):', ...x.files.map(t => `- ${t}`));
    return out.join('\n');
  }

  const first = (runs, f) => (runs || []).find(f) || null;
  // What list_runs answers: newest first, a few lines each.
  function listText(runs, now = Date.now()) {
    if (!runs || !runs.length) return 'No runs yet. The Factory writes run_started and run_ended rows to the registry ledger when it builds.';
    return JSON.stringify(runs.slice(0, 20).map(r => {
      const q = silentFor(r, now);
      return {
        run: r.run, handover: r.handover, status: r.status, started: Number.isFinite(r.started) ? new Date(r.started).toISOString() : null,
        ended: Number.isFinite(r.ended) ? new Date(r.ended).toISOString() : null,
        ...(r.reason ? { reason: clip(r.reason, 300) } : {}),
        ...(r.explanation ? { cause: r.explanation.cause, fix_in: r.explanation.fix_in, summary: r.explanation.summary } : {}),
        ...(q ? { no_update_for_min: q } : {}),
        explain_run: ended(r) || !!q,
      };
    }));
  }
  // What explain_run answers: the report of the named run, else the latest one that did not succeed, else the latest.
  function explainText(runs, id, now = Date.now()) {
    if (!runs || !runs.length) return 'No runs yet. The Factory writes run_started and run_ended rows to the registry ledger when it builds.';
    const run = id ? first(runs, r => r.run === id) : (first(runs, r => ended(r) || silentFor(r, now)) || runs[0]);
    if (!run) return `No run ${id}. Call list_runs to see the run ids.`;
    return report(run, now);
  }

  // Whether the Factory can resume the run. Decided by `cause`, never by parsing text: these four need a NEW run id
  // (the same id does not retry an abandoned task). Any other cause, an unknown one, or no explanation: resume as before.
  const NEW_RUN = ['scope_reverted', 'tool_format', 'reply_cut_off', 'no_progress'];
  function resumable(x) { return !(x && NEW_RUN.indexOf(x.cause) >= 0); }
  // What the change pane shows at a checkpoint (plain text; the pane escapes it). `kind` is the checkpoint kind (unit, full_check, drift, replan).
  // Without an explanation it is exactly the old advice. With one, the design route is the advice only when fix_in is design;
  // for code and unknown it stays as a second option; for factory and setup it is not shown.
  function checkpointPlan({ x, kind, branch, handover, runId }) {
    const designFix = !x || x.fix_in === 'design';
    const showResume = resumable(x);
    const steps = !designFix ? x.next.slice()
      : kind === 'drift' ? ['Bring in main (the button below).', 'Send off again, so the same PR carries the merge.']
      : [`Fix the design on ${branch}, then Send off again (the same PR and handover ${handover} are updated).`];
    const n = steps.length;
    const tail = designFix ? ` ${n + 1}. Approve the new commit on the PR.${showResume ? ` ${n + 2}. Resume the Factory run ${runId}:` : ''}`
      : showResume ? ` The command to resume the Factory run ${runId}:` : '';
    const altDesign = !designFix && (x.fix_in === 'code' || x.fix_in === 'unknown')
      ? `If the design is what is wrong: fix it on ${branch}, Send off again, then approve the new commit on the PR.` : null;
    return { designFix, steps, tail, showResume, showApprove: designFix || !!altDesign, altDesign };
  }
  return { read, resumable, checkpointPlan, NEW_RUN, who, report, listText, explainText, silentFor, ended, SILENT_MS, FIX_IN };
})();
if (typeof module !== 'undefined') module.exports = Explain;
