/* designc desktop: the Mockups view (special tab). A mockup is a draft screen spec in mockups/<name>/spec.json (renderer/mockup.js draws it;
   the mockup: protocol in main.js serves the page). Shown in a sandboxed frame; the view and the agent's edit_mockup tool write the spec at
   once, each write one undo step. Nothing here reaches the model, the gate, a freeze or a handover. docs/mockups.md has the message contract.
   Loaded after app.js (uses A, host, $, esc, openSpecial, askText, toast) and codemapview.js (cmUiGraph). */
const MV = { guide: false, setup: false, sel: [], selFor: null, name: null, state: null, mode: 'use', real: false, cache: {}, stacks: {}, rev: 0, loading: new Set(), agreed: {}, preview: null, previewRevision: 0 };
// M4 hook: writers Start change runs after the spec is written, on the change branch. Each is async ({name, screen, element, requirement, change, write}) => {done: [paths]} | {error}; write(path, text) writes inside the registry. Empty by default.
const MOCKUP_CARRY_OVER = [];
// M4 writer: this mockup's acceptance and scenario drafts go to acceptance/ and test-scenarios/ with the chosen requirement. An id already taken is reported, never overwritten.
MOCKUP_CARRY_OVER.push(async ({ name, requirement, write }) => {
  const done = [], taken = [];
  A.tree = await host.tree();
  for (const d of await mockupDrafts(name)) {
    if (await host.exists(d.target)) { taken.push(d.target); continue; }
    await write(d.target, Mockup.retarget(d.text, requirement)); done.push(d.target);
  }
  return taken.length ? { done, error: `${taken.join(', ')} exist${taken.length === 1 ? 's' : ''} already, so the draft was not copied. Rename the draft id and press Start change again.` } : { done };
});

const mvPath = name => Mockup.specPath(name);
const mvAgreedPath = name => `mockups/${name}/agreed.json`;
async function mvLoadAgreed(name) {
  const root = mvRootKey();
  let t = null; try { t = await host.read(mvAgreedPath(name)); } catch { /* none */ }
  if (root !== mvRootKey()) return null; // a stale read never fills the new registry's agreement cache
  MV.agreed[name] = t == null ? null : Mockup.parseAgreed(t);
  return MV.agreed[name];
}
const mvIsAgreed = name => !!MV.agreed[name];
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
// Snapshots belong to the registry they were read from. mvRootKey() names the open one; onFolder calls mvReset().
function mvRootKey() { return A.root && A.root.root ? A.root.root : null; }
function mvReset() { MV.cache = {}; MV.stacks = {}; MV.agreed = {}; MV.loading = new Set(); MV.preview = null; MV.reloading = false; MV.retired = null; MV.reloadingName = null; MV.reloadSeq = 0; MV.loadErrors = {}; MV.selFor = null; MV.sel = []; MV.rev++; }
function mvOwn(c) { return !!c && c.root === mvRootKey(); }
async function mvLoad(name, out) { // out: the caller's own { error } slot, so a read failure flows back to the call that started it
  const root = mvRootKey();
  let text = null;
  let failed = null;
  try { text = await host.read(mvPath(name)); } catch (e) { failed = (e && e.message) || String(e); }
  if (out && failed) out.error = failed;
  if (root !== mvRootKey()) return null; // the registry changed while reading; never cache the old one's draft
  MV.loadErrors = MV.loadErrors || {};
  if (failed) MV.loadErrors[name] = failed; else delete MV.loadErrors[name]; // remembered so Reload can say why, and the view stops retrying
  if (text == null) { delete MV.cache[name]; delete MV.stacks[name]; return null; }
  MV.cache[name] = { text, spec: mvParse(text), root };
  if (!MV.stacks[name]) MV.stacks[name] = Mockup.stackOf(text);
  await mvLoadAgreed(name);
  return MV.cache[name];
}
// Write text as the mockup's spec. push: a new undo step (an edit); false for undo and redo, which only move along the stack.
async function mvWrite(name, text, push = true) {
  const root = mvRootKey(); // captured before the first await: a folder switch during the read must not let the old draft through
  if (push) { if (!MV.stacks[name]) await mvLoad(name); if (root !== mvRootKey()) return { cancelled: true }; MV.stacks[name] = Mockup.push(MV.stacks[name], text); }
  AG.approved.set(mvPath(name), Date.now()); // every mockup write is sanctioned (a person's, or edit_mockup's), so an agent turn never flags it unapproved
  await host.write(mvPath(name), text);
  if (root !== mvRootKey()) return { cancelled: true }; // the registry changed while writing; never cache the old one's draft under the new root
  MV.cache[name] = { text, spec: mvParse(text), root }; MV.rev++;
  const tree = await host.tree();
  if (root !== mvRootKey()) return { cancelled: true };
  A.tree = tree;
  return { done: true };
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
  const root = mvRootKey();
  for (const name of hit) { await mvReconcile(name); if (root !== mvRootKey()) return; }
  mvRefresh();
}
// Re-read one mockup from disk; text that differs from the undo stack's current step becomes a new step.
async function mvReconcile(name, out) {
  const was = MV.cache[name] && MV.cache[name].text, now = await mvLoad(name, out);
  if (now && now.text !== was && MV.stacks[name] && Mockup.current(MV.stacks[name]) !== now.text) MV.stacks[name] = Mockup.push(MV.stacks[name], now.text);
  MV.rev++;
}

// Reload: re-read from disk and say so when the read itself failed (a deleted or unreadable spec.json), rather than leaving the page loading.
// seq is this Reload's number (MV.reloadSeq at click time): a newer Reload, or another registry, makes this one's outcome stale and it stays quiet.
async function mvReload(name, seq) {
  const root = mvRootKey(), out = {};
  await mvReconcile(name, out);
  if (root !== mvRootKey() || (seq !== undefined && seq !== MV.reloadSeq)) return;
  const why = out.error;
  if (why) throw new Error(`Could not read mockups/${name}/spec.json (${why}). Restore the file or check its permissions, then press Reload.`);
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
  if ((await mvWrite(name, c.text)).cancelled) return;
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
  if ((await mvWrite(name, JSON.stringify(Mockup.blank(name, mvPack().templates), null, 2) + '\n')).cancelled) return;
  mockupOpen(name);
}

// The edit_mockup tool (agent.js WRITERS): checked against the spec schema, then written at once inside mockups/ only, one undo step.
// Returns {done} or {error}, as every writer does. No card: a person sees the result live and can undo it.
async function mockupAgentEdit(a) {
  if (!A.root) return { error: 'No folder is open.' };
  const name = a && a.name;
  const root = mvRootKey(), cancelled = { error: 'cancelled: registry changed' }; // captured before the agreement read
  if (Mockup.validName(name)) { await mvLoadAgreed(name); if (root !== mvRootKey()) return cancelled; if (mvIsAgreed(name)) return { error: `Mockup ${name} is agreed, so it is read-only. The person can press New draft from this in the Mockups view to copy it to a new name; edit that.` }; }
  const c = Mockup.checkDraft(name, a && a.spec, Ui);
  if (c.error) return { error: c.error };
  const written = await mvWrite(name, c.text);
  if (written.cancelled || root !== mvRootKey() || !MV.stacks[name]) return cancelled;
  const r = Mockup.render({ spec: c.spec, ...mvPack() });
  if (A.active !== 'special:mockups' || MV.name !== name) toast(`The agent updated mockup ${name}. Open Mockups to see it.`, 'info', [{ label: 'Open', run: () => mockupOpen(name) }]);
  mvRefresh();
  const v = MV.stacks[name];
  const graph = c.notes && c.notes.length ? ` State graph advice: ${c.notes.join(' ')}` : '';
  return { done: `Wrote ${mvPath(name)} (version ${v.at + 1}; the person can undo it).${graph} ${r.newCount ? `${plural(r.newCount, 'component')} not in the pack, drawn as placeholders: ${r.newComponents.join(', ')}.` : 'Every component is in the pack.'}` };
}

function mockupsSidebar() {
  const names = mvNames();
  const unknown = names.filter(n => !(n in MV.agreed) && !MV.loading.has('a:' + n));
  if (unknown.length) { unknown.forEach(n => MV.loading.add('a:' + n)); Promise.all(unknown.map(mvLoadAgreed)).catch(e => toast(`Could not read agreed mockups: ${e && e.message || e}`, 'warning')).finally(() => { unknown.forEach(n => MV.loading.delete('a:' + n)); if (A.activity === 'mockups') renderSidebar(); }).catch(e => console.error('mockup list refresh failed', e)); }
  return section('mockups', 'Mockups', `<div class="hint">A mockup is a draft screen to look at, click and rearrange with the agent. It never touches the model or the gate.</div><button class="btn block" data-mk="new">New screen</button><button class="btn block" data-mk="setup">Set up real components</button><button class="lnk" data-mk="guide">Setup checklist</button>`
    + (names.length ? names.map(n => `<div class="row ${n === MV.name ? 'active' : ''}" data-mk="open" data-name="${esc(n)}"><span class="lbl">${esc(n)}</span>${MV.agreed[n] ? `<span class="tag" data-mk-status>${esc(Mockup.statusOf(MV.agreed[n]))}</span>` : ''}</div>`).join('') : '<div class="hint">No mockups yet. Pick a screen on the Code map UI level and press Mock up, or make a new one.</div>'));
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

// The iframe stays in the document (moving it to another parent would reload it).
function mvLiveKey(name, url) { return JSON.stringify([A.root, name, url]); }
function mvLiveStatus() {
  const live = MV.preview, label = $('#mkPreviewStatus');
  if (!live || !label || $('#mkFrame') !== live.frame) return;
  label.title = live.invalid || 'A render acknowledgement is not a build, test or health check.';
  label.textContent = live.invalid ? 'Invalid draft — preview paused' : live.session.rendered
    ? `Model preview r${live.session.revision} rendered`
    : live.timedOut ? `Preview r${live.session.revision} unconfirmed` : `Preview r${live.session.revision} updating…`;
}
function mvSendLive(live, spec, state) {
  if (live.root !== mvRootKey() || !mvOwn(MV.cache[MV.name]) || MV.cache[MV.name].spec !== spec) return; // a snapshot from another registry never reaches this preview server
  const before = live.session.revision;
  const msg = live.session.request(spec, state);
  if (before !== msg.revision) {
    live.timedOut = false;
    clearTimeout(live.timer);
    live.timer = setTimeout(() => {
      if (MV.preview !== live || live.session.revision !== msg.revision || live.session.rendered) return;
      live.timedOut = true; mvLiveStatus();
    }, 5000);
  }
  live.frame.contentWindow.postMessage(msg, '*');
  mvPostMode();
  mvLiveStatus();
}

function renderMockups() {
  const el = $('#special'); if (!el) return;
  if (!A.root) { el.innerHTML = '<div class="hint" style="padding:16px">Open a folder first.</div>'; return; }
  if (MV.setup) return renderMockupSetup();
  const names = mvNames();
  if (!MV.name || !names.includes(MV.name)) MV.name = names[0] || null;
  if (MV.guide || !MV.name) { el.innerHTML = mvGuideHtml(names.length); return; }
  const name = MV.name, cached = MV.cache[name];
  if (!cached && MV.loadErrors && MV.loadErrors[name]) { // the read failed: show why once, and wait for Reload instead of retrying forever
    el.innerHTML = `<div class="hint" style="padding:16px">Could not read mockups/${esc(name)}/spec.json (${esc(MV.loadErrors[name])}). Restore the file or check its permissions, then <button class="btn" data-mk="reload">Reload</button></div>`;
    return;
  }
  if (!cached) {
    el.innerHTML = '<div class="hint" style="padding:16px">Loading the mockup…</div>';
    if (!MV.loading.has(name)) { MV.loading.add(name); mvLoad(name).catch(e => toast(`Could not load the mockup: ${e && e.message || e}`, 'warning')).finally(() => { MV.loading.delete(name); mvRefresh(); }).catch(e => console.error('mockup refresh failed', e)); }
    return;
  }
  const url = mvPreviewUrl();
  if (MV.real && !url) MV.real = false;
  const key = mvLiveKey(name, url), live = MV.preview;
  const sameFrame = MV.real && live && live.key === key && $('#mkFrame') === live.frame;
  const problem = !cached.spec ? 'The draft is not a JSON object.' : MV.real ? Mockup.checkDraft(name, cached.spec, Ui).error : null;
  if (problem && sameFrame && live.session.supported) {
    live.invalid = problem;
    for (const b of el.querySelectorAll('[data-mk=agree], [data-mk=startchange], [data-mk=newdraft], [data-mk=acc], [data-mk=scn], [data-mk=jira]')) b.disabled = true;
    const undo = $('[data-mk=undo]'), redo = $('[data-mk=redo]');
    if (undo) undo.disabled = !Mockup.canUndo(MV.stacks[name]) || mvIsAgreed(name);
    if (redo) redo.disabled = !Mockup.canRedo(MV.stacks[name]) || mvIsAgreed(name);
    mvLiveStatus();
    return;
  }
  if (problem && MV.real) {
    el.innerHTML = `<div class="mk"><div class="mk-bar">${mvPicker(names)}<label class="chk"><input type="checkbox" data-mk-real checked> Real components</label><button class="btn" data-mk="undo" ${Mockup.canUndo(MV.stacks[name]) && !mvIsAgreed(name) ? '' : 'disabled'}>Undo</button><button class="btn" data-mk="redo" ${Mockup.canRedo(MV.stacks[name]) && !mvIsAgreed(name) ? '' : 'disabled'}>Redo</button></div><div class="hint" style="padding:16px">${esc(problem)} The preview was not updated.</div></div>`;
    return;
  }
  if (!cached.spec) { el.innerHTML = `<div class="mk"><div class="mk-bar">${mvPicker(names)}</div><div class="hint" style="padding:16px">mockups/${esc(name)}/spec.json is not a JSON object. Undo, or ask the agent to rewrite it.</div></div>`; return; }
  const r = Mockup.render({ spec: cached.spec, ...mvPack(), state: MV.state, name });
  MV.state = r.state;
  // Selection belongs to one mockup and survives redraws; ids that no longer exist are dropped.
  if (MV.selFor !== name) { MV.sel = []; MV.selFor = name; }
  MV.sel = Mockup.pruneSel(MV.sel, r.placements.map(p => p.id));
  const st = MV.stacks[name], ag = MV.agreed[name];
  const keep = sameFrame && (live.session.supported || live.session.matches(cached.spec, r.state));
  const html = `<div class="mk"><div class="mk-bar">${mvPicker(names)}
      <button class="btn" data-mk="new">New screen</button>
      <label class="chk">State <select data-mk-state aria-label="State">${r.states.map(s => `<option ${s === r.state ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <span class="mk-modes" role="group" aria-label="Mode"><button class="btn" data-mk="mode" data-mode="use" aria-pressed="${MV.mode === 'use'}" title="Click the page as a user would">Use</button><button class="btn" data-mk="mode" data-mode="select" aria-pressed="${MV.mode === 'select'}" title="Click an element to put its locator in the agent chat box">Select</button></span>
      <button class="btn" data-mk="undo" ${Mockup.canUndo(st) && !ag ? '' : 'disabled'}>Undo</button><button class="btn" data-mk="redo" ${Mockup.canRedo(st) && !ag ? '' : 'disabled'}>Redo</button>
      <button class="btn" data-mk="reload" title="Draw the page again">Reload</button>
      ${url ? `<label class="chk"><input type="checkbox" data-mk-real ${MV.real ? 'checked' : ''}> Real components</label> <button class="btn" data-mk="setup" title="Check the preview page, or change how it is set up">Check setup</button>` : '<button class="btn" data-mk="setup" title="Draw mockups with your app\'s own components">Set up real components</button>'}
      <span class="chip" id="mkSel" ${MV.sel.length ? '' : 'hidden'}><span data-mk-count>${MV.sel.length} selected</span> <button class="btn" data-mk="ask">Ask the agent</button> <button class="btn" data-mk="clear">Clear</button></span>
      ${MV.real ? '<span class="tag" id="mkPreviewStatus" role="status"></span>' : ''}
      <span class="spacer"></span>
      ${ag ? `<span class="tag" data-mk-status title="Agreed by ${esc(ag.by)} at ${esc(ag.at)}. Read-only.">${esc(Mockup.statusOf(ag))}${ag.change ? `: ${esc(ag.change)}` : ''}</span>
        ${ag.change && !mvResume(name) ? '' : '<button class="btn primary" data-mk="startchange">Start change</button>'}<button class="btn" data-mk="newdraft">New draft from this</button>`
        : '<button class="btn" data-mk="agree" title="Mark this mockup agreed: it becomes read-only">Agreed</button>'}
      <span class="tag ${r.newCount ? 'warning' : ''}" id="mkNew" title="${r.newCount ? `Components the pack does not have: ${esc(r.newComponents.join(', '))}` : 'Every placement is a component of the pack (or there is no pack)'}">${r.newCount ? `${plural(r.newCount, 'new component')}` : 'no new components'}</span></div>
    ${r.problems.length ? `<div class="note" style="padding:4px 12px">${r.problems.map(esc).join(' ')}</div>` : ''}
    ${r.graphNotes && r.graphNotes.length ? `<div class="note" style="padding:4px 12px" title="State graph checks (advice, nothing is blocked)"><b>State graph:</b> ${r.graphNotes.map(esc).join(' ')}</div>` : ''}
    <div class="mk-body"><iframe id="mkFrame" class="mk-frame" title="Mockup of ${esc(name)}" sandbox="allow-scripts" src="${esc(mvFrameUrl())}"></iframe>
    <aside id="mkSide" class="mk-side" aria-label="Acceptance and scenarios"></aside></div></div>`;
  if (keep) {
    // Replace toolbar/notes only. Never detach, replace or reset src on the live iframe.
    const next = document.createElement('template'); next.innerHTML = html;
    const mk = live.frame.closest('.mk'), body = live.frame.parentElement;
    while (mk.firstChild !== body) mk.firstChild.remove();
    const fresh = next.content.firstElementChild;
    while (fresh.firstChild && !(fresh.firstChild.nodeType === 1 && fresh.firstChild.classList.contains('mk-body'))) mk.insertBefore(fresh.firstChild, body);
    live.invalid = false;
    mvSendLive(live, cached.spec, r.state);
  } else {
    if (live) clearTimeout(live.timer);
    MV.preview = null;
    el.innerHTML = html;
    const f = $('#mkFrame');
    if (f && MV.real) {
      const current = { frame: f, key, root: mvRootKey(), session: Mockup.previewSession(() => ++MV.previewRevision), invalid: false };
      MV.preview = current;
      current.session.request(cached.spec, r.state);
      f.addEventListener('load', () => {
        if (MV.preview !== current || $('#mkFrame') !== f || current.invalid) return;
        // A redraw while loading can have advanced the snapshot. Send the latest validated draft.
        const c = MV.cache[MV.name];
        if (mvOwn(c) && c.spec && !Mockup.checkDraft(MV.name, c.spec, Ui).error) mvSendLive(current, c.spec, MV.state);
      });
      // Start the confirmation timer even when a server fails to load.
      current.timer = setTimeout(() => { if (MV.preview === current && !current.session.rendered) { current.timedOut = true; mvLiveStatus(); } }, 5000);
      mvLiveStatus();
    } else if (f) f.addEventListener('load', mvPostMode);
  }
  mvSide(name);
}
// ---- M4: acceptance and scenarios beside the mockup. Drafts live in mockups/<name>/acceptance/ and scenarios/ (the registry's own shapes), never in the registry's acceptance/ or test-scenarios/.
// mockupDrafts(name) -> [{kind: 'acceptance'|'scenario', id, path (the draft), target (where the real writer puts it), text}]; Start change (M3) carries these over.
async function mockupDrafts(name) {
  if (!Mockup.validName(name)) return [];
  const root = (Array.isArray(A.tree) ? A.tree : []).find(n => n.dir && n.name === 'mockups');
  const dir = ((root && root.children) || []).find(n => n.dir && n.name === name);
  const out = [];
  for (const [sub, kind] of [['acceptance', 'acceptance'], ['scenarios', 'scenario']]) {
    const d = ((dir && dir.children) || []).find(n => n.dir && n.name === sub);
    for (const f of ((d && d.children) || []).filter(n => !n.dir && /^[A-Za-z0-9._-]+\.yaml$/.test(n.name))) {
      let text = null; try { text = await host.read(f.path); } catch { /* gone */ }
      if (text != null) { const id = f.name.replace(/\.yaml$/, ''); out.push({ kind, id, path: f.path, target: Mockup.targetPath(kind, id), text }); }
    }
  }
  return out;
}
const mvParseDraft = t => { try { const o = jsyaml.load(t); return o && typeof o === 'object' ? o : null; } catch { return null; } };
async function mvSide(name) {
  const side = $('#mkSide'); if (!side) return;
  const drafts = await mockupDrafts(name);
  if (MV.name !== name || $('#mkSide') !== side) return;
  const lock = MV.preview?.invalid && MV.preview.frame === $('#mkFrame') ? ' disabled title="The draft is invalid."' : mvIsAgreed(name) ? ' disabled title="This mockup is agreed, so it is read-only. Use New draft from this to write more."' : '';
  const li = drafts.map(d => `<li><button class="lnk" data-mk="draft" data-path="${esc(d.path)}">${esc(d.id)}</button> <span class="hint">${d.kind}</span></li>`).join('');
  side.innerHTML = `<b>Acceptance and scenarios</b><div class="hint">Drafts for this mockup. They stay in mockups/${esc(name)}/ and never reach the gate.</div>
    <button class="btn" data-mk="acc"${lock}>Write acceptance</button> <button class="btn" data-mk="scn"${lock}>Write scenario</button> <button class="btn" data-mk="jira">Copy for Jira</button>
    <ul class="mk-drafts">${li || '<li class="hint">No drafts yet.</li>'}</ul>`;
}
function mvCurrent() { const c = MV.cache[MV.name]; return c && c.spec ? Mockup.render({ spec: c.spec, ...mvPack(), state: MV.state, name: MV.name }) : null; }
async function mvWriteDraft(name, kind, id, text) {
  const path = Mockup.draftPath(name, kind, id);
  AG.approved.set(path, Date.now());
  await host.write(path, text);
  A.tree = await host.tree();
  toast(`Saved the ${kind} draft ${id} in mockups/${name}/. It is not in the registry yet.`, 'info', [{ label: 'Open', run: () => openFile(path) }]);
  mvSide(name);
}
async function mvAsk(what) { toggleAgent(true); const box = $('#agInput'); if (box) { box.value = `${box.value && !/\s$/.test(box.value) ? `${box.value} ` : box.value}Draft ${what} for mockup ${MV.name} (a draft only: do not write it to the registry yet). `; box.focus(); } }
async function mvWriteAcceptance() {
  if (mvIsAgreed(MV.name)) return;
  const name = MV.name, c = MV.cache[name], r = mvCurrent(); if (!c || !c.spec || !r) return;
  const els = A.model ? [...A.model.elements.values()].map(e => e.name) : [];
  const pre = Mockup.prefill({ spec: c.spec, sel: MV.sel, placements: r.placements, elements: els, rows: ByHand.REQUIRED_STATES });
  const taken = (await mockupDrafts(name)).filter(d => d.kind === 'acceptance').map(d => d.id);
  return newAcceptance(null, { pre, taken, save: (id, text) => mvWriteDraft(name, 'acceptance', id, text), ask: () => mvAsk('acceptance criteria') });
}
async function mvWriteScenario() {
  if (mvIsAgreed(MV.name)) return;
  const name = MV.name, c = MV.cache[name], r = mvCurrent(); if (!c || !c.spec || !r) return;
  const reqs = A.requirements || [], pre = Mockup.scenarioPrefill({ spec: c.spec, sel: MV.sel, placements: r.placements });
  const taken = (await mockupDrafts(name)).filter(d => d.kind === 'scenario').map(d => d.id).concat((A.testScenarios || []).map(t => String(t.rec && t.rec.id)));
  const v = await askForm(`Write a test scenario for ${name}`, [
    { key: 'id', label: 'Scenario id', value: `${name}-ts-01` },
    { key: 'requirement', label: 'Requirement', type: 'select', value: '', options: [{ value: '', label: 'Pick the requirement' }, ...reqs.map(x => ({ value: String(x.id), label: `${x.id}${x.title ? `: ${trunc(x.title, 50)}` : ''}` }))] },
    { key: 'title', label: 'Title' },
    { key: 'given', label: 'Given (one step per line)', type: 'textarea', value: pre.given },
    { key: 'when', label: 'When (one step per line)', type: 'textarea', value: pre.when },
    { key: 'then', label: 'Then (one step per line)', type: 'textarea', value: pre.then }], { ok: 'Save the draft', extra: 'Draft with the agent', validate: raw => Mockup.validateScenario(raw, { taken }) });
  if (!v) return;
  if (v.__extra) return mvAsk('test scenarios');
  await mvWriteDraft(name, 'scenario', v.id.trim(), Mockup.scenarioYaml(v));
}
async function mvCopyJira() {
  const name = MV.name, c = MV.cache[name], r = mvCurrent(); if (!c || !c.spec || !r) return;
  const drafts = await mockupDrafts(name), parse = k => drafts.filter(d => d.kind === k).map(d => ({ ...(mvParseDraft(d.text) || {}), id: d.id }));
  const acceptance = parse('acceptance'), scenarios = parse('scenario');
  const jira = Mockup.jiraKeyFor({ spec: c.spec, items: A.work || [], reqs: [...acceptance, ...scenarios].map(x => String(x.requirement)), keyOf: it => Work.jiraKey(it) });
  const text = Mockup.jiraText({ name, spec: c.spec, r, acceptance, scenarios, jira });
  try { await navigator.clipboard.writeText(text); toast(`Copied the summary of ${name}${jira ? ` for ${jira}` : ''}.`); } catch { toast('Could not copy.', 'warning'); }
}
const mvPicker = names => `<label class="chk">Mockup <select data-mk-pick aria-label="Mockup">${names.map(n => `<option ${n === MV.name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;

// The frame is sandboxed without allow-same-origin, so its origin is the string "null"; the source window is what identifies it.
window.addEventListener('message', e => {
  const f = $('#mkFrame');
  if (A.active !== 'special:mockups' || !f || e.source !== f.contentWindow || e.origin !== 'null') return;
  const d = e.data;
  if (!d || typeof d !== 'object') return;
  // While Reload reads the draft, the frame on its way out and any remount of the same mockup (it would render the stale cached draft) are distrusted; another mockup's frame is heard.
  if (MV.reloading && (e.source === MV.retired || MV.name === MV.reloadingName)) return;
  const live = MV.preview;
  if (live && live.frame === f) {
    if (d.type === 'mockup-rendered') {
      if (live.session.acknowledge(d)) { clearTimeout(live.timer); mvLiveStatus(); }
      return;
    }
    if (live.invalid || !live.session.accepts(d)) return;
  }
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
  const name = MV.name, st = MV.stacks[name]; if (!st || mvIsAgreed(name)) return;
  const next = dir < 0 ? Mockup.undo(st) : Mockup.redo(st);
  if (next === st) return;
  MV.stacks[name] = next;
  try { if ((await mvWrite(name, Mockup.current(next), false)).cancelled) return; } catch (e) { MV.stacks[name] = st; toast(`Could not write the mockup: ${e.message || e}`, 'error'); }
  renderMockups();
}
document.addEventListener('click', e => {
  const from = e.target.closest('[data-mockup-from]');
  if (from) { mockupFromScreen(from.dataset.mockupFrom); return; }
  const b = e.target.closest('[data-mk]'); if (!b) return;
  const a = b.dataset.mk;
  if (MV.preview?.invalid && MV.preview.frame === $('#mkFrame') && ['agree', 'startchange', 'newdraft', 'acc', 'scn', 'jira'].includes(a)) return;
  if (a === 'new') mockupNew();
  else if (a === 'setup') mockupSetupOpen();
  else if (a === 'guide') { MV.guide = true; MV.setup = false; openSpecial('special:mockups'); renderMockups(); }
  else if (a === 'open') mockupOpen(b.dataset.name);
  else if (a === 'mode') { MV.mode = b.dataset.mode === 'select' ? 'select' : 'use'; document.querySelectorAll('[data-mk=mode]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === MV.mode))); mvPostMode(); }
  else if (a === 'undo') mvStep(-1);
  else if (a === 'redo') mvStep(1);
  else if (a === 'ask') { toggleAgent(true); const box = $('#agInput'); if (box) box.focus(); }
  else if (a === 'clear') { mvDropLines(MV.sel); MV.sel = []; mvPostSel(); }
  else if (a === 'agree') mockupAgree();
  else if (a === 'newdraft') mockupNewDraft();
  else if (a === 'startchange') mockupStartChange();
  else if (a === 'acc') mvWriteAcceptance();
  else if (a === 'scn') mvWriteScenario();
  else if (a === 'jira') mvCopyJira();
  else if (a === 'draft') openFile(b.dataset.path);
  else if (a === 'reload') { if (MV.preview) { clearTimeout(MV.preview.timer); MV.preview = null; } MV.reloading = true; MV.reloadingName = MV.name; MV.retired = ($('#mkFrame') || {}).contentWindow || null; const seq = MV.reloadSeq = (MV.reloadSeq || 0) + 1, was = MV.name, root = mvRootKey(); (was ? mvReload(was, seq) : Promise.resolve()).catch(e => toast(`Could not reload the mockup: ${e && e.message || e}`, 'warning')).finally(() => { if (root === mvRootKey()) { if (seq === MV.reloadSeq) { MV.reloading = false; MV.retired = null; MV.reloadingName = null; } MV.rev++; mvRefresh(); } }).catch(e => console.error('mockup reload refresh failed', e)); } // re-read the draft from disk so the new frame never posts a stale snapshot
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

// ---------------------------------------------------------------- Agreed, New draft, Start change (M3)
// Agreed: a person's mark, recorded in mockups/<name>/agreed.json and the ledger. Read-only from then on.
// Components the mockup places that the pack lacks but the code map (UI level) has: Map(name -> code map component).
function mvCodeMapComponents(names) {
  const g = typeof cmUiGraph === 'function' ? cmUiGraph() : null, out = new Map();
  for (const n of names) { const comp = ((g && g.components) || []).find(x => x.name === n); if (comp) out.set(n, comp); }
  return out;
}
// Add to pack: a manifest drafted from the code map component (name, where it is declared, the props and states the mockup uses),
// shown as the usual add_pack_component approval card. A person approves; nothing is written before.
async function mvAddToPack(name, comp, found) {
  const c = MV.cache[name], pk = A.ui && A.ui.pack ? Ui.readPack(A.ui.pack, Ui.tokenGroups(A.tokens)) : null;
  if (!pk || !c || !c.spec) { toast('No UI pack is pinned in this project yet. Pin it first.', 'warning'); return false; }
  const d = Mockup.plannedFor({ spec: c.spec, name, have: [...pk.components.keys()], templates: pk.templates, importFrom: ([...pk.components.values()][0] || { m: {} }).m.import || 'TODO' }).entries.find(e => e.name === comp);
  if (!d) { toast(`Could not draft ${comp}: no pack category fits where the mockup places it.`, 'warning'); return false; }
  const doc = { ...d.doc, status: 'minted', description: `${comp}, declared in ${found.file}:${found.line}. Drafted from the code map and the mockup ${name}; check it against the code.`, source: { path: found.file } };
  const card = await uiPackWriter('component', doc, { why: `Mockup ${name} places ${comp}, which the code map has (${found.file}) but the pack lacks.` });
  if (card.error) { toast(card.error, 'warning'); return false; }
  return !!(await proposeCard('add_pack_component', card));
}
async function mockupAgree() {
  const name = MV.name, c = MV.cache[name]; if (!name || !c || !c.spec) return;
  const r = Mockup.render({ spec: c.spec, ...mvPack(), name });
  const inMap = mvCodeMapComponents(r.newComponents);
  const rest = r.newComponents.filter(n => !inMap.has(n));
  const msg = `Agree mockup ${name}? It becomes read-only (New draft from this copies it). ${r.newCount ? `${plural(r.newCount, 'component')} not in the pack (${r.newComponents.join(', ')}).${inMap.size ? ` In the code map: ${[...inMap.keys()].join(', ')}. Add to pack drafts a pack entry from the code map, for your approval.` : ''}${rest.length ? ` Start change drafts a planned pack entry for ${rest.join(', ')}.` : ''}` : 'Every component is in the pack.'}`;
  const pick = await askChoice(msg, [{ label: 'Agree', value: 'ok', primary: true }, ...(inMap.size ? [{ label: 'Add to pack', value: 'pack' }] : [])]);
  if (pick === 'pack') { for (const [n, comp] of inMap) { if (!(await mvAddToPack(name, n, comp))) break; } return mockupAgree(); }
  if (pick !== 'ok') return;
  const rec = { by: A.user || 'unknown', at: new Date().toISOString() };
  AG.approved.set(mvAgreedPath(name), Date.now());
  await host.write(mvAgreedPath(name), Mockup.agreedText(rec));
  A.tree = await host.tree();
  await mvLoadAgreed(name);
  await recordEvent('mockup_agreed', { mockup: name, new_components: r.newCount });
  toast(`Mockup ${name} is agreed.`);
  mvRefresh();
}
async function mockupNewDraft() {
  const from = MV.name, c = MV.cache[from]; if (!from || !c || !c.spec) return;
  const raw = await askText('Name the new draft (lower case letters, digits and hyphens)', `${from}-2`); if (raw == null) return;
  const name = Mockup.slug(raw);
  if (!Mockup.validName(name)) return toast('A screen name starts with a letter and uses lower case letters, digits and hyphens.', 'warning');
  if (mvNames().includes(name)) return toast(`There is a mockup named ${name} already.`, 'warning');
  const k = Mockup.checkDraft(name, { ...c.spec, screen: name }, Ui);
  if (k.error) return toast(`Could not copy: ${k.error}`, 'error');
  if ((await mvWrite(name, k.text)).cancelled) return;
  mockupOpen(name);
}
// The spec Start change would write, checked with the same rules as mint_ui_spec. {error} or {m, cur, planned: [{path, text, name}]}.
// A component the pack lacks is drafted as a planned manifest first (Mockup.plannedFor), so the spec is checked against it too.
function mvPlanSpec(name, f) {
  const c = MV.cache[name]; if (!c || !c.spec) return { error: 'The mockup has no spec.' };
  if (!/^[a-z][a-z0-9-]*$/.test(f.screen)) return { error: 'The screen name starts with a letter and uses lower case letters, digits and hyphens.' };
  if (!String(f.element || '').trim()) return { error: 'Name the model element the screen realises.' };
  if (!/^[A-Z][A-Za-z0-9]*$/.test(f.component || f.element)) return { error: 'The component is a React component name, like OrdersPage (letters and digits, starting with a capital).' };
  const spec = Mockup.specFor(c.spec, f);
  const old = ((A.ui && A.ui.specs) || []).find(x => x.path === `ui/specs/${f.screen}.json`);
  const groups = Ui.tokenGroups(A.tokens), base = A.ui && A.ui.pack ? A.ui.pack : null;
  let pack = base ? Ui.readPack(base, groups) : null, planned = [];
  if (pack) {
    const drafted = Mockup.plannedFor({ spec, name, have: [...pack.components.keys()], templates: pack.templates, importFrom: ([...pack.components.values()][0] || { m: {} }).m.import || 'TODO' });
    if (drafted.errors.length) return { error: drafted.errors.join('\n') };
    planned = drafted.entries.map(e => ({ name: e.name, path: `ui/pack/components/${e.name}.json`, text: JSON.stringify(e.doc, null, 2) + '\n' }));
    if (planned.length) pack = Ui.readPack({ components: [...base.components, ...planned], templates: base.templates }, groups);
  }
  let bound = false; if (old) { try { bound = JSON.parse(old.text).status === 'bound'; } catch { /* replaced */ } }
  const m = Ui.mintSpec({ screen: f.screen, spec, existing: old ? old.text : null, supersedes: bound ? f.screen : undefined, pack, groups });
  if (m.error) return { error: m.error };
  let cur = null; if (old) { try { cur = JSON.parse(old.text); } catch { /* new */ } }
  return { m, cur, planned };
}
// A change that was started from this mockup but has no spec yet (an earlier Start change stopped half way): pressing Start change finishes it.
const mvResume = name => {
  const ag = MV.agreed[name];
  return !!(ag && ag.change && ag.screen && typeof CH !== 'undefined' && CH.current && CH.current.rec && CH.current.rec.id === ag.change
    && !((A.ui && A.ui.specs) || []).some(x => x.path === `ui/specs/${ag.screen}.json`));
};
async function mockupStartChange() {
  const name = MV.name, c = MV.cache[name], ag = MV.agreed[name];
  if (!name || !c || !c.spec || !ag) return;
  const resume = mvResume(name);
  if (ag.change && !resume) return;
  if (!resume) { const why = await changeCanStart(null, { except: ['mockups'] }); if (why) return toast(why, 'warning'); }
  let reqId = resume ? ((CH.current.rec.units.find(u => u.requirement) || {}).requirement || '') : (A.requirements[0] && String(A.requirements[0].id)) || '__new', stub = null, f;
  for (;;) {
    const reqs = [...(stub ? [{ id: stub.id }] : []), ...A.requirements.filter(r => !stub || String(r.id) !== stub.id)];
    f = await askForm(`${resume ? 'Finish the change' : 'Start change'} from mockup ${name}`, [
      { key: 'requirement', label: 'Requirement', type: 'select', value: reqId, hint: 'The change carries this requirement; the spec names it as its ticket.', options: [...reqs.map(r => ({ value: String(r.id), label: `${r.id}${r.title ? ` · ${r.title}` : ''}` })), ...(resume ? [] : [{ value: '__new', label: 'New requirement…' }])] },
      { key: 'element', label: 'Model element', value: c.spec.element || c.spec.component || '', hint: 'The element in the design that this screen realises. Any name, e.g. workbench-maps-ui.' },
      { key: 'component', label: 'React component', value: c.spec.component || '', hint: 'The page component, a capitalised name like OrdersPage. Leave as is when it is the same as the element.' },
      { key: 'screen', label: 'Screen name', value: resume ? ag.screen : c.spec.screen || name },
    ], { ok: 'Review', validate: v => { if (v.requirement === '__new') return []; const p = mvPlanSpec(name, v); return p.error ? p.error.split('\n') : []; } });
    if (!f) return;
    if (f.requirement !== '__new') break;
    const id = ((await askText('Jira key for the new requirement', 'DEMO-')) || '').trim();
    if (!id || id === 'DEMO-') { reqId = '__new'; continue; }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) { toast(`${id} is not a usable id. Use letters, digits, dots, dashes or underscores.`, 'warning'); reqId = '__new'; continue; }
    if (A.requirements.some(r => String(r.id) === id) || await host.exists(`requirements/${id}.yaml`)) { toast(`requirements/${id}.yaml exists already. Choose it from the list.`, 'warning'); reqId = id; continue; }
    // Held in memory: nothing is written until the final confirmation below.
    stub = { id, path: `requirements/${id}.yaml`, text: `id: ${id}\ntitle: TODO\nsource: ""\nversion: 1\nelements: []\n` }; reqId = id;
  }
  if (stub && f.requirement !== stub.id) stub = null;
  const plan = mvPlanSpec(name, f);
  if (plan.error) return toast(plan.error, 'warning');
  const unit = { kind: 'requirement', id: f.requirement };
  if (!resume) { const why = await changeCanStart(unit, { except: ['mockups'] }); if (why) return toast(why, 'warning'); }
  const d = Mockup.diff(plan.cur, plan.m.spec);
  const lines = [`${resume ? `Finish change ${ag.change}` : `Start a change`} for requirement ${f.requirement}. It writes ui/specs/${f.screen}.json${plan.planned.length ? ' and the planned pack entries' : ''} on the change branch.`,
    ...(stub ? [`It first creates the stub ${stub.path} on ${G.state.branch}.`] : []),
    ...(plan.planned.length ? [`Adds ${plural(plan.planned.length, 'planned component')}: ${plan.planned.map(x => x.name).join(', ')}. Each is a draft in ui/pack/components/ (status planned); the handover lists it as a build item before the screen, and the build must replace it.`] : []),
    ...(plan.m.supersedes ? [`Replaces the bound spec of ${f.screen}. A person approves the new previews and binds it.`] : []),
    Mockup.diffText(d)];
  const ok = await askChoice(lines.join(' '), [{ label: 'Start change', value: 'go', primary: true }]);
  if (ok !== 'go') return;
  const writeFile = async (p, t) => { AG.approved.set(p, Date.now()); await host.write(p, t); };
  const errs = [], paths = [];
  let started = resume ? { id: ag.change, branch: CH.current.branch } : null;
  try {
    if (!resume) {
      // A change starts from a clean tree: commit only the mockups folder (this record and any other draft) and the new requirement stub on the base branch first.
      if (stub) { await writeFile(stub.path, stub.text); A.tree = await host.tree(); await loadRegistry(); }
      const pre = await changeStageCommit(['mockups', ...(stub ? [stub.path] : [])], `Record mockups (agreed: ${name})`);
      if (pre.error && !/nothing is staged/i.test(pre.error)) return toast(`Could not commit the mockup record: ${pre.error}${stub ? ` (${stub.path} is written, not committed)` : ''}`, 'error');
      await gitRefresh(); await changeCommitLedger();
      started = await changeStart(unit, { suggest: f.screen });
      if (!started) return; // cancelled or refused: the record is committed on the base branch, so pressing Start change again works
    }
    const put = async (p, t) => { try { await writeFile(p, t); paths.push(p); } catch (e) { errs.push(`${p} was not written (${e.message})`); } };
    await put(mvAgreedPath(name), Mockup.agreedText({ ...ag, change: started.id, screen: f.screen, requirement: f.requirement }));
    await put(plan.m.path, plan.m.text);
    for (const p of plan.planned) await put(p.path, p.text);
    for (const w of MOCKUP_CARRY_OVER) {
      try {
        const r = await w({ name, screen: f.screen, element: f.element, requirement: f.requirement, change: started.id, write: writeFile });
        if (r && r.error) errs.push(r.error); else if (r && r.done) paths.push(...r.done);
      } catch (e) { errs.push(`a carry-over writer failed (${e.message})`); }
    }
    if (paths.length) { const cm = await changeStageCommit(paths, `Spec ${f.screen} from mockup ${name}`); if (cm.error && !/nothing is staged/i.test(cm.error)) errs.push(`${paths.join(', ')} written but not committed (${cm.error})`); }
  } catch (e) {
    errs.push(e.message);
  } finally {
    try { A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll({ keepEditor: true }); await gitRefresh(); await mvLoadAgreed(name); } catch { /* the view still refreshes */ }
    mvRefresh();
  }
  if (!started) return toast(`Change not started: ${errs.join('; ')}.`, 'error');
  toast(errs.length ? `Change ${started.id} is started on ${started.branch}; ${errs.join('; ')}. Press Start change on the mockup again to finish.` : `Change ${started.id} has ui/specs/${f.screen}.json${plan.planned.length ? ` and ${plural(plan.planned.length, 'planned component')}` : ''}. Compose, approve and the gate run as usual.`, errs.length ? 'warning' : 'info');
}
