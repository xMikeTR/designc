// d.code says where an element's code lives, in the path pattern contract (docs/path-patterns.json). A pattern
// the contract rejects, an empty list or a missing d.risk is reported before the freeze (DC000).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');

const el = (name, props) => `${name.toLowerCase().replace(/\W/g, '')} = container "${name}" {
        properties { ${Object.entries(props).map(([k, v]) => `"${k}" "${v}"`).join(' ')} }
      }`;
const model = (...els) => `workspace { model { s = softwareSystem "S" {
      ${els.join('\n      ')}
} } }`;
const findings = (text, code) => Core.check(Core.parse(text), { chainHops: 4 }).filter(d => d.code === code);

test('valid patterns with a d.risk give no DC000', () => {
  assert.deepEqual(findings(model(el('Api', { 'd.code': 'src/Api/**, ./tests\\Api.Tests/', 'd.risk': 'low' })), 'DC000'), []);
});

test('a pattern the contract rejects is a DC000 error naming the pattern', () => {
  const ds = findings(model(el('Api', { 'd.code': 'src/Api/**, ../shared/**', 'd.risk': 'low' })), 'DC000');
  assert.equal(ds.length, 1);
  assert.equal(ds[0].sev, 'error');
  assert.match(ds[0].msg, /^"d\.code" = "src\/Api\/\*\*, \.\.\/shared\/\*\*": invalid segment '\.\.' in \.\.\/shared\/\*\*$/);
  assert.equal(ds[0].loc.label, 'Api');
});

test('every rejected pattern is reported, not only the first', () => {
  assert.equal(findings(model(el('Api', { 'd.code': 'src/[ab], /abs, src/a**b', 'd.risk': 'low' })), 'DC000').length, 3);
});

test('an empty d.code or a blank entry is an error', () => {
  const empty = findings(model(el('Api', { 'd.code': ' ', 'd.risk': 'low' })), 'DC000');
  assert.equal(empty.length, 1);
  assert.match(empty[0].msg, /lists no paths/);
  const blank = findings(model(el('Api', { 'd.code': 'src/A/**, , src/B/**', 'd.risk': 'low' })), 'DC000');
  assert.equal(blank.length, 1);
  assert.match(blank[0].msg, /entry 2 is blank/);
});

test('d.code without d.risk is an error', () => {
  const ds = findings(model(el('Api', { 'd.code': 'src/Api/**' })), 'DC000');
  assert.equal(ds.length, 1);
  assert.equal(ds[0].msg, 'd.code needs d.risk (the handover gives both or neither)');
  assert.match(ds[0].hint, /low \| medium \| high/);
});

test('d.risk without d.code is fine (the handover gives the element no code area)', () => {
  assert.deepEqual(findings(model(el('Api', { 'd.risk': 'low' })), 'DC000'), []);
});

// DC009: each file belongs to one element's d.code, and only one level per branch may declare d.code,
// so overlaps and nesting are errors in the design.
test('code areas that may overlap are a DC009 error on the element declared later', () => {
  const ds = findings(model(
    el('Api', { 'd.code': 'src/Api/**', 'd.risk': 'low' }),
    el('Worker', { 'd.code': 'src/Worker/**', 'd.risk': 'low' }),
    el('Handlers', { 'd.code': 'src/Other/**, src/Api/Handlers/*.cs', 'd.risk': 'low' })), 'DC009');
  assert.equal(ds.length, 1);
  assert.equal(ds[0].sev, 'error');
  assert.equal(ds[0].loc.label, 'Handlers');
  assert.match(ds[0].msg, /src\/Api\/Handlers\/\*\.cs/);
  assert.match(ds[0].msg, /src\/Api\/\*\*/);
  assert.deepEqual(ds[0].related.map(r => r.label), ['Api']);
  assert.equal(ds[0].hint, 'make the areas disjoint: a file in both areas has no single owner');
});

test('DC009 names the handover contract as its source, not a consumer', () => {
  const r = Core.RULES.find(x => x.code === 'DC009');
  assert.equal(r.source, 'Handover contract: each file belongs to one element\'s d.code (docs/path-patterns.json)');
  assert.match(r.doc, /Overlap is judged by the path pattern contract, so two wildcard segments count as overlapping\.$/);
});

test('disjoint code areas give no DC009', () => {
  assert.deepEqual(findings(model(
    el('Api', { 'd.code': 'src/Api/**', 'd.risk': 'low' }),
    el('Worker', { 'd.code': 'src/Worker/**, src/*.props', 'd.risk': 'low' })), 'DC009'), []);
});

test('one DC009 per pair, however many patterns overlap', () => {
  assert.equal(findings(model(
    el('Api', { 'd.code': 'src/Api/**, tests/Api/**', 'd.risk': 'low' }),
    el('Copy', { 'd.code': 'src/Api/**, tests/Api/**', 'd.risk': 'low' })), 'DC009').length, 1);
});

test('d.code on an element inside one that declares it is a DC009 error on the inner element', () => {
  const ds = findings(`workspace { model { s = softwareSystem "S" {
      api = container "Api" {
        properties { "d.code" "src/Api/**" "d.risk" "low" }
        h = component "Handlers" {
          properties { "d.code" "src/Elsewhere/**" "d.risk" "low" }
        }
      }
} } }`, 'DC009');
  assert.equal(ds.length, 1);
  assert.equal(ds[0].loc.label, 'Handlers');
  assert.match(ds[0].msg, /inside "Api"/);
  assert.deepEqual(ds[0].related.map(r => r.label), ['Api']);
});

test('an invalid pattern is left to DC000 and an intended overlap can be suppressed', () => {
  assert.deepEqual(findings(model(
    el('Api', { 'd.code': '../x/**', 'd.risk': 'low' }),
    el('Worker', { 'd.code': '../x/**', 'd.risk': 'low' })), 'DC009'), []);
  const ds = findings(model(
    el('Api', { 'd.code': 'src/**', 'd.risk': 'low' }),
    el('Worker', { 'd.code': 'src/Worker/**', 'd.risk': 'low', 'd.suppress': 'DC009: shared build props, owner agreed' })), 'DC009');
  assert.equal(ds.length, 1);
  assert.ok(ds[0].suppressed);
});

// Code areas against the codebase: display-only drift in the Code map, judged on every file the extraction walk
// lists (a coding agent may write any file, not only source the scanners parse).
const FILES = ['src/Api/Program.cs', 'src/Api/Orders.cs', 'src/Worker/Job.cs', 'tests/Api.Tests/T.cs', 'README.json'];

test('codeAreaDrift counts the files each pattern matches and lists the files no area claims', () => {
  const m = Core.parse(model(
    el('Api', { 'd.code': 'src/Api/**, tests/Api.Tests/**', 'd.risk': 'low' }),
    el('Docs', { 'd.code': 'docs/**', 'd.risk': 'low' }),
    el('Plain', {})));
  const r = Core.codeAreaDrift(m, FILES);
  assert.deepEqual(r.areas.map(a => [a.name, a.pattern, a.matched]),
    [['Api', 'src/Api/**', 2], ['Api', 'tests/Api.Tests/**', 1], ['Docs', 'docs/**', 0]]);
  assert.equal(r.areas[0].id, 'api');
  assert.deepEqual(r.unclaimed, ['README.json', 'src/Worker/Job.cs']);
  assert.equal(r.files, 5);
});

test('codeAreaDrift is null without a file list, and claims nothing when no element declares d.code', () => {
  const m = Core.parse(model(el('Api', { 'd.risk': 'low' })));
  assert.equal(Core.codeAreaDrift(m, undefined), null);
  assert.deepEqual(Core.codeAreaDrift(m, FILES), { areas: [], unclaimed: [], files: 5 });
});

test('a pattern DC000 rejects is left out of the drift', () => {
  const r = Core.codeAreaDrift(Core.parse(model(el('Api', { 'd.code': 'src/Api/**, ../x/**', 'd.risk': 'low' }))), FILES);
  assert.deepEqual(r.areas.map(a => a.pattern), ['src/Api/**']);
});

test('an exact path that is a folder in the codebase gets a hint, because an exact path matches one file', () => {
  const r = Core.codeAreaDrift(Core.parse(model(
    el('Api', { 'd.code': 'src/Api, README.json', 'd.risk': 'low' }),
    el('Docs', { 'd.code': 'docs', 'd.risk': 'low' }))), FILES);
  const by = p => r.areas.find(a => a.pattern === p);
  assert.equal(by('src/Api').matched, 0);
  assert.equal(by('src/Api').hint, 'src/Api is a folder with 2 files; an exact path matches a single file. Did you mean src/Api/**?');
  assert.equal(by('README.json').hint, undefined, 'an exact path that matches its file needs no hint');
  assert.equal(by('docs').hint, undefined, 'nothing under it either: no hint');
});

test('extraction keeps every repo-relative file it walked as facts.files', async () => {
  const path = require('path');
  const { extract } = require('../extract.js');
  const r = await extract(path.join(__dirname, '..', 'fixtures', 'fullstack'));
  assert.ok(r.facts.files.length > 10);
  assert.ok(r.facts.files.includes('api/src/Shop.Api/Program.cs'));
  assert.ok(r.facts.files.includes('api/Shop.sln'), 'non-source files are listed too');
  assert.ok(r.facts.files.every(f => !f.includes('\\') && !f.startsWith('/') && !/(^|\/)(obj|bin|node_modules)\//.test(f)));
  assert.deepEqual(r.facts.files, [...r.facts.files].sort());
});

// Split repos: facts.files carry the repo key, d.code stays relative to the repo that d.repo names.
test('codeAreaDrift matches d.code inside the repo d.repo names, and an element with no d.repo against the whole path', () => {
  const files = ['Api/src/Orders/O.cs', 'Api/tests/T.cs', 'Ui/src/Orders/O.tsx', 'Ui/src/app.tsx'];
  const m = Core.parse(model(
    el('Api', { 'd.code': 'src/**', 'd.repo': 'Api', 'd.risk': 'low' }),
    el('Ui', { 'd.code': 'src/Orders/**', 'd.repo': 'Ui', 'd.risk': 'low' }),
    el('Whole', { 'd.code': 'Api/tests/**', 'd.risk': 'low' })));
  const r = Core.codeAreaDrift(m, files);
  assert.deepEqual(r.areas.map(a => [a.name, a.repo || null, a.matched]), [['Api', 'Api', 1], ['Ui', 'Ui', 1], ['Whole', null, 1]]);
  assert.deepEqual(r.unclaimed, ['Ui/src/app.tsx']);
});

test('codeAreaDrift does not let one repo claim another repo\'s identical path', () => {
  const files = ['Api/src/x.cs', 'Ui/src/x.cs'];
  const r = Core.codeAreaDrift(Core.parse(model(el('Api', { 'd.code': 'src/**', 'd.repo': 'Api', 'd.risk': 'low' }))), files);
  assert.equal(r.areas[0].matched, 1);
  assert.deepEqual(r.unclaimed, ['Ui/src/x.cs']);
});

test('codeAreaDrift hints at a folder inside the named repo', () => {
  const r = Core.codeAreaDrift(Core.parse(model(el('Api', { 'd.code': 'src', 'd.repo': 'Api', 'd.risk': 'low' }))), ['Api/src/a.cs', 'Api/src/b.cs']);
  assert.match(r.areas[0].hint, /folder with 2 files/);
});

// DC009 is repo-aware: d.code is relative to the element's effective d.repo (its own or the nearest ancestor's).
const dc9 = text => findings(text, 'DC009');
test('DC009: the same pattern in two different repos is not an overlap', () => {
  assert.deepEqual(dc9(model(el('Api', { 'd.code': 'src/**', 'd.risk': 'low', 'd.repo': 'Api' }), el('Ui', { 'd.code': 'src/**', 'd.risk': 'low', 'd.repo': 'Ui' }))), []);
});
test('DC009: the same pattern in the same repo is still an overlap', () => {
  assert.equal(dc9(model(el('A', { 'd.code': 'src/**', 'd.risk': 'low', 'd.repo': 'Api' }), el('B', { 'd.code': 'src/**', 'd.risk': 'low', 'd.repo': 'Api' }))).length, 1);
});
test('DC009: with no d.repo on one side the patterns are compared as written', () => {
  assert.equal(dc9(model(el('A', { 'd.code': 'src/**', 'd.risk': 'low', 'd.repo': 'Api' }), el('B', { 'd.code': 'src/**', 'd.risk': 'low' }))).length, 1);
  assert.equal(dc9(model(el('A', { 'd.code': 'src/**', 'd.risk': 'low' }), el('B', { 'd.code': 'src/**', 'd.risk': 'low' }))).length, 1);
});
test('DC009: d.repo is inherited from the container', () => {
  const sys = (repoB) => `workspace { model { s = softwareSystem "S" {
    a = container "A" { properties { "d.repo" "Api" }
      ac = component "AC" { properties { "d.code" "src/**" "d.risk" "low" } } }
    b = container "B" { properties { "d.repo" "${repoB}" }
      bc = component "BC" { properties { "d.code" "src/**" "d.risk" "low" } } }
  } } }`;
  assert.deepEqual(dc9(sys('Ui')), []);
  assert.equal(dc9(sys('Api')).length, 1);
});
test('DC009: the reserved acceptance path is still refused in any repo', () => {
  assert.equal(dc9(model(el('A', { 'd.code': 'tests/**', 'd.risk': 'low', 'd.repo': 'Api' }))).length, 1);
});
