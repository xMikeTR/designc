/* designc desktop: Import from Jira (J2). Draws the flow around BugIngest (pure): paste a ticket's text, or fetch tickets by key with
   scripts/fetch-jira.py (host.fetchJiraBugs; the token is the one already in JIRA_TOKEN / JIRA_USER). Each ticket gets a preview form the
   person edits and confirms; the lines are then written through Work.addLines (or a new bug item) on one diff card, like Import bugs.
   No agent call. Ticket text is shown here and written to the item the person approves; it is never logged. */
async function workImportJira(targetId) {
  const cfg0 = A.cfg.bugImport || {};
  const st = await host.jiraState();
  const src = await askForm('Import bugs from Jira', [
    { key: 'mode', label: 'Where does the ticket text come from?', type: 'select', value: 'paste', options: [{ value: 'paste', label: 'Paste the ticket text' }, { value: 'fetch', label: `Fetch by key${st.token ? '' : ' (JIRA_TOKEN is not set for designc)'}` }] },
    { key: 'text', label: 'Paste: the ticket description', type: 'textarea', hint: 'markdown or Jira wiki text; headings like Steps, Expected, Actual, Preconditions are read' },
    { key: 'key', label: 'Paste: Jira key (optional)', value: '' },
    { key: 'summary', label: 'Paste: summary (optional)', value: '' },
    { key: 'base', label: 'Fetch: Jira site address', value: cfg0.jiraBase || '', hint: 'https://your-site.atlassian.net' },
    { key: 'keys', label: 'Fetch: issue keys', value: '', hint: 'one or more, like ABC-123 ABC-124' },
  ], { ok: 'Read the ticket', validate: v => {
    if (v.mode === 'paste') return v.text.trim() ? (v.key.trim() && !BugIngest.keysOf(v.key).keys.length ? ['That is not a Jira key like ABC-123.'] : []) : ['Paste the ticket text.'];
    const k = BugIngest.keysOf(v.keys);
    return [...(v.base.trim() ? [] : ['Give the Jira site address.']), ...(k.keys.length ? [] : ['Give at least one issue key like ABC-123.']), ...(k.bad.length ? [`Not a key: ${k.bad.join(', ')}`] : [])];
  } });
  if (!src) return;
  let tickets = [], base = '';
  if (src.mode === 'paste') {
    const s = BugIngest.split(src.text);
    tickets = [BugIngest.parse(s.body, { key: BugIngest.keysOf(src.key).keys[0] || s.key, summary: src.summary.trim() || s.title, format: 'auto' })];
  } else {
    base = src.base.trim();
    if (!st.token) return toast('JIRA_TOKEN is not set for designc. Set it where you start designc (and JIRA_USER for Jira Cloud), then start it again.', 'warning');
    const r = await host.fetchJiraBugs(base, BugIngest.keysOf(src.keys).keys);
    if (r.declined) return toast(`Nothing was sent: you did not allow your Jira token to go to ${r.host}.`, 'info');
    if (r.error) return toast(r.error, 'error');
    if (r.unmatched && r.unmatched.length) toast(`Not returned under the key you gave: ${r.unmatched.join(', ')}${r.renamed && r.renamed.length ? `. Jira returned ${r.renamed.join(', ')} (an issue that moved keeps its new key)` : ''}.`, 'warning');
    tickets = r.issues.map(i => { const s = BugIngest.split(i.text); return BugIngest.parse(s.body, { key: i.key, summary: s.title, format: 'markdown' }); });
    if (!tickets.length) return toast(`Nothing fetched. ${r.report || ''}`.trim(), 'warning');
    if (/skipped [A-Z]/.test(r.report || '')) toast(r.report.split('\n').filter(l => /skipped/.test(l)).slice(0, 4).join('; '), 'warning');
  }
  let target = targetId ? (A.work || []).find(i => i.id === targetId) : null;
  if (!target) {
    const open = (A.work || []).filter(i => Work.isRepo(i) && Work.kindOf(i) === 'bug' && workStates()[i.id] !== 'done');
    const c = open.length ? await askChoice('Add the bugs to…', [{ label: 'A new bug item', value: '-', primary: true }, ...open.map(i => ({ label: `${i.id}: ${trunc(i.title || '', 40)}`, value: i.id }))]) : '-';
    if (c == null) return;
    target = c === '-' ? null : open.find(i => i.id === c);
  }
  const have = new Set(target ? Work.bugLines(target).map(l => l.source).filter(Boolean) : []), lines = [], refused = [];
  for (let n = 0; n < tickets.length; n++) {
    const p = tickets[n], k = p.fields.key;
    if (k && have.has(k)) { refused.push(k); continue; }
    const f = await askForm(`${k || 'Ticket'}: check the bug line (${n + 1} of ${tickets.length})`, [
      ...BugIngest.FIELDS.map(x => ({ key: x, label: `${BugIngest.LABELS[x]}${x === 'given' && p.guessed.includes('given') ? ' (guessed)' : ''}`, type: x === 'summary' || x === 'key' ? 'text' : 'textarea', value: p.fields[x],
        hint: x === 'given' && p.guessed.includes('given') ? 'No preconditions heading in the ticket: the repro starts from a guess until you type one' : '' })),
      ...p.unmapped.map((u, i) => ({ key: `u${i}`, label: `Section "${u.heading || 'before the first heading'}": ${trunc(u.text, 80)}`, type: 'select', value: '',
        options: [{ value: '', label: 'Leave it out' }, ...BugIngest.FIELDS.filter(x => x !== 'key').map(x => ({ value: x, label: `Add to ${BugIngest.LABELS[x]}` }))], head: i === 0 ? 'Text the headings did not place' : '' })),
    ], { ok: 'Use this line', extra: 'Skip this ticket', validate: v => BugIngest.confirm(p, v, have).errors });
    if (!f) return;
    if (f.__extra) continue;
    const { line, key, errors } = BugIngest.confirm(p, f, have);
    if (errors.length) return toast(errors[0], 'warning');
    lines.push(line); if (key) have.add(key);
  }
  if (refused.length) toast(`${refused.join(', ')} ${refused.length === 1 ? 'is' : 'are'} already a line of ${target ? target.id : 'this import'}; edit the line by hand to change it.`, 'warning');
  if (!lines.length) return;
  let path, before = '', after, title;
  if (target) {
    path = target._path; before = textOf(path) ?? await host.read(path);
    const a = Work.addLines(before, target, lines);
    if (a.error) return toast(a.error, 'warning');
    after = a.text; title = `Add ${plural(lines.length, 'bug line')} to ${target.id}`;
  } else {
    const where = await pickBugWhere(); if (!where) return;
    const name = await askText('A short title for the new bug item', 'Bugs from Jira'); if (name == null || !name.trim()) return;
    const id = Core.slugId(`W ${name}`.trim(), new Set((A.work || []).map(i => i.id)));
    path = `work/${id}.yaml`;
    const ev = lines.map((l, i) => ({ bug: l.summary, expected: l.expected, actual: l.actual, id: `B${i + 1}`, key: l.key, steps: l.steps, given: l.given }));
    after = Work.setKind(Work.prefill(WORK_TEMPLATE(id).replace('title: ""', `title: ${yamlStr(name.trim())}`), { requirement: where.req === '-' ? null : where.req, elements: where.elements, evidence: ev, reason: where.req === '-' ? 'Bugs imported from Jira' : null }), 'bug');
    title = `New bug item ${id} with ${plural(lines.length, 'bug line')}`;
  }
  const cfg = await readCfgFile(); if (!cfg) return;
  const changed = !!base && (cfg.bugImport || {}).jiraBase !== base;
  const nextCfg = changed ? { ...cfg, bugImport: { ...(cfg.bugImport || {}), jiraBase: base } } : cfg;
  const dump = c => (c.bugImport ? JSON.stringify(c.bugImport, null, 2) : '');
  return proposeCard('import_bugs', {
    title, detail: `From Jira, as you confirmed each line. The text is data: it is written as quoted lines and nothing in it is run or sent to an agent.`,
    preview: fileDiffHtml(path, before, after) + (changed ? fileDiffHtml('designc.json, bugImport', dump(cfg), dump(nextCfg)) : ''),
    apply: async () => {
      AG.approved.set(path, Date.now()); await host.write(path, after);
      if (changed) { const c = await readCfgFile(); if (!c) throw new Error('designc.json is not valid JSON; fix it first.'); AG.approved.set('designc.json', Date.now()); await host.write('designc.json', JSON.stringify({ ...c, bugImport: nextCfg.bugImport }, null, 2) + '\n'); A.cfg.bugImport = nextCfg.bugImport; }
      A.tree = await host.tree(); await loadWork(); recompile(); renderAll({ keepEditor: true });
      return `Wrote ${plural(lines.length, 'bug line')} into ${path}${changed ? ' and the Jira site address into designc.json bugImport' : ''}.`;
    } });
}
