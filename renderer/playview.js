// Play mode view (special:play): runs the loaded design in a sandbox. A classic script loaded after app.js and play.js
// (shared global scope with app.js: A, esc, $, openSpecial are used only after boot). Nothing is written back to the model.
const PlayView = { sim: null, state: null, model: null, over: {}, sel: null, paused: false, timer: null, hist: {}, last: '' };
const PLAY_W = 136, PLAY_H = 58, PLAY_GAP_X = 70, PLAY_GAP_Y = 24, PLAY_HIST = 120;
const PLAY_METRICS = [['lat', 'End-to-end latency', v => (Number.isFinite(v) ? `${Play.fmt(v)} ms` : '-')], ['ok', 'Success', v => (Number.isFinite(v) ? `${Play.fmt(v, 1)} %` : '-')],
  ['thr', 'Throughput', v => `${Play.fmt(v)} req/s`], ['lag', 'Event lag', v => (Number.isFinite(v) ? `${Play.fmt(v, 1)} s` : 'never catches up')], ['cost', 'Snowflake', v => `${Play.fmt(v, 1)} credits/h`]];

function playReduced() { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; }

function playBuild(keepState) {
  const V = PlayView; V.model = A.model;
  V.sim = Play.fromModel(A.model, V.over);
  if (!keepState || !V.state) { V.state = Play.newState(V.sim); V.hist = {}; }
  // Layers: a node sits one column right of its deepest caller, so calls read left to right.
  const depth = {}; for (const id of V.sim.order) { depth[id] = depth[id] || 0; for (const e of V.sim.kids(id)) depth[e.dst] = Math.max(depth[e.dst] || 0, depth[id] + 1); }
  const cols = []; for (const id of V.sim.order) (cols[depth[id]] ||= []).push(id);
  const tall = Math.max(1, ...cols.map(c => (c || []).length));
  V.pos = {};
  cols.forEach((c, i) => (c || []).forEach((id, j) => { V.pos[id] = { x: PLAY_W / 2 + 10 + i * (PLAY_W + PLAY_GAP_X), y: PLAY_H / 2 + 10 + j * (PLAY_H + PLAY_GAP_Y) + ((tall - c.length) * (PLAY_H + PLAY_GAP_Y)) / 2 }; }));
  V.size = [cols.length * (PLAY_W + PLAY_GAP_X) - PLAY_GAP_X + 20, tall * (PLAY_H + PLAY_GAP_Y) - PLAY_GAP_Y + 20];
}

function playStop() { if (PlayView.timer) clearInterval(PlayView.timer); PlayView.timer = null; }
function playStart() { if (!PlayView.timer && !PlayView.paused) PlayView.timer = setInterval(playTick, Play.DT * 1000); }
function playTick() {
  const V = PlayView;
  if (!document.getElementById('plRoot') || A.active !== 'special:play') return playStop();   // closed or another tab is in front
  Play.step(V.sim, V.state); playDraw();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) playStop(); else if (document.getElementById('plRoot') && A.active === 'special:play') playStart(); });

function playBorder(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.min((PLAY_W / 2 + 6) / Math.abs(dx || 1e-9), (PLAY_H / 2 + 6) / Math.abs(dy || 1e-9), 1);
  return [a.x + dx * t, a.y + dy * t];
}

function playDraw() {
  const V = PlayView, { sim, state } = V, root = document.getElementById('plRoot'); if (!root) return;
  const reduce = playReduced();
  let h = '<defs><marker id="plAr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--fg2)"/></marker></defs>';
  for (const e of sim.edges) {
    const a = V.pos[e.src], b = V.pos[e.dst]; if (!a || !b) continue;
    const [x1, y1] = playBorder(a, b), [x2, y2] = playBorder(b, a), bad = sim.cyc.has(e), flow = state.s[e.src].flow || 0;
    h += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${bad ? 'var(--err)' : 'var(--fg2)'}" stroke-opacity="${bad ? 1 : .55}" stroke-width="1.5" ${e.async ? 'stroke-dasharray="3 5"' : ''} marker-end="url(#plAr)"/>`;
    if (flow > .5 && !bad && !reduce) h += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--accent)" stroke-width="${1.5 + Math.min(4, flow / 120)}" stroke-dasharray="5 13" stroke-dashoffset="${-(state.t * (20 + Math.min(80, flow / 4))) % 18}" stroke-linecap="round"/>`;
  }
  for (const n of sim.nodes) {
    const s = state.s[n.id], q = V.pos[n.id], x = q.x - PLAY_W / 2, y = q.y - PLAY_H / 2, u = Math.min(1, s.util || 0);
    const col = n.down || s.drop > .5 ? 'var(--err)' : u > .8 ? 'var(--warn)' : 'var(--ok)';
    let sub = Play.SPECS[n.kind].label;
    if (n.down) sub = 'Failed';
    else if (n.kind === 'client') sub += ` · ${Play.fmt(n.params.rps.value)} req/s`;
    else if (n.kind === 'queue') sub += ` · depth ${Play.fmt(s.backlog)}`;
    else if (n.kind === 'snowflake') sub = `${Play.SIZES[n.params.size.value]} · ${s.susp ? 'suspended' : s.resumeLeft > 0 ? 'resuming' : `${s.clusters || 1}x · ${Play.fmt(u * 100)}%`}`;
    else sub += ` · ${Play.fmt(u * 100)}%`;
    h += `<g data-pl="${esc(n.id)}" style="cursor:pointer" opacity="${n.down ? .55 : 1}">${V.sel === n.id ? `<rect x="${x - 4}" y="${y - 4}" width="${PLAY_W + 8}" height="${PLAY_H + 8}" rx="8" fill="none" stroke="var(--accent)" stroke-width="2"/>` : ''}
      <rect x="${x}" y="${y}" width="${PLAY_W}" height="${PLAY_H}" rx="6" fill="var(--node)" stroke="${n.down ? 'var(--err)' : 'var(--edge)'}" stroke-width="1.5"/>
      <text x="${x + 10}" y="${y + 22}" font-size="13" font-weight="600" fill="var(--fg)">${esc(n.name.length > 17 ? n.name.slice(0, 16) + '…' : n.name)}</text>
      <text x="${x + 10}" y="${y + 40}" font-size="11" fill="var(--fg2)">${esc(sub)}</text>
      ${n.kind !== 'client' ? `<rect x="${x + 1}" y="${y + PLAY_H - 6}" width="${(PLAY_W - 2) * (n.down ? 1 : u)}" height="5" rx="2" fill="${col}"/>` : ''}</g>`;
  }
  const svg = document.getElementById('plSvg'); if (svg) svg.innerHTML = h;
  const mt = Play.metrics(sim, state);
  PLAY_METRICS.forEach(([k, , fmt]) => {
    const hs = V.hist[k] ||= []; hs.push(Number.isFinite(mt[k]) ? mt[k] : 0); if (hs.length > PLAY_HIST) hs.shift();
    const v = document.getElementById('plM_' + k), sp = document.getElementById('plS_' + k); if (!v) return;
    v.textContent = fmt(mt[k]);
    const lo = Math.min(...hs), hi = Math.max(...hs), r = hi - lo || 1;
    sp.setAttribute('points', hs.map((y, i) => `${(i / (PLAY_HIST - 1) * 100).toFixed(1)},${(22 - (y - lo) / r * 20).toFixed(1)}`).join(' '));
  });
  const fi = Play.findings(sim, state), html = fi.map(([c, t]) => `<li class="pl-${c}">${esc(t)}</li>`).join('');
  if (html !== V.last) { document.getElementById('plFind').innerHTML = html; V.last = html; }
  playLive();
}

function playLive() {
  const V = PlayView, n = V.sel && V.sim.byId.get(V.sel), el = document.getElementById('plLive'); if (!n || !el) return;
  const s = V.state.s[n.id], f = Play.fmt;
  el.textContent = n.kind === 'client' ? `Sending ${f(s.inR, 1)} req/s`
    : n.kind === 'snowflake' ? `In ${f(s.inR, 1)} q/s · slots for ${f(s.full || 0, 1)} q/s · queued ${f(s.backlog)} · ${f(s.credits || 0)} credits/h`
      : n.kind === 'apim' ? `In ${f(s.inR, 1)}/s · rejected ${f(s.thr, 1)}/s · capacity ${f(s.cap)}/s`
        : `In ${f(s.inR)}/s · capacity ${f(s.cap)}/s · backlog ${f(s.backlog)} · dropping ${f(s.drop)}/s`;
}

function playParamText(n, k) {
  const q = n.params[k], v = q.value;
  return k === 'size' ? `${Play.SIZES[v]} · ${Play.CREDITS[v]} cr/h` : `${Play.fmt(v, q.step < 1 ? 1 : 0)} ${q.unit}`;
}

function playInspector() {
  const V = PlayView, n = V.sel && V.sim.byId.get(V.sel), el = document.getElementById('plInsp'); if (!el) return;
  if (!n) { el.innerHTML = '<p class="note">Click an element to change it. Changes apply to the running sandbox only.</p>'; return; }
  const rows = Object.entries(n.params).map(([k, q]) => `<label for="plp_${k}">${esc(q.label)} <span class="pl-from pl-from-${q.from}" id="plf_${k}">${q.from}</span></label>
    <div class="pl-row"><input type="range" id="plp_${k}" data-plk="${k}" min="${q.min}" max="${Math.max(q.max, Math.ceil(q.value * 2))}" step="${q.step}" value="${q.value}"><output id="plo_${k}">${esc(playParamText(n, k))}</output></div>`).join('');
  const calls = V.sim.kids(n.id).map(e => `<li>${esc(V.sim.byId.get(e.dst).name)}: ${e.async ? 'async' : 'sync'}${e.timeout != null ? `, timeout ${e.timeout} ms` : ''}${e.retries ? `, ${e.retries} retries` : ''}</li>`).join('');
  el.innerHTML = `<h3>${esc(n.name)}</h3><div class="note">${esc(n.why)}</div><div class="note pl-sandbox">Sandbox: changes are not saved to the model</div>${rows}
    <label class="check"><input type="checkbox" id="plDown" ${n.down ? 'checked' : ''}> Fail this element</label>
    ${calls ? `<div class="note">Calls (from the model)</div><ul class="pl-calls">${calls}</ul>` : ''}<div class="note" id="plLive"></div>`;
  playLive();
}

function playSetOver(id, k, v) { (PlayView.over[id] ||= {})[k] = v; playBuild(true); }

function renderPlay() {
  const V = PlayView, el = $('#special');
  if (!A.model || !A.model.elements.size) { playStop(); el.innerHTML = '<div class="note" style="padding:16px">No model is loaded, so there is nothing to play. Open a folder with a design model (or use Set up this folder) and press Play again.</div>'; return; }
  if (document.getElementById('plRoot') && V.model === A.model) { playStart(); return; }
  playBuild(false);
  if (!V.sim.nodes.length) { el.innerHTML = '<div class="note" style="padding:16px">The model has no elements at container level.</div>'; return; }
  el.innerHTML = `<div class="pl" id="plRoot"><div class="pl-bar"><button type="button" id="plPlay"></button><button type="button" id="plReset" title="Drop every sandbox change and restart the run">Reset sandbox</button>
      <button type="button" id="plCold" title="Suspend every Snowflake warehouse: the next query pays the resume time">First user of the morning</button><span class="spacer"></span>
      <span class="note">Runs a copy of ${esc(A.root ? A.root.name : 'the design')} in memory. Uncalibrated: kind defaults fill what the model does not say.</span></div>
    <div class="pl-main"><svg id="plSvg" viewBox="0 0 ${V.size[0]} ${V.size[1]}" preserveAspectRatio="xMinYMin meet" role="img" aria-label="The design running"></svg><aside id="plInsp"></aside></div>
    <div class="pl-metrics">${PLAY_METRICS.map(([k, label]) => `<div class="pl-m"><div class="note">${esc(label)}</div><b id="plM_${k}">-</b><svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline id="plS_${k}" fill="none" stroke="var(--accent)" stroke-width="1.5" vector-effect="non-scaling-stroke" points=""/></svg></div>`).join('')}</div>
    <div class="pl-cols"><section><h3>Findings</h3><ul id="plFind"></ul></section>
      <section><h3>What each element is treated as</h3><ul class="pl-kinds">${V.sim.kinds.map(k => `<li><b>${esc(k.name)}</b>: ${esc(k.why)}</li>`).join('')}</ul></section></div></div>`;
  const label = () => { $('#plPlay').textContent = V.paused ? 'Play' : 'Pause'; };
  label();
  $('#plPlay').addEventListener('click', () => { V.paused = !V.paused; label(); if (V.paused) playStop(); else playStart(); });
  $('#plReset').addEventListener('click', () => { V.over = {}; playBuild(false); V.last = ''; playInspector(); playDraw(); });
  $('#plCold').addEventListener('click', () => { Play.coldStart(V.state); playDraw(); });
  // pointerdown, not click: the canvas is redrawn every tick, so a click's mouse down and up would land on different elements.
  $('#plSvg').addEventListener('pointerdown', ev => { const g = ev.target.closest('[data-pl]'); V.sel = g ? g.dataset.pl : null; playInspector(); playDraw(); });
  const insp = $('#plInsp');
  insp.addEventListener('input', ev => {
    const n = V.sel && V.sim.byId.get(V.sel); if (!n) return;
    if (ev.target.id === 'plDown') { playSetOver(n.id, 'down', ev.target.checked ? 1 : 0); return; }
    const k = ev.target.dataset.plk; if (!k) return;
    playSetOver(n.id, k, +ev.target.value);
    const m = V.sim.byId.get(n.id); $('#plo_' + k).textContent = playParamText(m, k);
    const tag = $('#plf_' + k); tag.textContent = 'sandbox'; tag.className = 'pl-from pl-from-sandbox';
  });
  playInspector(); playDraw();
  V.paused ? playStop() : (playStop(), playStart());
}
