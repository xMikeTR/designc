/* designc desktop: "Set up real components", the pure half. No I/O of its own, no dependencies, dual-loaded like mockup.js:
   <script src="mockup-setup.js"> in the renderer (global MockupSetup), require('./renderer/mockup-setup.js') from main.js and tests.
   detect() reads a codebase only through the small `fsx` it is given ({dirs(rel), read(rel), exists(rel)}, paths relative to the
   codebase, always with "/"), so tests use a temp folder and main.js uses node fs. It names no UI library: it looks for the files a
   web app has (package.json, a vite config, .storybook/, ui-contract/) and says what it found. docs/mockups.md "Setting up real components". */
const MockupSetup = (() => {
  // The kit's preview page: what the wizard copies into <app>/ui-contract/preview/. SpecPreview.tsx comes with the kit itself.
  const KIT_FILES = ['mockup.html', 'mockup-page.tsx', 'mockup-logic.ts'];
  const PREVIEW_DIR = 'ui-contract/preview';
  const VITE_CONFIGS = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'];
  const DEFAULT_PORT = 5173;
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const parseJson = t => { try { const o = JSON.parse(t); return isMap(o) ? o : null; } catch { return null; } };
  const join = (a, b) => (a ? `${a}/${b}` : b);

  // The folders of the kit that hold the three preview files: the folder itself, or one of the usual places under it. null when none.
  function kitSource(fsx) {
    for (const d of ['', 'preview', PREVIEW_DIR, `app/${PREVIEW_DIR}`, `tests/Factory.Integration.Tests/Fixtures/ui-preview-app/app/${PREVIEW_DIR}`]) {
      if (KIT_FILES.every(f => fsx.exists(join(d, f)))) return d;
    }
    return null;
  }

  // The port a vite app serves on: server.port in its config, else a --port in a package.json dev script, else Vite's default.
  function portOf(viteText, pkg) {
    const m = viteText && /\bport\s*:\s*(\d{2,5})\b/.exec(viteText);
    if (m) return { port: +m[1], from: 'the vite config' };
    const scripts = pkg && isMap(pkg.scripts) ? Object.values(pkg.scripts).map(String) : [];
    for (const s of scripts) { const p = /(?:--port|-p)[ =](\d{2,5})\b/.exec(s); if (p && /vite/.test(s)) return { port: +p[1], from: 'a package.json script' }; }
    return { port: DEFAULT_PORT, from: 'the Vite default' };
  }
  const previewUrl = port => `http://localhost:${port}/${PREVIEW_DIR}/mockup.html`;

  function depsOf(pkg) { return isMap(pkg) ? { ...(isMap(pkg.devDependencies) ? pkg.devDependencies : {}), ...(isMap(pkg.dependencies) ? pkg.dependencies : {}) } : {}; }

  // One folder that may be a web app: has a package.json. null otherwise.
  function look(fsx, dir) {
    const pkgText = fsx.read(join(dir, 'package.json'));
    if (pkgText == null) return null;
    const pkg = parseJson(pkgText) || {}, deps = depsOf(pkg);
    const viteFile = VITE_CONFIGS.find(f => fsx.exists(join(dir, f))) || null;
    const viteText = viteFile ? fsx.read(join(dir, viteFile)) : null;
    const preview = join(dir, PREVIEW_DIR);
    const present = KIT_FILES.filter(f => fsx.exists(join(preview, f)));
    const p = portOf(viteText, pkg);
    return {
      dir, name: typeof pkg.name === 'string' ? pkg.name : (dir || '.'),
      vite: !!viteFile || 'vite' in deps, viteConfig: viteFile ? join(dir, viteFile) : null,
      corsOk: viteText ? /\bcors\s*:\s*\{[^}]*origin\s*:\s*true/.test(viteText) : false,
      port: p.port, portFrom: p.from, url: previewUrl(p.port),
      storybook: fsx.exists(join(dir, '.storybook')) || Object.keys(deps).some(k => k === 'storybook' || k.startsWith('@storybook/')),
      kit: fsx.exists(join(preview, 'SpecPreview.tsx')), registry: ['registry.ts', 'registry.tsx'].some(f => fsx.exists(join(dir, `ui-contract/${f}`))),
      tokens: fsx.exists(join(dir, 'design-tokens/tokens.json')),
      previewDir: preview, present, missing: KIT_FILES.filter(f => !present.includes(f)),
    };
  }

  // Workspace packages that look like a component library (the folder names under packages/ or libs/ with a package.json).
  function libraries(fsx, pkg) {
    const out = [];
    const globs = pkg && Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg && isMap(pkg.workspaces) && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : [];
    const roots = new Set(['packages', 'libs']);
    for (const g of globs) { const m = /^([^*]+)\/\*$/.exec(String(g)); if (m) roots.add(m[1].replace(/^\.\//, '')); }
    for (const r of roots) for (const n of fsx.dirs(r)) {
      const t = fsx.read(`${r}/${n}/package.json`); if (t == null) continue;
      const p = parseJson(t) || {};
      out.push({ dir: `${r}/${n}`, name: typeof p.name === 'string' ? p.name : n, ui: /ui|design|component|kit|lib/i.test(`${n} ${p.name || ''}`) });
    }
    return out.slice(0, 20);
  }

  // detect(fsx) -> {apps: [look()...], libraries, storybook, nothing}. The apps are the codebase root and its folders one or two levels down
  // (apps/*, packages/*, or any direct subfolder) that have a package.json; the web ones (vite, or the preview folder) come first.
  function detect(fsx) {
    const found = [], seen = new Set();
    const add = d => { if (seen.has(d)) return; seen.add(d); const a = look(fsx, d); if (a) found.push(a); };
    add('');
    const skip = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);
    const top = fsx.dirs('').filter(n => !n.startsWith('.') && !skip.has(n));
    for (const n of top) { add(n); if (n === 'apps' || n === 'packages') for (const m of fsx.dirs(n).filter(x => !x.startsWith('.'))) add(`${n}/${m}`); }
    const rank = a => (a.vite ? 0 : 2) + (a.present.length || a.kit ? 0 : 1);
    const apps = found.sort((x, y) => rank(x) - rank(y) || x.dir.length - y.dir.length);
    const root = parseJson(fsx.read('package.json'));
    const libs = libraries(fsx, root);
    const storybook = apps.some(a => a.storybook);
    return { apps, libraries: libs, storybook, nothing: !apps.some(a => a.vite) && !storybook && !libs.length };
  }

  // The one Vite line, added to a vite config: {text} (the new file text), {already: true}, or {error} (the person adds it by hand).
  function viteCors(text) {
    const t = String(text == null ? '' : text);
    if (/\bcors\s*:\s*\{[^}]*origin\s*:\s*true/.test(t)) return { already: true };
    if (/\bcors\s*:/.test(t)) return { error: 'The config already sets server.cors. Make it `cors: { origin: true }` by hand.' };
    const server = /\bserver\s*:\s*\{/.exec(t);
    if (server) { const at = server.index + server[0].length; return { text: `${t.slice(0, at)} cors: { origin: true },${t.slice(at)}` }; }
    const def = /\bdefineConfig\s*\(\s*\{/.exec(t) || /\bexport\s+default\s*\{/.exec(t);
    if (def) { const at = def.index + def[0].length; return { text: `${t.slice(0, at)}\n  server: { cors: { origin: true } },${t.slice(at)}` }; }
    return { error: 'Could not find where to add it in this config. Add `server: { cors: { origin: true } }` by hand.' };
  }

  // designc.json with ui.preview.url set; everything else kept. {cfg} or {error}.
  function withPreviewUrl(cfg, url) {
    const u = String(url == null ? '' : url).trim();
    let p; try { p = new URL(u); } catch { return { error: 'That is not a URL. Write it as http://localhost:5173/ui-contract/preview/mockup.html' }; }
    if (!/^https?:$/.test(p.protocol)) return { error: 'The URL must start with http:// or https://.' };
    if (!/\.html?$/.test(p.pathname)) return { error: 'The URL should end in the preview page, for example /ui-contract/preview/mockup.html.' };
    const c = isMap(cfg) ? cfg : {};
    if (c.ui !== undefined && !isMap(c.ui)) return { error: 'designc.json `ui` is not an object. Fix it in the file first.' };
    const ui = c.ui || {};
    if (ui.preview !== undefined && !isMap(ui.preview)) return { error: 'designc.json `ui.preview` is not an object. Fix it in the file first.' };
    return { cfg: { ...c, ui: { ...ui, preview: { ...(ui.preview || {}), url: u } } } };
  }

  // The paths the wizard may write in the codebase, relative to it: the kit's three files, a vite config, the registry and the tokens.
  const SEG = '(?:[A-Za-z0-9_@.-]+/){0,3}';
  const ALLOWED = [new RegExp(`^${SEG}ui-contract/preview/(?:${KIT_FILES.map(f => f.replace(/\./g, '\\.')).join('|')})$`), new RegExp(`^${SEG}vite\\.config\\.(?:ts|mts|js|mjs)$`),
    new RegExp(`^${SEG}ui-contract/registry\\.tsx?$`), new RegExp(`^${SEG}design-tokens/tokens\\.json$`)];
  const writable = rel => typeof rel === 'string' && !rel.includes('..') && !rel.startsWith('/') && !/^[A-Za-z]:/.test(rel) && !rel.includes('\\') && ALLOWED.some(r => r.test(rel));

  // What the agent may propose (never the kit's own files, never the vite config): the registry and the tokens. {text} or {error}.
  const agentWritable = rel => writable(rel) && /(?:ui-contract\/registry\.tsx?|design-tokens\/tokens\.json)$/.test(rel);
  function agentFile(rel, text) {
    if (!agentWritable(rel)) return { error: `${rel} is not a file you may propose here. Only <app>/ui-contract/registry.ts (or .tsx) and <app>/design-tokens/tokens.json.` };
    const t = String(text == null ? '' : text);
    if (!t.trim()) return { error: 'The file text is empty.' };
    if (t.length > 200000) return { error: 'The file is over 200 KB. Propose a smaller one.' };
    if (/tokens\.json$/.test(rel)) { try { if (!isMap(JSON.parse(t))) return { error: 'tokens.json must be a JSON object.' }; } catch (e) { return { error: `tokens.json is not valid JSON: ${e.message}` }; } }
    else if (!/export\s+(?:const|\{)[^]*\bcomponents\b/.test(t) || !/\blayouts\b/.test(t)) return { error: 'registry.ts must export `components` and `layouts`.' };
    return { text: t.endsWith('\n') ? t : `${t}\n` };
  }

  // Why the preview page did not answer, from what the check saw. seen: {error?, status?, type?, cors?: 'ok'|'missing', moduleStatus?}.
  function verdict(seen) {
    if (seen.error) return { ok: false, reason: /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(seen.error) ? `Nothing answered at that address (${seen.error}). Start the dev server (usually npm run dev) and check the port.` : /timed out/i.test(seen.error) ? 'The dev server did not answer in time. Is it running, and is the port right?' : `Could not reach it: ${seen.error}` };
    if (seen.status === 404) return { ok: false, reason: 'The server answered 404: the preview page is not there. Add the preview page (step 1), and check the URL path.' };
    if (seen.status !== 200) return { ok: false, reason: `The server answered ${seen.status}, not the page.` };
    if (!/html/i.test(seen.type || '')) return { ok: false, reason: 'The address answered, but not with an HTML page. It should be the preview page, ending in mockup.html.' };
    if (seen.moduleStatus === 404) return { ok: false, reason: 'The page loads, but its script (mockup-page.tsx) is missing. Add the preview page (step 1).' };
    if (seen.cors === 'missing') return { ok: false, reason: 'CORS: the dev server does not allow the sandbox origin, so the page would not load inside designc. Add `server: { cors: { origin: true } }` to the vite config (step 2) and restart the dev server.' };
    return { ok: true, reason: seen.cors === 'unknown' ? 'The page answered. (It has no script to test for CORS, so that part is not proved.)' : 'The page answered, and the dev server allows designc to frame it.' };
  }

  const registryPrompt = app => `Draft ${join(app, 'ui-contract/registry.ts')} for the real-components Mockups view. It exports \`components\` (the component name from our UI pack, exactly as in its manifest, mapped to the real component) and \`layouts\` (one layout per template name). Read the component library's exports (and the Storybook stories if there are any) with search_codebase and read_code, and map only components that really exist. Do not invent any. Then call propose_preview_file with path ${join(app, 'ui-contract/registry.ts')} so I can review it.`;
  const tokensPrompt = app => `Draft ${join(app, 'design-tokens/tokens.json')} (W3C design tokens: groups space, color, density, tone) from the app's styles: read the CSS variables, the theme file or the Tailwind config with search_codebase and read_code. Only values that really exist. Then call propose_preview_file with path ${join(app, 'design-tokens/tokens.json')} so I can review it.`;

  // The first-run checklist of the Mockups view: what is set up and the one button for each step that is not. f: {pack, registry, asbuilt,
  // hasUi, previewUrl} (uiPackFacts, the code map, designc.json). Each row {key, done, optional, text, button: {act, label}}; a done row has no button.
  function checklist(f) {
    const pack = f.pack ? null : (f.registry ? { act: 'pinui', label: 'Pin the UI pack' } : { act: 'uipack', label: 'Set up a UI pack' });
    return [
      { key: 'pack', done: !!f.pack, optional: true, text: f.pack ? 'A UI pack is pinned: mockups use its components.' : 'No UI pack pinned: mockups are plain HTML boxes. You can still make them.', button: pack },
      { key: 'map', done: !!f.hasUi, optional: true, text: f.hasUi ? 'The code map has screens: "Mock up" can start from one.' : f.asbuilt ? 'The code map has no UI screens. Only needed to start a mockup from an existing screen.' : 'No code map yet. Only needed to start a mockup from an existing screen.', button: f.asbuilt ? null : { act: 'extract', label: 'Extract the as-built map' } },
      { key: 'real', done: !!f.previewUrl, optional: true, text: f.previewUrl ? `Real components: the preview page is set (${f.previewUrl}).` : 'Real components are not set up: mockups draw with plain boxes. Optional.', button: f.previewUrl ? null : { act: 'setup', label: 'Set up real components' } },
      { key: 'start', done: false, optional: false, text: 'Start a mockup.', button: { act: 'new', label: 'New screen' }, button2: f.hasUi ? { act: 'screen', label: 'Pick a screen on the code map' } : null },
    ];
  }

  return { checklist, KIT_FILES, PREVIEW_DIR, VITE_CONFIGS, DEFAULT_PORT, kitSource, portOf, previewUrl, detect, look, viteCors, withPreviewUrl, writable, agentWritable, agentFile, verdict, registryPrompt, tokensPrompt };
})();
if (typeof module !== 'undefined') module.exports = MockupSetup;
