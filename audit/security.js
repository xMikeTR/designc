'use strict';
// Security scanners for the audit: secrets (gitleaks), known-vulnerable dependencies (osv-scanner) and insecure code
// patterns (semgrep). Each is an external program found on PATH (or named in an env variable); a missing one, or one that
// cannot reach its database, is skipped with the reason, never fatal. Every result's ruleId is namespaced by tool
// (`gitleaks/`, `osv/`, `semgrep/`), which is what the category table in audit.js keys on.
//
// Nothing here writes to the analysed repo: the tools read the materialised copy that audit.js makes.
// Secrets: gitleaks runs with --redact, so the SARIF and everything built from it never hold the secret itself.
// Semgrep: the default rules are the local pack in audit/semgrep/, so no code or rule fetch leaves the machine and it
// works offline. Set DESIGNC_SEMGREP_CONFIG (or --semgrep-config) to use another pack, e.g. p/default where allowed.
const fs = require('fs');
const CodeIssues = require('../renderer/code-issues.js');
const path = require('path');
const { spawnSync } = require('child_process');

const SECURITY_TOOLS = ['gitleaks', 'osv', 'semgrep'];
const BIN = { gitleaks: 'DESIGNC_GITLEAKS', osv: 'DESIGNC_OSV_SCANNER', semgrep: 'DESIGNC_SEMGREP' };
const DEFAULT_BIN = { gitleaks: 'gitleaks', osv: 'osv-scanner', semgrep: 'semgrep' };
// In the packaged app the rules are unpacked from the asar archive (package.json asarUnpack), since semgrep reads real files.
const LOCAL_RULES = path.join(__dirname, 'semgrep').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

const exe = (tool, env = process.env) => env[BIN[tool]] || DEFAULT_BIN[tool];
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, ...opts });
const missing = r => r.error && r.error.code === 'ENOENT';
const tail = s => String(s || '').trim().split('\n').slice(-3).join(' ').slice(0, 300);

// Prefix every ruleId (results and the driver's rule list) so one category table covers each tool.
function namespace(runs, ns, { level } = {}) {
  for (const r of runs || []) {
    const drv = r.tool && r.tool.driver;
    if (drv) { drv.name = drv.name || ns; for (const rule of drv.rules || []) if (rule.id && !rule.id.startsWith(`${ns}/`)) rule.id = `${ns}/${rule.id}`; }
    const rules = (drv && drv.rules) || [];
    for (const res of r.results || []) {
      // a result without a level takes its rule's default (semgrep and osv put the severity there)
      const rule = Number.isInteger(res.ruleIndex) ? rules[res.ruleIndex] : rules.find(x => x.id === res.ruleId || x.id === `${ns}/${res.ruleId}`);
      if (!res.level && rule && rule.defaultConfiguration && rule.defaultConfiguration.level) res.level = rule.defaultConfiguration.level;
      // osv-scanner leaves the level out and keeps the real severity (a CVSS score) in the rule's properties
      if (ns === 'osv') res.level = CodeIssues.levelOf(CodeIssues.severityOf(res, rule));
      if (typeof res.ruleId === 'string' && !res.ruleId.startsWith(`${ns}/`)) res.ruleId = `${ns}/${res.ruleId}`;
      if (level) res.level = level;
    }
  }
  return runs || [];
}

const readRuns = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).runs || []; } catch { return null; } };

// gitleaks over the working tree copy (not git history: the copy has no .git). A leaked secret is an error.
function gitleaks(work, out, env) {
  const report = path.join(out, 'gitleaks.sarif');
  const r = run(exe('gitleaks', env), ['dir', work, '--report-format', 'sarif', '--report-path', report, '--redact', '--no-banner', '--exit-code', '0', '--log-level', 'error'], { env });
  if (missing(r)) return { skipped: `${exe('gitleaks', env)} not found (install gitleaks, or set ${BIN.gitleaks})` };
  const runs = fs.existsSync(report) ? readRuns(report) : null;
  if (!runs) return { skipped: `gitleaks did not run: ${tail(r.stderr) || `exit ${r.status}`}` };
  return { runs: CodeIssues.scrubSecrets(namespace(runs, 'gitleaks', { level: 'error' })) };
}

// osv-scanner over the lockfiles in the copy (package-lock.json, packages.lock.json, ...). Exit 0: clean, 1: vulnerabilities.
// It asks api.osv.dev, so without network it is skipped with the reason. --no-resolve: without it, manifests are also sent to
// deps.dev or a package registry to work out indirect packages.
function osv(work, out, env) {
  const r = run(exe('osv', env), ['scan', 'source', '--recursive', '--no-resolve', '--format', 'sarif', work], { env });
  if (missing(r)) return { skipped: `${exe('osv', env)} not found (install osv-scanner, or set ${BIN.osv})` };
  if (r.status !== 0 && r.status !== 1) {
    if (/no package sources found/i.test(r.stderr || '')) return { runs: [] };
    if (/api\.osv\.dev|retrieving vulns/i.test(r.stderr || '')) return { skipped: 'osv-scanner could not reach its vulnerability database (api.osv.dev); check the network or proxy' };
    return { skipped: `osv-scanner could not run: ${tail(r.stderr) || `exit ${r.status}`}` };
  }
  let runs; try { runs = JSON.parse(r.stdout).runs || []; } catch { return { skipped: 'osv-scanner printed no SARIF' }; }
  return { runs: namespace(runs, 'osv') };
}

// semgrep with the local rule pack (or the configured one). Metrics and the version check are off: nothing is sent.
function semgrep(work, out, env, config) {
  const report = path.join(out, 'semgrep.sarif');
  const cfg = config || env.DESIGNC_SEMGREP_CONFIG || LOCAL_RULES;
  const r = run(exe('semgrep', env), ['scan', '--config', cfg, '--sarif', '--output', report, '--metrics', 'off', '--disable-version-check', '--quiet', '--exclude', 'node_modules', '--exclude', 'bin', '--exclude', 'obj', work],
    { env: { ...env, SEMGREP_SEND_METRICS: 'off', SEMGREP_ENABLE_VERSION_CHECK: '0' }, cwd: work });
  if (missing(r)) return { skipped: `${exe('semgrep', env)} not found (pip install semgrep, or set ${BIN.semgrep})` };
  const runs = fs.existsSync(report) ? readRuns(report) : null;
  if (!runs) return { skipped: `semgrep did not run: ${tail(r.stderr) || `exit ${r.status}`}` };
  return { runs: namespace(runs, 'semgrep') };
}

// One tool over one materialised tree: {runs} or {skipped: reason}.
function scanWith(tool, work, out, { env = process.env, semgrepConfig } = {}) {
  fs.mkdirSync(out, { recursive: true });
  if (tool === 'gitleaks') return gitleaks(work, out, env);
  if (tool === 'osv') return osv(work, out, env);
  if (tool === 'semgrep') return semgrep(work, out, env, semgrepConfig);
  return { skipped: `unknown security tool ${tool}` };
}

// The rule-prefix rows these tools add to audit.js's category table.
const CATEGORIES = [
  { prefix: 'gitleaks/', category: 'secret' },
  { prefix: 'osv/', category: 'vulnerable-dependency' },
  { prefix: 'semgrep/', category: 'security' },
];

// Multi-repo: a repo key in front of every path, so one rollup maps findings of several repos onto one model.
function prefixUris(runs, key) {
  for (const r of runs) for (const res of r.results || []) for (const loc of res.locations || []) {
    const a = loc.physicalLocation && loc.physicalLocation.artifactLocation;
    if (a && typeof a.uri === 'string' && !/^[a-z]+:/i.test(a.uri)) a.uri = `${key}/${a.uri.replace(/^\.?\//, '')}`;
  }
  return runs;
}

// Counts for the one-line summary the app shows: {secret: n, ...} over mapped and unmapped findings alike.
function summarise(runs, categoryOf) {
  const by = {};
  for (const r of runs) for (const res of r.results || []) { const c = categoryOf(res.ruleId); by[c] = (by[c] || 0) + 1; }
  return by;
}

// Ids of the local semgrep pack, so a scanner that prefixes them with the pack's install path can be undone.
const knownRuleIds = () => { try { return [...fs.readFileSync(path.join(LOCAL_RULES, 'designc-security.yml'), 'utf8').matchAll(/^\s*- id:\s*(\S+)/gm)].map(m => m[1]); } catch { return []; } };

module.exports = { knownRuleIds, SECURITY_TOOLS, CATEGORIES, LOCAL_RULES, scanWith, namespace, prefixUris, summarise, exe };
