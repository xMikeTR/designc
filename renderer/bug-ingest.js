/* designc desktop: bug ingest from a Jira ticket's description (J1). Pure, no I/O, no dependencies. Dual-load like renderer/bug-import.js.
   Turns the markdown of a ticket (pasted, or saved by scripts/fetch-jira.py) into the fields of one bug line by its headings: no agent, no network.
   Text under a heading it does not know is returned in `unmapped`, never dropped; text before the first heading is `unmapped` with heading ''.
   There is no Preconditions field in Jira, so `given` comes from a heading when the text has one and is otherwise listed in `guessed`
   (the repro draft then starts from its own guess, and the card marks it "(guessed)"). The text is data: it is cleaned (control characters out,
   whitespace folded, length capped) and only ever written as quoted YAML by Work.lineEntry. */
const BugIngest = (() => {
  const FIELDS = ['summary', 'key', 'steps', 'expected', 'actual', 'given'];
  const LABELS = { summary: 'Summary (one line)', key: 'Jira key', steps: 'Repro steps', expected: 'Expected', actual: 'Actual', given: 'Starting state' };
  const CAPS = { summary: 200, key: 64, steps: 1000, expected: 500, actual: 500, given: 300 };
  const KEY = /^[A-Z][A-Z0-9_]{0,30}-\d{1,10}$/;
  const SYNONYMS = {
    steps: ['steps to reproduce', 'steps', 'repro steps', 'reproduction steps', 'how to reproduce'],
    expected: ['expected', 'expected result', 'expected results', 'expected behaviour', 'expected behavior'],
    actual: ['actual', 'actual result', 'actual results', 'actual behaviour', 'actual behavior', 'observed'],
    given: ['preconditions', 'pre-conditions', 'given', 'setup', 'environment', 'context'],
  };

  // Cleaned one-line text: control characters out, whitespace folded, at most `cap` characters.
  function clean(v, cap) {
    // eslint-disable-next-line no-control-regex
    const t = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length > cap ? `${t.slice(0, cap - 1)}…` : t;
  }
  // The heading a line is, or null: `#`..`######`, Jira `h1.`..`h6.`, or a line that is only bold (`*x*`, `**x**`, `**x:**`). Text of the heading, unformatted.
  function headingOf(line, wiki) {
    const l = line.trim();
    let m = /^#{1,6}\s+(.+?)\s*#*$/.exec(l) || /^h[1-6]\.\s*(.+)$/i.exec(l) || /^\*\*([^*].*?)\*\*:?$/.exec(l) || /^\*([^*\s][^*]*?)\*:?$/.exec(l);
    if (!m) return null;
    const t = m[1].replace(/\*+/g, '').trim().replace(/:\s*$/, '').trim();
    // In Jira wiki text a line starting with a single `# ` is a numbered-list item, not a title, unless it names a section we know
    // (`# Steps to reproduce`). `##` and deeper stay headings. In Markdown every `# ` line is a heading.
    if (wiki && /^#\s/.test(l) && !fieldOf(t)) return null;
    return t;
  }
  const norm = s => String(s).toLowerCase().replace(/\s+/g, ' ').replace(/:$/, '').trim();
  function fieldOf(heading) {
    const h = norm(heading);
    return FIELDS.find(f => (SYNONYMS[f] || []).includes(h)) || null;
  }

  // Jira wiki text, told by its own markers (`h2.` headings, {code}/{noformat}/{panel}/{quote} blocks). Text without them is Markdown.
  // A `*Bold*` heading line followed by `# ` items is wiki too (Markdown has no such list), and so are two `# ` lines in a row (a list, not two titles).
  const isWiki = text => /^\s*h[1-6]\.\s/im.test(text) || /\{(code|noformat|panel|quote)[:}]/i.test(text)
    || /^[ \t]*\*[^*\s][^*\n]*\*:?[ \t]*\n[ \t]*#[ \t]+\S/m.test(text)
    || /^[ \t]*#[ \t]+\S[^\n]*\n[ \t]*#[ \t]+\S/m.test(text);
  // parse(markdown, {key, summary, format}) (format: 'markdown' | 'wiki' | 'auto', the default, which reads text as wiki only when it has wiki markers) -> {fields, unmapped: [{heading, text}], guessed: [field]}. Headings inside a ``` fence are text.
  function parse(markdown, { key = '', summary = '', format = 'auto' } = {}) {
    const text = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n');
    const wiki = format === 'wiki' || (format === 'auto' && isWiki(text));
    const secs = [{ heading: '', field: null, body: [] }];
    let fence = false, n = 0;
    for (const raw of text.split('\n')) {
      let line = raw;
      // A fence marker toggles once per occurrence: a one-line ```x``` or {code}x{code} opens and closes on the same line.
      if (/^\s*(```|\{code)/.test(line) && ((line.match(/```|\{code[:}]/g) || []).length % 2)) fence = !fence;
      const h = fence ? null : headingOf(line, wiki);
      // A wiki numbered list (`# one`, `# two`) is kept as "1. one", "2. two" in the section's text.
      const li = wiki && !fence && h == null ? /^\s*#\s+(.*)$/.exec(line) : null;
      n = li ? n + 1 : 0;
      if (li) line = `${n}. ${li[1]}`;
      if (h != null) secs.push({ heading: h, field: fieldOf(h), body: [] });
      else secs[secs.length - 1].body.push(line);
    }
    const got = {}, unmapped = [];
    for (const s of secs) {
      const body = s.body.join('\n').trim();
      if (!body) continue;
      if (s.field) got[s.field] = got[s.field] ? `${got[s.field]}\n${body}` : body;
      else unmapped.push({ heading: s.heading, text: body });
    }
    const fields = { summary: clean(summary, CAPS.summary), key: clean(key, CAPS.key) };
    for (const f of ['steps', 'expected', 'actual', 'given']) fields[f] = clean(got[f] || '', CAPS[f]);
    return { fields, unmapped, guessed: fields.given ? [] : ['given'] };
  }

  // The unmapped sections the person assigned to a field, appended to it. assignments: {<index in unmapped>: field}; others stay unmapped.
  // Returns the same shape as parse (a given that was assigned is no longer guessed).
  function assign(parsed, assignments = {}) {
    const fields = { ...parsed.fields }, left = [];
    parsed.unmapped.forEach((u, i) => {
      const f = assignments[i];
      if (!FIELDS.includes(f) || f === 'key') return left.push(u);
      const add = `${u.heading ? `${u.heading}: ` : ''}${u.text}`;
      fields[f] = clean(fields[f] ? `${fields[f]} ${f === 'summary' ? u.text : add}` : (f === 'summary' ? u.text : add), CAPS[f]);
    });
    return { fields, unmapped: left, guessed: fields.given ? [] : ['given'] };
  }

  // The body of a saved issue file (scripts/fetch-jira.py): {key, title, body}. The front matter and the `# <title>` line are not part of the description.
  function split(fileText) {
    let t = String(fileText == null ? '' : fileText).replace(/\r\n?/g, '\n'), key = '', title = '', format = 'auto';
    const m = /^---\n([\s\S]*?)\n---\n?/.exec(t);
    if (m) {
      key = ((/^id:\s*(.+)$/m.exec(m[1]) || [])[1] || '').trim();
      title = ((/^title:\s*(.+)$/m.exec(m[1]) || [])[1] || '').trim();
      format = ((/^description-format:\s*(\w+)/m.exec(m[1]) || [])[1] || 'auto').trim();
      t = t.slice(m[0].length);
    }
    if (m) t = t.replace(/^\s*# .*(\n|$)/, ''); // the saved file's own title line; pasted text with no front matter may start with a real heading
    return { key, title, format: format === 'markdown' ? 'markdown' : 'auto', body: t.trim() };
  }

  // Issue keys from what the person typed (spaces, commas, newlines), in order, once each. {keys, bad: [what did not look like a key]}.
  function keysOf(input) {
    const keys = [], bad = [];
    for (const k of String(input == null ? '' : input).split(/[\s,;]+/).filter(Boolean).map(x => x.toUpperCase())) {
      if (!KEY.test(k)) bad.push(k.slice(0, 40)); else if (!keys.includes(k)) keys.push(k);
    }
    return { keys, bad };
  }

  // What the person confirmed in the preview form, checked as it will be written: the unmapped sections they assigned count (so one can
  // supply the summary), and the key must look like a Jira key and not already be a line (`have`: keys of the target and of lines earlier in
  // this import). values: the form's fields plus `u<i>` for each unmapped section. -> {errors: [text], line, key}.
  function confirm(parsed, values, have) {
    const by = {}; parsed.unmapped.forEach((_, i) => { if (values[`u${i}`]) by[i] = values[`u${i}`]; });
    const key = String(values.key == null ? '' : values.key).trim().toUpperCase();
    const fields = assign({ fields: { ...parsed.fields, ...Object.fromEntries(FIELDS.map(f => [f, values[f]])), key }, unmapped: parsed.unmapped }, by).fields;
    const errors = [];
    if (key && !KEY.test(key)) errors.push('That is not a Jira key like ABC-123.');
    else if (key && have && have.has(key)) errors.push(`${key} is already a bug line here.`);
    const r = toLine(fields);
    if (r.error) errors.push(r.error);
    return { errors, line: r.line, key };
  }

  // The line for Work.addLines from confirmed fields: only non-empty values. A summary is required: {error} without one.
  function toLine(fields) {
    const f = Object.fromEntries(FIELDS.map(k => [k, clean(fields && fields[k], CAPS[k])]));
    if (!f.summary) return { error: 'A bug line needs a summary.' };
    const line = { summary: f.summary };
    for (const k of ['expected', 'actual', 'key', 'steps', 'given']) if (f[k]) line[k] = f[k];
    return { line };
  }

  // The Jira site address that may receive the token (main passes it to the fetch script as an argument): a plain https site root, http only for
  // localhost; never option-shaped, no credentials, query or fragment in it. The clean address, or null.
  function jiraBase(v) {
    if (typeof v !== 'string') return null;
    const t = v.trim();
    // A control character in a ticket key is exactly what this rejects, so the range is intended.
    // eslint-disable-next-line no-control-regex
    if (!t || t.startsWith('-') || /[\s\u0000-\u001f]/.test(t)) return null;
    let u; try { u = new URL(t); } catch { return null; }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local)) || u.username || u.password || u.search || u.hash) return null;
    return t;
  }

  return { jiraBase, FIELDS, LABELS, CAPS, KEY, SYNONYMS, parse, assign, confirm, split, keysOf, toLine, clean, headingOf };
})();
if (typeof module !== 'undefined') module.exports = BugIngest;
