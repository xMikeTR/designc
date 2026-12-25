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
