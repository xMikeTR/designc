// The dbt-files adapter: reads a dbt project from its files and nothing else. It needs no dbt install, no warehouse connection
// and no target/ folder; it follows dbt's documented project conventions (dbt_project.yml, property files, ref/source calls)
// and reports neutral data facts (docs/data-facts.schema.json). Jinja is not rendered: refs are found by pattern, and a
// dynamic one goes to `unresolved`. Nothing here throws on bad input: a file that cannot be read becomes an unresolved item.
const path = require('path');
const yaml = require('js-yaml');
const Sql = require('./dbt-sql');

const NAME = 'dbt-files';
const MAX_BYTES = 1024 * 1024;        // a property or SQL file larger than this is skipped and reported
const MAX_FILES = 20000;              // files read in one scan
const SEEDS_HEAD = 64 * 1024;         // a seed's header line is read from its first bytes only
const SKIP_SEGMENTS = new Set(['dbt_packages', 'dbt_modules', 'node_modules', 'target', 'logs', '.git']);
const NOT_PROPERTIES = new Set(['dbt_project.yml', 'dbt_project.yaml', 'packages.yml', 'dependencies.yml', 'profiles.yml', 'selectors.yml']);
const CATS = [['model', 'model-paths', 'source-paths', ['models']], ['seed', 'seed-paths', 'data-paths', ['seeds']],
  ['snapshot', 'snapshot-paths', null, ['snapshots']], ['macro', 'macro-paths', null, ['macros']], ['test', 'test-paths', null, ['tests']]];

const norm = p => String(p).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '');
const dirOf = rel => { const i = rel.lastIndexOf('/'); return i < 0 ? '' : rel.slice(0, i); };
const baseOf = rel => rel.slice(rel.lastIndexOf('/') + 1);
const stem = rel => baseOf(rel).replace(/\.[^.]+$/, '');
const extOf = rel => { const m = /\.([^./]+)$/.exec(rel); return m ? m[1].toLowerCase() : ''; };
const under = (rel, dir) => dir === '' || rel === dir || rel.startsWith(dir + '/');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v));
const firstLine = e => String(e && e.message || e).split('\n')[0];

function loadYaml(text) {
  try { return { doc: yaml.load(text.replace(/^﻿/, ''), { json: true }) }; } catch (e) { return { error: firstLine(e) }; }
}

// The 1-based line where `- name: <name>` appears at or after `from`; `from` itself when it cannot be found.
function nameLine(lines, name, from = 1) {
  const esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^\\s*(?:-\\s+)?name:\\s*['"]?${esc}['"]?\\s*(?:#.*)?$`);
  for (let i = Math.max(0, from - 1); i < lines.length; i++) if (re.test(lines[i])) return i + 1;
  return from;
}

// ---- configuration from dbt_project.yml's models:/seeds:/snapshots: tree, by folder -------------------------------------
function treeConfig(tree, project, folders, name) {
  const out = {};
  let node = isObj(tree) ? tree[project] : null;
  const take = n => {
    for (const k of ['materialized', 'schema']) for (const key of [k, `+${k}`]) if (typeof n[key] === 'string' && !n[key].includes('{{')) out[k] = n[key];
  };
  if (!isObj(node)) return out;
  take(node);
  for (const f of [...folders, name]) { node = isObj(node) && isObj(node[f]) ? node[f] : null; if (!node) break; take(node); }
  return out;
}

// ---- tests and constraints ----------------------------------------------------------------------------------------------
const BUILTIN = new Set(['not_null', 'unique', 'accepted_values', 'relationships']);
const CONTRACT_KINDS = { not_null: 'not_null', unique: 'unique', primary_key: 'primary_key', foreign_key: 'relationships', check: 'custom', custom: 'custom' };

// {name, args} of one tests:/data_tests: entry, in the short form, the map form, the dbt 1.10 `arguments` form and the
// `test_name` form.
function testOf(t) {
  if (typeof t === 'string') return { name: t.trim(), args: {} };
  if (!isObj(t)) return null;
  if (typeof t.test_name === 'string') { const { test_name, name, config, description, arguments: a, ...rest } = t; return { name: test_name, args: { ...rest, ...(isObj(a) ? a : {}) } }; }
  const keys = Object.keys(t); if (!keys.length) return null;
  const name = keys[0], body = t[name];
  if (!isObj(body)) return { name, args: {} };
  const { arguments: a, config, ...rest } = body;
  return { name, args: { ...rest, ...(isObj(a) ? a : {}) } };
}
const bare = n => String(n).split('.').pop();

// `to` text such as ref('x') or source('s','t'): parsed with the same call reader the SQL uses.
function parseTo(text) {
  const s = str(text).trim();
  if (!s) return null;
  const calls = Sql.findCalls(s, { jinjaOnly: false, names: ['ref', 'source'] });
  return calls.length === 1 && calls[0].index === 0 ? Sql.target(calls[0]) : { dynamic: 'the target is not a ref() or source() call' };
}

// Constraints from one column's or model's `constraints:` plus `tests:` / `data_tests:`. `to` stays as `toRaw` until every node
// exists (the relationship may point at a model defined later); `problems` collects what could not be read.
function constraintsOf(entry, problems, ownerLabel) {
  const out = [];
  const push = c => { if (!out.some(x => JSON.stringify(x) === JSON.stringify(c))) out.push(c); };
  for (const c of Array.isArray(entry.constraints) ? entry.constraints : []) {
    if (!isObj(c) || !CONTRACT_KINDS[c.type]) { problems.push(`${ownerLabel}: unknown constraint ${JSON.stringify(c && c.type)}`); continue; }
    const kind = CONTRACT_KINDS[c.type], o = { kind };
    if (kind === 'custom') { o.test = c.type; if (typeof c.expression === 'string') o.expression = c.expression; }
    if (kind === 'relationships') {
      if (typeof c.to === 'string') o.toRaw = c.to; else if (typeof c.expression === 'string') o.expression = c.expression;
      const f = Array.isArray(c.to_columns) ? c.to_columns[0] : null; if (typeof f === 'string') o.field = f;
    }
    if (Array.isArray(c.columns) && c.columns.every(x => typeof x === 'string') && c.columns.length) o.columns = c.columns;
    push(o);
  }
  const tests = [...(Array.isArray(entry.tests) ? entry.tests : []), ...(Array.isArray(entry.data_tests) ? entry.data_tests : [])];
  for (const raw of tests) {
    const t = testOf(raw);
    if (!t || !t.name) { problems.push(`${ownerLabel}: a test entry could not be read`); continue; }
    const b = bare(t.name);
    if (t.name === b && BUILTIN.has(b) || t.name === `dbt.${b}` && BUILTIN.has(b)) {
      if (b === 'not_null' || b === 'unique') push({ kind: b });
      else if (b === 'accepted_values') {
        if (Array.isArray(t.args.values)) push({ kind: b, values: t.args.values.map(String) });
        else { problems.push(`${ownerLabel}: accepted_values has no literal list of values`); push({ kind: b, values: [] }); }
      } else {
        const o = { kind: 'relationships' };
        if (typeof t.args.to === 'string') o.toRaw = t.args.to;
        if (typeof t.args.field === 'string') o.field = t.args.field;
        push(o);
      }
    } else push({ kind: 'custom', test: t.name });
  }
  return out;
}

// ---- the adapter ------------------------------------------------------------------------------------------------------------
function discover(entries, roots) {
  const projects = [];
  for (const e of entries) {
    if (baseOf(e.rel) !== 'dbt_project.yml') continue;
    const dir = dirOf(e.rel);
    if (dir.split('/').some(s => SKIP_SEGMENTS.has(s))) continue;
    if (roots.length && !roots.some(r => under(dir, r))) continue;
    projects.push({ dir, file: e.rel, abs: e.abs });
  }
  return projects;
}
const rootsOf = ctx => ((ctx.cfg && ctx.cfg.roots) || []).map(norm).filter(Boolean);
const entriesOf = ctx => (ctx.files || []).map(abs => ({ abs, rel: norm(ctx.rel(abs)) })).filter(e => /\.(sql|py|ya?ml|csv)$/i.test(e.rel)).sort((a, b) => cmp(a.rel, b.rel));

function detect(ctx) { return discover(entriesOf(ctx), rootsOf(ctx)).length > 0; }

async function scan(ctx) {
  const entries = entriesOf(ctx);
  const unresolved = [], nodes = new Map(), edgeMap = new Map(), sourcesOut = [];
  const unres = (file, line, text, why) => unresolved.push({ file, line: line || 1, text: String(text).slice(0, 200), why });
  let budget = MAX_FILES;
  const readFile = async (e, max = MAX_BYTES) => {
    if (budget-- <= 0) { if (budget === -1) unres(e.rel, 1, e.rel, `more than ${MAX_FILES} data files: the rest are not read`); return null; }
    let r; try { r = await ctx.readText(e.abs, max); } catch (err) { r = null; }
    if (!r) { unres(e.rel, 1, e.rel, 'the file could not be read'); return null; }
    if (r.truncated && max === MAX_BYTES) { unres(e.rel, 1, e.rel, `the file is larger than ${MAX_BYTES / 1024 / 1024} MiB and was skipped`); return null; }
    return { text: r.text.replace(/^﻿/, ''), truncated: r.truncated };
  };

  // 1. Projects, innermost folder wins a file.
  const found = discover(entries, rootsOf(ctx)), projects = [], names = new Set();
  for (const p of found) {
    const f = await readFile({ rel: p.file, abs: p.abs }); if (!f) continue;
    const { doc, error } = loadYaml(f.text);
    if (error || !isObj(doc)) { unres(p.file, 1, 'dbt_project.yml', error ? `not valid YAML: ${error}` : 'dbt_project.yml is empty or not a mapping'); continue; }
    if (typeof doc.name !== 'string' || !doc.name.trim()) { unres(p.file, 1, 'name', 'dbt_project.yml has no name: the project is skipped'); continue; }
    if (names.has(doc.name)) { unres(p.file, 1, doc.name, `a second dbt project is named ${doc.name}: it is skipped`); continue; }
    names.add(doc.name);
    const pathsOf = ([cat, key, legacy, dflt]) => {
      const v = doc[key] != null ? doc[key] : legacy && doc[legacy] != null ? doc[legacy] : dflt;
      return (Array.isArray(v) ? v : [v]).filter(x => typeof x === 'string').map(norm).filter(x => x && x !== '.');
    };
    const paths = Object.fromEntries(CATS.map(c => [c[0], pathsOf(c)]));
    const skipDirs = new Set(['dbt_packages', 'target', 'logs', ...[doc['target-path'], doc['packages-install-path'], doc['log-path'], ...(Array.isArray(doc['clean-targets']) ? doc['clean-targets'] : [])].filter(x => typeof x === 'string').map(norm)]);
    projects.push({ name: doc.name.trim(), dir: p.dir, file: p.file, doc, paths, skipDirs, version: doc.version != null ? str(doc.version) : '' });
  }
  const owner = rel => projects.filter(p => under(rel, p.dir)).sort((a, b) => b.dir.length - a.dir.length)[0];
  const classify = (p, rel) => {
    const inside = p.dir ? rel.slice(p.dir.length + 1) : rel, segs = inside.split('/');
    if (p.skipDirs.has(segs[0]) || segs.slice(0, -1).some(s => SKIP_SEGMENTS.has(s) && s !== 'target' && s !== 'logs')) return null;
    for (const [cat] of CATS) for (const root of p.paths[cat]) if (under(inside, root)) return { cat, root, inside, folders: inside.slice(root.length + 1).split('/').slice(0, -1) };
    return null;
  };
  const files = new Map(projects.map(p => [p.name, { project: p, model: [], seed: [], snapshot: [], macro: [], test: [], props: [] }]));
  for (const e of entries) {
    const p = owner(e.rel); if (!p) continue;
    const c = classify(p, e.rel); if (!c) continue;
    const bucket = files.get(p.name), ext = extOf(e.rel);
    const item = { ...e, ...c };
    if (ext === 'yml' || ext === 'yaml') { if (!NOT_PROPERTIES.has(baseOf(e.rel))) bucket.props.push(item); }
    else if (c.cat === 'seed' && ext === 'csv') bucket.seed.push(item);
    else if ((ext === 'sql' || (ext === 'py' && c.cat === 'model')) && c.cat !== 'test') bucket[c.cat].push(item);
  }

  // 2. Per project: property files, then nodes.
  const refsToResolve = [];            // {from(id), project, call-target, file, line, text, kind}
  const colConstraints = [];           // constraints holding a toRaw, resolved once every node exists
  const procBodies = [];               // {id, project, body refs}
  const addNode = (n) => {
    let id = n.id;
    if (nodes.has(id)) { if (n.kind === 'procedure') id = `${id}~procedure`; else { unres(n.evidence.file, n.evidence.line, n.name, `two nodes are named ${n.id}; the second is kept apart`); id = `${id}~${n.kind}`; } }
    n.id = id; nodes.set(id, n); return n;
  };
  const mergeEntries = list => {
    const out = { description: '', config: {}, columns: [], constraints: [], tests: [], data_tests: [], versions: null, latest_version: null, raw: [] };
    for (const e of list) {
      if (!out.description && typeof e.description === 'string') out.description = e.description.trim();
      if (isObj(e.config)) out.config = { ...e.config, ...out.config };
      if (Array.isArray(e.columns)) for (const c of e.columns) if (isObj(c) && typeof c.name === 'string') { const i = out.columns.findIndex(x => x.name === c.name); if (i < 0) out.columns.push({ ...c }); else out.columns[i] = { ...c, ...out.columns[i], tests: [...(out.columns[i].tests || []), ...(c.tests || [])], data_tests: [...(out.columns[i].data_tests || []), ...(c.data_tests || [])] }; }
      for (const k of ['constraints', 'tests', 'data_tests']) if (Array.isArray(e[k])) out[k].push(...e[k]);
      if (!out.versions && Array.isArray(e.versions)) out.versions = e.versions;
      if (out.latest_version == null && e.latest_version != null) out.latest_version = e.latest_version;
      for (const k of ['materialized', 'schema']) if (out.config[k] == null && typeof e[k] === 'string') out.config[k] = e[k];
      out.raw.push(e);
    }
    return out;
  };
  const columnsOf = (merged, label, file, line, extra = []) => {
    const problems = [], cols = [];
    const all = [...merged.columns];
    for (const n of extra) if (!all.some(c => c.name === n)) all.push({ name: n });
    for (const c of all) {
      const col = { name: c.name, type: typeof c.data_type === 'string' ? c.data_type : '', description: typeof c.description === 'string' ? c.description.trim() : '', constraints: constraintsOf(c, problems, `${label}.${c.name}`) };
      cols.push(col);
    }
    for (const why of problems) unres(file, line, label, why);
    return cols;
  };
  const pushConstraintRefs = (owner, cons, project, file, line) => { for (const c of cons) if (c.toRaw != null) colConstraints.push({ c, project, file, line, label: owner }); };

  const sourceLookup = new Map();      // project -> Map('src.table' -> node)
  const nameLookup = new Map();        // project -> Map(name -> node) for models, seeds, snapshots
  for (const [pname, b] of files) { sourceLookup.set(pname, new Map()); nameLookup.set(pname, new Map()); }

  for (const [pname, b] of [...files].sort((x, y) => cmp(x[0], y[0]))) {
    const { project } = b, names = nameLookup.get(pname), srcs = sourceLookup.get(pname);
    const ev = (file, line) => ({ file, line: line || 1 });
    const prop = { models: new Map(), seeds: new Map(), snapshots: new Map(), sources: [] };
    const texts = new Map();

    for (const f of b.props) {
      const r = await readFile(f); if (!r) continue;
      const { doc, error } = loadYaml(r.text);
      if (error) { unres(f.rel, 1, baseOf(f.rel), `not valid YAML: ${error}`); continue; }
      if (!isObj(doc) || !['models', 'sources', 'seeds', 'snapshots'].some(k => k in doc)) continue;
      const lines = r.text.split(/\r?\n/); texts.set(f.rel, lines);
      for (const key of ['models', 'seeds', 'snapshots']) {
        if (doc[key] == null) continue;
        if (!Array.isArray(doc[key])) { unres(f.rel, 1, key, `${key}: is not a list`); continue; }
        let cursor = 1;
        for (const e of doc[key]) {
          if (!isObj(e) || typeof e.name !== 'string' || !e.name) { unres(f.rel, cursor, key, `an entry under ${key}: has no name`); continue; }
          const line = nameLine(lines, e.name, cursor); cursor = line;
          if (!prop[key].has(e.name)) prop[key].set(e.name, []);
          prop[key].get(e.name).push({ ...e, __file: f.rel, __line: line });
        }
      }
      if (doc.sources != null) {
        if (!Array.isArray(doc.sources)) { unres(f.rel, 1, 'sources', 'sources: is not a list'); continue; }
        let cursor = 1;
        for (const s of doc.sources) {
          if (!isObj(s) || typeof s.name !== 'string' || !s.name) { unres(f.rel, cursor, 'sources', 'a source has no name'); continue; }
          cursor = nameLine(lines, s.name, cursor);
          const tables = Array.isArray(s.tables) ? s.tables : [];
          let tc = cursor;
          for (const t of tables) {
            if (!isObj(t) || typeof t.name !== 'string' || !t.name) { unres(f.rel, cursor, s.name, `a table of source ${s.name} has no name`); continue; }
            tc = nameLine(lines, t.name, tc);
            prop.sources.push({ source: s, table: t, file: f.rel, line: tc });
          }
        }
      }
    }

    // Sources
    for (const { source: s, table: t, file, line } of prop.sources) {
      const id = `data:${pname}.${s.name}.${t.name}`;
      if (srcs.has(`${s.name}.${t.name}`)) { unres(file, line, `${s.name}.${t.name}`, 'the source table is declared twice; the first is kept'); continue; }
      const merged = mergeEntries([t]);
      const n = addNode({ id, kind: 'source', name: t.name, schema: str(s.schema || s.name), description: merged.description, columns: columnsOf(merged, `${s.name}.${t.name}`, file, line), evidence: ev(file, line) });
      const cons = constraintsOf(t, [], '').filter(c => c.kind); if (cons.length) n.constraints = cons;
      for (const c of n.columns) pushConstraintRefs(`${s.name}.${t.name}.${c.name}`, c.constraints, pname, file, line);
      if (n.constraints) pushConstraintRefs(`${s.name}.${t.name}`, n.constraints, pname, file, line);
      srcs.set(`${s.name}.${t.name}`, n);
    }

    // Models: versions map a file to its model
    const versionFiles = new Map(); // file stem -> {name, v}
    for (const [name, list] of prop.models) {
      const m = mergeEntries(list);
      if (m.versions) for (const v of m.versions) if (isObj(v) && v.v != null) versionFiles.set(typeof v.defined_in === 'string' ? v.defined_in : `${name}_v${v.v}`, { name, v: str(v.v) });
    }
    const modelFiles = new Map(); // model name -> [{item, v}]
    for (const f of b.model) {
      const st = stem(f.rel), vf = versionFiles.get(st);
      const name = vf ? vf.name : st;
      if (!modelFiles.has(name)) modelFiles.set(name, []);
      modelFiles.get(name).push({ item: f, v: vf ? vf.v : null });
    }
    for (const name of prop.models.keys()) if (!modelFiles.has(name)) modelFiles.set(name, []);
    const fileOf = new Map(); // node id -> [{rel, text, v}]

    for (const [name, fl] of [...modelFiles].sort((a, b2) => cmp(a[0], b2[0]))) {
      const list = prop.models.get(name) || [], m = mergeEntries(list);
      const vers = m.versions ? m.versions.filter(v => isObj(v) && v.v != null) : [];
      const latest = vers.length ? str(m.latest_version != null ? m.latest_version : vers.map(v => v.v).sort((a, b2) => Number(b2) - Number(a))[0]) : null;
      const sorted = fl.sort((a, b2) => cmp(a.item.rel, b2.item.rel));
      const main = sorted.find(x => x.item && stem(x.item.rel) === name) || sorted.find(x => x.v === latest) || sorted[0];
      const texts2 = [];
      for (const x of sorted) { const r = await readFile(x.item); if (r) texts2.push({ rel: x.item.rel, text: r.text, v: x.v, item: x.item }); }
      // config: SQL config() > property file > dbt_project.yml tree
      const mainItem = main && main.item;
      const treeCfg = mainItem ? treeConfig(project.doc.models, pname, mainItem.folders, name) : treeConfig(project.doc.models, pname, [], name);
      const sqlCfg = {}; let contract = isObj(m.config.contract) && typeof m.config.contract.enforced === 'boolean' ? m.config.contract.enforced : null;
      for (const t of texts2) {
        if (mainItem && t.item !== mainItem) continue;     // a versioned model's other files do not set the model's config
        const clean = Sql.stripJinjaNoise(t.text);
        for (const call of Sql.findCalls(clean, { jinjaOnly: extOf(t.item.rel) !== 'py', names: ['config'] })) {
          for (const k of ['materialized', 'schema']) { const v = Sql.configValue(call.kwargs[k]); if (typeof v === 'string') sqlCfg[k] = v; }
          if (call.kwargs.contract) { const mm = /['"]enforced['"]\s*:\s*(true|false)/i.exec(call.kwargs.contract); if (mm) contract = mm[1].toLowerCase() === 'true'; }
        }
      }
      const materialized = sqlCfg.materialized || (typeof m.config.materialized === 'string' ? m.config.materialized : '') || treeCfg.materialized || 'view';
      const schema = sqlCfg.schema || (typeof m.config.schema === 'string' ? m.config.schema : '') || treeCfg.schema || '';
      // columns: the model's own, then the latest version's, which may exclude some
      let colSrc = m;
      if (vers.length) {
        const lv = vers.find(v => str(v.v) === latest);
        if (lv && Array.isArray(lv.columns)) {
          const own = lv.columns.filter(c => isObj(c) && typeof c.name === 'string'), inc = lv.columns.find(c => isObj(c) && 'include' in c && !('name' in c));
          let cols = m.columns.slice();
          if (inc) { const ex = Array.isArray(inc.exclude) ? inc.exclude : []; const incl = Array.isArray(inc.include) ? inc.include : null; cols = cols.filter(c => !ex.includes(c.name) && (!incl || incl.includes(c.name))); }
          for (const c of own) { const i = cols.findIndex(x => x.name === c.name); if (i < 0) cols.push(c); else cols[i] = { ...cols[i], ...c }; }
          colSrc = { ...m, columns: cols };
        }
      }
      const evidenceFile = mainItem ? mainItem.rel : (list[0] ? list[0].__file : '');
      const evidenceLine = mainItem ? 1 : (list[0] ? list[0].__line : 1);
      if (!mainItem) unres(evidenceFile, evidenceLine, name, `properties for model ${name} but no .sql or .py file defines it`);
      const label = name;
      const n = addNode({ id: `data:${pname}.${name}`, kind: 'model', name, ...(schema ? { schema } : {}), description: m.description, materialized,
        columns: columnsOf(colSrc, label, evidenceFile, evidenceLine), evidence: ev(evidenceFile, evidenceLine) });
      const probs = [], cons = constraintsOf({ constraints: m.constraints, tests: m.tests, data_tests: m.data_tests }, probs, label);
      for (const w of probs) unres(evidenceFile, evidenceLine, label, w);
      if (cons.length) n.constraints = cons;
      if (contract != null) n.contract = { enforced: contract };
      if (vers.length) { n.latest_version = latest; n.versions = vers.map(v => { const t = texts2.find(x => x.v === str(v.v)) || texts2.find(x => str(v.v) === latest && stem(x.rel) === name); return { v: str(v.v), ...(t ? { file: t.rel } : {}) }; }).sort((a, b2) => Number(a.v) - Number(b2.v)); }
      for (const c of n.columns) pushConstraintRefs(`${label}.${c.name}`, c.constraints, pname, evidenceFile, evidenceLine);
      if (n.constraints) pushConstraintRefs(label, n.constraints, pname, evidenceFile, evidenceLine);
      names.set(name.toLowerCase(), n); names.set(name, n);
      fileOf.set(n.id, texts2);
    }

    // Seeds
    const seedFiles = new Map(b.seed.map(f => [stem(f.rel), f]));
    for (const name of new Set([...seedFiles.keys(), ...prop.seeds.keys()])) {
      const list = prop.seeds.get(name) || [], m = mergeEntries(list), f = seedFiles.get(name);
      let header = [];
      if (f) {
        const r = await readFile(f, SEEDS_HEAD);
        if (r) { const first = r.text.split(/\r?\n/)[0]; header = first.split(',').map(x => x.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean); }
      }
      const treeCfg = treeConfig(project.doc.seeds, pname, f ? f.folders : [], name);
      const schema = (typeof m.config.schema === 'string' ? m.config.schema : '') || treeCfg.schema || '';
      const file = f ? f.rel : list[0].__file, line = f ? 1 : list[0].__line;
      if (!f) unres(file, line, name, `properties for seed ${name} but no .csv file in a seed path`);
      const n = addNode({ id: `data:${pname}.${name}`, kind: 'seed', name, ...(schema ? { schema } : {}), description: m.description, columns: columnsOf(m, name, file, line, header), evidence: ev(file, line) });
      for (const c of n.columns) pushConstraintRefs(`${name}.${c.name}`, c.constraints, pname, file, line);
      names.set(name.toLowerCase(), n); names.set(name, n);
    }

    // Snapshots: {% snapshot x %} blocks, and (dbt 1.9) snapshots: entries
    const snapNodes = [];
    for (const f of b.snapshot) {
      const r = await readFile(f); if (!r) continue;
      const clean = Sql.stripJinjaNoise(r.text), lineAt = Sql.lineIndex(r.text);
      const re = /\{%-?\s*snapshot\s+([A-Za-z_]\w*)\s*-?%\}([\s\S]*?)\{%-?\s*endsnapshot\s*-?%\}/g;
      let mm;
      while ((mm = re.exec(clean))) {
        const name = mm[1], list = prop.snapshots.get(name) || [], m = mergeEntries(list);
        const bodyStart = mm.index + mm[0].indexOf(mm[2], mm[0].indexOf('%}') + 2);
        const cfg = {};
        for (const call of Sql.findCalls(mm[2], { names: ['config'] })) for (const k of ['materialized', 'schema', 'target_schema']) { const v = Sql.configValue(call.kwargs[k]); if (typeof v === 'string') cfg[k === 'target_schema' ? 'schema' : k] = v; }
        const treeCfg = treeConfig(project.doc.snapshots, pname, f.folders, name);
        const schema = cfg.schema || (typeof m.config.schema === 'string' ? m.config.schema : '') || (typeof m.config.target_schema === 'string' ? m.config.target_schema : '') || treeCfg.schema || '';
        const line = lineAt(mm.index);
        const n = addNode({ id: `data:${pname}.${name}`, kind: 'snapshot', name, ...(schema ? { schema } : {}), description: m.description, columns: columnsOf(m, name, f.rel, line), evidence: ev(f.rel, line) });
        for (const c of n.columns) pushConstraintRefs(`${name}.${c.name}`, c.constraints, pname, f.rel, line);
        names.set(name.toLowerCase(), n); names.set(name, n);
        snapNodes.push(n.id);
        fileOf.set(n.id, [{ rel: f.rel, text: r.text, v: null, item: f, body: [bodyStart, bodyStart + mm[2].length] }]);
        prop.snapshots.delete(name);
      }
    }
    for (const [name, list] of prop.snapshots) {   // YAML snapshots (dbt 1.9): `relation: ref('x')` is the upstream
      const m = mergeEntries(list), first = list[0];
      const schema = (typeof m.config.schema === 'string' ? m.config.schema : '') || (typeof m.config.target_schema === 'string' ? m.config.target_schema : '') || treeConfig(project.doc.snapshots, pname, [], name).schema || '';
      const n = addNode({ id: `data:${pname}.${name}`, kind: 'snapshot', name, ...(schema ? { schema } : {}), description: m.description, columns: columnsOf(m, name, first.__file, first.__line), evidence: ev(first.__file, first.__line) });
      names.set(name.toLowerCase(), n); names.set(name, n);
      const rel = list.map(e => e.relation).find(x => typeof x === 'string');
      if (rel) { const t = parseTo(rel); if (t && t.kind) refsToResolve.push({ from: n.id, project: pname, t, file: first.__file, line: first.__line, text: rel }); else unres(first.__file, first.__line, rel, 'snapshot relation is not a literal ref() or source()'); }
    }

    // Lineage: ref() and source() in models and snapshots
    for (const [id, texts2] of fileOf) {
      for (const t of texts2) {
        const isPy = extOf(t.rel) === 'py', whole = t.text;
        const clean = Sql.stripJinjaNoise(whole), lineAt = Sql.lineIndex(whole);
        if (!isPy) for (const [open, close] of [['{{', '}}'], ['{%', '%}']]) { const i = clean.lastIndexOf(open); if (i > clean.lastIndexOf(close)) unres(t.rel, lineAt(i), clean.slice(i, i + 60).split('\n')[0], `unclosed ${open}: the rest of the file is not read for refs`); }
        for (const call of Sql.findCalls(clean, { jinjaOnly: !isPy, names: ['ref', 'source'] })) {
          if (t.body && (call.index < t.body[0] || call.index >= t.body[1])) continue;
          const tg = Sql.target(call);
          const line = lineAt(call.index);
          if (tg.dynamic) { unres(t.rel, line, call.raw, tg.dynamic); continue; }
          refsToResolve.push({ from: id, project: pname, t: tg, file: t.rel, line, text: call.raw });
        }
      }
    }

    // Procedures: CREATE [OR REPLACE] [SECURE] PROCEDURE in model and macro SQL
    for (const f of [...b.macro, ...b.model.filter(x => extOf(x.rel) === 'sql')]) {
      const r = await readFile(f); if (!r) continue;
      if (!/procedure/i.test(r.text)) continue;
      const text = Sql.stripSqlComments(Sql.stripJinjaNoise(r.text)), lineAt = Sql.lineIndex(r.text);
      const re = /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:SECURE|TEMP|TEMPORARY|TRANSIENT)\s+)*PROCEDURE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:\{\{[^}]*\}\}|"[^"]*"|[\w$])+(?:\s*\.\s*(?:\{\{[^}]*\}\}|"[^"]*"|[\w$])+)*)\s*\(/gi;
      let mm;
      while ((mm = re.exec(text))) {
        const line = lineAt(mm.index);
        const parts = mm[1].split(/\s*\.\s*(?![^{]*\}\})/).map(x => x.trim().replace(/^"(.*)"$/, '$1'));
        const pn = parts[parts.length - 1], sch = parts.length > 1 ? parts[parts.length - 2] : '';
        if (!pn || pn.includes('{{')) { unres(f.rel, line, mm[0].slice(0, 80), 'the procedure name is built with Jinja'); continue; }
        const n = addNode({ id: `data:${pname}.${pn}`, kind: 'procedure', name: pn, ...(sch && !sch.includes('{{') ? { schema: sch } : {}), description: '', columns: [], evidence: ev(f.rel, line) });
        // body: AS $$ ... $$  or  AS '...'
        const rest = text.slice(mm.index + mm[0].length), a = /\bAS\s*(\$\$|')/i.exec(rest);
        let body = '', bodyStart = 0;
        if (a) {
          const start = mm.index + mm[0].length + a.index + a[0].length;
          if (a[1] === '$$') { const e = text.indexOf('$$', start); body = text.slice(start, e < 0 ? text.length : e); }
          else { let j = start; while (j < text.length) { if (text[j] === '\\') { j += 2; continue; } if (text[j] === "'") { if (text[j + 1] === "'") { j += 2; continue; } break; } j++; } body = text.slice(start, j); }
          bodyStart = start;
        }
        procBodies.push({ id: n.id, project: pname, file: f.rel, body, bodyStart, lineAt, orig: r.text });
      }
    }
  }

  // 3. Resolve refs and sources into edges, relationship constraints into ids.
  const addEdge = (from, to, kind, file, line) => {
    const k = `${from}\u0000${to}\u0000${kind}`, cur = edgeMap.get(k);
    if (!cur || cmp(`${file}:${String(line).padStart(8, '0')}`, `${cur.evidence.file}:${String(cur.evidence.line).padStart(8, '0')}`) < 0) edgeMap.set(k, { from, to, kind, evidence: { file, line } });
  };
  const resolveTarget = (project, tg) => {
    if (tg.kind === 'source') { const n = sourceLookup.get(project).get(`${tg.source}.${tg.table}`); return n ? { node: n } : { why: `source ${tg.source}.${tg.table} is not declared in a sources: property file` }; }
    let proj = project;
    if (tg.pkg && tg.pkg !== project) {
      if (!nameLookup.has(tg.pkg)) return { why: `package ${tg.pkg} is not scanned (dbt_packages is ignored)` };
      proj = tg.pkg;
    }
    const n = nameLookup.get(proj).get(tg.name) || nameLookup.get(proj).get(tg.name.toLowerCase());
    return n ? { node: n } : { why: `no model, seed or snapshot named ${tg.name} in project ${proj}` };
  };
  for (const r of refsToResolve) {
    const got = resolveTarget(r.project, r.t);
    if (got.node) { if (got.node.id !== r.from) addEdge(got.node.id, r.from, r.t.kind === 'source' ? 'source' : 'ref', r.file, r.line); }
    else unres(r.file, r.line, r.text, got.why);
  }
  for (const k of colConstraints) {
    const t = parseTo(k.c.toRaw); delete k.c.toRaw;
    if (t && t.kind) { const got = resolveTarget(k.project, t); if (got.node) k.c.to = got.node.id; else unres(k.file, k.line, k.label, `relationship target: ${got.why}`); }
    else unres(k.file, k.line, k.label, `relationship target: ${(t && t.dynamic) || 'not readable'}`);
  }

  // 4. Procedure calls: names in the body that resolve to exactly one node.
  for (const pb of procBodies) {
    const names = nameLookup.get(pb.project), srcs = [...sourceLookup.get(pb.project).values()];
    const all = [...new Map([...names.values()].map(n => [n.id, n])).values(), ...srcs];
    const procs = [...nodes.values()].filter(n => n.kind === 'procedure' && n.id.startsWith(`data:${pb.project}.`) && n.id !== pb.id);
    const line = idx => pb.lineAt(Math.min(pb.bodyStart + idx, pb.orig.length));
    const pick = (cands, qual, nameText, idx, from) => {
      const q = qual ? qual.toLowerCase() : '';
      const c = q ? cands.filter(n => n.schema && n.schema.toLowerCase() === q) : cands;
      if (c.length === 1) addEdge(pb.id, c[0].id, 'calls', pb.file, line(idx));
      else if (c.length > 1) unres(pb.file, line(idx), nameText, `${nameText} matches ${c.length} nodes (${c.map(n => n.id).join(', ')}); no calls edge`);
    };
    const nameRe = /\b(?:from|join|into|update|using|table)\s+((?:"[^"]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$]*)){0,2})/gi;
    let mm;
    while ((mm = nameRe.exec(pb.body))) {
      const parts = mm[1].split(/\s*\.\s*/).map(x => x.replace(/^"(.*)"$/, '$1')), nm = parts[parts.length - 1].toLowerCase(), qual = parts.length > 1 ? parts[parts.length - 2] : '';
      pick(all.filter(n => n.name.toLowerCase() === nm), qual, mm[1], mm.index, pb);
    }
    const callRe = /\bcall\s+((?:"[^"]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$]*)){0,2})\s*\(/gi;
    while ((mm = callRe.exec(pb.body))) {
      const parts = mm[1].split(/\s*\.\s*/).map(x => x.replace(/^"(.*)"$/, '$1')), nm = parts[parts.length - 1].toLowerCase(), qual = parts.length > 1 ? parts[parts.length - 2] : '';
      pick(procs.filter(n => n.name.toLowerCase() === nm), qual, mm[1], mm.index, pb);
    }
    for (const call of Sql.findCalls(pb.body, { jinjaOnly: false, names: ['ref', 'source'] })) {
      const tg = Sql.target(call);
      if (tg.dynamic) { unres(pb.file, line(call.index), call.raw, tg.dynamic); continue; }
      const got = resolveTarget(pb.project, tg);
      if (got.node) addEdge(pb.id, got.node.id, 'calls', pb.file, line(call.index)); else unres(pb.file, line(call.index), call.raw, got.why);
    }
  }

  for (const p of projects) sourcesOut.push({ adapter: NAME, root: p.dir || '.', project: p.name, ...(p.version ? { version: p.version } : {}) });
  const cmpU = (a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.text, b.text) || cmp(a.why, b.why);
  const seen = new Set();
  return {
    sources: sourcesOut.sort((a, b) => cmp(a.root, b.root) || cmp(a.project, b.project)),
    nodes: [...nodes.values()].sort((a, b) => cmp(a.id, b.id)),
    edges: [...edgeMap.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind)),
    unresolved: unresolved.filter(u => { const k = JSON.stringify(u); if (seen.has(k)) return false; seen.add(k); return true; }).sort(cmpU),
  };
}

module.exports = { name: NAME, detect, scan, norm, constraintsOf, parseTo };
