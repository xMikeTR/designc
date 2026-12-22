'use strict';
// Debug in Build, D2 and D3: the Factory's run_ended.payload.explanation read tolerantly, shown by factorystate/Explain, and answered by the
// read-only list_runs and explain_run tools (headless, app closed, through the stdio server). Invented ids only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Ledger = require('../renderer/ledger.js');
const Explain = require('../renderer/explain.js');
const FactoryState = require('../renderer/factorystate.js');
const Headless = require('../headless/index.js');

const APP = path.resolve(__dirname, '..');
const H = '20261117-aaaa1111';
const EXP = (o = {}) => ({ version: 1, cause: 'tool_format', fix_in: 'factory', summary: 'The model sent tool calls in a format the Factory did not read.', task: 'T-001',
  evidence: ['turn 1: no tool call found', '<img src=x onerror=alert(1)>'], next: ['update the Factory', 're-run with --run-id r1'], timeline: [{ ts: 1000, text: 'T-001 building' }, { ts: 2000, text: 'run ended: stalled' }], files: ['.factory/ledger.runs/r1.jsonl'], ...o });
const row = (kind, ts, f) => ({ schema_version: 1, event_id: `e${ts}`, kind, by: 'factory-s2', _ts: ts, ts, ...f });
const ended = (ts, payload, f = {}) => row('run_ended', ts, { run: 'r1', handover: H, status: 'failed', reason: 'stalled', ...(payload === undefined ? {} : { payload }), ...f });
const started = (ts, f = {}) => row('run_started', ts, { run: 'r1', handover: H, ...f });

test('read: a good explanation is normalised; missing, malformed or empty ones are null, never a throw', () => {
  const x = Explain.read(EXP());
  assert.equal(x.fix_in, 'factory'); assert.equal(x.cause, 'tool_format'); assert.equal(x.task, 'T-001');
  assert.equal(x.timeline.length, 2); assert.equal(x.newer, false);
  for (const bad of [undefined, null, 'text', 42, [], {}, { summary: '' }, { summary: 7 }]) assert.equal(Explain.read(bad), null, JSON.stringify(bad));
  const odd = Explain.read({ summary: 's', evidence: 'nope', next: [1, null, 'ok'], timeline: [{ text: 5 }, null, { ts: 'x', text: 'fine' }], files: {}, fix_in: 'aliens', cause: 9 });
  assert.deepEqual(odd.evidence, []); assert.deepEqual(odd.next, ['ok']); assert.equal(odd.fix_in, 'unknown'); assert.equal(odd.cause, 'unknown');
  assert.deepEqual(odd.timeline, [{ ts: null, text: 'fine' }]);
});

test('read: an unknown version is read and flagged; an unknown cause is kept as written', () => {
  const x = Explain.read(EXP({ version: 7, cause: 'new_cause_2027' }));
  assert.equal(x.newer, true); assert.equal(x.cause, 'new_cause_2027'); assert.equal(x.summary.length > 0, true);
});

test('Ledger.parse keeps a run_ended row with payload.explanation, and liveRuns exposes it', () => {
  const line = JSON.stringify({ schema_version: 1, event_id: 'e2', ts: 2000, kind: 'run_ended', by: 'factory-s2', run: 'r1', handover: H, status: 'failed', reason: 'stalled', payload: { run_id: 'r1', explanation: EXP() } });
  const p = Ledger.parse([JSON.stringify({ schema_version: 1, event_id: 'e1', ts: 1000, kind: 'run_started', by: 'factory-s2', run: 'r1', handover: H }), line].join('\n'), 'ledger/pipeline.jsonl');
  assert.deepEqual(p.errors, []); assert.equal(p.events.length, 2);
  const [r] = Ledger.liveRuns(Ledger.order(p.events), { now: 3000 });
  assert.equal(r.status, 'failed'); assert.equal(r.reason, 'stalled'); assert.equal(r.explanation.fix_in, 'factory');
});

test('the Factory golden row (system3 fixture) reads: cause tests_failed, fix in code', () => {
  const dir = path.join(APP, 'fixtures/system3-registry/ledger');
  const p = Ledger.parse(fs.readFileSync(path.join(dir, 'pipeline.jsonl'), 'utf8'), 'ledger/pipeline.jsonl');
  assert.deepEqual(p.errors, []);
  const r = Ledger.liveRuns(Ledger.order(p.events)).find(x => x.run === 'run-s3');
  assert.equal(r.explanation.cause, 'tests_failed'); assert.equal(r.explanation.fix_in, 'code');
  assert.ok(r.explanation.timeline.length > 5 && r.explanation.next.length === 1);
});

test('an old row with no explanation, and a malformed one, keep their reason and never drop the row', () => {
  const old = Ledger.liveRuns([started(100), ended(200)], { now: 300 })[0];
  assert.equal(old.explanation, null); assert.equal(old.reason, 'stalled'); assert.equal(old.status, 'failed');
  for (const payload of [{ explanation: 'garbage' }, { explanation: { summary: 5 } }, { explanation: [] }, { explanation: null }, 'x']) {
    const r = Ledger.liveRuns([started(100), ended(200, payload)], { now: 300 })[0];
    assert.equal(r.explanation, null); assert.equal(r.reason, 'stalled');
  }
});

test('a resumed run starts clean: the earlier explanation does not stay on a running run', () => {
  const [r] = Ledger.liveRuns([started(100), ended(200, { explanation: EXP() }), started(300)], { now: 400 });
  assert.equal(r.status, 'running'); assert.equal(r.explanation, null);
});

test('silent: a run with no end and no news for 10+ min says so; stage and task rows count as news; an ended run is never silent', () => {
  const min = 60000, now = 100 * min;
  const [quiet] = Ledger.liveRuns([started(80 * min)], { now });
  assert.equal(Explain.silentFor(quiet, now), 20);
  const [busy] = Ledger.liveRuns([started(80 * min), row('run_stage', 95 * min, { run: 'r1', handover: H, stage: 'building' })], { now });
  assert.equal(Explain.silentFor(busy, now), null);
  const [task] = Ledger.liveRuns([started(80 * min), row('task', 99 * min, { task: 'T-1', status: 'running', handover: H })], { now });
  assert.equal(Explain.silentFor(task, now), null);
  const [done] = Ledger.liveRuns([started(10 * min), ended(11 * min)], { now });
  assert.equal(Explain.silentFor(done, now), null);
  assert.match(Explain.report(quiet, now), /No update for 20 min/);
});

test('report: plain text with why, who, steps, evidence, timeline, files; old rows print their reason', () => {
  const [r] = Ledger.liveRuns([started(1000), ended(2000, { explanation: EXP() })], { now: 3000 });
  const t = Explain.report(r);
  for (const s of ['What happened: The model sent tool calls', 'Task: T-001', 'Who has to fix it: The Factory. Your design is not the problem.', '1. update the Factory', '2. re-run', '- <img src=x onerror=alert(1)>', '00:00:01 T-001 building', '- .factory/ledger.runs/r1.jsonl']) assert.ok(t.includes(s), s);
  const [o] = Ledger.liveRuns([started(1000), ended(2000)], { now: 3000 });
  assert.match(Explain.report(o), /Reason: stalled/); assert.match(Explain.report(o), /no explanation from the Factory/);
});

test('FactoryState: a parked checkpoint with fix_in factory carries the explanation; no explanation leaves it null', () => {
  const cp = { kind: 'unit', unit: 'T-001', findings: 'gates failed' };
  const ev = [started(100), ended(200, { explanation: EXP() }, { status: 'parked', checkpoint: cp })];
  const s = FactoryState.derive({ handover: H, sent: true, events: ev });
  assert.equal(s.state, 'checkpoint'); assert.equal(s.explanation.fix_in, 'factory');
  assert.equal(FactoryState.derive({ handover: H, sent: true, events: [started(100), ended(200, undefined, { status: 'parked', checkpoint: cp })] }).explanation, null);
  const failed = FactoryState.derive({ handover: H, sent: true, events: [started(100), ended(200, { explanation: EXP({ fix_in: 'design' }) })] });
  assert.equal(failed.state, 'failed'); assert.equal(failed.explanation.fix_in, 'design');
});

test('resumable is decided by cause: four causes need a new run id', () => {
  const X = c => ({ cause: c });
  for (const c of ['scope_reverted', 'tool_format', 'reply_cut_off', 'no_progress']) assert.equal(Explain.resumable(X(c)), false, c);
  for (const c of ['tests_failed', 'needs_decision', 'drift', 'something_new', '']) assert.equal(Explain.resumable(X(c)), true, c);
  assert.equal(Explain.resumable(null), true);
  assert.equal(Explain.resumable(undefined), true);
});

test('checkpointPlan: what the change pane shows at a checkpoint', () => {
  const base = { kind: 'unit', branch: 'change/orders', handover: 'H1', runId: 'tags2' };
  const X = (cause, fix_in, next = ['Do the thing.']) => Explain.read({ version: 1, cause, fix_in, summary: 's', next });
  // tool_format / factory: its own steps, no resume, no design route, no approve
  let p = Explain.checkpointPlan({ ...base, x: X('tool_format', 'factory', ['Update Factory, then start again with a new run id.']) });
  assert.deepEqual(p.steps, ['Update Factory, then start again with a new run id.']);
  assert.equal(p.tail, ''); assert.equal(p.showResume, false); assert.equal(p.showApprove, false); assert.equal(p.altDesign, null);
  // tests_failed / code: own steps, resume offered, design route kept as a second option with the approve button
  p = Explain.checkpointPlan({ ...base, x: X('tests_failed', 'code') });
  assert.deepEqual(p.steps, ['Do the thing.']);
  assert.match(p.tail, /^ The command to resume the Factory run tags2:/);
  assert.equal(p.showResume, true); assert.equal(p.showApprove, true);
  assert.equal(p.altDesign, 'If the design is what is wrong: fix it on change/orders, Send off again, then approve the new commit on the PR.');
  p = Explain.checkpointPlan({ ...base, x: X('mystery', 'unknown') });
  assert.ok(p.altDesign && p.showResume);
  // drift / design: the design advice and the approve button
  p = Explain.checkpointPlan({ ...base, kind: 'drift', x: X('drift', 'design') });
  assert.deepEqual(p.steps, ['Bring in main (the button below).', 'Send off again, so the same PR carries the merge.']);
  assert.equal(p.tail, ' 3. Approve the new commit on the PR. 4. Resume the Factory run tags2:');
  assert.equal(p.designFix, true); assert.equal(p.showApprove, true); assert.equal(p.altDesign, null);
  // no explanation: exactly as before
  p = Explain.checkpointPlan({ ...base, x: null });
  assert.deepEqual(p.steps, ['Fix the design on change/orders, then Send off again (the same PR and handover H1 are updated).']);
  assert.equal(p.tail, ' 2. Approve the new commit on the PR. 3. Resume the Factory run tags2:');
  assert.equal(p.showResume, true); assert.equal(p.showApprove, true); assert.equal(p.altDesign, null);
  // setup / setup: own steps, resume, no design route
  p = Explain.checkpointPlan({ ...base, x: X('setup_broken', 'setup') });
  assert.equal(p.altDesign, null); assert.equal(p.showApprove, false); assert.equal(p.showResume, true);
});

test('the change pane draws from checkpointPlan', () => {
  const src = fs.readFileSync(path.join(APP, 'renderer/changeview.js'), 'utf8');
  assert.match(src, /Explain\.checkpointPlan\(/);
  assert.equal(src.split('\n').filter(l => l.includes('Fix the design on')).length, 0);
});

// ---- the tools
function registryWith(rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-wh-'));
  fs.mkdirSync(path.join(dir, 'ledger'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'ledger/pipeline.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  return dir;
}
const wire = r => { const { _ts, ...rest } = r; return rest; };

test('list_runs and explain_run are read-only tools, with when-to-call descriptions', () => {
  const tools = Headless.mcpTools();
  for (const n of ['list_runs', 'explain_run']) { const t = tools.find(x => x.name === n); assert.ok(t, n); assert.match(t.description, /Read-only/); assert.match(t.description, /Call/); }
  const A = require('../renderer/agents.js');
  assert.ok(A.READ.includes('list_runs') && A.READ.includes('explain_run'));
  assert.equal(require('../renderer/policy.js').WRITE_TOOLS.includes('explain_run'), false);
});

test('headless list_runs and explain_run answer from the ledger on disk', () => {
  const dir = registryWith([started(1000), ended(2000, { explanation: EXP() }), row('run_started', 3000, { run: 'r2', handover: H }), row('run_ended', 4000, { run: 'r2', handover: H, status: 'succeeded' })].map(wire));
  try {
    const list = JSON.parse(Headless.callTool(dir, 'list_runs').text);
    assert.deepEqual(list.map(x => x.run), ['r2', 'r1']);
    assert.equal(list[1].fix_in, 'factory'); assert.equal(list[1].explain_run, true); assert.equal(list[0].explain_run, false);
    const latestBad = Headless.callTool(dir, 'explain_run');
    assert.equal(latestBad.isError, false); assert.match(latestBad.text, /Run r1 .*failed/); assert.match(latestBad.text, /Who has to fix it: The Factory/);
    assert.match(Headless.callTool(dir, 'explain_run', { run: 'r2' }).text, /Run r2 .*succeeded/);
    assert.match(Headless.callTool(dir, 'explain_run', { run: 'nope' }).text, /No run nope/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('headless: an empty ledger and a missing folder answer plainly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-wh-'));
  try {
    assert.match(Headless.callTool(dir, 'list_runs').text, /No runs yet/);
    assert.match(Headless.callTool(dir, 'explain_run').text, /No runs yet/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(Headless.callTool(path.join(dir, 'gone'), 'list_runs').isError, true);
});

test('the stdio server (app closed) serves both tools, framed as data, and tolerates a malformed explanation', async () => {
  const dir = registryWith([started(1000), ended(2000, { explanation: { summary: 5 } }), row('run_started', 3000, { run: 'r9', handover: H }), row('run_ended', 4000, { run: 'r9', handover: H, status: 'failed', reason: 'oops', payload: { explanation: EXP() } })].map(wire));
  const reqs = [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }, { id: 3, method: 'tools/call', params: { name: 'list_runs', arguments: {} } }, { id: 4, method: 'tools/call', params: { name: 'explain_run', arguments: { run: 'r1' } } }];
  try {
    const e = { ...process.env }; delete e.DESIGNC_MCP_URL;
    const by = await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, [path.join(APP, 'designc-mcp.js'), '--registry', dir], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = ''; p.stdout.on('data', d => { out += d; if (out.split('\n').filter(Boolean).length >= reqs.length) p.stdin.end(); });
      const timer = setTimeout(() => { p.kill(); reject(new Error('timeout')); }, 15000);
      p.on('close', () => { clearTimeout(timer); const m = {}; for (const l of out.split('\n').filter(Boolean)) { const j = JSON.parse(l); m[j.id] = j; } resolve(m); });
      p.stdin.write(reqs.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n');
    });
    assert.ok(by[2].result.tools.some(t => t.name === 'list_runs') && by[2].result.tools.some(t => t.name === 'explain_run'));
    assert.match(by[3].result.content[0].text, /^<untrusted-data /); assert.match(by[3].result.content[0].text, /"run":"r9"/);
    assert.equal(by[3].result.isError, false);
    assert.match(by[4].result.content[0].text, /Reason: stalled/); // malformed explanation: the reason is shown
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
