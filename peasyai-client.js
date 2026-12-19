// designc: a minimal MCP client over stdio, for PeasyAI (the MCP server that ships with P, p-org/P Src/PeasyAI).
// Main process only, Node only, no dependencies. Newline-delimited JSON-RPC 2.0, the framing designc-mcp.js speaks:
// initialize, notifications/initialized, tools/list, tools/call. Nothing here touches the registry or the renderer.
//
// A server that is missing, will not start, exits, or does not answer in time never throws out of this module:
// connect() answers {unavailable: reason}, call() answers {ok: false, error}. One client is one child process.
const { spawn } = require('child_process');

const PROTOCOL = '2025-06-18';
const HANDSHAKE_MS = 30000;      // initialize and tools/list
const CALL_MS = 10 * 60000;      // one tool call (a generation or a verification workflow can take minutes)
const TAIL = 2000;               // how much of the server's stderr is kept for error messages

class McpError extends Error { constructor(message, code) { super(message); this.name = 'McpError'; this.code = code; } }

class McpStdioClient {
  // spec: {command, args, cwd, env}. The command is run without a shell.
  constructor(spec, { handshakeMs = HANDSHAKE_MS, callMs = CALL_MS } = {}) {
    this.spec = spec; this.handshakeMs = handshakeMs; this.callMs = callMs;
    this.child = null; this.nextId = 1; this.pending = new Map(); this.buf = ''; this.stderr = ''; this.exited = null;
    this.tools = []; this.serverInfo = null; this.ready = false;
  }

  // Starts the process and does the handshake. Resolves {ok: true, tools} or {unavailable: reason}.
  async start() {
    try { this._spawn(); } catch (e) { return { unavailable: this._why(e) }; }
    try {
      const init = await this.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'designc', version: '1' } }, this.handshakeMs);
      this.serverInfo = init && init.serverInfo || null;
      this.notify('notifications/initialized');
      const list = await this.request('tools/list', {}, this.handshakeMs);
      this.tools = Array.isArray(list && list.tools) ? list.tools : [];
      this.ready = true;
      return { ok: true, tools: this.tools };
    } catch (e) { const why = this._why(e); this.close(); return { unavailable: why }; }
  }

  _spawn() {
    const { command, args = [], cwd, env } = this.spec;
    if (!command || typeof command !== 'string') throw new McpError('no command is set', 'ENOCOMMAND');
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
    this.child = child;
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => this._onData(d));
    child.stderr.on('data', d => { this.stderr = (this.stderr + d).slice(-TAIL); });
    // A missing program arrives here (ENOENT), after spawn returned; every waiting request fails with it.
    child.on('error', e => this._end(e));
    child.on('close', (code, sig) => this._end(new McpError(`the server exited${code != null ? ` with code ${code}` : sig ? ` (${sig})` : ''}${this.stderr.trim() ? `: ${this.stderr.trim().split('\n').slice(-3).join(' | ')}` : ''}`, 'EEXIT')));
    child.stdin.on('error', () => { /* the close handler reports it */ });
  }

  _end(err) {
    if (this.exited) return;
    this.exited = err; this.ready = false;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
  }

  _onData(d) {
    this.buf += d; let nl;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim(); this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }   // a banner or log line on stdout is not a message
      if (!msg || typeof msg !== 'object') continue;
      if (msg.id != null && (Object.prototype.hasOwnProperty.call(msg, 'result') || msg.error) && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id); this.pending.delete(msg.id); clearTimeout(p.timer);
        if (msg.error) p.reject(new McpError(String(msg.error.message || 'the server answered with an error'), 'ERPC')); else p.resolve(msg.result);
      } else if (msg.id != null && msg.method) {
        // A request from the server: answer ping, refuse everything else (designc offers no client capabilities).
        this._send(msg.method === 'ping' ? { id: msg.id, result: {} } : { id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
      }
    }
  }

  _send(msg) {
    if (!this.child || this.exited || !this.child.stdin.writable) return false;
    try { this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n'); return true; } catch { return false; }
  }
  notify(method, params) { this._send(params === undefined ? { method } : { method, params }); }

  request(method, params, timeoutMs) {
    if (this.exited) return Promise.reject(this.exited);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.notify('notifications/cancelled', { requestId: id, reason: 'designc timed out' });
        reject(new McpError(`${method} did not answer in ${Math.round(timeoutMs / 1000)} s`, 'ETIMEDOUT'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      if (!this._send({ id, method, params })) { clearTimeout(timer); this.pending.delete(id); reject(this.exited || new McpError('the server is not running', 'EEXIT')); }
    });
  }

  _why(e) {
    if (e && e.code === 'ENOENT') return `${this.spec.command} was not found on PATH. Install PeasyAI (pip install the peasyai_mcp wheel, then run peasyai-mcp init) or set p.ai.command in designc.json`;
    if (e && e.code === 'EACCES') return `${this.spec.command} is not executable`;
    if (e && e.code === 'ETIMEDOUT') return `${this.spec.command} started but did not finish the MCP handshake (${e.message})`;
    return String(e && e.message || e);
  }

  // FastMCP wraps a single pydantic argument: PeasyAI's tools take {params: {...}}. When the tool's schema is exactly that,
  // wrap; a caller that already wrapped is left alone.
  wrapArgs(name, args) {
    const a = args && typeof args === 'object' ? args : {};
    const t = this.tools.find(x => x.name === name);
    const props = t && t.inputSchema && t.inputSchema.properties;
    if (props && Object.keys(props).length === 1 && props.params && !(Object.keys(a).length === 1 && a.params && typeof a.params === 'object')) return { params: a };
    return a;
  }

  // A tool call. Never throws: {ok, isError, text, data, error}. data is the tool's JSON payload when its text is JSON.
  async call(name, args, { timeoutMs } = {}) {
    try {
      const r = await this.request('tools/call', { name, arguments: this.wrapArgs(name, args) }, timeoutMs || this.callMs);
      return PeasyAI.result(r);
    } catch (e) { return { ok: false, isError: true, text: '', data: null, error: this._why(e), code: e && e.code || null }; }
  }

  close() {
    const c = this.child; this.child = null;
    this._end(new McpError('the client was closed', 'ECLOSED'));
    if (c) { try { c.stdin.end(); } catch { /* gone */ } setTimeout(() => { try { c.kill(); } catch { /* gone */ } }, 500).unref(); }
  }
}

const PeasyAI = {
  PROTOCOL, McpStdioClient, McpError,
  // The MCP result of a tool call as {ok, isError, text, data, error}. ok is the tool's own success flag when it has one.
  result(r) {
    const content = r && Array.isArray(r.content) ? r.content : [];
    const text = content.filter(c => c && c.type === 'text').map(c => String(c.text)).join('\n');
    let data = r && r.structuredContent && typeof r.structuredContent === 'object' ? r.structuredContent : null;
    if (!data) { try { const j = JSON.parse(text); if (j && typeof j === 'object') data = j; } catch { /* plain text */ } }
    // FastMCP puts a returned dict under `result` in structuredContent for some versions.
    if (data && Object.keys(data).length === 1 && data.result && typeof data.result === 'object') data = data.result;
    const isError = !!(r && r.isError);
    const ok = !isError && !(data && data.success === false);
    return { ok, isError, text, data, error: ok ? null : String((data && (data.error || data.message)) || text || 'the tool failed') };
  },
  // Connect, then check the environment the way PeasyAI itself does. {ok, client, tools, env} or {unavailable: reason}.
  async connect(spec, opts = {}) {
    const client = new McpStdioClient(spec, opts);
    const s = await client.start();
    if (s.unavailable) return { unavailable: s.unavailable };
    if (!client.tools.some(t => t.name === 'peasy-ai-run-workflow')) { client.close(); return { unavailable: `${spec.command} is an MCP server, but not PeasyAI (it has no peasy-ai-run-workflow tool)` }; }
    let env = null;
    if (client.tools.some(t => t.name === 'peasy-ai-validate-env')) {
      env = await client.call('peasy-ai-validate-env', {}, { timeoutMs: opts.handshakeMs || HANDSHAKE_MS });
      if (env.code === 'EEXIT' || env.code === 'ETIMEDOUT') { client.close(); return { unavailable: `peasy-ai-validate-env: ${env.error}` }; }
      const d = env.data;
      if (d && d.success === false) {
        const issues = Array.isArray(d.issues) && d.issues.length ? d.issues.join('; ') : d.message || 'the environment is not valid';
        client.close(); return { unavailable: `PeasyAI is installed but its environment is not ready: ${issues}` };
      }
    }
    return { ok: true, client, tools: client.tools, env: env && env.data || null };
  },
};

if (typeof module === 'object' && module.exports) module.exports = PeasyAI;
