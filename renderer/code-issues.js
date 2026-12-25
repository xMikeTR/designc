/* designc desktop: Code issues. Pure, no I/O. Dual-load like security-summary.js (classic script in the renderer, require() in
   audit/ and tests). Three jobs:
   1. normalise(runs): scanner SARIF -> one flat list (real severity, bare rule id, one row per rule+file+line, repo-relative files only).
   2. scrubSecrets(runs): a secret finding never carries the matched text, whatever the scanner printed.
   3. viewState(...): which of "scan off", "not scanned yet", "scanning", "scan failed", "scanned" the list is in, so an empty list never
      reads as "safe", plus what each scanner that did not run would have caught and how to install it (shown, never run). */
const CodeIssues = (() => {
  const TOOLS = ['gitleaks', 'osv', 'semgrep'];
  const NAME = { gitleaks: 'gitleaks', osv: 'osv-scanner', semgrep: 'semgrep' };
  const CATEGORY = { gitleaks: 'secret', osv: 'vulnerable-dependency', semgrep: 'security' };
  const WOULD = {
    gitleaks: 'secrets such as API keys, tokens and passwords committed in files',
    osv: 'packages with known vulnerabilities, read from lockfiles and package manifests',
    semgrep: 'insecure code patterns such as SQL built from strings, certificate checks turned off and unsafe deserialisers',
  };
  // Shown with a Copy button. designc never runs these.
  const INSTALL = {
    gitleaks: { win32: 'scoop install gitleaks', darwin: 'brew install gitleaks', linux: 'brew install gitleaks' },
    osv: { win32: 'scoop install osv-scanner', darwin: 'brew install osv-scanner', linux: 'go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest' },
    semgrep: { win32: 'python -m pip install semgrep', darwin: 'brew install semgrep', linux: 'python3 -m pip install semgrep' },
  };
  const installFor = (tool, platform) => (INSTALL[tool] || {})[platform] || (INSTALL[tool] || {}).linux || '';
  const RANK = { critical: 0, high: 1, medium: 2, low: 3 };
  const MAX_STORED = 2000;

  const clean = (s, n = 300) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);

  // Real severity. osv-scanner and others put a CVSS number in `security-severity`; some name it; the SARIF level is the last resort.
  function severityOf(res, rule) {
    const props = [res && res.properties, rule && rule.properties].filter(Boolean);
    for (const p of props) {
      const n = parseFloat(p['security-severity']);
      if (Number.isFinite(n)) return n >= 9 ? 'critical' : n >= 7 ? 'high' : n >= 4 ? 'medium' : 'low';
    }
    for (const p of props) {
      const named = [p.severity, ...(Array.isArray(p.tags) ? p.tags : [])].map(x => String(x || '').toLowerCase());
      for (const w of ['critical', 'high', 'medium', 'moderate', 'low']) if (named.includes(w)) return w === 'moderate' ? 'medium' : w;
    }
    const level = (res && res.level) || (rule && rule.defaultConfiguration && rule.defaultConfiguration.level) || 'warning';
    return level === 'error' ? 'high' : level === 'note' || level === 'none' ? 'low' : 'medium';
  }
  const levelOf = sev => (sev === 'critical' || sev === 'high' ? 'error' : sev === 'medium' ? 'warning' : 'note');

  // semgrep names a rule after the folder its pack was loaded from (home.someone.app.audit.semgrep.<id>): keep the bare id.
  function bareRule(ruleId, known = []) {
    let id = String(ruleId || '');
    const slash = id.indexOf('/');
    if (slash > 0 && TOOLS.includes(id.slice(0, slash))) id = id.slice(slash + 1);
    for (const k of known) if (id.endsWith(`.${k}`)) return k;
    const i = id.lastIndexOf('.semgrep.');
    return i >= 0 ? id.slice(i + '.semgrep.'.length) : id;
  }

  // A repo-relative path, or null. SARIF comes from a scanner that read someone else's repo: no scheme, no absolute path, no `..`.
  function safeFile(uri) {
    if (typeof uri !== 'string' || !uri || uri.includes('\0')) return null;
    let p = uri.replace(/\\/g, '/');
    if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith('/')) return null;
    p = p.replace(/^(\.\/)+/, '');
    if (!p || p.split('/').some(s => s === '..')) return null;
    return p;
  }

  const toolOf = ruleId => { const t = String(ruleId || '').split('/')[0]; return TOOLS.includes(t) ? t : null; };

  function normalise(runs, { known = [] } = {}) {
    const out = [], seen = new Set();
    for (const run of runs || []) {
      const rules = (run.tool && run.tool.driver && run.tool.driver.rules) || [];
      for (const res of run.results || []) {
        const tool = toolOf(res.ruleId);
        if (!tool) continue;
        const rule = Number.isInteger(res.ruleIndex) ? rules[res.ruleIndex] : rules.find(r => r.id === res.ruleId);
        const loc = res.locations && res.locations[0] && res.locations[0].physicalLocation;
        const uri = loc && loc.artifactLocation && loc.artifactLocation.uri;
        const file = safeFile(uri);
        const line = loc && loc.region && Number.isInteger(loc.region.startLine) && loc.region.startLine > 0 ? loc.region.startLine : null;
        const id = bareRule(res.ruleId, known);
        const key = [tool, id, file, line, file && line ? '' : clean(res.message && res.message.text)].join('\u0001');
        if (seen.has(key)) continue;
        seen.add(key);
        const secret = tool === 'gitleaks';
        out.push({
          tool, category: CATEGORY[tool], severity: secret ? 'critical' : severityOf(res, rule), rule: id,
          message: secret ? `A secret was detected (${id}). The value is not shown or stored.` : clean(res.message && res.message.text) || id,
          file, line, ...(uri && !file ? { hiddenPath: true } : {}),
        });
      }
    }
    out.sort((a, b) => RANK[a.severity] - RANK[b.severity] || String(a.file).localeCompare(String(b.file)) || (a.line || 0) - (b.line || 0) || a.rule.localeCompare(b.rule));
    return out.slice(0, MAX_STORED);
  }

  // Defence in depth on top of gitleaks --redact: drop snippets and the free text of every gitleaks result.
  function scrubSecrets(runs) {
    for (const r of runs || []) for (const res of r.results || []) {
      res.message = { text: `A secret was detected (${bareRule(res.ruleId)}). The value is not stored.` };
      for (const l of res.locations || []) if (l.physicalLocation && l.physicalLocation.region) { delete l.physicalLocation.region.snippet; delete l.physicalLocation.contextRegion; }
      delete res.partialFingerprints; delete res.fingerprints; delete res.properties;
    }
    return runs;
  }

  // repos: audit securityAudit's `repos` ([{key, error?, commit?, skipped: [{tool, reason}]}]). One row per scanner.
  function scannerStates(repos) {
    const scanned = (repos || []).filter(r => r.commit);
    return TOOLS.map(tool => {
      const sk = scanned.map(r => (r.skipped || []).find(s => s.tool === tool)).find(Boolean);
      if (!scanned.length) return { tool, name: NAME[tool], state: 'failed', reason: 'the scan did not reach the scanners' };
      if (!sk) return { tool, name: NAME[tool], state: 'ran' };
      const reason = clean(sk.reason, 200);
      return { tool, name: NAME[tool], state: /not found/i.test(reason) ? 'missing' : 'failed', reason };
    });
  }

  // doc: what audit writes to .designc/audit/issues.json (or null: never scanned). o: {onExtract, scanning, failure, platform}.
  function viewState(doc, o = {}) {
    const total = TOOLS.length;
    const base = { total, scanners: (doc && doc.scanners) || [], issues: (doc && doc.issues) || [] };
    if (o.onExtract === false) return { ...base, state: 'off', headline: 'Scan off (audit.onExtract is false in designc.json), so nothing was scanned and this is not a result. Turn it on in Set up, Code scanners.', ran: 0 };
    if (o.scanning) return { ...base, state: 'scanning', headline: 'Scanning...', ran: 0 };
    if (o.failure) return { ...base, state: 'failed', headline: `Scan failed: ${clean(o.failure, 300)}. Nothing here is a result.`, ran: 0 };
    if (!doc) return { ...base, state: 'unscanned', headline: 'Not scanned yet. Extract the code map to scan.', ran: 0 };
    const ran = base.scanners.filter(s => s.state === 'ran').length;
    const errs = (doc.errors || []).map(e => clean(e, 200));
    if (!ran) return { ...base, state: 'failed', headline: `Nothing was scanned: none of the ${total} scanners ran${errs.length ? ` (${errs.join('; ')})` : ''}. Nothing here is a result.`, ran };
    const n = base.issues.length;
    const head = n ? `${n} ${n === 1 ? 'issue' : 'issues'} found by ${ran} of ${total} scanners.` : `Scanned: ${ran} of ${total} scanners ran, nothing found.`;
    return { ...base, state: 'done', ran, headline: ran < total ? `${head} The scanners below did not run, so their kind of issue was not checked.` : head };
  }

  return { TOOLS, NAME, WOULD, INSTALL, installFor, severityOf, levelOf, bareRule, safeFile, normalise, scrubSecrets, scannerStates, viewState, clean };
})();
if (typeof module !== 'undefined') module.exports = CodeIssues;
