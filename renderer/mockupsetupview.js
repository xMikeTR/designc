/* designc desktop: "Set up real components", the wizard in the Mockups view. Four steps, each one a button the person presses; anything
   written outside mockups/ (the preview page in the app, the vite config) goes through an approval card, and nothing runs a command.
   The rules (detection, the vite line, the config merge) are renderer/mockup-setup.js; reading and writing the codebase is main's
   mockup-setup-io.js. Loaded after mockupview.js (uses MV, A, host, $, esc, toast, readText, loadSettings, proposeCard, fileDiffHtml,
   toggleAgent, plural). Nothing here reaches the model, the gate or a handover. docs/mockups.md "Setting up real components". */
const MS = { detect: null, error: null, app: '', url: null, kit: null, kitErr: null, force: false, res: {}, busy: '' };
const MS_KIT_KEY = () => `designc.mockup-kit:${A.root ? JSON.stringify(A.root) : ''}`;
const msApp = () => (MS.detect && MS.detect.apps || []).find(a => a.dir === MS.app) || null;
const msRel = (app, rel) => (app && app.dir ? `${app.dir}/${rel}` : rel);
const msCodebase = () => (A.cfg && A.cfg.codebase) || null;
const msSavedUrl = () => { const p = A.cfg && A.cfg.ui && A.cfg.ui.preview; return p && typeof p.url === 'string' ? p.url : ''; };

async function mockupSetupOpen() {
  MV.setup = true; MS.res = {}; MS.error = null;
  openSpecial('special:mockups');
  renderMockups();
  await msDetect();
  if (!MS.kit) { // the folder chosen last time on this machine, when it is still a kit
    let last = null; try { last = localStorage.getItem(MS_KIT_KEY()); } catch { /* no storage */ }
    if (last) { const k = await host.mockupSetupReadKit(last); if (k && !k.error) MS.kit = k; }
  }
  renderMockups();
}
async function msDetect() {
  const d = await host.mockupSetupDetect();
  if (d && d.error) { MS.detect = null; MS.error = d.error; return; }
  MS.detect = d; MS.error = null;
  if (!msApp()) MS.app = d.apps.length ? d.apps[0].dir : '';
  const a = msApp();
  if (MS.url == null) MS.url = msSavedUrl() || (a ? a.url : '');
}
const msClose = () => { MV.setup = false; renderMockups(); };

function msSummary(d) {
  if (!d) return '';
  const web = d.apps.filter(a => a.vite), g = typeof cmUiGraph === 'function' ? cmUiGraph() : null;
  const screens = g && Array.isArray(g.screens) ? g.screens.length : (g && g.nodes ? g.nodes.filter(n => n.kind === 'screen').length : 0);
  const bits = [];
  if (web.length) bits.push(`${plural(web.length, 'Vite app')} (${web.map(a => esc(a.dir || '.')).join(', ')})`);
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
  const app = msApp(); if (!app || !app.viteConfig) return;
  let before; try { before = await host.readCode(msCodebase(), app.viteConfig); } catch (e) { MS.res.vite = { ok: false, text: `Could not read ${app.viteConfig}: ${e.message}` }; return renderMockups(); }
  const r = MockupSetup.viteCors(before);
  if (r.already) { MS.res.vite = { ok: true, text: `${app.viteConfig} already allows it.` }; return renderMockups(); }
  if (r.error) { MS.res.vite = { ok: false, text: r.error }; return renderMockups(); }
  const out = await proposeCard('preview_setup', {
    title: `Let designc frame the dev server: add server.cors to ${app.viteConfig}`,
    detail: 'designc draws the page from a sandbox, so its requests carry Origin: null, which Vite refuses by default. This adds the one line `cors: { origin: true }` under server. Restart the dev server after.',
    preview: fileDiffHtml(app.viteConfig, before, r.text), ok: 'Write the file',
    apply: async () => { await host.mockupSetupWrite(app.viteConfig, r.text); return `Added cors to ${app.viteConfig}. Restart the dev server.`; } });
  if (out == null) return;
  MS.res.vite = { ok: true, text: `Added it to ${app.viteConfig}. Restart the dev server, then Check it.` };
  await msDetect(); renderMockups();
}
function msAsk(kind) {
  const app = msApp(); const dir = app ? app.dir : '';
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
  const sum = `<div class="block"><div class="note" data-ms-found>${msSummary(d)}</div>${d.apps.length > 1 ? `<label class="chk">App <select data-ms-app aria-label="App">${d.apps.map(a => `<option value="${esc(a.dir)}" ${a.dir === MS.app ? 'selected' : ''}>${esc(a.dir || '. (the codebase)')} ${a.vite ? '(Vite)' : ''}</option>`).join('')}</select></label>` : ''} ${msBtn('detect', 'Detect again')}</div>`;
  if (d.nothing && !MS.force) {
    el.innerHTML = `<div class="mk">${head}<div style="padding:12px 16px;overflow:auto">${sum}<div class="note">The plain mockup works with no setup: it draws your pack's components as simple boxes. Real components need a web app with a dev server. If your app is somewhere else, set <code>codebase</code> in Set up.</div>${msBtn('force', 'Set up anyway')}</div></div>`;
    return;
  }
  const plan = app ? { missing: app.missing, present: app.present } : { missing: MockupSetup.KIT_FILES, present: [] };
  const kitLine = MS.kit ? `Kit folder: <code>${esc(MS.kit.dir)}</code>` : 'No kit folder chosen yet.';
  const pageDone = app && !plan.missing.length;
  const s1 = msStep(1, 'Add the preview page', `<div class="note">designc frames one small page of your app's dev server and draws the draft with your own components. The kit has it (${MockupSetup.KIT_FILES.map(f => `<code>${f}</code>`).join(', ')}); this copies it into <code>${esc(msRel(app, MockupSetup.PREVIEW_DIR))}/</code>.</div>
    <div class="note">${pageDone ? 'The app has all three files.' : `Missing in the app: ${plan.missing.map(f => `<code>${f}</code>`).join(', ')}.`} ${app && !app.kit ? `<span style="color:var(--warn)"><code>SpecPreview.tsx</code> is not in that folder: install the UI contract kit into the app first.</span>` : ''}</div>
    <div class="note" data-ms-kit>${kitLine}${MS.kitErr ? `<br><span style="color:var(--err)">${esc(MS.kitErr)}</span>` : ''}</div>
    <div class="acts">${msBtn('kit', MS.kit ? 'Choose another kit folder…' : 'Choose kit folder…')} ${msBtn('page', pageDone ? 'Update the preview page' : 'Add the preview page', { primary: !pageDone, off: !MS.kit || !app, title: MS.kit ? 'Shows the files as a card for you to approve' : 'Choose the kit folder first' })}</div>${msRes(MS.res.page)}`);
  const cors = app && app.corsOk;
  const s2 = msStep(2, 'Dev server', `<div class="note">Where the page is served. Start your dev server in the app (usually <code>npm run dev</code>). The port was ${app ? esc(app.portFrom) : 'the default'}: ${app ? app.port : MockupSetup.DEFAULT_PORT}.</div>
    <label class="chk" style="display:flex;gap:6px;align-items:center">Address <input data-ms-url value="${esc(MS.url || '')}" style="flex:1;min-width:320px" spellcheck="false" aria-label="Preview page address"></label>
    <div class="acts">${msBtn('url', 'Save address', { primary: !msSavedUrl() })}${msSavedUrl() ? ` <span class="hint">Saved: <code>${esc(msSavedUrl())}</code></span>` : ''}</div>${msRes(MS.res.url)}
    <div class="note">The dev server must allow designc's sandbox. For Vite that is one line in the config: <code>server: { cors: { origin: true } }</code>. ${app && app.viteConfig ? (cors ? 'Your config already has it.' : `<code>${esc(app.viteConfig)}</code> does not have it yet.`) : 'No vite config was found; add the line by hand where your dev server is configured.'}</div>
    <div class="acts">${msBtn('cors', app && app.viteConfig ? `Add it to ${app.viteConfig}` : 'Add it to the vite config', { off: !app || !app.viteConfig || cors })}</div>${msRes(MS.res.vite)}`);
  const s3 = msStep(3, 'Registry and tokens', `<div class="note">The registry maps your pack's component names to your real components (<code>${esc(msRel(app, 'ui-contract/registry.ts'))}</code>); tokens give the page your colours and spacing (<code>${esc(msRel(app, 'design-tokens/tokens.json'))}</code>). ${app && app.registry ? 'The registry is there.' : '<b>No registry yet.</b>'} ${app && app.tokens ? 'The tokens are there.' : 'No tokens file (optional).'} The agent drafts either one only when you ask; you approve the file as a card.</div>
    <div class="acts">${msBtn('ask-registry', 'Ask the agent to draft the registry')} ${msBtn('ask-tokens', 'Ask the agent to draft the tokens')}</div>`);
  const s4 = msStep(4, 'Check it', `<div class="note">Loads the saved address like the sandbox will: the page must answer, and its script must load with the sandbox's origin. Run it after the dev server is up.</div>
    <div class="acts">${msBtn('check', MS.busy === 'check' ? 'Checking…' : 'Check it', { primary: true, off: MS.busy === 'check' || !(msSavedUrl() || MS.url) })} ${MS.res.check && MS.res.check.ok ? msBtn('done', 'Use real components') : ''}</div>
    ${MS.res.check ? `<div class="note" data-ms-check="${MS.res.check.ok ? 'ok' : 'fail'}" style="color:${MS.res.check.ok ? 'var(--ok, #1a7f37)' : 'var(--err)'}" role="status"><b>${MS.res.check.ok ? 'Green' : 'Red'}:</b> ${esc(MS.res.check.reason)}</div>` : ''}`);
  el.innerHTML = `<div class="mk">${head}<div style="padding:12px 16px;overflow:auto;display:grid;gap:12px;align-content:start">${sum}${s1}${s2}${s3}${s4}</div></div>`;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-ms]'); if (!b) return;
  const a = b.dataset.ms;
  if (a === 'close') msClose();
  else if (a === 'detect') msDetect().then(renderMockups);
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
document.addEventListener('change', e => { if (e.target.matches && e.target.matches('[data-ms-app]')) { MS.app = e.target.value; const a = msApp(); if (!msSavedUrl() && a) MS.url = a.url; MS.res = {}; renderMockups(); } });
