// Agent Client Protocol (ACP) client: designc is the Client, any ACP agent (Claude Code, Codex,
// Gemini CLI, Copilot, a MAF host with an ACP adapter…) is the Agent. Speaks protocol v1:
// newline-delimited JSON-RPC 2.0 over the agent's stdio.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { confine, childEnv, writeAtomic } = require('./paths');
const Guard = require('./read-guard');
const Policy = require('./renderer/policy.js');
const fsp = fs.promises;

const PROTOCOL_VERSION = 1;

class AcpConnection {
  constructor({ key, command, args = [], env = {}, inherit = [], baseEnv = process.env, cwd, onUpdate, onRequest, onExit, onLog }) {
    Object.assign(this, { key, onUpdate, onRequest, onExit, onLog });
    this.nextId = 1; this.pending = new Map(); this.buf = '';
    this.proc = spawn(command, args, { cwd, env: { ...childEnv(baseEnv, inherit), ...env }, shell: process.platform === 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', d => this.onData(d));
    this.proc.stderr.on('data', d => onLog && onLog(String(d)));
    this.proc.on('error', e => this.fail(e));
    this.proc.on('exit', code => this.fail(new Error(`agent exited (${code})`)));
  }
  fail(err) {
    for (const [, p] of this.pending) p.reject(err);
    this.pending.clear();
    if (!this.dead) { this.dead = true; this.onExit && this.onExit(err); }
  }
  send(msg) { if (!this.dead) this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n'); }
  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.send({ id, method, params }); });
  }
  notify(method, params) { this.send({ method, params }); }
  onData(chunk) {
    this.buf += chunk; let nl;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim(); this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { this.onLog && this.onLog(`[non-JSON] ${line}\n`); continue; }
      if (msg.id != null && (msg.result !== undefined || msg.error) && !msg.method) {
        const p = this.pending.get(msg.id); if (!p) continue; this.pending.delete(msg.id);
        msg.error ? p.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code, data: msg.error.data })) : p.resolve(msg.result);
      } else if (msg.method === 'session/update') this.onUpdate && this.onUpdate(msg.params);
      else if (msg.method && msg.id != null) {
        Promise.resolve(this.onRequest(msg.method, msg.params || {}))
          .then(result => this.send({ id: msg.id, result: result === undefined ? null : result }))
          .catch(e => this.send({ id: msg.id, error: { code: e.code || -32000, message: e.message } }));
      } // other notifications are ignored
    }
  }
  kill() { try { this.proc.kill(); } catch { /* already gone */ } }
}

// Manages one connection per configured agent and routes agent→client requests.
class AcpHub {
  constructor({ getRoot, getCodeBases, codebaseProblem, mcpServer, ui, baseEnv }) {
    Object.assign(this, { getRoot, getCodeBases, codebaseProblem, mcpServer, ui, baseEnv });   // baseEnv(inherit) -> the environment the child starts from (default process.env)
    this.conns = new Map();
  }
  // The real path an agent may read (the registry and the checked code folders; symlinks followed, secret files refused), or a throw.
  readable(abs) {
    const bases = [this.getRoot(), ...(this.getCodeBases ? this.getCodeBases() : [])].filter(Boolean);
    try { return Guard.readable(bases, abs); } catch (e) {
      const why = this.codebaseProblem && this.codebaseProblem();
      throw Object.assign(new Error(/outside/.test(e.message) && why ? `${e.message}. ${why}` : e.message), { code: -32001 });
    }
  }
  // The path of a write relative to the registry, with forward slashes, or null when it is not a
  // file inside the registry. Resolved here so no later check sees `..` segments.
  registryRel(abs) {
    const root = this.getRoot();
    if (!root || typeof abs !== 'string' || !path.isAbsolute(abs)) return null;
    let real; try { real = confine(root, path.relative(path.resolve(root), path.resolve(abs))); } catch { return null; }
    const rel = path.relative(path.resolve(root), real);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).join('/');
  }
  async connect(key, spec, sessionMeta) {
    const existing = this.conns.get(key);
    if (existing && !existing.conn.dead) return existing.info;
    const root = this.getRoot();
    const conn = new AcpConnection({
      key, command: spec.command, args: spec.args || [], env: spec.env || {}, inherit: spec.inherit || [], baseEnv: this.baseEnv ? this.baseEnv(spec.inherit || []) : process.env, cwd: root,
      onUpdate: p => this.ui('acp:update', key, p),
      onLog: t => this.ui('acp:log', key, t),
      onExit: e => { this.conns.delete(key); this.ui('acp:exit', key, e.message); },
      onRequest: (m, p) => this.handle(key, m, p),
    });
    const init = await withTimeout(conn.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
      clientInfo: { name: 'designc', title: 'designc', version: '0.1.0' },
    }), 60000, 'initialize');
    if (init.authMethods && init.authMethods.length && spec.authMethod) await conn.request('authenticate', { methodId: spec.authMethod });
    const session = await withTimeout(conn.request('session/new', { cwd: root, mcpServers: [this.mcpServer(sessionMeta)] }), 60000, 'session/new');
    const info = { key, sessionId: session.sessionId, agent: init.agentInfo || null, protocolVersion: init.protocolVersion,
      modes: session.modes || null, authMethods: (init.authMethods || []).map(a => a.name || a.id) };
    this.conns.set(key, { conn, info });
    return info;
  }
  async prompt(key, text) {
    const c = this.conns.get(key); if (!c) throw new Error('Agent is not connected');
    return c.conn.request('session/prompt', { sessionId: c.info.sessionId, prompt: [{ type: 'text', text }] });
  }
  cancel(key) { const c = this.conns.get(key); if (c) c.conn.notify('session/cancel', { sessionId: c.info.sessionId }); }
  disconnect(key) { const c = this.conns.get(key); if (c) { c.conn.kill(); this.conns.delete(key); } }
  disconnectAll() { for (const k of [...this.conns.keys()]) this.disconnect(k); }

  async handle(key, method, p) {
    if (method === 'fs/read_text_file') {
      const real = this.readable(p.path);
      const rel = this.registryRel(p.path), denied = Policy.readVerdict(null, rel || p.path);
      if (!denied.ok) throw Object.assign(new Error(denied.error), { code: -32001 });
      let text = Guard.redact(await fsp.readFile(real, 'utf8'));
      if (p.line || p.limit) { const lines = text.split('\n'); const s = Math.max(0, (p.line || 1) - 1); text = lines.slice(s, p.limit ? s + p.limit : undefined).join('\n'); }
      return { content: text };
    }
    if (method === 'fs/write_text_file') {
      // Role policy and the diff approval live in the UI; it answers {ok} or {error}. Staying inside
      // the registry is decided here, whatever the UI answers.
      const rel = this.registryRel(p.path), file = rel ? path.join(path.resolve(this.getRoot()), rel) : null;
      let old = null; if (file) try { old = await fsp.readFile(file, 'utf8'); } catch { /* new file */ }
      const r = await this.ui('acp:write', key, { path: p.path, rel, content: p.content, old });
      if (!file) throw Object.assign(new Error(`designc only lets agents write inside the registry, not ${p.path}`), { code: -32001 });
      if (!r || !r.ok) throw Object.assign(new Error(r && r.error ? r.error : 'The user declined this write.'), { code: -32002 });
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await writeAtomic(file, p.content);
      return null;
    }
    if (method === 'session/request_permission') {
      const r = await this.ui('acp:permission', key, p);
      return { outcome: r && r.optionId ? { outcome: 'selected', optionId: r.optionId } : { outcome: 'cancelled' } };
    }
    throw Object.assign(new Error(`designc does not support ${method}`), { code: -32601 });
  }
}

function withTimeout(promise, ms, what) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000}s`)), ms))]);
}

module.exports = { AcpHub, PROTOCOL_VERSION };
