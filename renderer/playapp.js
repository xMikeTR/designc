/* designc desktop: the live app view of Play. While ▶ runs, each mockup that names a model relationship (spec.source.relationship) shows the state
   the runtime says the person sees, in the same frame the Mockups view draws (mockup:// with Look and tokens), docked beside the canvas.
   What a screen goes through comes from renderer/runtime/screens.js (pure); this file is the DOM around it:
     the pane #plApp on the canvas tab: picker, "Data from", the state chips with the time ("loading · 168 s"), Replay, the states the model reaches that the screen lacks (✗ + "Add <state> state")
     the same strip above the frame of the Mockups view while playing
     PlayApp.checks(rt, rows): the ✗ as canvas checks (overlay extra), PlayApp.popExtra(sel): "Show screens fed by this" and the Add buttons in the popover
   Nothing here runs when Play is off, and nothing writes but mvEditApply (a mockup draft edit, one undo step). Needs: A, PlayView, MV, mockupview.js, mockupeditview.js. */
const PlayApp = (() => {
  const PA = { mode: 'window', win: null, open: null, pick: null, items: [], replay: null, run: null, htmlKey: '', frameUrl: '', stripKey: '', loading: new Set() };
  const RS = RuntimeScreens;

  // Every mockup's spec we can read now; the others are read in the background and the next draw has them.
  function specs() {
    const out = {};
    for (const name of mvNames()) {
      const c = MV.cache[name];
      if (c && c.spec) out[name] = c.spec;
      else if (!PA.loading.has(name) && !(MV.loadErrors && MV.loadErrors[name])) { PA.loading.add(name); mvLoad(name).catch(() => {}).finally(() => PA.loading.delete(name)).catch(() => {}); }
    }
    return out;
  }
  function compute(rt, rows) {
    const all = specs();
    PA.items = Object.entries(all).map(([name, spec]) => ({ name, spec, tl: RS.timeline(rt, spec, { rows }) })).filter(i => i.tl)
      .map(i => ({ ...i, miss: RS.missing(i.tl, i.spec) }));
    return PA.items;
  }
  const item = name => PA.items.find(i => i.name === name) || null;
  const shownStep = it => {
    const r = PA.replay, run = runOf(it);
    if (run) return it.tl.steps.find(s => s.kind === run.kind) || RS.headline(it.tl);
    return r && r.name === it.name ? it.tl.steps[r.idx] : RS.headline(it.tl);
  };

  // ---------- the job started from the screen: its time is the model's clock (PlayView.clock, minutes), not the wall clock ----------
  const runSecs = r => ((PlayView.clock - r.start + RuntimeExplore.DAY) % RuntimeExplore.DAY) * 60;   // model seconds since Start, across midnight
  function runOf(it) {
    const r = PA.run; if (!r || r.name !== it.name || !it.tl.job) return null;
    if (!r.done) { r.now = RS.running(it.tl, runSecs(r)); r.done = r.now.kind === 'ready'; }
    return r.now;
  }
  // Every tick (playTick, after the clock step): the engine's own run counts down in real seconds and the explorer's conditions set it to 0, so the canvas takes the
  // time left from the model clock instead; the canvas and the strip then agree.
  function syncRun() {
    const r = PA.run, rt = PlayView.rt; if (!r || r.done || !rt || !rt.state.s[r.jobId]) return;
    rt.state.s[r.jobId].runLeft = Math.max(0, r.meanS - runSecs(r));
  }
  function cancelRun() { PA.run = null; PA.htmlKey = ''; PA.stripKey = ''; }
  function startJob(name) {
    const it = item(name), V = PlayView; if (!it || !it.tl.job || !V.rt || (PA.run && !PA.run.done)) return;
    if (!V.rt.startRun(it.tl.job.id)) return;
    if (PA.replay) { clearTimeout(PA.replay.timer); PA.replay = null; }
    PA.run = { name, jobId: it.tl.job.id, meanS: it.tl.job.meanS, start: V.clock, done: false, now: null }; PA.pick = name; draw();
  }

  // ---------- canvas checks: a state the model reaches and the screen does not design ----------
  function checks(rt, rows) {
    return compute(rt, rows).flatMap(it => it.tl.edge ? it.miss.map(m => ({ key: `screen:${it.name}:${m.kind}`, status: 'bad', target: { type: 'edge', id: it.tl.edge.id }, title: `Screen ${it.name}`, why: m.why, value: null })) : []);
  }

  // ---------- html ----------
  const chipHtml = (it, st, on) => {
    const bad = it.miss.some(m => m.kind === st.kind);
    return `<span class="pa-chip pa-${st.kind}${on ? ' on' : ''}${bad ? ' bad' : ''}" title="${esc(st.why || '')}">${bad ? '✗ ' : ''}${esc(RS.chip(it.tl, st))}</span>`;
  };
  function stripHtml(it) {
    const cur = shownStep(it), r = PA.replay && PA.replay.name === it.name, run = runOf(it), busy = !!(run && run.kind === 'waiting'), alt = RS.altChip(it.tl);
    return `<div class="pa-chips">${it.tl.steps.map(st => chipHtml(it, st, st === cur)).join('<span class="pa-then">then</span>')}${it.tl.risk ? `<span class="pa-chip pa-error risk${it.miss.some(m => m.kind === 'error') ? ' bad' : ''}" title="${esc(it.tl.risk.why)}">${it.miss.some(m => m.kind === 'error') ? '✗ ' : ''}${esc(RS.riskChip(it.tl))}</span>` : ''}
      ${run ? `<span class="pa-chip pa-${run.kind} pa-run on" title="The run started here, on the model's clock">${esc(run.text)}</span>` : ''}
      ${it.tl.job ? `<button type="button" class="btn" data-pa="start" data-name="${esc(it.name)}"${busy ? ' disabled' : ''} title="Start ${esc(it.tl.job.name)} from this screen and watch the wait on the model's clock">${busy ? 'Running…' : 'Start job'}</button>` : ''}
      <button type="button" class="btn" data-pa="replay" data-name="${esc(it.name)}" title="Play the screen through its states, time-compressed (5 s at most)">${r ? 'Replaying…' : 'Replay'}</button>
      <button type="button" class="btn" data-pa="poke" data-name="${esc(it.name)}" title="Play this screen's action now, at the simulated time and conditions of the run">Play this action</button></div>
      ${alt ? `<div class="pa-alt note" title="The same run told the other way">${esc(alt)}</div>` : ''}
      ${it.tl.edge ? '' : `<div class="note">${esc(it.tl.reason)}</div>`}
      ${it.miss.map(m => `<div class="pa-miss"><span>✗ ${esc(m.why)}</span> <button type="button" class="btn" data-pa="add" data-name="${esc(it.name)}" data-kind="${esc(m.kind)}">Add ${esc(m.kind)} state</button></div>`).join('')}`;
  }
  function sourceHtml(spec, dis = '') {
    if (!A.play.on && !RS.refOf(spec)) return '';   // not playing: the Edit panel is what it always was
    const rt = PlayView.rt; if (!rt) return '';
    const opts = RS.relationships(rt), cur = RS.refOf(spec), hit = cur ? RS.resolve(rt, cur) : null;
    return `<label class="mk-f">Data from (model)<select data-me="source" aria-label="Data from"${dis}><option value=""${cur ? '' : ' selected'}>(none)</option>${opts.map(o => `<option value="${esc(o.value)}"${hit && hit.id === o.id ? ' selected' : ''}>${esc(o.value)}</option>`).join('')}${cur && !hit ? `<option selected>${esc(cur)}</option>` : ''}</select></label>`;
  }
  function paneHtml(inWin) {
    const names = mvNames(), pick = names.includes(PA.pick) ? PA.pick : (PA.items[0] ? PA.items[0].name : names[0]), it = item(pick), c = MV.cache[pick], spec = c && c.spec;
    PA.pick = pick || null;
    const bound = new Set(PA.items.map(i => i.name));
    const rows = `${(PlayView.rows || 0).toLocaleString('en-GB')} rows`;
    let h = `<div class="pa-head"><b>Live app</b><span class="note">${rows}</span><span class="spacer"></span><button type="button" class="btn" data-pa="new">New screen</button>${inWin ? '<button type="button" class="btn" data-pa="dock" title="Put the live app back beside the canvas">Dock</button>' : '<button type="button" class="btn" data-pa="pop" title="Open the live app in its own window">Pop out</button>'}<button type="button" class="btn" data-pa="close" aria-label="Close the live app">✕</button></div>`;
    if (!names.length) return h + '<div class="note pa-note">No mockups yet. New screen makes one; set its Data from to a relationship of the model and it goes live here.</div>';
    h += `<div class="pa-row"><select data-pa-pick aria-label="Screen">${names.map(n => `<option value="${esc(n)}"${n === pick ? ' selected' : ''}>${esc(n)}${bound.has(n) ? ' · live' : ''}</option>`).join('')}</select>`
      + `<button type="button" class="btn" data-pa="edit" data-name="${esc(pick)}">Edit screen</button></div>`;
    if (spec) h += `<div class="pa-row pa-src">${sourceHtml(spec).replace('data-me="source"', 'data-pa-src')}</div>`;
    if (it) h += stripHtml(it);
    else h += '<div class="note pa-note">This screen is not bound to the model. Pick Data from to see the state the run puts it in.</div>';
    return h;
  }
  function frameUrl(it) {
    const step = it ? shownStep(it) : null, st = step ? RS.stateFor(it.spec, step.kind) : null;
    return mvFrameUrl(PA.pick, st || (step && step.kind === 'waiting' ? RS.stateFor(it.spec, 'loading') : null), false);   // no waiting state: its loading state stands in
  }

  // ---------- the pane ----------
  const isOpen = () => (PA.open === null ? PA.items.length > 0 : PA.open);
  function ensure(dcv) {
    let pane = dcv.querySelector('#plApp'); if (pane) return pane;
    pane = document.createElement('aside'); pane.id = 'plApp'; pane.className = 'pa-pane'; pane.setAttribute('aria-label', 'Live app');
    pane.innerHTML = '<div class="pa-top"></div><iframe class="pa-frame" title="Live app" sandbox="allow-scripts"></iframe>';
    for (const t of ['pointerdown', 'pointerup', 'dblclick', 'wheel', 'keydown', 'keyup']) pane.addEventListener(t, ev => { if (ev.key !== 'F5') ev.stopPropagation(); });
    dcv.appendChild(pane); PA.htmlKey = ''; PA.frameUrl = ''; return pane;
  }
  // The live app in its own OS window (Play window): a same-origin child of this renderer that this file drives directly, so there is one runtime and one set of handlers.
  function openWin() {
    if (PA.win && !PA.win.closed) return PA.win;
    const w = window.open('', 'designc-play', 'width=1100,height=800'); if (!w) return null;
    const d = w.document; d.title = 'Play';
    for (const l of document.querySelectorAll('link[rel="stylesheet"]')) { const n = d.createElement('link'); n.rel = 'stylesheet'; n.href = l.href; d.head.appendChild(n); }
    d.documentElement.className = document.documentElement.className; d.documentElement.setAttribute('style', document.documentElement.getAttribute('style') || '');
    d.body.className = 'pa-winbody';
    const pane = d.createElement('aside'); pane.id = 'plApp'; pane.className = 'pa-pane pa-win'; pane.setAttribute('aria-label', 'Live app');
    pane.innerHTML = '<div class="pa-top"></div><iframe class="pa-frame" title="Live app" sandbox="allow-scripts"></iframe>';
    d.body.appendChild(pane);
    d.addEventListener('click', onClick); d.addEventListener('change', onChange);
    d.addEventListener('keydown', ev => { if (ev.key === 'F5' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) { ev.preventDefault(); playToggle(); } });
    PA.win = w; PA.htmlKey = ''; PA.frameUrl = ''; return w;
  }
  function closeWin() { const w = PA.win; PA.win = null; if (w && !w.closed) { try { w.close(); } catch { /* already gone */ } } }
  window.addEventListener('pagehide', closeWin);   // reload or close of this window takes the Play window with it
  function drawWin() {
    if (PA.win && PA.win.closed) { PA.win = null; PA.open = false; return; }   // closed by hand: the live app is hidden, Play runs on; the toggle reopens it
    const w = openWin(); if (!w) { PA.mode = 'dock'; return; }
    const d = w.document, pane = d.getElementById('plApp'), top = pane.querySelector('.pa-top');
    const html = paneHtml(true);
    if (html !== PA.htmlKey && !(top.contains(d.activeElement) && d.activeElement.tagName === 'SELECT')) { PA.htmlKey = html; top.innerHTML = html; }
    const title = `Play · ${PA.pick || 'live app'}`; if (d.title !== title) d.title = title;
    const url = PA.pick && MV.cache[PA.pick] && MV.cache[PA.pick].spec ? frameUrl(item(PA.pick)) : 'about:blank', f = pane.querySelector('.pa-frame');
    if (url !== PA.frameUrl) { PA.frameUrl = url; f.src = url; }
  }
  function drawPane() {
    const dcv = A.active === 'special:canvas' ? document.querySelector('#special.dcv, #special .dcv') : null;
    const want = isOpen(), docked = dcv && dcv.querySelector('#plApp');
    if (want && PA.mode === 'window') {   // popped out: the canvas keeps its full width
      if (docked) { docked.remove(); PA.htmlKey = ''; PA.frameUrl = ''; }
      if (dcv && dcv.classList.contains('pa-open')) { dcv.classList.remove('pa-open'); fitSoon(); }
      drawWin(); return;
    }
    if (PA.win) { closeWin(); PA.htmlKey = ''; PA.frameUrl = ''; }
    if (!dcv) return;
    const had = dcv.classList.contains('pa-open');
    if (!want) { if (docked) docked.remove(); if (had) { dcv.classList.remove('pa-open'); fitSoon(); } return; }
    const pane = ensure(dcv);
    if (!had) { dcv.classList.add('pa-open'); fitSoon(); }
    const html = paneHtml(false), top = pane.querySelector('.pa-top');
    if (html !== PA.htmlKey && !(top.contains(document.activeElement) && document.activeElement.tagName === 'SELECT')) { PA.htmlKey = html; top.innerHTML = html; }
    const url = PA.pick && MV.cache[PA.pick] && MV.cache[PA.pick].spec ? frameUrl(item(PA.pick)) : 'about:blank', f = pane.querySelector('.pa-frame');
    if (url !== PA.frameUrl) { PA.frameUrl = url; f.src = url; }
  }
  const fitSoon = () => { if (A.canvasApi && A.canvasApi.fit) setTimeout(() => A.canvasApi && A.canvasApi.fit(), 30); };

  // ---------- the strip above the Mockups frame ----------
  function mkStrip() {
    const mk = document.querySelector('#special .mk'); if (!mk) return;
    let el = mk.querySelector('#plMkStrip');
    const it = A.play.on ? item(MV.name) : null;
    if (!it) { if (el) el.remove(); PA.stripKey = ''; return; }
    const html = stripHtml(it);
    if (!el) { el = document.createElement('div'); el.id = 'plMkStrip'; el.className = 'pa-mkstrip'; mk.insertBefore(el, mk.querySelector('.mk-body')); PA.stripKey = ''; }
    if (html !== PA.stripKey) { PA.stripKey = html; el.innerHTML = html; }
  }

  // ---------- each playDraw ----------
  function draw() {
    if (!A.play.on || !PlayView.rt) return;
    drawPane(); mkStrip();
  }
  function halt() {
    if (PA.replay) clearTimeout(PA.replay.timer);
    closeWin();
    Object.assign(PA, { open: null, pick: null, items: [], replay: null, run: null, htmlKey: '', frameUrl: '', stripKey: '' });
    const dcv = document.querySelector('#special.dcv, #special .dcv');
    if (dcv) { const p = dcv.querySelector('#plApp'); if (p) p.remove(); if (dcv.classList.contains('pa-open')) { dcv.classList.remove('pa-open'); fitSoon(); } }
    const s = document.getElementById('plMkStrip'); if (s) s.remove();
  }
  function toggle() { PA.open = !isOpen(); draw(); }

  // ---------- replay: the screen goes through the states the runtime says, in at most 5 s ----------
  function replay(name) {
    const it = item(name); if (!it) return;
    if (PA.replay) clearTimeout(PA.replay.timer);
    const plan = RS.schedule(it.tl); if (!plan.length) return;
    const r = PA.replay = { name, idx: 0, timer: null };
    PA.pick = name;
    const next = () => {
      draw();
      r.timer = setTimeout(() => { if (PA.replay !== r) return; if (r.idx + 1 >= plan.length) { PA.replay = null; draw(); return; } r.idx++; next(); }, plan[r.idx].realMs);
    };
    next();
  }

  // A worst-found case replayed from the run bar: the screen bound to the finding's relationship (or the first live one) plays through.
  function replayFor(row) {
    const edge = row && row.target && row.target.type === 'edge' ? row.target.id : null;
    const it = (row && row.screen && item(row.screen)) || PA.items.find(i => i.tl.edge && i.tl.edge.id === edge) || PA.items[0];
    if (!it) return; PA.open = true; PA.pick = it.name; replay(it.name);
  }

  // ---------- from the canvas ----------
  function popExtra(sel) {
    if (!sel || !PlayView.rt) return '';
    const names = RS.screensFor(PlayView.rt, Object.fromEntries(PA.items.map(i => [i.name, i.spec])), sel);
    if (!names.length) return '';
    return `<div class="pa-pop"><b>Screens fed by this</b>${names.map(n => { const it = item(n); return `<div class="pa-miss"><button type="button" class="btn" data-pa="show" data-name="${esc(n)}">Show ${esc(n)}</button> <span class="note">${esc(RS.chip(it.tl, RS.headline(it.tl)))}</span></div>${it.miss.map(m => `<div class="pa-miss"><span>✗ no ${esc(m.kind)} state</span> <button type="button" class="btn" data-pa="add" data-name="${esc(n)}" data-kind="${esc(m.kind)}">Add ${esc(m.kind)} state</button></div>`).join('')}`; }).join('')}</div>`;
  }

  // ---------- clicks ----------
  async function act(b) {
    const a = b.dataset.pa, name = b.dataset.name;
    if (a === 'start') startJob(name);
    else if (a === 'replay' || a === 'poke') replay(name);   // poke: the same play-through, at the run's current clock and conditions (the framed mockup is cross-origin, so its own button cannot be mapped)
    else if (a === 'close') { PA.open = false; draw(); }
    else if (a === 'dock') { PA.mode = 'dock'; PA.open = true; draw(); }
    else if (a === 'pop') { PA.mode = 'window'; PA.open = true; draw(); }
    else if (a === 'show') { PA.open = true; PA.pick = name; if (A.active !== 'special:canvas') openSpecial('special:canvas'); draw(); }
    else if (a === 'edit') { mockupOpen(name); const it = item(name), st = it ? shownStep(it) : null; if (st && RS.stateFor(it.spec, st.kind)) { MV.state = RS.stateFor(it.spec, st.kind); renderMockups(); } }
    else if (a === 'new') { await mockupNew(); draw(); }
    else if (a === 'add') {
      MV.name = name;
      await mvEditApply(s => MockupEdit.addState(s, b.dataset.kind));
      PA.htmlKey = ''; PA.stripKey = ''; if (PlayView.rt) compute(PlayView.rt, PlayView.rows); draw();
      if (typeof playPopover === 'function') { PlayView.popHtml = ''; playPopover(); }
    }
  }
  async function setSource(ref) {
    await mvEditApply(s => MockupEdit.setSource(s, ref));
    if (PlayView.rt) compute(PlayView.rt, PlayView.rows);
    PA.htmlKey = ''; draw();
  }
  function onClick(ev) { const b = ev.target.closest && ev.target.closest('[data-pa]'); if (b && A.play.on && !b.closest('#plPop')) act(b); }
  function onChange(ev) {
    const t = ev.target; if (!t.closest || !A.play.on) return;
    if (t.matches('[data-pa-pick]')) { PA.pick = t.value; MV.name = t.value; PA.htmlKey = ''; draw(); }
    else if (t.matches('[data-pa-src]') && PA.pick) { MV.name = PA.pick; setSource(t.value).catch(e => console.error('Data from failed', e)); }
  }
  document.addEventListener('click', onClick); document.addEventListener('change', onChange);   // the Play window gets the same two in openWin

  return { specMap: specs, replayFor, checks, popExtra, sourceHtml, draw, halt, syncRun, cancelRun, toggle, act, mkStrip, replay, state: PA };
})();
