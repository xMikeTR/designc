// The claude-code provider never puts free text on a command line, and keeps the person's own MCP servers, hooks and plugins out.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events'); const { PassThrough } = require('stream');
const LlmNet = require('../llm-net.js');

const NASTY = 'Be terse. & calc | whoami > x "quoted" %PATH% ^ !x!\r\nnet user';
const MSGS = [{ role: 'system', content: NASTY }, { role: 'user', content: 'hi & dir' }];
const TOOLS = [{ type: 'function', function: { name: 'read_model', description: 'Read "the" model', parameters: { type: 'object' } } }];
const METAS = /["%&|<>^!\r\n]|\s/;

function harness(mode = 'ok') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-test-'));
  const h = { tmp, seen: null, stdin: '', fileText: null, fileMode: null, kill: 0 };
  h.spawnFn = (cmd, args, opts) => {
    h.seen = { cmd, args, opts };
    const f = args.includes('--system-prompt-file') && path.join(opts.cwd, args[args.indexOf('--system-prompt-file') + 1]);
    if (f) { h.fileText = fs.readFileSync(f, 'utf8'); h.fileMode = fs.statSync(f).mode & 0o777; }
    const p = new EventEmitter(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.stdin = new PassThrough();
    p.stdin.on('data', d => { h.stdin += d; }); p.kill = () => { h.kill++; };
    if (mode === 'ok') setImmediate(() => { p.stdout.end(JSON.stringify({ result: 'pong' })); p.emit('close', 0); });
    if (mode === 'fail') setImmediate(() => { p.stdout.end(''); p.emit('close', 1); });
    if (mode === 'old') setImmediate(() => { p.stderr.write("error: unknown option '--safe-mode'"); p.stdout.end(''); p.emit('close', 1); });
    if (mode === 'enoent') setImmediate(() => p.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' })));
    return p;
  };
  h.left = () => fs.readdirSync(tmp);
  return h;
}
const run = (h, cfg, extra = {}) => LlmNet.claudeCode(cfg, { messages: MSGS, tools: TOOLS, spawnFn: h.spawnFn, tmpdir: h.tmp, env: { PATH: '/x' }, ...extra });
const WIN = { platform: 'win32', env: { Path: 'C:\\npm;C:\\bin' } };
const only = (...ok) => f => ok.includes(f);

test('Windows with claude.exe: no shell, and no argument holds the system prompt or shell syntax', async () => {
  const h = harness();
  const r = await run(h, {}, { ...WIN, model: 'opus[1m]', exists: only('C:\\npm\\claude.exe') });
  assert.equal(r.message.content, 'pong');
  assert.equal(h.seen.opts.shell, false);
  assert.equal(h.seen.cmd, 'C:\\npm\\claude.exe');
  for (const a of h.seen.args) { assert.ok(!a.includes('calc') && !a.includes('quoted') && !a.includes('read_model'), a); if (a) assert.ok(!METAS.test(a), a); }
  assert.equal(h.fileText, require('../renderer/llm.js').toPrompt(MSGS, TOOLS).system, 'the prompt travels in the file');
  assert.equal(h.stdin, 'hi & dir', 'and the transcript on stdin');
  assert.deepEqual(h.left(), [], 'temp folder removed');
});

test('Windows with an npm claude.cmd shim: a shell, but only fixed words and a quoted path on the line', async () => {
  const h = harness();
  await run(h, { command: 'C:\\Program Files\\nodejs\\claude.cmd' }, { ...WIN, model: 'sonnet', exists: () => true });
  assert.equal(h.seen.opts.shell, true);
  assert.equal(h.seen.cmd, '"C:\\Program Files\\nodejs\\claude.cmd"');
  for (const a of h.seen.args) assert.ok(a === '""' || /^[A-Za-z0-9_.:\/\\\[\]=@,-]+$/.test(a), a);
  assert.ok(h.seen.args.includes('""'), 'the empty --tools value is quoted so cmd.exe keeps it');
  assert.deepEqual(h.left(), []);
});

test('Windows: bare claude is found on PATH (.cmd after .exe), a missing one is no_claude, a hostile command path is refused', async () => {
  const h = harness();
  await run(h, {}, { ...WIN, exists: only('C:\\bin\\claude.cmd') });
  assert.equal(h.seen.cmd, '"C:\\bin\\claude.cmd"');
  const h2 = harness();
  assert.equal((await run(h2, {}, { ...WIN, exists: () => false })).error, 'no_claude');
  assert.equal(h2.seen, null);
  const h3 = harness();
  const r = await run(h3, { command: 'C:\\x & calc\\claude.cmd' }, { ...WIN, exists: () => true });
  assert.equal(r.error, 'invalid'); assert.equal(h3.seen, null);
});

test('a model name with shell syntax is refused on every platform before anything starts', async () => {
  for (const platform of ['win32', 'linux']) for (const model of ['x & calc', 'x"y', 'a b', '%PATH%', 'x\nnet user', '-p', 'x|y']) {
    const h = harness();
    const r = await run(h, {}, { platform, model, exists: () => true });
    assert.equal(r.error, 'invalid', model); assert.equal(h.seen, null); assert.deepEqual(h.left(), []);
  }
  for (const model of ['sonnet', 'opus[1m]', 'claude-opus-4-1', 'claude-sonnet-4-5@20250929']) {
    const h = harness(); assert.equal((await run(h, {}, { platform: 'linux', model })).message.content, 'pong');
  }
});

test('the prompt file is private and is removed on success, on error, on a CLI failure and on abort', async () => {
  const h = harness(); await run(h, {}, { platform: 'linux' });
  assert.equal(h.fileMode, 0o600); assert.equal(fs.existsSync(h.seen.opts.cwd), false, 'removed'); assert.deepEqual(h.left(), []);
  for (const mode of ['fail', 'enoent']) { const g = harness(mode); await run(g, {}, { platform: 'linux' }); assert.deepEqual(g.left(), [], mode); }
  const a = harness('hang'), ac = new AbortController();
  const pr = run(a, {}, { platform: 'linux', signal: ac.signal });
  await new Promise(r => setImmediate(r)); assert.equal(a.left().length, 1, 'file exists while running');
  ac.abort(); assert.deepEqual(await pr, { cancelled: true }); assert.equal(a.kill, 1); assert.deepEqual(a.left(), []);
  const pre = harness(), ac2 = new AbortController(); ac2.abort();
  assert.deepEqual(await run(pre, {}, { platform: 'linux', signal: ac2.signal }), { cancelled: true }); assert.equal(pre.seen, null); assert.deepEqual(pre.left(), []);
  const boom = harness(); await run(boom, {}, { platform: 'linux', spawnFn: () => { throw new Error('spawn failed'); }, tmpdir: boom.tmp });
  assert.deepEqual(boom.left(), [], 'also when spawn throws');
});

test('the safety flags are present, and a claude that does not know them gets a clear error', async () => {
  const h = harness(); await run(h, {}, { platform: 'linux' });
  for (const f of ['--strict-mcp-config', '--safe-mode', '--no-session-persistence']) assert.ok(h.seen.args.includes(f), f);
  assert.equal(h.seen.args[h.seen.args.indexOf('--tools') + 1], '');
  const o = harness('old'); const r = await run(o, {}, { platform: 'linux' });
  assert.equal(r.error, 'claude_too_old'); assert.match(r.message, /--safe-mode/); assert.match(r.hint, /claude update/);
  assert.deepEqual(o.left(), []);
});
