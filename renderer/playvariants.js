// Play variants, the view side: named copies of the sandbox (Batch, Push, ...) you can switch between, compare and keep one of.
// A classic script loaded after playview.js (shared global scope: A, PlayView, playTexts, playLayout, playLoad, playDraw ... are used only after boot).
// The rules and every string are in renderer/runtime/variants.js (pure, unit-tested); this file holds the state and moves the DOM.
//
//   A.play.variants = [{id, name, files, layout}], A.play.active = 'base' | a variant id. A.play.snap stays "As it was": read-only, editing it makes "Variant 1".
//   In memory only: disk is written by Keep, through the same save path as before. Each function is small on purpose (no unit coverage reaches DOM code).
const PlayVar = { hold: false, job: null, timer: null, res: null, view: '', want: null, switching: false, html: '' };
const playVarList = () => A.play.variants || [];
const playVarEntries = () => RuntimeVariants.entries(A.play.snap, playVarList());
const playVarInvalidate = () => { PlayVar.html = ''; };
const playVarFind = id => playVarEntries().find(v => v.id === id);
// An edit of "As it was" that could not become a variant (all five are taken): it is not lost, and it is not silently overwritten.
function playVarPending() {
  const p = A.play;
  return p.active === RuntimeVariants.BASE && RuntimeVariants.edited(p.snap, playTexts(), A.canvasLayout) ? { id: 'pending', name: 'The sandbox', files: playTexts(), layout: playLayout() } : null;
}

// ---------- the list ----------
function playVarStore() {   // the sandbox as it is now goes into the active variant ("As it was" is never written)
  const a = A.play.active;
  if (a !== RuntimeVariants.BASE) A.play.variants = RuntimeVariants.store(playVarList(), a, playTexts(), playLayout());
}
function playVarCreate(name) {
  const r = RuntimeVariants.add(playVarList(), { name, files: playTexts(), layout: playLayout() });
  if (r.error) { toast(r.error, 'warning'); return false; }
  A.play.variants = r.list; A.play.active = r.id; playVarInvalidate();
  return true;
}
// Called after every model recompile and canvas layout edit: the first edit of "As it was" makes "Variant 1" by itself, holding the edit.
function playVarEdited() {
  const p = A.play;
  if (!p.on || PlayVar.switching || p.active !== RuntimeVariants.BASE) return;
  if (RuntimeVariants.edited(p.snap, playTexts(), A.canvasLayout)) playVarCreate(null);
}
function playVarSettle() { playVarEdited(); playVarStore(); }
async function playVarAdd() {
  playVarSettle();
  const name = await askText('Name this variant: a copy of the sandbox as it is now', RuntimeVariants.freeName(playVarList()));
  if (name == null || !A.play.on) return;
  playVarStore();
  if (playVarCreate(name)) playDraw();
}
async function playVarRename(id) {
  const v = playVarFind(id), name = v && await askText('Rename this variant', v.name);
  if (name == null || !v) return;
  const r = RuntimeVariants.rename(playVarList(), id, name);
  if (r.error) return toast(r.error, 'warning');
  A.play.variants = r.list; playVarInvalidate(); playDraw();
}
async function playVarRemove(id) {
  const v = playVarFind(id); if (!v) return;
  const ok = await askChoice(`Remove "${v.name}"? Its changes in the sandbox are lost. Nothing on disk changes.`, [{ value: 'yes', label: 'Remove', primary: true }, { value: null, label: 'Cancel' }]);
  if (!ok) return;
  if (A.play.active === id) await playVarSwitch(RuntimeVariants.BASE);
  A.play.variants = RuntimeVariants.remove(playVarList(), id).list; playVarCancelCompare(); PlayVar.view = ''; PlayVar.res = null; playVarInvalidate(); playDraw();
}

// ---------- switching ----------
// What must survive a switch is read before the files change: the open box or arrow, the replayed finding.
function playVarCaseKey() {
  const V = PlayView, row = V.case && V.ex ? V.ex.rows.find(r => r.key === V.case.key) : null;
  return row ? RuntimeVariants.stableKey(row, A.model) : null;
}
function playVarLeave() {
  const V = PlayView, was = { model: A.model, sel: V.sel, caseKey: playVarCaseKey() };
  if (V.exTimer) clearTimeout(V.exTimer);
  V.exTimer = null; V.exJob = null; PlayApp.cancelRun();   // a pending explorer job is cancelled: the new variant explores again
  return was;
}
function playVarRemount() {   // the canvas keeps its own undo: a new canvas starts with none, and reads the variant's layout
  if (A.canvasApi) { A.canvasApi.destroy(); A.canvasApi = null; }
}
function playVarLoad() {
  const V = PlayView;
  try { V.rt = playLoad(null); } catch (e) { toast(`This variant does not load for Play: ${e.message}. The last good run stays.`, 'warning'); }   // like an edit the runtime cannot load
  V.model = A.model;
}
function playVarCarryCase(key) {
  PlayVar.want = null;
  if (!PlayView.case) return;
  if (key) PlayVar.want = { key, replay: false }; else playVarLost();
}
const playVarNode = sel => (sel && sel.type === 'node' ? A.model.elements.get(sel.id) : null);
const playVarRel = sel => (sel && sel.type === 'edge' ? A.model.rels.find(r => r.id === sel.id) : null);
function playVarPick(sel) {   // the new canvas starts with nothing selected: select what still exists
  const api = A.canvasApi; if (!api) return;
  const n = playVarNode(sel), r = playVarRel(sel);
  if (n) api.select(n.ident || n.name); else if (r) api.selectLine(r.line);
}
function playVarRebuild(was) {
  const V = PlayView;
  playVarLoad(); V.ov = null; V.ex = null; V.appliedKey = null; V.barKey = '';   // the clock, rows, traffic and any replay case are kept
  V.sel = RuntimeVariants.reselect(was.model, A.model, was.sel); playVarPick(V.sel);
  PlayVar.hold = !V.live && !V.case;
  playVarCarryCase(was.caseKey); playExploreSoon(0);
}
async function playVarSwitch(id) {
  const P = PlayVar, to = playVarFind(id);
  if (!to || P.switching || id === A.play.active) return;
  playVarSettle();
  if (playVarPending()) return toast(`Play holds ${RuntimeVariants.MAX} variants and the sandbox has edits of its own: remove a variant first, or Stop and keep them.`, 'warning');
  P.switching = true;
  try {
    const was = playVarLeave();
    playWriteTexts(to.files, to.layout, true); A.play.active = id; playVarRemount();
    recompile(); renderAll({ keepEditor: true }); playVarRebuild(was);
  } finally { P.switching = false; }
  playVarInvalidate(); playDraw();
}
// A finding that was being replayed, or a cell that was clicked, is looked up once the new variant has explored.
const playVarRowIndex = key => (PlayView.ex ? PlayView.ex.rows.findIndex(r => RuntimeVariants.stableKey(r, A.model) === key) : -1);
function playVarLost() {
  const v = playVarFind(A.play.active);
  playGoLive(); toast(`That case is not in ${v ? v.name : 'this variant'}: Play went back to live.`, 'info');
}
function playVarFound(w, i) {   // a carried case keeps the conditions it was made with: that is what makes two variants comparable at the same moment
  if (w.replay) playReplay(i);
}
function playVarHold() {   // a clock held on the timeline: its conditions go on the rebuilt run, as playSetClock does
  const V = PlayView; PlayVar.hold = false;
  if (!V.live && !V.case && V.ex) playApplyCase(RuntimeExplore.conditionAt(V.ex.world, V.clock, { assumed: false }), RuntimeExplore.coldAt(V.ex.world, Math.floor(V.clock)));
}
function playVarAfterExplore() {
  if (PlayVar.hold) playVarHold();
  const w = PlayVar.want; if (!w) return;
  PlayVar.want = null;
  const i = playVarRowIndex(w.key);
  if (i >= 0) playVarFound(w, i);
  else if (w.replay) toast('That finding is not in this variant.', 'info');
  else playVarLost();
}
async function playVarGo(id, key) {   // a cell of the table: that variant, that finding replayed
  if (id !== A.play.active) await playVarSwitch(id);
  PlayVar.want = { key, replay: true };
  if (PlayView.ex) playVarAfterExplore();
}

// ---------- compare ----------
function playVarDeps() {
  const opts = () => ({ chainHops: A.cfg.chainHops || 4, retryAmplification: A.cfg.retryAmplification || 4, repos: A.cfg.repos, boundary: boundaryInput() });
  const live = d => d.filter(x => !x.suppressed);
  return {
    parse: f => Core.parse(f[A.cfg.model] ?? '', { path: A.cfg.model, resolve: p => f[p] ?? null }),
    load: model => Runtime.load({ model, scenarios: A.scenarios || [], overrides: playVarOverrides(model) }),
    diags: model => { const d = live(Core.check(model, opts())); return { errors: d.filter(x => x.sev === 'error').length, warnings: d.filter(x => x.sev === 'warning').length }; },
    screens: PlayApp.specMap(),
  };
}
function playVarOverrides(model) {   // calibration is a layer under every variant, measured against the model as it stood at ▶
  const rt0 = Runtime.load({ model }), start = PlayView.calStart || CalibrationPlay.modelParams(rt0.graph);
  return CalibrationPlay.resolve({ graph0: rt0.graph, model, kinds: rt0.kinds, files: A.calibration.files, start }).overrides;
}
function playVarCancelCompare() {
  if (PlayVar.timer) clearTimeout(PlayVar.timer);
  PlayVar.timer = null; PlayVar.job = null;
}
function playVarSlice(job) {
  const P = PlayVar; if (P.job !== job || !A.play.on) return;
  job.step(PLAY_EX_SLICE_MS);
  if (!job.done) { P.timer = setTimeout(() => playVarSlice(job), 0); return; }
  P.res = job.result(); P.view = 'result'; P.job = null; P.timer = null; playVarInvalidate(); playDraw();
}
function playVarCompare() {
  playVarCancelCompare(); playVarSettle();
  const snap = A.play.snap, items = playVarEntries().map(v => ({ id: v.id, name: v.name, files: v.files, changes: v.readOnly ? 0 : RuntimeVariants.changes(snap, v) }));
  const job = PlayVar.job = RuntimeVariants.compareJob(items, playVarDeps(), { clock: PlayView.clock });
  PlayVar.view = 'running'; PlayVar.res = null; playVarInvalidate(); playDraw(); playVarSlice(job);
}

// ---------- the run bar ----------
function playVarHtml() {
  const P = PlayVar, list = playVarEntries();
  const note = '<span class="note">Mockup drafts are not in the sandbox: a screen edit shows in every variant.</span>';
  const cmp = P.view === 'running' ? '<div class="note">Comparing every variant...</div>' : P.view === 'result' && P.res ? `<div class="pl-cmpbox">${RuntimeVariants.tableHtml(P.res)}<button type="button" class="lnk" data-plv="close">Close comparison</button></div>` : '';
  return `<div class="pl-vrow"><b>Variants</b> ${RuntimeVariants.chipsHtml(list, A.play.active)} ${note}</div>${RuntimeVariants.helpHtml()}${cmp}`;
}
function playVarClick(ev) {
  const b = ev.target.closest('[data-plv]'); if (!b || b.disabled) return;
  const id = b.dataset.id, act = { switch: () => playVarSwitch(id), rename: () => playVarRename(id), remove: () => playVarRemove(id), add: playVarAdd, compare: playVarCompare, cell: () => playVarGo(id, b.dataset.key), close: playVarClosePanel };
  if (act[b.dataset.plv]) act[b.dataset.plv]();
}
function playVarClosePanel() { PlayVar.view = ''; PlayVar.res = null; playVarInvalidate(); playDraw(); }
function playVarBox(bar) {
  let box = bar.querySelector('#plVar');
  if (!box) { box = document.createElement('div'); box.id = 'plVar'; box.className = 'pl-var'; box.addEventListener('click', playVarClick); bar.querySelector('.pl-r1').after(box); playVarInvalidate(); }
  return box;
}
function playVarBar(bar) {   // the list is rebuilt only when it changes, so its buttons stay clickable and the help stays open
  const box = playVarBox(bar), html = playVarHtml();
  if (html !== PlayVar.html) { PlayVar.html = html; box.innerHTML = html; }
}
function playVarHalt() { playVarCancelCompare(); Object.assign(PlayVar, { res: null, view: '', want: null, switching: false, html: '' }); }

// ---------- Stop ----------
function playVarStopText(v, snap) {
  const d = RuntimeOverlay.forkDiff(snap.files, v.files), lay = playVarLayoutDiffers(v.layout, snap.layout);
  return [...d.files.map(f => f.path), ...(lay ? ['the canvas layout'] : [])].join(', ');
}
const playVarPlural = n => `${n} change${n === 1 ? '' : 's'}`;
function playVarButtons(changed) {
  if (changed.length === 1) return [{ value: changed[0].id, label: `Keep ${playVarPlural(changed[0].n)}`, primary: true }, { value: 'discard', label: 'Discard' }, { label: 'Cancel', value: null }];
  return [...changed.map((c, i) => ({ value: c.id, label: `Keep ${c.name} (${playVarPlural(c.n)})`, primary: !i })), { value: 'discard', label: 'Discard all' }, { label: 'Cancel', value: null }];
}
function playVarStopQuestion(changed, snap, list) {
  if (changed.length > 1) return `${changed.length} variants differ from the design as it was when you pressed Play. Keep one of them, or discard them all? Only the one you keep is written.`;
  const v = list.find(x => x.id === changed[0].id);
  return `The sandbox has ${playVarPlural(changed[0].n)} (${playVarStopText(v, snap)}). Keep them, or go back to the design as it was when you pressed Play?`;
}
// null = Cancel; {keep: null, n} = discard; {keep: variant, n} = write that variant only.
const playVarStopList = () => { const pend = playVarPending(); return pend ? [...playVarList(), pend] : playVarList(); };
function playVarChoice(v, list, changed) {
  const keep = v === 'discard' ? null : list.find(x => x.id === v);
  return { keep, n: keep ? changed.find(c => c.id === v).n : changed.length };
}
async function playStopPick() {
  playVarSettle();
  const snap = A.play.snap, list = playVarStopList(), changed = RuntimeVariants.stopPlan(snap, list).changed;
  if (!changed.length) return { keep: null, n: 0 };
  const v = await askChoice(playVarStopQuestion(changed, snap, list), playVarButtons(changed));
  return v ? playVarChoice(v, list, changed) : null;
}
const playVarLayoutDiffers = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
const playVarWrite = (f, files) => (A.buffers.get(f.path) ? save(f.path) : host.write(f.path, files[f.path]));
async function playKeepVariant(v, snap, n) {   // the chosen variant's texts are in the buffers, then the same save path as before writes what changed
  playWriteTexts(v.files, v.layout);
  for (const f of RuntimeOverlay.forkDiff(snap.files, v.files).files) await playVarWrite(f, v.files);
  if (playVarLayoutDiffers(v.layout, snap.layout)) host.write(layoutPathFor(A.cfg.model), JSON.stringify(v.layout)).catch(() => {});
  toast(`Kept ${playVarPlural(n)}${v.name ? ` from ${v.name}` : ''}.`);
}

// ---------- Record why ----------
// After Keep with more than one variant: a draft decision (the variants as its options, the person's reason as its rationale) through the approval card. Skipping is fine.
function playRecordText(v, variants) {
  const taken = new Set((A.decisions || []).map(d => d.id)), statement = `Chose ${v.name}`;
  const id = Core.slugId(statement, taken);
  const options = [RuntimeVariants.BASE_NAME, ...variants.map(x => x.name)];
  return { id, path: `decisions/${id}.yaml`, statement, options };
}
async function playRecordWhy(v, variants) {
  if (!v.name || variants.length < 2) return;
  const ask = await askChoice(`Record why you kept ${v.name}? It becomes a draft decision listing the variants you weighed.`, [{ value: 'yes', label: 'Record why', primary: true }, { value: null, label: 'Skip' }]);
  if (!ask) return;
  const reason = await askText('Why this one? (the rationale of the decision)', '');
  if (reason == null) return;
  playRecordCard(playRecordText(v, variants), reason.trim());
}
function playRecordCard(d, reason) {
  const text = Refactor.decisionDraft({ id: d.id, statement: d.statement, effect: 'fix', kind: 'technical', rationale: reason, options: d.options });
  return proposeCard('play_record', { title: `Record why: ${d.statement}`, detail: `A draft decision weighing ${d.options.join(', ')}.`, preview: `<pre class="yamlprev">${esc(text)}</pre>`,
    apply: async () => { AG.approved.set(d.path, Date.now()); await host.write(d.path, text); A.tree = await host.tree(); await loadRegistry(); renderAll({ keepEditor: true }); return `Created ${d.path}. Bind it to the elements it is about, then check it.`; } });
}
