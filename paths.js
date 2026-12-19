// designc desktop: path confinement and child-process environment. Main process, no Electron, no dependencies.
const fs = require('fs');
const path = require('path');

// The real path of `abs`, resolving symlinks in the deepest part that exists and appending the rest.
function realish(abs) {
  const rest = [];
  let cur = abs;
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()); } catch { /* not there yet */ }
    const up = path.dirname(cur);
    if (up === cur) return abs;
    rest.push(path.basename(cur)); cur = up;
  }
}

// `rel` resolved against `root`, or a throw when it leaves the folder lexically or through a symlink.
function confine(root, rel) {
  const base = path.resolve(root), abs = path.resolve(base, rel || '.');
  const within = (r, a) => a === r || a.startsWith(r + path.sep);
  if (!within(base, abs) || !within(realish(base), realish(abs))) throw new Error('Path is outside the open folder');
  return abs;
}

// Secrets stay out of processes that run repository code or third-party agents. Names that look like
// credentials are dropped unless the settings list them to inherit.
const SECRETISH = /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH)/i;
function childEnv(env, inherit = []) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (inherit.includes(k) || !SECRETISH.test(k)) out[k] = v;
  return out;
}

// VS Code workspace trust: a folder is trusted if it, or any ancestor, was trusted.
// `all` is the user-level trust-everything switch (state.json `trustAllFolders`). It is never read from
// designc.json: a repository must not be able to switch off the question about itself.
function isTrusted(trusted, root, all = false) {
  if (all === true) return true;
  const base = path.resolve(root), real = realish(base);
  return trusted.some(t => { const a = path.resolve(t); return [base, real].some(p => p === a || p.startsWith(a + path.sep)); });
}

// What the trust dialog may offer: this folder, the repository holding it, and its parent. Never the
// filesystem root or the home folder, and no duplicates.
function trustChoices(root, repoRoot, home) {
  const out = [{ kind: 'folder', path: root }];
  const add = (kind, p) => {
    if (!p || out.some(o => o.path === p) || p === path.parse(p).root || p === home) return;
    out.push({ kind, path: p });
  };
  add('repo', repoRoot); add('parent', path.dirname(root));
  return out;
}

// Exported pages for requirement import: .html, .htm, .md and .markdown files directly in `dir` (no recursion).
// A symlink is skipped, as is a file over `maxBytes`; both are named in `skipped` so the review can say so.
// A page's images sit in `<stem>.assets/` beside it (the fetch scripts write them there; a person can too): each page carries
// `assets` [{name, sha256, bytes}] for the image files directly in that folder, never their data (importAsset reads one).
const PAGE_EXT = /\.(html?|md|markdown)$/i;
const ASSET_EXT = /\.(png|jpe?g|gif|webp)$/i;
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/;
const ASSET_MAX = 5 * 1024 * 1024, ASSETS_PER_PAGE = 20;
const assetDir = (dir, page) => path.join(dir, `${page.replace(PAGE_EXT, '')}.assets`);
function pageAssets(dir, page) {
  const d = assetDir(dir, page), out = [];
  let st; try { st = fs.lstatSync(d); } catch { return out; }
  if (!st.isDirectory()) return out;
  for (const name of fs.readdirSync(d).filter(n => ASSET_EXT.test(n) && ASSET_NAME.test(n)).sort((a, b) => a.localeCompare(b)).slice(0, ASSETS_PER_PAGE)) {
    const abs = path.join(d, name), s = fs.lstatSync(abs);
    if (s.isSymbolicLink() || !s.isFile() || s.size > ASSET_MAX) continue;
    out.push({ name, sha256: sha256(fs.readFileSync(abs)), bytes: s.size });
  }
  return out;
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
// One page image as {name, mime, data (base64), sha256}, or null: only an image file directly in `<stem>.assets/` of a page in
// `dir`, by plain name (no path), not a symlink, at most ASSET_MAX.
function importAsset(dir, page, name) {
  if (typeof page !== 'string' || !PAGE_EXT.test(page) || page.includes('/') || page.includes('\\') || page.startsWith('.')) return null;
  if (typeof name !== 'string' || !ASSET_EXT.test(name) || !ASSET_NAME.test(name) || name.includes('..')) return null;
  const d = assetDir(dir, page), abs = path.join(d, name);
  if (path.dirname(abs) !== d) return null;
  try {
    if (fs.lstatSync(d).isSymbolicLink()) return null;
    const s = fs.lstatSync(abs); if (s.isSymbolicLink() || !s.isFile() || s.size > ASSET_MAX) return null;
    const data = fs.readFileSync(abs);
    return { name, mime: MIME[name.split('.').pop().toLowerCase()], data: data.toString('base64'), sha256: sha256(data) };
  } catch { return null; }
}
// ---- Linking images the person already keeps (requirements/<Module>/*.png, or loose in the import folder) to a page ----
const CAND_MAX = 200, CAND_DEPTH = 6, CAND_DIRS = 400;
// Candidate image files, read-only: `requirements/` of the registry (src 'registry', rel relative to requirements/) and the import
// folder (src 'import', rel relative to it, `*.assets` folders and requirements/ skipped). Never follows a symlink, plain names only,
// at most ASSET_MAX bytes, at most CAND_MAX files. {candidates: [{src, rel, bytes}], capped} with / separators.
function imageCandidates(root, importDir) {
  const out = []; let dirs = 0, capped = false;
  const skipDir = new Set(['node_modules', '.git']);
  const reqRoot = root ? path.join(root, 'requirements') : null;
  const walk = (base, src, rel, depth) => {
    if (capped) return;
    if (depth > CAND_DEPTH) return;
    if (dirs++ >= CAND_DIRS) { capped = true; return; }
    const dir = path.join(base, ...rel);
    let names; try { names = fs.readdirSync(dir).sort((a, b) => a.localeCompare(b)); } catch { return; }
    for (const n of names) {
      if (capped) return;
      const abs = path.join(dir, n); let st; try { st = fs.lstatSync(abs); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (skipDir.has(n) || n.startsWith('.')) continue;
        if (src === 'import' && (/\.assets$/i.test(n) || (reqRoot && abs === reqRoot))) continue;
        walk(base, src, [...rel, n], depth + 1);
      } else if (st.isFile() && ASSET_EXT.test(n) && ASSET_NAME.test(n) && st.size <= ASSET_MAX) {
        if (out.length >= CAND_MAX) { capped = true; return; }
        out.push({ src, rel: [...rel, n].join('/'), bytes: st.size });
      }
    }
  };
  const isDir = d => { try { return fs.lstatSync(d).isDirectory(); } catch { return false; } };
  if (reqRoot && isDir(reqRoot)) walk(reqRoot, 'registry', [], 0);
  if (importDir && isDir(importDir)) walk(importDir, 'import', [], 0);
  return { candidates: out, capped };
}
// The absolute path of a candidate, or null: rel must be plain (no .., no absolute, no backslash), every component below `base` a
// real file or folder (no symlink), the file an image within the size limit.
function candidatePath(base, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || rel.includes('\0') || path.isAbsolute(rel)) return null;
  const parts = rel.split('/');
  if (parts.some(x => !x || x === '.' || x === '..')) return null;
  const name = parts[parts.length - 1];
  if (!ASSET_EXT.test(name) || !ASSET_NAME.test(name)) return null;
  let cur = base;
  try {
    for (const x of parts) { cur = path.join(cur, x); if (fs.lstatSync(cur).isSymbolicLink()) return null; }
    const s = fs.lstatSync(cur); if (!s.isFile() || s.size > ASSET_MAX) return null;
  } catch { return null; }
  return cur;
}
// Copies images into `<stem>.assets/` of a page in `dir` (the folder the person chose). items: [{src: 'registry'|'import', rel}] or
// [{abs}] for files the person picked in a native dialog. Never moves or deletes, never overwrites (a name clash is skipped), at most
// ASSETS_PER_PAGE images in the folder in all. {copied: [{name, from}], skipped: [{from, reason}]} or {error}.
function linkImages(root, dir, page, items) {
  if (typeof page !== 'string' || !PAGE_EXT.test(page) || page.includes('/') || page.includes('\\') || page.startsWith('.') || page.includes('..')) return { error: `${page} is not a page name.` };
  if (!Array.isArray(items)) return { error: 'No images given.' };
  try { const st = fs.lstatSync(path.join(dir, page)); if (st.isSymbolicLink() || !st.isFile()) return { error: `No imported page ${page}.` }; } catch { return { error: `No imported page ${page}.` }; }
  const d = assetDir(dir, page), copied = [], skipped = [];
  try {
    let st = null; try { st = fs.lstatSync(d); } catch { /* none yet */ }
    if (st && (st.isSymbolicLink() || !st.isDirectory())) return { error: `${path.basename(d)} is not a plain folder.` };
    let have = st ? fs.readdirSync(d).filter(n => ASSET_EXT.test(n)).length : 0;
    for (const it of items) {
      const from = it && typeof it.abs === 'string' ? it.abs : it && typeof it.rel === 'string' ? `${it.src === 'import' ? '' : 'requirements/'}${it.rel}` : String(it && it.rel);
      let abs = null;
      if (it && typeof it.abs === 'string') {
        const n = path.basename(it.abs);
        try { const s = fs.lstatSync(it.abs); if (path.isAbsolute(it.abs) && !s.isSymbolicLink() && s.isFile() && s.size <= ASSET_MAX && ASSET_EXT.test(n) && ASSET_NAME.test(n)) abs = it.abs; } catch { /* unreadable */ }
      } else if (it && (it.src === 'registry' || it.src === 'import')) {
        const base = it.src === 'registry' ? (root ? path.join(root, 'requirements') : null) : dir;
        abs = base ? candidatePath(base, it.rel) : null;
      }
      if (!abs) { skipped.push({ from, reason: 'not a plain image file (no symlinks, no .., png/jpg/gif/webp up to 5 MB)' }); continue; }
      const name = path.basename(abs);
      if (have >= ASSETS_PER_PAGE) { skipped.push({ from, reason: `a page takes at most ${ASSETS_PER_PAGE} images` }); continue; }
      const target = path.join(d, name);
      let exists = true; try { fs.lstatSync(target); } catch { exists = false; }
      if (exists) { skipped.push({ from, reason: `${name} is already there` }); continue; }
      fs.mkdirSync(d, { recursive: true });
      try { fs.copyFileSync(abs, target, fs.constants.COPYFILE_EXCL); } catch (e) { skipped.push({ from, reason: e.message }); continue; }
      have++; copied.push({ name, from });
    }
  } catch (e) { return { error: e.message }; }
  return { copied, skipped };
}
function readPages(dir, { maxBytes = 2 * 1024 * 1024, maxFiles = 500 } = {}) {
  const pages = [], skipped = [];
  const names = fs.readdirSync(dir).filter(n => PAGE_EXT.test(n)).sort((a, b) => a.localeCompare(b));
  for (const name of names.slice(0, maxFiles)) {
    const abs = path.join(dir, name);
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink() || !st.isFile()) { skipped.push({ name, reason: 'not a regular file' }); continue; }
    if (st.size > maxBytes) { skipped.push({ name, reason: `larger than ${Math.round(maxBytes / 1048576)} MB` }); continue; }
    const assets = pageAssets(dir, name);
    pages.push({ name, text: fs.readFileSync(abs, 'utf8'), ...(assets.length ? { assets } : {}) });
  }
  if (names.length > maxFiles) skipped.push({ name: `${names.length - maxFiles} more files`, reason: `only the first ${maxFiles} are read` });
  return { pages, skipped };
}

// A sibling registry listed in designc.json `registries` ({key: path relative to the open folder}), read-only except for registryCatalogueFile.
// Only an own string entry counts, so the renderer cannot name `__proto__` or `toString`; the folder must exist.
// Paths inside it then go through confine(dir, rel) like the open folder's.
function registryDir(root, registries, key) {
  const map = registries && typeof registries === 'object' ? registries : {};
  const v = Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Registry ${key} is not listed in designc.json registries`);
  const dir = path.resolve(root, v.trim());
  let st = null; try { st = fs.statSync(dir); } catch { /* missing */ }
  if (!st || !st.isDirectory()) throw new Error(`Registry ${key} (${v}) does not exist. Check the path in designc.json registries`);
  return dir;
}

// A folder as designc.json should write it: relative to the project with forward slashes (also on Windows), or the
// absolute path (forward slashes) when no relative one exists, such as another drive. flavor 'win32' or 'posix' lets a
// test judge the other platform's paths.
function relativeFolder(root, target, flavor) {
  const p = flavor === 'win32' ? path.win32 : flavor === 'posix' ? path.posix : path;
  const rel = p.relative(root, target);
  if (!rel) return '.';
  if (p.isAbsolute(rel)) return String(target).replace(/\\/g, '/');
  return rel.split(p.sep).join('/');
}
// Why a folder cannot be attached as a UI pack, or null when it can: it holds ui/components or ui/templates, or its
// designc.json says kind ui. The inner ui folder gets its own message. Reads only.
function uiPackProblem(dir, fsx = fs) {
  const isDir = p => { try { return fsx.statSync(p).isDirectory(); } catch { return false; } };
  if (!isDir(dir)) return 'That folder does not exist.';
  if (isDir(path.join(dir, 'ui', 'components')) || isDir(path.join(dir, 'ui', 'templates'))) return null;
  try { if (JSON.parse(fsx.readFileSync(path.join(dir, 'designc.json'), 'utf8')).kind === 'ui') return null; } catch { /* none */ }
  if (isDir(path.join(dir, 'components')) || isDir(path.join(dir, 'templates'))) return 'That is the ui folder inside a pack. Choose its parent folder, the one that holds ui/.';
  return 'That folder is not a UI pack: it has no ui/components or ui/templates, and no designc.json with kind ui. Choose the pack folder.';
}
// The one write into a listed registry (the "one flow" Approve and Bind): a component manifest or template of a registry whose own
// designc.json says kind ui. Only `ui/components/<Name>.json` or `ui/templates/<name>.json`, the file named after the `name` inside the
// JSON object `text`; the path is confined to the registry folder (symlinks included). Returns the absolute path; throws otherwise.
// It never writes: the caller does (writeAtomic).
const CATALOGUE_FILE = /^ui\/(components|templates)\/([A-Za-z0-9][A-Za-z0-9._-]*)\.json$/;
function registryCatalogueFile(root, registries, key, rel, text) {
  const dir = registryDir(root, registries, key);
  const m = typeof rel === 'string' ? CATALOGUE_FILE.exec(rel) : null;
  if (!m) throw new Error('Only ui/components/<Name>.json and ui/templates/<name>.json can be written in a registry');
  let kind = null; try { kind = JSON.parse(fs.readFileSync(confine(dir, 'designc.json'), 'utf8')).kind; } catch { /* not a registry */ }
  if (kind !== 'ui') throw new Error(`Registry ${key} is not a UI pack registry (kind: ui), so nothing is written there`);
  let doc = null; try { doc = JSON.parse(text); } catch { /* refused below */ }
  if (typeof text !== 'string' || text.length > 1e6 || !doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('The file must be a JSON object');
  if (doc.name !== m[2]) throw new Error(`The file ${rel} must hold a component or template named ${m[2]}`);
  return confine(dir, rel);
}

// What Set up's Check command can say about a dispatch command without running it: is its program on PATH (or at the
// path it names), and does the folder after `--project` exist. Read-only (stat only); placeholders are left as written.
function words(cmd) {
  const out = []; const re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m;
  while ((m = re.exec(cmd))) out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return out;
}
function commandCheck(cmd, { cwd, env = process.env, platform = process.platform, exists = f => fs.existsSync(f) } = {}) {
  const w = words(String(cmd || '').trim());
  if (!w.length) return { error: 'empty' };
  const prog = w[0], win = platform === 'win32', sep = win ? ';' : ':';
  const exts = win ? ['', ...String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
  const join = (d, f) => (win ? path.win32 : path.posix).join(d, f);
  const hasPath = /[\\/]/.test(prog);
  const dirs = hasPath ? [cwd || '.'] : String(env.PATH || env.Path || '').split(sep).filter(Boolean);
  const found = dirs.some(d => exts.some(x => exists(hasPath ? path.resolve(d, prog + x) : join(d, prog + x))));
  const out = { program: prog, programFound: found };
  const i = w.indexOf('--project');
  if (i >= 0 && w[i + 1] && !/[{}]/.test(w[i + 1])) { out.project = w[i + 1]; out.projectFound = exists(path.resolve(cwd || '.', w[i + 1])); }
  return out;
}

// UI previews (docs/ui-contract.md, check 4). Read-only, one screen at a time: the screen must be [a-z0-9-]+, and nothing is read
// outside ui/previews/<screen>/ (symlinks are skipped) and ui/specs/<screen>.json.
const SCREEN = /^[a-z0-9-]+$/;
const screenOk = screen => { if (typeof screen !== 'string' || !SCREEN.test(screen)) throw new Error('screen must be lowercase letters, digits and hyphens'); return screen; };
const sha256 = b => require('crypto').createHash('sha256').update(b).digest('hex');
// {relative path: sha256} of every file under ui/previews/<screen>/ (placements included), forward slashes; {} when the folder is not there.
function previewHashes(root, screen) {
  const base = confine(root, `ui/previews/${screenOk(screen)}`), out = {};
  const walk = (dir, prefix) => {
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}${e.name}/`);
      else if (e.isFile()) out[`${prefix}${e.name}`] = sha256(fs.readFileSync(path.join(dir, e.name)));
    }
  };
  walk(base, '');
  return out;
}
// sha256 of ui/specs/<screen>.json as it is on disk, or null.
function specHash(root, screen) {
  try { return sha256(fs.readFileSync(confine(root, `ui/specs/${screenOk(screen)}.json`))); } catch (e) { if (/^screen /.test(e.message)) throw e; return null; }
}
// A page picture as a data URL: a .png directly in the screen's folder. Placements (a subfolder) are never shown. null when absent.
function previewImage(root, screen, rel) {
  const base = confine(root, `ui/previews/${screenOk(screen)}`);
  if (typeof rel !== 'string' || !/^[A-Za-z0-9._-]+\.png$/.test(rel) || rel.includes('..')) return null;
  try { const f = path.join(base, rel); if (!fs.lstatSync(f).isFile()) return null; return `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`; } catch { return null; }
}

// Copy approved preview files into a handover folder. Every entry is checked before any is written: the source is under
// ui/previews/, the target under handovers/, and the source still hashes to what the handover recorded. A frozen file is never rewritten.
function copyPreviews(root, entries) {
  const plan = entries.map(e => {
    if (!e || typeof e.from !== 'string' || typeof e.to !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) throw new Error('copyPreviews: malformed entry');
    if (!/^ui\/previews\/[a-z0-9-]+\//.test(e.from) || e.from.split('/').includes('..')) throw new Error(`${e.from} is not under ui/previews/<screen>/`);
    if (!/^handovers\//.test(e.to) || e.to.split('/').includes('..')) throw new Error(`${e.to} is not under handovers/`);
    const from = confine(root, e.from), to = confine(root, e.to);
    let data; try { data = fs.readFileSync(from); } catch { throw new Error(`${e.from} cannot be read`); }
    if (sha256(data) !== e.sha256) throw new Error(`${e.from} changed since it was approved: render and approve again`);
    return { from, to, data };
  });
  for (const p of plan) if (fs.existsSync(p.to)) throw new Error(`${path.relative(root, p.to)} exists: part of a frozen handover, never rewritten`);
  for (const p of plan) { fs.mkdirSync(path.dirname(p.to), { recursive: true }); fs.writeFileSync(p.to, p.data, { flag: 'wx' }); }
  return plan.length;
}

// Writes a registry file so no reader ever sees it half written: the text goes to a temp file beside it, which is then renamed
// over the target (rename is atomic on one filesystem). A plain writeFile empties the file first, so a reader in that moment
// (the agent, the app's own watcher reload, a test polling the file) reads "" and a YAML parse returns undefined. The temp name
// is recognisable (isTempWrite) so the folder watcher never reports it. On Windows a rename can fail while another process holds
// the target open (EPERM, EACCES, EBUSY); it is retried briefly, then the file is written in place as before.
const TEMP_WRITE = /\.designc-[0-9a-f]{12}\.tmp$/;
const isTempWrite = rel => TEMP_WRITE.test(String(rel));
async function writeAtomic(abs, text, { encoding = 'utf8' } = {}) {
  const fsp = fs.promises;
  const tmp = `${abs}.designc-${require('crypto').randomBytes(6).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, text, { encoding, flag: 'wx' });
  for (let attempt = 0; ; attempt++) {
    try { await fsp.rename(tmp, abs); return; } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { await fsp.rm(tmp, { force: true }); throw e; }
      if (attempt >= 4) { await fsp.rm(tmp, { force: true }); await fsp.writeFile(abs, text, { encoding }); return; }
      await new Promise(r => setTimeout(r, 25 * (attempt + 1)));
    }
  }
}

// Folders a P project leaves around (build output, generated C#, the checker's runs) or that are not content: never read when behaviour/ is walked.
const TREE_SKIP = new Set(['PGenerated', 'PCheckerOutput', 'POutput', 'bin', 'obj', 'node_modules']);
// The files under base/relDir, recursively, as registry-relative paths with `/`: a folder's own files first (sorted), then each
// subfolder (sorted). Every folder and file is confined again (realpath), so a symlink cannot lead out of `base`; hidden folders and
// TREE_SKIP are not entered. exts: file name endings, or null for all. A folder that is not there gives [].
function treeFiles(base, relDir, exts) {
  const out = [], top = confine(base, relDir);
  const walk = abs => {
    let ents = []; try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const dirs = [];
    for (const e of ents) {
      const full = path.join(abs, e.name);
      let isDir = e.isDirectory(), isFile = e.isFile();
      if (e.isSymbolicLink()) { try { const st = fs.statSync(full); isDir = st.isDirectory(); isFile = st.isFile(); } catch { continue; } }
      if (isDir) { if (!e.name.startsWith('.') && !TREE_SKIP.has(e.name)) dirs.push(full); continue; }
      if (!isFile || (exts && !exts.some(x => e.name.endsWith(x)))) continue;
      try { const f = confine(base, path.relative(base, full)); out.push(path.relative(base, f).split(path.sep).join('/')); } catch { /* outside the folder: skipped */ }
    }
    for (const d of dirs) { try { confine(base, path.relative(base, d)); } catch { continue; } walk(d); }
  };
  walk(top);
  return out;
}

// treeFiles with each file's text: [{path, text}] (utf8, confined again at read). What the app's fs:listTree answers.
async function readTree(base, relDir, exts) {
  const out = [];
  for (const rel of treeFiles(base, relDir, exts)) { try { out.push({ path: rel, text: await fs.promises.readFile(confine(base, rel), 'utf8') }); } catch { /* skipped */ } }
  return out;
}

// The P files (.p, .pproj; under 500 kB each, at most 200) of a project folder that a PeasyAI run reports, paths relative to it. `dir` comes from
// the MCP server, so it is only read when its real path is the run's scratch folder or below it (symlinks resolved); anything else throws.
// PeasyAI's own output folders and symlinks are not followed.
function scratchFiles(dir, scratch) {
  const within = (r, a) => a === r || a.startsWith(r + path.sep);
  let rd, rs; try { rd = fs.realpathSync(String(dir)); rs = fs.realpathSync(String(scratch)); } catch { throw new Error('the project folder is not in the scratch folder'); }
  if (!within(rs, rd)) throw new Error('the project folder is outside the scratch folder');
  const out = [];
  (function walk(d, rel) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!/^(PGenerated|POutput|PCheckerOutput|\.git|node_modules)$/.test(e.name)) walk(path.join(d, e.name), rel + e.name + '/'); }
      else if (e.isFile() && /\.(p|pproj)$/i.test(e.name) && fs.statSync(path.join(d, e.name)).size < 500000) out.push({ path: rel + e.name, text: fs.readFileSync(path.join(d, e.name), 'utf8') });
    }
  })(rd, '');
  return out.slice(0, 200);
}

module.exports = { scratchFiles, readTree, treeFiles, TREE_SKIP, imageCandidates, linkImages, writeAtomic, isTempWrite, importAsset, copyPreviews, commandCheck, confine, childEnv, isTrusted, trustChoices, registryDir, registryCatalogueFile, relativeFolder, uiPackProblem, readPages, previewHashes, specHash, previewImage };
