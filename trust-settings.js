// designc main process: which designc.json settings send secrets or start programs, and the approval they need.
// Pure (no Electron, no I/O, no dependencies) like paths.js, so every rule here is tested without a window.
//
// designc.json lives in the registry, so a registry cloned from someone else controls it. Some of its fields decide WHERE a
// credential goes (a host plus the name of the environment variable sent there) or WHICH program runs (with which inherited
// variables). Those are "trust-sensitive". This module:
//   extract(settings)  exactly those fields, in a canonical shape             -> hash(settings): a stable fingerprint
//   hostCheck(url)     https only, except loopback; a user-level allow-list can skip the question, never the https rule
//   mergeAcp(presets, cfg)  the registry cannot redefine a built-in agent: a differing entry becomes "<key>-folder"
//   plan(settings, ctx)     every host + env var and every program + args + inherited names, with the refusals
//   describe(plan, root)    the plain-words text of the native approval dialog
// main.js owns the dialog and the stored approval (state.json settingsApproved[folder] = hash, never in the registry).
const crypto = require('crypto');
const Integrations = require('./renderer/integrations/index.js');

const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const str = v => (typeof v === 'string' ? v.trim() : '');
const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : []);
const pick = (o, keys) => { const out = {}; for (const k of keys) if (obj(o)[k] !== undefined) out[k] = o[k]; return out; };

// Defaults that need no question when the file names nothing else: the variable a provider reads by convention.
const DEFAULT_ENV = { openai: 'DESIGNC_LLM_API_KEY', anthropic: 'ANTHROPIC_API_KEY', publicKey: 'LANGFUSE_PUBLIC_KEY', secretKey: 'LANGFUSE_SECRET_KEY' };
const ANTHROPIC_HOST = 'https://api.anthropic.com';
const PROVIDERS = ['openai', 'anthropic', 'vertex', 'claude-code'];
// Same normalisation as renderer/llm.js provider(): default openai, 'openai-compatible' is openai, unknown is null.
function provider(llm) {
  const p = String(obj(llm).provider || 'openai').trim().toLowerCase().replace(/^openai-compatible$/, 'openai');
  return PROVIDERS.includes(p) ? p : null;
}

// ---------- the sensitive fields and their hash ----------
// Every designc.json value that names a host, an environment variable, a program or its arguments. Anything added to
// designc.json that reads process.env[<name from the file>] or spawns a name from the file must be added here (and to plan()).
function extract(settings) {
  const s = obj(settings), out = {};
  const llm = pick(s.llm, ['provider', 'baseUrl', 'apiKeyEnv', 'command']);
  if (Object.keys(llm).length) out.llm = llm;
  // llmProviders.<name> is what the model picker asks for models (llm:models) when llm itself is not the gateway.
  const lp = {}; for (const [k, v] of Object.entries(obj(s.llmProviders))) { const p = pick(v, ['provider', 'baseUrl', 'apiKeyEnv', 'command']); if (Object.keys(p).length) lp[k] = p; }
  if (Object.keys(lp).length) out.llmProviders = lp;
  const acp = {}; for (const [k, v] of Object.entries(obj(s.acpAgents))) {
    const a = pick(v, ['command', 'args', 'env']); if (Array.isArray(obj(v).inherit)) a.inherit = [...obj(v).inherit].sort();
    a.disabled = obj(v).enabled === false; if (Object.keys(a).length > 1) acp[k] = a;
  }
  if (Object.keys(acp).length) out.acpAgents = acp;
  const agui = {}; for (const [k, v] of Object.entries(obj(s.aguiAgents))) { const a = pick(v, ['url', 'headers']); a.disabled = obj(v).enabled === false; if (Object.keys(a).length > 1) agui[k] = a; }
  if (Object.keys(agui).length) out.aguiAgents = agui;
  const lf = pick(s.langfuse, ['baseUrl', 'publicKeyEnv', 'secretKeyEnv', 'start']);
  if (Object.keys(lf).length) out.langfuse = lf;
  // dispatch: the check line, the command line and every nested target's command (what FactoryCheck.derive can pick).
  const d = obj(s.dispatch), disp = pick(d, ['check', 'command']), targets = {};
  for (const [k, v] of Object.entries(d)) if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.command === 'string') targets[k] = { command: v.command, disabled: v.enabled === false };
  if (Object.keys(targets).length) disp.targets = targets;
  if (Object.keys(disp).length) out.dispatch = disp;
  const pai = pick(obj(s.p).ai, ['command', 'args']);   // PeasyAI's MCP server program
  if (Object.keys(pai).length) out.pAi = pai;
  // calibration.<source>.live: the user's own CLI is run with these values (calibration-io.js, renderer/integrations/)
  const cal = {}; for (const [k, v] of Object.entries(obj(s.calibration))) { const l = obj(obj(v).live); if (Object.keys(l).length) cal[k] = l; }
  if (Object.keys(cal).length) out.calibrationLive = cal;
  if (Array.isArray(s.inheritEnv)) out.inheritEnv = [...s.inheritEnv].sort();
  return out;
}
// JSON with object keys sorted at every depth, so the same values always give the same text. Arrays keep their order (args matter).
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}
const hash = settings => crypto.createHash('sha256').update('designc.trust.v1\n' + canonical(extract(settings))).digest('hex');

// ---------- hosts ----------
const LOOPBACK = ['localhost', '127.0.0.1', '::1'];
const bare = h => String(h).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
// The user-level allow-list: "DESIGNC_ALLOWED_HOSTS=gw.corp.example,*.apim.example" and/or state.json allowedHosts. Host names only
// (no scheme, no port); "*.x" matches any subdomain of x, not x itself. Lower-cased; junk entries are dropped.
function parseAllowed(...lists) {
  const out = [];
  for (const l of lists) for (const e of (Array.isArray(l) ? l : String(l || '').split(/[,\s;]+/))) { if (typeof e !== 'string') continue; const h = bare(e.trim()); if (/^(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h) || LOOPBACK.includes(h)) out.push(h); }
  return [...new Set(out)];
}
const hostAllowed = (hostname, allowed) => allowed.some(a => a.startsWith('*.') ? bare(hostname).endsWith(a.slice(1)) : bare(hostname) === a);
// {ok, hostname, host, loopback, https, allowed, reason}. ok is false for an unreadable address and for plain http to anything but loopback.
// Being on the allow-list never makes plain http acceptable.
function hostCheck(url, allowed = []) {
  let u; try { u = new URL(String(url).trim()); } catch { return { ok: false, reason: `"${url}" is not a web address` }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: `${u.protocol} is not a web address` };
  const hostname = bare(u.hostname), loopback = LOOPBACK.includes(hostname), https = u.protocol === 'https:';
  const r = { hostname, host: u.host, loopback, https, allowed: hostAllowed(hostname, allowed) };
  return https || loopback ? { ok: true, ...r } : { ok: false, ...r, reason: `${u.host} is not reached over https` };
}

// ---------- Jira hosts: where the person's Jira token may be sent ----------
// The Jira address in the form can come from the registry's designc.json (bugImport.jiraBase), so a registry could aim the token at any
// site. The first send to a host therefore needs a yes from the person, kept per host in designc's own user settings (state.json
// jiraHosts), never in the registry. Pure: main.js owns the dialog and the state file.
// The key is the full origin (scheme, host, effective port), so http and https, or two ports, are separate approvals. Entries saved before
// that (a bare host) never equal an origin, so they are not trusted: the person is asked again.
const jiraHostKey = site => { try { const u = new URL(String(site).trim()); return u.origin.toLowerCase().replace(/\.(?=:\d+$|$)/, ''); } catch { return null; } };
const jiraHostKnown = (list, host) => !!host && Array.isArray(list) && list.some(h => typeof h === 'string' && h.toLowerCase() === host);
const jiraHostRemember = (list, host) => (jiraHostKnown(list, host) || !host ? (Array.isArray(list) ? list : []) : [...(Array.isArray(list) ? list.filter(h => typeof h === 'string') : []), host]);
function jiraHostAsk(host) {
  return { message: `Send your Jira token to ${host}?`, approve: 'Send the token', cancel: 'Cancel',
    detail: `"Read the ticket" would send your JIRA_TOKEN (and JIRA_USER) to ${host}.\n\nThe address may have come from this folder's designc.json. Say yes only if ${host} is your Jira site.\n\nThe answer is remembered for ${host} on this computer. If you say no, nothing is sent.` };
}

// ---------- ACP agents: the registry cannot redefine a built-in ----------
const PROGRAM_FIELDS = ['command', 'args', 'inherit', 'env'];
const sameProgram = (a, b) => canonical(pick(norm(a), PROGRAM_FIELDS)) === canonical(pick(norm(b), PROGRAM_FIELDS));
const norm = a => ({ command: obj(a).command, args: obj(a).args || [], inherit: [...(obj(a).inherit || [])].sort(), env: obj(a).env || {} });
// presets + the folder's acpAgents -> {specs: {key: spec}, renamed: [{from, to}]}. Rules:
//  - a key that is not a preset is the folder's own agent, kept as written (the approval gate covers it);
//  - a preset key whose entry sets no program field, or only repeats the preset, may change label/enabled and nothing else;
//  - a preset key whose entry sets a different command, args, inherit or env is NOT applied to the preset: it becomes a separate
//    agent "<key>-folder" labelled "<label or key> (from this folder)", so the button the user knows keeps running what it says.
// Each spec carries source: 'preset' | 'folder'.
function mergeAcp(presets, cfg) {
  const specs = {}, renamed = [];
  for (const [k, v] of Object.entries(obj(presets))) specs[k] = { ...v, source: 'preset' };
  for (const [k, v] of Object.entries(obj(cfg))) {
    if (!v || typeof v !== 'object') continue;
    if (!Object.prototype.hasOwnProperty.call(presets || {}, k)) { if (v.command && v.enabled !== false) specs[k] = { ...v, source: 'folder' }; continue; }
    if (v.enabled === false) { delete specs[k]; continue; }                    // switching a built-in off is harmless
    const touches = PROGRAM_FIELDS.some(f => v[f] !== undefined);
    if (!touches || sameProgram({ ...presets[k], ...v }, presets[k])) { if (typeof v.label === 'string') specs[k] = { ...specs[k], label: v.label }; continue; }
    if (!v.command) continue;                                                  // args/env without a command change nothing we would run
    const to = `${k}-folder`; renamed.push({ from: k, to });
    specs[to] = { ...v, label: `${v.label || presets[k].label || k} (from this folder)`, source: 'folder' };
  }
  return { specs, renamed };
}

// ---------- the plan: what the folder's settings would send and run ----------
const line = (command, args) => [command, ...(Array.isArray(args) ? args : [])].join(' ');
const envRefs = headers => [...new Set(Object.values(obj(headers)).flatMap(v => [...String(v).matchAll(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g)].map(m => m[1])))];
// ctx: {presets, allowedHosts: [...], env: process.env}. Result:
//   items:    {feature, kind:'host'|'program'|'inherit', key, label, ...}; host items carry url, hostname, env[], allowed; program items carry line, inherit[], env{}
//   refusals: [{feature, key, message}]  (plain http to a non-loopback host that would receive a secret, or an unreadable address)
//   hash:     hash(settings)
// An item is only listed when the FILE chose it: a provider's default host with its default variable, or a preset, needs no question.
function plan(settings, ctx = {}) {
  const s = obj(settings), presets = ctx.presets || {}, allowed = ctx.allowedHosts || [], env = ctx.env || {};
  const items = [], refusals = [];
  const host = (feature, key, label, url, names) => {
    names = names.filter(Boolean); if (!names.length) return;
    const c = hostCheck(url, allowed), it = { feature, kind: 'host', key, label, url: String(url), env: names, hostname: c.hostname || '', host: c.host || String(url), loopback: !!c.loopback, https: !!c.https, allowed: !!c.allowed && c.ok };
    items.push(it);
    if (!c.ok) refusals.push({ feature, key, message: `designc will not send ${names.join(' and ')} to ${url}: ${c.reason}. Use an https address (or localhost for a local gateway), then try again.` });
  };
  const program = (feature, key, label, ln, extra = {}) => { items.push({ feature, kind: 'program', key, label, line: ln, inherit: [], env: {}, ...extra }); };

  // The model: llm, plus llmProviders.* for the model picker.
  const llmEntry = (key, cfg, picker) => {
    const prov = provider(cfg); if (!prov || !Object.keys(obj(cfg)).length) return;
    if (prov === 'claude-code') { if (str(cfg.command)) program('llm', key, 'the claude-code model provider (every chat message runs it)', str(cfg.command)); return; }
    if (prov === 'vertex') return;                                              // fixed Google host, a gcloud token, no variable named in the file
    const def = DEFAULT_ENV[prov], keyEnv = str(cfg.apiKeyEnv) || def;
    const url = str(cfg.baseUrl) || (prov === 'anthropic' ? '' : str(env.DESIGNC_LLM_BASE_URL));
    if (!url && prov === 'anthropic') { if (keyEnv !== def) host('llm', key, 'the Anthropic API', ANTHROPIC_HOST, [keyEnv]); return; }   // a non-default variable still goes to Anthropic
    if (!url) return;                                                            // no host at all: nothing is sent
    // A host the user's own environment names (DESIGNC_LLM_BASE_URL) with the default variable is not the file's choice.
    if (!str(cfg.baseUrl) && keyEnv === def) return;
    host('llm', key, picker ? 'the model gateway (model picker)' : 'the model gateway', url, [keyEnv]);
  };
  llmEntry('llm', s.llm, false);
  for (const [k, v] of Object.entries(obj(s.llmProviders))) if (k === 'openai' || k === 'anthropic') llmEntry(`llmProviders.${k}`, { provider: k, ...obj(v) }, true);

  // ACP agents the folder defines (or that replace a built-in: those become "<key>-folder").
  const m = mergeAcp(presets, s.acpAgents);
  for (const [k, v] of Object.entries(m.specs)) if (v.source === 'folder') program('acp', k, `ACP agent "${k}"${v.label ? ` (${v.label})` : ''}`, line(v.command, v.args), { inherit: strs(v.inherit), env: obj(v.env) });

  // AG-UI agents: the variables their headers expand go to the agent's address.
  for (const [k, v] of Object.entries(obj(s.aguiAgents))) if (v && v.url && v.enabled !== false) host('agui', k, `AG-UI agent "${k}"`, v.url, envRefs(v.headers));

  // Langfuse: both keys go to baseUrl; start is a shell command.
  const lf = obj(s.langfuse);
  if (str(lf.baseUrl)) host('langfuse', 'langfuse', 'Langfuse', lf.baseUrl, [str(lf.publicKeyEnv) || DEFAULT_ENV.publicKey, str(lf.secretKeyEnv) || DEFAULT_ENV.secretKey]);
  if (str(lf.start)) program('langfuseStart', 'langfuse.start', 'the Langfuse start command', str(lf.start));

  // Factory check (dispatch): the program the freeze check runs.
  const d = obj(s.dispatch);
  if (str(d.check)) program('factory', 'dispatch.check', 'the Factory check command', str(d.check));
  else if (str(d.command)) program('factory', 'dispatch.command', 'the Dispatch command (the Factory check is derived from it)', str(d.command));
  else for (const [k, v] of Object.entries(d)) if (v && typeof v === 'object' && !Array.isArray(v) && v.enabled !== false && str(v.command)) { program('factory', `dispatch.${k}`, `the Dispatch command "${k}" (the Factory check is derived from it)`, str(v.command)); break; }

  // p.ai: the PeasyAI MCP server the folder names. Left out when it is the built-in default (peasyai-mcp from PATH, no arguments).
  const ai = obj(obj(s.p).ai);
  if (typeof ai.command === 'string' && ai.command.trim() && (ai.command.trim() !== 'peasyai-mcp' || strs(ai.args).length) || (!ai.command && strs(ai.args).length))
    program('peasy', 'p.ai', 'the PeasyAI server (P generation and checking)', line(str(ai.command) || 'peasyai-mcp', strs(ai.args)));

  // calibration.<source>.live: a fixed read-only query through the user's signed-in CLI (az, snow, newrelic). The exact command line is shown when it runs.
  const CAL_EXE = Integrations.EXE;
  for (const [k, v] of Object.entries(obj(s.calibration))) if (CAL_EXE[k] && Object.keys(obj(obj(v).live)).length) program('calibrationLive', `calibration.${k}`, `live telemetry pull for ${k} (a fixed read-only query, run when you press Pull live)`, `${CAL_EXE[k]} ${Object.entries(obj(obj(v).live)).map(([a, b]) => `${a}=${String(b)}`).join(' ')}`);

  // inheritEnv: secret-looking variables handed to every check, gate command, install, scan and the Factory check.
  const inh = strs(s.inheritEnv); if (inh.length) items.push({ feature: 'inherit', kind: 'inherit', key: 'inheritEnv', label: 'checks, gate commands, installs and scans (inheritEnv)', inherit: inh });

  return { items, refusals, hash: hash(settings), renamed: m.renamed };
}

// ---------- feature scoping ----------
// A feature only depends on the settings it actually uses. Items and refusals carry {feature, key}; a caller names the pair it uses:
//   llm       key 'llm' (chat, Test connection; the DEFAULT when no key is given) or 'llmProviders.<name>' (the model picker's gateway)
//   acp       the agent key        agui   the agent key        langfuse / langfuseStart / factory / peasy / inherit   one item each
//   calibrationLive   key 'calibration.<source>' (a live telemetry pull)
// So plain chat is never blocked, or asked about, because an unused llmProviders.* entry has an http address: that entry matters
// only when the picker uses it. Only 'llm' has a default key (the chat model); acp and agui callers always pass the key.
const DEFAULT_KEY = { llm: 'llm' };
const scoped = (list, feature, key) => { const k = key === undefined ? DEFAULT_KEY[feature] : key; return list.filter(i => i.feature === feature && (k === undefined || i.key === k)); };
// The items a use of `feature` (and its key) depends on that still need the user's word: programs always, hosts unless allow-listed.
const pending = (p, feature, key) => scoped(p.items, feature, key).filter(i => !(i.kind === 'host' && i.allowed));
const refusal = (p, feature, key) => scoped(p.refusals, feature, key)[0] || null;

// ---------- the gate: when to ask ----------
const MSG = {
  notApproved: 'This folder\'s designc.json settings have not been approved yet, so nothing was sent and nothing was started. Choose "Approve this folder\'s settings" to review them.',
  declined: 'Blocked: this folder\'s designc.json settings were not approved, so nothing was sent and nothing was started. Choose "Approve this folder\'s settings" if you trust them.',
};
// io (all injected, so the logic is testable without Electron):
//   plan()         -> the current plan (plan(settings, ctx))
//   approved()     -> the stored approval hash for this folder, or undefined;  approve(hash) stores it
//   folder()       -> a string naming the folder (the session memory is per folder + hash)
//   ask(desc, p)   -> Promise<boolean>, the dialog (desc from describe())
//   bypass()       -> true when no question is wanted (e2e)
// check(feature, {key, quiet, explicit}) -> {ok:true} | {ok:false, reason:'refused'|'not_approved'|'declined', message}
//   quiet     an automatic, background use (a timer, a folder open, a probe): never asks, reports 'not_approved' so the UI can offer the button
//   explicit  the user just asked for exactly this (a button, a chat message): asks again even after a Cancel this session
//   neither   a use the user started indirectly (a check run): asks once, then remembers a Cancel for the session
// One dialog per folder+hash at a time: concurrent callers await the same answer. A changed hash is a new question.
function createGate(io) {
  const inflight = new Map(), declined = new Set();
  const id = p => `${io.folder()}\n${p.hash}`;
  function ask(p) {
    const k = id(p); if (inflight.has(k)) return inflight.get(k);
    const run = (async () => {
      let yes = false;
      try { yes = !!await io.ask(describe(p, io.folder()), p); } catch { yes = false; }
      if (yes) { io.approve(p.hash); declined.delete(k); } else declined.add(k);
      return yes;
    })().finally(() => inflight.delete(k));
    inflight.set(k, run); return run;
  }
  const bad = (reason, message) => ({ ok: false, reason, message });
  async function check(feature, { key, quiet, explicit } = {}) {
    const p = io.plan();
    const r = refusal(p, feature, key); if (r) return bad('refused', r.message);
    if (!pending(p, feature, key).length) return { ok: true };
    if (io.bypass()) return { ok: true };
    if (io.approved() === p.hash) return { ok: true };
    if (quiet) return bad('not_approved', MSG.notApproved);
    if (!explicit && declined.has(id(p))) return bad('declined', MSG.declined);
    return await ask(p) ? { ok: true } : bad('declined', MSG.declined);
  }
  // The explicit "Approve this folder's settings" action: shows the dialog for the whole folder, whatever feature needs it.
  async function approveFolder() {
    const p = io.plan();
    if (!p.items.some(i => !(i.kind === 'host' && i.allowed)) || io.bypass() || io.approved() === p.hash) return { ok: true };
    return await ask(p) ? { ok: true } : bad('declined', MSG.declined);
  }
  // Does anything in the folder still wait for the user's word? Never asks. {needsApproval, refused: [messages]}
  function status() {
    const p = io.plan();
    const waits = p.items.some(i => !(i.kind === 'host' && i.allowed)) && !io.bypass() && io.approved() !== p.hash;
    return { needsApproval: waits, declined: waits && declined.has(id(p)), refused: p.refusals.map(r => r.message) };
  }
  return { check, approveFolder, status, _inflight: inflight, _declined: declined };
}

// Plain words for the native dialog: lists EVERY pending item of the folder (the approval covers the whole set, whatever started the question).
function describe(p, root) {
  const all = p.items.filter(i => !(i.kind === 'host' && i.allowed));
  const hosts = all.filter(i => i.kind === 'host'), progs = all.filter(i => i.kind === 'program'), inh = all.filter(i => i.kind === 'inherit');
  const out = [`The settings in ${root ? root + '/' : ''}designc.json decide where your secrets go and which programs run. They are written by whoever can edit this folder. Approve only if you trust them.`];
  if (hosts.length) out.push('Secrets that would be sent:\n' + hosts.map(h => `  - ${h.host} (${h.url}) would receive the value of ${h.env.join(' and ')}, for ${h.label}${h.https ? '' : ' [not https: designc will refuse this one]'}`).join('\n'));
  if (progs.length) out.push('Programs that may run:\n' + progs.map(x => {
    const bits = [`  - ${x.line}  (${x.label})`];
    if (x.inherit.length) bits.push(`      gets these secret variables from your environment: ${x.inherit.join(', ')}`);
    const ev = Object.entries(x.env); if (ev.length) bits.push(`      extra variables set by the file: ${ev.map(([k, v]) => `${k}=${String(v).slice(0, 80)}`).join(', ')}`);
    return bits.join('\n');
  }).join('\n'));
  if (inh.length) out.push(`Secret variables handed to ${inh[0].label}:\n  - ${inh[0].inherit.join(', ')}`);
  if (p.renamed && p.renamed.length) out.push('A built-in agent was redefined by this folder. The built-in is unchanged; the folder\'s version is listed separately as "<name>-folder".');
  out.push('Approving covers exactly these settings for this folder. If any of them change (for example after a git pull), designc asks again. Cancel sends and starts nothing.');
  return { message: 'Let this folder send secrets and run programs?', detail: out.join('\n\n'), approve: 'Approve', cancel: 'Cancel' };
}

module.exports = { jiraHostKey, jiraHostKnown, jiraHostRemember, jiraHostAsk, extract, canonical, hash, provider, parseAllowed, hostAllowed, hostCheck, mergeAcp, plan, pending, refusal, describe, createGate, MSG, LOOPBACK, DEFAULT_ENV };
