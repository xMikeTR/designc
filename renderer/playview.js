// Play on the Design canvas: ▶ forks the design into a sandbox and runs it, and the real canvas shows the numbers (renderer/runtime/overlay.js draws them).
// A classic script loaded after app.js and the runtime scripts (shared global scope: A, esc, askChoice, save, canvasHostFor are used only after boot).
//
// The fork is the Monaco buffers the app already holds. Every edit (canvas, DSL editor, properties) lands in a buffer and A.modelText / A.modelFiles;
// disk is written only by save(), which is blocked while playing. ▶ snapshots the text of the model files; ■ either keeps the edits (save) or puts the snapshot back.
const PlayView = { rt: null, model: null, timer: null, drawAt: 0, ov: null, base: null, start: null, rows: 50, sel: null, popHtml: '' };
A.play = { on: false, snap: null };
const PLAY_DRAW_MS = 250;   // the overlay is redrawn about four times a second; the run itself ticks every Runtime.DT

// The files that make up the model: the entry file and whatever it !includes.
const playPaths = () => [A.cfg.model, ...((A.model && A.model.sources) || []).slice(1).map(s => s.path).filter(Boolean)];
function playTexts() {
  const o = {};
  for (const p of playPaths()) { const b = A.buffers.get(p); o[p] = b ? b.model.getValue() : p === A.cfg.model ? A.modelText : (A.modelFiles || {})[p] || ''; }
  return o;
}
const playLayout = () => (A.canvasLayout ? JSON.parse(JSON.stringify(A.canvasLayout)) : A.canvasLayout);
const playTag = id => (A.play.on && (id === 'special:canvas' || playPaths().includes(id)) ? ' (sandbox)' : '');
// save() asks first: while playing a model file is not written, the person is told, not silently ignored.
function playBlocksSave(id) {
  if (!A.play.on || !playPaths().includes(id)) return false;
  toast('Saving is paused while Play runs: your edits are in the sandbox. Press ■ Stop to keep or discard them.', 'warning');
  return true;
}

// A rebuilt runtime for the edited model, carrying the clock and each element's state over (a kind that changed starts fresh).
function playLoad(old) {
  const rt = Runtime.load({ model: A.model, scenarios: A.scenarios || [], active: old ? [...old.active] : [] });
  if (old) {
    rt.state.t = old.state.t; rt.state.mult = old.state.mult;
    for (const id of Object.keys(rt.state.s)) { const o = old.state.s[id]; if (o && o.kind === rt.state.s[id].kind) rt.state.s[id] = o; }
    for (const id of Object.keys(rt.state.e)) if (old.state.e[id]) rt.state.e[id] = old.state.e[id];
  }
  return rt;
}
// Keep rt in step with the model: a model change rebuilds it (same run); a model Runtime cannot load leaves the last good run in place.
function playSync(force) {
  const V = PlayView;
  if (!A.play.on || !A.model || !A.model.elements.size) return false;
  if (V.rt && V.model === A.model && !force) return true;
  try { V.rt = playLoad(V.rt); } catch (e) { V.model = A.model; return !!V.rt; }
  V.model = A.model; V.ov = null; return true;
}
function playCollect() {
  const V = PlayView; if (!V.rt) return null;
  V.ov = RuntimeOverlay.collect(V.rt, { rows: V.rows, base: V.base, start: V.start, extra: PlayApp.checks(V.rt, V.rows) });
  return V.ov;
}
// What the canvas asks for each time it draws (host.overlay): the numbers and marks, or null when nothing plays.
function playOverlay() {
  if (!A.play.on || !playSync()) return null;
  return PlayView.ov || playCollect();
}

function playStop() { if (PlayView.timer) clearInterval(PlayView.timer); PlayView.timer = null; }
function playStart() { if (A.play.on && !PlayView.timer && !document.hidden) PlayView.timer = setInterval(playTick, Runtime.DT * 1000); }
function playTick() {
  const V = PlayView;
  if (!A.play.on) return playStop();
  if (!playSync()) return;
  V.rt.step();
  const now = performance.now(); if (now - V.drawAt >= PLAY_DRAW_MS) { V.drawAt = now; playDraw(); }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) playStop(); else playStart(); });

// ---------- status bar ----------
function playStripText() {
  const V = PlayView; if (!A.play.on || !V.rt) return '';
  const bad = V.ov ? V.ov.checks.filter(c => c.status === 'bad').length : 0;
  return `${bad ? `✗ ${bad} · ` : ''}${RuntimeOverlay.stripText(V.rt, V.rt.findings())}`;
}
function playStatusHtml() {
  if (!A.play.on) return '';
  return `<button data-s="playstop" class="play-on" title="Stop the run: keep or discard the sandbox edits (F5)">▶ Playing · Stop (F5)</button><button data-s="play" id="plStrip" class="play-strip" title="Show the running design">${esc(playStripText())}</button>`;
}
function playStrip() { const b = document.getElementById('plStrip'); if (b) { const t = playStripText(); if (b.textContent !== t) b.textContent = t; } }
function playButton() {
  const b = document.getElementById('playToggle'); if (!b) return;
  b.textContent = A.play.on ? '■ Stop' : '▶ Play'; b.classList.toggle('on', A.play.on);
  b.title = A.play.on ? 'Stop the run: keep or discard the sandbox edits (F5)' : 'Play: run the design on the canvas; edits go to a sandbox (F5)'; b.setAttribute('aria-pressed', String(A.play.on));
}

// ---------- the canvas: run bar and the popover ----------
const playStage = () => (A.active === 'special:canvas' ? document.querySelector('#special .dcv-stage') : null);
function playEnsureBar(stage) {
  let bar = stage.querySelector('#plBar'); if (bar) return bar;
  const V = PlayView;
  bar = document.createElement('div'); bar.id = 'plBar'; bar.className = 'pl-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Play run bar');
  bar.innerHTML = `<b class="pl-tag" title="Edits apply to a copy; nothing is written until you stop and keep them">▶ Sandbox</b>
    <label>Rows <input type="number" id="plRows" min="1" max="100000" step="1" value="${V.rows}"></label>
    <label>Traffic × <input type="number" id="plMult" min="0.1" max="100" step="0.5" value="${V.rt ? V.rt.state.mult : 1}"></label>
    <button type="button" id="plPin"></button><button type="button" id="plJobs" title="Begin the long runs: what they hold shows, and what waits behind them">Start jobs</button>
    <button type="button" id="plLive" title="Show the screens the model feeds, in the state the run puts them in">Live app</button><button type="button" id="plCold" title="Empty every cache and warm pool">Cold start</button><button type="button" id="plReset" title="Restart the run on the edited design">Reset</button>
    <span id="plRead2" class="pl-delta"></span><span class="note">Not saved until Stop → Keep.</span>`;
  for (const t of ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'keydown', 'keyup']) bar.addEventListener(t, ev => { if (ev.key !== 'F5') ev.stopPropagation(); });
  bar.addEventListener('change', ev => {
    if (ev.target.id === 'plRows') V.rows = Math.max(1, Math.round(Number(ev.target.value)) || V.rows);
    if (ev.target.id === 'plMult' && V.rt) V.rt.state.mult = Math.max(0.1, Number(ev.target.value) || 1);
    playDraw();
  });
  bar.addEventListener('click', ev => {
    const id = ev.target.id; if (!V.rt) return;
    if (id === 'plPin') V.base = V.base ? null : { m: { ...V.rt.metrics() }, values: { ...(V.ov ? V.ov.values : {}) } };
    else if (id === 'plJobs') V.rt.startRuns();
    else if (id === 'plLive') PlayApp.toggle();
    else if (id === 'plCold') V.rt.coldStart();
    else if (id === 'plReset') { V.rt = Runtime.load({ model: A.model, scenarios: A.scenarios || [] }); V.model = A.model; }
    else return;
    playDraw();
  });
  stage.appendChild(bar); return bar;
}
function playEnsurePop(stage) {
  let pop = stage.querySelector('#plPop'); if (pop) return pop;
  pop = document.createElement('aside'); pop.id = 'plPop'; pop.className = 'pl-pop'; pop.hidden = true; pop.setAttribute('aria-label', 'Why this is marked');
  for (const t of ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'keydown']) pop.addEventListener(t, ev => ev.stopPropagation());
  pop.addEventListener('click', ev => { if (ev.target.closest('[data-plclose]')) { PlayView.sel = null; playPopover(); } const b = ev.target.closest('[data-pa]'); if (b) PlayApp.act(b); });
  stage.appendChild(pop); return pop;
}
function playPopover() {
  const V = PlayView, stage = playStage(); if (!stage) return;
  const pop = playEnsurePop(stage), body = V.sel && V.rt && V.ov ? RuntimeOverlay.popoverHtml(V.rt, V.sel, V.ov, { rows: V.rows, base: V.base || V.start }) : '';
  if (!body) { pop.hidden = true; V.popHtml = ''; return; }
  const html = `<button type="button" class="x" data-plclose aria-label="Close">✕</button>${body}${PlayApp.popExtra(V.sel)}`;
  if (html !== V.popHtml) { V.popHtml = html; pop.innerHTML = html; }
  pop.hidden = false;
}
// The canvas tells the host what was selected (host.onSelect); while playing that opens the popover for it.
function playSelect(sel) {
  if (!A.play.on || !sel) return;
  PlayView.sel = sel.kind === 'rel' ? (sel.id ? { type: 'edge', id: sel.id } : null) : sel.id ? { type: 'node', id: sel.id } : null;
  playPopover();
}

function playDraw() {
  const V = PlayView; if (!A.play.on || !V.rt) return;
  playCollect(); playStrip();
  const stage = playStage(); if (!stage) return;
  const bar = playEnsureBar(stage);
  if (A.canvasApi) A.canvasApi.redraw();
  const set = (id, v) => { const el = bar.querySelector('#' + id); if (el && document.activeElement !== el) el.value = v; };
  set('plRows', V.rows); set('plMult', V.rt.state.mult);
  bar.querySelector('#plPin').textContent = V.base ? 'Clear baseline' : 'Pin baseline';
  bar.querySelector('#plRead2').innerHTML = RuntimeOverlay.deltaText(V.rt.metrics(), V.base).map(d => `<span class="pl-d-${d.cls}">${esc(d.text)}</span>`).join(' · ');
  playPopover(); PlayApp.draw();
}

// ---------- ▶ and ■ ----------
function playBegin() {
  const V = PlayView;
  if (!A.root || !A.model || !A.model.elements.size) return toast('Open a folder with a design model first: there is nothing to play.', 'warning');
  A.play = { on: true, snap: { files: playTexts(), layout: playLayout() } };
  V.rt = null; V.model = null; V.ov = null; V.base = null; V.start = null; V.sel = null; V.popHtml = '';
  V.rows = Math.max(50, ...(A.scenarios || []).map(s => (s.measure && s.measure.items) || 0));   // the largest drop a scenario names, so its ✗ and time are on show
  if (!playSync()) { A.play = { on: false, snap: null }; return toast('The model does not load for Play yet.', 'warning'); }
  { const ov0 = playCollect(); V.start = { m: { ...V.rt.metrics() }, values: { ...ov0.values }, perItem: ov0.perItem }; }   // how the design stood at ▶: the popovers' before, with no pinned baseline
  document.body.classList.add('playing');
  playButton(); renderTabs(); renderStatus();
  if (modelSpans()) toast(`This model spans ${A.model.sources.length} files: the canvas cannot show it, so Play shows its numbers in the status bar. Edits still go to the sandbox.`, 'info');
  else openSpecial('special:canvas');
  playStart(); V.drawAt = performance.now(); playDraw();
}
function playHalt() {
  playStop(); PlayApp.halt();
  const stage = playStage(); if (stage) for (const id of ['plBar', 'plPop']) { const el = stage.querySelector('#' + id); if (el) el.remove(); }
  Object.assign(PlayView, { rt: null, model: null, ov: null, base: null, start: null, sel: null, popHtml: '' });
  document.body.classList.remove('playing');
}
async function playEnd() {
  const snap = A.play.snap, now = playTexts(), d = RuntimeOverlay.forkDiff(snap.files, now);
  const layChanged = JSON.stringify(A.canvasLayout ?? null) !== JSON.stringify(snap.layout ?? null), n = d.count + (layChanged ? 1 : 0);
  let choice = 'discard';
  if (n) {
    const where = [...d.files.map(f => f.path), ...(layChanged ? ['the canvas layout'] : [])].join(', ');
    choice = await askChoice(`The sandbox has ${n} change${n === 1 ? '' : 's'} (${where}). Keep them, or go back to the design as it was when you pressed Play?`,
      [{ value: 'keep', label: `Keep ${n} change${n === 1 ? '' : 's'}`, primary: true }, { value: 'discard', label: 'Discard' }, { label: 'Cancel', value: null }]);
    if (!choice) return;   // Cancel: it keeps running
  }
  playHalt(); A.play = { on: false, snap: null };
  if (choice === 'keep') {
    for (const f of d.files) { if (A.buffers.get(f.path)) await save(f.path); else await host.write(f.path, now[f.path]); }
    if (layChanged) host.write(layoutPathFor(A.cfg.model), JSON.stringify(A.canvasLayout)).catch(() => {});
    toast(`Kept ${n} change${n === 1 ? '' : 's'}.`);
  } else {
    for (const [p, text] of Object.entries(snap.files)) {
      const b = A.buffers.get(p);
      if (b) { if (b.model.getValue() !== text) b.model.setValue(text); } else if (p === A.cfg.model) A.modelText = text; else (A.modelFiles = A.modelFiles || {})[p] = text;
    }
    A.canvasLayout = snap.layout;
    if (n) toast('Discarded the sandbox: the design is as it was when you pressed Play.');
  }
  playButton(); recompile(); renderAll({ keepEditor: true }); renderTabs(); renderStatus();
}
const playToggle = () => (A.play.on ? playEnd() : playBegin());
document.addEventListener('keydown', ev => { if (ev.key === 'F5' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) { ev.preventDefault(); playToggle(); } });
document.getElementById('playToggle').addEventListener('click', playToggle);
playButton();
