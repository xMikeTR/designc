// Find screens: a deterministic proposal of designc.json `ui.screens` for each repo, and an honest note when a repo's front
// end is a framework designc has no reader for. Read-only. Nothing is written here: the renderer shows the proposal as a
// diff card and writes designc.json only when a person approves it. v1 reads React (.tsx/.jsx); the rest is named, not guessed.
const fsp = require('fs').promises;
const path = require('path');

const SKIP = new Set(['node_modules', 'bin', 'obj', 'dist', 'build', 'coverage', 'out', 'packages', 'artifacts', 'playwright-report', 'test-results']);
const MAX_FILES = 20000, MAX_SCREENS = 60;
// Folders that hold one screen per child: pages/, views/, screens/, routes/ (and the singular spellings).
const CONTAINER = /^(pages?|views?|screens?|routes?)$/i;
const REACT = /\.(tsx|jsx)$/i;
const NOT_A_SCREEN = /(\.(test|spec|stories|story)\.|\.d\.ts$|^index\.|^_|\.module\.)/i;

const FRAMEWORKS = [
  { id: 'angular', name: 'Angular', pkg: /"@angular\/core"/, file: /(^|\/)angular\.json$/ },
  { id: 'vue', name: 'Vue', pkg: /"vue"\s*:/, file: /\.vue$/ },
  { id: 'svelte', name: 'Svelte', pkg: /"svelte"\s*:/, file: /\.svelte$/ },
  { id: 'blazor', name: 'Razor/Blazor', pkg: null, file: /\.(razor|cshtml)$/ },
];

// Every file of a repo as repo-relative paths (no dot folders, no build output), and its root package.json text.
async function list(root) {
  const files = [];
  const walk = async (dir, depth) => {
    if (depth > 12 || files.length > MAX_FILES) return;
    let entries = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p, depth + 1); else files.push(path.relative(root, p).split(path.sep).join('/'));
    }
  };
  await walk(root, 0);
  let pkg = '';
  try { pkg = await fsp.readFile(path.join(root, 'package.json'), 'utf8'); } catch { /* none */ }
  return { files, pkg };
}

const stem = f => path.posix.basename(f).replace(/\.[^.]+$/, '');
const title = s => s.replace(/(Page|View|Screen)$/, '').replace(/[-_]+/g, ' ').trim() || s;

// {Name: [globs]} from file paths: each child folder of a pages/views/screens/routes folder that holds React files is one
// screen (`<container>/<child>/**`); a React file directly in such a folder is one screen too (that file).
function propose(files) {
  const react = files.filter(f => REACT.test(f) && !NOT_A_SCREEN.test(path.posix.basename(f)));
  const out = {}, add = (name, glob) => { if (name && !(name in out) && Object.keys(out).length < MAX_SCREENS) out[name] = [glob]; };
  const dirs = new Set(react.map(f => path.posix.dirname(f)));
  const containers = new Set();
  for (const d of dirs) { const parts = d.split('/'); parts.forEach((seg, i) => { if (CONTAINER.test(seg)) containers.add(parts.slice(0, i + 1).join('/')); }); }
  for (const c of [...containers].sort()) {
    const kids = new Set();
    for (const f of react) {
      if (!f.startsWith(c + '/')) continue;
      const rest = f.slice(c.length + 1).split('/');
      if (rest.length === 1) add(title(stem(f)), f);
      else kids.add(rest[0]);
    }
    for (const k of [...kids].sort()) add(title(k), `${c}/${k}/**`);
  }
  return out;
}

// Which front-end framework with no reader this repo uses, or null. Only said when it is the repo's front end.
function framework(files, pkg) {
  for (const f of FRAMEWORKS) if ((f.pkg && f.pkg.test(pkg)) || files.some(x => f.file.test(x))) return { id: f.id, name: f.name };
  return null;
}

/* repos: {Key: absolute folder}. Per repo {screens, framework, files: n}; `note` says why nothing was proposed. */
async function find(repos) {
  const out = {};
  for (const [key, root] of Object.entries(repos)) {
    const { files, pkg } = await list(root);
    const screens = propose(files), fw = framework(files, pkg);
    const unsupported = fw && !Object.keys(screens).length ? fw : null;
    out[key] = { screens, ...(unsupported ? { unsupported: unsupported.name, note: `Screens in ${key} look like ${unsupported.name}; designc has no ${unsupported.name} reader yet.` } : {}) };
  }
  return out;
}

module.exports = { find, propose, framework, list };
