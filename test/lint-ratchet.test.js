// `npm test` enforces the lint ratchet: no file may gain eslint findings beyond lint-baseline.json (see scripts/lint-ratchet.js).
const test = require('node:test');
const assert = require('node:assert');
const R = require('../scripts/lint-ratchet.js');

test('rises: a higher count or a new file is a rise; a lower or equal count is not', () => {
  const base = { 'a.js': { 'no-undef': 2, 'no-empty': 1 } };
  assert.deepStrictEqual(R.rises(base, { 'a.js': { 'no-undef': 2 } }), []);
  assert.deepStrictEqual(R.rises(base, { 'a.js': { 'no-undef': 3 } }), [{ file: 'a.js', rule: 'no-undef', was: 2, now: 3 }]);
  assert.strictEqual(R.rises(base, { 'b.js': { 'no-empty': 1 } }).length, 1);
  assert.strictEqual(R.rises(base, { 'a.js': { 'no-unused-vars': 1 } }).length, 1);
});

test('lowered: counts only go down and new entries are not added', () => {
  const base = { 'a.js': { x: 3 } };
  assert.deepStrictEqual(R.lowered(base, { 'a.js': { x: 1 }, 'b.js': { x: 1 } }), { 'a.js': { x: 1 } });
  assert.deepStrictEqual(R.lowered(base, { 'a.js': { x: 5 } }), { 'a.js': { x: 3 } });
});

test('the tree does not add eslint findings beyond lint-baseline.json', { skip: !R.eslintAvailable() && 'eslint is not installed', timeout: 120000 }, async () => {
  const up = R.rises(R.readBaseline(), await R.currentCounts());
  assert.deepStrictEqual(up, [], `new lint findings (run npm run lint): ${JSON.stringify(up.slice(0, 10))}`);
});

test('the renderer globals scan does not hide a typo in a short generic name', { skip: !R.eslintAvailable() && 'eslint is not installed', timeout: 120000 }, async () => {
  const { ESLint } = require(require.resolve('eslint', { paths: [require('path').join(__dirname, '..')] }));
  const eslint = new ESLint({ cwd: require('path').join(__dirname, '..') });
  const [res] = await eslint.lintText('function f() { return r + md + esc("x") + toast; }\n', { filePath: 'renderer/zz-lint-probe.js' });
  const undef = res.messages.filter(m => m.ruleId === 'no-undef').map(m => m.message.split("'")[1]);
  assert.deepStrictEqual(undef, ['r', 'md'], 'r and md are locals elsewhere, so they must be flagged; esc and toast are shared helpers');
});

test('the renderer globals are real top-level bindings, not names that follow a comma', { skip: !R.eslintAvailable() && 'eslint is not installed', timeout: 120000 }, async () => {
  const { ESLint } = require(require.resolve('eslint', { paths: [require('path').join(__dirname, '..')] }));
  const eslint = new ESLint({ cwd: require('path').join(__dirname, '..') });
  // `from` and `scope` are arrow-function parameters in renderer/agent.js; bare uses elsewhere throw at run time.
  const [res] = await eslint.lintText('function f() { return from + scope + process.env.X + Buffer.from("a") + __dirname; }\n', { filePath: 'renderer/zz-lint-probe.js' });
  const undef = res.messages.filter(m => m.ruleId === 'no-undef').map(m => m.message.split("'")[1]);
  assert.deepStrictEqual(undef, ['from', 'scope', 'process', 'Buffer', '__dirname']);
});

test('generated Playwright output is not linted', { skip: !R.eslintAvailable() && 'eslint is not installed' }, async () => {
  const { ESLint } = require(require.resolve('eslint', { paths: [require('path').join(__dirname, '..')] }));
  const eslint = new ESLint({ cwd: require('path').join(__dirname, '..') });
  for (const f of ['playwright-report/trace/a.js', 'test-results/x/b.js']) assert.strictEqual(await eslint.isPathIgnored(require('path').join(__dirname, '..', f)), true, f);
});

test('a renderer file that does not parse does not abort loading the eslint config', { skip: !R.eslintAvailable() && 'eslint is not installed' }, () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
  const root = path.join(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-cfg-'));
  try {
    fs.copyFileSync(path.join(root, 'eslint.config.js'), path.join(tmp, 'eslint.config.js'));
    fs.mkdirSync(path.join(tmp, 'renderer'));
    fs.writeFileSync(path.join(tmp, 'renderer', 'broken.js'), 'function (\n');
    const r = cp.spawnSync(process.execPath, ['-e', "require('./eslint.config.js')"], { cwd: tmp, encoding: 'utf8', env: { ...process.env, NODE_PATH: path.join(root, 'node_modules') } });
    assert.strictEqual(r.status, 0, `loading the config threw: ${r.stderr}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
