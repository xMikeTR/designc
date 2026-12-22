// designc main process: calls to the anthropic and vertex providers. Node only, no Electron, like git.js.
// renderer/llm.js builds and translates the request; this file owns the network and returns the same result shapes
// as the OpenAI path in main.js ({message, usage, model} or {error, ...} or {cancelled}).
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Llm = require('./renderer/llm.js');

// Application Default Credentials through the gcloud the person runs: designc never stores or asks for a login.
// The token lives in memory for 50 minutes (they last an hour); a failure is never cached.
const GCLOUD_ARGS = ['auth', 'application-default', 'print-access-token'];
const runGcloud = () => new Promise((resolve, reject) => execFile('gcloud', GCLOUD_ARGS, { timeout: 20000, windowsHide: true, shell: process.platform === 'win32' },
  (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr })) : resolve({ stdout }))));
function adc({ run = runGcloud, now = Date.now } = {}) {
  let cached = null;
  return {
    async token() {
      if (cached && now() < cached.until) return { token: cached.token };
      try {
        const token = String((await run()).stdout || '').trim();
        if (!token) return { error: 'no_adc', hint: 'Run gcloud auth application-default login, then try again.' };
        cached = { token, until: now() + 50 * 60000 };
        return { token };
      } catch (e) {
        if (e.code === 'ENOENT') return { error: 'no_gcloud', hint: 'Install the Google Cloud CLI, then run gcloud auth application-default login.' };
        return { error: 'no_adc', hint: 'Run gcloud auth application-default login, then try again.' };
      }
    },
  };
}
const defaultAdc = adc();

async function readStream(res, onText) {
  const s = Llm.anthropicStream(), dec = new TextDecoder(), reader = res.body.getReader();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      let ev; try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
      const t = s.push(ev); if (t && onText) onText(t);
    }
  }
  if (s.error) return { error: 'http', status: 200, message: s.error };
  return s.result();
}

// The claude-code provider: the local `claude` CLI in print mode, signed in with your Claude subscription (`claude login`).
// API-key variables are dropped from its environment so a stray key cannot switch it to API billing. The CLI's own tools are off; designc's tools
// (read_model and the rest) are offered as text and the model asks for them with a JSON reply, so the panel's tool loop,
// permissions and the Grill-me role work unchanged.
// --strict-mcp-config and --safe-mode keep the person's own MCP servers, hooks and plugins out of this call (they would run with it).
// No free text goes on a command line: the system prompt travels in a private temp file (--system-prompt-file) and the transcript on stdin.
// A shell is used only for an npm `.cmd` shim on Windows (Node refuses to start one without), and then every argument is a fixed word.
const CLAUDE_FLAGS = ['--strict-mcp-config', '--safe-mode', '--system-prompt-file'];
const MODEL_OK = /^[A-Za-z0-9][A-Za-z0-9._:\/\[\]@-]{0,127}$/;   // ids, aliases, `opus[1m]`, `name@20250929`; nothing a shell or cmd.exe reads as syntax
const SHELL_WORD = /^[A-Za-z0-9_.:\/\\\[\]=@,-]+$/;
const SHELL_PATH = /^[^"%&|<>^!\r\n\0]+$/;

// The program to start. On Windows a bare `claude` is looked up on PATH like cmd.exe does (claude.exe first, then an npm claude.cmd shim);
// a path from the settings may carry spaces. Returns {file, shell} or {notFound}.
function resolveClaude(command, { platform, env, exists, cwd = process.cwd() }) {
  const cmd = String(command || 'claude');
  const hasDir = /[\\/]/.test(cmd) || /^[A-Za-z]:/.test(cmd);
  if (platform !== 'win32') return { file: hasDir ? path.resolve(cwd, cmd) : cmd, shell: false };
  const ext = path.win32.extname(cmd).toLowerCase();
  const exts = ['.exe', '.com', '.cmd', '.bat'].includes(ext) ? [''] : ['.exe', '.com', '.cmd', '.bat'];
  const pathVar = env[Object.keys(env).find(k => k.toLowerCase() === 'path')] || '';
  const dirs = hasDir ? [''] : pathVar.split(';').filter(Boolean);
  for (const d of dirs) for (const x of exts) {
    const f = hasDir ? path.win32.resolve(cwd, cmd + x) : path.win32.join(d, cmd + x);
    if (exists(f)) return { file: f, shell: /\.(cmd|bat)$/i.test(f) };
  }
  return { notFound: true };
}

function claudeCode(cfg, { model, messages, tools, signal, onText, env = process.env, spawnFn = spawn, platform = process.platform, tmpdir = os.tmpdir(), exists = fs.existsSync }) {
  const { system, prompt } = Llm.toPrompt(messages, tools);
  const m = model || cfg.model;
  if (m && !MODEL_OK.test(String(m))) return Promise.resolve({ error: 'invalid', message: `The model name "${String(m).slice(0, 60)}" has characters a model name does not use. Pick one from the model picker.`, model: m });
  const args = ['-p', '--output-format', 'json', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--safe-mode'];
  if (m) args.push('--model', String(m));
  const childEnv = { ...env }; delete childEnv.ANTHROPIC_API_KEY; delete childEnv.ANTHROPIC_AUTH_TOKEN;
  const prog = resolveClaude(cfg.command, { platform, env: childEnv, exists });
  if (prog.notFound) return Promise.resolve({ error: 'no_claude', hint: 'Install Claude Code, then run claude login.' });
  if (prog.shell && !SHELL_PATH.test(prog.file)) return Promise.resolve({ error: 'invalid', message: 'The claude command path has characters cmd.exe would read as syntax. Install claude.exe or move it to a plain path.' });
  if (signal && signal.aborted) return Promise.resolve({ cancelled: true });
  return new Promise(resolve => {
    let out = '', err = '', done = false, dir = null;
    const cleanup = () => { if (dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); dir = null; } catch { /* still open on Windows: retried on close */ } } };
    const finish = r => { if (!done) { done = true; cleanup(); resolve(r); } };
    let p;
    try {
      let cwd;
      if (system) {   // a private folder (0700) with the prompt file (0600); the file is named relative to it so no path with spaces is ever on the line
        dir = fs.mkdtempSync(path.join(tmpdir, 'designc-claude-'));
        fs.writeFileSync(path.join(dir, 'system.txt'), system, { mode: 0o600 });
        args.push('--system-prompt-file', 'system.txt'); cwd = dir;
      }
      const opts = { env: childEnv, cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true };
      if (prog.shell) {
        const bad = args.find(a => a !== '' && !SHELL_WORD.test(a));
        if (bad !== undefined) throw new Error('refused to put an unsafe argument on a shell command line');
        p = spawnFn(`"${prog.file}"`, args.map(a => (a === '' ? '""' : a)), { ...opts, shell: true });
      } else p = spawnFn(prog.file, args, { ...opts, shell: false });
    } catch (e) { return finish({ error: 'network', message: e.message }); }
    if (signal) signal.addEventListener('abort', () => { p.kill(); finish({ cancelled: true }); }, { once: true });
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    p.on('error', e => finish(e.code === 'ENOENT' ? { error: 'no_claude', hint: 'Install Claude Code, then run claude login.' } : { error: 'network', message: e.message }));
    p.on('close', code => {
      cleanup();
      let j; try { j = JSON.parse(out); } catch { /* not json */ }
      if (!j || j.is_error || code) {
        const text = (j && j.result) || err.trim();
        const flag = !j && /unknown option|unrecognized|unknown argument/i.test(text) ? CLAUDE_FLAGS.find(f => text.includes(f)) : null;
        if (flag) return finish({ error: 'claude_too_old', message: `This version of Claude Code does not know ${flag}, which designc needs to keep your own MCP servers, hooks and plugins out of its calls.`, hint: 'Update Claude Code (claude update), then try again.', model: m });
        return finish({ error: 'http', status: code || 0, message: text || 'claude exited with an error. Run claude login if you are signed out.', model: m });
      }
      const msg = Llm.fromReply(String(j.result || ''), tools, Date.now());
      if (onText && msg.content) onText(msg.content);
      const u = j.usage || {};
      finish({ message: msg, usage: { prompt_tokens: u.input_tokens || 0, completion_tokens: u.output_tokens || 0 }, model: m });
    });
    p.stdin.on('error', () => {}); p.stdin.end(prompt);
  });
}

// args: {model, messages, tools, stream, signal, onText, env, token}
async function call(cfg, args) {
  if (Llm.provider(cfg) === 'claude-code') return claudeCode(cfg, args);
  const vertex = Llm.provider(cfg) === 'vertex';
  const check = Llm.request(cfg, { ...args, token: args.token || 'x' });
  if (check.error) return check;
  let token = args.token;
  if (vertex && !token) {
    const t = await (args.adc || defaultAdc).token();
    if (t.error) return t;
    token = t.token;
  }
  const r = vertex ? Llm.request(cfg, { ...args, token }) : check;
  try {
    const res = await (args.fetch || fetch)(r.url, { method: 'POST', headers: { ...r.headers, accept: args.stream ? 'text/event-stream' : 'application/json' }, body: JSON.stringify(r.body), signal: args.signal });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      return { error: 'http', status: res.status, message: (b.error && b.error.message) || res.statusText, model: args.model };
    }
    if (args.stream && (res.headers.get('content-type') || '').includes('event-stream')) return await readStream(res, args.onText);
    const out = Llm.fromAnthropic(await res.json());
    if (args.stream && args.onText && out.message.content) args.onText(out.message.content);
    return out;
  } catch (e) {
    if (e.name === 'AbortError') return { cancelled: true };
    return { error: 'network', message: e.message };
  }
}

// The model ids an OpenAI-compatible gateway offers: GET {baseUrl}/models. The key is read here from the variable `cfg.apiKeyEnv` names
// and goes only to the gateway the settings name. {models: [id]} or {error}; the picker then shows the current model and Other.
async function gatewayModels(cfg, { env = process.env, signal = AbortSignal.timeout(10000), fetchFn = fetch } = {}) {
  const baseUrl = cfg && (cfg.baseUrl || env.DESIGNC_LLM_BASE_URL);
  if (!baseUrl) return { error: 'not_configured' };
  const key = env[(cfg && cfg.apiKeyEnv) || 'DESIGNC_LLM_API_KEY'];
  try {
    const res = await fetchFn(String(baseUrl).replace(/\/$/, '') + '/models', { signal, headers: key ? { authorization: `Bearer ${key}` } : {} });
    if (!res.ok) return { error: 'http', status: res.status };
    const body = await res.json().catch(() => ({}));
    const ids = (Array.isArray(body.data) ? body.data : []).map(m => m && m.id).filter(id => typeof id === 'string' && id && !/\s/.test(id));
    return { models: [...new Set(ids)].slice(0, 200) };
  } catch (e) { return { error: 'network', message: e.message }; }
}

module.exports = { gatewayModels, call, claudeCode, resolveClaude, adc, token: () => defaultAdc.token() };
