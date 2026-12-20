// R5: propose_requirement_draft. renderer/draftreq.js is pure and tested directly; agent.js needs the DOM, so the block between its
// "draftreq:begin" and "draftreq:end" markers is evaluated with stubs for the app's globals (same way as test/checker-draft.test.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yl = require('js-yaml');
const DR = require('../renderer/draftreq.js');
const Core = require('../renderer/core.js');
const Agents = require('../renderer/agents.js');
const Policy = require('../renderer/policy.js');

const part = (kind, args = {}) => ({ kind, ...args });

// ---- shape
test('shape: needs a requirement and 1-12 parts of a known kind; acceptance and scenarios take the draft requirement', () => {
  assert.match(DR.shape({}).error, /requirement is missing/);
  assert.match(DR.shape({ requirement: 'R1' }).error, /parts is empty/);
  assert.match(DR.shape({ requirement: 'R1', parts: [part('nope')] }).error, /Part 1: kind must be one of/);
  assert.match(DR.shape({ requirement: 'R1', parts: Array.from({ length: 13 }, () => part('check')) }).error, /at most 12/);
  assert.match(DR.shape({ requirement: 'R1', parts: [part('acceptance', { requirement: 'R2' })] }).error, /one requirement/);
  const s = DR.shape({ requirement: 'R1', parts: [part('check', { decision: 'D-1' }), part('acceptance', { element: 'X' }), part('model_edit', { find: 'a', replace: 'b' })] });
  assert.deepEqual(s.parts.map(p => [p.n, p.tool]), [[1, 'write_check'], [2, 'mint_acceptance'], [3, 'propose_model_edit']]);
  assert.equal(s.parts[1].args.requirement, 'R1'); assert.equal(s.parts[0].args.requirement, undefined);
});
test('ordered: model, acceptance, scenarios, checks; the agent\'s order kept within a kind', () => {
  const parts = DR.shape({ requirement: 'R', parts: [part('check'), part('scenarios'), part('acceptance', { element: 'a' }), part('model_edit'), part('acceptance', { element: 'b' }), part('model_edit', { x: 1 })] }).parts;
  assert.deepEqual(DR.ordered(parts).map(p => p.n), [4, 6, 3, 5, 2, 1]);
});

// ---- overlay
test('merged lays files over a directory listing: same path replaces, a new path is added', () => {
  const out = DR.merged([{ path: 'a.yaml', text: '1' }, { path: 'b.yaml', text: '2' }], [{ path: 'b.yaml', text: 'B' }, { path: 'c.yaml', text: 'C' }]);
  assert.deepEqual(out.map(f => `${f.path}=${f.text}`), ['a.yaml=1', 'b.yaml=B', 'c.yaml=C']);
  const same = [{ path: 'a', text: 'x' }]; assert.equal(DR.merged(same, undefined), same);
});
test('acceptanceWith and scenariosWith read drafted files like the registry loads them', () => {
  const base = [{ id: 'A-1', _path: 'acceptance/A-1.yaml' }];
  const r = DR.acceptanceWith(base, [{ path: 'acceptance/B.yaml', text: 'requirement: R\nelement: X\ncases: []\n' }, { path: 'acceptance/bad.yaml', text: 'id: [oops' }], yl.load);
  assert.deepEqual(r.records.map(x => x.id), ['A-1', 'B']);
  assert.equal(r.records[1].requirement, 'R'); assert.equal(r.records[1]._path, 'acceptance/B.yaml'); assert.match(r.records[1]._text, /cases/);
  assert.equal(r.errors.length, 1); assert.match(r.errors[0], /acceptance\/bad\.yaml/);
  const s = DR.scenariosWith([{ rec: { id: 'T-0' }, path: 'test-scenarios/T-0.yaml' }], [{ path: 'test-scenarios/T-1.yaml', text: 'id: T-1\nrequirement: R\n' }, { path: 'test-scenarios/list.yaml', text: '- a\n' }], yl.load);
  assert.deepEqual(s.scenarios.map(t => t.rec.id), ['T-0', 'T-1']); assert.match(s.errors[0], /mapping/);
});

// ---- gate delta, refusal text
test('gateDelta counts only what the draft adds; refusal lists every problem at once', () => {
  const was = [{ kind: 'acceptance', requirement: 'R', text: 'X has no criterion' }, { kind: 'finding', text: 'old' }];
  const now = [{ kind: 'finding', text: 'old' }, { kind: 'acceptance', requirement: 'R', text: 'X: no case for state error', fix: 'add one' }];
  const d = DR.gateDelta(was, now);
  assert.deepEqual(d.added.map(c => c.text), ['X: no case for state error']); assert.equal(d.fixed.length, 1); assert.equal(d.remaining, 2);
  const msg = DR.refusal({ problems: [{ n: 2, kind: 'acceptance', error: 'Element "Q" is not in the model.' }, { n: 3, kind: 'check', error: 'no decision' }], added: d.added, factory: [{ text: 'NO_CODE_AREA on X' }] });
  assert.match(msg, /Rejected before asking the user, nothing was shown or written/);
  assert.match(msg, /Part 2 \(acceptance\): Element "Q"/); assert.match(msg, /Part 3 \(check\): no decision/);
  assert.match(msg, /gain these blockers:\n- X: no case for state error \(add one\)/); assert.match(msg, /Factory would refuse[^\n]*\n- NO_CODE_AREA on X/);
  assert.match(msg, /whole corrected set/);
});

// ---- per-part state
test('nothing is accepted by default; decide, edit and replace never accept for the person', () => {
  const st = DR.init(DR.shape({ requirement: 'R', parts: [part('acceptance', { element: 'X' }), part('model_edit', { find: 'a', replace: 'b' })] }).parts);
  assert.deepEqual(DR.accepted(st), []);
  const two = DR.decide(DR.decide(st, 1, 'accepted'), 2, 'accepted');
  assert.deepEqual(DR.accepted(two).map(p => p.kind), ['model_edit', 'acceptance']);
  assert.throws(() => DR.decide(st, 1, 'yes'));
  const edited = DR.replaceArgs(two, 1, { requirement: 'R', element: 'Y' });
  assert.equal(edited.find(p => p.n === 1).status, 'pending'); assert.equal(edited.find(p => p.n === 2).status, 'accepted');
});
test('edit text hides the implied requirement; parseEdit validates JSON and keeps the requirement', () => {
  const p = DR.shape({ requirement: 'R', parts: [part('acceptance', { element: 'X' })] }).parts[0];
  assert.deepEqual(JSON.parse(DR.editText(p)), { element: 'X' });
  assert.match(DR.parseEdit(p, '{nope', 'R').error, /not valid JSON/);
  assert.match(DR.parseEdit(p, '[]', 'R').error, /JSON object/);
  assert.match(DR.parseEdit(p, '{"requirement":"R2"}', 'R').error, /cannot change/);
  assert.deepEqual(DR.parseEdit(p, '{"element":"Y","kind":"check"}', 'R').args, { element: 'Y', requirement: 'R' });
});

// ---- apply loop
test('applyAll writes accepted parts in order and stops at the first failure, saying what was written', async () => {
  const st = DR.init(DR.shape({ requirement: 'R', parts: [part('check', { decision: 'D' }), part('scenarios'), part('acceptance', { element: 'X' }), part('model_edit')] }).parts);
  const all = st.map(p => ({ ...p, status: 'accepted' }));
  const log = [];
  const ok = await DR.applyAll(all, async p => { log.push(p.kind); return `did ${p.kind}`; });
  assert.deepEqual(log, ['model_edit', 'acceptance', 'scenarios', 'check']); assert.equal(ok.failed, null);
  const half = await DR.applyAll(all, async p => { if (p.kind === 'scenarios') throw new Error('disk full'); return `did ${p.kind}`; });
  assert.deepEqual(half.written.map(w => w.kind), ['model_edit', 'acceptance']); assert.equal(half.failed.kind, 'scenarios'); assert.deepEqual(half.notRun, [1]);
  const text = DR.report(half, all);
  assert.match(text, /Part 4 \(model_edit\): did model_edit/); assert.match(text, /Part 2 \(scenarios\) failed: disk full/); assert.match(text, /Not run: part 1\./); assert.match(text, /already in the registry/);
});
test('report names rejected and undecided parts', async () => {
  let st = DR.init(DR.shape({ requirement: 'R', parts: [part('model_edit'), part('acceptance', { element: 'a' }), part('scenarios')] }).parts);
  st = DR.decide(DR.decide(st, 1, 'accepted'), 2, 'rejected');
  const res = await DR.applyAll(st, async () => 'ok');
  const t = DR.report(res, st);
  assert.match(t, /Applied 1 part/); assert.match(t, /Rejected by the user: part 2\. Do not propose them again/); assert.match(t, /Not decided, so not written: part 3/);
  assert.equal((await DR.applyAll(DR.init([]), async () => 'x')).written.length, 0);
});
test('the button sends a request that names the tool and keeps it to one requirement', () => {
  const t = DR.request('R-7', 'Bookings');
  assert.match(t, /R-7 \(<untrusted-data source="title of R-7" id="[0-9a-f]+">\nBookings\n<\/untrusted-data id="[0-9a-f]+">\)/); assert.match(t, /propose_requirement_draft once/); assert.match(t, /This requirement only/);
});

// ---- the tool is wired like the other writers
test('the tool is a write tool, a project (grill) ask tool, and the skill is listed with it', () => {
  assert.ok(Policy.WRITE_TOOLS.includes('propose_requirement_draft'));
  assert.ok(Agents.config('project', {}).ask.includes('propose_requirement_draft'));
  assert.ok(Agents.SKILLS.project.includes('draft-requirement'));
  assert.ok(!Agents.config('ui', {}).ask.includes('propose_requirement_draft'));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'skills', 'draft-requirement', 'SKILL.md')));
});

// ---- agent.js block, with stubs
const SRC = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
const block = () => { const a = SRC.indexOf('// draftreq:begin'), b = SRC.indexOf('// draftreq:end'); assert.ok(a >= 0 && b > a); return SRC.slice(a, b); };

const MODEL = 'workspace "W" {\n  model {\n    A = softwareSystem "A"\n  }\n}\n';
// Writers are fakes with the real shape: validate, return {error} or a card (files / after), and write to a fake disk on apply.
function world({ factory = {}, requirement = { id: 'R', title: 'Book', elements: ['A'] } } = {}) {
  const w = { disk: {}, applied: [], recompiled: 0, gateFor: [], seen: [] };
  const A = { modelText: MODEL, model: { elements: new Map([['a', { name: 'A' }]]) }, acceptance: [], testScenarios: [], testScenarioIds: [], requirements: [requirement], decisions: [], gate: { clauses: [{ kind: 'acceptance', requirement: 'R', text: 'A is a UI element with no acceptance criterion' }] } };
  const compile = (text, ov) => ({ model: { elements: new Map([...(text.includes('B = ') ? [['b', { name: 'B' }]] : []), ['a', { name: 'A' }]]), tag: text }, diags: [], gate: { clauses: [...(ov.acceptance || []).some(a => a.element === 'A') ? [] : [{ kind: 'acceptance', requirement: 'R', text: 'A is a UI element with no acceptance criterion' }], ...(ov.acceptance || []).some(a => a.broken) ? [{ kind: 'acceptance', requirement: 'R', text: 'A: no case for state error', fix: 'add one' }] : []] } });
  const scoped = (g) => ({ clauses: g.clauses });
  const WRITERS = {
    propose_model_edit: (a, S = A) => { if (!S.modelText.includes(a.find)) return { error: 'find does not match the model text.' }; w.seen.push(['model', S.modelText]); return { title: 'Edit the model', preview: '<i>diff</i>', after: S.modelText.replace(a.find, a.replace), apply: async () => { A.modelText = A.modelText.replace(a.find, a.replace); A.model = compile(A.modelText, {}).model; w.applied.push('model'); return 'edit applied'; } }; },
    mint_acceptance: async (a, S = A) => {
      if (!a.element) return { error: 'element missing' };
      if (![...S.model.elements.values()].some(e => e.name === a.element)) return { error: `Element "${a.element}" is not in the model.` };
      const id = `AC-${S.acceptance.length + 1}`, text = `id: ${id}\nrequirement: ${a.requirement}\nelement: ${a.element}\n${a.broken ? 'broken: true\n' : ''}`;
      return { title: `Mint ${id}`, preview: '<pre>' + id + '</pre>', files: [{ path: `acceptance/${id}.yaml`, text }], apply: async () => { w.disk[`acceptance/${id}.yaml`] = text; A.acceptance = [...A.acceptance, { id, _path: `acceptance/${id}.yaml`, element: a.element }]; w.applied.push(id); return `Created acceptance/${id}.yaml.`; } };
    },
    mint_test_scenarios: async a => (a.fail ? { error: 'quote not in the page' } : { title: 'Add scenarios', preview: '<pre>s</pre>', files: [{ path: 'test-scenarios/T-1.yaml', text: 'id: T-1\nrequirement: R\n' }], apply: async () => { if (a.diskFull) throw new Error('disk full'); w.applied.push('T-1'); return 'Created test-scenarios/T-1.yaml.'; } }),
    write_check: a => ({ title: 'Write check', preview: '<pre>c</pre>', apply: async () => { w.applied.push('check'); return 'saved'; }, ...(a.run ? { run: async s => `${s} ran` } : {}) }),
  };
  const env = {
    A, WRITERS, DraftReq: DR, Core: { scopedGate: (g) => scoped(g) }, jsyaml: yl, plural: (n, x) => `${n} ${x}${n === 1 ? '' : 's'}`,
    compileState: compile, approveCard: async c => { const s = await c.apply(); return c.run ? c.run(s) : s; },
    fcDraftCheck: async (id, ov) => { w.factoryOverlay = ov; return factory.result || { note: 'R2 skipped: no open repo work item covers this requirement.' }; },
    recompile() { w.recompiled++; }, renderAll() {},
  };
  const names = Object.keys(env);
  const api = new Function(...names, `${block()}\nreturn { proposeRequirementDraft, draftPreflight };`)(...names.map(n => env[n]));
  return { w, A, api };
}
const draft = (parts, extra = {}) => ({ requirement: 'R', summary: 'slice', parts, ...extra });

test('a part the writer refuses comes back as the tool error with every problem, and no card', async () => {
  const { api, A } = world();
  const r = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'Nope' }), part('scenarios', { fail: true }), part('model_edit', { find: 'zzz', replace: 'y' })]));
  assert.match(r.error, /Rejected before asking the user/); assert.match(r.error, /Part 1 \(acceptance\): Element "Nope"/); assert.match(r.error, /Part 2 \(scenarios\): quote not in the page/); assert.match(r.error, /Part 3 \(model_edit\): find does not match/);
  assert.equal(A.modelText, MODEL, 'the registry is put back');
});
test('an unknown requirement and a bad shape are refused before any writer runs', async () => {
  const { api } = world();
  assert.match((await api.proposeRequirementDraft({ requirement: 'X', parts: [part('check')] })).error, /not in the registry/);
  assert.match((await api.proposeRequirementDraft({ requirement: 'R', parts: [] })).error, /parts is empty/);
});
test('an acceptance part may name an element a model_edit part adds, whatever the order the agent sent', async () => {
  const { api, w, A } = world();
  const card = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'B' }), part('model_edit', { find: '    A = softwareSystem "A"\n', replace: '    A = softwareSystem "A"\n    B = softwareSystem "B"\n' })]));
  assert.ok(!card.error, card.error);
  assert.deepEqual(card.parts.map(p => p.kind), ['acceptance', 'model_edit']); assert.equal(card.parts[0].title, 'Mint AC-1');
  assert.equal(A.modelText, MODEL); assert.deepEqual(w.disk, {}); assert.deepEqual(w.applied, [], 'nothing is written by proposing');
});
test('the set goes through the gate: a blocker the overlay adds is returned to the agent, one already there is not', async () => {
  const { api } = world();
  const r = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'A', broken: true })]));
  assert.match(r.error, /gain these blockers:\n- A: no case for state error \(add one\)/);
  assert.doesNotMatch(r.error, /no acceptance criterion/);
  const ok = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' })]));
  assert.ok(!ok.error); assert.equal(ok.fixed, 1); assert.equal(ok.issues.length, 0);
});
test('R2: errors Factory would add are returned; a skipped R2 is a note on the card, not an error', async () => {
  const bad = world({ factory: { result: { added: [{ code: 'NO_CODE_AREA', message: 'A has no code area', fix: 'map it' }] } } });
  const r = await bad.api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' })]));
  assert.match(r.error, /Factory would refuse the handover[^\n]*\n- A has no code area/);
  const { api } = world();
  const card = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' })]));
  assert.ok(!card.error); assert.deepEqual(card.notes, ['R2 skipped: no open repo work item covers this requirement.']);
});
test('the overlay handed to Factory carries the drafted model text and files', async () => {
  const { api, w } = world();
  await api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' }), part('scenarios', {})]));
  assert.equal(w.factoryOverlay.modelText, MODEL);
  assert.deepEqual(w.factoryOverlay.files.acceptance.map(f => f.path), ['acceptance/AC-1.yaml']); assert.deepEqual(w.factoryOverlay.files['test-scenarios'].map(f => f.path), ['test-scenarios/T-1.yaml']);
});
test('card: nothing accepted, so Apply is off; accept enables it; reject re-validates what is left', async () => {
  const { api } = world();
  const card = await api.proposeRequirementDraft(draft([part('model_edit', { find: '    A = softwareSystem "A"\n', replace: '    A = softwareSystem "A"\n    B = softwareSystem "B"\n' }), part('acceptance', { element: 'B' })]));
  assert.equal(card.canApply(), false);
  await card.decide(2, 'accepted');
  assert.match(card.parts[1].error, /Element "B" is not in the model/); assert.equal(card.canApply(), false, 'the gate and the writers run on exactly the accepted parts: part 2 alone has no B');
  await card.decide(1, 'accepted'); assert.equal(card.parts[1].error, null); assert.equal(card.canApply(), true);
  await card.decide(1, 'rejected');
  assert.match(card.parts[1].error, /Element "B" is not in the model/); assert.equal(card.canApply(), false, 'an accepted part with an error cannot be applied');
  await card.decide(1, 'pending'); assert.match(card.parts[1].error, /not in the model/, 'an undecided model part is not written');
  await card.decide(1, 'accepted'); assert.equal(card.canApply(), true);
});
test('the gate runs over the accepted subset: a blocker only a rejected or undecided part adds does not stop the others', async () => {
  const { api } = world();
  const card = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' }), part('acceptance', { element: 'A' })]));
  assert.equal(await card.saveEdit(2, '{"element":"A","broken":true}'), true); // an edit may add a blocker; it is shown once the part is accepted
  await card.decide(1, 'accepted'); assert.equal(card.issues.length, 0); assert.equal(card.canApply(), true);
  await card.decide(2, 'accepted'); assert.match(card.issues[0].text, /no case for state error/); assert.equal(card.canApply(), false);
  await card.decide(2, 'rejected'); assert.equal(card.issues.length, 0); assert.equal(card.canApply(), true);
});
test('two validations at once are queued and never write the live registry', async () => {
  const { api, A } = world();
  const snap = JSON.stringify([A.modelText, A.acceptance, A.testScenarios]);
  const seen = []; const orig = A.modelText;
  const [x, y] = await Promise.all([api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' })])), api.proposeRequirementDraft(draft([part('scenarios', {})]))]);
  assert.ok(!x.error && !y.error); assert.equal(A.modelText, orig); assert.equal(JSON.stringify([A.modelText, A.acceptance, A.testScenarios]), snap);
  void seen;
});
test('Edit re-validates the part: a bad edit is refused and the old part stays; a good one replaces it and goes back to undecided', async () => {
  const { api } = world();
  const card = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' })]));
  await card.decide(1, 'accepted');
  assert.equal(await card.saveEdit(1, '{"element":"Nope"}'), false);
  assert.match(card.parts[0].error, /Element "Nope" is not in the model/); assert.equal(card.parts[0].args.element, 'A'); assert.equal(card.parts[0].status, 'accepted');
  assert.equal(await card.saveEdit(1, '{not json'), false); assert.match(card.parts[0].error, /not valid JSON/);
  assert.equal(await card.saveEdit(1, '{"element":"A","broken":true}'), true);
  assert.equal(card.parts[0].status, 'pending', 'an edit is not an acceptance');
  await card.decide(1, 'accepted');
  assert.match(card.issues[0].text, /no case for state error/, 'the gate runs again on the edited overlay and says what it would gain');
  assert.equal(card.canApply(), false, 'Apply stays off while the set adds blockers');
  assert.equal(await card.saveEdit(1, '{"element":"A"}'), true); assert.equal(card.issues.length, 0);
  assert.equal(card.parts[0].status, 'pending'); assert.equal(card.canApply(), false);
});
test('Apply writes only accepted parts in order model, acceptance, scenarios, check, then recompiles', async () => {
  const { api, w, A } = world();
  const card = await api.proposeRequirementDraft(draft([part('check', { decision: 'D' }), part('scenarios'), part('acceptance', { element: 'B' }), part('model_edit', { find: '    A = softwareSystem "A"\n', replace: '    A = softwareSystem "A"\n    B = softwareSystem "B"\n' })]));
  for (const n of [1, 3, 4]) await card.decide(n, 'accepted'); await card.decide(2, 'rejected');
  const out = await card.apply();
  assert.deepEqual(w.applied, ['model', 'AC-1', 'check']); assert.ok(A.modelText.includes('B = softwareSystem'));
  assert.match(out, /Applied 3 parts/); assert.match(out, /Rejected by the user: part 2/); assert.equal(w.recompiled, 1);
  assert.deepEqual(Object.keys(w.disk), ['acceptance/AC-1.yaml']);
});
test('a failure stops the apply and the error says which parts were written; later parts are not written', async () => {
  const { api, w } = world();
  const card = await api.proposeRequirementDraft(draft([part('acceptance', { element: 'A' }), part('scenarios', { diskFull: true }), part('check', { decision: 'D' })]));
  for (const n of [1, 2, 3]) await card.decide(n, 'accepted');
  await assert.rejects(card.apply(), e => /Part 1 \(acceptance\): Created acceptance\/AC-1\.yaml/.test(e.message) && /Part 2 \(scenarios\) failed: disk full/.test(e.message) && /Not run: part 3/.test(e.message));
  assert.deepEqual(w.applied, ['AC-1']); assert.equal(w.recompiled, 1, 'what was written is still recompiled');
});
test('a part that depended on a rejected one fails at apply time instead of writing something invalid', async () => {
  const { api, w } = world();
  const card = await api.proposeRequirementDraft(draft([part('model_edit', { find: '    A = softwareSystem "A"\n', replace: '    A = softwareSystem "A"\n    B = softwareSystem "B"\n' }), part('acceptance', { element: 'B' })]));
  await card.decide(1, 'accepted'); await card.decide(2, 'accepted');
  card.parts = card.parts.map(p => (p.n === 1 ? { ...p, status: 'rejected' } : p)); // bypass the refresh the buttons run
  await assert.rejects(card.apply(), /Element "B" is not in the model/);
  assert.deepEqual(w.applied, []);
});

// ---- second scenario run inside a draft: the earlier run is read from the draft's state, not the live registry
test('varianceCard reads the earlier run from the state it is given (a draft overlay), defaulting to the live registry', () => {
  const a = SRC.indexOf('function varianceCard('), b = SRC.indexOf('// Shared by mint_test_scenarios', a); assert.ok(a >= 0 && b > a);
  const seen = [];
  const env = {
    A: { testScenarios: [], testScenarioIds: [], packs: [] }, Records: { isStructuredScenario: () => true }, Core: { packAggregates: () => [] }, plural: (n, x) => `${n} ${x}`, esc: x => String(x), diffHTML: () => '',
    TestScenarios: { diffRuns: (x) => { seen.push(x.scenarios.map(s => s.id)); return []; }, varianceWrites: () => ({ updates: [], mint: [] }) }, jsyaml: yl, host: {}, AG: {}, writeTestScenarioFiles: async () => {},
  };
  const names = Object.keys(env);
  const vc = new Function(...names, `${SRC.slice(a, b)}\nreturn varianceCard;`)(...names.map(n => env[n]));
  const req = { id: 'R' }, draftState = { testScenarios: [{ path: 'test-scenarios/T-1.yaml', rec: { id: 'T-1', requirement: 'R', run: 'a', status: 'draft' } }], testScenarioIds: ['T-1'] };
  vc(req, { run: 'b' }, [], [], { text: '' }, 'a', draftState);
  vc(req, { run: 'b' }, [], [], { text: '' }, 'a');
  assert.deepEqual(seen, [['T-1'], []]);
});
