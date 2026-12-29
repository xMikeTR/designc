/* designc desktop: "Set up real components", the wizard in the Mockups view. Four steps, each one a button the person presses; anything
   written outside mockups/ (the preview page in the app, the vite config) goes through an approval card, and nothing runs a command.
   The rules (detection, the vite line, the config merge) are renderer/mockup-setup.js; reading and writing the codebase is main's
   mockup-setup-io.js. Loaded after mockupview.js (uses MV, A, host, $, esc, toast, readText, loadSettings, proposeCard, fileDiffHtml,
   toggleAgent, plural). Nothing here reaches the model, the gate or a handover. docs/mockups.md "Setting up real components". */
const MS = { detect: null, error: null, app: '', url: null, kit: null, kitErr: null, force: false, res: {}, busy: '', fk: null, fkConfirm: false, fkMsg: null };
const MS_KIT_KEY = () => `designc.mockup-kit:${A.root ? JSON.stringify(A.root) : ''}`;
const MS_APP_KEY = () => `designc.mockup-app:${A.root ? JSON.stringify(A.root) : ''}`;
const msApp = () => (MS.detect && MS.detect.apps || []).find(a => a.id === MS.app) || null;
// Paths the host resolves like codebase:read does (split repos: the first segment is the repo alias). app.at is repo/dir, '' for the codebase root.
const msRel = (app, rel) => [app && app.at, rel].filter(Boolean).join('/');
const msVite = app => (app && app.viteConfig ? [app.repo, app.viteConfig].filter(Boolean).join('/') : '');
const msLabel = a => (a.repo ? `${a.repo}: ${a.dir || '.'}` : (a.dir || '. (the codebase)'));
const msCodebase = () => (A.cfg && A.cfg.codebase) || null;
const msSavedUrl = () => { const p = A.cfg && A.cfg.ui && A.cfg.ui.preview; return p && typeof p.url === 'string' ? p.url : ''; };

async function mockupSetupOpen() {
  MV.setup = true; MS.res = {}; MS.error = null;
  openSpecial('special:mockups');
  renderMockups();
  await msDetect();
  // The kit is read again each time the wizard opens (the folder may have changed): the folder chosen last, when it is still a kit.
  let last = MS.kit ? MS.kit.dir : null; MS.kit = null;
  if (!last) { try { last = localStorage.getItem(MS_KIT_KEY()); } catch { /* no storage */ } }
  if (last) { const k = await host.mockupSetupReadKit(last); if (k && !k.error) MS.kit = k; else if (k) MS.kitErr = k.error; }
  renderMockups();
}
async function msDetect() {
  const d = await host.mockupSetupDetect();
  if (d && d.error) { MS.detect = null; MS.error = d.error; return; }
  MS.detect = d; MS.error = null;
  if (!msApp()) { // the app picked last time on this registry, else the first (the web ones come first)
    let last = null; try { last = localStorage.getItem(MS_APP_KEY()); } catch { /* no storage */ }
    MS.app = d.apps.some(a => a.id === last) ? last : d.apps.length ? d.apps[0].id : '';
  }
  const a = msApp();
  if (MS.url == null) MS.url = msSavedUrl() || (a ? a.url : '');
  return msKitStatus();
}
// The Preview kit row: `factory-s2 kit status` for the chosen app, through main (which derives the command from the Dispatch setting).
// Reads only. fk is null while loading, else FactoryCheck.parseKitStatus's answer.
// explicit: a button the person pressed (main may then ask to trust the folder); the automatic read never prompts and answers {untrusted}.
async function msKitStatus(explicit) {
  const a = msApp(); MS.fkConfirm = false;
  if (!a || FactoryCheck.derive(A.cfg && A.cfg.dispatch, 'kit').error) { MS.fk = null; return; }
  MS.fk = null; renderMockups(); // the old app's buttons go before the new answer is awaited
  let r; try { r = await host.factoryKit({ action: 'status', app: a.at, explicit: !!explicit }); } catch (e) { r = { unavailable: String(e.message || e) }; }
  if (msApp() !== a) return; // another app was chosen while this read ran: its answer is not this app's
  MS.fk = r && typeof r === 'object' ? r : { unavailable: 'no answer' };
}
// A button on the kit row. add/confirm/setup/retry; nothing is written until add, and add only runs from a press.
// appId and state are what the pressed button was drawn for; a press that no longer matches the chosen app and the row is dropped.
async function msKitAct(act, update, appId, state) {
  const a = msApp();
  if (appId != null && (!a || a.id !== appId)) return;
  if (state && FactoryCheck.kitRow(FactoryCheck.derive(A.cfg && A.cfg.dispatch, 'kit'), MS.fk, MS.fkConfirm).state !== state) return;
  if (act === 'setup') return openSetup().then(() => setTimeout(() => { const s = document.getElementById('suSec-dispatch'); if (s) s.scrollIntoView({ block: 'start' }); }, 50));
  if (act === 'confirm') { MS.fkConfirm = true; return renderMockups(); }
  if (act === 'retry' || act === 'check') { MS.fkMsg = null; MS.fk = null; renderMockups(); await msKitStatus(true); return renderMockups(); }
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
function msKitRow() {
  const row = FactoryCheck.kitRow(FactoryCheck.derive(A.cfg && A.cfg.dispatch, 'kit'), MS.fk, MS.fkConfirm);
  // A path conflict says "press Try again": that is the button, whatever the status row would offer (Update kit on behind, none on current).
  const b = MS.fkMsg && MS.fkMsg.conflict && (row.state === 'behind' || row.state === 'current') ? { action: 'retry', label: 'Try again' } : row.button, busy = MS.busy === 'kit-add';
  const btn = b ? `<button class="btn${b.action === 'add' || b.action === 'confirm' ? ' primary' : ''}" data-ms-kit-act="${b.action}" data-app="${esc(MS.app)}" data-state="${row.state}" ${b.update ? 'data-update="1"' : ''} ${busy ? 'disabled' : ''}>${esc(busy ? 'Working…' : b.label)}</button>` : '';
  const files = row.files.length ? `<ul>${row.files.map(f => `<li><code>${esc(f)}</code></li>`).join('')}</ul>` : '';
  const col = row.state === 'current' ? 'var(--ok, #1a7f37)' : row.state === 'unavailable' ? 'var(--err)' : 'inherit';
  return `<div class="note" data-ms-fkit="${row.state}"><b>Preview kit</b>: <span style="color:${col}">${esc(row.text)}</span>${row.detail ? `<br>${esc(row.detail)}` : ''}${files}${btn ? `<div class="acts">${btn}</div>` : ''}${MS.fkMsg ? `<div data-ms-res style="color:${MS.fkMsg.ok ? 'var(--ok, #1a7f37)' : 'var(--err)'}" role="status">${esc(MS.fkMsg.text)}</div>` : ''}</div>`;
}
const msClose = () => { MV.setup = false; renderMockups(); };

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
async function msCheck() {
  const url = msSavedUrl() || MS.url;
  MS.busy = 'check'; MS.res.check = null; renderMockups();
  let r; try { r = await host.mockupSetupCheck(url); } catch (e) { r = { ok: false, reason: e.message }; }
  MS.busy = ''; MS.res.check = r; renderMockups();
}

const msStep = (n, title, body) => `<section class="block" data-ms-step="${n}"><h3>${n}. ${esc(title)}</h3>${body}</section>`;
const msRes = r => (r ? `<div class="note" data-ms-res style="color:${r.ok ? 'var(--ok, #1a7f37)' : 'var(--err)'}" role="status">${esc(r.text || r.reason || '')}</div>` : '');
const msBtn = (a, label, { primary = false, off = false, title = '' } = {}) => `<button class="btn${primary ? ' primary' : ''}" data-ms="${a}" ${off ? 'disabled' : ''} ${title ? `title="${esc(title)}"` : ''}>${esc(label)}</button>`;

function renderMockupSetup() {
  const el = $('#special'); if (!el) return;
  const d = MS.detect, app = msApp();
  const head = `<div class="mk-bar">${msBtn('close', 'Back to mockups')}<b>Set up real components</b></div>`;
  if (MS.error) { el.innerHTML = `<div class="mk">${head}<div class="note" style="padding:16px;color:var(--err)" role="alert">${esc(MS.error)}</div></div>`; return; }
  if (!d) { el.innerHTML = `<div class="mk">${head}<div class="hint" style="padding:16px">Looking at the codebase…</div></div>`; return; }
  const sum = `<div class="block"><div class="note" data-ms-found>${msSummary(d)}</div>${d.apps.length > 1 ? `<label class="chk">${d.apps.some(a => a.repo) ? 'App / repo' : 'App'} <select data-ms-app aria-label="App">${d.apps.map(a => `<option value="${esc(a.id)}" ${a.id === MS.app ? 'selected' : ''}>${esc(msLabel(a))} ${a.vite ? '(Vite)' : ''}</option>`).join('')}</select></label>` : ''} ${msBtn('detect', 'Detect again')}</div>`;
  if (d.nothing && !MS.force) {
    el.innerHTML = `<div class="mk">${head}<div style="padding:12px 16px;overflow:auto">${sum}<div class="note">The plain mockup works with no setup: it draws your pack's components as simple boxes. Real components need a web app with a dev server. If your app is somewhere else, set <code>codebase</code> in Set up.</div>${msBtn('force', 'Set up anyway')}</div></div>`;
    return;
  }
  const plan = app ? { missing: app.missing, present: app.present } : { missing: MockupSetup.KIT_FILES, present: [] };
  const kitLine = MS.kit ? `Kit folder: <code>${esc(MS.kit.dir)}</code>` : 'No kit folder chosen yet.';
  const pageDone = app && !plan.missing.length;
  const s1 = msStep(1, 'Add the preview page', `<div class="note">designc frames one small page of your app's dev server and draws the draft with your own components. The kit has it (${MockupSetup.KIT_FILES.map(f => `<code>${f}</code>`).join(', ')}); this copies it into <code>${esc(msRel(app, MockupSetup.PREVIEW_DIR))}/</code>.</div>
    <div class="note">Factory hash-checks <code>ui-contract/preview/**</code>, so adding these files under a frozen handover that is not built yet may trip <code>ui_baselines_modified</code>. Add them before you freeze, or expect to re-freeze.</div>
    <div class="note">${pageDone ? 'The app has all three files.' : `Missing in the app: ${plan.missing.map(f => `<code>${f}</code>`).join(', ')}.`} </div>
    ${app ? msKitRow() : ''}
    <div class="note" data-ms-kit>${kitLine}${MS.kitErr ? `<br><span style="color:var(--err)">${esc(MS.kitErr)}</span>` : ''}</div>
    <div class="acts">${msBtn('kit', 'Use another copy…')} ${msBtn('page', pageDone ? 'Update the preview page' : 'Add the preview page', { primary: !pageDone, off: !MS.kit || !app, title: MS.kit ? 'Shows the files as a card for you to approve' : 'Choose the kit folder first' })}</div>${msRes(MS.res.page)}`);
  const cors = app && app.corsOk;
  const s2 = msStep(2, 'Dev server', `<div class="note">Where the page is served. Start your dev server in the app (usually <code>npm run dev</code>). The port was ${app ? esc(app.portFrom) : 'the default'}: ${app ? app.port : MockupSetup.DEFAULT_PORT}.</div>
    <label class="chk" style="display:flex;gap:6px;align-items:center">Address <input data-ms-url value="${esc(MS.url || '')}" style="flex:1;min-width:320px" spellcheck="false" aria-label="Preview page address"></label>
    <div class="acts">${msBtn('url', 'Save address', { primary: !msSavedUrl() })}${msSavedUrl() ? ` <span class="hint">Saved: <code>${esc(msSavedUrl())}</code></span>` : ''}</div>${msRes(MS.res.url)}
    <div class="note">The dev server must allow designc's sandbox. For Vite that is one line in the config: <code>server: { cors: { origin: true } }</code>. ${app && app.viteConfig ? (cors ? 'Your config already has it.' : `<code>${esc(msVite(app))}</code> does not have it yet.`) : 'No vite config was found; add the line by hand where your dev server is configured.'}</div>
    <div class="acts">${msBtn('cors', app && app.viteConfig ? `Add it to ${msVite(app)}` : 'Add it to the vite config', { off: !app || !app.viteConfig || cors })}</div>${msRes(MS.res.vite)}`);
  const s3 = msStep(3, 'Registry and tokens', `<div class="note">The registry maps your pack's component names to your real components (<code>${esc(msRel(app, 'ui-contract/registry.ts'))}</code>); tokens give the page your colours and spacing (<code>${esc(msRel(app, 'design-tokens/tokens.json'))}</code>). ${app && app.registry ? 'The registry is there.' : '<b>No registry yet.</b>'} ${app && app.tokens ? 'The tokens are there.' : 'No tokens file (optional).'} The agent drafts either one only when you ask; you approve the file as a card.</div>
    <div class="acts">${msBtn('ask-registry', 'Ask the agent to draft the registry')} ${msBtn('ask-tokens', 'Ask the agent to draft the tokens')}</div>`);
  const s4 = msStep(4, 'Check it', `<div class="note">Loads the saved address like the sandbox will: the page must answer, and its script must load with the sandbox's origin. Run it after the dev server is up.</div>
    <div class="acts">${msBtn('check', MS.busy === 'check' ? 'Checking…' : 'Check it', { primary: true, off: MS.busy === 'check' || !(msSavedUrl() || MS.url) })} ${MS.res.check && MS.res.check.ok ? msBtn('done', 'Use real components') : ''}</div>
    ${MS.res.check ? `<div class="note" data-ms-check="${MS.res.check.ok ? 'ok' : 'fail'}" style="color:${MS.res.check.ok ? 'var(--ok, #1a7f37)' : 'var(--err)'}" role="status"><b>${MS.res.check.ok ? 'Green' : 'Red'}:</b> ${esc(MS.res.check.reason)}</div>` : ''}`);
  el.innerHTML = `<div class="mk">${head}<div style="padding:12px 16px;overflow:auto;display:grid;gap:12px;align-content:start">${sum}${s1}${s2}${s3}${s4}</div></div>`;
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
  else if (a === 'done') { MV.real = true; MV.setup = false; renderMockups(); }
});
document.addEventListener('input', e => { if (e.target.matches && e.target.matches('[data-ms-url]')) MS.url = e.target.value; });
// A different app has its own kit state: the row must not show (or act on) the previous app's.
async function msPickApp(id) {
  MS.app = id; try { localStorage.setItem(MS_APP_KEY(), MS.app); } catch { /* no storage */ }
  const a = msApp(); if (!msSavedUrl() && a) MS.url = a.url; MS.res = {}; MS.fkMsg = null; MS.fk = null; MS.fkConfirm = false; renderMockups();
  await msKitStatus(); renderMockups();
}
document.addEventListener('change', e => { if (e.target.matches && e.target.matches('[data-ms-app]')) msPickApp(e.target.value); });
