// The caller side of renderer/earlier-questions.js: renderer/earlier-inputs.js reads the earlier handover.yaml from git and the one a freeze would write now,
// and the REAL sendGate() from changeview.js reads the answers. Fakes stand in for git and the dry freeze; no registry, no model.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const EQ = require('../renderer/earlier-questions.js');

const rd = f => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
const sg = rd('changeview.js').match(/function sendGate\(\) \{[\s\S]*?\n\}\n/);
const yaml = (files, rev = 'r-7de46471') => `id: H1\nrevision: ${rev}\ncreated: "x"\nby: "a"\nfiles:\n${Object.entries(files).map(([p, h]) => `  - { path: "${p}", hash: ${h} }`).join('\n')}\n`;
const design = { 'model/workspace.dsl': '7de464716257c5a5', 'acceptance/AC-1.yaml': '23b6842644ee42b2', 'ui/specs/orders.json': 'aa11', 'elements.json': 'dd44', 'BUILD.md': 'ee55' };
const FREEZE_SEC = 1800000000, EVENT_MS = FREEZE_SEC * 1000 + 417;
const ledger = [
  { kind: 'handover', handover: 'H1', revision: '7de46471', event_id: 'e1', ts: EVENT_MS },
  { kind: 'run_started', run: 'run-1', handover: 'H1', ts: EVENT_MS + 10 },
  { kind: 'needs_decision', id: 'ND-1', question: 'which?', status: 'open', run_id: 'run-1', ts: EVENT_MS + 20 },
  { kind: 'run_ended', run: 'run-1', handover: 'H1', status: 'parked', ts: EVENT_MS + 30 },
];
const gate = () => ({ ready: false, clauses: [{ kind: 'needs', text: 'open needs-decision ND-1: which?', needs: ledger[2] }], warnings: [] });

// A harness: the earlier handover.yaml in "git" (freeze commits, newest first) and the one the dry freeze would write now.
function harness({ log, files = {}, nowText, throwShow = false }) {
  const A = { ledger, gate: gate(), activity: 'design' }, host = {
    gitLog: async () => log,
    gitShow: async (hash, rel) => (throwShow ? { error: 'not in that commit' } : { text: files[hash] }),
  };
  const make = new Function('A', 'host', 'EarlierQuestions', 'freezePrepare', 'changeNow', 'sendoffChange', 'renderSidebar', `${rd('earlier-inputs.js').replace(/\nif \(typeof module[\s\S]*$/, '')}\n${sg[0]}\nreturn { EarlierInputs, sendGate };`);
  const api = make(A, host, EQ, async () => ({ plan: { files: [{ text: nowText }] } }), () => ({ id: 'c' }), c => c, () => {});
  return { A, ...api };
}
const sec = s => new Date(s * 1000).toISOString();
const oneFreeze = { log: [{ hash: 'a'.repeat(40), subject: 'Freeze handover H1', date: sec(FREEZE_SEC) }], files: { ['a'.repeat(40)]: yaml(design) } };

test('same design resent unchanged: the question still blocks through sendGate', async () => {
  const h = harness({ ...oneFreeze, nowText: yaml(design) });
  assert.equal(h.sendGate().gate.clauses.length, 1, 'before the read is done: blocks');
  await h.EarlierInputs.refresh(true);
  const g = h.sendGate();
  assert.equal(g.gate.ready, false);
  assert.deepEqual(g.earlier, []);
});

test('ui spec changed with the model unchanged: sendGate no longer blocks and lists the question as the earlier build\'s', async () => {
  const h = harness({ ...oneFreeze, nowText: yaml({ ...design, 'ui/specs/orders.json': 'aa22' }) });
  assert.equal(h.sendGate().gate.clauses.length, 1);
  await h.EarlierInputs.refresh(true);
  const g = h.sendGate();
  assert.equal(g.gate.ready, true);
  assert.deepEqual(g.earlier.map(x => x.nd.id), ['ND-1']);
});

test('acceptance criterion changed: does not block', async () => {
  const h = harness({ ...oneFreeze, nowText: yaml({ ...design, 'acceptance/AC-1.yaml': '9999' }) });
  await h.EarlierInputs.refresh(true);
  assert.equal(h.sendGate().gate.ready, true);
});

test('only generated text changed: still blocks', async () => {
  const h = harness({ ...oneFreeze, nowText: yaml({ ...design, 'elements.json': 'n1', 'BUILD.md': 'n2' }) });
  await h.EarlierInputs.refresh(true);
  assert.equal(h.sendGate().gate.ready, false);
});

test('earlier content unreadable: blocks, for a failed read, no freeze commit, or a freeze before the event', async () => {
  const changed = yaml({ ...design, 'ui/specs/orders.json': 'aa22' });
  for (const [what, opts] of [
    ['git read fails', { ...oneFreeze, throwShow: true }],
    ['no log', { log: { error: 'x' } }],
    ['no freeze commit', { log: [{ hash: 'b'.repeat(40), subject: 'Edit something', date: sec(FREEZE_SEC) }], files: {} }],
    ['only a freeze from before the event', { log: [{ hash: 'c'.repeat(40), subject: 'Freeze handover H1', date: sec(FREEZE_SEC - 60) }], files: { ['c'.repeat(40)]: yaml(design) } }],
    ['the dry freeze refused', { ...oneFreeze, nowText: null }],
  ]) {
    const h = harness({ nowText: changed, ...opts });
    await h.EarlierInputs.refresh(true);
    assert.equal(h.sendGate().gate.ready, false, what);
  }
});

test('a re-freeze keeps the name: the earlier text is the oldest freeze commit at or after the event, not the latest', async () => {
  const log = [ // newest first
    { hash: 'd'.repeat(40), subject: 'Re-freeze handover H1', date: sec(FREEZE_SEC + 5000) },
    { hash: 'a'.repeat(40), subject: 'Freeze handover H1', date: sec(FREEZE_SEC) },
  ];
  const files = { ['a'.repeat(40)]: yaml(design), ['d'.repeat(40)]: yaml({ ...design, 'ui/specs/orders.json': 'aa22' }) };
  // now equals the re-freeze, differs from the freeze the question was raised on
  const h = harness({ log, files, nowText: yaml({ ...design, 'ui/specs/orders.json': 'aa22' }) });
  await h.EarlierInputs.refresh(true);
  assert.equal(h.sendGate().gate.ready, true);
});

// One changed answer is one redraw, however many callers asked and however long the views keep asking (no redraw loop).
test('a changed answer redraws once, not once per caller per render', async () => {
  const make = new Function('A', 'host', 'EarlierQuestions', 'changeNow', 'freezePrepare', 'sendoffChange',
    `${rd('earlier-inputs.js').replace(/\nif \(typeof module[\s\S]*$/, '')}\nreturn EarlierInputs;`);
  const E = make({ ledger: [] }, { gitLog: async () => [], gitShow: async () => null },
    { candidates: () => [{ key: 'k', handover: 'h', at: 1000, revision: 'aaa' }], judge: () => 'changed' }, () => null, async () => null, c => c);
  let redraws = 0;
  const render = () => { redraws++; for (let i = 0; i < 3; i++) E.refresh(); }; // what sendGate() does on every render
  E.onChange(() => { if (redraws < 5000) render(); });
  render();
  await new Promise(r => setTimeout(r, 2300));
  assert.equal(redraws, 2, 'the first render, then one redraw for the answer that changed');
  assert.deepEqual(E.verdicts(), { k: 'changed' });
  // A forced read that changes nothing redraws nothing.
  assert.equal(await E.refresh(true), false); assert.equal(redraws, 2);
});
