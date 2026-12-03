'use strict';
// The code-level seam (C4 level 4). Reads every source file of every component through the language scanners
// (interface: scan(file, text) -> {types: [{name, kind, line, endLine, methods[], refs[]}]}), merges partial types per
// component and resolves each reference to a type of the same container by name. A name that two types of one container
// share is reported as unresolved, never guessed. Metrics are not judged here (renderer/quality.js does that).
const path = require('path');
const cs = require('./code-cs');
const js = require('./code-js');
const fsharp = require('./code-fs');

const keyOf = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const SCANNERS = [{ re: /\.cs$/i, mod: cs }, { re: /\.(?:[cm]?[jt]s|[jt]sx)$/i, mod: js }, { re: /\.fs$/i, mod: fsharp }];
const exact = s => String(s).replace(/[^A-Za-z0-9]/g, ''); // case counts: EpPoint and EPPoint are two types
const EXT = /\.[cm]?[jt]sx?$/i;
const RANK = { uses: 1, new: 2, inherits: 3 };

async function build({ components, read }) {
  const types = new Map(); // id -> type
  const moduleOf = new Map(); // file -> its module type
  const known = new Set(); // every scanned file
  const unresolved = [];
  for (const c of components || []) {
    for (const file of c.files || []) {
      const sc = SCANNERS.find(s => s.re.test(file));
      if (!sc) continue;
      known.add(file);
      const found = sc.mod.scan(file, await read(file)).types;
      for (const t of found) {
        let id = `t_${c.id}_${t.kind === 'module' ? 'm_' : ''}${keyOf(t.name)}`; // a module and a class of the same name are different types
        if (t.kind === 'module' && types.has(id) && !types.get(id).files.some(f => f.file === file)) id = `t_${c.id}_m_${keyOf(file.replace(EXT, ''))}`; // two files of one name: the path tells them apart
        if (types.has(id) && exact(types.get(id).name) !== exact(t.name)) id = `t_${c.id}_${t.kind === 'module' ? 'm_' : ''}${exact(t.name)}`; // same letters, different case
        let m = types.get(id);
        if (!m) { m = { id, key: exact(t.name), name: t.name, kind: t.kind, component: c.id, container: c.container, files: [], methods: [], refs: [] }; types.set(id, m); }
        m.files.push({ file, line: t.line, endLine: t.endLine });
        if (t.kind === 'module') moduleOf.set(file, m);
        m.methods.push(...t.methods);
        m.refs.push(...t.refs.map(r => ({ ...r, file })));
      }
    }
  }
  // resolve within a container
  const byName = new Map(); // "container|key" -> [type]
  for (const t of types.values()) { const k = `${t.container}|${t.key}`; (byName.get(k) || byName.set(k, []).get(k)).push(t); }
  const edges = new Map();
  const warned = new Set();
  for (const t of types.values()) {
    for (const r of t.refs) {
      // an import names a module; every other reference names a type
      if (r.module && r.spec) { // a module is identified by its path: resolve the specifier against the importing file
        const base = path.posix.join(path.posix.dirname(r.file), r.spec);
        const hit = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].map(x => base + x), ...['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].map(x => `${base}/index.${x}`)].find(f => known.has(f));
        if (hit) {
          const to = moduleOf.get(hit);
          if (!to || to.id === t.id || to.container !== t.container) continue;
          const k = `${t.id}>${to.id}`, e = edges.get(k);
          if (!e || RANK[r.via] > RANK[e.via]) edges.set(k, { from: t.id, to: to.id, via: r.via, evidence: { file: r.file, line: r.line } });
          continue;
        }
      }
      const cands = (byName.get(`${t.container}|${exact(r.name)}`) || []).filter(x => (x.kind === 'module') === !!r.module);
      if (!cands.length) continue;
      if (cands.length > 1) {
        const w = `${t.container}|${r.name}`;
        if (!warned.has(w)) { warned.add(w); unresolved.push({ where: t.container, what: `type name "${r.name}" is declared ${cands.length} times in this container, so references to it were not linked`, file: r.file, line: r.line, text: r.name }); }
        continue;
      }
      const to = cands[0];
      if (to.id === t.id) continue;
      const k = `${t.id}>${to.id}`, e = edges.get(k);
      if (!e || RANK[r.via] > RANK[e.via]) edges.set(k, { from: t.id, to: to.id, via: r.via, evidence: { file: r.file, line: r.line } });
    }
  }
  const out = [...types.values()].map(({ refs, ...t }) => t);
  return { types: out, typeEdges: [...edges.values()], unresolved };
}

module.exports = { build };
