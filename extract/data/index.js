// The data scanner: neutral data facts (docs/data-facts.schema.json) from whatever holds the data model. Adapters are
// registered here; each exports detect(ctx) and scan(ctx) and returns {sources, nodes, edges, unresolved}. The map, touches and
// blast radius read only that shape, never dbt. dbt-manifest and sql-ddl (C7c) are registered here.
//
// ctx: { repo, files: [absolute paths of every file walked], rel(abs) -> repo-relative path (any separator, normalised by the
//        adapter), readText(abs, maxBytes) -> {text, truncated}, cfg: {adapter, roots, manifest} }
const dbtFiles = require('./dbt-files');
const dbtManifest = require('./dbt-manifest');
const sqlDdl = require('./sql-ddl');

// Order is the order `auto` tries them. dbt-manifest is opt-in only: `auto` never picks it (a manifest is an explicit choice).
const ADAPTERS = [dbtFiles, dbtManifest, sqlDdl];
const AUTO = [dbtFiles, sqlDdl];
const NAMES = ['auto', 'dbt-files', 'dbt-manifest', 'sql-ddl', 'off'];
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// designc.json `data`, normalised. A bad value never throws: it falls back to the default and is reported as a problem.
function config(raw) {
  const problems = [], cfg = { adapter: 'auto', roots: [], manifest: '' };
  if (raw == null) return { cfg, problems };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { cfg, problems: ['data must be an object like {"adapter": "auto"}; it was ignored.'] };
  if (raw.adapter != null) { if (NAMES.includes(raw.adapter)) cfg.adapter = raw.adapter; else problems.push(`data.adapter is ${JSON.stringify(raw.adapter)}. Use ${NAMES.join(', ')}; auto is used.`); }
  if (raw.roots != null) {
    if (!Array.isArray(raw.roots) || raw.roots.some(r => typeof r !== 'string')) problems.push('data.roots must be a list of folders inside the codebase, for example ["warehouse"]; it was ignored.');
    else for (const r of raw.roots) { const n = dbtFiles.norm(r); if (!n || n === '.') continue; if (/^([A-Za-z]:|\/)/.test(n) || n.split('/').includes('..')) problems.push(`data.roots: ${r} must be a folder inside the codebase; it was ignored.`); else cfg.roots.push(n); }
  }
  if (raw.manifest != null) { if (typeof raw.manifest === 'string') cfg.manifest = raw.manifest.trim(); else problems.push('data.manifest must be a path; it was ignored.'); }
  return { cfg, problems };
}

const empty = unresolved => ({ sources: [], nodes: [], edges: [], unresolved });
const note = (text, why) => ({ file: 'designc.json', line: 1, text, why });

// `auto` chose dbt: .sql files that declare a table, view or procedure outside every dbt project are not read. Say so once.
const SHOWN = 3;
async function skippedSql(ctx, cfg, sources) {
  let rels; try { rels = await sqlDdl.declaring({ ...ctx, cfg }); } catch { return null; }
  const dirs = sources.map(s => dbtFiles.norm(s.root));
  const out = rels.filter(r => !dirs.some(d => d === '' || d === '.' || r === d || r.startsWith(`${d}/`)));
  if (!out.length) return null;
  const first = out.slice(0, SHOWN).join(', ');
  return { file: out[0], line: 1, text: out[0], why: `${out.length} .sql file${out.length === 1 ? '' : 's'} with CREATE TABLE, VIEW or PROCEDURE sit outside every dbt project and were not read (${first}${out.length > SHOWN ? ', ...' : ''}). ${ctx.hint ? `Choose "Loose SQL files" (sql-ddl) in ${ctx.hint} to read them instead.` : 'Settings > Data scanner > "Loose SQL files" (sql-ddl) reads them instead.'}` };
}

// Data facts for one tree, or null when there is nothing to report (adapter off, or auto found no data model). Never throws.
async function scan(ctx, raw) {
  const { cfg, problems } = config(raw);
  const bad = problems.map(why => note('data', why));
  if (cfg.adapter === 'off') return null;
  const run = async a => {
    try {
      const r = await a.scan({ ...ctx, cfg });
      return { sources: r.sources || [], nodes: r.nodes || [], edges: r.edges || [], unresolved: [...(r.unresolved || []), ...bad] };
    } catch (e) { return empty([...bad, note(a.name, `the ${a.name} adapter failed: ${String(e && e.message || e).split('\n')[0]}`)]); }
  };
  if (cfg.adapter === 'auto') {
    for (const a of AUTO) {
      let hit = false; try { hit = await a.detect({ ...ctx, cfg }); } catch { hit = false; }
      if (!hit) continue;
      const r = await run(a);
      if (a === dbtFiles) { const row = await skippedSql(ctx, cfg, r.sources); if (row) r.unresolved.push(row); }
      return r;
    }
    return bad.length ? empty(bad) : null;
  }
  const a = ADAPTERS.find(x => x.name === cfg.adapter);
  if (!a) return empty([...bad, note(cfg.adapter, `the ${cfg.adapter} adapter is not available in this version of designc`)]);
  let hit = false; try { hit = await a.detect({ ...ctx, cfg }); } catch { hit = false; }
  if (!hit) return empty([...bad, note(cfg.adapter, `data.adapter is ${cfg.adapter} but no ${cfg.adapter === 'dbt-files' ? 'dbt_project.yml' : cfg.adapter === 'dbt-manifest' ? (cfg.manifest ? `readable manifest.json at ${cfg.manifest}` : 'data.manifest path (pick a manifest.json in the data scanner settings)') : 'CREATE TABLE, VIEW or PROCEDURE in a .sql file'} was found${cfg.roots.length ? ` under ${cfg.roots.join(', ')}` : ''}`)]);
  return run(a);
}

// Several repos (designc.json `repos`) scan on their own; one list of facts. The first of two equal ids wins, and says so.
function merge(parts) {
  const list = parts.filter(Boolean);
  if (!list.length) return null;
  const ids = new Set(), nodes = [], unresolved = [];
  for (const p of list) {
    unresolved.push(...p.unresolved);
    for (const n of p.nodes) { if (ids.has(n.id)) unresolved.push({ file: n.evidence.file, line: n.evidence.line, text: n.id, why: 'the same id is defined in another repo; this one is dropped' }); else { ids.add(n.id); nodes.push(n); } }
  }
  const edges = new Map();
  for (const p of list) for (const e of p.edges) if (ids.has(e.from) && ids.has(e.to)) { const k = `${e.from}\u0000${e.to}\u0000${e.kind}`; if (!edges.has(k)) edges.set(k, e); }
  return {
    sources: list.flatMap(p => p.sources).sort((a, b) => cmp(a.root, b.root) || cmp(a.project, b.project)),
    nodes: nodes.sort((a, b) => cmp(a.id, b.id)),
    edges: [...edges.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind)),
    unresolved: unresolved.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.text, b.text) || cmp(a.why, b.why)),
  };
}

module.exports = { ADAPTERS, NAMES, config, scan, merge };
