const { test } = require('node:test');
const assert = require('node:assert');
const R = require('../renderer/readiness.js');

const good = () => ({
  cfgExists: true, kind: 'design', modelExists: true, settingsPending: false,
  cfg: { model: 'model/workspace.dsl', codebase: '../app', llm: { provider: 'anthropic', model: 'm' }, dispatch: { command: 'factory-s2 run {handover}' } },
  env: { ANTHROPIC_API_KEY: true }, acp: [], specs: [{ path: 'ui/specs/home.json', ok: true }],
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
  const f = good(); f.cfg.llm = {}; f.acp = ['claude'];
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

test('the claude-code provider gives a terminal fix', () => {
  const f = good(); f.cfg.llm = { provider: 'claude-code' }; f.acp = [];
  const x = row(R.evaluate(f), 'agent');
  assert.strictEqual(x.fix.terminal, true);
  assert.match(x.fix.label, /claude login/);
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
  assert.strictEqual(x.fix.action, 'setup:dispatch');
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
