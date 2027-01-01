#!/usr/bin/env node
/* Size and CRAP ratchet. Two rules, both "block on growth only"; the baseline is ratchet-baseline.json.
   1. Size: a source file over 1000 lines blocks when it is new. A file already over 1000 is frozen at its line count: it may shrink, never grow.
   2. CRAP, per function: CRAP = comp^2 * (1 - cov)^3 + comp (comp = cyclomatic complexity, measured by an in-process ESLint rule; cov = line
      coverage of the function's lines, 0..1), limit 30. The baseline lists every function of complexity 6 or more (5 or less can never pass 30).
      A function not in it that scores over 30 blocks; one in it may not score higher, nor cross 30.
   Function key = file + path of enclosing function names joined with ">" (`outer>inner`); a function is named by its own name, or the variable,
   property or assignment it is the value of; an unnamed one is `<anon>`; a repeated path gets #2, #3 in source order.
   Line numbers are never part of the key, so moving code does not matter; renaming a function, or adding a same-named sibling earlier in the file, does.
   Coverage: node's lcov (coverage/lcov.info, from `npm run test:coverage`). A function with no coverage data is judged at 0% when it is new, and at
   its complexity (the least CRAP can be) when it is in the baseline.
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
// For messages only (the baseline stores CRAP exact): 1 decimal, or more when 1 would make a real rise look like no change.
function fmt(n, other) {
  if (n.toFixed(1) !== other.toFixed(1) || n === other) return n.toFixed(1);
  return n.toFixed(4) !== other.toFixed(4) ? n.toFixed(4) : String(n); // full precision when 4 decimals still collapse them
}

// ---- size ----
function isGenerated(text) { return /^\s*(\/\*|\/\/|#)\s*GENERATED\b/m.test(text.split('\n', 3).join('\n')); }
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
  try { all = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0'); }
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
// One in-process ESLint rule measures every function: its cyclomatic complexity (1 + each if, ?:, &&, ||, ??, loop, case, catch, default
// parameter, optional chain and logical assignment), its full line range and its key. Nesting comes from the syntax tree itself, so ranges
// and parents are exact, and a child's key builds on its parent's full key (suffix included).
const FN_RULE = 'ratchet/fn-metrics';
const FN_TYPES = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'];
const DECISIONS = ['IfStatement', 'ConditionalExpression', 'LogicalExpression', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement', 'CatchClause', 'AssignmentPattern'];
const LOGICAL_ASSIGN = new Set(['&&=', '||=', '??=']);
const NAMED_BY_KEY = new Set(['Property', 'MethodDefinition', 'PropertyDefinition']);

function keyName(k) {
  if (k.type === 'Identifier' || k.type === 'PrivateIdentifier') return k.name;
  return k.type === 'Literal' ? String(k.value) : null;
}

// The name a function is known by: its own, or the variable, property or assignment target it is the value of; null when unnamed.
function fnName(node) {
  if (node.id) return node.id.name;
  const p = node.parent;
  if (p.type === 'VariableDeclarator') return keyName(p.id);
  if (NAMED_BY_KEY.has(p.type) && p.value === node && !p.computed) return keyName(p.key);
  if (p.type === 'AssignmentExpression' && p.right === node) return p.left.type === 'MemberExpression' ? (p.left.computed ? null : keyName(p.left.property)) : keyName(p.left);
  return null;
}

const fnPlugin = { rules: { 'fn-metrics': { create(context) {
  const stack = [], seen = new Map(), used = new Set();
  const bump = () => { if (stack.length) stack[stack.length - 1].comp++; };
  // A key is unique in its file even when a real name looks like a suffix (a method called 'f#2').
  const keyFor = (base) => {
    let n = seen.get(base) || 0, key;
    do { n++; key = n === 1 ? base : `${base}#${n}`; } while (used.has(key));
    seen.set(base, n); used.add(key);
    return key;
  };
  const enter = (node, name) => {
    const parent = stack[stack.length - 1];
    stack.push({ node, key: keyFor((parent ? parent.key + '>' : '') + (name || '<anon>')), comp: 1 });
  };
  const exit = (node) => {
    if (!stack.length || stack[stack.length - 1].node !== node) return;
    const f = stack.pop();
    context.report({ node: f.node, message: JSON.stringify({ key: f.key, comp: f.comp }) });
  };
  // A class static block or field initializer is its own scope (as in ESLint's complexity rule), never charged to the enclosing function.
  const isFieldInit = (n) => n.value && !FN_TYPES.includes(n.value.type);
  const h = {
    SwitchCase: (n) => { if (n.test) bump(); },
    AssignmentExpression: (n) => { if (LOGICAL_ASSIGN.has(n.operator)) bump(); },
    MemberExpression: (n) => { if (n.optional) bump(); },
    CallExpression: (n) => { if (n.optional) bump(); },
  };
  for (const t of DECISIONS) h[t] = bump;
  for (const t of FN_TYPES) { h[t] = (n) => enter(n, fnName(n)); h[`${t}:exit`] = exit; }
  h.StaticBlock = (n) => enter(n, '<static>');
  h['StaticBlock:exit'] = exit;
  h.PropertyDefinition = (n) => { if (isFieldInit(n)) enter(n, n.computed ? null : keyName(n.key)); };
  h['PropertyDefinition:exit'] = exit;
  return h;
} } } };

// [{ key, comp, start, end }] in source order, from the fn-metrics messages (suppressed ones included: a lint disable must not hide a function).
function functionsFromMessages(messages) {
  return messages.filter(m => m.ruleId === FN_RULE)
    .map(m => ({ ...JSON.parse(m.message), start: m.line, end: m.endLine || m.line }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
}

async function measureFunctions(files) {
  const { ESLint } = require(require.resolve('eslint', { paths: [ROOT] }));
  const eslint = new ESLint({ cwd: ROOT, warnIgnored: false, overrideConfig: { plugins: { ratchet: fnPlugin }, rules: { [FN_RULE]: 'warn' } } });
  // Generated files are dropped before linting: they may not even parse under the project config.
  const js = files.filter(f => /\.[cm]?js$/.test(f) && !TEST_FILE.test(f) && !isGenerated(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  if (!js.length) return {}; // lintFiles([]) would lint the whole folder
  const results = await eslint.lintFiles(js);
  const out = {};
  for (const r of results) {
    const rel = toPosix(path.relative(ROOT, r.filePath));
    if (r.fatalErrorCount) throw new Error(`ratchet: cannot parse ${rel}: ${r.messages.find(m => m.fatal).message}`);
    out[rel] = functionsFromMessages([...r.messages, ...(r.suppressedMessages || [])]);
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

// Unrounded, and stored exact: rounding for storage would hide a rise smaller than its step. EPS absorbs floating-point error only (an exact 30 computes as 30.000000000000004).
function crap(comp, cov) { return comp * comp * Math.pow(1 - cov, 3) + comp; }
const EPS = 1e-9;
// Complexity 5 scores exactly 30 even at 0% coverage, so it can never fail: only complexity 6 and up is tracked.
const AT_RISK = 6;

// { file: { key: { comp, score } } } for every tracked function; score is null when the lcov has no data for it.
function scoreFunctions(funcs, lcov) {
  const out = {};
  for (const [file, fns] of Object.entries(funcs)) for (const f of fns) {
    if (f.comp < AT_RISK) continue;
    const cov = coverageOf(lcov[file], f);
    (out[file] = out[file] || {})[f.key] = { comp: f.comp, score: cov === null ? null : crap(f.comp, cov) };
  }
  return out;
}

// The baseline's value for a function, or undefined when it is new (own keys only: `constructor` is a real function name).
function baseValue(baseCrap, file, key) {
  const fns = baseCrap[file];
  return fns && Object.hasOwn(fns, key) ? fns[key] : undefined;
}

// What a function is judged at now: its score; with no coverage data, 0% when it is new, and its complexity when it is not (CRAP is never below it).
function judgedAt(fn, was) {
  if (fn.score !== null) return fn.score;
  return was === undefined ? crap(fn.comp, 0) : fn.comp;
}

function checkCrap(scored, baseCrap) {
  const violations = [];
  for (const [file, fns] of Object.entries(scored)) for (const [key, fn] of Object.entries(fns)) {
    const was = baseValue(baseCrap, file, key), now = judgedAt(fn, was);
    const ref = was === undefined ? MAX_CRAP : Math.max(MAX_CRAP, was);
    const shown = fn.score === null ? `at least ${fmt(now, ref)} (no coverage data)` : fmt(now, ref);
    if (was === undefined) { if (now > MAX_CRAP + EPS) violations.push(`${file} ${key}(): CRAP ${shown} > ${MAX_CRAP}, new function (crap ratchet)`); }
    else if (now > Math.max(MAX_CRAP, was) + EPS) violations.push(`${file} ${key}(): CRAP ${shown} > baseline ${fmt(was, now)} (crap ratchet)`);
  }
  return violations;
}

// The CRAP section of the next baseline: every tracked function at its score; one with no coverage data keeps its old value (raised to its
// complexity if that is now higher, so an accepted rise is recorded), or its worst case when new.
function nextCrap(scored, baseCrap) {
  const out = {};
  for (const [file, fns] of Object.entries(scored)) for (const [key, fn] of Object.entries(fns)) {
    const was = baseValue(baseCrap, file, key);
    const v = fn.score !== null ? fn.score : (was !== undefined ? Math.max(was, fn.comp) : crap(fn.comp, 0));
    (out[file] = out[file] || {})[key] = was !== undefined && Math.abs(v - was) <= EPS ? was : v; // float noise does not rewrite a value
  }
  return out;
}

function countOver(crapSection) {
  let n = 0;
  for (const fns of Object.values(crapSection)) for (const v of Object.values(fns)) if (v > MAX_CRAP + EPS) n++;
  return n;
}

function sortedDeep(o) {
  if (Array.isArray(o) || typeof o !== 'object' || o === null) return o;
  const s = {}; for (const k of Object.keys(o).sort()) s[k] = sortedDeep(o[k]); return s;
}

function readBaseline() {
  const b = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
  delete b.files; // the old way to tell new from old; a function not in `crap` is new
  return { limits: {}, size: {}, crap: {}, ...b };
}

function coverageRun() {
  fs.mkdirSync(path.dirname(LCOV), { recursive: true });
  fs.rmSync(LCOV, { force: true }); // a crashed run must not leave a stale file for the check to read
  const args = ['--test', '--experimental-test-coverage', '--test-coverage-exclude=test/**', '--test-coverage-exclude=e2e/**', '--test-coverage-exclude=fixtures/**', '--test-coverage-exclude=node_modules/**',
    '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=lcov', `--test-reporter-destination=${LCOV}`, 'test/**/*.test.js'];
  return spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status ?? 1;
}

// Measures everything a run needs: { sizes, haveLcov, scored } (scored is null without coverage).
async function measure(base, useCoverage) {
  const files = listSourceFiles();
  const sizes = measureSizes(files);
  if (!useCoverage) return { sizes, haveLcov: false, scored: null };
  const funcs = await measureFunctions(files);
  return { sizes, haveLcov: true, scored: scoreFunctions(funcs, parseLcov(fs.readFileSync(LCOV, 'utf8'))) };
}

function violationsOf(m, base) {
  return [...checkSize(m.sizes, base.size), ...(m.haveLcov ? checkCrap(m.scored, base.crap) : [])];
}

function printRose(rose) {
  if (!rose.length) return;
  const SHOWN = 25;
  console.log(`ROSE: ${rose.length} value(s) went up and are now in the baseline. Check each is intended:`);
  for (const r of rose.slice(0, SHOWN)) console.log(`  ${r}`);
  if (rose.length > SHOWN) console.log(`  ... and ${rose.length - SHOWN} more (git diff ratchet-baseline.json shows them all)`);
}

// "N measured over 30, U with no coverage data, of T tracked": the two are kept apart so the count stays honest.
function crapSummary(scored) {
  let tracked = 0, noData = 0, measuredOver = 0;
  for (const fns of Object.values(scored)) for (const fn of Object.values(fns)) {
    tracked++;
    if (fn.score === null) noData++; else if (fn.score > MAX_CRAP + EPS) measuredOver++;
  }
  return `${measuredOver} function(s) measured over ${MAX_CRAP}, ${noData} with no coverage data (new ones stored at their worst case), of ${tracked} tracked`;
}

function runUpdate(m, base) {
  const crapOut = m.haveLcov ? nextCrap(m.scored, base.crap) : base.crap;
  const next = { limits: { lines: MAX_LINES, crap: MAX_CRAP }, size: frozenSizes(m.sizes), crap: crapOut };
  fs.writeFileSync(BASELINE, JSON.stringify(sortedDeep(next), null, 2) + '\n');
  printRose(violationsOf(m, base));
  console.log(`ratchet-baseline.json written: ${Object.keys(next.size).length} frozen file(s); ${m.haveLcov ? crapSummary(m.scored) : 'CRAP section unchanged: no coverage/lcov.info'}.`);
  return 0;
}

// Baseline entries that are now better (file shrank, function fell to 30 or under or was removed), so the baseline can be lowered.
function improvedCount(m, base) {
  const shrunk = Object.keys(base.size).filter(f => (m.sizes[f] || 0) < base.size[f]).length;
  if (!m.haveLcov) return shrunk;
  const next = nextCrap(m.scored, base.crap);
  let fell = 0;
  for (const [f, fns] of Object.entries(base.crap)) for (const [k, was] of Object.entries(fns)) { const now = baseValue(next, f, k); if (now === undefined || now < was - EPS) fell++; }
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
  return `Ratchet ok (size${m.haveLcov ? ' + CRAP' : (fs.existsSync(LCOV) ? ' only; CRAP not asked for' : ' only; CRAP skipped, no coverage/lcov.info: npm run test:coverage')}).${note}`;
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
module.exports = { measureFunctions, listSourceFiles, walkFiles, lineCount, isGenerated, isSourceFile, checkSize, frozenSizes, functionsFromMessages, parseLcov, coverageOf, crap, scoreFunctions, checkCrap, nextCrap, countOver, MAX_LINES, MAX_CRAP };
