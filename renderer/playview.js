// Play on the Design canvas: ▶ forks the design into a sandbox and runs it, and the real canvas shows the numbers (renderer/runtime/overlay.js draws them).
// A classic script loaded after app.js and the runtime scripts (shared global scope: A, esc, askChoice, save, canvasHostFor are used only after boot).
//
// The fork is the Monaco buffers the app already holds. Every edit (canvas, DSL editor, properties) lands in a buffer and A.modelText / A.modelFiles;
// disk is written only by save(), which is blocked while playing. ▶ snapshots the text of the model files; ■ either keeps the edits (save) or puts the snapshot back.
const PlayView = { rt: null, model: null, timer: null, drawAt: 0, ov: null, base: null, start: null, rows: 50, sel: null, popHtml: '',
  ex: null, exJob: null, exTimer: null, exBusy: false, clock: PLAY_CLOCK0(), live: true, case: null, appliedKey: null, barKey: '',
  sug: null, cal: null, calStart: null, calKey: '', calWarn: '', beginning: false, model0: null };
A.play = { on: false, snap: null };   // while playing it also holds variants: [{id, name, files, layout}] and active (renderer/playvariants.js)
A.calibration = { files: [], bad: [], sources: [], notes: [], live: [] };   // play/calibration/*.json as main read them (calibration-io.js); validated against the model in playLoad
function PLAY_CLOCK0() { return 9 * 60; }   // a run starts at 09:00 of the simulated day
const PLAY_EX_DEBOUNCE_MS = 400, PLAY_EX_SLICE_MS = 40;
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
// Calibration is a layer under the sandbox: the measured params reach the engine as `overrides` (renderer/calibration/play.js), the engine is unaware of it.
function playLoad(old) {
  const V = PlayView, rt0 = Runtime.load({ model: A.model });   // the model alone: which params it sets, which kind each element is
  if (!V.calStart) V.calStart = CalibrationPlay.modelParams(rt0.graph);   // the first load of a run is how the model stood at ▶
  const cal = V.cal = CalibrationPlay.resolve({ graph0: rt0.graph, model: A.model, kinds: rt0.kinds, files: A.calibration.files, start: V.calStart });
  playCalWarn(cal);
  const rt = Runtime.load({ model: A.model, scenarios: A.scenarios || [], active: old ? [...old.active] : [], overrides: cal.overrides });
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
  try { V.rt = playLoad(V.rt); } catch (e) { V.model = A.model; playVarEdited(); return !!V.rt; }
  V.model = A.model; playVarEdited(); V.ov = null; V.appliedKey = null; playExploreSoon(); return true;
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
  playClockStep(); PlayApp.syncRun();
  V.rt.step();
  const now = performance.now(); if (now - V.drawAt >= PLAY_DRAW_MS) { V.drawAt = now; playDraw(); }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) playStop(); else playStart(); });

// ---------- what can happen: the explorer, the simulated clock, replay ----------
// The explorer (renderer/runtime/explore.js) walks the conditions the model allows over one simulated day and keeps the worst case of each check.
// It re-runs on ▶ and, debounced, on every model edit, in slices so the canvas stays live. The clock then says which of those conditions hold now.
const playDay = () => RuntimeExplore.DAY;
function playExploreSoon(ms = PLAY_EX_DEBOUNCE_MS) {
  const V = PlayView; if (V.exTimer) clearTimeout(V.exTimer);
  V.exJob = null; V.exTimer = setTimeout(() => { V.exTimer = null; playExploreRun(); }, ms);
}
function playExploreRun() {
  const V = PlayView; if (!A.play.on || !V.rt) return;
  const job = V.exJob = RuntimeExplore.start(V.rt, { screens: PlayApp.specMap() });
  const slice = () => {
    if (V.exJob !== job || !A.play.on) return;
    job.step(PLAY_EX_SLICE_MS);
    if (!job.done) { V.exTimer = setTimeout(slice, 0); return; }
    V.exTimer = null; V.ex = job.result(); V.exJob = null; V.appliedKey = null; V.barKey = ''; playDraw(); playVarAfterExplore();
  };
  slice();
}
// Put the sandbox in a condition: traffic, which jobs run (and how long they have left), which nodes are cold.
function playApplyCase(cond, cold) { RuntimeExplore.apply(PlayView.rt, cond, { cold: cold || [] }); }
function playClockStep() {
  const V = PlayView; if (!V.rt || !V.ex) return;
  const w = V.ex.world, DAY = playDay();
  if (V.case) { playApplyCase(V.case.cond, []); return; }   // a replay holds its conditions; cold nodes were made cold once, when it started
  if (!V.live) return;
  const prev = V.clock; V.clock = (V.clock + Runtime.DT) % DAY;   // one simulated minute per real second
  const cur = RuntimeExplore.conditionAt(w, V.clock, { assumed: false }), key = `${cur.traffic}|${cur.jobs.map(j => j.id).sort()}`;
  const crossed = Math.floor(prev) !== Math.floor(V.clock) ? RuntimeExplore.coldAt(w, Math.floor(V.clock)) : [];
  if (key !== V.appliedKey || crossed.length) { V.appliedKey = key; playApplyCase(cur, crossed); }
}
// Replay: the clock, the jobs, cold or warm, the rows and the traffic of that finding, shown on the canvas, and the bound screen played through.
function playReplay(i) {
  const V = PlayView, row = V.ex && V.ex.rows[i]; if (!row || !row.conditions || !V.rt) return;
  const c = row.conditions; PlayApp.cancelRun();
  V.live = false; V.clock = c.t; if (!V.case) V.rowsBefore = V.rows; if (c.rows != null) V.rows = c.rows;
  V.case = { key: row.key, cond: { t: c.t, jobs: c.jobs.map(j => ({ id: j.id, leftS: j.leftS })), traffic: c.traffic }, cold: c.coldIds };
  playApplyCase(V.case.cond, V.case.cold); V.barKey = '';
  for (let k = 0; k < 100; k++) { playApplyCase(V.case.cond, k ? [] : V.case.cold); V.rt.step(); }
  playDraw(); PlayApp.replayFor(row);
}
function playRestoreRows() { const V = PlayView; if (V.rowsBefore != null) { V.rows = V.rowsBefore; V.rowsBefore = null; } }
function playGoLive() { const V = PlayView; PlayApp.cancelRun(); playRestoreRows(); V.rt = playLoad(null); V.model = A.model; V.ov = null; V.case = null; V.live = true; V.appliedKey = null; V.barKey = ''; playDraw(); }
function playSetClock(min) { const V = PlayView; PlayApp.cancelRun(); V.case = null; V.live = false; V.clock = ((min % playDay()) + playDay()) % playDay(); V.appliedKey = null; V.barKey = ''; if (V.ex) { playApplyCase(RuntimeExplore.conditionAt(V.ex.world, V.clock, { assumed: false }), RuntimeExplore.coldAt(V.ex.world, Math.floor(V.clock))); } playDraw(); }

// The one-day strip: usage windows (shaded), job bands, peaks, cold starts, and the cursor at the simulated time.
function playTimelineSvg() {
  const V = PlayView, tl = V.ex && V.ex.timeline; if (!tl) return '';
  const W = 1440, rowH = 12, rows = [];
  for (const s of tl.sources) rows.push({ cls: 'use', label: s.name + (s.assumed ? ' (any time, assumed)' : ''), segs: s.segs, dashed: s.assumed });
  for (const j of tl.jobs) rows.push({ cls: 'job', label: j.name + (j.assumed ? ' (no schedule: assumed)' : ''), segs: j.segs, dashed: j.assumed });
  const H = rows.length * rowH + 12, bar = (a, b, y, cls, tip) => `<rect class="${cls}" x="${a}" y="${y}" width="${Math.max(2, b - a)}" height="${rowH - 2}"><title>${esc(tip)}</title></rect>`;
  let g = rows.map((r, i) => r.segs.map(([a, b]) => bar(a, b, 12 + i * rowH, `pl-tl-${r.cls}${r.dashed ? ' assumed' : ''}`, `${r.label} ${RuntimeExplore.hhmm(a)}-${RuntimeExplore.hhmm(b)}`)).join('')).join('');
  g += tl.peaks.map(k => `<rect class="pl-tl-peak" x="${k.from}" y="0" width="${Math.max(2, k.to - k.from)}" height="9"><title>${esc(`${k.name} peak x${k.mult} ${RuntimeExplore.hhmm(k.from)}-${RuntimeExplore.hhmm(k.to)}`)}</title></rect>`).join('');
  g += tl.cold.map(k => `<path class="pl-tl-cold" d="M${k.t} 0l-4 8h8z"><title>${esc(`${k.name} cold at ${RuntimeExplore.hhmm(k.t)}`)}</title></path>`).join('');
  const cur = V.case ? V.case.key : null;
  return `<svg id="plTl" class="pl-tl" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px" role="img" aria-label="One simulated day: usage windows, jobs, peaks. Click to set the clock." data-case="${esc(cur || '')}">${g}<line class="pl-tl-cur" x1="${V.clock}" x2="${V.clock}" y1="0" y2="${H}"></line></svg><div class="pl-tl-axis"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>`;
}
function playFindHtml() {
  const V = PlayView, ex = V.ex;
  if (!ex) return '<div class="note">Exploring what the model allows...</div>';
  const mark = { bad: '✗', unknown: '?', ok: '✓' };
  const rows = ex.rows.map((r, i) => `<li class="pl-f pl-f-${r.status}${V.case && V.case.key === r.key ? ' on' : ''}" data-key="${esc(r.key)}"><span class="pl-f-m">${mark[r.status]}</span><span class="pl-f-t">${esc(r.text)}</span>${r.conditions ? `<button type="button" class="btn" data-plrp="${i}" title="Set the sandbox to this case and show it on the canvas and the live app">Replay</button>` : ''}</li>`).join('');
  return `<ul class="pl-finds" id="plFinds">${rows || '<li class="note">Nothing the model allows breaks a check.</li>'}</ul>`;
}
function playClockText() {
  const V = PlayView; return `${RuntimeExplore.hhmm(V.clock)}${V.case ? ' · replay' : V.live ? ' · live' : ' · held'}`;
}

// ---------- calibration: measured params under the sandbox ----------
// play/calibration/*.json (main: calibration-io.js) are read when ▶ starts and after a refresh. A file that does not validate against the
// model is ignored and named in a warning; entries that map to no element are listed in the run bar.
async function playCalLoad() {
  try { const r = await host.calibrationLoad(); A.calibration = { files: r.files || [], bad: r.bad || [], sources: r.sources || [], notes: r.notes || [], live: r.live || [] }; }
  catch { A.calibration = { files: [], bad: [], sources: [], notes: [], live: [] }; }
}
function playCalWarn(cal) {
  const V = PlayView, bad = [...cal.bad, ...(A.calibration.bad || []).map(b => ({ name: b.name, errors: [b.error] }))];
  const key = bad.map(b => b.name + ':' + b.errors.join('|')).join(';');
  if (key === V.calWarn) return;
  V.calWarn = key;
  if (bad.length) toast(`Calibration ignored: ${bad.map(b => `${b.name} (${b.errors[0]}${b.errors.length > 1 ? `, +${b.errors.length - 1} more` : ''})`).join('; ')}. Play runs on the model.`, 'warning');
}
async function playCalRefresh() {
  const V = PlayView; if (!A.play.on || !A.model) return;
  const g0 = Runtime.load({ model: A.model }).graph, els = CalibrationPlay.elementsOf(g0, A.model), rels = CalibrationPlay.relationsOf(g0);
  const sug = { suggestions: [], unsure: [] };
  await playCalLoad();   // detect again first: an export dropped in telemetry/ while Play runs is picked up by this click
  if (!(A.calibration.sources || []).length) toast('No telemetry export found in telemetry/ (Snowflake QUERY_HISTORY, App Insights or New Relic).', 'warning');
  for (const source of A.calibration.sources || []) {
    const live = (A.calibration.live || []).includes(source);
    let r; try { r = await host.calibrationRefresh(source, els, rels, live); } catch (e) { r = { error: e.message }; }
    if (r.error) { toast(`Calibration from ${source}: ${r.error}${r.errors ? ' ' + r.errors.slice(0, 3).join('; ') : ''}`, 'warning'); continue; }
    if (r.note) toast(`${source}: ${r.note}`, 'warning');
    if (r.suggest) for (const k of ['suggestions', 'unsure']) for (const x of r.suggest[k] || []) if (!sug[k].some(y => y.field === x.field && y.value === x.value)) sug[k].push(x);
    const n = Object.values(r.file.elements).reduce((t, p) => t + Object.keys(p).length, 0);
    toast(`${r.live ? `${source}: pulled ${r.live.days} days (n=${r.live.n}). ` : ''}Calibrated from ${source}: ${n} measured param${n === 1 ? '' : 's'}. Play now runs on them; the model is not changed.`, 'info');
  }
  V.sug = sug;
  await playCalLoad(); V.calKey = ''; playSync(true); playDraw();
}
// Map a suggested name onto its element: the d.telemetry.* property goes into the sandbox buffer through the same approval card as Keep this. Nothing is written without the card.
// Edits go from the bottom of the file up so a line-addressed element is not moved by the one before it. After they land, the refresh runs again so the measured values appear.
async function playMap(items) {
  const V = PlayView; if (!V.rt || !items.length) return;
  if (modelSpans()) return toast(spansRefusal(), 'warning');
  const before = ensureModelBuffer().model.getValue(); let after = before;
  const ordered = [...items].sort((a, b) => ((A.model.elements.get(b.key) || {}).line || 0) - ((A.model.elements.get(a.key) || {}).line || 0));
  try { for (const x of ordered) { const el = A.model.elements.get(x.key); after = DesigncCanvas.dsl.setProperty(after, { kind: 'element', ref: el.ident || { line: el.line, name: el.name } }, x.prop, x.value).text; } }
  catch (e) { return toast(`Cannot propose it: ${e.message}`, 'warning'); }
  const title = items.length === 1 ? `Set ${items[0].prop} "${items[0].value}" on ${items[0].key}` : `Map ${items.length} telemetry names to elements`;
  return proposeCard('play_map', { title, detail: `${items.map(x => `${x.key}: ${x.prop} = ${x.value}`).join('; ')}. Matched by name from the telemetry export; it goes to the sandbox, and Stop, then Keep, writes it to the model.`, dsl: { before, after },
    preview: `<div class="diffhead">${esc(A.cfg.model)}</div>${diffHTML(...croppedDiff(before, after))}`,
    apply: async () => {
      if (ensureModelBuffer().model.getValue() !== before) throw new Error('The model changed since this was proposed. Press Map again.');
      canvasHostFor().setText(after, { label: title });
      for (let i = 0; i < 40 && items.some(x => ((A.model.elements.get(x.key) || { props: {} }).props[x.prop] || '') !== x.value); i++) await new Promise(resolve => setTimeout(resolve, 50));
      playCalRefresh();
      return `${title}. It is in the sandbox; the measured values follow.`;
    } });
}
// The provenance of each param Play shows for an element, with Keep this on a measured one. The popover carries it (the runtime's popover stays pure).
function playCalHtml(sel) {
  const V = PlayView; if (!sel || sel.type !== 'node' || !V.rt || !V.cal) return '';
  const rows = CalibrationPlay.rows(V.cal, V.rt.graph, sel.id); if (!rows.length) return '';
  const li = r => {
    const q = V.rt.graph.byId.get(sel.id).params[r.key], v = q.options ? q.options[r.value].label : `${Runtime.fmt(r.value, q.step < 1 ? 1 : 0)} ${r.unit}`.trim();
    const tip = r.evidence ? ` title="${esc(`p50 ${Runtime.fmt(r.evidence.p50, 1)} ${r.unit}, p95 ${Runtime.fmt(r.evidence.p95, 1)} ${r.unit}`)}"` : '';
    return `<li class="pl-par"><span${tip}>${esc(r.label)} <b>${esc(v)}</b></span> <span class="note pl-from-${r.layer}">${esc(CalibrationShape.describe(r.prov))}</span>${r.layer === 'calibration' ? ` <button type="button" class="lnk" data-plkeep="${esc(r.key)}" title="Propose this measured value for the model, or a work item where the model has no property for it">Keep this</button>` : ''}</li>`;
  };
  return `<div class="pl-pars"><b>Parameters</b><ul>${rows.map(li).join('')}</ul></div>`;
}
// The chip after the calibration summary when the newest data is old, naming the button that refreshes it; '' when fresh. Display only: nothing is pulled.
function playStaleChip(cal, hasLive) {
  const st = cal && CalibrationShape.staleness(cal.valid, new Date()); if (!st) return '';
  return ` <span class="warn" title="${esc(`The newest data ends ${st.to}. ${hasLive ? 'Pull live' : 'Refresh calibration'} to bring it up to date; nothing is pulled automatically.`)}">${esc(`data ends ${st.to} · ${st.age} days old`)}</span>`;
}
// The run bar's calibration line: which files are in, what is measured, what mapped to nothing. Rebuilt only when it changes (a details box stays open).
function playCalBar(bar) {
  const V = PlayView, cal = V.cal, box = bar.querySelector('#plCal'); if (!box) return;
  const cfgd = (A.calibration.sources || []).length, hasLive = (A.calibration.live || []).length > 0, notes = A.calibration.notes || [], sug = V.sug || { suggestions: [], unsure: [] }, n = cal ? Object.values(cal.overrides).reduce((t, p) => t + Object.keys(p).length, 0) : 0;
  const key = JSON.stringify([cfgd, hasLive, n, cal && cal.sources, cal && cal.bad, cal && cal.unmapped, cal && cal.notes, notes, sug, backtestButton()]);
  if (key === V.calKey) return; V.calKey = key;
  if (!cal || (!cfgd && !cal.valid.length && !cal.bad.length)) { box.innerHTML = `<span class="note">No telemetry yet: put a Snowflake QUERY_HISTORY, App Insights or New Relic export in telemetry/, then Refresh.</span> <button type="button" id="plCalRefresh" title="Look in telemetry/ for exports and calibrate from them; the model is not changed">Refresh calibration</button>${connectButton()}${notes.length ? `<ul class="pl-calnotes">${notes.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}`; return; }
  const src = cal.sources.map(s => `${s.kind} ${s.from} to ${s.to}`).join(', ') || 'none yet';
  const list = [...cal.notes.map(u => `<li class="${u.warn ? 'warn' : ''}">${u.warn ? 'check' : 'measured'} (${esc(u.name)}): ${esc(u.text)}</li>`), ...cal.unmapped.map(u => `<li>unmapped (${esc(u.name)}): ${esc(u.text)}</li>`), ...cal.bad.map(b => `<li>ignored ${esc(b.name)}: ${esc(b.errors.slice(0, 3).join('; '))}</li>`), ...notes.map(t => `<li>detect: ${esc(t)}</li>`)].join('');
  const nameOf = k => { const e = A.model && A.model.elements.get(k); return e && e.name && e.name !== k ? ` (${esc(e.name)})` : ''; };
  const sugHtml = sug.suggestions.length || sug.unsure.length ? `<div class="pl-sug"><b>Suggested mappings</b>${sug.suggestions.length > 1 ? ' <button type="button" id="plMapAll">Map all</button>' : ''}<ul>${sug.suggestions.map((x, i) => `<li>${esc(x.value)} → ${esc(x.key)}${nameOf(x.key)} <span class="note">${esc(x.prop)}, ${x.strength} match, n=${x.count}</span> <button type="button" data-plmap="${i}">Map</button></li>`).join('')}${sug.unsure.map(x => `<li class="warn">${esc(x.value)}: ${esc(x.field)} of ${x.keys.map(esc).join(' or ')}? <span class="note">set d.telemetry on the right one yourself</span></li>`).join('')}</ul></div>` : '';
  box.innerHTML = `<details class="pl-caldet"><summary>Calibration: ${esc(src)} · ${n} measured · ${cal.unmapped.length} unmapped${cal.bad.length ? ` · ${cal.bad.length} ignored` : ''}</summary>${list ? `<ul>${list}</ul>` : '<div class="note">Every entry mapped to an element.</div>'}</details>${playStaleChip(cal, hasLive)}${cfgd ? (hasLive ? ' <button type="button" id="plCalRefresh" title="Run your signed-in CLI with a fixed read-only query (you approve the exact command first), then rewrite play/calibration; the model is not changed">Pull live</button>' : ' <button type="button" id="plCalRefresh" title="Read the telemetry export (telemetry/ or designc.json calibration) and rewrite play/calibration; the model is not changed">Refresh calibration</button>') : ''}${connectButton()}${backtestButton()}${sugHtml}`;
}
// Keep this on a measured value: never writes by itself. A model edit lands in the sandbox buffer (kept or discarded at Stop like any other edit) after
// the person approves the diff card; a value the model has no property for becomes a work item card.
async function playKeep(id, key) {
  const V = PlayView, pr = V.cal && V.cal.provenance[id] && V.cal.provenance[id][key]; if (!V.rt || !pr || pr.layer !== 'calibration') return;
  const k = CalibrationPlay.keep(V.rt, id, key, pr, Runtime.fmt); if (!k) return;
  if (k.type === 'edit') {
    if (modelSpans()) return toast(spansRefusal(), 'warning');
    const el = A.model.elements.get(id), before = ensureModelBuffer().model.getValue(); let after;
    try { after = DesigncCanvas.dsl.setProperty(before, { kind: 'element', ref: el.ident || { line: el.line, name: el.name } }, k.prop, k.value).text; }
    catch (e) { return toast(`Cannot propose it: ${e.message}`, 'warning'); }
    return proposeCard('play_keep', { title: k.title, detail: k.detail, dsl: { before, after },
      preview: `<div class="diffhead">${esc(A.cfg.model)}</div>${diffHTML(...croppedDiff(before, after))}`,
      apply: async () => {
        if (ensureModelBuffer().model.getValue() !== before) throw new Error('The model changed since this was proposed. Press Keep this again.');
        canvasHostFor().setText(after, { label: k.title });
        return `${k.title}. It is in the sandbox: Stop, then Keep, writes it to the model.`;
      } });
  }
  const wid = Core.slugId(`W ${k.title}`, new Set((A.work || []).map(i => i.id)));
  const text = WORK_TEMPLATE(wid).replace('title: ""', `title: ${yamlStr(k.title)}`).replace('elements: []', `elements: ${JSON.stringify([k.name])}`) + `# ${k.detail}\n`;
  return proposeCard('play_keep', { title: `New work item ${wid}`, detail: k.detail, preview: `<pre class="yamlprev">${esc(text)}</pre>`,
    apply: async () => { AG.approved.set(`work/${wid}.yaml`, Date.now()); await host.write(`work/${wid}.yaml`, text); A.tree = await host.tree(); await loadWork(); renderAll({ keepEditor: true }); return `Created work/${wid}.yaml. Set its requirement and gate, then Start it from Work.`; } });
}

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
  bar.innerHTML = `<div class="pl-r1"><b class="pl-tag" title="Edits apply to a copy; nothing is written until you stop and keep them">▶ Sandbox</b>
    <span class="pl-clock" id="plClock" title="The simulated time of day: one minute per second while live"></span><button type="button" id="plRun" title="Back to free running: the clock moves and the model's own schedules start jobs">Live</button>
    <button type="button" id="plPin"></button><button type="button" id="plLive" title="Show the screens the model feeds, in the state the run puts them in">Live app</button><button type="button" id="plReset" title="Restart the run on the edited design">Reset</button><button type="button" id="plFocus" aria-pressed="true" title="Focus: the diagram gets the room; the explorer, the panel and the palette step aside and this bar docks on the right">Focus: on</button>
    <span id="plRead2" class="pl-delta"></span><span class="note">Not saved until Stop → Keep.</span></div>
    <div id="plCal" class="pl-calbar"></div><div id="plConnect" class="pl-calbar"></div><div id="plBacktest" class="pl-calbar"></div><div id="plTlBox" class="pl-tlbox"></div><div class="pl-fhead"><b>Worst found</b><span id="plExNote" class="note"></span></div><div id="plFindBox" class="pl-findbox"></div>`;
  for (const t of ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'keydown', 'keyup']) bar.addEventListener(t, ev => { if (ev.key !== 'F5') ev.stopPropagation(); });
  bar.addEventListener('click', ev => {
    const id = ev.target.id; if (!V.rt) return;
    if (id === 'plCalRefresh') { playCalRefresh(); return; }
    if (id === 'plMapAll') { playMap([...((V.sug || {}).suggestions || [])]); return; }
    const mp = ev.target.closest('[data-plmap]'); if (mp) { const x = ((V.sug || {}).suggestions || [])[Number(mp.dataset.plmap)]; if (x) playMap([x]); return; }
    const rp = ev.target.closest('[data-plrp]'); if (rp) return playReplay(Number(rp.dataset.plrp));
    const tl = ev.target.closest('#plTl');
    if (tl) { const r = tl.getBoundingClientRect(); return playSetClock(((ev.clientX - r.left) / r.width) * playDay()); }
    if (id === 'plPin') V.base = V.base ? null : { m: { ...V.rt.metrics() }, values: { ...(V.ov ? V.ov.values : {}) } };
    else if (id === 'plRun') return playGoLive();
    else if (id === 'plLive') PlayApp.toggle();
    else if (id === 'plReset') { PlayApp.cancelRun(); playRestoreRows(); V.rt = playLoad(null); V.model = A.model; V.case = null; V.live = true; V.clock = PLAY_CLOCK0(); V.appliedKey = null; playExploreSoon(0); }
    else return;
    playDraw();
  });
  PlayFocus.wire(bar); stage.appendChild(bar); return bar;
}
function playEnsurePop(stage) {
  let pop = stage.querySelector('#plPop'); if (pop) return pop;
  pop = document.createElement('aside'); pop.id = 'plPop'; pop.className = 'pl-pop'; pop.hidden = true; pop.setAttribute('aria-label', 'Why this is marked');
  for (const t of ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'keydown']) pop.addEventListener(t, ev => ev.stopPropagation());
  pop.addEventListener('click', ev => { if (ev.target.closest('[data-plclose]')) { PlayView.sel = null; playPopover(); } const b = ev.target.closest('[data-pa]'); if (b) PlayApp.act(b); const kb = ev.target.closest('[data-plkeep]'); if (kb && PlayView.sel) playKeep(PlayView.sel.id, kb.dataset.plkeep); });
  stage.appendChild(pop); return pop;
}
function playPopover() {
  const V = PlayView, stage = playStage(); if (!stage) return;
  const pop = playEnsurePop(stage), body = V.sel && V.rt && V.ov ? RuntimeOverlay.popoverHtml(V.rt, V.sel, V.ov, { rows: V.rows, base: V.base || V.start }) : '';
  if (!body) { pop.hidden = true; V.popHtml = ''; return; }
  const html = `<button type="button" class="x" data-plclose aria-label="Close">✕</button>${body}${playCalHtml(V.sel)}${PlayApp.popExtra(V.sel)}`;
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
  playCollect(); playStrip(); PlayFocus.sync(true);
  const stage = playStage(); if (!stage) return;
  const bar = playEnsureBar(stage);
  if (A.canvasApi) A.canvasApi.redraw();
  const clock = bar.querySelector('#plClock'); if (clock) clock.textContent = playClockText();
  const key = `${V.ex ? V.ex.rows.map(r => r.text).join('|') : ''}|${V.ex ? 1 : 0}|${V.case ? V.case.key : ''}`;
  if (key !== V.barKey) {   // the list is rebuilt only when it changes, so its buttons stay clickable
    V.barKey = key; bar.querySelector('#plTlBox').innerHTML = playTimelineSvg();
    const fb = bar.querySelector('#plFindBox'), top = fb.scrollTop; fb.innerHTML = playFindHtml(); fb.scrollTop = top;
    bar.querySelector('#plExNote').textContent = V.ex ? `${V.ex.stats.evaluations} conditions over one day in ${V.ex.stats.ms} ms` : '';
  }
  const cur = bar.querySelector('#plTl .pl-tl-cur'); if (cur) { cur.setAttribute('x1', V.clock); cur.setAttribute('x2', V.clock); }
  bar.querySelector('#plPin').textContent = V.base ? 'Clear baseline' : 'Pin baseline';
  bar.querySelector('#plRead2').innerHTML = RuntimeOverlay.deltaText(V.rt.metrics(), V.base).map(d => `<span class="pl-d-${d.cls}">${esc(d.text)}</span>`).join(' · ');
  playCalBar(bar); playVarBar(bar); playPopover(); PlayApp.draw(); PlayFocus.sync(true);
}

// ---------- ▶ and ■ ----------
// One info toast at ▶ when the calibration data is old; it only says what to press.
function playStaleToast(cal) {
  const st = cal && CalibrationShape.staleness(cal.valid, new Date()); if (!st) return;
  toast(`Calibration data ends ${st.to} (${st.age} days ago): ${(A.calibration.live || []).length ? 'Pull live' : 'Refresh calibration'} to refresh.`, 'info');
}
async function playBegin() {
  const V = PlayView;
  if (V.beginning) return;
  if (!A.root || !A.model || !A.model.elements.size) return toast('Open a folder with a design model first: there is nothing to play.', 'warning');
  V.beginning = true; await playCalLoad(); V.beginning = false;
  if (A.play.on) return;
  A.play = { on: true, snap: { files: playTexts(), layout: playLayout() }, variants: [], active: 'base' };
  V.calStart = null; V.model0 = null; V.cal = null; V.calKey = ''; V.calWarn = ''; V.sug = null;
  V.rt = null; V.model = null; V.ov = null; V.base = null; V.start = null; V.sel = null; V.popHtml = '';
  V.ex = null; V.exJob = null; V.case = null; V.live = true; V.clock = PLAY_CLOCK0(); V.appliedKey = null; V.barKey = '';
  V.rows = Math.max(50, ...(A.scenarios || []).map(s => (s.measure && s.measure.items) || 0));   // the largest drop a scenario names, so its ✗ and time are on show
  if (!playSync()) { A.play = { on: false, snap: null }; return toast('The model does not load for Play yet.', 'warning'); }
  V.model0 = A.model;   // the design as it stood at ▶: the backtest's Today
  { const ov0 = playCollect(); V.start = { m: { ...V.rt.metrics() }, values: { ...ov0.values }, perItem: ov0.perItem, held: ov0.held }; }   // how the design stood at ▶: the popovers' before, with no pinned baseline
  document.body.classList.add('playing');
  playButton(); renderTabs(); renderStatus();
  if (modelSpans()) toast(`This model spans ${A.model.sources.length} files: the canvas cannot show it, so Play shows its numbers in the status bar. Edits still go to the sandbox.`, 'info');
  else openSpecial('special:canvas');
  playStart(); V.drawAt = performance.now(); playDraw(); playExploreSoon(0);
  playStaleToast(V.cal);
}
function playHalt() {
  playStop(); PlayApp.halt(); playVarHalt(); if (PlayView.exTimer) clearTimeout(PlayView.exTimer);
  const stage = playStage(); if (stage) for (const id of ['plBar', 'plPop']) { const el = stage.querySelector('#' + id); if (el) el.remove(); }
  Object.assign(PlayView, { sug: null, cal: null, calStart: null, model0: null, calKey: '', calWarn: '', rt: null, model: null, ov: null, base: null, start: null, sel: null, popHtml: '', ex: null, exJob: null, exTimer: null, case: null, appliedKey: null, barKey: '' });
  document.body.classList.remove('playing'); PlayFocus.sync(false);
}
// Stop: playStopPick (playvariants.js) says what to keep, if anything: one variant's texts, or nothing (the design as it was at ▶).
async function playEnd() {
  const pick = await playStopPick();
  if (!pick) return;   // Cancel: it keeps running
  const snap = A.play.snap, variants = A.play.variants;
  playHalt(); A.play = { on: false, snap: null };
  if (pick.keep) await playKeepVariant(pick.keep, snap, pick.n);
  else { playWriteTexts(snap.files, snap.layout); if (pick.n) toast('Discarded the sandbox: the design is as it was when you pressed Play.'); }
  playButton(); recompile(); renderAll({ keepEditor: true }); renderTabs(); renderStatus();
  if (pick.keep) playRecordWhy(pick.keep, variants);
}
// Put a set of file texts (and a canvas layout) into the buffers: ■ Discard, and switching variants. Monaco's setValue clears the editor's undo history.
const playSetBuffer = (b, text, force) => { if (force || b.model.getValue() !== text) b.model.setValue(text); };
function playWriteText(p, text, force) {
  const b = A.buffers.get(p);
  if (b) return playSetBuffer(b, text, force);
  if (p === A.cfg.model) A.modelText = text; else (A.modelFiles = A.modelFiles || {})[p] = text;
}
function playWriteTexts(files, layout, force) {   // force: set the text even when equal, so the editor's undo history is cleared (a switch)
  for (const [p, text] of Object.entries(files)) playWriteText(p, text, force);
  A.canvasLayout = layout;
}
const playToggle = () => (A.play.on ? playEnd() : playBegin());
document.addEventListener('keydown', ev => { if (ev.key === 'F5' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) { ev.preventDefault(); playToggle(); } });
document.getElementById('playToggle').addEventListener('click', playToggle);
playButton();
