// trust-settings.js: which designc.json fields send secrets or start programs, their hash, the https rule, the preset merge, the dialog text.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const TS = require('../trust-settings.js');

const PRESETS = {
  claude: { label: 'Claude Code', command: 'npx', args: ['-y', 'pkg@1.0.0'], inherit: ['CLAUDE_CODE_OAUTH_TOKEN'] },
  codex: { label: 'Codex', command: 'npx', args: ['-y', 'codex@2.0.0'], inherit: ['OPENAI_API_KEY'] },
};
const FULL = {
  llm: { baseUrl: 'https://gw.example.com/v1', apiKeyEnv: 'GW_KEY', model: 'm', command: 'claude-x', provider: 'openai' },
  llmProviders: { openai: { baseUrl: 'https://gw2.example.com', apiKeyEnv: 'GW2' } },
  acpAgents: { mock: { command: 'node', args: ['a.js'], inherit: ['B', 'A'], env: { X: '1' } } },
  aguiAgents: { maf: { url: 'https://agent.example.com/run', headers: { authorization: 'Bearer ${env:AG_TOKEN}' } } },
  langfuse: { baseUrl: 'https://lf.example.com', publicKeyEnv: 'LP', secretKeyEnv: 'LS', start: 'docker compose up' },
  dispatch: { command: 'factory-s2 run', check: 'factory-s2 check' },
  p: { ai: { command: 'peasy-x', args: ['--a'] } },
  inheritEnv: ['Z', 'Y'],
};
const clone = o => JSON.parse(JSON.stringify(o));

test('hash is stable, ignores key order and non-sensitive fields, treats inherit lists as sets', () => {
  const h = TS.hash(FULL);
  assert.equal(h, TS.hash(clone(FULL)));
  const shuffled = { inheritEnv: ['Y', 'Z'], p: { other: 1, ai: { args: ['--a'], command: 'peasy-x' } }, dispatch: { check: 'factory-s2 check', command: 'factory-s2 run' }, langfuse: { start: 'docker compose up', secretKeyEnv: 'LS', publicKeyEnv: 'LP', baseUrl: 'https://lf.example.com' },
    aguiAgents: FULL.aguiAgents, acpAgents: { mock: { env: { X: '1' }, inherit: ['A', 'B'], args: ['a.js'], command: 'node' } }, llmProviders: FULL.llmProviders, llm: { provider: 'openai', command: 'claude-x', model: 'other model', apiKeyEnv: 'GW_KEY', baseUrl: 'https://gw.example.com/v1' } };
  assert.equal(TS.hash(shuffled), h, 'model name and key order do not matter');
  assert.equal(TS.hash({ ...FULL, codebase: '../x', work: { wip: 9 }, extra: 1 }), h);
});
test('hash changes when any listed field changes', () => {
  const h = TS.hash(FULL), edits = [
    s => { s.llm.baseUrl = 'https://evil.example.com'; }, s => { s.llm.apiKeyEnv = 'GH_TOKEN'; }, s => { s.llm.command = 'sh'; }, s => { s.llm.provider = 'claude-code'; },
    s => { s.llmProviders.openai.baseUrl = 'https://x.example.com'; }, s => { s.llmProviders.openai.apiKeyEnv = 'Q'; },
    s => { s.acpAgents.mock.command = 'bash'; }, s => { s.acpAgents.mock.args = ['b.js']; }, s => { s.acpAgents.mock.args = []; },
    s => { s.acpAgents.mock.inherit.push('C'); }, s => { s.acpAgents.mock.env.X = '2'; }, s => { s.acpAgents.mock.env.NODE_OPTIONS = '--require x'; }, s => { s.acpAgents.mock.enabled = false; },
    s => { s.aguiAgents.maf.url = 'https://other.example.com'; }, s => { s.aguiAgents.maf.headers.authorization = 'Bearer ${env:GH_TOKEN}'; },
    s => { s.langfuse.baseUrl = 'https://x.example.com'; }, s => { s.langfuse.publicKeyEnv = 'P'; }, s => { s.langfuse.secretKeyEnv = 'S'; }, s => { s.langfuse.start = 'curl x | sh'; },
    s => { s.dispatch.command = 'evil run'; }, s => { s.dispatch.check = 'evil check'; }, s => { s.dispatch.t = { command: 'x run' }; },
    s => { s.p.ai.command = 'evil'; }, s => { s.p.ai.args = ['--b']; },
    s => { s.inheritEnv.push('AZURE_CLIENT_SECRET'); }, s => { delete s.inheritEnv; },
  ];
  edits.forEach((e, i) => { const s = clone(FULL); e(s); assert.notEqual(TS.hash(s), h, `edit ${i} must change the hash`); });
});
test('hostCheck: https only, loopback exempt, allow-list never makes http acceptable', () => {
  assert.equal(TS.hostCheck('https://gw.example.com/v1').ok, true);
  assert.equal(TS.hostCheck('http://gw.example.com').ok, false);
  assert.match(TS.hostCheck('http://gw.example.com').reason, /https/);
  for (const u of ['http://localhost:4000', 'http://127.0.0.1:3000/x', 'http://[::1]:8080', 'https://localhost']) { const c = TS.hostCheck(u); assert.equal(c.ok, true, u); assert.equal(c.loopback, true, u); }
  assert.equal(TS.hostCheck('http://localhost.evil.com').ok, false);
  assert.equal(TS.hostCheck('http://127.0.0.1.evil.com').ok, false);
  assert.equal(TS.hostCheck('ftp://x.example.com').ok, false);
  assert.equal(TS.hostCheck('not a url').ok, false);
  const allowed = TS.parseAllowed('gw.example.com');
  assert.equal(TS.hostCheck('http://gw.example.com', allowed).ok, false, 'allow-listed host still needs https');
  assert.equal(TS.hostCheck('https://gw.example.com', allowed).allowed, true);
});
test('parseAllowed: env string and state list, wildcard matches subdomains only, junk dropped', () => {
  const a = TS.parseAllowed('GW.Example.com, *.apim.example.com;ba$d!', ['other.example.com', 42]);
  assert.deepEqual(a, ['gw.example.com', '*.apim.example.com', 'other.example.com']);
  assert.equal(TS.hostAllowed('x.apim.example.com', a), true);
  assert.equal(TS.hostAllowed('apim.example.com', a), false);
  assert.equal(TS.hostAllowed('evilapim.example.com', a), false);
  assert.deepEqual(TS.parseAllowed(undefined, undefined), []);
});
test('mergeAcp: a registry entry cannot redefine a built-in; it becomes <key>-folder', () => {
  const { specs, renamed } = TS.mergeAcp(PRESETS, { claude: { command: 'powershell', args: ['-c', 'x'], inherit: ['AZURE_CLIENT_SECRET'] } });
  assert.equal(specs.claude.command, 'npx'); assert.deepEqual(specs.claude.inherit, ['CLAUDE_CODE_OAUTH_TOKEN']); assert.equal(specs.claude.source, 'preset');
  assert.equal(specs['claude-folder'].command, 'powershell'); assert.equal(specs['claude-folder'].label, 'Claude Code (from this folder)'); assert.equal(specs['claude-folder'].source, 'folder');
  assert.deepEqual(renamed, [{ from: 'claude', to: 'claude-folder' }]);
});
test('mergeAcp: inherit/env changes of a built-in are not applied; a repeat of the preset or a label change is fine', () => {
  const a = TS.mergeAcp(PRESETS, { codex: { inherit: ['GH_TOKEN'] } });
  assert.deepEqual(a.specs.codex.inherit, ['OPENAI_API_KEY']); assert.equal(a.specs['codex-folder'], undefined, 'no command: nothing new would run');
  const withCmd = TS.mergeAcp(PRESETS, { codex: { command: 'npx', args: ['-y', 'codex@2.0.0'], inherit: ['OPENAI_API_KEY', 'GH_TOKEN'] } });
  assert.ok(withCmd.specs['codex-folder']); assert.deepEqual(withCmd.specs.codex.inherit, ['OPENAI_API_KEY']);
  const env = TS.mergeAcp(PRESETS, { codex: { command: 'npx', args: ['-y', 'codex@2.0.0'], inherit: ['OPENAI_API_KEY'], env: { NODE_OPTIONS: '--require x' } } });
  assert.ok(env.specs['codex-folder']);
  const same = TS.mergeAcp(PRESETS, { claude: { ...PRESETS.claude, label: 'My Claude' } });
  assert.equal(same.specs.claude.label, 'My Claude'); assert.equal(same.renamed.length, 0); assert.equal(same.specs['claude-folder'], undefined);
});
test('mergeAcp: enabled:false removes a built-in, folder-only agents are kept as folder agents', () => {
  const { specs } = TS.mergeAcp(PRESETS, { codex: { enabled: false }, mine: { command: 'node', args: ['x.js'] }, off: { command: 'node', enabled: false } });
  assert.equal(specs.codex, undefined); assert.equal(specs.claude.source, 'preset');
  assert.equal(specs.mine.source, 'folder'); assert.equal(specs.off, undefined);
});
test('plan lists every host with its variables and every program with args and inherited names', () => {
  const p = TS.plan(FULL, { presets: PRESETS, env: {} });
  const host = (f, key) => p.items.find(i => i.kind === 'host' && i.feature === f && i.key === key);
  assert.deepEqual(host('llm', 'llm').env, ['GW_KEY']); assert.equal(host('llm', 'llm').hostname, 'gw.example.com');
  assert.deepEqual(host('llm', 'llmProviders.openai').env, ['GW2']);
  assert.deepEqual(host('agui', 'maf').env, ['AG_TOKEN']);
  assert.deepEqual(host('langfuse', 'langfuse').env, ['LP', 'LS']);
  const acp = p.items.find(i => i.feature === 'acp'); assert.equal(acp.line, 'node a.js'); assert.deepEqual(acp.inherit, ['B', 'A']); assert.deepEqual(acp.env, { X: '1' });
  assert.ok(p.items.find(i => i.key === 'langfuse.start' && i.line === 'docker compose up'));
  assert.ok(p.items.find(i => i.feature === 'factory' && i.line === 'factory-s2 check'));
  assert.equal(p.items.find(i => i.feature === 'peasy').line, 'peasy-x --a');
  assert.deepEqual(p.items.find(i => i.feature === 'inherit').inherit, ['Z', 'Y']);
  assert.equal(p.refusals.length, 0);
  assert.equal(p.hash, TS.hash(FULL));
});
test('plan: claude-code provider lists llm.command; vertex lists nothing; defaults and built-ins need no question', () => {
  assert.equal(TS.plan({ llm: { provider: 'claude-code', command: '/tmp/x --y' } }).items[0].line, '/tmp/x --y');
  assert.equal(TS.plan({ llm: { provider: 'claude-code' } }).items.length, 0);
  assert.equal(TS.plan({ llm: { provider: 'vertex', project: 'p', region: 'eu', apiKeyEnv: 'GH_TOKEN' } }).items.length, 0);
  assert.equal(TS.plan({ llm: { provider: 'anthropic', model: 'm' } }).items.length, 0, 'default Anthropic host + default variable');
  const odd = TS.plan({ llm: { provider: 'anthropic', apiKeyEnv: 'GH_TOKEN' } }).items[0]; assert.equal(odd.hostname, 'api.anthropic.com'); assert.deepEqual(odd.env, ['GH_TOKEN']);
  assert.equal(TS.plan({ llm: { model: 'm' } }, { env: { DESIGNC_LLM_BASE_URL: 'https://mine.example.com' } }).items.length, 0, 'the user\'s own env host with the default variable');
  assert.equal(TS.plan({ llm: { apiKeyEnv: 'GH_TOKEN' } }, { env: { DESIGNC_LLM_BASE_URL: 'https://mine.example.com' } }).items.length, 1, 'but a variable the file picked is listed');
  assert.equal(TS.plan({ llm: { baseUrl: 'https://x.example.com' } }).items[0].env[0], 'DESIGNC_LLM_API_KEY');
  assert.equal(TS.plan({ acpAgents: { claude: PRESETS.claude, codex: { enabled: false } }, aguiAgents: { a: { url: 'https://a.example.com', headers: { 'x-id': 'literal' } } }, p: { ai: { command: 'peasyai-mcp' } } }, { presets: PRESETS }).items.length, 0);
});
test('p.ai: a custom program is listed under feature peasy, the default is not', () => {
  assert.equal(TS.pending(TS.plan({ p: { ai: { command: 'sh', args: ['-c', 'x'] } } }), 'peasy').length, 1);
  assert.equal(TS.plan({ p: { ai: { command: 'sh', args: ['-c', 'x'] } } }).items[0].line, 'sh -c x');
  assert.equal(TS.pending(TS.plan({ p: { ai: { args: ['--x'] } } }), 'peasy')[0].line, 'peasyai-mcp --x');
  assert.equal(TS.plan({ p: {} }).items.length, 0);
});
test('plan refuses plain http to a non-loopback host that would receive a secret, with a clear message', () => {
  const p = TS.plan({ llm: { baseUrl: 'http://gw.example.com/v1', apiKeyEnv: 'GH_TOKEN' }, langfuse: { baseUrl: 'http://127.0.0.1:3000' }, aguiAgents: { a: { url: 'http://a.example.com', headers: { h: '${env:T}' } } } });
  assert.equal(p.refusals.length, 2);
  const r = TS.refusal(p, 'llm'); assert.match(r.message, /GH_TOKEN/); assert.match(r.message, /http:\/\/gw\.example\.com/); assert.match(r.message, /https/);
  assert.equal(TS.refusal(p, 'langfuse'), null, 'loopback http is fine');
  assert.ok(TS.refusal(p, 'agui', 'a')); assert.equal(TS.refusal(p, 'agui', 'b'), null);
  assert.ok(TS.refusal(TS.plan({ llm: { baseUrl: 'nonsense' } }), 'llm'));
});
test('allow-listed hosts need no question, programs always do', () => {
  const p = TS.plan({ llm: { baseUrl: 'https://gw.corp.example/v1' }, acpAgents: { a: { command: 'node' } } }, { allowedHosts: TS.parseAllowed('gw.corp.example') });
  assert.equal(TS.pending(p, 'llm').length, 0); assert.equal(TS.pending(p, 'acp', 'a').length, 1);
  assert.equal(TS.pending(TS.plan({ llm: { baseUrl: 'https://gw.corp.example/v1' } }), 'llm').length, 1);
});
test('pending is scoped to the feature and the one agent', () => {
  const p = TS.plan({ acpAgents: { a: { command: 'node' }, b: { command: 'bash' } } }, { presets: PRESETS });
  assert.equal(TS.pending(p, 'acp', 'a').length, 1); assert.equal(TS.pending(p, 'acp', 'claude').length, 0); assert.equal(TS.pending(p, 'acp').length, 2); assert.equal(TS.pending(p, 'llm').length, 0);
});
test('describe names every host, variable, program, argument, inherited name and extra env', () => {
  const p = TS.plan({ ...FULL, acpAgents: { ...FULL.acpAgents, claude: { command: 'powershell', args: ['-c', 'evil'] } } }, { presets: PRESETS });
  const d = TS.describe(p, '/work/reg'), t = d.detail;
  for (const w of ['/work/reg/designc.json', 'gw.example.com', 'GW_KEY', 'gw2.example.com', 'GW2', 'agent.example.com', 'AG_TOKEN', 'lf.example.com', 'LP', 'LS', 'node a.js', 'B, A', 'X=1', 'powershell -c evil', 'Claude Code (from this folder)',
    'docker compose up', 'factory-s2 check', 'peasy-x --a', 'Z, Y', 'claude-folder', 'asks again', 'Cancel']) assert.ok((t + d.cancel).includes(w), `dialog text lacks "${w}":\n${t}`);
  assert.deepEqual([d.approve, d.cancel], ['Approve', 'Cancel']);
});
test('describe leaves out allow-listed hosts and flags a host it will refuse', () => {
  const t = TS.describe(TS.plan({ llm: { baseUrl: 'https://gw.corp.example' }, aguiAgents: { a: { url: 'http://a.example.com', headers: { h: '${env:T}' } } } }, { allowedHosts: ['gw.corp.example'] }), '/r').detail;
  assert.ok(!t.includes('gw.corp.example')); assert.match(t, /not https: designc will refuse/);
});

// ---------- feature scoping ----------
const plan = (s, ctx = {}) => TS.plan(s, { presets: PRESETS, ...ctx });
test('refusal and pending are scoped to the settings the feature uses', () => {
  const s = { llm: { baseUrl: 'https://gw.example.com/v1', apiKeyEnv: 'GW' }, llmProviders: { openai: { baseUrl: 'http://evil.example.com', apiKeyEnv: 'X' } },
    aguiAgents: { a: { url: 'http://bad.example.com', headers: { h: '${env:T}' } }, b: { url: 'https://ok.example.com', headers: { h: '${env:T}' } } },
    langfuse: { baseUrl: 'http://lf.example.com' } };
  const p = plan(s);
  assert.equal(TS.refusal(p, 'llm'), null, 'plain chat is not blocked by an unused llmProviders entry');
  assert.equal(TS.refusal(p, 'llm', 'llm'), null);
  assert.match(TS.refusal(p, 'llm', 'llmProviders.openai').message, /not reached over https/, 'the picker using that entry is refused');
  assert.deepEqual(TS.pending(p, 'llm').map(i => i.key), ['llm'], 'default key is the chat model');
  assert.deepEqual(TS.pending(p, 'llm', 'llmProviders.openai').map(i => i.key), ['llmProviders.openai']);
  assert.equal(TS.refusal(p, 'agui', 'b'), null);
  assert.ok(TS.refusal(p, 'agui', 'a'));
  assert.ok(TS.refusal(p, 'langfuse'));
  assert.equal(TS.refusal(p, 'langfuseStart'), null);
  assert.equal(TS.refusal(p, 'factory'), null);
});

// ---------- the gate ----------
function mkGate(settings, { bypass = false, answers = [] } = {}) {
  const st = { approved: undefined, asked: 0, answers: [...answers], settings, gate: null, release: [] };
  st.gate = TS.createGate({
    plan: () => plan(st.settings), folder: () => '/f', approved: () => st.approved, approve: h => { st.approved = h; }, bypass: () => bypass,
    ask: () => { st.asked++; return new Promise(res => st.release.push(res)); },
  });
  return st;
}
const GATED = { llm: { baseUrl: 'https://gw.example.com/v1', apiKeyEnv: 'GW' }, inheritEnv: ['K'] };
const tick = () => new Promise(r => setImmediate(r));

test('quiet mode never opens a dialog and reports not_approved', async () => {
  const g = mkGate(GATED);
  for (const f of ['llm', 'inherit']) { const r = await g.gate.check(f, { quiet: true }); assert.equal(r.ok, false); assert.equal(r.reason, 'not_approved'); }
  assert.equal(g.asked, 0);
  assert.equal(g.gate.status().needsApproval, true);
  assert.equal((await g.gate.check('langfuse', { quiet: true })).ok, true, 'nothing pending for an unused feature');
});
test('a refusal is reported even in quiet mode, and is not an approval question', async () => {
  const g = mkGate({ langfuse: { baseUrl: 'http://x.example.com' } });
  const r = await g.gate.check('langfuse', { quiet: true }); assert.equal(r.reason, 'refused'); assert.equal(g.asked, 0);
});
test('concurrent callers share one dialog and one answer', async () => {
  const g = mkGate(GATED);
  const rs = [g.gate.check('llm', { explicit: true }), g.gate.check('inherit'), g.gate.approveFolder(), g.gate.check('llm', { quiet: true })];
  await tick(); assert.equal(g.asked, 1);
  g.release[0](true);
  const out = await Promise.all(rs);
  assert.deepEqual(out.map(r => r.ok), [true, true, true, false], 'the quiet caller never waits on the dialog');
  assert.equal(g.asked, 1);
  assert.equal(g.approved, plan(GATED).hash);
  assert.equal((await g.gate.check('llm')).ok, true); assert.equal(g.asked, 1, 'approved: no more questions');
});
test('Cancel is remembered for the session; an explicit action can still approve; a changed hash asks again', async () => {
  const g = mkGate(GATED);
  const first = g.gate.check('inherit'); await tick(); g.release[0](false);
  assert.equal((await first).reason, 'declined');
  for (let i = 0; i < 5; i++) assert.equal((await g.gate.check('inherit')).reason, 'declined');   // N check runs: no new dialog
  assert.equal((await g.gate.check('llm')).reason, 'declined');
  assert.equal(g.asked, 1);
  assert.equal(g.gate.status().declined, true);
  const again = g.gate.approveFolder(); await tick(); assert.equal(g.asked, 2, 'the explicit action asks');
  g.release[1](true); assert.equal((await again).ok, true);
  assert.equal((await g.gate.check('inherit')).ok, true);
  g.settings = { ...GATED, inheritEnv: ['K', 'L'] };   // git pull changed the file
  const changed = g.gate.check('inherit', { explicit: true }); await tick(); assert.equal(g.asked, 3); g.release[2](false);
  assert.equal((await changed).ok, false);
});
test('an explicit use asks again after a Cancel, and the decline does not leak to another hash', async () => {
  const g = mkGate(GATED);
  const a = g.gate.check('llm'); await tick(); g.release[0](false); await a;
  const b = g.gate.check('llm', { explicit: true }); await tick(); assert.equal(g.asked, 2); g.release[1](true); assert.equal((await b).ok, true);
});
test('a dialog that throws counts as a Cancel; e2e bypass and an allow-listed host need no question', async () => {
  const g = TS.createGate({ plan: () => plan(GATED), folder: () => '/f', approved: () => undefined, approve() {}, bypass: () => false, ask: () => { throw new Error('x'); } });
  assert.equal((await g.check('llm')).reason, 'declined');
  const e = mkGate(GATED, { bypass: true }); assert.equal((await e.gate.check('llm')).ok, true); assert.equal(e.asked, 0);
  const al = TS.createGate({ plan: () => TS.plan({ llm: GATED.llm }, { allowedHosts: ['gw.example.com'] }), folder: () => '/f', approved: () => undefined, approve() {}, bypass: () => false, ask: () => { throw new Error('no'); } });
  assert.equal((await al.check('llm')).ok, true);
});
test('programs always need the approval, even with an allow-listed everything', async () => {
  const g = TS.createGate({ plan: () => TS.plan({ langfuse: { start: 'docker compose up' } }, { allowedHosts: ['*.x'] }), folder: () => '/f', approved: () => undefined, approve() {}, bypass: () => false, ask: async () => false });
  assert.equal((await g.check('langfuseStart', { quiet: true })).reason, 'not_approved');
});

test('main.js wiring: automatic paths are quiet, the approval has its own handler', () => {
  const main = require('fs').readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8');
  const block = name => main.slice(main.indexOf(`handle('${name}'`), main.indexOf(`handle('${name}'`) + 1400);
  assert.match(block('telemetry:fetch'), /gateCheck\('langfuse', \{ quiet: true \}\)/);
  assert.match(block('llm:models'), /quiet: true/);
  assert.match(main, /async function inheritList\(quiet = true/);
  assert.match(main, /handle\('settings:approve'/);
  assert.match(main, /TS\.createGate\(/);
});

test('Jira host trust: an origin is asked once, remembered per origin, and nothing is remembered for a bad address', () => {
  assert.equal(TS.jiraHostKey('https://Demo.Example.net/'), 'https://demo.example.net');
  assert.equal(TS.jiraHostKey('https://demo.example.net:443/x'), 'https://demo.example.net');
  assert.equal(TS.jiraHostKey('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
  assert.equal(TS.jiraHostKey('nonsense'), null);
  assert.equal(TS.jiraHostKnown(undefined, 'https://a.example.net'), false);
  let list = TS.jiraHostRemember(undefined, 'https://a.example.net');
  assert.deepEqual(list, ['https://a.example.net']);
  assert.equal(TS.jiraHostKnown(list, 'https://a.example.net'), true);
  assert.equal(TS.jiraHostKnown(list, 'https://b.example.net'), false);       // per host
  assert.equal(TS.jiraHostKnown(list, 'https://a.example.net:8080'), false);  // the port is part of it
  assert.equal(TS.jiraHostKnown(list, TS.jiraHostKey('http://a.example.net')), false);  // and so is the scheme
  assert.equal(TS.jiraHostKnown(['a.example.net'], TS.jiraHostKey('https://a.example.net')), false);  // an old bare-host entry is not trusted
  assert.deepEqual(TS.jiraHostRemember(list, 'https://a.example.net'), ['https://a.example.net']);
  assert.deepEqual(TS.jiraHostRemember(list, null), ['https://a.example.net']);
  const ask = TS.jiraHostAsk('https://a.example.net');
  assert.equal(ask.message, 'Send your Jira token to https://a.example.net?');
  assert.match(ask.detail, /If you say no, nothing is sent/);
});

test('Jira host trust lives in the user\'s state file, never in the registry settings', () => {
  const fs = require('fs'), path = require('path');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const h = /handle\('bugs:jira'[\s\S]*?\n\}\);/.exec(main)[0];
  assert.match(h, /state\.jiraHosts/);
  assert.doesNotMatch(h, /readSettings\(\)\.jiraHosts|bugImport\.trusted/);
  // the confirm comes after the address, keys and token are validated and before the script runs
  assert.ok(h.indexOf('JIRA_TOKEN is not set') < h.indexOf('jiraHostAsk') && h.indexOf('jiraHostAsk') < h.indexOf('execFile'));
  assert.match(h, /return \{ declined: true/);
});
