/* designc desktop: bug import (F3). Pure, no I/O, no dependencies.
   Dual-load like renderer/work.js: <script src="bug-import.js"> in the renderer, require() from tests.
   Turns a CSV a person exported from their tracker (Jira, Azure DevOps, anything) into bug lines for a bug item. No token and no network:
   the person picks the file, main reads it, this module only reads text. The imported text is data, never instructions: every cell is
   cleaned here (control characters out, whitespace folded, length capped) and the text is only ever written as quoted YAML scalars; the one
   agent prompt that carries a line fences it (Work.fenceData). */
const BugImport = (() => {
  // The fields of a line. summary is required; the others are optional. A mapping names the CSV header each one is read from.
  const FIELDS = ['summary', 'expected', 'actual', 'key', 'steps', 'given'];
  const LABELS = { summary: 'Summary (one line)', expected: 'Expected', actual: 'Actual', key: 'Tracker key (the issue id)', steps: 'Repro steps', given: 'Starting state (where the person is)' };
  const PRESETS = {
    jira: { label: 'Jira CSV', mapping: { summary: 'Summary', key: 'Issue key', steps: 'Description' } },
    ado: { label: 'Azure DevOps CSV', mapping: { summary: 'Title', key: 'ID', steps: 'Repro Steps' } },
  };
  const CAPS = { summary: 200, expected: 500, actual: 500, key: 64, steps: 1000, given: 300 };

  // RFC 4180 with the usual mess: a BOM, CRLF or lone CR, quoted cells with "" and embedded commas or newlines, a missing final newline, and
  // a ;-separated or tab-separated export (the separator is read from the first record). Returns rows of cells; a blank row is dropped.
  function parse(text) {
    let t = String(text == null ? '' : text);
    if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
    const sep = detectSeparator(t);
    const rows = []; let row = [], cell = '', q = false, any = false;
    const endCell = () => { row.push(cell); cell = ''; any = true; };
    const endRow = () => { endCell(); if (!(row.length === 1 && row[0] === '')) rows.push(row); row = []; any = false; };
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) {
        if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === sep) endCell();
      else if (c === '\r') { if (t[i + 1] === '\n') i++; endRow(); }
      else if (c === '\n') endRow();
      else cell += c;
    }
    if (any || cell !== '') endRow();
    return rows;
  }
  function detectSeparator(t) {
    let q = false; const n = { ',': 0, ';': 0, '\t': 0 };
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '"') q = !q;
      else if (!q && (c === '\n' || c === '\r')) break;
      else if (!q && c in n) n[c]++;
    }
    return n[';'] > n[','] && n[';'] >= n['\t'] ? ';' : n['\t'] > n[','] ? '\t' : ',';
  }

  // The preset whose headers the file has, or null: Jira has Summary and Issue key; Azure DevOps has Title and ID.
  function detectPreset(headers) {
    const has = h => headers.some(x => norm(x) === norm(h));
    for (const [k, p] of Object.entries(PRESETS)) if (has(p.mapping.summary) && has(p.mapping.key)) return k;
    return null;
  }
  const norm = s => String(s == null ? '' : s).trim().toLowerCase();
  // The index of a header, first one winning (Jira repeats Comment, Labels and others), compared without case.
  const col = (headers, name) => (name ? headers.findIndex(h => norm(h) === norm(name)) : -1);

  // Cleaned text of one cell: control characters out, whitespace folded to single spaces, at most `cap` characters.
  function clean(v, cap) {
    // eslint-disable-next-line no-control-regex
    const t = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length > cap ? `${t.slice(0, cap - 1)}…` : t;
  }
  // A mapping with only known fields and string values (the shape saved in designc.json), or null when it names no summary.
  function mappingOf(m) {
    if (!m || typeof m !== 'object') return null;
    const out = {};
    for (const f of FIELDS) if (typeof m[f] === 'string' && m[f].trim()) out[f] = m[f].trim();
    return out.summary ? out : null;
  }
  // What a mapping needs of a file: the headers it names that the file lacks.
  function missing(headers, mapping) {
    return FIELDS.filter(f => mapping[f] && col(headers, mapping[f]) < 0).map(f => mapping[f]);
  }

  // The lines of a CSV under a mapping. existing: the tracker keys the target item already has (a re-import adds nothing twice).
  // Returns {lines: [{summary, expected, actual, key, steps}], skipped: [{row, why}], missing: [headers the mapping names and the file lacks]}.
  function rows(text, mapping, { existing = [] } = {}) {
    const all = parse(text), out = { lines: [], skipped: [], missing: [] };
    if (!all.length) { out.skipped.push({ row: 0, why: 'The file is empty.' }); return out; }
    const headers = all[0].map(h => String(h).trim()), m = mappingOf(mapping);
    if (!m) { out.skipped.push({ row: 0, why: 'The mapping has no summary column.' }); return out; }
    out.missing = missing(headers, m);
    if (col(headers, m.summary) < 0) return out;
    const idx = Object.fromEntries(FIELDS.map(f => [f, col(headers, m[f])]));
    const have = new Set(existing.map(String)), seen = new Set();
    all.slice(1).forEach((r, i) => {
      const n = i + 2, pick = f => (idx[f] >= 0 ? clean(r[idx[f]], CAPS[f]) : '');
      const line = Object.fromEntries(FIELDS.map(f => [f, pick(f)]));
      if (!line.summary) return out.skipped.push({ row: n, why: 'no summary' });
      if (line.key && (have.has(line.key) || seen.has(line.key))) return out.skipped.push({ row: n, why: `${line.key} is already imported` });
      if (line.key) seen.add(line.key);
      out.lines.push(line);
    });
    return out;
  }

  return { FIELDS, LABELS, PRESETS, parse, detectPreset, mappingOf, missing, rows, clean, col };
})();
if (typeof module !== 'undefined') module.exports = BugImport;
