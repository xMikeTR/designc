// Text helpers for the dbt-files adapter. Jinja is never rendered: calls such as ref(), source() and config() are found by
// pattern, and anything that is not a plain string literal is reported as dynamic by the caller, never guessed.
// Every function keeps offsets and line breaks, so a match maps back to a line of the original file.

const blank = s => s.replace(/[^\n]/g, ' ');

// {# comments #} and {% raw %}...{% endraw %} bodies become spaces. A `-- {{ ref('x') }}` SQL comment is NOT stripped:
// dbt still reads a ref in a SQL comment as a dependency, so the scan agrees with dbt.
function stripJinjaNoise(text) {
  return text
    .replace(/\{#[\s\S]*?#\}/g, blank)
    .replace(/(\{%-?\s*raw\s*-?%\})([\s\S]*?)(\{%-?\s*endraw\s*-?%\})/g, (m, a, b, c) => a + blank(b) + c);
}

// Blanks SQL comments (-- and /* */) outside string literals, for the procedure scan only.
function stripSqlComments(text) {
  let out = '', i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '-' && d === '-') { let j = text.indexOf('\n', i); if (j < 0) j = n; out += blank(text.slice(i, j)); i = j; }
    else if (c === '/' && d === '*') { let j = text.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; out += blank(text.slice(i, j)); i = j; }
    else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === c) { if (text[j + 1] === c) { j += 2; continue; } break; }
        j++;
      }
      j = Math.min(j + 1, n); out += text.slice(i, j); i = j;
    } else { out += c; i++; }
  }
  return out;
}

// 1-based line of an offset. `lineOf(text)` precomputes the line starts once.
function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return idx => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

// The [start, end) spans of {{ ... }} and {% ... %} in a text.
function jinjaSpans(text) {
  const spans = [], re = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;
  let m;
  while ((m = re.exec(text))) spans.push([m.index, m.index + m[0].length]);
  return spans;
}
const inSpans = (spans, idx) => {
  let lo = 0, hi = spans.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1, [a, b] = spans[mid]; if (idx < a) hi = mid - 1; else if (idx >= b) lo = mid + 1; else return true; }
  return false;
};

// Splits the arguments of a call whose "(" is at `open`. Returns {args: [raw text], end} or null when it never closes.
function splitArgs(text, open) {
  const args = []; let depth = 0, cur = '', q = null;
  for (let i = open + 1; i < text.length; i++) {
    const c = text[i];
    if (q) { cur += c; if (c === '\\') { cur += text[i + 1] || ''; i++; } else if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === '(' || c === '[' || c === '{') { depth++; cur += c; continue; }
    if (c === ']' || c === '}') { depth--; cur += c; continue; }
    if (c === ')') { if (depth === 0) { if (cur.trim() || args.length) args.push(cur.trim()); return { args, end: i + 1 }; } depth--; cur += c; continue; }
    if (c === ',' && depth === 0) { args.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  return null;
}

// 'x' or "x" with no quote inside: the only argument form that names a model. Anything else is dynamic.
const literal = a => { const m = /^(?:'([^'\\]*)'|"([^"\\]*)")$/.exec(a.trim()); return m ? (m[1] !== undefined ? m[1] : m[2]) : null; };
const kwarg = a => { const m = /^([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]*)$/.exec(a); return m ? [m[1], m[2].trim()] : null; };

// Calls of ref(), source() or config(), also written dbt.ref(...) in a Python model. In SQL a call counts only inside {{ }} or {% %}.
function findCalls(text, { jinjaOnly = true, names = ['ref', 'source', 'config'] } = {}) {
  const spans = jinjaOnly ? jinjaSpans(text) : null, out = [];
  const re = new RegExp(`(?<![\\w$.])(?:dbt\\.)?(${names.join('|')})\\s*\\(`, 'g');
  let m;
  while ((m = re.exec(text))) {
    if (jinjaOnly && !inSpans(spans, m.index)) continue;
    const open = m.index + m[0].length - 1, got = splitArgs(text, open);
    const pos = [], kw = {};
    if (got) for (const a of got.args) { const k = kwarg(a); if (k && !/^(['"])/.test(a.trim())) kw[k[0]] = k[1]; else pos.push(a); }
    out.push({ fn: m[1], index: m.index, args: got ? pos : null, kwargs: kw, raw: got ? text.slice(m.index, got.end) : text.slice(m.index, m.index + 60).split('\n')[0] });
    if (got) re.lastIndex = got.end;
  }
  return out;
}

// What a ref() or source() call names, or why it cannot be said: {kind:'ref', pkg, name} | {kind:'source', source, table} | {dynamic: why}.
function target(call) {
  if (!call.args) return { dynamic: 'the call is never closed' };
  const lits = call.args.map(literal);
  if (call.fn === 'ref') {
    if (!call.args.length || call.args.length > 2) return { dynamic: 'ref() takes one or two names' };
    if (lits.some(x => x == null || x === '')) return { dynamic: 'dynamic ref: the model name is not a string literal' };
    return call.args.length === 2 ? { kind: 'ref', pkg: lits[0], name: lits[1] } : { kind: 'ref', pkg: null, name: lits[0] };
  }
  if (call.args.length !== 2 || lits.some(x => x == null || x === '')) return { dynamic: 'dynamic source: the source and table names are not string literals' };
  return { kind: 'source', source: lits[0], table: lits[1] };
}

// A config(...) value that is a literal: string, true or false. Anything else is not read.
function configValue(raw) {
  if (raw == null) return undefined;
  const s = literal(raw); if (s != null) return s;
  const b = /^(true|false)$/i.exec(raw.trim()); return b ? b[1].toLowerCase() === 'true' : undefined;
}

module.exports = { stripJinjaNoise, stripSqlComments, lineIndex, jinjaSpans, findCalls, target, literal, configValue, splitArgs };
