/* designc desktop: "Plan a fix" for Code issues. Pure, no I/O. Dual-load (classic script in the renderer, require() in tests).
   Turns ticked issues into the prefill of ONE work item (work.js prefill). The item gets only what we can trust: the rule id, the file
   and the line, which are checked here, plus advice sentences written by us. The scanner's message is never copied: it comes from the
   scanned repo, and agents later read the item. Nothing here builds, sends, approves or commits anything. */
const CodeIssuesFix = (() => {
  const ADVICE = {
    secret: 'a secret: remove it from the code and rotate it, since it stays in git history',
    'vulnerable-dependency': 'a vulnerable dependency: move to a fixed version',
    security: 'insecure code: replace the flagged code, see the rule',
  };
  const GENERIC = 'see the rule';
  const MAX_ISSUES = 50;
  const bad = /[\u0000-\u001f\u007f\u2028\u2029]/;
  // A rule id is a short bare token. Anything else is not copied.
  const safeRule = r => (typeof r === 'string' && r.length > 0 && r.length <= 120 && /^[A-Za-z0-9._:\/@+-]+$/.test(r) ? r : null);
  // A file is a short path with no control characters. Quotes, colons and # are fine: the item stores it as a JSON string.
  const safeFile = f => (typeof f === 'string' && f.length > 0 && f.length <= 260 && !bad.test(f) ? f : null);
  const where = i => { const f = safeFile(i.file); return f ? `${f}${Number.isInteger(i.line) && i.line > 0 ? ':' + i.line : ''}` : null; };
  // What the checklist shows for one issue: severity, rule, file:line. Never the message.
  const label = i => [String(i.severity || '').replace(/[^a-z]/g, '').slice(0, 10), safeRule(i.rule) || 'unnamed rule', where(i) || (i.hiddenPath ? 'path not shown' : 'no file')].filter(Boolean).join(', ');

  // issues: the ticked ones. ctx: {repos: designc.json repos {key: path}|null, resolve(name) -> bool (is a design element), elementOf(file as listed, repo key included) -> name|null,
  // pattern: PathPattern}. Returns {error} or {title, prefill, notes: [what the person still has to decide]}.
  function plan(issues, ctx = {}) {
    const list = (issues || []).filter(Boolean);
    if (!list.length) return { error: 'Tick at least one issue.' };
    if (list.length > MAX_ISSUES) return { error: `Tick ${MAX_ISSUES} issues or fewer for one work item.` };
    const repos = ctx.repos && typeof ctx.repos === 'object' ? ctx.repos : null;
    const keys = repos ? Object.keys(repos) : [];
    const keyOf = f => { const k = f && f.includes('/') ? f.slice(0, f.indexOf('/')) : null; return k && keys.includes(k) ? k : null; };
    const files = list.map(i => safeFile(i.file));
    const used = new Set(files.map(keyOf).filter(Boolean));
    if (used.size > 1) return { error: `These issues are in different repos (${[...used].join(', ')}). A work item has one repo: plan them one repo at a time.` };
    if (used.size === 1 && files.some(f => f && !keyOf(f))) return { error: 'These issues are in different repos. A work item has one repo: plan them one repo at a time.' };
    const key = [...used][0] || null;
    const strip = f => (key ? f.slice(key.length + 1) : f);
    const notes = [];
    const names = [...new Set(files.filter(Boolean).map(f => (ctx.elementOf ? ctx.elementOf(f) : null)).filter(Boolean))];
    const elements = names.filter(n => (ctx.resolve ? ctx.resolve(n) : false));
    if (!elements.length || elements.length < names.length || files.some(f => !f)) notes.push('Choose the elements this item changes.');
    const PP = ctx.pattern;
    const paths = [...new Set(files.filter(Boolean).map(strip))];
    const writes = paths.filter(p => !/[*?]/.test(p) && (!PP || PP.create(p).ok));
    if (writes.length < paths.length) notes.push('Some files are not in writes: add them by hand.');
    const items = list.map(i => `${safeRule(i.rule) || 'unnamed rule'}${where(i) ? ' at ' + where(i) : ''}`);
    const advice = [...new Set(list.map(i => ADVICE[i.category] || GENERIC))];
    const reason = `Fix code issues found by a scan: ${items.join('; ')}. Advice: ${advice.join('; ')}. Done when a new scan no longer reports them.`;
    const title = list.length === 1 ? `Fix code issue ${safeRule(list[0].rule) || ''}`.trim() : `Fix ${list.length} code issues`;
    return {
      title,
      prefill: { requirement: null, elements, writes, repo: key ? repos[key] : null, reason, title },
      notes,
    };
  }
  const summary = n => (n ? `${n} ${n === 1 ? 'issue' : 'issues'} ticked` : 'Nothing ticked. Tick at least one issue.');
  return { plan, label, summary, ADVICE, MAX_ISSUES };
})();
if (typeof module !== 'undefined') module.exports = CodeIssuesFix;
