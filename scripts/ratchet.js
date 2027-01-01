#!/usr/bin/env node
/* Size and CRAP ratchet. Two rules, both "block on growth only"; the baseline is ratchet-baseline.json.
   1. Size: a source file over 1000 lines blocks when it is new. A file already over 1000 is frozen at its line count: it may shrink, never grow.
   2. CRAP, per function: CRAP = comp^2 * (1 - cov)^3 + comp (comp = cyclomatic complexity from ESLint's `complexity` rule, cov = line coverage
      of the function's lines, 0..1), limit 30. A function over 30 that is not in the baseline blocks. A function in the baseline may not score higher.
      The baseline lists, per file, only the functions over 30 with their score, so the count of over-30 functions per file can only rise through a new key.
   Function key = file + path of enclosing function names joined with ">" (`outer>inner`); an unnamed function is `<anon>`; a repeated path gets #2, #3 in source order.
   Line numbers are never part of the key, so moving code does not matter; renaming a function, or adding a same-named sibling earlier in the file, does.
   Coverage: node's lcov (coverage/lcov.info, from `npm run test:coverage`). A function with no coverage data is judged at cov 0 when its file is new to the baseline
   (not in baseline.files), and skipped when the file is already known (as the Factory does).
   node scripts/ratchet.js                   check size, and CRAP when coverage/lcov.info exists (--require-coverage makes a missing file an error; --size-only skips CRAP)
   node scripts/ratchet.js --update          rewrite the baseline from the current state and print everything that ROSE, so a human notices
   node scripts/ratchet.js --coverage-run    run the unit tests with coverage (writes coverage/lcov.info); exits with the test exit code */
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BASELINE = path.join(ROOT, 'ratchet-baseline.json');
const LCOV = path.join(ROOT, 'coverage', 'lcov.info');
const MAX_LINES = 1000;
const MAX_CRAP = 30;

const SOURCE_EXT = /\.(js|cjs|mjs|ts|tsx|py)$/;
const EXCLUDED_DIR = /^(node_modules|dist|docs|docker|fixtures|sample-codebase|sample-registry|audit\/tools|python\/build|playwright-report|test-results|coverage)\/|(^|\/)(testdata|test-data|__snapshots__|__pycache__)\//;
const TEST_FILE = /^(test|tests|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

function toPosix(p) { return p.split(path.sep).join('/'); }
function round1(n) { return Math.round(n * 10) / 10; }

// ---- size ----
function isGenerated(text) { return /GENERATED/.test(text.split('\n', 3).join('\n')); }
function lineCount(text) { let n = 0; for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) n++; return n; } // wc -l
function isSourceFile(rel) { return SOURCE_EXT.test(rel) && !EXCLUDED_DIR.test(rel); }

// Fallback when git cannot list files (the selfcheck container: the worktree's .git points outside the mount).
function walkFiles(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walkFiles(dir, r)); else out.push(r);
  }
  return out;
}

function listSourceFiles() {
  let all;
  try { all = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n'); }
  catch { all = walkFiles(ROOT); }
  return [...new Set(all.filter(Boolean))].filter(isSourceFile).filter(f => fs.existsSync(path.join(ROOT, f))).sort();
}

// { file: lines } for every non-generated source file.
function measureSizes(files) {
  const out = {};
  for (const f of files) { const t = fs.readFileSync(path.join(ROOT, f), 'utf8'); if (!isGenerated(t)) out[f] = lineCount(t); }
  return out;
}

function checkSize(sizes, baseSize) {
  const violations = [];
  for (const [file, n] of Object.entries(sizes)) {
    const was = baseSize[file];
    if (was !== undefined) { if (n > was) violations.push(`${file}: ${n} lines > baseline ${was} (size ratchet)`); }
    else if (n > MAX_LINES) violations.push(`${file}: ${n} lines > ${MAX_LINES}, new file (size ratchet)`);
  }
  return violations;
}
// What the baseline holds for size: files over the limit, at their current count.
function frozenSizes(sizes) { const o = {}; for (const [f, n] of Object.entries(sizes)) if (n > MAX_LINES) o[f] = n; return o; }

// ---- complexity ----
// ESLint reports `complexity` at the function HEAD only (endLine is the head's), so the body's end comes from RANGE_RULE, a tiny rule that reports
// every function-like node's full range. An arrow's head is just its `=>` token, so it pairs with the innermost arrow range containing that token; any
// other head pairs with the first range node starting inside the head (a method's head starts at its key, its function node at the `(`). Without a pair
// the head's own end is used.
const RANGE_RULE = 'ratchet/fn-range';
const rangePlugin = { rules: { 'fn-range': { create(context) {
  const report = (node) => context.report({ node, message: node.type });
  return { FunctionDeclaration: report, FunctionExpression: report, ArrowFunctionExpression: report, StaticBlock: report, PropertyDefinition: (n) => { if (n.value) report(n); } };
} } } };
const before = (l1, c1, l2, c2) => l1 < l2 || (l1 === l2 && c1 <= c2);

// [{ name|null, comp, start, startCol, end, endCol }] in source order, from ESLint `complexity` messages (max 0 reports every function).
function functionsFromMessages(messages) {
  const fns = [];
  const ranges = messages.filter(m => m.ruleId === RANGE_RULE).sort((a, b) => a.line - b.line || a.column - b.column);
  for (const m of messages) {
    if (m.ruleId !== 'complexity') continue;
    const c = /^(.*?) has a complexity of (\d+)\./.exec(m.message);
    if (!c) continue;
    const nm = /'([^']+)'/.exec(c[1]);
    const hEnd = m.endLine || m.line, hEndCol = m.endColumn || m.column;
    const body = /arrow/i.test(c[1])
      ? ranges.filter(r => r.message === 'ArrowFunctionExpression' && before(r.line, r.column, m.line, m.column) && before(hEnd, hEndCol, r.endLine, r.endColumn)).pop()
      : ranges.find(r => r.message !== 'ArrowFunctionExpression' && before(m.line, m.column, r.line, r.column) && before(r.line, r.column, hEnd, hEndCol));
    fns.push({ name: nm ? nm[1] : null, comp: Number(c[2]), start: m.line, startCol: m.column, end: body ? (body.endLine || body.line) : hEnd, endCol: body ? (body.endColumn || body.column) : hEndCol });
  }
  fns.sort((a, b) => a.start - b.start || a.startCol - b.startCol || b.end - a.end || b.endCol - a.endCol);
  return fns;
}

// Adds `key` to each function (see the header). Input in source order.
function assignKeys(fns) {
  const stack = [], seen = new Map();
  for (const f of fns) {
    while (stack.length && !before(f.start, f.startCol || 0, stack[stack.length - 1].end, stack[stack.length - 1].endCol || Infinity)) stack.pop();
    const parent = stack.length ? stack[stack.length - 1] : null;
    const base = (parent ? parent.path + '>' : '') + (f.name || '<anon>');
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    f.path = base;
    f.key = n === 1 ? base : `${base}#${n}`;
    stack.push(f);
  }
  return fns;
}

async function measureFunctions(files) {
  const { ESLint } = require(require.resolve('eslint', { paths: [ROOT] }));
  const eslint = new ESLint({ cwd: ROOT, warnIgnored: false, overrideConfig: { plugins: { ratchet: rangePlugin }, rules: { complexity: ['warn', { max: 0 }], [RANGE_RULE]: 'warn' } } });
  const js = files.filter(f => /\.[cm]?js$/.test(f) && !TEST_FILE.test(f));
  const results = await eslint.lintFiles(js);
  const out = {};
  for (const r of results) {
    const rel = toPosix(path.relative(ROOT, r.filePath));
    if (isGenerated(fs.readFileSync(r.filePath, 'utf8'))) continue;
    out[rel] = assignKeys(functionsFromMessages(r.messages));
  }
  return out;
}

// ---- coverage ----
// { file: Map(line -> hits) } from lcov text.
function parseLcov(text) {
  const out = {}; let cur = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('SF:')) { cur = new Map(); out[toPosix(path.relative(ROOT, path.resolve(ROOT, line.slice(3).trim())))] = cur; }
    else if (line.startsWith('DA:') && cur) { const [l, h] = line.slice(3).split(','); cur.set(Number(l), Number(h)); }
    else if (line === 'end_of_record') cur = null;
  }
  return out;
}

// Line coverage 0..1 of a function's line range, or null when the lcov has no instrumented line there.
function coverageOf(lines, fn) {
  if (!lines) return null;
  let total = 0, hit = 0;
  for (let l = fn.start; l <= fn.end; l++) { const h = lines.get(l); if (h === undefined) continue; total++; if (h > 0) hit++; }
  return total ? hit / total : null;
}

function crap(comp, cov) { return round1(comp * comp * Math.pow(1 - cov, 3) + comp); }

// { file: { key: score } } for every scored function; `skipped` lists { file, key } with no data in a known file.
function scoreFunctions(funcs, lcov, knownFiles) {
  const scores = {}, skipped = [];
  for (const [file, fns] of Object.entries(funcs)) {
    const known = knownFiles.has(file);
    for (const f of fns) {
      let cov = coverageOf(lcov[file], f);
      if (cov === null) { if (known) { skipped.push({ file, key: f.key }); continue; } cov = 0; }
      (scores[file] = scores[file] || {})[f.key] = crap(f.comp, cov);
    }
  }
  return { scores, skipped };
}

function overLimit(scores) {
  const o = {};
  for (const [file, fns] of Object.entries(scores)) for (const [key, s] of Object.entries(fns)) if (s > MAX_CRAP) (o[file] = o[file] || {})[key] = s;
  return o;
}

function checkCrap(over, baseCrap) {
  const violations = [];
  for (const [file, fns] of Object.entries(over)) for (const [key, s] of Object.entries(fns)) {
    const was = baseCrap[file] && baseCrap[file][key];
    if (was === undefined) violations.push(`${file} ${key}(): CRAP ${s.toFixed(1)} > ${MAX_CRAP}, new function (crap ratchet)`);
    else if (s > was) violations.push(`${file} ${key}(): CRAP ${s.toFixed(1)} > baseline ${was.toFixed(1)} (crap ratchet)`);
  }
  return violations;
}

// Over-30 entries for the new baseline: current ones, plus old ones whose function still exists but had no coverage data this run.
function nextCrap(over, baseCrap, skipped) {
  const out = {};
  for (const [file, fns] of Object.entries(over)) out[file] = { ...fns };
  for (const { file, key } of skipped) { const was = baseCrap[file] && baseCrap[file][key]; if (was !== undefined) (out[file] = out[file] || {})[key] = was; }
  return out;
}

function sortedDeep(o) {
  if (Array.isArray(o) || typeof o !== 'object' || o === null) return o;
  const s = {}; for (const k of Object.keys(o).sort()) s[k] = sortedDeep(o[k]); return s;
}

function readBaseline() {
  const b = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
  return { limits: {}, files: [], size: {}, crap: {}, ...b };
}

function worstOf(obj, n) {
  const all = [];
  for (const [file, fns] of Object.entries(obj)) for (const [key, s] of Object.entries(fns)) all.push({ file, key, s });
  return all.sort((a, b) => b.s - a.s).slice(0, n);
}

function coverageRun() {
  fs.mkdirSync(path.dirname(LCOV), { recursive: true });
  fs.rmSync(LCOV, { force: true }); // a crashed run must not leave a stale file for the check to read
  const args = ['--test', '--experimental-test-coverage', '--test-coverage-exclude=test/**', '--test-coverage-exclude=e2e/**', '--test-coverage-exclude=fixtures/**', '--test-coverage-exclude=node_modules/**',
    '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=lcov', `--test-reporter-destination=${LCOV}`, 'test/**/*.test.js'];
  return spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status ?? 1;
}

// Measures everything a run needs: { sizes, haveLcov, funcs, over, skipped } (funcs, over and skipped are null/empty without coverage).
async function measure(base, useCoverage) {
  const files = listSourceFiles();
  const sizes = measureSizes(files);
  const m = { sizes, haveLcov: useCoverage, funcs: null, over: null, skipped: [] };
  if (!useCoverage) return m;
  m.funcs = await measureFunctions(files);
  const scored = scoreFunctions(m.funcs, parseLcov(fs.readFileSync(LCOV, 'utf8')), new Set(base.files.length ? base.files : Object.keys(m.funcs))); // no baseline yet: every file is known, or the first baseline would freeze all uncovered code at cov 0
  m.skipped = scored.skipped;
  m.over = overLimit(scored.scores);
  return m;
}

function violationsOf(m, base) {
  return [...checkSize(m.sizes, base.size), ...(m.haveLcov ? checkCrap(m.over, base.crap) : [])];
}

function printRose(rose) {
  if (!rose.length) return;
  console.log(`ROSE: ${rose.length} value(s) went up and are now in the baseline. Check each is intended:`);
  for (const r of rose) console.log(`  ${r}`);
}

function runUpdate(m, base) {
  const crapOut = m.haveLcov ? nextCrap(m.over, base.crap, m.skipped) : base.crap;
  const next = { limits: { lines: MAX_LINES, crap: MAX_CRAP }, files: m.haveLcov ? Object.keys(m.funcs).sort() : base.files, size: frozenSizes(m.sizes), crap: crapOut };
  fs.writeFileSync(BASELINE, JSON.stringify(sortedDeep(next), null, 2) + '\n');
  printRose(violationsOf(m, base));
  const nFns = Object.values(crapOut).reduce((a, f) => a + Object.keys(f).length, 0);
  console.log(`ratchet-baseline.json written: ${Object.keys(next.size).length} frozen file(s), ${nFns} function(s) over ${MAX_CRAP}${m.haveLcov ? '' : ' (CRAP section unchanged: no coverage/lcov.info)'}.`);
  return 0;
}

// Baseline entries that are now better (file shrank, function fell to 30 or under or was removed), so the baseline can be lowered.
function improvedCount(m, base) {
  const shrunk = Object.keys(base.size).filter(f => (m.sizes[f] || 0) < base.size[f]).length;
  if (!m.haveLcov) return shrunk;
  const skipped = new Set(m.skipped.map(s => `${s.file}\0${s.key}`));
  let fell = 0;
  for (const [f, fns] of Object.entries(base.crap)) for (const k of Object.keys(fns)) if (!(m.over[f] && m.over[f][k]) && !skipped.has(`${f}\0${k}`)) fell++;
  return shrunk + fell;
}

function printFailure(violations) {
  console.error('Ratchet failed: growth over the baseline is blocked.');
  for (const v of violations) console.error(`  ${v}`);
  console.error('Fix it (split the file, add tests or reduce branching). If a rise is truly intended, `npm run ratchet:update` writes it and says so.');
}

function okMessage(m, base) {
  const n = improvedCount(m, base);
  const note = n ? ` ${n} baseline entr${n === 1 ? 'y is' : 'ies are'} now better: run npm run ratchet:update to lock that in.` : '';
  return `Ratchet ok (size${m.haveLcov ? ' + CRAP' : ' only; CRAP skipped, no coverage/lcov.info: npm run test:coverage'}).${note}`;
}

function runCheck(m, base) {
  const violations = violationsOf(m, base);
  if (violations.length) { printFailure(violations); return 1; }
  console.log(okMessage(m, base));
  return 0;
}

async function main(argv) {
  if (argv.includes('--coverage-run')) return coverageRun();
  const base = readBaseline();
  const useCoverage = !argv.includes('--size-only') && fs.existsSync(LCOV);
  if (!argv.includes('--size-only') && !useCoverage && argv.includes('--require-coverage')) { console.error(`ratchet: ${path.relative(ROOT, LCOV)} is missing: run npm run test:coverage first.`); return 2; }
  if (useCoverage && argv.includes('--require-coverage') && !Object.keys(parseLcov(fs.readFileSync(LCOV, 'utf8'))).length) { console.error('ratchet: coverage/lcov.info has no file records: run npm run test:coverage first.'); return 2; }
  const m = await measure(base, useCoverage);
  return argv.includes('--update') ? runUpdate(m, base) : runCheck(m, base);
}

if (require.main === module) main(process.argv.slice(2)).then(c => process.exit(c)).catch(e => { console.error(e.stack || e); process.exit(2); });
module.exports = { measureFunctions, listSourceFiles, walkFiles, lineCount, isGenerated, isSourceFile, checkSize, frozenSizes, functionsFromMessages, assignKeys, parseLcov, coverageOf, crap, scoreFunctions, overLimit, checkCrap, nextCrap, worstOf, MAX_LINES, MAX_CRAP };
