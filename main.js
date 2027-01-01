// designc desktop: main process. Owns the file system, the ledger, check runs and model calls.
const IpcGuard = require('./ipc-guard');
const ToolRun = require('./tool-run.js');
const { app, BrowserWindow, ipcMain, dialog: nativeDialog, Menu, shell: nativeShell, nativeTheme, protocol, powerMonitor, safeStorage } = require('electron');

// e2e mode (DESIGNC_E2E=1, set by e2e/helpers.js): the window is never shown, no native dialog opens and
// nothing is handed to the system browser or file manager. A test that needs a dialog sets
// `global.designcE2eDialog = (kind, opts) => result` through app.evaluate.
const E2E = process.env.DESIGNC_E2E === '1';
const dialog = E2E ? {
  showOpenDialog: (...a) => e2eDialog('showOpenDialog', a),
  showMessageBox: (...a) => e2eDialog('showMessageBox', a),
} : nativeDialog;
const nativeOriginals = { showOpenDialog: nativeDialog.showOpenDialog, showMessageBox: nativeDialog.showMessageBox };
async function e2eDialog(kind, args) {
  if (typeof global.designcE2eDialog === 'function') return global.designcE2eDialog(kind, args[args.length - 1]);
  // A test may also replace the method on Electron's dialog itself: that is a stub, so call it.
  if (nativeDialog[kind] !== nativeOriginals[kind]) return nativeDialog[kind](...args);
  throw new Error(`native dialog in e2e: stub it with app.evaluate (${kind}: ${(args[args.length - 1] || {}).title || ''})`);
}
const shell = E2E ? {
  openExternal: async u => { console.log('[e2e] openExternal skipped:', u); },
  openPath: async p => { console.log('[e2e] openPath skipped:', p); return ''; },
} : nativeShell;
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const net = require('net');
const { spawn, fork, execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { extract, extractUi, extractData } = require('./extract');
const MockupServe = require('./mockup-serve');
const MockupSetupIo = require('./mockup-setup-io');
const UiFind = require('./extract/ui-find');
const Dispatch = require('./renderer/dispatch.js');
const FactoryCheck = require('./renderer/factorycheck.js');
const BugIngest = require('./renderer/bug-ingest.js');
const FactorySession = require('./factory-session');
const RefMap = require('./renderer/refmap.js');
const PRun = require('./renderer/prun.js');
const PeasyAI = require('./peasyai-client.js');
const PAiDraft = require('./renderer/peasyai.js');
const { fetchTelemetry, fetchTrace, traceSteps } = require('./telemetry');
const CalibrationIo = require('./calibration-io');
const { AcpHub } = require('./acp');
const http = require('http');
const crypto = require('crypto');
const ledgerStore = require('./ledger-store');
const git = require('./git');
const testdeps = require('./testdeps');
const Setup = require('./renderer/setup.js');
const Llm = require('./renderer/llm.js');
const Agents = require('./renderer/agents.js');
const Skills = require('./skills.js');
const LlmNet = require('./llm-net.js');
const { Terminals } = require('./terminal.js');

let terminals = null;
let win = null, root = null, watcher = null, watchTimer = null, changed = new Set();
let factorySession = null;
const running = new Map();
const STATE_FILE = () => path.join(app.getPath('userData'), 'state.json');
// designc's own keys in the OS keychain (secrets-store.js). Every place main reads a key goes through secretValue / withSecrets:
// process.env[name] if set (an override), else the keychain. Created on first use, after the app is ready.
const SecretsStore = require('./secrets-store');
let secretsStore = null;
const secrets = () => secretsStore || (secretsStore = SecretsStore.create({ safeStorage, file: path.join(app.getPath('userData'), 'secrets.json') }));
const keyring = () => SecretsStore.resolver(secrets(), process.env);
const secretValue = name => keyring().secretValue(name);
const withSecrets = (base, names) => keyring().withSecrets(base, names);
// The environment a child process starts from: the filtered one (paths.js), with keychain values for the names it may inherit.
const childEnvK = inherit => childEnv(withSecrets(process.env, inherit), inherit);
let state = { recent: [], trusted: [] };

function loadState() { try { state = { recent: [], trusted: [], ...JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')) }; } catch { /* first run */ } }
function saveState() { try { fs.mkdirSync(path.dirname(STATE_FILE()), { recursive: true }); fs.writeFileSync(STATE_FILE(), JSON.stringify(state, null, 2)); } catch { /* non-fatal */ } }

// Every renderer path is relative to the open folder and may not escape it.
function inside(rel) {
  if (!root) throw new Error('No folder is open');
  return confine(root, rel);
}
const toRel = abs => path.relative(root, abs).split(path.sep).join('/');
const TS = require('./trust-settings');
const TC = require('./trust-commands');
const Guard = require('./read-guard');
const { imageCandidates, linkImages, writeAtomic, isTempWrite, importAsset, commandCheck, confine, treeFiles, readTree, scratchFiles, childEnv, registryDir, registryCatalogueFile, relativeFolder, uiPackProblem, readPages, previewHashes, specHash, previewImage, copyPreviews } = require('./paths');
const SKIP = new Set(['.git', 'node_modules', '.venv', 'bin', 'obj', '.idea', '.vs']);

async function tree(abs, depth = 0) {
  if (depth > 8) return [];
  let entries;
  try { entries = await fsp.readdir(abs, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name === '.DS_Store') continue;
    const p = path.join(abs, e.name);
    if (e.isDirectory()) out.push({ name: e.name, path: toRel(p), dir: true, children: await tree(p, depth + 1) });
    else out.push({ name: e.name, path: toRel(p), dir: false });
  }
  return out.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
}

// ---------- language server host: forks lsp/server.js over Node IPC and relays JSON-RPC objects (no framing, no logic) ----------
let lsp = null;
function stopLsp() { const c = lsp; lsp = null; if (c) { c.removeAllListeners('message'); try { c.kill(); } catch { /* already gone */ } } }
function startLsp() {
  stopLsp();
  const child = fork(path.join(__dirname, 'lsp', 'server.js'), ['--node-ipc', '--registry', root], { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  lsp = child;
  child.on('message', m => { if (child === lsp && win) win.webContents.send('lsp:msg', m); });
  child.stderr.on('data', d => console.error('designc-lsp:', String(d).trimEnd()));
  child.on('exit', code => { if (child === lsp) { lsp = null; if (win) win.webContents.send('lsp:exit', code); } });
}
ipcMain.on('lsp:send', (e, m) => { if (!fromOwnPage(e)) return; if (lsp && lsp.connected) lsp.send(m); });

const INDEX_URL = IpcGuard.ownIndexUrl(path.join(__dirname, 'renderer', 'index.html'));
const fromOwnPage = e => IpcGuard.isOwnSender(e.senderFrame, INDEX_URL);

function setRoot(dir) {
  factorySession = null;
  stopLsp();
  peasyStop();
  if (typeof hub !== 'undefined') hub.disconnectAll();
  if (terminals) terminals.closeAll();
  root = path.resolve(dir);
  restoreImportDir();
  state.recent = [root, ...state.recent.filter(r => r !== root)].slice(0, 8);
  saveState(); buildMenu();
  if (watcher) { watcher.close(); watcher = null; }
  try {
    watcher = fs.watch(root, { recursive: true }, (_ev, file) => {
      if (!file) return;
      const rel = String(file).split(path.sep).join('/');
      if (rel.split('/').some(s => SKIP.has(s)) || isTempWrite(rel)) return;
      changed.add(rel);
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => { const list = [...changed]; changed.clear(); win && win.webContents.send('fs:changed', list); }, 200);
    });
  } catch { /* watching is best-effort */ }
  if (win) win.setTitle(`${path.basename(root)} - designc`);
  return { root, name: path.basename(root) };
}

// docs/guide.html is unpacked from the asar so the system browser can read it.
function openGuide() { return shell.openPath(path.join(__dirname, 'docs', 'guide.html').replace('app.asar', 'app.asar.unpacked')); }

async function openFolderDialog() {
  const r = await dialog.showOpenDialog(win, { title: 'Open the design folder', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const info = setRoot(r.filePaths[0]);
  win.webContents.send('folder:opened', info);
  return info;
}
async function openSample() {
  const docs = app.getPath('documents');
  const dest = path.join(docs, 'designc-sample-registry'), code = path.join(docs, 'designc-sample-codebase');
  if (!fs.existsSync(dest)) await fsp.cp(path.join(__dirname, 'sample-registry'), dest, { recursive: true });
  if (!fs.existsSync(code)) await fsp.cp(path.join(__dirname, 'sample-codebase'), code, { recursive: true });
  const info = setRoot(dest);
  win.webContents.send('folder:opened', info);
  return info;
}

const send = (cmd) => () => win && win.webContents.send('cmd', cmd);
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Open Design Folder…', accelerator: 'CmdOrCtrl+O', click: () => openFolderDialog() },
      { label: 'Open Recent', submenu: state.recent.length ? state.recent.map(r => ({ label: r, click: () => { const i = setRoot(r); win.webContents.send('folder:opened', i); } })) : [{ label: 'No recent folders', enabled: false }] },
      { label: 'Open Sample Project', click: () => openSample() },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
      { label: 'Close Editor', accelerator: 'CmdOrCtrl+W', click: send('close-tab') },
      { type: 'separator' },
      isMac ? { role: 'close' } : { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { label: 'Explorer', accelerator: 'CmdOrCtrl+Shift+E', click: send('view:explorer') },
      { label: 'Design', accelerator: 'CmdOrCtrl+Shift+D', click: send('view:design') },
      { label: 'Code Map (as built)', accelerator: 'CmdOrCtrl+Shift+K', click: send('view:codemap') },
      { label: 'Build', click: send('view:build') },
      { label: 'Improve', click: send('view:improve') },
      { type: 'separator' },
      { label: 'Toggle C4 Sheet', accelerator: 'CmdOrCtrl+Alt+V', click: send('toggle-sheet') },
      { label: 'Agent Panel', accelerator: 'CmdOrCtrl+Alt+I', click: send('toggle-agent') },
      { label: 'Problems', accelerator: 'CmdOrCtrl+Shift+M', click: send('panel:problems') },
      { label: 'Output', accelerator: 'CmdOrCtrl+Shift+U', click: send('panel:output') },
      { label: 'Terminal', accelerator: 'Ctrl+`', click: send('panel:terminal') },
      { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'toggleDevTools' }, { role: 'togglefullscreen' },
    ] },
    { label: 'Run', submenu: [
      { label: 'Run All Decision Checks', accelerator: 'CmdOrCtrl+Shift+B', click: send('run-checks') },
      { label: 'Ask the agent', accelerator: 'CmdOrCtrl+Shift+G', click: send('grill') },
      { label: 'Extract Code Map', accelerator: 'CmdOrCtrl+Shift+R', click: send('extract') },
      { label: 'Freeze Handover', click: send('freeze') },
    ] },
    { label: 'Help', submenu: [
      { label: 'Take the Tour', click: send('tour') },
      { label: 'Open the Guide', click: () => openGuide() },
      { type: 'separator' },
      { label: 'Design Properties Reference', click: send('help:props') },
      { label: 'Open Settings File (designc.json)', click: send('open-settings') },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 960, minHeight: 600, title: 'designc',
    ...(E2E ? { show: false, focusable: false, skipTaskbar: true } : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1f24' : '#f3f4f6',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, ...(E2E ? { backgroundThrottling: false } : {}) },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html')); quitGuard.attach(win);
  // Only the Play window (window.open('', 'designc-play') from renderer/playapp.js) may open: blank, sandboxed, no preload. The renderer drives it; it has no host API. Everything else stays denied.
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (frameName === 'designc-play' && (url === '' || url === 'about:blank')) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#ffffff', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } } };
    if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  // The Play window is as locked as this one: it cannot navigate or open windows of its own.
  win.webContents.on('did-create-window', child => { child.webContents.on('will-navigate', e => e.preventDefault()); child.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); });
  // Headless screenshots for CI/docs: DESIGNC_SNAPSHOT=prefix, DESIGNC_STEPS=JSON array of renderer scripts.
  if (process.env.DESIGNC_SNAPSHOT) {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) console.log('[renderer]', msg); });
    win.webContents.once('did-finish-load', async () => {
      const steps = JSON.parse(process.env.DESIGNC_STEPS || '[]'); await wait(4000);
      let i = 0;
      for (const s of [''].concat(steps)) {
        try { if (s) console.log('[step]', JSON.stringify(await win.webContents.executeJavaScript(s))); } catch (e) { console.log('[step error]', e.message); }
        await wait(1500);
        fs.writeFileSync(`${process.env.DESIGNC_SNAPSHOT}-${i++}.png`, (await win.webContents.capturePage()).toPNG());
      }
      app.quit();
    });
  }
}

// ---------- IPC ----------
const handle = (ch, fn) => ipcMain.handle(ch, async (e, ...a) => { if (!fromOwnPage(e)) throw new Error('refused: ' + ch + ' only answers designc\'s own page'); return fn(...a); });
handle('app:boot', async () => ({ recent: state.recent, root: root ? { root, name: path.basename(root) } : null, user: os.userInfo().username, platform: process.platform }));
handle('folder:open', () => openFolderDialog());
handle('folder:openPath', p => { const i = setRoot(p); return i; });
handle('folder:sample', () => openSample());
handle('app:guide', () => openGuide());
handle('fs:tree', async () => (root ? tree(root) : []));
// e2e only: a test sets global.designcE2eReadError = rel => message | null to stage a read failure on any platform (chmod does nothing on Windows or for root).
handle('fs:read', async rel => { const why = E2E && typeof global.designcE2eReadError === 'function' ? global.designcE2eReadError(rel) : null; if (why) throw new Error(why); return fsp.readFile(inside(rel), 'utf8'); });
handle('fs:exists', async rel => { try { await fsp.access(inside(rel)); return true; } catch { return false; } });
// Parity gallery: one screenshot by its sha256, read-only. Only a 64-hex name under parity/shots/ is accepted, so the
// renderer cannot name any other file; a missing shot (not recorded on this machine) is null.
handle('parity:shot', async sha => {
  if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha)) return null;
  try { return `data:image/png;base64,${(await fsp.readFile(inside(`parity/shots/${sha}.png`))).toString('base64')}`; } catch { return null; }
});
// UI previews, read-only (paths.js): the hash of every file under ui/previews/<screen>/ (so the renderer need not hash a PNG), the hash of
// the spec file on disk, and one page picture as a data URL (never a placement). The screen must be [a-z0-9-]+.
handle('ui:previewHashes', async screen => { if (!root) throw new Error('No folder is open'); return previewHashes(root, screen); });
handle('ui:specHash', async screen => { if (!root) throw new Error('No folder is open'); return specHash(root, screen); });
handle('ui:copyPreviews', async entries => { if (!root) throw new Error('No folder is open'); return copyPreviews(root, entries); });
handle('ui:previewImage', async (screen, rel) => { if (!root) throw new Error('No folder is open'); return previewImage(root, screen, rel); });
// What the Parity view's buttons need on this machine, read-only. The recorder and Playwright are not in an installer,
// so `record` is null there and the view says to run from source. Paths only; nothing is started.
handle('parity:tools', async () => {
  const script = name => { const f = path.join(__dirname, 'scripts', name); return !app.isPackaged && fs.existsSync(f) ? f : null; };
  const out = { record: script('parity-record.js'), import: script('parity-import.js'), playwright: false, chromium: false, install: null };
  try {
    const { chromium } = require('playwright-core');
    out.playwright = true;
    out.chromium = fs.existsSync(chromium.executablePath());
    out.install = path.join(path.dirname(require.resolve('playwright-core/package.json')), 'cli.js');
  } catch { /* not installed: the view says to run npm install */ }
  return out;
});
// Deleting is a person's action from the Explorer; no agent tool reaches it. The ledger is append-only and handovers are frozen.
handle('fs:remove', async rel => {
  const abs = inside(rel), r = toRel(abs);
  if (/^(ledger|handovers)(\/|$)/.test(r)) throw new Error(`${r} cannot be deleted: the ledger is append-only and handovers are frozen`);
  if (!(await fsp.stat(abs)).isFile()) throw new Error(`${r} is not a file`);
  await fsp.unlink(abs); return true;
});
// A file under handovers/ is written once (flag wx): a frozen handover is never rewritten, by a re-freeze or an editor save.
handle('fs:write', async (rel, text) => {
  const abs = inside(rel), frozen = /^handovers\//.test(toRel(abs));
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  // A frozen handover file is created once and exclusively; every other file is replaced atomically (writeAtomic).
  try { if (frozen) await fsp.writeFile(abs, text, { encoding: 'utf8', flag: 'wx' }); else await writeAtomic(abs, text); } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`${toRel(abs)} is part of a frozen handover and cannot be changed`);
    throw e;
  }
  return true;
});
// Files in one folder with their text, paths relative to `base`; each file is confined again, so a symlink inside
// the folder cannot lead out of `base`.
async function listDir(base, relDir, ext) {
  const abs = confine(base, relDir); let names = [];
  try { names = await fsp.readdir(abs); } catch { return []; }
  const out = [];
  for (const n of names.filter(n => !ext || ext.some(x => n.endsWith(x))).sort()) {
    try { const f = confine(base, path.relative(base, path.join(abs, n))); out.push({ path: path.relative(base, f).split(path.sep).join('/'), text: await fsp.readFile(f, 'utf8') }); } catch { /* skip */ }
  }
  return out;
}
handle('fs:list', async (relDir, ext) => { if (!root) throw new Error('No folder is open'); return listDir(root, relDir, ext); });
// Like fs:list but every file under the folder, nested ones too (behaviour/generated/<slug>/PSrc/X.p), paths registry-relative with `/`.
// Skips PGenerated, PCheckerOutput, POutput, bin, obj and hidden folders; each file is confined (treeFiles).
const listTree = readTree;
handle('fs:listTree', async (relDir, ext) => { if (!root) throw new Error('No folder is open'); return listTree(root, relDir, ext); });
// Sibling registries named in designc.json `registries`: read-only, each confined to its own folder, except the one narrow write
// below. No agent tool reaches these: the write is called only from a person's Approve or Bind in the renderer.
const regDir = key => { if (!root) throw new Error('No folder is open'); return registryDir(root, readSettings().registries, key); };
handle('registry:keys', async () => Object.entries(readSettings().registries || {}).filter(([, v]) => typeof v === 'string').map(([key, p]) => {
  let exists = true; try { regDir(key); } catch { exists = false; } return { key, path: p, exists };
}));
// Set up, UI pack: a folder dialog answered with a path for designc.json registries (relative, forward slashes), and
// whether a listed path is a UI pack. Read-only; the only write is Set up's own designc.json save.
handle('uipack:choose', async () => {
  if (!root) throw new Error('No folder is open');
  const r = await dialog.showOpenDialog(win, { title: 'Choose the UI pack folder', properties: ['openDirectory'], defaultPath: path.dirname(root) });
  if (r.canceled || !r.filePaths[0]) return null;
  return relativeFolder(root, r.filePaths[0]);
});
handle('uipack:check', async p => { if (!root) throw new Error('No folder is open'); return uiPackProblem(path.resolve(root, String(p || '').trim())); });
handle('registry:read', async (key, rel) => fsp.readFile(confine(regDir(key), rel), 'utf8'));
handle('registry:list', async (key, relDir, ext) => listDir(regDir(key), relDir, ext));
// The one write: a component or template file of a listed registry that is itself kind: ui (paths.js registryCatalogueFile checks all of it).
handle('registry:writeCatalogue', async (key, rel, text) => {
  if (!root) throw new Error('No folder is open');
  const abs = registryCatalogueFile(root, readSettings().registries, key, rel, text);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await writeAtomic(abs, text);
  return true;
});
// The single validated append path for both ledger envelopes (renderer/ledger.js). See
// R-5: every other write goes through here or is legacy above.
handle('ledger:event', async event => ledgerStore.appendEvent(root, event));

// Codebase (read-only): a separate folder, usually another repo, named in designc.json as "codebase".
function codebaseDir(p) { if (!root || !p) throw new Error('No codebase is configured'); return path.resolve(root, p); }
// Split repos: designc.json `repos` {Key: folder}. Absolute folders by key, or null when the design is one repo. Read-only like codebaseDir.
function repoRoots() {
  const r = readSettings().repos;
  if (!root || !r || typeof r !== 'object' || Array.isArray(r)) return null;
  const out = {}; for (const [k, v] of Object.entries(r)) if (typeof v === 'string' && v.trim()) out[k] = path.resolve(root, v);
  return Object.keys(out).length ? out : null;
}
// "Api/src/x.cs" -> { base: <Api folder>, rel: "src/x.cs" } when the first segment is a declared repo; else the single codebase.
function codeTarget(p, rel) {
  const repos = repoRoots(), i = String(rel).indexOf('/'), k = i > 0 ? rel.slice(0, i) : null;
  if (repos && k && Object.prototype.hasOwnProperty.call(repos, k)) return { base: repos[k], rel: rel.slice(i + 1) };
  return { base: codebaseDir(p), rel };
}
handle('codebase:choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the codebase to map', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const rel = path.relative(root, r.filePaths[0]).split(path.sep).join('/');
  return rel && !path.isAbsolute(rel) ? rel : r.filePaths[0];
});
// The dbt manifest.json for the data scanner: a file dialog, so nobody types a path. Inside the codebase the path is returned relative to it
// (posix slashes, so designc.json travels between machines); outside, it is absolute. The file is only read later, by the extract.
handle('data:chooseManifest', async () => {
  const cb = readSettings().codebase, base = root && cb ? codebaseDir(cb) : root;
  const r = await dialog.showOpenDialog(win, { title: 'Choose the dbt manifest.json', properties: ['openFile'], filters: [{ name: 'dbt manifest', extensions: ['json'] }], ...(base ? { defaultPath: base } : {}) });
  if (r.canceled || !r.filePaths[0]) return null;
  const rel = base ? path.relative(base, r.filePaths[0]) : '';
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : r.filePaths[0];
});
// A repo for a coding agent to build into (dispatch needs one). Check what a path is; or let the person pick or create a
// folder and turn it into a repo on main with one empty commit. Only that folder is touched; no file in it is staged.
handle('repo:check', async rel => (root && rel ? git.repoState(codebaseDir(rel)) : { exists: false, repo: false, base: false }));
handle('repo:create', async () => {
  if (!root) return { error: 'no_folder' };
  const r = await dialog.showOpenDialog(win, { title: 'Pick or create the folder for the new repo', buttonLabel: 'Make this a repo', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const dir = r.filePaths[0];
  if (dir === root || root.startsWith(dir + path.sep)) return { error: 'Pick a folder outside the design folder (or a new one), not the design itself.' };
  const i = await git.initRepo(dir);
  if (i.error) return { error: i.error };
  const rel = path.relative(root, dir).split(path.sep).join('/');
  return { path: rel && !path.isAbsolute(rel) ? rel : dir };
});
// Requirement import: exported pages in a folder the person chooses in the native dialog, read-only, no agent tool. Remembered per
// registry in this machine's state.json (never in the registry), so the next session can read the pages without asking again; only the
// dialog ever sets it, and a remembered folder that no longer exists is dropped.
let importDir = null;
function restoreImportDir() {
  const d = root && state.importDirs && typeof state.importDirs[root] === 'string' ? state.importDirs[root] : null;
  let ok = false; try { ok = !!d && fs.statSync(d).isDirectory(); } catch { /* gone */ }
  importDir = ok ? d : null;
  // No folder remembered: the registry's own pages/ (the recommended layout, git-ignored) is the default.
  if (!importDir && root) { const p = path.join(root, 'pages'); try { if (fs.statSync(p).isDirectory()) importDir = p; } catch { /* none */ } }
}
handle('import:choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the folder of exported pages', properties: ['openDirectory'], ...(importDir ? { defaultPath: importDir } : {}) });
  if (r.canceled || !r.filePaths[0]) return null;
  importDir = r.filePaths[0];
  if (root) { state.importDirs = { ...(state.importDirs || {}), [root]: importDir }; saveState(); }
  return importDir;
});
// F3: one CSV a person exported from their tracker, picked by them and read here (no token, no network). {name, text} or null when cancelled.
handle('bugs:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the CSV exported from your tracker', properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  try {
    if (fs.statSync(file).size > 5 * 1024 * 1024) return { error: `${path.basename(file)} is over 5 MB: export fewer bugs.` };
    return { name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
  } catch (e) { return { error: `Could not read ${file}: ${e.message}` }; }
});
// J2: Jira tickets by key, through scripts/fetch-jira.py (read-only GET; the token is the one in JIRA_TOKEN / JIRA_USER, never stored or passed
// as an argument). The script writes into a temp folder that is read and removed here. Returns {issues: [{key, title, body}], report} or {error};
// `report` is the script's counts and reasons, which never carry ticket text. No ticket text is logged.
const JIRA_KEY = /^[A-Z][A-Z0-9_]{0,30}-\d{1,10}$/;
handle('bugs:jiraState', async () => ({ token: !!process.env.JIRA_TOKEN, user: !!process.env.JIRA_USER }));
handle('bugs:jira', async (base, keys) => {
  const site = BugIngest.jiraBase(base);
  if (!site) return { error: 'Give the Jira site address as https://, like https://example.atlassian.net (no login, query or spaces in it).' };
  if (!Array.isArray(keys) || !keys.length || keys.length > 20 || !keys.every(k => typeof k === 'string' && JIRA_KEY.test(k))) return { error: 'Give 1 to 20 issue keys like ABC-123.' };
  if (!process.env.JIRA_TOKEN) return { error: 'JIRA_TOKEN is not set for designc. Set it (and JIRA_USER for Jira Cloud) where you start designc, then start it again.' };
  // The address may come from the registry's designc.json, so the token goes to a host only after the person said yes to that host here.
  { const host = TS.jiraHostKey(site);
    if (!TS.jiraHostKnown(state.jiraHosts, host)) {
      const ask = TS.jiraHostAsk(host);
      const r = await dialog.showMessageBox(win, { type: 'warning', buttons: [ask.approve, ask.cancel], defaultId: 1, cancelId: 1, title: 'Send your Jira token to this site?', message: ask.message, detail: ask.detail });
      if (r.response !== 0) return { declined: true, host };
      state.jiraHosts = TS.jiraHostRemember(state.jiraHosts, host); saveState();
    } }
  const script = path.join(__dirname, 'scripts', 'fetch-jira.py').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-jira-'));
  const env = { PATH: process.env.PATH || '', JIRA_TOKEN: process.env.JIRA_TOKEN, ...(process.env.JIRA_USER ? { JIRA_USER: process.env.JIRA_USER } : {}), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
  try {
    const report = await new Promise(resolve => execFile(process.platform === 'win32' ? 'python' : 'python3', ['-I', script, site, dir, '--no-images', ...keys],
      { timeout: 60000, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8', env }, (err, stdout, stderr) => resolve(err && err.code === 'ENOENT' ? null : `${stdout || ''}${stderr || ''}`.trim())));
    if (report == null) return { error: 'python3 was not found on this machine, so designc cannot fetch from Jira.' };
    // The script names each file by the key Jira returned, which differs from the requested one after an issue moved projects: read what it wrote.
    const issues = [];
    for (const f of fs.readdirSync(dir).sort()) {
      const m = /^([A-Z][A-Z0-9_]{0,30}-\d{1,10})\.md$/.exec(f);
      if (m) { try { issues.push({ key: m[1], text: fs.readFileSync(path.join(dir, f), 'utf8') }); } catch {} }
    }
    const got = new Set(issues.map(i => i.key));
    issues.sort((a, b) => (keys.indexOf(a.key) < 0 ? 99 : keys.indexOf(a.key)) - (keys.indexOf(b.key) < 0 ? 99 : keys.indexOf(b.key)));
    return { issues, unmatched: keys.filter(k => !got.has(k)), renamed: issues.map(i => i.key).filter(k => !keys.includes(k)), report: report.split('\n').slice(0, 30).join('\n') };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
handle('import:remembered', async () => importDir);
// Set up makes the registry's pages/ the import folder. Only that folder: anything else goes through the dialog.
handle('import:use', async rel => {
  if (!root || rel !== 'pages') return null;
  const p = path.join(root, 'pages'); try { if (!fs.statSync(p).isDirectory()) return null; } catch { return null; }
  importDir = p; state.importDirs = { ...(state.importDirs || {}), [root]: p }; saveState();
  return importDir;
});
handle('import:read', async p => {
  if (!importDir || path.resolve(String(p)) !== path.resolve(importDir)) return { error: 'Choose the folder first.' };
  try { return readPages(importDir); } catch (e) { return { error: `Could not read ${importDir}: ${e.message}` }; }
});
// One image of an imported page (`<stem>.assets/<name>` in the chosen folder), for read_import_page. Same folder rule as import:read.
handle('import:asset', async (p, page, name) => {
  if (!importDir || path.resolve(String(p)) !== path.resolve(importDir)) return { error: 'Choose the folder first.' };
  return importAsset(importDir, page, name) || { error: `No image ${name} for ${page}.` };
});
// Images the person already keeps (requirements/<Module>/*.png, loose files in the import folder), offered on import: a read-only
// scan, same folder rule as import:read.
handle('import:candidates', async p => {
  if (!importDir || path.resolve(String(p)) !== path.resolve(importDir)) return { error: 'Choose the folder first.' };
  return imageCandidates(root, importDir);
});
// COPIES the images the person ticked into `<stem>.assets/` of one page (never moves, deletes or overwrites). Validated here.
handle('import:linkimages', async (p, page, items) => {
  if (!importDir || path.resolve(String(p)) !== path.resolve(importDir)) return { error: 'Choose the folder first.' };
  return linkImages(root, importDir, page, Array.isArray(items) ? items.slice(0, 200).map(i => ({ src: i && i.src, rel: i && i.rel })) : null);
});
// Add images: the person picks files in a native dialog; they are copied into the page's .assets folder. {canceled} or the copy result.
handle('import:addimages', async (p, page) => {
  if (!importDir || path.resolve(String(p)) !== path.resolve(importDir)) return { error: 'Choose the folder first.' };
  const r = await dialog.showOpenDialog(win, { title: 'Choose the images for this requirement', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] });
  if (r.canceled || !r.filePaths || !r.filePaths.length) return { canceled: true };
  return linkImages(root, importDir, page, r.filePaths.slice(0, 200).map(abs => ({ abs: String(abs) })));
});
handle('codebase:extract', async p => {
  const repos = repoRoots();
  if (repos) {
    for (const [k, d] of Object.entries(repos)) if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) return { error: `Repo ${k} folder not found: ${d}. Check repos.${k} in designc.json.` };
    const s = readSettings(), refs = Dispatch.references(s.references), uiKeys = refs && refs.refs ? refs.refs.filter(r => r.kind !== 'data').map(r => r.key) : [];
    try { return await extract(repos, { ...(s.extract || {}), ...(s.ui ? { ui: uiWithPack(s.ui), uiKeys } : {}), ...(s.data !== undefined ? { data: s.data } : {}) }); } catch (e) { return { error: `Extraction failed: ${e.message}` }; }
  }
  const dir = codebaseDir(p);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { error: `Codebase folder not found: ${dir}` };
  const s = readSettings(), refs = Dispatch.references(s.references);
  const uiKeys = refs && refs.refs ? refs.refs.filter(r => r.kind !== 'data').map(r => r.key) : [];
  try { return await extract(dir, { ...(s.extract || {}), ...(s.ui ? { ui: uiWithPack(s.ui), uiKeys } : {}), ...(s.data !== undefined ? { data: s.data } : {}) }); } catch (e) { return { error: `Extraction failed: ${e.message}` }; }
});
// Security scan after Extract Code Map (designc.json audit.onExtract): gitleaks, osv-scanner, semgrep over the committed tree, rolled onto the model
// as health.json. It runs programs from PATH over the code, so it waits for a trusted folder.
// It runs as a child (Electron as node) so the window stays responsive; anything but a clean answer is {unavailable}, never blocking the map.
handle('setup:scanners', async () => require('./audit/scanner-check.js').check({ env: childEnvK(await inheritList()) }));   // Set up: is each scanner installed (a version call only)
handle('audit:security', async () => {
  if (!root) return { unavailable: 'no folder is open' };
  if (!gitTrusted()) return { unavailable: 'this folder is not trusted yet (open Source control and trust it)' };
  const script = path.join(__dirname, 'audit', 'audit.js'), inh = await inheritList();
  return await new Promise(resolve => {
    execFile(process.execPath, [script, 'security', '--registry', root], { cwd: root, timeout: 10 * 60000, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8',
      env: { ...childEnvK(inh), ELECTRON_RUN_AS_NODE: '1' } }, (err, stdout, stderr) => {
      if (err && err.killed) return resolve({ unavailable: 'the security scan did not finish in 10 minutes' });
      try { resolve(JSON.parse(stdout)); }
      catch { resolve({ unavailable: String(stderr || (err && err.message) || 'the security scan printed nothing').trim().split('\n').filter(l => !/^audit: (gitleaks|osv|semgrep)$/.test(l)).slice(-2).join(' ').replace(/^audit: /, '') }); }
    });
  });
});
// Find screens: a read-only scan of each repo (the codebase or each repos key, then each references repo) for page, view,
// screen and route folders of React files, and for a front-end framework designc cannot read. Writes nothing: the renderer
// turns the answer into a diff card and writes designc.json only when a person approves it. {repos: {Key: {screens, note?}}, known}.
handle('screens:find', async () => {
  if (!root) return { error: 'No folder is open' };
  const s = readSettings(), dirs = {};
  const split = repoRoots();
  if (split) Object.assign(dirs, split);
  else if (s.codebase) { const d = codebaseDir(s.codebase); if (fs.existsSync(d) && fs.statSync(d).isDirectory()) dirs.codebase = d; }
  const refs = Dispatch.references(s.references);
  for (const r of refs && refs.refs ? refs.refs.filter(x => x.kind !== 'data') : []) { const d = path.resolve(root, r.path); if (fs.existsSync(d) && fs.statSync(d).isDirectory()) dirs[r.key] = d; }
  if (!Object.keys(dirs).length) return { error: 'No repo folder was found. Set codebase, repos or references in designc.json.' };
  try { return { repos: await UiFind.find(dirs), known: Object.keys(dirs).filter(k => k !== 'codebase') }; } catch (e) { return { error: `Find screens failed: ${e.message}` }; }
});
// The UI graph of a references repo (phase 7e): read-only, only a key designc.json references lists (Dispatch.references
// validates it, so it is a plain file name), written to asbuilt/ui-<key>.json in the registry. No agent tool reaches it.
handle('reference:extractUi', async key => {
  if (!root) return { error: 'No folder is open' };
  const s = readSettings(), refs = Dispatch.references(s.references);
  if (!refs) return { error: 'designc.json has no references. Add one, for example "references": {"legacy": {"kind": "legacy", "path": "../legacy-app"}}.' };
  if (refs.error) return { error: refs.error };
  const ref = refs.refs.find(r => r.key === key);
  if (!ref) return { error: `${key} is not listed in designc.json references` };
  if (ref.kind === 'data') return { error: `${key} is a data source, so it has no screens to read.` };
  const dir = path.resolve(root, ref.path);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { error: `Reference ${key} folder not found: ${dir}. Check its path in designc.json references.` };
  let r;
  try { r = await extractUi(dir, { ui: uiWithPack(s.ui || {}), key, keys: refs.refs.filter(x => x.kind !== 'data').map(x => x.key) }); } catch (e) { return { error: `Extraction failed: ${e.message}` }; }
  if (r.error) return r;
  const rel = `asbuilt/ui-${key}.json`, abs = inside(rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await writeAtomic(abs, JSON.stringify(r.ui, null, 2) + '\n');
  return { ui: r.ui, path: rel };
});
// The code map of a references repo: the same deterministic extraction as the codebase, read-only, only a key designc.json
// references lists, written to asbuilt/facts-<key>.json (RefMap.document). Never drift, code areas or a gate input: agents
// read it through get_code_map {reference} as evidence for parity. No ledger row, like reference:extractUi.
handle('reference:extract', async key => {
  if (!root) return { error: 'No folder is open' };
  const s = readSettings(), refs = Dispatch.references(s.references);
  if (!refs) return { error: 'designc.json has no references. Add one, for example "references": {"legacy": {"kind": "legacy", "path": "../legacy-app"}}.' };
  if (refs.error) return { error: refs.error };
  const ref = refs.refs.find(r => r.key === key);
  if (!ref) return { error: `${key} is not listed in designc.json references` };
  const dir = path.resolve(root, ref.path);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { error: `Reference ${key} folder not found: ${dir}. Check its path in designc.json references.` };
  let r;
  // A data source runs only the data scanner (extractData), with the reference's own `data` setting: its app code, if any, is not read.
  if (ref.kind === 'data') {
    try { r = await extractData(dir, ref.data); } catch (e) { return { error: `Extraction failed: ${e.message}` }; }
    if (r.error) return r;
    const rel = RefMap.pathOf(key), abs = inside(rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await writeAtomic(abs, JSON.stringify(RefMap.document(key, r.facts, 'data'), null, 2) + '\n');
    return { stats: r.stats, path: rel, kind: 'data' };
  }
  // extract.coverage and extract.intent describe the codebase, never a reference, so none of designc.json extract applies.
  try { r = await extract(dir, {}); } catch (e) { return { error: `Extraction failed: ${e.message}` }; }
  if (r.error) return { error: String(r.error).replace(/set "codebase" in designc\.json/, `set references.${key}.path in designc.json`) };
  const rel = RefMap.pathOf(key), abs = inside(rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await writeAtomic(abs, JSON.stringify(RefMap.document(key, r.facts), null, 2) + '\n');
  return { stats: r.stats, path: rel };
});
// Folders an agent may read for code, decided here from the open registry's designc.json (codebase, repos, references), never from
// what the renderer or an agent passes. A folder that fails folderProblem (a parent of the registry, home, a root) is not offered.
function declaredCodeFolders() {
  const s = readSettings(), out = [];
  if (typeof s.codebase === 'string' && s.codebase) out.push(s.codebase);
  if (s.repos && typeof s.repos === 'object') for (const v of Object.values(s.repos)) if (typeof v === 'string' && v.trim()) out.push(v);
  const refs = Dispatch.references(s.references);
  if (refs && refs.refs) for (const r of refs.refs) if (r.path) out.push(r.path);
  return out.map(f => ({ folder: f, abs: path.resolve(root, f), problem: Guard.folderProblem(root, f) }));
}
// The code folders agents may read, as absolute paths; the first problem found is returned as well so the caller can say why.
function agentCodeBases() {
  if (!root) return { bases: [], problem: null };
  const all = declaredCodeFolders();
  return { bases: all.filter(f => !f.problem).map(f => f.abs), problem: (all.find(f => f.problem) || {}).problem || null };
}
handle('codebase:problem', async () => (root ? agentCodeBases().problem : null));
// Agent reads of code: only the declared folders, real paths (symlinks followed), no secret files. `redact` masks obvious secrets in the text.
async function readCodeFile(p, relIn, redact) {
  const { base, rel } = codeTarget(p, relIn);
  const { bases, problem } = agentCodeBases();
  if (!bases.some(b => path.resolve(b) === path.resolve(base))) throw new Error(problem || 'Path is outside the codebase');
  let real; try { real = Guard.readable([base], path.resolve(base, rel)); } catch (e) { throw new Error(/outside/.test(e.message) ? 'Path is outside the codebase (symlinks are followed)' : e.message); }
  const text = await fsp.readFile(real, 'utf8');
  return redact ? Guard.redact(text) : text;
}
handle('codebase:read', async (p, relIn, opts) => readCodeFile(p, relIn, !!(opts && opts.redact)));

// Set up real components (mockup-setup-io.js): read the codebase, take the kit's preview files from a folder the person chose, write
// only the few files MockupSetup.writable names (from a person's Approve on a card), and check the preview URL. Nothing here runs a command.
// Split repos (designc.json `repos`) are read and written through codeTarget, the same resolution as codebase:read, so a path "ui/src/x" is one folder for both.
function setupEntries() {
  if (!root) throw new Error('No folder is open');
  const repos = repoRoots();
  if (repos) return Object.entries(repos).map(([alias, dir]) => ({ alias, dir }));
  const c = readSettings().codebase; if (!c) throw new Error('designc.json has no codebase (or repos). Set it in Set up, then come back.');
  return [{ alias: '', dir: codebaseDir(c) }];
}
handle('mockupsetup:detect', async () => { try { return MockupSetupIo.detect(setupEntries()); } catch (e) { return { error: e.message }; } });
handle('mockupsetup:chooseKit', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the folder with the kit\'s preview page (mockup-page.tsx)', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return MockupSetupIo.readKit(r.filePaths[0]);
});
handle('mockupsetup:readKit', async folder => (typeof folder === 'string' && folder ? MockupSetupIo.readKit(folder) : { error: 'No folder' }));
handle('mockupsetup:write', async (relIn, text) => {
  if (typeof relIn !== 'string' || typeof text !== 'string') throw new Error('A path and the file text are needed.');
  const { base, rel } = codeTarget(readSettings().codebase, relIn);
  return MockupSetupIo.writeCodebase(base, rel, text);
});
handle('mockupsetup:library', async (appAt, lib) => { try { return MockupSetupIo.libraryExports(setupEntries(), appAt, lib); } catch (e) { return { error: e.message }; } });
handle('mockupsetup:check', async url => MockupSetupIo.checkUrl(url));

// Langfuse telemetry for Build and Improve. Keys come from the environment, never the repo.
handle('telemetry:fetch', async () => {
  if (!root) return { error: 'no_folder' };
  let cfg = null;
  try { cfg = JSON.parse(await fsp.readFile(inside('designc.json'), 'utf8')).langfuse || null; } catch { /* no settings */ }
  if (!cfg) return { error: 'not_configured' };
  // Keys go to langfuse.baseUrl (and the port is probed): both wait for the settings approval and https. A sample file still loads without them.
  if (cfg.baseUrl) {
    const g = await gateCheck('langfuse', { quiet: true });   // automatic (folder open, file change, timer): never a dialog; the UI offers "Approve"
    if (!g.ok) { const e = gateErr(g); return cfg.sampleFile ? { ...await fetchTelemetry(root, { ...cfg, baseUrl: '' }), needsApproval: e.needsApproval } : { error: 'blocked', ...e }; }
  }
  // Nothing listening on the Langfuse port: say so (and whether designc.json can start it) instead of a bare "fetch failed".
  if (cfg.baseUrl && !cfg.sampleFile && !await portOpen(cfg.baseUrl)) return { error: 'unreachable', baseUrl: cfg.baseUrl, canStart: typeof cfg.start === 'string' && !!cfg.start.trim() };
  return fetchTelemetry(root, cfg, withSecrets(process.env, Setup.envNames({ langfuse: cfg })));
});
// Play calibration (calibration-io.js): measured kind params from a telemetry export, one file per source under play/calibration/.
// `load` only reads; `refresh` reads designc.json calibration.<source>.sampleFile (inside the folder, never a URL or key) and replaces that source's file atomically.
handle('calibration:load', async () => { if (!root) return { files: [], bad: [], sources: [] }; return CalibrationIo.load(root, readSettings()); });
// `live` (the Pull live button): the user's own az / snow / newrelic runs a fixed read-only query (renderer/calibration/live.js). Approval first: trusted folder with the exact
// command line shown, then the settings gate (feature calibrationLive). Never automatic. execFile with an argv array, no shell, our environment untouched (the CLI's own login).
const cliPath = (file, args) => {   // az is az.cmd on Windows, which execFile cannot start without a shell: run the Python that ships with az instead
  if (process.platform !== 'win32' || file !== 'az') return [file, args];
  // az.cmd itself runs "%~dp0..\python.exe" -IBm azure.cli: find az.cmd on PATH (covers per-user and winget installs), then the usual machine-wide places
  const onPath = String(process.env.PATH || '').split(path.delimiter).filter(d => d && fs.existsSync(path.join(d, 'az.cmd'))).map(d => path.join(d, '..', 'python.exe'));
  const machine = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map(b => path.join(b, 'Microsoft SDKs', 'Azure', 'CLI2', 'python.exe'));
  for (const py of [...onPath, ...machine]) if (fs.existsSync(py)) return [py, ['-IBm', 'azure.cli', ...args]];
  return [file, args];
};
const runCli = (file, args, { timeout }) => new Promise((resolve, reject) => {
  const [exe, argv] = cliPath(file, args);
  execFile(exe, argv, { timeout, maxBuffer: 128 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
    if (err) return reject(Object.assign(new Error(err.killed ? `${file} timed out` : err.message), { code: err.code, stderr: String(stderr || '') }));
    resolve({ stdout });
  });
});
handle('calibration:refresh', async (source, elements, relations, live) => {
  if (!root) return { error: 'no_folder' };
  const opts = live === true ? { live: true, run: runCli, approve: display => gateProgram('calibrationLive', display, { key: `calibration.${String(source)}` }) } : {};
  return CalibrationIo.refresh(root, readSettings(), source, elements, relations, opts);
});
function portOpen(url) {
  return new Promise(resolve => {
    let u; try { u = new URL(url); } catch { return resolve(true); }
    const s = net.connect({ host: u.hostname, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80), timeout: 1500 });
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('timeout', () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(false));
  });
}
// Start Langfuse with the command in designc.json langfuse.start (e.g. a docker compose script). It is a shell command
// written in the repository, so it asks for folder trust first, like decision checks.
handle('langfuse:start', async runId => {
  if (!root) return { error: 'no_folder' };
  let cfg = null;
  try { cfg = JSON.parse(await fsp.readFile(inside('designc.json'), 'utf8')).langfuse || null; } catch { /* no settings */ }
  const cmd = cfg && typeof cfg.start === 'string' ? cfg.start.trim().replace(/^~(?=\/)/, os.homedir()) : '';
  if (!cmd) return { error: 'no_start' };
  if (!await ensureTrusted({ button: 'Trust folder and start', title: 'Start Langfuse?',
    message: 'designc.json asks to run a command to start Langfuse.',
    detail: `Only trust ${root} if you trust whoever can edit its designc.json.\n\nCommand:\n${cmd}` })) return { error: 'cancelled' };
  { const blocked = await gateSettings('langfuseStart', { explicit: true }); if (blocked) return { error: 'blocked', message: blocked }; }
  const r = await runShell(runId, cmd, root);
  return r.code === 0 ? { ok: true } : { error: 'failed', code: r.code };
});
// One task attempt, step by step, for error analysis (Improve, Review). Content is there only if the pipeline captured it.
handle('telemetry:trace', async (traceId, spanId) => {
  if (!root) return { error: 'no_folder' };
  let cfg = null;
  try { cfg = JSON.parse(await fsp.readFile(inside('designc.json'), 'utf8')).langfuse || null; } catch { /* no settings */ }
  if (!cfg) return { error: 'not_configured' };
  if (cfg.baseUrl) { const g = await gateCheck('langfuse', { explicit: true }); if (!g.ok) return { error: 'http', ...gateErr(g) }; }   // the user clicked a trace
  const r = await fetchTrace(root, cfg, traceId, withSecrets(process.env, Setup.envNames({ langfuse: cfg })));
  return r.error ? r : traceSteps(r.rows, String(spanId));
});

// ---------- agent panel: streaming chat with tools through the OpenAI-compatible gateway ----------
const streams = new Map();
// The skills the agent can load: the app's own files, by scope (agents.js); the renderer never names a path.
handle('skills:list', scope => Skills.list(Agents.SKILLS[scope] ? scope : 'project'));
handle('skills:load', (scope, name) => Skills.load(Agents.SKILLS[scope] ? scope : 'project', name));
handle('agent:chat', async (id, payload) => {
  let cfg = {}, agents = {};
  try { const j = JSON.parse(await fsp.readFile(inside('designc.json'), 'utf8')); cfg = j.llm || {}; agents = j.agents || {}; } catch { /* no settings */ }
  const baseUrl = cfg.baseUrl || process.env.DESIGNC_LLM_BASE_URL;
  const model = ((Agents.modelOverride(Agents.SCOPES.includes(payload.scope) ? payload.scope : 'project', agents) || {}).model) || cfg.model || process.env.DESIGNC_LLM_MODEL;
  const prov = Llm.provider(cfg);
  if (!prov) return { error: 'not_configured' };
  { const blocked = await gateLlm(cfg, prov); if (blocked) return { error: 'blocked', message: blocked }; }   // before any key is read or program started
  const key = secretValue(cfg.apiKeyEnv || 'DESIGNC_LLM_API_KEY');
  if (prov !== 'openai') {
    const ac = new AbortController(); streams.set(id, ac);
    try { return { model, ...(await LlmNet.call(cfg, { model, messages: payload.messages, tools: payload.tools, stream: true, signal: ac.signal, env: llmEnv(cfg, prov), onText: t => win.webContents.send('agent:delta', id, t) })) }; }
    finally { streams.delete(id); }
  }
  if (!baseUrl || !model) return { error: 'not_configured' };
  if (!key) return { error: 'no_key', env: cfg.apiKeyEnv || 'DESIGNC_LLM_API_KEY' };
  const body = { model, messages: payload.messages, tools: payload.tools && payload.tools.length ? payload.tools : undefined, stream: true, temperature: 0.2 };
  // LiteLLM forwards these to Langfuse, so IDE agent turns show up under the same convention.
  if (cfg.litellmMetadata) body.metadata = { tags: ['designc', 'ide-agent'], trace_name: `agent ${payload.role}`, trace_metadata: { system: payload.system, role: payload.role, session: payload.session } };
  const ac = new AbortController(); streams.set(id, ac);
  try {
    const res = await fetch(baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST', signal: ac.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, accept: 'text/event-stream' },
      body: JSON.stringify(body),
    });
    if (!res.ok) { const b = await res.json().catch(() => ({})); return { error: 'http', status: res.status, message: (b.error && b.error.message) || res.statusText, model }; }
    let content = '', usage = null; const calls = [];
    if (!(res.headers.get('content-type') || '').includes('event-stream')) {
      const b = await res.json(); const m = (b.choices && b.choices[0] && b.choices[0].message) || {};
      if (m.content) win.webContents.send('agent:delta', id, m.content);
      return { message: { role: 'assistant', content: m.content || null, tool_calls: m.tool_calls }, usage: b.usage || null, model };
    }
    const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim(); if (data === '[DONE]') continue;
        let j; try { j = JSON.parse(data); } catch { continue; }
        if (j.usage) usage = j.usage;
        const delta = j.choices && j.choices[0] && j.choices[0].delta; if (!delta) continue;
        if (delta.content) { content += delta.content; win.webContents.send('agent:delta', id, delta.content); }
        for (const tc of delta.tool_calls || []) {
          const i = tc.index ?? 0;
          const t = calls[i] || (calls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (tc.id) t.id = tc.id;
          if (tc.function && tc.function.name) t.function.name += tc.function.name;
          if (tc.function && tc.function.arguments) t.function.arguments += tc.function.arguments;
        }
      }
    }
    const tool_calls = calls.filter(Boolean).map((t, i) => ({ ...t, id: t.id || `call_${id}_${i}` }));
    return { message: { role: 'assistant', content: content || null, tool_calls: tool_calls.length ? tool_calls : undefined }, usage, model };
  } catch (e) {
    if (e.name === 'AbortError') return { cancelled: true };
    return { error: 'network', message: e.message };
  } finally { streams.delete(id); }
});
handle('agent:cancel', id => { const s = streams.get(id); if (s) s.abort(); return true; });

// Read-only search of the codebase for the agent panel.
const SEARCH_EXT = /\.(cs|fs|fsx|fsi|json|csproj|fsproj|props|targets|ya?ml|md|ts|tsx|js|py|sql|bicep|tf|config|xml|http)$/i;
handle('codebase:search', async (p, query, max = 60) => {
  const repos = repoRoots(), out = []; const q = String(query || '').toLowerCase(); if (!q) return out;
  const ok = new Set(agentCodeBases().bases.map(b => path.resolve(b)));
  for (const [key, base] of repos ? Object.entries(repos) : [[null, codebaseDir(p)]]) if (ok.has(path.resolve(base))) await searchIn(base, key);
  return out;
  async function searchIn(base, key) {
  const walk = async dir => {
    if (out.length >= max) return;
    let entries = []; try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= max) return;
      if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) await walk(abs);
      else if (SEARCH_EXT.test(e.name)) {
        let t; try { t = await fsp.readFile(Guard.readable([base], abs), 'utf8'); } catch { continue; } // a symlink out, or a secret file: skipped
        t = Guard.redact(t);
        t.split(/\r?\n/).forEach((line, i) => { if (out.length < max && line.toLowerCase().includes(q)) out.push({ file: (key ? key + '/' : '') + path.relative(base, abs).split(path.sep).join('/'), line: i + 1, text: line.trim().slice(0, 200) }); });
      }
    }
  };
  await walk(base);
  }
});

// ---------- request/reply into the UI (approvals, policy, tool execution live in the renderer) ----------
const uiWaits = new Map(); let uiSeq = 0;
function askUi(channel, ...args) {
  return new Promise(resolve => { const id = ++uiSeq; uiWaits.set(id, resolve); if (!win) return resolve(null); win.webContents.send('ui:call', id, channel, ...args); });
}
ipcMain.handle('ui:reply', (e, id, value) => { if (!fromOwnPage(e)) return false; const r = uiWaits.get(id); if (r) { uiWaits.delete(id); r(value); } return true; });

// ---------- MCP bridge: designc's tools for ACP agents, on 127.0.0.1 with a per-run token ----------
const MCP_TOKEN = crypto.randomBytes(24).toString('hex');
let mcpUrl = null;
const bridge = http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${MCP_TOKEN}` || req.method !== 'POST') { res.writeHead(403); return res.end(); }
  let body = ''; req.on('data', c => { body += c; if (body.length > 2e6) req.destroy(); });
  req.on('end', async () => {
    let j = {}; try { j = JSON.parse(body); } catch { /* empty */ }
    const out = req.url === '/tools/list' ? await askUi('mcp:list', j.session) : req.url === '/tools/call' ? await askUi('mcp:call', j) : null;
    res.writeHead(out ? 200 : 404, { 'content-type': 'application/json' }); res.end(JSON.stringify(out || {}));
  });
});
bridge.listen(0, '127.0.0.1', () => { mcpUrl = `http://127.0.0.1:${bridge.address().port}`; });
function mcpScript() { return path.join(__dirname, 'designc-mcp.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`); }

// ---------- ACP agents ----------
// Presets run an EXACT package version (npx -y pkg@x.y.z), never "latest": a package published tomorrow cannot run with your token
// in its environment. Versions were read with `npm view <pkg> version`; to update, see docs/security-trust.md.
const ACP_PRESETS = {
  claude: { label: 'Claude Code', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp@0.118.1'], inherit: ['CLAUDE_CODE_OAUTH_TOKEN'] },
  codex: { label: 'Codex', command: 'npx', args: ['-y', '@zed-industries/codex-acp@0.16.0'], inherit: ['OPENAI_API_KEY'] },
  gemini: { label: 'Gemini CLI', command: 'npx', args: ['-y', '@google/gemini-cli@0.74.1', '--acp'], inherit: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] },
  copilot: { label: 'GitHub Copilot', command: 'copilot', args: ['--acp', '--stdio'], inherit: ['GH_TOKEN', 'GITHUB_TOKEN'] },
};
// designc.json ui plus {packRoles: {Component: role}} from the open registry's ui/pack/components (a manifest's optional role),
// so the extractor can name a library tag through the pack. ui.roles still wins (extract/ui.js).
function uiWithPack(ui) {
  if (!ui) return ui;
  const packRoles = {};
  try {
    const dir = inside('ui/pack/components');
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try { const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); if (m && typeof m.name === 'string' && typeof m.role === 'string') packRoles[m.name] = m.role; } catch { /* the pack check reports it */ }
    }
  } catch { /* no pack here */ }
  return Object.keys(packRoles).length ? { ...ui, packRoles } : ui;
}
function readSettings() { try { return JSON.parse(fs.readFileSync(inside('designc.json'), 'utf8')); } catch { return {}; } }
// In e2e mode the built-in presets (claude, codex, gemini, copilot) are not offered: a click must never start a real, paid agent.
// A test opts in by naming the agent, with its command, in designc.json acpAgents.
function acpSpecs() {
  // trust-settings.js mergeAcp: the folder cannot redefine a built-in. A differing entry for "claude" becomes "claude-folder".
  const out = {}; for (const [k, v] of Object.entries(TS.mergeAcp(E2E ? {} : ACP_PRESETS, readSettings().acpAgents).specs)) if (v && v.command && v.enabled !== false) out[k] = v;
  return out;
}
const hub = new AcpHub({
  getRoot: () => root,
  baseEnv: inherit => withSecrets(process.env, inherit),
  // Every declared code folder that passes the check, so a `codebase: ../..` gives the agent nothing.
  getCodeBases: () => agentCodeBases().bases,
  codebaseProblem: () => agentCodeBases().problem,
  mcpServer: meta => ({ name: 'designc', command: process.execPath, args: [mcpScript()], env: [
    { name: 'ELECTRON_RUN_AS_NODE', value: '1' }, { name: 'DESIGNC_MCP_URL', value: mcpUrl || '' },
    { name: 'DESIGNC_MCP_TOKEN', value: MCP_TOKEN }, { name: 'DESIGNC_MCP_SESSION', value: (meta && meta.session) || '' }] }),
  ui: (channel, ...args) => (channel === 'acp:write' || channel === 'acp:permission') ? askUi(channel, ...args) : (win && win.webContents.send(channel, ...args)),
});
handle('lsp:start', () => root ? (startLsp(), { rootUri: pathToFileURL(root).href }) : { error: 'No folder is open' });
handle('lsp:stop', () => { stopLsp(); return true; });
handle('acp:agents', () => Object.fromEntries(Object.entries(acpSpecs()).map(([k, v]) => [k, { label: v.label || k, command: [v.command, ...(v.args || [])].join(' '), source: v.source }])));
let acpRan = false;
handle('acp:connect', async (key, meta) => {
  const spec = acpSpecs()[String(key).split('#')[0]]; if (!spec) return { error: `No ACP agent "${key}" is configured.` };
  // A program starts: folder trust with the exact command line, and for an agent the folder defines, the settings approval.
  const blocked = await gateProgram('acp', [spec.command, ...(spec.args || [])].join(' '), { key: String(key).split('#')[0], inherit: spec.inherit });
  if (blocked) return { error: blocked };
  acpRan = true;
  try { return { info: await hub.connect(key, spec, meta) }; } catch (e) { hub.disconnect(key); return { error: e.message }; }
});
// A reply to invoke can overtake messages already sent, so the turn's end follows its updates on the same path (acp:turnend).
handle('acp:prompt', async (key, text) => {
  try { return await hub.prompt(key, text); } catch (e) { return { error: e.message }; }
  finally { if (win && !win.isDestroyed()) win.webContents.send('acp:turnend', key); }
});
handle('acp:cancel', key => { hub.cancel(key); return true; });
handle('acp:disconnect', key => { hub.disconnect(key); return true; });
const quitGuard = require('./run-control.js').install({ app, handle, getWin: () => win, getRoot: () => root, readSettings, ensureTrusted, powerMonitor, enabled: () => !E2E || global.designcE2eQuitGuard === true, envFor: async () => childEnvK(await inheritList(false, true)) });   // run:control (Pause, Cancel) and the quit question
app.on('before-quit', e => { if (quitGuard.hold(e)) return; stopLsp(); peasyStop(); hub.disconnectAll(); if (terminals) terminals.closeAll(); });
// Once node-pty has run a shell, or an ACP agent has been connected, Node's normal teardown never finishes (it hangs after 'exit' fires;
// process.exit and app.exit hang the same way), so leave directly. Shells and agents are killed in before-quit, state.json is saved synchronously.
app.on('will-quit', () => { if (terminals || acpRan) process.reallyExit(0); });

// ---------- AG-UI agents: remote agent services (e.g. MAF hosts via MapAGUIServer), HTTP POST + SSE ----------
// Header values may reference environment variables as ${env:NAME}, so tokens never live in designc.json.
const withEnv = v => String(v).replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, n) => secretValue(n) || '');
function aguiSpecs() { const cfg = readSettings().aguiAgents || {}; const out = {}; for (const [k, v] of Object.entries(cfg)) if (v && v.url && v.enabled !== false) out[k] = v; return out; }
handle('agui:agents', () => Object.fromEntries(Object.entries(aguiSpecs()).map(([k, v]) => [k, { label: v.label || k, url: v.url, clientTools: v.clientTools !== false, sendState: v.sendState !== false }])));
const aguiRuns = new Map();
handle('agui:run', async (id, key, body) => {
  const spec = aguiSpecs()[key]; if (!spec) return { error: `No AG-UI agent "${key}" is configured.` };
  { const blocked = await gateSettings('agui', { key, explicit: true }); if (blocked) return { error: blocked }; }   // headers may carry ${env:NAME} secrets to spec.url
  const headers = { 'content-type': 'application/json', accept: 'text/event-stream' };
  for (const [h, v] of Object.entries(spec.headers || {})) headers[h] = withEnv(v);
  const ac = new AbortController(); aguiRuns.set(id, ac);
  try {
    const res = await fetch(spec.url, { method: 'POST', headers, body: JSON.stringify(body), signal: ac.signal });
    if (!res.ok) { const t = await res.text().catch(() => ''); return { error: `HTTP ${res.status}${t ? ': ' + t.slice(0, 300) : ''}` }; }
    const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '', data = [], sent = 0;
    const flush = () => { if (!data.length) return; const raw = data.join('\n'); data = []; let ev; try { ev = JSON.parse(raw); } catch { return; } sent++; win.webContents.send('agui:event', id, ev, sent); };
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, ''); buf = buf.slice(nl + 1);
        if (line === '') flush(); else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
    }
    flush();
    return { ok: true, events: sent };   // the renderer waits until it has seen this many: IPC events and replies aren't ordered
  } catch (e) { return e.name === 'AbortError' ? { cancelled: true } : { error: e.message }; }
  finally { aguiRuns.delete(id); }
});
handle('agui:cancel', id => { const r = aguiRuns.get(id); if (r) r.abort(); return true; });

// ---------- trust-sensitive designc.json settings (trust-settings.js) ----------
// designc.json is in the registry, so it can name a host that receives a secret, an environment variable to send, or a program to
// run. Before the first use of such a setting, a native dialog lists every host + variable and every program + inherited variable
// in the file. The approval is a hash of exactly those fields, kept per folder in state.json (the user profile, never the registry),
// so any change to them (a git pull) asks again. Hosts in DESIGNC_ALLOWED_HOSTS or state.allowedHosts skip the question; programs never do.
// e2e mode approves without a dialog (like trustAllFolders for folders) unless a test sets global.designcE2eEnforceSettingsGate.
const allowedHosts = () => TS.parseAllowed(process.env.DESIGNC_ALLOWED_HOSTS, state.allowedHosts);
const settingsKey = () => { try { return fs.realpathSync(root); } catch { return path.resolve(root); } };
// The decision logic (refusals, quiet mode, one dialog at a time, a Cancel remembered per session and hash) is TS.createGate; this only
// supplies the plan, the stored hash and the native dialog.
const settingsGate = TS.createGate({
  plan: () => TS.plan(readSettings(), { presets: ACP_PRESETS, allowedHosts: allowedHosts(), env: process.env }),
  folder: settingsKey,
  approved: () => (state.settingsApproved || {})[settingsKey()],
  approve: h => { state.settingsApproved = state.settingsApproved || {}; state.settingsApproved[settingsKey()] = h; saveState(); },
  bypass: () => E2E && !global.designcE2eEnforceSettingsGate,
  ask: async d => (await dialog.showMessageBox(win, { type: 'warning', buttons: [d.approve, d.cancel], defaultId: 1, cancelId: 1, title: 'Approve this folder\'s settings?', message: d.message, detail: d.detail })).response === 0,
});
// {ok} or {ok:false, reason: 'refused'|'not_approved'|'declined', message}. `feature` (and `key`: llm 'llm' | 'llmProviders.openai', one ACP/AG-UI agent)
// pick the settings this use depends on. quiet: an automatic use, never a dialog. explicit: the user just asked for this.
const gateCheck = async (feature, opts = {}) => (root ? settingsGate.check(feature, opts) : { ok: true });
// null when the feature may go ahead, else the sentence to show. Callers that run because the user asked pass explicit: true.
async function gateSettings(feature, opts = {}) { const r = await gateCheck(feature, opts); return r.ok ? null : r.message; }
// For the renderer: the error fields that let it offer "Approve this folder's settings" instead of a dead end.
const gateErr = r => ({ message: r.message, needsApproval: r.reason !== 'refused' });
handle('settings:status', () => (root ? settingsGate.status() : { needsApproval: false, declined: false, refused: [] }));
handle('settings:approve', async () => { if (!root) return { error: 'no_folder' }; const r = await settingsGate.approveFolder(); return r.ok ? { ok: true } : { error: 'blocked', ...gateErr(r) }; });
// A program from designc.json: the folder must be trusted (the exact command line is shown), then the settings approval.
async function gateProgram(feature, cmdLine, { key, inherit } = {}) {
  const more = inherit && inherit.length ? `\n\nSecret variables it receives: ${inherit.join(', ')}` : '';
  if (!await ensureTrusted({ button: 'Trust folder and run', title: 'Run a program from this folder?', message: 'designc is about to start a program.',
    detail: `Only trust ${root} if you trust whoever can edit its designc.json.\n\nCommand:\n${cmdLine}${more}` })) return 'This folder is not trusted, so the program was not started.';
  return gateSettings(feature, { key, explicit: true });
}
// The model call: the gateway/key settings, plus llm.command (a program that runs on every chat message) when the claude-code provider names one.
async function gateLlm(cfg, prov) {
  if (prov === 'claude-code' && typeof cfg.command === 'string' && cfg.command.trim()) return gateProgram('llm', cfg.command.trim());
  return gateSettings('llm', { key: 'llm', explicit: true });
}
// A custom llm.command gets the filtered environment (inheritEnv only once approved), not the whole one.
const llmEnv = (cfg, prov) => (prov === 'claude-code' && typeof cfg.command === 'string' && cfg.command.trim() ? childEnvK(Array.isArray(readSettings().inheritEnv) ? readSettings().inheritEnv : []) : withSecrets(process.env, Setup.envNames({ llm: cfg })));
// inheritEnv from designc.json, or [] when the user declines the approval: the variables then simply are not handed over.
// Check runs can start on their own, so by default this never asks (quiet): until the user approves (Approve this folder's settings, or any
// explicit action that asks), the variables are simply not handed over. `explicit` is for a button the user pressed (the Factory check).
async function inheritList(quiet = true, explicit = false) {
  const l = readSettings().inheritEnv; if (!Array.isArray(l) || !l.length) return [];
  return (await gateSettings('inherit', { quiet, explicit })) ? [] : l.map(String);
}

// One trust decision per exact folder, bound to the set of commands the folder defines (trust-commands.js). Saved in state.json.
// A changed set (for example after git pull) or an old entry with no fingerprint asks again, only on a deliberate action.
const folderTrusted = () => TC.covers(state.trusted, root, TC.fingerprint(TC.collect(root)));
async function ensureTrusted({ button, title, message, detail }) {
  if (state.trustAllFolders === true) return true;
  const list = TC.collect(root), fp = TC.fingerprint(list);
  if (TC.covers(state.trusted, root, fp)) return true;
  const known = state.trusted.some(e => path.resolve(typeof e === 'string' ? e : e && e.path || '') === path.resolve(root));
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: [button, 'Cancel'], defaultId: 1, cancelId: 1, title, message,
    detail: `${detail || ''}\n\n${known ? 'This folder was trusted before, but the commands it can run have changed (or were never recorded). ' : ''}${TC.describe(list)}\n\nTrust applies to this exact folder and these commands. If they change, designc asks again.`.trim() });
  if (r.response !== 0) return false;
  state.trusted = TC.remember(state.trusted, root, fp); saveState(); trustMemo = { at: 0, root: null, ok: false };
  return true;
}
// Decision checks are shell commands from the repository, so the folder must be trusted first.
// cwd (optional) is a folder inside the registry, relative: a P criterion runs in the folder of its .pproj. No cwd means the registry root.
handle('check:run', async (runId, cmd, cwd, opts) => {
  if (!await ensureTrusted({ button: 'Trust folder and run', title: 'Run commands from this folder?',
    message: `Decision checks are shell commands written in this repository.`,
    detail: `Only trust ${root} if you trust whoever can edit its decisions.\n\nFirst command:\n${cmd}` })) return { code: null, cancelled: true };
  return runShell(runId, cmd, cwd ? inside(cwd) : root, !!(opts && opts.p === true));
});
// `p`: a P run (dotnet and the P tool), which gets DOTNET_ROLL_FORWARD unless the person set it (PRun.env). Decision checks never do.
async function runShell(runId, cmd, cwd, p = false) {
  const t0 = Date.now(), inh = await inheritList();   // secret variables the file asks to hand over: only once approved
  return new Promise(resolve => {
    const child = spawn(cmd, { cwd, shell: true, env: p ? PRun.env(childEnvK(inh)) : childEnvK(inh) });
    running.set(runId, child);
    const out = chunk => win && win.webContents.send('check:output', runId, chunk.toString());
    child.stdout.on('data', out); child.stderr.on('data', out);
    child.on('error', err => { out(`\n${err.message}\n`); });
    child.on('close', code => { running.delete(runId); resolve({ code, ms: Date.now() - t0 }); });
  });
}

// Work items (renderer/work.js). A work item's repo is the path in the item, else designc.json `codebase`. designc
// reads its git state and runs the item's gate commands there; it never writes to it itself. Same folder trust as
// checks and git; the renderer cannot pass flags or a branch, only a path from a file a person wrote.
function workRepo(rel) {
  const p = rel || readSettings().codebase;
  if (!p) throw new Error('This work item has no repo and designc.json has no codebase. Set repo in the work item or codebase in designc.json.');
  const d = codebaseDir(p);
  if (!fs.existsSync(d)) throw new Error(`${p} does not exist. Check repo in the work item or codebase in designc.json.`);
  return d;
}
// Property evidence freshness (read-only): did a file under the element's d.code change between a recorded commit and HEAD?
// `repo` is the element's d.repo key (designc.json repos); with no such key the codebase is the code root. true / false / null (cannot tell, which the caller treats as stale).
handle('git:changedSince', async arg => {
  if (!gitTrusted()) return null;
  const { commit, paths, repo } = arg && typeof arg === 'object' ? arg : {};
  const s = readSettings(), repos = repoRoots();
  let dir = null;
  if (repo && repos && Object.prototype.hasOwnProperty.call(repos, repo)) dir = repos[repo];
  else if (typeof s.codebase === 'string' && s.codebase) dir = codebaseDir(s.codebase);
  return dir ? git.changedSince(dir, commit, paths) : null;
});
handle('work:head', async rel => {
  if (!gitTrusted()) return NOT_TRUSTED;
  try { return await git.head(workRepo(rel)); } catch (e) { return { error: e.message }; }
});
handle('work:onMain', async (rel, commit) => {
  if (!gitTrusted()) return NOT_TRUSTED;
  const branch = String((readSettings().work || {}).mainBranch || 'main');
  try { return { ...await git.isAncestor(workRepo(rel), commit, branch), branch }; } catch (e) { return { error: e.message }; }
});
handle('work:run', async (runId, rel, cmd) => {
  let dir; try { dir = workRepo(rel); } catch (e) { return { error: e.message }; }
  if (!await ensureTrusted({ button: 'Trust folder and run', title: 'Run a gate command in this repo?',
    message: 'A work item gate is a shell command written in this registry, run in the work item\'s repo.',
    detail: `Only trust ${root} if you trust whoever can edit its work items.\n\nRuns in ${dir}:\n${cmd}` })) return { code: null, cancelled: true };
  return runShell(runId, cmd, dir);
});

// Test dependencies for the generated acceptance specs (testdeps.js). Reading is free; installing changes package.json
// and node_modules in the codebase, so it is the one codebase write designc makes: only after the person confirms the
// exact command, in a trusted folder, with a command built here from a fixed package list. No agent tool reaches it.
handle('deps:check', async () => {
  try { return testdeps.check(workRepo(null)); } catch (e) { return { error: e.message }; }
});
handle('deps:install', async runId => {
  let dir; try { dir = workRepo(null); } catch (e) { return { error: e.message }; }
  const st = testdeps.check(dir);
  if (st.error) return { error: st.error };
  if (!st.command) return { ok: true, already: true };
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Install', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Install test dependencies?',
    message: 'The generated acceptance specs need packages this project does not have.',
    detail: `This changes package.json and node_modules in ${dir}.\n\nCommand:\n${st.command}` });
  if (r.response !== 0) return { cancelled: true };
  if (!await ensureTrusted({ button: 'Trust folder and install', title: 'Run an install in this folder?',
    message: 'Installing runs the package manager, which can run scripts from the packages.', detail: `Only trust ${root} if you trust this project.\n\n${st.command}` })) return { cancelled: true };
  const res = await runShell(runId, st.command, dir);
  return { ...res, after: testdeps.check(dir) };
});

// Integrated terminal. Human only: no agent tool, ACP request or MCP call reaches it. Same folder trust as checks and git.
// The shell gets the user's full environment (not childEnv), by the user's choice, so git push finds SSH agents and
// credential helpers. node-pty is loaded on first use so a missing native build only disables the terminal.
handle('term:open', async (cols, rows) => {
  if (!root) return { error: 'Open a folder first.' };
  if (!terminals) {
    let pty; try { pty = require('node-pty'); } catch (e) { return { error: `The terminal could not start: ${e.message}. Run npm install, which rebuilds node-pty for Electron.` }; }
    terminals = new Terminals(pty);
  }
  if (!await ensureTrusted({ button: 'Trust folder and open terminal', title: 'Open a terminal in this folder?',
    message: 'The terminal runs a shell in this folder with your own environment.',
    detail: `Only trust ${root} if you trust whoever can edit it. The same decision lets decision checks and git run here.` })) return { cancelled: true };
  try {
    const id = terminals.open({ cwd: root, env: process.env, cols, rows,
      onData: s => win && win.webContents.send('term:data', id, s), onExit: code => win && win.webContents.send('term:exit', id, code) });
    return { id, cwd: root };
  } catch (e) { return { error: `The shell did not start: ${e.message}` }; }
});
// Build and Resume type a line from designc.json into the shell and press Enter, so they check trust at the click (a pull or checkout can
// change the commands after the shell opened), with a rescan, and hand back the dispatch section as it is on disk now for the caller to compare.
handle('build:trust', async (line, verb) => {
  const trusted = await ensureTrusted({ button: 'Trust folder and run', title: `${verb === 'Resume' ? 'Resume' : 'Build'}: run this command?`,
    message: 'designc is about to type a command from this folder into the Terminal and press Enter.',
    detail: `Only trust ${root} if you trust whoever can edit its designc.json.\n\nCommand:\n${line}` });
  const d = readSettings().dispatch;
  return { trusted, dispatch: d === undefined ? null : d };
});
handle('term:input', (id, s) => !!terminals && terminals.input(id, s));
handle('term:status', id => (terminals ? terminals.status(id) : { alive: false }));
handle('term:resize', (id, cols, rows) => !!terminals && terminals.resize(id, cols, rows));
handle('term:close', id => !!terminals && terminals.close(id));

// Git. Finding a repo runs nothing; every call that runs git waits for the folder to be trusted.
// Git reads run often, so the command scan is cached for a moment; ensureTrusted always rescans.
let trustMemo = { at: 0, root: null, ok: false };
const gitTrusted = () => {
  if (!root) return false;
  if (state.trustAllFolders === true) return true;
  if (trustMemo.root !== root || Date.now() - trustMemo.at > 1500) trustMemo = { at: Date.now(), root, ok: folderTrusted() };
  return trustMemo.ok;
};
const NOT_TRUSTED = { error: 'Trust this folder before using git here.' };
handle('git:status', async () => {
  if (!root) return { repo: false };
  const top = git.findRepo(root);
  if (!top) return { repo: false };
  if (!gitTrusted()) return { repo: true, trusted: false };
  const s = await git.status(root);
  return s.error ? { repo: true, trusted: true, error: s.error } : { repo: true, trusted: true, top, ...s };
});
handle('git:trust', () => ensureTrusted({ button: 'Trust folder and use git', title: 'Use git in this folder?',
  message: 'designc runs git here to show status and history.',
  detail: `Only trust ${root} if you trust whoever can edit it. The same decision lets decision checks run their commands. Reads never run the repository's hooks.` }));
handle('git:refs', async () => (gitTrusted() ? git.refs(root) : NOT_TRUSTED));
handle('git:log', async (rel, max) => (gitTrusted() ? git.log(root, rel, max) : NOT_TRUSTED));
handle('git:show', async (hash, rel) => (gitTrusted() ? git.show(root, hash, rel) : NOT_TRUSTED));
// Writes. Same trust gate. No handler takes a flag, a ref or a remote name from the renderer except a branch name,
// which git.js validates; none of them force anything.
for (const [ch, fn] of [['stage', git.stage], ['unstage', git.unstage], ['discard', git.discard], ['branch', git.branch], ['switch', git.switchTo], ['stashPush', git.stashPush], ['stashApply', git.stashApply], ['stashDrop', git.stashDrop]])
  handle(`git:${ch}`, async arg => (gitTrusted() ? fn(root, arg) : NOT_TRUSTED));
handle('git:commit', async (message, paths) => (gitTrusted() ? git.commit(root, message, paths) : NOT_TRUSTED));
for (const [ch, fn] of [['fetch', git.fetch], ['pull', git.pull], ['push', git.push], ['publish', git.publish], ['stashList', git.stashList], ['stashPop', git.stashPop]])
  handle(`git:${ch}`, async () => (gitTrusted() ? fn(root) : NOT_TRUSTED));
// Changes (C1): merge keeps conflicts as a list, deleteBranch takes merged branches only, diffNames compares two refs.
handle('git:merge', async (name, opts) => (gitTrusted() ? git.merge(root, name, { abort: !!(opts && opts.abort) }) : NOT_TRUSTED));
// C4: is the base ahead of the branch, rebase onto it (stops on a conflict, never resolves), abort a stopped rebase.
handle('git:baseMoved', async (base, branch) => (gitTrusted() ? git.baseMoved(root, base, branch) : NOT_TRUSTED));
handle('git:rebase', async onto => (gitTrusted() ? git.rebase(root, onto) : NOT_TRUSTED));
handle('git:rebaseAbort', async () => (gitTrusted() ? git.rebaseAbort(root) : NOT_TRUSTED));
handle('git:rebaseState', async () => (gitTrusted() ? git.rebaseState(root) : NOT_TRUSTED));
// F2 H1: send a change off as a registry PR (push the branch, open or find the PR through az or gh). The CLI runs as the person
// signed in to it; designc stores no token. Same trust gate as git.
const RegistryPr = require('./registry-pr');
handle('registrypr:check', async () => (gitTrusted() && root ? RegistryPr.check(root) : root ? NOT_TRUSTED : { host: null, problems: ['Open a folder first.'] }));
// Approve on the PR: the person's own button only. `inspect` reads the PR and hands out a one-use token; `approve` reads it again and posts.
handle('registrypr:inspect', async req => (gitTrusted() && root ? RegistryPr.inspect(root, req && typeof req === 'object' ? { pr: String(req.pr || ''), sent: req.sent ? String(req.sent) : null, peek: !!req.peek } : {}) : root ? NOT_TRUSTED : { error: 'Open a folder first.' }));
handle('registrypr:approve', async req => (gitTrusted() && root ? RegistryPr.approve(root, req && typeof req === 'object' ? { token: String(req.token || ''), reason: String(req.reason || '') } : {}) : root ? NOT_TRUSTED : { error: 'Open a folder first.' }));
handle('registrypr:send', async req => (gitTrusted() ? RegistryPr.send(root, req && typeof req === 'object' ? req : {}) : NOT_TRUSTED));
handle('git:mainState', async (base, branch, handover) => (gitTrusted() ? git.mainState(root, base, branch, handover) : NOT_TRUSTED));
handle('git:bringInMain', async base => (gitTrusted() ? git.bringInMain(root, base) : NOT_TRUSTED));
handle('git:fetchBase', async base => (gitTrusted() ? git.fetchBase(root, base) : NOT_TRUSTED));
// F2 H2: a change re-sent after a Factory checkpoint re-freezes its handover in place (the run names the folder). The only way a frozen
// handover is ever replaced: git must be trusted, the branch must be a change branch, and the folder must already be committed there (so the
// old text stays in git). Every file stays under that one folder.
handle('handover:replace', async (name, files) => {
  if (!gitTrusted()) return NOT_TRUSTED;
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(name) || !Array.isArray(files) || !files.length) return { error: 'Not a handover to replace.' };
  const prefix = `handovers/${name}/`;
  if (!files.every(f => f && typeof f.path === 'string' && f.path.startsWith(prefix) && !f.path.split(/[\\/]/).includes('..') && typeof f.text === 'string')) return { error: `Every file must be under ${prefix}.` };
  const have = await git.refs(root); if (have.error) return { error: have.error };
  const cur = have.branches.find(b => b.current);
  if (!cur || !/^change\//.test(cur.name)) return { error: 'A handover is only re-frozen on a change branch.' };
  const tracked = await git.run(root, ['ls-tree', '-d', 'HEAD', `handovers/${name}`]);
  if (tracked.error || !tracked.out.trim()) return { error: `${prefix} is not committed on ${cur.name}, so it is not replaced.` };
  await fsp.rm(inside(`handovers/${name}`), { recursive: true, force: true });
  for (const f of files) { const abs = inside(f.path); await fsp.mkdir(path.dirname(abs), { recursive: true }); await fsp.writeFile(abs, f.text, 'utf8'); }
  return { ok: true };
});
handle('git:deleteBranch', async name => (gitTrusted() ? git.deleteBranch(root, name) : NOT_TRUSTED));
handle('git:diffNames', async (a, b) => (gitTrusted() ? git.diffNames(root, a, b) : NOT_TRUSTED));
handle('git:changeRecords', async () => (gitTrusted() ? git.changeRecords(root) : NOT_TRUSTED));
handle('git:attrs', async () => (gitTrusted() ? { union: git.hasLedgerUnion(root) } : NOT_TRUSTED));
handle('git:addUnion', async () => (gitTrusted() ? git.addLedgerUnion(root) : NOT_TRUSTED));
handle('check:cancel', runId => { const c = running.get(runId); if (c) c.kill(); return true; });

// Model calls go through an OpenAI-compatible endpoint (the LiteLLM gateway), configured in designc.json.
handle('llm:chat', async (messages) => {
  let cfg = {};
  try { cfg = JSON.parse(await fsp.readFile(inside('designc.json'), 'utf8')).llm || {}; } catch { /* no settings */ }
  const baseUrl = cfg.baseUrl || process.env.DESIGNC_LLM_BASE_URL;
  const model = cfg.model || process.env.DESIGNC_LLM_MODEL;
  const prov = Llm.provider(cfg);
  if (!prov) return { error: 'not_configured' };
  { const blocked = await gateLlm(cfg, prov); if (blocked) return { error: 'blocked', message: blocked }; }
  const key = secretValue(cfg.apiKeyEnv || 'DESIGNC_LLM_API_KEY');
  if (prov !== 'openai') {
    const r = await LlmNet.call(cfg, { model, messages, env: llmEnv(cfg, prov) });
    return r.message ? { text: r.message.content || '' } : r;
  }
  if (!baseUrl || !model) return { error: 'not_configured' };
  if (!key) return { error: 'no_key', env: cfg.apiKeyEnv || 'DESIGNC_LLM_API_KEY' };
  try {
    const res = await fetch(baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature: 0.2 }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { error: 'http', status: res.status, message: (body.error && body.error.message) || res.statusText };
    return { text: body.choices && body.choices[0] && body.choices[0].message ? body.choices[0].message.content : '' };
  } catch (e) { return { error: 'network', message: e.message }; }
});

// "Set up this folder" (renderer/setup.js). The renderer learns only whether a variable is set. Test connection reads
// a value here and sends it to the draft's host; unless that name and host are already in designc.json, the human
// confirms in a native dialog first, so a draft cannot send any variable anywhere unseen.
handle('setup:env', async names => Setup.envSources(Array.isArray(names) ? names : [], process.env, n => secrets().readable(n)));
// designc's own keys in the OS keychain. Only names designc.json or the Set up defaults use are accepted; the value goes renderer -> main
// once (secrets:set) and is never sent back: the renderer learns only {set, from}. Nothing here logs, returns or throws a value.
function secretNames() {
  const s = readSettings(), out = new Set([...Object.values(Setup.DEFAULTS), 'ANTHROPIC_API_KEY', ...Setup.envNames({ llm: s.llm || {}, langfuse: s.langfuse || {} })]);
  for (const v of Object.values(s.llmProviders || {})) if (v && typeof v.apiKeyEnv === 'string' && v.apiKeyEnv.trim()) out.add(v.apiKeyEnv.trim());
  for (const n of Array.isArray(s.inheritEnv) ? s.inheritEnv : []) out.add(String(n));
  for (const sp of Object.values(acpSpecs())) for (const n of Array.isArray(sp.inherit) ? sp.inherit : []) out.add(String(n));
  for (const sp of Object.values(s.aguiAgents || {})) for (const v of Object.values((sp && sp.headers) || {})) for (const m of String(v).matchAll(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g)) out.add(m[1]);
  return [...out].filter(n => Setup.ENV_NAME.test(n));
}
const secretsStatus = () => ({ canStore: !secrets().problem(), reason: secrets().problem(), names: Setup.envSources(secretNames(), process.env, n => secrets().readable(n)) });
handle('secrets:status', async () => secretsStatus());
handle('secrets:set', async (name, value) => {
  if (typeof name !== 'string' || !Setup.ENV_NAME.test(name)) return { error: 'bad_name', message: 'Use capital letters, digits and underscores for the variable name.' };
  if (!secretNames().includes(name)) return { error: 'unknown_name', message: 'designc.json does not use this variable yet. Save the setup first, then store the key.' };
  const r = secrets().set(name, value);
  return r.ok ? { ok: true, status: secretsStatus() } : r;
});
handle('secrets:remove', async name => {
  if (typeof name !== 'string' || !Setup.ENV_NAME.test(name)) return { error: 'bad_name', message: 'Use capital letters, digits and underscores for the variable name.' };
  if (!secretNames().includes(name)) return { error: 'unknown_name', message: 'designc.json does not use this variable, so there is nothing to remove.' };
  const r = secrets().remove(name);
  return r.ok ? { ok: true, status: secretsStatus() } : r;
});
// Whether Application Default Credentials are available through gcloud; the token itself never leaves main.
handle('setup:command', async cmd => (typeof cmd === 'string' && root ? commandCheck(cmd, { cwd: root }) : { error: 'empty' }));
// R2: what Factory would refuse. The draft handover (the freeze's own plan files, nothing written to the registry or ledger) goes to a temp
// folder, `factory-s2 check` runs on it (execFile: fixed arguments, no shell, 30 s), the JSON is parsed and the folder removed.
// The program comes only from designc.json (dispatch.check, else the dispatch command with run -> check), never from the renderer.
// Anything but a clean answer is {unavailable: reason}: the check never blocks the app.
handle('factory:check', async req => {
  if (!root) return { unavailable: 'no folder is open' };
  // It runs a program named in the folder's own designc.json, so it waits for the same trust as git and decision checks.
  const d = FactoryCheck.derive(readSettings().dispatch);
  if (d.error) return { unavailable: d.error };
  { const blocked = await gateProgram('factory', [d.exe, ...d.args].join(' ')); if (blocked) return { unavailable: blocked }; }
  const winHint = process.platform === 'win32' ? ': use the program\'s .exe or dotnet run, not a .cmd shim' : '';
  const id = req && typeof req.id === 'string' && /^[A-Za-z0-9._-]+$/.test(req.id) ? req.id : null;
  if (!id || !Array.isArray(req.files)) return { unavailable: 'the draft handover could not be staged' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-check-'));
  try {
    const dir = path.join(tmp, id), prefix = `handovers/${id}/`;
    for (const f of req.files) {
      if (!f || typeof f.path !== 'string' || typeof f.text !== 'string' || !f.path.startsWith(prefix) || f.path.split('/').includes('..')) return { unavailable: 'the draft handover could not be staged' };
      const to = path.join(dir, f.path.slice(prefix.length));
      fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, f.text);
    }
    for (const c of Array.isArray(req.binaryCopies) ? req.binaryCopies : []) { // approved preview pictures, hash-checked like a freeze
      if (!c || typeof c.from !== 'string' || typeof c.to !== 'string' || !c.to.startsWith(prefix) || c.to.split('/').includes('..') || !/^ui\/previews\/[a-z0-9-]+\//.test(c.from) || c.from.split('/').includes('..')) return { unavailable: 'the draft handover could not be staged' };
      const data = fs.readFileSync(confine(root, c.from)), to = path.join(dir, c.to.slice(prefix.length));
      if (require('crypto').createHash('sha256').update(data).digest('hex') !== c.sha256) return { unavailable: `${c.from} changed since it was approved` };
      fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data);
    }
    const repo = typeof req.repo === 'string' && req.repo && fs.existsSync(req.repo) ? req.repo : null;
    const argv = FactoryCheck.argv(d, { dir, registry: root, repo }), inh = await inheritList(false, true);
    return await new Promise(resolve => {
      execFile(d.exe, argv, { cwd: root, timeout: 30000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', env: childEnvK(inh) }, (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') return resolve({ unavailable: `${d.exe} was not found (Set up, Dispatch)${winHint}` });
        if (err && err.killed) return resolve({ unavailable: 'it did not finish in 30 seconds' });
        if (err && typeof err.code === 'string') return resolve({ unavailable: `${d.exe} could not start (${err.code})${winHint}` });
        resolve(FactoryCheck.parse(stdout, err ? err.code : 0, stderr));
      });
    });
  } catch (e) { return { unavailable: String(e.message || e) }; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
// Buttons that used to type a command into the Terminal run it here instead (tool-run.js builds fixed argument arrays; no shell).
// Output streams to the Output pane through check:output, with a header (the exact command) and a finished line (exit code).
const toolBusy = new Set();
// Is a program on PATH (a file by that name in a PATH folder; .exe/.cmd too on Windows). Used to offer an install only when its package manager is here.
const onPath = exe => (process.env.PATH || '').split(path.delimiter).filter(Boolean).some(d => (process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']).some(x => fs.existsSync(path.join(d, exe + x))));
// What a readiness fix would run, for the row to say: the exact install line per scanner, or null where no package manager is here. Reads only.
handle('scanner:plan', async () => Object.fromEntries(['gitleaks', 'osv', 'semgrep'].map(t => { const r = ToolRun.build('scanner-install', { tool: t }, { platform: process.platform, has: onPath }); return [t, r.error ? null : r.display]; })));
// Readiness: pick the Factory program in a native file picker. Returns its absolute path; the renderer saves it through the usual designc.json write.
handle('setup:pickProgram', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the Factory program', properties: ['openFile'] });
  return r.canceled || !r.filePaths[0] ? { cancelled: true } : { path: r.filePaths[0] };
});
// A fix button asks first, showing the exact line (like deps:install). Only these kinds can be asked about, with fixed wording.
const CONFIRM_KINDS = {
  'parity-chromium': { title: 'Download the browser?', button: 'Download', message: 'Parity needs Chromium, which Playwright downloads.', note: 'This downloads about 150 MB into Playwright\'s own cache folder.' },
  'scanner-install': { title: 'Install the scanner?', button: 'Install', message: 'The security scan needs this program.', note: 'This installs it with your package manager.' },
};
handle('tool:run', async req => {
  if (!root) return { error: 'No folder is open.' };
  const kind = req && typeof req.kind === 'string' ? req.kind : '';
  if (toolBusy.has(kind)) return { busy: true };
  const s = readSettings();
  // A preview renders the new app: the UI repo designc.json names (UiScreens.uiRepoPath), else codebase.
  const appRel = require('./renderer/ui-screens.js').uiRepoPath(s) || s.codebase;
  let repo; try { repo = appRel ? codebaseDir(appRel) : null; } catch { repo = null; }
  const scriptsDir = name => { const f = path.join(__dirname, 'scripts', name); return !app.isPackaged && fs.existsSync(f) ? f : null; };
  let codegen = null, install = null;
  try { install = path.join(path.dirname(require.resolve('playwright-core/package.json')), 'cli.js'); codegen = install; } catch { /* not installed */ }
  const electronNode = !!process.versions.electron;
  const ctx = { root, factory: s.factory, repo, designc: __dirname, scripts: { record: scriptsDir('parity-record.js'), import: scriptsDir('parity-import.js'), codegen, install },
    nodeExe: electronNode ? process.execPath : 'node', nodeEnv: electronNode ? { ELECTRON_RUN_AS_NODE: '1' } : null, platform: process.platform, has: onPath };
  const b = ToolRun.build(kind, req.params, ctx);
  if (b.error) return { error: b.error };
  if (CONFIRM_KINDS[kind]) {
    const c = CONFIRM_KINDS[kind];
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: [c.button, 'Cancel'], defaultId: 1, cancelId: 1, title: c.title, message: c.message, detail: `${c.note}\n\nCommand:\n${b.display}` });
    if (r.response !== 0) return { cancelled: true };
  }
  if (kind === 'preview') { const blocked = await gateProgram('factory', b.display); if (blocked) return { error: blocked }; }
  else if (!await ensureTrusted({ button: 'Trust folder and run', title: 'Run a program from this folder?', message: 'designc is about to start a program.', detail: `Only trust ${root} if you trust whoever can edit its designc.json.\n\nCommand:\n${b.display}` })) return { error: 'This folder is not trusted, so the program was not started.' };
  const inh = await inheritList(false, true), runId = `tool-${kind}-${Date.now()}`, t0 = Date.now();
  const out = text => win && win.webContents.send('check:output', runId, text);
  toolBusy.add(kind);
  try {
    if (b.mkdir) fs.mkdirSync(b.mkdir, { recursive: true });
    out(`\n▶ ${kind}  $ ${b.display}\n`);
    let code = 0;
    for (const st of b.steps) {
      code = await new Promise(resolve => {
        const env = { ...childEnvK(inh), ...(st.env || {}) };
        const child = spawn(st.exe, st.args, { cwd: root, env, shell: false, windowsHide: true });
        running.set(runId, child);
        const emit = c => out(c.toString());
        child.stdout.on('data', emit); child.stderr.on('data', emit);
        child.on('error', err => { out(`\n${err.code === 'ENOENT' ? `${st.exe} was not found (Set up, Dispatch)` : err.message}\n`); resolve(err.code === 'ENOENT' ? 127 : 1); });
        child.on('close', c => { running.delete(runId); resolve(c === null ? 1 : c); });
      });
      if (code !== 0) break;
    }
    out(`\n${code === 0 ? '✓ Finished' : '✗ Failed'}: exit code ${code}\n`);
    return { code, ms: Date.now() - t0, command: b.display };
  } finally { toolBusy.delete(kind); }
});
// The preview kit (Factory owns it; designc keeps no copy): `factory-s2 kit status|add --app <dir>`. The program is derived from the same
// Dispatch setting as the check (FactoryCheck.derive(..., 'kit')), the app folder is resolved here from the app's path in the wizard
// (never a renderer-supplied absolute path), execFile with fixed arguments, 60 s. `add` runs only from a button press; status only reads.
// Anything but a clean answer is {unavailable: reason}.
// The wizard's app path is repo/dir, or just the repo alias for an app at that repo's root (codeTarget only knows alias + '/').
function kitTarget(p, rel) {
  const repos = repoRoots();
  if (repos && Object.prototype.hasOwnProperty.call(repos, rel)) return { base: repos[rel], rel: '' };
  return codeTarget(p, rel);
}
handle('factory:kit', async req => {
  if (!root) return { unavailable: 'no folder is open' };
  const action = req && req.action;
  if (action !== 'status' && action !== 'add') return { unavailable: 'unknown kit action' };
  const d = FactoryCheck.derive(readSettings().dispatch, 'kit');
  if (d.error) return { unavailable: d.error };
  let app;
  try { const t = kitTarget(readSettings().codebase, typeof req.app === 'string' ? req.app : ''); app = confine(t.base, t.rel || '.'); } catch (e) { return { unavailable: `the app folder could not be found (${e.message})` }; }
  if (!fs.existsSync(app)) return { unavailable: 'the app folder was not found' };
  if (action === 'status' && req.explicit !== true) {
    // The automatic read when the wizard opens never asks: an untrusted folder or unapproved settings answer {untrusted}, and the row offers a button.
    if (state.trustAllFolders !== true && !folderTrusted()) return { untrusted: true };
    if (!(await gateCheck('factory', { quiet: true })).ok) return { untrusted: true };
  } else { const blocked = await gateProgram('factory', [d.exe, ...d.args].join(' ')); if (blocked) return { unavailable: blocked }; }
  const winHint = process.platform === 'win32' ? ': use the program\'s .exe or dotnet run, not a .cmd shim' : '';
  const argv = action === 'status' ? FactoryCheck.kitStatusArgv(d, app) : FactoryCheck.kitAddArgv(d, app, !!req.update);
  const auto = action === 'status' && req.explicit !== true, inh = await inheritList(auto, !auto);   // the automatic read never opens a dialog
  return new Promise(resolve => {
    execFile(d.exe, argv, { cwd: root, timeout: 60000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', env: childEnvK(inh) }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT') return resolve({ unavailable: `${d.exe} was not found (Set up, Dispatch)${winHint}` });
      if (err && err.killed) return resolve({ unavailable: 'it did not finish in 60 seconds' });
      if (err && typeof err.code === 'string') return resolve({ unavailable: `${d.exe} could not start (${err.code})${winHint}` });
      const code = err ? err.code : 0;
      resolve(action === 'status' ? FactoryCheck.parseKitStatus(stdout, code, stderr) : FactoryCheck.parseKitAdd(stdout, code, stderr));
    });
  });
});
// Build can attach to one Factory-owned source session. A native picker chooses the original repo, and only the
// approved Factory command can be called. Background refresh never prompts for trust or starts the runtime.
const sessionDetached = { unavailable: 'Attach to a Factory session first.', reattach: true };
async function readFactorySession(session) {
  if (!session?.cmd || session !== factorySession || session.registry !== root) return sessionDetached;
  const command = FactorySession.command(readSettings().dispatch, session.repo, session.id);
  if (JSON.stringify(command) !== JSON.stringify(session.cmd) || !(state.trustAllFolders || folderTrusted())) {
    return { unavailable: 'Folder trust or the Factory command changed. Attach again to approve the current settings.', reattach: true };
  }
  if (session.pending) return session.pending;
  session.pending = (async () => {
    const approval = await gateCheck('factory', { quiet: true });
    if (!approval.ok) return { unavailable: approval.message, reattach: true };
    if (session !== factorySession || session.registry !== root) return sessionDetached;
    if (JSON.stringify(FactorySession.command(readSettings().dispatch, session.repo, session.id)) !== JSON.stringify(command)) {
      return { unavailable: 'The Factory command changed. Attach again.', reattach: true };
    }
    const result = await FactorySession.status(command, session);
    if (session !== factorySession || session.registry !== root) return sessionDetached;
    return { ...result, manualRefresh: session.manualRefresh };
  })();
  try { return await session.pending; } finally { session.pending = null; }
}
handle('factorySession:attach', async id => {
  if (!root) return { unavailable: 'Open a folder first.' };
  if (!FactorySession.validId(id)) return { unavailable: 'Use the 32-character session ID printed by Factory.' };
  const session = { registry: root, id };
  factorySession = session;
  try {
    const chosen = await dialog.showOpenDialog(win, { title: 'Choose the original source repository passed to Factory', properties: ['openDirectory'] });
    if (chosen.canceled || !chosen.filePaths[0] || factorySession !== session) return { canceled: true };
    session.repo = fs.realpathSync(chosen.filePaths[0]);
    const command = FactorySession.command(readSettings().dispatch, session.repo, id);
    if (command.error) return { unavailable: command.error };
    const blocked = await gateProgram('factory', [command.exe, ...command.args].join(' '));
    if (blocked) return { unavailable: blocked };
    if (factorySession !== session) return { canceled: true };
    session.cmd = command;
    session.manualRefresh = /^dotnet(?:\.exe)?$/i.test(path.basename(command.exe)) && command.args[0] === 'run';
    const first = await readFactorySession(session);
    return first.reattach || !first.unavailable ? first : { ...first, attached: true }; // the session is held; only the first read failed
  } catch {
    return { unavailable: 'Could not attach to the Factory session. Choose the original source repository and try again.' };
  } finally {
    if (!session.cmd && factorySession === session) factorySession = null;
  }
});
handle('factorySession:status', () => readFactorySession(factorySession));
handle('factorySession:detach', () => { factorySession = null; });
handle('factorySession:open', () => {
  const session = factorySession;
  return FactorySession.open({ session, current: () => session === factorySession, read: readFactorySession, openExternal: url => shell.openExternal(url) });
});
// PeasyAI (P's own MCP server): AI generation of P with compile, model-check and fix loops. The server is started lazily, over stdio,
// only for a trusted folder, from designc.json `p.ai` (default `peasyai-mcp` from PATH), and only by something the person did:
// `peasyai:status` never starts a server in an untrusted folder and never asks; every action that runs it asks for folder trust
// (ensureTrusted) first. It works in a scratch folder under the OS temp dir, never in the registry; the renderer writes the files
// it keeps, one approval card at a time. Nothing here throws to the renderer: the answer is {unavailable: reason} or an outcome.
// Only the listed tools are reachable from the renderer (PEASY_READ), plus the workflows draft/verify/resume, which run fixed calls.
const PEASY_READ = new Set(['peasy-ai-syntax-help', 'peasy-ai-search-examples', 'peasy-ai-get-context', 'peasy-ai-list-workflows']);
let peasy = null, peasyFail = null;   // peasy: {client, tools, env, key}; peasyFail: {at, reason}
const peasyRuns = new Map();          // slug -> the latest run {dir, projectPath, busy, dead}; each run has its own scratch folder
const peasyAll = new Set();           // every run's entry that still has a folder, so a stop removes them all
function peasyStop() {
  if (peasy) { try { peasy.client.close(); } catch { /* gone */ } peasy = null; }
  for (const r of peasyAll) { try { fs.rmSync(r.dir, { recursive: true, force: true }); } catch { /* temp */ } }
  peasyAll.clear(); peasyRuns.clear(); peasyFail = null;
}
async function peasyConnect(force, quiet) {
  const cfg = PAiDraft.settings({ p: readSettings().p });
  if (cfg.problem) return { unavailable: cfg.problem };
  const key = JSON.stringify([root, cfg.command, cfg.args]);
  if (peasy && peasy.key === key && !peasy.client.exited) return peasy;
  if (peasy) { try { peasy.client.close(); } catch { /* gone */ } peasy = null; }
  if (!force && peasyFail && peasyFail.key === key && Date.now() - peasyFail.at < 10000) return { unavailable: peasyFail.reason };
  const c = await PeasyAI.connect({ command: cfg.command, args: cfg.args, cwd: root, env: PRun.env(childEnvK(await inheritList(quiet))) });   // the filtered environment: credentials the server needs live in ~/.peasyai/settings.json, or are listed in designc.json inheritEnv
  if (c.unavailable) { peasyFail = { at: Date.now(), reason: c.unavailable, key }; return { unavailable: c.unavailable }; }
  peasyFail = null; peasy = { client: c.client, tools: c.tools, env: c.env, key };
  return peasy;
}
async function peasyReady(ask) {
  if (!root) return { unavailable: 'no folder is open' };
  if (!gitTrusted()) {
    if (!ask) return { unavailable: 'this folder is not trusted yet; the first PeasyAI action asks' };
    const cfg = PAiDraft.settings({ p: readSettings().p });
    if (!await ensureTrusted({ button: 'Trust folder and run PeasyAI', title: 'Run PeasyAI for this folder?',
      message: 'PeasyAI is a program on this machine that calls an LLM and runs the P compiler. designc starts it for this folder.',
      detail: `Only trust ${root} if you trust whoever can edit its designc.json.\n\nProgram: ${cfg.command || PAiDraft.DEFAULT_COMMAND} ${(cfg.args || []).join(' ')}`.trim() })) return { unavailable: 'the folder was not trusted' };
  }
  // p.ai in designc.json names the program: the settings approval too. A status check never asks; it just reports not ready.
  const blocked = await gateSettings('peasy', { quiet: !ask, explicit: ask }); if (blocked) return { unavailable: blocked };
  return peasyConnect(false, !ask);
}
const peasyUnavail = r => ({ unavailable: r.unavailable });
handle('peasyai:status', async () => {
  try {
    const r = await peasyReady(false);
    return r.unavailable ? peasyUnavail(r) : { available: true, tools: r.tools.map(t => t.name), server: r.client.serverInfo || null };
  } catch (e) { return { unavailable: String(e.message || e) }; }
});
// A read-only PeasyAI tool (syntax help, example search): {ok, text, data} or {unavailable}.
handle('peasyai:tool', async (name, args) => {
  try {
    if (!PEASY_READ.has(name)) return { error: `${name} is not available from designc` };
    const r = await peasyReady(true); if (r.unavailable) return peasyUnavail(r);
    const x = await r.client.call(name, args && typeof args === 'object' ? args : {}, { timeoutMs: 60000 });
    return { ok: x.ok, text: x.text.slice(0, 60000), data: x.data, error: x.error };
  } catch (e) { return { unavailable: String(e.message || e) }; }
});
const peasyDeps = client => ({ call: (name, args, opts) => client.call(name, args, opts) });
// A run's scratch folder goes when nothing is using it any more: a newer run for the same slug, or a discard, retires it, and it is removed at
// once only when no call is still working in it (an overlapping run keeps its folder until it ends).
function peasyRetire(e) {
  if (!e) return;
  e.dead = true;
  if (!e.busy) { try { fs.rmSync(e.dir, { recursive: true, force: true }); } catch { /* temp */ } peasyAll.delete(e); }
  if (peasyRuns.get(e.slug) === e) peasyRuns.delete(e.slug);
}
// fresh: start a new run with its own unique scratch folder (draft, verify); otherwise continue the slug's latest run (guide).
async function peasyRun(slug, fn, fresh = true) {
  const r = await peasyReady(true); if (r.unavailable) return { status: 'unavailable', reason: r.unavailable };
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(slug))) return { status: 'error', message: 'The folder name is not usable.' };
  let e;
  if (fresh) {
    e = { slug, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'designc-peasyai-')), projectPath: null, busy: 0, dead: false };
    const old = peasyRuns.get(slug); peasyRuns.set(slug, e); peasyAll.add(e); peasyRetire(old);
  } else e = peasyRuns.get(slug) || null;
  if (e) e.busy++;
  try {
    let run;
    try { run = await fn(r.client, e); } catch (x) { return { status: 'error', message: String(x.message || x) }; }
    if (run && run.projectPath) {
      if (e && !e.dead) e.projectPath = run.projectPath;
      try { run.files = e ? scratchFiles(run.projectPath, e.dir) : []; } catch { run.files = []; }
    }
    if (run && !Array.isArray(run.files)) run.files = [];
    return run;
  } finally { if (e) { e.busy--; if (e.dead && !e.busy) { try { fs.rmSync(e.dir, { recursive: true, force: true }); } catch { /* temp */ } peasyAll.delete(e); } } }
}
// Generate a P project from the design doc in a scratch folder and verify it. Writes nothing in the registry.
handle('peasyai:draft', req => peasyRun(req && req.slug, (client, e) => {
  const r = req || {};
  return PAiDraft.draft(peasyDeps(client), { designDoc: String(r.designDoc || ''), machines: Array.isArray(r.machines) ? r.machines.map(String) : [], scratch: e.dir,
    projectName: PAiDraft.slug([r.slug]).replace(/(^|-)(\w)/g, (_m, _a, c) => c.toUpperCase()) || 'PProject', specName: r.specName, testName: r.testName, ensembleSize: Number(r.ensembleSize) || undefined });
}));
// Verify (and let PeasyAI fix) P files already in the registry: the renderer sends them, main stages them in a scratch folder.
handle('peasyai:verify', req => peasyRun(req && req.slug, (client, e) => {
  const files = Array.isArray(req.files) ? req.files : [], dir = e.dir;
  for (const f of files) {
    const parts = String(f && f.path || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length || parts.includes('..') || typeof f.text !== 'string' || !/\.(p|pproj)$/i.test(parts[parts.length - 1])) continue;
    const to = path.join(dir, ...parts); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, f.text);
  }
  return PAiDraft.verify(peasyDeps(client), { projectPath: dir });
}));
handle('peasyai:guide', req => peasyRun(req && req.slug, (client, held) => {
  if (!held || !held.projectPath) return { status: 'error', message: 'There is no run to continue. Draft the P model again.' };
  return PAiDraft.resume(peasyDeps(client), { workflowId: String(req.workflowId || ''), guidance: String(req.guidance || ''), projectPath: held.projectPath });
}, false));
handle('peasyai:discard', slug => { peasyRetire(peasyRuns.get(slug)); return true; });
handle('setup:adc', async () => { const t = await LlmNet.token(); return t.error ? { error: t.error, hint: t.hint } : { ok: true }; });
// The gateway's model list for the agent panel's model picker. The settings are read here, so the renderer sends nothing to fetch from.
handle('llm:models', async () => {
  const j = readSettings(), cur = j.llm || {};
  const own = Llm.provider(cur) === 'openai' && Object.keys(cur).length;
  const gw = own ? cur : (j.llmProviders && j.llmProviders.openai) || null;
  if (!gw) return { models: [] };
  // Opening the picker is not a request to send a key: quiet. The picker shows "Approve this folder's settings" (settings:approve).
  const g = await gateCheck('llm', { key: own ? 'llm' : 'llmProviders.openai', quiet: true }); if (!g.ok) return { error: 'blocked', ...gateErr(g) };
  return LlmNet.gatewayModels(gw, { env: withSecrets(process.env, Setup.envNames({ llm: gw })) });
});
handle('setup:test', async (kind, draft) => {
  const d = draft && typeof draft === 'object' ? draft : {};
  const env = withSecrets(process.env, Setup.envNames({ [kind]: d[kind] }));
  const p = Setup.probe(kind, d, env);
  if (p.error) return p;
  const host = new URL(p.url).host, names = Setup.envNames({ [kind]: d[kind] });
  const saved = readSettings()[kind] || {};
  const known = Setup.hostOf(kind, saved) === host && names.every(n => Setup.envNames({ [kind]: saved }).includes(n));
  // "Known" means the folder's own designc.json already names this host and variable, and that file may be someone else's: it still needs the settings approval.
  if (known) { const blocked = await gateSettings(kind === 'llm' ? 'llm' : 'langfuse', { explicit: true }); if (blocked) return { error: 'Blocked.', hint: blocked }; }
  if (!known) {
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Send', 'Cancel'], defaultId: 1, cancelId: 1,
      message: p.vertex ? `Send a Google access token from gcloud to ${host}?` : `Send the value of ${names.join(' and ')} to ${host}?`,
      detail: p.vertex ? 'Test connection asks gcloud for a short-lived token and sends it to this host. It is not saved anywhere.' : 'Test connection reads the key from your environment and sends it to this host. It is not saved anywhere.' });
    if (r.response !== 0) return { error: 'Cancelled.', hint: 'Nothing was sent.' };
  }
  if (p.vertex) {
    const sec = { ...d.llm, maxTokens: 1 };
    const r = await LlmNet.call(sec, { model: String(sec.model).trim(), messages: [{ role: 'user', content: 'Reply with OK.' }], env, signal: AbortSignal.timeout(30000) });
    if (r.error === 'no_gcloud' || r.error === 'no_adc') return { error: r.error === 'no_gcloud' ? 'gcloud is not installed.' : 'Google credentials are not set up.', hint: r.hint };
    if (r.error === 'http') return Setup.verdict(kind, d, { status: r.status, body: { error: { message: r.message } } });
    if (r.error === 'network' || r.cancelled) return Setup.verdict(kind, d, { network: r.message || 'no answer in 30 seconds' });
    if (r.error) return { error: 'Not ready to test.', hint: 'Check the project, region and model.' };
    return Setup.verdict(kind, d, { status: 200, body: { model: r.model } });
  }
  try {
    const res = await fetch(p.url, { ...p.init, signal: AbortSignal.timeout(15000) });
    return Setup.verdict(kind, d, { status: res.status, body: await res.json().catch(() => ({})) });
  } catch (e) { return Setup.verdict(kind, d, { network: e.name === 'TimeoutError' ? 'no answer in 15 seconds' : e.message }); }
});

// The mockup: scheme (mockup-serve.js): the Mockups view frames generated pages from it. Privileged before ready: standard (so a
// frame gets its own origin) and secure. Nothing else is granted: no fetch, no CORS, no service workers.
protocol.registerSchemesAsPrivileged([{ scheme: 'mockup', privileges: { standard: true, secure: true } }]);
app.whenReady().then(() => {
  protocol.handle('mockup', req => { const r = MockupServe.serve(root, req.url, { registryRead: (key, rel) => fs.readFileSync(confine(regDir(key), rel), 'utf8') }); return new Response(r.body, { status: r.status, headers: r.headers }); });
  loadState(); buildMenu(); createWindow();
  const arg = process.argv.slice(app.isPackaged ? 1 : 2).find(a => !a.startsWith('-'));
  if (arg && fs.existsSync(arg) && fs.statSync(arg).isDirectory()) setRoot(arg);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch(e => { console.error('startup failed', e); dialog.showErrorBox ? dialog.showErrorBox('designc could not start', String((e && e.message) || e)) : null; app.quit(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
