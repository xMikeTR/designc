/* designc: lead time per requirement (R3, plans/lead-time.md). Where does the time go between a requirement and its built work?
   Pure and dual-loaded like parityscore.js: a classic script in the renderer, require() from Node. Advisory: read-only, never a
   gate input, never written to the ledger. Only facts already recorded are used; a stage with no source for a requirement is null.
   Stages, in order, and where each timestamp comes from:
     created   git: first commit of requirements/<id>.yaml            (input git.created[id], epoch ms)
     model     git: first commit under model/ at or after created      (input git.model, a list of epoch ms; approximate, it does not
                                                                        check that the commit names this requirement's elements)
     accepted  git: first commit of an acceptance file naming it       (input git.accepted[id])
     ready     ledger: first `gate` event with ready true from accepted (else created) to frozen  (project-wide gate, a proxy: no
                                                                        per-requirement "Start work passed" event is recorded)
     frozen    ledger: first `handover` event with `item` naming one of the requirement's work items, or (a change sent off) with `units`
               naming one of them or the requirement itself; units are bare ids, a change unit being a requirement or an item
               (change.js), so both kinds link. A unit of another kind cannot exist. Its run_ended, item_done and item_gate rows
               are keyed by the same handover id and work item id, so they follow
     ended     ledger: first `run_ended` status succeeded for a run of one of those handovers
     built     ledger: `item_done` of the requirement's work items (the latest, once every repo item of it is done)
   Loops (time lost to going round again):
     ready   gate flipped from ready to not ready (project-wide, after the first ready), plus `item_recheck` stale:true on its items
     runs    run_ended failed, cancelled or parked for its handovers, before the first success
     gates   `item_gate` outcome fail for its items
   Elapsed per stage is from the previous stage that has a time (clamped at 0); total is created to built, else to the latest stage,
   else from the earliest stage when created is unknown. */
const LeadTime = (() => {
  const W = typeof Work !== 'undefined' ? Work : require('./work.js');

  const STAGES = [['created', 'Created'], ['model', 'First model edit'], ['accepted', 'Accepted'], ['ready', 'Ready'], ['frozen', 'Frozen'], ['ended', 'Run ended'], ['built', 'Built']];
  const list = v => (Array.isArray(v) ? v : []);
  const ts = e => (typeof e._ts === 'number' ? e._ts : typeof e.ts === 'number' ? e.ts : null);
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  const min = xs => (xs.length ? Math.min(...xs) : null);
  const median = xs => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function compute({ events, requirements, workItems, git } = {}) {
    const ev = list(events).filter(e => e && e.sample !== true && ts(e) != null).sort((a, b) => ts(a) - ts(b));
    const g = git || {};
    const gates = ev.filter(e => e.kind === 'gate');
    const rows = [];
    for (const r of list(requirements)) {
      if (!r || r.id == null) continue;
      const id = r.id;
      const items = list(workItems).filter(i => i && i.id != null && W.reqs(i).includes(id));
      const ids = new Set(items.map(i => i.id));
      const at = Object.fromEntries(STAGES.map(([k]) => [k, null]));
      at.created = num(g.created && g.created[id]);
      // The model and gate facts are project-wide, so they attach only to a requirement with its own anchor (created, accepted, or a work item).
      at.model = at.created == null ? null : min(list(g.model).filter(t => num(t) != null && t >= at.created));
      at.accepted = num(g.accepted && g.accepted[id]);
      const from = at.accepted != null ? at.accepted : at.created;
      const frozenEv = ev.filter(e => e.kind === 'handover' && (ids.has(e.item) || list(e.units).some(u => ids.has(u) || String(u) === String(id))));
      at.frozen = frozenEv.length ? ts(frozenEv[0]) : null;
      const anchored = from != null || items.length > 0;
      const firstReady = anchored ? gates.find(e => e.ready === true && (from == null || ts(e) >= from) && (at.frozen == null || ts(e) <= at.frozen)) : null;
      at.ready = firstReady ? ts(firstReady) : null;
      const hand = new Set(frozenEv.map(e => e.handover));
      const ends = ev.filter(e => e.kind === 'run_ended' && hand.has(e.handover));
      const win = ends.find(e => e.status === 'succeeded');
      at.ended = win ? ts(win) : null;
      const done = ev.filter(e => e.kind === 'item_done' && ids.has(e.item));
      const repoItems = items.filter(i => W.isRepo(i));
      const all = (repoItems.length ? repoItems : items).every(i => done.some(d => d.item === i.id));
      at.built = items.length > 0 && all ? Math.max(...done.map(ts)) : null;

      // Loops.
      let flips = 0;
      if (at.ready != null) {
        const end = at.frozen != null ? at.frozen : Infinity;
        let prev = true;
        for (const e of gates) { if (ts(e) <= at.ready || ts(e) > end) continue; if (prev && e.ready === false) flips++; prev = e.ready === true; }
      }
      flips += ev.filter(e => e.kind === 'item_recheck' && ids.has(e.item) && e.stale === true).length;
      const cut = win ? ts(win) : Infinity;
      const runs = ends.filter(e => ['failed', 'cancelled', 'parked'].includes(e.status) && ts(e) <= cut).length;
      const gatesFailed = ev.filter(e => e.kind === 'item_gate' && ids.has(e.item) && e.outcome === 'fail').length;
      const loops = { ready: flips, runs, gates: gatesFailed, total: flips + runs + gatesFailed };

      // Elapsed per stage from the previous stage with a time.
      const since = Object.fromEntries(STAGES.map(([k]) => [k, null]));
      let prev = null;
      for (const [k] of STAGES) { if (at[k] == null) continue; if (prev != null) since[k] = Math.max(0, at[k] - prev); prev = at[k]; }
      const known = STAGES.map(([k]) => at[k]).filter(t => t != null);
      const start = at.created != null ? at.created : min(known);
      const stop = at.built != null ? at.built : known.length ? Math.max(...known) : null;
      const total = known.length > 1 && start != null && stop != null ? Math.max(0, stop - start) : null;
      rows.push({ id, title: r.title || '', at, since, total, built: at.built != null, loops });
    }
    rows.sort((a, b) => (a.total == null) - (b.total == null) || (b.total || 0) - (a.total || 0) || String(a.id).localeCompare(String(b.id)));

    const totals = rows.map(r => r.total).filter(t => t != null);
    const stageMedians = {};
    for (const [k] of STAGES) { const m = median(rows.map(r => r.since[k]).filter(t => t != null)); if (m != null) stageMedians[k] = m; }
    const big = Object.entries(stageMedians).filter(([k]) => k !== 'created').sort((a, b) => b[1] - a[1])[0];
    const missing = STAGES.map(([k]) => k).filter(k => rows.length && rows.every(r => r.at[k] == null));
    return { rows, summary: { n: rows.length, measured: totals.length, medianTotal: median(totals), stageMedians, biggest: big ? { stage: big[0], ms: big[1] } : null, medianLoops: median(rows.map(r => r.loops.total)) }, missing };
  }

  // 3h, 2.5d; under an hour is "<1h"; null is a dash.
  function fmt(ms) {
    if (ms == null) return '—';
    const h = ms / 3600000;
    if (h < 1) return '<1h';
    if (h < 48) return `${Math.round(h * 10) / 10}h`;
    return `${Math.round(h / 2.4) / 10}d`;
  }

  function summaryLine(s) {
    if (!s.n) return 'No requirements yet.';
    if (!s.measured) return `${s.n} requirement${s.n === 1 ? '' : 's'}, none with two recorded stages yet.`;
    const lab = k => (STAGES.find(x => x[0] === k) || [0, k])[1].toLowerCase();
    return `Median ${fmt(s.medianTotal)} from requirement to the last recorded stage over ${s.measured} of ${s.n}${s.biggest ? `; most of it goes to "${lab(s.biggest.stage)}" (median ${fmt(s.biggest.ms)})` : ''}; median loops ${s.medianLoops == null ? 0 : s.medianLoops}.`;
  }

  return { STAGES, compute, fmt, summaryLine, median };
})();
if (typeof module !== 'undefined') module.exports = LeadTime;
