const { test } = require('node:test');
const assert = require('node:assert');
const R = require('../renderer/readiness.js');

const good = () => ({
  cfgExists: true, kind: 'design', modelExists: true, settingsPending: false,
  cfg: { model: 'model/workspace.dsl', codebase: '../app', llm: { provider: 'anthropic', model: 'm' }, dispatch: { command: 'factory-s2 run {handover}' } },
  env: { ANTHROPIC_API_KEY: true }, acp: [], specs: [{ path: 'ui/specs/home.json', ok: true }], missingScreens: [],
  cmd: { program: 'factory-s2', programFound: true }, repo: { exists: true, repo: true, base: true },
  deps: { deps: [], missing: [] }, parity: { playwright: true, chromium: true, install: '/x/cli.js' },
});
const row = (r, id) => r.rows.find(x => x.id === id);

test('all ok: nothing missing, nothing unknown', () => {
  const r = R.evaluate(good());
  assert.deepStrictEqual({ m: r.summary.missing, u: r.summary.unknown }, { m: 0, u: 0 });
  assert.ok(r.groups.map(g => g.feature).includes('Factory'));
});

test('missing designc.json is missing with a Set up fix', () => {
  const f = good(); f.cfgExists = false;
  const x = row(R.evaluate(f), 'config');
  assert.strictEqual(x.state, 'missing');
  assert.strictEqual(x.fix.action, 'setup');
});

test('an ACP agent alone makes the agent need ok', () => {
  const f = good(); f.cfg.llm = {}; f.cfg.acpAgents = { claude: { command: 'claude-acp' } }; f.acp = ['claude', 'codex', 'gemini', 'copilot'];
  assert.strictEqual(row(R.evaluate(f), 'agent').state, 'ok');
});

test('no model and no ACP agent is missing; a model with an unset key needs the terminal', () => {
  const f = good(); f.cfg.llm = {}; f.acp = [];
  assert.strictEqual(row(R.evaluate(f), 'agent').state, 'missing');
  const g = good(); g.env = { ANTHROPIC_API_KEY: false }; g.acp = [];
  const x = row(R.evaluate(g), 'agent');
  assert.strictEqual(x.state, 'missing');
  assert.strictEqual(x.fix.terminal, true);
});

test('the claude-code provider gives a sign-in button and stays unknown', () => {
  const f = good(); f.cfg.llm = { provider: 'claude-code' }; f.acp = [];
  const x = row(R.evaluate(f), 'agent');
  assert.strictEqual(x.state, 'unknown');
  assert.strictEqual(x.fix.action, 'claudelogin');
  assert.match(x.fix.label, /Sign in to Claude/);
});

test('absent facts are unknown, never missing', () => {
  const r = R.evaluate({ cfg: good().cfg, kind: 'design' });
  assert.strictEqual(r.summary.missing, 0);
  assert.ok(r.summary.unknown > 3);
  assert.strictEqual(row(r, 'config').state, 'unknown');
});

test('a kind with no model skips the model and factory needs', () => {
  const f = good(); f.kind = 'study'; f.modelExists = false;
  const r = R.evaluate(f);
  assert.strictEqual(row(r, 'model'), undefined);
  assert.strictEqual(row(r, 'dispatch'), undefined);
  assert.strictEqual(r.summary.missing, 0);
});

test('a factory program that is not on PATH is missing and names the program', () => {
  const f = good(); f.cmd = { program: 'factory-s2', programFound: false };
  const x = row(R.evaluate(f), 'program');
  assert.strictEqual(x.state, 'missing');
  assert.match(x.why, /factory-s2/);
  assert.strictEqual(x.fix.action, 'chooseprogram');
});

test('langfuse and scanners only count when configured; a bad spec names its file', () => {
  const f = good();
  assert.strictEqual(row(R.evaluate(f), 'langfuse'), undefined);
  f.cfg.langfuse = {}; f.env.LANGFUSE_PUBLIC_KEY = true; f.env.LANGFUSE_SECRET_KEY = false;
  assert.strictEqual(row(R.evaluate(f), 'langfuse').state, 'missing');
  f.specs = [{ path: 'ui/specs/cart.json', ok: false }];
  const s = row(R.evaluate(f), 'screens');
  assert.match(s.why, /cart/);
  assert.strictEqual(s.fix.action, 'file:ui/specs/cart.json');
});

test('screens the design names with no spec: names capped at 5, fix opens New screen or the file', () => {
  const f = good(); delete f.missingScreens;
  assert.strictEqual(row(R.evaluate(f), 'screens-named').state, 'unknown');
  f.missingScreens = [];
  assert.strictEqual(row(R.evaluate(f), 'screens-named').state, 'ok');
  f.missingScreens = [{ name: 'cart', file: 'work/W-1.yaml' }];
  let x = row(R.evaluate(f), 'screens-named');
  assert.strictEqual(x.state, 'missing');
  assert.match(x.why, /cart/);
  assert.strictEqual(x.fix.action, 'mockup:cart');
  f.missingScreens = [{ name: 'Cart Page', file: 'work/W-1.yaml' }];
  assert.strictEqual(row(R.evaluate(f), 'screens-named').fix.action, 'file:work/W-1.yaml');
  f.missingScreens = 'abcdefg'.split('').map(n => ({ name: n, file: null }));
  x = row(R.evaluate(f), 'screens-named');
  assert.match(x.why, /a, b, c, d, e and 2 more/);
});

test('missingScreens reuses the gate and feature results', () => {
  const gate = { clauses: [{ kind: 'ref', file: 'work/W-1.yaml', ref: { target: 'screen', kind: 'unresolved', value: 'cart' } }, { kind: 'ref', ref: { target: 'element', kind: 'unresolved', value: 'x' } }], warnings: [] };
  const featureProblems = [{ path: 'features/f.yaml', msg: 'f: screen "home" has no spec in ui/specs/. Name a screen that has one or mint the spec first.' }, { path: 'features/g.yaml', msg: 'other' }];
  assert.deepStrictEqual(R.missingScreens({ gate, featureProblems }), [{ name: 'cart', file: 'work/W-1.yaml' }, { name: 'home', file: 'features/f.yaml' }]);
  assert.deepStrictEqual(R.missingScreens({}), []);
});

test('fix ids per state: chromium, claude sign-in, program, scanners', () => {
  let f = good(); f.parity = { playwright: true, chromium: false, install: '/x/cli.js' };
  assert.strictEqual(row(R.evaluate(f), 'parity').fix.action, 'installchromium');
  f.parity = { playwright: false, chromium: false, install: null };
  assert.strictEqual(row(R.evaluate(f), 'parity').fix.action, null);
  f.parity = { playwright: true, chromium: false, install: null };
  assert.strictEqual(row(R.evaluate(f), 'parity').fix.terminal, true);
  f = good(); f.cfg.llm = { provider: 'claude-code' }; f.acp = [];
  const a = row(R.evaluate(f), 'agent');
  assert.deepStrictEqual([a.state, a.fix.action, a.fix.terminal], ['unknown', 'claudelogin', false]);
  f = good(); f.cmd = { program: 'factory-s2', programFound: false };
  assert.strictEqual(row(R.evaluate(f), 'program').fix.action, 'chooseprogram');
  f = good(); f.cfg.audit = {}; f.scanners = [{ tool: 'gitleaks', state: 'missing' }, { tool: 'semgrep', state: 'missing' }];
  assert.strictEqual(row(R.evaluate(f), 'scanners').fix.action, 'setup:scanners');
  f.scannerPlan = { gitleaks: null, osv: null, semgrep: 'pipx install semgrep' };
  assert.strictEqual(row(R.evaluate(f), 'scanners').fix.action, 'installscanner:semgrep');
});

test('secret key rows say which names to set and keep their terminal fix', () => {
  const g = good(); g.env = { ANTHROPIC_API_KEY: false }; g.acp = [];
  assert.match(row(R.evaluate(g), 'agent').why, /ANTHROPIC_API_KEY is not set\. Set this variable/);
  const f = good(); f.cfg.langfuse = {}; f.env.LANGFUSE_PUBLIC_KEY = false; f.env.LANGFUSE_SECRET_KEY = false;
  const x = row(R.evaluate(f), 'langfuse');
  assert.match(x.why, /LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY are not set/);
  assert.strictEqual(x.fix.terminal, true);
});

test('withProgram swaps the program in every dispatch command that starts with it', () => {
  const d = { command: 'factory-s2 run {handover}', check: 'factory-s2 check', resume: 'other x' };
  assert.deepStrictEqual(R.withProgram(d, 'factory-s2', '/opt/f/factory-s2'), { command: '/opt/f/factory-s2 run {handover}', check: '/opt/f/factory-s2 check', resume: 'other x' });
  assert.strictEqual(R.withProgram(d, 'factory-s2', '/opt/my f/x').command, '"/opt/my f/x" run {handover}');
  assert.deepStrictEqual(R.withProgram({ a: { command: 'factory-s2 run' } }, 'factory-s2', '/p'), { a: { command: '/p run' } });
  assert.strictEqual(R.withProgram(d, 'nope', '/p'), null);
  assert.strictEqual(R.withProgram(d, 'factory-s2', '/p"; rm'), null);
  assert.strictEqual(R.withProgram(undefined, 'factory-s2', '/p'), null);
});

test('the built-in ACP presets alone do not satisfy the agent need', () => {
  const f = good(); f.env = { ANTHROPIC_API_KEY: false }; f.acp = ['claude', 'codex', 'gemini', 'copilot'];
  assert.strictEqual(row(R.evaluate(f), 'agent').state, 'missing');
  f.cfg.acpAgents = { codex: { command: 'x', enabled: false } };
  assert.strictEqual(row(R.evaluate(f), 'agent').state, 'missing');
});

test('a dispatch command without run is still configured, and its first word is the program', () => {
  const f = good(); f.cfg.dispatch = { command: './build.sh {handover}' };
  const r = R.evaluate(f);
  assert.strictEqual(row(r, 'dispatch').state, 'ok');
  assert.match(row(r, 'program').why, /\.\/build\.sh/);
  assert.strictEqual(R.dispatchProgram({ a: { command: '"my x/f" go' } }), 'my x/f');
  assert.strictEqual(R.dispatchProgram({}), null);
});

test('withProgram double-quotes a path with an apostrophe', () => {
  assert.strictEqual(R.withProgram({ command: 'f run' }, 'f', "/o'k/f").command, '"/o\'k/f" run');
});

test('the repo row has words before settings load', () => {
  const f = good(); f.cfg = undefined; f.repo = undefined;
  assert.ok(!/undefined/.test(R.evaluate(f).rows.map(x => x.why || '').join('|')));
});
