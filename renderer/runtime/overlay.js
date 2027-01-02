/* designc runtime: overlay. What Play draws on the Design canvas, worked out from a running runtime (no DOM except the strings it returns):
     collect(rt, {rows, base})   {nodes: {id: {lines: [{text, cls}], load, mark}}, edges: {id: {label, cls, mark}}, checks: [..], values}
                                 lines/labels are the numbers (load %, queue, slots used/held, req/s, calls and time); mark is the worst check on that
                                 element: {status: 'bad' | 'unknown' | 'ok', why}. 'bad' = not met, 'unknown' = the model does not say, 'ok' only for a
                                 quality scenario that is met. A check nobody asked for does not exist: nothing is marked when nothing is wrong.
     popoverHtml(rt, target, ...) the text and numbers for one clicked element, with the log-scale sweep for a per-item edge
     forkDiff(before, after)     how many lines differ between two {path: text} snapshots (what Stop offers to Keep)
     curveSvg(sweep, at)         time against rows, as modelled and as one batch call (log time axis)
   Checks that always run: every per-item edge (sweep at the run bar's rows), every long job that holds slots others use, every d.notify edge, a person held at a polling screen
   (wait.js), the running findings, and every quality scenario (rt.evaluate). It suggests no variants. Pure. Dual-load: <script src="runtime/overlay.js"> after
   index.js, require() from tests. */
const RuntimeOverlay = (() => {
  const node = typeof module === 'object' && module.exports;
  const E = node ? require('./engine.js') : RuntimeEngine;
  const X = node ? require('./actions.js') : RuntimeActions;
  const W = node ? require('./wait.js') : RuntimeWait;
  const D = node ? require('./duration.js') : RuntimeDuration, F4 = node ? require('./fourways.js') : RuntimeFourWays;
  const CA = node ? require('./cache.js') : RuntimeCache;
  const { p, fmt: f } = E;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const t = ms => (!Number.isFinite(ms) ? '-' : ms >= 1000 ? `${f(ms / 1000, ms < 10000 ? 1 : 0)} s` : `${f(ms)} ms`);
  const RANK = { bad: 3, unknown: 2, ok: 1 };
  const GLYPH = { bad: '✗', unknown: '?', ok: '✓' };
  const worse = (a, b) => (!a || RANK[b.status] > RANK[a.status] ? b : a);

  // ---------- the numbers on a box ----------
  function nodeInfo(g, state, n) {
    const s = state.s[n.id] || {}, lines = [], u = Math.min(1, s.util || 0);
    if (n.down) return { lines: [{ text: 'failed', cls: 'bad' }], load: 1 };
    if (n.rule.source) lines.push({ text: `${f(p(n, 'rps') * (state.mult || 1))} req/s` });
    else {
      lines.push({ text: `${f(u * 100)}% load`, cls: u > 0.9 ? 'warn' : '' });
      if (s.backlog > 1 && s.cap > 0) { const w = s.backlog / s.cap * 1000; lines.push({ text: `queue ${f(s.backlog)} · wait ${t(w)}`, cls: w > 5000 ? 'bad' : 'warn' }); }
    }
    if (n.rule.slots) {
      const total = n.rule.slots(n, { p, held: 0 });
      if (s.held > 0) {
        const by = g.nodes.filter(h => h.rule.holds && g.kids(h.id).some(e => e.dst === n.id) && (state.s[h.id] || {}).runLeft > 0).map(h => h.name);
        lines.push({ text: `${Math.min(s.held, total)}/${total} slots${by.length ? ` · held by ${by.join(', ')}` : ' held'}`, cls: 'warn' });
      } else lines.push({ text: `${Math.min(total, Math.round(u * total))}/${total} slots` });
    }
    if (n.rule.holds) { const h = n.rule.holds(n, s, { p }); lines.push({ text: h.slots > 0 ? `running · ${f(h.leftS / 60, 1)} min left · holds ${h.slots} slots` : 'idle' }); }
    if (s.drop > 0.5) lines.push({ text: `dropping ${f(s.drop)}/s`, cls: 'bad' });
    else if (s.fail > 0.02) lines.push({ text: `failing ${f(s.fail * 100)}%`, cls: 'bad' });
    return { lines, load: n.rule.source ? null : u };
  }

  // ---------- the checks ----------
  function collect(rt, { rows = 50, base = null, start = null, extra = [] } = {}) {
    const g = rt.graph, st = rt.state, checks = [], values = {}, scenarios = rt.scenarios || [];
    const byName = name => g.nodes.find(n => n.name === name || n.id === name);
    const eName = e => `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`;
    const add = c => { checks.push(c); if (Number.isFinite(c.value)) values[c.key] = c.value; return c; };
    const covered = new Set(), coveredNotify = new Set();
    const jobs = g.nodes.filter(n => n.rule.duration).map(n => rt.job({ id: n.id })).filter(Boolean);
    const notifyEdges = g.edges.filter(e => e.notify);
    const notifyOf = j => (j && j.notify ? notifyEdges.find(e => eName(e) === j.notify.edge) : null);

    for (const sc of scenarios) {
      const r = rt.evaluate(sc.id), el = byName(sc.artifact), m = sc.measure || {};
      const status = r.status === 'met' ? 'ok' : r.status === 'not-met' ? 'bad' : 'unknown';
      const ms = /latency|performance|response|notif|told/i.test(`${m.metric} ${sc.attribute}`) || typeof m.items === 'number';
      const c = { key: `sc:${sc.id}`, status, target: el ? { type: 'node', id: el.id } : null, title: sc.title || sc.id, why: r.why, value: Number.isFinite(r.value) ? r.value : null, unit: ms ? 'ms' : '%' };
      add(c);
      if (el && typeof m.items === 'number') {
        const sw = rt.sweep({ from: el.id, items: [m.items] });
        for (const e of (sw ? sw.edges : [])) { covered.add(e.id); if (status === 'bad') add({ key: `sc:${sc.id}:${e.id}`, status, target: { type: 'edge', id: e.id }, title: sc.title || sc.id, why: r.why, value: c.value, unit: 'ms' }); }
      }
      if (el && /notif|told|informed|learn/i.test(String(m.metric || ''))) {
        const ne = notifyOf(jobs.find(j => j.id === el.id));
        if (ne) { coveredNotify.add(ne.id); if (status === 'bad') add({ key: `sc:${sc.id}:${ne.id}`, status, target: { type: 'edge', id: ne.id }, title: sc.title || sc.id, why: r.why, value: c.value, unit: 'ms' }); }
      }
    }
    // every per-item edge no scenario speaks for: the model does not say how long N rows may take
    for (const e of g.edges.filter(x => x.calls === 'per-item' && !covered.has(x.id))) {
      const a = rt.action({ from: e.src, items: rows });
      add({ key: `pi:${e.id}`, status: 'unknown', target: { type: 'edge', id: e.id }, title: 'Per-item calls', why: `No quality scenario says how long ${f(rows)} rows may take through ${eName(e)}. As modelled: ${t(a ? a.ms : NaN)}.`, value: a ? a.ms : null, unit: 'ms' });
    }
    // every long job that holds slots something else uses; every d.notify edge
    for (const j of jobs) {
      const holder = g.byId.get(j.id), shared = j.holds.slots > 0 && g.kids(j.id).some(k => g.edges.some(e => e.dst === k.dst && e.src !== j.id && !e.notify));
      const ne = notifyOf(j);
      if (shared && !j.notify) add({ key: `job:${j.id}`, status: 'unknown', target: { type: 'node', id: j.id }, title: 'Long job', why: `${holder.name} holds ${j.holds.slots} slots of ${j.holds.on.join(', ')} for ${f(j.minS / 60, 1)} to ${f(j.maxS / 60, 1)} min, and nothing says how the person learns it ended (d.notify).`, value: null });
      if (ne && !coveredNotify.has(ne.id)) add({ key: `nt:${ne.id}`, status: 'unknown', target: { type: 'edge', id: ne.id }, title: 'Told when the job ends', why: `No quality scenario says how soon the person must be told ${holder.name} ended. As modelled: ${t(j.notify.delayMs)} after it ends${j.notify.queuedMs > 1 ? `, a poll made while it runs waits up to ${t(j.notify.queuedMs)}` : ''}.`, value: j.notify.delayMs, unit: 'ms' });
    }
    for (const c of W.checks(rt, t)) add(c);   // a person held at a screen while a long run is polled
    // the running findings
    rt.findings().forEach(([cls, text], i) => {
      if (cls === 'ok') return;
      const n = g.nodes.find(x => text.startsWith(x.name + ' ') || text.startsWith(x.name + ':')), e = !n && g.edges.find(x => text.startsWith(eName(x)));
      const target = n ? { type: 'node', id: n.id } : e ? { type: 'edge', id: e.id } : null;
      if (target) add({ key: `fd:${i}`, status: 'bad', sev: cls, target, title: 'Finding', why: text, value: null });
    });

    const scenarioBad = new Set(checks.filter(c => c.status === 'bad' && c.target && c.target.type === 'edge').map(c => c.target.id));   // not met by the model's own scenarios, findings and checks: what a fix is measured against
    for (const c of extra) add(c);   // checks the host works out itself (a screen the model reaches in a state it does not design)
    const marks = { node: new Map(), edge: new Map() };
    for (const c of checks) if (c.target && c.target.id != null) marks[c.target.type].set(c.target.id, worse(marks[c.target.type].get(c.target.id), c));
    const mark = (type, id) => { const c = marks[type].get(id); return c ? { status: c.status, why: c.why, glyph: GLYPH[c.status] } : null; };
    const nodes = {}, edges = {};
    for (const n of g.nodes) nodes[n.id] = { ...nodeInfo(g, st, n), mark: mark('node', n.id) };
    for (const e of g.edges) {
      const parts = [];
      if (e.notify) {
        const j = jobs.find(x => notifyOf(x) === e);
        parts.push(`${e.notify}${j && j.notify.interval ? ` every ${f(j.notify.interval)} s` : ''}`);
        if (j) parts.push(`told ≤ ${t(j.notify.delayMs)}`);
        const w = j && W.wait(rt, { id: j.id }); if (w && w.present) parts.push(`${w.starter.name} held ${f(w.heldS / 60, 1)} min`);
      } else {
        const flow = (st.s[e.src] || {}).flow || 0; if (flow > 0.05) parts.push(`${f(flow)} req/s`);
        parts.push(...CA.label(e, st.e[e.id], flow));
        parts.push(...D.label(e));   // d.duration: how long the callee takes for this arrow
        if (e.calls === 'per-item') { const a = rt.action({ from: e.src, items: rows }); if (a) parts.push(`×${f(rows)} calls · ${t(a.ms)}`); }
      }
      edges[e.id] = { label: parts.join(' · '), mark: mark('edge', e.id) };
    }
    // What each per-item edge cost as the design stood (so ▶ can keep it), and what a fixed one costs now: an edge that was marked not met at
    // the start and no longer is gets its own tick and "N rows in 2.9 s (was 168 s)".
    const perItem = {};
    for (const e of g.edges.filter(x => x.calls === 'per-item')) { const a = rt.action({ from: e.src, items: rows }); perItem[e.id] = { rows, ms: a ? a.ms : null, bad: scenarioBad.has(e.id), from: e.src }; }
    for (const [id, was] of Object.entries((start && start.perItem) || {})) {
      const e = g.edges.find(x => x.id === id), cur = edges[id]; if (!e || !was.bad || !Number.isFinite(was.ms) || scenarioBad.has(id)) continue;
      const a = rt.action({ from: e.src, items: was.rows }); if (!a || !(a.ms < was.ms)) continue;
      const why = `${f(was.rows)} rows in ${t(a.ms)} (was ${t(was.ms)})`;
      add({ key: `fix:${id}`, status: 'ok', target: { type: 'edge', id }, title: 'Fixed', why, value: a.ms, unit: 'ms' });
      cur.mark = { status: 'ok', why, glyph: GLYPH.ok }; cur.label = `${f(was.rows)} rows · ${t(a.ms)} (was ${t(was.ms)})`; cur.fixed = { rows: was.rows, ms: a.ms, wasMs: was.ms };
    }
    const held = W.snapshot(rt);   // who is held at a polling screen now (what ▶ keeps); a fix is one held at the start and not now
    for (const c of W.fixes(rt, (start && start.held) || {}, t)) {
      add(c); const cur = edges[c.target.id]; cur.mark = { status: 'ok', why: c.why, glyph: GLYPH.ok }; cur.label = [cur.label, c.label].filter(Boolean).join(' · ');
    }
    return { nodes, edges, checks, values, perItem, held };
  }

  // ---------- the popover ----------
  function curveSvg(sw, rows) {
    const W = 420, H = 150, L = 46, R = 8, T = 8, B = 22, xs = sw.rows.map(r => r.items), x1 = Math.max(...xs), lim = sw.limits.filter(l => l.items <= x1 * 2);
    const y1 = Math.max(...sw.rows.map(r => r.ms), ...lim.map(l => l.ms), 10), y0 = Math.max(1, Math.min(...sw.rows.map(r => r.batchMs), ...lim.map(l => l.ms), y1 / 10) / 2);
    // log axis: the batch line is far below the per-row one, so a straight axis would flatten it
    const X = v => L + v / x1 * (W - L - R), Y = v => H - B - (Math.log(Math.max(v, y0)) - Math.log(y0)) / (Math.log(y1) - Math.log(y0)) * (H - B - T);
    const line = (k, c) => `<polyline fill="none" stroke="var(${c})" stroke-width="2" points="${sw.rows.map(r => `${X(r.items).toFixed(1)},${Y(r[k]).toFixed(1)}`).join(' ')}"/>`;
    return `<svg id="plCurve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Time against rows, as modelled and as one batch call"><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}" fill="var(--paper)" stroke="var(--edge)"/>
    ${lim.map(l => `<line x1="${L}" x2="${W - R}" y1="${Y(l.ms).toFixed(1)}" y2="${Y(l.ms).toFixed(1)}" stroke="var(--err)" stroke-dasharray="4 3"/><text x="${W - R - 2}" y="${(Y(l.ms) - 3).toFixed(1)}" text-anchor="end" font-size="9" fill="var(--err)">${esc(l.op)} ${t(l.ms)} at ${f(l.items)} rows</text>`).join('')}
    ${line('ms', '--warn')}${line('batchMs', '--accent')}
    <text x="${L - 4}" y="${T + 8}" text-anchor="end" font-size="9" fill="var(--fg2)">${t(y1)}</text><text x="${L - 4}" y="${H - B}" text-anchor="end" font-size="9" fill="var(--fg2)">${t(y0)}</text>
    <text x="${L}" y="${H - 8}" font-size="9" fill="var(--fg2)">1 row · time on a log scale</text><text x="${W - R}" y="${H - 8}" text-anchor="end" font-size="9" fill="var(--fg2)">${f(x1)} rows</text>
    ${rows ? `<line x1="${X(rows.items).toFixed(1)}" x2="${X(rows.items).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="var(--fg2)" stroke-dasharray="2 3"/>` : ''}</svg>`;
  }
  function jobHtml(j) {
    if (!j) return '';
    const nt = j.notify;
    return `<ul id="plJob"><li>${esc(j.name)} runs ${D.span(j.minS, j.maxS)}; holds ${f(j.holds.slots)} slots of ${esc(j.holds.on.join(', ') || 'nothing')}</li>
    ${nt ? `<li>The person is told by ${esc(nt.mode)}${nt.interval ? ` every ${f(nt.interval)} s` : ''}: ${t(nt.delayMs)} after it ends (the next poll plus one call)</li>
    <li>${f(nt.polls)} polls during the run${nt.touches.length ? `, each loading ${esc(nt.touches.join(', '))}` : ''}: ${t(nt.pollMs)} when the run is not holding slots</li>
    ${nt.queuedMs > 1 ? `<li>A poll made while the run holds the slots is queued until it frees one (up to ${t(nt.queuedMs)} behind it)</li>` : ''}
    <li>User must keep the window open: <b>${nt.mustStayOpen ? 'yes' : 'no'}</b></li>` : '<li>Nothing is told: no relationship says how the person learns it ended (d.notify)</li>'}</ul>`;
  }
  // "as modelled | as push" for a run told by poll or push (wait.js compare); '' when the run has no starter or no notify
  function waitHtml(rt, o) {
    const c = W.compare(rt, o); if (!c) return '';
    const cell = (k, v) => k === 'ms' ? t(v) : k === 'count' ? f(v) : k === 'min' ? `${f(v / 60, 1)} min` : k === 'bool' ? `<b>${v ? 'yes' : 'no'}</b>` : v.touches.length ? `${esc(v.touches.join(', '))} · ${t(v.ms)}` : t(v.ms);
    return `<table id="plWait" class="pl-wait"><thead><tr><th></th><th>as modelled (${esc(c.mode)})</th><th>as ${esc(c.altMode)}</th></tr></thead><tbody>${c.rows.map(r => `<tr><td>${esc(r.label)}</td><td>${cell(r.kind, r.now)}</td><td>${cell(r.kind, r.alt)}</td></tr>`).join('')}</tbody></table>`;
  }
  const valText = (v, unit) => (unit === '%' ? `${f(v, 2)} %` : t(v));
  function checkHtml(c, base) {
    const was = !c.key.startsWith('fix:') && base && base.values && base.values[c.key];
    return `<li class="pl-${c.status}"><b>${GLYPH[c.status]}</b> ${esc(c.title)}: ${esc(c.why)}${Number.isFinite(was) && Number.isFinite(c.value) && was !== c.value ? ` <span class="pl-base">before ${valText(was, c.unit)} → now ${valText(c.value, c.unit)}</span>` : ''}</li>`;
  }
  // target {type: 'node'|'edge', id}; res = collect(...).
  function popoverHtml(rt, target, res, { rows = 50, base = null } = {}) {
    const g = rt.graph, mine = res.checks.filter(c => c.target && c.target.type === target.type && c.target.id === target.id);
    if (target.type === 'node') {
      const n = g.byId.get(target.id); if (!n) return '';
      const info = res.nodes[n.id], j = n.rule.duration ? rt.job({ id: n.id }) : null;
      return `<h3>${esc(n.name)} <span class="note">${esc(n.label)}</span></h3><div class="note">${esc(n.why)}</div>
        <ul>${info.lines.map(l => `<li class="pl-${l.cls || 'plain'}">${esc(l.text)}</li>`).join('')}</ul>
        ${mine.length ? `<ul class="pl-checks">${mine.map(c => checkHtml(c, base)).join('')}</ul>` : '<div class="note">Nothing to flag here.</div>'}${n.rule.duration ? waitHtml(rt, { id: n.id }) + F4.html(rt, { id: n.id }) : ''}${jobHtml(j)}`;
    }
    const e = g.edges.find(x => x.id === target.id); if (!e) return '';
    const name = `${g.byId.get(e.src).name} → ${g.byId.get(e.dst).name}`;
    let body = '';
    const fixed = res.edges[e.id] && res.edges[e.id].fixed;
    if (e.calls === 'per-item' || fixed) {
      const sw = rt.sweep({ from: e.src, items: [...new Set([...X.DEFAULT_ROWS, rows])].sort((a, b) => a - b) }), at = sw && sw.rows.find(r => r.items === rows);
      if (sw && at) body += `<p id="plRead"><b>${f(rows)} rows:</b> ${t(at.ms)} as modelled (${f(at.calls)} calls) · ${t(at.batchMs)} as one batch (${f(at.batchCalls)} calls)</p>${curveSvg(sw, at)}
        <p class="note"><span style="color:var(--warn)">&#9632;</span> as modelled &nbsp;<span style="color:var(--accent)">&#9632;</span> one batch call &nbsp;<span style="color:var(--err)">&#9632;</span> scenario limit &nbsp;· d.calls ${esc(e.calls)}${fixed && e.calls !== 'per-item' ? ' (was per-item)' : ''}, d.fanout ${esc(e.fanout || 'sequential')}</p>`;
    }
    if (e.notify) body += waitHtml(rt, { edge: e.id }) + F4.html(rt, { edge: e.id }) + jobHtml(rt.job({ edge: e.id }));
    return `<h3>${esc(name)}</h3>${e.label ? `<div class="note">${esc(e.label)}</div>` : ''}<div class="note">${esc(res.edges[e.id].label)}</div>${CA.popover(e, rt.state.e[e.id], (rt.state.s[e.src] || {}).flow || 0, rt.action({ from: e.src, items: 1 }), esc)}
      ${mine.length ? `<ul class="pl-checks">${mine.map(c => checkHtml(c, base)).join('')}</ul>` : ''}${body}`;
  }

  // ---------- the strip ----------
  const stripText = (rt, findings) => {
    const mt = rt.metrics(), w = findings.find(x => x[0] === 'bad') || findings.find(x => x[0] === 'warn') || findings[0];
    return `${D.latText(mt.lat, E.MAXMS)} · ${Number.isFinite(mt.ok) ? f(mt.ok, 1) + ' %' : '-'} ok · ${w ? w[1] : ''}`;
  };
  // "latency 12 ms (-3 vs baseline) · ok 99.9 %": the run bar's read-out
  const deltaText = (mt, base) => ['lat', 'ok', 'thr'].map(k => {
    const label = { lat: 'latency', ok: 'ok', thr: 'throughput' }[k], v = k === 'lat' ? D.latText(mt.lat, E.MAXMS) : Number.isFinite(mt[k]) ? `${f(mt[k], k === 'ok' ? 1 : 0)} ${{ ok: '%', thr: 'req/s' }[k]}` : '-';
    const d = base ? E.delta(k, base.m[k], mt[k]) : null;
    return { text: `${label} ${v}${d && d.text ? ` (${d.text} vs baseline)` : ''}`, cls: d ? d.cls : 'same' };
  });

  // ---------- the fork ----------
  // before, after: {path: text}. count is the number of lines that changed (the larger of lines added and lines removed, per file), files lists them.
  function forkDiff(before, after) {
    const files = []; let count = 0;
    for (const path of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
      const a = (before || {})[path] ?? '', b = (after || {})[path] ?? ''; if (a === b) continue;
      const bag = new Map(); for (const l of a.split('\n')) bag.set(l, (bag.get(l) || 0) + 1);
      let add = 0; for (const l of b.split('\n')) { const k = bag.get(l) || 0; if (k > 0) bag.set(l, k - 1); else add++; }
      let rem = 0; for (const v of bag.values()) rem += v;
      const n = Math.max(add, rem, 1); files.push({ path, changes: n }); count += n;
    }
    return { count, files };
  }

  const m = { collect, popoverHtml, curveSvg, jobHtml, waitHtml, forkDiff, stripText, deltaText, nodeInfo, fmtTime: t, GLYPH };
  if (node) module.exports = m;
  return m;
})();
