// The dbt-manifest adapter (opt-in): reads ONE file, the manifest.json that designc.json `data.manifest` names, and nothing else in
// target/. It follows dbt's public manifest schema (v10 to v12: nodes keyed model.<pkg>.<name>, sources, seed. and snapshot. nodes,
// depends_on.nodes, columns, config, test nodes with test_metadata) and maps onto the same neutral data facts as dbt-files.
// `dbt parse` writes a manifest without a warehouse connection. Procedures are not in a manifest: they come from dbt-files.
// Nodes of other packages (dbt_packages) are skipped, like dbt-files skips the folder. Never throws on a bad file.
const files = require('./dbt-files');

const NAME = 'dbt-manifest';
const MAX_BYTES = 400 * 1024 * 1024;       // a big project's manifest is tens of MiB; this is the ceiling
const KNOWN = [10, 12];
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v));
const norm = files.norm;

// Absolute (posix or Windows drive or UNC) paths are used as they are; anything else is relative to the codebase root.
const isAbs = p => /^([A-Za-z]:[\\/]|[\\/]{2}|\/)/.test(p);
const manifestPath = ctx => {
  const m = String((ctx.cfg && ctx.cfg.manifest) || '').trim();
  if (!m) return null;
  if (isAbs(m)) return m;
  const sep = /\\/.test(ctx.repo) && !/\//.test(ctx.repo) ? '\\' : '/';
  return `${String(ctx.repo).replace(/[\\/]+$/, '')}${sep}${m.replace(/[\\/]/g, sep)}`;
};

async function load(ctx) {
  const p = manifestPath(ctx);
  if (!p) return { error: 'data.manifest is empty: pick a manifest.json in the data scanner settings' };
  let r; try { r = await ctx.readText(p, MAX_BYTES); } catch { r = null; }
  if (!r || !r.text) return { error: `the manifest ${p} could not be read (is the path right? it must be a manifest.json, for example from dbt parse)` };
  if (r.truncated) return { error: `the manifest ${p} is larger than ${MAX_BYTES / 1024 / 1024} MiB and was skipped` };
  try { return { doc: JSON.parse(r.text.replace(/^﻿/, '')), path: p }; } catch (e) { return { error: `the manifest ${p} is not valid JSON: ${String(e.message).split('\n')[0]}` }; }
}

async function detect(ctx) {
  if (!ctx.cfg || !ctx.cfg.manifest) return false;
  const l = await load(ctx);
  return !!l.doc;
}

const versionOf = doc => {
  const s = doc && doc.metadata && doc.metadata.dbt_schema_version;
  const m = /manifest\/v(\d+)\.json/i.exec(str(s));
  return { raw: str(s), n: m ? Number(m[1]) : null };
};

// Unique ids: model.pkg.name, model.pkg.name.v2, seed.pkg.name, snapshot.pkg.name, source.pkg.source.table.
const kindOfId = id => { const k = String(id).split('.')[0]; return ['model', 'seed', 'snapshot', 'source'].includes(k) ? k : null; };

async function scan(ctx) {
  const unresolved = [], un = (file, text, why, line = 1) => unresolved.push({ file, line, text: String(text).slice(0, 200), why });
  const l = await load(ctx);
  // The manifest's path inside the codebase when it is there (an absolute path under the repo root is made relative).
  let mfile = norm(String((ctx.cfg && ctx.cfg.manifest) || 'manifest.json'));
  const repoN = norm(String(ctx.repo || '')).toLowerCase();
  if (isAbs(mfile) && repoN && mfile.toLowerCase().startsWith(`${repoN}/`)) mfile = mfile.slice(repoN.length + 1);
  const outside = isAbs(mfile);
  if (!l.doc) { un(mfile, 'manifest', l.error); return { sources: [], nodes: [], edges: [], unresolved }; }
  const doc = l.doc;
  if (!isObj(doc) || !isObj(doc.nodes)) { un(mfile, 'manifest', 'the file has no "nodes" mapping: it does not look like a dbt manifest.json'); return { sources: [], nodes: [], edges: [], unresolved }; }
  const ver = versionOf(doc);
  if (ver.n == null) un(mfile, 'metadata.dbt_schema_version', `the manifest names no schema version (${ver.raw || 'missing'}); read as v12`);
  else if (ver.n < KNOWN[0] || ver.n > KNOWN[1]) un(mfile, 'metadata.dbt_schema_version', `manifest schema v${ver.n} is outside the known v${KNOWN[0]} to v${KNOWN[1]}; it is read the same way and may be incomplete`);

  // The root project: metadata.project_name, else the package that owns most models.
  const meta = isObj(doc.metadata) ? doc.metadata : {};
  let project = str(meta.project_name);
  if (!project) {
    const tally = {};
    for (const n of Object.values(doc.nodes)) if (isObj(n) && n.resource_type === 'model' && n.package_name) tally[n.package_name] = (tally[n.package_name] || 0) + 1;
    project = Object.keys(tally).sort((a, b) => tally[b] - tally[a] || cmp(a, b))[0] || '';
    if (project) un(mfile, 'metadata.project_name', `the manifest names no project; ${project} (most models) is taken as the root project`);
  }
  if (!project) { un(mfile, 'manifest', 'no project name and no models: nothing to read'); return { sources: [], nodes: [], edges: [], unresolved }; }

  // Evidence file: the manifest's original_file_path is relative to the project. Prefix it with the project folder, found
  // beside the manifest (<project>/target/manifest.json) or by a unique path-suffix match in the codebase.
  const rels = (ctx.files || []).map(a => norm(ctx.rel(a)));
  const relSet = new Set(rels);
  const mdir = mfile.includes('/') ? mfile.slice(0, mfile.lastIndexOf('/')) : '';
  // The project folder: the nearest folder above the manifest that holds a dbt_project.yml, else the parent of target/, else its own folder.
  const up = []; for (let d = mdir; ; d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') { up.push(d); if (!d) break; }
  const withProject = up.find(d => relSet.has(d ? `${d}/dbt_project.yml` : 'dbt_project.yml'));
  const guess = outside ? '' : withProject != null ? withProject : /(^|\/)target$/.test(mdir) ? mdir.replace(/\/?target$/, '') : mdir;
  const fileCache = new Map();
  const evFile = p0 => {
    const p = norm(p0 || ''); if (!p) return mfile;
    if (fileCache.has(p)) return fileCache.get(p);
    let out = guess ? `${guess}/${p}` : p;
    if (!relSet.has(out)) {
      const hits = rels.filter(r => r === p || r.endsWith(`/${p}`)).filter(r => !/(^|\/)(dbt_packages|target)\//.test(r));
      if (hits.length === 1) out = hits[0]; else if (relSet.has(p)) out = p;
    }
    fileCache.set(p, out); return out;
  };
  const patchFile = n => { const pp = str(n.patch_path).replace(/^[^:]*:\/\//, ''); return pp ? evFile(pp) : null; };

  const idOf = (uid, n) => `data:${project}.${n.resource_type === 'source' ? `${n.source_name}.${n.name}` : n.name}`;
  const nodes = new Map(), idByUnique = new Map(), versions = new Map(), latestOf = new Map();
  const tests = [];
  const all = Object.entries(doc.nodes).sort((a, b) => cmp(a[0], b[0]));

  for (const [uid, n] of all) {
    if (!isObj(n)) continue;
    if (n.resource_type === 'test') { tests.push([uid, n]); continue; }
    if (!['model', 'seed', 'snapshot'].includes(n.resource_type)) continue;
    if (n.package_name !== project) continue;
    if (n.config && n.config.enabled === false) continue;
    const id = idOf(uid, n);
    idByUnique.set(uid, id);
    if (n.version != null) {
      if (!versions.has(id)) versions.set(id, []);
      versions.get(id).push({ v: str(n.version), file: evFile(n.original_file_path), uid, n });
      if (n.latest_version != null) latestOf.set(id, str(n.latest_version));
    }
  }
  for (const [uid, n] of Object.entries(isObj(doc.sources) ? doc.sources : {}).sort((a, b) => cmp(a[0], b[0]))) {
    if (!isObj(n) || n.package_name !== project) continue;
    idByUnique.set(uid, idOf(uid, { ...n, resource_type: 'source' }));
  }

  // Columns of a node, from the manifest: {name: {name, data_type, description, constraints:[{type,...}]}}.
  const colsOf = (n, label, file) => {
    const out = [], probs = [];
    for (const c of Object.values(isObj(n.columns) ? n.columns : {})) {
      if (!isObj(c) || typeof c.name !== 'string') continue;
      out.push({ name: c.name, type: typeof c.data_type === 'string' ? c.data_type : '', description: str(c.description).trim(), constraints: files.constraintsOf({ constraints: Array.isArray(c.constraints) ? c.constraints : [] }, probs, `${label}.${c.name}`) });
    }
    for (const w of probs) un(file, label, w);
    return out;
  };

  const pending = [];                      // constraints with toRaw, resolved once every node exists
  const hold = (cons, file, label) => { for (const c of cons) if (c.toRaw != null) pending.push({ c, file, label }); };

  const pickLatest = id => {
    const vs = versions.get(id); if (!vs) return null;
    const lv = latestOf.get(id);
    return vs.find(x => x.v === lv) || vs.slice().sort((a, b) => Number(b.v) - Number(a.v))[0];
  };

  for (const [uid, n] of all) {
    if (!idByUnique.has(uid) || !isObj(n)) continue;
    const id = idByUnique.get(uid), lat = versions.has(id) ? pickLatest(id) : null;
    if (lat && lat.uid !== uid) continue;                  // a versioned model is one node: the latest version carries it
    if (nodes.has(id)) { un(evFile(n.original_file_path), n.name, `two manifest nodes map to ${id}; the second is dropped`); continue; }
    const file = evFile(n.original_file_path), kind = n.resource_type;
    const node = { id, kind, name: str(n.name), ...(n.schema ? { schema: str(n.schema) } : {}), description: str(n.description).trim() };
    if (kind === 'model') node.materialized = str(n.config && n.config.materialized) || 'view';
    node.columns = colsOf(n, node.name, file);
    node.evidence = { file, line: 1 };
    const probs = [], cons = files.constraintsOf({ constraints: Array.isArray(n.constraints) ? n.constraints : [] }, probs, node.name);
    for (const w of probs) un(file, node.name, w);
    node.__cons = cons; node.__ptch = patchFile(n);
    const ctr = isObj(n.contract) ? n.contract : isObj(n.config && n.config.contract) ? n.config.contract : null;
    if (kind === 'model' && ctr && typeof ctr.enforced === 'boolean') node.contract = { enforced: ctr.enforced };
    if (lat) { node.latest_version = lat.v; node.versions = versions.get(id).map(x => ({ v: x.v, ...(x.file ? { file: x.file } : {}) })).sort((a, b) => Number(a.v) - Number(b.v)); }
    nodes.set(id, node);
  }
  for (const [uid, s] of Object.entries(isObj(doc.sources) ? doc.sources : {}).sort((a, b) => cmp(a[0], b[0]))) {
    if (!isObj(s) || s.package_name !== project || !idByUnique.has(uid)) continue;
    const id = idByUnique.get(uid), file = evFile(s.original_file_path);
    if (nodes.has(id)) { un(file, s.name, `the source table ${s.source_name}.${s.name} is declared twice; the first is kept`); continue; }
    const node = { id, kind: 'source', name: str(s.name), schema: str(s.schema || s.source_name), description: str(s.description).trim(), columns: colsOf(s, `${s.source_name}.${s.name}`, file), evidence: { file, line: 1 } };
    nodes.set(id, node);
  }

  // Tests: a test node with test_metadata hangs on a column (column_name) or on the model. Singular tests have no metadata and are skipped.
  const byNode = new Map();
  for (const [uid, t] of tests) {
    const md = t.test_metadata; if (!isObj(md) || !md.name) continue;
    const attached = t.attached_node || (Array.isArray(t.depends_on && t.depends_on.nodes) ? t.depends_on.nodes.find(x => /^(model|seed|snapshot|source)\./.test(x)) : null);
    const target = idByUnique.get(attached); if (!target || !nodes.has(target)) continue;
    const kw = isObj(md.kwargs) ? md.kwargs : {};
    const { column_name: kc, model, ...args } = kw;
    const col = t.column_name || kc || null;
    const name = md.namespace ? `${md.namespace}.${md.name}` : md.name;
    const key = `${target}\u0000${col || ''}`;
    if (!byNode.has(key)) byNode.set(key, []);
    byNode.get(key).push({ uid, entry: { [name]: { arguments: args } } });
  }
  for (const node of nodes.values()) {
    const probs = [];
    for (const c of node.columns) {
      const ts = (byNode.get(`${node.id}\u0000${c.name}`) || []).sort((a, b) => cmp(a.uid, b.uid));
      const extra = files.constraintsOf({ data_tests: ts.map(t => t.entry) }, probs, `${node.name}.${c.name}`);
      for (const x of extra) if (!c.constraints.some(y => JSON.stringify(y) === JSON.stringify(x))) c.constraints.push(x);
      hold(c.constraints, node.evidence.file, `${node.name}.${c.name}`);
    }
    const ts = (byNode.get(`${node.id}\u0000`) || []).sort((a, b) => cmp(a.uid, b.uid));
    const cons = [...(node.__cons || [])];
    for (const x of files.constraintsOf({ data_tests: ts.map(t => t.entry) }, probs, node.name)) if (!cons.some(y => JSON.stringify(y) === JSON.stringify(x))) cons.push(x);
    for (const w of probs) un(node.evidence.file, node.name, w);
    if (cons.length) { node.constraints = cons; hold(cons, node.evidence.file, node.name); }
    delete node.__cons; delete node.__ptch;
  }
  for (const k of pending) {
    const t = files.parseTo(k.c.toRaw); delete k.c.toRaw;
    if (t && t.kind === 'ref') {
      const hit = t.pkg && t.pkg !== project ? null : nodes.get(`data:${project}.${t.name}`);
      if (hit) k.c.to = hit.id; else un(k.file, k.label, `relationship target: no model, seed or snapshot named ${t.name} in project ${project}`);
    } else if (t && t.kind === 'source') {
      const hit = nodes.get(`data:${project}.${t.source}.${t.table}`);
      if (hit) k.c.to = hit.id; else un(k.file, k.label, `relationship target: source ${t.source}.${t.table} is not in the manifest`);
    } else un(k.file, k.label, `relationship target: ${(t && t.dynamic) || 'not readable'}`);
  }

  // Edges: depends_on.nodes of every model, seed (none) and snapshot. A source is a `source` edge, anything else a `ref`.
  const edgeMap = new Map();
  for (const [uid, n] of all) {
    const to = idByUnique.get(uid); if (!to || !nodes.has(to) || !isObj(n)) continue;
    if (versions.has(to) && pickLatest(to).uid !== uid) continue;   // edges of the older versions of a model are not drawn
    const deps = Array.isArray(n.depends_on && n.depends_on.nodes) ? n.depends_on.nodes : [];
    for (const d of deps) {
      const k = kindOfId(d); if (!k) continue;
      const from = idByUnique.get(d);
      if (!from) { if (d.split('.')[1] === project) un(evFile(n.original_file_path), d, `${uid} depends on ${d}, which is not in the manifest`); continue; }
      if (from === to || !nodes.has(from)) continue;
      const key = `${from}\u0000${to}`;
      if (!edgeMap.has(key)) edgeMap.set(key, { from, to, kind: k === 'source' ? 'source' : 'ref', evidence: { file: nodes.get(to).evidence.file, line: 1 } });
    }
  }

  return {
    sources: [{ adapter: NAME, root: guess || '.', project, ...(ver.n != null ? { version: `schema v${ver.n}` } : {}) }],
    nodes: [...nodes.values()].sort((a, b) => cmp(a.id, b.id)),
    edges: [...edgeMap.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind)),
    unresolved: unresolved.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.text, b.text) || cmp(a.why, b.why)),
  };
}

module.exports = { name: NAME, detect, scan, manifestPath };
