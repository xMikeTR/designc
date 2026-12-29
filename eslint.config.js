// Bug-finding lint only (no formatting). Existing findings are ratcheted by lint-baseline.json: see scripts/lint-ratchet.js.
const fs = require('fs');
const path = require('path');
const js = require('@eslint/js');
const globals = require('globals');
const promise = require('eslint-plugin-promise');

// Renderer files are classic <script> tags, so a top-level const/function in one file is a global in the others.
// Collect those names so no-undef still catches a real typo.
function rendererGlobals() {
  const out = {};
  const dirs = [path.join(__dirname, 'renderer'), path.join(__dirname, 'renderer', 'canvas')];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith('.js')) continue;
      const src = fs.readFileSync(path.join(d, f), 'utf8');
      // UMD-style attach: `root.Records = factory()`, `window.X = ...`.
      for (const m of src.matchAll(/\b(?:root|window|globalThis|self)\.([A-Z][\w$]*)\s*=(?!=)/g)) out[m[1]] = 'writable';
      for (const m of src.matchAll(/^(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)([^\n]*)/gm)) {
        out[m[1]] = 'writable';
        // `let a = null, b = null, c;` on one line: pick up the later names too (approximate, first line only).
        if (/^(?:const|let|var)/.test(m[0])) for (const x of m[2].matchAll(/,\s*([A-Za-z_$][\w$]*)\s*(?==(?!=)|;|,|$)/g)) out[x[1]] = 'writable';
      }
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
  { ignores: ['node_modules/**', 'dist/**', 'fixtures/**', 'sample-codebase/**', 'sample-registry/**', 'docs/**', 'python/**', 'audit/tools/**', 'docker/**', '**/*.mjs'] },
  js.configs.recommended,
  promise.configs['flat/recommended'],
  {
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
    },
  },
  // Main process, scripts, tools, tests, e2e: CommonJS on Node.
  {
    files: ['**/*.js'],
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
