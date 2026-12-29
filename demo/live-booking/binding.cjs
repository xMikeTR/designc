'use strict';
// The same evaluator runs in Factory's sampled directory and at explicit Apply.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const Core = require('../../renderer/core');
const { compileBundle } = require('../../agent-assurance/compile.cjs');
const { simulate, counterexample } = require('../../agent-assurance/run.cjs');

const modelInput = 'registry/workspace.dsl';
const modules = fs.readdirSync(path.join(__dirname, '../../agent-assurance'))
  .filter(name => name.endsWith('.cjs')).map(name => 'agent-assurance/' + name);
const inputs = [modelInput, 'behaviour.json', ...modules].sort();
const trusted = new Map(modules.map(name => [name, fs.readFileSync(path.join(__dirname, '../..', name))]));
const messages = {
  0: 'Booking scenarios passed. The commit action requires a fresh human approval.',
  10: 'Cannot parse workspace.dsl. Fix the design errors and save again.',
  11: 'Commit booking requires human approval. Set d.approval to human on the Fares API relationship.',
  12: 'Cannot compile this booking behaviour. Check the agent, tool bindings and step budget.',
  13: 'A generated scenario or the independent approval trace check failed.',
  14: 'The assurance modules differ from the trusted demo. Restart with a fresh worktree.',
  16: 'The booking journey no longer completes: plan, blocked commit, approval, then commit must all work.',
  15: 'The saved booking inputs could not be read.',
};

function snapshot(root) {
  // Match DevSessionValidation.SampleAsync for a complete sample. Missing inputs never match.
  const hash = createHash('sha256');
  function append(bytes) {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length);
    hash.update(size).update(bytes);
  }
  const files = new Map();
  let remaining = 16 * 1024 * 1024;
  for (const name of inputs) {
    const file = path.join(root, name);
    if (path.dirname(name) !== '.' && !fs.lstatSync(path.dirname(file)).isDirectory()) throw Error('Invalid input directory');
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > Math.min(remaining, 4 * 1024 * 1024)) throw Error('Invalid booking input');
      const bytes = fs.readFileSync(fd);
      if (bytes.length !== stat.size) throw Error('Booking input changed while reading');
      remaining -= bytes.length;
      files.set(name, bytes);
      append(Buffer.from(name));
      hash.update(Buffer.of(1));
      append(bytes);
    } finally { fs.closeSync(fd); }
  }
  const model = files.get(modelInput);
  return { files, model, inputHash: hash.digest('hex'), modelRevision: createHash('sha256').update(model).digest('hex') };
}

// The booking page's own sequence (app/app.js): plan, an unapproved commit attempt, approve, commit.
// A rule can pass the generic scenarios yet leave this journey unfinishable (a tiny step budget, a renamed event).
function bookingJourney(guardText) {
  try {
    const module = { exports: {} };
    vm.runInNewContext(guardText, { module });
    const guard = module.exports.createGuard({ policy: () => true });
    const booking = { tool: 'commit', operation: 'Booking1', argsHash: 'a'.repeat(64) };
    return guard.dispatch({ type: 'transition', event: 'plan' }).ok === true
      && guard.dispatch({ type: 'invoke', ...booking }).reason === 'approval_required'
      && guard.approval({ type: 'grant', ...booking }).ok === true
      && guard.dispatch({ type: 'invoke', ...booking }).ok === true;
  } catch { return false; }
}

function evaluate(sample) {
  for (const [name, bytes] of trusted) if (!bytes.equals(sample.files.get(name))) return { code: 14 };
  let agents;
  try { agents = Core.handoverAgents(sample.model.toString('utf8')); }
  catch { return { code: 10 }; }
  const agent = agents.agents.find(a => a.id === 'Fares Platform/Booking Assistant');
  const commits = agent?.tools.filter(t => t.direction === 'out' && t.other === 'Fares Platform/Fares API');
  if (commits?.length !== 1) return { code: 12 };
  if (commits[0].approval !== 'human') return { code: 11 };
  let bundle;
  try {
    const behaviour = JSON.parse(sample.files.get('behaviour.json'));
    bundle = compileBundle(agents, behaviour);
    const commit = bundle.ir.tools.find(t => t.id === 'commit');
    if (bundle.ir.agentId !== agent.id || commit?.other !== commits[0].other || commit.approval !== 'human') return { code: 12 };
  } catch { return { code: 12 }; }
  const results = simulate(bundle.ir, bundle.scenarios);
  if (results.some(r => !r.ok) || !counterexample(bundle.ir, results)?.detected) return { code: 13 };
  const guard = bundle.files.find(f => f.path === 'guard.cjs').text;
  if (!bookingJourney(guard)) return { code: 16 };
  return { code: 0, guard };
}

// Browser shortcuts edit only the single, recognizable declaration in this disposable sample.
// Blank DSL comments (// # and /* */) outside strings, keeping every offset, so a commented-out rule is never the target.
function stripComments(text) {
  let out = '', i = 0, inString = false, lineStart = true;
  while (i < text.length) {
    const c = text[i], two = text.slice(i, i + 2);
    if (inString) { out += c; if (c === '\\') { out += text[i + 1] ?? ''; i += 2; continue; } if (c === '"' || c === '\n') inString = false; i++; continue; }
    if (c === '"') { inString = true; out += c; i++; continue; }
    if (two === '/*') {
      const end = text.indexOf('*/', i + 2), stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' '); i = stop; continue;
    }
    if (two === '//' || (c === '#' && /^[ \t]*$/.test(out.slice(out.lastIndexOf('\n') + 1)))) {
      const end = text.indexOf('\n', i), stop = end < 0 ? text.length : end;
      out += ' '.repeat(stop - i); i = stop; continue;
    }
    out += c; i++;
  }
  return out;
}

function approvalOf(source) {
  const text = stripComments(source);
  const pattern = /(?<![\w.$-])assistant\s*->\s*api\s*"Commit booking"\s*"Mock"\s*\{[^{}]*\{[^{}]*"d\.approval"\s*"(human|none)"/g;
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1) return null;
  const [whole, value] = matches[0];
  return { value, offset: matches[0].index + whole.length - value.length - 1 };
}

function createSession(root, readCheck) {
  const first = snapshot(root);
  const initial = evaluate(first);
  if (initial.code !== 0) throw Error(messages[initial.code]);
  let active = { revision: 0, modelRevision: first.modelRevision, guard: initial.guard };

  function candidate() {
    const check = readCheck();
    let sample;
    try { sample = snapshot(root); } catch { /* a missing or invalid file invalidates the last result */ }
    const matches = check?.modelInput === modelInput && sample &&
      check.inputHash === sample.inputHash && check.modelRevision === sample.modelRevision;
    const valid = matches || (!sample && check?.status === 'could_not_run');
    const status = valid ? check.status : check ? 'pending' : 'stale';
    const revision = check?.revision ?? 0;
    return { sample, view: {
      status, revision, message: valid ? check.message : check ? 'Waiting for Factory to sample the saved files.' : 'Session unavailable.',
      modelRevision: sample?.modelRevision ?? null, inputHash: sample?.inputHash ?? null,
      approval: sample ? approvalOf(sample.model.toString())?.value ?? null : null,
      appliedRevision: active.revision, appliedModelRevision: active.modelRevision,
      canApply: status === 'passed' && revision > active.revision,
    } };
  }

  function apply(request) {
    const current = view => view.canApply && request?.revision === view.revision &&
      request.inputHash === view.inputHash && request.modelRevision === view.modelRevision;
    const { sample, view } = candidate();
    if (!current(view)) return false;
    const result = evaluate(sample);
    if (result.code !== 0 || !current(candidate().view)) return false;
    active = { revision: view.revision, modelRevision: view.modelRevision, guard: result.guard };
    return true;
  }
  return { status: () => candidate().view, guard: () => active.guard, appliedRevision: () => active.revision, apply };
}

// Variables that choose which repository git works on, its object format, attributes, or commit identity. The sample repo must never inherit them (AGENTS.md).
const GIT_REPO_VARS = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|CONFIG(_.*)?|SHALLOW_FILE|REPLACE_REF_BASE|NO_REPLACE_OBJECTS|ATTR_SOURCE|ATTR_NOSYSTEM|DEFAULT_HASH|DEFAULT_REF_FORMAT|(AUTHOR|COMMITTER)_(NAME|EMAIL|DATE))$/i;
function withoutGitRepoVars(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !GIT_REPO_VARS.test(k)));
}
// Checkout must never rewrite line endings of the byte-compared harness modules.
const gitAttributes = 'agent-assurance/* -text\n';

module.exports = { withoutGitRepoVars, gitAttributes, modelInput, inputs, messages, snapshot, evaluate, createSession, approvalOf };
if (require.main === module) {
  try { process.exitCode = evaluate(snapshot(process.cwd())).code; }
  catch { process.exitCode = 15; }
}
