// A fake PeasyAI MCP server for test/peasyai.test.js: newline-delimited JSON-RPC over stdio, canned answers shaped like the real
// tools (FastMCP wraps each tool's one argument as {params: {...}}). FAKE_MODE picks a behaviour:
//   ok (default) | badenv | hang | exit (dies at tools/list) | diemidrun (dies on a call) | guidance | compilefail | genfail | notpeasyai
// It records every tool call to FAKE_LOG (one JSON line each) so a test can assert the order and the arguments.
const fs = require('fs'), path = require('path');
const mode = process.env.FAKE_MODE || 'ok', log = process.env.FAKE_LOG;
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const NAMES = ['validate-env', 'create-project', 'gen-types-events', 'gen-machine', 'gen-spec', 'gen-test', 'save-file', 'compile', 'check', 'run-workflow', 'resume-workflow', 'syntax-help', 'search-examples']
  .filter(n => !(mode === 'notpeasyai' && n === 'run-workflow')).map(n => 'peasy-ai-' + n);
const tools = NAMES.map(name => ({ name, description: name, inputSchema: { type: 'object', properties: { params: { type: 'object' } }, required: ['params'] } }));
const text = o => ({ content: [{ type: 'text', text: JSON.stringify(o) }], isError: false });
let n = 0;
function tool(name, p) {
  const t = name.replace('peasy-ai-', '');
  if (t === 'validate-env') return mode === 'badenv' ? { success: false, issues: ['P compiler not found in PATH'] } : { success: true, issues: [] };
  if (t === 'syntax-help') return { success: true, topic: p.topic, content: `P help for ${p.topic}` };
  if (t === 'search-examples') return { success: true, results: [{ name: 'Example' }] };
  if (t === 'create-project') {
    const dir = path.join(p.output_dir, p.project_name); fs.mkdirSync(path.join(dir, 'PSrc'), { recursive: true });
    fs.writeFileSync(path.join(dir, p.project_name + '.pproj'), '<Project><ProjectName>' + p.project_name + '</ProjectName></Project>');
    return { success: true, project_path: dir };
  }
  if (/^gen-/.test(t)) {
    const nm = p.machine_name || p.spec_name || p.test_name || 'Enums_Types_Events', sub = t === 'gen-spec' ? 'PSpec' : t === 'gen-test' ? 'PTst' : 'PSrc';
    if (mode === 'genfail' && t === 'gen-machine') return { success: false, error: 'LLM quota exceeded' };
    return { success: true, filename: nm + '.p', file_path: path.join(p.project_path, sub, nm + '.p'), code: t === 'gen-types-events' ? 'event eBook;\n' : `machine ${nm} { start state S {} }\n`, is_valid: true, error_count: 0, context_seen: Object.keys(p.context_files || {}) };
  }
  if (t === 'save-file') { fs.mkdirSync(path.dirname(p.file_path), { recursive: true }); fs.writeFileSync(p.file_path, p.code); return { success: true, compilation_check: { ok: true } }; }
  if (t === 'run-workflow') {
    if (mode === 'guidance') return { success: false, paused: true, workflow_id: 'wf-1', guidance_needed: 'Which event should the Booking machine handle first?', message: 'Workflow paused - human guidance needed' };
    if (mode === 'compilefail') return { success: false, completed_steps: ['compile'], errors: ['compilation failed after 3 fix attempts'] };
    return { success: true, completed_steps: ['compile', 'check'], skipped_steps: [], errors: [] };
  }
  if (t === 'resume-workflow') return p.workflow_id === 'wf-1' ? { success: true, completed_steps: ['compile', 'check'], errors: [] } : { success: false, error: 'unknown workflow' };
  if (t === 'compile') return mode === 'compilefail' ? { success: false, parsed_errors: [{ file: 'PSrc/Booking.p', line: 7, message: 'unknown event eCancel' }] } : { success: true };
  if (t === 'check') return { success: true, passed_tests: 1, failed_tests: [] };
  return { success: false, error: 'unknown tool' };
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d; let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (!line) continue;
    const m = JSON.parse(line), { id, method, params = {} } = m;
    if (id == null) continue;
    if (method === 'initialize') { send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-peasyai', version: '0' } } }); continue; }
    if (method === 'tools/list') {
      if (mode === 'exit') process.exit(3); process.stdout.write('FastMCP banner, not JSON\n'); send({ id, result: { tools } }); continue; }
    if (method === 'tools/call') {
      const a = params.arguments || {}, p = a.params;
      if (log) fs.appendFileSync(log, JSON.stringify({ name: params.name, args: p }) + '\n');
      if (mode === 'diemidrun' && params.name === 'peasy-ai-syntax-help') process.exit(4);
      if (mode === 'hang' && params.name !== 'peasy-ai-validate-env') continue;
      if (!p || typeof p !== 'object') { send({ id, result: { content: [{ type: 'text', text: 'params is required' }], isError: true } }); continue; }
      send({ id, result: text(tool(params.name, p)) }); n++; continue;
    }
    send({ id, error: { code: -32601, message: 'Method not found: ' + method } });
  }
});
process.stdin.on('end', () => process.exit(0));
