/* designc desktop: model providers. Pure, no I/O, no dependencies.
   Dual-load like renderer/policy.js: <script src="llm.js"> in the renderer, require('./renderer/llm.js') from main.js
   and tests. The renderer speaks OpenAI-shaped messages and tools. For the `anthropic` and `vertex` providers this
   module translates them to the Anthropic Messages API and back, and builds the request from designc.json `llm`.
   main.js owns the network, the key and the ADC token; nothing here reads the environment except what it is handed. */
const Llm = (() => {
  const PROVIDERS = ['openai', 'anthropic', 'vertex', 'claude-code'];
  const ANTHROPIC_HOST = 'https://api.anthropic.com';
  const SAFE = { project: /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/, region: /^[a-z0-9-]{1,40}$/, model: /^[A-Za-z0-9][A-Za-z0-9._@-]{0,100}$/ };

  // 'openai' (the OpenAI-compatible gateway, the default), 'anthropic', 'vertex', 'claude-code' (the local claude CLI, on your Claude subscription), or null for a name designc does not know.
  function provider(cfg) {
    const p = String((cfg && cfg.provider) || 'openai').trim().toLowerCase().replace(/^openai-compatible$/, 'openai');
    return PROVIDERS.includes(p) ? p : null;
  }

  const parseArgs = s => { try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } };

  function partToAnthropic(p) {
    if (!p || typeof p !== 'object') return null;
    if (p.type === 'text') return { type: 'text', text: String(p.text == null ? '' : p.text) };
    const url = p.type === 'image_url' && p.image_url ? String(p.image_url.url || '') : '';
    const d = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url);
    return d ? { type: 'image', source: { type: 'base64', media_type: d[1], data: d[2] } } : null;
  }
  function toAnthropic(messages, tools) {
    const system = [], out = [];
    for (const m of messages || []) {
      if (m.role === 'system') { if (m.content) system.push(String(m.content)); continue; }
      if (m.role === 'tool') {
        const block = { type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content == null ? '' : m.content) };
        const last = out[out.length - 1];
        if (last && last.role === 'user' && Array.isArray(last.content) && last.content.every(b => b.type === 'tool_result')) last.content.push(block);
        else out.push({ role: 'user', content: [block] });
        continue;
      }
      if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) {
        const content = [];
        if (m.content) content.push({ type: 'text', text: String(m.content) });
        for (const c of m.tool_calls) content.push({ type: 'tool_use', id: c.id, name: c.function.name, input: parseArgs(c.function.arguments) });
        out.push({ role: 'assistant', content });
        continue;
      }
      // A user message with parts (text and image_url data URLs, as toolImages writes it) becomes Anthropic text and image blocks.
      // After tool results it joins that user turn (tool_result blocks first, then the rest), so roles still alternate.
      if (m.role !== 'assistant' && Array.isArray(m.content)) {
        const blocks = m.content.map(partToAnthropic).filter(Boolean);
        const last = out[out.length - 1];
        if (last && last.role === 'user' && Array.isArray(last.content)) last.content.push(...blocks);
        else out.push({ role: 'user', content: blocks });
        continue;
      }
      out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content == null ? '' : m.content) });
    }
    const body = { messages: out };
    if (system.length) body.system = system.join('\n\n');
    if (tools && tools.length) body.tools = tools.map(t => ({ name: t.function.name, description: t.function.description || '', input_schema: t.function.parameters || { type: 'object', properties: {} } }));
    return body;
  }

  const usageOf = (i, o) => (i == null && o == null) ? null : { prompt_tokens: i || 0, completion_tokens: o || 0, total_tokens: (i || 0) + (o || 0) };
  const callOf = (id, name, args) => ({ id, type: 'function', function: { name, arguments: args } });

  function fromAnthropic(res) {
    const blocks = (res && res.content) || [];
    const text = blocks.filter(b => b.type === 'text').map(b => b.text).join('');
    const calls = blocks.filter(b => b.type === 'tool_use').map(b => callOf(b.id, b.name, JSON.stringify(b.input || {})));
    const u = res && res.usage;
    return { message: { role: 'assistant', content: text || null, tool_calls: calls.length ? calls : undefined }, usage: u ? usageOf(u.input_tokens, u.output_tokens) : null, model: res && res.model };
  }

  // Reduces Anthropic SSE events one at a time. push(event) returns the text delta to show, '' for anything else.
  function anthropicStream() {
    const calls = new Map();
    let text = '', model, inTok, outTok;
    const s = {
      error: null,
      push(ev) {
        if (!ev) return '';
        if (ev.type === 'message_start' && ev.message) { model = ev.message.model; if (ev.message.usage) inTok = ev.message.usage.input_tokens; }
        else if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'tool_use') calls.set(ev.index, { id: ev.content_block.id, name: ev.content_block.name, input: ev.content_block.input, json: '' });
        else if (ev.type === 'content_block_delta' && ev.delta) {
          if (ev.delta.type === 'text_delta') { text += ev.delta.text; return ev.delta.text; }
          if (ev.delta.type === 'input_json_delta' && calls.has(ev.index)) calls.get(ev.index).json += ev.delta.partial_json || '';
        } else if (ev.type === 'message_delta' && ev.usage) outTok = ev.usage.output_tokens;
        else if (ev.type === 'error') s.error = (ev.error && ev.error.message) || 'The model returned an error.';
        return '';
      },
      result() {
        const tc = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => callOf(c.id, c.name, c.json || (c.input && Object.keys(c.input).length ? JSON.stringify(c.input) : '{}')));
        return { message: { role: 'assistant', content: text || null, tool_calls: tc.length ? tc : undefined }, usage: usageOf(inTok, outTok), model };
      },
    };
    return s;
  }

  // The request for the anthropic and vertex providers: {url, headers, body} or {error}.
  // `env` is the process environment; `token` is the ADC access token main.js fetched (vertex only).
  function request(cfg, { model, messages, tools, stream, env = {}, token }) {
    const p = provider(cfg);
    if (p !== 'anthropic' && p !== 'vertex') return { error: 'invalid' };
    if (!model) return { error: 'not_configured' };
    const base = { max_tokens: Number(cfg.maxTokens) > 0 ? Number(cfg.maxTokens) : 4096, ...(stream ? { stream: true } : {}), ...toAnthropic(messages, tools) };
    if (p === 'anthropic') {
      const keyEnv = cfg.apiKeyEnv || 'ANTHROPIC_API_KEY';
      if (!env[keyEnv]) return { error: 'no_key', env: keyEnv };
      const host = String(cfg.baseUrl || ANTHROPIC_HOST).replace(/\/+$/, '');
      return { url: `${host}/v1/messages`, headers: { 'content-type': 'application/json', 'x-api-key': env[keyEnv], 'anthropic-version': '2023-06-01' }, body: { model, ...base } };
    }
    const project = cfg.project || env.ANTHROPIC_VERTEX_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT;
    const region = cfg.region || env.CLOUD_ML_REGION || 'global';
    if (!project) return { error: 'no_project' };
    if (!SAFE.project.test(project) || !SAFE.region.test(region) || !SAFE.model.test(model)) return { error: 'invalid' };
    if (!token) return { error: 'no_token' };
    const host = region === 'global' ? 'https://aiplatform.googleapis.com' : `https://${region}-aiplatform.googleapis.com`;
    const method = stream ? 'streamRawPredict' : 'rawPredict';
    return { url: `${host}/v1/projects/${project}/locations/${region}/publishers/anthropic/models/${model}:${method}`, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: { anthropic_version: 'vertex-2023-10-16', ...base } };
  }

  // The claude-code provider: OpenAI-shaped messages and tools as one system string plus a plain transcript for `claude -p`.
  // The CLI runs with its own tools off, so designc's tools are offered as text and the model asks for them with a JSON reply.
  const TOOL_RULES = 'You can call these tools. To call one or more, reply with ONLY this JSON and nothing else: {"tool_calls":[{"name":"<tool>","arguments":{...}}]}. You will get the results in the next message. When you have what you need, answer in plain text. Never invent tool results.';
  function toPrompt(messages, tools) {
    const system = [], turns = [], names = new Map();
    const txt = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => (p && p.type === 'image_url' ? ' [one picture not sent: the claude-code provider passes text only]' : (p && p.text) || '')).join('') : '');
    for (const m of messages || []) {
      const text = txt(m.content);
      if (m.role === 'system') { if (text) system.push(text); continue; }
      if (m.role === 'tool') { turns.push(`Tool result (${names.get(m.tool_call_id) || 'tool'}):\n${text}`); continue; }
      if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) {
        for (const c of m.tool_calls) names.set(c.id, c.function.name);
        turns.push('Assistant: ' + JSON.stringify({ tool_calls: m.tool_calls.map(c => ({ name: c.function.name, arguments: parseArgs(c.function.arguments) })) })); continue;
      }
      if (!text) continue;
      turns.push(`${m.role === 'assistant' ? 'Assistant' : 'User'}: ${text}`);
    }
    if (tools && tools.length) system.push(TOOL_RULES + '\n\nTools:\n' + tools.map(t => `- ${t.function.name}: ${t.function.description || ''} Arguments (JSON schema): ${JSON.stringify(t.function.parameters || {})}`).join('\n'));
    const prompt = turns.length === 1 && turns[0].startsWith('User: ') ? turns[0].slice(6) : turns.join('\n\n') + '\n\nAssistant:';
    return { system: system.join('\n\n'), prompt };
  }

  // The model's reply as an OpenAI-shaped assistant message: tool_calls when it asked for known tools, else its text.
  function fromReply(text, tools, seq = 0) {
    const known = new Set((tools || []).map(t => t.function.name));
    const at = known.size ? text.search(/\{\s*"tool_calls"\s*:/) : -1;
    if (at >= 0) {
      let depth = 0, inStr = false, esc = false, end = -1;
      for (let k = at; k < text.length; k++) {
        const ch = text[k];
        if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
        if (ch === '"') inStr = true; else if (ch === '{') depth++; else if (ch === '}' && --depth === 0) { end = k + 1; break; }
      }
      let j; try { j = JSON.parse(text.slice(at, end)); } catch (e) { j = null; }
      const calls = j && Array.isArray(j.tool_calls) ? j.tool_calls.filter(c => c && known.has(c.name)) : [];
      if (calls.length) return { role: 'assistant', content: null, tool_calls: calls.map((c, n) => ({ id: `call_cc${seq}_${n}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments && typeof c.arguments === 'object' ? c.arguments : {}) } })) };
    }
    return { role: 'assistant', content: text };
  }

  // ---- the model picker (agent panel chip and menu). Pure: main.js and the renderer feed it designc.json and the fetched gateway list.
  // The one place model names live in the renderer. The openai gateway has no fixed list: main asks it (GET {baseUrl}/models).
  const MODELS = {
    vertex: [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
      { id: 'claude-opus-4-5@20251101', label: 'Claude Opus 4.5' }, { id: 'claude-sonnet-4-5@20250929', label: 'Claude Sonnet 4.5' }, { id: 'claude-haiku-4-5@20251001', label: 'Claude Haiku 4.5' }],
    anthropic: [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
      { id: 'claude-opus-4-5', label: 'Claude Opus 4.5' }, { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }, { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' }],
    'claude-code': [{ id: 'opus', label: 'Claude Opus' }, { id: 'sonnet', label: 'Claude Sonnet' }, { id: 'haiku', label: 'Claude Haiku' }],
    openai: [],
  };
  const PROVIDER_LABELS = { openai: 'Gateway', anthropic: 'Anthropic API', vertex: 'Vertex', 'claude-code': 'Claude CLI' };
  // The fields each provider keeps in designc.json llmProviders (never `model`, never a key value: apiKeyEnv is a variable name).
  const PROVIDER_FIELDS = { openai: ['baseUrl', 'apiKeyEnv', 'litellmMetadata'], anthropic: ['apiKeyEnv', 'baseUrl'], vertex: ['project', 'region'], 'claude-code': [] };
  const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
  const blank = v => v == null || String(v).trim() === '';

  // The saved fields of `llm` for its provider: a whitelist, and an apiKeyEnv that is not a well-formed variable name is dropped.
  function providerFields(llm) {
    const p = provider(llm); if (!p) return null;
    const out = {};
    for (const f of PROVIDER_FIELDS[p]) {
      const v = llm[f]; if (blank(v)) continue;
      if (f === 'apiKeyEnv' && !ENV_NAME.test(String(v).trim())) continue;
      out[f] = f === 'litellmMetadata' ? v === true || v === 'true' : String(v).trim();
    }
    return out;
  }
  // designc.json `llmProviders` after remembering the provider of `llm`. Other providers stay as they are.
  function remember(saved, llm) {
    const p = provider(llm), out = { ...(saved && typeof saved === 'object' ? saved : {}) };
    if (p && Object.keys(llm).some(k => !blank(llm[k]))) out[p] = providerFields(llm);
    return out;
  }
  // Providers the picker lists: those saved in llmProviders and the current one, in the fixed order.
  function configured(cfg) {
    const saved = cfg && cfg.llmProviders && typeof cfg.llmProviders === 'object' ? cfg.llmProviders : {};
    const cur = cfg && cfg.llm && Object.keys(cfg.llm).length ? provider(cfg.llm) : null;
    return PROVIDERS.filter(p => p === cur || (p in saved && saved[p] && typeof saved[p] === 'object'));
  }
  // The new `llm` for choosing `model` on `prov`: {provider, model, ...saved fields}. The current provider keeps its own fields.
  // openai is written without `provider`, as the Set up page does. maxTokens carries over.
  function switchTo(cfg, prov, model) {
    const cur = (cfg && cfg.llm) || {}, same = provider(cur) === prov;
    const saved = cfg && cfg.llmProviders && cfg.llmProviders[prov];
    const fields = same ? providerFields(cur) : providerFields({ ...(saved || {}), provider: prov });
    const out = { ...(prov === 'openai' ? {} : { provider: prov }), model: String(model).trim(), ...fields };
    if (!blank(cur.maxTokens)) out.maxTokens = cur.maxTokens;
    if (prov === 'claude-code' && same && !blank(cur.command)) out.command = cur.command;
    return out;
  }
  // The next designc.json after picking a model: `llm` rebuilt, and the provider it left remembered first so it can be switched back to.
  function pick(cfg, prov, model) {
    const out = { ...cfg };
    if (cfg.llm && Object.keys(cfg.llm).length) out.llmProviders = remember(cfg.llmProviders, cfg.llm);
    out.llm = switchTo(cfg, prov, model);
    return out;
  }
  const labelOf = (prov, id) => { const m = (MODELS[prov] || []).find(x => x.id === id); return m ? m.label : String(id); };
  // Whether a typed model id can be sent: no spaces; vertex and anthropic ids are also checked the way request() does.
  function modelProblem(prov, id) {
    const s = String(id == null ? '' : id).trim();
    if (!s) return 'Enter a model id.';
    if (/\s/.test(s) || s.length > 200) return 'A model id has no spaces.';
    if ((prov === 'vertex' || prov === 'anthropic') && !SAFE.model.test(s)) return 'That is not a valid model id.';
    return null;
  }
  // What the chip shows: the model the next turn will use. `override` is the model id the agent's scope reads from designc.json `agents` (agents.js modelOverride), or null; it wins over llm.model.
  function chip(cfg, override) {
    const llm = (cfg && cfg.llm) || {}, prov = provider(llm), ov = override || null;
    const id = ov || llm.model || '';
    if (!prov || (!id && prov !== 'claude-code')) return { label: 'No model', provider: prov ? PROVIDER_LABELS[prov] : '', id: '', own: false };
    return { label: id ? labelOf(prov, id) : 'Default', provider: PROVIDER_LABELS[prov], id, own: !!ov };
  }
  // The quick-pick: groups of {provider, label, items: [{id, label, current}]} for the configured providers, filtered by `filter`
  // (every word must appear in the label, id or provider name). `fetched` is {openai: [ids]} from the gateway. The current model is
  // always listed in its provider's group, even when the known list lacks it. Actions are never filtered.
  function menu(cfg, { fetched = {}, filter = '' } = {}) {
    const cur = (cfg && cfg.llm) || {}, curProv = provider(cur), words = String(filter).toLowerCase().split(/\s+/).filter(Boolean);
    const groups = [];
    for (const p of configured(cfg)) {
      let items = (MODELS[p] || []).map(m => ({ ...m }));
      for (const id of fetched[p] || []) if (!items.some(m => m.id === id)) items.push({ id, label: id });
      const isCur = p === curProv;
      if (isCur && cur.model && !items.some(m => m.id === cur.model)) items.unshift({ id: cur.model, label: cur.model });
      items = items.map(m => ({ ...m, current: isCur && m.id === cur.model }))
        .filter(m => words.every(w => `${m.label} ${m.id} ${PROVIDER_LABELS[p]}`.toLowerCase().includes(w)));
      if (items.length) groups.push({ provider: p, label: PROVIDER_LABELS[p], items });
    }
    return { groups, actions: [{ kind: 'other', label: 'Other model id…' }, { kind: 'manage', label: 'Manage models…' }] };
  }

  return { PROVIDERS, MODELS, PROVIDER_LABELS, PROVIDER_FIELDS, providerFields, remember, configured, switchTo, pick, labelOf, modelProblem, chip, menu, provider, toPrompt, fromReply, toAnthropic, fromAnthropic, anthropicStream, request };
})();
if (typeof module !== 'undefined') module.exports = Llm;
