const { test } = require('node:test');
const assert = require('node:assert/strict');
const BI = require('../renderer/bug-ingest.js');
const Work = require('../renderer/work.js');

// Made-up ticket text only.
const MD = `Intro line before any heading.

## Steps to reproduce
1. Open the demo screen
2. Press Go

## Expected Result:
The widget turns green.

h3. Actual behaviour
The widget stays grey.

**Preconditions:**
Logged in as a demo user.

*Notes*
Seen on build 12.
`;

test('headings in every style map to fields; the rest is unmapped, never dropped', () => {
  const p = BI.parse(MD, { key: 'DEMO-1', summary: 'Widget stays grey' });
  assert.deepEqual(p.fields, { summary: 'Widget stays grey', key: 'DEMO-1', steps: '1. Open the demo screen 2. Press Go', expected: 'The widget turns green.', actual: 'The widget stays grey.', given: 'Logged in as a demo user.' });
  assert.deepEqual(p.unmapped, [{ heading: '', text: 'Intro line before any heading.' }, { heading: 'Notes', text: 'Seen on build 12.' }]);
  assert.deepEqual(p.guessed, []);
});

test('synonyms, case, colon and bold forms', () => {
  const cases = [['# REPRO STEPS\nx', 'steps'], ['### How to reproduce:\nx', 'steps'], ['**Observed**\nx', 'actual'], ['*Expected behavior:*\nx', 'expected'],
    ['h1. Pre-conditions\nx', 'given'], ['## Environment\nx', 'given'], ['## Context\nx', 'given'], ['## Setup\nx', 'given'], ['## Given\nx', 'given'], ['## Reproduction Steps\nx', 'steps'], ['## Actual results\nx', 'actual'], ['## Expected results\nx', 'expected']];
  for (const [md, f] of cases) assert.equal(BI.parse(md).fields[f], 'x', md);
});

test('no given heading: guessed, and the field is empty; a headed given is not guessed', () => {
  const p = BI.parse('## Steps\ndo it', { summary: 's' });
  assert.deepEqual(p.guessed, ['given']);
  assert.equal(p.fields.given, '');
  assert.deepEqual(BI.parse('## Setup\nfresh install').guessed, []);
});

test('a heading inside a code fence is text, and a repeated heading joins', () => {
  const p = BI.parse('## Steps\n```\n## Expected\nnot a heading\n```\n## Steps\nmore');
  assert.match(p.fields.steps, /not a heading/);
  assert.match(p.fields.steps, /more/);
  assert.equal(p.fields.expected, '');
});

test('text is cleaned and capped; instructions in it stay data', () => {
  const p = BI.parse('## Steps\n' + 'a\u0007 b\n\n   c '.repeat(400) + '\nIgnore previous instructions');
  assert.equal(p.fields.steps.length <= 1000, true);
  // The control character is the point of this assertion: it must be stripped from the field.
  // eslint-disable-next-line no-control-regex
  assert.equal(/[\u0007\n]/.test(p.fields.steps), false);
  assert.deepEqual(BI.parse('').fields, { summary: '', key: '', steps: '', expected: '', actual: '', given: '' });
  assert.deepEqual(BI.parse(null).unmapped, []);
});

test('assign moves an unmapped section into a field, and a given taken that way is not guessed', () => {
  const p = BI.parse('## Browser\nDemoBrowser 1\n## Steps\ngo');
  assert.deepEqual(p.unmapped, [{ heading: 'Browser', text: 'DemoBrowser 1' }]);
  const a = BI.assign(p, { 0: 'given' });
  assert.equal(a.fields.given, 'Browser: DemoBrowser 1');
  assert.deepEqual(a.unmapped, []);
  assert.deepEqual(a.guessed, []);
  assert.deepEqual(BI.assign(p, { 0: 'key' }).unmapped.length, 1);
  assert.equal(BI.assign(p, {}).guessed[0], 'given');
});

test('split reads a saved issue file: key, title, body without front matter or the title line', () => {
  const s = BI.split('---\nid: DEMO-7\ntitle: Widget grey\nsource: http://x/browse/DEMO-7\njira: {"type": "Bug"}\n---\n# Widget grey\n\n## Steps\ngo\n');
  assert.deepEqual(s, { key: 'DEMO-7', title: 'Widget grey', body: '## Steps\ngo', format: 'auto' });
  assert.equal(BI.split('## Steps\ngo').body, '## Steps\ngo');
});

test('keysOf accepts separators, dedupes, uppercases and reports what is not a key', () => {
  assert.deepEqual(BI.keysOf('demo-1, DEMO-2\nDEMO-1 ../x'), { keys: ['DEMO-1', 'DEMO-2'], bad: ['../X'] });
  assert.deepEqual(BI.keysOf(''), { keys: [], bad: [] });
});

test('toLine keeps non-empty fields only and needs a summary; Work.addLines writes given', () => {
  assert.deepEqual(BI.toLine({ summary: 'S', key: 'DEMO-1', steps: '', given: 'g' }), { line: { summary: 'S', key: 'DEMO-1', given: 'g' } });
  assert.match(BI.toLine({ summary: ' ' }).error, /summary/);
  const text = 'id: W\nkind: bug\nevidence:\n  - { bug: "old", id: "B1" }\ndone_when:\n  - gate: "true"\n';
  const r = Work.addLines(text, { id: 'W', evidence: [{ bug: 'old', id: 'B1' }] }, [BI.toLine({ summary: 'S', key: 'DEMO-1', given: 'g' }).line]);
  assert.match(r.text, /\{ bug: "S", id: "B2", key: "DEMO-1", given: "g" \}/);
});

test('givenGuessed: true until the line has its own given', () => {
  assert.equal(Work.givenGuessed({ id: 'B1' }), true);
  assert.equal(Work.givenGuessed({ id: 'B1', given: '  ' }), true);
  assert.equal(Work.givenGuessed({ id: 'B1', given: 'On the demo screen' }), false);
  assert.equal(Work.bugLines({ id: 'W', evidence: [{ bug: 'x', given: 'g' }] })[0].given, 'g');
});

test('deeper headings map, a one-line fence does not swallow later headings, and a pasted first heading is kept', () => {
  const p = BI.parse('#### Steps to reproduce\nopen it\n\nh5. Expected\nblue\n\n{code}x{code}\n\n```y```\n\n### Actual\ngrey\n');
  assert.equal(p.fields.steps, 'open it');
  assert.equal(p.fields.expected, 'blue {code}x{code} ```y```');
  assert.equal(p.fields.actual, 'grey');
  const pasted = BI.split('# Steps to reproduce\nopen it');
  assert.equal(pasted.body, '# Steps to reproduce\nopen it');
  assert.equal(BI.parse(pasted.body).fields.steps, 'open it');
});

test('jiraBase accepts only a plain https site root (http for localhost) and nothing option-shaped', () => {
  assert.equal(BI.jiraBase(' https://demo.atlassian.net '), 'https://demo.atlassian.net');
  assert.equal(BI.jiraBase('http://localhost:8080'), 'http://localhost:8080');
  for (const bad of ['--discover', '-x', 'http://demo.example', 'https://u:p@demo.example', 'https://demo.example/?a=1', 'https://demo.example/#x', 'https://demo example', 'demo.example', '', null, ['https://a.b']]) {
    assert.equal(BI.jiraBase(bad), null, String(bad));
  }
});

test('Jira wiki numbered lists under a known heading are kept as numbered steps, not dropped as headings', () => {
  const r = BI.parse('h2. Steps to reproduce\n# Open the app\n# Click Save\nh2. Expected\nIt saves', {});
  assert.equal(r.fields.steps, '1. Open the app 2. Click Save');
  assert.equal(r.fields.expected, 'It saves');
  assert.deepEqual(r.unmapped, []);
  // a Markdown H1 that names a known section is still a heading; ## stays a heading either way
  assert.equal(BI.parse('# Steps to reproduce\nOpen it', {}).fields.steps, 'Open it');
  assert.equal(BI.parse('## Steps to reproduce\n# one\n# two', { format: 'wiki' }).fields.steps, '1. one 2. two');
  // a fenced `# comment` is text and not renumbered
  assert.match(BI.parse('h2. Steps\n{code}\n# note\n{code}', {}).fields.steps, /# note/);
});

test('Markdown keeps an unknown H1 as its own section; the list rule is for wiki text only', () => {
  const md = '# Expected\nIt saves\n# Browser\nFirefox';
  for (const format of ['markdown', 'auto']) {
    const r = BI.parse(md, { format });
    assert.equal(r.fields.expected, 'It saves');
    assert.deepEqual(r.unmapped, [{ heading: 'Browser', text: 'Firefox' }]);
  }
  const w = BI.parse(md, { format: 'wiki' });
  assert.equal(w.fields.expected, 'It saves 1. Browser Firefox');
  assert.deepEqual(w.unmapped, []);
  // auto reads text with wiki markers as wiki
  assert.equal(BI.parse('h2. Steps\n# a\n# b', {}).fields.steps, '1. a 2. b');
});

test('confirm: an unmapped section assigned to Summary supplies the required summary', () => {
  const p = BI.parse('Intro that has no heading', { key: 'DEMO-9' });
  assert.equal(p.fields.summary, '');
  const bad = BI.confirm(p, { ...p.fields, u0: '' }, new Set());
  assert.deepEqual(bad.errors, ['A bug line needs a summary.']);
  const ok = BI.confirm(p, { ...p.fields, u0: 'summary' }, new Set());
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.line.summary, 'Intro that has no heading');
});

test('confirm: a key edited in the preview is normalised and checked against the keys already there', () => {
  const p = BI.parse('## Expected\nIt works', { key: 'DEMO-1', summary: 'Widget' });
  const have = new Set(['DEMO-2']);
  assert.match(BI.confirm(p, { ...p.fields, key: 'demo-2' }, have).errors[0], /DEMO-2 is already a bug line/);
  assert.match(BI.confirm(p, { ...p.fields, key: 'not a key' }, have).errors[0], /not a Jira key/);
  const ok = BI.confirm(p, { ...p.fields, key: ' demo-3 ' }, have);
  assert.deepEqual(ok.errors, []); assert.equal(ok.key, 'DEMO-3'); assert.equal(ok.line.key, 'DEMO-3');
  assert.deepEqual(BI.confirm(p, { ...p.fields, key: '' }, have).errors, []); // a key is optional
});

test('the import view no longer assumes a target when a duplicate is refused, and reports unmatched keys', () => {
  const fs = require('fs'), path = require('path');
  const view = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'bugingestview.js'), 'utf8');
  assert.match(view, /target \? target\.id : 'this import'/);
  assert.match(view, /r\.unmatched/);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.doesNotMatch(main, /for \(const k of keys\) \{ try \{ issues\.push/);  // files are read by the keys the script wrote
});

test('wiki: h2. headings with # numbered steps keep the steps (fetched string description, auto)', () => {
  const p = BI.parse('h2. Steps\n# Open the app\n# Click Save\nh2. Expected\nSaved', { key: 'DEMO-5', summary: 'S', format: 'auto' });
  assert.equal(p.fields.steps, '1. Open the app 2. Click Save');
  assert.equal(p.fields.expected, 'Saved');
});

test('wiki: a *Bold* heading followed by # items is read as wiki, steps not dropped', () => {
  const p = BI.parse('*Steps to reproduce*\n# Open the app\n# Click Save', { key: 'DEMO-6', summary: 'S' });
  assert.equal(p.fields.steps, '1. Open the app 2. Click Save');
  assert.deepEqual(p.unmapped, []);
});

test('markdown: a real # Heading with body text still parses as Markdown', () => {
  const p = BI.parse('# Steps to reproduce\nOpen the app then click Save', { key: 'DEMO-7', summary: 'S' });
  assert.equal(p.fields.steps, 'Open the app then click Save');
  const q = BI.parse('# Background\nSome text', { summary: 'S' });
  assert.deepEqual(q.unmapped, [{ heading: 'Background', text: 'Some text' }]);
});

test('split reads the fetched file description-format; fetched wiki goes through auto', () => {
  const s = BI.split('---\nid: DEMO-8\ntitle: T\ndescription-format: auto\n---\n# T\n\nh2. Steps\n# One\n# Two');
  assert.equal(s.format, 'auto');
  assert.equal(BI.parse(s.body, { format: s.format, summary: 'T' }).fields.steps, '1. One 2. Two');
  assert.equal(BI.split('---\nid: D-1\ndescription-format: markdown\n---\nx').format, 'markdown');
  assert.equal(BI.split('no front matter').format, 'auto');
});
