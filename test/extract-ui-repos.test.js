const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { extract } = require('../extract/index.js');

const FULL = path.join(__dirname, '..', 'fixtures', 'fullstack');
const WEB = path.join(__dirname, '..', 'fixtures', 'screens', 'web');
const API = path.join(FULL, 'api');
const GROUPED = { Web: { Orders: ['src/pages/Orders/**'], Settings: ['src/views/Settings/**'] } };

test('repos: ui.screens grouped by repo builds the UI graph of that repo, paths prefixed with the repo key', async () => {
  const r = await extract({ Api: API, Web: WEB }, { ui: { screens: GROUPED } });
  assert.ok(!r.error, r.error);
  const g = r.facts.ui;
  assert.equal(g.schema, 'designc.ui.graph/1');
  assert.equal(g.repo, 'Api + Web');
  assert.deepEqual(g.screens.map(s => s.name), ['Orders', 'Settings']);
  assert.deepEqual(g.screens[0].roots, ['Web/src/pages/Orders/OrderRow.tsx', 'Web/src/pages/Orders/OrdersPage.test.tsx', 'Web/src/pages/Orders/OrdersPage.tsx']);
  const names = g.controls.filter(c => c.screen === 'Orders').map(c => c.name).sort();
  assert.ok(names.includes('New order') && names.includes('Search orders'), names.join(', '));
  assert.ok(g.controls.length >= 4);
  for (const c of g.controls) { assert.match(c.file, /^Web\/src\//); assert.match(c.component, /^Web\/src\/.*#\w+$/); assert.match(c.id, /^\w+:Web\/src\//); }
  assert.ok(g.components.every(c => /^Web\//.test(c.file) && c.id.startsWith(c.file + '#')));
  assert.ok(g.controls.some(c => c.screen === 'Settings' && c.role === 'checkbox'));
});

test('repos: the flat form means the codebase, which a repos design lacks: listed, nothing guessed', async () => {
  const r = await extract({ Api: API, Web: WEB }, { ui: { screens: { Orders: ['src/pages/Orders/**'] } } });
  assert.deepEqual(r.facts.ui.screens, []);
  assert.ok(r.facts.ui.unresolved.some(u => /ui\.screens\.Orders names the codebase, but this design reads repos \(Api, Web\)/.test(u.what)));
});

test('repos: the screen-first form can span repos; one screen holds the roots of both', async () => {
  const r = await extract({ Web: WEB, Admin: WEB }, { ui: { screens: { Orders: { Web: ['src/pages/Orders/OrdersPage.tsx'], Admin: ['src/pages/Orders/OrderRow.tsx'] } } } });
  const s = r.facts.ui.screens;
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].roots, ['Admin/src/pages/Orders/OrderRow.tsx', 'Web/src/pages/Orders/OrdersPage.tsx']);
  assert.ok(r.facts.ui.controls.every(c => c.screen === 'Orders' && /^(Web|Admin)\//.test(c.file)));
});

test('repos: an unmatched pattern is reported once, and a single folder still builds as before', async () => {
  const r = await extract({ Api: API, Web: WEB }, { ui: { screens: { Web: { Nope: ['src/none/**'] } } } });
  assert.equal(r.facts.ui.unresolved.filter(u => /"src\/none\/\*\*" matches no source file/.test(u.what)).length, 1);
  const one = await extract(WEB, { ui: { screens: { Orders: ['src/pages/Orders/**'], codebase: { Settings: ['src/views/Settings/**'] } } } });
  assert.deepEqual(one.facts.ui.screens.map(s => s.name), ['Orders', 'Settings']);
  assert.equal(one.facts.ui.repo, 'codebase');
  assert.ok(one.facts.ui.controls.every(c => !/^Web\//.test(c.file)));
});
