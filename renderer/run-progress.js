/* designc desktop: what one task of a live Factory run is doing, for the Build view's Runs block. Pure, no I/O. Dual-load
   like renderer/health-overlay.js. Input is a task from Ledger.liveRuns (its `progress` is the pipeline's, see the `task`
   kind's progress_shape in renderer/ledger.js). A task without progress (an older pipeline) gets its status only. */
const RunProgress = (() => {
  const STATE = { ready: 'waiting for a turn', running: 'working', verifying: 'running the tests', reviewing: 'in review', blocked: 'blocked', passed: 'passed', failed: 'failed', stopped: 'stopped' };
  const PHASE = { tests: 'writing tests', implementing: 'implementing' };

  // "4m 05s", "1h 12m", "38s". null for no time.
  function span(ms) {
    if (ms == null || !Number.isFinite(ms)) return null;
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60), h = Math.floor(m / 60);
    return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m ${String(s % 60).padStart(2, '0')}s`;
  }

  // {n, max, pct, near}: a count against its budget. near: 80% or more of the budget used, worth a look.
  function budget(n, max) {
    if (!Number.isInteger(n)) return null;
    if (!Number.isInteger(max) || max <= 0) return { n, max: null, pct: null, near: false };
    const pct = Math.min(100, Math.round((n / max) * 100));
    return { n, max, pct, near: pct >= 80 };
  }

  function describe(task, now = Date.now()) {
    const p = task.progress || null;
    const live = task.status === 'running';
    const state = p && !['stopped'].includes(task.status) ? p.state : task.status;
    const out = {
      state,
      label: STATE[state] || state,
      phase: p && p.phase && live ? PHASE[p.phase] || p.phase : null,
      turns: p ? budget(p.turns, p.max_turns) : null,
      verify: p ? budget(p.verify_attempts, p.max_verify_attempts) : null,
      review: p ? budget(p.review_rounds, p.max_review_rounds) : null,
      findings: p && Number.isInteger(p.open_findings) && p.open_findings > 0 ? p.open_findings : 0,
      elapsed: task.started != null ? span(live ? now - task.started : task.elapsed) : null,
      started: task.started != null ? task.started : null,
      live,
    };
    // What to read first when a task is in trouble: out of turns, out of test runs, or review keeps sending it back.
    const warn = [];
    if (live && out.turns && out.turns.near) warn.push(`${out.turns.n} of ${out.turns.max} turns used`);
    if (live && out.verify && out.verify.near) warn.push(`${out.verify.n} of ${out.verify.max} test runs used`);
    if (out.findings) warn.push(`${out.findings} open review ${out.findings === 1 ? 'finding' : 'findings'}`);
    out.warning = warn.length ? warn.join(', ') : null;
    return out;
  }

  // One line per run for the head: how many tasks are in each live state, e.g. "2 working, 1 in review, 3 passed".
  function tally(tasks) {
    const order = ['running', 'verifying', 'reviewing', 'ready', 'blocked', 'failed', 'stopped', 'passed'];
    const by = {};
    for (const t of tasks) { const s = t.progress && t.status === 'running' ? t.progress.state : t.status; by[s] = (by[s] || 0) + 1; }
    return order.filter(s => by[s]).map(s => `${by[s]} ${STATE[s]}`).concat(Object.keys(by).filter(s => !order.includes(s)).map(s => `${by[s]} ${s}`)).join(', ');
  }

  return { describe, tally, span, budget };
})();
if (typeof module !== 'undefined') module.exports = RunProgress;
