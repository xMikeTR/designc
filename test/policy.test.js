const { test } = require('node:test');
const assert = require('node:assert/strict');
const Policy = require('../renderer/policy.js');

const cfg = (o = {}) => ({ allow: ['read_model'], ask: ['mint_decision'], deny: [], ...o });

test('verdict fails closed: deny beats ask beats allow, unlisted is deny', () => {
  assert.equal(Policy.verdict(cfg(), 'read_model'), 'allow');
  assert.equal(Policy.verdict(cfg(), 'mint_decision'), 'ask');
  assert.equal(Policy.verdict(cfg(), 'get_gate'), 'deny');
  assert.equal(Policy.verdict(cfg({ deny: ['read_model', 'mint_decision'] }), 'read_model'), 'deny');
  assert.equal(Policy.verdict(cfg({ deny: ['mint_decision'] }), 'mint_decision'), 'deny');
  assert.equal(Policy.verdict(cfg({ allow: ['read_model', 'get_gate'], ask: ['get_gate'] }), 'get_gate'), 'ask');
});

test('each scope may write only its own folders', () => {
  const may = (scope, rel) => (Policy.WRITE_PATHS[scope] || []).some(re => re.test(rel));
  assert.equal(may('project', 'model/workspace.dsl'), true);
  assert.equal(may('project', 'decisions/D-0001.yaml'), true);
  assert.equal(may('project', 'acceptance/AC-1.yaml'), true);
  assert.equal(may('project', 'proposals/P-0001.yaml'), false);
  assert.equal(may('ui', 'model/workspace.dsl'), false);
  assert.equal(may('study', 'model/workspace.dsl'), false);
  assert.equal(may('analyst', 'proposals/P-0001.yaml'), true);
  assert.equal(may('analyst', 'model/workspace.dsl'), false);
  assert.equal(may('nobody', 'model/workspace.dsl'), false);
  // the project agent's paths are exactly the union of the old architect, grill and compose paths, no more
  assert.deepEqual(Object.keys(Policy.WRITE_PATHS).sort(), ['analyst', 'project', 'study', 'ui']);
  assert.deepEqual(Policy.WRITE_PATHS.study, []);
});

test('a write tool never runs without asking, even when settings list it under allow', () => {
  for (const tool of Policy.WRITE_TOOLS) {
    assert.equal(Policy.verdict(cfg({ allow: [tool], ask: [] }), tool), 'ask', tool);
    assert.equal(Policy.verdict(cfg({ allow: [tool], ask: [], deny: [tool] }), tool), 'deny', tool);
    assert.equal(Policy.verdict(cfg({ allow: [], ask: [] }), tool), 'deny', tool);
  }
  assert.deepEqual(Policy.WRITE_TOOLS, ['propose_model_edit', 'mint_decision', 'write_check', 'set_check', 'move_check_to_model', 'propose_requirement_draft', 'mint_acceptance', 'mint_proposal', 'map_requirement', 'mint_test_scenarios', 'fill_repro_scenario', 'mint_quality_scenario', 'propose_parity_cover', 'group_reviews', 'draft_eval_task', 'add_source', 'add_finding', 'answer_question', 'mint_ui_spec', 'add_pack_component', 'add_pack_template', 'mint_ui_component', 'mint_ui_template', 'request_preview', 'propose_cause', 'record_model_gap', 'propose_preview_file', 'p_ai_draft', 'p_ai_verify', 'p_ai_guide', 'p_ai_save']);
});

const yaml = require('js-yaml');
const wv = (role, rel, content) => Policy.writeVerdict(role, rel, content, yaml.load);

test('writeVerdict: outside the registry, wrong folder and right folder', () => {
  assert.equal(wv('project', null, 'x').ok, false);
  assert.match(wv('project', null, 'x').error, /inside the registry/);
  assert.equal(wv('ui', 'model/workspace.dsl', 'workspace {}').ok, false);
  assert.match(wv('ui', 'model/workspace.dsl', 'workspace {}').error, /may not write model\/workspace\.dsl/);
  assert.deepEqual(wv('project', 'model/workspace.dsl', 'workspace {}'), { ok: true });
  assert.deepEqual(wv('project', 'decisions/a.yaml', 'id: a\nstatus: minted\n'), { ok: true });
});

test('writeVerdict: an agent cannot write a decision as bound or superseded, however it is spelled', () => {
  for (const status of ['bound', '"bound"', "'bound'", 'superseded', ' Bound ', '"SUPERSEDED"'])
    assert.match(wv('project', 'decisions/a.yaml', `id: a\nstatus: ${status}\n`).error || '', /human action/, status);
  assert.match(wv('project', 'decisions/a.yaml', '{ id: a, status: bound }').error || '', /human action/);
});

test('writeVerdict: a decision or proposal that is not a readable YAML mapping is refused', () => {
  assert.match(wv('project', 'decisions/a.yaml', 'id: [unclosed').error || '', /not valid YAML/);
  assert.match(wv('project', 'decisions/a.yaml', '- just a list').error || '', /not valid YAML/);
  assert.match(wv('analyst', 'proposals/a.yaml', 'id: [unclosed').error || '', /not valid YAML/);
  assert.deepEqual(wv('project', 'decisions/notes.md', 'status: bound'), { ok: false, error: 'Agents may only write .yaml files in decisions/.' });
});

const flagged = (paths, { approved = {}, own = {}, now = 100000 } = {}) =>
  Policy.unapprovedChanges(paths, { approved: new Map(Object.entries(approved)), ownAppends: new Map(Object.entries(own)), now });

test('unapprovedChanges: registry files changed without a recent approval are flagged', () => {
  assert.deepEqual(flagged(['model/workspace.dsl']), ['model/workspace.dsl']);
  assert.deepEqual(flagged(['model/workspace.dsl'], { approved: { 'model/workspace.dsl': 95000 } }), []);
  assert.deepEqual(flagged(['model/workspace.dsl'], { approved: { 'model/workspace.dsl': 91000 } }), ['model/workspace.dsl']);
  assert.deepEqual(flagged(['model', 'asbuilt/facts.json', 'telemetry/x.json']), [])
  assert.deepEqual(flagged(['designc.json']), ['designc.json']);
  assert.deepEqual(flagged(['designc.json'], { approved: { 'designc.json': 99000 } }), []);;
});

test('unapprovedChanges: a ledger file is flagged unless the app itself just appended to it', () => {
  assert.deepEqual(flagged(['ledger/checks.jsonl']), ['ledger/checks.jsonl']);
  assert.deepEqual(flagged(['ledger/checks.jsonl'], { own: { 'ledger/checks.jsonl': 95000 } }), []);
  assert.deepEqual(flagged(['ledger/checks.jsonl'], { own: { 'ledger/agents.jsonl': 95000 } }), ['ledger/checks.jsonl']);
  assert.deepEqual(flagged(['ledger/checks.jsonl'], { own: { 'ledger/checks.jsonl': 91000 } }), ['ledger/checks.jsonl']);
  assert.deepEqual(flagged(['ledger/checks.jsonl'], { approved: { 'ledger/checks.jsonl': 99000 } }), ['ledger/checks.jsonl']);
});

test('the tutor writes nothing: no write path, and a write tool it is not given is denied', () => {
  const yaml = require('js-yaml');
  for (const rel of ['model/workspace.dsl', 'decisions/x.yaml', 'proposals/x.yaml', 'factory/tasks/x.yaml'])
    assert.equal(Policy.writeVerdict('study', rel, 'id: x', yaml.load).ok, false, rel);
  const tutor = { allow: ['read_model', 'get_findings'], ask: [], deny: [] };
  for (const t of Policy.WRITE_TOOLS) assert.equal(Policy.verdict(tutor, t), 'deny', t);
});

test('checkProblem: a check written as a description is not a command', () => {
  for (const c of ['Model: user -> agent has d.idempotent = no', 'Test: with the MCP server stopped, a request fails', 'Telemetry: zero matches', 'ACS policy: a deny-listed read is denied'])
    assert.match(Policy.checkProblem(c), /description, not a command/, c);
  assert.match(Policy.checkProblem(''), /empty/);
  assert.match(Policy.checkProblem('   '), /empty/);
});

test('checkProblem: real commands and TODO placeholders pass', () => {
  for (const c of ['p check -tc tcOptimistic', './checks/playtest-clean.sh', 'echo hi: there', 'npm test -- --grep "Booking: writes"', 'FOO=1 make check', 'TODO command that proves it'])
    assert.equal(Policy.checkProblem(c), null, c);
});

test('writeVerdict: an agent decision whose check is a description is refused, naming it', () => {
  const doc = 'id: x\nstatus: minted\nchecks:\n  - "./ok.sh"\n  - "Model: agent is read-only"\n';
  const v = wv('project', 'decisions/x.yaml', doc);
  assert.equal(v.ok, false);
  assert.match(v.error, /Model: agent is read-only/);
  assert.match(v.error, /leave checks out/);
  assert.equal(wv('project', 'decisions/x.yaml', 'id: x\nstatus: minted\nchecks:\n  - "./ok.sh"\n  - "TODO write the playtest script"\n').ok, true);
});

test('the project agent may write acceptance criteria as yaml, and no other scope may', () => {
  const wv = (role, rel, text) => Policy.writeVerdict(role, rel, text, require('js-yaml').load);
  assert.deepEqual(wv('project', 'acceptance/AC-1.yaml', 'id: AC-1\nrequirement: R-1\n'), { ok: true });
  assert.equal(wv('project', 'acceptance/AC-1.md', 'x').ok, false);
  assert.equal(wv('project', 'acceptance/AC-1.yaml', '- a\n- b\n').ok, false);
  assert.match(wv('ui', 'acceptance/AC-1.yaml', 'id: x\n').error, /may not write acceptance/);
  assert.match(wv('study', 'acceptance/AC-1.yaml', 'id: x\n').error, /may not write acceptance/);
  assert.match(wv('analyst', 'acceptance/AC-1.yaml', 'id: x\n').error, /may not write acceptance/);
});

test('map_requirement and read_import_page are the project agent\'s only, and the write path list is unchanged', () => {
  const Agents = require('../renderer/agents.js');
  const cfgOf = scope => Agents.config(scope, {});
  for (const k of ['ui', 'study', 'analyst']) assert.equal([...cfgOf(k).allow, ...cfgOf(k).ask].some(t => /map_requirement|read_import_page/.test(t)), false, k);
  assert.ok(cfgOf('project').ask.includes('map_requirement'));
  assert.ok(cfgOf('project').allow.includes('read_import_page'));
  assert.equal(/requirements\//.test(JSON.stringify(Object.values(Policy.WRITE_PATHS).flat().map(String))), false);
});

test('read_parity is a read-only tool of the project agent only', () => {
  const Agents = require('../renderer/agents.js');
  const cfgOf = scope => Agents.config(scope, {});
  for (const k of ['ui', 'study', 'analyst']) assert.equal([...cfgOf(k).allow, ...cfgOf(k).ask].includes('read_parity'), false, k);
  assert.ok(cfgOf('project').allow.includes('read_parity'));
  assert.equal(cfgOf('project').ask.includes('read_parity'), false);
  assert.equal(Policy.WRITE_TOOLS.includes('read_parity'), false);
  assert.equal(/parity\//.test(JSON.stringify(Object.values(Policy.WRITE_PATHS).flat().map(String))), false);
});

test('the Researcher appends to study topics only through its approved tools; a raw write to study/ is refused', () => {
  const c = require('../renderer/agents.js').config('study', {});
  assert.deepEqual(c.ask, ['add_source', 'add_finding', 'answer_question']);
  assert.ok(c.allow.includes('read_study'));
  for (const t of ['add_source', 'add_finding', 'answer_question']) assert.equal(Policy.verdict(cfg({ allow: [t], ask: [] }), t), 'ask', t);
  assert.equal(wv('study', 'study/compiler-passes.yaml', 'id: compiler-passes\nstatus: settled\n').ok, false);
  for (const role of Object.keys(Policy.WRITE_PATHS)) assert.equal(wv(role, 'study/a.yaml', 'id: a\n').ok, false, role);
});

test('no role may write domain/: a pack is pinned by a person from its registry', () => {
  assert.equal(/domain\//.test(JSON.stringify(Object.values(Policy.WRITE_PATHS).flat().map(String))), false);
  for (const role of Object.keys(Policy.WRITE_PATHS)) assert.equal(wv(role, 'domain/fares.yaml', 'id: fares\n').ok, false, role);
});

test('checkFailHint names what the shell got wrong, not the decision', () => {
  assert.match(Policy.checkFailHint('./checks/in-process-only.sh', 1, 'win32'), /cmd\.exe.*"bash checks\/in-process-only\.sh"/);
  assert.match(Policy.checkFailHint('checks\\x.sh --fast', 9009, 'win32'), /"bash checks\\x\.sh"/);
  assert.match(Policy.checkFailHint('pcheck -tc t', 9009, 'win32'), /could not find the program "pcheck"/);
  assert.match(Policy.checkFailHint('pcheck -tc t', 127, 'linux'), /could not find the program "pcheck"/);
  assert.equal(Policy.checkFailHint('./checks/x.sh', 1, 'linux'), null);
  assert.equal(Policy.checkFailHint('bash checks/x.sh', 1, 'win32'), null);
});

test('readVerdict: ui/holdout/ is denied for every role, however the path is spelled', () => {
  for (const role of ['design', 'analyst', 'researcher', 'project', 'ui', 'study', null])
    for (const rel of ['ui/holdout/home.json', 'ui/holdout', './ui/holdout/home.json', 'ui\\holdout\\home.json', 'ui/specs/../holdout/home.json', 'UI/Holdout/home.json'])
      assert.deepEqual(Policy.readVerdict(role, rel), { ok: false, error: Policy.HOLDOUT_DENIED }, `${role} ${rel}`);
  assert.match(Policy.HOLDOUT_DENIED, /never shown to an agent stage; a person writes it/);
});

test('readVerdict: other registry paths stay readable', () => {
  for (const rel of ['ui/specs/home.json', 'ui/holdouts.json', 'ui/pack/tokens.json', 'decisions/a.yaml', 'model/workspace.dsl', null])
    assert.deepEqual(Policy.readVerdict('compose', rel), { ok: true }, String(rel));
});

test('readVerdict: designc.json agents settings cannot open the holdout', () => {
  // The verdict takes no settings, so no allow list can reach it.
  assert.equal(Policy.readVerdict.length, 2);
  assert.equal(Policy.verdict({ allow: ['read_registry_file'], ask: [], deny: [] }, 'read_registry_file'), 'allow');
  assert.equal(Policy.readVerdict('architect', 'ui/holdout/x.json').ok, false);
});

test('unapprovedChanges: a change under ui/ is flagged unless a write was approved', () => {
  assert.deepEqual(flagged(['ui/specs/home.json']), ['ui/specs/home.json']);
  assert.deepEqual(flagged(['ui/components/button.json'], { approved: { 'ui/components/button.json': 95000 } }), []);
});

test('writeVerdict: holdout on an acceptance case is the person\'s, an agent write with it is refused', () => {
  const doc = h => `id: AC-1\nrequirement: R-1\nelement: x\nstates: [ready]\ncases:\n  - { state: ready, given: a, then: b${h} }\n`;
  assert.deepEqual(wv('project', 'acceptance/AC-1.yaml', doc('')), { ok: true });
  for (const h of [', holdout: true', ', holdout: false'])
    assert.match(wv('project', 'acceptance/AC-1.yaml', doc(h)).error || '', /holdout is set by the person binding the criterion; leave it out/, h);
});

test('the project agent and the pack agent write only their own ui/ files; none writes the pack, the previews or the holdout', () => {
  const may = (scope, rel) => (Policy.WRITE_PATHS[scope] || []).some(re => re.test(rel));
  assert.equal(may('project', 'ui/specs/home.json'), true);
  assert.equal(may('project', 'ui/specs/Home.json'), false);
  assert.equal(may('project', 'ui/specs/a/b.json'), false);
  assert.equal(may('project', 'ui/components/Button.json'), false);
  assert.equal(may('ui', 'ui/components/Button.json'), true);
  assert.equal(may('ui', 'ui/templates/list-detail.json'), true);
  assert.equal(may('ui', 'ui/specs/home.json'), false);
  // D8: a legacy spec draft lives in ui/legacy/ and only the project agent writes it
  assert.equal(may('project', 'ui/legacy/tags.json'), true);
  assert.equal(may('project', 'ui/legacy/Tags.json'), false);
  assert.equal(may('project', 'ui/legacy/a/b.json'), false);
  for (const scope of ['ui', 'study', 'analyst']) assert.equal(may(scope, 'ui/legacy/tags.json'), false, scope);
  for (const scope of ['project', 'ui', 'study', 'analyst'])
    for (const rel of ['ui/pack/components/Button.json', 'ui/previews/home/a.png', 'ui/holdout/home.json', 'ui/holdout/x.json']) assert.equal(may(scope, rel), false, `${scope} ${rel}`);
});

test('writeVerdict: a ui/ file an agent writes must be JSON and minted, never bound', () => {
  const doc = o => JSON.stringify({ screen: 'home', status: 'minted', ...o });
  assert.deepEqual(wv('project', 'ui/specs/home.json', doc({})), { ok: true });
  assert.match(wv('project', 'ui/specs/home.json', doc({ status: 'bound' })).error, /minted/);
  assert.match(wv('project', 'ui/specs/home.json', doc({ status: undefined })).error, /minted/);
  assert.deepEqual(wv('project', 'ui/legacy/home.json', doc({})), { ok: true });
  assert.match(wv('project', 'ui/legacy/home.json', doc({ status: 'bound' })).error, /minted/);
  assert.match(wv('ui', 'ui/legacy/home.json', doc({})).error, /may not write/);
  assert.match(wv('project', 'ui/specs/home.json', '{').error, /JSON/);
  assert.match(wv('project', 'ui/specs/home.json', '[]').error, /JSON/);
  assert.deepEqual(wv('ui', 'ui/components/Button.json', doc({})), { ok: true });
  assert.match(wv('ui', 'ui/components/Button.json', doc({ status: 'bound' })).error, /minted/);
  assert.match(wv('ui', 'ui/specs/home.json', doc({})).error, /may not write/);
  assert.match(wv('project', 'ui/holdout/home.json', doc({})).error, /may not write/);
});

test('ui mint tools ask even when listed under allow', () => {
  for (const t of ['mint_ui_spec', 'mint_ui_component', 'mint_ui_template', 'request_preview'])
    assert.equal(Policy.verdict({ allow: [t], ask: [], deny: [] }, t), 'ask', t);
});

test('D7 part 2: get_system3 is a read tool for the Analyst only; the Analyst still writes only proposals/ and factory/tasks/', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
  const Agents = require('../renderer/agents.js');
  assert.ok(Agents.config('analyst', {}).allow.includes('get_system3'));
  for (const k of ['project', 'ui', 'study']) assert.equal(/get_system3/.test(JSON.stringify(Agents.config(k, {}))), false, k);
  assert.equal(Policy.WRITE_TOOLS.includes('get_system3'), false);
  assert.ok(require('../renderer/agents.js').config('analyst', {}).ask.includes('mint_proposal'));
  assert.match(src, /mint_proposal:[^\n]*'catalogue gap'/);
  assert.deepEqual(Policy.WRITE_PATHS.analyst.map(String), ['/^proposals\\//', '/^factory\\/tasks\\//']);
  const may = rel => Policy.WRITE_PATHS.analyst.some(re => re.test(rel));
  for (const rel of ['ui/pack/components/DataTable.json', 'ui/components/DataTable.json', 'ui/specs/home.json', 'ui/holdout/home.json', '../acme-ui-registry/ui/components/DataTable.json', 'ledger/designc.jsonl']) assert.equal(may(rel), false, rel);
  assert.equal(may('proposals/catalogue-gap.yaml'), true);
  assert.equal(Policy.readVerdict('analyst', 'ui/holdout/home.json').ok, false, 'holdout stays sealed');
});

test('writeVerdict: no role writes test-scenarios/ through the file API; only the mint card (a person approves it) and the person\'s Bind do (B1)', () => {
  for (const role of [...Object.keys(Policy.WRITE_PATHS), 'builtin']) {
    for (const rel of ['test-scenarios/ORD-1-ts-01.yaml', 'test-scenarios/new.yaml'])
      assert.equal(Policy.writeVerdict(role, rel, 'id: x\nstatus: bound\n', yaml.load).ok, false, `${role} ${rel}`);
  }
  assert.ok(Policy.WRITE_TOOLS.includes('mint_test_scenarios'), 'the card is a write tool, so it asks the person');
});

test('L4: an approved edit permission names the files it approves; other kinds approve nothing', () => {
  const root = 'C:\\reg\\proj';
  assert.deepEqual(Policy.permissionPaths({ kind: 'edit', locations: [{ path: '/r/p/model/a.dsl' }], rawInput: { file_path: '/r/p/model/a.dsl' } }, '/r/p'), ['model/a.dsl']);
  assert.deepEqual(Policy.permissionPaths({ kind: 'edit', rawInput: { file_path: 'C:\\REG\\proj\\decisions\\d.yaml' } }, root), ['decisions/d.yaml']);
  assert.deepEqual(Policy.permissionPaths({ kind: 'edit', rawInput: { path: 'work/x.yaml' } }, '/r/p'), ['work/x.yaml']);
  assert.deepEqual(Policy.permissionPaths({ kind: 'edit', rawInput: { file_path: '/elsewhere/x.yaml' } }, '/r/p'), []);
  assert.deepEqual(Policy.permissionPaths({ kind: 'execute', rawInput: { path: 'a.yaml' } }, '/r/p'), []);
});
test('L4: approved edit -> no flag; declined (never stamped) -> flag; duplicate path -> one line; .designc ignored', () => {
  const now = 100000, root = '/r/p';
  const approved = new Map();
  for (const p of Policy.permissionPaths({ kind: 'edit', locations: [{ path: '/r/p/model/a.dsl' }] }, root)) approved.set(p, now - 20000 + Policy.APPROVAL_LEAD_MS);
  const un = paths => Policy.unapprovedChanges(paths, { approved, ownAppends: new Map(), now });
  assert.deepEqual(un(['model/a.dsl']), []);
  assert.deepEqual(un(['model/b.dsl', '.designc/cache.json']), ['model/b.dsl']);
  const seen = new Set();
  assert.deepEqual(Policy.newlyFlagged(un(['model/b.dsl']), seen), ['model/b.dsl']);
  assert.deepEqual(Policy.newlyFlagged(un(['model/b.dsl']), seen), []);
});
