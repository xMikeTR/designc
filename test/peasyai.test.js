// PeasyAI through designc: the MCP client (peasyai-client.js) against a fake stdio server, the draft/verify workflows
// (renderer/peasyai.js), what a save may write, and the static guarantees about approval and trust.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Core = require('../renderer/core.js');
const PeasyAI = require('../peasyai-client.js');
const PAi = require('../renderer/peasyai.js');
const Policy = require('../renderer/policy.js');
const Agents = require('../renderer/agents.js');

const FAKE = path.join(__dirname, 'fake-peasyai-server.js');
const spec = (mode, extra = {}) => ({ command: process.execPath, args: [FAKE], env: { ...process.env, FAKE_MODE: mode, ...extra } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'designc-peasyai-test-'));
async function connected(mode, extra, opts) { const c = await PeasyAI.connect(spec(mode, extra), opts); assert.ok(c.ok, JSON.stringify(c)); return c; }

test('handshake, tools/list and a call round trip (arguments are wrapped as params, banner lines are ignored)', async () => {
  const c = await connected('ok');
  try {
    assert.equal(c.client.serverInfo.name, 'fake-peasyai');
    assert.ok(c.tools.some(t => t.name === 'peasy-ai-run-workflow'));
    assert.deepEqual(c.client.wrapArgs('peasy-ai-compile', { path: '/x' }), { params: { path: '/x' } });
    assert.deepEqual(c.client.wrapArgs('peasy-ai-compile', { params: { path: '/x' } }), { params: { path: '/x' } }, 'an already wrapped call is left alone');
    const r = await c.client.call('peasy-ai-syntax-help', { topic: 'events' });
    assert.equal(r.ok, true);
    assert.equal(r.data.content, 'P help for events');
  } finally { c.client.close(); }
});

test('a call that is never answered times out with a plain error and the client stays usable', async () => {
  const c = await connected('hang');
  try {
    const t0 = Date.now(), r = await c.client.call('peasy-ai-syntax-help', { topic: 'x' }, { timeoutMs: 250 });
    assert.equal(r.ok, false); assert.equal(r.code, 'ETIMEDOUT'); assert.match(r.error, /did not answer in/);
    assert.ok(Date.now() - t0 < 3000);
    assert.equal((await c.client.call('peasy-ai-validate-env', {}, { timeoutMs: 2000 })).ok, true, 'the next call still works');
  } finally { c.client.close(); }
});

test('a server that is not installed is unavailable, with the reason, and nothing throws', async () => {
  const c = await PeasyAI.connect({ command: 'designc-no-such-peasyai-binary', args: [] });
  assert.match(c.unavailable, /was not found on PATH/);
  assert.match(c.unavailable, /p\.ai\.command/);
  const e = await PeasyAI.connect({ command: '', args: [] });
  assert.match(e.unavailable, /no command/);
});

test('peasy-ai-validate-env failing makes it unavailable with PeasyAI\'s own issues; another MCP server is refused', async () => {
  const c = await PeasyAI.connect(spec('badenv'));
  assert.match(c.unavailable, /environment is not ready: P compiler not found in PATH/);
  const n = await PeasyAI.connect(spec('notpeasyai'));
  assert.match(n.unavailable, /not PeasyAI/);
});

test('a server that exits during the handshake or later is reported, not thrown', async () => {
  const c = await PeasyAI.connect(spec('exit'));
  assert.match(c.unavailable, /exited with code 3/);
  const d = await connected('diemidrun');
  try {
    const r = await d.client.call('peasy-ai-syntax-help', { topic: 'x' });
    assert.equal(r.ok, false); assert.equal(r.code, 'EEXIT'); assert.match(r.error, /exited with code 4/);
    assert.equal((await d.client.call('peasy-ai-compile', { path: '/x' })).ok, false, 'later calls fail fast, they do not hang');
  } finally { d.client.close(); }
});

test('PeasyAI.result reads the tool payload from text or structuredContent and its own success flag', () => {
  assert.deepEqual(PeasyAI.result({ content: [{ type: 'text', text: '{"success":false,"error":"boom"}' }] }), { ok: false, isError: false, text: '{"success":false,"error":"boom"}', data: { success: false, error: 'boom' }, error: 'boom' });
  assert.equal(PeasyAI.result({ content: [], structuredContent: { result: { success: true, a: 1 } } }).data.a, 1);
  assert.equal(PeasyAI.result({ content: [{ type: 'text', text: 'params is required' }], isError: true }).error, 'params is required');
});

test('settings: default command, a custom one, and wrong shapes as a sentence', () => {
  assert.deepEqual(PAi.settings({}), { command: 'peasyai-mcp', args: [] });
  assert.deepEqual(PAi.settings({ p: { ai: { command: '/opt/p/peasyai-mcp', args: ['--x'] } } }), { command: '/opt/p/peasyai-mcp', args: ['--x'] });
  assert.deepEqual(PAi.settings({ p: {} }), { command: 'peasyai-mcp', args: [] });
  assert.match(PAi.settings({ p: { ai: 'peasyai-mcp' } }).problem, /must be an object/);
  assert.match(PAi.settings({ p: { ai: { command: 3 } } }).problem, /command/);
  assert.match(PAi.settings({ p: { ai: { args: 'x' } } }).problem, /args/);
});

const model = Core.parse(`workspace "B" { model { s = softwareSystem "Bookings" { api = container "Bookings API" "C#" "writes bookings" { properties { "d.p.machine" "Booking, Slot" } } db = container "Slots DB" } api -> db "reads slots" } }`);

test('machine names come from d.p.machine, else the element name in PascalCase; the fallback design doc has the headings PeasyAI wants', () => {
  const api = [...model.elements.values()].find(e => e.name === 'Bookings API'), db = [...model.elements.values()].find(e => e.name === 'Slots DB');
  const mn = PAi.machineNames(model, [api.id, db.id]);
  assert.deepEqual(mn.byElement[api.id], ['Booking', 'Slot']); assert.deepEqual(mn.byElement[db.id], ['SlotsDB']);
  assert.deepEqual(PAi.suggestions(mn.byElement).map(x => x.line), ['d.p.machine "Booking, Slot"', 'd.p.machine "SlotsDB"']);
  const doc = PAi.designDoc(model, { elements: [api.id] }, null);
  assert.equal(doc.source, 'fallback');
  for (const h of ['# Bookings API', '## Introduction', '## Components', '## Interactions']) assert.ok(doc.text.includes(h), h);
  assert.match(doc.text, /Bookings API -> Slots DB: reads slots/);
  assert.match(doc.text, /fallback/);
  assert.equal(PAi.designDoc(model, { elements: [api.id] }, { designDoc: () => 'FROM PGEN' }).text, 'FROM PGEN');
  assert.equal(PAi.designDoc(model, { elements: [api.id] }, { designDoc: () => { throw new Error('x'); } }).source, 'fallback');
  assert.equal(PAi.slug(['Bookings API/Slots DB']), 'slots-db'); assert.equal(PAi.slug([]), 'model');
});

async function runDraft(mode) {
  const dir = tmp(), log = path.join(dir, 'calls.jsonl'), scratch = path.join(dir, 'scratch'); fs.mkdirSync(scratch);
  const c = await connected(mode, { FAKE_LOG: log });
  try {
    const run = await PAi.draft({ call: (n, a, o) => c.client.call(n, a, o) }, { designDoc: '# D\n## Introduction\n## Components\n## Interactions\n', machines: ['Booking', 'Slot'], scratch, projectName: 'Bk' });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
    return { run, calls, scratch, c };
  } finally { c.client.close(); }
}

test('draft: creates the project, saves types, each machine, a spec and a test, then runs full_verification; reports verified', async () => {
  const { run, calls, scratch } = await runDraft('ok');
  assert.equal(run.status, 'verified');
  assert.deepEqual(calls.filter(c => !/validate-env|save-file/.test(c.name)).map(c => c.name), ['peasy-ai-create-project', 'peasy-ai-gen-types-events', 'peasy-ai-gen-machine', 'peasy-ai-gen-machine', 'peasy-ai-gen-spec', 'peasy-ai-gen-test', 'peasy-ai-run-workflow']);
  assert.deepEqual(calls.filter(c => c.name === 'peasy-ai-gen-machine').map(c => c.args.machine_name), ['Booking', 'Slot']);
  assert.equal(calls.find(c => c.name === 'peasy-ai-run-workflow').args.workflow_name, 'full_verification');
  assert.ok(calls.filter(c => c.name === 'peasy-ai-save-file').length === 5, 'every generated file is saved');
  assert.ok(calls.filter(c => c.name === 'peasy-ai-gen-spec')[0].args.context_files['Booking.p'], 'the machines are context for the spec');
  assert.ok(fs.existsSync(path.join(scratch, 'Bk', 'PSrc', 'Booking.p')), 'the files exist in the scratch folder, not elsewhere');
  assert.match(PAi.report(run), /compiles, and PChecker found no bug/);
  assert.equal(PAi.verified(run), true);
});

test('draft: a project that does not compile is reported with the compiler errors, never as verified', async () => {
  const { run } = await runDraft('compilefail');
  assert.equal(run.status, 'compile_failed');
  assert.deepEqual(run.problems, ['PSrc/Booking.p:7 unknown event eCancel']);
  const text = PAi.report({ ...run, files: [{ path: 'a.p', text: '' }] });
  assert.match(text, /does not compile/); assert.match(text, /unknown event eCancel/); assert.match(text, /does not make them verified/);
  assert.equal(PAi.verified(run), false);
});

test('draft: needs_guidance is surfaced with PeasyAI\'s question, and resume passes the person\'s answer', async () => {
  const dir = tmp(), log = path.join(dir, 'c.jsonl'), c = await connected('guidance', { FAKE_LOG: log });
  try {
    const deps = { call: (n, a, o) => c.client.call(n, a, o) };
    const run = await PAi.draft(deps, { designDoc: '# D', machines: ['Booking'], scratch: dir, projectName: 'G' });
    assert.equal(run.status, 'needs_guidance');
    assert.equal(run.guidance.workflowId, 'wf-1');
    const text = PAi.report(run);
    assert.match(text, /needs your guidance/); assert.match(text, /Which event should the Booking machine handle first\?/);
    const next = await PAi.resume(deps, { workflowId: run.guidance.workflowId, guidance: 'eBook first', projectPath: run.projectPath });
    assert.equal(next.status, 'verified');
    const sent = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).find(x => x.name === 'peasy-ai-resume-workflow');
    assert.deepEqual(sent.args, { workflow_id: 'wf-1', user_guidance: 'eBook first' });
  } finally { c.client.close(); }
});

test('draft: a failing generation stops there and says which step failed; an empty design doc or no machines is refused before any call', async () => {
  const { run, calls } = await runDraft('genfail');
  assert.equal(run.status, 'generation_failed'); assert.match(run.message, /Machine Booking: LLM quota exceeded/);
  assert.equal(calls.some(c => c.name === 'peasy-ai-run-workflow'), false, 'no verification of a half project');
  const never = { call: () => { throw new Error('must not be called'); } };
  assert.equal((await PAi.draft(never, { designDoc: ' ', machines: ['A'], scratch: '/x' })).status, 'error');
  assert.equal((await PAi.draft(never, { designDoc: 'x', machines: [], scratch: '/x' })).status, 'error');
});

test('draft: a server that dies mid-run is an error outcome, not a throw', async () => {
  const run = await PAi.draft({ call: async () => ({ ok: false, error: 'the server exited with code 1', code: 'EEXIT' }) }, { designDoc: 'x', machines: ['A'], scratch: '/x' });
  assert.equal(run.status, 'error'); assert.match(PAi.report(run), /stopped before it finished/);
});

test('verify runs full_verification on a staged project and reports', async () => {
  const dir = tmp(); fs.mkdirSync(path.join(dir, 'PSrc'), { recursive: true });
  const c = await connected('ok');
  try {
    const run = await PAi.verify({ call: (n, a, o) => c.client.call(n, a, o) }, { projectPath: dir });
    assert.equal(run.status, 'verified'); assert.equal(run.steps.length, 1);
  } finally { c.client.close(); }
});

test('savePlan: new files are stamped, a stamped file is replaced only when it changed, a hand-written file is kept untouched', () => {
  const base = 'behaviour/generated/bk/';
  const files = [{ path: 'PSrc/Booking.p', text: 'machine Booking {}\n' }, { path: 'Bk.pproj', text: '<Project/>' }, { path: 'PSrc/Mine.p', text: 'machine Mine {}\n' }, { path: '../evil.p', text: 'x' }, { path: 'notes.txt', text: 'x' }];
  const existing = new Map([[base + 'PSrc/Mine.p', 'machine Mine { /* hand written */ }\n']]);
  const plan = PAi.savePlan('bk', files, existing);
  assert.deepEqual(plan.write.map(w => [w.path, w.status]), [[base + 'PSrc/Booking.p', 'new'], [base + 'Bk.pproj', 'new']]);
  assert.ok(plan.write[0].text.startsWith('// ' + PAi.MARKER)); assert.ok(plan.write[1].text.startsWith('<!-- ' + PAi.MARKER));
  assert.equal(plan.keep.length, 3);
  assert.match(plan.keep.find(k => k.path === base + 'PSrc/Mine.p').why, /never overwrites/);
  // a second save of the same run: identical stamped files are not rewritten; a changed one is
  const on = new Map(plan.write.map(w => [w.path, w.text]));
  assert.equal(PAi.savePlan('bk', files.slice(0, 2), on).write.length, 0);
  on.set(base + 'PSrc/Booking.p', plan.write[0].text + '// older\n');
  assert.deepEqual(PAi.savePlan('bk', files.slice(0, 2), on).write.map(w => w.status), ['changed']);
  assert.match(PAi.savePlan('../x', files, new Map()).problem, /not a usable folder name/);
});

test('without PeasyAI the report says the template draft is not compiled or checked', () => {
  const t = PAi.report({ status: 'template', reason: 'peasyai-mcp was not found on PATH', files: [] });
  assert.match(t, /not generated by PeasyAI and not compiled or checked/); assert.match(t, /PeasyAI would compile and model-check it/);
  assert.match(PAi.report({ status: 'unavailable', reason: 'x' }), /not available here/);
});

// ---- approval and trust, as the code is written
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const block = (src, start, end) => { const i = src.indexOf(start); assert.ok(i >= 0, start); const j = src.indexOf(end, i + start.length); return src.slice(i, j < 0 ? undefined : j); };

test('the P tools are write tools that always ask; only p_ai_help is a reader; the project agent has them', () => {
  for (const t of ['p_ai_draft', 'p_ai_verify', 'p_ai_guide', 'p_ai_save']) {
    assert.ok(Policy.WRITE_TOOLS.includes(t), t);
    const cfg = Agents.config('project', { design: { allow: [t], ask: [] } });
    assert.equal(Policy.verdict(cfg, t), 'ask', 'even listed as allowed, it asks');
    assert.ok(Agents.tools('project', {}).includes(t), t);
    assert.equal(Agents.tools('ui', {}).includes(t), false, `${t} is not the UI pack folder's`);
  }
  assert.equal(Policy.WRITE_TOOLS.includes('p_ai_help'), false);
  assert.equal(Policy.verdict(Agents.config('project', {}), 'p_ai_help'), 'allow');
  assert.equal(Policy.verdict(Agents.config('project', {}, ), 'p_ai_save'), 'ask');
  assert.ok(Agents.SKILLS.project.includes('generate-p'));
});

test('no write reaches behaviour/ except through p_ai_save\'s approved apply', () => {
  const src = read('renderer/agent.js');
  for (const [from, to] of [['  p_ai_draft: async a =>', '  p_ai_verify: async a =>'], ['  p_ai_verify: async a =>', '  p_ai_guide: async a =>'], ['  p_ai_guide: async a =>', '  p_ai_save: async a =>']]) {
    const b = block(src, from, to);
    assert.doesNotMatch(b, /host\.write|host\.mkdir|host\.remove/, `${from.trim()} writes nothing`);
  }
  const save = block(src, '  p_ai_save: async a =>', '  mint_quality_scenario: async a =>');
  assert.match(save, /apply: async \(\) => \{[\s\S]*host\.write\(w\.path/, 'the write is inside the card\'s apply');
  assert.equal((save.match(/host\.write\(/g) || []).length, 1);
  assert.match(save, /PeasyAIDraft\.planSave\(slug, held\.run\.files, host\.listTree\)/, 'the plan, built from the files on disk, decides what may be written');
  const button = block(src, 'async function draftPWithPeasyAI', '// Grill-me drafts the P declaration');
  assert.match(button, /person: true/); assert.doesNotMatch(button, /host\.write/);
});

test('main starts PeasyAI only for a trusted folder, never writes the registry, and exposes a short list of tools', () => {
  const src = read('main.js');
  const ready = block(src, 'async function peasyReady', 'const peasyUnavail');
  assert.match(ready, /gitTrusted\(\)/); assert.match(ready, /ensureTrusted\(/);
  assert.match(ready, /if \(!ask\) return \{ unavailable/, 'the status check never asks and never starts a server');
  const status = block(src, "handle('peasyai:status'", "// A read-only PeasyAI tool");
  assert.match(status, /peasyReady\(false\)/);
  for (const h of ["handle('peasyai:tool'", 'async function peasyRun']) assert.match(block(src, h, '\n}\n') + block(src, h, '\n});'), /peasyReady\(true\)/, h);
  const peasy = block(src, '// PeasyAI (P\'s own MCP server)', "handle('setup:adc'");
  assert.doesNotMatch(peasy, /inside\(|writeAtomic|root, 'behaviour|fs:write/, 'the bridge never writes into the registry');
  assert.match(peasy, /os\.tmpdir\(\)/);
  const allowed = /const PEASY_READ = new Set\(\[([^\]]*)\]/.exec(peasy)[1];
  for (const t of ['syntax-help', 'search-examples', 'get-context', 'list-workflows']) assert.match(allowed, new RegExp(t));
  for (const t of ['save-file', 'run-workflow', 'index-examples', 'fix-']) assert.doesNotMatch(allowed, new RegExp(t));
  assert.match(read('preload.js'), /peasyDraft/);
  assert.match(read('package.json'), /peasyai-client\.js/);
});
