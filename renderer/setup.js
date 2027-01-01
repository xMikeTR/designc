/* designc desktop: "Set up this folder". Pure, no I/O, no dependencies.
   Dual-load like renderer/policy.js: <script src="setup.js"> in the renderer, require('./renderer/setup.js')
   from main.js and tests. designc.json holds the names of environment variables, never their values: the
   renderer only ever learns whether a name is set, and only main.js reads a value, to send it to the URL
   the human typed when they press Test connection. A key can also live in the OS keychain (secrets-store.js): the renderer
   sends it once and learns only {set, from}. */
const Setup = (() => {
  const L = typeof module === 'object' && module.exports ? require('./llm.js') : Llm;
  const D = typeof module === 'object' && module.exports ? require('./dispatch.js') : Dispatch;
  const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
  const DEFAULTS = { apiKeyEnv: 'DESIGNC_LLM_API_KEY', publicKeyEnv: 'LANGFUSE_PUBLIC_KEY', secretKeyEnv: 'LANGFUSE_SECRET_KEY' };
  // designc.json `data` (the data scanner, extract/data/): which adapter reads the data model. auto uses dbt-files when a dbt_project.yml is found.
  const DATA_ADAPTERS = [['auto', 'Automatic (dbt project files if there is a dbt_project.yml, else SQL files with CREATE, else off)'], ['dbt-files', 'dbt project files (no dbt install or connection needed)'],
    ['dbt-manifest', 'A dbt manifest.json you choose (from dbt parse)'], ['sql-ddl', 'Loose SQL files with CREATE TABLE/VIEW/PROCEDURE (Snowflake syntax)'], ['off', 'Off: do not scan for a data model']];
  // The reference kinds a row can have, and the readers a data source offers (dbt-manifest is for the codebase only: it names a file).
  const REF_KINDS = [['legacy', 'Legacy app'], ['data', 'Data source']];
  const REF_READERS = DATA_ADAPTERS.filter(a => D.REF_ADAPTERS.includes(a[0]));
  const dataRoots = v => (Array.isArray(v) ? v : String(v == null ? '' : v).split(/[\r\n,]+/)).map(x => String(x).trim()).filter(Boolean);
  // One data source row's `data` setting: the reader and the folders inside the source to read (empty = the whole folder).
  const refData = r => ({ adapter: blank(r.adapter) ? 'auto' : String(r.adapter).trim(), roots: dataRoots(r.roots).map(x => x.replace(/\\/g, '/')) });
  const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

  const STARTER_MODEL = `workspace "New design" {
  model {
    user = person "User"
    system = softwareSystem "New system" {
      app = container "App"
    }
    user -> app "Uses"
  }
}
`;

  const blank = v => v == null || String(v).trim() === '';
  const name = (sec, f) => (sec && !blank(sec[f]) ? String(sec[f]).trim() : DEFAULTS[f]);
  // The key variable a provider reads: the gateway's own, ANTHROPIC_API_KEY for the Anthropic API, none for Vertex AI (ADC).
  const llmNames = d => {
    const p = L.provider(d.llm);
    if (p === 'vertex' || p === 'claude-code') return [];
    return [d.llm && !blank(d.llm.apiKeyEnv) ? String(d.llm.apiKeyEnv).trim() : (p === 'anthropic' ? 'ANTHROPIC_API_KEY' : DEFAULTS.apiKeyEnv)];
  };
  const lfNames = d => [name(d.langfuse, 'publicKeyEnv'), name(d.langfuse, 'secretKeyEnv')];

  function envNames(draft) {
    return [...(draft.llm ? llmNames(draft) : []), ...(draft.langfuse ? lfNames(draft) : [])];
  }

  function envStatus(names, env) {
    const out = {};
    for (const n of names) if (typeof n === 'string' && ENV_NAME.test(n)) out[n] = !blank(env[n]);
    return out;
  }

  // Per name: {set, from} where from is 'env' (an override) or 'keychain' (hasKey(name)), else null. Never a value.
  function envSources(names, env, hasKey) {
    const out = {};
    for (const n of names) if (typeof n === 'string' && ENV_NAME.test(n)) { const e = !blank(env[n]); out[n] = { set: e || !!(hasKey && hasKey(n)), from: e ? 'env' : hasKey && hasKey(n) ? 'keychain' : null }; }
    return out;
  }

  // https anywhere; plain http only on this machine, so a key never crosses a network in clear.
  function urlProblem(u) {
    let p; try { p = new URL(u); } catch { return 'Enter a full URL starting with https://.'; }
    if (p.protocol === 'https:') return null;
    if (p.protocol === 'http:' && LOCAL.has(p.hostname)) return null;
    return p.protocol === 'http:' ? 'Use https, or http only for localhost: the key would be sent unencrypted.' : 'Enter a full URL starting with https://.';
  }

  // A pasted key looks like sk-/pk-..., or is long, or is dashed or dotted; a name is just written wrong. Never repeats the value.
  function envNameProblem(v) {
    const t = String(v).trim();
    if (ENV_NAME.test(t)) return null;
    if (/^(sk|pk)-/i.test(t) || t.length > 48 || (t.length > 24 && /[-.]/.test(t))) return 'That looks like a key, not a variable name. Enter the name of the environment variable that holds it (like MY_API_KEY), and keep the key out of this page.';
    return 'Use capital letters, digits and underscores for the variable name, like MY_API_KEY.';
  }

  // "Fix 2 fields first: Model provider: Public key env, Langfuse: URL." labelFor maps a field id to the label on screen.
  function summary(errs, labelFor) {
    if (!errs.length) return '';
    const names = errs.map(e => (labelFor ? labelFor(e.field) : e.field));
    return `Fix ${errs.length} field${errs.length === 1 ? '' : 's'} first: ${names.join(', ')}.`;
  }

  function validate(draft) {
    const errs = [];
    const envField = (sec, key, f) => {
      if (!sec || blank(sec[f])) return;
      const m = envNameProblem(sec[f]);
      if (m) errs.push({ field: `${key}.${f}`, msg: m });
    };
    const urlField = (sec, key) => { if (sec && !blank(sec.baseUrl)) { const m = urlProblem(String(sec.baseUrl).trim()); if (m) errs.push({ field: `${key}.baseUrl`, msg: m }); } };
    for (const f of ['project', 'region']) {
      const v = draft.llm && draft.llm[f];
      if (!blank(v) && !(f === 'project' ? /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/ : /^[a-z0-9-]{1,40}$/).test(String(v).trim())) errs.push({ field: `llm.${f}`, msg: f === 'project' ? 'Enter the Google Cloud project id, like my-project-123.' : 'Enter a region like europe-west1, or global.' });
    }
    if (!blank(draft.model)) {
      const m = String(draft.model).trim();
      if (!m.endsWith('.dsl') || m.startsWith('/') || /^[A-Za-z]:/.test(m) || m.split(/[\\/]/).includes('..')) errs.push({ field: 'model', msg: 'Enter a .dsl path inside this folder, like model/workspace.dsl.' });
    }
    if (draft.llm && !L.provider(draft.llm)) errs.push({ field: 'llm.provider', msg: `Unknown provider ${draft.llm.provider}. Use openai, anthropic or vertex.` });
    // Read-only references: [{key, path}] rows. A blank row is ignored; the rest are judged by the one reader of designc.json.
    if (Array.isArray(draft.references)) {
      const rows = draft.references.filter(r => !(blank(r.key) && blank(r.path)));
      const seen = new Set();
      rows.forEach((r, i) => {
        const k = blank(r.key) ? '' : String(r.key).trim();
        if (seen.has(k)) errs.push({ field: `references.${i}.key`, msg: `Two references are named ${k}. Give each its own name.` });
        seen.add(k);
        const kind = r.kind === 'data' ? 'data' : 'legacy';
        const got = D.references({ [k || '_']: { kind, path: blank(r.path) ? '' : String(r.path).trim(), ...(kind === 'data' ? { data: refData(r) } : {}) } });
        for (const x of dataRoots(r.roots)) { const n = x.replace(/\\/g, '/'); if (kind === 'data' && (/^([A-Za-z]:|\/)/.test(n) || n.split('/').includes('..'))) { errs.push({ field: `references.${i}.roots`, msg: `${x} is outside the data source. Enter folders inside it, like models or analytics/dbt.` }); break; } }
        if (got && got.error) errs.push({ field: `references.${i}.${blank(r.path) ? 'path' : 'key'}`, msg: blank(k) ? 'Give this reference a short name, like wpf.' : blank(r.path) ? 'Choose the folder, or remove this row.' : got.error });
      });
    }
    // UI pack (registries): rows [{key, path, orig}] with the other registries' keys in `others`. Whether the folder is a pack is main's to say.
    if (draft.uiPacks && Array.isArray(draft.uiPacks.rows)) {
      const seen = new Set(), others = new Set(draft.uiPacks.others || []);
      draft.uiPacks.rows.forEach((r, i) => {
        if (blank(r.path)) return;
        const k = blank(r.key) ? '' : String(r.key).trim();
        if (!k) errs.push({ field: `uipacks.${i}.key`, msg: 'Give the UI pack a short name, like ui-pack.' });
        else if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(k)) errs.push({ field: `uipacks.${i}.key`, msg: 'Use letters, digits, dots, dashes and underscores for the name.' });
        else if (others.has(k)) errs.push({ field: `uipacks.${i}.key`, msg: `${k} is already the name of a different registry in designc.json. Choose another name.` });
        else if (seen.has(k)) errs.push({ field: `uipacks.${i}.key`, msg: `Two UI packs are named ${k}. Give each its own name.` });
        seen.add(k);
      });
    }
    // Dispatch (one target): a command typed into the Terminal for a frozen handover. All blank means none. Judged by the one
    // reader of the placeholders, with every value filled in, so only an unknown name or a second line is reported.
    if (draft.dispatch && typeof draft.dispatch === 'object') {
      const d = draft.dispatch, full = { handover: 'h', repo: 'r', registry: 'g', base: 'b', run: 'n', legacy: 'l' };
      if (!blank(d.check)) {
        const c = (typeof FactoryCheck !== 'undefined' ? FactoryCheck : require('./factorycheck.js')).derive({ check: String(d.check) });
        if (c.error) errs.push({ field: 'dispatch.check', msg: c.error });
      }
      if (!blank(d.command) || !blank(d.label) || !blank(d.resume) || !blank(d.stop) || !blank(d.pause)) {
        if (blank(d.command)) errs.push({ field: 'dispatch.command', msg: 'Enter the command that builds a handover, like my-build --handover {handover} --repo {repo}.' });
        else { const c = D.command(String(d.command), full); if (c && c.error) errs.push({ field: 'dispatch.command', msg: c.error }); }
        for (const f of ['resume', 'stop', 'pause']) if (!blank(d[f])) { const c = D.command(String(d[f]), full); if (c && c.error) errs.push({ field: `dispatch.${f}`, msg: c.error }); }
      }
    }
    // Smallest text allowed (ux.minTextSize, px): blank is the default; otherwise a number from 1 to 100.
    if (draft.ux && typeof draft.ux === 'object' && !blank(draft.ux.minTextSize)) {
      const n = Number(String(draft.ux.minTextSize).trim());
      if (!Number.isFinite(n) || n < 1 || n > 100) errs.push({ field: 'ux.minTextSize', msg: 'Enter a size in pixels, like 12: a number from 1 to 100. Leave it blank for the default of 12.' });
    }
    // Data scanner: the adapter, the folders to look in (inside the codebase), and a manifest path for dbt-manifest.
    if (draft.data && typeof draft.data === 'object') {
      const d = draft.data;
      if (!blank(d.adapter) && !DATA_ADAPTERS.some(a => a[0] === d.adapter)) errs.push({ field: 'data.adapter', msg: `Unknown adapter ${d.adapter}. Use ${DATA_ADAPTERS.map(a => a[0]).join(', ')}.` });
      for (const r of dataRoots(d.roots)) {
        const n = r.replace(/\\/g, '/');
        if (/^([A-Za-z]:|\/)/.test(n) || n.split('/').includes('..')) { errs.push({ field: 'data.roots', msg: `${r} is outside the codebase. Enter folders inside it, like warehouse or analytics/dbt.` }); break; }
      }
      if (d.adapter === 'dbt-manifest' && blank(d.manifest)) errs.push({ field: 'data.manifest', msg: 'Choose the manifest.json (dbt parse writes it to target/manifest.json).' });
      if (!blank(d.manifest) && !/\.json$/i.test(String(d.manifest).trim())) errs.push({ field: 'data.manifest', msg: 'Enter the path to a manifest.json file.' });
    }
    urlField(draft.llm, 'llm'); envField(draft.llm, 'llm', 'apiKeyEnv');
    urlField(draft.langfuse, 'langfuse'); envField(draft.langfuse, 'langfuse', 'publicKeyEnv'); envField(draft.langfuse, 'langfuse', 'secretKeyEnv');
    return errs;
  }

  // What kind of registry a folder is: design (the default, a model and its gate), study (topics to learn from, no
  // model) or factory (named only). An unknown kind is read as design and said so.
  const KINDS = ['design', 'study', 'factory', 'domain', 'ui'];
  // Kinds with no model: their folder holds notes, packs or components, not a design.
  const NO_MODEL = ['study', 'domain', 'ui'];
  function kind(cfg) {
    const k = cfg && cfg.kind;
    if (k == null || k === '') return { kind: 'design', problem: null };
    if (KINDS.includes(k)) return { kind: k, problem: null };
    return { kind: 'design', problem: `designc.json kind is ${k}. Use design, study, factory, domain or ui; it is read as design.` };
  }

  // A section that is null or missing was skipped and stays as it is; saving llm also remembers that provider's fields in llmProviders. Fields the wizard owns are set, or removed
  // when blank; every other key (tags, litellmMetadata, agents, codebase...) is kept.
  function merge(current, draft) {
    const out = { ...(current || {}) };
    if (NO_MODEL.includes(draft.kind)) { out.kind = draft.kind; delete out.model; }
    else if (draft.kind === 'design') delete out.kind;
    if (!blank(draft.model) && !NO_MODEL.includes(draft.kind)) out.model = String(draft.model).trim();
    for (const key of ['llm', 'langfuse']) {
      if (!draft[key]) continue;
      const sec = { ...(out[key] || {}) };
      for (const [f, v] of Object.entries(draft[key])) { if (blank(v) || (key === 'llm' && f === 'provider' && L.provider({ provider: v }) === 'openai')) delete sec[f]; else sec[f] = String(v).trim(); }
      if (Object.keys(sec).length) out[key] = sec; else delete out[key];
      // The model picker switches between the providers saved here (llmProviders: fields only, never a key value).
      if (key === 'llm' && out.llm) out.llmProviders = L.remember(out.llmProviders, out.llm);
    }
    if (Array.isArray(draft.references)) {
      const old = out.references && typeof out.references === 'object' ? out.references : {};
      const next = {};
      for (const r of draft.references) {
        if (blank(r.key) || blank(r.path)) continue;
        const k = String(r.key).trim();
        const kind = r.kind === 'data' ? 'data' : 'legacy', { data: oldData, ...keep } = old[k] || {};
        next[k] = { ...(kind === 'data' ? { ...keep, ...(oldData !== undefined ? { data: oldData } : {}) } : keep), kind, path: String(r.path).trim() };
        if (kind === 'data') { const d = refData(r); if (d.adapter === 'auto' && !d.roots.length) delete next[k].data; else next[k].data = { ...(oldData && typeof oldData === 'object' && !Array.isArray(oldData) ? oldData : {}), adapter: d.adapter, roots: d.roots }; if (next[k].data && !next[k].data.roots.length) delete next[k].data.roots; }
      }
      if (Object.keys(next).length) out.references = next; else delete out.references;
    }
    // The UI pack folder: registries.<name> only. A path is written with forward slashes; a row that was already listed and
    // is unchanged is left byte for byte; clearing the folder removes that key, and `registries` when it ends up empty.
    if (draft.uiPacks && Array.isArray(draft.uiPacks.rows) && (out.registries === undefined || (out.registries && typeof out.registries === 'object' && !Array.isArray(out.registries)))) {
      const reg = { ...(out.registries || {}) };
      let changed = false;
      for (const r of draft.uiPacks.rows) {
        const k = blank(r.key) ? '' : String(r.key).trim(); if (!k) continue;
        if (blank(r.path)) { if (r.orig && k in reg) { delete reg[k]; changed = true; } continue; }
        if (r.orig && r.path === r.origPath) continue;
        reg[k] = String(r.path).trim().replace(/\\/g, '/'); changed = true;
      }
      if (changed) { if (Object.keys(reg).length) out.registries = reg; else delete out.registries; }
    }
    // The data scanner: automatic with no folders and no manifest is the default and leaves no `data` key; anything else is written.
    if (draft.data && typeof draft.data === 'object') {
      const d = draft.data, old = out.data && typeof out.data === 'object' && !Array.isArray(out.data) ? out.data : {};
      const next = { ...old }, adapter = blank(d.adapter) ? 'auto' : String(d.adapter).trim(), roots = dataRoots(d.roots).map(r => r.replace(/\\/g, '/'));
      next.adapter = adapter;
      if (roots.length) next.roots = roots; else delete next.roots;
      if (!blank(d.manifest)) next.manifest = String(d.manifest).trim(); else delete next.manifest;
      if (adapter === 'auto' && !roots.length && !next.manifest) { delete next.adapter; if (Object.keys(next).length) out.data = next; else delete out.data; } else out.data = next;
    }
    // U2: the switch "Require a screen spec for every UI element" is designc.json ui.required. On writes `ui.required: true` and keeps the other `ui`
    // keys (screens); off removes the key, and the `ui` object too when that leaves it empty. A null or missing draft leaves the file as it is.
    if (typeof draft.uiRequired === 'boolean' && (out.ui === undefined || (out.ui && typeof out.ui === 'object' && !Array.isArray(out.ui)))) {
      if (draft.uiRequired) out.ui = { ...(out.ui || {}), required: true };
      else if (out.ui) { const { required, ...rest } = out.ui; if (Object.keys(rest).length) out.ui = rest; else delete out.ui; }
    }
    // The switch "designc chooses the file for each popup" is ui.layout. On (the default) leaves no key; off writes "own". Other `ui` keys are kept.
    if (typeof draft.uiLayout === 'boolean' && (out.ui === undefined || (out.ui && typeof out.ui === 'object' && !Array.isArray(out.ui)))) {
      if (!draft.uiLayout) out.ui = { ...(out.ui || {}), layout: 'own' };
      else if (out.ui) { const { layout, ...rest } = out.ui; if (Object.keys(rest).length) out.ui = rest; else delete out.ui; }
    }
    // ux.minTextSize: blank removes the key (the default of 12 applies, and is never written); other ux keys are kept, and `ux` goes when empty.
    if (draft.ux && typeof draft.ux === 'object' && (out.ux === undefined || (out.ux && typeof out.ux === 'object' && !Array.isArray(out.ux)))) {
      const ux = { ...(out.ux || {}) };
      if (blank(draft.ux.minTextSize)) delete ux.minTextSize; else ux.minTextSize = Number(String(draft.ux.minTextSize).trim());
      if (Object.keys(ux).length) out.ux = ux; else delete out.ux;
    }
    // The security scan after Extract Code Map: designc.json audit.onExtract. On (the default) leaves no key, and removes `audit` when that empties it;
    // off writes `false`. Other `audit` keys are kept. A null draft, or an `audit` that is not an object, leaves the file as it is.
    if (typeof draft.scanOnExtract === 'boolean' && (out.audit === undefined || (out.audit && typeof out.audit === 'object' && !Array.isArray(out.audit)))) {
      if (!draft.scanOnExtract) out.audit = { ...(out.audit || {}), onExtract: false };
      else if (out.audit) { const { onExtract, ...rest } = out.audit; if (Object.keys(rest).length) out.audit = rest; else delete out.audit; }
    }
    // One dispatch target. A null draft (the file names several targets) leaves the section as it is.
    if (draft.dispatch && typeof draft.dispatch === 'object') {
      const d = draft.dispatch, old = out.dispatch && typeof out.dispatch === 'object' && !Array.isArray(out.dispatch) && ('command' in out.dispatch || typeof out.dispatch.check === 'string') ? out.dispatch : {};
      const next = { ...old };
      for (const f of ['label', 'command', 'resume', 'stop', 'pause', 'check']) { if (blank(d[f])) delete next[f]; else next[f] = String(d[f]).trim(); }
      if (next.command || next.check) out.dispatch = next; else if (!out.dispatch || 'command' in (out.dispatch || {}) || typeof (out.dispatch || {}).check === 'string') delete out.dispatch;
    }
    return out;
  }

  // The UI pack rows for Set up: one per listed registry that is a UI pack (packKeys), else one empty row with a free name.
  // `others` are the keys of every other registry, which a new name must not take.
  // Which listed registries are shown as UI pack rows. problems = {key: why not a pack, or null when it is one} for each listed
  // string path. A pack is shown; so is one that is not right (folder missing or wrong) when it is the registry of the latest pin
  // or has the default name ui-pack, so the Pin message leads to a row. Other broken ones may be study or domain registries.
  function uiPackKeys(registries, problems, pinned) {
    const reg = registries && typeof registries === 'object' && !Array.isArray(registries) ? registries : {};
    return Object.keys(reg).filter(k => typeof reg[k] === 'string' && k in (problems || {}) && (!problems[k] || k === pinned || k === 'ui-pack'));
  }
  function uiPackRows(registries, packKeys, problems) {
    const reg = registries && typeof registries === 'object' && !Array.isArray(registries) ? registries : {};
    const packs = new Set(packKeys || []);
    const rows = Object.keys(reg).filter(k => packs.has(k) && typeof reg[k] === 'string').map(k => ({ key: k, path: reg[k], orig: true, origPath: reg[k], problem: (problems && problems[k]) || '' }));
    const others = Object.keys(reg).filter(k => !rows.some(r => r.key === k));
    if (!rows.length) { let k = 'ui-pack', n = 1; while (others.includes(k)) k = `ui-pack-${++n}`; rows.push({ key: k, path: '', orig: false, origPath: '' }); }
    return { rows, others };
  }

  const b64 = s => (typeof Buffer !== 'undefined' ? Buffer.from(s).toString('base64') : btoa(s));
  const missing = names => ({ error: 'missing', env: names, hint: `Set ${names.join(' and ')} in your environment, then restart designc.` });

  // What Test connection sends: {url, init} for fetch, or why it cannot be sent.
  function probe(kind, draft, env) {
    const sec = draft[kind];
    if (kind !== 'llm' && kind !== 'langfuse') return { error: 'invalid', hint: `Unknown connection ${kind}.` };
    const prov = kind === 'llm' ? L.provider(sec) : null;
    if (prov === 'claude-code') return { error: 'local', hint: 'Nothing to test here. Run claude login in a terminal once, then use the agent panel.' };
    const needsUrl = kind === 'langfuse' || prov === 'openai';
    if (!sec || (needsUrl && blank(sec.baseUrl)) || (kind === 'llm' && blank(sec.model))) return { error: 'incomplete', hint: prov === 'vertex' ? 'Enter the project and the model first.' : kind === 'langfuse' ? 'Enter the base URL first.' : needsUrl ? 'Enter the base URL and the model first.' : 'Enter the model first.' };
    const bad = validate({ [kind]: sec });
    if (bad.length) return { error: 'invalid', hint: bad[0].msg };
    if (prov === 'vertex') {
      const r = L.request(sec, { model: String(sec.model).trim(), messages: [], env, token: 'x' });
      if (r.error === 'no_project') return { error: 'incomplete', hint: 'Enter the Google Cloud project first.' };
      if (r.error) return { error: 'invalid', hint: 'Check the project, region and model.' };
      return { url: r.url, init: null, vertex: true };
    }
    const base = blank(sec.baseUrl) ? '' : String(sec.baseUrl).trim().replace(/\/$/, '');
    const names = kind === 'llm' ? llmNames(draft) : lfNames(draft);
    const unset = names.filter(n => blank(env[n]));
    if (unset.length) return missing(unset);
    if (kind === 'llm' && prov === 'anthropic') {
      const r = L.request(sec, { model: String(sec.model).trim(), messages: [{ role: 'user', content: 'Reply with OK.' }], env });
      return { url: r.url, init: { method: 'POST', headers: r.headers, body: JSON.stringify({ ...r.body, max_tokens: 1 }) } };
    }
    if (kind === 'llm') {
      return { url: `${base}/chat/completions`, init: { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env[names[0]]}` },
        body: JSON.stringify({ model: String(sec.model).trim(), messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 1 }) } };
    }
    return { url: `${base}/api/public/v2/observations?limit=1&fields=core`, init: { method: 'GET', headers: { accept: 'application/json', authorization: `Basic ${b64(`${env[names[0]]}:${env[names[1]]}`)}` } } };
  }

  // res is {status, body} from fetch, or {network: message}.
  const WHAT = { openai: 'gateway', anthropic: 'Anthropic API', vertex: 'Vertex AI' };
  function verdict(kind, draft, res) {
    const what = kind === 'llm' ? WHAT[L.provider(draft.llm)] || 'gateway' : 'Langfuse';
    if (res.network) return { error: `Couldn't reach the ${what}: ${res.network}`, hint: 'Check the base URL and that the service is running.' };
    const b = res.body || {};
    if (res.status >= 200 && res.status < 300) return { ok: true, detail: kind === 'llm' ? `${what === 'Vertex AI' ? '' : 'The '}${what} answered as ${b.model || String(draft.llm.model).trim()}.` : 'Langfuse accepted the keys.' };
    const names = (kind === 'llm' ? llmNames(draft) : lfNames(draft)).join(' and ');
    if (kind === 'llm' && L.provider(draft.llm) === 'vertex') {
      const proj = String(draft.llm.project || '').trim();
      if (res.status === 401 || res.status === 403) return { error: `Vertex AI refused the credentials (HTTP ${res.status}).`, hint: `Run gcloud auth application-default login, and check the account can use Vertex AI in project ${proj}.` };
      if (res.status === 404) return { error: 'Vertex AI has no such model here (HTTP 404).', hint: 'Check the model name and the region: Claude models are not offered in every region. Try global.' };
    }
    if (res.status === 401 || res.status === 403) return { error: `The ${what} refused the key (HTTP ${res.status}).`, hint: `Check the value of ${names}, then restart designc.` };
    if (res.status === 404) return { error: `The ${what} has no such endpoint (HTTP 404).`, hint: kind === 'llm' ? (L.provider(draft.llm) === 'openai' ? 'Check the base URL: an OpenAI-compatible gateway usually ends in /v1.' : 'Check the model name the provider expects.') : 'Check the base URL: it is the Langfuse host, without /api.' };
    const msg = (b.error && b.error.message) || b.message || (typeof b.error === 'string' ? b.error : '') || `HTTP ${res.status}`;
    return { error: `The ${what} answered: ${msg}`, hint: kind === 'llm' ? 'Check the model name the provider expects.' : 'Check the base URL.' };
  }

  // The host a section talks to (host:port), so Test connection can tell whether it is already saved.
  function hostOf(kind, sec) {
    if (!sec) return null;
    try {
      const prov = kind === 'llm' ? L.provider(sec) : null;
      if (prov === 'vertex') { const r = blank(sec.region) ? 'global' : String(sec.region).trim(); return r === 'global' ? 'aiplatform.googleapis.com' : `${r}-aiplatform.googleapis.com`; }
      if (!blank(sec.baseUrl)) return new URL(String(sec.baseUrl).trim()).host;
      return prov === 'anthropic' ? 'api.anthropic.com' : null;
    } catch { return null; }
  }

  function llmReady(sec) {
    const p = L.provider(sec);
    if (!sec || !p || blank(sec.model)) return false;
    return p === 'openai' ? !blank(sec.baseUrl) : p === 'vertex' ? !blank(sec.project) : true;
  }

  const exportLine = n => (ENV_NAME.test(n) ? `export ${n}="<your key>"` : null);

  // The recommended registry layout (Set up offers it; nothing requires it). pages/ holds the exported requirement pages and their
  // images: it is the default import folder and is git-ignored, because page text (Confluence, Jira) may be confidential and the
  // registry is committed. Returns {create: [{path, text}], gitignore: new .gitignore text or null when nothing changes}.
  const LAYOUT = [
    ['requirements', 'one file per requirement, written by Import requirements'],
    ['decisions', 'design decisions with the checks that prove them'],
    ['acceptance', 'acceptance criteria per UI element'],
    ['test-scenarios', 'test scenarios drafted from the requirement pages'],
    ['landings', 'change layers: where a change lands in the code'],
    ['work', 'work items: requirements, bugs and other changes'],
    ['pages', 'exported requirement pages and their images (<page>.assets/); not committed'],
  ];
  const PAGES_README = 'Requirement pages\n\nExported Confluence or Jira pages (.html, .md) and their images in `<page>.assets/`, as the fetch scripts\nwrite them (`python3 scripts/fetch-confluence.py ... pages`, `python3 scripts/fetch-jira.py ... pages`). designc imports from here by\ndefault. Images you keep per module in the registry\'s requirements/<Module>/ folders are offered on import: tick the ones\nthat belong to a page and designc copies them into its `.assets/` folder (the originals stay put). This folder is git-ignored: page text may be confidential, and the registry keeps only each requirement\'s id, title,\nsource, version and images.\n';
  function layoutPlan({ exists = () => false, gitignore = null } = {}) {
    const create = [];
    for (const [dir] of LAYOUT) {
      if (exists(dir)) continue;
      create.push(dir === 'pages' ? { path: 'pages/README.txt', text: PAGES_README } : { path: `${dir}/.gitkeep`, text: '' });
    }
    const lines = String(gitignore || '').split(/\r?\n/).map(l => l.trim());
    const ignored = lines.some(l => /^\/?pages\/?(\*\*)?$/.test(l));
    const next = ignored ? null : `${gitignore && !/\n$/.test(gitignore) ? `${gitignore}\n` : gitignore || ''}# requirement pages: may be confidential (designc Set up)\n/pages/\n`;
    return { create, gitignore: next };
  }
  const m = { DATA_ADAPTERS, REF_KINDS, REF_READERS, dataRoots, uiPackKeys, uiPackRows, LAYOUT, layoutPlan, ENV_NAME, DEFAULTS, STARTER_MODEL, KINDS, NO_MODEL, kind, envNames, envStatus, envSources, validate, envNameProblem, summary, merge, probe, verdict, hostOf, llmReady, exportLine };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
