const { test } = require('node:test');
const assert = require('node:assert/strict');
const Quiet = require('../renderer/quiet.js');

const acp = (o) => ({ kind: 'tool', acp: true, status: 'running', args: {}, ...o });

test('editText: no past tense before the call is done', () => {
  assert.equal(Quiet.editText('running', ['a.dsl']), 'wants to edit a.dsl');
  assert.equal(Quiet.editText('waiting', ['a.dsl']), 'wants to edit a.dsl');
  assert.equal(Quiet.editText('ok', ['a.dsl', 'b.dsl']), 'edited a.dsl, b.dsl');
  assert.equal(Quiet.editText('error', ['a.dsl']), 'not changed: a.dsl');
  assert.equal(Quiet.editText('declined', ['a.dsl']), 'not changed: a.dsl');
});

test('updatePaths and designcTool read the evidence', () => {
  assert.deepEqual(Quiet.updatePaths({ locations: [{ path: '/r/a' }], content: [{ type: 'diff', path: '/r/b' }, { type: 'content' }] }), ['/r/a', '/r/b']);
  assert.equal(Quiet.designcTool('designc: mint_decision'), 'mint_decision');
  assert.equal(Quiet.designcTool('mcp__designc__get_gate'), 'get_gate');
  assert.equal(Quiet.designcTool('designc: mint_acceptance (bad role)'), 'mint_acceptance');
  assert.equal(Quiet.designcTool('Run mint_decision now'), null);
  assert.equal(Quiet.designcTool(undefined), null);
});

test('link: a permission request joins the call it names, never one it does not', () => {
  const items = [acp({ callId: 't1', name: 'Run a' }), acp({ callId: 't2', name: 'Run b' })];
  assert.equal(Quiet.link(items, { perm: 't2' }), 1);
  assert.equal(Quiet.link(items, { perm: 't9' }), -1);
  assert.equal(Quiet.link(items, { perm: undefined }), -1);
  items[1].status = 'ok';
  assert.equal(Quiet.link(items, { perm: 't2' }), -1);
});

test('link: a designc tool joins by title, and by arguments when several lines share the name', () => {
  const one = [acp({ name: 'designc: mint_decision' })];
  assert.equal(Quiet.link(one, { mcp: 'mint_decision', args: { a: 1 } }), 0);
  assert.equal(Quiet.link(one, { mcp: 'mint_proposal', args: {} }), -1);
  const two = [acp({ name: 'designc: mint_decision', raw: { a: 1, b: 2 } }), acp({ name: 'designc: mint_decision', raw: { a: 9 } })];
  assert.equal(Quiet.link(two, { mcp: 'mint_decision', args: { b: 2, a: 1 } }), 0);
  assert.equal(Quiet.link(two, { mcp: 'mint_decision', args: { a: 5 } }), -1);
  const noRaw = [acp({ name: 'designc: mint_decision' }), acp({ name: 'designc: mint_decision' })];
  assert.equal(Quiet.link(noRaw, { mcp: 'mint_decision', args: {} }), -1);
  assert.equal(Quiet.link([acp({ name: 'designc: mint_decision', raw: { a: 1 } })], { mcp: 'mint_decision', args: { a: 2 } }), -1);
});

test('link: a raw write joins the one edit line naming its path, otherwise both stay', () => {
  const items = [acp({ toolKind: 'edit', paths: ['/r/model/w.dsl'] }), acp({ toolKind: 'edit', paths: ['/r/model/other.dsl'] }), acp({ toolKind: 'read', paths: ['/r/x'] })];
  assert.equal(Quiet.link(items, { write: ['/r/model/w.dsl', 'model/w.dsl'] }), 0);
  assert.equal(Quiet.link(items, { write: ['/r/x'] }), -1);
  assert.equal(Quiet.link(items, { write: ['/r/none'] }), -1);
  items[1].paths = ['/r/model/w.dsl'];
  assert.equal(Quiet.link(items, { write: ['/r/model/w.dsl'] }), -1);
  assert.equal(Quiet.link([acp({ toolKind: 'edit' })], { write: ['/r/model/w.dsl'] }), -1);
});

test('fold: consecutive finished reads fold; anything else never does', () => {
  const readers = { read_model: 1 };
  const rd = (o = {}) => acp({ status: 'ok', toolKind: 'read', ...o });
  const items = [rd(), rd({ toolKind: 'search' }), { kind: 'assistant', text: 'x' }, rd(), rd(), rd(),
    acp({ status: 'running', toolKind: 'read' }), rd(), rd({ status: 'error' }), rd({ toolKind: 'other' }), rd({ toolKind: undefined }), rd({ toolKind: 'edit' }), rd({ card: {} }), rd(), { kind: 'perm', status: 'waiting' }, rd(), rd({ merged: true }), rd(),
    { kind: 'tool', name: 'read_model', verdict: 'allow', status: 'ok' }, { kind: 'tool', name: 'read_model', verdict: 'allow', status: 'ok' }, { kind: 'tool', name: 'mint_decision', verdict: 'ask', status: 'ok' }, { kind: 'error', text: 'unapproved' }];
  const g = Quiet.fold(items, readers);
  assert.deepEqual(g.filter(x => x.fold).map(x => x.fold), [[0, 1], [3, 4, 5], [15, 17, 18, 19]]);
  // every item that is not folded stays addressable by its own position
  const shown = g.flatMap(x => x.fold || [x.i]).sort((a, b) => a - b);
  assert.deepEqual(shown, items.map((_, i) => i).filter(i => i !== 16));
  assert.equal(Quiet.foldLabel(14), 'Looked at 14 things');
});

test('isOpen: waiting is always open, the rest as the person left it', () => {
  assert.equal(Quiet.isOpen(true, false), true);
  assert.equal(Quiet.isOpen(false, true), true);
  assert.equal(Quiet.isOpen(false, false), false);
  assert.equal(Quiet.isOpen(false, undefined), false);
});

test('atBottom: follow only when the log was at the bottom', () => {
  assert.equal(Quiet.atBottom({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 }), true);
  assert.equal(Quiet.atBottom({ scrollTop: 590, clientHeight: 400, scrollHeight: 1000 }), true);
  assert.equal(Quiet.atBottom({ scrollTop: 100, clientHeight: 400, scrollHeight: 1000 }), false);
  assert.equal(Quiet.atBottom({ scrollTop: 0, clientHeight: 0, scrollHeight: 0 }), true);
});

test('crop: changed lines with context, the omitted counts, and two far apart edits both kept', () => {
  const old = Array.from({ length: 40 }, (_, i) => `l${i}`).join('\n');
  const one = old.replace('l20', 'L20');
  const c = Quiet.crop(old, one);
  assert.deepEqual([c.before, c.after], [17, 16]);
  assert.equal(c.a.split('\n').length, 7);
  assert.match(Quiet.cropNote(c), /17 lines before and 16 lines after/);
  assert.equal(Quiet.cropNote(Quiet.crop('a\nb', 'a\nc')), '');
  assert.match(Quiet.cropNote(Quiet.crop('a\nb\nc\nd\ne\nf\ng', 'a\nB\nc\nd\ne\nf\ng')), /^Changed lines with 3 lines of context\. Not shown, unchanged: 2 lines after\.$/);
  const two = old.replace('l5', 'L5').replace('l35', 'L35');
  const t = Quiet.crop(old, two);
  assert.ok(t.a.includes('l5') && t.a.includes('l35') && t.b.includes('L5') && t.b.includes('L35'));
  assert.deepEqual([t.before, t.after], [2, 1]);
});

test('fold: designc readers called by an ACP agent fold whatever their kind; writers and other tools do not', () => {
  const readers = { read_model: 1, list_findings: 1 };
  const l = o => acp({ status: 'ok', ...o });
  const f = it => Quiet.foldable(it, readers);
  assert.equal(f(l({ name: 'mcp__designc__read_model', toolKind: 'other' })), true);
  assert.equal(f(l({ name: 'designc: list_findings' })), true);
  assert.equal(f(l({ name: 'designc: mint_decision', toolKind: 'other' })), false);
  assert.equal(f(l({ name: 'Run tests', toolKind: 'other' })), false);
  assert.equal(f(l({ name: 'read_model', toolKind: 'other' })), false);
  assert.equal(f(l({ name: 'designc: read_model', toolKind: 'other', status: 'error' })), false);
});

test('linkedStatus: a card that was not approved never reads as done', () => {
  for (const card of ['declined', 'denied', 'invalid', 'error']) for (const line of ['ok', 'running', 'error']) assert.equal(Quiet.linkedStatus(card, line), 'declined');
  for (const line of ['ok', 'running', 'error']) assert.equal(Quiet.linkedStatus('approved', line), line);
  assert.equal(Quiet.editText(Quiet.linkedStatus('declined', 'ok'), ['a']), 'not changed: a');
});
