#!/usr/bin/env node
/* Lint ratchet: eslint findings are counted per file per rule and compared with lint-baseline.json.
   `node scripts/lint-ratchet.js`            fails when any file's count for any rule goes up, or a file not in the baseline has findings.
   `node scripts/lint-ratchet.js --baseline` rewrites the baseline, but only lowers counts (a rise is refused).
   `node scripts/lint-ratchet.js --baseline --force` writes the current counts as they are (first run, or an accepted rise). */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASELINE = path.join(ROOT, 'lint-baseline.json');

function eslintAvailable() { try { require.resolve('eslint', { paths: [ROOT] }); return true; } catch { return false; } }

// Returns { 'rel/path.js': { rule: count } } for every file with at least one finding. Fatal parse errors count under 'parse-error'.
async function currentCounts() {
  const { ESLint } = require(require.resolve('eslint', { paths: [ROOT] }));
  const eslint = new ESLint({ cwd: ROOT, cache: true, cacheLocation: path.join(ROOT, 'node_modules', '.cache', 'lint-ratchet.eslintcache') });
  const results = await eslint.lintFiles(['.']);
  const out = {};
  for (const r of results) {
    if (!r.messages.length) continue;
    const rel = path.relative(ROOT, r.filePath).split(path.sep).join('/');
    const rules = {};
    for (const m of r.messages) { const k = m.ruleId || 'parse-error'; rules[k] = (rules[k] || 0) + 1; }
    out[rel] = rules;
  }
  return out;
}

function readBaseline() { return fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {}; }

// Every (file, rule) where the current count is above the baseline (a missing entry is 0).
function rises(base, cur) {
  const out = [];
  for (const [file, rules] of Object.entries(cur)) for (const [rule, n] of Object.entries(rules)) {
    const was = (base[file] && base[file][rule]) || 0;
    if (n > was) out.push({ file, rule, was, now: n });
  }
  return out;
}

// Baseline for --baseline: current counts, capped at the old ones so a rise never gets in by accident.
function lowered(base, cur) {
  const out = {};
  for (const [file, rules] of Object.entries(cur)) for (const [rule, n] of Object.entries(rules)) {
    const was = base[file] && base[file][rule];
    if (was === undefined) continue;
    (out[file] = out[file] || {})[rule] = Math.min(n, was);
  }
  return out;
}

function sorted(o) {
  const s = {};
  for (const f of Object.keys(o).sort()) { s[f] = {}; for (const r of Object.keys(o[f]).sort()) s[f][r] = o[f][r]; }
  return s;
}

async function main(argv) {
  if (!eslintAvailable()) { console.error('eslint is not installed: run npm install'); return 2; }
  const cur = await currentCounts();
  const base = readBaseline();
  if (argv.includes('--baseline')) {
    const force = argv.includes('--force');
    const up = rises(base, cur);
    if (up.length && !force && fs.existsSync(BASELINE)) {
      console.error(`Refusing to write: ${up.length} count(s) went up. Fix them, or pass --force to accept them.`);
      for (const u of up.slice(0, 20)) console.error(`  ${u.file} ${u.rule}: ${u.was} -> ${u.now}`);
      return 1;
    }
    const next = force || !fs.existsSync(BASELINE) ? cur : lowered(base, cur);
    fs.writeFileSync(BASELINE, JSON.stringify(sorted(next), null, 2) + '\n');
    const total = Object.values(next).reduce((a, r) => a + Object.values(r).reduce((x, y) => x + y, 0), 0);
    console.log(`lint-baseline.json written: ${total} finding(s) in ${Object.keys(next).length} file(s).`);
    return 0;
  }
  const up = rises(base, cur);
  if (up.length) {
    console.error('Lint ratchet failed: new findings (counts may only go down).');
    for (const u of up) console.error(`  ${u.file}  ${u.rule}: ${u.was} -> ${u.now}`);
    console.error('Run `npx eslint <file>` to see them. After fixing findings, `npm run lint:baseline` lowers the baseline.');
    return 1;
  }
  // Counts that fell below the baseline are good news; say so, so the baseline gets lowered.
  let fell = 0;
  for (const [file, rules] of Object.entries(base)) for (const [rule, n] of Object.entries(rules)) if (((cur[file] && cur[file][rule]) || 0) < n) fell++;
  console.log(`Lint ratchet ok.${fell ? ` ${fell} count(s) are below the baseline: run npm run lint:baseline to lock that in.` : ''}`);
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then(c => process.exit(c)).catch(e => { console.error(e.stack || e); process.exit(2); });
module.exports = { eslintAvailable, currentCounts, readBaseline, rises, lowered };
