/* designc desktop: questions that belong to an earlier build (pure, no I/O, dual-loaded like premerge.js).
   When a build stops, its open needs-decisions (ND-xxxx) stay open in the ledger. They were raised against the design that build ran on.
   Sending a design that has changed since is the answer to them, so for Send off they no longer block: they are listed as the earlier build's,
   still readable, never closed or rewritten (the ledger is append-only and nothing here writes). A question still blocks when:
     - its run is still going (run_started with no later run_ended), or
     - the ledger cannot say which design it was raised on (no run, no run record, or no handover event), or
     - the design being sent is the same as the one it was raised on, or cannot be shown to differ (the earlier handover cannot be read).
   "The same design" is judged on what the handover carries, not on the model text alone (judge, below). The reads (the earlier handover.yaml from
   git, the handover.yaml a freeze would write now) belong to the caller (earlier-inputs.js); this file only compares the two texts.
   COMPARED: the `path` + `hash` of every file in the `files:` list of the two handover.yaml texts that is a design input: model and includes,
     requirements, decisions, evals, scenarios, acceptance criteria, tokens, behaviour, vocabulary, ui specs, previews, component pack, domain packs,
     contracts, features. A change to any of them is a changed design.
   (invariants.json is a design input: invariants.yaml is not copied, so it is the only record of the rules.)
   IGNORED: the header lines (id, created, by, revision: they say who/when/which name, not what), and every GENERATED file (isGenerated): designc
     derives them from the inputs above, so a generator upgrade with the same inputs is not a changed design.
   The revision (r- plus 8 hex) is read only to short-cut: a different model text is a changed design with no reads. The `handover` ledger events
   store it without the `r-` that handover.yaml has, so both go through normRev. */
const EarlierQuestions = (() => {
  const str = v => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const ts = e => (typeof e._ts === 'number' ? e._ts : typeof e.ts === 'number' ? e.ts : null);
  const runOf = nd => str(nd.run_id) || str(nd.run) || (nd.payload && typeof nd.payload === 'object' ? str(nd.payload.run_id) : '');
  // The one place revision strings are made comparable: the ledger stores 7de46471, handover.yaml has r-7de46471.
  const normRev = v => str(v).replace(/^r-/i, '').toLowerCase();
  // The one place that says which frozen files designc generates (not design inputs). A test keeps it in step with core-handover.js.
  const GENERATED_NAMES = new Set(['elements.json', 'BUILD.md', 'dependencies.json', 'relationships.json', 'events.json', 'tests.json', 'landing.json', 'evidence.json', 'agents.json', 'acceptance-checks.json', 'domain.json', 'ui.json', 'scenarios.json']);
  const GENERATED_PREFIXES = ['tests/acceptance/', 'references/', 'ui-contract/tests/'];
  const isGenerated = p => GENERATED_NAMES.has(String(p)) || GENERATED_PREFIXES.some(x => String(p).startsWith(x));
  // {path: hash} of the design-input files a handover.yaml lists; null when it has no readable `files:` list.
  function inputsOf(yaml) {
    if (typeof yaml !== 'string') return null;
    const at = yaml.search(/^files:\s*$/m); if (at < 0) return null;
    const out = {}; let n = 0;
    for (const line of yaml.slice(at).split('\n').slice(1)) {
      const m = /^\s+-\s*\{\s*path:\s*"([^"]+)"\s*,\s*hash:\s*([0-9a-f]+)\s*\}\s*$/.exec(line);
      if (!m) { if (/^\S/.test(line)) break; continue; }
      n++; if (!isGenerated(m[1])) out[m[1]] = m[2];
    }
    return n ? out : null;
  }
  const headerRev = yaml => { const m = typeof yaml === 'string' ? /^revision:\s*(\S+)/m.exec(yaml) : null; return m ? m[1] : ''; };
  // Did the design change between the earlier handover and the one a freeze would write now?  'changed' | 'same' | 'unreadable'.
  // then / now: {yaml: text or null, revision (optional; the ledger form or the r- form)}. Unreadable is never 'changed': it keeps the question blocking.
  function judge(then, now) {
    const a = normRev((then && then.revision) || headerRev(then && then.yaml)), b = normRev((now && now.revision) || headerRev(now && now.yaml));
    if (a && b && a !== b) return 'changed';
    const x = inputsOf(then && then.yaml), y = inputsOf(now && now.yaml);
    if (!x || !y) return 'unreadable';
    const ks = [...new Set([...Object.keys(x), ...Object.keys(y)])];
    return ks.every(k => x[k] === y[k]) ? 'same' : 'changed';
  }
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
    const ev = hs[hs.length - 1].e;
    return { run, handover, revision: normRev(ev.revision), at: ts(ev), key: `${handover}@${ev.event_id || ts(ev)}`, alive: last.kind === 'run_started' };
  }

  // The earlier builds an open question could belong to (known origin, run over): [{key, handover, at, revision}], one per handover event.
  function candidates(ledger) {
    const led = Array.isArray(ledger) ? ledger : [], seen = new Map();
    for (const nd of led.filter(e => e && e.kind === 'needs_decision' && e.status === 'open')) {
      const o = origin(nd, led); if (o && !o.alive && !seen.has(o.key)) seen.set(o.key, { key: o.key, handover: o.handover, at: o.at, revision: o.revision });
    }
    return [...seen.values()];
  }

  // The open needs-decisions of the ledger, split for sending the design now. verdicts: {[candidate key]: 'changed' | 'same' | 'unreadable'}, from judge.
  // Only 'changed' moves a question to {earlier}; no verdict yet counts as unreadable. {blocking: [nd], earlier: [{nd, run, handover, revision}]}.
  function split(ledger, verdicts) {
    const led = Array.isArray(ledger) ? ledger : [], v = verdicts || {}, blocking = [], earlier = [];
    for (const nd of led.filter(e => e && e.kind === 'needs_decision' && e.status === 'open')) {
      const o = origin(nd, led);
      if (!o || o.alive || v[o.key] !== 'changed') blocking.push(nd); else earlier.push({ nd, run: o.run, handover: o.handover, revision: o.revision });
    }
    return { blocking, earlier };
  }

  // The gate as Send off sees it: the same gate without the `needs` clauses of earlier builds. {gate, earlier}; the very same gate object when none.
  function gateFor(g, ledger, verdicts) {
    if (!g || !Array.isArray(g.clauses)) return { gate: g, earlier: [] };
    const { earlier } = split(ledger, verdicts), drop = new Set(earlier.map(x => x.nd));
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

  return { split, gateFor, approveWhy, origin, candidates, judge, inputsOf, isGenerated, normRev };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EarlierQuestions;
