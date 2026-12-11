// Code areas from the code map (renderer/core-areas.js): the suggester reads only the model and facts.json.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const PP = require("../renderer/pathpattern.js");
const { dotnet, js, model } = require('./fixtures/areas-facts.js');

const dn = (body) => Core.parse(model(body));
const API = 'api = container "Shop.Api" "" "ASP.NET"';
const WORKER = 'worker = container "Shop.Worker" "" ".NET"';
const byName = (r, n) => r.areas.find(a => a.name === n);

test('a container with no designed components gets one area on the container, and a shared library is not guessed', () => {
  const r = Core.suggestAreasFromFacts(dn(`${API}\n${WORKER}`), dotnet);
  assert.deepEqual(byName(r, 'Shop.Api').patterns, ['src/Shop.Api/**', 'src/Shop.Data/**']);
  assert.deepEqual(byName(r, 'Shop.Worker').patterns, ['src/Shop.Worker/**']);
  assert.equal(byName(r, 'Shop.Api').risk, 'medium');
  // Shop.Core is used by Api and Worker: shared; Shop.Data only by Api: Api's.
  assert.equal(r.shared.length, 1);
  assert.deepEqual(r.shared[0].files, ['src/Shop.Core/Money.cs', 'src/Shop.Core/Shop.Core.csproj']);
  assert.deepEqual(r.shared[0].nodes.sort(), ['Shop.Api', 'Shop.Worker']);
});

test('a library used by one container is that container\'s: its folder joins the area', () => {
  const r = Core.suggestAreasFromFacts(dn(API), dotnet);
  assert.ok(byName(r, 'Shop.Api').patterns.includes('src/Shop.Data/**'));
  assert.ok(byName(r, 'Shop.Api').patterns.includes('src/Shop.Api/**'));
  // The worker is a code-map node too (not designed), so Shop.Core is still shared with it and stays unowned.
  assert.equal(r.shared.length, 1);
});

test('level comes from the design: designed components get the areas, the container does not', () => {
  const m = dn(`${API} {\n o = component "Orders"\n c = component "Catalog"\n}`);
  const r = Core.suggestAreasFromFacts(m, dotnet);
  assert.equal(byName(r, 'Shop.Api'), undefined);
  assert.deepEqual(byName(r, 'Orders').patterns, ['src/Shop.Api/Orders/**']);
  assert.deepEqual(byName(r, 'Catalog').patterns, ['src/Shop.Api/Catalog/**']);
  assert.equal(byName(r, 'Orders').container, 'Shop.Api');
  // container-level files outside any component are not guessed
  assert.ok(r.noOwner.some(g => g.files.includes('src/Shop.Api/Program.cs')));
});

test('a code component the design lacks is listed, and its files are not given away', () => {
  const m = dn(`${API} {\n o = component "Orders"\n}`);
  const r = Core.suggestAreasFromFacts(m, dotnet);
  assert.deepEqual(r.unmatched.filter(u => u.kind === 'component').map(u => u.name), ['Catalog']);
  assert.deepEqual(byName(r, 'Orders').patterns, ['src/Shop.Api/Orders/**']);
});

test('a code container the model lacks is listed under no design element', () => {
  const r = Core.suggestAreasFromFacts(dn(API), dotnet);
  const u = r.unmatched.find(x => x.name === 'Shop.Worker');
  assert.equal(u.kind, 'container');
  assert.ok(u.files >= 3);
  assert.equal(byName(r, 'Shop.Worker'), undefined);
});

test('d.aka matches a differently named element', () => {
  const m = dn('api = container "Storefront API" { properties { "d.aka" "Shop.Api" } }');
  assert.ok(byName(Core.suggestAreasFromFacts(m, dotnet), 'Storefront API'));
});

test('unclaimed files fall to the nearest folder owned by one node; otherwise No owner, grouped by top folder, never guessed', () => {
  const f = { ...dotnet, files: [...dotnet.files, 'src/Shop.Api/Notes/todo.txt', 'src/loose.txt'] };
  const r = Core.suggestAreasFromFacts(dn(`${API}\n${WORKER}`), f);
  assert.deepEqual(byName(r, 'Shop.Api').patterns.filter(p => p.startsWith('src/Shop.Api')), ['src/Shop.Api/**']);
  assert.equal(r.areas.find(a => a.name === 'Shop.Api').files, byName(r, 'Shop.Api').files);
  const all = r.noOwner.flatMap(g => g.files);
  assert.ok(all.includes('src/loose.txt'));
  assert.ok(!all.includes('src/Shop.Api/Notes/todo.txt'));
  assert.ok(r.noOwner.some(g => g.folder === '(root)' && g.files.includes('README.md')));
});

test('compression: a mixed folder names exact files, a pure folder is one pattern, no area reaches another element\'s files', () => {
  const f = { ...dotnet, files: [...dotnet.files, 'src/Shop.Api/Orders/Extra.cs'] };
  const m = dn(`${API} {\n o = component "Orders"\n}\n${WORKER}`);
  const r = Core.suggestAreasFromFacts(m, { ...f, components: [...f.components, { id: 'c_w', container: 'Shop.Worker', name: 'Jobs', files: ['src/Shop.Api/Orders/OrdersService.cs'] }] });
  const o = byName(r, 'Orders');
  assert.ok(!o.patterns.includes('src/Shop.Api/Orders/**'), 'Orders folder is mixed with a file of the worker');
  assert.ok(o.patterns.includes('src/Shop.Api/Orders/OrdersController.cs'));
  assert.ok(!o.patterns.includes('src/Shop.Api/Orders/OrdersService.cs'));
});

test('d.repo: patterns are relative to the repo, and a repo-less element in a split registry gets d.repo written', () => {
  const m = Core.parse(model('a = container "api" { properties { "d.repo" "Api" } }\n u = container "ui"'));
  const r = Core.suggestAreasFromFacts(m, js);
  assert.deepEqual(byName(r, 'api').patterns, ['lib/**']);
  assert.equal(byName(r, 'api').repo, 'Api');
  assert.equal(byName(r, 'api').addRepo, undefined);
  assert.equal(byName(r, 'ui').addRepo, true);
  assert.equal(byName(r, 'ui').repo, 'Ui');
  const w = Core.applyAreas(model('a = container "api" { properties { "d.repo" "Api" } }\n u = container "ui"'), r.areas);
  assert.ok(!w.error, w.error);
  assert.match(w.text, /"d\.repo" "Ui"/);
});

test('two repos that both own the same pattern are both offered (DC009 is repo-aware)', () => {
  const m = Core.parse(model('a = container "api"\n u = container "ui"'));
  const f = { ...js, files: ['Api/lib/package.json', 'Api/lib/x.js', 'Ui/app/package.json', 'Ui/lib/y.js'] };
  const r = Core.suggestAreasFromFacts(m, f);
  assert.equal(r.areas.length, 2);
  assert.equal(r.skipped.length, 0);
  assert.deepEqual(r.areas.map(a => [a.repo, ...a.patterns]), [['Api', 'lib/**'], ['Ui', 'app/**', 'lib/**']]); // lib/** is in both repos
  const w = Core.applyAreas(model('a = container "api"\n u = container "ui"'), r.areas);
  assert.ok(!w.error, w.error);
});

test('extract.exclude keeps vendored files out of the patterns', () => {
  const m = Core.parse(model('u = container "ui"'));
  const r = Core.suggestAreasFromFacts(m, js, { exclude: ['Ui/public/**'] });
  assert.deepEqual(byName(r, 'ui').patterns, ['app/**']);
  assert.equal(byName(r, 'ui').files, 3);
  assert.deepEqual(byName(Core.suggestAreasFromFacts(m, js), 'ui').patterns, ['app/**', 'public/**']);
});

test('fill gaps only: an element with d.code is left alone and its files are not reached', () => {
  const m = dn(`api = container "Shop.Api" { properties { "d.code" "src/Shop.Api/**" "d.risk" "low" } }\n${WORKER}`);
  const r = Core.suggestAreasFromFacts(m, dotnet);
  assert.equal(byName(r, 'Shop.Api'), undefined);
  assert.deepEqual(byName(r, 'Shop.Worker').patterns, ['src/Shop.Worker/**']);
  const w = Core.applyAreas(model(`api = container "Shop.Api" { properties { "d.code" "src/Shop.Api/**" "d.risk" "low" } }\n${WORKER}`), r.areas);
  assert.equal(w.text.match(/"d\.code" "src\/Shop\.Api\/\*\*"/g).length, 1);
});

test('one level per branch: a component with d.code blocks the container, others still get areas', () => {
  const m = dn(`${API} {\n o = component "Orders" { properties { "d.code" "src/Shop.Api/Orders/**" "d.risk" "low" } }\n c = component "Catalog"\n}`);
  const r = Core.suggestAreasFromFacts(m, dotnet);
  assert.equal(byName(r, 'Shop.Api'), undefined);
  assert.equal(byName(r, 'Orders'), undefined);
  assert.deepEqual(byName(r, 'Catalog').patterns, ['src/Shop.Api/Catalog/**']);
});

test('a chosen owner takes the shared files', () => {
  const m = dn(`${API}\n${WORKER}`);
  const r0 = Core.suggestAreasFromFacts(m, dotnet);
  const pick = r0.shared[0].candidates.find(c => c.name === 'Shop.Worker').id;
  const r = Core.suggestAreasFromFacts(m, dotnet, { sharedOwners: { [r0.shared[0].key]: pick } });
  assert.equal(r.shared.length, 0);
  assert.ok(byName(r, 'Shop.Worker').patterns.includes('src/Shop.Core/**'));
});

test('applied areas pass DC000 and DC009, and nothing is written for an invalid row', () => {
  const text = model(`${API}\n${WORKER}`);
  const r = Core.suggestAreasFromFacts(Core.parse(text), dotnet);
  const w = Core.applyAreas(text, r.areas);
  assert.ok(!w.error, w.error);
  const m = Core.parse(w.text);
  assert.equal(Core.check(m, { chainHops: 4 }).filter(d => d.code === 'DC000' || d.code === 'DC009').length, 0);
  assert.equal(Core.applyAreas(text, [{ ...r.areas[0], risk: 'nope' }]).error !== undefined, true);
  assert.equal(Core.applyAreas(text, [{ ...r.areas[0], patterns: ['../x'] }]).error !== undefined, true);
  assert.equal(Core.applyAreas(text, []).error !== undefined, true);
});

test('no patterns reach the reserved acceptance path', () => {
  const m = Core.parse(model('u = container "ui"'));
  const f = { ...js, repos: undefined, projects: [{ name: 'ui', kind: 'app', file: 'package.json', refs: [] }], elements: [{ name: 'ui', kind: 'container', project: 'package.json' }], files: ['package.json', 'src/a.ts', 'tests/acceptance/x.spec.ts', 'tests/unit/y.ts'] };
  const r = Core.suggestAreasFromFacts(m, f);
  const a = byName(r, 'ui');
  assert.ok(a, JSON.stringify(r));
  assert.ok(!a.patterns.some(p => p === 'tests/**' || p.includes('acceptance')));
  assert.ok(a.patterns.includes('tests/unit/**'));
  const w = Core.applyAreas(model('u = container "ui"'), r.areas);
  assert.ok(!w.error, w.error);
});

test('it never throws and gives nothing for missing input', () => {
  for (const bad of [null, {}, { files: 'x' }, { files: [1, null] }, { files: ['a'], projects: [{}], components: [{}] }]) assert.doesNotThrow(() => Core.suggestAreasFromFacts(dn(API), bad));
  assert.deepEqual(Core.suggestAreasFromFacts(null, dotnet).areas, []);
  assert.deepEqual(Core.suggestAreasFromFacts(dn(API), null).areas, []);
});

// ---- property: for any generated facts, areas never overlap and cover every claimed file of matched elements
function rng(seed) { let s = seed; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; }
test('property: areas never overlap each other and cover every file owned by a matched element', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed), pick = a => a[Math.floor(r() * a.length)];
    const names = ['alpha', 'beta', 'gamma'].slice(0, 1 + Math.floor(r() * 3));
    const dirs = ['a', 'b', 'c', 'd'];
    const projects = names.map(n => ({ name: n, kind: 'web', file: `${n}/${n}.proj`, refs: [] }));
    const files = new Set(projects.map(p => p.file));
    for (let i = 0; i < 25; i++) files.add([pick(names.concat('shared', 'misc')), pick(dirs), r() < 0.5 ? pick(dirs) : null, `f${i}.x`].filter(Boolean).join('/'));
    const comps = [];
    for (const f of files) if (r() < 0.2) { const n = pick(names); comps.push({ id: `c${comps.length}`, container: n, name: 'K' + comps.length, files: [f] }); }
    const facts = { projects, elements: names.map(n => ({ name: n, kind: 'container', project: `${n}/${n}.proj` })), components: comps, files: [...files] };
    const m = Core.parse(model(names.filter(() => r() < 0.8 || true).map(n => `${n} = container "${n}"`).join('\n')));
    const res = Core.suggestAreasFromFacts(m, facts);
    assert.equal(res.error, undefined);
    const owner = new Map();
    for (const a of res.areas) for (const f of facts.files) if (a.patterns.some(p => PP.matches(p, f))) {
      assert.ok(!owner.has(f), `seed ${seed}: ${f} in two areas`);
      owner.set(f, a.name);
    }
    for (const a of res.areas) assert.equal([...owner.values()].filter(x => x === a.name).length, a.files, `seed ${seed}: ${a.name} covers exactly its files`);
    const text = model(names.map(n => `${n} = container "${n}"`).join('\n'));
    if (res.areas.length) { const w = Core.applyAreas(text, res.areas); assert.ok(!w.error, `seed ${seed}: ${w.error}`); }
  }
});

// ---- K7: new code (designed, no match in the code map)
test('new code: an element the map lacks gets a folder beside its siblings', () => {
  const m = dn(`${API} {\n o = component "Orders"\n r = component "Refund Policy"\n}`);
  const res = Core.suggestAreasFromFacts(m, dotnet);
  const n = Core.suggestNewAreas(m, dotnet, res);
  assert.deepEqual(n.map(a => a.name), ['Refund Policy']);
  assert.equal(n[0].pattern, 'src/Shop.Api/refund-policy/**');
  assert.equal(n[0].isNew, true);
  assert.equal(n[0].container, 'Shop.Api');
  assert.equal(n[0].risk, 'medium');
});

test('new code: a container with no sibling known falls back to src/<kebab>/**; matched, blocked and external elements are not offered', () => {
  const m = dn(`${API}\nbill = container "BillingService"\nx = container "Ext" { tags "External" }\nd = container "Done" { properties { "d.code" "src/done/**" "d.risk" "low" } }`);
  const n = Core.suggestNewAreas(m, dotnet, Core.suggestAreasFromFacts(m, dotnet));
  assert.deepEqual(n.map(a => a.name), ['BillingService']);
  // siblings with a d.code ("src/done/**") give the base folder
  assert.equal(n[0].pattern, 'src/billing-service/**');
  const bare = Core.suggestNewAreas(dn('b = container "Billing"'), { files: [] }, Core.suggestAreasFromFacts(dn('b = container "Billing"'), { files: [] }));
  assert.equal(bare[0].pattern, 'src/billing/**');
});

test('new code: a component of a matched container goes under that container\'s project folder', () => {
  const m = dn(`${API} {\n x = component "Loyalty"\n}`);
  const f = { ...dotnet, components: [] };
  const n = Core.suggestNewAreas(m, f, Core.suggestAreasFromFacts(m, f));
  assert.equal(n.find(a => a.name === 'Loyalty').pattern, 'src/Shop.Api/loyalty/**');
});

test('applyAreas writes new rows with the edited folder, and refuses a leading slash, .. or empty pattern', () => {
  const text = model('b = container "Billing"');
  const m = Core.parse(text);
  const [row] = Core.suggestNewAreas(m, { files: [] }, Core.suggestAreasFromFacts(m, { files: [] }));
  const w = Core.applyAreas(text, [{ ...row, patterns: ['services/billing/**'], risk: 'high' }]);
  assert.ok(!w.error, w.error);
  assert.match(w.text, /"d\.code" "services\/billing\/\*\*"/);
  assert.match(w.text, /"d\.risk" "high"/);
  for (const p of ['/abs/**', '../x/**', 'a/../b/**', '', '  ']) assert.ok(Core.applyAreas(text, [{ ...row, patterns: [p] }]).error, p);
});
