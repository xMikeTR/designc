/* designc desktop: the one-line result of the security scan after Extract Code Map. Pure, no I/O. Dual-load like
   renderer/health-overlay.js. Input is what `audit security` prints (audit/audit.js securityAudit). */
const SecuritySummary = (() => {
  const NAMES = { secret: ['secret', 'secrets'], 'vulnerable-dependency': ['vulnerable dependency', 'vulnerable dependencies'], security: ['insecure code pattern', 'insecure code patterns'] };
  const ORDER = ['secret', 'vulnerable-dependency', 'security'];
  const TOOL = { gitleaks: 'gitleaks', osv: 'osv-scanner', semgrep: 'semgrep' };
  const count = (n, c) => `${n} ${(NAMES[c] || [c, c])[n === 1 ? 0 : 1]}`;

  function text(r) {
    const by = (r && r.byCategory) || {};
    const parts = ORDER.filter(c => by[c]).map(c => count(by[c], c));
    const els = Object.keys((r && r.byElement) || {}).length;
    let s = parts.length
      ? `Security scan: ${parts.join(', ')} on ${els} ${els === 1 ? 'element' : 'elements'}${r.newSecurity ? ` (${r.newSecurity} new)` : ''}.`
      : 'Security scan: nothing found on the design.';
    if (r && r.unmappedSecurity) s += ` ${r.unmappedSecurity} more outside any d.code area.`;
    const notes = [];
    for (const x of (r && r.repos) || []) {
      const at = x.key ? `${x.key}: ` : '';
      if (x.error) notes.push(`${at}${x.error}`);
      for (const k of x.skipped || []) { const name = TOOL[k.tool] || k.tool; notes.push(`${at}${name} skipped: ${String(k.reason).replace(new RegExp(`^${name}\\s+`), '')}`); }
    }
    return notes.length ? `${s} ${notes.join('; ')}.` : s;
  }

  // A secret is urgent; anything else found, or a tool that could not run, is worth a look.
  function level(r) {
    const by = (r && r.byCategory) || {};
    if (by.secret) return 'error';
    const skipped = ((r && r.repos) || []).some(x => x.error || (x.skipped || []).length);
    return Object.keys(by).length || skipped ? 'warning' : 'info';
  }

  return { text, level };
})();
if (typeof module !== 'undefined') module.exports = SecuritySummary;
