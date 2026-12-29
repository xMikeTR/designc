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
  // The heading a line is, or null: `#`..`###`, Jira `h1.`..`h3.`, or a line that is only bold (`*x*`, `**x**`, `**x:**`). Text of the heading, unformatted.
  function headingOf(line) {
    const l = line.trim();
    let m = /^#{1,3}\s+(.+?)\s*#*$/.exec(l) || /^h[1-3]\.\s*(.+)$/i.exec(l) || /^\*\*([^*].*?)\*\*:?$/.exec(l) || /^\*([^*\s][^*]*?)\*:?$/.exec(l);
    if (!m) return null;
    return m[1].replace(/\*+/g, '').trim().replace(/:\s*$/, '').trim();
  }
  const norm = s => String(s).toLowerCase().replace(/\s+/g, ' ').replace(/:$/, '').trim();
  function fieldOf(heading) {
    const h = norm(heading);
    return FIELDS.find(f => (SYNONYMS[f] || []).includes(h)) || null;
  }

  // parse(markdown, {key, summary}) -> {fields, unmapped: [{heading, text}], guessed: [field]}. Headings inside a ``` fence are text.
  function parse(markdown, { key = '', summary = '' } = {}) {
    const text = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n');
    const secs = [{ heading: '', field: null, body: [] }];
    let fence = false;
    for (const line of text.split('\n')) {
      if (/^\s*(```|\{code)/.test(line)) fence = !fence;
      const h = fence ? null : headingOf(line);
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
    let t = String(fileText == null ? '' : fileText).replace(/\r\n?/g, '\n'), key = '', title = '';
    const m = /^---\n([\s\S]*?)\n---\n?/.exec(t);
    if (m) {
      key = ((/^id:\s*(.+)$/m.exec(m[1]) || [])[1] || '').trim();
      title = ((/^title:\s*(.+)$/m.exec(m[1]) || [])[1] || '').trim();
      t = t.slice(m[0].length);
    }
    t = t.replace(/^\s*# .*\n/, '');
    return { key, title, body: t.trim() };
  }

  // Issue keys from what the person typed (spaces, commas, newlines), in order, once each. {keys, bad: [what did not look like a key]}.
  function keysOf(input) {
    const keys = [], bad = [];
    for (const k of String(input == null ? '' : input).split(/[\s,;]+/).filter(Boolean).map(x => x.toUpperCase())) {
      if (!KEY.test(k)) bad.push(k.slice(0, 40)); else if (!keys.includes(k)) keys.push(k);
    }
    return { keys, bad };
  }

  // The line for Work.addLines from confirmed fields: only non-empty values. A summary is required: {error} without one.
  function toLine(fields) {
    const f = Object.fromEntries(FIELDS.map(k => [k, clean(fields && fields[k], CAPS[k])]));
    if (!f.summary) return { error: 'A bug line needs a summary.' };
    const line = { summary: f.summary };
    for (const k of ['expected', 'actual', 'key', 'steps', 'given']) if (f[k]) line[k] = f[k];
    return { line };
  }

  return { FIELDS, LABELS, CAPS, KEY, SYNONYMS, parse, assign, split, keysOf, toLine, clean, headingOf };
})();
if (typeof module !== 'undefined') module.exports = BugIngest;
