/* designc runtime: screens. What a screen of the app shows while Play runs, worked out from the runtime and the screen's spec (no ticks, no DOM):
     relationships(rt)            [{id, value, label, src, dst, name}] the model's relationships (leaf elements), what "Data from" lists
     resolve(rt, ref)             the relationship a mockup's spec.source.relationship names: its id, "From -> To: description", "From -> To", or the description
     timeline(rt, spec, {rows})   null when the spec has no source; else {edge, steps: [{kind, atMs, ms, why}], totalMs, final, reason, mustStayOpen, rows, job}
                                  job: plain data of the long run the relationship tells about or starts, {id, name, meanS, interval, polls, delayMs, mustStayOpen, heldS, starter, alt}, else null
                                  kind is 'loading' | 'waiting' | 'ready' | 'error'. The call the person waits on is the action from the relationship's
                                  source with `rows` rows (rt.action): loading lasts that long, then ready; error when the call can fail (success < 99 %,
                                  a node that rejects with 429, a callee over the relationship's d.timeout, a node that is down); a d.notify relationship
                                  is a long run: waiting for the run's length, then ready once the person is told (rt.job). Counts and shape come from the
                                  model through the runtime, nothing here names a kind.
     stateKind(spec, name)        which of loading | waiting | ready | empty | error one of the spec's states is (its pending / failed / error data, else its name)
     stateFor(spec, kind)         the first state of that kind, or null: the screen does not design it
     missing(tl, spec)            [{kind, why}] the states the timeline reaches that the spec does not design
     headline(tl)                 the step the screen rests on: the first one when the wait is longer than a person waits (PATIENCE_MS), else the last
     riskChip(tl)                 "or error · 39 % of runs" when no step is the error but a call can fail (tl.risk)
     chip(tl, step)               "loading · 168 s", "ready after 2.9 s", "error · 429 from Gateway", "waiting · 7.5 min · keep this window open"
     running(tl, elapsedS)        the run started from the screen (tl.job, null without one): {kind: 'waiting'|'ready', elapsedS, leftS, pollsSoFar, toldAtS, text}
     altChip(tl)                  "as push: window can close · told 55 ms after it ends": the same run told the other way
     schedule(tl, {capMs, floorMs})   the play-through: [{kind, realMs, ms}] time-compressed so the whole run takes at most capMs
     screensFor(rt, specs, target)    names of the specs fed by an edge, or by the edges into a node ({type: 'edge'|'node', id})
   Pure, no DOM, no I/O. Dual-load: <script src="runtime/screens.js"> after overlay.js, require() from tests. */
const RuntimeScreens = (() => {
  const node = typeof module === 'object' && module.exports;
  const E = node ? require('./engine.js') : RuntimeEngine;
  const O = node ? require('./overlay.js') : RuntimeOverlay;
  const CA = node ? require('./cache.js') : RuntimeCache;
  const { fmt: f } = E;
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const t = O.fmtTime;
  const PATIENCE_MS = 10000;      // a wait longer than this is what the person is looking at: the screen rests on its loading state
  const OK_BELOW = 0.99;           // a call that succeeds less often than this can end in the error state
  const RISK_MIN = 0.001;          // a call that fails in at least 1 in 1000 of its runs is one the screen has an error state for
  const CAP_MS = 5000, FLOOR_MS = 600;

  // ---------- the model's relationships ----------
  const nameOf = (g, e) => `${g.byId.get(e.src).name} -> ${g.byId.get(e.dst).name}`;
  const relationships = rt => rt.graph.edges.map(e => ({ id: e.id, src: e.src, dst: e.dst, name: nameOf(rt.graph, e), label: e.label || '', value: `${nameOf(rt.graph, e)}${e.label ? `: ${e.label}` : ''}` }));
  function resolve(rt, ref) {
    if (typeof ref !== 'string' || !ref.trim()) return null;
    const r = ref.trim(), all = relationships(rt);
    return all.find(x => x.id === r) || all.find(x => x.value === r) || all.find(x => x.name === r) || all.find(x => x.label && x.label === r) || null;
  }
  const refOf = spec => (isMap(spec) && isMap(spec.source) && typeof spec.source.relationship === 'string' ? spec.source.relationship : null);

  // ---------- what the call does ----------
  // The first reason the call into `dst` can fail: a node that is down, one that rejects with 429, a callee slower than d.timeout, else any failure rate.
  function failure(rt, e) {
    const g = rt.graph, st = rt.state, seen = new Set(), order = [];
    const walk = id => { if (seen.has(id)) return; seen.add(id); order.push(id); for (const k of g.kids(id)) if (!k.handoff) walk(k.dst); };
    walk(e.dst);
    const c = rt.call(e.dst); if (!c) return null;
    for (const id of order) { const n = g.byId.get(id); if (n.down) return { reason: `${n.name} is down`, ms: E.MAXMS, kind: 'down' }; }
    for (const id of order) {
      const n = g.byId.get(id), s = st.s[id] || {};
      if (n.rule.throttle && s.thr > 0.05 && s.fail > 1 - OK_BELOW) return { reason: `429 from ${n.name}`, ms: c.L, kind: '429' };
    }
    const longest = e.timeout != null && e.duration ? rt.callMax(e) : c.L;   // d.duration: the longest case is the one that times out
    if (e.timeout != null && longest > e.timeout) return { reason: `timeout: ${t(longest)} against d.timeout ${t(e.timeout)}`, ms: e.timeout, kind: 'timeout' };
    if (c.S < OK_BELOW) { const w = order.map(id => g.byId.get(id)).find(n => (st.s[n.id] || {}).fail > 1 - OK_BELOW); return { reason: `${w ? w.name : 'the call'} fails ${f((1 - c.S) * 100, 1)} %`, ms: c.L, kind: 'failure' }; }
    return null;
  }

  function timeline(rt, spec, { rows = 50 } = {}) {
    const ref = refOf(spec); if (ref == null) return null;
    const rel = resolve(rt, ref);
    if (!rel) return { ref, edge: null, steps: [], totalMs: 0, final: null, reason: `the model has no relationship "${ref}"`, mustStayOpen: false, rows, job: null };
    const e = rt.graph.edges.find(x => x.id === rel.id), steps = [];
    let reason = null, mustStayOpen = false, risk = null;
    let job = null;
    if (e.notify || e.starts) {   // a long run: the relationship that tells about it, or the one that starts it
      const j = e.notify ? rt.job({ edge: e.id }) : rt.job({ id: e.dst });
      if (j && (j.notify || e.starts)) {
        const nt = j.notify, delay = nt ? nt.delayMs : 0, w = rt.wait({ id: j.id });
        mustStayOpen = !!(nt && nt.mustStayOpen);
        steps.push({ kind: 'waiting', atMs: 0, ms: j.meanS * 1000, why: `${j.name} runs about ${f(j.meanS / 60, 1)} min${mustStayOpen ? '; the person polls and must keep the window open' : ''}` });
        steps.push({ kind: 'ready', atMs: j.meanS * 1000 + delay, ms: 0, why: nt ? `told ${t(delay)} after it ends (${nt.mode})` : 'the run ends' });
        job = { id: j.id, name: j.name, meanS: j.meanS, interval: nt ? nt.interval : null, polls: nt ? nt.polls : 0, delayMs: delay, mustStayOpen, heldS: w ? w.heldS : 0, starter: w && w.starter ? w.starter.name : null,
          alt: w && w.alt ? { mode: w.alt.mode, delayMs: w.alt.delayMs, mustStayOpen: w.alt.mustStayOpen, heldS: w.alt.heldS } : null };
      }
    } else {
      const a = rt.action({ from: e.src, items: rows }), bad = failure(rt, e), wait = bad ? bad.ms : a ? a.ms : 0;
      steps.push({ kind: 'loading', atMs: 0, ms: wait, cachedMs: CA.cachedOf(a), why: a ? `${f(rows)} row${rows === 1 ? '' : 's'}${e.calls === 'per-item' ? `, ${f(a.calls)} calls` : ''}` : '' });
      if (bad) { reason = bad.reason; steps.push({ kind: 'error', atMs: wait, ms: 0, why: bad.reason }); }
      else {
        steps.push({ kind: 'ready', atMs: wait, ms: 0, why: '' });
        // Not certain, but each call can fail: the run ends in error with the chance that any one of its calls does.
        const c = rt.call(e.dst), calls = a ? Math.max(1, a.calls) : 1, p = c ? 1 - Math.pow(c.S, calls) : 0;
        if (p > RISK_MIN) risk = { kind: 'error', p, why: `${f(p * 100, p < 0.1 ? 1 : 0)} % of runs hit a failed call (${f(calls)} call${calls === 1 ? '' : 's'}, each fails ${f((1 - c.S) * 100, 2)} %)` };
      }
    }
    const last = steps[steps.length - 1];
    return { ref, edge: rel, steps, totalMs: last ? last.atMs : 0, final: last ? last.kind : null, reason, risk, mustStayOpen, rows, job };
  }

  // ---------- the screen's own states ----------
  const NAME_KIND = [['error', /err|fail|reject|denied|unavailable|offline/i], ['loading', /load|pending|busy|spinner|fetch/i], ['waiting', /wait|running|progress|polling|in-?flight/i], ['empty', /empty|no-?data|none|no-?results?/i]];
  function stateKind(spec, name) {
    const st = isMap(spec && spec.states) && isMap(spec.states[name]) ? spec.states[name] : {};
    if ((Array.isArray(st.failed) && st.failed.length) || (typeof st.error === 'string' && st.error)) return 'error';
    if (Array.isArray(st.pending) && st.pending.length) return 'loading';
    const hit = NAME_KIND.find(([, re]) => re.test(name)); return hit ? hit[0] : 'ready';
  }
  function stateFor(spec, kind) {
    const names = isMap(spec && spec.states) ? Object.keys(spec.states) : [];
    return names.find(n => stateKind(spec, n) === kind) || null;
  }
  const WHY = { loading: 'the call takes time', waiting: 'a long run is still going', ready: 'the call returns', error: 'the call can fail' };
  function missing(tl, spec) {
    if (!tl || !tl.steps.length) return [];
    return [...new Set([...tl.steps.map(s => s.kind), ...(tl.risk ? [tl.risk.kind] : [])])].filter(k => !stateFor(spec, k))
      .map(k => ({ kind: k, why: `${k === 'error' ? `the call can fail${tl.reason ? `: ${tl.reason}` : tl.risk ? `: ${tl.risk.why}` : ''}` : WHY[k] || k}, and the screen has no ${k} state` }));
  }

  // ---------- what the strip says ----------
  function headline(tl) { if (!tl || !tl.steps.length) return null; return tl.totalMs > PATIENCE_MS ? tl.steps[0] : tl.steps[tl.steps.length - 1]; }
  function chip(tl, step) {
    if (!tl || !step) return '';
    if (step.kind === 'loading') return `loading · ${t(step.ms)}${CA.chipNote(step, t)}`;
    if (step.kind === 'waiting') return `waiting · ${f(step.ms / 60000, 1)} min${tl.mustStayOpen ? ' · keep this window open' : ''}`;
    if (step.kind === 'error') return `error · ${tl.reason || 'the call failed'}`;
    return `${tl.edge && tl.steps.some(s => s.kind === 'waiting') ? 'told' : 'ready'} after ${t(step.atMs)}`;
  }
  const riskChip = tl => (tl && tl.risk ? `or error · ${tl.risk.why.split(' of runs')[0]} of runs` : '');
  // Time-compressed play-through: every step gets at least floorMs, the rest of capMs is shared out in proportion to modelled time.
  function schedule(tl, { capMs = CAP_MS, floorMs = FLOOR_MS } = {}) {
    if (!tl || !tl.steps.length) return [];
    const n = tl.steps.length, spare = Math.max(0, capMs - floorMs * n), total = tl.steps.reduce((x, s) => x + s.ms, 0) || 1;
    return tl.steps.map(s => ({ kind: s.kind, ms: s.ms, atMs: s.atMs, realMs: Math.floor(Math.min(capMs / n, floorMs) + (s.ms / total) * spare) }));
  }

  // ---------- the run started from the screen (tl.job), on the model's clock ----------
  // elapsedS is model seconds since Start. waiting until the person is told (the run's length plus the wait to be told), then ready.
  function running(tl, elapsedS) {
    const j = tl && tl.job; if (!j) return null;
    const el = Math.max(0, Number.isFinite(elapsedS) ? elapsedS : 0), toldAtS = j.meanS + j.delayMs / 1000, kind = el >= toldAtS ? 'ready' : 'waiting';
    const pollsSoFar = j.interval > 0 ? Math.min(j.polls, Math.floor(Math.min(el, j.meanS) / j.interval)) : 0, leftS = Math.max(0, j.meanS - el);
    const text = kind === 'ready' ? `told after ${f(toldAtS / 60, 1)} min`
      : `waiting · ${f(Math.min(el, j.meanS) / 60, 1)} of ${f(j.meanS / 60, 1)} min${leftS <= 0 ? ' · ended, not told yet' : ''}${j.interval > 0 ? ` · poll ${f(pollsSoFar)}` : ''}${j.mustStayOpen ? ' · keep this window open' : ''}`;
    return { kind, elapsedS: el, leftS, pollsSoFar, toldAtS, text };
  }
  // The same run told the other way (d.notify flipped), as one line under the chips.
  function altChip(tl) {
    const a = tl && tl.job && tl.job.alt; if (!a) return '';
    return `as ${a.mode}: ${a.mustStayOpen ? 'keep this window open' : 'window can close'} · told ${a.mode === 'poll' ? '≤ ' : ''}${t(a.delayMs)} after it ends`;
  }

  // ---------- from the canvas ----------
  function screensFor(rt, specs, target) {
    if (!target) return [];
    const ids = new Set(target.type === 'edge' ? [target.id] : rt.graph.edges.filter(e => e.dst === target.id).map(e => e.id));
    return Object.entries(specs || {}).filter(([, spec]) => { const r = resolve(rt, refOf(spec)); return r && ids.has(r.id); }).map(([name]) => name).sort();
  }

  const m = { PATIENCE_MS, relationships, resolve, refOf, timeline, stateKind, stateFor, missing, headline, chip, riskChip, schedule, running, altChip, screensFor };
  if (node) module.exports = m;
  return m;
})();
