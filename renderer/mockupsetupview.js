/* designc desktop: "Set up real components", the wizard in the Mockups view. Four steps, each one a button the person presses; anything
   written outside mockups/ (the preview page in the app, the vite config) goes through an approval card, and nothing runs a command.
   The rules (detection, the vite line, the config merge) are renderer/mockup-setup.js; reading and writing the codebase is main's
   mockup-setup-io.js. Loaded after mockupview.js (uses MV, A, host, $, esc, toast, readText, loadSettings, proposeCard, fileDiffHtml,
   toggleAgent, plural). Nothing here reaches the model, the gate or a handover. docs/mockups.md "Setting up real components". */
const MS = { detect: null, error: null, app: '', url: null, kit: null, kitErr: null, force: false, res: {}, busy: '', fk: null, fkConfirm: false, fkMsg: null, fkAsked: false, gen: 0, checkGen: 0 };
const MS_KIT_KEY = () => `designc.mockup-kit:${A.root ? JSON.stringify(A.root) : ''}`;
const MS_APP_KEY = () => `designc.mockup-app:${A.root ? JSON.stringify(A.root) : ''}`;
const msApp = () => (MS.detect && MS.detect.apps || []).find(a => a.id === MS.app) || null;
// Paths the host resolves like codebase:read does (split repos: the first segment is the repo alias). app.at is repo/dir, '' for the codebase root.
const msRel = (app, rel) => [app && app.at, rel].filter(Boolean).join('/');
const msVite = app => (app && app.viteConfig ? [app.repo, app.viteConfig].filter(Boolean).join('/') : '');
const msLabel = a => (a.repo ? `${a.repo}: ${a.dir || '.'}` : (a.dir || '. (the codebase)'));
const msCodebase = () => (A.cfg && A.cfg.codebase) || null;
const msSavedUrl = () => { const p = A.cfg && A.cfg.ui && A.cfg.ui.preview; return p && typeof p.url === 'string' ? p.url : ''; };

// A different registry starts from nothing: nothing of the old one may be shown, acted on or answered into. gen invalidates reads in flight.
function msReset() {
  MS.gen++; MS.detect = null; MS.error = null; MS.app = ''; MS.url = null; MS.kit = null; MS.kitErr = null; MS.force = false; MS.res = {}; MS.busy = '';
  MS.fk = null; MS.fkConfirm = false; MS.fkMsg = null; MS.fkAsked = false; MV.setup = false; MV.guide = false;
}
// Still the registry and the page this read started for: the Mockups tab is showing the setup view.
const msLive = (root, gen) => mvRootKey() === root && MS.gen === gen && A.active === 'special:mockups' && MV.setup;
async function mockupSetupOpen() {
  MV.setup = true; MV.guide = false; MS.res = {}; MS.error = null;
  const root = mvRootKey(), gen = MS.gen;
  openSpecial('special:mockups');
  renderMockups();
  await msDetect();
  if (!msLive(root, gen)) return;
  // The kit is read again each time the wizard opens (the folder may have changed): the folder chosen last, when it is still a kit.
  let last = MS.kit ? MS.kit.dir : null; MS.kit = null;
  if (!last) { try { last = localStorage.getItem(MS_KIT_KEY()); } catch { /* no storage */ } }
  if (last) { const k = await host.mockupSetupReadKit(last); if (!msLive(root, gen)) return; if (k && !k.error) MS.kit = k; else if (k) MS.kitErr = k.error; }
  renderMockups();
}
// File detection is automatic; the Factory kit status (an external program) runs only after the person pressed Check kit (MS.fkAsked).
async function msDetect() {
  const root = mvRootKey(), gen = MS.gen;
  const d = await host.mockupSetupDetect();
  if (mvRootKey() !== root || MS.gen !== gen) return; // another registry was opened while this read ran
  if (d && d.error) { MS.detect = null; MS.error = d.error; return; }
  MS.detect = d; MS.error = null;
  if (!msApp()) { // the app picked last time on this registry, else the first (the web ones come first)
    let last = null; try { last = localStorage.getItem(MS_APP_KEY()); } catch { /* no storage */ }
    MS.app = d.apps.some(a => a.id === last) ? last : d.apps.length ? d.apps[0].id : '';
  }
  const a = msApp();
  if (MS.url == null) MS.url = msSavedUrl() || (a ? a.url : '');
  return MS.fkAsked ? msKitStatus() : undefined;
}
// The Preview kit row: `factory-s2 kit status` for the chosen app, through main (which derives the command from the Dispatch setting).
// Reads only. fk is null while loading, else FactoryCheck.parseKitStatus's answer.
// explicit: a button the person pressed (main may then ask to trust the folder); the automatic read never prompts and answers {untrusted}.
async function msKitStatus(explicit) {
  const a = msApp(); MS.fkConfirm = false; const root = mvRootKey(), gen = MS.gen;
  if (!a || FactoryCheck.derive(A.cfg && A.cfg.dispatch, 'kit').error) { MS.fk = null; return; }
  MS.fk = null; renderMockups(); // the old app's buttons go before the new answer is awaited
  let r; try { r = await host.factoryKit({ action: 'status', app: a.at, explicit: !!explicit }); } catch (e) { r = { unavailable: String(e.message || e) }; }
  if (msApp() !== a || mvRootKey() !== root || MS.gen !== gen) return; // another app or registry was chosen while this read ran: its answer is not this app's
  MS.fk = r && typeof r === 'object' ? r : { unavailable: 'no answer' };
}
// A button on the kit row. add/confirm/setup/retry; nothing is written until add, and add only runs from a press.
// appId and state are what the pressed button was drawn for; a press that no longer matches the chosen app and the row is dropped.
async function msKitAct(act, update, appId, state) {
  const a = msApp();
  if (appId != null && (!a || a.id !== appId)) return;
  if (state && msKitModel().state !== state) return;
  if (act === 'setup') return openSetup().then(() => setTimeout(() => { const s = document.getElementById('suSec-dispatch'); if (s) s.scrollIntoView({ block: 'start' }); }, 50));
  if (act === 'confirm') { MS.fkConfirm = true; return renderMockups(); }
  if (act === 'retry' || act === 'check') { MS.fkAsked = true; MS.fkMsg = null; MS.fk = null; const root = mvRootKey(), gen = MS.gen; renderMockups(); await msKitStatus(true); if (msLive(root, gen)) renderMockups(); return; }
  if (act !== 'add' || !a) return;
  MS.busy = 'kit-add'; MS.fkMsg = null; renderMockups();
  let r; try { r = await host.factoryKit({ action: 'add', app: a.at, update: !!update }); } catch (e) { r = { unavailable: String(e.message || e) }; }
  MS.busy = '';
  if (r && r.ok) { MS.fkMsg = { ok: true, text: update ? 'Updated the preview kit.' : 'Added the preview kit.' }; await msDetect(); return renderMockups(); }
  const conflict = !!(r && r.refused && r.state === 'conflict');   // a path in the way (a folder where a file belongs): --update cannot fix it
  MS.fkMsg = { ok: false, conflict, text: conflict ? `Factory refused: a path in the app is in the way${r.files.length ? ` (${r.files.join(', ')})` : ''}${r.reason ? `: ${r.reason}` : ''}. Fix or remove it by hand (a folder where a file belongs, or the reverse), then press Try again.` : r && r.refused ? `Factory refused: ${r.files && r.files.length ? `these files differ: ${r.files.join(', ')}` : r.state === 'behind' ? 'the app\'s kit is behind Factory\'s, so it needs Update' : (r.reason || 'local edits would be overwritten')}.` : `The preview kit was not added: ${(r && r.unavailable) || 'no answer'}.` };
  await msKitStatus();
  // A plain add that Factory refused on a behind kit: the next press is the confirmed update, with the files it named.
  if (r && r.refused && !conflict && !update && MS.fk && MS.fk.state === 'behind' && msApp() === a) { MS.fkConfirm = true; if (!MS.fk.edited.length && r.files.length) MS.fk = { ...MS.fk, edited: r.files }; }
  renderMockups();
}
// The preview kit as the checklist row sees it: FactoryCheck.kitRow's answer, with the one Try again button a path conflict asks for.
function msKitModel() {
  const derived = FactoryCheck.derive(A.cfg && A.cfg.dispatch, 'kit');
  // Not asked yet: the row waits for a press instead of running Factory when the page opens.
  const row = !MS.fkAsked && !MS.fk && derived && !derived.error
    ? { state: 'idle', text: 'The preview kit has not been checked. Checking runs the Factory command from Set up, Dispatch.', files: [], button: { action: 'check', label: 'Check kit' } }
    : FactoryCheck.kitRow(derived, MS.fk, MS.fkConfirm);
  // A path conflict says "press Try again": that is the button, whatever the status row would offer (Update kit on behind, none on current).
  const b = MS.fkMsg && MS.fkMsg.conflict && (row.state === 'behind' || row.state === 'current') ? { action: 'retry', label: 'Try again' } : row.button;
  return { ...row, button: b };
}
// What the kit row shows under its line: the files Factory named, and what the last press did.
function msKitBody(row) {
  const files = row.files.length ? `<ul>${row.files.map(f => `<li><code>${esc(f)}</code></li>`).join('')}</ul>` : '';
  const res = MS.fkMsg ? `<div data-ms-res style="color:${MS.fkMsg.ok ? 'var(--ok, #1a7f37)' : 'var(--err)'}" role="status">${esc(MS.fkMsg.text)}</div>` : '';
  return `${row.detail ? `<div class="note">${esc(row.detail)}</div>` : ''}${files}${res}`;
}
const msClose = () => { MV.setup = false; MV.guide = false; renderMockups(); };

function msSummary(d) {
  if (!d) return '';
  const web = d.apps.filter(a => a.vite), g = typeof cmUiGraph === 'function' ? cmUiGraph() : null;
  const screens = g && Array.isArray(g.screens) ? g.screens.length : (g && g.nodes ? g.nodes.filter(n => n.kind === 'screen').length : 0);
  const bits = [];
  if (web.length) bits.push(`${plural(web.length, 'Vite app')} (${web.map(a => esc(msLabel(a))).join(', ')})`);
  if (d.storybook) bits.push('a Storybook config');
  if (d.libraries.length) bits.push(`${plural(d.libraries.length, 'workspace package')} (${d.libraries.slice(0, 5).map(l => esc(l.name)).join(', ')}${d.libraries.length > 5 ? ', …' : ''})`);
  if (screens) bits.push(`${plural(screens, 'screen')} in the code map`);
  return bits.length ? `Found: ${bits.join('; ')}.` : 'Found nothing a web app has (no package.json with Vite, no Storybook, no component packages).';
}

// What step 1 would write: each kit file against what the app has now.
async function msPagePlan(app) {
  const plan = [];
  for (const f of MockupSetup.KIT_FILES) {
    const rel = msRel(app, `${MockupSetup.PREVIEW_DIR}/${f}`), next = MS.kit.files[f];
    let before = ''; try { before = await host.readCode(msCodebase(), rel); } catch { before = null; }
    plan.push({ rel, name: f, before: before == null ? '' : before, next, state: before == null ? 'new' : before === next ? 'same' : 'changed' });
  }
  return plan;
}
async function msAddPage() {
  const app = msApp(); if (!app || !MS.kit) return;
  const plan = (await msPagePlan(app)).filter(p => p.state !== 'same');
  if (!plan.length) { MS.res.page = { ok: true, text: 'The preview page is already there and matches the kit.' }; return renderMockups(); }
  const out = await proposeCard('preview_setup', {
    title: `${plan.every(p => p.state === 'new') ? 'Add' : 'Update'} the preview page in ${msRel(app, MockupSetup.PREVIEW_DIR)}`,
    detail: `Copies ${plural(plan.length, 'file')} from the kit (${MS.kit.dir}) into the app. Nothing else in the app changes. The kit's SpecPreview.tsx and your ui-contract/registry.ts must be there too (steps 3 and 4 say if they are not).`,
    preview: plan.map(p => fileDiffHtml(p.rel, p.before, p.next)).join(''), ok: 'Write the files',
    apply: async () => {
      for (const p of plan) await host.mockupSetupWrite(p.rel, p.next);
      return `Wrote ${plan.map(p => p.rel).join(', ')}.`;
    } });
  if (out == null) return;
  MS.res.page = { ok: true, text: `Wrote ${plural(plan.length, 'file')} into ${msRel(app, MockupSetup.PREVIEW_DIR)}.` };
  await msDetect(); renderMockups();
}
async function msChooseKit() {
  const k = await host.mockupSetupChooseKit();
  if (!k) return;
  if (k.error) { MS.kitErr = k.error; MS.kit = null; } else { MS.kit = k; MS.kitErr = null; try { localStorage.setItem(MS_KIT_KEY(), k.dir); } catch { /* no storage */ } }
  renderMockups();
}
async function msSaveUrl() {
  const text = await readText('designc.json');
  let cfg = {}; try { cfg = text ? JSON.parse(text) : {}; } catch (e) { MS.res.url = { ok: false, text: `designc.json is not valid JSON (${e.message}). Fix it first.` }; return renderMockups(); }
  const r = MockupSetup.withPreviewUrl(cfg, MS.url);
  if (r.error) { MS.res.url = { ok: false, text: r.error }; return renderMockups(); }
  try { await host.write('designc.json', JSON.stringify(r.cfg, null, 2) + '\n'); A.tree = await host.tree(); await loadSettings(); }
  catch (e) { MS.res.url = { ok: false, text: `Could not save designc.json: ${e.message}` }; return renderMockups(); }
  MS.res.url = { ok: true, text: `Saved ui.preview.url in designc.json: ${r.cfg.ui.preview.url}` };
  MS.res.check = null; MS.checkGen++; // a saved address needs a fresh check, even if it goes back to one checked before
  renderMockups();
}
async function msAddCors() {
  const app = msApp(), vite = msVite(app); if (!app || !vite) return;
  let before; try { before = await host.readCode(msCodebase(), vite); } catch (e) { MS.res.vite = { ok: false, text: `Could not read ${vite}: ${e.message}` }; return renderMockups(); }
  const r = MockupSetup.viteCors(before);
  if (r.already) { MS.res.vite = { ok: true, text: `${vite} already allows it.` }; return renderMockups(); }
  if (r.error) { MS.res.vite = { ok: false, text: r.error }; return renderMockups(); }
  const out = await proposeCard('preview_setup', {
    title: `Let designc frame the dev server: add server.cors to ${vite}`,
    detail: 'designc draws the page from a sandbox, so its requests carry Origin: null, which Vite refuses by default. This adds the one line `cors: { origin: true }` under server. Restart the dev server after.',
    preview: fileDiffHtml(vite, before, r.text), ok: 'Write the file',
    apply: async () => { await host.mockupSetupWrite(vite, r.text); return `Added cors to ${vite}. Restart the dev server.`; } });
  if (out == null) return;
  MS.res.vite = { ok: true, text: `Added it to ${vite}. Restart the dev server, then Check it.` };
  await msDetect(); renderMockups();
}
function msAsk(kind) {
  const app = msApp(); const dir = app ? app.at : '';
  const box = $('#agInput'); if (!box) return;
  box.value = kind === 'tokens' ? MockupSetup.tokensPrompt(dir) : MockupSetup.registryPrompt(dir);
  toggleAgent(true); box.focus();
  toast('The request is in the agent box. Read it, then press send. The agent shows the file as a card for you to approve.', 'info');
}
// The last check, only while it tested the address that is saved now (saving another address makes it stale).
const msCheckShown = () => (MS.res.check && MS.res.check.url === (msSavedUrl() || '') ? MS.res.check : null);
async function msCheck() {
  const url = msSavedUrl() || '', cg = MS.checkGen;
  MS.busy = 'check'; MS.res.check = null; renderMockups();
  let r; try { r = await host.mockupSetupCheck(url); } catch (e) { r = { ok: false, reason: e.message }; }
  MS.busy = ''; if (cg === MS.checkGen) MS.res.check = { ...r, url }; renderMockups(); // the address it tested: shown only while that is still the saved one
}

const msStep = (n, title, body) => `<section class="block" data-ms-step="${n}"><h3>${n}. ${esc(title)}</h3>${body}</section>`;
const msRes = r => (r ? `<div class="note" data-ms-res style="color:${r.ok ? 'var(--ok, #1a7f37)' : 'var(--err)'}" role="status">${esc(r.text || r.reason || '')}</div>` : '');
const msBtn = (a, label, { primary = false, off = false, title = '' } = {}) => `<button class="btn${primary ? ' primary' : ''}" data-ms="${a}" ${off ? 'disabled' : ''} ${title ? `title="${esc(title)}"` : ''}>${esc(label)}</button>`;

// A row's button: 'kit:<action>' is the preview kit's own press, 'mg:<name>' an action the app already had (Mockups' checklist before this page),
// 'ms:<name>' one of this page's. data-app and data-state on the kit button say what it was drawn for (msKitAct drops a stale press).
function msRowBtn(b, { primary = false, busy = false, kitState = '' } = {}) {
  if (!b) return '';
  const [kind, name] = b.act.split(':'), cls = `btn${primary ? ' primary' : ''}`;
  if (kind === 'kit') return `<button class="${cls}" data-ms-kit-act="${name}" data-app="${esc(MS.app)}" data-state="${esc(kitState)}" ${b.update ? 'data-update="1"' : ''} ${busy ? 'disabled' : ''}>${esc(busy ? 'Working…' : b.label)}</button>`;
  return `<button class="${cls}" data-${kind === 'mg' ? 'mg' : 'ms'}="${esc(name)}">${esc(b.label)}</button>`;
}
const MS_ICON = { done: '✓', todo: '○', blocked: '–', error: '✖', checking: '…' };
const MS_ROW_NAME = { done: 'done', todo: 'to do', blocked: 'blocked', error: 'needs attention', checking: 'checking' };

// The facts the checklist is made from (see MockupSetup.checklist).
function msFacts(d, app, kit) {
  const g = typeof cmUiGraph === 'function' ? cmUiGraph() : A.facts && A.facts.ui;
  const ck = msCheckShown();
  return { ...(typeof uiPackFacts === 'function' ? uiPackFacts() : {}), error: MS.error || '', hasApp: !!app || !!(d && MS.force), manual: !app && !!(d && MS.force), asbuilt: !!A.asbuilt,
    hasUi: typeof cmHasUi === 'function' ? !!cmHasUi() : !!g, kit: app ? kit : null, pageComplete: !!app && !app.missing.length,
    url: msSavedUrl(), urlDraft: MS.url, viteConfig: app && app.viteConfig ? msVite(app) : '', corsOk: !!(app && app.corsOk),
    compMap: !!(app && app.registry), tokens: !!(app && app.tokens), check: ck, checking: MS.busy === 'check' };
}
// Under a row's line: the part of the old step that is not its one button (an input, the result of the last press, a way around).
function msRowBody(key, app, kit) {
  if (key === 'kit') {
    const plan = app ? { missing: app.missing } : { missing: MockupSetup.KIT_FILES };
    const pageDone = app && !plan.missing.length;
    const kitLine = MS.kit ? `Kit folder: <code>${esc(MS.kit.dir)}</code>` : 'No kit folder chosen yet.';
    return `${app ? msKitBody(kit) : ''}<div class="note">${pageDone ? 'The app has all three files.' : `Missing in the app: ${plan.missing.map(f => `<code>${f}</code>`).join(', ')}.`} Factory hash-checks <code>ui-contract/preview/**</code>, so add them before you freeze a handover.</div>
      <div class="note">No Factory command? Copy the page from a kit folder instead.</div>
      <div class="note" data-ms-kit>${kitLine}${MS.kitErr ? `<br><span style="color:var(--err)">${esc(MS.kitErr)}</span>` : ''}</div>
      <div class="acts">${msBtn('kit', 'Use another copy…')} ${msBtn('page', pageDone ? 'Update the preview page' : 'Add the preview page', { off: !MS.kit || !app, title: MS.kit ? 'Shows the files as a card for you to approve' : 'Choose the kit folder first' })}</div>${msRes(MS.res.page)}`;
  }
  if (key === 'address') return `<label class="chk" style="display:flex;gap:6px;align-items:center">Address <input data-ms-url value="${esc(MS.url || '')}" style="flex:1;min-width:320px" spellcheck="false" aria-label="Preview page address"></label>
    <div class="note">The port was ${app ? esc(app.portFrom) : 'the default'}: ${app ? app.port : MockupSetup.DEFAULT_PORT}.${msSavedUrl() ? ` Saved: <code>${esc(msSavedUrl())}</code>` : ''}</div>${msRes(MS.res.url)}`;
  if (key === 'cors') return msRes(MS.res.vite);
  if (key === 'compmap') return `<div class="note">The map is <code>${esc(msRel(app, 'ui-contract/registry.ts'))}</code>; the agent drafts it only when you ask.</div>`;
  if (key === 'tokens') return `<div class="note"><code>${esc(msRel(app, 'design-tokens/tokens.json'))}</code></div>`;
  if (key === 'check' && msCheckShown() && msCheckShown().ok) return `<div class="acts">${msBtn('done', 'Use real components')}</div>`;
  return '';
}
function msRowHtml(r, app, kit, d, next) {
  const text = r.state === 'blocked' ? r.why : r.key === 'check' && msCheckShown() && !MS.busy ? `<span data-ms-check="${msCheckShown().ok ? 'ok' : 'fail'}"><b>${msCheckShown().ok ? 'Green' : 'Red'}:</b> ${esc(msCheckShown().reason)}</span>` : esc(r.text);
  const col = r.state === 'error' ? 'var(--err)' : r.state === 'done' ? 'var(--ok, #1a7f37)' : 'inherit';
  const primary = r.key === next || r.key === 'start', kitState = kit ? kit.state : '';
  const fk = r.key === 'kit' && app ? ` data-ms-fkit="${kit.state}"` : '';
  const btns = [r.button, r.button2].filter(Boolean).map((b, i) => msRowBtn(b, { primary: primary && i === 0, busy: b.act.startsWith('kit:') && MS.busy === 'kit-add', kitState })).join(' ');
  // The address row's Save sits after the field, so Tab from the field reaches it.
  const slot = `<span data-ms-btns>${btns}</span>`, after = r.key === 'address' && r.state !== 'blocked';
  return `<section class="block" data-ms-row="${r.key}" data-state="${r.state}"${fk} ${r.state === 'blocked' ? 'style="opacity:.7"' : ''}>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span aria-hidden="true">${MS_ICON[r.state]}</span><b>${esc(r.label)}</b><span class="hint">${MS_ROW_NAME[r.state]}${r.key === next ? ', next' : ''}</span>
      <span style="flex:1;min-width:220px;color:${col}">${text}</span>${after ? '' : slot}</div>${r.state === 'blocked' ? '' : msRowBody(r.key, app, kit)}${after ? `<div>${slot}</div>` : ''}</section>`;
}

// The one "Real components" page: the checklist, in the order to work in. Reached from the sidebar, the Mockups toolbar and the empty Mockups view.
function renderMockupSetup() {
  const el = $('#special'); if (!el) return;
  const d = MS.detect, app = msApp(), names = typeof mvNames === 'function' ? mvNames() : [];
  const head = `<div class="mk-bar">${names.length ? msBtn('close', 'Back to mockups') : ''}<b>Real components</b>${msBtn('detect', 'Re-check all')}</div>`;
  const intro = `<p>A mockup is a draft screen: look at it, click around, ask the agent to rearrange it. It lives in <code>mockups/</code> in this registry and never touches the model or the gate. The plain mockup works with no setup; real components draw it with your own. Work down the list: each row has the one button that does it, nothing runs until you press it.</p>`;
  if (!d && !MS.error) { el.innerHTML = `<div class="mk">${head}<div class="hint" style="padding:16px">Looking at the codebase…</div></div>`; return; }
  const err = MS.error ? `<div class="note" style="color:var(--err)" role="alert">${esc(MS.error)}</div>` : '';
  const sum = d ? `<div class="block"><div class="note" data-ms-found>${msSummary(d)}</div>${d.apps.length > 1 ? `<label class="chk">${d.apps.some(a => a.repo) ? 'App / repo' : 'App'} <select data-ms-app aria-label="App">${d.apps.map(a => `<option value="${esc(a.id)}" ${a.id === MS.app ? 'selected' : ''}>${esc(msLabel(a))} ${a.vite ? '(Vite)' : ''}</option>`).join('')}</select></label>` : ''}</div>` : '';
  const kit = msKitModel();
  const { rows, next } = MockupSetup.checklist(msFacts(d, app, kit));
  const f = document.activeElement, keep = f && f.matches && f.matches('[data-ms-url]') ? [f.selectionStart, f.selectionEnd] : null;
  el.innerHTML = `<div class="mk">${head}<div style="padding:12px 16px;overflow:auto;display:grid;gap:12px;align-content:start;max-width:900px">${intro}${err}${sum}<div data-ms-list style="display:grid;gap:8px">${rows.map(r => msRowHtml(r, app, kit, d, next)).join('')}</div></div></div>`;
  const box = keep && el.querySelector('[data-ms-url]'); if (box) { box.focus(); try { box.setSelectionRange(keep[0], keep[1]); } catch { /* not a text field */ } }
}

document.addEventListener('click', e => {
  const k = e.target.closest('[data-ms-kit-act]');
  if (k) { msKitAct(k.dataset.msKitAct, k.dataset.update === '1', k.dataset.app, k.dataset.state); return; }
  const b = e.target.closest('[data-ms]'); if (!b) return;
  const a = b.dataset.ms;
  if (a === 'close') msClose();
  else if (a === 'detect') msDetect().then(renderMockups).catch(e => toast(`Could not detect the mockup setup: ${e && e.message || e}`, 'warning'));
  else if (a === 'force') { MS.force = true; renderMockups(); }
  else if (a === 'kit') msChooseKit();
  else if (a === 'page') msAddPage();
  else if (a === 'url') msSaveUrl();
  else if (a === 'cors') msAddCors();
  else if (a === 'ask-registry') msAsk('registry');
  else if (a === 'ask-tokens') msAsk('tokens');
  else if (a === 'check') msCheck();
  else if (a === 'done') { MV.real = true; if (mvNames().length) MV.setup = false; renderMockups(); }
});
// Typing in the address box updates only the address row's button (Save appears or goes), never the focused field.
function msSyncAddressBtn() {
  const box = document.querySelector('[data-ms-row="address"] [data-ms-btns]'); if (!box) return;
  const app = msApp(), kit = msKitModel(), { rows, next } = MockupSetup.checklist(msFacts(MS.detect, app, kit));
  const r = rows.find(x => x.key === 'address'); if (!r) return;
  box.innerHTML = [r.button, r.button2].filter(Boolean).map((b, i) => msRowBtn(b, { primary: r.key === next && i === 0 })).join(' ');
}
document.addEventListener('input', e => { if (e.target.matches && e.target.matches('[data-ms-url]')) { MS.url = e.target.value; msSyncAddressBtn(); } });
// A different app has its own kit state: the row must not show (or act on) the previous app's.
async function msPickApp(id) {
  MS.app = id; try { localStorage.setItem(MS_APP_KEY(), MS.app); } catch { /* no storage */ }
  const a = msApp(); if (!msSavedUrl() && a) MS.url = a.url; MS.res = {}; MS.fkMsg = null; MS.fk = null; MS.fkConfirm = false; renderMockups();
  if (MS.fkAsked) await msKitStatus();
  renderMockups();
}
document.addEventListener('change', e => { if (e.target.matches && e.target.matches('[data-ms-app]')) msPickApp(e.target.value); });
