// Bug-finding lint only (no formatting). Existing findings are ratcheted by lint-baseline.json: see scripts/lint-ratchet.js.
const fs = require('fs');
const path = require('path');
const js = require('@eslint/js');
const globals = require('globals');
const promise = require('eslint-plugin-promise');

// Renderer files are classic <script> tags, so a top-level const/function/class in one file is a global in the others.
// Collect exactly those bindings (and UMD-style `root.X = ...` attaches) from the parsed source, so no-undef still
// catches a real typo. espree comes with eslint.
function bindingNames(node, out) {
  if (!node) return;
  if (node.type === 'Identifier') out.push(node.name);
  else if (node.type === 'ObjectPattern') for (const p of node.properties) bindingNames(p.type === 'RestElement' ? p.argument : p.value, out);
  else if (node.type === 'ArrayPattern') for (const e of node.elements) bindingNames(e, out);
  else if (node.type === 'AssignmentPattern') bindingNames(node.left, out);
  else if (node.type === 'RestElement') bindingNames(node.argument, out);
}
function topLevelNames(ast) {
  const names = [];
  const decl = (n) => {
    if (n.type === 'VariableDeclaration') for (const d of n.declarations) bindingNames(d.id, names);
    else if ((n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') && n.id) names.push(n.id.name);
  };
  for (const n of ast.body) decl(n);
  return names;
}
// `root.X = ...`, `window.X = ...` anywhere in the file (the UMD wrapper puts them inside a function).
function attachedNames(node, out) {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && !node.left.computed &&
      node.left.object.type === 'Identifier' && ['root', 'window', 'globalThis', 'self'].includes(node.left.object.name) &&
      node.left.property.type === 'Identifier') out.push(node.left.property.name);
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (Array.isArray(v)) v.forEach(c => attachedNames(c, out)); else if (v && typeof v.type === 'string') attachedNames(v, out);
  }
}
function sharedNames(espree, src) {
  const ast = espree.parse(src, { ecmaVersion: 'latest', sourceType: 'script' });
  const names = topLevelNames(ast);
  attachedNames(ast, names);
  return names;
}
function rendererGlobals() {
  const out = {};
  const espree = require('espree'); // a missing espree must throw
  const dirs = [path.join(__dirname, 'renderer'), path.join(__dirname, 'renderer', 'canvas'), path.join(__dirname, 'renderer', 'runtime'), path.join(__dirname, 'renderer', 'calibration')];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith('.js')) continue;
      const src = fs.readFileSync(path.join(d, f), 'utf8'); // a read error must throw
      let names;
      // A renderer file that does not parse has no globals to discover; ESLint reports its parse error when it lints that file.
      try { names = sharedNames(espree, src); }
      catch (e) { if (e instanceof SyntaxError) continue; throw e; }
      for (const n of names) out[n] = 'writable';
    }
  }
  // Short generic names (n, c, r, md, obj, req, ...) are top-level in one file but are locals everywhere else; as
  // globals they would hide a real typo in any other file. Only `esc` is a genuinely shared short helper.
  for (const k of Object.keys(out)) if (k !== 'esc' && (/^[a-z]\w{0,2}$/.test(k) || GENERIC.has(k))) delete out[k];
  return out;
}
const GENERIC = new Set(['obj', 'req', 'cap', 'off', 'pts', 'pct', 'hot', 'uid', 'pl']);

const nodeGlobals = { ...globals.node };
const testGlobals = { ...globals.node };

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'fixtures/**', 'sample-codebase/**', 'sample-registry/**', 'docs/**', 'python/**', 'audit/tools/**', 'docker/**', 'playwright-report/**', 'test-results/**', '**/*.mjs'] },
  js.configs.recommended,
  promise.configs['flat/recommended'],
  {
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
    },
  },
  // Main process, scripts, tools, tests, e2e: CommonJS on Node (.cjs files are CommonJS too).
  {
    files: ['**/*.js', '**/*.cjs'],
    ignores: ['renderer/**', 'demo/live-booking/app/app.js'], // the sandboxed renderer has no process, Buffer or __dirname
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 'latest', globals: nodeGlobals },
  },
  // Renderer: browser scripts, many dual-loaded (window global plus module.exports for node:test).
  {
    files: ['renderer/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      ecmaVersion: 'latest',
      globals: { ...globals.browser, host: 'readonly', jsyaml: 'readonly', monaco: 'readonly', Terminal: 'readonly', FitAddon: 'readonly', module: 'writable', require: 'readonly', ...rendererGlobals() },
    },
    rules: {
      // Top-level names are shared across script files, so they are not "unused" and not "redeclared" builtins.
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', vars: 'local' }],
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
  },
  // Dual-loaded renderer files that guard `typeof Buffer !== 'undefined'` so node:test can run them; no other renderer file may use it.
  {
    files: ['renderer/parity.js', 'renderer/setup.js'],
    languageOptions: { globals: { Buffer: 'readonly' } },
  },
  // The live-booking demo's page script runs in the browser.
  {
    files: ['demo/live-booking/app/app.js'],
    languageOptions: { sourceType: 'script', ecmaVersion: 'latest', globals: { ...globals.browser } },
  },
  // Recorder adapters run page code through Playwright evaluate, so browser names appear in Node files.
  {
    files: ['recorder/**/*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  // Tests run on node:test.
  {
    files: ['test/**/*.js', 'e2e/**/*.js'],
    languageOptions: { globals: testGlobals },
  },
  // Page-evaluated code in e2e runs in the browser too.
  {
    files: ['e2e/**/*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser, host: 'readonly', jsyaml: 'readonly', monaco: 'readonly', Terminal: 'readonly', FitAddon: 'readonly', ...rendererGlobals() } },
  },
];
