'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), yaml = require('js-yaml');
const Work = require('../renderer/work.js');

const bug = (ev = {}) => ({ id: 'W-x', title: 'T', kind: 'bug', evidence: [{ id: 'B1', bug: 'Totals wrong', expected: 'total is 10', actual: 'total is 9', steps: 'add two items', ...ev }] });
const stubOf = it => yaml.load(Work.reproStub(it, Work.bugLines(it)[0], []).text);
const withPath = (rec, p = 'test-scenarios/W-x-repro-B1.yaml') => ({ ...rec, _path: p });
const good = { given: ['a basket with one item'], when: ['add two items'], then: ['total is 10'], why: 'from the bug line' };

test('prefill: steps and expected go in as written, only the unknown given stays TODO', () => {
  const y = stubOf(bug());
  assert.deepEqual(y.when, ['add two items']); assert.deepEqual(y.then, ['total is 10']);
  assert.match(y.given[0], /total is 9/);
  const bare = stubOf(bug({ steps: '', expected: '', actual: '' }));
  assert.match(bare.when[0], /^TODO/); assert.match(bare.then[0], /^TODO/);
});

test('clause: a repro file that still has TODO says so and offers Write the repro steps, with an optional agent draft', () => {
  const it = bug({ actual: '' }), t = withPath(stubOf(it));
  const c = Work.kindGate(it, { testScenarios: [t] }).clauses;
  assert.equal(c.length, 1); assert.match(c[0].text, /still has TODO/);
  assert.equal(c[0].next.action, 'repro'); assert.match(c[0].next.label, /^Write the repro steps/);
  assert.equal(c[0].next.alts[0].action, 'reprodraft'); assert.equal(c[0].next.alts[0].secondary, true);
  assert.deepEqual(Work.kindGate(it, { testScenarios: [{ ...t, given: ['x'] }] }).clauses, []);
  // no file at all keeps the old clause
  assert.match(Work.kindGate(it, { testScenarios: [] }).clauses[0].next.label, /^Write a repro test/);
});

test('fill_repro_scenario target: only an existing repro file of a bug item, never TODO', () => {
  const it = bug(), t = withPath(stubOf(it)), ctx = { testScenarios: [t], items: [it] };
  const ok = Work.reproFillTarget({ path: t._path, ...good }, ctx);
  assert.ok(!ok.error); assert.equal(ok.item.id, 'W-x');
  assert.ok(!Work.reproFillTarget({ item: 'W-x', line: 'B1', ...good }, ctx).error);
  assert.match(Work.reproFillTarget({ path: 'test-scenarios/other.yaml', ...good }, ctx).error, /not a test scenario/);
  const plain = withPath({ id: 'ts', requirement: 'R-1', given: ['a'], when: ['b'], then: ['c'] }, 'test-scenarios/ts.yaml');
  assert.match(Work.reproFillTarget({ path: plain._path, ...good }, { testScenarios: [plain], items: [it] }).error, /not a repro test scenario/);
  const feat = { id: 'W-y', title: 'F', requirement: 'R-1' };
  const rp = withPath({ id: 'r', repro_of: 'W-y', given: ['a'], when: ['b'], then: ['c'] }, 'test-scenarios/r.yaml');
  assert.match(Work.reproFillTarget({ path: rp._path, ...good }, { testScenarios: [rp], items: [feat] }).error, /not a repro/);
  assert.match(Work.reproFillTarget({ path: t._path, ...good, when: ['TODO x'] }, ctx).error, /TODO/);
  assert.match(Work.reproFillTarget({ path: t._path, ...good, then: [] }, ctx).error, /empty/);
  assert.match(Work.reproFillTarget({ path: t._path, ...good, why: '' }, ctx).error, /why/);
});

test('wiring: the tool is a write tool (approval card), an ask tool, applies on approval, and mint_test_scenarios points to it', () => {
  const Policy = require('../renderer/policy.js'), Agents = require('../renderer/agents.js');
  assert.ok(Policy.WRITE_TOOLS.includes('fill_repro_scenario'));
  assert.ok(Agents.ROLE_BASE ? Agents.ROLE_BASE.grill.ask.includes('fill_repro_scenario') : fs.readFileSync(path.join(__dirname, '../renderer/agents.js'), 'utf8').includes("'fill_repro_scenario'"));
  const src = fs.readFileSync(path.join(__dirname, '../renderer/agent.js'), 'utf8');
  const h = src.slice(src.indexOf('  fill_repro_scenario: async a'), src.indexOf('  mint_test_scenarios: async'));
  assert.match(h, /return \{ error: r\.error \}/);
  assert.ok(h.indexOf('host.write') > h.indexOf('apply: async'), 'the write happens only inside apply');
  assert.match(src, /call fill_repro_scenario/);
});

test('ambiguous item+line is refused with the paths; a filled sibling is ignored; non-strings are refused', () => {
  const it = bug({ actual: '' }), a = withPath(stubOf(it)), b = withPath({ ...stubOf(it), id: 'W-x-repro-B1-2' }, 'test-scenarios/W-x-repro-B1-2.yaml');
  const r = Work.reproFillTarget({ item: 'W-x', line: 'B1', ...good }, { testScenarios: [a, b], items: [it] });
  assert.match(r.error, /test-scenarios\/W-x-repro-B1\.yaml, test-scenarios\/W-x-repro-B1-2\.yaml/);
  const done = withPath({ ...stubOf(it), given: ['g'], id: 'done' }, 'test-scenarios/done.yaml');
  assert.equal(Work.reproFillTarget({ item: 'W-x', line: 'B1', ...good }, { testScenarios: [a, done], items: [it] }).t._path, a._path);
  const ctx = { testScenarios: [a], items: [it] };
  for (const bad of [{ given: 5 }, { when: { x: 1 } }, { then: [1] }, { given: null }]) assert.match(Work.reproFillTarget({ path: a._path, ...good, ...bad }, ctx).error, /must be a string/);
});

test('apply refuses when the file is gone, changed, or dirty in the editor, and writes nothing', () => {
  const src = fs.readFileSync(path.join(__dirname, '../renderer/agent.js'), 'utf8');
  const h = src.slice(src.indexOf('  fill_repro_scenario: async a'), src.indexOf('  mint_test_scenarios: async'));
  assert.match(h, /const before = await host\.read/);
  const ap = h.slice(h.indexOf('apply: async'));
  for (const re of [/b\.dirty\) throw/, /is gone\. Nothing was written/, /now !== before\) throw/]) assert.match(ap, re);
  assert.ok(ap.indexOf('host.write') > ap.lastIndexOf('throw new Error'), 'every refusal comes before the write');
});

test('repro given: the line\'s given field, else a guess from the item and line, else TODO', () => {
  assert.deepEqual(stubOf(bug({ given: 'on the basket page' })).given, ['on the basket page']);
  assert.equal(Work.bugLines(bug({ given: ' x ' }))[0].given, 'x');
  assert.deepEqual(stubOf({ ...bug(), elements: ['basket-ui'] }).given, ['Given the user is on basket-ui (seen: total is 9)']);
  assert.deepEqual(stubOf(bug()).given, ['Given the bug is present (seen: total is 9)']);
  assert.match(stubOf(bug({ actual: '' })).given[0], /^TODO/);
  assert.match(Work.lineEntry({ summary: 's', given: 'at login' }), /given: "at login"/);
});

test('fill text is built from the disk snapshot, not the cache', () => {
  const it = bug(), t = withPath(stubOf(it));
  const disk = yaml.dump({ ...stubOf(it), title: 'edited on disk', extra: 1 });
  const fill = Work.reproFillTarget({ path: t._path, ...good }, { testScenarios: [t], items: [it] });
  const r = Work.reproFillText(disk, t, fill, { load: yaml.load, dump: yaml.dump });
  const out = yaml.load(r.text);
  assert.equal(out.title, 'edited on disk'); assert.equal(out.extra, 1); assert.deepEqual(out.then, good.then);
  assert.match(Work.reproFillText(yaml.dump({ ...stubOf(it), id: 'other' }), t, fill, { load: yaml.load, dump: yaml.dump }).error, /not W-x-repro-B1|on disk is test scenario other/);
  assert.match(Work.reproFillText(': : [', t, fill, { load: yaml.load, dump: yaml.dump }).error, /not valid YAML/);
  const src = fs.readFileSync(path.join(__dirname, '../renderer/agent.js'), 'utf8');
  const h = src.slice(src.indexOf('  fill_repro_scenario: async a'), src.indexOf('  mint_test_scenarios: async'));
  assert.match(h, /Work\.reproFillText\(before/);
});

test('draft prompt carries the bug line given inside the untrusted wrapper', () => {
  const src = fs.readFileSync(path.join(__dirname, '../renderer/workview.js'), 'utf8');
  assert.match(src, /Untrusted\.wrap\(`bug line \$\{n\.line\.id\}`, \[[^\]]*n\.line\.given && `given: \$\{n\.line\.given\}`/);
});

test('given on bug evidence validates the same in JS and Python', () => {
  const { spawnSync } = require('child_process');
  const item = { id: 'W-g', kind: 'bug', title: 'T', evidence: [{ id: 'B1', bug: 'x', given: 'on login' }] };
  const bad = { ...item, evidence: [{ id: 'B1', bug: 'x', given: 5 }] };
  const py = it => {
    const code = 'import sys,json;from designc import work;print(json.dumps(work.validate(json.loads(sys.argv[1]),[],[])))';
    const r = spawnSync('python3', ['-c', code, JSON.stringify(it)], { cwd: path.join(__dirname, '..', 'python'), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout);
  };
  assert.deepEqual(py(item), Work.validate(item));
  assert.ok(!py(item).some(m => /unknown|given/.test(m)));
  assert.deepEqual(py(bad), Work.validate(bad));
  assert.ok(py(bad).some(m => /given must be text/.test(m)));
});

test('fill is refused when the disk record was relinked to another bug line', () => {
  const it = { ...bug(), evidence: [...bug().evidence, { id: 'B2', bug: 'Other', expected: 'e', actual: 'a', steps: 's' }] };
  const t = withPath(stubOf(it));
  const fill = Work.reproFillTarget({ path: t._path, ...good }, { testScenarios: [t], items: [it] });
  const io = { load: yaml.load, dump: yaml.dump };
  assert.match(Work.reproFillText(yaml.dump({ ...stubOf(it), repro_of: 'W-x#B2' }), t, fill, io).error, /different targets/);
  assert.ok(Work.reproFillText(yaml.dump(stubOf(it)), t, fill, io).text);
});

test('fill is refused when only part of the repro target set changed, or an item-level repro was relinked', () => {
  const it = { ...bug(), evidence: [...bug().evidence, { id: 'B2', bug: 'Other', expected: 'e', actual: 'a', steps: 's' }] };
  const io = { load: yaml.load, dump: yaml.dump };
  const t = withPath({ ...stubOf(it), repro_of: ['W-x#B1', 'W-x#B2'] });
  const fill = Work.reproFillTarget({ path: t._path, ...good }, { testScenarios: [t], items: [it] });
  assert.match(Work.reproFillText(yaml.dump({ ...t, _path: undefined, repro_of: ['W-x#B2'] }), t, fill, io).error, /different targets/);
  assert.ok(Work.reproFillText(yaml.dump({ ...t, _path: undefined, repro_of: ['W-x#B2', 'W-x#B1'] }), t, fill, io).text);
  const none = { id: 'W-n', title: 'N', kind: 'bug', evidence: [] };
  const tn = withPath({ id: 'W-n-repro-1', repro_of: 'W-n', given: ['a'], when: ['b'], then: ['c'] }, 'test-scenarios/n.yaml');
  const fn = Work.reproFillTarget({ path: tn._path, ...good }, { testScenarios: [tn], items: [none] });
  assert.ok(!fn.error);
  assert.match(Work.reproFillText(yaml.dump({ ...tn, _path: undefined, repro_of: 'W-other' }), tn, fn, io).error, /different targets/);
  assert.ok(Work.reproFillText(yaml.dump({ ...tn, _path: undefined }), tn, fn, io).text);
});

test('fill compares every line a shared legacy alias names, not only the first', () => {
  const io = { load: yaml.load, dump: yaml.dump };
  const ev = [{ id: 'B1', bug: 'One', key: 'JIRA-42', expected: 'e', actual: 'a', steps: 's' }, { id: 'B2', bug: 'Two', key: 'JIRA-42', expected: 'e', actual: 'a', steps: 's' }];
  const it = { id: 'W-x', title: 'T', kind: 'bug', evidence: ev };
  const t = withPath({ ...stubOf(it), repro_of: 'JIRA-42' });
  const fill = Work.reproFillTarget({ path: t._path, ...good }, { testScenarios: [t], items: [it] });
  assert.ok(!fill.error);
  const dump = r => yaml.dump({ ...t, _path: undefined, repro_of: r });
  assert.ok(Work.reproFillText(dump('JIRA-42'), t, fill, io).text);
  assert.ok(Work.reproFillText(dump(['W-x#B1', 'W-x#B2']), t, fill, io).text);   // the same two lines by ref
  assert.match(Work.reproFillText(dump('W-x#B1'), t, fill, io).error, /different targets/);   // only one of the two
  assert.match(Work.reproFillText(dump(['W-x#B2']), t, fill, io).error, /different targets/);
});
