/* designc desktop renderer. File system and processes live in main.js behind window.host. */
'use strict';

// ---------------------------------------------------------------- reference data
const PROPS = DslAssist.props(typeof DesigncCanvas !== 'undefined' ? DesigncCanvas.vocabulary : null);
if (typeof DesigncCanvas !== 'undefined' && DesigncCanvas.vocabulary) {
  // Register the canvas's extra properties and agentic rules up front, so linting and completion
  // see them even if the Canvas view is never opened. canvas.js does the same check before mounting.
  if (!Core.__dcvRegistered) {
    Core.registerProperties(DesigncCanvas.vocabulary.coreSpecs());
    Core.registerRules(DesigncCanvas.agenticRules.makeRules(Core));
    Core.__dcvRegistered = true;
  }
}
const ORIGIN_LABEL = { spec_gap: 'Spec gap', design_error: 'Design error', translation_error: 'Translation error', gate_gap: 'Gate gap', catalogue_gap: 'Catalogue gap' };
const STAGES = [['S1-lint', 'S1 lint'], ['S1-p', 'S1 behaviour (P)'], ['S1-grill', 'S1 grill-me / gate'], ['ui-spec', 'UI spec checks'], ['ui-preview', 'UI preview review'], ['ui-code', 'UI code check'], ['ui-visual', 'UI visual check'], ['acceptance', 'Acceptance'], ['holdout', 'Holdout'], ['scenario', 'Scenario tests'], ['parity', 'Parity'], ['review', 'Review'], ['qa', 'QA'], ['pipeline', 'Pipeline']];
if (typeof Ledger !== 'undefined') {
  const stageKeys = STAGES.map(([k]) => k).sort().join(',');
  const caughtBy = Ledger.CAUGHT_BY.slice().sort().join(',');
  if (stageKeys !== caughtBy) throw new Error(`STAGES keys must equal Ledger.CAUGHT_BY: [${stageKeys}] vs [${caughtBy}]`);
}
const REG_DIRS = ['decisions', 'requirements', 'proposals', 'handovers', 'scenarios', 'evals', 'acceptance', 'gaps'];
// Files whose change reloads the registry: the gate's inputs plus work items (which never reach the gate).
const isRegPath = p => REG_DIRS.some(d => p.startsWith(d + '/')) || p.startsWith('work/') || p.startsWith('inbox/') || p.startsWith('verdicts/') || p.startsWith('procedures/') || p.startsWith('study/') || p.startsWith('domain/') || p.startsWith('ui/');

// ---------------------------------------------------------------- state
// The C4 sheet opens as the person last left it: closed once, it stays closed on the next start (open on a first start).
function sheetWasOpen() { try { return localStorage.getItem('designc.sheetOpen') !== '0'; } catch { return true; } }
function setSheetOpen(open) { A.sheetOpen = open; try { localStorage.setItem('designc.sheetOpen', open ? '1' : '0'); } catch { /* no storage: lasts until the next start */ } }
const A = {
  root: null, user: 'you', recent: [], tree: [], expanded: new Set(['model', 'decisions', 'requirements']),
  cfg: { model: 'model/workspace.dsl', chainHops: 4, retryAmplification: 4, llm: {} },
  buffers: new Map(),        // path -> {model, dirty, disk}
  tabs: [], active: null,    // tab ids: file paths or 'special:build' / 'special:improve'
  activity: 'explorer', sidebarOpen: true, panel: 'problems', panelOpen: true, sheetOpen: sheetWasOpen(),
  modelText: '', model: null, diags: [], gate: null,
  decisions: [], requirements: [], proposals: [], handovers: [], scenarios: [], evals: [], acceptance: [], gaps: [], invariants: [], invariantsError: null, invariantProblems: [], tokens: null, yamlErrors: [], studies: [], kind: 'design',
  work: null, workErrors: [], workWarnings: [],   // work/*.yaml (renderer/workview.js); its problems never reach the gate
  ledgerRaw: [], ledger: [], ledgerErrors: [], ledgerFiles: [],
  output: '', running: false, collapsed: new Set(['gaps']), fold: new Map(), suiteOpen: new Set(), index: null,
  grill: { busy: false, questions: [], error: null }, drafting: false,
  selected: null, zoom: 'fit', cursor: null,
  asbuilt: null, facts: null, drift: null, extracting: false, cmSel: null, cmZoom: 'fit', showGhost: true,
  cmLevel: 'container', cmScope: null, asbuiltFull: null, cdrift: null,
  health: null, tel: { runs: [], tasks: { spans: [], empty: 0 }, meta: null, error: null, loading: false }, badges: 'findings',
  canvasApi: null, canvasLayout: null,
  regs: { loaded: false, loading: false, rows: [], problems: [] },
};
let editor = null, monacoRef = null, LSPB = null, LSP = null; // LSPB: lsp-client's Monaco binding; LSP: {conn, rootUri, off} while the language server runs

// ---------------------------------------------------------------- helpers
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, w) => `${n} ${n === 1 ? w : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : w + 's'}`;
const trunc = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(16).slice(0, 7); };
// The status-bar revision: the model text, plus the included files when the model has `!include` (unchanged for a single file).
// A model of several files (`!include`): the root text, the model folder's other .dsl files, and the helpers that read them.
const treePaths = ns => (ns || []).flatMap(n => (n.dir ? treePaths(n.children) : [n.path]));
const modelSpans = () => !!(A.model && A.model.sources && A.model.sources.length > 1);
const modelSrc = () => ({ text: A.modelText, path: A.cfg.model, resolve: p => (p === A.cfg.model ? A.modelText : (A.modelFiles || {})[p] ?? null) });
const spansRefusal = () => `${A.cfg.model} includes other files; this action rewrites a single file. Edit the DSL text instead.`;
const spansNote = () => `(this model also includes: ${A.model.sources.slice(1).map(s => s.path).join(', ')}; read them as files)`;
// A handover's frozen model: the root plus every .dsl in its files: list, resolved under handovers/<id>/.
async function readFrozenModel(h) {
  if (!h || !h.model) return null;
  const base = `handovers/${h.id}/`, files = {};
  for (const f of h.files || []) if (f.path && /\.dsl$/.test(f.path) && f.path !== h.model) files[f.path] = (await host.read(base + f.path)) || '';
  const t = await host.read(base + h.model);
  return t ? Core.parse(t, { path: h.model, resolve: p => files[p] ?? null }) : null;
}
const modelRev = () => 'r-' + hash((A.modelText || '') + (A.model && A.model.sources ? A.model.sources.slice(1).map(f => '\0\0' + f.path + '\0' + f.text).join('') : ''));
const fmtN = n => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n)));
const when = ts => (ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const extOf = p => (p.match(/\.([^.\/]+)$/) || [, ''])[1].toLowerCase();
const nextId = (prefix, list) => {
  const nums = list.map(x => parseInt(String(x.id || '').split('-')[1], 10)).filter(n => !isNaN(n));
  return `${prefix}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0')}`;
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
function toast(msg, kind = 'info', actions = []) {
  const el = document.createElement('div'); el.className = 'toast';
  el.innerHTML = `<div class="tm"><span class="ic ${kind}">${kind === 'error' ? '⊗' : kind === 'warning' ? '⚠' : 'ⓘ'}</span><span>${esc(msg)}</span></div>${actions.length ? `<div class="ta">${actions.map((a, i) => `<button class="btn ${i === 0 ? 'primary' : ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}`;
  el.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) { actions[+b.dataset.i].run(); el.remove(); } });
  $('#toasts').appendChild(el); setTimeout(() => el.remove(), actions.length ? 12000 : 5000);
}
// In-app replacement for window.prompt, which Electron does not support: resolves to the text, or null on Cancel.
function askText(message, value = '') {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    el.innerHTML = `<form class="askcard"><label>${esc(message)}</label><input value="${esc(value)}" spellcheck="false"><div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button class="btn primary">OK</button></div></form>`;
    const input = el.querySelector('input'), done = v => { el.remove(); resolve(v); };
    el.querySelector('form').addEventListener('submit', e => { e.preventDefault(); done(input.value); });
    el.querySelector('[data-ask=no]').addEventListener('click', e => { e.stopPropagation(); done(null); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
  });
}
// One button per option plus Cancel; resolves to the chosen value, or null on Cancel or Escape.
function askChoice(message, options) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    el.innerHTML = `<div class="askcard"><label>${esc(message)}</label><div class="choices">${options.map((o, i) => `<button type="button" class="btn${o.primary ? ' primary' : ''}" data-choice="${i}">${esc(o.label)}</button>`).join('')}</div><div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button></div></div>`;
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('click', e => { const b = e.target.closest('[data-choice],[data-ask]'); if (!b) return; e.stopPropagation(); done(b.dataset.choice != null ? options[+b.dataset.choice].value : null); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); el.querySelector('button').focus();
  });
}
// A form card: fields [{key, label, type: 'text'|'textarea'|'select', value, options: [{value, label}], list: [suggestions], head: 'a heading above it', hint}].
// validate(values) -> [problems]: any problem keeps the form open and says so, nothing is resolved. Resolves to {key: value} on OK, null on Cancel or Escape.
function askForm(title, fields, { validate = () => [], ok = 'OK', wide = true, extra = null } = {}) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox'; el.dataset.form = '';
    const ctl = (f, i) => {
      const common = `data-fkey="${esc(f.key)}" aria-label="${esc(f.label)}"`;
      if (f.type === 'select') return `<select ${common}>${(f.options || []).map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(f.value || '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
      if (f.type === 'textarea') return `<textarea ${common} rows="2" spellcheck="false">${esc(f.value || '')}</textarea>`;
      return `<input ${common} value="${esc(f.value || '')}" spellcheck="false" ${f.list ? `list="fl-${i}"` : ''}>${f.list ? `<datalist id="fl-${i}">${f.list.map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>` : ''}`;
    };
    const rows = fields.map((f, i) => `${f.head ? `<div class="hint" style="margin-top:6px"><b>${esc(f.head)}</b></div>` : ''}<label style="display:grid;gap:3px">${esc(f.label)}${f.hint ? ` <span class="hint">${esc(f.hint)}</span>` : ''}${ctl(f, i)}</label>`).join('');
    el.innerHTML = `<div class="askcard${wide ? ' wide' : ''}" style="width:${wide ? '620px' : '440px'}"><label><b>${esc(title)}</b></label><div class="areabody" style="max-height:58vh;gap:8px">${rows}</div><div class="hint" data-problems role="alert" style="color:var(--warn)"></div><div class="ta">${extra ? `<button type="button" class="btn" data-ask="extra">${esc(extra)}</button>` : ''}<button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn primary" data-ask="ok">${esc(ok)}</button></div></div>`;
    const values = () => Object.fromEntries([...el.querySelectorAll('[data-fkey]')].map(c => [c.dataset.fkey, c.value]));
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation();
      if (b.dataset.ask === 'no') return done(null);
      if (b.dataset.ask === 'extra') return done({ __extra: true, ...values() });
      const problems = validate(values());
      if (problems.length) { el.querySelector('[data-problems]').innerHTML = problems.map(p => `<div>${esc(p)}</div>`).join(''); return; }
      done(values());
    });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); const first = el.querySelector('[data-fkey]'); if (first) first.focus();
  });
}
// A checklist card: options [{value, label, checked}], resolves to the ticked values (in option order), or null on Cancel or Escape.
// summary(ticked) -> text shown under the list and refreshed on every tick (what confirming would do).
function askChecklist(message, options, { summary = null, ok = 'OK', filter = false } = {}) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    // An option may carry `group` (a heading above the first of a run) and `hint` (a short reason after the label). `filter` adds a box
    // that hides what does not contain the typed text; hidden options keep their tick.
    let last = null;
    const rows = options.map((o, i) => { const head = o.group != null && o.group !== last ? `<div class="hint" data-grouphead style="margin-top:6px"><b>${esc(o.group)}</b></div>` : ''; last = o.group != null ? o.group : last;
      return `${head}<label class="check" style="display:block" data-text="${esc(`${o.label} ${o.hint || ''} ${o.group || ''}`.toLowerCase())}"><input type="checkbox" data-check="${i}" ${o.checked ? 'checked' : ''}> ${esc(o.label)}${o.hint ? ` <span class="hint">${esc(o.hint)}</span>` : ''}</label>`; }).join('');
    el.innerHTML = `<div class="askcard" style="width:520px"><label>${esc(message)}</label>${filter ? '<input type="text" data-checkfilter placeholder="Filter by name or container" aria-label="Filter the list">' : ''}<div class="checklist" style="max-height:46vh;overflow:auto">${rows}</div><div class="hint" data-summary></div><div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn primary" data-ask="ok">${esc(ok)}</button></div></div>`;
    const ticked = () => options.filter((o, i) => el.querySelector(`[data-check="${i}"]`).checked).map(o => o.value);
    const refresh = () => { if (summary) el.querySelector('[data-summary]').textContent = summary(ticked()); };
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('input', e => {
      if (!e.target.matches || !e.target.matches('[data-checkfilter]')) return;
      const q = e.target.value.trim().toLowerCase(); let head = null, any = false;
      const closeHead = () => { if (head) head.style.display = any ? '' : 'none'; };
      for (const n of el.querySelector('.checklist').children) {
        if (n.hasAttribute('data-grouphead')) { closeHead(); head = n; any = false; continue; }
        const show = !q || (n.dataset.text || '').includes(q); n.style.display = show ? 'block' : 'none'; any = any || show;
      }
      closeHead();
    });
    el.addEventListener('change', refresh);
    el.addEventListener('click', e => { const mv = e.target.closest('[data-cmove]'); if (mv) { e.stopPropagation(); done(null); startMoveToModel([mv.dataset.cmove]); return; } const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation(); done(b.dataset.ask === 'ok' ? ticked() : null); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); refresh(); const first = el.querySelector('[data-checkfilter]') || el.querySelector('input'); first ? first.focus() : el.querySelector('button').focus();
  });
}

// Add screen, step 1: tick the detected screens to add. Resolves {picked: [candidate]}, {other: true} (type one by hand) or null.
function askScreens(cands) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    el.innerHTML = `<div class="askcard wide"><label>Which screens should designc.json list? These were found in your code and are not listed yet.</label>
      <div class="areabody">${cands.map((c, i) => `<label class="arearow"><input type="checkbox" data-tick="${i}"> <span class="areaname">${esc(c.name)}</span> <code>${esc(c.patterns.join(', '))}</code> <span class="note">(${esc(c.repo)})</span></label>`).join('')}</div>
      <div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn" data-ask="other">Another screen…</button><button type="button" class="btn primary" data-ask="yes" disabled>Add selected</button></div></div>`;
    const done = v => { el.remove(); resolve(v); }, yes = el.querySelector('[data-ask=yes]');
    const ticked = () => [...el.querySelectorAll('[data-tick]')].filter(x => x.checked).map(x => cands[+x.dataset.tick]);
    el.addEventListener('change', () => { yes.disabled = !ticked().length; });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation();
      done(b.dataset.ask === 'yes' ? { picked: ticked() } : b.dataset.ask === 'other' ? { other: true } : null);
    });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); el.querySelector('input').focus();
  });
}
// Add screen, by hand: name, folder and (when more than one) repo, each explained. Resolves {name, folder, repo} or null.
// `check(repo, name, folder)` returns why it cannot be added; the card shows it and stays open.
function askScreenForm(repos, repo0, check) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    const sel = repos.length > 1 ? `<label for="scrRepo">Repo</label><div class="note">The repo (from designc.json) whose code holds this screen.</div><select id="scrRepo">${repos.map(r => `<option${r === repo0 ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>` : '';
    el.innerHTML = `<form class="askcard"><label for="scrName">Screen name</label><div class="note">What you call this screen, for example Bordereaux.</div><input id="scrName" spellcheck="false">
      ${sel}<label for="scrFolder">Folder</label><div class="note">Where its files live, relative to the repo. A trailing /** means everything under the folder, for example src/pages/Bordereaux/**.</div><input id="scrFolder" spellcheck="false" placeholder="src/pages/Name/**">
      <div class="note" id="scrErr" role="alert" style="color:var(--error,#f48771)"></div>
      <div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button class="btn primary">Continue</button></div></form>`;
    const name = el.querySelector('#scrName'), folder = el.querySelector('#scrFolder'), repoEl = el.querySelector('#scrRepo');
    let edited = false;
    folder.addEventListener('input', () => { edited = true; });
    name.addEventListener('input', () => { if (!edited) folder.value = name.value.trim() ? `src/pages/${name.value.trim()}/**` : ''; });
    const done = v => { el.remove(); resolve(v); };
    el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const v = { name: name.value.trim(), folder: folder.value.trim(), repo: repoEl ? repoEl.value : repos[0] };
      const bad = check(v.repo, v.name, v.folder);
      if (bad) { el.querySelector('#scrErr').textContent = bad; return; }
      done(v);
    });
    el.querySelector('[data-ask=no]').addEventListener('click', e => { e.stopPropagation(); done(null); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); name.focus();
  });
}

// ---------------------------------------------------------------- registry loading
function textOf(path) { const b = A.buffers.get(path); return b ? b.model.getValue() : null; }
// Optional files (settings, model, as-built) are probed with exists first: a rejected fs:read is logged by Electron in the main process.
async function readText(path) { const t = textOf(path); if (t != null) return t; try { return (await host.exists(path)) ? await host.read(path) : null; } catch { return null; } }

async function loadSettings() {
  A.cfg = { model: 'model/workspace.dsl', chainHops: 4, retryAmplification: 4, llm: {} };
  const t = await readText('designc.json');
  if (t) { try { Object.assign(A.cfg, JSON.parse(t)); } catch (e) { toast('designc.json is not valid JSON: ' + e.message, 'error'); } }
  // A codebase that is a parent of the registry, home or a root is not offered to agents; say why (once per message).
  try { const cp = await host.codebaseProblem(); if (cp && cp !== A.codebaseProblem) toast(cp, 'error'); A.codebaseProblem = cp; } catch { /* no folder yet */ }
  const k = Setup.kind(A.cfg);
  if (k.problem && k.problem !== A.kindProblem) toast(k.problem, 'warning');
  const ur = Ui.requiredSetting(A.cfg);
  const urp = [ur.problem, UiLayout.setting(A.cfg).problem].filter(Boolean).join(' ') || null; if (urp && urp !== A.uiRequiredProblem) toast(urp, 'warning'); A.uiRequiredProblem = urp;
  A.kind = k.kind; A.kindProblem = k.problem;
  $('#shell').classList.toggle('kind-study', A.kind === 'study');
  $('#shell').classList.toggle('kind-domain', A.kind === 'domain');
  $('#shell').classList.toggle('kind-ui', A.kind === 'ui');
}
// study/*.yaml: topics of a study registry (designc.json kind study). Read only there; a problem shows in Problems.
async function loadStudies() {
  A.studies = [];
  if (A.kind !== 'study') return;
  for (const f of await host.list('study', ['.yaml', '.yml'])) {
    const text = textOf(f.path) ?? f.text, r = Study.parse(text, jsyaml.load);
    if (r.error) { A.yamlErrors.push({ path: f.path, line: 1, msg: r.error }); continue; }
    const t = { ...r.topic, id: r.topic.id || f.path.split('/').pop().replace(/\.ya?ml$/, ''), _path: f.path };
    for (const m of Study.validate(t)) A.yamlErrors.push({ path: f.path, line: 1, msg: m });
    A.studies.push(t);
  }
  A.studies.sort((a, b) => a.id.localeCompare(b.id));
}
async function loadYamlDir(dir, keepText = false) {
  const files = await host.list(dir, ['.yaml', '.yml']); const out = [];
  for (const f of files) {
    const text = textOf(f.path) ?? f.text;
    try {
      const o = jsyaml.load(text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) throw new Error('expected a mapping at the top level');
      for (const k of ['binds', 'resolves', 'checks', 'elements']) if (o[k] != null && !Array.isArray(o[k])) o[k] = [o[k]];
      out.push({ ...o, id: o.id || f.path.split('/').pop().replace(/\.ya?ml$/, ''), _path: f.path, ...(keepText ? { _text: text } : {}) });
    } catch (e) { A.yamlErrors.push({ path: f.path, line: (e.mark && e.mark.line + 1) || 1, msg: e.reason || e.message }); }
  }
  return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}
async function loadRegistry() {
  A.yamlErrors = [];
  [A.decisions, A.requirements, A.proposals, A.handovers, A.scenarios, A.evals, A.acceptance, A.gaps] = await Promise.all(REG_DIRS.map(d => loadYamlDir(d, d === 'evals' || d === 'acceptance')));
  // IC3: invariants.yaml, one list at the registry root. A file that does not parse is a registry error like any other; the list is judged against the model in compileState.
  {
    const inv = Invariants.parse(await readText(Invariants.FILE), jsyaml.load);
    A.invariants = inv.list; A.invariantsError = inv.error;
    if (inv.error) A.yamlErrors.push({ path: Invariants.FILE, line: inv.error.line, msg: inv.error.msg });
  }
  A.apiContractFiles = (await host.list('contracts/openapi', ['.yaml', '.yml'])).map(f => ({ path: f.path, text: textOf(f.path) ?? f.text }));
  A.apiContractPaths = A.apiContractFiles.map(f => f.path);
  A.tokens = await host.exists(TOKENS) ? await host.read(TOKENS) : null;
  A.contractsText = await readText(Contracts.PATHS.result);
  // A kind: ui registry's own ui/components and ui/templates, judged by the gate against its own tokens file.
  A.uiLibrary = null;
  if (A.kind === 'ui') {
    const files = async d => (await host.list(d, ['.json'])).map(f => ({ path: f.path, text: textOf(f.path) ?? f.text }));
    const components = await files('ui/components'), templates = await files('ui/templates');
    if (components.length || templates.length) A.uiLibrary = { components, templates };
  }
  // Folder handovers (handovers/<id>/handover.yaml) sit beside the older flat files.
  const hv = ((Array.isArray(A.tree) ? A.tree : []).find(n => n.dir && n.name === 'handovers')) || { children: [] };
  for (const c of hv.children.filter(n => n.dir)) A.handovers.push(...await loadYamlDir(`handovers/${c.name}`));
  A.handovers.sort((a, b) => (+new Date(a.created) || 0) - (+new Date(b.created) || 0) || String(a.id).localeCompare(String(b.id)));
  A.decisions.forEach(d => { d.status = d.status || 'minted'; d.effect = d.effect || 'fix'; });
  await loadTaxonomy(); await loadFactoryTasks(); await loadLabels(); await loadWork(); await loadStudies(); await loadDomains(); await loadUi(); await loadLandings(); await loadPageConcerns();
}
// domain/<key>.yaml: the pinned copies of domain packs. The source of each pin is read from the sibling registry the
// pin names (read-only); null when it cannot be read, which the gate states as an unknown, never as a block.
async function loadDomains() {
  A.packs = []; A.packSources = {}; A.packBehaviour = [];
  // behaviour/*.p and *.pproj, read for the P links of acceptance criteria whether or not domain packs are pinned.
  A.behaviourFiles = (await host.listTree('behaviour', ['.p', '.pproj'])).map(f => ({ path: f.path, text: textOf(f.path) ?? f.text }));
  const listed = Array.isArray(A.cfg.domains) ? A.cfg.domains : [];
  for (const f of await host.list('domain', ['.yaml', '.yml'])) A.packs.push({ key: f.path.split('/').pop().replace(/\.ya?ml$/, ''), path: f.path, text: textOf(f.path) ?? f.text, load: jsyaml.load });
  if (!A.packs.length && !listed.length) return;
  A.packBehaviour = (await host.listTree('behaviour', ['.p'])).map(f => ({ path: f.path, text: textOf(f.path) ?? f.text }));
  const pins = Domain.pins(A.ledger || []);
  for (const [key, pin] of pins) {
    try { A.packSources[key] = await host.registryRead(pin.registry, `domain/${key}.yaml`); } catch { A.packSources[key] = null; }
    if (A.packSources[key] === undefined) A.packSources[key] = null;
  }
}
// R4: the pinned OpenAPI operations and pack events a rel's d.operation / d.message is checked against (as gate-inputs.js does).
const operationsInput = () => Core.operations({ files: Object.fromEntries((A.apiContractFiles || []).map(f => [f.path, f.text])), yamlLoad: jsyaml.load });
const boundaryInput = () => ({ operations: operationsInput(), events: Core.packEvents(A.packs || []) });
const domainsInput = () => ((A.packs && A.packs.length) || (Array.isArray(A.cfg.domains) && A.cfg.domains.length)
  ? { listed: A.cfg.domains || [], packs: A.packs || [], sources: A.packSources || {}, behaviour: A.packBehaviour || [] } : null);
// Pin or re-pin a pack: a person's copy of the pack as the source registry has it now, with its hash in the ledger.
async function pinDomain(key) {
  const reg = (Domain.pins(A.ledger).get(key) || {}).registry || Object.keys(A.cfg.registries || {}).find(r => /^(domain|pack)/.test(r)) || Object.keys(A.cfg.registries || {})[0];
  const regs = Object.keys(A.cfg.registries || {});
  const registry = regs.length > 1 && !(Domain.pins(A.ledger).get(key)) ? await askChoice(`Pin ${key} from which registry?`, regs.map(r => ({ value: r, label: r }))) : reg;
  if (!registry) return toast(`No registry is listed in designc.json registries for ${key}. Add the registry that holds it, then pin.`, 'warning');
  const path = `domain/${key}.yaml`, b = A.buffers.get(path);
  if (b && b.dirty) return toast(`${path} has unsaved edits. Save or close it first.`, 'warning');
  let text = null;
  try { text = await host.registryRead(registry, path); } catch { text = null; }
  if (text == null) return toast(`${key} could not be read from the ${registry} registry (${path}). Check the folder in designc.json registries.`, 'error');
  const r = Domain.read(text, jsyaml.load, key);
  if (r.error) return toast(`${key} in ${registry} ${r.error}. Fix it there, then pin.`, 'error');
  if (!confirm(`${A.packs.some(p => p.key === key) ? 'Re-pin' : 'Pin'} ${key} from ${registry}? Copying it here means you, ${A.user}, accept this version of the domain: the gate checks the design against it and handovers carry it.`)) return;
  await host.write(path, text);
  await recordEvent('domain_pinned', { pack: key, registry, hash: Core.evalHash({ _text: text }) });
  toast(`Pinned ${key} from ${registry}.`, 'info');
}
// ui/pack/ (the pinned copy of a UI pack), ui/specs/ and ui/holdout/. The gate runs the UI checks only when one of them
// exists. The source of the pin is read from the sibling registry it names (read-only); null when it cannot be read,
// which the gate states as an unknown, never as a block. uiRegistries are the listed registries that hold a UI pack,
// so the first Pin has somewhere to start.
async function uiSource(registry) {
  try {
    const components = await host.registryList(registry, 'ui/components', ['.json']), templates = await host.registryList(registry, 'ui/templates', ['.json']);
    return components.length || templates.length ? { components, templates } : null;
  } catch { return null; }
}
async function loadUi() {
  A.ui = null; A.uiRegistries = [];
  const files = async d => (await host.list(d, ['.json'])).map(f => ({ path: f.path, text: textOf(f.path) ?? f.text }));
  const pack = { components: await files('ui/pack/components'), templates: await files('ui/pack/templates') };
  const specs = await files('ui/specs'), holdouts = await files('ui/holdout'), legacy = await files('ui/legacy');
  const here = new Set();   // registries this machine lists, so a pin naming another one is not read (the read would log "not listed" every load)
  try { for (const r of await host.registries()) if (r.exists) { here.add(r.key); if (await uiSource(r.key)) A.uiRegistries.push(r.key); } } catch { /* none listed */ }
  if (!pack.components.length && !pack.templates.length && !specs.length && !holdouts.length && !legacy.length) return;
  const pin = Ui.latestPin(A.ledger || []), sources = {};
  if (pin && (pack.components.length || pack.templates.length)) sources[pin.pack] = here.has(pin.registry) ? await uiSource(pin.registry) : null;
  // parity/scenarios, parsed, for the state rules (a file that does not parse is parity's problem, not the gate's).
  const scenarios = [];
  try { for (const f of await host.list('parity/scenarios', ['.yaml', '.yml'])) { try { const o = jsyaml.load(textOf(f.path) ?? f.text); if (o && typeof o === 'object' && !Array.isArray(o)) scenarios.push(o); } catch { /* parity says so */ } } } catch { /* none */ }
  // Check 4 reads the disk, not a buffer: the hash of each spec file and of every preview file under its screen's folder.
  const previews = {}, specHashes = {}, trees = {};
  for (const f of specs) {
    const screen = f.path.split('/').pop().replace(/\.json$/, '');
    if (!/^[a-z0-9-]+$/.test(screen)) continue;
    try { previews[screen] = await host.uiPreviewHashes(screen); specHashes[screen] = await host.uiSpecHash(screen); trees[screen] = await AcceptanceTrees.read(host.list, screen); } catch { /* the gate then says the previews are not rendered */ }
  }
  A.ui = { pack, specs, legacy, holdouts, sources, scenarios, previews, specHashes, trees };
  // The page pictures people look at (a .png directly in the screen's folder; placements are never shown), cached by hash.
  A.uiImages = A.uiImages || {};
  for (const [screen, fs_] of Object.entries(previews)) for (const [rel, h] of Object.entries(fs_)) {
    if (rel.includes('/') || !rel.endsWith('.png') || A.uiImages[`${screen}/${rel}@${h}`] !== undefined) continue;
    try { A.uiImages[`${screen}/${rel}@${h}`] = await host.uiPreviewImage(screen, rel); } catch { A.uiImages[`${screen}/${rel}@${h}`] = null; }
  }
}
// Render previews: the click runs the Factory's preview command directly (main process, no shell; output in the Output pane).
// uiPreviewLine is the same command as text, for the request_preview card and the confirmation: {line} or {error}. It is never typed.
function uiPreviewLine(screen) {
  // The new app's repo (UiScreens.uiRepoPath: ui.repo, or the one repo/reference named ...UI), else codebase.
  const target = UiScreens.uiRepoPath(A.cfg) || A.cfg.codebase;
  if (!target) return { error: 'Set codebase in designc.json first: the previews are rendered with the app\'s own component library.', warn: true };
  const abs = /^([A-Za-z]:|[\\/])/.test(target) ? target : `${A.root.root.replace(/[\\/]$/, '')}/${target}`;
  const f = A.cfg.factory, factory = typeof f === 'string' ? f : f && typeof f.command === 'string' ? f.command : null;
  const line = Dispatch.uiPreview({ factory, registry: A.root.root, screen, repo: abs }, A.platform);
  return line.error ? { error: line.error } : { line };
}
// A page picture at full size, on its own. The screen's other states are in a row of buttons by name, with Previous and Next, and the
// left and right arrow keys step too. Escape, the Close button or a click outside closes it, and focus goes back to the thumbnail.
function openImageFull(key) {
  const [screen, rest] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)], rel = rest.split('@')[0];
  const all = Ui.previewStates((A.ui.previews || {})[screen]).map(x => ({ ...x, key: `${screen}/${x.rel}@${x.hash}`, url: (A.uiImages || {})[`${screen}/${x.rel}@${x.hash}`] })).filter(x => x.url);
  let i = all.findIndex(x => x.rel === rel); if (i < 0) return;
  const back = document.activeElement;
  const el = document.createElement('div'); el.className = 'askbox imgbox';
  el.innerHTML = `<div class="askcard" role="dialog" aria-label="${esc(screen)}, full size"><div class="acts" data-iz-pick style="display:flex;flex-wrap:wrap;gap:6px 12px" role="group" aria-label="States of ${esc(screen)}">${all.map((x, j) => `<button type="button" class="lnk" data-iz="${j}">${esc(x.label)}</button>`).join('')}</div>
    <div data-iz-name aria-live="polite"></div><img alt=""><div class="hint" data-iz-same></div>
    <div class="ta">${all.length > 1 ? '<button type="button" class="btn" data-iz-step="-1">Previous</button><button type="button" class="btn" data-iz-step="1">Next</button>' : ''}<button type="button" class="btn" data-ask="no">Close</button></div></div>`;
  const show = j => {
    i = (j + all.length) % all.length; const x = all[i], same = Ui.sameText(x);
    el.querySelector('img').src = x.url; el.querySelector('img').alt = `${screen}: ${x.label}`;
    el.querySelector('[data-iz-name]').innerHTML = `<b>${esc(x.label)}</b> <span class="desc">${all.length > 1 ? `${i + 1} of ${all.length}, ` : ''}${esc(screen)}</span>`;
    el.querySelector('[data-iz-same]').textContent = same; el.querySelector('[data-iz-same]').hidden = !same;
    el.querySelectorAll('[data-iz]').forEach(b => { const on = +b.dataset.iz === i; b.setAttribute('aria-current', on ? 'true' : 'false'); b.style.fontWeight = on ? '700' : ''; b.style.textDecoration = on ? 'underline' : ''; });
  };
  const done = () => { el.remove(); if (back && back.focus) back.focus(); };
  el.addEventListener('click', e => {
    if (e.target === el || e.target.closest('[data-ask]')) { e.stopPropagation(); return done(); }
    const p = e.target.closest('[data-iz]'), st = e.target.closest('[data-iz-step]');
    if (p) { e.stopPropagation(); show(+p.dataset.iz); } else if (st) { e.stopPropagation(); show(i + +st.dataset.izStep); }
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); done(); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && all.length > 1) { e.preventDefault(); e.stopPropagation(); show(i + (e.key === 'ArrowRight' ? 1 : -1)); }
  });
  show(i); document.body.appendChild(el); (el.querySelector(`[data-iz="${i}"]`) || el.querySelector('[data-ask]')).focus();
}
async function renderUiPreviews(screen, btn) {
  const r = uiPreviewLine(screen);
  if (r.error) return toast(r.error, r.warn ? 'warning' : 'error');
  // The Factory records the spec's hash on each render. Same hash as the spec now on disk: nothing in the spec is new, so ask first
  // (the renderer, theme or pack may have changed, so the person can still render again).
  const last = (A.ledger || []).filter(e => e.kind === 'ui_preview_rendered' && e.screen === screen).reduce((b, e) => (!b || (e._ts || 0) >= (b._ts || 0) ? e : b), null);
  if (last && last.spec_hash && last.spec_hash === ((A.ui && A.ui.specHashes) || {})[screen]
    && !confirm(`The spec of ${screen} has not changed since the previews were last rendered. Render them again anyway? Do this only if the renderer, the theme or the UI pack changed.`)) return;
  return runPreview(screen, btn);
}
// Runs the render, then reads the previews state again so the gate and the pictures update without a reload.
async function runPreview(screen, btn) {
  const r = await runCommand('preview', { screen }, { label: 'Rendering', done: `Previews of ${screen} rendered`, fail: `Rendering ${screen}`, btn });
  if (r && r.code === 0) { await loadLedger(); await loadUi(); renderAll({ keepEditor: true }); }
  return r;
}
// Approve (and bind) a screen's previews. Binding rewrites the spec (status: bound), which changes its bytes, so approving first
// would be stale at once: it is one action. The ledger gets ui_spec_bound (when it binds) and ui_preview_approved with the hash of
// the spec as it is now on disk and of every file under the screen's previews. A person only; `designc record` refuses both.
async function approveUiPreviews(screen) {
  const f = ((A.ui && A.ui.specs) || []).find(x => x.path === `ui/specs/${screen}.json`);
  let spec = null; try { spec = f ? JSON.parse(textOf(f.path) ?? f.text) : null; } catch { /* the gate says so */ }
  if (!spec) return;
  const b = A.buffers.get(f.path);
  if (b && b.dirty) return toast(`${f.path} has unsaved edits. Save it first, so what you approve is the file on disk.`, 'warning');
  const st = Ui.approveState({ spec, path: f.path, ledger: A.ledger, clauses: (A.gate.clauses || []).filter(c => c.kind === 'ui'), previews: A.ui.previews, specHashes: A.ui.specHashes });
  if (!st || !st.enabled) return toast(st ? st.why : `${screen} cannot be approved in this status.`, 'warning');
  const binds = spec.status === 'minted';
  if (!confirm(`${st.label} for ${screen}? You, ${A.user}, say the page pictures in ui/previews/${screen}/ are the screen you want${binds ? ', and bind the spec: it is then frozen, and a change is a new spec' : ''}. Rendering again, or editing a picture or the spec, undoes the approval.${(w => (w ? `\n\n${w}` : ''))(Ui.sameWarning((A.ui.previews || {})[screen]))}${UiScreenNotes.agentText(UiScreenNotes.screen(A.ui.specs, textOf, screen, A.testScenarios, A.ui.pack))}`)) return;
  if (binds) {
    const text = await host.read(f.path);
    await host.write(f.path, JSON.stringify({ ...JSON.parse(text), status: 'bound' }, null, 2) + (/\n$/.test(text) ? '\n' : ''));
  }
  const hash = await host.uiSpecHash(screen), files = await host.uiPreviewHashes(screen);
  if (binds) await recordEvent('ui_spec_bound', { screen, hash });
  await recordEvent('ui_preview_approved', { screen, spec: hash, files });
  toast(binds ? `Bound ${screen} and approved its previews.` : `Approved the previews of ${screen}.`, 'info');
}
// Pin or re-pin the UI pack: a person's copy of the registry's ui/components and ui/templates as they are now, shown as a
// diff first, with the hash of the copy in the ledger. The pack is named after its registry. Nothing else writes ui/pack/
// except Approve of Compose's add_pack_component / add_pack_template and Bind in the project's UI list, which end in the same
// two functions: uiPinPlan (what a pin would do) and uiPinApply (do it, the ledger event last).
// `over` (planning only) is source files as they would be after a write: [{path: 'ui/components/X.json', text}].
async function uiPinPlan(registry, over = []) {
  const dirty = [...A.buffers].find(([id, b]) => id.startsWith('ui/pack/') && b.dirty);
  if (dirty) return { error: `${dirty[0]} has unsaved edits. Save or close it first.`, warn: true };
  let src = await uiSource(registry);
  if (over.length) {
    src = src || { components: [], templates: [] };
    const put = (xs, f) => [...xs.filter(x => x.path !== f.path), f];
    for (const f of over) src = f.path.startsWith('ui/components/') ? { ...src, components: put(src.components, f) } : { ...src, templates: put(src.templates, f) };
  }
  if (!src) return { error: `No ui/components or ui/templates could be read from the ${registry} registry. Check the folder in Set up this folder, UI pack.`, setup: true };
  // The pack itself is the pack registry's to fix; the tokens its props name are this project's (copied only when the project has none).
  let sourceTokens = null; try { sourceTokens = await host.registryRead(registry, TOKENS); } catch { sourceTokens = null; }
  const tk = Ui.pinTokens({ src, projectTokens: A.tokens, sourceTokens, registry });
  if (tk.error) return { error: tk.error };
  const files = Ui.packFiles(src, 'ui/'), now = Ui.packFiles(Ui.withoutPlanned(A.ui ? A.ui.pack : { components: [], templates: [] }), 'ui/pack/');
  const d = Ui.packDiff(now, files);
  return { registry, tk, files, now, d, same: !d.added.length && !d.removed.length && !d.changed.length, written: [] };
}
// Writes ui/pack/ (and the tokens copy), then the ledger event, last: a failure before it leaves files but never a false ledger event.
// plan.written lists what was written, for a message that says so.
async function uiPinApply(plan) {
  if (plan.tk.copy != null) { await host.write(TOKENS, plan.tk.copy); plan.written.push(TOKENS); A.tokens = plan.tk.copy; }
  for (const f of plan.files) { await host.write(`ui/pack/${f.path}`, f.text); plan.written.push(`ui/pack/${f.path}`); }
  for (const p of plan.d.removed) { await host.remove(`ui/pack/${p}`); plan.written.push(`ui/pack/${p} (removed)`); }
  await recordEvent('ui_pinned', { pack: plan.registry, registry: plan.registry, hash: Ui.packHash(plan.files, Core._shared.hash16) });
}
async function pinUi(hint) {
  const pin = Ui.latestPin(A.ledger || []), regs = Object.keys(A.cfg.registries || {});
  const candidates = A.uiRegistries && A.uiRegistries.length ? A.uiRegistries : regs;
  const registry = hint && regs.includes(hint) ? hint : pin ? pin.registry : candidates.length > 1 ? await askChoice('Pin the UI pack from which registry?', candidates.map(r => ({ value: r, label: r }))) : candidates[0];
  if (!registry) return toast('No UI pack is listed yet. Choose its folder in Set up this folder, UI pack, then pin.', 'warning', [{ label: 'Set up', run: setupUiPackOpen }]);
  const plan = await uiPinPlan(registry);
  if (plan.error) return toast(plan.error, plan.warn ? 'warning' : 'error', plan.setup ? [{ label: 'Set up', run: setupUiPackOpen }] : undefined);
  const { tk, d, now, same } = plan;
  const list = (t, xs) => (xs.length ? `\n${t}: ${xs.join(', ')}` : '');
  if (!confirm(`${now.length ? 'Re-pin' : 'Pin'} the UI pack from ${registry}? Copying it into ui/pack/ means you, ${A.user}, accept this version: the gate checks every screen spec against it.${tk.copy != null ? `\nIt will also copy design-tokens/tokens.json from ${registry} into this project (it has none), because the pack's token props need it.` : ''}${same ? '\nNo file differs from what is here.' : list('Added', d.added) + list('Removed', d.removed) + list('Changed', d.changed)}`)) return;
  await uiPinApply(plan);
  toast(`Pinned the UI pack from ${registry}.`, 'info');
}
// One flow from the project: write files into the pack's source registry (the one narrow registry write), then re-pin here. Used by Approve
// of add_pack_component / add_pack_template and by Bind in the project's UI list. `files` are [{path, text}] as they should be on disk,
// `before` is {path: text|null} as the person saw it. Reads the disk again first and refuses if a source file changed or ui/pack has
// unsaved edits, so nothing is written on a stale card. Throws with what WAS written when a later step fails.
// `shown` is pinKey of the plan the person was shown: a pack that moved on since then (a pull, another edit) is refused too.
const pinKey = plan => JSON.stringify([Ui.packHash(plan.files, Core._shared.hash16), plan.d, plan.tk.copy == null ? null : plan.tk.copy]);
async function writeSourceAndRepin(registry, files, before, shown) {
  const dirty = [...A.buffers].find(([id, b]) => id.startsWith('ui/pack/') && b.dirty);
  if (dirty) throw new Error(`${dirty[0]} has unsaved edits. Save or close it, then ask again. Nothing was written.`);
  for (const f of files) {
    let now = null; try { now = await host.registryRead(registry, f.path); } catch { now = null; }
    if (String(now == null ? '' : now).replace(/\r\n/g, '\n') !== String(before[f.path] == null ? '' : before[f.path]).replace(/\r\n/g, '\n')) throw new Error(`${f.path} in ${registry} changed since the card was shown. Nothing was written; ask again.`);
  }
  const check = await uiPinPlan(registry, files);
  if (check.error) throw new Error(`${check.error} Nothing was written.`);
  if (pinKey(check) !== shown) throw new Error(`The ${registry} pack changed since this was shown, so the re-pin would bring changes you have not seen. Nothing was written; ask again.`);
  const wrote = [];
  try { for (const f of files) { await host.registryWrite(registry, f.path, f.text); wrote.push(f.path); } }
  catch (e) { throw new Error(`Could not write ${registry}/${files[wrote.length].path}: ${e.message}.${wrote.length ? ` Already written in ${registry}: ${wrote.join(', ')}.` : ' Nothing was written.'} The pack was not re-pinned.`); }
  const plan = await uiPinPlan(registry);
  const said = `Written in the ${registry} pack folder: ${wrote.join(', ')}.`;
  if (plan.error) throw new Error(`${said} The re-pin did not happen: ${plan.error} Press Re-pin once that is fixed.`);
  if (pinKey(plan) !== shown) throw new Error(`${said} The pack changed while it was being written, so it was not re-pinned. Press Re-pin to see what it brings.`);
  try { await uiPinApply(plan); }
  catch (e) { throw new Error(`${said} The re-pin stopped: ${e.message}. Written here: ${plan.written.join(', ') || 'nothing'}; no ui_pinned event was recorded, so press Re-pin.`); }
  A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll({ keepEditor: true });
  return { wrote, plan };
}
// Compose's add_pack_component / add_pack_template: everything the card needs, or {error} before any card. Project folders only; a pack
// must be pinned and its registry reachable on this machine.
async function packEditPlan(kind, doc) {
  if (!A.root || A.kind === 'ui' || A.kind === 'study') return { error: 'This works from a project folder that pins a UI pack. In the pack registry itself, Catalogue mints components and templates.' };
  const pin = Ui.latestPin(A.ledger || []);
  if (!pin) return { error: 'No UI pack is pinned in this project yet. Press Pin in the UI list first, then ask again.' };
  const registry = pin.registry;
  let regOk = false; try { regOk = (await host.registries()).some(r => r.key === registry && r.exists); } catch { regOk = false; }
  if (!regOk) return { error: `The pack registry ${registry} is not reachable on this machine (designc.json registries). Nothing can be written to it from here. Say plainly that the pack owner has to add this component in their registry, and offer a catalogue gap proposal; do not invent the component in the screen spec.` };
  let kindOk = false; try { kindOk = JSON.parse(await host.registryRead(registry, 'designc.json')).kind === 'ui'; } catch { kindOk = false; }
  if (!kindOk) return { error: `The registry ${registry} is not a UI pack registry (its designc.json is not kind: ui), so nothing is written there.` };
  const source = { components: await host.registryList(registry, 'ui/components', ['.json']).catch(() => []), templates: await host.registryList(registry, 'ui/templates', ['.json']).catch(() => []) };
  let sourceTokens = null; try { sourceTokens = await host.registryRead(registry, TOKENS); } catch { sourceTokens = null; }
  const dirty = [...A.buffers].find(([id, b]) => id.startsWith('ui/pack/') && b.dirty);
  if (dirty) return { error: `${dirty[0]} has unsaved edits. Save or close it, then ask again.` };
  const edit = Ui.planPackEdit({ kind, doc, source, pack: A.ui ? A.ui.pack : { components: [], templates: [] }, sourceTokens, projectTokens: A.tokens, registry });
  if (edit.error) return { error: edit.error };
  const plan = await uiPinPlan(registry, [{ path: edit.path, text: edit.text }]);
  return plan.error ? { error: plan.error } : { registry, pack: pin.pack, edit, shown: pinKey(plan) };
}
const packEditApply = async plan => {
  const { registry, edit, shown } = plan, r = await writeSourceAndRepin(registry, [{ path: edit.path, text: edit.text }], { [edit.path]: edit.before }, shown);
  return `Wrote ${edit.path} in the ${registry} pack folder as bound and re-pinned the pack here (ui_pinned recorded).${r.plan.tk.copy != null ? ' design-tokens/tokens.json was copied into this project.' : ''} Carry on with the screen: read_ui_pack now shows it. Tell the person the pack folder is a separate repo with this change to commit there.`;
};
// What a spec changed from the legacy spec it was copied from (Ui.specDiff), as a list the person can read.
function uiDiffPanel(d) {
  const L = [];
  if (d.template) L.push(`template ${d.template.from} to ${d.template.to}`);
  for (const k of ['added', 'removed', 'changed']) for (const p of d.placements[k]) L.push(`placement ${k}: ${p.key}${p.fields ? ' (' + p.fields.join(', ') + ')' : ''}`);
  for (const k of ['added', 'removed']) for (const x of d.states[k]) L.push(`state ${k}: ${x}`);
  for (const k of ['added', 'removed', 'changed']) for (const x of d.data[k]) L.push(`data ${k}: ${typeof x === 'string' ? x : x.name || x.key || JSON.stringify(x)}`);
  return `<div class="uidiff hint" style="margin-top:6px"><b>Changed from legacy</b>${L.length ? `<ul>${L.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ': nothing. This spec is still the legacy spec.'}</div>`;
}
async function copyLegacySpec(screen) {
  const from = `ui/legacy/${screen}.json`, to = `ui/specs/${screen}.json`;
  if (((A.ui && A.ui.specs) || []).some(f => f.path === to) || await host.read(to).then(() => true, () => false)) return toast(`${to} exists already. Copy as new spec never overwrites a spec.`, 'warning');
  const text = await host.read(from);
  await host.write(to, text);
  toast(`Copied ${from} to ${to}. Edit the copy; the gate compares it with the legacy spec.`, 'info');
  await loadUi(); renderAll();
}
// A kind: ui registry: bind its minted components and templates. A person only (no agent tool reaches this). It reads the disk
// again after the confirm and changes nothing but status; files that are unsaved, do not parse, fail their schema or have a gate
// problem are named and left alone. The project then Pins or Re-pins.
async function bindCatalogue(which) {
  if (A.kind !== 'ui') return;
  const disk = async d => (await host.list(d, ['.json'])).map(f => ({ path: f.path, text: f.text }));
  const plan = async paths => {
    const lib = { components: await disk('ui/components'), templates: await disk('ui/templates') };
    const dirty = [...A.buffers].filter(([, b]) => b.dirty).map(([p]) => p);
    const asked = paths || Ui.libraryRows(lib, []).filter(r => r.status === 'minted').map(r => r.path);
    return Ui.planBind({ lib, tokensText: await host.exists(TOKENS) ? await host.read(TOKENS) : null, paths: asked, dirty });
  };
  const first = await plan(which === '*' ? null : [which]);
  if (!first.bind.length) return toast(first.skipped.length ? `Not bound: ${first.skipped.map(s => `${s.path} (${s.reason})`).join('; ')}.` : 'Nothing minted to bind.', 'warning');
  if (!confirm(Ui.bindConfirmText(first, A.user))) return;
  const again = await plan(first.bind.map(b => b.path));
  const done = { bind: again.bind, skipped: [...first.skipped, ...again.skipped] };
  for (const b of done.bind) await host.write(b.path, b.text);
  A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll();
  toast(done.bind.length ? Ui.bindResultText(done) : `Not bound: ${done.skipped.map(s => `${s.path} (${s.reason})`).join('; ')}.`, done.bind.length ? 'info' : 'warning');
}
// Bind from the project's UI list: the pack's source registry has minted files; bind them there and re-pin here, one confirm. A person
// only, like bindCatalogue; the plan is Ui.planBind, the write and the re-pin are writeSourceAndRepin.
async function bindFromProject(which) {
  const pin = Ui.latestPin(A.ledger || []);
  if (!pin || A.kind === 'ui') return;
  const registry = pin.registry, list = async d => { try { return await host.registryList(registry, d, ['.json']); } catch { return []; } };
  const lib = { components: await list('ui/components'), templates: await list('ui/templates') };
  let tokensText = null; try { tokensText = await host.registryRead(registry, TOKENS); } catch { tokensText = null; }
  const asked = which === '*' ? Ui.libraryRows(lib, []).filter(r => r.status === 'minted').map(r => r.path) : [which];
  const first = Ui.planBind({ lib, tokensText, paths: asked, dirty: [] });
  if (!first.bind.length) return toast(first.skipped.length ? `Not bound: ${first.skipped.map(s => `${s.path} (${s.reason})`).join('; ')}.` : 'Nothing minted to bind.', 'warning');
  const pp = await uiPinPlan(registry, first.bind.map(b => ({ path: b.path, text: b.text })));
  if (pp.error) return toast(`Not bound: ${pp.error}`, pp.warn ? 'warning' : 'error');
  const others = [['Added', pp.d.added], ['Removed', pp.d.removed], ['Changed', pp.d.changed]].map(([t, xs]) => [t, xs.filter(x => !first.bind.some(b => b.path === `ui/${x}`))]).filter(([, xs]) => xs.length);
  if (!confirm(`${Ui.bindConfirmText(first, A.user)}\nThey are written in the ${registry} pack folder, then this project re-pins the pack.${others.length ? `\nThe re-pin also brings: ${others.map(([t, xs]) => `${t}: ${xs.join(', ')}`).join('; ')}` : ''}`)) return;
  const before = Object.fromEntries([...lib.components, ...lib.templates].map(f => [f.path, f.text]));
  try {
    const r = await writeSourceAndRepin(registry, first.bind.map(b => ({ path: b.path, text: b.text })), before, pinKey(pp));
    toast(`Bound ${r.wrote.join(', ')} in ${registry} and re-pinned the pack here.${first.skipped.length ? ` Not bound: ${first.skipped.map(s => `${s.path} (${s.reason})`).join('; ')}.` : ''} The pack folder is a separate repo: commit the change there.`, 'info');
  } catch (e) { toast(e.message, 'error'); }
}
// The UI list of a kind: ui registry: its own components and templates, a problem the gate names against each, and Bind.
function libraryBody() {
  const texts = ((A.gate && A.gate.clauses) || []).filter(c => c.kind === 'ui').map(c => c.text);
  const rows = Ui.libraryRows(A.uiLibrary, texts), minted = rows.filter(r => r.status === 'minted');
  if (!rows.length) return '<div class="hint">No components or templates yet. Catalogue mints them as <code>ui/components/&lt;Name&gt;.json</code> and <code>ui/templates/&lt;name&gt;.json</code>; they are listed here, and you bind them here.</div>';
  return `<div class="hint">Bind means you accept a component or template as it is written. Then open the project that uses this pack and press Pin (or Re-pin) in its UI list.</div>`
    + (minted.length > 1 ? `<div class="acts"><button class="lnk" data-uibind="*" title="Binds every minted file below that has no problem, and names the ones it skips">Bind all minted (${minted.length})</button></div>` : '')
    + rows.map(r => `<div class="item"><div class="l1" data-open="${esc(r.path)}"><span class="id">${esc(r.name)}</span><span class="tag">${esc(r.kind)}</span><span class="tag ${r.status === 'bound' ? 'bound' : r.status ? 'minted' : 'open'}">${esc(r.status || (r.readable ? 'no status' : 'unreadable'))}</span>${r.category ? `<span class="desc">${esc(r.category)}</span>` : ''}${r.provides.includes('modal') ? '<span class="tag" title="Provides modal behaviour: a backdrop, the page behind inert, focus kept inside, Escape">modal</span>' : ''}</div>
      ${r.problems.map(t => `<div class="hint" style="color:var(--warn)">${esc(t)}</div>`).join('')}
      ${r.readable && !r.status ? '<div class="hint">Ask the agent to mint it again (same name) so the missing fields are filled.</div>' : ''}
      ${r.status === 'minted' ? `<div class="acts"><button class="lnk" data-uibind="${esc(r.path)}" ${r.problems.length ? 'disabled' : ''} title="${esc(r.problems.length ? 'Fix the problem above first' : 'You accept this file as it is written: status becomes bound')}">Bind</button></div>` : ''}</div>`).join('');
}
// The project's view of its pack's source registry (read at loadUi, so only when it can be read): how the source differs from ui/pack,
// and the minted files in it, with Bind (bind there and re-pin here, one confirm).
function packDrift(pin, have) {
  const src = pin && have && A.ui && A.ui.sources && A.ui.sources[pin.pack];
  if (!src) return '';
  const d = Ui.packDiff(Ui.packFiles(Ui.withoutPlanned(A.ui.pack), 'ui/pack/'), Ui.packFiles(src, 'ui/')), minted = Ui.libraryRows(src, []).filter(r => r.status === 'minted');
  const diff = [['Added', d.added], ['Removed', d.removed], ['Changed', d.changed]].filter(([, xs]) => xs.length).map(([t, xs]) => `${t}: ${xs.join(', ')}`).join('; ');
  return (diff ? `<div class="hint" style="color:var(--warn)">${esc(pin.registry)} differs from the pinned copy (${esc(diff)}). Re-pin takes it.</div>` : '')
    + (minted.length ? `<div class="hint">Minted in ${esc(pin.registry)}, not bound yet: bind it here and the pack is re-pinned in the same step.</div>${minted.length > 1 ? `<div class="acts"><button class="lnk" data-uibindp="*" title="Binds every minted file below that has no problem in ${esc(pin.registry)}, then re-pins">Bind all minted (${minted.length})</button></div>` : ''}`
    + minted.map(r => `<div class="item"><div class="l1"><span class="id">${esc(r.name)}</span><span class="tag">${esc(r.kind)}</span><span class="tag minted">minted</span></div><div class="acts"><button class="lnk" data-uibindp="${esc(r.path)}" title="You accept this file as it is written: it is bound in ${esc(pin.registry)} and the pack is re-pinned here">Bind</button></div></div>`).join('') : '');
}
// UI: the pinned pack, and each screen spec with whether it has a holdout. Notes never block the gate.
function uiBody() {
  if (A.kind === 'ui') return libraryBody();
  const pin = Ui.latestPin(A.ledger || []), have = A.ui && (A.ui.pack.components.length || A.ui.pack.templates.length);
  const pack = `<div class="item"><div class="l1"><span class="id">${esc(pin ? pin.pack : 'UI pack')}</span><span class="tag ${pin && have ? 'bound' : 'open'}">${pin && have ? 'pinned' : 'not pinned'}</span>${pin ? `<span class="desc">from ${esc(pin.registry)}</span>` : ''}</div>
    <div class="acts"><button class="lnk" data-pinui="${esc(pin ? pin.registry : '*')}">${pin && have ? 'Re-pin' : 'Pin'}</button></div></div>${packDrift(pin, have)}`;
  const held = new Set(((A.ui && A.ui.holdouts) || []).map(f => f.path.split('/').pop().replace(/\.json$/, '')));
  const uiClauses = ((A.gate && A.gate.clauses) || []).filter(c => c.kind === 'ui');
  const specs = ((A.ui && A.ui.specs) || []).map(f => { const n = f.path.split('/').pop().replace(/\.json$/, '');
    let spec = null; try { spec = JSON.parse(textOf(f.path) ?? f.text); } catch { /* the gate says so */ }
    const ap = spec ? Ui.approveState({ spec, path: f.path, ledger: A.ledger || [], clauses: uiClauses, previews: A.ui.previews || {}, specHashes: A.ui.specHashes || {} }) : null;
    const pics = Ui.previewStates(A.ui.previews[n] || {}).map(x => ({ ...x, url: (A.uiImages || {})[`${n}/${x.rel}@${x.hash}`] })).filter(x => x.url);
    const lf = ((A.ui && A.ui.legacy) || []).find(x => x.path === `ui/legacy/${n}.json`); let lspec = null; try { lspec = lf && spec ? JSON.parse(lf.text) : null; } catch { /* a note says so */ }
    const dp = lspec ? uiDiffPanel(Ui.specDiff(lspec, spec)) : '';
    return `<div class="item"><div class="l1" data-open="${esc(f.path)}"><span class="id">${esc(n)}</span>${spec && spec.status ? `<span class="tag ${spec.status === 'bound' ? 'bound' : 'minted'}">${esc(spec.status)}</span>` : ''}<span class="tag ${held.has(n) ? 'bound' : 'open'}">${held.has(n) ? 'holdout' : 'no holdout'}</span></div>
      <div class="acts"><button class="lnk" data-uirender="${esc(n)}" title="Runs the Factory's preview command and shows its output in the Output pane">Render previews</button>${ap ? `<button class="lnk" data-uiapprove="${esc(n)}" ${ap.enabled ? '' : 'disabled'} title="${esc(ap.enabled ? 'Records that you approve the page pictures below' : ap.why)}">${esc(ap.label)}</button>` : ''}</div>
      ${dp}${mmNotes(UiScreenNotes.screen(A.ui.specs, textOf, n, A.testScenarios, A.ui.pack), n)}${pics.length ? `<div class="uipics" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${pics.map(x => `<figure style="margin:0;max-width:140px"><button class="lnk" data-uizoom="${esc(`${n}/${x.rel}@${x.hash}`)}" title="Open ${esc(x.label)} full size" aria-label="Open ${esc(x.label)} of ${esc(n)} full size" style="padding:0"><img alt="Preview of ${esc(n)}: ${esc(x.label)}" src="${x.url}" style="max-width:140px;border:1px solid var(--border,#888)"></button><figcaption style="font-size:11px"><b>${esc(x.label)}</b>${x.same.length ? `<br><span class="desc" data-uisame>${esc(Ui.sameText(x))}</span>` : ''}</figcaption></figure>`).join('')}</div>` : ''}</div>`; }).join('');
  const have_ = new Set(((A.ui && A.ui.specs) || []).map(f => f.path.split('/').pop()));
  const legacyRows = ((A.ui && A.ui.legacy) || []).map(f => { const file = f.path.split('/').pop(), n = file.replace(/\.json$/, ''), made = have_.has(file);
    return `<div class="item"><div class="l1" data-open="${esc(f.path)}"><span class="id">${esc(n)}</span><span class="tag open">legacy</span>
      <div class="acts"><button class="lnk" data-uicopy="${esc(n)}" ${made ? 'disabled' : ''} title="${esc(made ? `ui/specs/${file} exists already` : 'Writes ui/specs/' + file + ' as a copy of this legacy spec, for you to edit')}">Copy as new spec</button></div></div></div>`; }).join('');
  const notes = ((A.gate && A.gate.notes) || []).filter(n => /^ui\/|registry could not be read/.test(n) && !/ UG012 /.test(n));
  return pack + legacyRows + specs + notes.map(n => `<div class="hint">note: ${esc(n)}</div>`).join('');
}
// factory/tasks/*.yaml: eval tasks for the Build pipeline. Their hash is of the text on disk (or in an open buffer), so
// binding pins exactly what was read. Not a gate input.
async function loadFactoryTasks() {
  A.ftasks = []; A.ftaskErrors = [];
  for (const f of await host.list('factory/tasks', ['.yaml', '.yml'])) {
    const text = textOf(f.path) ?? f.text;
    try {
      const o = jsyaml.load(text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) throw new Error('expected a mapping at the top level');
      A.ftasks.push({ ...o, id: o.id || f.path.split('/').pop().replace(/\.ya?ml$/, ''), hash: Core.evalHash({ _text: text }), _path: f.path });
    } catch (e) { A.ftaskErrors.push(`${f.path} does not parse: ${e.reason || e.message}`); }
  }
}
async function bindFactoryTask(id) {
  const r = Ledger.factoryTasks(A.ledger, { tasks: A.ftasks, taxonomy: A.taxonomy }), t = r.tasks.find(x => x.id === id), src = A.ftasks.find(x => String(x.id) === id);
  if (!t || !src) return;
  if (!t.bindable) return toast(t.bindProblem || `${id} cannot be bound while it is ${t.status}.`, 'warning');
  const b = A.buffers.get(src._path);
  if (b && b.dirty) return toast(`${src._path} has unsaved edits. Save it first, so the hash recorded is the file you reviewed.`, 'warning');
  if (!confirm(`${t.status === 'changed' ? 'Re-bind' : 'Bind'} eval task ${id}? Binding means you, ${A.user}, accept this definition: suite runs that use a different version of it will be flagged.`)) return;
  await recordEvent('factory_task_bound', { task_id: id, hash: src.hash });
  toast(`Bound ${id}.`, 'info');
}
// factory/labels/<dimension>.yaml: rounds of a judge scored against a person's labels. Shown in Improve, never gating.
async function loadLabels() {
  A.labels = []; A.labelErrors = [];
  for (const f of await host.list('factory/labels', ['.yaml', '.yml'])) {
    try {
      const o = jsyaml.load(textOf(f.path) ?? f.text) || {};
      if (typeof o !== 'object' || Array.isArray(o)) throw new Error('expected a mapping at the top level');
      A.labels.push({ ...o, dimension: o.dimension || f.path.split('/').pop().replace(/\.ya?ml$/, ''), _path: f.path });
    } catch (e) { A.labelErrors.push(`${f.path} does not parse: ${e.reason || e.message}`); }
  }
}
const CAL_TAG = { ok: 'bound', below: 'fail', stale: 'warning', uncalibrated: 'minted' };
function calibrationHtml() {
  if (!A.labels || (!A.labels.length && !A.labelErrors.length)) return '';
  const r = Ledger.calibrationStatus(A.labels, { threshold: (A.cfg.factory || {}).calibrationThreshold });
  const pct = x => `${Math.round(x * 100)}%`;
  const notes = [...A.labelErrors, ...r.problems.map(p => `factory/labels: ${p}`)];
  return `<div class="block"><h3>Judge calibration<span class="spacer"></span><span class="note-i">${plural(r.dimensions.filter(d => d.status === 'ok').length, 'dimension')} calibrated</span></h3>
    <div class="note">How well each judge agrees with your labels, from <code>factory/labels/</code>. A judge's verdicts are trustworthy while its latest round has precision and recall of at least ${pct(r.threshold)} and is no more than ${r.maxAgeDays} days old. This is shown, not enforced.</div>
    ${notes.map(w => `<div class="note" style="color:var(--warn)">${esc(w)}</div>`).join('')}
    ${r.dimensions.length ? `<div class="tw2"><table class="t"><tr><th>Dimension</th><th>Judge</th><th class="num">Precision</th><th class="num">Recall</th><th class="num">Labelled</th><th>Latest round</th><th>Status</th><th></th></tr>${r.dimensions.map(d => `<tr><td><span class="id">${esc(d.dimension)}</span></td>${d.latest ? `<td>${esc(d.latest.judge_version)}</td><td class="num">${pct(d.latest.precision)}</td><td class="num">${pct(d.latest.recall)}</td><td class="num">${fmtN(d.latest.n)}</td><td>${esc(d.latest.date)} (${esc(plural(d.ageDays, 'day'))} ago)</td>` : '<td colspan="5" style="color:var(--fg3)">No valid round yet</td>'}<td><span class="tag ${CAL_TAG[d.status] || ''}">${esc(d.status)}</span>${d.short.length ? `<div style="color:var(--warn);font-size:11.5px">${esc(d.short.join(' and '))} under ${pct(r.threshold)}</div>` : ''}</td><td><button class="lnk" data-file="${esc((A.labels.find(x => String(x.dimension) === d.dimension) || {})._path || '')}">Open</button></td></tr>`).join('')}</table></div>` : ''}</div>`;
}
const TASK_TAG = { minted: 'minted', checked: 'checked', bound: 'bound', changed: 'warning', retired: 'superseded', invalid: 'fail' };
function factoryTasksHtml() {
  if (!A.ftasks || (!A.ftasks.length && !A.ftaskErrors.length)) return '';
  const runs = Ledger.suiteRuns(A.ledger, { k: (A.cfg.factory || {}).k || 3 });
  const r = Ledger.factoryTasks(A.ledger, { tasks: A.ftasks, taxonomy: A.taxonomy, runs });
  const notes = [...A.ftaskErrors, ...r.problems.map(p => `factory/tasks: ${p}`), ...r.tasks.flatMap(t => [...t.problems.map(p => `${t.id}: ${p}`), ...t.warnings])];
  return `<div class="block"><h3>Eval tasks<span class="spacer"></span><span class="note-i">${plural(r.tasks.filter(t => t.status === 'bound').length, 'bound task')}</span></h3>
    <div class="note">Regression tests for the Build pipeline, from <code>factory/tasks/</code>. A task is minted, checked by running its reference solution, then bound by you; binding pins the file's hash. Editing a bound task makes it changed until you bind it again, and suite runs that used another version are flagged.</div>
    ${notes.map(w => `<div class="note" style="color:var(--warn)">${esc(w)}</div>`).join('')}
    ${r.tasks.length ? `<div class="tw2"><table class="t"><tr><th>Task</th><th>Failure mode</th><th>Status</th><th class="num">Suite runs</th><th></th></tr>${r.tasks.map(t => `<tr><td><span class="id">${esc(t.id)}</span>${t.title ? ` ${esc(t.title)}` : ''}</td><td>${t.failureMode ? esc(t.failureMode) : '<span style="color:var(--fg3)">none</span>'}</td><td><span class="tag ${TASK_TAG[t.status] || ''}">${esc(t.status)}</span>${t.offDefinition.length ? `<div style="color:var(--warn);font-size:11.5px">${esc(plural(t.offDefinition.length, 'run'))} used a different definition</div>` : ''}</td><td class="num">${t.runs.length}</td><td>${t.bindable ? `<button class="btn" data-bindtask="${esc(t.id)}">${t.status === 'changed' ? 'Re-bind' : 'Bind'}</button>` : t.bindProblem && t.status !== 'bound' && t.status !== 'retired' && t.status !== 'invalid' ? `<span style="color:var(--fg3);font-size:11.5px" title="${esc(t.bindProblem)}">needs a failure mode</span>` : ''}<button class="lnk" data-file="${esc((A.ftasks.find(x => String(x.id) === t.id) || {})._path || '')}">Open</button></td></tr>`).join('')}</table></div>` : ''}</div>`;
}
// factory/taxonomy.yaml: the failure modes escapes are classified against. Not a gate input (the CLI never reads it),
// so a parse error is shown in Improve rather than blocking the gate.
const TAXONOMY = 'factory/taxonomy.yaml';
const TOKENS = 'design-tokens/tokens.json';
const TOKENS_STARTER = JSON.stringify({ font: { size: { body: { $value: '16px', $type: 'dimension' }, small: { $value: '12px', $type: 'dimension' } } }, color: { text: { $value: '#1a1a1a', $type: 'color' } } }, null, 2) + '\n';
async function loadTaxonomy() {
  A.taxonomy = null; A.taxonomyError = null;
  const t = await readText(TAXONOMY); if (t == null) return;
  try { A.taxonomy = jsyaml.load(t) || {}; } catch (e) { A.taxonomyError = `${e.reason || e.message} (line ${(e.mark && e.mark.line + 1) || 1})`; }
}
// Adds a failure mode to factory/taxonomy.yaml (Ledger.addTaxonomyMode: appended lines only), creating the file when
// there is none. Returns the new id, or null after saying why. Callers: Review's "New mode…" and the Analyst's
// approved grouping.
async function addTaxonomyMode(mode) {
  const b = A.buffers.get(TAXONOMY);
  if (b && b.dirty) { toast(`${TAXONOMY} has unsaved edits. Save or revert them, then add the mode.`, 'error'); return null; }
  const r = Ledger.addTaxonomyMode(await readText(TAXONOMY), mode, t => jsyaml.load(t));
  if (r.error) { toast(r.error, 'error'); return null; }
  await host.write(TAXONOMY, r.text);
  await loadTaxonomy();
  return r.id;
}
const TAXONOMY_STARTER = `# Failure modes of the Build pipeline, from reading its traces (error analysis). Each escape in a design
# registry can be classified as one of these in Improve. triage: spec (the handover should have said),
# fix (the factory must change) or grader (an eval must catch it).
modes:
  - id: FM-01
    name: Test gaming
    description: The agent changed or weakened a test to make it pass.
    triage: grader
  - id: FM-02
    name: Spec gap
    description: The handover did not say something the code needed.
    triage: spec
`;
async function loadLedger() {
  const files = await host.list('ledger', ['.jsonl']); A.ledgerFiles = files; A.ledgerRaw = []; A.ledgerErrors = [];
  for (const f of files) {
    const { events, errors } = Ledger.parse(f.text, f.path);
    A.ledgerRaw.push(...events); A.ledgerErrors.push(...errors);
  }
  A.ledgerRaw = Ledger.order(A.ledgerRaw);
  deriveLedger();
}
// Escapes recorded in the sibling registries named in designc.json `registries` (read-only: main has no write
// handler for them). Each registry's ledger is parsed and derived the same way as this one's.
async function loadRegistries() {
  A.regs = { ...A.regs, loading: true }; const rows = [], problems = [];
  let keys = []; try { keys = await host.registries(); } catch (e) { problems.push({ key: '', msg: e.message }); }
  for (const r of keys) {
    if (!r.exists) { problems.push({ key: r.key, msg: `${r.path} does not exist. Check the path in designc.json registries.` }); continue; }
    try {
      let evs = [], bad = 0;
      for (const f of await host.registryList(r.key, 'ledger', ['.jsonl'])) { const { events, errors } = Ledger.parse(f.text, f.path); evs.push(...events); bad += errors.length; }
      if (bad) problems.push({ key: r.key, msg: `${plural(bad, 'ledger line')} could not be read and ${bad === 1 ? 'was' : 'were'} skipped.` });
      for (const e of Ledger.derive(Ledger.order(evs))) if (e.kind === 'escape') rows.push({ ...e, registry: r.key });
    } catch (e) { problems.push({ key: r.key, msg: e.message }); }
  }
  rows.sort((a, b) => (b._ts || 0) - (a._ts || 0));
  A.regs = { loaded: true, loading: false, keys, rows, problems };
  if (A.active === 'special:improve') renderAll();
}
function otherRegistriesHtml() {
  const R = A.regs, keys = R.keys || [];
  if (!keys.length && !R.problems.length) return '';
  const stage = k => (STAGES.find(([s]) => s === k) || [k, k ? k : 'Not classified'])[1];
  const fm = Ledger.failureModes(A.ledger, { taxonomy: A.taxonomy }), modes = fm.modes;
  const fmCell = e => { const cur = fm.byEscape.get(`${e.registry}/${e.id}`) || '';
    return `<td><select class="inline" data-fm-reg="${esc(e.registry)}" data-fm-esc="${esc(e.id)}" aria-label="Failure mode of ${esc(e.id)}"><option value="">Not classified</option>${modes.map(m => `<option value="${esc(m.id)}" ${cur === m.id ? 'selected' : ''}>${esc(m.id)} ${esc(m.name)}</option>`).join('')}${cur && !modes.some(m => m.id === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)} (not in the taxonomy)</option>` : ''}</select></td>`; };
  const probs = R.problems.map(p => `<div class="note" style="color:var(--err)">${p.key ? `<b>${esc(p.key)}</b>: ` : ''}${esc(p.msg)}</div>`).join('');
  return `<div class="block"><h3>Escapes in other registries<span class="spacer"></span><button class="btn" data-regs-refresh ${R.loading ? 'disabled' : ''}>${R.loading ? 'Reading…' : 'Refresh'}</button></h3>
    <div class="note">Read-only, from the registries listed in <code>designc.json</code> <code>registries</code> (${keys.map(k => esc(k.key)).join(', ')}). The stage is classified in their own registry; the failure mode is recorded here.</div>${probs}
    ${R.rows.length ? `<div class="tw2"><table class="t"><tr><th>Registry</th><th>When</th><th>Where</th><th>What happened</th><th>Should have been caught by</th>${modes.length ? '<th>Failure mode</th>' : ''}</tr>${R.rows.map(e => `<tr><td>${esc(e.registry)}</td><td>${esc(when(e.ts))}</td><td>${esc(e.element || '')}</td><td>${esc(e.description || '')}${e.code ? ` <span class="code">${esc(e.code)}</span>` : ''}</td><td>${esc(stage(e.caught_by))}</td>${modes.length ? fmCell(e) : ''}</tr>`).join('')}</table></div>` : `<div class="note">${R.loaded ? 'No escapes recorded there.' : 'Not read yet.'}</div>`}</div>`;
}
// Escapes per failure mode (Ledger.failureModes). Shown once there is a taxonomy, a classification or another registry.
const TRIAGE_LABEL = { spec: 'Spec: the handover should have said', fix: 'Fix: the factory must change', grader: 'Grader: an eval must catch it' };
function failureModesHtml() {
  const has = A.taxonomy || A.taxonomyError || A.ledger.some(e => e.kind === 'failure_mode_classified') || (A.regs.keys || []).length;
  if (!has) return '';
  const fm = Ledger.failureModes(A.ledger, { taxonomy: A.taxonomy, escapes: A.regs.rows.map(e => ({ registry: e.registry, id: e.id })) });
  const exists = A.taxonomy != null || A.taxonomyError;
  const warn = [...(A.taxonomyError ? [`${TAXONOMY} does not parse: ${A.taxonomyError}`] : []), ...fm.problems.map(p => `${TAXONOMY}: ${p}`),
    ...fm.unknown.map(u => `${u.registry} ${u.escape} is classified as ${u.failure_mode}, which ${TAXONOMY} does not list. Add it there or reclassify the escape.`)];
  const max = Math.max(1, ...fm.modes.map(m => m.count));
  return `<div class="block"><h3>Failure modes<span class="spacer"></span>${exists ? `<button class="btn" data-file="${TAXONOMY}">Open taxonomy</button>` : '<button class="btn" data-a="newtaxonomy">Create factory/taxonomy.yaml</button>'}</h3>
    <div class="note">Escapes from other registries, grouped by failure mode from <code>${TAXONOMY}</code>. Classify each one in the table below. Triage says where the fix belongs. ${fm.unclassified.length ? `${plural(fm.unclassified.length, 'escape')} not classified yet.` : ''}</div>
    ${warn.map(w => `<div class="note" style="color:var(--warn)">${esc(w)}</div>`).join('')}
    ${fm.modes.length ? `<div class="tw2"><table class="t"><tr><th>Mode</th><th>Name</th><th>Triage</th><th class="num">Escapes</th><th style="width:30%"></th></tr>${fm.modes.map(m => `<tr title="${esc(m.description)}"><td><span class="id">${esc(m.id)}</span></td><td>${esc(m.name)}${m.description ? `<div style="color:var(--fg3);font-size:11.5px">${esc(m.description)}</div>` : ''}</td><td>${m.triage ? esc(TRIAGE_LABEL[m.triage]) : '<span style="color:var(--fg3)">Not triaged</span>'}</td><td class="num">${m.count}</td><td><div class="bartrack"><div class="barfill" style="width:${(m.count / max) * 100}%"></div></div></td></tr>`).join('')}</table></div>` : `<div class="note">${exists ? 'The taxonomy lists no failure modes yet.' : 'No taxonomy yet. Create one from what you see in the traces, then classify escapes against it.'}</div>`}</div>`;
}
// The ledger is append-only: classification and resolution are later events, folded in here.
function deriveLedger() { A.ledger = Ledger.derive(A.ledgerRaw); if (typeof refreshDigest === 'function') refreshDigest(); }
// The only call of host.appendLedgerEvent (test/ledger-guard.test.js, LS-05): every writer goes
// through recordEvent, never a raw literal.
// OWN_APPENDS remembers when the app last appended to each ledger file, so a change to the ledger
// that the app did not make during an agent turn can be told apart (Policy.unapprovedChanges).
const OWN_APPENDS = new Map();
const ledgerFileFor = kind => `ledger/${Ledger.KINDS[kind] ? Ledger.KINDS[kind].stream : Ledger.HARNESS_STREAM}`;
async function sendLedgerEvent(ev) {
  OWN_APPENDS.set(ledgerFileFor(ev.kind), Date.now());
  const r = await host.appendLedgerEvent(ev);
  OWN_APPENDS.set(ledgerFileFor(ev.kind), Date.now());
  if (!r.ok) toast(`Ledger event not recorded: ${r.errors.join('; ')}`, 'error');
  return r;
}
async function recordEvent(kind, fields) { return sendLedgerEvent({ kind, by: A.user, ...fields }); }
// Harness envelope v1 (LS-02): grill-me session/charter kinds, routed by Ledger.HARNESS_STREAM.
async function recordSessionEvent(kind, { session_id, payload, parent_session_id, agent_id, acting_as }) {
  return sendLedgerEvent({ kind, project: A.cfg.project || (A.root ? A.root.name : ''), session_id, payload, parent_session_id, agent_id, acting_as });
}
const layoutPathFor = p => p.replace(/\.dsl$/, '') + '.layout.json';
// health.json: evidence for the health overlay. Optional and read-only; absent or unreadable means the map renders as before.
async function loadHealth() { try { const t = await readText('health.json'); A.health = t == null ? null : JSON.parse(t); } catch { A.health = null; } }
async function loadModel() {
  A.modelText = (await readText(A.cfg.model)) ?? '';
  A.modelFiles = {};
  for (const p of Core.modelFiles(treePaths(A.tree), A.cfg.model)) if (p !== A.cfg.model) A.modelFiles[p] = (await readText(p)) ?? '';
  await loadCanvasLayout();
}
async function loadCanvasLayout() {
  const t = await readText(layoutPathFor(A.cfg.model));
  try { A.canvasLayout = t ? JSON.parse(t) : null; } catch { A.canvasLayout = null; }
}
async function loadAsbuilt() {
  const dsl = await readText('asbuilt/workspace.dsl'), facts = await readText('asbuilt/facts.json');
  A.asbuiltFull = dsl ? Core.parse(dsl) : null;
  A.asbuilt = A.asbuiltFull ? Core.atLevel(A.asbuiltFull, 'container') : null;
  try { A.facts = facts ? JSON.parse(facts) : null; } catch { A.facts = null; }
  // UI graphs of references repos (7e), read only when a person extracted them.
  A.uiRefs = {};
  for (const key of cmUiRepos().slice(1)) {
    const t = await readText(`asbuilt/ui-${key}.json`);
    try { if (t) A.uiRefs[key] = JSON.parse(t); } catch { /* unreadable: shown as not read yet */ }
  }
  // Code maps of references repos (legacy), read only to say which are extracted; agents read them through get_code_map.
  await loadRefMaps();
  if (A.cmSel && (!A.asbuilt || !A.asbuilt.elements.has(A.cmSel))) A.cmSel = null;
  if (A.cmScope && !(A.asbuiltFull && A.asbuiltFull.elements.has(A.cmScope))) A.cmScope = null;
  if (A.cmLevel === 'component' && !cmHasComponents()) { A.cmLevel = 'container'; A.cmScope = null; }
  if (A.cmLevel === 'code' && !cmHasCode()) { A.cmLevel = 'container'; A.cmScope = null; }
  if (A.cmLevel === 'ui' && !cmHasUi()) A.cmLevel = 'container';
  // Data (C7b): a folder with only a data model has just the data level; a level that lost its data falls back.
  if (A.cmLevel === 'data' && !cmHasData()) A.cmLevel = 'container';
  if (cmHasData() && !(A.asbuiltFull && [...A.asbuiltFull.elements.values()].some(e => e.kind === 'container'))) { A.cmLevel = 'data'; A.cmScope = null; }
}
// Code quality (QC rules): warnings only, judged from designc.json `quality`. Never reaches the gate.
let QMEMO = null;
function qualityNow() {
  const code = A.facts && A.facts.code, key = A.cfg.quality;
  if (QMEMO && QMEMO.code === code && QMEMO.key === key) return QMEMO.out;
  QMEMO = { code, key, out: Quality.judge(code, key) };
  return QMEMO.out;
}
// badge for one Code map box: the number of breaches under it, red-amber, nothing when clean
function cmQualityBadge(e) {
  const r = qualityNow().rollup, hit = (A.cmLevel === 'code' ? r.type.get(e.id) : e.kind === 'component' ? r.component.get(e.id) : e.kind === 'container' ? r.container.get(e.name) : null);
  return hit && hit.breaches ? { badge: hit.breaches, badgeColor: 'var(--warn)' } : {};
}
// The compiled model, its findings and the gate for a model text. ov (R5, the draft-requirement overlay) swaps acceptance and test scenarios; nothing is assigned to A.
function compileState(text, ov = {}) {
  const model = Core.parse(text, { path: A.cfg.model, resolve: p => (p === A.cfg.model ? text : (A.modelFiles || {})[p] ?? null) });
  const diags = model.elements.size || model.errors.length ? Core.check(model, { chainHops: A.cfg.chainHops || 4, retryAmplification: A.cfg.retryAmplification || 4, repos: A.cfg.repos, boundary: boundaryInput() }) : [];
  const gate = Core.gate({ model, diags, decisions: A.decisions, requirements: A.requirements, ledger: A.ledger, registryErrors: [...A.yamlErrors, ...invariantProblems(model)].map(e => ({ path: e.path, message: e.msg, ...(e.text ? { text: e.text } : {}) })), evidenceHosts: A.cfg.evidenceHosts || [], businessOwners: A.cfg.businessOwners || [], scenarios: A.scenarios, evals: A.evals, acceptance: ov.acceptance || A.acceptance, tokens: A.tokens, minTextSize: (A.cfg.ux && A.cfg.ux.minTextSize) || Core.DEFAULT_MIN_TEXT, contractGaps: contractGaps(), repos: A.cfg.repos, apiContracts: (A.apiContractPaths || []), operations: operationsInput(), domains: domainsInput(), ui: A.ui, uiLibrary: A.uiLibrary || null, testScenarios: (ov.testScenarios || A.testScenarios || []).map(t => ({ ...t.rec, _path: t.path })), features: (A.features || []).map(f => ({ ...f.record, _path: f.path })), proposals: A.proposals, parityScenarios: A.parity || [], workStates: Work.states(A.work || [], A.ledger || []), work: A.work || [], spikes: (A.work || []).filter(i => Work.kindOf(i) === 'spike').map(i => String(i.id)), behaviour: A.behaviourFiles || [], ...Ui.requiredInput(A.cfg) });
  return { model, diags, gate };
}
function recompile() {
  const s = compileState(A.modelText); A.model = s.model; A.diags = s.diags; A.gate = s.gate; A.invariantProblems = invariantProblems(s.model);
  reindex();
  A.drift = A.asbuilt && A.model.elements.size ? Core.driftModels(Core.atLevel(A.model, 'container'), A.asbuilt) : null;
  A.cdrift = A.asbuiltFull && A.model.elements.size ? Core.driftComponents(A.model, A.asbuiltFull) : null;
  A.idrift = A.facts ? Core.interactionDrift(A.model, A.facts) : null; A.areas = A.facts ? Core.codeAreaDrift(A.model, A.facts.files) : null;
  A.intent = A.facts ? Core.intentDrift(A.model, A.facts.intent) : null;
}
async function reloadAll() {
  await loadSettings(); await loadModel(); await loadHealth(); await loadRegistry(); await loadLedger(); await loadDomains(); await loadUi(); await loadAsbuilt(); recompile(); renderAll(); loadTelemetry(); loadRegistries();
}

// ---------------------------------------------------------------- telemetry (Langfuse)
// "Approve this folder's settings": automatic loads never open the dialog; they report needsApproval and these buttons ask on a click.
async function approveSettings() {
  const r = await host.settingsApprove().catch(e => ({ error: 'blocked', message: e.message }));
  if (r && r.error) toast(r.message || 'The settings were not approved.', 'warning');
  await refreshSettingsStatus(); loadTelemetry();
  return !(r && r.error);
}
async function refreshSettingsStatus() {
  A.settingsPending = await host.settingsStatus().then(s => !!s.needsApproval, () => false);
  renderStatus();
}
async function loadTelemetry() {
  if (!A.root || A.tel.loading) return;
  A.tel.loading = true; renderStatus();
  const r = await host.telemetry();
  A.tel.loading = false; refreshSettingsStatus();
  if (r.error) { A.tel = { runs: [], tasks: { spans: [], empty: 0 }, meta: null, error: r, loading: false }; }
  else A.tel = { runs: r.runs, tasks: r.tasks || { spans: [], empty: 0 }, meta: r.meta, error: null, loading: false, needsApproval: !!r.needsApproval };
  renderStatus(); renderSheet(); renderBadges();
  if (['special:build', 'special:improve', 'special:review', 'special:parity'].includes(A.active)) renderSpecial();
  if (A.activity === 'build' || A.activity === 'improve') renderSidebar();
}
setInterval(() => { if (A.root && A.tel.meta && A.tel.meta.source === 'langfuse' && document.visibilityState === 'visible') loadTelemetry(); }, 5 * 60 * 1000);
function designNameFor(name) {
  if (!name || !A.model) return null;
  const e = Core.resolveElement(A.model, name);
  return e ? e.name : null;
}
// what a pipeline's element reference (an elements.json id, or a name) is called in the design; the raw text when it matches nothing
const elementLabel = ref => designNameFor(ref) || ref || '';
// runs → per task (attempts, final outcome) and per design element
function telAgg() {
  const runs = Ledger.pipelineRuns(A.tel.runs);
  const tasks = new Map();
  for (const r of runs.slice().sort((a, b) => a.start - b.start)) {
    if (!r.task) continue;
    const t = tasks.get(r.task) || { task: r.task, element: r.element, runs: [], tokens: 0, cost: 0 };
    t.runs.push(r); t.tokens += r.tokens; t.cost += r.cost; t.element = t.element || r.element; t.final = r.outcome; t.last = r;
    tasks.set(r.task, t);
  }
  const passedTasks = [...tasks.values()].filter(t => t.final === 'passed');
  const byEl = new Map();
  for (const r of runs) {
    const k = designNameFor(r.element) || r.element || '(no element)';
    const e = byEl.get(k) || { element: k, known: !!designNameFor(r.element), runs: 0, failed: 0, tokens: 0, cost: 0, tasks: new Set() };
    e.runs++; e.tokens += r.tokens; e.cost += r.cost; if (['failed', 'error'].includes(r.outcome)) e.failed++; if (r.task) e.tasks.add(r.task);
    byEl.set(k, e);
  }
  const total = Ledger.runTotals(runs);
  const gaps = { noElement: runs.filter(r => !r.element).length, noTask: runs.filter(r => !r.task).length, unknownElement: runs.filter(r => r.element && !designNameFor(r.element)).length };
  return { runs, tasks, passedTasks, byEl, total, gaps, tpp: passedTasks.length ? total.tokens / passedTasks.length : null };
}
function telSuggestions() {
  const { tasks } = telAgg();
  const recorded = new Set(A.ledger.filter(e => e.kind === 'escape' && e.task).map(e => e.task));
  return [...tasks.values()].filter(t => !recorded.has(t.task) && (t.runs.length >= 3 || ['failed', 'error', 'escalated'].includes(t.final)))
    .map(t => ({ ...t, why: t.final === 'escalated' ? 'escalated to a human' : t.runs.length >= 3 ? `${t.runs.length} attempts${t.final === 'passed' ? ' before passing' : ''}` : `last run ${t.final}` }));
}
const money = n => (n >= 100 ? '$' + n.toFixed(0) : n >= 1 ? '$' + n.toFixed(2) : '$' + n.toFixed(3));
function telErrorText(e) {
  if (!e) return '';
  if (e.error === 'not_configured') return 'Langfuse is not configured. Add a "langfuse" block to designc.json.';
  if (e.error === 'unreachable') return `Nothing is listening at ${e.baseUrl}. Langfuse is not running.`;
  if (e.error === 'no_keys') return `Set ${e.env.join(' and ')} in your environment, then refresh.`;
  if (e.needsApproval) return "This folder's designc.json settings are not approved yet, so Langfuse was not contacted.";
  return e.message || e.error;
}

// ---------------------------------------------------------------- monaco setup
function setupMonaco(monaco) {
  monacoRef = monaco;
  monaco.languages.register({ id: 'structurizr', extensions: ['.dsl'] });
  monaco.languages.setMonarchTokensProvider('structurizr', {
    keywords: ['workspace', 'model', 'views', 'person', 'softwareSystem', 'container', 'component', 'properties', 'tags', 'description', 'technology',
      'styles', 'element', 'relationship', 'systemContext', 'systemLandscape', 'include', 'exclude', 'autoLayout', 'deploymentEnvironment', 'deploymentNode',
      'infrastructureNode', 'containerInstance', 'softwareSystemInstance', 'group', 'theme', 'themes', 'this', 'perspectives', 'url', 'dynamic', 'filtered', 'configuration'],
    tokenizer: {
      root: [
        [/\/\/.*$/, 'comment'], [/#.*$/, 'comment'], [/\/\*/, 'comment', '@comment'],
        [/"d\.[\w.]+"/, 'type'],
        [/"DC\d{3}:[^"]*"/, 'string.escape'],
        [/"([^"\\]|\\.)*"/, 'string'],
        [/->/, 'operator'], [/=/, 'operator'], [/[{}]/, '@brackets'],
        [/![\w]+/, 'keyword'],
        [/[A-Za-z_][\w.]*/, { cases: { '@keywords': 'keyword', '@default': 'identifier' } }],
      ],
      comment: [[/[^/*]+/, 'comment'], [/\*\//, 'comment', '@pop'], [/[/*]/, 'comment']],
    },
  });
  monaco.languages.setLanguageConfiguration('structurizr', {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] }, brackets: [['{', '}']],
    autoClosingPairs: [{ open: '{', close: '}' }], surroundingPairs: [{ open: '"', close: '"' }, { open: '{', close: '}' }],
  });
  monaco.languages.register({ id: 'p', extensions: ['.p'] });
  monaco.languages.setMonarchTokensProvider('p', {
    keywords: ['machine', 'spec', 'observes', 'state', 'start', 'hot', 'cold', 'event', 'type', 'var', 'entry', 'exit', 'on', 'do', 'goto', 'send', 'announce',
      'raise', 'new', 'if', 'else', 'while', 'return', 'assert', 'assume', 'test', 'main', 'in', 'module', 'fun', 'this', 'true', 'false', 'format', 'halt', 'defer', 'ignore', 'receive', 'case', 'with'],
    typeKeywords: ['int', 'bool', 'float', 'string', 'machine', 'event', 'seq', 'map', 'set', 'any'],
    tokenizer: { root: [[/\/\/.*$/, 'comment'], [/"([^"\\]|\\.)*"/, 'string'], [/\d+/, 'number'],
      [/[A-Za-z_]\w*/, { cases: { '@keywords': 'keyword', '@typeKeywords': 'type', '@default': 'identifier' } }]] },
  });

  // Completion, hover, markers, definition, rename and quick fixes come from the language server (renderer/lsp-client.js); see lspStart.
  LSPB = LspClient.bindMonaco(monaco, { languages: ['structurizr', 'yaml'], onApplyEdit: applyWorkspaceEdit,
    onShowMessage: (type, text) => toast(text, type === 1 ? 'error' : type === 2 ? 'warning' : 'info') });
  monaco.editor.registerEditorOpener({ openCodeEditor(_source, resource, sel) {
    if (resource.scheme !== 'file') return false;
    let rel; try { rel = decodeURI(resource.path.slice(1)); } catch { return false; }
    openFile(rel, sel ? (sel.startLineNumber || sel.lineNumber) : undefined);
    return true;
  } });

  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  monaco.editor.defineTheme('designc-dark', { base: 'vs-dark', inherit: true, rules: [{ token: 'type', foreground: '7fb8e6' }, { token: 'string.escape', foreground: 'd7ba7d' }], colors: { 'editor.background': '#1e2227' } });
  monaco.editor.defineTheme('designc-light', { base: 'vs', inherit: true, rules: [{ token: 'type', foreground: '2c5aa0', fontStyle: 'bold' }, { token: 'string.escape', foreground: '8a5a00' }], colors: {} });
  const theme = () => monaco.editor.setTheme(dark.matches ? 'designc-dark' : 'designc-light');
  theme(); dark.addEventListener('change', () => { theme(); renderSheet(); });

  editor = monaco.editor.create($('#monaco'), {
    automaticLayout: true, fontFamily: 'Cascadia Code, JetBrains Mono, Consolas, Menlo, DejaVu Sans Mono, monospace', fontSize: 13, lineHeight: 20,
    minimap: { enabled: true, scale: 1 }, renderWhitespace: 'selection', scrollBeyondLastLine: false, tabSize: 2, insertSpaces: true,
    fixedOverflowWidgets: true, lightbulb: { enabled: 'on' }, quickSuggestions: { strings: true, other: true, comments: false },
    suggest: { snippetsPreventQuickSuggestions: false },   // Edit details is a snippet: tags and technology complete while Tab walks its fields
  });
  editor.onDidChangeCursorPosition(e => { A.cursor = e.position; renderStatus(); });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => save());
}
function langFor(path) {
  const x = extOf(path); if (/proj$/.test(x)) return 'xml';
  return { dsl: 'structurizr', yaml: 'yaml', yml: 'yaml', json: 'json', md: 'markdown', p: 'p', cs: 'csharp', fs: 'fsharp', py: 'python', ts: 'typescript', js: 'javascript', sql: 'sql', rego: 'plaintext' }[x] || 'plaintext';
}
function iconFor(path) { const x = extOf(path); if (x === 'cs') return ['cs', 'C#']; if (x === 'fs') return ['fs', 'F#']; if (/proj$/.test(x)) return ['json', '<>']; return x === 'dsl' ? ['dsl', 'C4'] : x === 'yaml' || x === 'yml' ? ['yaml', 'Y'] : x === 'p' ? ['p', 'P'] : x === 'md' ? ['md', 'M'] : x === 'json' || x === 'jsonl' ? ['json', '{}'] : ['', '·']; }

// ---------------------------------------------------------------- tabs & files
async function openFile(path, line) {
  if (!A.buffers.has(path)) {
    let text; try { text = await host.read(path); } catch (e) { toast(`Can't open ${path}: ${e.message}`, 'error'); return; }
    const model = monacoRef.editor.createModel(text, langFor(path), monacoRef.Uri.parse('file:///' + encodeURI(path)));
    const b = { model, dirty: false, disk: text, view: null };
    model.onDidChangeContent(() => onBufferChange(path));
    A.buffers.set(path, b);
  }
  if (!A.tabs.includes(path)) A.tabs.push(path);
  activate(path);
  if (line) revealLine(line);
}
// Which references have a map on disk (A.refMaps), and the data model of each data source (kind data), which goes to the Data
// tab beside the codebase's. A legacy reference's data never does.
async function loadRefMaps() {
  A.refMaps = new Set(); A.refData = {};
  const refs = Dispatch.references(A.cfg.references);
  for (const r of refs && refs.refs ? refs.refs : []) {
    const t = await readText(RefMap.pathOf(r.key));
    if (t == null) continue;
    A.refMaps.add(r.key);
    if (r.kind !== 'data') continue;
    try { const d = JSON.parse(t); if (d && d.schema === RefMap.SCHEMA && d.reference === r.key && RefMap.fits(d, 'data') && d.data) A.refData[r.key] = { kind: 'data', data: d.data }; } catch { /* unreadable: no tables from it */ }
  }
}
// A codebase file, read-only; with `ref` (a designc.json references key) a file of that repo instead.
async function openCode(rel, line, ref) {
  const r = ref ? Dispatch.references(A.cfg.references) : null, refPath = r && r.refs ? (r.refs.find(x => x.key === ref) || {}).path : null;
  if (ref && !refPath) { toast(`${ref} is not a references key in designc.json.`, 'error'); return; }
  const id = ref ? `code:@${ref}/${rel}` : 'code:' + rel;
  if (!A.buffers.has(id)) {
    let text; try { text = await host.readCode(ref ? refPath : A.cfg.codebase, rel); } catch (e) { toast(`Can't open ${rel}: ${e.message}`, 'error'); return; }
    const model = monacoRef.editor.createModel(text, langFor(rel), monacoRef.Uri.parse('code:///' + encodeURI(ref ? `@${ref}/${rel}` : rel)));
    A.buffers.set(id, { model, dirty: false, disk: text, view: null, ro: true });
  }
  if (!A.tabs.includes(id)) A.tabs.push(id);
  activate(id); if (line) revealLine(line);
}
// Open the Canvas with the element or relationship on a model line selected, so its findings and properties are edited in
// the inspector instead of in DSL text. No line (or a canvas that cannot mount) falls back to the DSL.
// "Write the check": Grill-me reads the decision and the model and drafts the script; the person approves it in the panel.
function writeCheckFor(id) {
  if (AG.busy) return toast('The agent is still answering. Stop it or wait, then try again.', 'error');
  toDesign();
  toggleAgent(true);
  send(`Decision ${id} has a check that is still a TODO. Read the decision and the model, then use write_check to draft the script it describes. Keep it read-only and make it fail with a clear reason.`, ['shape-model']);
}
function revealInCanvas(line, file) {
  if (modelSpans()) return openFile(file || A.cfg.model, line || undefined);
  if (!line || typeof DesigncCanvas === 'undefined' || !DesigncCanvas.canvas) return openFile(A.cfg.model, line || undefined);
  openSpecial('special:canvas');
  setTimeout(() => { if (A.canvasApi) A.canvasApi.selectLine(line); else openFile(A.cfg.model, line); }, 0);
}
function openSpecial(id) { if (!A.tabs.includes(id)) A.tabs.push(id); activate(id); }
function activate(id) {
  const prev = A.active && A.buffers.get(A.active);
  if (prev && editor) prev.view = editor.saveViewState();
  A.active = id;
  const isFile = id && !id.startsWith('special:');
  $('#monaco').style.visibility = isFile ? 'visible' : 'hidden';
  $('#special').style.display = !id || isFile ? 'none' : id === 'special:canvas' ? 'grid' : 'block'; // the canvas lays out as a grid (.dcv)
  $('#welcome').style.display = id ? 'none' : 'block';
  if (isFile) { const b = A.buffers.get(id); editor.updateOptions({ readOnly: !!b.ro }); editor.setModel(b.model); if (b.view) editor.restoreViewState(b.view); editor.focus(); }
  else if (id) renderSpecial();
  else renderWelcome();
  renderTabs(); renderCrumbs(); renderStatus(); renderSheet(); if (A.activity === 'explorer') renderSidebar();
}
function revealLine(line) {
  if (!editor) return;
  editor.revealLineInCenter(line); editor.setPosition({ lineNumber: line, column: 1 });
  editor.setSelection(new monacoRef.Selection(line, 1, line, editor.getModel().getLineMaxColumn(line))); editor.focus();
}
async function closeTab(id) {
  const b = A.buffers.get(id);
  if (b && b.dirty) {
    if (!confirm(`${id} has unsaved changes. Close it and lose them?`)) return;
  }
  A.tabs = A.tabs.filter(t => t !== id);
  if (b) { b.model.dispose(); A.buffers.delete(id); if (id === A.cfg.model) { await loadModel(); recompile(); } else if (isRegPath(id)) { await loadRegistry(); recompile(); } }
  if (id === 'special:canvas' && A.canvasApi) { A.canvasApi.destroy(); A.canvasApi = null; }
  activate(A.active === id ? A.tabs[A.tabs.length - 1] || null : A.active);
  renderAll();
}
async function save(id = A.active) {
  if (id === 'special:canvas') id = A.cfg.model;   // the canvas edits the model buffer
  if (typeof playBlocksSave === 'function' && playBlocksSave(id)) return;   // Play: edits stay in the sandbox
  const b = A.buffers.get(id); if (!b || b.ro) return;
  const text = b.model.getValue();
  try { await host.write(id, text); b.dirty = false; b.disk = text; renderTabs(); if (LSP) LSP.conn.notify('textDocument/didSave', { textDocument: { uri: LspClient.uriOf(LSP.rootUri, id) } }); } catch (e) { toast(`Couldn't save ${id}: ${e.message}`, 'error'); }
}
const recompileSoon = debounce(() => { recompile(); renderAll({ keepEditor: true }); }, 200);
const registrySoon = debounce(async () => { await loadRegistry(); recompile(); renderAll({ keepEditor: true }); }, 250);
const settingsSoon = debounce(async () => { await loadSettings(); await loadModel(); recompile(); renderAll({ keepEditor: true }); }, 300);
function onBufferChange(path) {
  const b = A.buffers.get(path); if (!b) return;
  const dirty = b.model.getValue() !== b.disk;
  if (dirty !== b.dirty) { b.dirty = dirty; renderTabs(); }
  if (path === A.cfg.model) { A.modelText = b.model.getValue(); recompileSoon(); }
  else if (Core.modelFiles([path], A.cfg.model).length) { (A.modelFiles = A.modelFiles || {})[path] = b.model.getValue(); recompileSoon(); }
  else if (isRegPath(path)) registrySoon();
  else if (path === 'designc.json') settingsSoon();
}
async function onDiskChanged(paths) {
  if (LSP && paths.length) LSP.conn.notify('workspace/didChangeWatchedFiles', { changes: paths.map(p => ({ uri: LspClient.uriOf(LSP.rootUri, p), type: 2 })) });
  for (const p of paths) {
    const b = A.buffers.get(p);
    if (b && !b.dirty) { try { const t = await host.read(p); if (t !== b.model.getValue()) { b.disk = t; b.model.setValue(t); b.dirty = false; } } catch { /* deleted */ } }
  }
  const any = pre => paths.some(p => p === pre || p.startsWith(pre + '/'));
  if (paths.length) A.tree = await host.tree();
  if (typeof mockupChanged === 'function' && any('mockups')) mockupChanged(paths);
  if (paths.includes('designc.json')) { await loadSettings(); loadTelemetry(); gatherReadiness(); }
  if (any('telemetry')) loadTelemetry();
  if (paths.some(p => (p === A.cfg.model || Core.modelFiles([p], A.cfg.model).length) && !(A.buffers.get(p) || {}).dirty)) await loadModel();
  if (REG_DIRS.some(any) || any('factory') || any('work') || any('inbox') || any('verdicts') || any('procedures') || any('study') || any('parity') || any('test-scenarios') || any('domain') || any('behaviour') || any('ui') || any('features') || any(Invariants.FILE)) await loadRegistry();
  if (any('landings')) await loadLandings();
  if (any('changes') && typeof gitRefresh === 'function') gitRefresh();
  if (any('ledger')) { await loadLedger(); await loadDomains(); await loadUi(); }
  if (any('asbuilt')) await loadAsbuilt();
  recompile(); renderAll({ keepEditor: true });
}

// ---------------------------------------------------------------- language server (lsp/server.js, forked by main.js over Node IPC)
// All LSP logic is in renderer/lsp-client.js; this is wiring: start/stop per folder, applying the edits the server returns, and toasts.
async function lspStart() {
  if (!LSPB) return;
  let conn = null;
  try {
    const r = await host.lspStart(); if (!r || r.error) return;
    const off = [];
    conn = LspClient.connection({ send: host.lspSend, subscribe: fn => { const u = host.onLsp(fn); off.push(u); return u; } });
    off.push(host.onLspExit(code => lspDied(conn, `exit code ${code}`)));
    LSP = { conn, rootUri: r.rootUri, off };
    const init = await conn.request('initialize', LspClient.initializeParams(r.rootUri, A.root && A.root.name));
    if (LSP && LSP.conn === conn) { conn.notify('initialized', {}); LSPB.attach(conn, r.rootUri, init); }
  } catch (e) { if (conn) lspDied(conn, e.message); }
}
function lspDied(conn, why) {
  if (!LSP || LSP.conn !== conn) return;
  lspStop();
  toast(`The designc language server stopped (${why}). Editor hover, completion and markers are off until the folder is reopened; Problems still works.`, 'warning');
}
function lspStop() {
  const l = LSP; LSP = null;
  if (LSPB) LSPB.detach();
  if (l) { l.conn.dispose(); for (const o of l.off) if (typeof o === 'function') o(); }
  host.lspStop();
}
// Applies a WorkspaceEdit from the server (rename, quick fix, Record a decision): open buffers by undoable edit, closed files by write.
async function applyWorkspaceEdit(edit) {
  const fail = msg => { toast(msg, 'error'); return { ok: false, error: msg }; };
  if (!LSP) return fail('The language server is not running');
  const targets = LspClient.editTargets(edit, u => LspClient.relOfUri(LSP.rootUri, u));
  if (targets.error) return fail(targets.error);
  for (const t of targets) {
    const b = A.buffers.get(t.rel);
    if (b && !t.create && t.version != null && t.version !== b.model.getVersionId()) return fail('The file changed while the edit was computed; try again');
    if (t.create && await host.exists(t.rel)) return fail(`${t.rel} already exists`);
  }
  const written = [], open = [];
  try {
    for (const t of targets) {
      const b = A.buffers.get(t.rel);
      if (b && !t.create) {
        b.model.pushEditOperations([], t.edits.map(e => ({ range: LspClient.toMonacoRange(e.range), text: e.newText })), () => null);
        open.push(t.rel);
      } else {
        const base = t.create ? '' : await host.read(t.rel);
        await host.write(t.rel, LspClient.applyTextEdits(base, t.edits)); written.push(t.rel);
      }
    }
  } catch (e) { return fail(`Couldn't apply the edit: ${e.message}`); }
  if (written.length) await onDiskChanged(written);
  if (targets.length === 1 && targets[0].create) {
    const text = LspClient.applyTextEdits('', targets[0].edits), todo = text.split('\n').findIndex(l => l.includes('TODO'));
    await openFile(targets[0].rel, todo >= 0 ? todo + 1 : 1);
  }
  toast(`Edited ${open.length} open file(s) (save to keep) and wrote ${written.length} file(s): ${[...open, ...written].join(', ')}`, 'info');
  return { ok: true };
}

// ---------------------------------------------------------------- registry actions
async function createAndOpen(path, text, selectLine) { await host.write(path, text); A.tree = await host.tree(); await openFile(path, selectLine); await loadRegistry(); recompile(); renderAll({ keepEditor: true }); }
const yamlList = a => `[${(a || []).map(x => /[:,\[\]{}#&*!|>'"%@`]/.test(x) ? JSON.stringify(x) : x).join(', ')}]`;
const yamlStr = s => JSON.stringify(String(s || ''));
async function recordDecision({ finding, statement = '', effect = 'fix', binds, resolves, checks = [], rationale = '', kind = 'technical', relies_on = [], informed_by = [], open = true, idFrom, work, item, status } = {}) {
  if (!A.root) return;
  const { id, path, text } = Decisions.draft({ finding, statement, effect, binds, resolves, checks, rationale, kind, relies_on, informed_by, idFrom, work, item, status }, A.decisions.map(d => d.id));
  if (open) await createAndOpen(path, text, statement ? null : 8);
  else { await host.write(path, text); A.tree = await host.tree(); await loadRegistry(); }
  return { id, path };
}
// A pipeline names elements by elements.json id; a decision binds by name. Asks first, like newDecision.
async function answerNeedsDecision(n) {
  if (!n) return;
  const statement = await askText(`What was decided for ${n.id}? (leave blank to fill in later)`); if (statement == null) return;
  const check = await askCheck(); if (check == null) return;
  const el = n.element && A.model ? Core.resolveElement(A.model, String(n.element)) : null;
  const r = await recordDecision({ statement: statement.trim(), binds: el ? [el.name] : n.element ? [String(n.element)] : [], resolves: [], checks: check ? [check] : [],
    rationale: `Pipeline asked (${n.id}): ${n.question}` });
  if (r && r.id) await recordEvent('needs_decision_resolved', { id: n.id, decision: r.id });
  return r;
}
// The options a pipeline offered with a needs-decision, each with a Choose button (the recommended one tagged).
function ndOptionsHtml(id) {
  const nd = A.ledger.find(x => x.kind === 'needs_decision' && x.id === id);
  const { options, recommended } = Ledger.ndOptions(nd);
  return options.map(o => `<div class="l2"><button class="lnk" data-ndopt="${esc(id)}" data-opt="${esc(o.id)}">Choose ${esc(o.id)}</button> ${esc(o.summary)}${o.id === recommended ? ' <span class="tag pass">recommended</span>' : ''}${o.consequence ? ` <span class="desc">${esc(o.consequence)}</span>` : ''}</div>`).join('');
}
// How a resolved needs-decision was answered, for the rows that show it.
function ndAnswerText(r) {
  if (!r) return '';
  return [r.option ? `chose ${r.option}` : '', r.decision ? `answered by ${r.decision}` : '', r.note ? `"${r.note}"` : '', r.by ? `by ${r.by}` : ''].filter(Boolean).join(', ') || 'resolved';
}
// A person picks one of the options the pipeline offered; the note travels with it to the agent that asked.
async function chooseNdOption(id, opt) {
  const nd = A.ledger.find(x => x.kind === 'needs_decision' && x.id === id);
  const o = Ledger.ndOptions(nd).options.find(x => x.id === opt); if (!o) return;
  const note = await askText(`${id}: choose ${o.id}, ${o.summary}${o.consequence ? ` (${o.consequence})` : ''}. Anything the agent should know? (optional)`); if (note == null) return;
  await recordEvent('needs_decision_resolved', { id, payload: { option: o.id, ...(note.trim() ? { note: note.trim() } : {}) } });
  toast(`${id}: chose ${o.id}. Resume the run to continue.`);
}
async function resolveNd(id) {
  const note = await askText(`${id}: what should the agent know? It reads this when the run resumes. (optional)`); if (note == null) return;
  await recordEvent('needs_decision_resolved', { id, ...(note.trim() ? { payload: { note: note.trim() } } : {}) });
}
// A bound fix decision needs a passing check, so ask for the command now; blank leaves a TODO, Cancel is null.
async function askCheck() {
  let why = '', value = '';
  for (;;) {
    const c = await askText(`${why}What command proves it? It runs in ${A.root.name} and exits 0 when the decision holds. (leave blank to fill in later)`, value);
    if (c == null || !c.trim()) return c == null ? null : '';
    const problem = Policy.checkProblem(c);
    if (!problem) return c.trim();
    why = `${problem} `; value = c;
  }
}
// The + on Decisions and Record decision on a problem ask first, so a stray click creates nothing.
async function newDecision() {
  const statement = await askText('What was decided? (leave blank to fill in later)'); if (statement == null) return;
  return recordDecision({ statement: statement.trim() });
}
async function decisionForFinding(f) {
  if (!f) return;
  const statement = await askText(`${f.code} on ${f.loc.label}: ${f.msg.replace(/\.?$/, '.')} What was decided? (leave blank to fill in later)`); if (statement == null) return;
  return recordDecision({ finding: f, statement: statement.trim() });
}
// Record for all n: one dialog, one decision per ticked element, each written by recordDecision (same format, same write path). The
// person writes every reason; nothing is drafted for them. Resolves to the ids written, or null on Cancel.
function askBatch(f, entries) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox'; el.dataset.batch = '';
    const rows = entries.map((e, i) => `<div class="batchrow" style="display:flex;gap:6px;align-items:center;margin:4px 0"><input type="checkbox" data-bchk="${i}" checked aria-label="Record for ${esc(e.label)}"><span style="min-width:30%">${esc(e.label)}</span><input data-bbecause="${i}" placeholder="because" spellcheck="false" style="flex:1"></div>`).join('');
    el.innerHTML = `<div class="askcard" style="width:620px"><label>${esc(f.code)} fires on ${entries.length} elements: ${esc(f.msg.replace(/\.?$/, '.'))} What was decided? (leave blank to fill in later)</label><input data-btitle spellcheck="false" placeholder="What was decided"><label style="margin-top:8px">Because (fills the rows you have not edited)</label><input data-bshared spellcheck="false"><div class="checklist" style="max-height:40vh;overflow:auto;margin-top:6px">${rows}</div><div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn primary" data-ask="ok"></button></div></div>`;
    const q = s => el.querySelector(s), checks = [...el.querySelectorAll('[data-bchk]')], becauses = [...el.querySelectorAll('[data-bbecause]')], edited = new Set(), ok = q('[data-ask=ok]');
    const ticked = () => entries.map((e, i) => ({ ...e, because: becauses[i].value.trim(), on: checks[i].checked })).filter(e => e.on);
    const refresh = () => { const n = ticked().length; ok.textContent = `Record ${n} decision${n === 1 ? '' : 's'}`; ok.disabled = !n; };
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('input', e => {
      if (e.target.matches('[data-bshared]')) becauses.forEach((b, i) => { if (!edited.has(i)) b.value = e.target.value; });
      else if (e.target.matches('[data-bbecause]')) edited.add(+e.target.dataset.bbecause);
    });
    el.addEventListener('change', refresh);
    el.addEventListener('click', async e => {
      const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation();
      if (b.dataset.ask === 'no') return done(null);
      ok.disabled = true;
      const picked = ticked(), statement = q('[data-btitle]').value.trim(), ids = [];
      for (const p of picked) { const r = await recordDecision({ finding: p.finding, statement, rationale: p.because, open: false }); if (r) ids.push(r.id); }
      done(ids);
    });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); refresh(); q('[data-btitle]').focus();
  });
}
async function decisionsForFindings(f, gate) {
  const entries = Decisions.batchFor(gate || A.gate, { finding: f }, { decisions: A.decisions });
  if (entries.length < 2) return;
  const ids = await askBatch(f, entries);
  if (ids && ids.length) toast(`Recorded ${plural(ids.length, 'decision')} for ${f.code}.`);
  return ids;
}
// The model covers these: retire the technical fix/build decisions and keep each rationale as d.why on its bound elements that have none.
// Nothing is written until the person confirms; the dialog shows exactly what will be.
function askCovers(list, status) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox'; el.dataset.covers = '';
    const rows = list.map((d, i) => { const st = status(d); return `<div class="batchrow" data-crow="${esc(d.id)}" data-creason="${st.reason}" style="margin:6px 0"><label style="display:flex;gap:6px;align-items:flex-start"><input type="checkbox" data-cchk="${i}" ${st.covered ? 'checked' : ''} aria-label="Retire ${esc(d.id)}"><span><b>${esc(d.id)}</b> ${esc(d.statement || 'No statement')}<br><span class="note">${(d.binds || []).length ? 'binds ' + esc((d.binds || []).join(', ')) : 'binds nothing'}</span><br><span class="note" data-cwhy>${st.covered ? 'Verified: ' : 'Not verified: '}${esc(st.detail)}</span></span></label>${st.reason === 'todo_check' ? `<button type="button" class="lnk" data-cmove="${esc(d.id)}" title="The agent proposes where the TODO check belongs in the model; you approve it">Move to the model</button>` : ''}</div>`; }).join('');
    const nOk = list.filter(d => status(d).covered).length;
    el.innerHTML = `<div class="askcard" style="width:680px"><label>These decisions may only repeat what the model and its rules already say. Checked: the model no longer raises what each one fixed, its work item is done, and it carries no old TODO check. ${nOk} of ${list.length} pass. Ticked: the model no longer raises what they fixed. Unticked: see the reason; tick only if you are sure. Retiring one stops it counting; its file stays as the record. Its reason is kept as d.why on each element it binds, unless that element already has one.</label><div class="checklist" style="max-height:34vh;overflow:auto;margin-top:6px">${rows}</div><label style="margin-top:8px">What will be written</label><div data-cplan class="note" style="max-height:20vh;overflow:auto"></div><div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn primary" data-ask="ok"></button></div></div>`;
    const q = s => el.querySelector(s), checks = [...el.querySelectorAll('[data-cchk]')], ok = q('[data-ask=ok]');
    const picked = () => list.filter((d, i) => checks[i].checked);
    const refresh = () => {
      const p = picked(), pl = planCovers(p);
      ok.textContent = `Retire ${p.length} decision${p.length === 1 ? '' : 's'}`; ok.disabled = !p.length;
      q('[data-cplan]').innerHTML = `<div>Retire ${plural(p.length, 'decision')}.</div>` + pl.writes.map(w => `<div data-cwrite>d.why on <b>${esc(w.element)}</b>: ${esc(w.text)}</div>`).join('') + pl.kept.map(k => `<div data-ckept>${esc(k.element)} already has d.why: kept (${esc(k.decision)})</div>`).join('');
    };
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('change', refresh);
    el.addEventListener('click', e => { const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation(); done(b.dataset.ask === 'no' ? null : picked()); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); refresh(); ok.focus();
  });
}
const elementByName = name => A.model && [...A.model.elements.values()].find(x => x.name === name);
const planCovers = picked => Decisions.planWhy(picked, name => { const e = elementByName(name); return !e || (e.props['d.why'] != null && String(e.props['d.why']).trim() !== ''); });
const coverOf = d => Decisions.coverStatus(d, { diags: A.diags, workStates: Work.states(A.work || [], A.ledger || []) });
async function modelCovers() {
  const list = Decisions.coverable(A.decisions);
  if (!list.length) return toast('No technical fix or build decisions are left to retire.', 'info');
  const picked = await askCovers(list, coverOf); if (!picked || !picked.length) return;
  const pl = planCovers(picked), dsl = DesigncCanvas.dsl;
  // Model first, in one write: the elements with the latest line first so earlier edits do not move later ones.
  let text = A.modelText, wrote = 0;
  const targets = pl.writes.map(w => ({ w, el: elementByName(w.element) })).filter(x => x.el).sort((a, b) => b.el.line - a.el.line);
  for (const { w, el } of targets) {
    try { text = dsl.setProperty(text, { kind: 'element', ref: el.ident || { line: el.line, name: el.name } }, 'd.why', w.text).text; wrote++; } catch { /* element not editable here: the decision still retires, the model is left as it was */ }
  }
  if (wrote) { mmWrite(text, 'Keep decision reasons as d.why'); await save(A.cfg.model); }
  for (const d of picked) { const cur = A.decisions.find(x => x.id === d.id) || d; await editYaml(cur._path, t => setField(t, 'status', 'retired')); }
  toast(`Retired ${plural(picked.length, 'decision')}; wrote d.why on ${plural(wrote, 'element')}${pl.kept.length ? `, kept ${pl.kept.length} that already had one` : ''}.`);
}
// What the decision answering a finding is waiting for, in Problems.
function decisionNote(d) {
  if (d.effect === 'accept') return d.status === 'bound' ? `Accepted by ${d.id}` : `Accept decision ${d.id} is ${d.status || 'minted'}: bind it`;
  if (d.effect === 'build') {
    if (d.status !== 'bound') return `Build decision ${d.id} is ${d.status || 'minted'}: bind it`;
    const st = Work.states(A.work || [], A.ledger || [])[d.work];
    return st == null ? `Build decision ${d.id}: work item ${d.work || '(none)'} is missing` : st === 'done' ? `Build decision ${d.id}: ${d.work} is built, the model still raises it` : `Building in ${d.work} (${st}) by ${d.id}`;
  }
  return `Fix decision ${d.id} (${d.status || 'minted'}): goes when the model changes`;
}
// Writes a technical accept decision that relies on a business decision, drafting that one if asked. Nothing is
// bound here: the business decision still needs evidence, and a person binds both.
async function acceptRisk(f) {
  if (!f) return;
  const why = await askText(`${f.code} on ${f.loc.label}: ${f.msg.replace(/\.?$/, '.')}\n\nWhy is it acceptable to keep this risk?`); if (why == null) return;
  if (!why.trim()) { toast('Nothing was recorded: say why the risk is acceptable, that becomes the decision.', 'warning'); return; }
  const biz = A.decisions.filter(d => d.kind === 'business' && d.status !== 'superseded');
  const pick = await askChoice('Which business decision does this rely on? An accepted risk needs one, bound by a person with evidence.',
    [...biz.map(d => ({ value: d.id, label: `${d.id} (${d.status}): ${trunc(d.statement || 'no statement', 60)}` })), { value: '', label: 'Draft a new business decision', primary: !biz.length }]);
  if (pick == null) return;
  const rationale = `Accepts ${f.code} on ${f.loc.label}: ${f.msg}`;
  const b = pick ? null : await recordDecision({ kind: 'business', effect: 'accept', statement: why.trim(), binds: [], resolves: [], rationale, open: false });
  const t = await recordDecision({ finding: f, effect: 'accept', statement: why.trim(), relies_on: [pick || b.id], rationale, idFrom: `accept ${f.code} ${(f.loc.names || [])[0] || ''}`, open: !b });
  if (b) { await openFile(b.path); renderAll({ keepEditor: true }); toast(`Drafted ${b.id} and ${t.id}. Add evidence to ${b.id}, then bind both.`); }
}
// Human only. Acknowledges a finding the code has to answer: a decision with effect build, linked to a work item. The
// decision still has to be bound, and it stops covering the finding once the item is done (a claim is not evidence).
async function buildIt(f) {
  if (!f) return;
  const open = (A.work || []).filter(i => Work.states([i], A.ledger || [])[i.id] !== 'done');
  const pick = await askChoice(`${f.code} on ${f.loc.label} needs a code change. Which work item builds it?`,
    [...open.map(i => ({ value: i.id, label: `${i.id}: ${trunc(String(i.title || ''), 60)}` })), { value: '', label: 'New work item', primary: !open.length }]);
  if (pick == null) return;
  let id = pick;
  if (!id) {
    const title = await askText('What is this work? (a short title)', `Fix ${f.code} on ${f.loc.label}`); if (title == null) return;
    id = Core.slugId(`W ${title}`.trim(), new Set((A.work || []).map(i => i.id)));
    const els = (f.loc.names || []).slice(0, 1);
    const text = WORK_TEMPLATE(id).replace('title: ""', `title: ${yamlStr(title.trim())}`).replace('elements: []', `elements: ${JSON.stringify(els)}`);
    await host.write(`work/${id}.yaml`, text); A.tree = await host.tree(); await loadWork();
  }
  const r = await recordDecision({ finding: f, effect: 'build', work: id, statement: `Build the change for ${f.code} on ${f.loc.label} in ${id}`,
    rationale: `Acknowledges ${f.code} on ${f.loc.label}: ${f.msg}`, idFrom: `build ${f.code} ${(f.loc.names || [])[0] || ''}`, open: false });
  await loadRegistry(); recompile(); renderAll({ keepEditor: true });
  toast(`Recorded ${r.id}, linked to ${id}. Bind it to stop the finding blocking while the work is open; finish ${id} with its requirement and gate.`);
}
// A proposal made by mistake can go while nobody has acted on it; a bound, rejected or superseded one stays as the record.
const propDeletable = p => !!p._path && ['minted', 'checked', undefined].includes(p.status);
// Human only, from the Explorer, the Decisions list and the Proposals lists. The ledger and handovers are refused by the main process as well.
async function deleteFile(path, note = '') {
  if (/^(ledger|handovers)\//.test(path)) { toast(`${path} cannot be deleted: the ledger is append-only and handovers are frozen.`, 'warning'); return; }
  const b = A.buffers.get(path);
  if (!confirm(`Delete ${path}?${b && b.dirty ? ' It has unsaved changes.' : ''} Git history keeps it if it was committed.${note}`)) return;
  if (typeof AG !== 'undefined') AG.approved.set(path, Date.now() + 2000);
  try { await host.remove(path); } catch (err) { toast(`${path} was not deleted: ${err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error'); return; }
  if (b) { b.model.dispose(); A.buffers.delete(path); }
  A.tabs = A.tabs.filter(t => t !== path); if (A.active === path) activate(A.tabs[A.tabs.length - 1] || null);
  A.tree = await host.tree();
  if (path === A.cfg.model) await loadModel(); else await loadRegistry();
  recompile(); renderAll({ keepEditor: A.active !== null }); toast(`Deleted ${path}.`);
}
// Remove (F2b): one approval card holds the removal and every dependent change (renderer/remove-plan.js), each as a diff or "Delete <path>".
// The texts are read fresh each time (an open buffer counts), so Approve plans again and refuses to write if anything changed since the card.
async function removeCtx(extra = {}) {
  const texts = {}, modelPath = A.cfg.model;
  texts[modelPath] = textOf(modelPath) ?? await readText(modelPath) ?? '';
  for (const dir of RemovePlan.DIRS) {
    let files = []; try { files = await host.list(dir, ['.yaml', '.yml']); } catch { /* no such folder */ }
    for (const f of files) texts[f.path] = textOf(f.path) ?? f.text;
  }
  return { texts, modelPath, model: Core.parse(texts[modelPath]), yamlLoad: jsyaml.load, ...extra };
}
// Returns {plan} or null (nothing to remove, or a toast said why). `choice` is an element's 'delete' | 'repoint'.
async function proposeRemove(target, { choice, cardOnly = false } = {}) {
  const plan = RemovePlan.plan(target, await removeCtx({ choice }));
  if (plan.error) { toast(plan.error, 'warning'); return null; }
  if (cardOnly && !plan.dependents) return { plan, done: null };
  const preview = plan.changes.map(c => c.after === null ? `<div class="diffhead">Delete ${esc(c.path)}</div>` : `<div class="diffhead">${esc(c.path)}</div>${diffHTML(...croppedDiff(c.before, c.after))}`).join('');
  const done = proposeCard('remove', { title: plan.title, detail: plan.detail, preview, apply: async () => {
    const now = RemovePlan.plan(target, await removeCtx({ choice }));
    if (now.error || JSON.stringify(now.changes) !== JSON.stringify(plan.changes)) throw new Error('The files changed since this card was made. Nothing was written; remove it again.');
    for (const c of plan.changes) {
      AG.approved.set(c.path, Date.now() + 2000);
      const b = A.buffers.get(c.path);
      if (c.after === null) {
        await host.remove(c.path);
        if (b) { b.model.dispose(); A.buffers.delete(c.path); }
        A.tabs = A.tabs.filter(t => t !== c.path); if (A.active === c.path) activate(A.tabs[A.tabs.length - 1] || null);
      } else {
        await host.write(c.path, c.after);
        if (b) { b.disk = c.after; if (b.model.getValue() !== c.after) b.model.setValue(c.after); b.dirty = false; }
      }
    }
    A.tree = await host.tree(); await loadModel(); await loadRegistry(); recompile(); renderAll({ keepEditor: A.active !== null });
    return `Removed: ${plan.title.replace(/^Remove /, '')} (${plural(plan.changes.length, 'file')} changed).`;
  } });
  return { plan, done };
}
const deleteRequirement = r => r && proposeRemove({ kind: 'requirement', id: String(r.id) });
const removeRecord = (kind, id) => proposeRemove({ kind, id: String(id) });
// The canvas hands its Delete here. With dependents it asks the one question that needs asking, then shows the card; without, null leaves the direct edit.
async function removeElementCard(ref) {
  const ctx = await removeCtx(), id = ref.ident || [...ctx.model.elements.values()].find(e => e.line === ref.line && e.name === ref.name)?.id;
  if (!id || !ctx.model.elements.has(id)) return null;
  const ask = RemovePlan.choiceFor({ kind: 'element', id }, ctx);
  let choice;
  if (ask) {
    choice = await askChoice(`${ask.count} acceptance criteria or quality scenarios sit on ${ctx.model.elements.get(id).name}`, [{ label: 'Delete them', value: 'delete', primary: true }, { label: `Re-point them to ${ask.parent}`, value: 'repoint' }, { label: 'Cancel', value: null }]);
    if (!choice) return { handled: true, done: Promise.resolve(false) };
  }
  const r = await proposeRemove({ kind: 'element', id }, { choice, cardOnly: true });
  if (!r) return { handled: true, done: Promise.resolve(false) };
  return r.done ? { handled: true, done: r.done.then(x => x != null) } : null;
}
// Human only, like bindDecision: a bound decision made by mistake stops counting, and its file stays as the record.
async function supersedeDecision(d) {
  const relying = A.decisions.filter(x => (x.relies_on || []).includes(d.id)).map(x => x.id);
  if (!confirm(`Supersede ${d.id}? It stops counting in the gate, and anything it answered counts as unanswered again.${relying.length ? `\n\n${relying.join(', ')} ${relying.length === 1 ? 'relies' : 'rely'} on it and will block until changed.` : ''}`)) return;
  await editYaml(d._path, t => setField(t, 'status', 'superseded     # minted | checked | bound | superseded'));
  await loadRegistry(); recompile(); renderAll({ keepEditor: true }); toast(`${d.id} is superseded.`);
}
async function newRequirement() {
  const id = (await askText('Jira key for the requirement', 'DEMO-')) || ''; if (!id.trim() || id.trim() === 'DEMO-') return;
  await createAndOpen(`requirements/${id.trim()}.yaml`, `id: ${id.trim()}\ntitle: TODO\nsource: ""\nversion: 1\nelements: []\n`, 2);
}
// Requirement import (slice 36): a folder of exported pages becomes requirements/*.yaml stubs. Only id, title,
// source and version are written; page text never reaches the registry. A changed page needs the person's yes.
function importReview(plan, skipped, dir) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    const row = i => `<div class="item"><div class="l1"><span class="id">${esc(i.id || i.file)}</span><span class="tag ${i.status === 'invalid' ? 'open' : ''}">${esc(i.status)}</span></div>`
      + `<div class="l2">${esc(i.status === 'invalid' ? i.problems.join(' ') : `${i.title}${i.status === 'changed' ? ` (version ${i.from} to ${i.version}: bound business decisions will need re-binding)` : ''}`)}</div></div>`;
    const s = plan.summary;
    const um = plan.unmappedNames ? `<div class="hint">${esc(`${plan.unmappedNames} unmapped label or component name${plan.unmappedNames === 1 ? '' : 's'}: kept as they are under jira: (add them to jira-mapping.yaml to map them).`)}</div>` : '';
    const sk = skipped.length ? `<div class="hint">Skipped: ${esc(skipped.map(k => `${k.name} (${k.reason})`).join(', '))}</div>` : '';
    el.innerHTML = `<div class="askcard" style="width:620px"><label>${esc(`${s.new} new, ${s.changed} changed, ${s.unchanged} unchanged, ${s.invalid} not importable.`)}</label>${dir ? `<div class="hint">From ${esc(dir)}</div>` : ''}`
      + `<div style="max-height:46vh;overflow:auto">${plan.items.filter(i => i.status !== 'unchanged').map(row).join('') || '<div class="hint">Nothing to import.</div>'}</div>${um}${sk}`
      + `<div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn" data-go="pick">Another folder…</button>`
      + (s.changed ? `<button type="button" class="btn" data-go="new" ${s.new ? '' : 'disabled'}>Import ${s.new} new only</button>` : '')
      + `<button type="button" class="btn primary" data-go="all" ${s.new + s.changed ? '' : 'disabled'}>${s.changed ? `Import ${s.new} new and update ${s.changed}` : `Import ${s.new} new`}</button></div></div>`;
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('click', e => { const b = e.target.closest('[data-go],[data-ask]'); if (!b || b.disabled) return; e.stopPropagation(); done(b.dataset.go || null); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    document.body.appendChild(el); el.querySelector('.primary').focus();
  });
}
// jira-mapping.yaml in the registry root; missing, empty or unreadable means "map nothing" (never an error).
async function loadJiraMapping() {
  const t = await readText('jira-mapping.yaml'); if (t == null) return null;
  try { return jsyaml.load(t) || null; } catch { return null; }
}
// Import a Gherkin .feature file as test scenarios (by: qa) for one requirement the person picks. A review card, then written.
async function importFeature() {
  if (!A.requirements.length) return toast('There are no requirements yet. Import or add one first.', 'warning');
  const id = await askChoice('Which requirement do these scenarios prove?', A.requirements.map(r => ({ label: `${r.id} ${trunc(r.title || '', 40)}`, value: r.id })));
  if (!id) return;
  const input = document.createElement('input'); input.type = 'file'; input.accept = '.feature,.txt';
  const file = await new Promise(res => { input.addEventListener('change', () => res(input.files[0] || null)); input.addEventListener('cancel', () => res(null)); input.click(); });
  if (!file) return;
  const parsed = FeatureImport.parse(await file.text());
  const req = A.requirements.find(r => r.id === id);
  const built = parsed.scenarios.length ? testScenarioFiles(req, parsed.scenarios, 'qa', false) : { files: [] };
  if (built.error) return toast(built.error, 'warning');
  const ok = await new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    el.innerHTML = `<div class="askcard" style="width:620px"><label>${esc(`${plural(built.files.length, 'scenario')} from ${file.name} for ${id}; ${parsed.skipped.length} not imported.`)}</label>`
      + `<div style="max-height:46vh;overflow:auto">${built.files.map(f => `<div class="diffhead">${esc(f.path)}</div><pre class="yamlprev">${esc(f.text)}</pre>`).join('') || '<div class="hint">Nothing to import.</div>'}`
      + `${parsed.skipped.map(k => `<div class="hint">Line ${k.line}: ${esc(k.what)}</div>`).join('')}</div>`
      + `<div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn primary" data-go="1" ${built.files.length ? '' : 'disabled'}>Write ${plural(built.files.length, 'file')}</button></div></div>`;
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('click', e => { const b = e.target.closest('[data-go],[data-ask]'); if (!b || b.disabled) return; e.stopPropagation(); done(!!b.dataset.go); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
    document.body.appendChild(el);
  });
  if (!ok) return;
  try { await writeTestScenarioFiles(built.files); toast(`Wrote ${plural(built.files.length, 'test scenario')} for ${id}.`); } catch (e) { toast(e.message, 'warning'); }
}
// The flow's quality step cannot tell without the page: choose the import folder, read the pages' concerns, draw the flow again.
async function chooseFolderForConcerns() {
  const dir = await host.chooseImportFolder(); if (!dir) return;
  A.importDir = dir; A.concerns = {};
  await loadPageConcerns(); renderAll({ keepEditor: true });
}
// The tracker's one-click next step (renderer/flow.js). Each runs what the step already had: a card or dialog still asks where it decides.
function flowNext(action, req, item, el, inWizard) {
  // From the next step of the change layer onward, the Design sidebar's flow continues in the item's wizard (the wizard's own buttons run the action).
  const wz = !inWizard && typeof Wizard !== 'undefined' ? Wizard.stepForAction(action) : null;
  if (wz) {
    const it = (A.work || []).find(i => i.id === item) || (A.work || []).filter(i => Work.isRepo(i) && Work.reqs(i).map(String).includes(String(req))).find(i => workStates()[i.id] !== 'done');
    if (it) return wizardOpen(it.id, wz);
  }
  if (action === 'tagui') return tagUi(req, el);
  if (action === 'noui') return noUi(req);
  // The screen-spec step (guidance): the person does each one; compose opens the Compose stage with its starter typed in, not sent.
  if (action === 'pinui') return pinUi();
  if (action === 'uipack') return setUpUiPack();
  if (action === 'compose') return composeScreen(el);
  if (action === 'openspec') return openFile(`ui/specs/${el}.json`);
  if (action === 'uicopy') return copyLegacySpec(el);
  if (action === 'uirender') return renderUiPreviews(el);
  if (action === 'uiapprove') return approveUiPreviews(el);
  if (action === 'noscreen') return noScreenSpec(req);
  if (action === 'map') return mapByHand(req);
  if (action === 'mapgrill') return mapRequirement(req);
  if (action === 'finishacc' || action === 'finishscn' || action === 'finishqas') {
    const u = unfinishedFor(req)[{ finishacc: 'acceptance', finishscn: 'scenarios', finishqas: 'quality' }[action]][0];
    return u ? openFile(u.path) : undefined;
  }
  if (action === 'writeacc') return newAcceptance(req);
  if (action === 'writescn') return writeTestScenario(req);
  // R4 depth by risk (guidance): Write first, Grill-me second; the risk is changed where it is set (the model, or the requirement file).
  if (action === 'draftreq') return draftRequirement(req);
  if (action === 'writeedge') return writeTestScenario(req, { edge: true });
  if (action === 'edgegrill') return draftEdgeScenarios(req);
  if (action === 'setrisk') return setRisk(req);
  if (action === 'addprop') return addSnippet('ac', { requirement: (A.requirements || []).find(r => String(r.id) === String(req)) });
  if (action === 'runprop') {
    if ((A.acceptance || []).some(a => String(a.id) === String(el))) return runChecks([], [el]);
    const x = idemDeclared().find(i => `${i.name} idempotent` === el);
    return x ? runChecks([], [], [x.id]) : undefined;
  }
  if (action === 'writeqas') return addSnippet('qas', { requirement: (A.requirements || []).find(r => String(r.id) === String(req)) });
  if (action === 'extract') { showActivity('codemap'); return extractCodebase(); }
  if (action === 'land') return askLanding(item || req, 'propose');
  if (action === 'reviewland') { showActivity('codemap'); openSpecial('special:codemap'); lyOpen(item || req); return renderCodemap(); }
  if (action === 'scenarios') return draftTestScenarios(req);
  if (action === 'readpage') return chooseFolderForConcerns();
  if (action === 'qualityno') return noQuality(req);
  if (action === 'quality') return draftQualityScenarios(req);
  if (action === 'acceptance') return draftAcceptance(req);
  if (action === 'item') return workFromRequirement(req);
  if (action === 'review') return designReviewOpen(item);
  if (action === 'noreview') { const it = (A.work || []).find(i => i.id === item); return it ? drRecord(it, 'not_needed') : undefined; }
  if (action === 'freeze' || action === 'work') { showActivity('work'); if (item) setTimeout(() => { const n = document.querySelector(`[data-workitem="${CSS.escape(item)}"]`); if (n) n.scrollIntoView({ block: 'center' }); }, 50); }
}
// Cataloguing the shared library works only inside a kind: ui registry, a folder of its own: say so before leaving the project.
async function setUpUiPack() {
  const how = await askChoice('Set up a UI pack: attach a pack folder that exists, or open a folder to create one?', [{ value: 'attach', label: 'Attach an existing pack folder', primary: true }, { value: 'create', label: 'Create one (leaves this project)' }]);
  if (how === 'attach') return setupUiPackOpen();
  if (how !== 'create') return;
  if (!confirm('Cataloguing the shared UI library works inside its own UI pack registry (a folder with kind "ui"), so this leaves the current project.\n\nOpen that folder now? If it does not exist yet, create it and choose "UI pack registry" in Set up. Come back and pin the pack afterwards.')) return;
  return host.openFolder();
}
// Imports from the folder designc knows for this registry (the last one chosen, else the registry's pages/), with no dialog; the
// review offers Another folder…, which opens it. With none known, the dialog opens first.
async function importRequirements(pick = false) {
  const known = !pick && A.importDir;
  const dir = known ? A.importDir : await host.chooseImportFolder(); if (!dir) return;
  A.importDir = dir; A.concerns = {};
  const r = await host.readImportFolder(dir);
  if (r.error) return toast(r.error, 'warning', known ? [{ label: 'Choose a folder', run: () => importRequirements(true) }] : []);
  if (!r.pages.length) return toast(`${known ? dir : 'That folder'} has no .html or .md files. Export the pages there (scripts/fetch-confluence.py or fetch-jira.py), or convert them first (docs/requirement-import.md).`, 'warning', known ? [{ label: 'Choose another folder', run: () => importRequirements(true) }] : []);
  const existing = A.requirements.map(q => ({ id: q.id, version: q.version, source: q.source }));
  const mapping = await loadJiraMapping();
  let plan = RequirementImport.plan(r.pages, { existing, mapping });
  const choice = await importReview(plan, r.skipped || [], dir); if (!choice) return;
  if (choice === 'pick') return importRequirements(true);
  // Pages with no images of their own: offer the image files the person keeps elsewhere; what they tick is copied beside the page,
  // then the pages are read again so each requirement records its images.
  const linked = await offerRequirementImages(dir, plan, choice);
  if (linked.copied) {
    const again = await host.readImportFolder(dir);
    if (!again.error) plan = RequirementImport.plan(again.pages, { existing, mapping });
  }
  let n = 0;
  for (const i of plan.items) {
    if (i.status === 'new' || (i.status === 'changed' && choice === 'all')) {
      const prev = A.requirements.find(q => String(q.id).toLowerCase() === i.id.toLowerCase());
      await host.write(prev && prev._path ? prev._path : `requirements/${i.id}.yaml`, RequirementImport.toYaml(i, { elements: prev && Array.isArray(prev.elements) ? prev.elements : [] }));
      n++;
    }
  }
  A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll({ keepEditor: true });
  toast(`${plural(n, 'requirement')} written. Each is untraced until you map it to elements.`);
  if (linked.notes.length) toast(linked.notes.join('\n'), linked.skipped ? 'warning' : 'info');
}
const imageLabel = x => `${x.src === 'registry' ? 'requirements/' : ''}${x.rel}`;
const IMAGES_SHOWN = 30;
// For each page about to be written that has no images: a checklist of candidate images (relative paths; the ones whose folder or file
// name matches the page are pre-ticked). The ticked list is the approval: main COPIES them into <stem>.assets/ and checks every name again.
// Resolves {copied: count, skipped: count, notes: [lines for the toast]}; nothing ticked or no candidates changes nothing.
async function offerRequirementImages(dir, plan, choice) {
  const out = { copied: 0, skipped: 0, notes: [] };
  const todo = plan.items.filter(i => (i.status === 'new' || (i.status === 'changed' && choice === 'all')) && !(i.images || []).length);
  if (!todo.length) return out;
  const c = await host.importCandidates(dir).catch(() => null);
  if (!c || c.error || !c.candidates.length) return out;
  let fromReq = false;
  for (const i of todo) {
    const ranked = c.candidates.map(x => ({ x, hit: RequirementImport.imageMatches(x.rel, { stem: i.file, id: i.id }) }))
      .sort((a, b) => (b.hit ? 1 : 0) - (a.hit ? 1 : 0)).slice(0, IMAGES_SHOWN);
    const ticked = await askChecklist(`${i.id} (${i.file}): link images to this page? They are copied beside it; the originals stay where they are.`,
      ranked.map(o => ({ value: o.x, label: imageLabel(o.x), checked: o.hit })), { ok: 'Link ticked images', summary: t => `${plural(t.length, 'image')} to copy into ${i.file.replace(/\.(html?|md|markdown)$/i, '')}.assets/` });
    if (!ticked || !ticked.length) continue;
    const res = await host.linkImportImages(dir, i.file, ticked.map(x => ({ src: x.src, rel: x.rel })));
    if (res.error) { out.notes.push(`${i.id}: ${res.error}`); continue; }
    out.copied += res.copied.length; out.skipped += res.skipped.length;
    if (res.copied.length) out.notes.push(`${i.id}: copied ${res.copied.map(x => x.from).join(', ')}.`);
    for (const s of res.skipped) out.notes.push(`${i.id}: skipped ${s.from} (${s.reason}).`);
    if (res.copied.some(x => x.from.startsWith('requirements/'))) fromReq = true;
  }
  if (out.copied) out.notes.push(`The originals were left in place.${fromReq ? ' The originals under requirements/ will be committed to git; delete them if you do not want that.' : ''}`);
  return out;
}
// Add images on a requirement: pick files in a native dialog, copy them into its page's .assets folder (the page is found as
// read_import_page finds it), then record the page's images on the requirement.
async function addRequirementImages(id) {
  const req = A.requirements.find(x => x.id === id); if (!req) return;
  const none = () => toast(`No imported page for ${id}; import it first.`, 'warning');
  if (!A.importDir) return none();
  const pg = await importPage(id);
  if (pg.error) return /^No page in the chosen|^No import folder/.test(pg.error) ? none() : toast(pg.error, 'warning');
  const res = await host.addImportImages(A.importDir, pg.name);
  if (res.canceled) return;
  if (res.error) return toast(res.error, 'warning');
  const after = await importPage(id);
  const text = await readText(req._path);
  if (!after.error && text != null && after.version != null) {
    const next = RequirementImport.setImages(text, after.images, after.version);
    if (next != null && next !== text) await host.write(req._path, next);
  }
  A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll({ keepEditor: true });
  const lines = [];
  if (res.copied.length) lines.push(`${id}: copied ${res.copied.map(x => x.name).join(', ')} into ${pg.name.replace(/\.(html?|md|markdown)$/i, '')}.assets/. The originals were left in place.`);
  for (const s of res.skipped) lines.push(`Skipped ${s.from} (${s.reason}).`);
  toast(lines.join('\n') || 'Nothing was copied.', res.skipped.length ? 'warning' : 'info');
}
async function newScenario() {
  const id = (await askText('Scenario id', 'QAS-')) || ''; if (!id.trim() || id.trim() === 'QAS-') return;
  const text = `id: ${id.trim()}\ntitle: TODO\nattribute: availability   # availability, latency, ...\nartifact: TODO          # an element name in the model\nstimulus: TODO\nresponse: TODO\nmeasure: { metric: availability, op: ">=", value: 99.9, unit: "%" }\nimportance: medium       # high, medium or low: how much the business cares\ndifficulty: medium       # high, medium or low: how hard it is to achieve\nrequirement: ""\nfitness: []             # shell commands; a pass or fail is recorded in the ledger\n`;
  await createAndOpen(`scenarios/${id.trim()}.yaml`, text, 3);
}
// Test dependencies of the generated specs: Check reads the codebase's package.json and node_modules, Install asks (a
// native dialog names the command and the folder it changes) and runs it. Human only; the main process owns the command.
function testDepsHtml() {
  const D = A.testDeps;
  const head = '<div class="l1"><span class="id">Test dependencies</span></div>';
  if (!A.cfg.codebase) return `<div class="item">${head}<div class="l2">Generated specs need Playwright and axe-core in the project that runs them. Set codebase in designc.json to check.</div></div>`;
  if (!D) return `<div class="item">${head}<div class="l2">Generated specs need @playwright/test and @axe-core/playwright in the codebase.</div><div class="acts"><button class="lnk" data-a="depscheck">Check codebase</button></div></div>`;
  if (D.error) return `<div class="item">${head}<div class="l2" style="color:var(--warn)">${esc(D.error)}</div><div class="acts"><button class="lnk" data-a="depscheck">Check again</button></div></div>`;
  const rows = D.deps.map(d => `${esc(d.name)}: ${d.declared && d.installed ? 'installed' : d.declared ? 'in package.json, not installed' : 'missing'}`).join('<br>');
  return `<div class="item">${head}<div class="l2">${rows}</div><div class="acts">${D.missing.length ? `<button class="lnk" data-a="depsinstall" ${A.running ? 'disabled' : ''}>Install (${esc(D.command)})</button>` : ''}<button class="lnk" data-a="depscheck">Check again</button></div></div>`;
}
async function checkTestDeps() {
  A.testDeps = await host.depsCheck();
  renderSidebar();
  return A.testDeps;
}
async function installTestDeps() {
  if (A.running) return;
  A.running = true; showPanel('output'); renderStatus();
  A.output = '';
  try {
    const r = await host.depsInstall(`deps-${Date.now()}`);
    if (r.error) toast(r.error, 'error');
    else if (r.cancelled) toast('Nothing installed.', 'info');
    else if (r.already) toast('Both packages are already installed.', 'info');
    else {
      A.testDeps = r.after || A.testDeps;
      if (r.code === 0 && !(r.after && r.after.missing.length)) toast('Installed. Commit package.json and the lock file in the codebase.', 'info');
      else toast(`The install did not finish (exit ${r.code}). See Output, then Check again.`, 'error');
    }
  } finally { A.running = false; renderStatus(); renderSidebar(); }
}
// Write an acceptance criterion by hand (B5): one form, the element, a given/when/then per state, optional locators. Writes a file with no
// TODO in it; an empty required field keeps the form open. "Draft with the agent" is the other way and stays beside it.
// opts (the Mockups view, M4): {pre: {element: name, cases: {state: {given}}, locators: [{role, name}]}, taken: [ids], save(id, text), ask()}: the form starts filled,
// the file goes to opts.save (a draft inside mockups/), and "Draft with the agent" calls opts.ask.
async function newAcceptance(reqId, opts = null) {
  if (!A.model) return;
  const all = [...A.model.elements.values()], ui = all.filter(e => e.tags.has('UI')), cands = ui.length ? ui : all;
  if (!cands.length) return toast('The model has no elements yet. Draw the screen first, then write its criteria.', 'warning');
  const reqs = A.requirements || [];
  const elPath = e => { const parts = []; for (let c = e; c; c = c.parent ? A.model.elements.get(c.parent) : null) parts.unshift(c.name); return parts.join('/'); };
  const inside = (id, root) => { for (let c = A.model.elements.get(id); c; c = c.parent ? A.model.elements.get(c.parent) : null) if (c.id === root) return true; return false; };
  const needsForbidden = elId => !!elId && A.model.rels.some(r => Core.get(r, 'd.authenticated') === 'yes' && inside(r.dst, elId));
  const req0 = reqId ? reqs.find(r => String(r.id) === String(reqId)) : null;
  const pre = (opts && opts.pre) || {};
  const el0 = (pre.element && cands.find(e => e.name === pre.element)) || (req0 && cands.find(e => (req0.elements || []).includes(e.name))) || (cands.length === 1 ? cands[0] : null);
  const fields = [
    { key: 'id', label: 'Criterion id', value: 'AC-' },
    { key: 'requirement', label: 'Requirement', type: 'select', value: req0 ? req0.id : '', options: [{ value: '', label: 'Pick the requirement' }, ...reqs.map(r => ({ value: String(r.id), label: `${r.id}${r.title ? `: ${trunc(r.title, 50)}` : ''}` }))] },
    { key: 'element', label: ui.length ? 'UI element it covers' : 'Element it covers', type: 'select', value: el0 ? el0.id : '', options: [{ value: '', label: 'Pick the element' }, ...cands.map(e => ({ value: e.id, label: A.model.label(e.id) }))] },
  ];
  for (const r of ByHand.stateRows(false)) fields.push(
    { key: `${r.state}.given`, label: 'Given', value: ((pre.cases || {})[r.state] || {}).given || '', head: r.state === 'forbidden' ? 'Forbidden (needed when the element sits behind a sign-in; leave empty otherwise)' : `State: ${r.state}` },
    { key: `${r.state}.when`, label: 'When (optional)' }, { key: `${r.state}.then`, label: 'Then' });
  fields.push({ key: 'loc0.role', label: 'Role', type: 'select', value: (pre.locators || [])[0] ? pre.locators[0].role : '', head: 'Locators (optional): controls the screen shows', options: [{ value: '', label: 'none' }, ...Core.LOCATOR_ROLES.map(x => ({ value: x, label: x }))] }, { key: 'loc0.name', label: 'Accessible name', value: (pre.locators || [])[0] ? pre.locators[0].name : '' },
    { key: 'loc1.role', label: 'Role', type: 'select', value: (pre.locators || [])[1] ? pre.locators[1].role : '', options: [{ value: '', label: 'none' }, ...Core.LOCATOR_ROLES.map(x => ({ value: x, label: x }))] }, { key: 'loc1.name', label: 'Accessible name', value: (pre.locators || [])[1] ? pre.locators[1].name : '' });
  const toModel = v => ({ id: v.id, requirement: v.requirement, element: v.element,
    cases: Object.fromEntries(ByHand.stateRows(true).map(r => [r.state, { given: v[`${r.state}.given`], when: v[`${r.state}.when`], then: v[`${r.state}.then`] }])),
    locators: [0, 1].map(n => ({ role: v[`loc${n}.role`], name: v[`loc${n}.name`] })) });
  const taken = () => (A.acceptance || []).map(a => String(a.id)).concat((opts && opts.taken) || []);
  const v = await askForm('Write an acceptance criterion', fields, { ok: 'Write it', extra: 'Draft with the agent',
    validate: raw => ByHand.validateAcceptance(toModel(raw), { forbidden: needsForbidden(raw.element), taken: taken() }) });
  if (!v) return;
  if (v.__extra) return opts && opts.ask ? opts.ask() : draftAcceptance(v.requirement || (req0 && req0.id) || reqId);
  const f = toModel(v), el = A.model.elements.get(f.element);
  const text = ByHand.acceptanceYaml(f, { elementPath: elPath(el), forbidden: needsForbidden(el.id) });
  if (opts && opts.save) return opts.save(f.id.trim(), text);
  await createAndOpen(`acceptance/${f.id.trim()}.yaml`, text, 3);
}
// B4: the finding of a spike, written by the person. A decision naming the spike (item:); "Draft with the agent" is the interview.
async function recordFinding(itemId) {
  const it = (A.work || []).find(i => i.id === itemId); if (!it) return;
  const v = await askForm(`Record the finding of ${itemId}${it.title ? `: ${trunc(it.title, 60)}` : ''}`, [
    { key: 'learned', label: 'What did we learn?', type: 'textarea' },
    { key: 'means', label: 'What it means for the design (optional)', type: 'textarea' }], { ok: 'Record the finding', wide: false, extra: 'Draft with the agent', validate: ByHand.validateFinding });
  if (!v) return;
  if (v.__extra) return workKindNext(itemId, 0);
  const d = ByHand.findingDraft({ item: itemId, learned: v.learned, means: v.means, elements: it.elements || [] });
  const r = await recordDecision({ ...d, status: 'bound', open: false }); // a person submitted it: it is bound
  if (r) toast(`Recorded the finding of ${itemId} as ${r.id}.`);
}
// B3: a Grill-me answer set straight into the model: d.* and its d.why on the element, written the way the canvas writes it.
async function setInModel(i) {
  const q = A.grill.questions[i]; if (!q || !A.model) return;
  const V = DesigncCanvas.vocabulary, keys = [...new Set([...V.CORE_PROPS, ...V.PROP.values()].filter(p => p.target === 'element').map(p => p.key))].filter(k => /^d\./.test(k) && k !== 'd.why').sort();
  const pre = ByHand.modelEditFrom(q), el0 = pre.element ? Core.resolveElement(A.model, pre.element) : null;
  const els = [...A.model.elements.values()];
  const v = await askForm('Set it in the model', [
    { key: 'element', label: 'Element', type: 'select', value: el0 ? el0.id : '', options: [{ value: '', label: 'Pick the element' }, ...els.map(e => ({ value: e.id, label: A.model.label(e.id) }))] },
    { key: 'key', label: 'Property', value: pre.key, list: keys, hint: 'a d.* property' },
    { key: 'value', label: 'Value', value: pre.value },
    { key: 'why', label: 'Why (kept as d.why)', type: 'textarea', value: pre.why }], { ok: 'Set it in the model', extra: 'Propose with the agent', validate: raw => ByHand.validateModelEdit(raw, keys) });
  if (!v) return;
  if (v.__extra) return document.querySelector(`[data-qdraft="${i}"]`).click();
  const el = A.model.elements.get(v.element), dsl = DesigncCanvas.dsl;
  try {
    let text = A.modelText; const id = dsl.ensureIdent(text, el.ident || { line: el.line, name: el.name }); text = id.text;
    const tgt = { kind: 'element', ref: id.ident };
    text = dsl.setProperty(text, tgt, v.key.trim(), v.value.trim()).text;
    text = dsl.setProperty(text, tgt, 'd.why', v.why.trim()).text;
    mmWrite(text, `Set ${v.key.trim()} on ${el.name}`); await save(A.cfg.model);
    toast(`Set ${v.key.trim()} on ${el.name}, with its reason.`);
  } catch (e) { toast(`${e.message} Edit it in the model file.`, 'warning'); }
}
// The person writes a test scenario: a template file for the requirement, opened in the editor. No agent. Draft with the agent is the other way.
async function writeTestScenario(reqId, { edge = false } = {}) {
  const used = new Set((A.testScenarios || []).map(t => String(t.rec && t.rec.id)));
  let n = 1; while (used.has(`${reqId}-ts-${String(n).padStart(2, '0')}`)) n++;
  const id = `${reqId}-ts-${String(n).padStart(2, '0')}`;
  // edge: R4, the person is writing the edge case (refused, invalid, empty, boundary, failure): the marker is set for them.
  await createAndOpen(`test-scenarios/${id}.yaml`, `id: ${id}\nrequirement: ${reqId}\ntitle: TODO\n${edge ? 'edge_case: true   # not the normal path: refused, invalid, empty, boundary or failure\n' : ''}given:\n  - TODO\nwhen:\n  - TODO\nthen:\n  - TODO\nby: human\n`, 3);
}
// R4: the risk of a requirement is set where it lives: d.risk on an element (the canvas inspector's Properties), or `risk:` in the requirement file.
// With none set, the person picks which mapped element to set it on. Nothing is written for them.
async function setRisk(reqId) {
  const req = (A.requirements || []).find(r => String(r.id) === String(reqId)); if (!req || !A.model) return;
  const dp = depthFor(req), src = dp.sources[0];
  if (src && src.requirement) { toast(`${req.id} carries its own risk. Change risk: in its file.`); return openFile(req._path); }
  const els = (req.elements || []).map(n => Core.resolveElement(A.model, n)).filter(Boolean);
  if (!els.length) return toast(`Map ${req.id} to elements first: the risk is set on the element it changes (d.risk), or as risk: in the requirement file.`, 'warning', [{ label: 'Open the file', run: () => openFile(req._path) }]);
  let target = src ? elementByName(src.via || src.element) : els.length === 1 ? els[0] : null;
  if (!target) { const pick = await askChoice(`Which element's risk do you want to set for ${req.id}? (d.risk: low, medium or high)`, els.map(e => ({ label: e.name, value: e.name }))); if (!pick) return; target = elementByName(pick); }
  if (!target) return;
  toast(`Set d.risk on ${target.name} in Properties: low, medium or high.`);
  revealInCanvas(target.line);
}
// R5: the requirement flow's "Draft this requirement" (secondary, on request only): the agent reads, then proposes the whole slice as one card.
function draftRequirement(id) {
  if (!A.importDir) { toast('Choose the folder the pages came from first (the ⇩ button in Requirements); designc remembers it for this registry from then on.', 'warning'); return; }
  const r = A.requirements.find(x => x.id === id); if (!r) return;
  if (!grillInPanel(DraftReq.request(id, r.title), ['draft-requirement', 'acceptance-and-scenarios', 'shape-model'])) toast('Drafting needs an agent: add an ACP agent or set llm in designc.json.', 'warning');
}
// R4: Grill-me proposes edge cases only (marked edge_case), after reading what exists. Never a new run tag: this adds to the set, it is not a second extraction.
function draftEdgeScenarios(id) {
  if (!A.importDir) { toast('Choose the folder the pages came from first (the ⇩ button in Requirements); designc remembers it for this registry from then on.', 'warning'); return; }
  const r = A.requirements.find(x => x.id === id); if (!r) return;
  const text = `Draft edge-case test scenarios for requirement ${id} (${Untrusted.wrap(`title of ${id}`, r.title || id)}). Read its page with read_import_page and the existing scenarios in test-scenarios/, then call mint_test_scenarios once, with no run tag: only cases that are not the normal path (refused, invalid, empty, boundary or failure), each with edge_case true and quoting the sentence it comes from. Do not repeat an existing scenario, and do not invent behaviour: where the page states no edge case, say so in your reply instead of writing one. This requirement only.`;
  if (!grillInPanel(text, ['acceptance-and-scenarios'])) toast('Drafting needs an agent: add an ACP agent or set llm in designc.json.', 'warning');
}
// Map a requirement to elements by hand: a tick list of the model's elements, likely matches first (MapSuggest, no model call), what is
// mapped already ticked. The person ticking and pressing Apply is the approval, as in workPickRequirements: the summary line says what
// changes, Cancel writes nothing. Needs neither the import folder (the page only adds reasons) nor an agent.
async function mapByHand(reqId) {
  const req = (A.requirements || []).find(r => String(r.id) === String(reqId));
  if (!req || !req._path) return toast(`Requirement ${reqId} is not in the registry.`, 'warning');
  if (!A.model) return;
  const els = [...A.model.elements.values()].map(e => ({ name: e.name, kind: e.kind, container: e.parent && A.model.elements.get(e.parent) ? A.model.elements.get(e.parent).name : '' }));
  if (!els.length) return toast('The model has no elements yet. Draw some first, then map the requirement.', 'warning');
  let page = ''; // the page only improves the reasons; no folder, or an unreadable one, is not a reason to stop
  if (A.importDir && typeof importPage === 'function') { try { const r = await importPage(req.id); if (r && r.text) page = r.text; } catch { /* titles only */ } }
  const mapped = (req.elements || []).map(String);
  const gs = MapSuggest.groups(req, els, { page, mapped });
  const opts = gs.flatMap(g => g.items.map(i => ({ value: i.name, label: i.name, checked: i.mapped, group: g.title, hint: [i.kind, i.reason, i.containers.length > 1 ? `in ${i.containers.join(', ')}` : g.key === 'other' ? '' : i.containers[0] ? `in ${i.containers[0]}` : ''].filter(Boolean).join(' · ') })));
  const note = t => { const c = MapSuggest.change(mapped, t); return t.length ? `${plural(c.names.length, 'element')} for ${req.id}. ${c.add.length ? `Adds ${c.add.join(', ')}. ` : ''}${c.remove.length ? `Removes ${c.remove.join(', ')}. ` : ''}${!c.add.length && !c.remove.length ? 'No change.' : ''}` : 'Tick at least one element.'; };
  const ticked = await askChecklist(`${req.id}${req.title ? `: ${trunc(req.title, 60)}` : ''}. Which elements does it change? Likely matches are listed first and are not ticked for you.`, opts, { summary: note, ok: 'Apply', filter: true });
  if (ticked == null) return;
  if (!ticked.length) return toast('Tick at least one element.', 'warning');
  const c = MapSuggest.change(mapped, ticked);
  if (!c.add.length && !c.remove.length) return toast(`${req.id} already lists exactly these elements.`, 'info');
  const done = await editYaml(req._path, t => RequirementImport.setElements(t, c.names));
  if (done === null) return toast(`${req._path} lists elements in a shape designc cannot edit safely. Edit it by hand.`, 'warning');
  toast(`${req.id} now lists ${c.names.join(', ')}.`);
}
async function runFitness() {
  if (A.running) { toast('Checks are already running.'); return; }
  const targets = A.scenarios.filter(s => (s.fitness || []).some(c => c && !/^TODO/.test(c)));
  if (!targets.length) {
    const todo = A.scenarios.filter(s => (s.fitness || []).length).length;
    toast(todo ? `${plural(todo, 'scenario')} ${todo === 1 ? 'has' : 'have'} only TODO fitness functions. Replace a TODO with the shell command that measures it, then run again.`
      : 'No scenario has a fitness function yet. Add a shell command under fitness in a scenario.', 'warning');
    return;
  }
  A.running = true; showPanel('output'); renderStatus();
  appendOutput(`\n── ${new Date().toLocaleTimeString()}  running fitness functions for ${plural(targets.length, 'scenario')}\n`);
  try {
    for (const s of targets) for (const cmd of s.fitness.filter(c => c && !/^TODO/.test(c))) {
      appendOutput(`\n▶ ${s.id}  $ ${cmd}\n`);
      const r = await host.runCheck(`${s.id}-${Date.now()}`, cmd);
      if (r.cancelled) { appendOutput('Cancelled: folder not trusted.\n'); return; }
      const ok = r.code === 0;
      appendOutput(`${ok ? '✓ passed' : `✗ failed (exit ${r.code})`} in ${(r.ms / 1000).toFixed(1)}s\n`);
      await recordEvent('fitness', { scenario: s.id, check: cmd, outcome: ok ? 'pass' : 'fail', source: 'local', ms: r.ms, exit_code: r.code });
    }
  } finally { A.running = false; renderStatus(); }
}
async function newEval() {
  const id = (await askText('Eval id', 'EV-')) || ''; if (!id.trim() || id.trim() === 'EV-') return;
  const agent = await askText('Name of the agent element this eval judges (leave blank to fill in later)'); if (agent == null) return;
  const text = `id: ${id.trim()}\nagent: ${yamlStr(agent.trim() || 'TODO')}   # an element name in the model\ncommand: TODO               # shell command that writes the results file\nresults: evals/results/${id.trim()}.json   # {"metrics": {...}, "cases": N}\nthresholds:\n  - task_success >= 0.85\n# maxAge: 7d\n`;
  await createAndOpen(`evals/${id.trim()}.yaml`, text, 3);
}
// Runs one eval's command, reads its results file, scores it with the thresholds and records the verdict.
async function runEval(def) {
  const el = [...A.model.elements.values()].find(e => e.name === def.agent);
  if (!el) { toast(`Eval ${def.id}: "${def.agent}" is not in the model. Fix the agent name in ${def._path}.`, 'warning'); return; }
  appendOutput(`\n▶ ${def.id}  $ ${def.command}\n`);
  const r = await host.runCheck(`${def.id}-${Date.now()}`, def.command);
  if (r.cancelled) { appendOutput('Cancelled: folder not trusted.\n'); return false; }
  let results = null, why = '';
  try { results = JSON.parse(await host.read(def.results)); } catch (e) { why = `${def.results} could not be read as JSON: ${e.message}`; }
  const scored = results ? Core.scoreEval(def, results) : { error: why };
  const base = { eval: String(def.id), agent: def.agent, source: 'local', ms: r.ms, fingerprint: Core.fingerprint(A.model, el.id).hash, eval_hash: Core.evalHash(def) };
  let ev;
  if (scored.error) ev = { ...base, outcome: 'fail', metrics: {}, cases: 0, reason: scored.error, exit_code: r.code };
  else {
    ev = { ...base, outcome: scored.outcome === 'pass' && r.code === 0 ? 'pass' : 'fail', metrics: scored.metrics, cases: scored.cases, exit_code: r.code };
    if (ev.outcome === 'fail') ev.reason = scored.reason || `the command exited with ${r.code}`;
  }
  appendOutput(`${ev.outcome === 'pass' ? '✓ passed' : `✗ failed: ${ev.reason}`} in ${(r.ms / 1000).toFixed(1)}s\n`);
  await recordEvent('eval', ev);
  return true;
}
async function runEvals(only) {
  if (A.running) { toast('Checks are already running.'); return; }
  if (dirtyBuffers()) { toast('Save your open files first: an eval result is recorded against what is on disk.', 'warning'); return; }
  const rows = Core.evalReport({ model: A.model, evals: A.evals, ledger: A.ledger });
  const ids = new Set(rows.filter(r => !r.defInvalid && r.evalId && (!only || String(r.evalId) === String(only))).map(r => String(r.evalId)));
  const targets = A.evals.filter(e => ids.has(String(e.id)));
  if (!targets.length) { toast('No agent names a valid eval yet.', 'warning'); return; }
  A.running = true; showPanel('output'); renderStatus();
  appendOutput(`\n── ${new Date().toLocaleTimeString()}  running ${plural(targets.length, 'eval')}\n`);
  try { for (const d of targets) if (await runEval(d) === false) return; } finally { A.running = false; renderStatus(); }
}
async function newProposal(p = {}) {
  const id = Core.slugId(p.statement || p.kind || 'proposal', A.proposals.map(x => x.id));
  await createAndOpen(`proposals/${id}.yaml`, `id: ${id}
status: minted          # minted | checked | bound | rejected
kind: ${p.kind || 'lint rule'}         # lint rule | P property | grill-me question | gate clause | eval case | routing | catalogue gap
evidence: ${yamlStr(p.evidence || '')}
statement: ${p.statement ? yamlStr(p.statement) : 'TODO the change to Design or Build'}
check: ${yamlStr(p.check || '')}
${p.drafted ? 'drafted_by: llm\n' : ''}`, p.statement ? null : 5);
}
async function editYaml(path, fn) {
  const b = A.buffers.get(path);
  const text = b ? b.model.getValue() : await host.read(path);
  const next = fn(text);
  if (next == null) return null;
  if (b) { b.model.pushEditOperations([], [{ range: b.model.getFullModelRange(), text: next }], () => null); await save(path); }
  else await host.write(path, next);
  await loadRegistry(); recompile(); renderAll({ keepEditor: true });
  return true;
}
function setField(text, key, value) {
  const re = new RegExp(`^${key}:.*$`, 'm');
  return re.test(text) ? text.replace(re, `${key}: ${value}`) : text.replace(/\s*$/, `\n${key}: ${value}\n`);
}
// Assumptions whose review date is before today, as {i, text, review_by}. A YAML date reads as a Date, so both spellings count.
function overdueAssumptions(d, today = new Date().toISOString().slice(0, 10)) {
  if (!Array.isArray(d.assumptions)) return [];
  return d.assumptions.map((a, i) => ({ i, text: a && a.text, review_by: a && (a.review_by instanceof Date ? a.review_by.toISOString().slice(0, 10) : a.review_by) }))
    .filter(a => typeof a.review_by === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.review_by) && a.review_by < today);
}
// Human-only, like bindDecision: records that you looked at the overdue assumptions and sets the next review date.
async function reviewAssumptions(d) {
  const due = overdueAssumptions(d); if (!due.length) return;
  const today = new Date().toISOString().slice(0, 10);
  const next = await askText(`${d.id}: ${plural(due.length, 'assumption')} overdue:\n${due.map(a => `- ${a.text} (due ${a.review_by})`).join('\n')}\n\nStill true? Enter the next review date (YYYY-MM-DD). This records that you, ${A.user}, reviewed them.`, new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10));
  if (next == null) return;
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(next.trim()) && !isNaN(new Date(next.trim() + 'T00:00:00Z')) && next.trim() > today;
  if (!ok) { toast('Enter a date after today as YYYY-MM-DD. Nothing was changed.', 'warning'); return; }
  const dueAt = new Set(due.map(a => a.i));
  const list = d.assumptions.map((a, i) => dueAt.has(i) ? { ...a, review_by: next.trim(), reviewed_by: A.user, reviewed_at: today } : { ...a, review_by: a.review_by instanceof Date ? a.review_by.toISOString().slice(0, 10) : a.review_by });
  await editYaml(d._path, t => t.replace(/^assumptions:.*(?:\n(?:[ \t]+.*|-.*))*/m, '').replace(/\s*$/, `\nassumptions: ${JSON.stringify(list)}\n`));
  toast(`Reviewed ${plural(due.length, 'assumption')} on ${d.id}.`);
}
// A business decision binds against a requirement: pick one, or create it, and write it into the decision. Null on Cancel.
async function chooseRequirement(d) {
  const title = String(d.statement || '').replace(/^PROPOSED:\s*/, '').trim() || 'TODO';
  const pick = await askChoice(`${d.id} is a business decision and needs the requirement it answers.`,
    [...A.requirements.map(r => ({ label: `${r.id}: ${trunc(String(r.title || ''), 50)}`, value: r.id })), { label: 'New requirement', value: '', primary: !A.requirements.length }]);
  if (pick == null) return null;
  let id = pick;
  if (!id) {
    id = ((await askText('Jira key for the requirement', 'DEMO-')) || '').trim(); if (!id || id === 'DEMO-') return null;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) { toast(`${id} is not a usable id. Use letters, digits, dots, dashes or underscores.`, 'warning'); return null; }
    if (A.requirements.some(r => r.id === id) || await host.exists(`requirements/${id}.yaml`)) { toast(`requirements/${id}.yaml already exists. Choose it from the list instead.`, 'warning'); return null; }
    await host.write(`requirements/${id}.yaml`, `id: ${id}\ntitle: ${yamlStr(title)}\nsource: ""\nversion: 1\nelements: []\n`);
  }
  await editYaml(d._path, t => setField(t, 'requirement', id));
  return A.requirements.find(r => r.id === id) || null;
}
async function bindDecision(d, { confirmed = false } = {}) {
  const probs = Core.bindProblems(d, A.model, A.diags);
  const warn = probs.length ? `\n\nThis will not clear anything in the gate:\n- ${probs.join('\n- ')}\n\nFix the decision file first, or bind it anyway.` : '';
  if (!confirmed && !confirm(`${d.status === 'bound' ? 'Re-bind' : 'Bind'} ${d.id}? Binding means you, ${A.user}, accept it as part of the design.${warn}`)) return;
  let against;
  if (d.kind === 'business') {
    let req = A.requirements.find(r => r.id === d.requirement);
    if (!req) req = await chooseRequirement(d);
    if (!req) return;
    against = [{ requirement: req.id, version: req.version }];
  } else against = (d.binds || []).map(n => [...A.model.elements.values()].find(e => e.name === n)).filter(Boolean)
    .map(e => ({ element: e.ident || '', name: e.name, hash: Core.fingerprint(A.model, e.id).hash }));
  await editYaml(d._path, t => setField(setField(setField(setField(t, 'status', 'bound          # minted | checked | bound | superseded'), 'promoted_by', A.user), 'promoted_at', new Date().toISOString().slice(0, 10)), 'promoted_against', JSON.stringify(against)));
  await recordEvent('decision_promoted', { decision: d.id, fingerprints: against });
  if (!confirmed) toast(`${d.id} is bound.`);
  // It says what it replaces: offer to supersede those still live, each with its own confirmation (supersedeDecision).
  const replaced = (d.supersedes || []).map(x => A.decisions.find(o => o.id === String(x))).filter(o => o && ['minted', 'checked', 'bound'].includes(o.status));
  if (replaced.length) { await loadRegistry(); for (const o of replaced) await supersedeDecision(A.decisions.find(x => x.id === o.id) || o); }
}
// Human-only, like bindDecision: one confirmation for every decision the gate blocks on promotion.
async function rebindAll() {
  const ids = Core.rebindable(A.gate), list = ids.map(id => A.decisions.find(d => d.id === id)).filter(Boolean);
  if (!list.length) return;
  if (!confirm(`Re-bind ${list.map(d => d.id).join(', ')}?\n\nThis records the current state of what each one binds as accepted, as you, ${A.user}. Check the Compare tab first if the design changed on purpose or by accident.`)) return;
  for (const d of list) { await bindDecision(d, { confirmed: true }); await loadRegistry(); recompile(); }
  toast(`Re-bound ${plural(list.length, 'decision')}.`);
}
// Git facts for a gate event, or null with no usable repository. `commit` is null before the first commit.
async function gateGit() {
  let s; try { s = await host.gitStatus(); } catch { return null; }
  if (!s || !s.repo || !s.trusted || s.error) return null;
  return { commit: s.head || null, dirty: Core.dirtyInputs(s.files || [], A.cfg).length > 0 };
}
// Record what the gate says now, unless the latest event from this source already says the same. Returns the git facts used.
async function recordGate(source, git) {
  if (git === undefined) git = await gateGit();
  const modelText = (await host.read(A.cfg.model)) || '';
  const ev = Core.gateRecord({ modelText, modelIncludes: A.model ? A.model.sources.slice(1) : [], diags: A.diags, gate: A.gate, source, git });
  if (!Ledger.gateUnchanged(A.ledgerRaw, ev)) await recordEvent('gate', ev);
  return git;
}
// What freezing the model on disk would cost, against the newest handover's model and the recorded spend history.
// Settings: designc.json `currency` (default GBP) and `forecast: { minSamples, window }`.
async function computeForecast(modelText) {
  const base = Core.latestHandoverModel(A.handovers), fc = A.cfg.forecast || {};
  const prev = base ? await readFrozenModel(A.handovers.find(h => h.id === base.id)) || Core.parse('') : null;
  const forecast = Core.forecast({ before: prev, after: Core.parse(modelText, { path: A.cfg.model, resolve: p => (A.modelFiles || {})[p] ?? null }),
    history: Ledger.elementHistory(A.ledgerRaw, { window: fc.window || 10 }), minSamples: fc.minSamples || 3 });
  return { forecast, frozen: Core.freezeForecast(forecast, { currency: A.cfg.currency || 'GBP', baseline: base ? base.id : null }) };
}
// `item` is a work item: freeze only what it touches, against the gate scoped to its elements .
// confirmed: the caller has already shown freezePrepare's confirmation (the wizard's handover step), so no second dialog.
async function freezeHandover(item, { confirmed = false } = {}) {
  if (A.freezing) return; // a second click while the first freeze is still writing
  A.freezing = true;
  try { await freezeOnce(item, { confirmed }); } finally { A.freezing = false; }
}
// Everything a freeze decides before it writes, in one place: the gate, git, the plan and the confirmation text. Returns
// {refused} (said in a toast unless preview), {already} (this design is frozen as that handover), or {plan, st, lr, frozen, confirmText}.
// preview: the wizard only wants the text, so the git checks that guard the write (unsaved buffers, trust, uncommitted inputs) are
// skipped and nothing is toasted. The plan is the same one the freeze writes.
// change (C5): {id, units: [{id, kind, order, jira, requirements, elements, in_scope, touches}]}: the whole change as one handover. It is cut like an
// item whose scope is the union of its units; the plan names each unit. The caller (Send off) has already had every blocker cleared.
// dry (renderer/gapsview.js): only the plan is wanted, to find what it would leave the builder guessing, so a gate that is not ready and a
// design already frozen do not stop it. Nothing is written either way.
// overlay (R5, renderer/draftreq.js): {modelText, acceptance, files: {dir: [{path, text}]}} as the registry would be with a drafted requirement
// applied; the plan is built from it and nothing on disk or in A changes. Only the dry preview uses it.
async function freezePrepare(item, { preview = false, change = null, dry = false, retry = null, overlay = null } = {}) {
  const OV = overlay, ACC = OV ? OV.acceptance : A.acceptance, MDL = OV ? OV.model : A.model;
  const say = (msg, level, actions) => { if (!preview) toast(msg, level, actions); return { refused: msg }; };
  if (change) item = { id: change.id, requirement: [...new Set(change.units.flatMap(u => u.requirements))], elements: [...new Set(change.units.flatMap(u => u.in_scope))] };
  if (item && !change) await drEnsureBefore();
  if (item && !change && !dry && !preview) await fcEnsure(item); // R2: Factory's own refusals count like designc's (withKind below) // the design review gate compares the model with the last handover's
  const scoped = change ? Core.scopedGate(sendGate().gate, { model: A.model, elements: item.elements, requirement: item.requirement, decisions: A.decisions }) : item ? withKind(item, Core.scopedGate(A.gate, { model: A.model, elements: item.elements || [], requirement: Work.reqs(item), decisions: A.decisions, settled: Work.settled(item, A.ledger || []) })) : null;
  if (item && scoped.freezable === false) return say(`${item.id} is a spike: it is never frozen. Its result is a recorded finding.`, 'warning');
  const start = item && scoped ? Work.startState(scoped) : null;
  const showFirst = () => { openSpecial('special:work'); setTimeout(() => { const el = document.querySelector(`[data-workitem="${CSS.escape(item.id)}"]`); if (el) el.scrollIntoView({ block: 'start' }); }, 50); };
  // U2: this registry requires a screen spec for every UI element: say which element and what comes next, not just a count. A freeze always
  // judges it, even for an item handed over before; then the refusal waits for the "already frozen" check, so an unchanged design says that instead.
  const wasSettled = !!item && !change && Work.settled(item, A.ledger || []);
  const strict = wasSettled ? Core.scopedGate(A.gate, { model: A.model, elements: item.elements || [], requirement: Work.reqs(item), decisions: A.decisions }) : scoped;
  // A criterion left as a TODO (c.todo) is judged the same way: a new freeze always refuses it, and says which one.
  const needScreen = start && !dry ? strict.clauses.find(c => (c.kind === 'ui' && c.required) || c.todo) : null;
  const refuseScreen = () => {
    if (needScreen.todo) return say(`Cannot freeze ${item.id}: ${needScreen.text}. Open it and finish it.`, 'warning', [{ label: `See what's first on ${item.id}`, run: showFirst }]);
    const els = [...new Set(strict.clauses.filter(c => c.kind === 'ui' && c.required).flatMap(c => c.about || []))];
    return say(needScreen.noPack ? `Cannot freeze ${item.id}: ${needScreen.text}` : `Cannot freeze ${item.id}: this registry requires a screen spec with approved previews for ${els.join(', ')}. First: ${needScreen.text}`, 'warning', [{ label: `See what's first on ${item.id}`, run: showFirst }]);
  };
  if (needScreen && !wasSettled) return refuseScreen();
  if (start && !scoped.ready && !dry) return say(`${item.id} is not ready: ${plural(scoped.clauses.length, 'thing')} first. See what's first on ${item.id}.`, 'warning', [scoped.clauses.some(c => c.kind === 'design_review') ? { label: 'Review the design', run: () => designReviewOpen(item.id) } : { label: `See what's first on ${item.id}`, run: showFirst }]);
  // Project-wide errors (tokens, evals, contract gaps...) are not any item's blockers, but a handover ships the whole model and tokens, so a freeze still stops on them.
  if (start && start.wide.length && !dry) return say(`Cannot freeze ${item.id} yet: ${plural(scoped.projectWide.length, 'project-wide problem')} not about this item still ${scoped.projectWide.length === 1 ? 'blocks' : 'block'} a handover (${scoped.projectWide[0].text}). See what's first on ${item.id}.`, 'warning', [{ label: `See what's first on ${item.id}`, run: showFirst }]);
  if (!item && (!A.gate || !A.gate.ready)) return say(`Not ready: ${plural(A.gate ? A.gate.clauses.length : 0, 'blocking item')}. See the gate in Design, or freeze a work item, which is checked only against its own elements.`, 'warning', [{ label: 'Show gate', run: () => showActivity('design') }, { label: 'Open Work', run: () => showActivity('work') }]);
  let st = { repo: false };
  if (!preview) {
    if (dirtyBuffers()) return say('Save your open files before freezing: a handover copies what is on disk.', 'warning');
    st = await host.gitStatus();
    if (st.repo && !st.trusted) {
      if (!await host.gitTrust()) return say('Freezing needs git to check that what you freeze is committed. Trust this folder, or freeze from a registry outside git.', 'warning');
      st = await host.gitStatus();
    }
    if (st.repo && st.error) return say(`Cannot read git status: ${st.error}`, 'error');
    const dirty = st.repo ? Core.dirtyInputs(st.files || [], A.cfg) : [];
    if (dirty.length) return say(`Commit before freezing: ${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? ` and ${dirty.length - 3} more` : ''} ${dirty.length === 1 ? 'has' : 'have'} uncommitted changes. A handover must name a commit.`, 'warning', [...(retry ? [{ label: 'Commit and freeze', primary: true, run: () => commitAndFreeze(item, change, dirty, retry) }] : []), { label: 'Open source control', run: () => showActivity('scm') }]);
  }
  const inScope = new Set(item ? item.elements || [] : []);
  const touches = names => !item || (names || []).some(n => inScope.has(n));
  const boundIds = new Set(A.decisions.filter(d => d.status === 'bound' && touches(d.binds)).map(d => d.id));
  const read = async (dir, exts) => DraftReq.merged((await (dir === 'behaviour' ? host.listTree : host.list)(dir, exts)).map(f => ({ path: f.path, text: f.text })), OV && OV.files[dir]);
  const acKeep = a => { if (!item) return true; if (!Work.reqs(item).includes(a.requirement)) return false; if (a.element == null || a.element === '') return true; const el = Core.resolveElement(MDL, a.element); return !!el && touches([el.name]); };
  const only = (files, loaded, keep) => { const ok = new Set(loaded.filter(keep).map(x => x._path)); return files.filter(f => ok.has(f.path)); };
  const decisions = [];
  for (const d of A.decisions.filter(d => boundIds.has(d.id))) decisions.push({ path: d._path, text: (await host.read(d._path)) || '' });
  const modelText = OV ? OV.modelText : (await host.read(A.cfg.model)) || '';
  const modelFilesOnDisk = {};
  for (const p of Core.modelFiles(treePaths(A.tree), A.cfg.model)) if (p !== A.cfg.model) modelFilesOnDisk[p] = (await host.read(p)) || '';
  const { frozen } = item ? { frozen: null } : await computeForecast(modelText);
  const reqs = await read('requirements', ['.yaml', '.yml']), evs = await read('evals', ['.yaml', '.yml']), scs = await read('scenarios', ['.yaml', '.yml']), acs = await read('acceptance', ['.yaml', '.yml']);
  const refs = Dispatch.references(A.cfg.references);
  if (refs && refs.error) return say(refs.error, 'error');
  // Compiled agent contracts travel with a whole-model handover when a contracts command is configured.
  let contracts = null;
  if (!item && Contracts.settings(A.cfg.contracts) && !Contracts.settings(A.cfg.contracts).error) {
    const agentsDoc = Core.handoverAgents({ text: modelText, path: A.cfg.model, resolve: p => modelFilesOnDisk[p] ?? null }), agentsText = JSON.stringify(agentsDoc, null, 2) + '\n', cache = new Map();
    const resultText = await readText(Contracts.PATHS.result);
    for (const rel of agentsDoc.agents.length && resultText ? contractFiles(resultText) : []) cache.set(rel, await readText(rel));
    const c = Contracts.forFreeze({ resultText, agentsDoc, agentsText, hash: Core._shared.hash16, read: rel => cache.has(rel) ? cache.get(rel) : null });
    if (c.error) return say(c.error, 'warning');
    contracts = c.contracts || null;
  }
  // The UI half (D5): the gate has already checked the approval against the disk, so the disk hashes are the approved ones. The
  // holdout files are hashed here and never put in the plan; their text stays in ui/holdout/.
  let uiIn = null;
  if (A.ui && (A.ui.specs || []).length) {
    const pin = Ui.latestPin(A.ledger || []), previews = [];
    for (const f of A.ui.specs) {
      let sp; try { sp = JSON.parse(f.text); } catch { continue; }
      if (!sp || !sp.screen) continue;
      const ap = (A.ledger || []).filter(e => e.kind === 'ui_preview_approved' && e.screen === sp.screen).reduce((b, e) => (!b || (e._ts || 0) >= (b._ts || 0) ? e : b), null);
      previews.push({ screen: sp.screen, approved_ts: ap ? ap._ts || null : null, files: ap ? (A.ui.previews[sp.screen] || {}) : {} });
    }
    const holdouts = {};
    for (const h of A.ui.holdouts || []) holdouts[h.path.split('/').pop().replace(/\.json$/, '')] = Ui.sha256(h.text);
    uiIn = { specs: A.ui.specs, pack: A.ui.pack, pin: pin ? { name: pin.pack, hash: pin.hash } : null, previews, holdouts, layout: UiLayout.setting(A.cfg).on };
  }
  // The as-built facts, only to map tests to elements (D6): hashed into the id, never copied.
  const factsRaw = await readText('asbuilt/facts.json'), factsIn = factsRaw ? { text: factsRaw } : null;
  // An approved, unchanged landing of a requirement this handover carries travels in it (S5); Landing.approvalState judges, never the status.
  const lr = change ? changeLandings(change) : item ? Landing.forItem(A.landings, item, A.ledger) : Landing.forHandover(A.landings, A.requirements.map(r => String(r.id)), A.ledger);
  // The agent view of each reference's code map (RefMap.summary), when it has been extracted; a reference without one is a note, never a blocker.
  const referenceMaps = {};
  for (const r of refs && refs.refs ? refs.refs : []) {
    const t = await readText(RefMap.pathOf(r.key));
    try { const d = t ? JSON.parse(t) : null; if (d && d.schema === RefMap.SCHEMA && d.reference === r.key && RefMap.fits(d, r.kind)) referenceMaps[r.key] = RefMap.summary(d, r.kind); } catch { /* unreadable: treated as no map */ }
  }
  // A settled item with a required-screen refusal waiting: compare with an earlier handover of the design itself (ui_required is in the id, so the
  // switch would hide "already frozen"). Not already frozen: refuseScreen below refuses, so a plan built this way is never written.
  // The invariants the freeze carries are read from the file on disk, never from the editor buffer: dirtyInputs and the clean-commit contract are about the file.
  // A missing file is optional; any other read failure refuses the freeze.
  let invariantsOnDisk;
  let invariantsText = null;
  // Read, not exists-then-read: exists() is false for a refused symlink too, and that must refuse the freeze, not drop the rules.
  try { invariantsText = await host.read(Invariants.FILE); } catch (e) { if (!/ENOENT/.test(String(e && e.message || e))) invariantsText = { unreadable: String(e && e.message || e) }; }
  try { invariantsOnDisk = Invariants.parse(invariantsText, jsyaml.load); }
  catch (e) { return say(`Cannot freeze: ${Invariants.FILE} could not be read (${e.message || e}). Check the file is readable, then freeze again.`, 'warning'); }
  if (invariantsOnDisk.error && invariantsText && invariantsText.unreadable) return say(`Cannot freeze: ${Invariants.FILE} ${invariantsOnDisk.error.msg}. Check the file is a readable file inside the registry, then freeze again.`, 'warning');
  if (invariantsOnDisk.error) return say(`Cannot freeze: ${Invariants.FILE} line ${invariantsOnDisk.error.line}: ${invariantsOnDisk.error.msg}. Open the file and fix it, then freeze again.`, 'warning');
  let plan;
  try {
    plan = Core.handoverPlan({
      reuseId: change && change.reuse ? change.reuse : null,
      evidence: change ? (await Promise.all(change.units.filter(u => u.kind === 'item').map(u => freezeEvidence((A.work || []).find(i => String(i.id) === u.id))))).flat() : item ? await freezeEvidence(item) : [],
      features: await read('features', ['.yaml', '.yml']), invariants: invariantsOnDisk.list,
      landings: lr.items, ui: uiIn, uiRequired: Ui.requiredSetting(A.cfg).on && !(needScreen && wasSettled), facts: factsIn, testScenarios: await read('test-scenarios', ['.yaml', '.yml']), criteria: ACC, gaps: A.gaps || [], yamlDump: o => jsyaml.dump(o),
      date: new Date().toISOString().slice(0, 10), now: new Date().toISOString(), by: A.user, forecast: frozen,
      references: refs ? refs.refs : [], referenceMaps, contracts,
      // OpenAPI contracts the registry owns (contracts/openapi/*.yaml): the cross-repo seam, pinned like any other file.
      apiContracts: await read('contracts/openapi', ['.yaml', '.yml']),
      item: item && !change ? { id: item.id, requirement: Work.reqs(item), elements: item.elements || [] } : null,
      ...(change ? { change: change.id, units: change.units } : {}),
      model: { path: A.cfg.model, text: modelText, files: modelFilesOnDisk },
      requirements: item ? only(reqs, A.requirements, r => Work.reqs(item).includes(r.id)) : reqs,
      decisions,
      behaviour: await read('behaviour', ['.p', '.pproj']), pobserveExclude: PObserve.exclusions(A.cfg),
      vocabulary: await read('vocabulary', ['.yaml', '.yml']),
      evals: item ? only(evs, A.evals, e => touches([e.agent])) : evs,
      scenarios: item ? only(scs, A.scenarios, s => touches([s.artifact])) : scs,
      specs: Core.acceptanceSpecs({ model: MDL, criteria: ACC.filter(acKeep), inScope: item ? item.elements || [] : null, consoleAllow: (A.cfg.ux && A.cfg.ux.consoleAllow) || [], screens: (A.ui && A.ui.specs) || [], trees: approvedTrees() }),
      acceptance: item ? only(acs, ACC, acKeep) : acs,
      tokens: A.tokens != null ? { path: TOKENS, text: A.tokens } : null,
      domain: (A.packs || []).map(p => ({ key: p.key, text: p.text })),
      focus: item ? [] : [...new Set([...A.requirements.flatMap(r => r.elements || []), ...A.decisions.filter(d => boundIds.has(d.id)).flatMap(d => d.binds || [])].map(String))],
    });
  } catch (e) { return say(String(e.message || e), 'error'); }
  // A change re-sent after a Factory checkpoint keeps its handover name (F2 H2): same design as the folder holds is already frozen; a changed one is re-frozen in place.
  const reuse = change && change.reuse && (A.handovers || []).some(h => h && h.id === change.reuse) ? change.reuse : null;
  const oldHead = reuse ? await readText(`handovers/${reuse}/handover.yaml`) : null;
  const sameReuse = reuse && oldHead != null && Core.sameHandover(oldHead, plan.files[0].text) ? reuse : null;
  const already = Core.frozenAs(plan.id, reuse ? [] : A.handovers) || sameReuse;
  if (already && !dry) { if (!preview) toast(`This design is already frozen as ${already}: nothing a handover copies has changed since. A frozen handover is never rewritten.`, 'info', [{ label: 'Open handover', run: () => openFile(`handovers/${already}/handover.yaml`) }]); return { refused: `already frozen as ${already}`, already }; }
  if (needScreen && wasSettled) return refuseScreen();
  const bud = Core.budgetCheck(frozen, A.cfg.budget);
  const priced = Core.forecastSummary({ id: 'this handover', created: '', forecast: frozen, actual: null }).split('\n').filter(l => /^(Forecast|Covers)/.test(l)).concat(bud.lines.map(l => (bud.status === 'over' ? 'WARNING: ' : '') + l)).join('\n');
  // Named in the confirmation, not checked: a missing folder never refuses a freeze.
  const refNote = refs && refs.refs.length ? `\n\nRead-only references named in it (paths stay on this machine): ${refs.refs.map(r => `${r.key} (${r.kind}) at ${r.path}`).join('; ')}. designc does not check that they exist.` : '';
  const ask = (change
    ? `Send off change ${change.id}?\n\n${plural(change.units.length, 'unit')} in build order: ${change.units.map(u => u.id).join(', ')}.\n${reuse ? `The design changed since handover ${reuse} was frozen, so that handover is re-frozen in place under the same name (the Factory run names it), and ` : 'One handover is frozen on the change branch, and '} the branch is pushed and a registry PR into ${change.base || 'main'} is opened or updated (nothing merges until the code is built). The gate over its elements and requirements is green; ${scoped.outside} blocking clause${scoped.outside === 1 ? '' : 's'} outside them ${scoped.outside === 1 ? 'is' : 'are'} not counted.`
    : item
    ? `Freeze work item ${item.id}?\n\nIn scope: ${(item.elements || []).join(', ')}.\nThe handover holds the whole model with these elements marked, and only the requirement, decisions, scenarios and evals they touch. ${scoped.outside} blocking clause${scoped.outside === 1 ? '' : 's'} outside them ${scoped.outside === 1 ? 'is' : 'are'} not counted.${scoped.warnings.length ? `\n\n${plural(scoped.warnings.length, 'warning')} on these elements ${scoped.warnings.length === 1 ? 'is' : 'are'} still unanswered. They do not block this freeze.` : ''}`
    : `Freeze the whole design (${A.cfg.model}) as one handover?\n\n${priced}\n\nThe forecast is written into the handover and compared with the actual spend in Build.`) + refNote;
  const uncovered = plan.testsUnmapped && plan.testsUnmapped.length ? `\n\nNo existing test covers: ${plan.testsUnmapped.map(u => u.element).join(', ')}. The tests the agent writes are their only cover (tests.json).` : '';
  const unlanded = lr.skipped.length ? `\n\n${lr.skipped.map(s => `Landing ${s.requirement} is not approved (${s.reason}), so the handover does not carry its landing.`).join(' ')}` : '';
  const noted = (plan.notes || []).length ? `\n\n${plan.notes.join(' ')}` : '';
  return { plan, st, lr, frozen, reuse, confirmText: ask + uncovered + unlanded + noted };
}
// The approved landings a change's handover carries: each unit's own (an item's layer, a requirement's), without repeats.
function changeLandings(change) {
  const items = [], skipped = [], seen = new Set();
  for (const u of change.units) {
    const it = u.kind === 'item' ? (A.work || []).find(i => String(i.id) === u.id) : null;
    const r = u.kind === 'item' ? (it ? Landing.forItem(A.landings, it, A.ledger) : { items: [], skipped: [] }) : Landing.forHandover(A.landings, [u.id], A.ledger);
    for (const l of r.items) if (!seen.has(l.key)) { seen.add(l.key); items.push(l); }
    for (const l of r.skipped) if (!seen.has('skip:' + l.key)) { seen.add('skip:' + l.key); skipped.push(l); }
  }
  const by = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return { items: items.sort(by), skipped: skipped.sort(by) };
}
// Stage exactly the dirty design inputs, commit them with a generated message, then run the same freeze again. A git error stops it.
async function commitAndFreeze(item, change, dirty, retry) {
  const titles = Object.fromEntries((A.requirements || []).map(r => [r.id, r.title]));
  const msg = Core.designCommitMessage({ item, change, titles });
  const s = await host.gitStage(dirty);
  if (s && s.error) return toast(`Stage: ${s.error}`, 'warning');
  const c = await host.gitCommit(msg);
  if (c && c.error) return toast(`Commit: ${c.error}`, 'warning');
  Fresh.expire(); ensureFreshness();
  await retry();
}
async function freezeOnce(item, { confirmed = false } = {}) {
  const p = await freezePrepare(item, { retry: () => freezeHandover(item, { confirmed }) });
  if (p.refused) return;
  const { plan, st, frozen } = p;
  if (!confirmed && !confirm(p.confirmText)) return;
  // Preview pictures are binary: the main process copies them first, re-hashing every one against the id and writing nothing
  // unless all still match (a picture changed since approval refuses the freeze before any file is written).
  if ((plan.binaryCopies || []).length) {
    try { await host.uiCopyPreviews(plan.binaryCopies); } catch (e) { toast(`Not frozen: ${String(e.message || e)}`, 'error'); return; }
  }
  for (const f of plan.files) await host.write(f.path, f.text);
  const rev = plan.files[0].text.match(/^revision: r-(\w+)/m)[1];
  // An item handover follows the gate scoped to that item; recording the whole model's gate would say nothing about it.
  const gitNow = st.repo ? { commit: st.head || null, dirty: false } : null;
  const git = item ? gitNow : await recordGate('local', gitNow);
  await recordEvent('handover', { handover: plan.id, revision: rev, commit: git ? git.commit : null, dirty: false, ...(item ? { item: item.id } : {}) });
  A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll({ keepEditor: true });
  toast(`Handover ${plan.id} frozen at r-${rev}.`);
  if (G.state.repo && G.state.trusted) { // pre-fill the commit: staged, message written, review in Source control
    await host.gitStage([`handovers/${plan.id}`]); G.msg = `Freeze handover ${plan.id}`; await gitRefresh(); showActivity('scm');
  }
}

// ---------------------------------------------------------------- records
// The record converter's dry run (renderer/records-convert.js) over the loaded decisions, shown in Output. Writes nothing.
function checkRecords() {
  const out = RecordsConvert.convert(A.decisions.map(d => ({ path: d._path, doc: d })), { elements: [...A.model.elements.values()].map(e => e.name), requirements: A.requirements.map(r => String(r.id)) });
  appendOutput(`\n── ${new Date().toLocaleTimeString()}  record check for ${A.root.name}\n${RecordsConvert.describe(out)}\n`);
  showPanel('output');
  const n = out.filter(r => r.flags.length).length;
  toast(n ? `${plural(n, 'decision')} need a choice before converting to records. See Output.` : 'Every decision converts to a record cleanly.', n ? 'warning' : 'info');
}

// ---------------------------------------------------------------- checks
function appendOutput(s) { A.output += s; if (A.panel === 'output' && A.panelOpen) { const pre = $('#panelBody pre'); if (pre) { pre.textContent = A.output; $('#panelBody').scrollTop = 1e9; } else renderPanel(); } }
// P test cases of acceptance criteria (verified_by p) run through the same trusted runner, in the folder of the .pproj that lists them
// (renderer/prun.js says what to run; main.js check:run runs it). The result is a `check` event with `criterion` and `p_hash`.
const pCriteria = () => A.acceptance.filter(a => PModel.link(a, PModel.read([])) !== null);
async function probeP() {
  for (const [cmd, what] of [['dotnet --version', 'The .NET SDK'], ['p --version', 'The P tool']]) {
    appendOutput(`\n▶ toolchain  $ ${cmd}\n`);
    const r = await host.runCheck(`probe-${Date.now()}`, cmd, undefined, { p: true });
    if (r.cancelled) return { cancelled: true };
    if (r.code !== 0) return { reason: `${what} is not available (${cmd} exited ${r.code}). Install the .NET 8 SDK, then run: dotnet tool install --global P --version 3.1.0` };
  }
  return {};
}
// plans: PRun.plan results; baseOf(plan) is the ledger event's subject (criterion, or element + property + proof) beside check, source and p_hash.
async function runPPlans(plans, baseOf) {
  for (const pl of plans.filter(x => x.problem)) appendOutput(`\n⚠ ${pl.id} not run. ${pl.problem}.\n`);
  const runnable = plans.filter(x => !x.problem);
  if (!runnable.length) return true;
  const probe = await probeP();
  if (probe.cancelled) { appendOutput('Cancelled: folder not trusted.\n'); return false; }
  for (const pl of runnable) {
    const base = { ...baseOf(pl), check: pl.command, source: 'local', p_hash: pl.hash };
    if (probe.reason) {
      appendOutput(`✗ ${pl.id} could not run. ${probe.reason}\n`);
      await recordEvent('check', { ...base, outcome: 'fail', exit_code: 127, reason: PRun.TOOLCHAIN + probe.reason });
      continue;
    }
    appendOutput(`\n▶ ${pl.id}  ${pl.cwd}$ ${pl.command}\n`);
    const r = await host.runCheck(`${pl.id}-${Date.now()}`, pl.command, pl.cwd, { p: true });
    if (r.cancelled) { appendOutput('Cancelled: folder not trusted.\n'); return false; }
    const ok = r.code === 0;
    appendOutput(`${ok ? '✓ passed' : `✗ failed (exit ${r.code})`} in ${(r.ms / 1000).toFixed(1)}s\n`);
    await recordEvent('check', { ...base, outcome: ok ? 'pass' : 'fail', ms: r.ms, exit_code: r.code });
    appendOutput(`${ok ? '●' : '○'} ${pl.id} ${ok ? 'passing' : 'failing'}\n`);
  }
  return true;
}
const runPTargets = ids => runPPlans(ids.map(id => PRun.plan(A.acceptance.find(a => a.id === id), A.behaviourFiles || [], Core.pSlice(A.model))), pl => ({ criterion: pl.id }));
// A design property proved in the P model (renderer/health-status.js says what the badge means): the element's d.idempotent.p names the P test case,
// run like a criterion's. The ledger event is {element, property: idempotent, proof: model, p_hash}.
const idemDeclared = () => (A.model && A.model.elements && A.model.elements.size ? Core.idempotentDeclared(A.model) : []).filter(x => x.p);
const idemPlan = x => PRun.plan({ id: `${x.id} idempotent`, verified_by: ['p'], p: { test: x.p } }, A.behaviourFiles || [], Core.pSlice(A.model));
const runIdemTargets = labels => {
  const by = new Map(idemDeclared().map(x => [x.id, x]));
  const plans = labels.filter(l => by.has(l)).map(l => ({ ...idemPlan(by.get(l)), element: l }));
  return runPPlans(plans, pl => ({ element: pl.element, property: 'idempotent', proof: 'model' }));
};
async function runChecks(list, pIds, idemIds) {
  if (A.running) { toast('Checks are already running.'); return; }
  // Run All Decision Checks (no list) includes every P criterion; a single decision or criterion runs alone.
  const ptargets = pIds || (list || idemIds ? [] : pCriteria().map(a => a.id));
  const itargets = idemIds || (list || pIds ? [] : idemDeclared().map(x => x.id));
  // A check written as a description is reported and not run: the shell could only fail it, and that failure would say nothing about the decision.
  const written = d => Records.runs(d).filter(c => c && !/^TODO/.test(c));
  const targets = (list || A.decisions).filter(d => written(d).length);
  if (!targets.length && !ptargets.length && !itargets.length) {
    const todo = (list || A.decisions).filter(d => Records.runs(d).some(c => /^TODO/.test(c)));
    toast(todo.length ? `${todo.map(d => d.id).join(', ')} only ${todo.length === 1 ? 'has' : 'have'} a leftover TODO placeholder, not a check. Accept and business decisions can use Write the check; proof about built code belongs in an acceptance case.` : 'No decision has a runnable check yet.', 'warning');
    return;
  }
  A.running = true; showPanel('output'); renderStatus();
  appendOutput(`\n── ${new Date().toLocaleTimeString()}  running checks for ${[targets.length ? plural(targets.length, 'decision') : '', ptargets.length ? plural(ptargets.length, 'P test case') : '', itargets.length ? plural(itargets.length, 'idempotent property') : ''].filter(Boolean).join(' and ')} in ${A.root.name}\n`);
  let skipped = 0;
  try {
    for (const d of targets) {
      let pass = true, ran = 0;
      for (const cmd of written(d)) {
        const problem = Policy.checkProblem(cmd);
        if (problem) { skipped++; appendOutput(`\n⚠ ${d.id}  ${cmd}\nNot run. ${problem} Rewrite it as a shell command that exits 0 when the decision holds, or start it with TODO until the script exists.\n`); continue; }
        appendOutput(`\n▶ ${d.id}  $ ${cmd}\n`);
        const r = await host.runCheck(`${d.id}-${Date.now()}`, cmd);
        if (r.cancelled) { appendOutput('Cancelled: folder not trusted.\n'); return; }
        const ok = r.code === 0; pass = pass && ok; ran++;
        appendOutput(`${ok ? '✓ passed' : `✗ failed (exit ${r.code})`} in ${(r.ms / 1000).toFixed(1)}s\n`);
        const hint = ok ? null : Policy.checkFailHint(cmd, r.code, A.platform);
        if (hint) appendOutput(`${hint} A check runs as a command in ${A.root.name}.\n`);
        await recordEvent('check', { decision: d.id, check: cmd, outcome: ok ? 'pass' : 'fail', source: 'local', ms: r.ms, exit_code: r.code });
      }
      appendOutput(ran ? `${pass ? '●' : '○'} ${d.id} ${pass ? 'passing' : 'failing'}\n` : `○ ${d.id} not checked: no check is a command yet\n`);
    }
    if (ptargets.length && !await runPTargets(ptargets)) return;
    if (itargets.length && !await runIdemTargets(itargets)) return;
  } finally { A.running = false; renderStatus(); }
  if (skipped) toast(`${plural(skipped, 'check')} read as descriptions, not commands, and were not run. See Output.`, 'warning', [{ label: 'Show output', run: () => showPanel('output') }]);
}

// ---------------------------------------------------------------- LLM (grill-me, proposal drafting)
function parseJson(text) { const t = String(text || '').replace(/^[\s\S]*?```(?:json)?\s*/i, m => (m.includes('```') ? '' : m)).replace(/```[\s\S]*$/, ''); const s = t.indexOf('{'), e = t.lastIndexOf('}'); return JSON.parse(t.slice(s, e + 1)); }
function llmError(r) {
  if (r.error === 'blocked') return [r.message, []];
  if (r.error === 'not_configured') return ['The agent needs a model. Use Set up this folder to choose a model provider, or set llm in designc.json.', [{ label: 'Open designc.json', run: () => openFile('designc.json') }]];
  if (r.error === 'no_key') return [`Set the ${r.env} environment variable to your model key, then restart designc.`, []];
  if (r.error === 'no_gcloud' || r.error === 'no_adc') return [`${r.error === 'no_gcloud' ? 'gcloud is not installed.' : 'Google credentials are not set up.'} ${r.hint}`, []];
  if (r.error === 'no_project') return ['Set llm.project in designc.json (Set up this folder has a field for it), or GOOGLE_CLOUD_PROJECT in your environment.', []];
  if (r.error === 'no_claude' || r.error === 'claude_too_old') return [`${r.message || 'Claude Code was not found.'} ${r.hint}`, []];
  if (r.error === 'invalid' && r.message) return [r.message, []];
  if (r.error === 'invalid') return ['The llm settings in designc.json are not valid. Open Set up this folder to check the provider, project, region and model.', []];
  if (r.error === 'http') return [`The model provider answered ${r.status}: ${r.message}`, []];
  return [`Couldn't reach the model provider: ${r.message || r.error}`, []];
}
async function grill() {
  if (!A.root || A.grill.busy) return;
  showActivity('design'); A.grill.busy = true; A.grill.error = null; renderSidebar();
  const live = A.diags.filter(f => !f.suppressed).map(f => `${f.code} ${f.sev} on ${f.loc.label} (line ${f.loc.line}): ${f.msg}`);
  const needs = A.ledger.filter(e => e.kind === 'needs_decision' && e.status === 'open').map(e => `${e.id}: ${e.question} (task ${e.task}, element ${elementLabel(e.element)})`);
  const sys = 'You are grill-me, the interrogation step of a system design compiler. The design (Structurizr DSL with d.* design properties) is the source of truth; code is generated from it. You ask questions; you never decide. ' + Untrusted.RULE;
  const user = `Ask the 3 to 5 questions the designer most needs to answer before this design is handed to the coding pipeline. Prioritise error findings, undeclared properties on critical paths, open needs-decision items from the pipeline, and untraced requirements. Each question must be concrete and about this design. Set business=true only when a product owner, not an engineer, must answer.

MODEL:
${Untrusted.wrap(A.cfg.model, A.modelText.slice(0, 30000))}

OPEN FINDINGS:
${Untrusted.wrap('findings', live.join('\n') || 'none')}

DECISIONS:
${Untrusted.wrap('decisions', A.decisions.map(d => `${d.id} [${d.status}, ${d.effect}] ${d.statement}`).join('\n') || 'none')}

REQUIREMENTS:
${Untrusted.wrap('requirements', A.requirements.map(r => `${r.id}: ${r.title} -> ${(r.elements || []).join(', ')}`).join('\n') || 'none')}

WAITING ON A DECISION:
${Untrusted.wrap('needs-decision items', needs.join('\n') || 'none')}

Reply with JSON only:
{"questions":[{"question":"...","why":"one sentence tying it to a finding, requirement or pipeline item","code":"DC00n or null","element":"exact element name or null","business":false,"suggested_decision":"...","suggested_edit":"the d.* properties and a d.why rationale to set on the element in the model"}]}`;
  if (!Setup.llmReady(A.cfg.llm) && grillInPanel(`Grill me on this design. Ask the 3 to 5 questions I most need to answer before it is handed to the coding pipeline, one at a time, waiting for my answer before the next. Prioritise error findings, undeclared properties on critical paths, open needs-decision items and untraced requirements; say for each why it matters and whether a product owner rather than an engineer must answer. Read the model, findings, gate and decisions with your designc tools. When an answer settles something, offer to mint a decision; never bind one.`)) {
    A.grill.busy = false; renderSidebar(); return;
  }
  const r = await host.chat([{ role: 'system', content: sys }, { role: 'user', content: user }]);
  A.grill.busy = false;
  if (r.error) { const [msg, acts] = llmError(r); A.grill.error = msg; toast(msg, 'warning', acts); }
  else { try { A.grill.questions = (parseJson(r.text).questions || []).slice(0, 5); } catch { A.grill.error = 'Grill-me replied without usable JSON. Try again.'; } }
  renderSidebar();
}
async function draftProposals() {
  if (A.drafting) return;
  const escapes = A.ledger.filter(e => e.kind === 'escape').map(e => ({ id: e.id, element: e.element, description: e.description, caught_by: e.caught_by || null, code: e.code || null }));
  if (!escapes.length) { toast('There are no escapes to learn from yet.'); return; }
  A.drafting = true; renderSidebar();
  const r = await host.chat([
    { role: 'system', content: 'You are the analyst in Improve, the evals and improvement loop of a design-to-code factory. You propose changes to the factory, never to the product, and never apply them. ' + Untrusted.RULE },
    { role: 'user', content: `Design is the design compiler (lint rules DC001-DC006, P behavioural models, grill-me questions, a definition-of-ready gate). Build is the agentic coding pipeline (planner, executor agents, routing, verify).
RULES: ${JSON.stringify(Core.RULES.map(x => ({ code: x.code, title: x.title, source: x.source })))}
ESCAPES: ${Untrusted.wrap('escapes', JSON.stringify(escapes))}
EXISTING PROPOSALS: ${Untrusted.wrap('proposals', JSON.stringify(A.proposals.map(p => p.statement)))}
Propose up to 3 changes. Each cites one escape id, targets the stage that should have caught it, does not duplicate an existing proposal, and says how to prove it works.
Reply with JSON only: {"proposals":[{"kind":"lint rule|P property|grill-me question|gate clause|eval case|routing","statement":"...","evidence":"escape id","check":"..."}]}` }]);
  A.drafting = false;
  if (r.error) { const [msg, acts] = llmError(r); toast(msg, 'warning', acts); renderSidebar(); return; }
  let list = []; try { list = parseJson(r.text).proposals || []; } catch { toast('The analyst replied without usable JSON. Try again.', 'warning'); }
  for (const p of list.slice(0, 3)) await newProposal({ ...p, drafted: true });
  renderSidebar();
}

// ---------------------------------------------------------------- views: shell
// Toggles like the VS Code activity bar: for a click on an activity icon only. Programmatic "go to this view" uses showActivity.
function setActivity(a) {
  if (A.activity === a && A.sidebarOpen) { A.sidebarOpen = false; applyActivity(a); }
  else showActivity(a);
}
// Always opens the view and its sidebar.
function showActivity(a) { A.activity = a; A.sidebarOpen = true; applyActivity(a); }
function applyActivity(a) {
  $('#shell').classList.toggle('nosidebar', !A.sidebarOpen);
  document.querySelectorAll('#activity button').forEach(b => b.setAttribute('aria-selected', String(A.sidebarOpen && b.dataset.act === a)));
  if (a === 'build' && A.sidebarOpen && A.root) openSpecial('special:build');
  if (a === 'improve' && A.sidebarOpen && A.root) openSpecial('special:improve');
  if (a === 'codemap' && A.sidebarOpen && A.root) openSpecial('special:codemap');
  if (a === 'canvas' && A.sidebarOpen && A.root) openSpecial(typeof mmAvailable === 'function' && mmAvailable() ? 'special:codemap' : 'special:canvas');   // C3: the Canvas view is an alias for the merged map when there is a code map
  if (a === 'deployment' && A.sidebarOpen && A.root) openSpecial('special:deployment');
  if (a === 'topology' && A.sidebarOpen && A.root) openSpecial('special:topology');
  if (a === 'work' && A.sidebarOpen && A.root) openSpecial('special:work');
  if (a === 'study' && A.sidebarOpen && A.root) openSpecial('special:study');
  if (a === 'parity' && A.sidebarOpen && A.root) openSpecial('special:parity');
  if (a === 'mockups' && A.sidebarOpen && A.root) openSpecial('special:mockups');
  renderSidebar(); renderBadges();   // a view you are in keeps its icon; one you leave may hide
}
function showPanel(p) { A.panel = p; A.panelOpen = true; $('#workbench').classList.remove('nopanel'); renderPanel(); }
function renderAll() {
  renderTabs(); renderCrumbs(); renderSidebar(); renderSheet(); renderPanel(); renderStatus(); renderBadges();
  if (typeof renderComposeNotice === 'function') renderComposeNotice();   // goes once a UI pack is pinned
  if (A.active && A.active.startsWith('special:')) renderSpecial();
  if (!A.active) renderWelcome();
}
function renderBadges() {
  // Deployment and Agent topology only mean something when the model has what they draw: otherwise their buttons are hidden.
  // The menus and the command palette still open them, and a view that is open keeps its button. "Empty" is what each view itself says.
  const dep = document.querySelector('[data-act="deployment"]');
  if (dep) dep.hidden = !(A.model && Core.deploymentChoices(A.model).length) && A.activity !== 'deployment';
  const top = document.querySelector('[data-act="topology"]');
  if (top) top.hidden = !(A.model && Core.agentTopology(A.model).agents) && A.activity !== 'topology';
  const g = A.gate && A.model && A.model.elements.size ? viewGate().clauses.length : 0;
  const b1 = $('#badge-design'); b1.textContent = g; b1.className = 'badge' + (g ? ' on bad' : '');
  const nd = openNeedsNow().length;
  const b2 = $('#badge-build'); b2.textContent = nd; b2.className = 'badge' + (nd ? ' on' : '');
  const un = A.ledger.filter(e => e.kind === 'escape' && !e.caught_by).length;
  const un2 = un + (A.tel.runs.length ? telSuggestions().length : 0);
  const b3 = $('#badge-improve'); b3.textContent = un2; b3.className = 'badge' + (un2 ? ' on' : '');
  const nf = G.state && G.state.trusted && G.state.files ? G.state.files.length : 0;
  const b5 = $('#badge-scm'); b5.textContent = nf; b5.className = 'badge' + (nf ? ' on' : '');
  const dc = A.drift ? A.drift.undeclared.length + A.drift.unknownEls.length : 0;
  const b4 = $('#badge-codemap'); b4.textContent = dc; b4.className = 'badge' + (dc ? ' on' : '');
  const wd = typeof WK !== 'undefined' && WK.digest ? WK.digest.needs.length + WK.digest.failed.length : 0;
  const b6 = $('#badge-work'); b6.textContent = wd || ''; b6.className = 'badge' + (wd ? ' on bad' : '');
}
function tabTitle(id) { return tabBase(id) + (typeof playTag === 'function' ? playTag(id) : ''); }
function tabBase(id) { return id === 'special:setup' ? 'Set up' : id === 'special:compare' ? 'Compare' : id === 'special:build' ? 'Build' : id === 'special:improve' ? 'Improve' : id === 'special:codemap' ? 'Code map' : id === 'special:canvas' ? 'Canvas' : id === 'special:deployment' ? 'Deployment' : id === 'special:topology' ? 'Agent topology' : id === 'special:work' ? 'Work' : id === 'special:review' ? 'Review' : id === 'special:study' ? 'Study' : id === 'special:parity' ? 'Parity' : id === 'special:mockups' ? 'Mockups' : id === 'special:wizard' ? 'Wizard' : id === 'special:readiness' ? 'Readiness' : id.split('/').pop(); }
function renderTabs() {
  $('#tabs').innerHTML = A.tabs.map(id => {
    const b = A.buffers.get(id); const [cls, ch] = id.startsWith('special:') ? ['special', id === 'special:setup' ? 'SET' : id === 'special:compare' ? 'GIT' : id === 'special:build' ? 'BD' : id === 'special:codemap' ? 'AB' : id === 'special:canvas' ? 'CV' : id === 'special:deployment' ? 'DP' : id === 'special:topology' ? 'AT' : id === 'special:work' ? 'WK' : id === 'special:review' ? 'RV' : id === 'special:study' ? 'ST' : id === 'special:parity' ? 'PY' : id === 'special:mockups' ? 'MK' : id === 'special:wizard' ? 'WZ' : id === 'special:readiness' ? 'RD' : 'IM'] : iconFor(id.replace(/^code:/, ''));
    return `<div class="tab ${id === A.active ? 'active' : ''} ${b && b.dirty ? 'dirty' : ''}" data-tab="${esc(id)}" title="${esc(id)}" role="tab" aria-selected="${id === A.active}"><span class="ticon ${cls}">${esc(ch)}</span>${esc(tabTitle(id))}<button class="x" data-close="${esc(id)}" aria-label="Close ${esc(tabTitle(id))}">✕</button></div>`;
  }).join('');
  const on = $('#tabs .tab.active'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function renderCrumbs() {
  const id = A.active;
  $('#crumbs').innerHTML = !id ? '' : id.startsWith('special:') ? `<span>${esc(A.root ? A.root.name : '')}</span>›<span>${{ 'special:build': 'Build (coding pipeline)', 'special:improve': 'Improve (evals and improvement)', 'special:codemap': 'Code map (as built)', 'special:canvas': 'Canvas (draw the design)', 'special:deployment': 'Deployment (where it runs)', 'special:topology': 'Agent topology (who calls what)', 'special:work': 'Work (items in progress)', 'special:review': 'Review (error analysis)', 'special:study': 'Study (learn before deciding)', 'special:parity': 'Parity (new app against legacy)', 'special:mockups': 'Mockups (draft a screen live)', 'special:wizard': 'Work item wizard', 'special:compare': 'Compare with revision', 'special:setup': 'Set up this folder', 'special:readiness': 'Readiness (what this folder still needs)' }[id]}</span>`
    : id.startsWith('code:@') ? id.slice(6).split('/').map(esc).join(' › ') + ' <span style="margin-left:8px">(read-only)</span>'
    : id.startsWith('code:') ? [String(A.cfg.codebase || '').split('/').pop(), ...id.slice(5).split('/')].map(esc).join(' › ') + ' <span style="margin-left:8px">(read-only)</span>'
    : [A.root ? A.root.name : '', ...id.split('/')].map(esc).join(' › ');
}
function renderStatus() {
  const st = $('#status');
  if (!A.root) { st.className = 'statusbar nofolder'; st.innerHTML = `<button data-s="open">No folder open</button>`; return; }
  st.className = 'statusbar';
  const live = A.diags.filter(d => !d.suppressed);
  const e = live.filter(d => d.sev === 'error').length + A.model.errors.length + A.yamlErrors.length + A.invariantProblems.length + A.ledgerErrors.length, w = live.filter(d => d.sev === 'warning').length;
  const g = viewGate(); const hasModel = A.model && A.model.elements.size;
  const pos = A.cursor && A.active && !A.active.startsWith('special:') ? `Ln ${A.cursor.lineNumber}, Col ${A.cursor.column}` : '';
  const lang = A.active && !A.active.startsWith('special:') ? ({ structurizr: 'Structurizr DSL', yaml: 'YAML', p: 'P', json: 'JSON', markdown: 'Markdown', csharp: 'C#', fsharp: 'F#', xml: 'XML', python: 'Python', typescript: 'TypeScript', javascript: 'JavaScript', sql: 'SQL' }[langFor(A.active)] || 'Plain Text') : '';
  const llm = Setup.llmReady(A.cfg.llm) ? `LLM: ${A.cfg.llm.model}` : 'LLM: not configured';
  st.innerHTML = `<button data-s="folder" title="${esc(A.root.root)}">${esc(A.root.name)}</button>
    <button data-s="problems" title="Problems"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5"/></svg>${e}<svg viewBox="0 0 16 16"><path d="M8 2l6.5 12h-13z"/><path d="M8 6.5v3.5M8 12v.5"/></svg>${w}</button>
    ${A.running ? '<button data-s="output">Running checks…</button>' : ''}
    ${playStatusHtml()}
    ${gitStatusButton()}
    <div class="spacer"></div>
    ${pos ? `<button>${pos}</button>` : ''}${lang ? `<button>${lang}</button>` : ''}
    ${A.ready ? `<button data-s="ready" class="${A.ready.summary.missing ? 'gate-no' : ''}" title="What designc and Factory still need in this folder">${A.ready.summary.missing ? `Setup: ${A.ready.summary.missing} missing` : 'Ready'}</button>` : ''}
    ${A.settingsPending ? '<button data-s="approve" title="designc.json names addresses that would receive secrets or programs to run. Review and approve them.">Approve settings</button>' : ''}
    <button data-s="tel" title="Langfuse telemetry (click to refresh)">${A.tel.loading ? 'Langfuse: loading…' : A.tel.error ? (A.tel.error.error === 'not_configured' ? 'Langfuse: off' : 'Langfuse: error') : A.tel.meta ? `Langfuse${A.tel.meta.source === 'sample' ? ' (sample)' : ''}: ${plural(A.tel.runs.length, 'run')}` : 'Langfuse: off'}</button>
    <button data-s="llm" title="Model gateway for grill-me and drafting">${esc(llm)}</button>
    ${hasModel ? `<button>${modelRev()}</button><button data-s="gate" class="${g.ready ? '' : 'gate-no'}" title="The whole project's gate. A change can have blockers of its own: see Send off.">${g.ready ? 'Gate: ready to hand over' : `Gate: ${g.clauses.length} blocking`}${(g.warnings || []).length ? ` · ${g.warnings.length} worth a look` : ''}</button>` : ''}`;
}

// ---------------------------------------------------------------- sidebar
function section(key, title, body, actions = '') {
  const closed = A.collapsed.has(key);
  return `<div class="sec ${closed ? 'closed' : ''}" data-sec="${key}"><div class="sec-h" data-toggle="${key}"><span class="tw">${closed ? '▸' : '▾'}</span>${esc(title)}<span class="acts">${actions}</span></div><div class="sec-b">${body}</div></div>`;
}
function renderSidebar() {
  const titles = { explorer: 'Explorer', design: 'Design', codemap: 'Code map · as built', build: 'Build', improve: 'Improve', scm: 'Source control', deployment: 'Deployment', topology: 'Agent topology', work: 'Work', study: 'Study', parity: 'Parity', mockups: 'Mockups' };
  $('#sbTitle').textContent = titles[A.activity];
  const body = $('#sbBody');
  if (!A.root) { body.innerHTML = `<div class="hint">You have not opened a folder yet.</div><button class="btn primary block" data-a="open">Open design folder</button><button class="btn block" data-a="sample">Try the sample project</button><button class="btn block" data-a="tour">Take the tour</button>`; return; }
  if (A.activity === 'explorer') body.innerHTML = (A.kind === 'ui' ? section('ui', 'UI', uiBody()) : '') + section('files', A.root.name, treeHTML(A.tree, 0) || '<div class="hint">This folder is empty.</div>');
  else if (A.activity === 'design') body.innerHTML = designSidebar();
  else if (A.activity === 'build') body.innerHTML = buildSidebar();
  else if (A.activity === 'codemap') body.innerHTML = codemapSidebar();
  else if (A.activity === 'scm') body.innerHTML = gitSidebar();
  else if (A.activity === 'deployment') body.innerHTML = deploymentSidebar();
  else if (A.activity === 'topology') body.innerHTML = topologySidebar();
  else if (A.activity === 'work') body.innerHTML = workSidebar();
  else if (A.activity === 'study') body.innerHTML = studySidebar();
  else if (A.activity === 'parity') body.innerHTML = paritySidebar();
  else if (A.activity === 'mockups') body.innerHTML = mockupsSidebar();
  else body.innerHTML = improveSidebar();
  if (A.activity === 'explorer') body.innerHTML += gitHistorySection();
  if (A.activity === 'explorer') body.innerHTML += handoverCompareSection();
}
function treeHTML(nodes, depth) {
  return nodes.map(n => {
    const pad = `style="--indent:${12 + depth * 12}px"`;
    if (n.dir) {
      const open = A.expanded.has(n.path);
      return `<div class="row" ${pad} data-dir="${esc(n.path)}"><span class="tw">${open ? '▾' : '▸'}</span><span class="lbl">${esc(n.name)}</span></div>${open ? treeHTML(n.children, depth + 1) : ''}`;
    }
    const [, ch] = iconFor(n.path); const b = A.buffers.get(n.path);
    const errs = n.path === A.cfg.model || (A.model.sources || []).some(s => s.path === n.path) ? A.diags.filter(d => !d.suppressed && d.sev === 'error' && Core.locFile(d.loc, A.cfg.model) === n.path).length + A.model.errors.filter(e => Core.locFile(e, A.cfg.model) === n.path).length : [...A.yamlErrors, ...A.ledgerErrors].filter(e => e.path === n.path).length;
    return `<div class="row ${A.active === n.path ? 'active' : ''}" ${pad} data-file="${esc(n.path)}"><span class="tw"></span><span class="fi">${esc(ch)}</span><span class="lbl" style="${errs ? 'color:var(--err)' : ''}">${esc(n.name)}${b && b.dirty ? ' ●' : ''}</span>${errs ? `<span class="desc" style="color:var(--err)">${errs}</span>` : ''}${/^(ledger|handovers)\//.test(n.path) ? '' : `<button class="rowdel" data-delfile="${esc(n.path)}" title="Delete ${esc(n.name)}">×</button>`}</div>`;
  }).join('');
}
const pLast = id => (A.ledger || []).filter(e => e.kind === 'check' && e.criterion === id).sort((a, b) => (b._ts || 0) - (a._ts || 0))[0] || null;
const pRunState = id => { const l = pLast(id); return l ? (l.outcome === 'pass' ? 'pass' : 'fail') : ''; };
const pRunTitle = id => { const l = pLast(id); return !l ? 'The P test case has not been run' : l.outcome === 'pass' ? 'The P test case passed on its last run' : l.reason ? `The P test case could not run: ${String(l.reason).replace(PRun.TOOLCHAIN, '')}` : 'The P test case failed on its last run'; };
// The Design card's check marker: a dot for pass / no result; amber 'to build' for a red check; red 'failing' only for a regression; nothing for a receipt.
function checkDot(d) {
  const v = Core.checkVerdict(A.ledger, d);
  return v === 'pass' ? '<span class="dot pass" title="Last check passed"></span>' : v === 'none' ? '<span class="dot" title="No check result yet"></span>' : '';
}
function checkTag(d) {
  const v = Core.checkVerdict(A.ledger, d);
  if (v === 'build') return '<span class="tag warning" title="Red until it\'s built. Blocks only at merge">to build</span>';
  return v === 'regressed' ? '<span class="tag fail" title="Was passing, now failing">failing</span>' : '';
}
const CLAUSE_LABEL = { parse: 'model', registry: 'file', duplicate: 'duplicate', finding: 'finding', decision: 'decision', evidence: 'evidence', check: 'check', promotion: 'promotion', assumption: 'assumption', requirement: 'requirement', scenario: 'scenario', acceptance: 'acceptance', domain: 'domain', ui: 'UI', tokens: 'tokens', contracts: 'contract', unpinned_contract: 'API contract', eval: 'eval', needs: 'pipeline', ref: 'reference' };
const CLAUSE_ORDER = Object.keys(CLAUSE_LABEL);
// Blocking items in the order they are best worked through; i stays the index into the gate's clauses.
function gateOrder(clauses) {
  const rank = c => { const r = CLAUSE_ORDER.indexOf(c.kind); return r < 0 ? CLAUSE_ORDER.length : r; };
  return clauses.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i);
}
// What the person does next, for clauses whose text names the problem but not the fix.
function clauseHelp(c) {
  if (c.kind === 'evidence' && / without evidence$/.test(c.text)) return 'A business decision is agreed by whoever owns the business. If that is someone else, link to where they agreed it: a ticket, an issue or meeting notes. If it is you, say so and your bind is the record.';
  if (c.kind === 'decision' && / accepts a risk without a bound business decision$/.test(c.text)) return 'Keeping a risk is a business call, not a technical one. Point this decision at the business decision that agreed the risk, or draft one and get it agreed.';
  if (c.kind === 'acceptance' && / is a UI element with no acceptance criterion$/.test(c.text)) return 'A UI element needs a criterion with one case per state: ready, loading, empty and error (and forbidden behind a sign-in). Use New criterion in the Acceptance section.';
  if (c.kind === 'ref') return c.ref && c.ref.fix ? `One candidate: ${c.ref.fix.to}. Use it, or fix the value by hand.` : c.ref && c.ref.kind === 'ambiguous' ? 'More than one thing has that name. Write the System/Container path, or rename one of them.' : 'The name is not in the model or registry any more (renamed, deleted or mistyped). Fix the value in the file, or restore what it names.';
  if (c.kind === 'tokens') return 'Edit design-tokens/tokens.json: raise the text size, or lower Smallest text allowed in Set up if that is intended.';
  if (c.kind === 'acceptance' && /: no case for state /.test(c.text)) return 'Add a case for that state to the criterion file: what the user sees (given, then).';
  if (c.kind === 'parse') return 'Fix the model first: the errors are underlined in the editor and listed in Problems. Nothing else can be judged until it parses.';
  if (c.kind === 'registry' && /^invariants\.yaml\b/.test(c.text)) return 'Open invariants.yaml and change what the sentence names: the Invariants section in Design edits the same file. Until it is valid, a freeze is refused.';
  if (c.kind === 'registry') return 'Open the file and fix the YAML (indentation, a missing colon or an unclosed quote). Until it parses, the gate cannot read it.';
  if (c.kind === 'duplicate') return 'Two files use this id. Rename one or delete the one made by mistake.';
  if (c.kind === 'decision' && / has kind /.test(c.text)) return 'Set kind to business or technical in the decision file.';
  if (c.kind === 'decision' && / has no check$/.test(c.text)) return 'A bound technical decision needs a check. Use Draft a check: the agent writes the script, tells you when it passes and fails, and you approve it once.';
  if (c.kind === 'decision' && /builds a fix but names no work item$/.test(c.text)) return 'Add work: <item id> to the decision, or change its effect. Create the item in Work if there is none.';
  if (c.kind === 'decision' && /: work item .* does not exist$/.test(c.text)) return 'Fix the work: id in the decision, or create that item in Work.';
  if (c.kind === 'decision' && /, but the model still raises it$/.test(c.text)) return 'Either the model still has the problem (fix the model), or the decision is wrong (supersede it and record a new one).';
  if (c.kind === 'assumption') return 'Each assumption needs text and a review_by date written as YYYY-MM-DD. Fix them in the decision file.';
  if (c.kind === 'evidence' && /evidence must be an https URL$/.test(c.text)) return 'Evidence is a link to where the business agreed this, starting with https://.';
  if (c.kind === 'scenario') return 'Open the scenario in scenarios/ and complete it: artifact (an element in the model), attribute and measure. For a failing fitness function, run it and read the output.';
  if (c.kind === 'unpinned_contract') return 'A relationship of this requirement crosses repos without a pinned contract. Name the operation (d.operation) or event (d.message) the relationship carries, and pin it in an OpenAPI file under contracts/openapi/ or a domain pack.';
  if (c.kind === 'eval' && !(c.agent && c.evalId)) return 'Open the eval in evals/ and fix it, or add one for the agent named. It needs a command, a results path and thresholds.';
  if (c.kind === 'domain') return 'Open the domain pack in domain/ (or its source registry) and fix what the line names, then pin it again.';
  return '';
}
function evidenceHost(c) { const m = c.kind === 'evidence' && /evidence host (\S+) is not allowed/.exec(c.text); return m ? m[1] : null; }
// "Record for all n" when the same code fires on 2 or more elements in the gate (errors and worth-a-look together).
function batchBtn(f, gate, item) {
  const n = Decisions.batchFor(gate || A.gate, { finding: f }, { decisions: A.decisions }).length, fi = A.diags.indexOf(f);
  return n >= 2 && fi >= 0 ? `<button class="lnk" data-batchfi="${fi}"${item ? ` data-batchitem="${esc(item)}"` : ''} title="One dialog, one decision per element you tick; you write each reason">Record for all ${n}</button>` : '';
}
function clauseActions(c) {
  if (c.kind === 'factory') return fcActions(c);
  const b = (attr, v, label, title) => `<button class="lnk" ${attr}="${esc(String(v))}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</button>`;
  if (c.kind === 'finding') { const fi = A.diags.indexOf(c.finding), dec = Core.decisionsFor(c.finding, A.decisions)[0]; if (dec) return b('data-file', dec._path, decisionNote(dec), 'Open the decision'); return fi < 0 ? '' : b('data-fixfi', fi, 'Record decision') + batchBtn(c.finding) + (c.finding.sev !== 'note' && !c.finding.unknown ? b('data-accfi', fi, 'Accept risk') + b('data-bldfi', fi, 'Build it') : '') + b('data-askfi', fi, 'Ask the tutor'); }
  if (c.kind === 'decision' && / has no check$/.test(c.text) && c.decision && offerChecker(A.decisions.find(x => x.id === c.decision))) return b('data-draftcheck', c.decision, 'Draft a check', 'The agent drafts the check script; you read it before it is saved');
  if (c.kind === 'decision' && / is (minted|checked), not bound$/.test(c.text)) return b('data-bind', c.decision, 'Bind', 'Bind the decision after reading it');
  if (c.kind === 'domain' && c.pack && /not pinned|changed in its registry|edited after/.test(c.text)) return b('data-pin', c.pack, /edited after|changed in/.test(c.text) ? 'Re-pin' : 'Pin', 'Copies the pack from its registry into domain/ and records that you accepted it');
  if (c.kind === 'ui' && /No UI pack is pinned|is not pinned|edited after it was pinned|changed in its registry/.test(c.text)) return b('data-pinui', c.pack || '*', /edited after|changed in/.test(c.text) ? 'Re-pin' : 'Pin', 'Copies the UI pack from its registry into ui/pack/, after showing what changes, and records that you accepted it');
  if (c.kind === 'ref' && c.file) return (c.ref && c.ref.fix ? b('data-fixref', `${c.file}|${c.ref.fix.field}|${c.ref.fix.from}|${c.ref.fix.to}`, `Use ${c.ref.fix.to}`, 'Replaces the value in the file with the one candidate') : '') + b('data-file', c.file, 'Open file');
  if (c.kind === 'promotion') return b('data-bind', c.decision, 'Re-bind', 'Records the current state of what the decision binds as accepted');
  if (c.kind === 'check') {
    const d = A.decisions.find(x => x.id === c.decision), runs = d ? Records.runs(d) : [];
    const todo = offerChecker(d), real = runs.some(x => x && !/^TODO/.test(x));
    const run = b('data-run', c.decision, 'Run check');
    const write = b('data-wcheck', c.decision, 'Write the check', 'The agent drafts the check script; you read it before it is saved');
    if (/last check failed$/.test(c.text)) return run + b('data-whyfail', c.decision, 'Why did it fail?', 'The agent explains the failure; it writes nothing');
    if (todo) return (real ? run : '') + write;
    return real || !d ? run : b('data-file', d._path, 'Open decision', 'The check is a TODO with no script to write: replace it with a command');
  }
  if (c.kind === 'assumption' && / was due for review on /.test(c.text)) return b('data-review', c.decision, 'Mark reviewed');
  if (c.kind === 'evidence' && evidenceHost(c)) return b('data-allowhost', evidenceHost(c), `Allow ${evidenceHost(c)}`, 'Adds the host to evidenceHosts in designc.json');
  if (c.kind === 'evidence' && / without evidence$/.test(c.text)) return b('data-addevidence', c.decision, 'Add evidence', 'Link to where the business agreed this') + b('data-owner', c.decision, "I'm the business", `Adds ${A.user} to businessOwners in designc.json, so a business decision you bind needs no link`);
  if (c.kind === 'decision' && / accepts a risk without a bound business decision$/.test(c.text)) return b('data-relyon', c.decision, 'Choose business decision', 'Pick or draft the business decision this accepted risk rests on');
  if (c.kind === 'requirement' && c.requirement) return b('data-mapreq', c.requirement, 'Map to elements', 'Tick the elements yourself; likely matches are listed first') + b('data-mapgrill', c.requirement, 'Suggest with the agent', 'Grill-me reads the imported page and proposes the elements; you approve');
  if (c.kind === 'scenario' && c.scenario) return b('data-grillscen', c.scenario, 'Ask the agent about them', 'Grill-me takes the open questions; business questions go to the BA') + (c.path ? b('data-file', c.path, 'Open scenario') : '');
  if (c.kind === 'scenario' && c.screen && c.requirement) return b('data-gapwrite', `scenarios|${c.requirement}`, 'Write test scenarios', 'Opens a new test scenario file for this requirement') + b('data-draftscen', c.requirement, 'Draft with the agent', 'Grill-me drafts structured scenarios with examples through mint_test_scenarios; you bind them');
  if (c.kind === 'code' && c.el) return `<button class="lnk" data-a="suggestcode" data-el="${esc(c.el)}" title="Matches designed elements to the code map by name; you see every area before anything is written">Suggest code areas</button>`;
  if (c.kind === 'tokens') return b('data-file', TOKENS, 'Open tokens file') + (/below the minimum text size/.test(c.text) ? b('data-a', 'setupux', 'Set up', 'Change the smallest text allowed') : '');
  if (c.kind === 'contracts') return b('data-a', 'compilecontracts', 'Compile contracts', 'Writes the design\'s agents and runs your contracts command');
  if (c.kind === 'acceptance' && c.todo && c.path) return b('data-file', c.path, `Finish ${c.criterion}`, 'Open the criterion and replace the TODO');
  if (c.kind === 'acceptance') return b('data-a', 'newacc', 'New criterion', 'Write an acceptance criterion for a UI element: one case per state');
  if (c.kind === 'needs' && c.needs && c.needs.id) return ndOptionsHtml(c.needs.id) + b('data-ndans', c.needs.id, 'Answer with a decision') + b('data-ndres', c.needs.id, 'Mark resolved', 'Closes the question without a decision, for one that is not about the design');
  if (c.kind === 'eval' && c.agent && c.evalId) return b('data-runeval', c.evalId, 'Run eval');
  if (c.kind === 'eval' && c.evalId != null) { const x = A.evals.find(y => String(y.id) === String(c.evalId)); if (x) return b('data-file', x._path, 'Open eval'); }
  if (c.kind === 'registry' && c.path) return b('data-file', c.path, 'Open file');
  if (c.kind === 'domain' && c.pack) return b('data-file', `domain/${c.pack}.yaml`, 'Open domain pack');
  if (c.kind === 'evidence' && /evidence must be an https URL$/.test(c.text)) return b('data-addevidence', c.decision, 'Add evidence', 'Link to where the business agreed this');
  if (c.decision) { const x = A.decisions.find(y => y.id === c.decision); if (x && x._path) return b('data-file', x._path, 'Open decision'); }
  if (c.kind === 'parse') return b('data-file', Core.locFile(c, A.cfg.model), 'Open model');
  return '';
}
// Human only: evidence is what a person agreed, so no agent tool writes it.
async function addEvidence(d) {
  if (!d) return;
  const url = ((await askText(`Link to where ${d.id} was agreed (an https page: ticket, issue or meeting notes).`, 'https://')) || '').trim();
  if (!url || url === 'https://') return;
  let u; try { u = new URL(url); } catch { u = null; }
  if (!u || u.protocol !== 'https:') { toast(`${url} is not an https link. Paste the full address, starting with https://.`, 'warning'); return; }
  await editYaml(d._path, t => setField(t, 'evidence', yamlStr(url)));
  const hosts = A.cfg.evidenceHosts || [];
  if (!hosts.includes(u.hostname)) await allowEvidenceHost(u.hostname);
  else toast(`Evidence added to ${d.id}.`);
}
// Human only, like acceptRisk: an accepted risk names the business decision it rests on.
async function chooseBusinessDecision(d) {
  if (!d) return;
  const biz = A.decisions.filter(x => x.kind === 'business' && x.status !== 'superseded');
  const pick = await askChoice(`${d.id} keeps a risk. Which business decision agreed it?`,
    [...biz.map(x => ({ value: x.id, label: `${x.id} (${x.status}): ${trunc(String(x.statement || 'no statement'), 60)}` })), { value: '', label: 'Draft a new business decision', primary: !biz.length }]);
  if (pick == null) return;
  let id = pick, drafted = null;
  if (!id) {
    const what = ((await askText('What risk does the business accept? Say it so someone outside the team can agree to it.', String(d.statement || '').replace(/^PROPOSED:\s*/, ''))) || '').trim();
    if (!what) return;
    drafted = await recordDecision({ kind: 'business', effect: 'accept', statement: what, binds: d.binds || [], resolves: [], rationale: `Agreed risk behind ${d.id}`, open: false });
    id = drafted.id;
  }
  const relies = [...new Set([...(Array.isArray(d.relies_on) ? d.relies_on : []), id])];
  await editYaml(d._path, t => setField(t, 'relies_on', yamlList(relies)));
  const b = A.decisions.find(x => x.id === id);
  if (drafted) { await openFile(drafted.path); toast((A.cfg.businessOwners || []).includes(A.user) ? `Drafted ${id}. Read it, then bind it.` : `Drafted ${id}. Bind it, then add evidence or say you are the business.`); }
  else toast(b && b.status === 'bound' ? `${d.id} now rests on ${id}.` : `${d.id} now rests on ${id}. Bind ${id} to clear the gate.`);
}
// Human only: the person says they are the business, so their binds need no evidence link (Core.gate businessOwners).
async function becomeBusinessOwner(d) {
  if (!confirm(`Record ${A.user} as a business owner? This adds ${A.user} to businessOwners in designc.json. A business decision you bind then needs no evidence link: your bind is the record.`)) return;
  let cfg = {}; const t = await readText('designc.json');
  if (t) { try { cfg = JSON.parse(t); } catch { toast('designc.json is not valid JSON; fix it first.', 'error'); return; } }
  const owners = Array.isArray(cfg.businessOwners) ? cfg.businessOwners : [];
  if (!owners.includes(A.user)) cfg.businessOwners = [...owners, A.user];
  await host.write('designc.json', JSON.stringify(cfg, null, 2) + '\n');
  A.cfg.businessOwners = cfg.businessOwners; recompile();
  toast(d && d.promoted_by && d.promoted_by !== A.user ? `${A.user} is a business owner. ${d.id} was bound by ${d.promoted_by}; re-bind it yourself to clear it.` : `${A.user} is a business owner.`);
}
async function allowEvidenceHost(h) {
  if (!h || !confirm(`Allow evidence links on ${h}? This adds it to evidenceHosts in designc.json, so any decision may cite a page there.`)) return;
  let cfg = {}; const t = await readText('designc.json');
  if (t) { try { cfg = JSON.parse(t); } catch { toast('designc.json is not valid JSON; fix it first.', 'error'); return; } }
  const hosts = Array.isArray(cfg.evidenceHosts) ? cfg.evidenceHosts : [];
  if (!hosts.includes(h)) cfg.evidenceHosts = [...hosts, h];
  await host.write('designc.json', JSON.stringify(cfg, null, 2) + '\n');
  A.cfg.evidenceHosts = cfg.evidenceHosts; recompile(); toast(`${h} is now an allowed evidence host.`);
}
// Since last look: the design snapshot kept per registry at the last Mark as seen (the first one is kept on sight).
const designLookKey = () => `designc.designLook:${A.root ? (A.root.root || A.root.name) : ''}`;
const designSnapshot = () => Look.snapshot({ gate: A.gate, diags: A.diags, decisions: A.decisions, drift: A.drift, ledger: A.ledger });
function keepDesignLook() { try { localStorage.setItem(designLookKey(), JSON.stringify(designSnapshot())); } catch { /* no storage: every look is a first look */ } }
function lookHtml() {
  let prev = null;
  try { prev = JSON.parse(localStorage.getItem(designLookKey()) || 'null'); } catch { prev = null; }
  const d = Look.diff(prev, designSnapshot());
  if (d.first) keepDesignLook();
  const row = (cls, text) => `<div class="item"><div class="l1"><span class="dot ${cls}"></span><span>${text}</span></div></div>`;
  const status = s => s ? esc(s) : 'gone';
  const all = [
    d.gate ? row(d.gate.to ? 'pass' : 'fail', d.gate.to ? 'The gate is now ready' : 'The gate is no longer ready') : '',
    ...d.clauses.added.map(t => row('fail', `New blocking item: ${esc(t)}`)),
    ...d.clauses.removed.map(t => row('pass', `Cleared: ${esc(t)}`)),
    ...d.findings.added.map(t => row('fail', `New finding: ${esc(t)}`)),
    ...d.findings.removed.map(t => row('pass', `Resolved: ${esc(t)}`)),
    ...d.decisions.map(x => row('', `${esc(x.id)}: ${x.from ? esc(x.from) : 'new'} → ${status(x.to)}`)),
    d.drift ? row('', `Drift: ${d.drift.undeclared.from} → ${d.drift.undeclared.to} in code only, ${d.drift.unrealised.from} → ${d.drift.unrealised.to} not built`) : '',
  ].filter(Boolean);
  const lines = all.slice(0, 8).join('') + (all.length > 8 ? `<div class="hint">and ${all.length - 8} more; the Ready gate and Problems below have the detail.</div>` : '');
  const extraction = d.extraction && d.extraction.stale
    ? `<div class="hint">The code map was extracted ${plural(d.extraction.days, 'day')} ago, so drift may be out of date. <button class="lnk" data-a="extract">Re-extract</button></div>` : '';
  const body = (d.first ? '<div class="hint">First look at this design. Changes show here from now on.</div>'
    : lines || '<div class="hint">Nothing changed since you last looked.</div>') + extraction;
  return { count: d.count, body };
}

// Dispatch the newest whole-model handover (designc.json dispatch); item handovers are dispatched from their Work card.
function dispatchButton() {
  const s = dispatchSetting(), h = A.handovers.filter(x => !x.work_item).pop();
  if (!s || !h) return '';
  return s.error ? `<button class="btn block" disabled title="${esc(s.error)}">${esc('Dispatch')}</button>`
    : `<button class="btn block" data-a="dispatch" data-id="${esc(h.id)}" title="${esc(dispatchTitle(s, h.id))}">${esc(s.label)} ${esc(h.id)}</button>`;
}
// Code areas from the code map (Core.suggestAreasFromFacts), memoised on the model text and the facts: it walks every file.
let AREAS_MEMO = null;
function areasFromMap() {
  if (!A.facts || !Array.isArray(A.facts.files) || !A.model || A.model.errors.length) return null;
  if (!AREAS_MEMO || AREAS_MEMO.text !== A.modelText || AREAS_MEMO.facts !== A.facts) AREAS_MEMO = { text: A.modelText, facts: A.facts, res: Core.suggestAreasFromFacts(A.model, A.facts, { exclude: (A.cfg.extract || {}).exclude }) };
  return AREAS_MEMO.res;
}
// Suggest code areas. With a code map: the areas the map and the design agree on, for elements with no d.code yet. Without one (a new
// project): one folder per container, as before.
function codeAreasButton() {
  if (!A.model || A.model.errors.length || ![...A.model.elements.values()].some(e => e.kind === 'container')) return '';
  const noneDeclared = ![...A.model.elements.values()].some(e => e.props['d.code'] !== undefined);
  const r = areasFromMap();
  if (r) {
    const nu = Core.suggestNewAreas(A.model, A.facts, r).length;
    if (!r.areas.length && !nu && !noneDeclared) return '';
    return `<div class="hint">${r.areas.length ? `The code map says where ${plural(r.areas.length, 'element')} without d.code keep${r.areas.length === 1 ? 's' : ''} their code.` : 'No element without d.code matches the code map by name or d.aka.'}${nu ? ` ${plural(nu, 'designed element')} ${nu === 1 ? 'has' : 'have'} no code yet: you can name a folder for ${nu === 1 ? 'it' : 'them'}.` : ''}</div>
    <button class="btn block" data-a="suggestcode" title="Matches designed elements to the code map by name; you see every area before anything is written">Suggest code areas</button>`;
  }
  if (!noneDeclared) return '';
  return `<div class="hint">No element says where its code goes (d.code), so a coding agent has nowhere it may write.</div>
    <button class="btn block" data-a="suggestcode" title="Suggests one folder per container; you see them before anything is written">Suggest code areas</button>`;
}
// The card: proposed areas by container, then Shared, No design element and No owner. Resolves to the rows to write, or null.
function askCodeAreas(focus) {
  return new Promise(resolve => {
    const el = document.createElement('div'); el.className = 'askbox';
    const owners = {}, off = new Set(), risk = {}, pats = {}, onNew = new Set();
    let res = null, fresh = [], first = true;
    const draw = () => {
      res = Core.suggestAreasFromFacts(A.model, A.facts, { exclude: (A.cfg.extract || {}).exclude, sharedOwners: owners });
      fresh = Core.suggestNewAreas(A.model, A.facts, res);
      if (first) { first = false; const f = focus && fresh.find(a => a.id === focus.id); if (f) onNew.add(f.id); }
      const groups = new Map();
      for (const a of res.areas) { if (!groups.has(a.container)) groups.set(a.container, []); groups.get(a.container).push(a); }
      const list = (title, hint, body) => body ? `<div class="areahead"><b>${esc(title)}</b> <span class="note">${esc(hint)}</span></div>${body}` : '';
      const areaRows = [...groups].map(([c, as]) => `<div class="areahead"><b>${esc(c)}</b></div>` + as.map(a => `<label class="arearow"><input type="checkbox" data-tick="${esc(a.id)}" ${off.has(a.id) ? '' : 'checked'}> <span class="areaname">${esc(a.name)}</span> <code title="${esc(a.pattern)}">${esc(trunc(a.pattern, 70))}</code> <span class="note">${plural(a.files, 'file')}${a.addRepo ? `, d.repo ${esc(a.repo)}` : ''}</span> <select data-risk="${esc(a.id)}" aria-label="Risk of ${esc(a.name)}">${['low', 'medium', 'high'].map(v => `<option${(risk[a.id] || a.risk) === v ? ' selected' : ''}>${v}</option>`).join('')}</select></label>`).join('')).join('');
      const shared = res.shared.map(g => `<div class="arearow">${plural(g.count, 'file')} used by ${esc(g.nodes.join(', '))} ${g.candidates.length ? `<select data-owner="${esc(g.key)}" aria-label="Owner of the shared files"><option value="">choose an owner</option>${g.candidates.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>` : '<span class="note">no designed owner</span>'}</div>`).join('');
      const unm = res.unmatched.map(u => `<div class="arearow">${esc(u.name)} <span class="note">${esc(u.kind)}${u.container ? ' of ' + esc(u.container) : ''}, ${plural(u.files, 'file')}: add it to the model, or leave it out</span></div>`).join('');
      const noo = res.noOwner.slice(0, 30).map(g => `<div class="arearow"><code>${esc(g.folder)}</code> <span class="note">${plural(g.count, 'file')}</span></div>`).join('') + (res.noOwner.length > 30 ? `<div class="note">and ${res.noOwner.length - 30} more folders</div>` : '');
      const riskSel = (a, k) => `<select data-risk="${esc(a.id)}" aria-label="Risk of ${esc(a.name)}">${['low', 'medium', 'high'].map(v => `<option${(risk[a.id] || a.risk) === v ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
      const newRows = fresh.map(a => `<label class="arearow"><input type="checkbox" data-newtick="${esc(a.id)}" ${onNew.has(a.id) ? 'checked' : ''}> <span class="areaname">${esc(a.name)}</span> <input type="text" data-newpat="${esc(a.id)}" value="${esc(pats[a.id] != null ? pats[a.id] : a.pattern)}" size="34" aria-label="Folder for ${esc(a.name)}"> <span class="note">${esc(a.kind)}${a.kind === 'component' ? ' of ' + esc(a.container) : ''}, no code yet</span> ${riskSel(a)}</label>`).join('');
      const skip = res.skipped.map(k => `<div class="arearow">${esc(k.name)} <span class="note">${esc(k.why)}</span></div>`).join('');
      el.innerHTML = `<div class="askcard wide"><label>Suggested code areas, from the code map</label>
        <div class="areabody">${areaRows || (fresh.length ? '' : '<div class="note">No element without d.code matches the code map by name or d.aka.</div>')}
        ${list('New code (no code yet)', 'designed, not in the code map; tick the ones to give a folder, and edit the folder if it is not where you will build', newRows)}        ${list('Shared', 'used by two or more; choose an owner, or leave them out', shared)}${list('No design element', 'in the code map, not in the model', unm)}${list('No owner', 'files nothing claims, by top folder; never guessed', noo)}${list('Left out', 'no clean area', skip)}</div>
        <div class="note">d.risk is medium unless you change it. A code area is part of the design, so bound decisions on these elements say changed since promotion until you re-bind them. Nothing is written until you approve.</div>
        <div class="ta"><button type="button" class="btn" data-ask="no">Cancel</button><button type="button" class="btn primary" data-ask="yes">Approve</button> <span class="note" data-approvenote></span></div></div>`;
      sync();
    };
    // Approve needs at least one ticked row, matched or new; when it is off, say why.
    const ticked = () => res.areas.filter(a => !off.has(a.id)).length + fresh.filter(a => onNew.has(a.id)).length;
    const sync = () => {
      const b = el.querySelector('[data-ask="yes"]'), n = el.querySelector('[data-approvenote]'); if (!b) return;
      const none = ticked() === 0;
      b.disabled = none;
      if (n) n.textContent = !none ? '' : fresh.length ? 'Tick at least one row to approve: an element from the code map, or one under New code.' : 'Nothing to approve: no element without d.code matches the code map, and every designed element already has code or a match.';
    };
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.tick) { if (t.checked) off.delete(t.dataset.tick); else off.add(t.dataset.tick); sync(); }
      else if (t.dataset.newtick) { if (t.checked) onNew.add(t.dataset.newtick); else onNew.delete(t.dataset.newtick); sync(); }
      else if (t.dataset.newpat) pats[t.dataset.newpat] = t.value;
      else if (t.dataset.risk) risk[t.dataset.risk] = t.value;
      else if (t.dataset.owner != null) { if (t.value) owners[t.dataset.owner] = t.value; else delete owners[t.dataset.owner]; draw(); }
    });
    el.addEventListener('input', e => { if (e.target.dataset.newpat) pats[e.target.dataset.newpat] = e.target.value; });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-ask]'); if (!b) return; e.stopPropagation();
      if (b.dataset.ask === 'no') return done(null);
      if (b.disabled) return;
      const mine = fresh.filter(a => onNew.has(a.id)).map(a => { const v = (pats[a.id] != null ? pats[a.id] : a.pattern).split(',').map(x => x.trim()).filter(Boolean); return { ...a, patterns: v, pattern: v.join(', '), risk: risk[a.id] || a.risk }; });
      done([...res.areas.filter(a => !off.has(a.id)).map(a => ({ ...a, risk: risk[a.id] || a.risk })), ...mine]);
    });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    draw(); document.body.appendChild(el);
  });
}
async function suggestCodeAreas(forEl) {
  if (modelSpans()) return toast(spansRefusal(), 'error');
  const b = A.buffers.get(A.cfg.model);
  if (b && b.dirty) return toast(`Save ${A.cfg.model} first. Suggesting code areas writes to the file and would overwrite your unsaved edits.`, 'error');
  if (areasFromMap()) {
    const m = forEl && [...A.model.elements.values()].find(e => A.model.label(e.id) === forEl || e.name === forEl);
    const rows = await askCodeAreas(m || null);
    if (!rows) return;
    if (A.play.on) return toast('Stop Play first: this writes to the model file.', 'warning');
    const w = Core.applyAreas(A.modelText, rows);
    if (w.error) return toast(w.error, 'error');
    await host.write(A.cfg.model, w.text); await loadModel(); recompile(); await openFile(A.cfg.model); renderAll();
    return toast(`Added ${plural(w.count, 'code area')}. Review them in the model before you freeze.`);
  }
  if (A.play.on) return toast('Stop Play first: this writes to the model file.', 'warning');
  const r = Core.suggestCodeAreas(A.modelText);
  if (r.error) return toast(r.error, 'error');
  const names = new Set(r.areas.map(a => a.name));
  const bound = A.decisions.filter(d => d.status === 'bound' && (d.binds || []).some(n => names.has(n))).length;
  if (!confirm(`Add these code areas to ${A.cfg.model}?\n\n${r.areas.map(a => `${a.name}: ${a.pattern} (risk ${a.risk})`).join('\n')}\n\nEdit or remove any of them in the model afterwards; a container you will not build can lose its d.code and d.risk.` +
    (bound ? `\n\nA code area is part of the design, so ${plural(bound, 'bound decision')} on these containers will say changed since promotion until you re-bind them (Re-bind in the gate).` : ''))) return;
  await host.write(A.cfg.model, r.text); await loadModel(); recompile(); await openFile(A.cfg.model); renderAll();
  toast(`Added ${plural(r.areas.length, 'code area')}. Review them in the model before you freeze.`);
}
// Label for a finding raised only by what the code map wrote into the model (Core.fromExtraction). Display only.
const EXTRACTED_TITLE = 'Everything this finding looks at is exactly what the code map extracted: nobody has declared anything here yet. Declare what is true (for example d.interaction or d.availability), or accept it.';
const extractedTag = f => (Core.fromExtraction(f, A.model, A.asbuiltFull) ? ` <span class="tag" title="${esc(EXTRACTED_TITLE)}">from code map</span>` : '');
// An acceptance criterion's terms as chips (display only; the matching is Domain.linkTerms). A term a pinned pack defines is a link that
// opens the pack file at its entry, with its kind; one no pack defines is a plain chip with a warning mark, never a blocker.
function termChipsHtml(terms) {
  const links = Domain.linkTerms(terms, A.packs || []);
  if (!links.length) return '';
  return `<span class="terms">${links.map(l => l.entry
    ? `<a class="tag term" data-open="${esc((A.packs.find(p => p.key === l.entry.key) || {}).path || '')}" data-line="${l.entry.line}" title="${esc(`${l.entry.kind} in ${l.entry.pack}`)}">${esc(l.term)} <i>${esc(l.entry.kind)}</i></a>`
    : l.known ? `<span class="tag term unknown" title="not in a pinned domain pack (warning only)">&#9888; ${esc(l.term)}</span>`
      : `<span class="tag term">${esc(l.term)}</span>`).join('')}</span>`;
}
// The P events (and test case) a criterion names, as chips that open the declaring line in behaviour/*.p. A name the P model
// does not declare is shown as a warning chip (the gate says the same as a clause).
function pChipsHtml(a, files = A.behaviourFiles) {
  const m = PModel.read(files || []), l = PModel.link(a, m);
  if (!l) return '';
  const chip = (kind, name, list) => {
    const d = list.find(x => x.name === name);
    return d ? `<a class="tag term" data-open="${esc(d.path)}" data-line="${d.line}" title="${esc(`P ${kind} in ${d.path}`)}">${esc(name)} <i>${esc(kind)}</i></a>`
      : `<span class="tag term unknown" title="${esc(`not declared in behaviour/*.p`)}">&#9888; ${esc(name)}</span>`;
  };
  return `<span class="terms">${l.test ? chip('test case', l.test, m.tests) : ''}${l.events.map(e => chip('event', e, m.events)).join('')}</span>`;
}
// Design properties an element declares with a P test case behind them: the badge (declared -> verified in model -> verified in code), a note when the
// test case is missing, and the button that proves it in the model. Shown only when an element names a test case (d.idempotent.p).
// Code evidence is fresh while no file under the element's d.code changed since its commit. Git is asked ahead of drawing
// (git:changedSince, read-only) and the answers are kept for the session; until one arrives, or when git cannot say, the evidence reads as stale.
const Fresh = HealthStatus.freshness(a => host.gitChangedSince(a));
function ensureFreshness() {
  const areas = Core.codeAreas(A.model), items = [];
  const want = (id, commit) => { const a = areas.get(id); if (a && commit) items.push({ commit, paths: a.paths, repo: a.repo }); };
  for (const e of A.ledger || []) if (e && e.kind === 'check' && e.proof === 'code') want(e.element, e.commit);
  for (const [id, el] of Object.entries((A.health && A.health.elements) || {})) {
    for (const p of Object.values((el && el.properties) || {})) for (const ev of (p && p.evidence) || []) if (ev && ev.kind === 'check' && ev.proof !== 'model') want(id, ev.commit);
  }
  if (items.length) Fresh.load(items).then(n => { if (n) { renderSidebar(); renderSheet(); } }).catch(e => toast(`Could not check freshness: ${e && e.message || e}`, 'warning'));
}
// The code repo may have moved on while designc was in the background: ask again when the window is back.
window.addEventListener('focus', () => { Fresh.expire(); ensureFreshness(); });
const freshFor = id => { const a = Core.codeAreas(A.model).get(id); return a ? Fresh.forPaths(a.paths, a.repo) : undefined; };
function idemInfo(x) {
  const plan = idemPlan(x), hs = ((A.health && A.health.elements && A.health.elements[x.id] && A.health.elements[x.id].properties) || {}).idempotent;
  const d = HealthStatus.detail({ claim: true, evidence: [...((hs && hs.evidence) || []), ...HealthStatus.fromLedger(A.ledger, x.id, 'idempotent')], pHash: plan.hash, changedSince: freshFor(x.id) });
  return { plan, ...d, label: HealthStatus.label(d.status, true) };
}
function propertiesHtml() {
  const list = idemDeclared(), arrows = RelProofView.items({ model: A.model, ledger: A.ledger || [], value: Core._shared.get, structural: Core._shared.structural, freshFor, status: HealthStatus }, esc);
  if (!list.length && !arrows.length) return '';
  ensureFreshness();
  const probs = Core.propertyProblems({ model: A.model, behaviour: A.behaviourFiles || [] });
  const body = list.map(x => {
    const i = idemInfo(x), note = probs.find(p => p.element === x.id);
    return `<div class="item" data-prop="${esc(x.id)}"><div class="l1"><span class="dot ${i.status === 'violated' ? 'fail' : /^verified/.test(i.status) ? 'pass' : ''}"></span><span class="id">${esc(x.name)}</span><span class="tag" data-propstatus="${esc(x.id)}">idempotent: ${esc(i.label)}</span></div><div class="l2">P test case ${esc(x.p)}${i.model === 'stale' ? ' · the P model or the design it covers changed since the last run' : ''}${note ? ` · ⚠ ${esc(note.text.replace(/^[^:]*: /, ''))}` : ''}</div><div class="acts"><button class="lnk" data-proveidem="${esc(x.id)}" title="Runs p compile and p check on the P test case this element names, on this machine (the folder must be trusted)">Prove in model</button></div></div>`;
  }).join('');
  return section('properties', `Properties (${list.length + arrows.length})`, body + arrows.join(''), '');
}
// The logging contract (P events the code of each element must log, for PObserve to check the logs against the spec monitors). Shown when behaviour announces events.
function loggingHtml() {
  const files = A.behaviourFiles || [];
  const c = PObserve.contract({ files, exclude: PObserve.exclusions(A.cfg), mapping: A.model && A.model.elements && A.model.elements.size ? PObserve.mapping(A.model) : [] });
  if (!c.events.length) return '';
  const ev = x => `<span class="code">${esc(x.event)}</span>${x.specs.length ? ` <span class="tag" title="Spec monitors that observe this event; PObserve checks the logs against them">${esc(x.specs.join(', '))}</span>` : ''}`;
  const rows = c.rows.map(r => `<div class="item"><div class="l1"><span class="id">${esc(r.element)}</span></div><div class="l2">must log ${r.events.map(ev).join(', ')}</div></div>`).join('');
  const rest = c.unmapped.length ? `<div class="item"><div class="l1"><span class="id">${c.mapped ? 'No element declares it' : 'Not mapped to elements'}</span></div><div class="l2">${c.unmapped.map(ev).join(', ')}${c.mapped ? '' : ' · set d.p.machine on an element to name the P machine its code plays'}</div></div>` : '';
  return section('logging', `Logging contract (${c.events.length} event${c.events.length === 1 ? '' : 's'})`, rows + rest, '');
}
// Warnings never block the gate. They sit apart, folded until the person opens them; each keeps its Record decision / Accept risk actions.
function worthALookHtml(g) {
  const list = (g && g.warnings) || [];
  if (!list.length) return '';
  const open = !!A.warnOpen;
  return `<div class="note" data-worthalook><button class="lnk" data-a="togglewarn" aria-expanded="${open}"><b>${open ? '▾' : '▸'} Worth a look (${list.length})</b></button> <span class="hint">not blocking</span>` +
    (open ? list.map((c, i) => `<div class="clause" data-wclause="${i}"><span class="k">warning</span><span>${esc(c.text)}${c.finding ? extractedTag(c.finding) : ''}</span><span class="acts">${clauseActions(c)}</span></div>`).join('') : '') + '</div>';
}
// A requirement with no acceptance criteria does not block the project-wide gate; it blocks freezing a work item that carries it.
function scopedOnlyHtml(g) {
  const list = g.scopedOnly || [];
  if (!list.length) return '';
  return `<div class="note"><b>${plural(list.length, 'acceptance problem')} for a requirement, not blocking the gate.</b> Freezing a work item that carries ${list.length === 1 ? 'this requirement is' : 'one of these requirements is'} blocked until ${list.length === 1 ? 'it is' : 'they are'} fixed.<ul>${list.slice(0, 6).map(c => `<li>${c.requirement && !String(c.text).includes(String(c.requirement)) ? `<b>${esc(c.requirement)}</b>: ` : ''}${esc(c.text)} ${c.todo && c.path ? `<button class="lnk" data-file="${esc(c.path)}" title="Open the criterion and replace the TODO">Finish ${esc(c.criterion)}</button>` : c.criterion ? `<button class="lnk" data-runp="${esc(c.criterion)}" title="Runs p compile and p check on this criterion's P test case on this machine">Run P test</button>` : /^\S+ has no acceptance criteria$/.test(c.text) ? `<button class="lnk" data-gapwrite="${esc(`acceptance|${c.requirement}`)}" title="Opens the acceptance editor for this requirement">Write acceptance criteria</button> <button class="lnk gapalt" data-flow="acceptance" data-req="${esc(c.requirement)}" title="Grill-me reads the page and proposes its acceptance criteria; you approve each">Draft with the agent</button>` : ''}</li>`).join('')}</ul>${list.length > 6 ? `and ${list.length - 6} more.` : ''}</div>`;
}
// Under the whole-design freeze: it is for a greenfield build; part of the work is handed over by freezing a work item.
function wholeFreezeHint() {
  return `<div class="hint" data-wholefreeze style="margin:8px 0 2px">For a greenfield build. To hand over part of the work, freeze a work item in Work.</div>${(A.work || []).length ? '<button class="lnk" data-a="work">Open Work</button>' : ''}<div class="hint" data-gapsadvice style="margin:8px 0 2px">On a requirement, only gaps marked as blocking stop a freeze; the rest are advice.</div>`;
}
// ---------------------------------------------------------------- artifact sections (A3)
// One shared body for the artifact lists: Needs you first, Settled folded, Archived behind a toggle, grouped by a per-kind default
// (ArtifactIndex.defaultGroup) that a per-registry pick overrides. The rows and the grouping come from renderer/artifact-index.js; each kind
// keeps its own item builder, so every button stays.
function reindex() {
  A.index = ArtifactIndex.build({ decisions: A.decisions, requirements: A.requirements, acceptance: A.acceptance, scenarios: A.scenarios, evals: A.evals, proposals: A.proposals,
    handovers: A.handovers, testScenarios: A.testScenarios, ledger: A.ledger, model: A.model, behaviour: A.behaviourFiles });
}
const rowsOf = kind => (A.index ? A.index.byKind(kind) : []);
const groupByKey = () => `designc.groupBy:${A.root ? (A.root.root || A.root.name) : ''}`;
const groupByPrefs = () => { try { return JSON.parse(localStorage.getItem(groupByKey()) || '{}') || {}; } catch { return {}; } };
const groupByOf = kind => { const v = groupByPrefs()[kind]; return ArtifactIndex.GROUP_BYS.includes(v) ? v : ArtifactIndex.defaultGroup(kind); };
function setGroupBy(kind, by) {
  try { localStorage.setItem(groupByKey(), JSON.stringify({ ...groupByPrefs(), [kind]: by })); } catch { /* no storage: the pick lasts until the next load */ }
  renderSidebar();
}
const SUB_LABEL = { proposal: 'Kind', scenario: 'Attribute' };
const GROUP_LABEL = (kind, by) => by === 'element' ? { eval: 'Agent', scenario: 'Artifact' }[kind] || 'Element' : by === 'sub' ? SUB_LABEL[kind] : { none: 'Nothing', requirement: 'Requirement', status: 'Status' }[by];
const foldOpen = (key, dflt) => (A.fold.has(key) ? A.fold.get(key) : dflt);
// The why goes just above the item's buttons (or at its end when it has none).
function withWhy(html, why) {
  if (!why) return html;
  const w = `<div class="l2 why">${esc(why)}</div>`, i = html.lastIndexOf('<div class="acts">');
  return i >= 0 ? html.slice(0, i) + w + html.slice(i) : html.replace(/<\/div>\s*$/, w + '</div>');
}
// itemOf(row) is the kind's own item html. extra is more html at the end (a kind's own footer rows).
function artifactBody(kind, rows, itemOf, empty, extra = '') {
  if (!rows.length) return `<div class="hint">${empty}</div>${extra}`;
  const by = groupByOf(kind), grouped = by !== 'none' && ArtifactIndex.groupRows(rows, by).some(g => g.key !== null);
  const groups = ArtifactIndex.groupRows(rows, by), nArch = new Set(rows.filter(r => r.attention === 'archived').map(r => r.id)).size;
  const showArch = foldOpen(`a:${kind}`, false);
  const anyNeeds = rows.some(r => r.attention === 'needs');   // with nothing open anywhere, groups start open: a section that is all folded looks empty
  const item = r => withWhy(itemOf(r), r.attention === 'needs' ? r.why : '');
  const toggle = (key, open, text, cls = 'ghead') => `<div class="${cls}" data-gtoggle="${esc(key)}" data-gopen="${open ? 1 : 0}" role="button" tabindex="0"><span class="tw">${open ? '▾' : '▸'}</span>${esc(text)}</div>`;
  const inner = g => {
    const sk = `s:${kind}:${g.key}`, sOpen = foldOpen(sk, !g.needs.length || !ArtifactIndex.settledFolded(kind));
    return (g.needs.length && by === 'none' ? `<div class="gsub">Needs you (${g.needs.length})</div>` : '') + g.needs.map(item).join('')
      + (g.settled.length ? toggle(sk, sOpen, `Settled (${g.settled.length})`, 'ghead sub') + (sOpen ? g.settled.map(item).join('') : '') : '')
      + (showArch && g.archived.length ? `<div class="gsub">Archived (${g.archived.length})</div><div class="archived">${g.archived.map(item).join('')}</div>` : '');
  };
  const body = groups.filter(g => g.total || showArch).map(g => {
    if (!grouped) return inner(g);
    const gk = `g:${kind}:${g.key}`, open = foldOpen(gk, g.needs.length > 0 || !anyNeeds);
    return `<div class="agrp">${toggle(gk, open, ArtifactIndex.headerText(g.label, g.rows))}${open ? inner(g) : ''}</div>`;
  }).join('');
  const opts = ['none', 'element', 'requirement', 'status', ...(SUB_LABEL[kind] ? ['sub'] : [])];
  const pick = `<div class="gpick"><label>Group by <select class="inline" data-groupby="${kind}" aria-label="Group ${kind} by">${opts.map(o => `<option value="${o}" ${o === by ? 'selected' : ''}>${esc(GROUP_LABEL(kind, o))}</option>`).join('')}</select></label>`
    + (nArch ? `<button class="lnk" data-gtoggle="a:${kind}" data-gopen="${showArch ? 1 : 0}">${showArch ? 'hide' : 'show'} archived (${nArch})</button>` : '') + '</div>';
  return pick + body + extra;
}
const recOf = (list, r) => list.find(x => String(x.id) === r.id);
// Human only, like supersedeDecision: an open proposal that is no longer wanted keeps its file as the record.
async function supersedeProposal(p) {
  if (!p || !confirm(`Supersede proposal ${p.id}? It leaves the open list and moves to Archived. Its file stays as the record.`)) return;
  await editYaml(p._path, t => setField(t, 'status', 'superseded     # minted | checked | bound | rejected | superseded'));
  toast(`${p.id} is superseded.`);
}
// The whole gate's blockers, one header per requirement they belong to, then "Whole project" for the rest. Same rows, same indexes, same count.
function gateClauseRow({ c, i }, next) {
  return `<div class="clause" data-clause="${i}"><span class="k">${next ? 'next · ' : ''}${c.kind === 'scenario' && (c.scenario || c.screen) ? 'Test scenario' : CLAUSE_LABEL[c.kind] || esc(c.kind)}</span><span>${esc(c.text)}${c.finding ? extractedTag(c.finding) : ''}${clauseHelp(c) ? `<span class="help">${esc(clauseHelp(c))}</span>` : ''}</span><span class="acts">${clauseActions(c)}</span></div>`;
}
function gateByRequirementHtml(g) {
  const items = gateOrder(g.clauses), first = items.length ? items[0].i : -1;
  const by = Core.gateByRequirement(items, { model: A.model, requirements: A.requirements || [] });
  if (!by.groups.length) return items.map(it => gateClauseRow(it, it.i === first)).join('');
  const head = (text, n) => `<div class="hint" data-gategroup><b>${text}</b> · ${plural(n, 'blocking item')}</div>`;
  const groups = by.groups.map(gr => head(esc(gr.requirement) + (gr.title ? ` ${esc(gr.title)}` : ''), gr.items.length) + gr.items.map(it => gateClauseRow(it, it.i === first)).join('')).join('');
  const rest = by.rest.length ? head('Whole project', by.rest.length) + by.rest.map(it => gateClauseRow(it, it.i === first)).join('') : '';
  return by.restFirst ? rest + groups : groups + rest;
}
function designSidebar() {
  const g = viewGate(), hasModel = A.model && A.model.elements.size;
  let gate;
  if (!hasModel) gate = `<div class="hint">No model at <b>${esc(A.cfg.model)}</b>.</div><button class="btn block" data-a="newmodel">Create ${esc(A.cfg.model)}</button>`;
  else gate = `<div class="hint" data-gatenote>You can start a work item before this is clear: its own blockers are on the work item.</div><div class="verdict ${g.ready ? 'ok' : 'no'}">${g.ready ? '✓ Ready to hand over' : `✗ ${plural(g.clauses.length, 'blocking item')}`}</div>` + (g.ready ? '' : itemFreezeHint()) +
    gateByRequirementHtml(g) +
    scopedOnlyHtml(g) + worthALookHtml(g) +
    (Core.rebindable(g).length ? `<button class="btn block" data-a="rebindall" title="Records the current state of what each decision binds as accepted">Re-bind ${plural(Core.rebindable(g).length, 'decision')}</button>` : '') +
    codeAreasButton() + (g.ready ? '<button class="btn primary block" data-a="freeze">Freeze the whole design</button>' + wholeFreezeHint() : '') + dispatchButton();
  const decItem = d => `<div class="item" data-open="${esc(d._path)}">
      <div class="l1">${checkDot(d)}<span class="id">${esc(d.id)}</span><span class="tag ${esc(d.status)}">${esc(d.status)}</span>${checkTag(d)}${d.effect === 'accept' ? '<span class="tag">accepted risk</span>' : ''}</div>
      <div class="l2">${esc(d.statement || 'No statement yet')}${Records.optionsCount(d) ? ` · ${plural(Records.optionsCount(d), 'option')} considered` : ''}${Array.isArray(d.assumptions) && d.assumptions.length ? ` · ${plural(d.assumptions.length, 'assumption')}${overdueAssumptions(d).length ? `, ${overdueAssumptions(d).length} overdue` : ''}` : ''}${Array.isArray(d.informed_by) && d.informed_by.length ? ` · informed by ${esc(d.informed_by.map(x => `${x.registry}/${x.topic}`).join(', '))}` : ''}</div>
      <div class="acts">${overdueAssumptions(d).length ? `<button class="lnk" data-review="${esc(d.id)}">Mark reviewed</button>` : ''}${d.status !== 'bound' ? `<button class="lnk" data-bind="${esc(d.id)}">Bind</button>` : Core.rebindable(A.gate).includes(d.id) ? `<button class="lnk" data-bind="${esc(d.id)}">Re-bind</button>` : ''}${Records.runs(d).some(c => c && !/^TODO/.test(c)) ? `<button class="lnk" data-run="${esc(d.id)}">Run check</button>` : ''}${offerChecker(d) ? (Records.runs(d).length ? `<button class="lnk" data-wcheck="${esc(d.id)}" title="The agent drafts the check script; you read it before it is saved">Write the check</button>` : `<button class="lnk" data-draftcheck="${esc(d.id)}" title="The agent drafts the check script; you read it before it is saved">Draft a check</button>`) : ''}${movable(d) ? `<button class="lnk" data-movecheck="${esc(d.id)}" title="The agent drafts an acceptance case or scenario for this TODO; you approve it, and only then is the TODO removed from the decision">Move to the model</button>` : ''}${d.status === 'minted' || d.status === 'checked' ? `<button class="lnk" data-delfile="${esc(d._path)}" title="Delete this decision file. A bound decision is superseded instead.">Delete</button>` : ''}${d.status === 'bound' ? `<button class="lnk" data-supersede="${esc(d.id)}" title="Stop counting this decision. Its file stays as the record.">Supersede</button>` : ''}</div></div>`;
  const decs = artifactBody('decision', rowsOf('decision'), r => decItem(recOf(A.decisions, r)), 'No decisions yet. Use the lightbulb on a problem in the model, or the + above.',
    (() => { const cv = Decisions.coverable(A.decisions), n = cv.length, ok = cv.filter(d => coverOf(d).covered).length, m = A.decisions.filter(movable).length; return (m ? `<button class="btn block" data-a="movetodos" title="The agent proposes an acceptance case or scenario for each old TODO check; you approve each card, and only then is that TODO removed">Move TODO checks to the model (${m})</button>` : '') + (n ? `<button class="btn block" data-a="modelcovers" title="Retire the technical fix and build decisions the model and its rules already cover; you see what is written first">The model covers these (${ok} verified of ${n})</button>` : ''); })());
  const reqItem = r => `<div class="item" data-open="${esc(r._path)}"><div class="l1"><span class="id">${esc(r.id)}</span>${(r.elements || []).length ? '' : `<button class="lnk" data-mapreq="${esc(r.id)}" title="Tick the elements yourself; likely matches are listed first">Map to elements</button><button class="lnk gapalt" data-mapgrill="${esc(r.id)}" title="Grill-me reads the imported page and proposes the elements; you approve">Suggest with the agent</button>`}</div><div class="l2">${esc(r.title || '')}${(r.elements || []).length ? ` → ${esc(r.elements.join(', '))}` : ''}</div>${chainHtml(r.id)}<div class="acts"><button class="lnk" data-addimg="${esc(r.id)}" title="Pick image files (mock-ups, screenshots); they are copied beside the imported page so Grill-me can see them">Add images</button><button class="lnk" data-addreq="${esc(r.id)}" title="Open a pre-filled acceptance criterion, test scenario or quality scenario; Tab walks the blanks, Ctrl+S saves">+ Add &#9662;</button>${(() => { const uf = unfinishedFor(r.id).scenarios, n = TestScenarios.existingFor(scenRecs(), r.id).total, none = n - uf.length <= 0; // a template nobody filled in is not a scenario: Finish it, Draft second
      return (none ? (uf.length ? `<button class="lnk" data-flow="finishscn" data-req="${esc(r.id)}" title="This test scenario file is still the template: open it and fill it in">Finish ${esc(uf[0].id)}</button>` : `<button class="lnk" data-gapwrite="${esc(`scenarios|${r.id}`)}" title="Opens a new test scenario file for this requirement">Write test scenarios</button>`) : '')
        + `<button class="lnk${none ? ' gapalt' : ''}" data-draftts="${esc(r.id)}" title="Grill-me reads the imported page and proposes BDD test scenarios; you approve">${none ? 'Draft with the agent' : draftLabel(r.id)}</button>`; })()}${TestScenarios.earlierRun((A.testScenarios || []).map(t => ({ ...t.rec, _path: t.path })), r.id, '').tag ? `<button class="lnk" data-variance="${esc(r.id)}" title="A fresh Grill-me extracts the page again; disagreements become questions">Check variance</button>` : ''}${typeof changeButton === 'function' ? changeButton('requirement', r.id) : ''}<button class="lnk" data-delreq="${esc(r.id)}" title="Delete this requirement file">Delete</button></div></div>`;
  const reqs = artifactBody('requirement', rowsOf('requirement'), r => reqItem(recOf(A.requirements, r)), 'No requirements yet. Add the Jira keys this design answers.');
  const rows = Core.scenarioReport({ model: A.model, scenarios: A.scenarios, ledger: A.ledger });
  rows.forEach((r, i) => { r._path = A.scenarios[i]._path; });
  const scnItem = r => {
    const an = r.analytic;
    const state = r.status === 'unresolved' ? 'fail' : an.status === 'not-met' || r.fitness.status === 'failing' ? 'fail' : an.status === 'met' || r.fitness.status === 'passing' ? 'pass' : '';
    const note = r.status === 'unresolved' ? `artifact "${esc(r.artifact)}" is not in the model` : an.status === 'met' || an.status === 'not-met' ? `availability ≈ ${an.value.toFixed(2)}%` : an.status === 'unknown' ? `declare d.availability on ${esc(an.missing.join(', '))}` : '';
    return `<div class="item" data-open="${esc(r._path)}"><div class="l1"><span class="dot ${state}"></span><span class="id">${esc(r.id)}</span><span class="tag">${esc(r.attribute || '')}</span>${r.importance ? `<span class="tag" title="Importance">imp ${esc(r.importance)}</span>` : ''}${r.difficulty ? `<span class="tag" title="Difficulty">diff ${esc(r.difficulty)}</span>` : ''}${r.measureStatus === 'proposed' ? '<span class="tag warning" title="The measure is a proposal the business has not agreed yet (measure_status: proposed)">measure proposed</span>' : ''}</div><div class="l2">${esc(r.title)}${note ? ` · ${note}` : ''}${r.fitness.status !== 'none' ? ` · fitness ${r.fitness.status}` : ''}</div><div class="acts"><button class="lnk" data-rmrec="qas:${esc(r.id)}" title="Remove this quality scenario; one card shows every file it changes">Remove</button></div></div>`;
  };
  const scnRows = rowsOf('scenario').map(r => ({ ...r, sub: (recOf(rows, r) || {}).attribute || '' }));
  const scn = artifactBody('scenario', scnRows, r => { const rep = recOf(rows, r); return rep ? scnItem(rep) : `<div class="item" data-open="${esc(r.path)}"><div class="l1"><span class="id">${esc(r.id)}</span></div></div>`; },
    'No scenarios yet. A scenario states a stimulus, the artifact it hits, the response and a measure.');
  const accItem = a => `<div class="item" data-open="${esc(a._path)}"><div class="l1">${PModel.link(a, PModel.read([])) ? `<span class="dot ${pRunState(a.id)}" title="${esc(pRunTitle(a.id))}"></span>` : ''}<span class="id">${esc(a.id)}</span><span class="tag">${esc(a.requirement || '')}</span></div><div class="l2">${esc(a.element || '')} · ${(a.cases || []).length} case${(a.cases || []).length === 1 ? '' : 's'}</div>${termChipsHtml(a.terms)}${pChipsHtml(a)}<div class="acts">${PModel.link(a, PModel.read([])) ? `<button class="lnk" data-runp="${esc(a.id)}" title="Runs p compile and p check on this criterion's P test case, in the folder of its .pproj, on this machine (the folder must be trusted)">Run P test</button>` : ''}<button class="lnk" data-rmrec="ac:${esc(a.id)}" title="Remove this acceptance criterion; one card shows every file it changes">Remove</button></div></div>`;
  const acc = artifactBody('acceptance', rowsOf('acceptance'), r => accItem(recOf(A.acceptance, r)), 'No acceptance criteria. A UI element needs one case per state.');
  const depsRow = testDepsHtml();
  const evr = Core.evalReport({ model: A.model, evals: A.evals, ledger: A.ledger });
  const evItem = r => {
    const dot = r.status === 'passing' ? 'pass' : r.status === 'failing' || r.status === 'invalid' ? 'fail' : '';
    const def = A.evals.find(e => String(e.id) === String(r.evalId));
    const metrics = r.thresholds.map(t => `${esc(t.metric)} ${t.actual === null ? '–' : esc(String(t.actual))} (${esc(t.op)} ${esc(String(t.value))})`).join(', ');
    return `<div class="item" ${def ? `data-open="${esc(def._path)}"` : ''}><div class="l1"><span class="dot ${dot}"></span><span class="id">${esc(r.agent)}</span><span class="tag">${esc(r.autonomy)}</span><span class="tag ${r.status === 'passing' ? '' : 'open'}">${esc(r.status)}</span></div>
      <div class="l2">${r.reason ? esc(r.reason) : metrics}${r.autonomy === 'suggest' && r.status !== 'passing' ? ' · suggest agents are not blocked' : ''}</div>
      ${def && !r.defInvalid ? `<div class="acts"><button class="lnk" data-runeval="${esc(String(def.id))}">Run eval</button></div>` : ''}</div>`;
  };
  // A row per eval definition; the agents' report rows ride with the eval that rates them, and an agent naming an eval that does not exist is kept after the list.
  const evIds = new Set(rowsOf('eval').map(r => r.id)), evOrphans = evr.filter(r => !evIds.has(String(r.evalId)));
  const evs = artifactBody('eval', rowsOf('eval'), r => evr.filter(x => String(x.evalId) === r.id).map(evItem).join('')
      || `<div class="item" data-open="${esc(r.path)}"><div class="l1"><span class="dot"></span><span class="id">${esc(r.id)}</span></div></div>`,
    'No agent declares d.agent.autonomy yet. An agent that approves writes or acts alone needs an eval with thresholds.', evOrphans.map(evItem).join(''));
  const G = A.grill;
  const grillBody = `<div class="hint">Reads the model, open findings, decisions and anything the pipeline is waiting on, then asks what most needs an answer.</div>
    <button class="btn block ${G.questions.length ? '' : 'primary'}" data-a="grill" ${G.busy || !hasModel ? 'disabled' : ''}>${G.busy ? 'Reading the design…' : G.questions.length ? 'Ask again' : 'Start grill-me'}</button>
    ${G.error ? `<div class="hint" style="color:var(--warn)">${esc(G.error)}</div>` : ''}
    ${G.questions.map((q, i) => `<div class="q"><div class="qq">${esc(q.question)}</div><div class="why">${q.code ? `<span class="code">${esc(q.code)}</span> ` : ''}${q.element ? `<b>${esc(q.element)}</b>. ` : ''}${esc(q.why || '')}</div>
      ${q.business ? '<div class="biz">For the business: post it on the Jira issue.</div>' : ''}
      <textarea data-ans="${i}" placeholder="Your answer">${esc(q.answer || '')}</textarea><div style="margin-top:6px"><button class="btn primary" data-qset="${i}" title="You choose the element, the d.* property, the value and the reason; designc writes it">Set it in the model</button> <button class="lnk gapalt" data-qdraft="${i}" title="The agent proposes the edit from your answer; you approve it">Propose with the agent</button> <button class="lnk" data-qbiz="${i}">Draft business decision</button> <button class="lnk" data-qdk="${i}" title="Grill-me researches it with you in the agent panel">I don't know</button></div></div>`).join('')}`;
  const look = hasModel ? lookHtml() : null;
  return (typeof changeSection === 'function' ? changeSection() : '') + (look ? section('look', `Since last look${look.count ? ` (${look.count})` : ''}`, look.body,
      look.count ? '<button title="Mark as seen: changes start again from now" data-a="lookseen">✓</button>' : '') : '')
    + section('gate', 'Design gate (whole model)', gate)
    + section('decisions', ArtifactIndex.headerText('Decisions', rowsOf('decision')), decs, `<button title="New decision" data-a="newdec">+</button>${Object.keys(A.cfg.registries || {}).length ? '<button title="New decision from a study" data-a="newdecstudy">◇</button>' : ''}<button title="Run all checks" data-a="runall">▶</button><button title="Check records: what converting these decisions to the record format would flag. A dry run: nothing is written." data-a="checkrecords">≡</button>`)
    + section('reqs', ArtifactIndex.headerText('Requirements', rowsOf('requirement')), reqs, `<button title="Import requirements from exported pages" data-a="importreq">⇩</button><button title="Import test scenarios from a .feature file" data-a="importfeature">⇧</button><button title="New requirement" data-a="newreq">+</button>`)
    + section('scenarios', ArtifactIndex.headerText('Scenarios', rowsOf('scenario')), scn, `<button title="New scenario" data-a="newscn">+</button><button title="Run all fitness functions" data-a="runfit">▶</button>`)
    + section('acceptance', ArtifactIndex.headerText('Acceptance', rowsOf('acceptance')), acc + depsRow, `<button title="New criterion" data-a="newacc">+</button>`)
    + gapsSection()
    + invariantsSection()
    + propertiesHtml()
    + loggingHtml()
    + (typeof peasySection === 'function' ? peasySection() : '')
    + section('tokens', 'Design tokens', `<div class="item" ${A.tokens != null ? `data-open="${TOKENS}"` : ''}><div class="l1"><span class="id">${TOKENS}</span></div><div class="l2">${A.tokens != null ? 'W3C design tokens, copied into every handover. Text sizes below the minimum block the gate.' : 'None yet. A tokens file gives the build one set of sizes and colours, and the gate a minimum text size.'}</div></div>`, A.tokens == null ? `<button title="New design tokens file" data-a="newtokens">+</button>` : '')
    + section('evals', ArtifactIndex.headerText('Evals', rowsOf('eval')), evs, `<button title="New eval" data-a="neweval">+</button><button title="Run all evals" data-a="runevals">▶</button>`)
    + contractsSection()
    + (domainsInput() || A.kind === 'domain' ? section('domain', 'Domain', domainBody()) : '')
    + (A.ui || A.kind === 'ui' || (A.uiRegistries || []).length ? section('ui', 'UI', uiBody()) : '')
    + section('grill', 'Grill-me', grillBody);
}
// Model gaps: intent the grammar cannot say. A list for the grammar to-do, never a gate input; folded by default, never under Needs you.
function gapsSection() {
  const all = A.gaps || [], open = all.filter(g => g.status !== 'modelled');
  if (!all.length) return '';
  const row = g => `<div class="item" data-open="${esc(g._path)}"><div class="l1"><span class="id">${esc(g.id)}</span><span class="tag ${g.status === 'modelled' ? 'bound' : 'open'}">${esc(g.status || 'open')}</span>${g.requirement ? `<span class="tag">${esc(g.requirement)}</span>` : ''}</div><div class="l2"><b>${esc(g.element || '')}</b>: ${esc(g.intent || '')}</div><div class="l2">Missing: ${esc(g.missing || '')}</div>${g.status === 'modelled' ? '' : `<div class="acts"><button class="lnk" data-gapmodelled="${esc(g._path)}" title="The grammar can now say it: set status modelled. The gap stops reaching handovers.">Mark modelled</button></div>`}</div>`;
  return section('gaps', `Model gaps (${open.length})`, `<div class="hint">Intent the design grammar cannot express yet. Never blocks the gate; open ones ride along in the handover.</div>` + all.map(row).join(''));
}
async function markGapModelled(path) {
  const t = await readText(path);
  if (t == null || !/^status:\s*open\s*$/m.test(t)) { toast('That gap is not open.', 'warning'); return; }
  await host.write(path, t.replace(/^status:\s*open\s*$/m, 'status: modelled'));
  A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll();
  toast('Marked modelled.');
}
// Domain: the packs this project pins, the aggregates its elements own (those the work touches first), and what a
// person may want to do next. Guides never reach the gate.
function domainBody() {
  const pins = Domain.pins(A.ledger || []), listed = Array.isArray(A.cfg.domains) ? A.cfg.domains : [];
  const keys = [...new Set([...listed, ...(A.packs || []).map(p => p.key)])];
  const g = Domain.guides({ packs: A.packs || [], owners: Core.domainOwners(A.model), behaviour: A.packBehaviour || [], decisions: A.decisions, focus: [] });
  const notes = (A.gate && A.gate.notes) || [];
  const packs = keys.map(k => { const p = pins.get(k), have = (A.packs || []).some(x => x.key === k);
    return `<div class="item"><div class="l1"><span class="id">${esc(k)}</span><span class="tag ${p && have ? 'bound' : 'open'}">${p && have ? 'pinned' : 'not pinned'}</span>${p ? `<span class="desc">from ${esc(p.registry)}</span>` : ''}</div>
      <div class="acts"><button class="lnk" data-pin="${esc(k)}">${have ? 'Re-pin' : 'Pin'}</button>${have ? `<button class="lnk" data-open="domain/${esc(k)}.yaml">Open</button>` : ''}</div></div>`; }).join('');
  const owned = g.owned.map(o => `<div class="item"><div class="l1"><span class="id">${esc(o.aggregate)}</span><span class="desc">owned by ${esc(o.owner)}</span></div></div>`).join('');
  const gd = g.guides.map(x => x.kind === 'event'
    ? `<div class="item"><div class="l2">${esc(x.aggregate)} publishes ${esc(x.event)}, but no P model announces e${esc(x.event)}.</div><div class="acts"><button class="lnk" data-dguide="event" data-agg="${esc(x.aggregate)}" data-name="${esc(x.event)}">Ask the agent to draft it</button></div></div>`
    : `<div class="item"><div class="l2">${esc(x.aggregate)}: ${esc(x.invariant)}</div><div class="acts"><button class="lnk" data-dguide="invariant" data-agg="${esc(x.aggregate)}" data-name="${esc(x.invariant)}">Draft a check</button></div></div>`).join('');
  return (packs || '<div class="hint">No packs listed. Add the registry that holds a team\'s domain under registries, and list its packs in domains.</div>')
    + (owned ? `<div class="hint">Aggregates owned in the design</div>${owned}` : '') + (gd ? `<div class="hint">Next</div>${gd}` : '')
    + notes.map(n => `<div class="hint">unknown: ${esc(n)}</div>`).join('');
}
async function domainGuide(kind, agg, name) {
  if (kind === 'event') return askDomainEvent(agg, name);
  await recordDecision({ statement: Domain.invariantStatement(agg, name), effect: 'fix', binds: [], resolves: [], checks: ['TODO'], rationale: 'Drafted from the pinned domain pack.', idFrom: Domain.invariantStatement(agg, name) });
}
function buildSidebar() {
  const tasks = A.ledger.filter(e => e.kind === 'task'), passed = tasks.filter(t => t.status === 'passed');
  const tokens = tasks.reduce((a, t) => a + Ledger.totalTokens(t), 0);
  const needs = A.ledger.filter(e => e.kind === 'needs_decision' && e.status === 'open'), earlierNs = new Set(EarlierQuestions.split(A.ledger, EarlierInputs.verdicts()).earlier.map(x => x.nd));
  const summary = tasks.length ? `<div class="hint">${passed.length} of ${plural(tasks.length, 'task')} passed. ${passed.length ? `${fmtN(tokens / passed.length)} tokens per passing task.` : ''}</div>` : '<div class="hint">No pipeline events in ledger/*.jsonl yet.</div>';
  const nd = needs.map(n => `<div class="item"><div class="l1"><span class="id">${esc(n.id)}</span><span class="tag ${earlierNs.has(n) ? '' : 'open'}" ${earlierNs.has(n) ? 'title="Raised by an earlier build; the design has changed since, so it does not block Send off"' : ''}>${earlierNs.has(n) ? 'earlier build' : 'open'}</span><span class="desc">${esc(elementLabel(n.element))}</span></div><div class="l2">${esc(n.question)}</div>${ndOptionsHtml(n.id)}
      <div class="acts"><button class="lnk" data-ndans="${esc(n.id)}">Answer with a decision</button><button class="lnk" data-ndres="${esc(n.id)}">Mark resolved</button></div></div>`).join('') || '<div class="hint">Nothing is waiting on the design.</div>';
  return section('bsum', 'Summary', summary) + section('needs', `Waiting on a decision (${needs.length - earlierNs.size})`, nd);
}
// What Ledger.system3 needs to join rows to screens: each spec's screen and component, each parity scenario's screen.
function system3Input() {
  const specs = [];
  for (const f of ((A.ui && A.ui.specs) || [])) { try { const o = JSON.parse(f.text); if (o && typeof o.screen === 'string') specs.push({ screen: o.screen, component: o.component, element: o.element }); } catch { /* an unreadable spec joins nothing */ } }
  return { specs, scenarios: (A.parity || []).map(s => ({ id: s.id, screen: s.screen })) };
}
function escapeMetricsHtml(L) {
  const ui = A.model ? [...A.model.elements.values()].filter(e => e.tags && e.tags.has('UI')).map(e => e.name) : [];
  const m = Ledger.escapeMetrics(L, { uiElements: ui, items: A.work ? A.work.filter(w => (A.acceptance || []).some(c => c.requirement === w.requirement)).map(w => w.id) : null });
  if (!m.escapes && !m.acceptance.done && !m.tamper) return '';
  const max = Math.max(1, ...Object.values(m.byOrigin), m.unclassified);
  const bar = (l, n, un) => `<div class="barrow"><span>${esc(l)}</span><div class="bartrack"><div class="barfill ${un ? 'un' : ''}" style="width:${(n / max) * 100}%"></div></div><span class="c">${n}</span></div>`;
  const fp = m.acceptance.done ? `${m.acceptance.firstPass} of ${m.acceptance.done}` : 'n/a';
  return `<div class="grid2"><div class="block"><h3>Escapes by origin</h3><div class="bars">${Ledger.ORIGINS.map(o => bar(ORIGIN_LABEL[o], m.byOrigin[o])).join('')}${bar('Not classified', m.unclassified, true)}</div><div class="note">Origin says where the escape came from; the stage above says what should have caught it.</div></div>
    <div class="block"><h3>UI and acceptance</h3><div class="stats"><div class="stat"><div class="v">${m.uiEscapes} of ${m.escapes}</div><div class="l">Escapes on UI elements</div></div><div class="stat"><div class="v">${m.uiEscapeRate == null ? 'n/a' : m.uiEscapeRate.toFixed(2)}</div><div class="l">UI escapes per done item</div></div><div class="stat"><div class="v">${fp}</div><div class="l">Built items with no acceptance failure</div></div><div class="stat"><div class="v">${m.tamper}</div><div class="l">Unapproved changes to acceptance files</div></div></div></div></div>`;
}
function improveSidebar() {
  const escapes = A.ledger.filter(e => e.kind === 'escape'), un = escapes.filter(e => !e.caught_by);
  const uh = un.map(e => `<div class="item"><div class="l1"><span class="id">${esc(e.id)}</span><span class="desc">${esc(e.element || '')}</span></div><div class="l2">${esc(e.description || '')}</div>
      <div class="acts"><select class="inline" data-classify="${esc(e.id)}" aria-label="Stage that should have caught ${esc(e.id)}"><option value="">Should have been caught by…</option>${STAGES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div></div>`).join('') || '<div class="hint">Every escape is classified.</div>';
  const propItem = p => `<div class="item" data-open="${esc(p._path)}"><div class="l1"><span class="id">${esc(p.id)}</span><span class="tag ${esc(p.status || 'minted')}">${esc(p.status || 'minted')}</span><span class="desc">${esc(p.kind || '')}</span></div><div class="l2">${esc(p.statement || '')}</div>${p._path && !['bound', 'rejected', 'superseded'].includes(p.status || 'minted') ? `<div class="acts">${propDeletable(p) ? `<button class="lnk" data-delfile="${esc(p._path)}" title="Delete this proposal file. A bound proposal is superseded instead.">Delete</button>` : ''}<button class="lnk" data-supersedeprop="${esc(p.id)}" title="Take this off the open list. Its file stays as the record.">Supersede</button></div>` : ''}</div>`;
  const props = artifactBody('proposal', rowsOf('proposal').map(r => ({ ...r, sub: (recOf(A.proposals, r) || {}).kind || '' })), r => propItem(recOf(A.proposals, r)), 'No proposals yet.');
  const sug = telSuggestions();
  const sh = sug.map(t => `<div class="item"><div class="l1"><span class="id">${esc(t.task)}</span><span class="desc">${esc(elementLabel(t.element))}</span></div><div class="l2">${esc(t.why)}</div><div class="acts"><button class="lnk" data-telesc="${esc(t.task)}">Record as escape</button></div></div>`).join('');
  return (sug.length ? section('telsug', `Suggested by telemetry (${sug.length})`, sh) : '') + section('unclass', `Unclassified escapes (${un.length})`, uh)
    + section('props', ArtifactIndex.headerText('Proposals', rowsOf('proposal')), props + `<button class="btn block" data-a="draftprops" ${A.drafting ? 'disabled' : ''}>${A.drafting ? 'Drafting…' : 'Draft proposals from escapes'}</button>`, `<button title="New proposal" data-a="newprop">+</button>`);
}

// ---------------------------------------------------------------- panel
function renderPanel() {
  const live = A.diags.filter(d => !d.suppressed);
  const qual = A.root ? qualityNow() : { findings: [], problems: [] };
  const total = live.length + A.model.errors.length + A.yamlErrors.length + A.invariantProblems.length + A.ledgerErrors.length + A.workErrors.length + A.workWarnings.length + (A.featureProblems || []).length + qual.findings.length + qual.problems.length + gapProblemRows().reduce((n, [, rs]) => n + rs.length, 0);
  $('#probCount').textContent = A.root ? total : '';
  document.querySelectorAll('[data-panel]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.panel === A.panel)));
  $('#panelClear').style.display = A.panel === 'output' ? '' : 'none';
  const body = $('#panelBody'), term = A.panel === 'terminal';
  body.hidden = term; $('#termBody').hidden = !term;
  if (term) { termShow(); return; }
  if (A.panel === 'output') { body.innerHTML = `<pre class="out">${esc(A.output || 'Check runs appear here. Run > Run All Decision Checks (Ctrl+Shift+B).')}</pre>`; body.scrollTop = 1e9; return; }
  if (!A.root) { body.innerHTML = '<div class="pempty">No problems have been detected in the workspace.</div>'; return; }
  const groups = [];
  const spans = modelSpans();
  groups.push(...Problems.rows({ model: A.model, diags: A.diags, cfgModel: A.cfg.model, decisions: A.decisions, yamlErrors: [...A.yamlErrors, ...A.invariantProblems], ledgerErrors: A.ledgerErrors, workErrors: A.workErrors, workWarnings: A.workWarnings, featureProblems: A.featureProblems, proposals: A.proposals }));
  groups.push(...gapProblemRows());
  const qrows = new Map();
  for (const f of qual.findings) { if (!qrows.has(f.file)) qrows.set(f.file, []); qrows.get(f.file).push({ sev: 'warning', msg: f.msg, code: f.code, line: f.line, codeFile: true }); }
  for (const [file, rows] of qrows) groups.push([file, rows]);
  if (qual.problems.length) groups.push(['designc.json', qual.problems.map(m => ({ sev: 'warning', msg: m, code: 'quality', line: 1 }))]);
  if (!groups.length) { body.innerHTML = '<div class="pempty">No problems have been detected in the workspace.</div>'; return; }
  const supp = A.diags.length - live.length;
  body.innerHTML = groups.map(([path, rows]) => `<div class="pfile" data-open="${esc(path)}"><span class="fi">${esc(iconFor(path)[1])}</span>${esc(path.split('/').pop())}<span class="desc">${esc(path)}</span><span class="count">${rows.length}</span></div>` +
    rows.map(r => `<div class="prow" ${r.codeFile ? 'data-code' : r.fi != null && !spans ? 'data-cvline' : 'data-open'}="${esc(path)}" data-line="${r.line || ''}"><span class="ic ${r.sev}">${r.sev === 'error' ? '⊗' : r.sev === 'warning' ? '⚠' : 'ⓘ'}</span><span class="m">${esc(r.msg)}${r.unknown ? ' <span class="src">(undeclared property)</span>' : ''}${r.f ? extractedTag(r.f) : ''}${principleLine(r.code)}</span>
      ${r.fi != null ? `<button class="lnk fix" data-askfi="${r.fi}">Ask the tutor</button><button class="lnk fix" data-open="${esc(path)}" data-line="${r.line || ''}" title="Show the line in the DSL text">Show in DSL</button>` : ''}${r.dec ? `<button class="lnk fix" data-file="${esc(r.dec._path)}" title="Open the decision">${esc(decisionNote(r.dec))}</button>` : `${r.fi != null && r.code !== 'DC000' ? `<button class="lnk fix" data-fixfi="${r.fi}">Record decision</button>` : ''}${r.fi != null && r.code !== 'DC000' && r.sev !== 'note' && !r.unknown ? `<button class="lnk fix" data-accfi="${r.fi}">Accept risk</button><button class="lnk fix" data-bldfi="${r.fi}">Build it</button>` : ''}`}${r.gap ? gapActions(r.gap) : ''}<span class="src">designc(${esc(r.code)}) [Ln ${r.line || 1}]</span></div>`).join('')).join('')
    + (supp ? `<div class="pempty">${plural(supp, 'finding')} suppressed in the model with a reason.</div>` : '');
}

// ---------------------------------------------------------------- welcome
function renderWelcome() {
  const w = $('#welcome');
  if (A.root) {
    w.innerHTML = `<div class="wl"><h1>${esc(A.root.name)}<small>${esc(A.root.root)}</small></h1>${tourHtml()}
      <div><h2>Start</h2>${A.model && A.model.elements.size ? `<button class="l" data-file="${esc(A.cfg.model)}">Open the model (${esc(A.cfg.model)})</button>` : `<button class="l" data-a="newmodel">Create ${esc(A.cfg.model)}</button>`}
        <button class="l" data-a="design">Show the ready gate</button><button class="l" data-a="codemapopen">Code map of ${A.cfg.codebase ? esc(String(A.cfg.codebase).split('/').pop()) : 'a codebase'}</button><button class="l" data-a="builddash">Build dashboard</button><button class="l" data-a="improvedash">Improve dashboard</button></div>
      <div><h2>Keys</h2><table><tr><td>Ctrl+S</td><td>Save</td></tr><tr><td>Ctrl+Shift+B</td><td>Run all decision checks</td></tr><tr><td>Ctrl+Shift+G</td><td>Ask grill-me</td></tr><tr><td>Ctrl+Alt+V</td><td>Toggle the C4 sheet</td></tr><tr><td>Ctrl+.</td><td>Record a decision for a problem</td></tr><tr><td>Backspace, in the Code map</td><td>Up one level</td></tr></table></div></div>`;
    return;
  }
  w.innerHTML = `<div class="wl"><h1>designc<small>System design IDE: the design is the source, code is the build output.</small></h1>
    ${tourHtml()}
    <div><h2>Start</h2><button class="l" data-a="open">Open design folder…</button>
      <div class="whint">The folder where this system's design lives. It can sit inside your code repo (for example design/) or beside it. A new, empty folder is fine: designc offers to set it up.</div>
      <button class="l" data-a="sample">Try the sample project</button><button class="l" data-a="tour">Take the tour</button><button class="l" data-a="guide">Read the guide</button>
      ${A.recent.length ? `<h2 style="margin-top:22px">Recent</h2>${A.recent.map(r => `<button class="l" data-recent="${esc(r)}" title="${esc(r)}">${esc(r.split(/[\\/]/).pop())} <span style="color:var(--fg3)">${esc(r)}</span></button>`).join('')}` : ''}</div>
    <div><h2>What goes in that folder</h2><table>
      <tr><td>model/workspace.dsl</td><td>The design: C4 model with d.* properties</td></tr><tr><td>behaviour/*.p</td><td>P models, one per protocol</td></tr>
      <tr><td>requirements/*.yaml</td><td>Jira keys the design answers</td></tr><tr><td>decisions/*.yaml</td><td>Decisions, each with checks</td></tr>
      <tr><td>proposals/*.yaml</td><td>Improve proposals</td></tr><tr><td>ledger/*.jsonl</td><td>Events from every system</td></tr>
      <tr><td>designc.json</td><td>Settings and model gateway</td></tr></table>
      <div class="whint">This folder is also called a registry in the docs and settings.</div></div></div>`;
}

// First-run tour: an inline card on the welcome page, never a modal. Progress is per browser profile.
const TOUR = [
  ['The idea', 'In designc the design is the source of truth and code is a build output. You describe the system, designc checks the design and says when it is ready, and only then do you hand it to a build.'],
  ['Open your design folder', 'Pick the folder that holds the design. It can live in your code repo (for example design/). In its settings, codebase points at the repo so designc can compare the design with what is built. Not sure yet? Try the sample project.'],
  ['The Design view', 'The model, the problems found in it and the ready gate. Work through the gate top to bottom: each line says what is missing and has a button for the next step.'],
  ['Decisions', 'When a finding fires, record a decision. Agents can draft one, but only you bind it, and a bound decision needs a check that proves it.'],
  ['Freeze, build, improve', 'When the gate is ready, freeze the whole design, or freeze one work item to hand over part of it. Build shows what the coding pipeline did with it, and Improve shows what escaped and why.'],
  ['Agents propose, you decide', 'The agent panel can explain, grill your design and draft changes. Nothing is written without your approval. The full guide covers every view.']
];
const tourState = () => { try { return localStorage.getItem('designc.tour') || ''; } catch (e) { return ''; } };
const tourSet = v => { try { localStorage.setItem('designc.tour', v); } catch (e) { /* private window: the tour just shows again */ } };
function tourHtml() {
  const n = A.tour;
  if (n == null || n < 0) return '';
  const [title, text] = TOUR[n];
  return `<div class="tour"><div class="tourn">Tour · step ${n + 1} of ${TOUR.length}</div><h2>${esc(title)}</h2><p>${esc(text)}</p>
    <div class="tourb">${n > 0 ? '<button class="btn" data-a="tour-prev">Previous</button>' : ''}${n < TOUR.length - 1 ? '<button class="btn primary" data-a="tour-next">Next</button>' : '<button class="btn primary" data-a="tour-done">Done</button><button class="btn" data-a="guide">Open the full guide</button>'}<span class="spacer"></span><button class="lnk" data-a="tour-done">Skip tour</button></div></div>`;
}
function startTour() { A.tour = 0; activate(null); }
function endTour() { A.tour = null; tourSet('done'); renderWelcome(); }

// ---------------------------------------------------------------- C4 sheet
// opts.groupEdges: also return rels with a grouped (container) end, resolved to node or group rects.
// They stay out of layering, so node and group geometry is the same with or without it.
function layout(m, opts = {}) {
  const all = [...m.elements.values()];
  const hasChild = new Set(all.filter(e => e.parent).map(e => e.parent));
  const leaves = all.filter(e => !hasChild.has(e.id)), leafSet = new Set(leaves.map(e => e.id));
  const edges = m.rels.filter(r => leafSet.has(r.src) && leafSet.has(r.dst) && r.src !== r.dst);
  // A unit is what gets layered and placed: a leaf, or (clustered) all leaves of one container, kept together in a grid.
  const unitOf = new Map(leaves.map(e => [e.id, e.id]));
  if (opts.groupEdges) for (const e of leaves) {
    let u = e; while (u.parent && !['softwareSystem', 'person'].includes(m.elements.get(u.parent).kind)) u = m.elements.get(u.parent);
    unitOf.set(e.id, u.id);
  }
  const units = [...new Set(leaves.map(e => unitOf.get(e.id)))];
  const members = new Map(units.map(u => [u, leaves.filter(e => unitOf.get(e.id) === u)]));
  const uedges = edges.filter(r => unitOf.get(r.src) !== unitOf.get(r.dst)).map(r => ({ src: unitOf.get(r.src), dst: unitOf.get(r.dst) }));
  const out = new Map(units.map(u => [u, []])); uedges.forEach(r => out.get(r.src).push(r));
  const st = new Map(), back = new Set();
  const dfs = u => { st.set(u, 1); for (const r of out.get(u)) { const s = st.get(r.dst); if (s === 1) back.add(r); else if (!s) dfs(r.dst); } st.set(u, 2); };
  const inc = new Set(uedges.map(r => r.dst));
  [...units.filter(u => !inc.has(u)), ...units].forEach(u => { if (!st.get(u)) dfs(u); });
  const dag = uedges.filter(r => !back.has(r));
  const layer = new Map(units.map(u => [u, 0]));
  for (let k = 0; k <= units.length; k++) { let ch = false; for (const r of dag) { const v = layer.get(r.src) + 1; if (layer.get(r.dst) < v) { layer.set(r.dst, v); ch = true; } } if (!ch) break; }
  const nL = units.length ? Math.max(...layer.values()) + 1 : 0;
  const layers = Array.from({ length: nL }, () => []); units.forEach(u => layers[layer.get(u)].push(u));
  const pos = new Map();
  layers.forEach(l => { l.sort((a, b) => (m.elements.get(a).parent || '').localeCompare(m.elements.get(b).parent || '')); l.forEach((id, j) => pos.set(id, j)); });
  const preds = new Map(units.map(u => [u, []])), succs = new Map(units.map(u => [u, []]));
  dag.forEach(r => { preds.get(r.dst).push(r.src); succs.get(r.src).push(r.dst); });
  const sweep = (i, nb) => { const bc = id => { const p = nb.get(id); return p.length ? p.reduce((a, x) => a + pos.get(x), 0) / p.length : pos.get(id); }; layers[i].sort((a, b) => bc(a) - bc(b)); layers[i].forEach((id, j) => pos.set(id, j)); };
  for (let it = 0; it < 4; it++) { for (let i = 1; i < nL; i++) sweep(i, preds); for (let i = nL - 2; i >= 0; i--) sweep(i, succs); }
  const W = 176, H = 66, GX = 112, GY = opts.groupEdges ? 84 : 44, PAD = 60, IX = 28, IY = 28;
  const cols = u => opts.groupEdges ? Math.ceil(Math.sqrt(members.get(u).length)) : 1;
  const uw = u => cols(u) * W + (cols(u) - 1) * IX, uh = u => Math.ceil(members.get(u).length / cols(u)) * H + (Math.ceil(members.get(u).length / cols(u)) - 1) * IY;
  const colW = layers.map(l => Math.max(0, ...l.map(uw))), colH = layers.map(l => l.reduce((a, u) => a + uh(u), 0) + Math.max(0, l.length - 1) * GY);
  const maxH = Math.max(H, ...colH);
  const nodes = new Map();
  let x0_ = PAD;
  layers.forEach((l, i) => {
    let y = PAD + (maxH - colH[i]) / 2;
    l.forEach(u => {
      members.get(u).forEach((e, j) => { const c = cols(u); nodes.set(e.id, { id: e.id, el: e, x: x0_ + (j % c) * (W + IX), y: y + Math.floor(j / c) * (H + IY), w: W, h: H }); });
      y += uh(u) + GY;
    });
    x0_ += colW[i] + GX;
  });
  const groups = [];
  for (const g of all.filter(e => hasChild.has(e.id) && !(opts.groupEdges && e.kind === 'softwareSystem'))) {
    const mem = [...nodes.values()].filter(n => m.isAncestor(g.id, n.id)); if (!mem.length) continue;
    const x0 = Math.min(...mem.map(n => n.x)) - 20, y0 = Math.min(...mem.map(n => n.y)) - 34, x1 = Math.max(...mem.map(n => n.x + n.w)) + 20, y1 = Math.max(...mem.map(n => n.y + n.h)) + 20;
    groups.push({ el: g, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  const groupEdges = [];
  if (opts.groupEdges) {
    const rect = id => nodes.get(id) || groups.find(g => g.el.id === id);
    for (const r of m.rels) {
      if (r.src === r.dst || !(hasChild.has(r.src) || hasChild.has(r.dst))) continue;
      if (m.isAncestor(r.src, r.dst) || m.isAncestor(r.dst, r.src)) continue; // structural
      const a = rect(r.src), b = rect(r.dst);
      if (a && b) groupEdges.push({ rel: r, a, b });
    }
  }
  return { nodes, edges, groups, groupEdges, width: PAD * 2 + colW.reduce((a, b) => a + b, 0) + Math.max(0, nL - 1) * GX, height: PAD * 2 + maxH + 110 };
}
function clip(cx, cy, tx, ty, w, h) { const dx = tx - cx, dy = ty - cy; if (!dx && !dy) return [cx, cy]; const s = Math.min((w / 2) / Math.abs(dx || 1e-9), (h / 2) / Math.abs(dy || 1e-9)); return [cx + dx * s, cy + dy * s]; }
function fitZoom(el, L, zoom) {
  if (zoom !== 'fit') return zoom;
  const box = el.getBoundingClientRect();
  return box.width > 50 ? Math.max(0.35, Math.min(1, (box.width - 24) / L.width, (box.height - 24) / L.height)) : 1;
}
// One renderer for every C4 drawing: the design sheet and the as-built code map.
function drawModel(m, L, o) {
  const mk = { n: 'var(--ink3)', error: 'var(--err)', warning: 'var(--warn)' };
  let svg = `<svg width="${L.width * o.zoom}" height="${L.height * o.zoom}" viewBox="0 0 ${L.width} ${L.height}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,Segoe UI,sans-serif"><defs>${Object.entries(mk).map(([k, c]) => `<marker id="mk-${o.attr}-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>`).join('')}</defs>`;
  for (const g of L.groups) svg += `<g data-${o.attr}g="${esc(g.el.id)}"><rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="4" fill="none" stroke="var(--ink3)" stroke-width="1.2" stroke-dasharray="7 5"/><text x="${g.x + 12}" y="${g.y + 20}" font-size="12.5" font-weight="700" fill="var(--ink)">${esc(g.el.name)} <tspan font-weight="400" fill="var(--ink3)" font-size="11">[${g.el.groupLabel || (g.el.kind === 'softwareSystem' ? 'Software System' : 'Container')}]</tspan></text></g>`;
  const edge = (a, b, st, label) => {
    const ac = [a.x + a.w / 2, a.y + a.h / 2], bc = [b.x + b.w / 2, b.y + b.h / 2];
    const p1 = clip(ac[0], ac[1], bc[0], bc[1], a.w + 6, a.h + 6), p2 = clip(bc[0], bc[1], ac[0], ac[1], b.w + 10, b.h + 10);
    let h = `<line x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" stroke="${st.color}" stroke-width="${st.width}" ${st.dash ? `stroke-dasharray="${st.dash}"` : ''} marker-end="url(#mk-${o.attr}-${st.marker || 'n'})"/>`;
    if (label) h += `<text x="${(p1[0] + p2[0]) / 2}" y="${(p1[1] + p2[1]) / 2 - 5}" text-anchor="middle" font-size="11" fill="${st.labelColor || 'var(--ink2)'}" style="paint-order:stroke;stroke:var(--paper);stroke-width:5px;stroke-linejoin:round">${esc(trunc(label, 34))}</text>`;
    return h;
  };
  for (const x of o.extra || []) { const a = L.nodes.get(x.src), b = L.nodes.get(x.dst); if (a && b) svg += edge(a, b, { color: 'var(--ink3)', width: 1.2, dash: '2 4', labelColor: 'var(--ink3)' }, x.label); }
  for (const x of L.groupEdges || []) { const st = o.edgeStyle(x.rel); svg += edge(x.a, x.b, st, st.label); }
  for (const r of L.edges) { const st = o.edgeStyle(r); svg += edge(L.nodes.get(r.src), L.nodes.get(r.dst), st, st.label); }
  for (const n of L.nodes.values()) {
    const e = n.el, st = o.nodeStyle(e), store = Core.isStore(e), person = e.kind === 'person', ext = e.tags.has('External');
    const fill = st.fill || (ext ? 'var(--paper)' : 'var(--node)'), dash = st.dash || (ext ? '5 3' : ''), da = dash ? `stroke-dasharray="${dash}"` : '';
    const shape = store
      ? `<path d="M${n.x} ${n.y + 8} V${n.y + n.h - 8} A${n.w / 2} 8 0 0 0 ${n.x + n.w} ${n.y + n.h - 8} V${n.y + 8}" fill="${fill}" stroke="${st.stroke}" stroke-width="${st.sw}" ${da}/><ellipse cx="${n.x + n.w / 2}" cy="${n.y + 8}" rx="${n.w / 2}" ry="8" fill="${fill}" stroke="${st.stroke}" stroke-width="${st.sw}" ${da}/>`
      : `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${person ? n.h / 2 : 3}" fill="${fill}" stroke="${st.stroke}" stroke-width="${st.sw}" ${da}/>`;
    const kind = e.kindLabel || (person ? 'Person' : e.kind === 'softwareSystem' ? 'Software System' : e.kind === 'component' ? 'Component' : 'Container');
    const ty = store ? n.y + 35 : n.y + 28;
    const bw = st.badge ? Math.max(22, String(st.badge).length * 7 + 10) : 0;
    const badge = st.badge ? `<rect x="${n.x + n.w + 9 - bw}" y="${n.y - 9}" width="${bw}" height="22" rx="11" fill="${st.badgeColor}"/><text x="${n.x + n.w + 9 - bw / 2}" y="${n.y + 6}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--node)">${esc(st.badge)}</text>` : '';
    svg += `<g class="node" data-${o.attr}="${esc(e.id)}"><title>${esc(e.name)}</title>${shape}<text x="${n.x + n.w / 2}" y="${ty}" text-anchor="middle" font-size="13" font-weight="700" fill="var(--ink)">${esc(trunc(e.name, 22))}</text><text x="${n.x + n.w / 2}" y="${ty + 16}" text-anchor="middle" font-size="10.5" fill="var(--ink2)">${esc(trunc(`[${kind}${e.technology ? ': ' + e.technology : ''}]`, 30))}</text>${st.note ? `<text x="${n.x + n.w / 2}" y="${n.y + n.h + 14}" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--warn)">${esc(st.note)}</text>` : ''}${badge}${chipsSvg(n, st.chips)}</g>`;
  }
  return svg + '</svg>';
}
function renderSheet() {
  const host_ = $('#sheetscroll'), m = A.model;
  const special = A.active && A.active.startsWith('special:');
  $('#editors').classList.toggle('nosheet', !A.sheetOpen || special);
  if (!A.sheetOpen || special) return;
  if (!A.root || !m || !m.elements.size) { host_.innerHTML = `<div class="empty">${A.root ? `The sheet draws ${esc(A.cfg.model)} once it has elements.` : 'Open a design folder to see its C4 sheet.'}</div>`; $('#titleblock').style.display = 'none'; return; }
  const L = layout(m); const elSev = new Map(), elN = new Map(), relSev = new Map();
  const bump = (map, id, sev) => { if (map.get(id) !== 'error') map.set(id, sev); };
  for (const f of A.diags) {
    if (f.suppressed) continue;
    if (f.loc.kind === 'element') { bump(elSev, f.loc.id, f.sev); elN.set(f.loc.id, (elN.get(f.loc.id) || 0) + 1); }
    else { bump(relSev, f.loc.id, f.sev); const r = m.relById.get(f.loc.id); if (r) { bump(elSev, r.src, f.sev); elN.set(r.src, (elN.get(r.src) || 0) + 1); } }
  }
  const col = s => (s === 'error' ? 'var(--err)' : s === 'warning' ? 'var(--warn)' : 'var(--ink3)');
  const telByEl = A.badges === 'findings' ? new Map() : telAgg().byEl;
  // Blast radius badges: select a box, pick "Badges: blast radius" to see who is hurt if it misbehaves.
  const blast = new Map();
  if (A.badges === 'blast' && A.selected && m.elements.has(A.selected)) {
    const br = Core.blastRadius(m, A.selected, { mode: 'misbehaves' });
    for (const [kind, list] of [['down', br.down], ['degraded', br.degraded], ['unknown', br.unknown]]) for (const x of list) blast.set(x.id, kind);
  }
  // Timing badges: every sync rel shows its timeout against the callee's worst case; a selected box shows the retry multiplier it puts on what it reaches.
  const tim = A.badges === 'timing' ? Core.timing(m, { retryAmplification: A.cfg.retryAmplification || 4 }) : null;
  const amp = tim && A.selected && m.elements.has(A.selected) ? Core.amplificationFrom(m, A.selected) : new Map();
  const TIM_COL = { ok: 'var(--ink3)', violation: 'var(--err)', unknown: 'var(--warn)' };
  const timLabel = (r, t) => [r.description, t.timeout == null ? '' : t.status === 'unknown' ? t.timeout + ' ms vs ?' : `${t.timeout} ms vs ${t.worst} ms`, t.factor > 1 ? '×' + t.factor : ''].filter(Boolean).join(' · ');
  // Health overlay: claims come from the model (a person wrote them); evidence from health.json. Without git wired in yet, no check counts as fresh.
  // health.json keys are the handover's hierarchical ids (names joined by "/"), which is what m.label builds; the model's own ids are DSL identifiers.
  const byLabel = new Map([...m.elements.values()].map(e => [m.label(e.id), e]));
  const idem = new Map(idemDeclared().map(x => [x.id, x]));
  if (A.badges === 'health') ensureFreshness();
  const health = A.badges === 'health' ? HealthOverlay.build({ health: A.health, changedSince: (id, commit) => { const f = freshFor(id); return f ? f(commit) : null; }, proof: (id, prop) => { const x = prop === 'idempotent' && idem.get(id); if (!x) return {}; const i = idemInfo(x); return { evidence: HealthStatus.fromLedger(A.ledger, id, prop), pHash: i.plan.hash, linked: true }; }, claims: id => { const e = byLabel.get(id); return e ? { idempotent: Core._shared.get(e, 'd.idempotent') === 'yes', cached: Core._shared.get(e, 'd.cached') != null } : {}; } }) : null;
  const BLAST_BADGE = { down: ['down', 'var(--err)'], degraded: ['deg', 'var(--warn)'], unknown: ['?', 'var(--ink3)'] };
  host_.innerHTML = drawModel(m, L, {
    attr: 'el', zoom: fitZoom(host_, L, A.zoom),
    edgeStyle: r => { const t = tim && tim.rels.get(r.id);
      if (t) return { color: TIM_COL[t.status], width: t.status === 'ok' ? 1.3 : 2, dash: '', marker: t.status === 'violation' ? 'error' : t.status === 'unknown' ? 'warning' : 'n', labelColor: t.status === 'ok' ? null : TIM_COL[t.status], label: timLabel(r, t) };
      if (tim) return { color: col(null), width: 1, dash: Core.interaction(r) === 'async' ? '6 4' : '', marker: 'n', labelColor: null, label: '' };
      const sev = relSev.get(r.id), hot = A.selected && (r.src === A.selected || r.dst === A.selected), as = Core.interaction(r) === 'async';
      return { color: col(sev), width: hot ? 2.4 : sev ? 1.8 : 1.3, dash: as ? '6 4' : '', marker: sev || 'n', labelColor: sev ? col(sev) : null, label: r.description ? r.description + (as ? ' (async)' : '') : '' }; },
    nodeStyle: e => {
      const base = { stroke: A.selected === e.id ? 'var(--accent)' : 'var(--ink)', sw: A.selected === e.id ? 2.6 : 1.5, note: gapSheetNote(e.id) };
      if (tim) { const x = amp.get(e.id); return x > 1 ? { ...base, badge: '×' + x, badgeColor: x > (A.cfg.retryAmplification || 4) ? 'var(--err)' : 'var(--ink3)' } : base; }
      if (A.badges === 'blast') { const b = BLAST_BADGE[blast.get(e.id)]; return b ? { ...base, badge: b[0], badgeColor: b[1] } : base; }
      if (A.badges === 'health') { const h = health && health.byElement[m.label(e.id)]; return h ? { ...base, badge: h.badge && h.badge.count, badgeColor: col(h.badge && h.badge.worst), chips: h.chips } : base; }
      if (A.badges === 'findings') return { ...base, badge: elN.get(e.id), badgeColor: col(elSev.get(e.id)) };
      const t = telByEl.get(e.name); if (!t) return base;
      return A.badges === 'cost' ? { ...base, badge: money(t.cost), badgeColor: 'var(--accent)' } : { ...base, badge: t.failed || null, badgeColor: 'var(--err)' };
    },
  });
  const live = A.diags.filter(d => !d.suppressed), last = A.handovers[A.handovers.length - 1];
  const tb = $('#titleblock'); tb.style.display = host_.clientWidth < 560 ? 'none' : '';
  tb.innerHTML = `<table><tr><td colspan="2" class="t">${esc(m.name)}</td></tr><tr><td class="k">Revision</td><td>${modelRev()}</td></tr>
    <tr><td class="k">Findings</td><td>${plural(live.filter(d => d.sev === 'error').length, 'error')}, ${plural(live.filter(d => d.sev === 'warning').length, 'warning')}</td></tr>
    <tr><td class="k">Gate</td><td class="${viewGate().ready ? 'ok' : 'no'}">${viewGate().ready ? 'Ready to hand over' : `${viewGate().clauses.length} blocking`}${(viewGate().warnings || []).length ? `, ${viewGate().warnings.length} worth a look` : ''}</td></tr>
    <tr><td class="k">As built</td><td>${A.drift ? (A.drift.undeclared.length + A.drift.unknownEls.length ? `<span class="no">${plural(A.drift.undeclared.length + A.drift.unknownEls.length, 'difference')}</span>` : '<span class="ok">matches the design</span>') : 'not mapped'}</td></tr>
    ${healthRows(health, byLabel, m)}
    ${gapRow(A.selected)}
    <tr><td class="k">Handover</td><td>${last ? `${esc(last.id)} at ${esc(last.revision)}` : 'none yet'}</td></tr></table>`;
}

// Title-block rows for the health overlay: the two headline numbers, then the selected element's findings by category.
function healthRows(health, byLabel, m) {
  if (!health) return '';
  const rows = [['Not verified', plural(health.headline.unverified, 'property')], ['Unmapped', plural(health.headline.unmapped, 'finding')]];
  const sel = A.selected && m.elements.has(A.selected) && health.byElement[m.label(A.selected)];
  if (sel && sel.badge) rows.push([esc(m.elements.get(A.selected).name), Object.entries(sel.badge.byCategory).map(([c, n]) => `${n} ${esc(c)}`).join(', ') + (sel.badge.new ? ` (${sel.badge.new} new)` : '')]);
  return rows.map(([k, v]) => `<tr><td class="k">${k}</td><td>${v}</td></tr>`).join('');
}
const CHIP_COL = { verified: 'var(--ok)', violated: 'var(--err)', unknown: 'var(--warn)', declared: 'var(--ink3)', inferred: 'var(--ink3)' };
// One small chip per applicable property under a box, e.g. "idempotent: declared". Unknown and violated are coloured to draw the eye.
function chipsSvg(n, chips) {
  return (chips || []).map((c, i) => { const t = `${c.property}: ${c.label || c.status}`, w = t.length * 6 + 10, y = n.y + n.h + 6 + i * 17;
    return `<g class="chip"><rect x="${n.x}" y="${y}" width="${w}" height="14" rx="7" fill="none" stroke="${CHIP_COL[c.status] || 'var(--ink3)'}"/><text x="${n.x + 5}" y="${y + 10.5}" font-size="9.5" fill="${CHIP_COL[c.status] || 'var(--ink3)'}">${esc(t)}</text></g>`; }).join('');
}

// ---------------------------------------------------------------- dashboards (Build / Improve)
function renderSpecial() { const el = $('#special'); if (A.active === 'special:setup') return renderSetup(); if (A.active === 'special:codemap') return renderCodemap(); if (A.active === 'special:canvas') return renderCanvasView(); if (A.active === 'special:deployment') return renderDeployment(); if (A.active === 'special:topology') return renderTopology(); if (A.active === 'special:work') return renderWork(); if (A.active === 'special:review') return renderReview(); if (A.active === 'special:study') return renderStudy(); if (A.active === 'special:parity') return renderParity(); if (A.active === 'special:mockups') return renderMockups(); if (A.active === 'special:wizard') return renderWizard(); if (A.active === 'special:compare') return renderCompare(); if (A.active === 'special:readiness') return renderReadiness(); el.innerHTML = A.active === 'special:build' ? buildDash() : improveDash(); }

// ---------------------------------------------------------------- views: canvas (designc-canvas)
function ensureModelBuffer() {
  let b = A.buffers.get(A.cfg.model);
  if (!b) {
    const model = monacoRef.editor.createModel(A.modelText, langFor(A.cfg.model), monacoRef.Uri.parse('file:///' + encodeURI(A.cfg.model)));
    b = { model, dirty: false, disk: A.modelText, view: null };
    model.onDidChangeContent(() => onBufferChange(A.cfg.model));
    A.buffers.set(A.cfg.model, b);
  }
  return b;
}
// One muted line under a finding: the principle behind the rule and the question a senior would ask (renderer/patterns.js).
function principleLine(code) {
  const p = typeof Patterns !== 'undefined' ? Patterns.principleFor(code) : null;
  return p ? `<div class="src" style="white-space:normal">${esc(p.principle)} Ask: ${esc(p.ask)}</div>` : '';
}
function canvasHostFor() {
  return {
    core: Core,
    getText: () => A.modelText,
    setText: (text) => { const b = ensureModelBuffer(); if (b.model.getValue() !== text) b.model.setValue(text); },
    getLayout: () => A.canvasLayout,
    overlay: () => (typeof playOverlay === 'function' ? playOverlay() : null),   // Play: the numbers drawn on the canvas
    onSelect: (sel) => { if (typeof playSelect === 'function') playSelect(sel); },
    setLayout: (lay) => { A.canvasLayout = lay; if (A.play.on) return playVarEdited(); host.write(layoutPathFor(A.cfg.model), JSON.stringify(lay)).catch(() => {}); },
    onReveal: (line) => openFile(A.cfg.model, line),
    onEditDetails: editDetails,
    renameElement: (e, name) => renameWithRefs(A.model.elements.get(e.id) || e, name),
    notify: (msg, kind) => toast(msg, kind),
    pick: askChoice,
    removeElement: removeElementCard,
    // A change the person approves on a diff card (the agent panel's approval card) before the canvas writes it.
    propose: async ({ title, detail, before, after }) => (await proposeCard('canvas_edit', { title, detail, dsl: { before, after }, preview: `<div class="diffhead">${esc(A.cfg.model)}</div>${diffHTML(...croppedDiff(before, after))}`, apply: async () => title })) != null,
    onAsk: (question) => askTutor(question),
    // Pinned domain events and behaviour files let the pattern matcher tell a notification from a state transfer.
    patternInputs: () => ({ domain: (A.packs || []).map(p => Domain.read(p.text, p.load, p.key)).filter(r => r.pack && !r.error).map(r => r.pack), behaviour: A.packBehaviour || [] }),
    saveReview: async (markdown) => {
      const path = `reviews/${new Date().toISOString().slice(0, 10)}-design-review.md`;
      try { await host.write(path, markdown); A.tree = await host.tree(); renderSidebar(); toast(`Saved ${path}`); }
      catch (e) { toast(`Couldn't save the review: ${e.message}`, 'error'); }
    },
  };
}
// Edit details (canvas, Enter): open the element's declaration, in the file it is declared in, and select its header strings as a
// snippet whose tab stops are name, description, technology and tags, each holding its current value. Tab walks them; Save is the usual one.
async function editDetails(ref) {
  const file = ref.file || A.cfg.model;
  await openFile(file);
  const b = A.buffers.get(file); if (!b || !editor || editor.getModel() !== b.model) return;
  let sn; try { sn = DesigncCanvas.dsl.detailsSnippet(b.model.getValue(), { ident: ref.ident, line: ref.line, name: ref.name }); }
  catch (e) { return toast(`Can't edit ${ref.name} here: ${e.message}`, 'warning'); }
  const a = b.model.getPositionAt(sn.start), z = b.model.getPositionAt(sn.end);
  editor.setSelection(new monacoRef.Selection(a.lineNumber, a.column, z.lineNumber, z.column));
  editor.revealLineInCenter(a.lineNumber); editor.focus();
  editor.getContribution('snippetController2').insert(sn.template, { adjustWhitespace: false });
}
// + Add (F2a): open the pre-filled addition as a snippet (AddSnippets.build) the way Edit details does. A new file is a buffer with no
// file behind it (disk is empty), so it is dirty once the snippet is in and nothing is written until Save; closing it leaves nothing.
// An append goes into the open buffer at the offset the builder chose and leaves it dirty.
async function addSnippet(kind, ctx = {}) {
  const taken = (kind === 'ac' ? A.acceptance : kind === 'qas' ? A.scenarios : []).map(r => String(r.id)).concat(kind === 'ts' ? A.testScenarioIds || [] : []);
  const file = kind === 'bug' ? ctx.item && ctx.item._path : kind === 'screen' ? 'designc.json' : null;
  const text = file ? await readText(file) : undefined;
  const r = AddSnippets.build(kind, { model: A.model, taken, text, ...ctx });
  if (r.error) return toast(r.error, 'warning');
  if (r.mode === 'new' && !A.buffers.has(r.path)) {
    const model = monacoRef.editor.createModel('', langFor(r.path), monacoRef.Uri.parse('file:///' + encodeURI(r.path)));
    model.onDidChangeContent(() => onBufferChange(r.path));
    A.buffers.set(r.path, { model, dirty: false, disk: '', view: null });
  }
  await openFile(r.path);
  const b = A.buffers.get(r.path); if (!b || !editor || editor.getModel() !== b.model) return;
  if (r.mode === 'append') {
    const at = b.model.getPositionAt(r.offset);
    editor.setPosition(at); editor.revealLineInCenter(at.lineNumber);
  } else { const end = b.model.getFullModelRange().getEndPosition(); editor.setPosition(end); }
  editor.focus();
  editor.getContribution('snippetController2').insert(r.template, { adjustWhitespace: false });
}
// The "+ Add" menu of a requirement: acceptance criterion, test scenario or quality scenario for it.
async function addForRequirement(id) {
  const r = A.requirements.find(x => x.id === id);
  const kind = await askChoice(`Add to ${id}`, [{ label: 'Acceptance criterion', value: 'ac', primary: true }, { label: 'Test scenario', value: 'ts' }, { label: 'Quality scenario', value: 'qas' }, { label: 'Cancel', value: null }]);
  if (kind) return addSnippet(kind, { requirement: r });
}
// Two texts cut down to the changed lines and `ctx` lines around them, for a diff card on a long file.
function croppedDiff(a, b, ctx = 3) { const c = Quiet.crop(a, b, ctx); return [c.a, c.b]; }
function latestTag(d) {
  const l = Core.latestCheck(A.ledger, d.id), v = Core.checkVerdict(A.ledger, d);
  if (v === 'receipt') return '<span class="tag">receipt</span>';
  if (!l) return '<span class="tag">no result</span>';
  const t = v === 'pass' ? ['pass', 'passing'] : v === 'regressed' ? ['fail', 'failing'] : ['warning', 'to build'];
  return `<span class="tag ${t[0]}">${t[1]} · ${when(l.ts)} · ${esc(l.source || '')}</span>`;
}
function telemetryBlock() {
  const T = A.tel;
  if (T.error || !T.meta) {
    return `<div class="block"><h3>Agent runs from Langfuse<span class="spacer"></span><button class="btn" data-s="tel">Refresh</button></h3><div class="note">${esc(T.error ? telErrorText(T.error) : 'Loading…')} ${T.error && T.error.error === 'not_configured' ? '<button class="lnk" data-s="llm">Open designc.json</button>' : ''}${T.error && T.error.needsApproval ? '<button class="btn" data-s="approve">Approve this folder\'s settings</button>' : ''}${T.error && T.error.error === 'unreachable' && T.error.canStart ? '<button class="btn" data-s="lfstart">Start Langfuse</button>' : ''}</div></div>`;
  }
  const g = telAgg();
  let h = `<div class="block"><h3>Agent runs from Langfuse${T.meta.source === 'sample' ? ' <span class="samplenote" style="margin:0">sample data</span>' : ''}<span class="spacer"></span><span class="muted" style="font-weight:400;font-size:12px">last ${T.meta.lookbackDays} days · fetched ${new Date(T.meta.fetchedAt).toLocaleTimeString()}${T.meta.truncated ? ' · truncated' : ''}</span><button class="btn" data-s="tel">Refresh</button></h3>
    <div class="stats" style="border:0;border-bottom:1px solid var(--edge);margin:0"><div class="stat"><div class="v">${g.tpp != null ? fmtN(g.tpp) : 'n/a'}</div><div class="l">Tokens per passing task</div></div><div class="stat"><div class="v">${g.passedTasks.length} of ${g.tasks.size}</div><div class="l">Tasks passed</div></div><div class="stat"><div class="v">${g.total.runs ? Math.round(100 * g.total.failed / g.total.runs) + '%' : 'n/a'}</div><div class="l">Runs failed</div></div><div class="stat"><div class="v">${money(g.total.cost)}</div><div class="l">Model cost, all systems</div></div></div>`;
  h += `<div class="tw2"><table class="t"><tr><th>Element</th><th class="num">Tasks</th><th class="num">Runs</th><th class="num">Failed runs</th><th class="num">Tokens</th><th class="num">Cost</th></tr>${[...g.byEl.values()].sort((a, b) => b.cost - a.cost).map(e => `<tr><td>${esc(e.element)}${e.known || e.element === '(no element)' ? '' : ' <span class="tag open">not in design</span>'}</td><td class="num">${e.tasks.size}</td><td class="num">${e.runs}</td><td class="num">${e.failed}</td><td class="num">${fmtN(e.tokens)}</td><td class="num">${money(e.cost)}</td></tr>`).join('')}</table></div>`;
  const bad = g.runs.filter(r => ['failed', 'error', 'escalated'].includes(r.outcome)).slice(0, 8);
  if (bad.length) h += `<div class="note" style="border-top:1px solid var(--edge)"><b>Recent failed or escalated runs</b></div><div class="tw2"><table class="t"><tr><th>When</th><th>Task</th><th>Element</th><th>Attempt</th><th>What went wrong</th><th></th></tr>${bad.map(r => `<tr><td>${when(r.start)}</td><td><span class="id">${esc(r.task || '')}</span></td><td>${esc(r.element || '')}</td><td class="num">${r.attempt || ''}</td><td>${esc(r.firstError || r.outcome)}</td><td>${r.url ? `<a class="lnk" href="${esc(r.url)}" target="_blank" rel="noreferrer">Open in Langfuse</a>` : ''}</td></tr>`).join('')}</table></div>`;
  if (g.gaps.noElement || g.gaps.noTask || g.gaps.unknownElement) h += `<div class="note" style="border-top:1px solid var(--edge)"><b>Tagging gaps.</b> ${[g.gaps.noElement && `${plural(g.gaps.noElement, 'pipeline run')} with no <span class="code">element</span>`, g.gaps.noTask && `${plural(g.gaps.noTask, 'run')} with no <span class="code">task</span>`, g.gaps.unknownElement && `${plural(g.gaps.unknownElement, 'run')} naming an element the design doesn't have`].filter(Boolean).join('; ')}. These can't be tied to the design; see the tagging convention in the README.</div>`;
  return h + '</div>';
}
// Forecast against actual per frozen handover, newest first. The forecast is the one frozen into handover.yaml;
// the actual is every `task` event naming the handover, final once a `handover_closed` event exists.
function summaryFor(h) {
  return Core.forecastSummary({ id: h.id, created: h.created, requirements: h.requirements || [], forecast: h.forecast || null, actual: Ledger.handoverActuals(A.ledgerRaw, h.id) });
}
function handoversBlock() {
  const list = A.handovers.slice().reverse();
  if (!list.length) return '';
  const rows = list.map(h => {
    const f = h.forecast, a = Ledger.handoverActuals(A.ledgerRaw, h.id), cur = (f && f.currency) || A.cfg.currency || 'GBP';
    const m = n => `${esc(cur)} ${n.toFixed(2)}`;
    const diff = f && a.tasks ? `${a.tokens - f.tokens.expected >= 0 ? '+' : '-'}${fmtN(Math.abs(a.tokens - f.tokens.expected))}` : '';
    const state = a.closed ? `<span class="tag ${a.closed === 'delivered' ? 'pass' : 'fail'}">${esc(a.closed)}</span>` : `<span class="tag open">in progress</span>`;
    const act = a.closed ? '' : `<button class="btn" data-hvclose="${esc(h.id)}" data-outcome="delivered">Close as delivered</button> <button class="btn" data-hvclose="${esc(h.id)}" data-outcome="abandoned">Abandon</button>`;
    return `<tr><td><span class="id">${esc(h.id)}</span></td><td class="num">${f ? `${fmtN(f.tokens.expected)} <span style="color:var(--fg3)">up to ${fmtN(f.tokens.high)}</span>` : '<span style="color:var(--fg3)">not recorded</span>'}</td><td class="num">${f ? `${m(f.cost.expected)}` : ''}</td><td>${f ? esc(`${f.coverage.priced} of ${f.coverage.changed}`) : ''}</td><td class="num">${a.tasks ? fmtN(a.tokens) : 'n/a'}</td><td class="num">${a.tasks ? m(a.cost) : ''}</td><td class="num">${diff}</td><td>${state}${a.afterClose ? ` <span class="tag open">${esc(plural(a.afterClose, 'task'))} after close</span>` : ''}</td><td>${act} <button class="btn" data-hvcopy="${esc(h.id)}">Copy summary</button></td></tr>`;
  }).join('');
  return `<div class="block"><h3>Handovers: forecast against actual</h3><div class="note">The forecast is frozen with the handover and priced from past spend on the elements it changes; an element needs ${esc(String((A.cfg.forecast || {}).minSamples || 3))} past handovers to count. The actual is every task recorded against the handover, reruns and failures included, and is final once the handover is closed.</div><div class="tw2"><table class="t"><tr><th>Handover</th><th class="num">Forecast tokens</th><th class="num">Forecast cost</th><th>Elements priced</th><th class="num">Actual tokens</th><th class="num">Actual cost</th><th class="num">Difference</th><th>State</th><th></th></tr>${rows}</table></div></div>`;
}
const LIVE_RUN_TAG = { running: 'open', succeeded: 'pass', failed: 'fail', parked: 'open', cancelled: 'open' };
const runSpan = ms => (ms == null ? '' : ms < 60000 ? `${Math.round(ms / 1000)} s` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} h`);
// Build's Runs: what a pipeline said about each run (run_started, run_ended) and its handover's tasks since it started.
// A task's usage, one entry per model it used: "frontier 1 · 84k, standard 2 · 134k", the model on hover.
function usageCell(usage) {
  return usage.map(u => `<span title="${esc(u.model)}">${esc(`${u.tier || u.model} ${u.turns} · ${fmtN((u.tokens_in || 0) + (u.tokens_out || 0))}`)}</span>`).join(', ');
}
// A run's spend per tier, with its share of the run's tokens and, when the pipeline reports it, its input split into cache reads, cache writes and uncached.
function runUsageNote(usage) {
  if (!usage || !usage.length) return '';
  const all = usage.reduce((a, u) => a + u.tokens, 0);
  const cached = u => (u.cache_read || u.cache_write ? `, input ${fmtN(u.tokens_in)}: cache read ${fmtN(u.cache_read)}, cache write ${fmtN(u.cache_write)}, uncached ${fmtN(u.tokens_in - u.cache_read - u.cache_write)}` : '');
  return `<div class="note">By tier: ${usage.map(u => `<span title="${esc(u.models.join(', '))}">${esc(`${u.tier} ${plural(u.turns, 'turn')} · ${fmtN(u.tokens)}${all ? ` (${Math.round(100 * u.tokens / all)}%${cached(u)})` : cached(u)}`)}</span>`).join(', ')}</div>`;
}
// A run's spend per role (planner, test author...), the share of the run's tokens; the split a pipeline reports in `by_role`. "cold" counts the role's turns that missed a prompt cache they should have hit.
function runRoleNote(byRole) {
  if (!byRole || !byRole.length) return '';
  const all = byRole.reduce((a, u) => a + u.tokens, 0);
  return `<div class="note" data-spend-by-role>Spend by role: ${byRole.map(u => esc(`${u.role} ${plural(u.turns, 'turn')} · ${fmtN(u.tokens)}${all ? ` (${Math.round(100 * u.tokens / all)}%)` : ''}${u.cold ? ` · ${u.cold} cold` : ''}`)).join(', ')}</div>`;
}
// A running run's stages: those already left are ticked, the current one is marked with its detail and how long ago it began.
// One task of a live run: what it is doing (state and phase), turns and test runs against their budgets, review rounds,
// and how long it has taken. A running task's time ticks (tickRunClocks); the rest moves when the pipeline writes.
function runTaskRow(t) {
  const d = RunProgress.describe(t);
  const tag = d.state === 'passed' ? 'pass' : d.state === 'failed' || d.state === 'blocked' ? 'fail' : 'open';
  const meter = (b, what) => !b ? '' : `<div class="runmeter${b.near ? ' near' : ''}" title="${esc(`${b.n}${b.max ? ` of ${b.max}` : ''} ${what}`)}"><span class="runmeter-l">${esc(what)}</span><span class="runmeter-bar">${b.pct != null ? `<span style="width:${b.pct}%"></span>` : ''}</span><span class="runmeter-n">${esc(`${b.n}${b.max ? `/${b.max}` : ''}`)}</span></div>`;
  const progress = t.progress ? `${meter(d.turns, 'turns')}${meter(d.verify, 'test runs')}${d.review && d.review.n ? meter(d.review, 'reviews') : ''}${d.warning ? `<div class="runwarn">${esc(d.warning)}</div>` : ''}` : '';
  const status = `<span class="tag ${tag}">${esc(d.label)}</span>${d.phase ? `<div class="runphase">${esc(d.phase)}</div>` : ''}`;
  const time = d.elapsed ? `<span${d.live && d.started != null ? ` data-run-clock="${d.started}"` : ''}>${esc(d.elapsed)}</span>` : '';
  return `<tr data-run-task="${esc(t.task)}"><td><span class="id">${esc(t.task)}</span> ${esc(t.title || '')}</td><td>${esc(elementLabel(t.element))}</td><td>${status}</td><td>${progress}</td><td class="num">${time}</td><td>${t.usage && t.usage.length ? usageCell(t.usage) : esc(t.tier || '')}</td><td class="num">${t.tokens ? fmtN(t.tokens) : ''}</td></tr>`;
}
// While Build is open, running tasks' clocks move every few seconds without re-rendering the view.
function tickRunClocks() {
  if (A.active !== 'special:build') return;
  for (const el of document.querySelectorAll('[data-run-clock]')) el.textContent = RunProgress.span(Date.now() - Number(el.dataset.runClock)) || '';
}
setInterval(tickRunClocks, 5000);
// A run with no end and no news for a while: it may have been killed, so it must not look healthy.
function silentNote(r) {
  const q = Explain.silentFor(r); if (!q) return '';
  return `<div class="note wh-silent" data-run-silent>No update for ${q} min. The run may have stopped without saying so. Check its process in the Terminal; to continue it, resume the run.</div>`;
}
function runStageLine(r) {
  if (!r.stage) return '';
  const cur = r.stage, running = r.status === 'running';
  const chips = r.stages.map(s => {
    const now = s.stage === cur.stage;
    return `<span class="tag ${now && running ? 'open' : 'pass'}" data-run-stage-chip="${esc(s.stage)}"${now ? ' data-current' : ''}>${now && running ? '' : '&#10003; '}${esc(s.stage)}</span>`;
  }).join(' &rarr; ');
  const detail = cur.detail || (cur.index != null && cur.total != null ? `${cur.index} of ${cur.total}` : '');
  const ago = running ? ` · in this stage ${esc(runSpan(Math.max(0, Date.now() - cur.at)) || '0 s')}` : '';
  return `<div class="note" data-run-stage>${chips}${running ? ` · ${esc(detail || cur.stage)}${ago}` : ''}</div>`;
}
// Build > Runs, "What happened": what the Factory worked out about a run that did not succeed (run_ended.payload.explanation, via Ledger.liveRuns).
// Every string is the Factory's or a model's: esc() only, never raw HTML. `open` is the latest failed or parked run.
function whatHappenedPanel(r, open) {
  const x = r.explanation; if (!x) return '';
  const list = (items, tag) => `<${tag}>${items.map(t => `<li>${esc(t)}</li>`).join('')}</${tag}>`;
  const more = (key, label, n, inner) => (n ? `<details data-wh-${key}><summary>${esc(label)} (${n})</summary>${inner}</details>` : '');
  return `<details class="whathappened" data-what-run="${esc(r.run)}"${open ? ' open' : ''}><summary>What happened</summary><div class="wh-body">
    <div class="wh-summary" data-wh-summary>${esc(x.summary)}</div>
    <div data-wh-who><b>Fix in:</b> ${esc(Explain.who(x.fix_in))}${x.task ? ` <span class="desc">Task ${esc(x.task)}.</span>` : ''}</div>
    ${x.newer ? '<div class="desc">This explanation is from a newer Factory than this designc knows; some of it may not show.</div>' : ''}
    ${x.next.length ? `<div data-wh-next><b>What to do</b>${list(x.next, 'ol')}</div>` : ''}
    ${more('evidence', 'Evidence', x.evidence.length, list(x.evidence, 'ul'))}
    ${more('timeline', 'Timeline', x.timeline.length, `<ul>${x.timeline.map(t => `<li><span class="code">${esc(Number.isFinite(t.ts) ? new Date(t.ts).toLocaleTimeString() : '')}</span> ${esc(t.text)}</li>`).join('')}</ul>`)}
    ${more('files', 'Log files', x.files.length, `${list(x.files, 'ul')}<div class="desc">In the code repo the Factory built in.</div>`)}
    <div class="wh-acts"><button class="btn" data-whcopy="${esc(r.run)}">Copy report</button> <button class="btn" data-whask="${esc(r.run)}" title="Opens the agent panel with this report filled in. Nothing is sent until you press Send.">Ask the agent</button></div>
  </div></details>`;
}
function whatHappenedRun(run) { return Ledger.liveRuns(A.ledger).find(r => r.run === run) || null; }
async function whatHappenedCopy(run) {
  const r = whatHappenedRun(run); if (!r) return;
  try { await navigator.clipboard.writeText(Explain.report(r)); toast('Report copied.'); } catch { toast('Could not copy the report. Open What happened and select the text instead.', 'warning'); }
}
// Fills the agent panel; never sends. The person reads it and presses Send.
function whatHappenedAsk(run) {
  const r = whatHappenedRun(run); if (!r) return;
  toggleAgent(true);
  const box = $('#agInput'); if (!box) return;
  box.value = `This run did not succeed. Help me work out what to do next. Do not change anything yet.\n\n${Explain.report(r)}`;
  box.focus();
}
function runsBlock() {
  const runs = Ledger.liveRuns(A.ledger).slice(0, 5);
  if (!runs.length) return '';
  const latestBad = runs.find(r => r.explanation && Explain.ended(r));
  return `<div class="block" id="buildRuns"><h3>Runs</h3><div class="note">Reported by the pipeline as it works. A run with no end is shown as running; if the pipeline stopped without saying so, it stays that way.</div>${runs.map(r => {
    const done = r.tasks.filter(t => t.status === 'passed').length;
    const head = `<div class="runhead"><span class="id">${esc(r.run)}</span> · handover <span class="code">${esc(r.handover)}</span> · <span class="tag ${LIVE_RUN_TAG[r.status] || 'open'}">${esc(r.status)}</span>${r.started != null ? ` · started ${esc(new Date(r.started).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}` : ''} ${esc(runSpan(r.ms))}${r.tasks.length ? ` · ${esc(`${done} of ${plural(r.tasks.length, 'task')} passed`)}` : ''}</div>${rcRunNote(r)}${r.status === 'running' ? runStageLine(r) : ''}${silentNote(r)}${whatHappenedPanel(r, r === latestBad)}${runUsageNote(r.usage)}${runRoleNote(r.by_role)}`;
    const rows = r.tasks.map(t => runTaskRow(t)).join('');
    const tally = r.tasks.some(t => t.progress) ? `<div class="note" data-run-tally>${esc(RunProgress.tally(r.tasks))}</div>` : '';
    return head + tally + (rows ? `<div class="tw2"><table class="t"><tr><th>Task</th><th>Element</th><th>Status</th><th>Progress</th><th class="num">Time</th><th>Tier</th><th class="num">Tokens</th></tr>${rows}</table></div>` : (r.stage ? `<div class="note">Current stage: ${esc(r.stage.stage)}</div>` : '<div class="note">No task reported yet.</div>'));
  }).join('')}</div>`;
}
async function closeHandover(id, outcome) {
  if (!confirm(`Close ${id} as ${outcome}? The actual spend becomes final and later tasks are flagged as after close.`)) return;
  await recordEvent('handover_closed', { handover: id, outcome });
  toast(`${id} closed as ${outcome}.`);
}
function buildDash() {
  const L = A.ledger, tasks = L.filter(e => e.kind === 'task'), passed = tasks.filter(t => t.status === 'passed');
  const tokens = tasks.reduce((a, t) => a + Ledger.totalTokens(t), 0), reruns = tasks.reduce((a, t) => a + (t.reruns || 0), 0);
  const taskCosts = tasks.map(t => t.cost).filter(c => typeof c === 'number');
  const totalCost = taskCosts.length ? taskCosts.reduce((a, c) => a + c, 0) : null;
  const needs = L.filter(e => e.kind === 'needs_decision');
  let h = `<div class="dash"><h1>Build</h1><p class="lede">What the coding pipeline did with the handed-over design, from <span class="code">ledger/*.jsonl</span>. The checks are the decisions' own checks, so a failure here is a design question, not only a red build.</p>`;
  h += factorySessionBlock();
  h += runsBlock();
  h += telemetryBlock();
  if (L.some(e => e.sample)) h += `<span class="samplenote">Includes sample events from ledger/pipeline.jsonl</span>`;
  if (!L.length) return h + `<div class="block"><h3>No pipeline events yet</h3><div class="note">The pipeline appends one JSON object per line to <span class="code">ledger/*.jsonl</span>, each with a <span class="code">kind</span>: run_started, run_ended, task, check, needs_decision, asbuilt_edge, escape or false_positive. This view updates as the files change.</div></div></div>`;
  h += `<div class="stats"><div class="stat"><div class="v">${passed.length ? fmtN(tokens / passed.length) : 'n/a'}</div><div class="l">Tokens per passing task</div></div><div class="stat"><div class="v">${passed.length} of ${tasks.length}</div><div class="l">Tasks passed</div></div><div class="stat"><div class="v">${tasks.length ? (reruns / tasks.length).toFixed(1) : '0'}</div><div class="l">Reruns per task</div></div><div class="stat"><div class="v">${needs.filter(n => n.status === 'open').length}</div><div class="l">Waiting on a decision</div></div>${totalCost != null ? `<div class="stat"><div class="v">${money(totalCost)}</div><div class="l">Total task cost</div></div>` : ''}</div>`;
  h += handoversBlock();
  h += PObserve.blockHtml(L, { esc, expected: Object.fromEntries(A.handovers.filter(x => x && Array.isArray(x.pobserve)).map(x => [String(x.id), x.pobserve.map(p => p && p.spec).filter(Boolean)])), ago: ts => `${runSpan(Math.max(0, Date.now() - ts)) || '0 s'} ago` });
  const decs = A.decisions.filter(d => d.status === 'bound' || Core.latestCheck(L, d.id));
  h += `<div class="grid2"><div class="block"><h3>Decision checks</h3>${decs.length ? `<div class="tw2"><table class="t"><tr><th>Decision</th><th>Check</th><th>Latest</th></tr>${decs.map(d => `<tr><td><span class="id">${esc(d.id)}</span> ${esc(trunc(d.statement || '', 56))}</td><td><span class="code">${esc(Records.runs(d)[0] || '')}</span></td><td>${latestTag(d)}</td></tr>`).join('')}</table></div>` : '<div class="note">No bound decisions have results yet.</div>'}</div>`;
  h += `<div class="block"><h3>Waiting on a decision</h3>${needs.length ? `<div class="tw2"><table class="t"><tr><th>Item</th><th>Question</th><th>Status</th></tr>${needs.map(n => `<tr><td><span class="id">${esc(n.id)}</span><div style="color:var(--fg3)">${esc(n.task || '')} · ${esc(elementLabel(n.element))}</div></td><td>${esc(n.question)}${n.status === 'open' ? ndOptionsHtml(n.id) : ''}</td><td><span class="tag ${n.status === 'open' ? 'open' : 'pass'}">${esc(n.status)}</span>${n.resolution ? `<div style="color:var(--fg3)">${esc(ndAnswerText(n.resolution))}</div>` : ''}</td></tr>`).join('')}</table></div>` : '<div class="note">Nothing is blocked.</div>'}</div></div>`;
  const acFail = [...L.filter(e => e.kind === 'ui_acceptance_failed').reduce((m, e) => m.set(`${e.task}\0${e.ac}`, e), new Map()).values()];
  if (acFail.length) h += `<div class="block"><h3>UI acceptance failures</h3><div class="tw2"><table class="t"><tr><th>Criterion</th><th>Element</th><th>Task</th><th>Commit</th></tr>${acFail.map(f => `<tr><td><span class="id">${esc(f.ac)}</span></td><td>${esc(elementLabel(f.element))}</td><td>${esc(f.task)}</td><td><span class="code">${esc(String(f.commit).slice(0, 7))}</span>${f.trace_id ? ` · trace ${esc(f.trace_id)}` : ''}</td></tr>`).join('')}</table></div><div class="note">Reported by the pipeline. The spec is generated from the criterion, so fix the code, not the spec.</div></div>`;
  const byEl = new Map(); for (const t of tasks) { const k = elementLabel(t.element) || 'unassigned'; if (!byEl.has(k)) byEl.set(k, []); byEl.get(k).push(t); }
  const names = new Set(A.model ? [...A.model.elements.values()].map(e => e.name) : []);
  h += `<div class="block"><h3>Tasks by element</h3><div class="tw2"><table class="t"><tr><th>Element</th><th class="num">Tasks</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Reruns</th><th class="num">Tokens</th><th class="num">Tokens per pass</th></tr>${[...byEl].map(([el, ts]) => { const p = ts.filter(t => t.status === 'passed').length, tk = ts.reduce((a, t) => a + Ledger.totalTokens(t), 0); return `<tr><td>${esc(el)}${names.has(el) || el === 'unassigned' ? '' : ' <span class="tag open">not in design</span>'}</td><td class="num">${ts.length}</td><td class="num">${p}</td><td class="num">${ts.filter(t => t.status === 'failed').length}</td><td class="num">${ts.reduce((a, t) => a + (t.reruns || 0), 0)}</td><td class="num">${fmtN(tk)}</td><td class="num">${p ? fmtN(tk / p) : 'n/a'}</td></tr>`; }).join('')}</table></div></div>`;
  const dr = A.drift || (A.model && A.model.elements.size ? Core.drift(A.model, L) : null);
  h += `<div class="block"><h3>As built vs designed</h3>${!dr ? '<div class="note">No asbuilt_edge events yet.</div>' : (!dr.undeclared.length && !dr.unrealised.length && !dr.unknownEls.length) ? '<div class="note">No drift.</div>' : `<div class="tw2"><table class="t"><tr><th>Drift</th><th>Detail</th></tr>${dr.undeclared.map(d => `<tr><td><span class="code warning">DC100</span> Undeclared dependency</td><td>${esc(d.from)} → ${esc(d.to)} is in code but not in the design</td></tr>`).join('')}${dr.unknownEls.map(n => `<tr><td><span class="code warning">DC102</span> Not in design</td><td>${esc(n)} appears in code only</td></tr>`).join('')}${dr.unrealised.map(d => `<tr><td><span class="code">DC101</span> Not built yet</td><td>${esc(d.from)} → ${esc(d.to)} is designed but not in code</td></tr>`).join('')}</table></div>`}</div>`;
  const order = { failed: 0, blocked: 1, running: 2, passed: 3 };
  h += `<div class="block"><h3>Tasks</h3><div class="tw2"><table class="t"><tr><th>Task</th><th>Element</th><th>Status</th><th class="num">Reruns</th><th class="num">Turns</th><th class="num">Tokens</th><th>Model</th></tr>${tasks.slice().sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9)).map(t => `<tr><td><span class="id">${esc(t.task || '')}</span> ${esc(t.title || '')}</td><td>${esc(elementLabel(t.element))}</td><td><span class="tag ${t.status === 'passed' ? 'pass' : t.status === 'failed' ? 'fail' : 'open'}">${esc(t.status)}</span></td><td class="num">${t.reruns || 0}</td><td class="num">${t.turns || ''}</td><td class="num">${fmtN(Ledger.totalTokens(t))}</td><td>${esc(t.model || '')}</td></tr>`).join('')}</table></div></div></div>`;
  return h;
}
function ledgerIntegrityHtml() {
  const r = Ledger.verify(A.ledgerFiles, { handovers: A.handovers.map(h => h.id), decisions: A.decisions.map(d => ({ id: d.id, kind: d.kind, effect: d.effect, checks: d.checks })), handoverEvals: Object.fromEntries(A.handovers.filter(h => h.evals && typeof h.evals === 'object').map(h => [h.id, h.evals])) });
  const rows = [...r.errors.map(x => ({ ...x, sev: 'Error' })), ...r.warnings.map(x => ({ ...x, sev: 'Warning' }))];
  const summary = rows.length ? `${plural(r.errors.length, 'error')}, ${plural(r.warnings.length, 'warning')}.` : 'The ledger is consistent.';
  return `<div class="block"><h3>Ledger integrity</h3><div class="note">${esc(summary)}${r.skipped ? ` ${esc(plural(r.skipped, 'sample event'))} skipped.` : ''} Checks that each handover follows a ready gate event at its revision, each promotion follows a passing check, every line is valid and the handovers folder matches the ledger. <code>designc verify-ledger</code> gives the same answer in CI.</div>${rows.length ? `<div class="tw2"><table class="t"><tr><th>Rule</th><th>Level</th><th>What</th></tr>${rows.map(x => `<tr><td>${esc(x.rule)}</td><td>${esc(x.sev)}</td><td>${esc(x.msg)}</td></tr>`).join('')}</table></div>` : ''}</div>`;
}
// System 3 for the UI stages: one row per stage, then review and QA veto and recovery. A Screen select narrows it.
const s3Rate = (n, d) => (d ? `${n} of ${d} (${Math.round((n / d) * 100)}%)` : 'n/a');
const s3Secs = ms => (ms == null ? 'n/a' : ms < 1000 ? `${Math.round(ms)} ms` : `${+(ms / 1000).toFixed(1)} s`);
// The Screen select also narrows the escapes table below it.
function s3Keep(e) {
  if (!A.s3Screen) return true;
  const mine = Ledger.system3Brief(A.ledger, system3Input(), A.s3Screen).escapes;
  return mine.some(x => x.id === e.id);
}
function system3Html(L) {
  const all = Ledger.system3(L, system3Input());
  const names = Object.keys(all.screens).sort();
  if (!all.overall.caught && !all.overall.escaped && !all.review.n && !all.qa.n && !names.length) return '';
  const sel = names.includes(A.s3Screen) ? A.s3Screen : '';
  const m = sel ? all.screens[sel] : all;
  const rows = m.stages.filter(x => x.signal.n || x.rate.caught || x.rate.escaped).map(x => `<tr data-s3stage="${esc(x.stage)}"><td>${esc((STAGES.find(s => s[0] === x.stage) || [0, x.stage])[1])}</td><td class="num">${x.signal.n ? `${s3Secs(x.signal.median)} (n=${x.signal.n})` : 'n/a'}</td><td class="num">${x.rate.caught == null ? 'n/a' : x.rate.caught}</td><td class="num">${x.rate.escaped}</td><td class="num">${x.rate.rate == null ? 'n/a' : `${Math.round(x.rate.rate * 100)}% (${x.rate.escaped} of ${x.rate.caught + x.rate.escaped})`}</td></tr>`).join('');
  return `<div class="block" data-system3><h3>System 3: time to signal and escape rate</h3><div class="note">Per stage: how long the first verdict took after the change, how many problems it caught, how many got past it, and the share that got past. Review and QA: how often they vetoed, and how often a vetoed item was then fixed.</div>
    <div class="acts"><label>Screen <select class="inline" data-s3screen aria-label="Screen"><option value="">All screens</option>${names.map(n => `<option value="${esc(n)}" ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label></div>
    <div class="tw2"><table class="t"><tr><th>Stage</th><th class="num">Time to signal (median)</th><th class="num">Caught</th><th class="num">Escaped</th><th class="num">Escape rate</th></tr>${rows || '<tr><td colspan="5">No verdicts or escapes for this screen.</td></tr>'}</table></div>
    <div class="stats"><div class="stat" data-s3="review-veto"><div class="v">${s3Rate(m.review.vetoed, m.review.n)}</div><div class="l">Review veto</div></div><div class="stat" data-s3="review-recovery"><div class="v">${s3Rate(m.review.recovered, m.review.vetoed)}</div><div class="l">Review recovery</div></div><div class="stat" data-s3="qa-veto"><div class="v">${s3Rate(m.qa.vetoed, m.qa.n)}</div><div class="l">QA veto</div></div><div class="stat" data-s3="qa-recovery"><div class="v">${s3Rate(m.qa.recovered, m.qa.vetoed)}</div><div class="l">QA recovery</div></div><div class="stat" data-s3="caught-reached-qa"><div class="v">${m.caughtReachedQa}</div><div class="l">Caught but reached QA</div></div></div></div>`;
}
function improveDash() {
  const L = A.ledger, escapes = L.filter(e => e.kind === 'escape'), fps = L.filter(e => e.kind === 'false_positive'), un = escapes.filter(e => !e.caught_by);
  let h = `<div class="dash"><h1>Improve</h1><p class="lede">Where problems got past the factory, which stage should have caught them, and what should change in the design compiler or the pipeline. Proposals follow the decision lifecycle: nothing changes until you bind one.</p><div class="acts"><button class="btn" data-a="analyst">Ask the Analyst</button></div>`;
  const noSrc = Core.RULES.filter(r => /not yet/.test(r.source)).length;
  h += `<div class="stats"><div class="stat"><div class="v">${escapes.length}</div><div class="l">Escapes recorded</div></div><div class="stat"><div class="v">${un.length}</div><div class="l">Not yet classified</div></div><div class="stat"><div class="v">${A.proposals.filter(p => !['bound', 'rejected', 'superseded'].includes(p.status)).length}</div><div class="l">Open proposals</div></div><div class="stat"><div class="v">${noSrc} of ${Core.RULES.length}</div><div class="l">Rules with no incident behind them</div></div></div>`;
  const rows = STAGES.map(([k, l]) => [l, escapes.filter(e => e.caught_by === k).length]).concat([['Not classified', un.length]]); const max = Math.max(1, ...rows.map(r => r[1]));
  h += `<div class="grid2"><div class="block"><h3>Escapes by the stage that should have caught them</h3>${escapes.length ? `<div class="bars">${rows.map(([l, n], i) => `<div class="barrow"><span>${esc(l)}</span><div class="bartrack"><div class="barfill ${i === rows.length - 1 ? 'un' : ''}" style="width:${(n / max) * 100}%"></div></div><span class="c">${n}</span></div>`).join('')}</div>` : '<div class="note">No escapes yet.</div>'}</div>`;
  h += `<div class="block"><h3>Rule health</h3><div class="tw2"><table class="t"><tr><th>Rule</th><th class="num">Firing</th><th class="num">Suppressed</th><th class="num">Escapes</th><th class="num">False +</th></tr>${Core.RULES.map(r => { const f = A.diags.filter(d => d.code === r.code); return `<tr><td><span class="code">${r.code}</span> ${esc(r.title)}<div style="color:var(--fg3);font-size:11.5px">${esc(r.source)}</div></td><td class="num">${f.filter(d => !d.suppressed).length}</td><td class="num">${f.filter(d => d.suppressed).length}</td><td class="num">${escapes.filter(e => e.code === r.code).length}</td><td class="num">${fps.filter(e => e.code === r.code).length}</td></tr>`; }).join('')}</table></div></div></div>`;
  const sug = telSuggestions();
  if (sug.length) h += `<div class="block"><h3>Suggested by telemetry</h3><div class="note">Pipeline tasks that needed three or more attempts, failed, or escalated. Recording one makes it an escape you can classify.</div><div class="tw2"><table class="t"><tr><th>Task</th><th>Element</th><th>Why</th><th class="num">Tokens</th><th>Last error</th><th></th></tr>${sug.map(t => `<tr><td><span class="id">${esc(t.task)}</span></td><td>${esc(elementLabel(t.element))}</td><td>${esc(t.why)}</td><td class="num">${fmtN(t.tokens)}</td><td>${esc((t.runs.filter(r => r.firstError).pop() || {}).firstError || '')}</td><td><button class="btn" data-telesc="${esc(t.task)}">Record as escape</button></td></tr>`).join('')}</table></div></div>`;
  if (escapes.length) h += `<div class="block"><h3>Escapes</h3><div class="tw2"><table class="t"><tr><th>When</th><th>Where</th><th>What happened</th><th>Should have been caught by</th><th>Origin</th></tr>${escapes.filter(s3Keep).sort((a, b) => (b._ts || 0) - (a._ts || 0)).map(e => `<tr><td>${when(e.ts)}</td><td>${esc(e.element || '')}</td><td>${esc(e.description || '')}${e.code ? ` <span class="code">${esc(e.code)}</span>` : ''}</td><td><select class="inline" data-classify="${esc(e.id)}"><option value="">Not classified</option>${STAGES.map(([k, l]) => `<option value="${k}" ${e.caught_by === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><select class="inline" data-origin="${esc(e.id)}" aria-label="Origin of ${esc(e.id)}"><option value="">Not classified</option>${Ledger.ORIGINS.map(o => `<option value="${o}" ${e.origin === o ? 'selected' : ''}>${ORIGIN_LABEL[o]}</option>`).join('')}</select></td></tr>`).join('')}</table></div></div>`;
  h += system3Html(L) + reviewSummaryHtml() + escapeMetricsHtml(L);
  h += leadTimeHtml() + failureModesHtml() + otherRegistriesHtml() + factoryTasksHtml() + calibrationHtml() + proceduresHtml() + knowledgeHtml();
  const acts = Ledger.agentActivity(L), unap = Ledger.unapprovedChanges(L);
  if (acts.length) h += `<div class="block"><h3>Agent activity</h3><div class="note">What agents did through designc, from <code>ledger/agents.jsonl</code>. Declined means a person said no to a write. Unapproved means a registry file changed during an agent turn without an approval.</div><div class="tw2"><table class="t"><tr><th>Agent</th><th>Role</th><th>Via</th><th class="num">Turns</th><th class="num">Tokens</th><th class="num">Tool calls</th><th class="num">Asked</th><th class="num">Declined</th><th class="num">Denied</th><th class="num">Permissions</th><th class="num">Approvals</th><th class="num">Unapproved</th><th>Last</th></tr>${acts.map(r => `<tr><td>${esc(r.agent)}</td><td>${esc(r.role)}</td><td>${esc(r.via || '')}</td><td class="num">${fmtN(r.turns)}</td><td class="num">${fmtN(r.tokens)}</td><td class="num">${fmtN(r.tools)}</td><td class="num">${fmtN(r.asked)}</td><td class="num">${fmtN(r.declined)}</td><td class="num">${fmtN(r.denied)}</td><td class="num">${fmtN(r.permissions)}</td><td class="num">${fmtN(r.approvals)}</td><td class="num">${r.unapproved ? `<b>${fmtN(r.unapproved)}</b>` : '0'}</td><td>${esc(when(r.last))}</td></tr>`).join('')}</table></div></div>`;
  const trends = Ledger.evalTrends(L);
  if (trends.length) h += `<div class="block"><h3>Agent evals</h3><div class="note">Every recorded result, from <code>ledger/checks.jsonl</code>. Change is against the run before the latest.</div><div class="tw2"><table class="t"><tr><th>Eval</th><th>Agent</th><th class="num">Runs</th><th class="num">Passed</th><th>Latest</th><th>Metrics</th></tr>${trends.map(r => `<tr><td><span class="id">${esc(r.eval)}</span></td><td>${esc(r.agent)}</td><td class="num">${fmtN(r.runs)}</td><td class="num">${fmtN(r.passed)}</td><td>${esc(r.latest.outcome)} · ${esc(r.latest.source)} · ${esc(when(r.latest.ts))}</td><td>${Object.entries(r.metrics).map(([k, m]) => `${esc(k)} ${esc(String(m.latest))}${m.change === null ? '' : ` (${m.change > 0 ? '+' : ''}${esc(String(+m.change.toFixed(4)))})`}`).join(', ')}</td></tr>`).join('')}</table></div></div>`;
  h += suiteRunsHtml(L);
  if (unap.length) h += `<div class="block"><h3>Unapproved changes</h3><div class="tw2"><table class="t"><tr><th>When</th><th>Agent</th><th>Role</th><th>File</th></tr>${unap.slice().sort((a, b) => (b._ts || 0) - (a._ts || 0)).map(e => `<tr><td>${esc(when(e._ts))}</td><td>${esc(e.agent)}</td><td>${esc(e.role)}</td><td>${esc(e.path)}</td></tr>`).join('')}</table></div></div>`;
  h += ledgerIntegrityHtml();
  h += `<div class="block"><h3>Proposals</h3>${A.proposals.length ? `<div class="tw2"><table class="t"><tr><th>Proposal</th><th>Kind</th><th>Change</th><th>Evidence</th><th>How we'll know</th><th>Status</th><th></th></tr>${A.proposals.map(p => `<tr data-open="${esc(p._path)}" style="cursor:pointer"><td><span class="id">${esc(p.id)}</span></td><td>${esc(p.kind || '')}</td><td>${esc(p.statement || '')}</td><td>${esc(p.evidence || '')}</td><td>${p.check ? esc(p.check) : '<span style="color:var(--err)">no check</span>'}</td><td><span class="tag ${esc(p.status || 'minted')}">${esc(p.status || 'minted')}</span></td><td>${propDeletable(p) ? `<button class="lnk" data-delfile="${esc(p._path)}" title="Delete this proposal file">Delete</button>` : ''}</td></tr>`).join('')}</table></div>` : '<div class="note">No proposals yet. Each should cite an escape and say how you will know the change works.</div>'}</div></div>`;
  return h;
}

// Factory evals: suite runs recorded by an eval harness through `designc record` (ledger/factory.jsonl).
const pct = x => (x === null ? '—' : `${Math.round(x * 100)}%`);
const TRIAL_TAG = { pass: 'pass', fail: 'fail', incomplete: 'checked', harness: 'warning' };
const RUN_TAG = { running: 'checked', completed: 'pass', aborted: 'fail' };
// A Langfuse trace link needs the project id, which only comes back with telemetry; without it the id is shown as text.
function traceUrl(id) {
  const base = ((A.cfg.langfuse || {}).baseUrl || '').replace(/\/$/, ''), run = A.tel.runs.find(r => r.projectId);
  return id && base && run ? `${base}/project/${encodeURIComponent(run.projectId)}/traces/${encodeURIComponent(id)}` : null;
}
// A score change in percentage points, signed; the class colours it.
const pts = x => (x === null || x === undefined ? '—' : `<span class="delta ${x > 0 ? 'up' : x < 0 ? 'down' : ''}">${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(Math.round(x * 100))} pts</span>`);
const TASK_CMP = { changed: 'Task edited since the baseline, not compared', new: 'New task, not in the baseline', unscored: 'No judged trial on one side' };
function suiteRunsHtml(L) {
  const k = ((A.cfg.factory || {}).k) || 3, all = Ledger.suiteRuns(L, { k });
  if (!all.length) return '';
  const cmp = Ledger.suiteCompare(all), byId = new Map(all.map(r => [r.suite_run_id, r]));
  const trialChip = x => {
    const url = traceUrl(x.trace_id), title = `Trial ${x.trial}: ${x.outcome}${Object.keys(x.gates).length ? ' · ' + Object.entries(x.gates).map(([g, v]) => `${g} ${v}`).join(', ') : ''}${Object.keys(x.gradients).length ? ' · ' + Object.entries(x.gradients).map(([g, v]) => `${g} ${v}`).join(', ') : ''}${x.trace_id ? ' · trace ' + x.trace_id : ''}`;
    const gradFails = Object.values(x.gradients).filter(v => v === 'fail').length;
    const chip = `<span class="tag ${TRIAL_TAG[x.outcome]}" title="${esc(title)}">#${x.trial} ${esc(x.outcome)}${gradFails ? ` · ${plural(gradFails, 'gradient')} failed` : ''}</span>`;
    return url ? `<a href="${esc(url)}" target="_blank" rel="noreferrer">${chip}</a>` : chip;
  };
  const taskCmp = (c, id) => { const x = c.tasks[id]; if (!c.baseline || !x) return '—'; return x.status === 'compared' ? `${pts(x.passAt1)} / ${pts(x.passK)}` : `<span class="note-i">${esc(TASK_CMP[x.status])}</span>`; };
  const change = (r, c) => {
    const rep = c.repeatOf ? ` <span class="tag" title="${esc(`Same harness version as the run started ${when(byId.get(c.repeatOf).started)}`)}">repeat</span>` : '';
    if (!c.baseline) return `<span class="note-i">First version</span>${rep}`;
    const vs = `vs <span class="code">${esc(c.baselineVersion)}</span>`;
    if (!c.compared) return `<span class="note-i">No task to compare ${vs}</span>${rep}`;
    return `${pts(c.passAt1)} pass@1 · ${pts(c.passK)} pass^${k} ${vs} <span class="note-i">(${plural(c.compared, 'task')})</span>${rep}`;
  };
  const detail = (r, c) => `<tr><td colspan="10"><div class="tw2"><table class="t"><tr><th>Eval task</th><th>Trials</th><th class="num">pass@1</th><th class="num">pass^${k}</th><th>Change (pass@1 / pass^${k})</th><th>Gates</th><th>Gradients</th></tr>${r.tasks.map(t => `<tr><td><span class="id">${esc(t.task_id)}</span></td><td>${t.trials.map(trialChip).join(' ')}</td><td class="num">${pct(t.passAt1)}</td><td class="num">${pct(t.passK)}</td><td>${taskCmp(c, t.task_id)}</td><td>${esc(t.gates.join(', '))}</td><td>${esc(t.gradients.join(', '))}</td></tr>`).join('')}</table></div>${c.dropped.length ? `<div class="note">Not in this run but in the baseline: ${c.dropped.map(esc).join(', ')}.</div>` : ''}${r.stray ? `<div class="note">${plural(r.stray, 'grader event')} named a task, trial or grader this run did not declare and were left out.</div>` : ''}${r.finished && r.finished.reason ? `<div class="note">Aborted: ${esc(r.finished.reason)}</div>` : ''}</td></tr>`;
  const suites = [...new Set(all.map(r => r.suite))];
  const table = suite => `<h4 class="su-h">${esc(suite)}</h4><div class="tw2"><table class="t"><tr><th>Started</th><th>Harness</th><th>Model</th><th>Prompt</th><th class="num">pass@1</th><th class="num">pass^${k}</th><th>Change</th><th class="num">Every trial passed</th><th>Trials</th><th>Status</th></tr>${all.filter(r => r.suite === suite).reverse().map(r => {
    const open = A.suiteOpen.has(r.suite_run_id), c = cmp.get(r.suite_run_id);
    return `<tr data-suite="${esc(r.suite_run_id)}" style="cursor:pointer"><td>${open ? '▾' : '▸'} ${esc(when(r.started))}</td><td><span class="code">${esc(r.harness_version)}</span></td><td>${esc(r.model)}</td><td>${esc(r.prompt_version)}</td><td class="num">${pct(r.passAt1)}</td><td class="num">${pct(r.passK)}</td><td>${change(r, c)}</td><td class="num">${r.allPassed} of ${r.tasks.length}</td><td>${['pass', 'fail', 'harness', 'incomplete'].filter(o => r.counts[o]).map(o => `<span class="tag ${TRIAL_TAG[o]}">${r.counts[o]} ${o}</span>`).join(' ')}</td><td><span class="tag ${RUN_TAG[r.status]}">${esc(r.status)}</span></td></tr>${open ? detail(r, c) : ''}`;
  }).join('')}</table></div>`;
  return `<div class="block"><h3>Suite runs</h3><div class="note">Eval harness runs of the Build pipeline, from <code>ledger/factory.jsonl</code>, by suite, newest first. A trial passes when every gate grader passed. Harness means the run finished before a gate reported, so the harness failed, not the agent; it is left out of pass@1. pass^${k} is pass@1 to the power ${k}, averaged over eval tasks. Change compares each run with the latest earlier run on a different harness version, only over eval tasks whose hash is unchanged and judged on both sides; a repeat is a run on a harness version already run. Click a run to see its trials; hover a trial for each grader's verdict. Gradients are shown but never decide a trial.</div>${suites.map(table).join('')}</div>`;
}

// ---------------------------------------------------------------- events
document.addEventListener('click', async e => {
  const t = e.target.closest('button, input[data-a], [data-file], [data-dir], [data-open], [data-cvline], [data-wcheck], [data-tab], [data-clause], [data-toggle], [data-gtoggle], [data-code], [data-cmsel], [data-dppick], [data-suite], .node, [data-s]'); if (!t) return;
  const d = t.dataset;
  if (d.suite) { A.suiteOpen.has(d.suite) ? A.suiteOpen.delete(d.suite) : A.suiteOpen.add(d.suite); return renderSpecial(); }
  if (d.dppick) return pickDeployment(d.dppick);
  if (d.close) { e.stopPropagation(); closeTab(d.close); return; }
  if (d.tab) return activate(d.tab);
  if (d.toggle && !e.target.closest('.acts')) { A.collapsed.has(d.toggle) ? A.collapsed.delete(d.toggle) : A.collapsed.add(d.toggle); renderSidebar(); return; }
  if (d.dir) { A.expanded.has(d.dir) ? A.expanded.delete(d.dir) : A.expanded.add(d.dir); renderSidebar(); return; }
  if (d.delfile) { e.stopPropagation(); return deleteFile(d.delfile); }
  if (d.invedit) { e.stopPropagation(); return editInvariant(d.invedit); }
  if (d.invdel) { e.stopPropagation(); return deleteInvariant(d.invdel); }
  if (d.gapmodelled) { e.stopPropagation(); return markGapModelled(d.gapmodelled); }
  if (d.rmrec) { e.stopPropagation(); const [k, ...id] = d.rmrec.split(':'); return removeRecord(k, id.join(':')); }
  if (d.delreq) { e.stopPropagation(); return deleteRequirement(A.requirements.find(r => r.id === d.delreq)); }
  if (d.gtoggle) { e.stopPropagation(); A.fold.set(d.gtoggle, d.gopen !== '1'); return renderSidebar(); }
  if (d.supersedeprop) { e.stopPropagation(); return supersedeProposal(A.proposals.find(x => x.id === d.supersedeprop)); }
  if (d.supersede) { e.stopPropagation(); return supersedeDecision(A.decisions.find(x => x.id === d.supersede)); }
  if (d.file) return openFile(d.file);
  if (d.askfi) { e.stopPropagation(); const f = A.diags[+d.askfi]; return f && askTutor(`Explain finding ${f.code} on ${f.loc.label}: "${f.msg}". Why does it matter, and what does a good answer look like?`); }
  if (d.batchfi) { e.stopPropagation(); return decisionsForFindings(A.diags[+d.batchfi], d.batchitem ? itemGate((A.work || []).find(i => i.id === d.batchitem)) : null); }
  if (d.fixfi) { e.stopPropagation(); return decisionForFinding(A.diags[+d.fixfi]); }
  if (d.accfi) { e.stopPropagation(); return acceptRisk(A.diags[+d.accfi]); }
  if (d.bldfi) { e.stopPropagation(); return buildIt(A.diags[+d.bldfi]); }
  if (d.bind) { e.stopPropagation(); return bindDecision(A.decisions.find(x => x.id === d.bind)); }
  if (d.topo) { const e = A.model.elements.get(d.topo); if (e) openFile(Core.locFile(e, A.cfg.model), e.line); return; }
  if (d.fixref) { e.stopPropagation(); const [file, field, from, to] = d.fixref.split('|'); return editYaml(file, t => { const r = Refactor.yamlRefs(file, t, jsyaml.load(t)); const hit = Array.isArray(r) && r.find(x => x.key === field && x.value === from); if (!hit) { toast(`Could not find ${field}: ${from} in ${file}.`, 'warning'); return null; } return Refactor.applyEdits({ [file]: t }, [{ path: file, range: { line0: hit.line - 1, c: hit.c, n: hit.n }, newText: Refactor.yamlScalar(to) }])[file]; }); }
  if (d.review) { e.stopPropagation(); return reviewAssumptions(A.decisions.find(x => x.id === d.review)); }
  if (d.run) { e.stopPropagation(); return runChecks(A.decisions.filter(x => x.id === d.run)); }
  if (d.runp) { e.stopPropagation(); return runChecks([], [d.runp]); }
  if (d.proveidem) { e.stopPropagation(); return runChecks([], [], [d.proveidem]); }
  if (d.qset) return setInModel(+d.qset);
  if (d.qdraft) { const q = A.grill.questions[+d.qdraft]; const text = `The user answered a Grill-me question${q.element ? ` about ${q.element}` : ''}${/^DC\d{3}$/.test(q.code || '') ? ` (${q.code})` : ''}.\nQuestion: ${q.question || ''}\nAnswer: ${q.answer || ''}\n${q.suggested_edit ? `Suggested edit: ${q.suggested_edit}\n` : ''}Put the answer into the model: call propose_model_edit to set the right d.* properties and d.why (the rationale) on ${q.element || 'the element it concerns'}. Do not mint a decision unless the answer deliberately overrides a rule finding or is a business call.`; if (!grillInPanel(text)) toast('The agent needs a model. Use Set up this folder to choose a provider.', 'warning'); return; }
  if (d.qdk) { const q = A.grill.questions[+d.qdk]; return dontKnow(q.question || '', q.why || ''); }
  if (d.qbiz) { const q = A.grill.questions[+d.qbiz]; return recordDecision({ kind: 'business', statement: q.suggested_decision || q.question || '', effect: 'accept', binds: [], resolves: [], rationale: `${q.question} Answer: ${q.answer || ''}` }); }
  if (d.ndans) return answerNeedsDecision(A.ledger.find(x => x.kind === 'needs_decision' && x.id === d.ndans));
  if (d.telesc) {
    const t = telAgg().tasks.get(d.telesc); if (!t) return;
    const id = Ledger.escapeId(crypto.randomUUID());
    const err = (t.runs.filter(r => r.firstError).pop() || {}).firstError;
    await recordEvent('escape', { id, element: designNameFor(t.element) || t.element || null, task: t.task,
      description: `${t.task}: ${t.runs.length} attempt${t.runs.length === 1 ? '' : 's'}, last ${t.final}${err ? ` (${err})` : ''}`, source: 'langfuse', traces: t.runs.map(r => r.traceId) });
    toast(`Recorded ${id}. Classify it in Improve.`); return;
  }
  if (d.pin) { e.stopPropagation(); return pinDomain(d.pin); }
  if (d.pai) { e.preventDefault(); e.stopPropagation(); return d.pai === 'draft' ? draftPWithPeasyAI(A.selected ? [A.selected] : []) : openPeasyDoc(); }
  if (d.uirender) { e.stopPropagation(); return renderUiPreviews(d.uirender, e.target.closest('[data-uirender]')); }
  if (d.uizoom) { e.stopPropagation(); return openImageFull(d.uizoom); }
  if (d.gapwrite) { e.stopPropagation(); const [k, r] = d.gapwrite.split('|'); return k === 'acceptance' ? newAcceptance(r) : writeTestScenario(r); }
  if (d.uicopy) { e.stopPropagation(); return copyLegacySpec(d.uicopy); }
  if (d.uiapprove) { e.stopPropagation(); return approveUiPreviews(d.uiapprove); }
  if (d.uibind) { e.stopPropagation(); return bindCatalogue(d.uibind); }
  if (d.uibindp) { e.stopPropagation(); return bindFromProject(d.uibindp); }
  if (d.pinui) { e.stopPropagation(); return pinUi(d.pinui === '*' ? null : d.pinui); }
  if (d.dguide) { e.stopPropagation(); return domainGuide(d.dguide, d.agg, d.name); }
  if (d.bindtask) { e.stopPropagation(); return bindFactoryTask(d.bindtask); }
  if (d.tsbind) { e.stopPropagation(); return bindTestScenario(d.tsbind); }
  if (d.procstatus) { e.stopPropagation(); return setProcedureStatus(d.procpath, d.procstatus); }
  if ('regsRefresh' in d) return loadRegistries();
  if (d.ndres) { e.stopPropagation(); return resolveNd(d.ndres); }
  if (d.ndopt) { e.stopPropagation(); return chooseNdOption(d.ndopt, d.opt); }
  if (d.runeval) return runEvals(d.runeval);
  if (d.rects) { e.stopPropagation(); return recordFromLegacy(d.rects); }
  if (d.draftscen) { e.stopPropagation(); return draftTestScenarios(d.draftscen, true); }
  if (d.grillscen) { e.stopPropagation(); return askScenarioQuestions(d.grillscen); }
  if (d.variance) { e.stopPropagation(); return checkVariance(d.variance); }
  if (d.draftts) { e.stopPropagation(); return draftTestScenarios(d.draftts); }
  if (d.mapreq) { e.stopPropagation(); return mapByHand(d.mapreq); }
  if (d.mapgrill) { e.stopPropagation(); return mapRequirement(d.mapgrill); }
  if (d.addreq) { e.stopPropagation(); return addForRequirement(d.addreq); }
  if (d.addimg) { e.stopPropagation(); return addRequirementImages(d.addimg); }
  if (d.reqmap) { e.stopPropagation(); return rlShow('req', d.reqmap); }
  if (d.itemmap) { e.stopPropagation(); return rlShow('item', d.itemmap); }
  if (d.flow) { e.stopPropagation(); rlFollow(d.req); return flowNext(d.flow, d.req, d.item, d.el); }
  if (d.allowhost) { e.stopPropagation(); return allowEvidenceHost(d.allowhost); }
  if (d.owner) { e.stopPropagation(); return becomeBusinessOwner(A.decisions.find(x => x.id === d.owner)); }
  if (d.addevidence) { e.stopPropagation(); return addEvidence(A.decisions.find(x => x.id === d.addevidence)); }
  if (d.relyon) { e.stopPropagation(); return chooseBusinessDecision(A.decisions.find(x => x.id === d.relyon)); }
  if (d.hvclose) return closeHandover(d.hvclose, d.outcome);
  if (d.resume) { e.stopPropagation(); return resumeRun(d.resume); }
  if (d.whcopy) { e.stopPropagation(); return whatHappenedCopy(d.whcopy); }
  if (d.whask) { e.stopPropagation(); return whatHappenedAsk(d.whask); }
  if (d.hvcopy) { const h = A.handovers.find(x => x.id === d.hvcopy); if (!h) return; try { await navigator.clipboard.writeText(summaryFor(h)); toast('Summary copied.'); } catch { toast('Could not copy. Select the text in the Output panel instead.', 'warning'); } return; }
  if (d.wcheck) return writeCheckFor(d.wcheck);
  if (d.draftcheck) return draftCheck(d.draftcheck);
  if (d.movecheck) return startMoveToModel([d.movecheck]);
  if (d.whyfail) return explainCheckFail(d.whyfail);
  if (d.cvline != null) return revealInCanvas(d.line ? +d.line : 0, d.cvline);
  if (d.open) return openFile(d.open, d.line ? +d.line : undefined);
  if (d.clause || d.wclause) {
    const c = d.clause ? viewGate().clauses[+d.clause] : viewGate().warnings[+d.wclause];
    if (c.line) return c.kind === 'finding' ? revealInCanvas(c.line, Core.locFile(c, A.cfg.model)) : openFile(Core.locFile(c, A.cfg.model), c.line);
    if (c.decision) { const x = A.decisions.find(y => y.id === c.decision); if (x) return openFile(x._path); }
    if (c.requirement) { const x = A.requirements.find(y => y.id === c.requirement); if (x) return openFile(x._path); }
    if (c.kind === 'needs') return showActivity('build');
    if (c.kind === 'eval' && c.evalId != null) { const x = A.evals.find(y => String(y.id) === String(c.evalId)); if (x) return openFile(x._path); }
    return;
  }
  if (d.code) return openCode(d.code, d.line ? +d.line : undefined, d.ref);
  if (d.cmsel && A.asbuiltFull) { const x = A.asbuiltFull.elements.get(d.cmsel); if (x && x.kind === 'component' && A.cmLevel !== 'component') { A.cmLevel = 'component'; A.cmScope = x.parent; A.cmZoom = 'fit'; } }
  if (d.cmsel) { A.cmSel = d.cmsel; if (A.active !== 'special:codemap') openSpecial('special:codemap'); else drawCodemap(); return; }
  if (d.cm) { A.cmSel = A.cmSel === d.cm ? null : d.cm; return drawCodemap(); }
  if (t.classList.contains('node')) { A.selected = t.dataset.el; const el = A.model.elements.get(A.selected); renderSheet(); if (el) openFile(Core.locFile(el, A.cfg.model), el.line); return; }
  if (d.recent) { const i = await host.openPath(d.recent); return onFolder(i); }
  if (d.s) {
    if (d.s === 'open') return host.openFolder();
    if (d.s === 'problems') return showPanel('problems');
    if (d.s === 'output') return showPanel('output');
    if (d.s === 'gate') return showActivity('design');
    if (d.s === 'play') return openSpecial('special:canvas');
    if (d.s === 'playstop') return playToggle();
    if (d.s === 'llm') return Setup.llmReady(A.cfg.llm) ? openFile('designc.json') : openSetup();
    if (d.s === 'lfstart') {
      toast('Starting Langfuse… (the first start can take a minute)', 'info');
      const r = await host.startLangfuse('lf-' + Date.now());
      if (r.error && r.error !== 'cancelled') toast(r.error === 'blocked' ? r.message : r.error === 'failed' ? 'Langfuse did not start. Run the start command in a terminal to see why.' : 'No langfuse.start command in designc.json.', 'warning');
      return loadTelemetry();
    }
    if (d.s === 'approve') return approveSettings();
    if (d.s === 'ready') return openSpecial('special:readiness');
    if (d.s === 'tel') { if (A.tel.error && A.tel.error.needsApproval) return approveSettings(); if (A.tel.error && A.tel.error.error === 'not_configured') return openSetup(); if (A.tel.error) toast(telErrorText(A.tel.error), 'warning'); return loadTelemetry(); }
    if (d.s === 'folder') return showActivity('explorer');
  }
  if (d.panel) return showPanel(d.panel);
  if (d.act) return setActivity(d.act);
  const a = d.a;
  if (a === 'open') return host.openFolder();
  if (a === 'sample') { const i = await host.openSample(); return onFolder(i); }
  if (a === 'tour') return startTour();
  if (a === 'tour-next') { A.tour = Math.min(A.tour + 1, TOUR.length - 1); return renderWelcome(); }
  if (a === 'tour-prev') { A.tour = Math.max(A.tour - 1, 0); return renderWelcome(); }
  if (a === 'tour-done') return endTour();
  if (a === 'guide') return host.openGuide();
  if (a === 'freeze') return freezeHandover();
  if (a === 'work') return showActivity('work');
  if (a === 'suggestcode') return suggestCodeAreas(d.el);
  if (a === 'setupux') return openSetupAt('ux');
  if (a === 'factoryrefs') return openSetupAt('references');
  if (a === 'readiness') return openSpecial('special:readiness');
  if (a === 'dispatch') return dispatchHandover(d.id);
  if (a === 'compilecontracts') return compileContracts();
  if (a === 'togglewarn') { A.warnOpen = !A.warnOpen; return renderSidebar(); }
  if (a === 'rebindall') return rebindAll();
  if (a === 'newdec') return newDecision();
  if (a === 'modelcovers') return modelCovers();
  if (a === 'movetodos') return startMoveToModel(A.decisions.filter(movable).map(d => d.id));
  if (a === 'checkrecords') return checkRecords();
  if (a === 'newdecstudy') return newDecisionFromStudy();
  if (a === 'newreq') return newRequirement();
  if (a === 'importreq') return importRequirements();
  if (a === 'importfeature') return importFeature();
  if (a === 'newprop') return newProposal();
  if (a === 'runall') return runChecks();
  if (a === 'newscn') return newScenario();
  if (a === 'newacc') return newAcceptance();
  if (a === 'depscheck') return checkTestDeps();
  if (a === 'depsinstall') return installTestDeps();
  if (a === 'newinv') return editInvariant(null);
  if (a === 'newtokens') return createAndOpen(TOKENS, TOKENS_STARTER, 1);
  if (a === 'runfit') return runFitness();
  if (a === 'neweval') return newEval();
  if (a === 'runevals') return runEvals();
  if (a === 'grill') return grill();
  if (a === 'analyst') return openAnalyst();
  if (a === 'lookseen') { keepDesignLook(); return renderSidebar(); }
  if (a === 'draftprops') return draftProposals();
  if (a === 'builddash') return openSpecial('special:build');
  if (a === 'improvedash') return openSpecial('special:improve');
  if (a === 'design') return showActivity('design');
  if (a === 'extract') return extractCodebase();
  if (a === 'findscreens') return findScreens();
  if (a === 'addscreen') return findScreens(true);
  if (a === 'extractrefui') return extractReferenceUi(d.key);
  if (a === 'extractref') return extractReference(d.key);
  if (a === 'choosecode') { if (await chooseCodebase()) return extractCodebase(); return; }
  if (a === 'addrepo') return addRepo();
  if (a === 'removerepo') return removeRepo(d.key);
  if (a === 'adopt') return adoptAsDesign();
  if (a === 'adoptcomp') return adoptComponents(d.built, d.design);
  if (a === 'cmfit') { A.cmZoom = 'fit'; return drawCodemap(); }
  if (a === 'cmlevel') return cmGo(d.level, null);
  if (a === 'cmscope') return cmGo('component', null);
  if (a === 'cmcontainer') return cmGo('component', d.id);
  if (a === 'ghost') { A.showGhost = t.checked; return drawCodemap(); }
  if (a === 'codemapopen') return showActivity('codemap');
  if (a === 'newtaxonomy') return createAndOpen(TAXONOMY, TAXONOMY_STARTER, 4);
  if (a === 'newmodel') return createAndOpen(A.cfg.model, `workspace "${A.root.name}" {\n  model {\n    \n  }\n}\n`, 3);
});
document.addEventListener('change', async e => {
  const d = e.target.dataset;
  if (d.groupby) return setGroupBy(d.groupby, e.target.value);
  if (d.classify) await recordEvent('escape_classified', { escape: d.classify, caught_by: e.target.value || null });
  if (d.origin) {
    const esc0 = A.ledger.find(x => x.kind === 'escape' && x.id === d.origin);
    await recordEvent('escape_classified', { escape: d.origin, caught_by: (esc0 && esc0.caught_by) || null, origin: e.target.value || null });
  }
  if (d.s3screen !== undefined) { A.s3Screen = e.target.value; return renderSpecial(); }
  if (d.cmscreen !== undefined) { A.cmScreen = e.target.value; return renderCodemap(); }
  if (d.cmrepo !== undefined) { A.cmRepo = e.target.value; return cmGo('ui'); }
  if (d.fmReg) await recordEvent('failure_mode_classified', { registry: d.fmReg, escape: d.fmEsc, failure_mode: e.target.value || null });
});
document.addEventListener('input', e => { if (e.target.dataset.ans != null) A.grill.questions[+e.target.dataset.ans].answer = e.target.value; });
$('#panelClose').addEventListener('click', () => { A.panelOpen = false; $('#workbench').classList.add('nopanel'); });
$('#panelClear').addEventListener('click', () => { A.output = ''; renderPanel(); });
$('#sheetClose').addEventListener('click', () => { setSheetOpen(false); renderSheet(); });
$('#sheetCanvas').addEventListener('click', () => showActivity('canvas'));   // the same path as the Canvas icon: the merged map when there is a code map
$('#sheetFit').addEventListener('click', () => { A.zoom = 'fit'; renderSheet(); });
$('#sheetBadges').addEventListener('change', e => { A.badges = e.target.value; renderSheet(); });
document.addEventListener('wheel', e => {
  const c = e.target.closest && e.target.closest('#cmcanvas'); if (!c || (!e.ctrlKey && !e.metaKey)) return; e.preventDefault();
  const svg = c.querySelector('svg'); const cur = A.cmZoom === 'fit' && svg ? svg.width.baseVal.value / svg.viewBox.baseVal.width : A.cmZoom;
  A.cmZoom = Math.max(0.3, Math.min(2, cur * (e.deltaY < 0 ? 1.1 : 0.9))); drawCodemap();
}, { passive: false });
// double-click is read from the click event's detail in the capture phase: the first click redraws the
// canvas, which can swallow the native dblclick, and the plain click handler would toggle the selection
document.addEventListener('click', e => {
  if (e.detail !== 2 || !A.asbuiltFull) return;
  const t = e.target, c = t.closest && t.closest('#cmcanvas'); if (!c) return;
  const node = t.closest('.node[data-cm]'), grp = t.closest('[data-cmg]');
  const id = node ? node.dataset.cm : grp ? grp.dataset.cmg : null;
  const el = id && A.asbuiltFull.elements.get(id);
  if (id && !el) return;
  e.stopPropagation();
  if (!el) return cmUp();
  if (el.kind === 'container') return cmGo('component', id);
  if (el.kind === 'component') { if (cmHasCode()) { A.cmSel = null; return cmGo('code', id); } A.cmSel = id; return drawCodemap(); }
}, true);
document.addEventListener('keydown', e => {
  if (e.key !== 'Backspace' || A.active !== 'special:codemap' || !A.asbuiltFull) return;
  const t = e.target; if (t && t.closest && t.closest('input, textarea, select, [contenteditable], .monaco-editor')) return;
  e.preventDefault(); cmUp();
});
$('#sheetscroll').addEventListener('wheel', e => {
  if (!e.ctrlKey && !e.metaKey) return; e.preventDefault();
  const svg = $('#sheetscroll svg'); const cur = A.zoom === 'fit' && svg ? svg.width.baseVal.value / svg.viewBox.baseVal.width : A.zoom;
  A.zoom = Math.max(0.3, Math.min(2, cur * (e.deltaY < 0 ? 1.1 : 0.9))); renderSheet();
}, { passive: false });
new ResizeObserver(debounce(() => { if (A.zoom === 'fit') renderSheet(); if ((A.active === 'special:codemap' || (A.active === 'special:wizard' && A.wizard.step === 'lands')) && A.cmZoom === 'fit') drawCodemap(); }, 120)).observe($('#workbench'));

// resizable sidebar and panel
function drag(sashId, onMove) {
  const s = $(sashId);
  s.addEventListener('mousedown', ev => {
    ev.preventDefault(); s.classList.add('drag');
    const mv = e => onMove(e); const up = () => { s.classList.remove('drag'); window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  });
}
drag('#sash', e => document.documentElement.style.setProperty('--sbw', Math.max(180, Math.min(600, e.clientX - 48)) + 'px'));
drag('#psash', e => { const r = $('#workbench').getBoundingClientRect(); $('#workbench').style.setProperty('--ph', Math.max(80, Math.min(r.height - 120, r.bottom - e.clientY)) + 'px'); });

// ---------------------------------------------------------------- commands from the menu
host.onCmd(cmd => {
  if (cmd === 'save') return save();
  if (cmd === 'close-tab') return A.active && closeTab(A.active);
  if (cmd === 'tour') return startTour();
  if (cmd === 'extract') return extractCodebase();
  if (cmd.startsWith('view:')) { const v = cmd.slice(5); showActivity(v); return; }
  if (cmd === 'toggle-sheet') { setSheetOpen(!A.sheetOpen); return renderSheet(); }
  if (cmd === 'panel:problems') return showPanel('problems');
  if (cmd === 'panel:output') return showPanel('output');
  if (cmd === 'panel:terminal') return A.panelOpen && A.panel === 'terminal' ? ($('#panelClose').click()) : showPanel('terminal');
  if (cmd === 'run-checks') return runChecks();
  if (cmd === 'grill') return grill();
  if (cmd === 'freeze') return freezeHandover();
  if (cmd === 'open-settings') return A.root && host.exists('designc.json').then(has => (has ? openFile('designc.json') : openSetup()));
  if (cmd === 'help:props') { showPanel('output'); A.output += '\nDesign properties\n' + PROPS.map(([k, t, v, d]) => `  ${k.padEnd(18)} ${t.padEnd(13)} ${v ? v.join(' | ') : ''}\n  ${' '.repeat(18)} ${d}`).join('\n') + '\n'; renderPanel(); }
});
host.onChanged(paths => { if (A.root) { gitRefreshSoon(); if (typeof agentSawChange === 'function') agentSawChange(paths); onDiskChanged(paths); } });
host.onFolder(info => onFolder(info));
host.onCheckOutput((_id, chunk) => appendOutput(chunk));

async function onFolder(info) {
  if (!info) return;
  resetFactorySessionView();
  lspStop();
  for (const [, b] of A.buffers) b.model.dispose();
  A.peasy = undefined;
  A.buffers.clear(); A.tabs = []; A.active = null; A.selected = null; A.zoom = 'fit'; A.cmSel = null; A.cmZoom = 'fit'; A.grill = { busy: false, questions: [], error: null };
  A.canvasApi = null; A.canvasLayout = null;
  A.cmLevel = 'container'; A.cmScope = null; A.asbuiltFull = null;
  A.root = info; if (typeof mvReset === 'function') mvReset(); A.testDeps = null; A.tree = await host.tree();
  // The folder the pages were imported from last time, for this registry (main remembers it; null when none or gone).
  A.importDir = await host.importRemembered().catch(() => null); A.concerns = {};
  A.ready = null;
  await reloadAll();
  lspStart();
  if (A.model.elements.size || A.model.errors.length) await openFile(A.cfg.model); else activate(null);
  SU.draft = null;
  if (!(await host.exists('designc.json'))) await openSetup(); // a new folder starts at Set up
  // A study registry has no model: it opens on its topics.
  const start = A.kind === 'study' ? 'study' : 'explorer';
  A.activity = start; A.sidebarOpen = true; $('#shell').classList.remove('nosidebar');
  if (start === 'study' && !A.active) await openSpecial('special:study');
  document.querySelectorAll('#activity button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.act === start)));
  renderAll();
  gitRefresh();
  gatherReadiness();
}

// ---------------------------------------------------------------- boot
window.MonacoEnvironment = { getWorkerUrl: () => '../node_modules/monaco-editor/min/vs/base/worker/workerMain.js' };
require.config({ paths: { vs: '../node_modules/monaco-editor/min/vs' } });
require(['vs/editor/editor.main'], async () => {
  // The views and the agent load after this file: opening a folder before they are all there stops halfway, with no ledger and no pin.
  if (document.readyState === 'loading') await new Promise(done => document.addEventListener('DOMContentLoaded', done, { once: true }));
  setupMonaco(window.monaco);
  const info = await host.boot();
  A.user = info.user; A.recent = info.recent; A.platform = info.platform;
  A.model = Core.parse(''); A.diags = []; A.gate = Core.gate({ model: A.model, diags: [], decisions: [], requirements: [], ledger: [] }); reindex();
  document.querySelectorAll('#activity button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.act === 'explorer')));
  if (!info.root && tourState() !== 'done') A.tour = 0; // first run: show the tour inline
  if (info.root) await onFolder(info.root); else { activate(null); renderAll(); }
});
