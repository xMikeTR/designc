/* designc desktop: the Mockups view (special tab). A mockup is a draft screen spec in mockups/<name>/spec.json (renderer/mockup.js draws it;
   the mockup: protocol in main.js serves the page). Shown in a sandboxed frame; the view and the agent's edit_mockup tool write the spec at
   once, each write one undo step. Nothing here reaches the model, the gate, a freeze or a handover. docs/mockups.md has the message contract.
   Loaded after app.js (uses A, host, $, esc, openSpecial, askText, toast) and codemapview.js (cmUiGraph). */
const MV = { guide: false, setup: false, sel: [], selFor: null, name: null, state: null, mode: 'use', real: false, cache: {}, stacks: {}, rev: 0, loading: new Set() };

const mvPath = name => Mockup.specPath(name);
function mvNames() {
  const root = (Array.isArray(A.tree) ? A.tree : []).find(n => n.dir && n.name === 'mockups');
  return ((root && root.children) || []).filter(n => n.dir && Mockup.validName(n.name) && (n.children || []).some(f => f.name === 'spec.json')).map(n => n.name).sort();
}
const mvPreviewUrl = () => { const p = A.cfg && A.cfg.ui && A.cfg.ui.preview; return p && typeof p.url === 'string' && Mockup.originOf(p.url) ? p.url : null; };
// The pack as documents, for the counts and the seed; none when no pack is pinned.
function mvPack() {
  const docs = files => (files || []).map(f => { try { return JSON.parse(f.text); } catch { return null; } }).filter(Boolean);
  const pack = (A.ui && A.ui.pack) || {};
  return { components: docs(pack.components), templates: docs(pack.templates) };
}
function mvParse(text) { try { const o = JSON.parse(text); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } }

// Read one mockup from disk into the cache; its undo stack starts at what is on disk.
async function mvLoad(name) {
  let text = null;
  try { text = await host.read(mvPath(name)); } catch { /* gone */ }
  if (text == null) { delete MV.cache[name]; delete MV.stacks[name]; return null; }
  MV.cache[name] = { text, spec: mvParse(text) };
  if (!MV.stacks[name]) MV.stacks[name] = Mockup.stackOf(text);
  return MV.cache[name];
}
// Write text as the mockup's spec. push: a new undo step (an edit); false for undo and redo, which only move along the stack.
async function mvWrite(name, text, push = true) {
  if (push) { if (!MV.stacks[name]) await mvLoad(name); MV.stacks[name] = Mockup.push(MV.stacks[name], text); }
  AG.approved.set(mvPath(name), Date.now()); // every mockup write is sanctioned (a person's, or edit_mockup's), so an agent turn never flags it unapproved
  await host.write(mvPath(name), text);
  MV.cache[name] = { text, spec: mvParse(text) }; MV.rev++;
  A.tree = await host.tree();
}
// The first-run checklist: shown when there are no mockups, and from the sidebar's Setup link. Each undone step has the one button that does it.
function mvGuideHtml(count) {
  const g = typeof cmUiGraph === 'function' ? cmUiGraph() : A.facts && A.facts.ui;
  const f = { ...(typeof uiPackFacts === 'function' ? uiPackFacts() : {}), asbuilt: !!A.asbuilt, hasUi: typeof cmHasUi === 'function' ? !!cmHasUi() : !!g, previewUrl: mvPreviewUrl() };
  const rows = MockupSetup.checklist(f).map(r => `<div class="row" data-mg-row="${r.key}" data-done="${r.done}" style="display:flex;gap:10px;align-items:center;padding:6px 0"><span aria-hidden="true">${r.done ? '✓' : '○'}</span><span style="flex:1">${esc(r.text)}</span>${[r.button, r.button2].filter(Boolean).map(b => `<button class="btn${r.key === 'start' ? ' primary' : ''}" data-mg="${b.act}">${esc(b.label)}</button>`).join('')}</div>`).join('');
  return `<div class="mk">${count ? `<div class="mk-bar"><button class="btn" data-mg="back">Back to mockups</button></div>` : ''}<div style="padding:16px;max-width:760px"><p>A mockup is a draft screen: look at it, click around, ask the agent to rearrange it. It lives in <code>mockups/</code> in this registry and never touches the model or the gate.</p><div class="block" data-mg-list><h3>Setup</h3>${rows}</div></div></div>`;
}
function mvRefresh() { if (A.active === 'special:mockups') renderMockups(); if (A.activity === 'mockups') renderSidebar(); }

// The disk changed under us (a person's editor, an ACP agent): a changed spec file is a new undo step.
async function mockupChanged(paths) {
  const hit = paths.map(p => /^mockups\/([a-z][a-z0-9-]*)\/spec\.json$/.exec(p)).filter(Boolean).map(m => m[1]);
  if (!hit.length) return;
  for (const name of hit) {
    const was = MV.cache[name] && MV.cache[name].text, now = await mvLoad(name);
    if (now && now.text !== was && MV.stacks[name] && Mockup.current(MV.stacks[name]) !== now.text) MV.stacks[name] = Mockup.push(MV.stacks[name], now.text);
    MV.rev++;
  }
  mvRefresh();
}

function mockupOpen(name) {
  MV.name = name; MV.state = null; MV.guide = false; MV.setup = false;
  openSpecial('special:mockups');
}
// "Mock up" on a code map screen: opens the mockup of that name, or seeds it from the screen's controls (Ui.legacyDraft, the same skeleton draft_legacy gives the agent).
async function mockupFromScreen(screen) {
  const name = Mockup.slug(screen);
  if (!name) return;
  if (mvNames().includes(name)) return mockupOpen(name);
  const g = typeof cmUiGraph === 'function' ? cmUiGraph() : A.facts && A.facts.ui;
  const sg = g && typeof UiGraph !== 'undefined' ? UiGraph.screen(g, screen) : null;
  const d = Ui.legacyDraft({ screen: name, from: 'graph', graph: sg });
  if (d.error) return toast(d.error, 'warning');
  const pack = mvPack();
  const spec = Mockup.seed({ screen: name, skeleton: d.skeleton, ...pack });
  const c = Mockup.checkDraft(name, spec, Ui);
  if (c.error) return toast(`The draft of ${name} was not valid: ${c.error}`, 'error');
  await mvWrite(name, c.text);
  const notes = d.skeleton.notes.length;
  toast(`Mockup ${name} drafted from ${plural(d.skeleton.placements.length, 'control')} in the code map${notes ? `; ${plural(notes, 'control')} had no role or name and was left out` : ''}.`, 'info');
  mockupOpen(name);
}
async function mockupNew() {
  const raw = await askText('Name the new screen (lower case letters, digits and hyphens)');
  if (raw == null) return;
  const name = Mockup.slug(raw);
  if (!Mockup.validName(name)) return toast('A screen name starts with a letter and uses lower case letters, digits and hyphens.', 'warning');
  if (mvNames().includes(name)) return mockupOpen(name);
  await mvWrite(name, JSON.stringify(Mockup.blank(name, mvPack().templates), null, 2) + '\n');
  mockupOpen(name);
}

// The edit_mockup tool (agent.js WRITERS): checked against the spec schema, then written at once inside mockups/ only, one undo step.
// Returns {done} or {error}, as every writer does. No card: a person sees the result live and can undo it.
async function mockupAgentEdit(a) {
  if (!A.root) return { error: 'No folder is open.' };
  const name = a && a.name;
  const c = Mockup.checkDraft(name, a && a.spec, Ui);
  if (c.error) return { error: c.error };
  await mvWrite(name, c.text);
  const r = Mockup.render({ spec: c.spec, ...mvPack() });
  if (A.active !== 'special:mockups' || MV.name !== name) toast(`The agent updated mockup ${name}. Open Mockups to see it.`, 'info', [{ label: 'Open', run: () => mockupOpen(name) }]);
  mvRefresh();
  const v = MV.stacks[name];
  return { done: `Wrote ${mvPath(name)} (version ${v.at + 1}; the person can undo it). ${r.newCount ? `${plural(r.newCount, 'component')} not in the pack, drawn as placeholders: ${r.newComponents.join(', ')}.` : 'Every component is in the pack.'}` };
}

function mockupsSidebar() {
  const names = mvNames();
  return section('mockups', 'Mockups', `<div class="hint">A mockup is a draft screen to look at, click and rearrange with the agent. It never touches the model or the gate.</div><button class="btn block" data-mk="new">New screen</button><button class="btn block" data-mk="setup">Set up real components</button><button class="lnk" data-mk="guide">Setup checklist</button>`
    + (names.length ? names.map(n => `<div class="row ${n === MV.name ? 'active' : ''}" data-mk="open" data-name="${esc(n)}"><span class="lbl">${esc(n)}</span></div>`).join('') : '<div class="hint">No mockups yet. Pick a screen on the Code map UI level and press Mock up, or make a new one.</div>'));
}

function mvFrameUrl() {
  const q = new URLSearchParams(); if (MV.state) q.set('state', MV.state); if (MV.real) q.set('real', '1'); q.set('v', String(MV.rev));
  return `mockup://m/${MV.name}?${q}`;
}
function mvPostMode() { const f = $('#mkFrame'); if (f && f.contentWindow) { f.contentWindow.postMessage({ type: 'mockup-mode', mode: MV.mode }, '*'); mvPostSel(); } }
function mvPostSel() { const f = $('#mkFrame'); if (f && f.contentWindow) f.contentWindow.postMessage({ type: 'mockup-selected', ids: MV.sel.map(x => x.id) }, '*'); mvChip(); }
// The "N selected" chip: hidden at 0. Updated in place, so the frame is not redrawn.
function mvChip() {
  const c = $('#mkSel'); if (!c) return;
  c.hidden = !MV.sel.length;
  c.querySelector('[data-mk-count]').textContent = `${MV.sel.length} selected`;
}
function mvDropLines(list) {
  const box = $('#agInput'); if (!box) return;
  for (const x of list) box.value = Mockup.removeLine(box.value, x.line);
}

function renderMockups() {
  const el = $('#special'); if (!el) return;
  if (!A.root) { el.innerHTML = '<div class="hint" style="padding:16px">Open a folder first.</div>'; return; }
  if (MV.setup) return renderMockupSetup();
  const names = mvNames();
  if (!MV.name || !names.includes(MV.name)) MV.name = names[0] || null;
  if (MV.guide || !MV.name) { el.innerHTML = mvGuideHtml(names.length); return; }
  const name = MV.name, cached = MV.cache[name];
  if (!cached) {
    el.innerHTML = '<div class="hint" style="padding:16px">Loading the mockup…</div>';
    if (!MV.loading.has(name)) { MV.loading.add(name); mvLoad(name).finally(() => { MV.loading.delete(name); mvRefresh(); }); }
    return;
  }
  if (!cached.spec) { el.innerHTML = `<div class="mk"><div class="mk-bar">${mvPicker(names)}</div><div class="hint" style="padding:16px">mockups/${esc(name)}/spec.json is not a JSON object. Undo, or ask the agent to rewrite it.</div></div>`; return; }
  const r = Mockup.render({ spec: cached.spec, ...mvPack(), state: MV.state, name });
  MV.state = r.state;
  // Selection belongs to one mockup and survives redraws; ids that no longer exist are dropped.
  if (MV.selFor !== name) { MV.sel = []; MV.selFor = name; }
  MV.sel = Mockup.pruneSel(MV.sel, r.placements.map(p => p.id));
  const st = MV.stacks[name], url = mvPreviewUrl();
  if (MV.real && !url) MV.real = false;
  el.innerHTML = `<div class="mk"><div class="mk-bar">${mvPicker(names)}
      <button class="btn" data-mk="new">New screen</button>
      <label class="chk">State <select data-mk-state aria-label="State">${r.states.map(s => `<option ${s === r.state ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <span class="mk-modes" role="group" aria-label="Mode"><button class="btn" data-mk="mode" data-mode="use" aria-pressed="${MV.mode === 'use'}" title="Click the page as a user would">Use</button><button class="btn" data-mk="mode" data-mode="select" aria-pressed="${MV.mode === 'select'}" title="Click an element to put its locator in the agent chat box">Select</button></span>
      <button class="btn" data-mk="undo" ${Mockup.canUndo(st) ? '' : 'disabled'}>Undo</button><button class="btn" data-mk="redo" ${Mockup.canRedo(st) ? '' : 'disabled'}>Redo</button>
      <button class="btn" data-mk="reload" title="Draw the page again">Reload</button>
      ${url ? `<label class="chk"><input type="checkbox" data-mk-real ${MV.real ? 'checked' : ''}> Real components</label> <button class="btn" data-mk="setup" title="Check the preview page, or change how it is set up">Check setup</button>` : '<button class="btn" data-mk="setup" title="Draw mockups with your app\'s own components">Set up real components</button>'}
      <span class="chip" id="mkSel" ${MV.sel.length ? '' : 'hidden'}><span data-mk-count>${MV.sel.length} selected</span> <button class="btn" data-mk="ask">Ask the agent</button> <button class="btn" data-mk="clear">Clear</button></span>
      <span class="spacer"></span>
      <span class="tag ${r.newCount ? 'warning' : ''}" id="mkNew" title="${r.newCount ? `Components the pack does not have: ${esc(r.newComponents.join(', '))}` : 'Every placement is a component of the pack (or there is no pack)'}">${r.newCount ? `${plural(r.newCount, 'new component')}` : 'no new components'}</span></div>
    ${r.problems.length ? `<div class="note" style="padding:4px 12px">${r.problems.map(esc).join(' ')}</div>` : ''}
    <iframe id="mkFrame" class="mk-frame" title="Mockup of ${esc(name)}" sandbox="allow-scripts" src="${esc(mvFrameUrl())}"></iframe></div>`;
  const f = $('#mkFrame'); if (f) f.addEventListener('load', mvPostMode);
}
const mvPicker = names => `<label class="chk">Mockup <select data-mk-pick aria-label="Mockup">${names.map(n => `<option ${n === MV.name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;

// The frame is sandboxed without allow-same-origin, so its origin is the string "null"; the source window is what identifies it.
window.addEventListener('message', e => {
  const f = $('#mkFrame');
  if (!f || e.source !== f.contentWindow || e.origin !== 'null') return;
  const d = e.data;
  if (!d || typeof d !== 'object') return;
  if (d.type === 'mockup-select' && MV.mode === 'select') {
    const clean = v => (typeof v === 'string' ? v.slice(0, 200) : null);
    const m = { id: clean(d.id) || '?', slot: clean(d.slot) || '?', component: clean(d.component) || '?', role: clean(d.role), name: clean(d.name) };
    const line = Mockup.selectLine(MV.name, m), box = $('#agInput');
    const t = Mockup.toggleSel(MV.sel, m, line);
    MV.sel = t.list;
    if (box && t.added) box.value = `${box.value && !/\s$/.test(box.value) ? `${box.value} ` : box.value}${line}`;
    if (box && t.removed) box.value = Mockup.removeLine(box.value, t.removed);
    mvPostSel();
  } else if (d.type === 'mockup-state' && typeof d.to === 'string') { MV.state = d.to; renderMockups(); }
});

async function mvStep(dir) {
  const name = MV.name, st = MV.stacks[name]; if (!st) return;
  const next = dir < 0 ? Mockup.undo(st) : Mockup.redo(st);
  if (next === st) return;
  MV.stacks[name] = next;
  try { await mvWrite(name, Mockup.current(next), false); } catch (e) { MV.stacks[name] = st; toast(`Could not write the mockup: ${e.message || e}`, 'error'); }
  renderMockups();
}
document.addEventListener('click', e => {
  const from = e.target.closest('[data-mockup-from]');
  if (from) { mockupFromScreen(from.dataset.mockupFrom); return; }
  const b = e.target.closest('[data-mk]'); if (!b) return;
  const a = b.dataset.mk;
  if (a === 'new') mockupNew();
  else if (a === 'setup') mockupSetupOpen();
  else if (a === 'guide') { MV.guide = true; MV.setup = false; openSpecial('special:mockups'); renderMockups(); }
  else if (a === 'open') mockupOpen(b.dataset.name);
  else if (a === 'mode') { MV.mode = b.dataset.mode === 'select' ? 'select' : 'use'; document.querySelectorAll('[data-mk=mode]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === MV.mode))); mvPostMode(); }
  else if (a === 'undo') mvStep(-1);
  else if (a === 'redo') mvStep(1);
  else if (a === 'ask') { toggleAgent(true); const box = $('#agInput'); if (box) box.focus(); }
  else if (a === 'clear') { mvDropLines(MV.sel); MV.sel = []; mvPostSel(); }
  else if (a === 'reload') { MV.rev++; renderMockups(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches && t.matches('[data-mk-pick]')) { MV.name = t.value; MV.state = null; renderMockups(); }
  else if (t.matches && t.matches('[data-mk-state]')) { MV.state = t.value; renderMockups(); }
  else if (t.matches && t.matches('[data-mk-real]')) { MV.real = t.checked; renderMockups(); }
});

// The checklist's buttons: each one is an action the app already has.
document.addEventListener('click', e => {
  const b = e.target.closest('[data-mg]'); if (!b) return;
  const a = b.dataset.mg;
  if (a === 'back') { MV.guide = false; renderMockups(); }
  else if (a === 'pinui') pinUi();
  else if (a === 'uipack') setUpUiPack();
  else if (a === 'extract') extractCodebase();
  else if (a === 'setup') { MV.guide = false; mockupSetupOpen(); }
  else if (a === 'new') { MV.guide = false; mockupNew(); }
  else if (a === 'screen') { openSpecial('special:codemap'); if (typeof cmGo === 'function') cmGo('ui', null); renderCodemap(); }
});
