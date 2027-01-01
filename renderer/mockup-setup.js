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

  // Comments and string contents blanked (same length, so indexes still fit the real text): what the brace walker below reads.
  function mask(t) {
    const o = String(t == null ? '' : t).split(''); let i = 0;
    const blank = (a, b) => { for (let k = a; k < b && k < o.length; k++) if (o[k] !== '\n') o[k] = ' '; };
    while (i < o.length) {
      const c = o[i], n = o[i + 1];
      if (c === '/' && n === '/') { let e = i; while (e < o.length && o[e] !== '\n') e++; blank(i, e); i = e; }
      else if (c === '/' && n === '*') { let e = i + 2; while (e < o.length && !(o[e] === '*' && o[e + 1] === '/')) e++; blank(i, e + 2); i = e + 2; }
      else if (c === '"' || c === "'" || c === '`') { let e = i + 1; while (e < o.length && o[e] !== c) { if (o[e] === '\\') e++; e++; } blank(i + 1, e); i = e + 1; }
      else i++;
    }
    return o.join('');
  }
  // The direct properties of the object whose "{" is at `open` in masked text m: {close, props: [{key, at (index of the value), brace (index of its "{" or -1)}]}. null if unbalanced.
  function props(m, open) {
    let d = 0; const out = [];
    for (let i = open; i < m.length; i++) {
      const c = m[i];
      if ('{[('.includes(c)) d++;
      else if ('}])'.includes(c)) { d--; if (d === 0) return { close: i, props: out }; }
      if (d === 1 && (c === '{' && i === open || c === ',')) {
        const k = /^\s*(\w+)\s*:\s*/.exec(m.slice(i + 1));
        if (k) { const at = i + 1 + k[0].length; out.push({ key: k[1], at, brace: m[at] === '{' ? at : -1 }); }
      }
    }
    return null;
  }
  // The config object a vite config exports: defineConfig({...}) or export default {...}, exactly one. {m, open} or null when ambiguous or absent.
  function configObject(text) {
    const m = mask(text), hits = [];
    for (const re of [/\bdefineConfig\s*\(\s*\{/g, /\bexport\s+default\s*\{/g]) { let x; while ((x = re.exec(m))) hits.push(x.index + x[0].length - 1); }
    return hits.length === 1 ? { m, open: hits[0] } : null;
  }
  // The top-level server block of a vite config: {m, open, server: {close, props}} ; server null when there is none; null when ambiguous.
  function serverBlock(text) {
    const c = configObject(text); if (!c) return null;
    const top = props(c.m, c.open); if (!top) return null;
    const hits = top.props.filter(p => p.key === 'server');
    if (hits.length > 1 || (hits[0] && hits[0].brace < 0)) return null;
    return { m: c.m, open: c.open, server: hits[0] ? { open: hits[0].brace, ...props(c.m, hits[0].brace) } : null };
  }

  // The port a vite app serves on: the top-level server block's own port in its config, else a --port in a package.json dev script, else Vite's default.
  function portOf(viteText, pkg) {
    const b = viteText ? serverBlock(viteText) : null, p0 = b && b.server && b.server.props ? b.server.props.find(p => p.key === 'port') : null;
    const m = p0 && /^(\d{2,5})\b/.exec(String(viteText).slice(p0.at));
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
      corsOk: viteText ? !!viteCors(viteText).already : false,
      port: p.port, portFrom: p.from, url: previewUrl(p.port),
      dependencies: isMap(pkg.dependencies) ? Object.keys(pkg.dependencies).sort() : [],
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

  // One repo (or the codebase): its apps, workspace libraries and storybook flag. Apps are the folder itself and its folders one or two
  // levels down (apps/*, packages/*, or any direct subfolder) that have a package.json.
  function scan(fsx) {
    const found = [], seen = new Set();
    const add = d => { if (seen.has(d)) return; seen.add(d); const a = look(fsx, d); if (a) found.push(a); };
    add('');
    const skip = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);
    const top = fsx.dirs('').filter(n => !n.startsWith('.') && !skip.has(n));
    for (const n of top) { add(n); if (n === 'apps' || n === 'packages') for (const m of fsx.dirs(n).filter(x => !x.startsWith('.'))) add(`${n}/${m}`); }
    return { found, libs: libraries(fsx, parseJson(fsx.read('package.json'))) };
  }
  // detectAll([{alias, fsx}]) -> {apps: [look() + {repo, id, at}], libraries, storybook, nothing}. alias is the designc.json `repos` key, '' for the single
  // codebase. `at` is the path main resolves (alias/dir), `id` is unique across repos. The web ones (vite, or the preview folder) come first.
  function detectAll(entries) {
    const found = [], libs = [];
    for (const { alias, fsx } of entries) {
      const r = scan(fsx), repo = alias || '';
      for (const a of r.found) found.push({ ...a, repo, id: repo ? `${repo}::${a.dir}` : a.dir, at: [repo, a.dir].filter(Boolean).join('/') });
      for (const l of r.libs) libs.push({ ...l, repo });
    }
    const rank = a => (a.vite ? 0 : 2) + (a.present.length || a.kit ? 0 : 1);
    const apps = found.sort((x, y) => rank(x) - rank(y) || x.dir.length - y.dir.length);
    const storybook = apps.some(a => a.storybook);
    return { apps, libraries: libs.slice(0, 20), storybook, nothing: !apps.some(a => a.vite) && !storybook && !libs.length };
  }
  const detect = fsx => detectAll([{ alias: '', fsx }]);

  // The module scripts of an HTML page, in order (their src values).
  function moduleScripts(html) {
    const out = [], re = /<script\b([^>]*)>/gi; let m;
    while ((m = re.exec(String(html || '')))) {
      if (!/\btype\s*=\s*["']module["']/i.test(m[1])) continue;
      const s = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m[1]); if (s) out.push(s[1]);
    }
    return out;
  }
  // Which script "Check it" tests: skip Vite's own /@vite/ ones, prefer mockup-page.tsx, only on the page's own origin. href or null.
  function pickModule(srcs, pageUrl) {
    let base; try { base = new URL(pageUrl); } catch { return null; }
    const urls = [];
    for (const s of srcs) { let u; try { u = new URL(s, base); } catch { continue; } if (u.origin === base.origin && !u.pathname.startsWith('/@vite/')) urls.push(u); }
    const best = urls.find(u => /mockup-page\.tsx?$/.test(u.pathname)) || urls[0];
    return best ? best.href : null;
  }

  // The one Vite line, added to a vite config: {text} (the new file text), {already: true}, or {error} (the person adds it by hand).
  // Only a `server:` that is a direct property of the top-level config object counts; comments, strings and a `test: { server }` are ignored.
  const HAND = 'Could not tell where server belongs in this config. Add `server: { cors: { origin: true } }` to the object passed to defineConfig by hand.';
  function viteCors(text) {
    const t = String(text == null ? '' : text), b = serverBlock(t);
    if (!b) return { error: HAND };
    if (!b.server) return { text: `${t.slice(0, b.open + 1)}\n  server: { cors: { origin: true } },${t.slice(b.open + 1)}` };
    if (!b.server.props) return { error: HAND };
    const cors = b.server.props.filter(p => p.key === 'cors');
    if (cors.length > 1) return { error: HAND };
    if (cors.length) {
      const c = cors[0], inner = c.brace >= 0 ? props(b.m, c.brace) : null, o = inner && inner.props.find(p => p.key === 'origin');
      if (o && /^true\b/.test(t.slice(o.at))) return { already: true };
      return { error: 'The config already sets server.cors. Make it `cors: { origin: true }` by hand.' };
    }
    return { text: `${t.slice(0, b.server.open + 1)} cors: { origin: true },${t.slice(b.server.open + 1)}` };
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
  // `code` names the row that fixes it (see checkReport): unreachable and timeout -> address, not-found and no-script -> kit, cors -> cors.
  function verdict(seen) {
    if (seen.error) return { ok: false, code: /timed out/i.test(seen.error) ? 'timeout' : 'unreachable', reason: /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(seen.error) ? `Nothing answered at that address (${seen.error}). Start the dev server (usually npm run dev) and check the port.` : /timed out/i.test(seen.error) ? 'The dev server did not answer in time. Is it running, and is the port right?' : `Could not reach it: ${seen.error}` };
    if (seen.status === 404) return { ok: false, code: 'not-found', reason: 'The server answered 404: the preview page is not there. Add the preview page (step 1), and check the URL path.' };
    if (seen.status !== 200) return { ok: false, code: 'status', reason: `The server answered ${seen.status}, not the page.` };
    if (!/html/i.test(seen.type || '')) return { ok: false, code: 'not-html', reason: 'The address answered, but not with an HTML page. It should be the preview page, ending in mockup.html.' };
    if (seen.moduleStatus === 404) return { ok: false, code: 'no-script', reason: 'The page loads, but its script (mockup-page.tsx) is missing. Add the preview page (step 1).' };
    if (seen.cors === 'missing') return { ok: false, code: 'cors', reason: 'CORS: the dev server does not allow the sandbox origin, so the page would not load inside designc. Add `server: { cors: { origin: true } }` to the vite config (step 2) and restart the dev server.' };
    return { ok: true, reason: seen.cors === 'unknown' ? 'The page answered. (It has no script to test for CORS, so that part is not proved.)' : 'The page answered, and the dev server allows designc to frame it.' };
  }

  // ---- U6: the component map, drafted from the team's library (plans/real-components-ux.md). Pure; main reads the files.
  // Which package is the team's component library. Candidates come from the app's `dependencies` and the workspace packages. A package is
  // "strong" when a word of its name says so (ui, design, components, kit) or it is a workspace package the app depends on and says so.
  // Exactly one strong candidate is chosen for the person; otherwise they pick from `strong` then `others`. Nothing is installed.
  const UI_WORDS = new Set(['ui', 'design', 'designsystem', 'components', 'component', 'kit']);
  const NOT_LIBS = /^(?:@types\/|react$|react-dom$|typescript$|vite$|@vitejs\/|eslint|prettier|vitest|jest|tslib$|core-js$)/;
  const uiish = n => String(n).toLowerCase().split(/[^a-z0-9]+/).some(w => UI_WORDS.has(w));
  function libraryChoices(app, libs) {
    const deps = app && Array.isArray(app.dependencies) ? app.dependencies : [], mine = (libs || []).filter(l => (l.repo || '') === ((app && app.repo) || ''));
    const byName = new Map(mine.map(l => [l.name, l])), strong = [], others = [], seen = new Set();
    const add = (list, name, extra) => { if (seen.has(name)) return; seen.add(name); list.push({ name, source: byName.has(name) ? 'workspace' : 'dependency', ...(byName.has(name) ? { dir: byName.get(name).dir, repo: byName.get(name).repo || '' } : {}), ...extra }); };
    for (const n of deps) if (!NOT_LIBS.test(n) && uiish(n)) add(strong, n);
    for (const n of deps) if (!NOT_LIBS.test(n)) add(others, n);
    for (const l of mine) if (l.ui) add(others, l.name);
    return { strong, others, chosen: strong.length === 1 ? strong[0] : null };
  }

  // The capitalised names a source text exports (components are capitalised), and the relative modules it re-exports with `export *`.
  const uncomment = t => String(t == null ? '' : t).replace(/\/\*[^]*?\*\//g, ' ').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  function exportNames(text) {
    const t = uncomment(text), names = new Set(), stars = []; let m;
    const re1 = /\bexport\s+(?:declare\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|abstract\s+class|enum)\s+([A-Za-z_$][\w$]*)/g;
    while ((m = re1.exec(t))) names.add(m[1]);
    const re2 = /\bexport\s+(type\s+)?\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/g;
    while ((m = re2.exec(t))) {
      if (m[1]) continue;
      for (const item of m[2].split(',')) { const s = item.trim(); if (!s || /^type\s/.test(s)) continue; const as = /\bas\s+([A-Za-z_$][\w$]*)\s*$/.exec(s); names.add(as ? as[1] : s); }
    }
    const re3 = /\bexport\s+\*\s+from\s*['"]([^'"]+)['"]/g;
    while ((m = re3.exec(t))) if (m[1].startsWith('.')) stars.push(m[1]);
    return { names: [...names].filter(n => /^[A-Z]/.test(n)).sort(), stars };
  }

  // Pack component names -> library exports: exact first, then case-folded. A folded match with more than one export is ambiguous: it is
  // shown, never guessed. {matched: [{pack, lib, how}], unmatched: [{name, reason: 'none'|'ambiguous', options}]}.
  function matchNames(packNames, libNames) {
    const lib = [...new Set(libNames || [])], folded = new Map();
    for (const n of lib) { const k = n.toLowerCase(); folded.set(k, [...(folded.get(k) || []), n]); }
    const matched = [], unmatched = [];
    for (const name of [...new Set(packNames || [])]) {
      if (lib.includes(name)) { matched.push({ pack: name, lib: name, how: 'exact' }); continue; }
      const c = folded.get(String(name).toLowerCase()) || [];
      if (c.length === 1) matched.push({ pack: name, lib: c[0], how: 'case' });
      else unmatched.push({ name, reason: c.length ? 'ambiguous' : 'none', options: c });
    }
    return { matched, unmatched };
  }

  const IDENT = /^[A-Za-z_$][\w$]*$/;
  const entryLine = m => `  ${IDENT.test(m.pack) ? (m.pack === m.lib ? m.lib : `${m.pack}: ${m.lib}`) : `${JSON.stringify(m.pack)}: ${m.lib}`},`;
  const importLine = (pkg, matched) => `import { ${[...new Set(matched.map(m => m.lib))].sort().join(', ')} } from ${JSON.stringify(pkg)};`;
  // A whole registry.ts for an app that has none. layouts stays empty: the library does not say which of its components is a template's layout.
  function registryDraft({ pkg, matched, templates = [] }) {
    const lay = templates.length ? `// Not mapped yet (one layout per template): ${templates.join(', ')}.\n` : '';
    return `// Drafted by designc from the exports of ${pkg}: names the pack and the library share (same spelling, then ignoring case).\n// Check each line, then add what is missing. Components not listed draw as plain placeholders.\n${importLine(pkg, matched)}\n\nexport const components = {\n${matched.map(entryLine).join('\n')}\n};\n\n${lay}export const layouts = {};\n`;
  }
  // The keys of the `components` object in an existing registry.ts, or null when there is none to read.
  function registryKeys(text) {
    const t = String(text == null ? '' : text), m = mask(t), hit = /\bcomponents\b[^=\n;{]*=\s*\{/.exec(m);
    if (!hit) return null;
    const open = hit.index + hit[0].length - 1; let d = 0, start = open + 1; const keys = [];
    // Read in the masked text, so a comment before a property is skipped; a quoted key's letters come from the real text (its quotes survive the mask).
    const take = (a, b) => {
      const seg = m.slice(a, b), lead = /^\s*/.exec(seg)[0].length, rest = seg.slice(lead);
      if (rest.startsWith('...')) return;
      const q = /^(["'])( +)\1/.exec(rest);
      if (q) { keys.push(t.slice(a + lead + 1, a + lead + 1 + q[2].length)); return; }
      const id = /^[A-Za-z_$][\w$]*/.exec(rest); if (id) keys.push(id[0]);
    };
    for (let i = open; i < m.length; i++) {
      const c = m[i];
      if ('{[('.includes(c)) d++;
      else if ('}])'.includes(c)) { d--; if (d === 0) { take(start, i); return keys; } }
      else if (c === ',' && d === 1) { take(start, i); start = i + 1; }
    }
    return null;
  }
  // The new lines added to an existing registry.ts: the import after its last import, the entries at the top of `components`. {text} or {error}.
  function registryAdd(text, { pkg, matched }) {
    const t = String(text == null ? '' : text), m = mask(t), hits = [...m.matchAll(/\bcomponents\b[^=\n;{]*=\s*\{/g)];
    if (hits.length !== 1) return { error: 'Could not tell where `components` is in ui-contract/registry.ts. Add the lines by hand, or ask the agent.' };
    const used = matched.find(x => new RegExp(`\\b(?:import|const|let|var|function|class)\\b[^;\\n]*\\b${x.lib}\\b`).test(m));
    if (used) return { error: `${used.lib} is already used for something else in ui-contract/registry.ts. Add that line by hand, or ask the agent.` };
    const at = hits[0].index + hits[0][0].length, imp = importLine(pkg, matched);
    // The end of the last complete import declaration (it may span lines): up to its module string and a following semicolon. import(...) and import.meta are not declarations.
    const lastImport = [...m.matchAll(/^import\b(?!\s*[(.])[^'"]*?(['"])[ ]*\1[ \t]*;?/gm)].pop();
    const withEntries = `${t.slice(0, at)}\n${matched.map(entryLine).join('\n')}${t.slice(at)}`;
    if (!lastImport) return { text: `${imp}\n${withEntries}` };
    const end = lastImport.index + lastImport[0].length;
    return { text: `${withEntries.slice(0, end)}\n${imp}${withEntries.slice(end)}` };
  }
  // The agent's optional part: only the names the matcher could not place.
  const unmatchedPrompt = (app, names, pkg) => `${join(app, 'ui-contract/registry.ts')} maps most of the pack's components to ${pkg || 'the component library'} already. Only these pack components are still unmapped: ${names.join(', ')}. Find the real component for each with search_codebase and read_code (the library's exports, the Storybook stories, the app's own components). Map only the ones that really exist. Do not touch the rest of the file. Then call propose_preview_file with path ${join(app, 'ui-contract/registry.ts')} so I can review it.`;

  // ---- U5: the honest check. What went wrong, in plain words, and the checklist row whose button fixes each reason.
  const FIX_ROW = { start: 'Start a mockup', kit: 'Preview kit', address: 'Dev server address', cors: 'Cross-origin access', compmap: 'Component map' };
  const HTTP_FIX = { unreachable: 'address', timeout: 'address', status: 'address', 'not-html': 'address', 'not-found': 'kit', 'no-script': 'kit', cors: 'cors' };
  const some = (names, n = 8) => `${names.slice(0, n).join(', ')}${names.length > n ? `, and ${names.length - n} more` : ''}`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  // c: {http: verdict(), hasMap, mapKeys, packNames, screen (name of the mounted mockup or null), used (its component names or null),
  //     probeError (why the first mockup could not be drawn, or null), mounted: null | {state: 'ok'|'timeout', failed: [names], reported: the page listed failures}}. The map is checked against the screen's components when there is one, else the pack.
  // {ok, reasons: [{code, text, fix, fixLabel, names?}], notes, summary}. Every reason names the row to open.
  function checkReport(c) {
    const reasons = [], notes = [], why = (code, text, fix, names) => reasons.push({ code, text, fix, fixLabel: FIX_ROW[fix], ...(names ? { names } : {}) });
    if (c.http && !c.http.ok) why(`http-${c.http.code || 'failed'}`, c.http.reason, HTTP_FIX[c.http.code] || 'address');
    if (!c.hasMap) why('no-map', 'There is no component map (ui-contract/registry.ts), so the page has nothing to draw your components with.', 'compmap');
    else if (!Array.isArray(c.mapKeys)) why('map-unverified', 'The component map could not be read, so whether it covers the pack\'s components is not verified. Open the Component map row and check the file.', 'compmap');
    else {
      const keys = new Set(c.mapKeys), scope = c.used || c.packNames || [], missing = scope.filter(n => !keys.has(n));
      if (missing.length) why('unmapped', `${plural(missing.length, 'component')} ${c.used ? `on the screen "${c.screen}"` : 'of the pack'} ${missing.length === 1 ? 'is' : 'are'} not in the map: ${some(missing)}.`, 'compmap', missing);
    }
    if (c.probeError) why('screen-unreadable', c.probeError, 'start');
    if (c.mounted && c.mounted.state === 'timeout') why('no-render', `The page was asked to draw "${c.screen}" and did not confirm it. Open the dev server's page in a browser and read its console: an import in the map or a component that throws stops the draw.`, 'kit');
    if (c.mounted && c.mounted.failed && c.mounted.failed.length) why('render-failed', `${plural(c.mounted.failed.length, 'component')} failed to render: ${some(c.mounted.failed)}.`, 'compmap', c.mounted.failed);
    if (!c.mounted && !c.screen && !c.probeError && c.http && c.http.ok) notes.push('No mockup was drawn yet, so the map was checked against the pack and nothing was mounted. Make a screen, then check again to prove a draw.');
    const ok = !reasons.length;
    // Only a page that listed what it could not draw (mounted.reported) proves the components drew; an older kit just acknowledges the screen.
    const mounted = c.mounted && c.mounted.state === 'ok' ? (c.mounted.reported ? ` The screen "${c.screen}" drew with ${plural((c.used || []).length, 'real component')}.` : ` The page acknowledged the screen "${c.screen}". This kit does not say whether each component drew, so that part is not proved.`) : '';
    return { ok, reasons, notes, summary: ok ? `${c.http && c.http.reason ? c.http.reason : 'The page answered.'}${mounted}` : reasons.map(r => r.text).join(' ') };
  }
  // The seconds between two timestamps (ms), one decimal, never negative: what the ledger line `components_step` records.
  const seconds = (from, to) => Math.max(0, Math.round((to - from) / 100) / 10);

  const registryPrompt = app => `Draft ${join(app, 'ui-contract/registry.ts')} for the real-components Mockups view. It exports \`components\` (the component name from our UI pack, exactly as in its manifest, mapped to the real component) and \`layouts\` (one layout per template name). Read the component library's exports (and the Storybook stories if there are any) with search_codebase and read_code, and map only components that really exist. Do not invent any. Then call propose_preview_file with path ${join(app, 'ui-contract/registry.ts')} so I can review it.`;
  const tokensPrompt = app => `Draft ${join(app, 'design-tokens/tokens.json')} (W3C design tokens: groups space, color, density, tone) from the app's styles: read the CSS variables, the theme file or the Tailwind config with search_codebase and read_code. Only values that really exist. Then call propose_preview_file with path ${join(app, 'design-tokens/tokens.json')} so I can review it.`;

  // The one checklist of "Real components" (U2/U3 of plans/real-components-ux.md): every step in order, each with its state, the one button that
  // fixes it and, when it cannot be fixed yet, why. Pure: the view gathers the facts and draws the rows. Nothing here runs anything.
  // f: {error, hasApp, pack, registry, asbuilt, hasUi, kit (FactoryCheck.kitRow's answer, or null), pageComplete, url (saved), urlDraft, viteConfig (path or ''),
  //     corsOk, manual (Set up anyway with no detected app), compMap, tokens, check ({ok, reason} or null), checking}.
  // Row {key, label, state: done | todo | blocked | error | checking, optional, text, why, button, button2}. A button is {act, label, update?} with act
  // 'mg:<name>' (existing app actions), 'ms:<name>' (this page's own) or 'kit:<action>' (the preview kit row). Only a todo or error row has one,
  // a done row keeps one only for an optional update (the kit) or a changed address (Save). A blocked row names the row it waits on in `why`. Returns {rows, next}: next is the
  // key of the first required row still to do (the order of the rows is the order to work in).
  function checklist(f) {
    const flow = typeof Flow !== 'undefined' ? Flow : require('./flow.js');
    const pk = f.pack ? null : flow.packStep(f), kit = f.kit || null;
    const row = (key, label, state, text, o = {}) => ({ key, label, state, optional: !!o.optional, text, why: state === 'blocked' ? (o.why || '') : '', button: state === 'checking' || (state === 'blocked' && !o.force) ? null : (o.button || null), button2: state === 'blocked' ? null : (o.button2 || null) });
    const rows = [];
    rows.push(row('pack', 'UI pack', f.pack ? 'done' : 'todo', f.pack ? 'Pinned: mockups use its components.' : 'Not pinned: mockups are plain HTML boxes. You can still make them.', { optional: true, button: pk ? { act: `mg:${pk.action}`, label: pk.label } : null }));
    // The preview kit: done when Factory says current, or the three page files are in the app (a kit without a Factory command still works).
    const kitDone = !!(f.pageComplete || (kit && kit.state === 'current'));
    const kb = kit && kit.button ? { act: `kit:${kit.button.action}`, label: kit.button.label, update: !!kit.button.update } : null;
    let kitRow;
    if (f.error) kitRow = row('kit', 'Preview kit', 'blocked', '', { why: f.error });
    else if (!f.hasApp) kitRow = row('kit', 'Preview kit', 'blocked', '', { why: 'No web app was found in the codebase. Set codebase in Set up, or press Set up anyway.', force: true, button: { act: 'ms:force', label: 'Set up anyway' } });
    else if (f.manual) kitRow = row('kit', 'Preview kit', 'done', 'No web app was found, so there is no kit to check. You set the dev server address by hand.');
    // current, behind and edited carry Factory's own sentence (an edited kit says local edits are lost on replace); idle has none yet.
    else if (kitDone) kitRow = row('kit', 'Preview kit', 'done', kit && ['current', 'behind', 'edited'].includes(kit.state) ? kit.text : 'The app has the preview page.', { button: kb });
    else if (kit && kit.state === 'loading') kitRow = row('kit', 'Preview kit', 'checking', kit.text);
    else kitRow = row('kit', 'Preview kit', kit && kit.state === 'unavailable' ? 'error' : 'todo', kit ? (kit.state === 'missing' ? 'The app has no preview kit. Factory has one: adding it copies the preview page into the app.' : kit.text) : 'The app has no preview page.', { button: kb });
    rows.push(kitRow);
    const kitWhy = kitDone || f.manual ? null : 'Needs the preview kit first.';
    const url = String(f.url || '').trim();
    // A saved address keeps its input: Save is offered whenever the draft differs from the saved one (Check it always uses the saved one).
    const draft = String(f.urlDraft || '').trim();
    rows.push(url ? row('address', 'Dev server address', 'done', `Saved: ${url}`, { button: draft && draft !== url ? { act: 'ms:url', label: 'Save address' } : null })
      : kitWhy ? row('address', 'Dev server address', 'blocked', '', { why: kitWhy })
      : row('address', 'Dev server address', 'todo', 'Not saved yet. Start the dev server (usually npm run dev), then save the address it serves the page at.', { button: draft ? { act: 'ms:url', label: 'Save address' } : null }));
    rows.push(f.corsOk ? row('cors', 'Cross-origin access', 'done', 'The vite config lets designc frame the page.')
      : !url ? row('cors', 'Cross-origin access', 'blocked', '', { why: 'Needs the dev server address first.' })
      : row('cors', 'Cross-origin access', 'todo', f.viteConfig ? 'designc draws the page from a sandbox, which Vite refuses by default. One line in the vite config allows it; restart the dev server after.' : 'No vite config was found. Add `server: { cors: { origin: true } }` to the dev server config by hand.', { button: f.viteConfig ? { act: 'ms:cors', label: `Add it to ${f.viteConfig}` } : null }));
    // The component map (U6): drafted from the library's exports, never by the agent first. mapInfo {mapped, total, missing: [names]} says how much of
    // the pack the existing map covers; lib {name} is the chosen library; unmatched [names] is what the last draft could not place.
    const mi = f.mapInfo || null, gap = mi && mi.missing && mi.missing.length ? mi : null, lib = f.lib || null, un = f.unmatched || [];
    const draftBtn = lib ? { act: 'ms:map', label: f.compMap ? `Draft the rest from ${lib.name}` : `Draft the map from ${lib.name}` } : null;
    const agentBtn = un.length ? { act: 'ms:ask-unmatched', label: `Ask the agent about the ${un.length} left` } : (!lib && !f.libChoices ? { act: 'ms:ask-registry', label: 'Ask the agent to draft the registry' } : null);
    rows.push(f.compMap && !gap ? row('compmap', 'Component map', 'done', mi ? `ui-contract/registry.ts maps all ${mi.total} of the pack's components.` : 'ui-contract/registry.ts maps the pack\'s components to your real ones.', { button: un.length ? agentBtn : null })
      : kitWhy ? row('compmap', 'Component map', 'blocked', '', { why: kitWhy })
      : f.compMap ? row('compmap', 'Component map', 'todo', `${mi.mapped} of ${mi.total} pack components are mapped. Not yet: ${mi.missing.slice(0, 6).join(', ')}${mi.missing.length > 6 ? `, and ${mi.missing.length - 6} more` : ''}.`, { button: draftBtn || (agentBtn && !un.length ? null : agentBtn), button2: draftBtn ? agentBtn : null })
      : row('compmap', 'Component map', 'todo', `${mi ? `0 of ${mi.total}` : 'No'} pack components are mapped. ${lib ? `designc matches their names to what ${lib.name} exports and shows you the file as a card.` : f.libChoices ? 'Pick your component library below: designc matches names to its exports and shows you the file as a card.' : 'No component library was found in package.json. You can ask the agent for a draft.'}`, { button: draftBtn || agentBtn, button2: draftBtn ? agentBtn : null }));
    rows.push(f.tokens ? row('tokens', 'Theme tokens (optional)', 'done', 'design-tokens/tokens.json gives the page your colours and spacing.', { optional: true })
      : row('tokens', 'Theme tokens (optional)', 'todo', 'Colours and spacing for the page. Without them it uses plain defaults.', { optional: true, button: f.hasApp ? { act: 'ms:ask-tokens', label: 'Ask the agent to draft the tokens' } : null }));
    const ck = f.check || null;
    rows.push(f.checking ? row('check', 'Check it', 'checking', 'Checking…')
      : !url ? row('check', 'Check it', 'blocked', '', { why: 'Needs the dev server address first.' })
      : ck && ck.ok ? row('check', 'Check it', 'done', ck.reason || 'The page answered.', { button: { act: 'ms:check', label: 'Check it again' } })
      : ck ? row('check', 'Check it', 'error', ck.reason || 'The check failed.', { button: { act: 'ms:check', label: 'Check it' } })
      : row('check', 'Check it', 'todo', 'Loads the saved address the way the sandbox will. Run it after the dev server is up.', { button: { act: 'ms:check', label: 'Check it' } }));
    rows.push(row('codemap', 'Code map screens (optional)', f.hasUi ? 'done' : 'todo', f.hasUi ? 'The code map has screens: "Mock up" can start from one.' : f.asbuilt ? 'The code map has no UI screens. Only needed to start a mockup from an existing screen.' : 'No code map yet. Only needed to start a mockup from an existing screen.', { optional: true, button: !f.hasUi && !f.asbuilt ? { act: 'mg:extract', label: 'Extract the as-built map' } : null }));
    rows.push(row('start', 'Start a mockup', 'todo', 'Draw a draft screen.', { button: { act: 'mg:new', label: 'New screen' }, button2: f.hasUi ? { act: 'mg:screen', label: 'Pick a screen on the code map' } : null }));
    const next = (rows.find(r => !r.optional && (r.state === 'todo' || r.state === 'error')) || {}).key || null;
    return { rows, next };
  }

  return { checklist, KIT_FILES, PREVIEW_DIR, VITE_CONFIGS, DEFAULT_PORT, kitSource, portOf, previewUrl, detect, detectAll, moduleScripts, pickModule, mask, look, viteCors, withPreviewUrl, writable, agentWritable, agentFile, verdict, registryPrompt, tokensPrompt, libraryChoices, exportNames, matchNames, registryDraft, registryKeys, registryAdd, unmatchedPrompt, checkReport, seconds, FIX_ROW };
})();
if (typeof module !== 'undefined') module.exports = MockupSetup;
