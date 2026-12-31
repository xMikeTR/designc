// Play mode view (special:play): runs the loaded design in a sandbox. A classic script loaded after app.js and the runtime scripts (runtime/index.js)
// (shared global scope with app.js: A, esc, $, openSpecial are used only after boot). Nothing is written back to the model.
const PlayView = { sim: null, state: null, model: null, domModel: null, over: {}, sel: null, paused: false, timer: null, hist: {}, last: '', base: null, active: new Set(), mult: 1, ticks: 0, panel: null, rows: 50, panelHtml: '' };
// The window-wide play state: ▶ forks the design into a sandbox, ■ drops it. `over` is the sandbox (same object as PlayView.over).
A.play = { on: false, startedAt: 0, over: {} };
const PLAY_W = 136, PLAY_H = 58, PLAY_GAP_X = 70, PLAY_GAP_Y = 24, PLAY_HIST = 120;
const PLAY_METRICS = [['lat', 'End-to-end latency', v => (Number.isFinite(v) ? `${Runtime.fmt(v)} ms` : '-')], ['ok', 'Success', v => (Number.isFinite(v) ? `${Runtime.fmt(v, 1)} %` : '-')],
  ['thr', 'Throughput', v => `${Runtime.fmt(v)} req/s`], ['lag', 'Event lag', v => (Number.isFinite(v) ? `${Runtime.fmt(v, 1)} s` : 'never catches up')], ['cost', 'Cost', v => `${Runtime.fmt(v, 1)} credits/h`]];

function playReduced() { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; }

function playBuild(keepState) {
  const V = PlayView; V.model = A.model;
  if (keepState && V.rt) V.rt.rebuild(V.over);   // new sandbox values, the same run
  else { V.rt = Runtime.load({ model: A.model, scenarios: A.scenarios, overrides: V.over, active: [...V.active] }); V.hist = {}; }
  V.sim = V.rt.graph; V.state = V.rt.state; V.active = V.rt.active;
  // Layers: a node sits one column right of its deepest caller, so calls read left to right.
  const depth = {}; for (const id of V.sim.order) { depth[id] = depth[id] || 0; for (const e of V.sim.kids(id)) depth[e.dst] = Math.max(depth[e.dst] || 0, depth[id] + 1); }
  const cols = []; for (const id of V.sim.order) (cols[depth[id]] ||= []).push(id);
  const tall = Math.max(1, ...cols.map(c => (c || []).length));
  V.pos = {};
  cols.forEach((c, i) => (c || []).forEach((id, j) => { V.pos[id] = { x: PLAY_W / 2 + 10 + i * (PLAY_W + PLAY_GAP_X), y: PLAY_H / 2 + 10 + j * (PLAY_H + PLAY_GAP_Y) + ((tall - c.length) * (PLAY_H + PLAY_GAP_Y)) / 2 }; }));
  V.size = [cols.length * (PLAY_W + PLAY_GAP_X) - PLAY_GAP_X + 20, tall * (PLAY_H + PLAY_GAP_Y) - PLAY_GAP_Y + 20];
}

function playStop() { if (PlayView.timer) clearInterval(PlayView.timer); PlayView.timer = null; }
function playStart() { if (A.play.on && !PlayView.timer && !PlayView.paused && !document.hidden) PlayView.timer = setInterval(playTick, Runtime.DT * 1000); }
const playShown = () => A.active === 'special:play' && !!document.getElementById('plRoot');
// The sim steps while playing whatever is in front; only drawing waits for the Play view to be showing.
function playTick() {
  const V = PlayView;
  if (!A.play.on) return playStop();
  if (!A.model || !A.model.elements.size) return;
  if (V.model !== A.model) playBuild(false);   // the model was edited: rebuild, the sandbox overrides stay
  V.rt.step();
  if (playShown() && V.domModel === A.model) playDraw(); else if (++V.ticks % 5 === 0) playStrip();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) playStop(); else playStart(); });

// The status bar pieces: the running state and a live strip (latency, success, worst finding) readable from any view.
function playStripText() {
  const V = PlayView; if (!A.play.on || !V.sim) return '';
  const mt = V.rt.metrics(), fi = V.rt.findings(), w = fi.find(f => f[0] === 'bad') || fi.find(f => f[0] === 'warn') || fi[0];
  return `${Number.isFinite(mt.lat) ? Runtime.fmt(mt.lat) + ' ms' : '-'} · ${Number.isFinite(mt.ok) ? Runtime.fmt(mt.ok, 1) + ' %' : '-'} ok · ${w ? w[1] : ''}`;
}
function playStatusHtml() {
  if (!A.play.on) return '';
  return `<button data-s="playstop" class="play-on" title="Stop the run and discard the sandbox (F5)">▶ Playing · Stop (F5)</button><button data-s="play" id="plStrip" class="play-strip" title="Open Play">${esc(playStripText())}</button>`;
}
function playStrip() { const b = document.getElementById('plStrip'); if (b) { const t = playStripText(); if (b.textContent !== t) b.textContent = t; } }

function playButton() {
  const b = document.getElementById('playToggle'); if (!b) return;
  b.textContent = A.play.on ? '■ Stop' : '▶ Play'; b.classList.toggle('on', A.play.on);
  b.title = A.play.on ? 'Stop the run and discard the sandbox (F5)' : 'Play: fork the design into a sandbox and run it (F5)'; b.setAttribute('aria-pressed', String(A.play.on));
}
const playOverCount = () => Object.values(PlayView.over).reduce((t, o) => t + Object.keys(o).length, 0);

function playBegin() {
  const V = PlayView;
  if (!A.root || !A.model || !A.model.elements.size) return toast('Open a folder with a design model first: there is nothing to play.', 'warning');
  A.play = { on: true, startedAt: Date.now(), over: {} };
  V.over = A.play.over; V.paused = false; V.base = null; V.active = new Set(); V.mult = 1; V.sel = null; V.last = '';
  document.body.classList.add('playing');
  playBuild(false); playButton(); renderStatus();
  openSpecial('special:play');   // renders the view, which starts the timer
  playStart();
}
async function playEnd() {
  const V = PlayView, n = playOverCount();
  if (n) { const r = await askChoice(`Discard ${n} sandbox change${n === 1 ? '' : 's'}?`, [{ value: 'discard', label: 'Discard', primary: true }, { value: 'cancel', label: 'Cancel' }]); if (r !== 'discard') return; }
  playStop(); A.play = { on: false, startedAt: 0, over: {} };
  V.over = A.play.over; V.sim = null; V.state = null; V.model = null; V.domModel = null; V.base = null; V.active = new Set(); V.mult = 1; V.sel = null; V.hist = {}; V.last = '';
  document.body.classList.remove('playing');
  playButton(); renderStatus();
  if (A.active === 'special:play') renderSpecial();
}
const playToggle = () => (A.play.on ? playEnd() : playBegin());
document.addEventListener('keydown', ev => { if (ev.key === 'F5' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) { ev.preventDefault(); playToggle(); } });
document.getElementById('playToggle').addEventListener('click', playToggle);
playButton();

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
    let sub = n.label;
    if (n.down) sub = 'Failed';
    else if (n.rule.sub) sub = n.rule.sub(n, s, { fmt: Runtime.fmt, p: Runtime.p, util: u, mult: state.mult || 1 });
    else sub += ` · ${Runtime.fmt(u * 100)}%`;
    h += `<g data-pl="${esc(n.id)}" style="cursor:pointer" opacity="${n.down ? .55 : 1}">${V.sel === n.id ? `<rect x="${x - 4}" y="${y - 4}" width="${PLAY_W + 8}" height="${PLAY_H + 8}" rx="8" fill="none" stroke="var(--accent)" stroke-width="2"/>` : ''}
      <rect x="${x}" y="${y}" width="${PLAY_W}" height="${PLAY_H}" rx="6" fill="var(--node)" stroke="${n.down ? 'var(--err)' : 'var(--edge)'}" stroke-width="1.5"/>
      <text x="${x + 10}" y="${y + 22}" font-size="13" font-weight="600" fill="var(--fg)">${esc(n.name.length > 17 ? n.name.slice(0, 16) + '…' : n.name)}</text>
      <text x="${x + 10}" y="${y + 40}" font-size="11" fill="var(--fg2)">${esc(sub)}</text>
      ${!n.rule.source ? `<rect x="${x + 1}" y="${y + PLAY_H - 6}" width="${(PLAY_W - 2) * (n.down ? 1 : u)}" height="5" rx="2" fill="${col}"/>` : ''}</g>`;
  }
  const svg = document.getElementById('plSvg'); if (svg) svg.innerHTML = h;
  const mt = V.rt.metrics();
  PLAY_METRICS.forEach(([k, , fmt]) => {
    const hs = V.hist[k] ||= []; hs.push(Number.isFinite(mt[k]) ? mt[k] : 0); if (hs.length > PLAY_HIST) hs.shift();
    const v = document.getElementById('plM_' + k), sp = document.getElementById('plS_' + k); if (!v) return;
    v.textContent = fmt(mt[k]);
    const bl = document.getElementById('plB_' + k);
    if (bl) { if (V.base) { const d = Runtime.delta(k, V.base[k], mt[k]); bl.textContent = `baseline ${fmt(V.base[k])}${d.text ? ' · ' + d.text : ''}`; bl.className = 'pl-base pl-d-' + d.cls; } else { bl.textContent = ''; bl.className = 'pl-base'; } }
    const lo = Math.min(...hs), hi = Math.max(...hs), r = hi - lo || 1;
    sp.setAttribute('points', hs.map((y, i) => `${(i / (PLAY_HIST - 1) * 100).toFixed(1)},${(22 - (y - lo) / r * 20).toFixed(1)}`).join(' '));
  });
  const fi = V.rt.findings(), html = fi.map(([c, t]) => `<li class="pl-${c}">${esc(t)}</li>`).join('');
  if (html !== V.last) { document.getElementById('plFind').innerHTML = html; V.last = html; }
  playLive(); playStrip(); playPanel(false);
}

// The panel under the bar: the open action (Drop N rows: time against rows, as modelled and as one batch call) or the long run's readout.
// Plain SVG on the theme's variables; the numbers come from rt.sweep / rt.job, nothing here knows a kind.
// The cost metric is named for the kind that has a cost (its label in the metamodel), so no kind is named here.
function playCostLabel() { const n = PlayView.sim.nodes.find(x => x.rule.cost); return n ? `Cost (${n.label})` : 'Cost'; }
function playCurve(sw, rows) {
  const W = 420, H = 150, L = 46, R = 8, T = 8, B = 22, xs = sw.rows.map(r => r.items), x1 = Math.max(...xs), lim = sw.limits.filter(l => l.items <= x1 * 2);
  const y1 = Math.max(...sw.rows.map(r => r.ms), ...lim.map(l => l.ms), 10), y0 = Math.max(1, Math.min(...sw.rows.map(r => r.batchMs), ...lim.map(l => l.ms), y1 / 10) / 2);
  // log axis: the batch line is far below the per-row one, so a straight axis would flatten it
  const X = v => L + v / x1 * (W - L - R), Y = v => H - B - (Math.log(Math.max(v, y0)) - Math.log(y0)) / (Math.log(y1) - Math.log(y0)) * (H - B - T);
  const line = (k, c, d) => `<polyline fill="none" stroke="var(${c})" stroke-width="2" ${d || ''} points="${sw.rows.map(r => `${X(r.items).toFixed(1)},${Y(r[k]).toFixed(1)}`).join(' ')}"/>`;
  const f = Runtime.fmt, t = v => (v >= 1000 ? `${f(v / 1000, 1)} s` : `${f(v)} ms`);
  return `<svg id="plCurve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Time against rows, as modelled and as one batch call"><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}" fill="var(--paper)" stroke="var(--edge)"/>
    ${lim.map(l => `<line x1="${L}" x2="${W - R}" y1="${Y(l.ms).toFixed(1)}" y2="${Y(l.ms).toFixed(1)}" stroke="var(--err)" stroke-dasharray="4 3"/><text x="${W - R - 2}" y="${(Y(l.ms) - 3).toFixed(1)}" text-anchor="end" font-size="9" fill="var(--err)">${esc(l.op)} ${t(l.ms)} at ${f(l.items)} rows</text>`).join('')}
    ${line('ms', '--warn')}${line('batchMs', '--accent')}
    <text x="${L - 4}" y="${T + 8}" text-anchor="end" font-size="9" fill="var(--fg2)">${t(y1)}</text><text x="${L - 4}" y="${H - B}" text-anchor="end" font-size="9" fill="var(--fg2)">${t(y0)}</text>
    <text x="${L}" y="${H - 8}" font-size="9" fill="var(--fg2)">1 row · time on a log scale</text><text x="${W - R}" y="${H - 8}" text-anchor="end" font-size="9" fill="var(--fg2)">${f(x1)} rows</text>
    ${rows ? `<line x1="${X(rows.items).toFixed(1)}" x2="${X(rows.items).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="var(--fg2)" stroke-dasharray="2 3"/>` : ''}</svg>`;
}
function playPanelHtml(c) {
  const V = PlayView, f = Runtime.fmt, t = v => (v >= 1000 ? `${f(v / 1000, 1)} s` : `${f(v)} ms`);
  if (c.mode === 'action') {
    const ctl = c.action, n = V.rows = Math.max(ctl.min, Math.min(ctl.max, V.rows || ctl.default));
    const sw = V.rt.sweep({ items: [...new Set([...Runtime.DEFAULT_ROWS, n])].sort((a, b) => a - b) });
    if (!sw) return `<h3>${esc(c.label)}</h3><p class="note">Nothing in the design starts this action.</p>`;
    const at = sw.rows.find(r => r.items === n), pe = sw.edges.length ? sw.edges.map(e => `${esc(e.name)} (${esc(e.fanout)})`).join(', ') : 'none: every call carries all the rows';
    return `<h3>${esc(c.label)}</h3><label>${esc(ctl.label)} <input type="number" id="plRows" min="${ctl.min}" max="${ctl.max}" step="${ctl.step}" value="${n}"></label>
      <p id="plRead"><b>${f(n)} rows:</b> ${t(at.ms)} as modelled (${f(at.calls)} calls) · ${t(at.batchMs)} as one batch (${f(at.batchCalls)} calls)</p>
      ${playCurve(sw, at)}<p class="note"><span style="color:var(--warn)">&#9632;</span> as modelled &nbsp;<span style="color:var(--accent)">&#9632;</span> one batch call &nbsp;<span style="color:var(--err)">&#9632;</span> scenario limit &nbsp;· one call per row on: <span id="plEdges">${pe}</span></p>`;
  }
  const j = V.rt.job(); if (!j) return `<h3>${esc(c.label)}</h3><p class="note">Nothing in the design is a long run.</p>`;
  const st = V.state.s[j.id] || {}, nt = j.notify;
  return `<h3>${esc(c.label)}: ${esc(j.name)}</h3><ul id="plJob"><li>Runs ${f(j.minS / 60, 1)} to ${f(j.maxS / 60, 1)} min${st.runLeft > 0 ? `, ${f(st.runLeft)} s left` : ''}; holds ${f(j.holds.slots)} slots of ${esc(j.holds.on.join(', ') || 'nothing')}</li>
    ${nt ? `<li>The person is told by ${nt.mode}${nt.interval ? ` every ${f(nt.interval)} s` : ''} (${esc(nt.edge)}): ${t(nt.delayMs)} after it ends (the next poll plus one call)</li>
    <li>${f(nt.polls)} polls during the run${nt.touches.length ? `, each loading ${esc(nt.touches.join(', '))}` : ''}: ${t(nt.pollMs)} when the run is not holding slots</li>
    ${nt.queuedMs > 1 ? `<li>A poll made while the run holds the slots is queued until it frees one (up to ${t(nt.queuedMs)} behind it)</li>` : ''}
    <li>User must keep the window open: <b>${nt.mustStayOpen ? 'yes' : 'no'}</b></li>` : '<li>Nothing is told: no relationship says how the person learns it ended (d.notify)</li>'}</ul>`;
}
function playPanel(force) {
  const V = PlayView, el = document.getElementById('plPanel'); if (!el) return;
  const c = V.panel && Runtime.controls().find(x => x.id === V.panel);
  if (!c) { el.hidden = true; V.panelHtml = ''; return; }
  if (!force && (V.pt = (V.pt || 0) + 1) % 5) return;
  if (document.activeElement && document.activeElement.id === 'plRows' && !force) return;   // do not rebuild under the field being typed in
  const h = playPanelHtml(c);
  if (h === V.panelHtml && !el.hidden) return;
  V.panelHtml = h; el.innerHTML = h; el.hidden = false;
  const inp = document.getElementById('plRows');
  if (inp) inp.addEventListener('change', () => { V.rows = Number(inp.value) || V.rows; playPanel(true); });
}

function playLive() {
  const V = PlayView, n = V.sel && V.sim.byId.get(V.sel), el = document.getElementById('plLive'); if (!n || !el) return;
  const s = V.state.s[n.id], f = Runtime.fmt;
  el.textContent = n.rule.live ? n.rule.live(n, s, { fmt: f, p: Runtime.p }) : `In ${f(s.inR)}/s · capacity ${f(s.cap)}/s · backlog ${f(s.backlog)} · dropping ${f(s.drop)}/s`;
}

function playParamText(n, k) {
  const q = n.params[k], v = q.value;
  return q.options ? `${q.options[v].label} · ${q.options[v].credits} cr/h` : `${Runtime.fmt(v, q.step < 1 ? 1 : 0)} ${q.unit}`;
}

function playInspector() {
  const V = PlayView, n = V.sel && V.sim.byId.get(V.sel), el = document.getElementById('plInsp'); if (!el) return;
  if (!n) { el.innerHTML = '<p class="note">Click an element to change it. Changes apply to the running sandbox only.</p>'; return; }
  const rows = Object.entries(n.params).map(([k, q]) => `<label for="plp_${k}">${esc(q.label)} <span class="pl-from pl-from-${q.from}" id="plf_${k}">${q.from}</span></label>
    <div class="pl-row"><input type="range" id="plp_${k}" data-plk="${k}" min="${q.min}" max="${Math.max(q.max, Math.ceil(q.value * 2))}" step="${q.step}" value="${q.value}"><output id="plo_${k}">${esc(playParamText(n, k))}</output><button type="button" class="lnk" data-plkeep="${k}" ${q.from === 'sandbox' ? '' : 'hidden'} title="Propose this value for the model, or a work item where the model has no property for it">Keep this</button></div>`).join('');
  const kindRow = !n.rule.source && !n.explicit ? `<div class="note">Treated as ${esc(n.label)}, inferred. <button type="button" class="lnk" data-plkeep="kind" title="Propose d.kind ${esc(n.kind)} on this element">Set d.kind</button></div>` : '';
  const calls = V.sim.kids(n.id).map(e => `<li>${esc(V.sim.byId.get(e.dst).name)}: ${e.async ? 'async' : 'sync'}${e.timeout != null ? `, timeout ${e.timeout} ms` : ''}${e.retries ? `, ${e.retries} retries` : ''}</li>`).join('');
  el.innerHTML = `<h3>${esc(n.name)}</h3><div class="note">${esc(n.why)}</div><div class="note pl-sandbox">Sandbox: changes are not saved to the model</div>${kindRow}${rows}
    <label class="check"><input type="checkbox" id="plDown" ${n.down ? 'checked' : ''}> Fail this element</label>
    ${calls ? `<div class="note">Calls (from the model)</div><ul class="pl-calls">${calls}</ul>` : ''}<div class="note" id="plLive"></div>`;
  playLive();
}

function playSetOver(id, k, v) { (PlayView.over[id] ||= {})[k] = v; playBuild(true); playPanel(true); }

// Keep this: never writes. A model edit becomes a diff card in the agent panel (Approve writes it, Decline changes nothing);
// a value the model has no property for becomes a work item card. Both are the cards the app already shows for proposals.
async function playKeep(id, key) {
  const V = PlayView, rps = V.sim.sources.reduce((t, n) => t + n.params.rps.value, 0) * (V.state.mult || 1), k = V.rt.keep({ id, key, rps });
  if (!k) return;
  if (k.type === 'edit') {
    if (modelSpans()) return toast(spansRefusal(), 'warning');
    const el = A.model.elements.get(id), before = A.modelText; let after;
    try { after = DesigncCanvas.dsl.setProperty(before, { kind: 'element', ref: el.ident || { line: el.line, name: el.name } }, k.prop, k.value).text; }
    catch (e) { return toast(`Cannot propose it: ${e.message}`, 'warning'); }
    return proposeCard('play_keep', { title: k.title, detail: k.detail, dsl: { before, after },
      preview: `<div class="diffhead">${esc(A.cfg.model)}</div>${diffHTML(...croppedDiff(before, after))}`,
      apply: async () => {
        if (A.modelText !== before) throw new Error('The model changed since this was proposed. Press Keep this again.');
        canvasHostFor().setText(after, { label: k.title }); AG.approved.set(A.cfg.model, Date.now()); await save(A.cfg.model); A.modelText = after; recompile(); renderAll({ keepEditor: true });
        return `${k.title}. Play keeps running on the new model.`;
      } });
  }
  const wid = Core.slugId(`W ${k.title}`, new Set((A.work || []).map(i => i.id)));
  const text = WORK_TEMPLATE(wid).replace('title: ""', `title: ${yamlStr(k.title)}`).replace('elements: []', `elements: ${JSON.stringify([k.name])}`) + `# ${k.detail}\n`;
  return proposeCard('play_keep', { title: `New work item ${wid}`, detail: k.detail, preview: `<pre class="yamlprev">${esc(text)}</pre>`,
    apply: async () => { AG.approved.set(`work/${wid}.yaml`, Date.now()); await host.write(`work/${wid}.yaml`, text); A.tree = await host.tree(); await loadWork(); renderAll({ keepEditor: true }); return `Created work/${wid}.yaml. Set its requirement and gate, then Start it from Work.`; } });
}

function renderPlay() {
  const V = PlayView, el = $('#special');
  if (!A.play.on) { el.innerHTML = '<div class="note" style="padding:16px">Not running. Press ▶ Play (F5) in the tab bar to fork the design into a sandbox and run it.</div>'; return; }
  if (!A.model || !A.model.elements.size) { playStop(); el.innerHTML = '<div class="note" style="padding:16px">No model is loaded, so there is nothing to play. Open a folder with a design model (or use Set up this folder) and press Play again.</div>'; return; }
  if (document.getElementById('plRoot') && V.domModel === A.model) { playStart(); return; }
  if (!V.sim || V.model !== A.model) playBuild(false);
  V.domModel = A.model;
  if (!V.sim.nodes.length) { el.innerHTML = '<div class="note" style="padding:16px">The model has no elements at container level.</div>'; return; }
  el.innerHTML = `<div class="pl" id="plRoot"><div class="pl-bar"><button type="button" id="plPlay"></button><button type="button" id="plReset" title="Drop every sandbox change and restart the run">Reset sandbox</button>
      <button type="button" id="plPin"></button>
      ${Runtime.controls().map(c => `<button type="button" data-plsc="${esc(c.id)}" data-plmode="${c.mode}" ${c.mode === 'toggle' || c.mode === 'action' ? 'aria-pressed="false"' : ''} title="${esc(c.what)}">${esc(c.label)}</button>`).join('')}<span class="spacer"></span>
      <span class="note">Runs a copy of ${esc(A.root ? A.root.name : 'the design')} in memory. Uncalibrated: kind defaults fill what the model does not say.</span></div>
    <div class="pl-panel" id="plPanel" hidden></div>
    <div class="pl-main"><svg id="plSvg" viewBox="0 0 ${V.size[0]} ${V.size[1]}" preserveAspectRatio="xMinYMin meet" role="img" aria-label="The design running"></svg><aside id="plInsp"></aside></div>
    <div class="pl-metrics">${PLAY_METRICS.map(([k, label]) => `<div class="pl-m"><div class="note">${esc(k === 'cost' ? playCostLabel() : label)}</div><b id="plM_${k}">-</b><span id="plB_${k}" class="pl-base"></span><svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline id="plS_${k}" fill="none" stroke="var(--accent)" stroke-width="1.5" vector-effect="non-scaling-stroke" points=""/></svg></div>`).join('')}</div>
    <div class="pl-cols"><section><h3>Findings</h3><ul id="plFind"></ul></section>
      <section><h3>What each element is treated as</h3><ul class="pl-kinds">${V.sim.kinds.map(k => `<li><b>${esc(k.name)}</b>: ${esc(k.why)}</li>`).join('')}</ul></section></div></div>`;
  const label = () => { $('#plPlay').textContent = V.paused ? 'Resume' : 'Pause'; $('#plPin').textContent = V.base ? 'Clear baseline' : 'Pin baseline'; document.querySelectorAll('[data-plsc][aria-pressed]').forEach(b => { const on = b.dataset.plmode === 'action' ? V.panel === b.dataset.plsc : V.active.has(b.dataset.plsc); b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on); }); };
  label();
  $('#plPlay').addEventListener('click', () => { V.paused = !V.paused; label(); if (V.paused) playStop(); else playStart(); });
  $('#plReset').addEventListener('click', () => { for (const k of Object.keys(V.over)) delete V.over[k]; V.active = new Set(); V.mult = 1; playBuild(false); V.last = ''; V.panel = null; V.panelHtml = ''; label(); playInspector(); playDraw(); });
  $('#plPin').addEventListener('click', () => { V.base = V.base ? null : { ...V.rt.metrics() }; label(); playDraw(); });
  document.querySelectorAll('[data-plsc]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.plsc, mode = b.dataset.plmode;
    if (mode === 'action') V.panel = V.panel === id ? null : id;       // an action asks for a count: its panel opens and closes
    else { V.rt.press(id); V.mult = V.state.mult; if (mode === 'run') V.panel = id; }
    V.panelHtml = ''; label(); playPanel(true); playDraw();
  }));
  // pointerdown, not click: the canvas is redrawn every tick, so a click's mouse down and up would land on different elements.
  $('#plSvg').addEventListener('pointerdown', ev => { const g = ev.target.closest('[data-pl]'); V.sel = g ? g.dataset.pl : null; playInspector(); playDraw(); });
  const insp = $('#plInsp');
  insp.addEventListener('click', ev => { const b = ev.target.closest('[data-plkeep]'); if (b && V.sel) playKeep(V.sel, b.dataset.plkeep); });
  insp.addEventListener('input', ev => {
    const n = V.sel && V.sim.byId.get(V.sel); if (!n) return;
    if (ev.target.id === 'plDown') { playSetOver(n.id, 'down', ev.target.checked ? 1 : 0); return; }
    const k = ev.target.dataset.plk; if (!k) return;
    playSetOver(n.id, k, +ev.target.value);
    const kb = insp.querySelector(`[data-plkeep="${k}"]`); if (kb) kb.hidden = false;
    const m = V.sim.byId.get(n.id); $('#plo_' + k).textContent = playParamText(m, k);
    const tag = $('#plf_' + k); tag.textContent = 'sandbox'; tag.className = 'pl-from pl-from-sandbox';
  });
  playInspector(); playDraw();
  V.paused ? playStop() : (playStop(), playStart());
}
