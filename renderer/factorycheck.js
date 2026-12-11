/* designc desktop: R2, what Factory would refuse. Pure, no I/O, no dependencies. Dual-load like renderer/dispatch.js.
   `factory-s2 check` (Factory R1) lists everything a run would refuse a handover for. designc runs it on the draft handover
   of each work item and shows the answer beside designc's own checks. This file holds the parts that need no process:
   which command to run (derived from the Dispatch setting, or designc.json dispatch.check), reading its JSON, and turning
   it into gate-style clauses without repeating a rule designc already states. */
const FactoryCheck = (() => {
  // The words of one command line; "double" and 'single' quotes group, nothing else is interpreted (no shell is ever involved).
  function words(cmd) {
    const out = []; const re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m;
    while ((m = re.exec(String(cmd || '')))) out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
    return out;
  }
  const base = p => String(p).replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  const FIRST = 'Set a Dispatch command (Set up, Dispatch) that runs factory-s2, or a Factory check command there.';

  // The program and leading arguments of the check command, always ending in `check`: {exe, args, from} or {error}.
  // 1. designc.json dispatch.check, when set: used as written ("factory-s2 check", "dotnet run --project <folder> -- check").
  // 2. Otherwise the dispatch command with `run` replaced by `check` (the word after `--` for `dotnet run ... -- run ...`,
  //    else the first `run` after the program). The arguments after `run` are dropped: designc supplies its own.
  function derive(d) {
    if (d === undefined || d === null) return { error: `No Dispatch command is set. ${FIRST}`, unconfigured: true };
    if (typeof d !== 'object' || Array.isArray(d)) return { error: `The Dispatch setting is not usable. ${FIRST}` };
    if (typeof d.check === 'string' && d.check.trim()) {
      const w = words(d.check);
      if (/[\r\n]/.test(d.check)) return { error: 'The Factory check command must be one line.' };
      if (/[{}]/.test(d.check)) return { error: 'The Factory check command takes no {placeholders}: designc adds the handover folder and flags itself.' };
      if (w[w.length - 1] !== 'check') return { error: 'The Factory check command must end with check, for example factory-s2 check.' };
      return { exe: w[0], args: w.slice(1), from: 'check' };
    }
    let cmd = typeof d.command === 'string' ? d.command : null;
    if (!cmd) {
      for (const k of Object.keys(d)) { const t = d[k]; if (t && typeof t === 'object' && !Array.isArray(t) && t.enabled !== false && typeof t.command === 'string' && t.command.trim()) { cmd = t.command; break; } }
    }
    if (!cmd || !cmd.trim()) return { error: `No Dispatch command is set. ${FIRST}`, unconfigured: true };
    const w = words(cmd), dd = w.indexOf('--');
    let at = -1;
    if (dd >= 0) at = w[dd + 1] === 'run' ? dd + 1 : -1;
    else if (base(w[0]) !== 'dotnet') at = w.findIndex((t, i) => i > 0 && t === 'run');
    if (at < 0) return { error: 'The Dispatch command has no run to turn into check. Add a Factory check command (Set up, Dispatch), for example factory-s2 check.' };
    const pre = w.slice(1, at);
    if (w[0].includes('{') || pre.some(t => /[{}]/.test(t))) return { error: 'The Dispatch command names a {placeholder} before run, so the check command cannot be derived. Add a Factory check command (Set up, Dispatch).' };
    return { exe: w[0], args: [...pre, 'check'], from: 'dispatch' };
  }

  // The argument list after the derived command's own: the handover folder, then the flags R1 reads. repo is left out when unknown.
  function argv(d, { dir, registry, repo }) {
    return [...d.args, dir, '--registry', registry, ...(repo ? ['--repo', repo] : []), '--json'];
  }

  // What the process said: {ok, errors, warnings} from R1's JSON (exit 0 or 1), or {unavailable: reason} for anything else.
  function parse(stdout, exitCode, stderr) {
    const first = s => String(s || '').split(/\r?\n/).map(x => x.trim()).find(Boolean) || '';
    if (exitCode === 2) return { unavailable: `the command was refused (${first(stderr) || first(stdout) || 'usage error'})` };
    let j = null;
    try { j = JSON.parse(String(stdout || '').trim()); } catch { /* not JSON */ }
    if (!j || typeof j !== 'object' || typeof j.ok !== 'boolean' || !Array.isArray(j.errors)) return { unavailable: `it did not print the check's JSON${first(stderr) ? ` (${first(stderr)})` : ''}` };
    const norm = x => ({ code: String(x.code || 'UNKNOWN'), element: x.element != null ? String(x.element) : null, decision: x.decision != null ? String(x.decision) : null, message: String(x.message || ''), fix: String(x.fix || '') });
    return { ok: j.ok, errors: j.errors.filter(x => x && typeof x === 'object').map(norm), warnings: (Array.isArray(j.warnings) ? j.warnings : []).filter(x => x && typeof x === 'object').map(norm) };
  }

  // Rules designc already states as its own gate clause: [code, test(own clause, item)]. Not shown twice.
  const OWN = { NO_CODE_AREA: (c, r) => c.kind === 'code' && r.element != null && String(c.el) === r.element };

  // One row per code and element (and decision), without anything designc's own clauses already say.
  function dedupe(rows, own) {
    const seen = new Set(), out = [];
    for (const r of rows || []) {
      const k = `${r.code}|${r.element || ''}|${r.decision || ''}`;
      if (seen.has(k)) continue; seen.add(k);
      if (OWN[r.code] && (own || []).some(c => OWN[r.code](c, r))) continue;
      out.push(r);
    }
    return out;
  }
  // The action a row offers: suggestcode (needs the element), references (open Set up), or none.
  const actionOf = r => (r.code === 'NO_CODE_AREA' && r.element ? 'suggestcode' : /^REFERENCE_/.test(r.code) ? 'references' : null);
  // Gate-style clauses (Work.startState counts them, clauseActions draws the buttons) for a result's errors.
  function clauses(result, own) {
    if (!result || result.unavailable) return [];
    return dedupe(result.errors, own).map(r => ({ kind: 'factory', severity: 'error', text: r.message, fix: r.fix, code: r.code, el: r.element || undefined, decision: r.decision || undefined, action: actionOf(r), about: r.element ? [r.element] : [] }));
  }
  const notes = (result, own) => (!result || result.unavailable ? [] : dedupe(result.warnings, own));

  return { words, derive, argv, parse, dedupe, clauses, notes, actionOf };
})();
if (typeof module !== 'undefined') module.exports = FactoryCheck;
