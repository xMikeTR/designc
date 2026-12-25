const { test } = require('node:test');
const assert = require('node:assert/strict');
const SC = require('../renderer/sentence-coverage.js');

const PAGE = `<h1>Orders</h1><p>A user can filter by reference. The total never goes below zero.</p>
<ul><li>Tags are saved with the order</li><li>Only admins can delete a tag.</li></ul><p>This replaces the old screen.</p>`;
const S = ['A user can filter by reference.', 'The total never goes below zero.', 'Tags are saved with the order', 'Only admins can delete a tag.', 'This replaces the old screen.'];

test('sentences: paragraphs, list items and rows are units; headings and markup are not sentences', () => {
  assert.deepEqual(SC.sentences(PAGE), S);
  assert.deepEqual(SC.sentences('# Title\n\nFirst point.\n\n- one item\n- two item\n\n| a | b |\n|---|---|\n| Admin | can delete |'), ['First point.', 'one item', 'two item', 'a b', 'Admin can delete']);
  assert.deepEqual(SC.sentences('---\nid: X\n---\nBody text here.'), ['Body text here.']);
  assert.deepEqual(SC.sentences(''), []);
  assert.deepEqual(SC.sentences(null), []);
});
test('sentences: e.g., decimals and abbreviations do not split', () => {
  assert.deepEqual(SC.sentences('Use a tag, e.g. a colour. The limit is 1.5 percent. Dr. Smith signs it off. Done!'),
    ['Use a tag, e.g. a colour.', 'The limit is 1.5 percent.', 'Dr. Smith signs it off.', 'Done!']);
  assert.deepEqual(SC.sentences('Is it audited? Yes. "Quoted." Then it stops.'), ['Is it audited?', 'Yes.', '"Quoted."', 'Then it stops.']);
  assert.deepEqual(SC.sentences('Fields &amp; labels<br>on two lines.'), ['Fields & labels', 'on two lines.']);
});
test('covers: the quote holds the sentence, or is a meaningful part of it', () => {
  const s = 'Only admins can delete a tag from an order after it has been sent.';
  assert.equal(SC.covers('Only admins can delete a tag from an order after it has been sent.', s), true);
  assert.equal(SC.covers('only admins can delete a tag from an order after it has been sent', s), false, 'case is not ignored');
  assert.equal(SC.covers('Only admins can delete a tag from an order after it has been sent', s), true, 'the closing dot is ignored');
  assert.equal(SC.covers('Only admins can delete a tag from an order', s), true, 'more than half, 3+ words');
  assert.equal(SC.covers('Only admins', s), false, 'a short fragment');
  assert.equal(SC.covers('delete a tag', s), false, 'under half');
  assert.equal(SC.covers('a', s), false);
  assert.equal(SC.covers('', s), false);
  assert.equal(SC.covers('Only admins can delete a tag', 'Only admins can delete a tagline'), false, 'word edges');
});
test('covers: one quote may span several sentences, each held whole', () => {
  const q = 'A user can filter by reference. The total never goes below zero.';
  assert.equal(SC.covers(q, 'A user can filter by reference.'), true);
  assert.equal(SC.covers(q, 'The total never goes below zero.'), true);
  assert.equal(SC.covers(q, 'The total'), false, 'a sentence the quote only starts with is not held whole');
});
test('quotesOf and verifySource: one quote or a list, verbatim whitespace aside, missing is fine', () => {
  assert.deepEqual(SC.quotesOf({ source: ' a  b ' }), ['a b']);
  assert.deepEqual(SC.quotesOf({ source: ['a', '', 'b'] }), ['a', 'b']);
  assert.deepEqual(SC.quotesOf({}), []);
  assert.deepEqual(SC.verifySource(undefined, PAGE), { sources: [] });
  assert.deepEqual(SC.verifySource('A user can  filter\nby reference.', PAGE), { sources: ['A user can filter by reference.'] });
  assert.deepEqual(SC.verifySource(['Tags are saved with the order', 'Only admins can delete a tag.'], PAGE).sources.length, 2);
  assert.match(SC.verifySource('Admins can delete tags.', PAGE).error, /is not in the requirement page/);
  assert.match(SC.verifySource('x', null).error, /could not be read/);
  assert.match(SC.verifySource(['x', ''], PAGE).error, /verbatim/);
  assert.match(SC.verifySource(5, PAGE).error, /verbatim/);
});
test('sourceYaml: nothing, one line, or a list', () => {
  assert.equal(SC.sourceYaml([]), '');
  assert.equal(SC.sourceYaml(['He said "no".']), 'source: "He said \\"no\\"."\n');
  assert.equal(SC.sourceYaml(['a', 'b']), 'source: ["a", "b"]\n');
});

const crit = (id, source, extra = {}) => ({ id, requirement: 'REQ-1', _path: `acceptance/${id}.yaml`, ...(source === undefined ? {} : { source }), ...extra });
const flat = (id, source) => ({ path: `test-scenarios/${id}.yaml`, rec: { id, requirement: 'REQ-1', source } });
const struct = (id, source, status) => ({ path: `test-scenarios/${id}.yaml`, rec: { id, requirement: 'REQ-1', screen: 's', steps: [], ...(status ? { status } : {}), source } });

test('build: what each sentence became, and the warnings', () => {
  const b = SC.build({
    pageText: PAGE, requirement: 'REQ-1',
    criteria: [crit('AC-1', S[0]), crit('AC-3', 'The total never goes below zero.', { verified_by: ['p'], p: { test: 't' } }), crit('AC-4', S[2]), crit('AC-9', undefined), crit('AC-8', 'This is gone from the page now.'), { ...crit('AC-X', S[3]), requirement: 'OTHER' }],
    testScenarios: [flat('ts-01', S[0]), struct('ts-02', S[0], 'bound'), struct('ts-03', S[4], 'minted')],
    quality: [], events: [{ kind: 'sentence_not_needed', requirement: 'REQ-1', sentence: S[4] + ' ', reason: 'background', by: 'me' }],
  });
  assert.equal(b.ok, true);
  const by = i => b.rows[i];
  assert.deepEqual(by(0).items.map(i => i.id), ['AC-1', 'ts-01', 'ts-02']);
  assert.equal(by(0).status, 'covered');
  assert.deepEqual(by(1).items.map(i => [i.kind, i.id]), [['P test', 'AC-3']]);
  assert.equal(by(1).status, 'covered');
  assert.equal(by(2).status, 'no_check');
  assert.equal(by(3).status, 'nothing', 'the other requirement\'s criterion does not count');
  assert.equal(by(4).status, 'no_check', 'a minted scenario is not a check; it quotes the sentence, so the waiver is not used');
  assert.equal(by(4).items[0].bound, false);
  assert.deepEqual(b.counts, { total: 5, nothing: 1, noCheck: 2, notNeeded: 0, covered: 4 });
  assert.deepEqual(b.unlinked.map(u => [u.id, u.why]), [['AC-9', 'no quote'], ['AC-8', 'its quote is not a sentence of the requirement now']]);
  assert.deepEqual(SC.summary(b), { line: '4 of 5 sentences covered', warn: '1 sentence went nowhere, 2 sentences have no check' });
});
test('build: not needed holds for the exact sentence only, undo clears it, a changed sentence shows again', () => {
  const ev = (sentence, extra = {}) => ({ kind: 'sentence_not_needed', requirement: 'REQ-1', sentence, reason: 'r', by: 'me', ...extra });
  const page = '<p>Alpha is first. Beta is second.</p>';
  let b = SC.build({ pageText: page, requirement: 'REQ-1', events: [ev('Alpha  is first.')] });
  assert.deepEqual(b.rows.map(r => r.status), ['not_needed', 'nothing']);
  assert.equal(b.rows[0].reason, 'r'); assert.equal(b.rows[0].by, 'me');
  assert.equal(b.counts.covered, 1);
  b = SC.build({ pageText: page, requirement: 'REQ-1', events: [ev('Alpha is first.'), ev('Alpha is first.', { undone: true })] });
  assert.equal(b.rows[0].status, 'nothing');
  b = SC.build({ pageText: '<p>Alpha is first today. Beta is second.</p>', requirement: 'REQ-1', events: [ev('Alpha is first.')] });
  assert.equal(b.rows[0].status, 'nothing', 'the sentence changed: the warning is back');
  b = SC.build({ pageText: page, requirement: 'OTHER', events: [ev('Alpha is first.')] });
  assert.equal(b.rows[0].status, 'nothing');
});
test('build: an unreadable page is not "all covered" and not "0 of N"', () => {
  assert.deepEqual(SC.build({ pageText: null, requirement: 'REQ-1' }), { ok: false, why: 'unreadable' });
  assert.deepEqual(SC.summary({ ok: false }), { line: '', warn: '' });
  const empty = SC.build({ pageText: '', requirement: 'REQ-1' });
  assert.deepEqual(empty.counts.total, 0);
});
test('build: a quality scenario counts as a check; a criterion that is not P does not', () => {
  const b = SC.build({ pageText: '<p>Reports load in two seconds.</p>', requirement: 'REQ-1', quality: [{ id: 'QAS-1', requirement: 'REQ-1', source: 'Reports load in two seconds.', _path: 'scenarios/QAS-1.yaml' }] });
  assert.deepEqual(b.rows[0].items.map(i => i.kind), ['Quality']);
  assert.equal(b.rows[0].status, 'covered');
});

test('the ledger takes sentence_not_needed, needs a reason and a person, and the agent writer checks and writes source', () => {
  const Ledger = require('../renderer/ledger.js');
  const ev = { kind: 'sentence_not_needed', by: 'sam', requirement: 'REQ-1', sentence: 'Hello.', reason: 'background' };
  assert.deepEqual(Ledger.validate(ev), []);
  assert.ok(Ledger.validate({ ...ev, reason: undefined }).length > 0);
  assert.deepEqual(Ledger.validate({ ...ev, undone: true }), []);
  const src = require('node:fs').readFileSync(require.resolve('../renderer/agent.js'), 'utf8');
  const i = src.indexOf('mint_acceptance: async (a, st) =>'), body = src.slice(i, src.indexOf('apply:', i));
  assert.ok(body.includes('SentenceCoverage.verifySource(a.source') && body.includes('SentenceCoverage.sourceYaml(sv.sources)'));
});

// ---- realistic page markup (review of the first version) ----
test('markup 1: inline tags vanish without a space; block tags, cells and br still separate', () => {
  assert.deepEqual(SC.sentences('<p>The <b>total</b>, once set, never drops.</p>'), ['The total, once set, never drops.']);
  assert.deepEqual(SC.sentences('<p>Delete <strong>T</strong>ag is hidden.</p>'), ['Delete Tag is hidden.']);
  assert.deepEqual(SC.sentences('<p>See <a href="x">the <em>old</em> page</a>, <code>a_b</code><sup>1</sup> and <span class="x">more</span>.</p>'), ['See the old page, a_b1 and more.']);
  assert.deepEqual(SC.sentences('<p>Link <ac:link><ri:page ri:content-title="X"/><ac:plain-text-link-body><![CDATA[Home]]></ac:plain-text-link-body></ac:link>s here.</p>').length, 1);
  assert.deepEqual(SC.sentences('<p>One line.<br/>Two line.</p><table><tr><td>Cell a</td><td>cell b</td></tr></table>'), ['One line.', 'Two line.', 'Cell a cell b']);
  assert.deepEqual(SC.sentences('<p>Use a < b and c > d.</p>'), ['Use a < b and c > d.']);
  assert.equal(SC.covers('The total, once set, never drops.', SC.sentences('<p>The <b>total</b>, once set, never drops.</p>')[0]), true);
  assert.deepEqual(SC.verifySource('The total, once set, never drops.', '<p>The <b>total</b>, once set, never drops.</p>'), { sources: ['The total, once set, never drops.'] });
});
test('markup 2: the common named entities are decoded', () => {
  assert.deepEqual(SC.sentences('<p>The user&rsquo;s &ldquo;name&rdquo; &ndash; or &lsquo;id&rsquo; &mdash; shows&hellip; &laquo;x&raquo; &copy; &reg; &trade; &euro;5 &bull; &middot; &times; &nbsp;ok.</p>'),
    ['The user\u2019s \u201cname\u201d \u2013 or \u2018id\u2019 \u2014 shows\u2026 \u00abx\u00bb \u00a9 \u00ae \u2122 \u20ac5 \u2022 \u00b7 \u00d7 ok.']);
  assert.deepEqual(SC.verifySource('The user\u2019s name is shown \u2013 always.', '<p>The user&rsquo;s name is shown &ndash; always.</p>'), { sources: ['The user\u2019s name is shown \u2013 always.'] });
  assert.deepEqual(SC.sentences('<p>Unknown &zzz; stays.</p>'), ['Unknown &zzz; stays.']);
});
test('markup 3: raw-form quotes, and quotes taken from the old tag-to-space text, still cover', () => {
  const p1 = '<p>Fields &amp; labels are shown.</p>', s1 = SC.sentences(p1)[0];
  assert.equal(SC.covers('Fields &amp; labels are shown.', s1), true);
  assert.deepEqual(SC.verifySource('Fields &amp; labels are shown.', p1), { sources: ['Fields & labels are shown.'] });
  const p2 = '<p>The <b>total</b> never drops.</p>';
  assert.equal(SC.covers('The <b>total</b> never drops.', SC.sentences(p2)[0]), true);
  assert.deepEqual(SC.verifySource('The <b>total</b> never drops.', p2), { sources: ['The total never drops.'] });
  const p3 = '<p>The <b>total</b>, once set, never drops.</p>';
  assert.equal(SC.covers('The total , once set, never drops.', SC.sentences(p3)[0]), true, 'old text');
  assert.equal(SC.covers('Delete T ag is hidden.', SC.sentences('<p>Delete <strong>T</strong>ag is hidden.</p>')[0]), true, 'old text, split word');
  assert.equal(SC.covers('The total, once set, drops never.', SC.sentences(p3)[0]), false);
  assert.deepEqual(SC.verifySource('The total , once set, never drops.', p3), { sources: ['The total , once set, never drops.'] });
  const b = SC.build({ pageText: p3, requirement: 'R', criteria: [{ id: 'A', requirement: 'R', verified_by: ['p'], source: 'The total , once set, never drops.', _path: 'a' }] });
  assert.equal(b.rows[0].status, 'covered');
  assert.equal(SC.build({ pageText: p1, requirement: 'R', criteria: [{ id: 'A', requirement: 'R', verified_by: ['p'], source: 'Fields &amp; labels are shown.', _path: 'a' }] }).rows[0].status, 'covered');
});
test('markup 4: a soft line wrap does not split a sentence', () => {
  assert.deepEqual(SC.sentences('A user can filter\nby reference and by\ndate at once.'), ['A user can filter by reference and by date at once.']);
  assert.deepEqual(SC.sentences('<p>A user can filter\n by reference at once.</p>'), ['A user can filter by reference at once.']);
  assert.deepEqual(SC.sentences('First para\nwraps here.\n\nSecond para.\n# Head\nThird line\nwraps.'), ['First para wraps here.', 'Second para.', 'Third line wraps.']);
  assert.deepEqual(SC.sentences('- item one\n  wraps on\n  three lines.\n- item two\n\nAfter the list.'), ['item one wraps on three lines.', 'item two', 'After the list.']);
  assert.deepEqual(SC.sentences('Intro line.\n| a | b |\n|---|---|\n| c | d |\nOutro line.\n---\nAfter rule.'), ['Intro line.', 'a b', 'c d', 'Outro line.', 'After rule.']);
  assert.deepEqual(SC.sentences('<ul><li>One item\nwrapped.</li><li>Two.</li></ul>'), ['One item wrapped.', 'Two.']);
});
test('markup 5: a page with no sentences says so, not "every sentence is covered"', () => {
  for (const p of ['', '<h1>Title</h1>', '# Only a heading\n\n## Another']) {
    const b = SC.build({ pageText: p, requirement: 'R' });
    assert.equal(b.ok, true); assert.equal(b.empty, true); assert.equal(b.counts.total, 0);
    assert.equal(SC.summary(b).line, 'No sentences found in the requirement text');
  }
  assert.equal(SC.build({ pageText: '<p>One.</p>', requirement: 'R' }).empty, false);
});
test('markup 6: a quote that is on the page but too short has its own reason', () => {
  const page = '<p>Only admins can delete a tag from an order after sending.</p><p>Prices never go below zero.</p>';
  const b = SC.build({ pageText: page, requirement: 'R', criteria: [
    { id: 'SHORT', requirement: 'R', source: 'Only admins', _path: 'x' }, { id: 'GONE', requirement: 'R', source: 'This line was removed from the page.', _path: 'y' }] });
  const w = id => b.unlinked.find(u => u.id === id).why;
  assert.equal(w('SHORT'), 'its quote is too short to cover a sentence');
  assert.equal(w('GONE'), 'its quote is not a sentence of the requirement now');
});

// ---- the real mint_acceptance, run with a readable page and no model: a good quote is written, a wrong one is refused
test('mint_acceptance (real code): writes a quote found on the page, refuses one that is not', async () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require.resolve('../renderer/agent.js'), 'utf8');
  const i = src.indexOf('  mint_acceptance: async (a, st) => {'), j = src.indexOf('\n  record_model_gap:', i);
  assert.ok(i > 0 && j > i);
  const Core = Object.assign(Object.create(require('../renderer/core.js')), { resolveElement: (m, n) => (n === 'Screen' ? { id: 'screen', name: 'Screen' } : null) });
  const A = { requirements: [{ id: 'QT-1' }], acceptance: [], work: [], importDir: '/pages', model: { label: () => 'Screen' }, cfg: {} };
  const env = { A, Core, SentenceCoverage: SC, AcceptanceDraft: require('../renderer/acceptance-draft.js'), PModel: require('../renderer/pmodel.js'),
    importPage: async () => ({ text: '<p>The <b>total</b>, once set, never drops &amp; costs $5 &ldquo;net&rdquo;.</p>', images: [] }),
    yamlStr: x => JSON.stringify(x), yamlList: l => `[${l.map(x => JSON.stringify(x)).join(', ')}]`, esc: x => String(x), plural: (n, w) => `${n} ${w}`,
    Work: { states: () => ({}) }, fillChecks: () => ({ error: 'no' }), AG: { approved: new Map() }, host: {}, jsyaml: require('js-yaml'), toast() {}, textOf: () => null };
  const names = Object.keys(env);
  const tool = new Function(...names, `return ({${src.slice(i, j)}\n}).mint_acceptance;`)(...names.map(n => env[n]));
  const base = { requirement: 'QT-1', element: 'Screen', verified_by: ['ui'], states: ['ready'], locators: {}, cases: [{ state: 'ready', given: 'a total', then: 'it stays' }] };
  const good = await tool({ ...base, source: 'The total, once set, never drops & costs $5 \u201cnet\u201d.' });
  assert.ok(!good.error, good.error);
  assert.match(good.files[0].text, /\nsource: "The total, once set, never drops & costs \$5 \u201cnet\u201d\."\n/);
  const raw = await tool({ ...base, source: 'The <b>total</b>, once set, never drops &amp; costs $5 &ldquo;net&rdquo;.' });
  assert.ok(!raw.error && raw.files[0].text.includes('source: "The total, once set, never drops & costs'), 'a raw-form quote is written in its normal form');
  const bad = await tool({ ...base, source: 'The total never drops.' });
  assert.match(bad.error, /not in the requirement page/); assert.equal(bad.files, undefined);
  assert.ok(!(await tool(base)).error, 'no source is still fine');
});
