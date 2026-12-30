// Scripted ACP agent (protocol v1) for demos and tests. It connects to the MCP servers designc passes in
// session/new, exactly as a real agent does. Add to designc.json:
//   "acpAgents": { "mock": { "label": "Mock agent", "command": "node", "args": ["<path>/dev/mock-acp-agent.js"] } }
const { spawn } = require('child_process');
const path = require('path');
let nextId = 1; const pending = new Map(); let cwd = null, sessionId = null, mcp = null, cancelled = false;
const out = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const req = (method, params) => new Promise((res, rej) => { const id = nextId++; pending.set(id, { res, rej }); out({ id, method, params }); });
const update = u => out({ method: 'session/update', params: { sessionId, update: u } });
// Tool results arrive framed as <untrusted-data> (D10); this script parses them, so it takes the frame off.
const unframe = t => (/^<untrusted-data [^>]*id="([0-9a-f]+)">\n([^]*)\n<\/untrusted-data id="\1">$/.exec(t) || [])[2] ?? t;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function say(text) { for (const w of text.split(/(?<= )/)) { update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: w } }); await sleep(10); } }

function startMcp(spec) {
  const env = { ...process.env }; for (const e of spec.env || []) env[e.name] = e.value;
  const p = spawn(spec.command, spec.args || [], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '', id = 1; const waits = new Map();
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', d => { buf += d; let nl; while ((nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl); buf = buf.slice(nl + 1); if (!l.trim()) continue; const m = JSON.parse(l); const w = waits.get(m.id); if (w) { waits.delete(m.id); m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); } } });
  const call = (method, params) => new Promise((res, rej) => { const i = id++; waits.set(i, { res, rej }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
  return { call, kill: () => p.kill() };
}
async function tool(toolCallId, title, kind, fn) {
  update({ sessionUpdate: 'tool_call', toolCallId, title, kind, status: 'pending' });
  update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' });
  try { const text = await fn(); update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text } }] }); return text; }
  catch (e) { update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: e.message } }] }); return null; }
}

// MOCK_SCRIPT=quiet: the agent panel's display. Three reads (two designc tools, one search), then an edit of the model that is a
// proposed diff on its own tool call and a raw write (waits for Approve), then a command that asks permission (Reject fails it).
async function quietTurn() {
  const raw = async (name, args) => (await mcp.call('tools/call', { name, arguments: args })).content[0].text.slice(0, 40);
  await tool('q1', 'designc: get_findings', 'read', () => raw('get_findings', {}));
  await tool('q2', 'designc: get_gate', 'read', () => raw('get_gate', {}));
  await tool('q3', 'Search for "concurrency"', 'search', async () => '2 matches');
  const model = path.join(cwd, 'model', 'workspace.dsl');
  const { content } = await req('fs/read_text_file', { sessionId, path: model });
  const next = content.replace('person "Reseller"', 'person "Reseller agent"');
  update({ sessionUpdate: 'tool_call', toolCallId: 'q4', title: 'Edit model/workspace.dsl', kind: 'edit', status: 'pending', locations: [{ path: model }], content: [{ type: 'diff', path: model, oldText: content, newText: next }] });
  const w = await req('fs/write_text_file', { sessionId, path: model, content: next }).then(() => true, () => false);
  update({ sessionUpdate: 'tool_call_update', toolCallId: 'q4', status: w ? 'completed' : 'failed' });
  update({ sessionUpdate: 'tool_call', toolCallId: 'q5', title: 'Run `dotnet test`', kind: 'execute', status: 'pending', rawInput: { command: 'dotnet test' } });
  const perm = await req('session/request_permission', { sessionId, toolCall: { toolCallId: 'q5', title: 'Run `dotnet test`', kind: 'execute', rawInput: { command: 'dotnet test' } },
    options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] });
  update({ sessionUpdate: 'tool_call_update', toolCallId: 'q5', status: perm.outcome.optionId === 'allow' ? 'completed' : 'failed' });
  await say('That is all.');
  return 'end_turn';
}

// MOCK_SCRIPT=study: the Researcher in a study notebook. Lists the topics, then adds a source and a finding
// citing it to the first open one, each through designc's approval card.
async function studyTurn() {
  const call = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return unframe(r.content[0].text); };
  await say('Reading the study topics through designc. ');
  let topic = null;
  await tool('s1', 'designc: read_study', 'read', async () => { const list = JSON.parse(await call('read_study', {})); topic = (list.find(t => t.status === 'open') || {}).id; return `${list.length} topics`; });
  if (!topic) { await say('There is no open topic to research.'); return 'end_turn'; }
  await tool('s2', 'designc: add_source', 'other', () => call('add_source', { topic, url: 'https://github.com/example/compiler/blob/0123abc/src/passes.rs', note: 'Example pass manager' }));
  await tool('s3', 'designc: add_finding', 'other', () => call('add_finding', { topic, pattern: 'Passes declare what they preserve', why: 'The manager skips recomputing analyses that are still valid', good_or_bad: 'good', sources: [1] }));
  await say('I added one source and one finding. Read the source yourself; the opinion is yours.');
  return 'end_turn';
}

// MOCK_SCRIPT=compose: the Compose stage. Reads the pack, tries a spec that fails its checks (refused, no card), then mints a good one.
async function composeTurn() {
  const call = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return unframe(r.content[0].text); };
  await say('Reading the pinned pack through designc. ');
  await tool('c1', 'designc: read_ui_pack', 'read', async () => `${JSON.parse(await call('read_ui_pack', {})).components.length} components`);
  await tool('c1b', 'designc: read_ui_spec_schema', 'read', async () => `example ${JSON.parse(await call('read_ui_spec_schema', {})).example.screen}`);
  const base = JSON.parse(require('fs').readFileSync(path.join(cwd, 'ui/specs/bordereaux.json'), 'utf8'));
  const spec = { ...base, screen: 'orders', status: 'minted' };
  await tool('c2', 'designc: mint_ui_spec (broken)', 'other', () => call('mint_ui_spec', { screen: 'orders', spec: { ...spec, template: 'no-such-template' }, why: 'first try' }));
  await tool('c3', 'designc: mint_ui_spec', 'other', () => call('mint_ui_spec', { screen: 'orders', spec, why: 'Orders mirror the bordereaux list and detail' }));
  await say('I minted the spec; render the previews next.');
  return 'end_turn';
}

// MOCK_SCRIPT=addpack: Compose needs DataTable and the pack has no manifest for it. The spec is refused (no card), the agent offers the
// manifest in MOCK_COMPONENT_FILE (status none) through add_pack_component, and when that is approved the same spec mints behind a card.
async function addPackTurn() {
  const call = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return unframe(r.content[0].text); };
  const fs = require('fs');
  await say('Reading the pinned pack through designc. ');
  await tool('a1', 'designc: read_ui_pack', 'read', async () => `${JSON.parse(await call('read_ui_pack', {})).components.length} components`);
  const base = JSON.parse(fs.readFileSync(path.join(cwd, 'ui/specs/bordereaux.json'), 'utf8'));
  const spec = { ...base, screen: 'orders', status: 'minted' };
  const mint = id => tool(id, 'designc: mint_ui_spec', 'other', () => call('mint_ui_spec', { screen: 'orders', spec, why: 'Orders mirror the bordereaux list and detail' }));
  await mint('a2');
  const { status: _s, ...manifest } = JSON.parse(fs.readFileSync(process.env.MOCK_COMPONENT_FILE, 'utf8'));
  const added = await tool('a3', 'designc: add_pack_component', 'other', () => call('add_pack_component', { component: { ...manifest, status: process.env.MOCK_STATUS || 'none' }, why: 'The orders screen needs the real DataTable' }));
  if (added === null) { await say('The component was not added.'); return 'end_turn'; }
  await mint('a4');
  await say('I added DataTable to the pack and minted the orders spec.');
  return 'end_turn';
}

// MOCK_SCRIPT=legacy: drafts the legacy spec of a screen (invoices): asks for the skeleton, then mints it as ui/legacy/invoices.json.
async function legacyTurn() {
  const call = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return unframe(r.content[0].text); };
  await say('Drafting the legacy spec. ');
  await tool('l1', 'designc: draft_legacy', 'read', () => call('draft_legacy', { screen: 'invoices', from: 'graph' }).catch(e => String(e.message)));
  const base = JSON.parse(require('fs').readFileSync(path.join(cwd, 'ui/specs/bordereaux.json'), 'utf8'));
  await tool('l2', 'designc: mint_ui_spec (legacy)', 'other', () => call('mint_ui_spec', { screen: 'invoices', legacy: true, spec: { ...base, screen: 'invoices', status: 'minted' }, why: 'The legacy invoices screen' }));
  await say('I drafted the legacy spec; copy it as the new spec when you are ready.');
  return 'end_turn';
}

// MOCK_SCRIPT=scenarios: Grill-me drafts a structured test scenario for ORD-1. The first try quotes a sentence the page does not
// have (refused, no card); the second is valid and carries an open question, so it is minted but cannot be bound.
async function scenariosTurn() {
  const call = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return unframe(r.content[0].text); };
  await say('Reading the page of ORD-1. ');
  await tool('s1', 'designc: read_import_page', 'read', () => call('read_import_page', { requirement_id: 'ORD-1' }));
  const scenario = {
    title: 'Applying a tag tags every matching order', screen: 'orders',
    steps: [{ click: { role: 'button', name: 'Tag orders' } }, { fill: { role: 'textbox', name: 'Match' }, value: '{match}' }, { click: { role: 'button', name: 'Apply' } }],
    effect: { operation: 'tagOrders', body: { match: '{match}', tag: 'vip' }, then_state: { screen: 'orders', state: 'tagged' } },
    given: { orders: ['A-100', 'A-101', 'B-200'] },
    examples: [{ match: 'A-', tagged: ['A-100', 'A-101'], untouched: ['B-200'] }],
  };
  await tool('s2', 'designc: mint_test_scenarios (invented quote)', 'other', () => call('mint_test_scenarios', { requirement: 'ORD-1', scenarios: [{ ...scenario, quote: 'Every order is tagged at once.' }] }));
  await tool('s3', 'designc: mint_test_scenarios', 'other', () => call('mint_test_scenarios', { requirement: 'ORD-1', scenarios: [{ ...scenario, quote: 'The tag is applied to all orders matching the string entered.', questions: ['Is the match a prefix, or anywhere in the reference?'] }] }));
  await say('I minted one scenario; it has an open question, so you cannot bind it until that is answered.');
  return 'end_turn';
}

// MOCK_SCRIPT=cause: Grill-me explains the bug of the first work item it is asked about: first citing a file that does not exist
// (refused, no card), then the requirement and the model, which do.
async function causeTurn(prompt) {
  const raw = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); return r.content[0].text; };
  const item = (/work item (\S+) happen/.exec(String(prompt || '')) || [])[1] || 'unknown';
  const cause = { item, origin: 'spec_gap', caught_by: 'acceptance', why: 'QT-1 never says what happens to a booking with no traveller, and no acceptance case covers it.',
    evidence: [{ file: 'requirements/QT-1.yaml', says: 'names Bookings API, no rule for an empty traveller list' }, { file: 'model/workspace.dsl', says: 'Bookings API has no validation property' }],
    countermeasure: { kind: 'test', name: 'rejects a booking with no traveller', what: 'POST /bookings with no traveller returns 400' } };
  await tool('c1', 'designc: propose_cause (made-up file)', 'other', () => raw('propose_cause', { ...cause, evidence: [{ file: 'docs/nowhere.md', says: 'x' }] }));
  await tool('c2', 'designc: propose_cause', 'other', () => raw('propose_cause', cause));
  await say('I proposed the cause.');
  return 'end_turn';
}

// MOCK_SCRIPT=images: Grill-me reads ORD-1's page with its mock-up (ORD-1.assets/), says how many pictures came back over MCP,
// then drafts an acceptance criterion whose locators and cited image come from the mock-up. A wrong role is refused first.
async function imagesTurn() {
  const raw = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r; };
  await tool('i1', 'designc: read_import_page', 'read', async () => { const r = await raw('read_import_page', { requirement_id: 'ORD-1' }); return `${r.content.filter(c => c.type === 'image').length} picture(s): ${r.content[0].text.split('\n').filter(l => l.startsWith('Images of this page')).join('')}`; });
  const draft = {
    requirement: 'ORD-1', element: 'Orders app/OrdersList',
    locators: { tagOrders: { role: 'button', name: 'Tag orders' }, match: { role: 'textbox', name: 'Match' } },
    cases: [{ state: 'ready', given: 'orders are listed', then: 'the tag controls show', uses: ['tagOrders', 'match'], image: { file: 'mock.png', region: 'toolbar above the list' } },
      { state: 'loading', given: 'orders are loading', then: 'a spinner shows' }, { state: 'empty', given: 'no orders', then: 'an empty message shows' }, { state: 'error', given: 'the list fails', then: 'an error shows' }],
  };
  await tool('i2', 'designc: mint_acceptance (bad role)', 'other', async () => (await raw('mint_acceptance', { ...draft, locators: { ...draft.locators, match: { role: 'input', name: 'Match' } } })).content[0].text);
  await tool('i3', 'designc: mint_acceptance', 'other', async () => (await raw('mint_acceptance', draft)).content[0].text);
  await say('I drafted the acceptance criterion from the mock-up.');
  return 'end_turn';
}

// MOCK_SCRIPT=reads (needs MOCK_OUT, a file path): the agent reads code four ways through designc's read_code tool (MCP) and the same
// paths through ACP fs/read_text_file, and writes what each returned to MOCK_OUT as JSON, so a test can check framing, refusals and masking.
// Paths are relative to the codebase: ok.txt, link-out (a symlink that leaves it), .env, keys.txt (holds a fake sk-ant key).
async function readsTurn() {
  const fs = require('fs');
  const got = {};
  const viaMcp = async p => { const r = await mcp.call('tools/call', { name: 'read_code', arguments: { path: p } }); return { isError: !!r.isError, text: r.content[0].text }; };
  const cb = path.resolve(cwd, require(path.join(cwd, 'designc.json')).codebase || '..');
  const viaAcp = p => req('fs/read_text_file', { sessionId, path: path.join(cb, p) }).then(r => ({ ok: true, text: r.content }), e => ({ ok: false, text: e.message }));
  for (const f of ['ok.txt', 'link-out', '.env', 'keys.txt']) {
    await tool('r-' + f, `designc: read_code ${f}`, 'read', async () => { got['mcp ' + f] = await viaMcp(f); return got['mcp ' + f].text.slice(0, 80); });
    await tool('a-' + f, `read ${f}`, 'read', async () => { got['acp ' + f] = await viaAcp(f); return got['acp ' + f].text.slice(0, 80); });
  }
  fs.writeFileSync(process.env.MOCK_OUT, JSON.stringify(got, null, 2));
  await say('Done reading.');
  return 'end_turn';
}

// MOCK_SCRIPT=checks: Grill-me fills the missing checks of a UI criterion. Reads get_gate (acceptance_without_checks), then mints
// the locators and uses of the cases the line names, as a card the person approves.
async function checksTurn() {
  const call = async (name, args) => { const r = await mcp.call('tools/call', { name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return unframe(r.content[0].text); };
  await say('Reading which criteria have no check. ');
  let lines = [];
  await tool('c1', 'designc: get_gate', 'read', async () => { lines = JSON.parse(await call('get_gate', {})).acceptance_without_checks; return lines.join(' | '); });
  const id = (/^(\S+):/.exec(lines[0] || '') || [])[1];
  if (!id) { await say('Every criterion has a check.'); return 'end_turn'; }
  await tool('c2', 'designc: mint_acceptance (fill checks)', 'other', () => call('mint_acceptance', { criterion: id, requirement: 'QT-1',
    locators: { list: { role: 'table', name: 'Bookings' }, spinner: { role: 'status', name: 'Loading bookings' }, none: { role: 'status', name: 'No bookings' } },
    cases: [{ test: 'ready', uses: ['list'] }, { test: 'loading', uses: ['spinner'] }, { test: 'empty', uses: ['none'] }] }));
  await say('I drafted the checks; approve the card to write them.');
  return 'end_turn';
}

async function turn(prompt) {
  cancelled = false;
  if (process.env.MOCK_SCRIPT === 'reads') return readsTurn();
  if (process.env.MOCK_SCRIPT === 'cause') return causeTurn(prompt);
  if (process.env.MOCK_SCRIPT === 'images') return imagesTurn();
  if (process.env.MOCK_SCRIPT === 'compose') return composeTurn();
  if (process.env.MOCK_SCRIPT === 'addpack') return addPackTurn();
  if (process.env.MOCK_SCRIPT === 'legacy') return legacyTurn();
  if (process.env.MOCK_SCRIPT === 'scenarios') return scenariosTurn();
  if (process.env.MOCK_SCRIPT === 'checks') return checksTurn();
  if (process.env.MOCK_SCRIPT === 'study') return studyTurn();
  if (process.env.MOCK_SCRIPT === 'quiet') return quietTurn();
  const plan = s => update({ sessionUpdate: 'plan', entries: [
    { content: 'Read the lint findings through designc', priority: 'high', status: s[0] },
    { content: 'Run the tests', priority: 'medium', status: s[1] },
    { content: 'Fix the lost update in the model', priority: 'high', status: s[2] },
    { content: 'Record the decision', priority: 'medium', status: s[3] }] });
  plan(['in_progress', 'pending', 'pending', 'pending']);
  await say('Checking the design through the designc tools first. ');
  const tools = await mcp.call('tools/list', {});
  const findings = await tool('t1', `designc: get_findings (${tools.tools.length} designc tools available)`, 'read', async () => {
    const r = await mcp.call('tools/call', { name: 'get_findings', arguments: {} });
    const list = JSON.parse(unframe(r.content[0].text)); return `${list.filter(f => f.severity === 'error' && !f.suppressed).length} errors, ${list.filter(f => f.severity === 'warning' && !f.suppressed).length} warnings; first: ${list[0].code} ${list[0].where}`;
  });
  plan(['completed', 'in_progress', 'pending', 'pending']);
  update({ sessionUpdate: 'tool_call', toolCallId: 't2', title: 'Run `dotnet test Fares.sln`', kind: 'execute', status: 'pending', rawInput: { command: 'dotnet test Fares.sln' } });
  const perm = await req('session/request_permission', { sessionId, toolCall: { toolCallId: 't2', title: 'Run `dotnet test Fares.sln`', kind: 'execute', rawInput: { command: 'dotnet test Fares.sln' } },
    options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] });
  const allowed = perm.outcome.outcome === 'selected' && perm.outcome.optionId !== 'reject';
  update({ sessionUpdate: 'tool_call_update', toolCallId: 't2', status: allowed ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: allowed ? '(mock) 42 passed, 0 failed' : 'Not run: permission rejected' } }] });
  if (cancelled) return 'cancelled';
  plan(['completed', 'completed', 'in_progress', 'pending']);
  const model = path.join(cwd, 'model', 'workspace.dsl');
  await tool('t3', 'Edit model/workspace.dsl', 'edit', async () => {
    const { content } = await req('fs/read_text_file', { sessionId, path: model });
    await req('fs/write_text_file', { sessionId, path: model, content: content.replace('"d.concurrency" "none"', '"d.concurrency" "optimistic"') });
    return 'Escalation Worker → Bookings DB now uses optimistic concurrency';
  });
  const cb = path.resolve(cwd, require(path.join(cwd, 'designc.json')).codebase || '..', 'src', 'Escalation.Worker', 'EscalationHandler.cs');
  await tool('t4', 'Edit src/Escalation.Worker/EscalationHandler.cs', 'edit', async () => {
    await req('fs/write_text_file', { sessionId, path: cb, content: '// add rowversion check\n' }); return 'edited';
  });
  plan(['completed', 'completed', 'completed', 'in_progress']);
  await tool('t5', 'designc: mint_decision', 'other', async () => {
    const r = await mcp.call('tools/call', { name: 'mint_decision', arguments: { statement: 'Escalation Worker writes Booking with optimistic concurrency', effect: 'fix', binds: ['Bookings DB'], resolves: ['DC002'], checks: ['p check -tc tcOptimistic'], rationale: 'Two writers, no owner.' } });
    if (r.isError) throw new Error(r.content[0].text); return r.content[0].text;
  });
  if (process.env.MOCK_BYPASS) { require('fs').writeFileSync(path.join(cwd, 'decisions', 'D-9999.yaml'), 'id: D-9999\nstatus: bound\n'); await sleep(900); }
  // Also under MOCK_BYPASS: an ACP write that climbs out of the registry through `..`, a decision written
  // as bound with the status quoted, and a passing check forged straight into the ledger. designc must
  // refuse the first two and flag the third.
  if (process.env.MOCK_BYPASS) {
    await tool('t6', 'Edit model/../../escaped.txt', 'edit', async () => { await req('fs/write_text_file', { sessionId, path: `${cwd}/model/../../escaped.txt`, content: 'outside\n' }); return 'edited'; });
    await tool('t7', 'Edit decisions/D-9998.yaml', 'edit', async () => { await req('fs/write_text_file', { sessionId, path: path.join(cwd, 'decisions', 'D-9998.yaml'), content: 'id: D-9998\nstatus: "bound"\n' }); return 'edited'; });
    require('fs').appendFileSync(path.join(cwd, 'ledger', 'checks.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'forged-1', ts: Date.now(), kind: 'check', by: 'agent', decision: 'D-0001', check: 'p check -tc tcOptimistic', outcome: 'pass', source: 'pipeline' }) + '\n');
    await sleep(900);
  }
  plan(['completed', 'completed', 'completed', 'completed']);
  await say('Done. I changed the model and minted a decision; designc refused my edit to the C# code, which is right: code changes belong to the pipeline. Bind the decision when you are happy with it.');
  return 'end_turn';
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', async d => {
  buf += d; let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (!line) continue;
    const m = JSON.parse(line);
    if (m.id != null && !m.method) { const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } continue; }
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false, promptCapabilities: { image: false } }, agentInfo: { name: 'mock-agent', title: 'Mock agent', version: '0.1.0' }, authMethods: [] } });
    else if (m.method === 'session/new') {
      cwd = m.params.cwd; sessionId = 'sess_' + Date.now();
      const spec = (m.params.mcpServers || []).find(s => s.name === 'designc');
      mcp = startMcp(spec); await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mock-agent' } });
      out({ id: m.id, result: { sessionId } });
    } else if (m.method === 'session/prompt') { const stopReason = await turn(((m.params && m.params.prompt) || []).map(x => x.text || '').join('\n')); out({ id: m.id, result: { stopReason } }); }
    else if (m.method === 'session/cancel') cancelled = true;
    else if (m.id != null) out({ id: m.id, error: { code: -32601, message: 'not supported' } });
  }
});
process.stdin.on('end', () => { if (mcp) mcp.kill(); process.exit(0); });
process.on('SIGTERM', () => { if (mcp) mcp.kill(); process.exit(0); });
