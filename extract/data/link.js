// Code to data (C7b): a C# or JS/TS file that calls a Snowflake procedure by name gets a link to that procedure's data node.
// Exact name match only, case-insensitive, and only from a string literal that is either `CALL`/`EXEC` and a name, or a qualified
// name (schema.proc). A bare name without CALL or a schema is never linked: "orders" in a string is not a procedure call. The schema
// may be left out only where the name matches exactly one procedure. Two procedures that fit are an unresolved row, never a guess.
// Pure: facts in, {links, unresolved} out. Additive: facts.data.links, and unresolved rows beside the adapters' own.
const CODE_RE = /\.(cs|js|jsx|ts|tsx|mjs|cjs)$/i;
const TEST_RE = /\.(test|spec)\.[cm]?[jt]sx?$|[\\/]__tests__[\\/]|(^|[\\/])[^\\/]*\.?Tests?[\\/]/i;
const LIT_RE = /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
const IDENT = '(?:"[^"]+"|[A-Za-z_][\\w$]*)';
const NAME_RE = new RegExp(`^\\s*(call|exec(?:ute)?\\s+(?:procedure\\s+)?)?\\s*(${IDENT}(?:\\.${IDENT}){0,2})\\s*(?:\\(.*)?;?\\s*$`, 'i');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// The procedure names a line of source mentions: [{qname: [parts], called: bool, col}].
function mentions(line) {
  const out = [];
  LIT_RE.lastIndex = 0;
  for (let m; (m = LIT_RE.exec(line));) {
    const lit = m[2].replace(/\\(["'`])/g, '$1');
    const n = NAME_RE.exec(lit);
    if (!n) continue;
    const parts = n[2].split('.').map(p => p.replace(/^"|"$/g, ''));
    const called = !!n[1];
    if (!called && parts.length < 2) continue;      // a bare word is not a call
    if (!called && /\s/.test(lit.replace(/\(.*$/, '').trim())) continue;
    out.push({ parts, called, text: line.trim().slice(0, 160) });
  }
  return out;
}

// files: [{file, text}] (repo-relative, forward slashes); ownerOf(file) -> {container, component|null} or null.
function link({ data, files, ownerOf }) {
  const procs = ((data && data.nodes) || []).filter(n => n.kind === 'procedure');
  if (!procs.length) return { links: [], unresolved: [] };
  const links = new Map(), unresolved = [];
  for (const f of files) {
    if (!CODE_RE.test(f.file) || TEST_RE.test(f.file) || !f.text || !/[A-Za-z_]/.test(f.text)) continue;
    const owner = ownerOf(f.file); if (!owner) continue;
    const lines = f.text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (/^\s*(\/\/|\*|\/\*)/.test(raw) || !/["'`]/.test(raw)) continue;
      for (const m of mentions(raw)) {
        const name = m.parts[m.parts.length - 1].toLowerCase(), schema = m.parts.length > 1 ? m.parts[m.parts.length - 2].toLowerCase() : null;
        const hit = procs.filter(p => String(p.name).toLowerCase() === name && (schema == null || String(p.schema || '').toLowerCase() === schema));
        if (!hit.length) continue;
        const ev = { file: f.file, line: i + 1, text: m.text };
        if (hit.length > 1) { unresolved.push({ file: f.file, line: i + 1, text: m.text, why: `${m.parts.join('.')} fits ${hit.length} procedures (${hit.map(p => p.id).sort().join(', ')}); no link` }); continue; }
        const k = [owner.container, owner.component || '', hit[0].id, f.file, i + 1].join('\u0000');
        if (!links.has(k)) links.set(k, { from: { container: owner.container, ...(owner.component ? { component: owner.component } : {}) }, to: hit[0].id, evidence: ev });
      }
    }
  }
  return {
    links: [...links.values()].sort((a, b) => cmp(a.to, b.to) || cmp(a.from.container, b.from.container) || cmp(a.from.component || '', b.from.component || '') || cmp(a.evidence.file, b.evidence.file) || a.evidence.line - b.evidence.line),
    unresolved: unresolved.sort((a, b) => cmp(a.file, b.file) || a.line - b.line),
  };
}

module.exports = { link, mentions };
