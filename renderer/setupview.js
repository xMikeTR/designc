/* designc desktop: "Set up this folder" (special:setup). Classic script after app.js, sharing its global scope.
   app.js calls openSetup() and renderSetup(); the rules live in setup.js. designc.json gets env var names only:
   this page asks main whether each name is set (true or false) and never sees a value. */
const SU = { current: {}, invalid: null, exists: false, modelExists: true, starter: true, draft: null, skip: { llm: false, langfuse: false }, env: {}, results: {}, errors: [], busy: '' };

const SU_PROVIDERS = [['openai', 'OpenAI-compatible gateway (LiteLLM and similar)'], ['anthropic', 'Anthropic API (a key on this machine)'], ['vertex', 'Claude on Vertex AI (Google ADC, for work)'], ['claude-code', 'Claude subscription (the claude CLI, after claude login)']];
// The llm fields depend on the provider; langfuse has one set.
const SU_LLM_FIELDS = {
  openai: [['baseUrl', 'Base URL', 'https://your-gateway/v1', 'An OpenAI-compatible endpoint, such as a LiteLLM gateway.'],
    ['model', 'Model', 'claude-sonnet', 'The model name your gateway expects.'],
    ['apiKeyEnv', 'API key variable', Setup.DEFAULTS.apiKeyEnv, 'The name of the environment variable that holds the key.']],
  anthropic: [['model', 'Model', 'claude-sonnet-5-5', 'An Anthropic model name.'],
    ['apiKeyEnv', 'API key variable', 'ANTHROPIC_API_KEY', 'The name of the environment variable that holds your Anthropic key.'],
    ['baseUrl', 'Base URL (optional)', 'https://api.anthropic.com', 'Leave blank for api.anthropic.com. Set it only for a proxy.']],
  'claude-code': [['model', 'Model (optional)', 'sonnet', 'Leave blank for your default. Sign in once with claude login. No API key is used.']],
  vertex: [['project', 'Google Cloud project', 'my-project-123', 'The project id that has Claude enabled in Vertex AI. Falls back to GOOGLE_CLOUD_PROJECT.'],
    ['region', 'Region', 'global', 'Leave blank for global, or enter a region like europe-west1 (some Claude models are regional).'],
    ['model', 'Model', 'claude-sonnet-5-5', 'The Vertex AI model id.']],
};
const SU_FIELDS = {
  get llm() { return SU_LLM_FIELDS[Llm.provider(SU.draft && SU.draft.llm) || 'openai']; },
  langfuse: [['baseUrl', 'Base URL', 'https://cloud.langfuse.com', 'The Langfuse host, without /api.'],
    ['publicKeyEnv', 'Public key variable', Setup.DEFAULTS.publicKeyEnv, 'The name of the variable that holds the public key.'],
    ['secretKeyEnv', 'Secret key variable', Setup.DEFAULTS.secretKeyEnv, 'The name of the variable that holds the secret key.']],
};

// One dispatch target as {label, command, resume, stop, pause, check}; null when the file names several targets, which this page leaves alone.
function setupDispatchDraft(d) {
  if (d && typeof d === 'object' && !Array.isArray(d) && !('command' in d) && !('label' in d) && Object.keys(d).filter(k => !(k === 'check' && typeof d[k] === 'string')).length) return null;
  const o = d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  return { label: o.label || '', command: o.command || '', resume: o.resume || '', stop: o.stop || '', pause: o.pause || '', check: typeof o.check === 'string' ? o.check : '' };
}

// The UI pack rows: each listed registry whose folder is a UI pack (main says), or one empty row (Setup.uiPackRows).
async function setupUiPackDraft(c) {
  const problems = {}, pin = Ui.latestPin(A.ledger || []);
  try { for (const r of await host.registries()) problems[r.key] = (await host.uiPackCheck(r.path)) || null; } catch { /* none listed */ }
  return Setup.uiPackRows(c.registries, Setup.uiPackKeys(c.registries, problems, pin && pin.registry), problems);
}
async function openSetup() {
  if (!A.root) return;
  const t = await readText('designc.json');
  SU.exists = t != null; SU.invalid = null; SU.current = {};
  if (t != null) { try { SU.current = JSON.parse(t) || {}; } catch (e) { SU.invalid = e.message; } }
  const c = SU.current, pick = (o, ks) => Object.fromEntries(ks.map(k => [k, (o && o[k]) || '']));
  SU.draft = { kind: Setup.kind(c).kind, model: c.model || 'model/workspace.dsl', llm: pick(c.llm, ['provider', 'baseUrl', 'model', 'apiKeyEnv', 'project', 'region']), langfuse: pick(c.langfuse, ['baseUrl', 'publicKeyEnv', 'secretKeyEnv']),
    references: Object.entries(c.references && typeof c.references === 'object' ? c.references : {}).map(([key, r]) => ({ key, path: (r && r.path) || '', kind: r && r.kind === 'data' ? 'data' : 'legacy', adapter: (r && r.data && r.data.adapter) || 'auto', roots: Setup.dataRoots(r && r.data && r.data.roots).join(', ') })),
    dispatch: setupDispatchDraft(c.dispatch),
    uiRequired: Ui.requiredSetting(c).on, uiLayout: UiLayout.setting(c).on, uiLayoutProblem: UiLayout.setting(c).problem, uiOk: c.ui === undefined || (!!c.ui && typeof c.ui === 'object' && !Array.isArray(c.ui)),
    ux: { minTextSize: c.ux && typeof c.ux === 'object' && c.ux.minTextSize != null ? String(c.ux.minTextSize) : '' }, uxOk: c.ux === undefined || (!!c.ux && typeof c.ux === 'object' && !Array.isArray(c.ux)),
    scanOnExtract: !(c.audit && typeof c.audit === 'object' && c.audit.onExtract === false), auditOk: c.audit === undefined || (!!c.audit && typeof c.audit === 'object' && !Array.isArray(c.audit)),
    uiPacks: null,
    data: { adapter: (c.data && c.data.adapter) || 'auto', roots: Setup.dataRoots(c.data && c.data.roots).join('\n'), manifest: (c.data && c.data.manifest) || '' } };
  SU.draft.uiPacks = c.registries === undefined || (c.registries && typeof c.registries === 'object' && !Array.isArray(c.registries)) ? await setupUiPackDraft(c) : null;
  SU.skip = { llm: false, langfuse: false }; SU.modelOther = false; SU.results = {}; SU.sendoff = null; SU.scanners = null; SU.errors = []; SU.busy = '';
  await setupCheckModel();
  await setupRefreshEnv();
  openSpecial('special:setup');
}

// Set up opened at the UI pack section (the Pin toast and the screen-spec step lead here).
// Set up opened at one section: llm, langfuse, dispatch, references, scanners, uipack, ux ...
const openSetupAt = sec => openSetup().then(() => setTimeout(() => { const s = document.getElementById(`suSec-${sec}`); if (s) s.scrollIntoView({ block: 'start' }); }, 50));
const setupUiPackOpen = () => openSetupAt('uipack');

async function setupCheckModel() {
  SU.modelExists = !!SU.draft.model && Setup.validate({ model: SU.draft.model }).length === 0 && await host.exists(SU.draft.model.trim());
  SU.layoutPlan = await setupLayoutPlan();
}
// The recommended folders still missing here, and the .gitignore line for pages/ (Setup.layoutPlan).
async function setupLayoutPlan() {
  const have = new Set(); for (const [d] of Setup.LAYOUT) if (await host.exists(d)) have.add(d);
  const gi = (await host.exists('.gitignore')) ? await host.read('.gitignore') : null;
  return Setup.layoutPlan({ exists: d => have.has(d), gitignore: gi });
}
async function setupRefreshEnv() {
  try { SU.env = await host.setupEnv(Setup.envNames(SU.draft)); } catch { SU.env = {}; }
  try { SU.keys = await host.secretsStatus(); } catch { SU.keys = null; }
  SU.adc = !SU.skip.llm && Llm.provider(SU.draft.llm) === 'vertex' ? await host.setupAdc().catch(e => ({ error: 'no_adc', hint: e.message })) : null;
}
const setupDraft = () => ({ kind: SU.draft.kind, model: ['study', 'domain', 'ui'].includes(SU.draft.kind) ? '' : SU.draft.model, llm: SU.skip.llm ? null : SU.draft.llm, langfuse: SU.skip.langfuse ? null : SU.draft.langfuse, references: SU.draft.references, dispatch: SU.draft.dispatch, data: SU.draft.kind === 'design' ? SU.draft.data : null, uiPacks: SU.draft.kind === 'design' ? SU.draft.uiPacks : null, uiRequired: SU.draft.kind === 'design' && SU.draft.uiOk ? SU.draft.uiRequired : null, uiLayout: SU.draft.kind === 'design' && SU.draft.uiOk ? SU.draft.uiLayout : null, scanOnExtract: SU.draft.kind === 'design' && SU.draft.auditOk ? SU.draft.scanOnExtract : null, ux: ['design', 'ui'].includes(SU.draft.kind) && SU.draft.uxOk ? SU.draft.ux : null });

async function setupKeyAction(t) {
  const save = t.matches('[data-su-keysave]'), n = save ? t.dataset.suKeysave : t.dataset.suKeyrm; SU.keyErr = SU.keyErr || {};
  const input = save ? document.getElementById(`suKey-${n}`) : null;
  let r; try { r = save ? await host.secretsSet(n, input ? input.value : '') : await host.secretsRemove(n); } catch { r = { error: 'failed', message: 'designc could not reach the keychain.' }; }
  if (input && r && r.ok) { input.value = ''; delete (SU.pendingKeys || {})[n]; }
  SU.keyErr[n] = r && r.error ? (r.message || (save ? 'Could not save the key.' : 'Could not remove the key.')) : '';
  await setupRefreshEnv(); renderSetup();
}
function setupAdcHtml() {
  const a = SU.adc; if (!a) return '';
  if (a.ok) return '<div class="su-env ok"><span class="dot pass"></span>Google credentials are available through <code>gcloud</code>.</div>';
  const cmd = a.error === 'no_gcloud' ? '' : '<pre>gcloud auth application-default login</pre>';
  return `<div class="su-env"><span class="dot fail"></span>${a.error === 'no_gcloud' ? '<code>gcloud</code> is not installed. Install the Google Cloud CLI, then run:<pre>gcloud auth application-default login</pre>' : `Google credentials are not set up. Run this in a terminal, then choose Check again:${cmd}`}<button class="l" data-su-adc>Check again</button></div>`;
}
function setupEnvHtml(kind) {
  if (SU.skip[kind]) return '';
  if (kind === 'llm' && Llm.provider(SU.draft.llm) === 'vertex') return setupAdcHtml();
  return Setup.envNames({ [kind]: SU.draft[kind] }).filter(n => Setup.ENV_NAME.test(n)).map(setupKeyHtml).join('');
}
// One variable: set in the environment (an override), stored in the system keychain (Remove), or not set (save it here, or export it).
// The key travels from the password box to main once; the page never gets it back.
function setupKeyHtml(n) {
  const st = SU.env[n] || { set: false, from: null }, keys = SU.keys, err = (SU.keyErr || {})[n];
  if (st.from === 'env') return `<div class="su-env ok"><span class="dot pass"></span><code>${esc(n)}</code> is set. Set in your environment</div>`;
  if (st.from === 'keychain') return `<div class="su-env ok"><span class="dot pass"></span><code>${esc(n)}</code> is set. Stored in the system keychain<button class="l" data-su-keyrm="${esc(n)}">Remove</button></div>`;
  const why = err || (keys && !keys.canStore ? keys.reason : '');
  const save = keys && keys.canStore ? `<label class="su-keybox">Save key on this computer <input type="password" id="suKey-${esc(n)}" autocomplete="off" spellcheck="false" aria-label="Key for ${esc(n)}" value="${esc((SU.pendingKeys || {})[n] || '')}"><button class="l" data-su-keysave="${esc(n)}">Save</button></label>` : '';
  return `<div class="su-env"><span class="dot fail"></span><code>${esc(n)}</code> is not set.${save}${why ? `<div class="su-keywhy">${esc(why)}</div>` : ''} To use your environment instead, add this line to <code>~/.profile</code>, then log out and in (or restart designc from a shell that has it):<pre>${esc(Setup.exportLine(n) || '')}</pre></div>`;
}
function setupResultHtml(kind) {
  const r = SU.results[kind];
  if (SU.busy === kind) return '<div class="su-res">Testing…</div>';
  if (!r) return '';
  if (r.ok) return `<div class="su-res ok">${esc(r.detail)}</div>`;
  const head = { missing: 'A key is not set.', incomplete: 'Not ready to test.', invalid: 'Check the fields above.' }[r.error] || r.error;
  return `<div class="su-res err">${esc(head)}${r.hint ? ` ${esc(r.hint)}` : ''}</div>`;
}
function setupProviderRow() {
  const cur = Llm.provider(SU.draft.llm) || 'openai';
  const err = SU.errors.find(e => e.field === 'llm.provider');
  return `<label class="su-row${err ? ' bad' : ''}"><span>Provider</span><select data-su="llm.provider" ${err ? 'aria-invalid="true"' : ''} ${SU.skip.llm ? 'disabled' : ''}>${SU_PROVIDERS.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
    <small>${esc(err ? err.msg : 'Where the model runs. The key never goes in designc.json.')}</small></label>`;
}
// The model field of a provider with a known list (llm.js MODELS): a select of those models, "Other" for any id (then a text box), and for
// claude-code "Default" (blank). The same list the agent panel's picker shows.
function setupModelRow(label, help, err) {
  const prov = Llm.provider(SU.draft.llm), v = String(SU.draft.llm.model || '').trim(), known = Llm.MODELS[prov].some(m => m.id === v);
  const other = SU.modelOther || (v && !known), sel = other ? '__other' : v;
  const opts = [...(prov === 'claude-code' ? [{ id: '', label: 'Default (your claude setting)' }] : []), ...Llm.MODELS[prov], { id: '__other', label: 'Other…' }];
  return `<label class="su-row${err ? ' bad' : ''}"><span>${esc(label)}</span>
    <select data-su-modelsel ${SU.skip.llm ? 'disabled' : ''}>${opts.map(o => `<option value="${esc(o.id)}" ${o.id === sel ? 'selected' : ''}>${esc(o.label)}${o.id && o.id !== '__other' ? ` (${esc(o.id)})` : ''}</option>`).join('')}</select>
    ${other ? `<input data-su="llm.model" ${err ? 'aria-invalid="true"' : ''} value="${esc(SU.draft.llm.model)}" placeholder="model id" spellcheck="false" ${SU.skip.llm ? 'disabled' : ''}>` : ''}
    <small>${esc(err || help)}</small></label>`;
}
function setupSection(kind, title, about) {
  const errs = new Map(SU.errors.map(e => [e.field, e.msg]));
  const rows = (kind === 'llm' ? setupProviderRow() : '') + SU_FIELDS[kind].map(([f, label, ph, help]) => kind === 'llm' && f === 'model' && Llm.MODELS[Llm.provider(SU.draft.llm) || 'openai'].length ? setupModelRow(label, help, errs.get('llm.model')) : `<label class="su-row${errs.has(`${kind}.${f}`) ? ' bad' : ''}"><span>${esc(label)}</span>
    <input data-su="${kind}.${f}" ${errs.has(`${kind}.${f}`) ? 'aria-invalid="true"' : ''} value="${esc(SU.draft[kind][f])}" placeholder="${esc(ph)}" spellcheck="false" ${SU.skip[kind] ? 'disabled' : ''}>
    <small>${esc(errs.get(`${kind}.${f}`) || help)}</small></label>`).join('');
  return `<div class="block su-sec${SU.skip[kind] ? ' skipped' : ''}" id="suSec-${kind}"><h3>${esc(title)}<span class="spacer"></span><label class="su-skip"><input type="checkbox" data-su-skip="${kind}" ${SU.skip[kind] ? 'checked' : ''}> Skip</label></h3>
    <div class="note">${about}</div><div class="su-body">${rows}<div id="suEnv-${kind}">${setupEnvHtml(kind)}</div>
    <div class="su-act"><button class="btn" data-su-test="${kind}" ${SU.skip[kind] || SU.busy ? 'disabled' : ''}>Test connection</button><div id="suRes-${kind}">${setupResultHtml(kind)}</div></div></div></div>`;
}

function setupModelHtml(modelErr) {
  return `    <div class="block su-sec"><h3>Model</h3><div class="note">The Structurizr DSL file that holds the design.</div><div class="su-body">
      <label class="su-row${modelErr ? ' bad' : ''}"><span>Model file</span><input data-su="model" ${modelErr ? 'aria-invalid="true"' : ''} value="${esc(SU.draft.model)}" placeholder="model/workspace.dsl" spellcheck="false"><small>${esc(modelErr ? modelErr.msg : SU.modelExists ? 'This file exists.' : 'This file does not exist yet.')}</small></label>
      ${SU.modelExists ? '' : `<label class="su-check"><input type="checkbox" data-su-starter ${SU.starter ? 'checked' : ''}> Create it with a small starter model</label>`}
      ${SU.layoutPlan && (SU.layoutPlan.create.length || SU.layoutPlan.gitignore) ? `<label class="su-check"><input type="checkbox" data-su-layout ${SU.layout !== false ? 'checked' : ''}> Create the recommended folders (${esc(SU.layoutPlan.create.map(f => f.path.split('/')[0]).join(', ') || 'none missing')})${SU.layoutPlan.gitignore ? ', and keep pages/ out of git' : ''}</label><small class="su-note">pages/ holds the exported requirement pages and their images, and is where designc imports from. It is git-ignored because page text may be confidential.</small>` : ''}
    </div></div>`;
}
// Read-only references (a legacy app to read, never write): a name and a folder per row. Saved under references in designc.json.
function setupReferencesHtml() {
  const errs = new Map(SU.errors.map(e => [e.field, e.msg]));
  const rows = SU.draft.references.map((r, i) => {
    const bad = f => (errs.has(`references.${i}.${f}`) ? ' bad' : ''), msg = f => esc(errs.get(`references.${i}.${f}`) || ''), data = r.kind === 'data';
    return `<div class="su-ref" data-su-ref="${i}"><div class="su-row${bad('key')}"><span>Reference ${i + 1}</span>
      <input data-su="references.${i}.key" value="${esc(r.key)}" placeholder="${data ? 'warehouse' : 'wpf'}" spellcheck="false" aria-label="Reference ${i + 1} name"><small>${msg('key')}</small></div>
      <div class="su-row"><span>Type</span><select data-su="references.${i}.kind" aria-label="Reference ${i + 1} type">${Setup.REF_KINDS.map(([v, l]) => `<option value="${v}" ${v === r.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="su-row${bad('path')}"><span>Folder</span><input data-su="references.${i}.path" value="${esc(r.path)}" placeholder="${data ? '../data-platform' : '../legacy-app'}" spellcheck="false" aria-label="Reference ${i + 1} folder"><small>${msg('path') || (data ? 'Choose the folder that holds dbt_project.yml, not its models folder.' : '')}</small></div>
      ${data ? `<div class="su-row"><span>Reader</span><select data-su="references.${i}.adapter" aria-label="Reference ${i + 1} reader">${Setup.REF_READERS.map(([v, l]) => `<option value="${v}" ${v === r.adapter ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="su-row${bad('roots')}"><span>Only these folders</span><input data-su="references.${i}.roots" value="${esc(r.roots)}" placeholder="all of it" spellcheck="false" aria-label="Reference ${i + 1} folders to read"><small>${msg('roots') || 'Optional. Separate folders with commas, for example analytics/dbt, loose-sql. Leave empty to read the whole folder.'}</small></div>` : ''}
      <div class="su-act"><button class="btn" data-su-refpick="${i}">Choose folder</button><button class="l" data-su-refdel="${i}">Remove</button></div></div>`;
  }).join('');
  return `<div class="block su-sec" id="suSec-references"><h3>Read-only references</h3><div class="note">Folders a build may read, never write. A handover records only the name and kind, not the path. designc does not check that the folder exists or which commit it is at.</div>
    <div class="note"><b>Legacy app</b>: an old app being replaced; its structure and screens are read so the new one can match it. <b>Data source</b>: a repo of dbt or SQL files owned by another team; only its tables are read and shown on the Data tab, marked read-only, and nothing in it can be changed from here.</div>
    <div class="su-body">${rows}<div class="su-act"><button class="btn" data-su-refadd="legacy">Add a legacy reference</button><button class="btn" data-su-refadd="data">Add a data source</button></div></div></div>`;
}
// UI pack: the folder of the pack this project pins from, saved as one key under registries in designc.json. Nothing in the pack
// folder is written. With several listed packs every one is a row; a listed pack's name is fixed (a pin records it).
function setupUiPackHtml() {
  const u = SU.draft.uiPacks;
  if (!u) return '<div class="block su-sec" id="suSec-uipack"><h3>UI pack</h3><div class="note">designc.json <code>registries</code> is not an object. Fix it in the file; this page leaves it as it is. <button class="l" data-su-open>Open designc.json</button></div></div>';
  const errs = new Map(SU.errors.map(e => [e.field, e.msg]));
  const rows = u.rows.map((r, i) => { const e = errs.get(`uipacks.${i}.key`) || errs.get(`uipacks.${i}.path`) || r.problem;
    return `<div class="su-row${e ? ' bad' : ''}"><span>${u.rows.length > 1 ? `UI pack ${i + 1}` : 'UI pack folder'}</span>
    <input data-su="uipacks.${i}.key" value="${esc(r.key)}" placeholder="ui-pack" spellcheck="false" aria-label="UI pack ${i + 1} name" ${r.orig ? 'readonly' : ''}>
    <input data-su="uipacks.${i}.path" value="${esc(r.path)}" placeholder="../my-ui-pack" spellcheck="false" aria-label="UI pack ${i + 1} folder" ${e ? 'aria-invalid="true"' : ''}>
    <button class="btn" data-su-uipick="${i}">Choose folder</button>
    <small>${esc(e || (r.orig ? 'Listed in registries. Change the folder, or clear it to stop listing this pack.' : 'The folder that holds ui/components or ui/templates. Leave blank for none.'))}</small></div>`; }).join('');
  return `<div class="block su-sec" id="suSec-uipack"><h3>UI pack</h3><div class="note">The shared UI library this project pins its screens to: a separate folder with a <code>kind: ui</code> registry. Saving lists it under <code>registries</code> in designc.json, then <b>Pin</b> appears in the Design sidebar. designc only reads it.</div>
    <div class="su-body">${rows}</div></div>`;
}
// Dispatch: the person's own build command, typed into the Terminal for a frozen handover; never run by designc.
// What Check command found: the program on PATH, and the --project folder when the line names one. Nothing is run.
function setupCommandHtml() {
  const r = SU.cmdCheck; if (!r) return '';
  if (r.error) return '<div class="su-res err">Enter a command first.</div>';
  const bad = [];
  if (!r.programFound) bad.push(`<code>${esc(r.program)}</code> was not found on PATH. If it is a program you built, publish it and add its folder to PATH (for factory-s2: <code>dotnet publish src/Factory.S2 -c Release -o &lt;folder&gt;</code>), or use <code>dotnet run --project &lt;folder&gt;/src/Factory.S2 -- run ...</code>. Reopen the Terminal after changing PATH.`);
  if (r.project && !r.projectFound) bad.push(`The folder <code>${esc(r.project)}</code> after --project does not exist from here (${esc(A.root ? A.root.name : 'this folder')}). Choose the factory folder again.`);
  return bad.length ? `<div class="su-res err">${bad.join('<br>')}</div>` : `<div class="su-res ok"><code>${esc(r.program)}</code> was found${r.project ? ` and so was <code>${esc(r.project)}</code>` : ''}. Nothing was run.</div>`;
}
// The factory-s2 line for a source checkout: dotnet run over src/Factory.S2 in the folder the person chooses.
const S2_ARGS = 'run --handover {handover} --repo {repo} --registry {registry} --base {base}';
function s2Command(dir) { const p = `${String(dir).replace(/\\/g, '/').replace(/\/$/, '')}/src/Factory.S2`; return `dotnet run --project ${/\s/.test(p) ? `"${p}"` : p} -- ${S2_ARGS}`; }
// Data scanner: where the data model (dbt models, sources, procedures) is read from for the code map. Saved under data in designc.json.
function setupDataHtml() {
  const d = SU.draft.data, errs = new Map(SU.errors.map(e => [e.field, e.msg]));
  const bad = f => (errs.has(`data.${f}`) ? ' bad' : ''), aria = f => (errs.has(`data.${f}`) ? 'aria-invalid="true"' : '');
  return `<div class="block su-sec" id="suSec-data"><h3>Data scanner</h3><div class="note">Reads the data model in the codebase (dbt models, sources, seeds, snapshots and procedures, from the project files) into the code map's facts. Nothing is run and no database is contacted. Automatic is right when there is a <code>dbt_project.yml</code>.</div><div class="su-body">
    <label class="su-row${bad('adapter')}"><span>Reader</span><select data-su="data.adapter" ${aria('adapter')}>${Setup.DATA_ADAPTERS.map(([v, l]) => `<option value="${v}" ${v === d.adapter ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select><small>${esc(errs.get('data.adapter') || 'Where the data model comes from.')}</small></label>
    <label class="su-row${bad('roots')}"><span>Folders</span><textarea data-su="data.roots" rows="2" ${aria('roots')} placeholder="warehouse" spellcheck="false">${esc(d.roots)}</textarea><small>${esc(errs.get('data.roots') || 'Optional, one per line, inside the codebase. Leave blank to look everywhere (a monorepo with dbt in a subfolder needs nothing here).')}</small></label>
    ${d.adapter === 'dbt-manifest' ? `<label class="su-row${bad('manifest')}"><span>Manifest</span><input data-su="data.manifest" ${aria('manifest')} value="${esc(d.manifest)}" placeholder="Choose the manifest.json" spellcheck="false" readonly><small>${esc(errs.get('data.manifest') || 'The manifest.json that dbt parse wrote. It is read only when you choose it here.')}</small></label><div class="su-act"><button class="btn" data-su-manifest>Choose manifest…</button></div>` : ''}
    </div></div>`;
}
// Sending a change off opens a registry PR through az (Azure DevOps) or gh (GitHub), signed in as you. Checked here and by Send off itself.
async function setupSendOffCheck() { SU.sendoff = await host.registryPrCheck().catch(e => ({ problems: [String(e.message || e)] })); }
function setupSendOffHtml() {
  const r = SU.sendoff;
  const body = !r ? '<div class="su-res">Not checked yet (az can take a few seconds). Choose Check.</div>' : r.error ? `<div class="su-env"><span class="dot fail"></span>${esc(r.error)}</div>`
    : r.problems && r.problems.length ? r.problems.map(p => `<div class="su-env"><span class="dot fail"></span>${esc(p)}</div>`).join('')
    : `<div class="su-env ok"><span class="dot pass"></span><code>${esc(r.tool)}</code> is installed and signed in${r.host === 'ado' ? ', with the azure-devops extension' : ''}. Send off opens the PR for ${esc(r.remote)}.</div>`;
  return `<div class="block su-sec" id="suSec-sendoff"><h3>Sending a change off</h3><div class="note">Send off pushes the change branch and opens a PR into the base. Nothing merges until the Factory has built it. For Azure DevOps this needs the Azure CLI (<code>az login</code>, then <code>az extension add --name azure-devops</code>); designc acts as you and stores no token.</div>
    <div class="su-body">${body}<div class="su-act"><button class="btn" data-su-sendoff>${r ? 'Check again' : 'Check'}</button></div></div></div>`;
}
// Code scanners: the switch for designc.json audit.onExtract, and which of the three scanners are installed. Checked only on the button
// (it starts each program once to ask its version). Names, wording and install commands come from CodeIssues; designc never installs one.
async function setupScannersCheck() { SU.scanners = await host.setupScanners().catch(e => ({ error: String(e.message || e) })); }
function setupScannerRow(r) {
  const cmd = CodeIssues.installFor(r.tool, A.platform || 'linux');
  const status = r.state === 'installed' ? `<span class="tag">installed${r.version ? ` ${esc(r.version)}` : ''}</span>` : r.state === 'missing' ? '<span class="tag warning">not installed</span>' : `<span class="tag fail">could not run</span> ${esc(r.reason || '')}`;
  return `<div class="su-env" data-su-scanner="${esc(r.tool)}" data-state="${esc(r.state)}"><b>${esc(CodeIssues.NAME[r.tool])}</b> ${status}<br><small>Catches ${esc(CodeIssues.WOULD[r.tool])}.</small>`
    + (r.state === 'installed' ? '' : `<br><code>${esc(cmd)}</code> <button class="lnk" data-ci-copy="${esc(cmd)}" aria-label="Copy the install command for ${esc(CodeIssues.NAME[r.tool])}">Copy</button>`) + '</div>';
}
function setupScannersHtml() {
  const head = '<div class="block su-sec" id="suSec-scanners"><h3>Code scanners</h3>';
  if (!SU.draft.auditOk) return `${head}<div class="note">designc.json <code>audit</code> is not an object. Fix it in the file; this page leaves it as it is. <button class="l" data-su-open>Open designc.json</button></div></div>`;
  const r = SU.scanners;
  const body = !r ? '<div class="su-res">Not checked yet. Choose Check to see which scanners are installed.</div>' : r.error ? `<div class="su-env"><span class="dot fail"></span>${esc(r.error)}</div>` : r.map(setupScannerRow).join('');
  return `${head}<div class="note">Issues are advice and never block the gate. designc never installs a scanner: copy the command and run it yourself. osv-scanner looks up package names and versions online (api.osv.dev); gitleaks and semgrep send nothing (semgrep uses a local rule pack).</div>
    <div class="su-body"><label class="su-check"><input type="checkbox" data-su-scanon ${SU.draft.scanOnExtract ? 'checked' : ''}> Scan the code for security issues after Extract Code Map</label>
    ${body}<div class="su-act"><button class="btn" data-su-scancheck>${r ? 'Check again' : 'Check'}</button></div></div></div>`;
}
// UI screen specs: designc.json ui.required. One switch; saving writes or removes the key (Setup.merge) and keeps the rest of `ui`.
function setupUiHtml() {
  if (!SU.draft.uiOk) return '<div class="block su-sec" id="suSec-ui"><h3>UI screen specs</h3><div class="note">designc.json <code>ui</code> is not an object. Fix it in the file; this page leaves it as it is. <button class="l" data-su-open>Open designc.json</button></div></div>';
  return `<div class="block su-sec" id="suSec-ui"><h3>UI screen specs</h3><div class="note">What a handover needs from screen specs, and where popups go in the code.</div>
    <div class="su-body"><label class="su-check"><input type="checkbox" data-su-uireq ${SU.draft.uiRequired ? 'checked' : ''}> Require a screen spec for every UI element</label>
    <small>A work item that changes a UI element cannot be frozen until a screen spec with approved previews covers it. Off by default.</small></div>
    <div class="su-body"><label class="su-check"><input type="checkbox" data-su-uilay ${SU.draft.uiLayout ? 'checked' : ''}> designc chooses the file for each popup</label>
    <small>${esc(SU.draft.uiLayoutProblem || 'Off means this repo keeps its own structure: the handover names no popup files.')}</small></div></div>`;
}
// Smallest text allowed: designc.json ux.minTextSize, the minimum the gate judges text size tokens against.
function setupUxHtml() {
  if (!SU.draft.uxOk) return '<div class="block su-sec" id="suSec-ux"><h3>Smallest text</h3><div class="note">designc.json <code>ux</code> is not an object. Fix it in the file; this page leaves it as it is. <button class="l" data-su-open>Open designc.json</button></div></div>';
  const err = SU.errors.find(e => e.field === 'ux.minTextSize');
  return `<div class="block su-sec" id="suSec-ux"><h3>Smallest text</h3><div class="note">The gate blocks a text size in design-tokens/tokens.json below this.</div>
    <div class="su-body"><label class="su-row${err ? ' bad' : ''}"><span>Smallest text allowed (px)</span><input type="number" min="1" max="100" step="any" data-su="ux.minTextSize" ${err ? 'aria-invalid="true"' : ''} value="${esc(SU.draft.ux.minTextSize)}" placeholder="12" inputmode="decimal"><small>${esc(err ? err.msg : 'Blank means the default of 12 px.')}</small></label></div></div>`;
}
function setupDispatchHtml() {
  const d = SU.draft.dispatch;
  if (!d) return '<div class="block su-sec" id="suSec-dispatch"><h3>Dispatch</h3><div class="note">designc.json names several dispatch targets. Edit them in the file; this page leaves them as they are. <button class="l" data-su-open>Open designc.json</button></div></div>';
  const errs = new Map(SU.errors.map(e => [e.field, e.msg]));
  const row = (f, label, ph, help) => `<label class="su-row${errs.has(`dispatch.${f}`) ? ' bad' : ''}"><span>${esc(label)}</span>
    <input data-su="dispatch.${f}" ${errs.has(`dispatch.${f}`) ? 'aria-invalid="true"' : ''} value="${esc(d[f])}" placeholder="${esc(ph)}" spellcheck="false"><small>${esc(errs.get(`dispatch.${f}`) || help)}</small></label>`;
  return `<div class="block su-sec" id="suSec-dispatch"><h3>Dispatch</h3><div class="note">How a frozen handover is built. Build shows this command on a confirm card; Confirm types it into the Terminal and presses Enter. Nothing runs until you confirm. Leave it blank until you have a build command. It can use {handover}, {repo}, {registry}, {base}, {run} and {legacy}. {repo} is the codebase set on the Code map.</div>
    <div class="su-body">${row('command', 'Command', '<your build program> --handover {handover} --repo {repo}', 'One line. Leave blank for no Dispatch button.')}
    ${row('label', 'Button label', 'Build it', 'Shown on the button. Blank reads Dispatch.')}
    ${row('resume', 'Resume command', '<your build program> --handover {handover} --run-id {run}', 'Optional: restarts a parked run.')}
    ${row('pause', 'Pause command', '<your build program> stop {run} --pause --repo {repo}', 'Optional: the Pause button on a running run. Runs in the background, not in the Terminal. It can use {run}, {repo} (the repo the run builds in) and the other placeholders. Blank: no Pause button.')}
    ${row('stop', 'Cancel command', '<your build program> stop {run} --repo {repo}', 'Optional: the Cancel button on a running run. Runs in the background, not in the Terminal. Blank: no Cancel button.')}
    ${row('check', 'Factory check command', 'factory-s2 check', 'Optional. Runs on each work item\'s draft handover to show what Factory would refuse. Blank: made from the Command above by turning run into check. Ends with check; designc adds the folder and flags.')}
    <div class="su-act"><button class="btn" data-su-s2>Use factory-s2…</button><button class="btn" data-su-cmdcheck >Check command</button><div id="suRes-dispatch">${setupCommandHtml()}</div></div></div></div>`;
}
function renderSetup() {
  const el = $('#special');
  if (!SU.draft) { el.innerHTML = '<div class="dash"><h1>Set up this folder</h1></div>'; openSetup(); return; }
  const modelErr = SU.errors.find(e => e.field === 'model');
  el.innerHTML = `<div class="dash su"><h1>Set up this folder</h1>
    <p class="lede">These settings go in <code>designc.json</code> in ${esc(A.root ? A.root.name : 'this folder')}. Keys stay in your environment: the file holds only the names of the variables, so it is safe to commit. Skip anything you don't need yet; you can come back from Help, Open settings.</p>
    ${readinessSetupLink()}
    ${SU.invalid ? `<div class="su-res err">designc.json is not valid JSON (${esc(SU.invalid)}). Fix it in the editor before saving here, so nothing in it is lost. <button class="l" data-su-open>Open designc.json</button></div>` : ''}
    <div class="block su-sec"><h3>What this folder is</h3><div class="note">A design registry holds a model and its gate. A study notebook holds topics you are learning about before you decide; it has no model, and a project registry drafts decisions from its settled topics.</div><div class="su-body">
      <label class="su-check"><input type="radio" name="suKind" data-su-kind="design" ${SU.draft.kind === 'design' ? 'checked' : ''}> Design registry</label>
      <label class="su-check"><input type="radio" name="suKind" data-su-kind="study" ${SU.draft.kind === 'study' ? 'checked' : ''}> Study notebook</label>
      <label class="su-check"><input type="radio" name="suKind" data-su-kind="domain" ${SU.draft.kind === 'domain' ? 'checked' : ''}> Domain pack registry</label>
      <label class="su-check"><input type="radio" name="suKind" data-su-kind="ui" ${SU.draft.kind === 'ui' ? 'checked' : ''}> UI pack registry</label>
    </div></div>
    ${['study', 'domain', 'ui'].includes(SU.draft.kind) ? '' : setupModelHtml(modelErr)}
    ${SU.draft.kind === 'design' ? setupReferencesHtml() : ''}
    ${SU.draft.kind === 'design' ? setupDispatchHtml() : ''}
    ${SU.draft.kind === 'design' ? setupUiPackHtml() : ''}
    ${SU.draft.kind === 'design' ? setupDataHtml() : ''}
    ${SU.draft.kind === 'design' ? setupScannersHtml() : ''}
    ${SU.draft.kind === 'design' ? setupUiHtml() : ''}
    ${SU.draft.kind === 'design' ? setupSendOffHtml() : ''}
    ${['design', 'ui'].includes(SU.draft.kind) ? setupUxHtml() : ''}
    ${setupSection('llm', 'Model provider (LLM)', 'Used by grill-me, drafting and the built-in agent. The model must support tool calling.')}
    ${setupSection('langfuse', 'Langfuse', 'Where Build reads agent runs from. designc only reads; it needs a project\'s public and secret key.')}
    <div class="su-save"><button class="btn primary" data-su-save ${SU.invalid || SU.busy ? 'disabled' : ''}>${SU.exists ? 'Save designc.json' : 'Create designc.json'}</button>
    ${SU.errors.length ? `<span class="su-res err" role="alert">${esc(Setup.summary(SU.errors, setupFieldLabel))}</span>` : ''}${SU.exists ? '<button class="l" data-su-open>Open designc.json in the editor</button>' : ''}</div></div>`;
}

// The label a person sees for a field id such as llm.apiKeyEnv.
function setupFieldLabel(field) {
  const [kind, f, g] = field.split('.');
  if (kind === 'model') return 'Model file';
  if (kind === 'data') return `Data scanner ${f === 'adapter' ? 'reader' : f === 'roots' ? 'folders' : 'manifest'}`;
  if (kind === 'ux') return 'Smallest text allowed';
  if (kind === 'dispatch') return `Dispatch ${f === 'command' ? 'command' : f === 'resume' ? 'resume command' : f === 'pause' ? 'pause command' : f === 'stop' ? 'cancel command' : f === 'check' ? 'Factory check command' : 'label'}`;
  if (kind === 'uipacks') return `UI pack ${+f + 1} ${g === 'key' ? 'name' : 'folder'}`;
  if (kind === 'references') return `Reference ${+f + 1} ${g === 'key' ? 'name' : 'folder'}`;
  if (f === 'provider') return 'Model provider';
  const row = (SU_FIELDS[kind] || []).find(r => r[0] === f);
  return `${kind === 'llm' ? 'Model provider' : 'Langfuse'}: ${row ? row[1] : f}`;
}

async function setupSave() {
  const d = setupDraft();
  SU.errors = Setup.validate(d);
  // Each chosen folder must be a UI pack (main reads it): a clear error beside the field, nothing saved.
  if (d.uiPacks) for (const [i, r] of d.uiPacks.rows.entries()) {
    if (!r.path.trim() || (r.orig && r.path === r.origPath) || SU.errors.some(e => e.field === `uipacks.${i}.key`)) continue; // a listed folder left as it is (not on this machine, say) never stops the other settings
    const why = await host.uiPackCheck(r.path); if (why) SU.errors.push({ field: `uipacks.${i}.path`, msg: why });
  }
  if (SU.errors.length || SU.invalid) {
    renderSetup();
    const bad = document.querySelector('#special .su-row.bad input, #special .su-row.bad select');
    if (bad) { bad.scrollIntoView({ block: 'center' }); bad.focus(); }
    return;
  }
  SU.busy = 'save'; renderSetup();
  try {
    const merged = Setup.merge(SU.current, d);
    const createModel = !['study', 'domain', 'ui'].includes(d.kind) && !SU.modelExists && SU.starter;
    if (createModel) await host.write(merged.model, Setup.STARTER_MODEL);
    const lay = !['study', 'domain', 'ui'].includes(d.kind) && SU.layout !== false && SU.layoutPlan ? SU.layoutPlan : null;
    if (lay) { for (const f of lay.create) await host.write(f.path, f.text); if (lay.gitignore) await host.write('.gitignore', lay.gitignore); }
    if (lay && lay.create.some(f => f.path.startsWith('pages/'))) A.importDir = (await host.importUse('pages')) || A.importDir;
    await host.write('designc.json', JSON.stringify(merged, null, 2) + '\n');
    SU.current = merged; SU.exists = true; SU.busy = '';
    if (SU.draft.uiPacks) SU.draft.uiPacks = await setupUiPackDraft(merged);
    A.tree = await host.tree();
    await reloadAll();
    await setupCheckModel();
    toast(createModel ? `Saved designc.json and created ${merged.model}` : 'Saved designc.json', 'info');
    if (merged.kind === 'study') return showActivity('study');
    renderAll();
  } catch (e) { SU.busy = ''; toast(`Couldn't save designc.json: ${e.message}. Check the folder is writable and try again.`, 'error'); renderSetup(); }
}

async function setupTest(kind) {
  SU.busy = kind; SU.results[kind] = null; renderSetup();
  try { SU.results[kind] = await host.setupTest(kind, setupDraft()); } catch (e) { SU.results[kind] = { error: e.message }; }
  SU.busy = ''; await setupRefreshEnv(); renderSetup();
}

// A typed but unsaved key survives re-renders (kept here in the page, cleared on a successful save).
document.addEventListener('input', e => {
  const k = e.target.id && /^suKey-/.test(e.target.id) ? e.target : null; if (k) (SU.pendingKeys = SU.pendingKeys || {})[k.id.slice(6)] = k.value;
});
document.addEventListener('input', e => {
  const t = e.target.closest('[data-su]'); if (!t || !SU.draft) return;
  const [kind, f, g] = t.dataset.su.split('.');
  if (kind === 'references') SU.draft.references[+f][g] = t.value;
  else if (kind === 'uipacks') { SU.draft.uiPacks.rows[+f][g] = t.value; if (g === 'path') SU.draft.uiPacks.rows[+f].problem = ''; }
  else if (kind === 'data') SU.draft.data[f] = t.value;
  else if (kind === 'dispatch') { SU.draft.dispatch[f] = t.value; if (f === 'command') SU.cmdCheck = null; }
  else if (f) SU.draft[kind][f] = t.value; else SU.draft.model = t.value;
});
// Re-check variables and the model file when a field is left, updating only the status lines so focus stays put.
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.matches('[data-su-starter]')) { SU.starter = t.checked; return; }
  if (t.matches('[data-su-layout]')) { SU.layout = t.checked; return; }
  if (t.matches('[data-su-scanon]')) { SU.draft.scanOnExtract = t.checked; return; }
  if (t.matches('[data-su-uireq]')) { SU.draft.uiRequired = t.checked; return; }
  if (t.matches('[data-su-uilay]')) { SU.draft.uiLayout = t.checked; return; }
  if (t.matches('[data-su-kind]')) { SU.draft.kind = t.dataset.suKind; return renderSetup(); }
  if (t.matches('[data-su-modelsel]')) { if (t.value === '__other') SU.modelOther = true; else { SU.modelOther = false; SU.draft.llm.model = t.value; } SU.results.llm = null; return renderSetup(); }
  if (t.matches('[data-su-skip]')) { SU.skip[t.dataset.suSkip] = t.checked; return renderSetup(); }
  if (!t.matches('[data-su]') || !SU.draft) return;
  const kind = t.dataset.su.split('.')[0];
  if (kind === 'data') return t.dataset.su === 'data.adapter' ? renderSetup() : undefined;
  if (kind === 'references') return t.dataset.su.endsWith('.kind') ? renderSetup() : undefined;
  if (kind === 'dispatch' || kind === 'ux' || kind === 'uipacks') return;
  if (kind === 'model') { await setupCheckModel(); return renderSetup(); }
  if (t.dataset.su === 'llm.provider') { SU.results.llm = null; await setupRefreshEnv(); return renderSetup(); }
  await setupRefreshEnv();
  const box = $(`#suEnv-${kind}`); if (box) box.innerHTML = setupEnvHtml(kind);
});
document.addEventListener('click', e => {
  if (A.active !== 'special:setup') return;
  const t = e.target.closest('[data-su-test], [data-su-save], [data-su-open], [data-su-adc], [data-su-sendoff], [data-su-scancheck], [data-su-refadd], [data-su-refdel], [data-su-refpick], [data-su-uipick], [data-su-s2], [data-su-cmdcheck], [data-su-manifest], [data-su-keysave], [data-su-keyrm]'); if (!t) return;
  if (t.matches('[data-su-refadd]')) { const data = t.dataset.suRefadd === 'data'; SU.draft.references.push({ key: SU.draft.references.length ? '' : data ? 'warehouse' : 'wpf', path: '', kind: data ? 'data' : 'legacy', adapter: 'auto', roots: '' }); return renderSetup(); }
  if (t.matches('[data-su-refdel]')) { SU.draft.references.splice(+t.dataset.suRefdel, 1); return renderSetup(); }
  if (t.matches('[data-su-manifest]')) return host.chooseManifest().then(p => { if (p) { SU.draft.data.manifest = p; SU.errors = []; renderSetup(); } });
  if (t.matches('[data-su-uipick]')) return host.chooseUiPack().then(async p => {
    if (!p) return;
    const i = +t.dataset.suUipick; SU.draft.uiPacks.rows[i].path = p; SU.draft.uiPacks.rows[i].problem = '';
    const why = await host.uiPackCheck(p); SU.errors = why ? [{ field: `uipacks.${i}.path`, msg: why }] : []; renderSetup();
  });
  if (t.matches('[data-su-refpick]')) return host.chooseCodebase().then(p => { if (p) { SU.draft.references[+t.dataset.suRefpick].path = p; renderSetup(); } });
  if (t.matches('[data-su-s2]')) return host.chooseCodebase().then(async p => {
    if (!p) return;
    SU.draft.dispatch.command = s2Command(p); SU.draft.dispatch.label = SU.draft.dispatch.label || 'Build with S2';
    { const l = RunControl.setupLines(SU.draft.dispatch.command); if (l) { SU.draft.dispatch.stop = l.stop; SU.draft.dispatch.pause = l.pause; } }   // Pause and Cancel for the same program
    SU.cmdCheck = await host.setupCommand(SU.draft.dispatch.command).catch(() => null); renderSetup();
  });
  if (t.matches('[data-su-cmdcheck]')) return host.setupCommand(SU.draft.dispatch.command).then(r => { SU.cmdCheck = r; renderSetup(); });
  if (t.matches('[data-su-scancheck]')) return setupScannersCheck().then(renderSetup);
  if (t.matches('[data-su-sendoff]')) return setupSendOffCheck().then(renderSetup);
  if (t.matches('[data-su-adc]')) return setupRefreshEnv().then(renderSetup);
  if (t.matches('[data-su-keysave], [data-su-keyrm]')) return setupKeyAction(t);
  if (t.dataset.suTest) return setupTest(t.dataset.suTest);
  if (t.matches('[data-su-save]')) return setupSave();
  if (t.matches('[data-su-open]')) return openFile('designc.json');
});

// The UI list and the change review read the planned popup files and UG014 through the same plan the handover uses.
UiScreenNotes.useLayout(specs => UiLayout.planFor(A.model, specs, UiLayout.setting(A.cfg).on));
