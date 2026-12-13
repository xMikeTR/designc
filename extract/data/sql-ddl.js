// The sql-ddl adapter: a fallback for folders that hold plain Snowflake-style SQL and no dbt project. It reads .sql files and
// finds CREATE [OR REPLACE] [TRANSIENT|TEMPORARY|...] TABLE, [SECURE|MATERIALIZED|...] VIEW and [SECURE] PROCEDURE, with columns
// (type, comment, NOT NULL / UNIQUE / PRIMARY KEY / REFERENCES as constraints). A view, a CREATE TABLE ... AS SELECT and a
// procedure get edges to the tables they name after FROM, JOIN, INSERT INTO, UPDATE, MERGE INTO, USING, DELETE FROM and CALL, only
// where the name resolves to exactly one object. Nothing is run and nothing is guessed: what cannot be read goes to `unresolved`.
const Sql = require('./dbt-sql');

const NAME = 'sql-ddl';
const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 20000;
const SKIP = new Set(['node_modules', 'dbt_packages', 'target', 'logs', '.git', 'bin', 'obj']);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const norm = p => String(p).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '');
const under = (rel, dir) => dir === '' || dir === '.' || rel === dir || rel.startsWith(`${dir}/`);
const IDENT = '(?:"(?:[^"]|"")+"|[A-Za-z_][\\w$]*)';
const QNAME = `${IDENT}(?:\\s*\\.\\s*${IDENT}){0,2}`;
const unq = s => (s.startsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s);
const splitName = t => t.split(/\s*\.\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(x => unq(x.trim()));

const sqlEntries = ctx => {
  const roots = ((ctx.cfg && ctx.cfg.roots) || []).map(norm).filter(Boolean);
  return (ctx.files || []).map(abs => ({ abs, rel: norm(ctx.rel(abs)) }))
    .filter(e => /\.sql$/i.test(e.rel) && !e.rel.split('/').slice(0, -1).some(s => SKIP.has(s)) && (!roots.length || roots.some(r => under(e.rel, r))))
    .sort((a, b) => cmp(a.rel, b.rel));
};

const CREATE_RE = new RegExp(`\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?((?:(?:LOCAL|GLOBAL|TEMP|TEMPORARY|VOLATILE|TRANSIENT|SECURE|RECURSIVE|MATERIALIZED|DYNAMIC|EXTERNAL|HYBRID|ICEBERG|EVENT)\\s+)*)(TABLE|VIEW|PROCEDURE)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QNAME})`, 'gi');

// Whether a file declares anything this adapter reads. Cheap: a regex over the first MAX_BYTES.
async function detect(ctx) {
  let n = 0;
  for (const e of sqlEntries(ctx)) {
    if (n++ > 2000) break;
    let r; try { r = await ctx.readText(e.abs, MAX_BYTES); } catch { r = null; }
    if (r && r.text && !r.truncated && new RegExp(CREATE_RE.source, 'i').test(Sql.stripSqlComments(r.text))) return true;
  }
  return false;
}

// The repo-relative paths of the .sql files that declare a table, view or procedure (what detect looks for), in path order.
async function declaring(ctx) {
  const out = [];
  for (const e of sqlEntries(ctx)) {
    let r; try { r = await ctx.readText(e.abs, MAX_BYTES); } catch { r = null; }
    if (r && r.text && !r.truncated && new RegExp(CREATE_RE.source, 'i').test(Sql.stripSqlComments(r.text))) out.push(e.rel);
  }
  return out;
}

// Splits on commas that are not inside parentheses or quotes.
function topSplit(s) {
  const out = []; let depth = 0, cur = '', q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === '(') depth++; else if (c === ')') depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
// The text between the "(" at `open` and its matching ")", or null.
function matching(text, open) {
  let depth = 0, q = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '(') depth++; else if (c === ')') { depth--; if (!depth) return { inner: text.slice(open + 1, i), end: i + 1 }; }
  }
  return null;
}
// The statement's end: the next ";" outside quotes and $$ blocks, or the end of the text.
function stmtEnd(text, from) {
  let q = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (q) { if (q === '$$') { if (c === '$' && text[i + 1] === '$') { q = null; i++; } } else if (c === q) q = null; continue; }
    if (c === '$' && text[i + 1] === '$') { q = '$$'; i++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === ';') return i;
  }
  return text.length;
}

const KEYWORDS = /^(NOT|NULL|DEFAULT|PRIMARY|UNIQUE|REFERENCES|COMMENT|AUTOINCREMENT|IDENTITY|CONSTRAINT|COLLATE|CHECK|WITH|MASKING|TAG|FOREIGN|AS|GENERATED|ENFORCED|NOORDER|ORDER|ENABLE|DISABLE|RELY|NORELY|VALIDATE|NOVALIDATE)$/i;

// One column definition: {name, type, description, constraints:[{kind,...,toRaw?}]}
function column(def) {
  const m = new RegExp(`^\\s*(${IDENT})\\s*([\\s\\S]*)$`).exec(def);
  if (!m) return null;
  const rest = m[2];
  let i = 0, type = '';
  const wordRe = /\s*([A-Za-z_][\w$]*|\([^)]*\))/y;
  for (;;) {
    wordRe.lastIndex = i; const w = wordRe.exec(rest);
    if (!w || KEYWORDS.test(w[1]) && !w[1].startsWith('(')) break;
    type += (type && !w[1].startsWith('(') ? ' ' : '') + w[1]; i = wordRe.lastIndex;
  }
  const tail = rest.slice(i), cons = [];
  if (/\bNOT\s+NULL\b/i.test(tail)) cons.push({ kind: 'not_null' });
  if (/\bUNIQUE\b/i.test(tail)) cons.push({ kind: 'unique' });
  if (/\bPRIMARY\s+KEY\b/i.test(tail)) cons.push({ kind: 'primary_key' });
  const ref = new RegExp(`\\bREFERENCES\\s+(${QNAME})\\s*(?:\\(\\s*(${IDENT})\\s*\\))?`, 'i').exec(tail);
  if (ref) cons.push({ kind: 'relationships', toRaw: ref[1], ...(ref[2] ? { field: unq(ref[2]) } : {}) });
  const cm = /\bCOMMENT\s*(?:=\s*)?'((?:[^']|'')*)'/i.exec(tail);
  return { name: unq(m[1]), type: type.trim(), description: cm ? cm[1].replace(/''/g, "'") : '', constraints: cons };
}

// A table-level constraint: PRIMARY KEY (a, b), UNIQUE (a), FOREIGN KEY (a) REFERENCES t (b), optionally after CONSTRAINT name.
function tableConstraint(def) {
  const d = def.replace(/^\s*CONSTRAINT\s+\S+\s+/i, '');
  const list = s => s.split(',').map(x => unq(x.trim())).filter(Boolean);
  let m;
  if ((m = /^\s*PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(d))) return { kind: 'primary_key', columns: list(m[1]) };
  if ((m = /^\s*UNIQUE\s*\(([^)]*)\)/i.exec(d))) return { kind: 'unique', columns: list(m[1]) };
  if ((m = new RegExp(`^\\s*FOREIGN\\s+KEY\\s*\\(([^)]*)\\)\\s*REFERENCES\\s+(${QNAME})\\s*(?:\\(([^)]*)\\))?`, 'i').exec(d))) { const f = m[3] ? list(m[3])[0] : null; return { kind: 'relationships', columns: list(m[1]), toRaw: m[2], ...(f ? { field: f } : {}) }; }
  if (/^\s*CHECK\b/i.test(d)) return { kind: 'custom', test: 'check', expression: d.replace(/^\s*CHECK\s*/i, '').trim().slice(0, 200) };
  return undefined;
}
const isTableConstraint = def => /^\s*(CONSTRAINT\b|PRIMARY\s+KEY\b|UNIQUE\s*\(|FOREIGN\s+KEY\b|CHECK\b|INDEX\b|CLUSTER\b)/i.test(def);

async function scan(ctx) {
  const unresolved = [], un = (file, line, text, why) => unresolved.push({ file, line: line || 1, text: String(text).slice(0, 200), why });
  const entries = sqlEntries(ctx);
  const roots = ((ctx.cfg && ctx.cfg.roots) || []).map(norm).filter(x => x && x !== '.');
  const repoName = String(ctx.repo || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'sql';
  const projOf = rel => { const r = roots.find(x => under(rel, x)); return { root: r || '.', project: (r ? r.split('/').pop() : repoName).replace(/[^\w.-]/g, '_') || 'sql' }; };

  const defs = [];             // every object found, before resolution
  let budget = MAX_FILES;
  for (const e of entries) {
    if (budget-- <= 0) { un(e.rel, 1, e.rel, `more than ${MAX_FILES} .sql files: the rest are not read`); break; }
    let r; try { r = await ctx.readText(e.abs, MAX_BYTES); } catch { r = null; }
    if (!r || (!r.text && r.truncated !== false)) { un(e.rel, 1, e.rel, 'the file could not be read'); continue; }
    if (r.truncated) { un(e.rel, 1, e.rel, `the file is larger than ${MAX_BYTES / 1024 / 1024} MiB and was skipped`); continue; }
    const orig = r.text.replace(/^﻿/, '');
    if (!/\bcreate\b/i.test(orig)) continue;
    const text = Sql.stripSqlComments(orig), lineAt = Sql.lineIndex(orig), P = projOf(e.rel);
    for (let m, t = /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:\w+\s+)*?(?:TABLE|VIEW|PROCEDURE)\s+[^\s(;]*\{[{%]/gi; (m = t.exec(text));) un(e.rel, lineAt(m.index), m[0].slice(0, 80), 'the name is built with a template; not read');
    const re = new RegExp(CREATE_RE.source, 'gi');
    for (let m; (m = re.exec(text));) {
      const kindWord = m[2].toUpperCase(), mods = m[1].toUpperCase(), parts = splitName(m[3]), name = parts[parts.length - 1], schema = parts.length > 1 ? parts[parts.length - 2] : '';
      const line = lineAt(m.index), start = m.index + m[0].length, end = stmtEnd(text, start);
      const d = { kind: kindWord === 'PROCEDURE' ? 'procedure' : kindWord === 'VIEW' ? 'view' : 'table', name, schema, file: e.rel, line, project: P.project, root: P.root, columns: [], constraints: [], description: '', body: '', bodyOffset: 0, lineAt, mods };
      const rest = text.slice(start, end);
      if (d.kind === 'table') {
        const open = rest.search(/\(/), before = open < 0 ? rest : rest.slice(0, open);
        if (open >= 0 && !/\b(AS|LIKE|CLONE)\b/i.test(before)) {
          const got = matching(rest, open);
          if (!got) un(e.rel, line, name, 'the column list is never closed');
          else {
            for (const def of topSplit(got.inner)) {
              if (isTableConstraint(def)) { const c = tableConstraint(def); if (c) d.constraints.push(c); else un(e.rel, line, def.trim().slice(0, 80), 'a table constraint that is not read'); continue; }
              const c = column(def);
              if (c) d.columns.push(c); else un(e.rel, line, def.trim().slice(0, 80), 'a column definition that is not read');
            }
            const tail = rest.slice(got.end), cm = /\bCOMMENT\s*=\s*'((?:[^']|'')*)'/i.exec(tail);
            if (cm) d.description = cm[1].replace(/''/g, "'");
            if (/\bAS\s+(?:\(\s*)?(?:SELECT|WITH)\b/i.test(tail)) { d.body = tail; d.bodyOffset = start + got.end; }
          }
        } else if (/\bAS\b/i.test(before) || open >= 0) { const a = /\bAS\s+/i.exec(rest); if (a) { d.body = rest.slice(a.index + a[0].length); d.bodyOffset = start + a.index + a[0].length; } }
        const cm = /\bCOMMENT\s*=\s*'((?:[^']|'')*)'/i.exec(rest); if (cm && !d.description) d.description = cm[1].replace(/''/g, "'");
        // CREATE TABLE ... LIKE x / CLONE x: no columns, no edge.
      } else if (d.kind === 'view') {
        const cols = rest.search(/\(/), as = /\bAS\b/i.exec(rest);
        if (cols >= 0 && as && cols < as.index) { const got = matching(rest, cols); if (got) for (const c of topSplit(got.inner)) { const cc = column(c); if (cc) d.columns.push({ ...cc, constraints: cc.constraints.filter(x => x.kind !== 'relationships') }); } }
        const cm = /\bCOMMENT\s*=\s*'((?:[^']|'')*)'/i.exec(as ? rest.slice(0, as.index) : rest); if (cm) d.description = cm[1].replace(/''/g, "'");
        if (as) { d.body = rest.slice(as.index + as[0].length); d.bodyOffset = start + as.index + as[0].length; } else un(e.rel, line, name, 'a view with no AS: its tables are not read');
      } else {
        // PROCEDURE name ( args ) RETURNS ... [LANGUAGE ...] AS $$ ... $$ | AS '...'
        const open = rest.search(/\(/), got = open >= 0 ? matching(rest, open) : null;
        const after = got ? rest.slice(got.end) : rest, a = /\bAS\s*(\$\$|')/i.exec(after);
        const argOff = got ? got.end : 0;
        const cm = /\bCOMMENT\s*=\s*'((?:[^']|'')*)'/i.exec(a ? after.slice(0, a.index) : after); if (cm) d.description = cm[1].replace(/''/g, "'");
        if (a) {
          const bs = a.index + a[0].length;
          let body;
          if (a[1] === '$$') { const x = after.indexOf('$$', bs); body = after.slice(bs, x < 0 ? undefined : x); }
          else { let j = bs; while (j < after.length) { if (after[j] === '\\') { j += 2; continue; } if (after[j] === "'") { if (after[j + 1] === "'") { j += 2; continue; } break; } j++; } body = after.slice(bs, j); }
          d.body = body; d.bodyOffset = start + argOff + bs;
        } else un(e.rel, line, name, 'a procedure with no AS $$ ... $$ body: its tables are not read');
      }
      defs.push(d);
      if (d.kind !== 'procedure') re.lastIndex = Math.max(re.lastIndex, end);       // a view's SELECT is never a new CREATE
    }
  }

  // Ids: <project>.<schema>.<name>, or <project>.<name> with no schema; a same id twice is kept apart with ~kind then a counter.
  const nodes = new Map(), byName = new Map();
  for (const d of defs.sort((a, b) => cmp(a.file, b.file) || a.line - b.line)) {
    let id = `data:${d.project}.${d.schema ? `${d.schema}.` : ''}${d.name}`;
    if (nodes.has(id)) { const first = nodes.get(id); if (first.__d.kind === d.kind) { un(d.file, d.line, id, `${id} is created twice (a later CREATE OR REPLACE?); the first one is kept`); continue; } id = `${id}~${d.kind}`; }
    const node = { id, kind: d.kind, name: d.name, ...(d.schema ? { schema: d.schema } : {}), description: d.description, columns: d.columns, evidence: { file: d.file, line: d.line } };
    if (d.constraints.length) node.constraints = d.constraints;
    Object.defineProperty(node, '__d', { value: d, enumerable: false });
    nodes.set(id, node);
    const key = d.name.toLowerCase(); if (!byName.has(key)) byName.set(key, []); byName.get(key).push(node);
  }

  // Resolution of one written name against the objects of the same project.
  const find = (project, written, kinds) => {
    const parts = splitName(written), nm = parts[parts.length - 1].toLowerCase(), q = parts.length > 1 ? parts[parts.length - 2].toLowerCase() : '';
    const c = (byName.get(nm) || []).filter(n => n.__d.project === project && (!kinds || kinds.includes(n.kind)) && (!q || String(n.schema || '').toLowerCase() === q));
    return c;
  };
  for (const n of nodes.values()) for (const cons of [...n.columns.flatMap(c => c.constraints), ...(n.constraints || [])]) {
    if (cons.toRaw == null) continue;
    const hit = find(n.__d.project, cons.toRaw, ['table', 'view']); delete cons.toRaw;
    if (hit.length === 1) cons.to = hit[0].id; else un(n.evidence.file, n.evidence.line, `${n.name}`, hit.length ? `relationship target fits ${hit.length} objects; no link` : 'relationship target is not defined in the scanned files');
  }

  const edgeMap = new Map();
  const addEdge = (from, to, kind, file, line) => {
    if (from === to) return;
    const k = `${from}\u0000${to}\u0000${kind}`, cur = edgeMap.get(k);
    if (!cur || cmp(`${file}:${String(line).padStart(8, '0')}`, `${cur.evidence.file}:${String(cur.evidence.line).padStart(8, '0')}`) < 0) edgeMap.set(k, { from, to, kind, evidence: { file, line } });
  };
  const nameRe = new RegExp(`\\b(?:from|join|into|update|using|table|merge\\s+into|delete\\s+from)\\s+(${QNAME})`, 'gi');
  const callRe = new RegExp(`\\bcall\\s+(${QNAME})\\s*\\(`, 'gi');
  const cteRe = /(?:\bwith\s+(?:recursive\s+)?|,\s*)("?[\w$]+"?)\s*(?:\([^)]*\)\s*)?as\s*\(/gi;
  for (const n of nodes.values()) {
    const d = n.__d; if (!d.body) continue;
    const body = Sql.stripSqlComments(d.body), line = idx => d.lineAt(Math.min(d.bodyOffset + idx, 1e9));
    const ctes = new Set(); for (let m; (m = cteRe.exec(body));) ctes.add(unq(m[1]).toLowerCase());
    const link = (written, idx, kinds) => {
      const parts = splitName(written);
      if (parts.length === 1 && ctes.has(parts[0].toLowerCase())) return;
      const hit = find(d.project, written, kinds).filter(x => x !== n);
      if (hit.length === 1) { const t = hit[0]; if (d.kind === 'procedure') addEdge(n.id, t.id, 'calls', d.file, line(idx)); else addEdge(t.id, n.id, 'ref', d.file, line(idx)); }
      else if (hit.length > 1) un(d.file, line(idx), written, `${written} matches ${hit.length} objects (${hit.map(x => x.id).sort().join(', ')}); no edge`);
    };
    for (let m; (m = nameRe.exec(body));) link(m[1], m.index, ['table', 'view']);
    for (let m; (m = callRe.exec(body));) link(m[1], m.index, ['procedure']);
  }
  const projects = new Map(); for (const d of defs) projects.set(`${d.root}\u0000${d.project}`, { adapter: NAME, root: d.root, project: d.project });
  const seen = new Set();
  return {
    sources: [...projects.values()].sort((a, b) => cmp(a.root, b.root) || cmp(a.project, b.project)),
    nodes: [...nodes.values()].sort((a, b) => cmp(a.id, b.id)),
    edges: [...edgeMap.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind)),
    unresolved: unresolved.filter(u => { const k = JSON.stringify(u); if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.text, b.text) || cmp(a.why, b.why)),
  };
}

module.exports = { name: NAME, detect, declaring, scan };
