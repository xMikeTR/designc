#!/usr/bin/env node
// Stands in for `factory-s2 kit status|add --app <dir> [--update] --json` in e2e (made-up kit, version 4). No dotnet, no Factory.
// missing: no ui-contract/preview/KIT_VERSION in the app; add writes the four files and KIT_VERSION; then status says current.
const fs = require('fs');
const path = require('path');
const a = process.argv.slice(2);
if (a[0] !== 'kit' || !['status', 'add'].includes(a[1])) { process.stderr.write('usage: kit status|add --app <dir> [--update] [--json]\n'); process.exit(2); }
const app = a[a.indexOf('--app') + 1];
if (!app) { process.stderr.write('--app is required\n'); process.exit(2); }
const dir = path.join(app, 'ui-contract', 'preview'), ver = path.join(dir, 'KIT_VERSION');
if (a[1] === 'status') {
  const has = fs.existsSync(ver);
  process.stdout.write(JSON.stringify({ state: has ? 'current' : 'missing', factory_version: 4, app_version: has ? 4 : null, edited: [] }));
  process.exit(0);
}
fs.mkdirSync(dir, { recursive: true });
for (const [f, t] of [['mockup.html', '<html></html>'], ['mockup-page.tsx', 'page'], ['mockup-logic.ts', 'logic'], ['SpecPreview.tsx', 'export {}'], ['KIT_VERSION', '4\n']]) fs.writeFileSync(path.join(dir, f), t);
process.stdout.write('{"ok":true}');
process.exit(0);
