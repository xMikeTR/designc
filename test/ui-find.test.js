const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Find = require('../extract/ui-find.js');

const WEB = path.join(__dirname, '..', 'fixtures', 'screens', 'web');
function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'find-'));
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
}

test('propose: each child folder of pages/views/screens/routes holding React files is a screen', () => {
  const r = Find.propose([
    'src/pages/Orders/OrdersPage.tsx', 'src/pages/Orders/OrderRow.tsx', 'src/pages/Orders/OrdersPage.test.tsx',
    'src/views/Settings/SettingsView.tsx', 'src/components/Shell.tsx', 'src/pages/Orders/styles.css',
  ]);
  assert.deepEqual(r, { Orders: ['src/pages/Orders/**'], Settings: ['src/views/Settings/**'] });
});

test('propose: a React file directly in the folder is one screen; index, tests and stories are not', () => {
  const r = Find.propose(['app/screens/Login.tsx', 'app/screens/HomeScreen.jsx', 'app/screens/index.tsx', 'app/screens/Login.stories.tsx', 'app/screens/types.d.ts', 'lib/other/Thing.tsx']);
  assert.deepEqual(r, { Login: ['app/screens/Login.tsx'], Home: ['app/screens/HomeScreen.jsx'] });
});

test('propose: folders of non-React files and repos with no page folder propose nothing', () => {
  assert.deepEqual(Find.propose(['src/pages/a/b.ts', 'src/Program.cs', 'src/components/Button.tsx']), {});
});

test('framework: Angular, Vue, Svelte and Razor/Blazor are named; React is not a "no reader" case', () => {
  assert.equal(Find.framework(['angular.json'], '').name, 'Angular');
  assert.equal(Find.framework(['package.json'], '{"dependencies":{"@angular/core":"^17"}}').name, 'Angular');
  assert.equal(Find.framework(['src/App.vue'], '{}').name, 'Vue');
  assert.equal(Find.framework([], '{"dependencies":{"svelte":"^4"}}').name, 'Svelte');
  assert.equal(Find.framework(['Pages/Index.razor'], '').name, 'Razor/Blazor');
  assert.equal(Find.framework(['Views/Home/Index.cshtml'], '').name, 'Razor/Blazor');
  assert.equal(Find.framework(['src/pages/A/A.tsx'], '{"dependencies":{"react":"^18"}}'), null);
});

test('find: walks the repos on disk; an Angular repo says so instead of proposing', async () => {
  const ng = repo({ 'angular.json': '{}', 'package.json': '{"dependencies":{"@angular/core":"^17"}}', 'src/app/pages/home/home.component.ts': '' });
  const nm = repo({ 'node_modules/x/pages/A/A.tsx': '', 'src/pages/Real/Real.tsx': '' });
  try {
    const r = await Find.find({ Web: WEB, Shell: ng, Other: nm });
    assert.deepEqual(r.Web.screens, { Orders: ['src/pages/Orders/**'], Settings: ['src/views/Settings/**'] });
    assert.equal(r.Web.note, undefined);
    assert.deepEqual(r.Shell.screens, {});
    assert.equal(r.Shell.note, 'Screens in Shell look like Angular; designc has no Angular reader yet.');
    assert.deepEqual(r.Other.screens, { Real: ['src/pages/Real/**'] });
  } finally { fs.rmSync(ng, { recursive: true, force: true }); fs.rmSync(nm, { recursive: true, force: true }); }
});
