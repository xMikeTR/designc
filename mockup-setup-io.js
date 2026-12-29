// The I/O half of "Set up real components" (renderer/mockup-setup.js is the pure half). Plain node: path.join and fs only, so it
// behaves the same on Windows. main.js wires these to IPC; tests call them directly. Nothing here runs a command or touches the
// network except checkUrl, which makes two GET requests to the URL the person typed.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { confine, writeAtomic } = require('./paths');
const MockupSetup = require('./renderer/mockup-setup.js');

// An fsx (see mockup-setup.js) over a real folder. Missing things are quiet: [] / null / false.
// confined: every path is resolved through symlinks first and must stay inside the folder (as codebase:read does), else it reads as missing.
function nodeFsx(base, confined) {
  const at = rel => path.join(base, ...String(rel).split('/').filter(Boolean));
  let realBase = null; if (confined) { try { realBase = fs.realpathSync(base); } catch { realBase = null; } }
  const inside = abs => { if (!confined) return true; try { const r = fs.realpathSync(abs); return !!realBase && (r === realBase || r.startsWith(realBase + path.sep)); } catch { return false; } };
  return {
    dirs: rel => { try { return inside(at(rel)) ? fs.readdirSync(at(rel), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort() : []; } catch { return []; } },
    read: rel => { try { return inside(at(rel)) ? fs.readFileSync(at(rel), 'utf8') : null; } catch { return null; } },
    exists: rel => { try { if (!inside(at(rel))) return false; fs.accessSync(at(rel)); return true; } catch { return false; } },
  };
}

// Detect in the codebase folder (absolute string), or in split repos: [{alias, dir}] with absolute folders. Missing folders are skipped.
function detect(where) {
  const entries = (typeof where === 'string' ? [{ alias: '', dir: where }] : Array.isArray(where) ? where : []).filter(e => e && e.dir && fs.existsSync(e.dir));
  if (!entries.length) return { error: 'The codebase folder was not found. Set codebase (or repos) in designc.json (Set up).' };
  return MockupSetup.detectAll(entries.map(e => ({ alias: e.alias || '', fsx: nodeFsx(e.dir) })));
}

// The kit's three preview files from a folder the person chose: {dir, files: {name: text}} or {error}.
function readKit(folder) {
  const fsx = nodeFsx(folder), sub = MockupSetup.kitSource(fsx);
  if (sub == null) return { error: `${folder} does not hold the preview page (${MockupSetup.KIT_FILES.join(', ')}). Choose the unzipped ui-contract-kit folder, its ui-contract/preview folder, or a Factory checkout.` };
  const files = {};
  for (const f of MockupSetup.KIT_FILES) {
    files[f] = fsx.read(sub ? `${sub}/${f}` : f);
    if (typeof files[f] !== 'string') return { error: `Could not read ${f} in ${folder}. Check the file is there and readable, then choose the folder again.` };
  }
  return { dir: folder, files };
}

// The one write into the codebase: only the paths MockupSetup.writable names, confined to the codebase folder. Called only from a
// person's Approve on a card.
async function writeCodebase(codeDir, rel, text) {
  if (!codeDir) throw new Error('No codebase is configured');
  if (typeof text !== 'string') throw new Error('The file text must be a string.');
  if (!MockupSetup.writable(rel)) throw new Error(`${rel} is not a file the preview setup may write.`);
  const abs = confine(codeDir, rel);
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await writeAtomic(abs, String(text));
  return true;
}

// GET one URL: {status, type, acao, body?} or {error}. Origin null is what the sandboxed frame sends.
function get(url, headers = {}, wantBody = false, timeout = 5000) {
  return new Promise(resolve => {
    let u; try { u = new URL(url); } catch { return resolve({ error: 'not a URL' }); }
    if (!/^https?:$/.test(u.protocol)) return resolve({ error: 'not an http(s) URL' });
    const req = (u.protocol === 'https:' ? https : http).request(u, { method: 'GET', headers: { accept: '*/*', ...headers }, timeout }, res => {
      const chunks = []; let n = 0;
      res.on('data', c => { if (wantBody && n < 200000) { chunks.push(c); n += c.length; } else res.destroy(); });
      const done = () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), acao: res.headers['access-control-allow-origin'], body: Buffer.concat(chunks).toString('utf8') });
      res.on('end', done); res.on('close', done);
    });
    req.on('timeout', () => { req.destroy(new Error('timed out')); });
    req.on('error', e => resolve({ error: e.code ? `${e.code}` : e.message }));
    req.end();
  });
}

// "Check it": the page answers, and its script loads with Origin: null (the sandbox's origin), as the frame will ask.
async function checkUrl(url) {
  const page = await get(url, {}, true);
  const seen = { error: page.error, status: page.status, type: page.type };
  if (!page.error && page.status === 200 && /html/i.test(page.type)) {
    const target = MockupSetup.pickModule(MockupSetup.moduleScripts(page.body), url);
    if (target) {
      const mod = target ? await get(target, { origin: 'null' }) : { error: 'bad script URL' };
      seen.moduleStatus = mod.status;
      if (mod.error) seen.error = mod.error;
      else if (mod.status === 200) seen.cors = mod.acao === 'null' || mod.acao === '*' ? 'ok' : 'missing';
    } else seen.cors = 'unknown';
  }
  return { ...MockupSetup.verdict(seen), seen: { status: seen.status, moduleStatus: seen.moduleStatus, cors: seen.cors } };
}

// The names a component library exports (U6). `where` is detect's folders, `appAt` the app's path (alias/dir, as the checklist has it), `lib` {name, dir?,
// repo?}: a workspace package has its folder, any other is looked up in node_modules from the app up to the repo root. Reads the package's types (or
// its entry) and follows `export * from './x'` a few levels. Reads only. {names, entry, files} or {error}.
const EXTS = ['', '.d.ts', '.ts', '.tsx', '/index.d.ts', '/index.ts', '/index.tsx', '.js', '/index.js'];
function entryCandidates(pkg) {
  const dot = pkg.exports && typeof pkg.exports === 'object' ? (pkg.exports['.'] !== undefined ? pkg.exports['.'] : pkg.exports) : pkg.exports;
  const fromExports = typeof dot === 'string' ? [dot] : dot && typeof dot === 'object' ? [dot.types, dot.import, dot.default].map(v => (typeof v === 'string' ? v : v && (v.types || v.default))) : [];
  return [pkg.types, pkg.typings, ...fromExports, pkg.module, pkg.main, 'index.d.ts', 'src/index.ts', 'src/index.tsx', 'index.ts', 'index.js'].filter(x => typeof x === 'string').map(x => x.replace(/^\.\//, ''));
}
function libraryExports(where, appAt, lib) {
  const entries = (Array.isArray(where) ? where : []).filter(e => e && e.dir && fs.existsSync(e.dir));
  const parts = String(appAt || '').split('/').filter(Boolean), alias = entries.some(e => e.alias && e.alias === parts[0]) ? parts[0] : '';
  const entry = entries.find(e => (e.alias || '') === alias); if (!entry) return { error: 'The codebase folder was not found.' };
  const fsx = nodeFsx(entry.dir, true), appDir = parts.slice(alias ? 1 : 0).join('/');
  if (!lib || typeof lib.name !== 'string' || !lib.name) return { error: 'No library was chosen.' };
  let root = null;
  if (typeof lib.dir === 'string' && lib.dir && !lib.dir.includes('..') && fsx.exists(`${lib.dir}/package.json`)) root = lib.dir;
  for (let d = appDir; root == null; d = d.split('/').slice(0, -1).join('/')) {
    const at = `${d ? `${d}/` : ''}node_modules/${lib.name}`;
    if (fsx.exists(`${at}/package.json`)) root = at;
    if (!d) break;
  }
  if (root == null) return { error: `${lib.name} is not installed: no node_modules/${lib.name} from the app up to the repo root. Run the package install in the app, then Check again.` };
  let pkg = {}; try { pkg = JSON.parse(fsx.read(`${root}/package.json`)) || {}; } catch { /* a package.json that does not parse: the fallbacks below */ }
  const norm = p => { const o = []; for (const x of p.split('/')) { if (x === '..') o.pop(); else if (x && x !== '.') o.push(x); } return o.join('/'); };
  // TypeScript writes the compiled name in an import ('./forms.js' for forms.ts / forms.tsx / forms.d.ts): try the name without that extension first.
  const resolve = (base, spec) => {
    const bare = spec.replace(/\.(?:m?js|jsx)$/, '');
    for (const sp of bare === spec ? [spec] : [bare, spec]) for (const e of EXTS) { const f = norm(`${base}/${sp}`) + e; if (/\.(?:d\.ts|tsx?|jsx?)$/.test(f) && fsx.read(f) != null) return f; }
    return null;
  };
  const first = entryCandidates(pkg).map(c => resolve(root, c)).find(Boolean);
  if (!first) return { error: `Could not find the entry file of ${lib.name} (its package.json has no types or main that exists).` };
  // A name that two different `export *` sources both bring in, with no explicit export of its own, is ambiguous in TypeScript: left out.
  const seen = new Set(), done = new Map();
  const namesOf = (f, depth) => {
    if (done.has(f)) return done.get(f);
    if (seen.has(f) || seen.size >= 60) return new Set();
    seen.add(f);
    const r = MockupSetup.exportNames(fsx.read(f) || ''), own = new Set(r.names), from = new Map();
    if (depth < 4) for (const st of r.stars) { const t = resolve(f.split('/').slice(0, -1).join('/'), st); if (t) for (const n of namesOf(t, depth + 1)) from.set(n, new Set([...(from.get(n) || []), t])); }
    const out = new Set(own);
    for (const [n, srcs] of from) if (!own.has(n) && srcs.size === 1) out.add(n);
    done.set(f, out); return out;
  };
  const names = namesOf(first, 0);
  return { names: [...names].sort(), entry: first, files: seen.size };
}

module.exports = { libraryExports, nodeFsx, detect, readKit, writeCodebase, checkUrl };
