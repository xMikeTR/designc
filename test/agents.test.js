// One agent per folder kind: the tool union, how old agents.<role> settings map, the model fallback order.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Agents = require('../renderer/agents.js');
const Policy = require('../renderer/policy.js');

const has = (sc, t, cfg = {}) => Agents.tools(sc, cfg).includes(t);

test('the scope comes from the folder kind; only Improve opens the Analyst', () => {
  assert.equal(Agents.scope('ui'), 'ui');
  assert.equal(Agents.scope('study'), 'study');
  for (const k of [undefined, null, 'domain', 'project']) assert.equal(Agents.scope(k), 'project', String(k));
  assert.equal(Agents.scope('domain', true), 'analyst');
  assert.equal(Agents.scope('study', true), 'study', 'a notebook has no Improve');
  assert.equal(Agents.scope('ui', false), 'ui');
});

test('the project agent has the union of what architect, grill, tutor and compose had', () => {
  for (const role of Agents.MERGES.project) {
    const b = Agents.ROLE_BASE[role];
    for (const t of b.allow) assert.ok(Agents.config('project', {}).allow.includes(t), `${role} ${t}`);
    for (const t of b.ask) assert.ok(Agents.config('project', {}).ask.includes(t), `${role} ${t}`);
  }
  for (const t of ['add_pack_component', 'add_pack_template', 'mint_ui_spec', 'mint_acceptance', 'propose_model_edit', 'load_skill']) assert.ok(has('project', t), t);
  assert.equal(has('project', 'mint_ui_component'), false, 'minting pack components is the pack folder\'s');
  assert.equal(has('project', 'get_system3'), false);
  assert.equal(has('project', 'mint_proposal'), false);
});

test('the pack folder has what catalogue had plus the reads tutor had', () => {
  const c = Agents.config('ui', {});
  assert.deepEqual(c.ask, ['mint_ui_component', 'mint_ui_template', 'request_preview']);
  for (const t of Agents.ROLE_BASE.tutor.allow) assert.ok(c.allow.includes(t), t);
  assert.equal(has('ui', 'propose_model_edit'), false);
  assert.equal(has('ui', 'add_pack_component'), false);
});

test('the study folder is the researcher, the Analyst keeps its own tools', () => {
  assert.deepEqual(Agents.config('study', {}).ask, ['add_source', 'add_finding', 'answer_question']);
  assert.deepEqual(Agents.config('study', {}).allow, ['read_study', 'load_skill']);
  assert.ok(has('analyst', 'get_system3') && has('analyst', 'mint_proposal') && has('analyst', 'draft_eval_task'));
  assert.equal(has('analyst', 'propose_model_edit'), false);
});

test('every write tool of every scope is ask, never allow, whatever settings say', () => {
  for (const sc of Agents.SCOPES) {
    const c = Agents.config(sc, { design: { allow: [...Policy.WRITE_TOOLS] }, architect: { allow: [...Policy.WRITE_TOOLS] } });
    for (const t of Policy.WRITE_TOOLS) if (c.allow.includes(t)) assert.equal(Policy.verdict(c, t), 'ask', `${sc} ${t}`);
  }
});

test('a deny on any merged old role still denies that tool for the whole agent', () => {
  for (const role of Agents.MERGES.project) {
    const cfg = { [role]: { deny: ['mint_decision', 'read_model'] } };
    const c = Agents.config('project', cfg);
    assert.equal(Policy.verdict(c, 'mint_decision'), 'deny', role);
    assert.equal(Policy.verdict(c, 'read_model'), 'deny', role);
    assert.equal(Policy.verdict(c, 'get_gate'), 'allow', role);
  }
  assert.equal(Policy.verdict(Agents.config('project', { design: { deny: ['add_pack_component'] } }), 'add_pack_component'), 'deny');
  // a deny on the pack folder's tutor or catalogue applies there, not in a project
  assert.equal(Policy.verdict(Agents.config('ui', { catalogue: { deny: ['mint_ui_template'] } }), 'mint_ui_template'), 'deny');
  assert.equal(Policy.verdict(Agents.config('project', { catalogue: { deny: ['mint_ui_template'] } }), 'mint_ui_template'), 'deny');
  assert.equal(Policy.verdict(Agents.config('study', { researcher: { deny: ['add_finding'] } }), 'add_finding'), 'deny');
});

test('a role\'s own allow or ask in settings replaces that role\'s list before the union', () => {
  const c = Agents.config('project', { compose: { ask: ['mint_ui_spec'] } });
  assert.equal(c.ask.includes('add_pack_component'), false);
  assert.ok(c.ask.includes('mint_ui_spec') && c.ask.includes('propose_model_edit'));
  const t = Agents.config('project', { tutor: { allow: ['read_model'] } });
  assert.ok(t.allow.includes('get_gate'), 'architect still gives it');
});

test('agents.design replaces the joined lists for a project or pack folder, never the notebook\'s', () => {
  const c = Agents.config('project', { design: { allow: ['read_model'], ask: ['mint_decision'] } });
  assert.deepEqual(c.allow, ['read_model', 'load_skill']);
  assert.deepEqual(c.ask, ['mint_decision']);
  assert.deepEqual(Agents.config('study', { design: { allow: ['read_model'] } }).allow, ['read_study', 'load_skill']);
});

test('load_skill is always available, and is not a write tool', () => {
  for (const sc of Agents.SCOPES) assert.equal(Policy.verdict(Agents.config(sc, { design: { allow: [], ask: [] } }), 'load_skill'), 'allow', sc);
  assert.equal(Policy.WRITE_TOOLS.includes('load_skill'), false);
});

test('instructions from design and the merged roles are appended to the prompt', () => {
  const c = Agents.config('project', { design: { instructions: 'D' }, grill: { instructions: 'G' }, tutor: { instructions: 'T' } });
  assert.deepEqual(c.extra.split('\n'), ['D', 'G', 'T']);
  assert.equal(Agents.config('project', {}).extra, '');
});

test('model: design first, then the old roles in a fixed order; the Analyst reads only its own', () => {
  assert.equal(Agents.modelOverride('project', {}), null);
  assert.deepEqual(Agents.modelOverride('project', { grill: { model: 'g' }, tutor: { model: 't' } }), { model: 'g', from: 'grill' });
  assert.deepEqual(Agents.modelOverride('project', { compose: { model: 'c' }, architect: { model: 'a' }, tutor: { model: 't' } }), { model: 'a', from: 'architect' });
  assert.deepEqual(Agents.modelOverride('project', { compose: { model: 'c' }, tutor: { model: 't' } }), { model: 't', from: 'tutor' });
  assert.deepEqual(Agents.modelOverride('project', { compose: { model: 'c' }, design: { model: 'd' } }), { model: 'd', from: 'design' });
  assert.deepEqual(Agents.modelOverride('ui', { catalogue: { model: 'k' }, tutor: { model: 't' } }), { model: 'k', from: 'catalogue' });
  assert.deepEqual(Agents.modelOverride('study', { researcher: { model: 'r' }, design: { model: 'd' } }), { model: 'r', from: 'researcher' });
  assert.deepEqual(Agents.modelOverride('analyst', { analyst: { model: 'x' }, design: { model: 'd' }, grill: { model: 'g' } }), { model: 'x', from: 'analyst' });
  assert.equal(Agents.modelOverride('analyst', { design: { model: 'd' } }), null);
  assert.equal(Agents.modelOverride('project', { design: { model: '  ' } }), null);
});

test('the ledger keeps role and system as strings that old rows already use', () => {
  assert.deepEqual(Agents.SCOPES.map(Agents.ledgerRole), ['design', 'design', 'researcher', 'analyst']);
  assert.deepEqual(Agents.SCOPES.map(Agents.system), ['S1', 'S1', 'S1', 'S4']);
});

test('the empty-chat starters are plain actions with no role names', () => {
  for (const sc of Agents.SCOPES) for (const view of [undefined, 'codemap']) {
    const l = Agents.starters(sc, view);
    assert.ok(l.length >= 3 && l.length <= 5, sc);
    assert.doesNotMatch(l.join(' '), /\b(Architect|Catalogue|Cataloguer|Composer|Tutor)\b/i, sc);
  }
});

test('every tool a scope can have is a tool agent.js defines', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
  const defined = new Set([...src.matchAll(/^  ([a-z_0-9]+): \{ d:/gm)].map(m => m[1]));
  assert.deepEqual(Agents.ALL_TOOLS.filter(t => !defined.has(t)), []);
  assert.doesNotMatch(src, /suggest_stage|setRole|openNextRole|roleFitsKind|#agRole|agRole/);
});

test('each conversation has its own ACP connection and session; nothing drops the other one', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require('node:path').join(__dirname, '../renderer/agent.js'), 'utf8');
  assert.match(src, /const connKey = \(key = AG\.agent, scope = agentScope\(\)\) => scope === 'analyst' \? `\$\{key\}#analyst` : key;/);
  const send = src.slice(src.indexOf('async function sendAcp'), src.indexOf('const ACP_STATUS'));
  assert.doesNotMatch(send, /acpDisconnect/, 'sending never drops a connection');
  assert.match(send, /key = connKey\(\)/);
  assert.match(send, /session = sess\(\)/);
  assert.doesNotMatch(src, /AG\.session/, 'the session id is per conversation (sess())');
  assert.match(src, /host\.acpCancel\(connKey\(\)\)/);
  assert.match(src, /const k = connKey\(\); host\.acpDisconnect\(k\)/, 'New chat drops only its own conversation');
  assert.match(src, /AG\.chats\[`\$\{base\}:\$\{Agents\.ledgerRole\(conn\.scope\)\}`\]/, 'a lost connection reports in its own chat');
  assert.match(src, /scope = \(AG\.conns\[key\] && AG\.conns\[key\]\.scope\)/, 'a write is judged by the scope of the connection it came in on');
  assert.match(fs.readFileSync(require('node:path').join(__dirname, '../main.js'), 'utf8'), /acpSpecs\(\)\[String\(key\)\.split\('#'\)\[0\]\]/, 'the agent spec is looked up by agent key');
});

test('the "Back to the design chat" button is wired into the panel click handler', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../renderer/agent.js'), 'utf8');
  assert.match(src, /e\.target\.closest\('[^']*\[data-agback\][^']*'\)/);
  assert.match(src, /if \(t\.dataset\.agback !== undefined\) return backToDesign\(\)/);
});
