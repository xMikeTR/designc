// behaviour/ is read recursively (behaviour/generated/<slug>/PSrc/X.p), each .pproj is its own project, and the P tools that depend on that
// (p_ai_verify, p_ai_save, the gate, PObserve) see generated files. Uses the real file layout on disk, not hand-built maps.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Paths = require('../paths.js');
const GateInputs = require('../renderer/gate-inputs.js');
const Headless = require('../headless/index.js');
const PModel = require('../renderer/pmodel.js');
const PRun = require('../renderer/prun.js');
const PGate = require('../renderer/pgate.js');
const PGen = require('../renderer/pgen.js');
const PObserve = require('../renderer/pobserve.js');
const PAiDraft = require('../renderer/peasyai.js');
const Core = require('../renderer/core.js');
const { main } = require('../scripts/designc-core.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'beh-nested-'));
const put = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const REG = path.join(__dirname, '..', 'demo', 'fares-e2e', 'registry');

// ---------------------------------------------------------------- listing
test('treeFiles: nested files, own files before subfolders, build/output/hidden folders skipped, paths with /', () => {
  const d = tmp();
  put(d, 'behaviour/b.p', ''); put(d, 'behaviour/a.p', ''); put(d, 'behaviour/x.pproj', ''); put(d, 'behaviour/notes.md', '');
  put(d, 'behaviour/generated/orders/PSrc/Orders.p', ''); put(d, 'behaviour/generated/orders/Orders.pproj', '');
  for (const skip of ['PGenerated', 'PCheckerOutput', 'POutput', 'bin', 'obj', '.hidden']) put(d, `behaviour/generated/orders/${skip}/Junk.p`, '');
  assert.deepEqual(Paths.treeFiles(d, 'behaviour', ['.p', '.pproj']), ['behaviour/a.p', 'behaviour/b.p', 'behaviour/x.pproj',
    'behaviour/generated/orders/Orders.pproj', 'behaviour/generated/orders/PSrc/Orders.p']);
  assert.deepEqual(Paths.treeFiles(d, 'nothing-here', ['.p']), []);
  fs.rmSync(d, { recursive: true, force: true });
});

test('treeFiles never leads out of the folder through a symlink', () => {
  const d = tmp(), out = tmp();
  put(out, 'Secret.p', 'machine S {}'); put(d, 'behaviour/ok.p', '');
  fs.symlinkSync(out, path.join(d, 'behaviour', 'link'));
  fs.symlinkSync(path.join(out, 'Secret.p'), path.join(d, 'behaviour', 'secret.p'));
  assert.deepEqual(Paths.treeFiles(d, 'behaviour', ['.p']), ['behaviour/ok.p']);
  assert.throws(() => Paths.treeFiles(d, '../' + path.basename(out), ['.p']));
  fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true });
});

test('readTree (what fs:listTree answers) gives {path, text}; the headless reader and the gate-input lister give the same paths', async () => {
  const d = tmp();
  put(d, 'model/workspace.dsl', 'workspace { model { } }');
  put(d, 'behaviour/top.p', 'machine Top {}'); put(d, 'behaviour/generated/g/PSrc/G.p', 'machine G {}'); put(d, 'behaviour/generated/g/G.pproj', '<Project/>');
  put(d, 'behaviour/generated/g/PGenerated/Skip.p', 'machine Skip {}');
  const app = await Paths.readTree(d, 'behaviour', ['.p', '.pproj']);
  assert.deepEqual(app.map(f => f.path), ['behaviour/top.p', 'behaviour/generated/g/G.pproj', 'behaviour/generated/g/PSrc/G.p']);
  assert.equal(app[2].text, 'machine G {}');
  const st = Headless.checkState(d);
  const cli = st.assembled.gateInputs.behaviour.map(f => f.path);
  assert.deepEqual(cli, app.map(f => f.path));
  // the pure lister (gate-inputs) over a files map: flat callers unchanged, tree callers recurse and skip the same folders
  const files = Object.fromEntries(app.map(f => [f.path, f.text]).concat([['behaviour/generated/g/PGenerated/Skip.p', 'x'], ['behaviour/.h/H.p', 'x']]));
  const a = GateInputs.assemble({ cfg: { model: 'model/workspace.dsl' }, files: { ...files, 'model/workspace.dsl': 'workspace { model { } }' } });
  assert.deepEqual(a.gateInputs.behaviour.map(f => f.path), cli);
  fs.rmSync(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------- one project per .pproj
const SRC = n => `event e${n}: int;\nmachine Worker { start state S { on e${n} do (v: int) { announce e${n}; } } }\n`;
const TST = (tc, n) => `test ${tc} [main = Worker]: { Worker };\n// ${n}\n`;
const two = (extra = {}) => [
  { path: 'behaviour/generated/a/A.pproj', text: '<Project><ProjectName>A</ProjectName><InputFiles><PFile>./PSrc/</PFile><PFile>./PTst</PFile></InputFiles></Project>' },
  { path: 'behaviour/generated/a/PSrc/Worker.p', text: SRC('A') },
  { path: 'behaviour/generated/a/PTst/T.p', text: TST('tcA', 'a') },
  { path: 'behaviour/generated/b/B.pproj', text: '<Project><ProjectName>B</ProjectName><InputFiles><PFile>./PSrc/Worker.p</PFile><PFile>./PTst/T.p</PFile></InputFiles></Project>' },
  { path: 'behaviour/generated/b/PSrc/Worker.p', text: SRC('B') },
  { path: 'behaviour/generated/b/PTst/T.p', text: TST('tcB', 'b') },
  ...Object.entries(extra).map(([path, text]) => ({ path, text })),
];
const crit = tc => ({ id: 'AC-' + tc, requirement: 'R', cases: [{}], verified_by: ['p'], p: { test: tc, events: [] } });

test('PRun.plan: the .pproj whose files (folder entries too) declare the test case is the project, and it is the cwd', () => {
  const a = PRun.plan(crit('tcA'), two()), b = PRun.plan(crit('tcB'), two());
  assert.equal(a.problem, undefined); assert.equal(b.problem, undefined);
  assert.equal(a.pproj, 'behaviour/generated/a/A.pproj'); assert.equal(a.cwd, 'behaviour/generated/a');
  assert.equal(b.pproj, 'behaviour/generated/b/B.pproj'); assert.equal(b.cwd, 'behaviour/generated/b');
  assert.deepEqual(a.commands, ['p compile', 'p check -tc tcA -s 1000']);
});

test('PRun.plan: the hash covers that project only; a machine name declared in both projects is no problem', () => {
  const base = PRun.plan(crit('tcA'), two()).hash;
  assert.equal(PRun.plan(crit('tcA'), two({ 'behaviour/generated/b/PSrc/Worker.p': SRC('B') + '// edit\n' })).hash, base, 'another project changed');
  assert.notEqual(PRun.plan(crit('tcA'), two({ 'behaviour/generated/a/PSrc/Worker.p': SRC('A') + '// edit\n' })).hash, base, 'a file of the project changed');
  assert.notEqual(PRun.plan(crit('tcA'), two({ 'behaviour/generated/a/PTst/T.p': TST('tcA', 'a2') })).hash, base, 'a file under the ./PTst folder entry changed');
  // `Worker` is declared in both projects: the gate does not call that a problem, and d.p.machine may name it
  const dsl = 'workspace { model { s = softwareSystem "S" { w = container "W" { properties { "d.p.machine" "Worker" } } } } }';
  const out = PGate.problems({ model: Core.parse(dsl), behaviour: two(), decisions: [], schedules: 1000 });
  assert.deepEqual(out.filter(p => p.code === 'machine'), []);
});

test('PRun.plan: a hand-written top-level project behaves as before; a test no project lists is still reported', () => {
  const files = [{ path: 'behaviour/X.pproj', text: '<Project><InputFiles><PFile>./m.p</PFile></InputFiles></Project>' }, { path: 'behaviour/m.p', text: TST('tcM', 'm') + 'machine Worker {}' }];
  const p = PRun.plan(crit('tcM'), files);
  assert.equal(p.cwd, 'behaviour'); assert.equal(p.pproj, 'behaviour/X.pproj');
  const lone = PRun.plan(crit('tcM'), [files[1]]);
  assert.match(lone.problem, /no \.pproj in behaviour\/ lists behaviour\/m\.p/);
  // a folder entry that does not reach the file is not a match
  const miss = PRun.plan(crit('tcA'), two().map(f => (f.path.endsWith('A.pproj') ? { ...f, text: f.text.replace('./PTst', './Other') } : f)));
  assert.match(miss.problem, /no \.pproj/);
});

test('PRun.plan: a test name declared in two projects is found through whichever project lists it', () => {
  const files = two({ 'behaviour/generated/b/PTst/T.p': TST('tcA', 'dup') + TST('tcB', 'b') });
  const p = PRun.plan(crit('tcA'), files);
  assert.equal(p.problem, undefined);
  assert.ok(['behaviour/generated/a/A.pproj', 'behaviour/generated/b/B.pproj'].includes(p.pproj));
});

test('PModel: project folder entries resolve against the .pproj folder, recursively, with or without the trailing slash', () => {
  const m = PModel.read([{ path: 'behaviour/g/P.pproj', text: '<Project><InputFiles><PFile>./PSrc/</PFile><PFile>.\\PTst</PFile><PFile>../top.p</PFile></InputFiles></Project>' },
    { path: 'behaviour/g/PSrc/deep/D.p', text: 'machine D {}' }, { path: 'behaviour/g/PTst/T.p', text: 'machine T {}' }, { path: 'behaviour/top.p', text: 'machine Top {}' }, { path: 'behaviour/other.p', text: 'machine O {}' }]);
  assert.deepEqual([...m.projects[0].resolved].sort(), ['behaviour/g/PSrc/deep/D.p', 'behaviour/g/PTst/T.p', 'behaviour/top.p']);
  assert.deepEqual(Object.keys(m.projects[0]), ['path', 'name', 'files']);
});

// ---------------------------------------------------------------- p_ai_save / p_ai_verify read the disk
test('planSave through the real listing: a hand-edited file is kept, a marked one is changed, a missing one is new', async () => {
  const d = tmp(), slug = 'orders', base = `behaviour/generated/${slug}`;
  put(d, `${base}/PSrc/Mine.p`, 'machine Mine { /* my edit */ }\n');                              // hand-written: no marker
  put(d, `${base}/PSrc/Gen.p`, '// Generated by PeasyAI\nmachine Gen {}\n');                      // ours
  put(d, `${base}/PGenerated/Junk.p`, 'x');
  const files = [{ path: 'PSrc/Mine.p', text: 'machine Mine {}\n' }, { path: 'PSrc/Gen.p', text: 'machine Gen { var x: int; }\n' }, { path: 'PSrc/New.p', text: 'machine New {}\n' }];
  const listTree = (dir, exts) => Paths.readTree(d, dir, exts);               // main's fs:listTree handler
  const plan = await PAiDraft.planSave(slug, files, listTree);
  assert.deepEqual(plan.keep.map(k => k.path), [`${base}/PSrc/Mine.p`]);
  assert.deepEqual(Object.fromEntries(plan.write.map(w => [w.path, w.status])), { [`${base}/PSrc/Gen.p`]: 'changed', [`${base}/PSrc/New.p`]: 'new' });
  // a listing that fails is not "everything is new" by accident: the error is swallowed to [] only because savePlan then writes nothing hand-written... so check a bad slug
  assert.ok((await PAiDraft.planSave('Bad Slug', files, listTree)).problem);
  // edit after the first plan: the second plan (the one Apply runs) sees it
  put(d, `${base}/PSrc/New.p`, 'machine New { /* typed in meanwhile */ }\n');
  const again = await PAiDraft.planSave(slug, files, listTree);
  assert.ok(again.keep.some(k => k.path === `${base}/PSrc/New.p`)); assert.ok(!again.write.some(w => w.path.endsWith('New.p')));
  fs.rmSync(d, { recursive: true, force: true });
});

test('agent.js: p_ai_verify and p_ai_save read behaviour/generated/<slug>/ from disk (host.listTree), not from the loaded registry', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'agent.js'), 'utf8');
  const verify = src.slice(src.indexOf('  p_ai_verify: async a =>'), src.indexOf('  p_ai_guide: async a =>'));
  assert.match(verify, /host\.listTree\(`behaviour\/generated\/\$\{slug\}`/); assert.doesNotMatch(verify, /A\.behaviourFiles/);
  const save = src.slice(src.indexOf('  p_ai_save: async a =>'), src.indexOf('  mint_quality_scenario: async a =>'));
  assert.doesNotMatch(save, /A\.behaviourFiles/); assert.match(save, /\(held\.run\.files \|\| \[\]\)/);
  const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  assert.match(pre, /listTree: \(dir, ext\) => ipcRenderer\.invoke\('fs:listTree'/);
});

// ---------------------------------------------------------------- PeasyAI scratch
test('scratchFiles reads a project below the scratch folder only; a path the server reports outside it is refused', () => {
  const s = tmp(), outside = tmp();
  put(s, 'proj/PSrc/A.p', 'machine A {}'); put(s, 'proj/A.pproj', '<Project/>'); put(s, 'proj/PGenerated/G.p', 'x'); put(s, 'proj/notes.txt', 'x');
  put(outside, 'Evil.p', 'machine Evil {}'); fs.symlinkSync(outside, path.join(s, 'link'));
  fs.symlinkSync(path.join(outside, 'Evil.p'), path.join(s, 'proj', 'Linked.p'));
  assert.deepEqual(Paths.scratchFiles(path.join(s, 'proj'), s).map(f => f.path).sort(), ['A.pproj', 'PSrc/A.p']);
  assert.deepEqual(Paths.scratchFiles(s, s).map(f => f.path).sort(), ['proj/A.pproj', 'proj/PSrc/A.p']);
  assert.throws(() => Paths.scratchFiles(outside, s), /outside the scratch folder/);
  assert.throws(() => Paths.scratchFiles(path.join(s, 'link'), s), /outside the scratch folder/);
  assert.throws(() => Paths.scratchFiles(path.join(s, '..'), s), /outside/);
  assert.throws(() => Paths.scratchFiles(path.join(s, 'missing'), s));
  fs.rmSync(s, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true });
});

test('main.js: every PeasyAI run has its own scratch folder; overlapping runs of one slug do not delete each other', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const run = src.slice(src.indexOf('async function peasyRun'), src.indexOf("handle('peasyai:discard'"));
  assert.match(run, /mkdtempSync\(path\.join\(os\.tmpdir\(\), 'designc-peasyai-'\)\)/);
  assert.match(run, /e\.busy\+\+/); assert.match(run, /scratchFiles\(run\.projectPath, e\.dir\)/);
  assert.match(run, /!Array\.isArray\(run\.files\)/);
  const retire = src.slice(src.indexOf('function peasyRetire'), src.indexOf('async function peasyRun'));
  assert.match(retire, /if \(!e\.busy\)/, 'a folder still in use is not removed');
  assert.doesNotMatch(src, /function peasyScratch/);
});

// ---------------------------------------------------------------- PGen
const D2 = `workspace "W" { model {
  s1 = softwareSystem "One" { a = container "Self" { }  b = container "Peer" { } }
  s2 = softwareSystem "Two" { c = container "Self" { }  d = container "Other" { } }
  a -> b "sends" { properties { "d.interaction" "async" "d.delivery" "at-least-once" "d.idempotent" "yes" } }
  c -> d "sends" { properties { "d.interaction" "async" "d.delivery" "at-least-once" "d.idempotent" "yes" } }
} }`;
test('PGen: mapping is keyed by the full label, so same-named elements in two systems both map', () => {
  const m = Core.parse(D2);
  const d = PGen.draft(m, { elements: ['a', 'b', 'c', 'd'] });
  assert.deepEqual(Object.keys(d.mapping).sort(), ['One/Peer', 'One/Self', 'Two/Other', 'Two/Self']);
  assert.notDeepEqual(d.mapping['One/Self'], d.mapping['Two/Self']);
  assert.equal(PGen.mappingLines(d.mapping).length, 4);
  assert.ok(PGen.mappingLines(d.mapping).some(l => /^Two\/Self: d\.p\.machine "Self2"$/.test(l)));
  // the keys are what d.p.machine consumers call the element
  assert.deepEqual(Object.keys(d.mapping), Object.keys(d.mapping).sort());
  for (const k of Object.keys(d.mapping)) assert.ok([...m.elements.values()].some(e => m.label(e.id) === k));
});

test('PGen: non-ASCII names give valid, deterministic, distinct P identifiers', () => {
  const dsl = n => `workspace { model { s = softwareSystem "S" { a = container "${n[0]}" { } b = container "${n[1]}" { } } a -> b "go" { properties { "d.interaction" "async" "d.delivery" "at-least-once" } } } }`;
  const names = d => Object.values(d.mapping).map(v => v[0]);
  const d = PGen.draft(Core.parse(dsl(['Café', 'Naïve Straße'])), { elements: ['a', 'b'] });
  assert.deepEqual(names(d), ['Cafe', 'NaiveStrasse']);
  const e = PGen.draft(Core.parse(dsl(['日本', '東京'])), { elements: ['a', 'b'] });
  assert.deepEqual(names(e), ['X65e5X672c', 'X6771X4eac']);
  for (const n of names(e)) assert.match(n, /^[A-Za-z][A-Za-z0-9]*$/);
  assert.equal(new Set(names(e)).size, 2);
  assert.deepEqual(names(PGen.draft(Core.parse(dsl(['日本', '東京'])), { elements: ['a', 'b'] })), names(e), 'deterministic');
  const clash = PGen.draft(Core.parse(dsl(['Café', 'Cafe'])), { elements: ['a', 'b'] });
  assert.equal(new Set(names(clash)).size, 2, 'Café and Cafe stay distinct');
  assert.ok(clash.notes.some(n => /both give the machine name Cafe/.test(n)));
  assert.ok(e.files.every(f => !/[^\x00-\x7f]/.test(f.path)));
});

test('PGen: input that drafts nothing says why', () => {
  const none = 'workspace { model { s = softwareSystem "S" { a = container "A" { } b = container "B" { } } a -> b "x" { properties { "d.retry" "yes" "d.retry.max" "1000000000" } } } }';
  let d = PGen.draft(Core.parse(none), {});
  assert.equal(d.files.length, 0);
  assert.ok(d.notes.some(n => /nothing to draft/.test(n) && /A -> B declares d\.retry but is sync/.test(n)), d.notes.join('|'));
  d = PGen.draft(Core.parse(none), { elements: ['A'] });
  assert.equal(d.files.length, 0); assert.ok(d.notes.length > 0);
  d = PGen.draft(Core.parse(none), { elements: ['Ghost'] });
  assert.ok(d.notes.some(n => /No element is called "Ghost"/.test(n)));
  d = PGen.draft(Core.parse(none), { elements: ['A', 'B'] });
  assert.ok(d.files.length > 0); assert.ok(d.notes.some(n => /d\.retry\.max 1000000000 is used as declared/.test(n)));
  d = PGen.draft(null, {}); assert.equal(d.files.length, 0); assert.ok(d.notes.length > 0);
});

// ---------------------------------------------------------------- PGate.pChecks
test('pChecks: only a real p check command, -s in every spelling, digit separators', () => {
  const s = c => PGate.pChecks(c).map(x => x.schedules);
  assert.deepEqual(s('p check -tc X'), [null]);
  assert.deepEqual(s('p check -tc X -s 1000'), [1000]);
  assert.deepEqual(s('p check -tc X --schedules 1000'), [1000]);
  assert.deepEqual(s('p check -tc X -s=1000'), [1000]);
  assert.deepEqual(s('p check -tc X --schedules=1000'), [1000]);
  assert.deepEqual(s('p check -s 1,000'), [1000]); assert.deepEqual(s('p check -s 1_000'), [1000]); assert.deepEqual(s('p check --schedules=10,000'), [10000]);
  assert.deepEqual(s('p check -s 1,00'), [null]); assert.deepEqual(s('p check -s abc'), [null]);
  assert.deepEqual(s('echo p check'), []);
  assert.deepEqual(s('grep "p check" docs/x.md'), []);
  assert.deepEqual(s("echo 'p check -s 5' && true"), []);
  assert.deepEqual(s('cd behaviour && p compile && p check -tc A -s 50'), [50]);
  assert.deepEqual(s('p compile; p check -tc A -s 5 || p check -tc B -s 2000'), [5, 2000]);
  assert.deepEqual(s('p check -tc A -s 5 | tee out.txt'), [5]);
  assert.deepEqual(s('DOTNET_ROLL_FORWARD=Major p check -s 7'), [7]);
  assert.deepEqual(s('p checkout'), []); assert.deepEqual(s('pp check'), []); assert.deepEqual(s(''), []); assert.deepEqual(s(null), []);
  assert.deepEqual(s('p check\np check -s 3'), [null, 3]);
  const w = PGate.scheduleProblems([{ id: 'D1', checks: ['echo p check', 'p check -s 1,000', 'p check --schedules=10'] }], 1000);
  assert.equal(w.length, 1); assert.match(w[0].text, /--schedules=10|-s 10/);
});

// ---------------------------------------------------------------- end to end: the workflow the tools tell the user to follow
test('fares demo: p-draft, add the printed d.p.machine lines, gate: no false "not declared"; PObserve sees the generated specs', async () => {
  const d = tmp(), reg = path.join(d, 'reg');
  fs.cpSync(REG, reg, { recursive: true });
  const run = async args => { const out = [], err = []; const code = await main(args, { log: s => out.push(s), err: s => err.push(s) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
  let r = await run(['p-draft', reg]); assert.equal(r.code, 0, r.err);
  const lines = [...r.out.matchAll(/^ {2}(.+?): d\.p\.machine "([^"]+)"$/gm)].map(m => ({ label: m[1], machine: m[2] }));
  assert.equal(lines.length, 4, r.out);
  const gateOf = () => Headless.checkState(reg);
  const notDeclared = st => (st.gate.warnings || []).map(w => w.text).filter(t => /not declared in behaviour/.test(t));
  // before the lines are added nothing is mapped, so nothing can be undeclared
  assert.deepEqual(notDeclared(gateOf()), []);
  // add each line to the model, as the tools tell the user to
  const dslPath = path.join(reg, 'model', 'workspace.dsl'); let dsl = fs.readFileSync(dslPath, 'utf8');
  for (const { label, machine } of lines) {
    const name = label.split('/').pop(), re = new RegExp(`((?:softwareSystem|container) "${name}"[^\\n]*\\{\\s*\\n(?:\\s*tags[^\\n]*\\n)?\\s*properties \\{\\n)`);
    assert.match(dsl, re, name); dsl = dsl.replace(re, `$1          "d.p.machine" "${machine}"\n`);
  }
  fs.writeFileSync(dslPath, dsl);
  const st = gateOf();
  assert.deepEqual(notDeclared(st), [], 'generated machines are declared');
  // the same through the CLI's JSON report
  r = await run(['check', reg, '--json', '--no-record']); assert.doesNotMatch(r.out, /not declared in behaviour/);
  // control: without the generated files the warning does appear (the test can fail)
  const lonely = path.join(d, 'lonely'); fs.cpSync(reg, lonely, { recursive: true }); fs.rmSync(path.join(lonely, 'behaviour', 'generated'), { recursive: true });
  assert.ok(notDeclared(Headless.checkState(lonely)).length >= 1);
  // PObserve sees the generated spec monitors, tied to the mapped elements
  const files = st.assembled.gateInputs.behaviour;
  assert.ok(files.some(f => /^behaviour\/generated\/re-fares-engine-async\/PSpec\/Liveness\.p$/.test(f.path)));
  const sel = PObserve.select({ files, mapping: PObserve.mapping(st.model) });
  assert.ok(sel.some(s => /EventuallyHandled|AtMostOnceEffect/.test(s.spec)), JSON.stringify(sel));
  assert.ok(sel.some(s => s.elements.length), 'a spec is tied to mapped elements');
  // the generated project is its own project: its tests plan to its own folder
  const plan = PRun.plan({ id: 'g', verified_by: ['p'], p: { test: 'tcDeclaredFaults' } }, files);
  assert.equal(plan.problem, undefined, plan.problem); assert.equal(plan.cwd, 'behaviour/generated/re-fares-engine-async');
  assert.equal(PRun.plan({ id: 'h', verified_by: ['p'], p: { test: 'tcDeclaredFaults' } }, files).hash, plan.hash);
  // the hand-written project beside it still plans to behaviour/
  const hand = PRun.plan({ id: 'x', verified_by: ['p'], p: { test: PModel.read(files).tests.find(t => t.path === 'behaviour/bookings-writes.p').name } }, files);
  assert.equal(hand.cwd, 'behaviour');
  fs.rmSync(d, { recursive: true, force: true });
});
