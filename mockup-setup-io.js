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
function nodeFsx(base) {
  const at = rel => path.join(base, ...String(rel).split('/').filter(Boolean));
  return {
    dirs: rel => { try { return fs.readdirSync(at(rel), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch { return []; } },
    read: rel => { try { return fs.readFileSync(at(rel), 'utf8'); } catch { return null; } },
    exists: rel => { try { fs.accessSync(at(rel)); return true; } catch { return false; } },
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

module.exports = { nodeFsx, detect, readKit, writeCodebase, checkUrl };
