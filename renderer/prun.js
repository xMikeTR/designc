/* designc desktop: running P for an acceptance criterion, as data. Pure, no I/O, never throws.
   Dual-load like renderer/pmodel.js: <script src="prun.js"> after pmodel.js and before core.js in the renderer,
   require('./renderer/prun.js') from core.js and tests. Nothing here runs P: it says WHAT to run (plan), and what the
   ledger's check events say about it (clauses). The main-process check runner (main.js check:run) runs the commands.

   plan(criterion, files) -> {id, test, pproj, cwd, commands, command, hash} | {id, problem}
     files: [{path, text}] of behaviour/*.p and *.pproj. pproj is the project that lists the test case's .p file; cwd is its
     folder (registry-relative); commands is ['p compile', 'p check -tc <test> -s 1000'] (PRun.SCHEDULES); hash covers the schedule count, the project file and the .p files
     it lists, so a run knows what it ran against. problem is a sentence.
   (plan, clauses and state take an optional `slice`, see plan below.)
   clauses({acceptance, requirements, behaviour, ledger}) -> scoped gate clauses {kind: 'acceptance', requirement, text}
     for a criterion whose P test case has no run, failed, could not run (toolchain), or ran against other files. */
const PRun = (() => {
  const PM = typeof require === 'function' && typeof module === 'object' ? require('./pmodel.js') : PModel;
  const TOOLCHAIN = 'toolchain: ';
  // P explores ONE random schedule per `p check` unless told otherwise, so a pass proves little. 1000 schedules takes 1.5-3.5 s and finds the lost update every time.
  const SCHEDULES = 1000;
  const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  // behaviour/./a/../x.p -> behaviour/x.p; backslashes (a .pproj written on Windows) count as slashes.
  function norm(p) {
    const out = [];
    for (const s of String(p).replace(/\\/g, '/').split('/')) { if (!s || s === '.') continue; if (s === '..') out.pop(); else out.push(s); }
    return out.join('/');
  }
  // cyrb53: a short stable string hash (the renderer has no crypto in this module; the value only has to differ when the text does).
  function hash(text) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
  }
  // slice: optional, PGate.slicer(model): machine names -> canonical text of the design elements mapped to them (d.p.machine) and the
  // relationships touching them, '' when none. Folded into the hash, so a proof also goes stale when that part of the design changes.
  // Without it, or with '', the hash is exactly what it was before d.p.machine existed.
  function plan(criterion, files, slice) {
    const id = criterion && criterion.id ? String(criterion.id) : 'an acceptance criterion';
    try {
      const list = Array.isArray(files) ? files : [], model = PM.read(list);
      const l = PM.link(criterion, model);
      if (!l) return { id, problem: `${id} is not verified by p` };
      if (l.problems.length) return { id, problem: l.problems[0] };
      if (!/^[A-Za-z_]\w*$/.test(l.test)) return { id, problem: `${id}: P test case name "${l.test}" is not a plain P identifier, so it is not run` };
      // Each .pproj is its own project: the one whose files (a folder entry means every .p under it) declare the test case. Machine and
      // test names may repeat across projects, so every declaration of the name is tried, not only the first.
      const decl = model.tests.filter(t => t.name === l.test).map(t => norm(t.path));
      const proj = model.projects.find(p => decl.some(f => (p.resolved || []).includes(f)));
      if (!proj) return { id, problem: `${id}: no .pproj in behaviour/ lists ${l.file}, so P cannot run ${l.test}. Add the file to a project (<PFile>), then run it again` };
      const base = proj.path.split('/').pop();
      if (!/^[\w.\- ]+$/.test(base)) return { id, problem: `${id}: the project file name ${base} has characters designc will not pass to a shell` };
      const cwd = norm(dirOf(proj.path));
      const siblings = model.projects.filter(p => norm(dirOf(p.path)) === cwd).length;
      const commands = [siblings > 1 ? `p compile --pproj "${base}"` : 'p compile', `p check -tc ${l.test} -s ${SCHEDULES}`];
      const text = new Map(list.map(f => [norm(f.path), String(f.text == null ? '' : f.text)]));
      const pfiles = proj.resolved, parts = [proj.path, ...pfiles].map(p => `${p}\n${text.has(norm(p)) ? text.get(norm(p)) : ''}`);
      const inProj = new Set(pfiles);
      const covered = typeof slice === 'function' ? slice(model.machines.filter(m => inProj.has(norm(m.path))).map(m => m.name)) : '';
      return { id, test: l.test, pproj: proj.path, cwd, commands, command: commands.join(' && '), ...(covered ? { sliced: true } : {}), hash: hash(`schedules ${SCHEDULES}\0` + parts.join('\0') + (covered ? `\0design\n${covered}` : '')) };
    } catch (e) { return { id, problem: `${id}: could not work out how to run its P test case (${e.message})` }; }
  }
  const latest = (ledger, id) => (Array.isArray(ledger) ? ledger : []).filter(e => e && e.kind === 'check' && e.criterion === id)
    .sort((a, b) => (b._ts || 0) - (a._ts || 0))[0] || null;
  function clauses({ acceptance = [], requirements = [], behaviour = [], ledger = [], slice }) {
    const out = [];
    for (const a of acceptance) {
      try {
        if (!a || typeof a !== 'object' || !a.id || a.requirement == null || !Array.isArray(a.cases) || !requirements.some(r => r.id === a.requirement)) continue;
        if (!PM.link(a, PM.read([])) || PM.link(a, PM.read(behaviour)).problems.length) continue; // not p, or the link itself is the problem (Core.pClauses says so)
        const pl = plan(a, behaviour, slice), add = (text, runnable) => out.push({ kind: 'acceptance', requirement: a.requirement, text, ...(runnable ? { criterion: pl.id } : {}) });
        if (pl.problem) { add(pl.problem); continue; }
        const last = latest(ledger, pl.id);
        if (!last) add(`${pl.id}: P test case ${pl.test} has no run recorded yet`, true);
        else if (last.outcome !== 'pass') add(typeof last.reason === 'string' && last.reason.startsWith(TOOLCHAIN) ? `${pl.id}: P test case ${pl.test} could not run: ${last.reason.slice(TOOLCHAIN.length)}` : `${pl.id}: P test case ${pl.test} failed on its last run`, true);
        else if (typeof last.p_hash === 'string' && last.p_hash !== pl.hash) add(`${pl.id}: ${pl.sliced ? `${pl.pproj}, the .p files it lists or the design elements mapped to its machines (d.p.machine) changed` : `${pl.pproj} or the .p files it lists changed`} since P test case ${pl.test} last passed`, true);
      } catch { /* a criterion we cannot read adds nothing */ }
    }
    return out;
  }
  // The state of one criterion's P run, for a badge (the wizard, step 3), by the rules clauses() uses.
  // null: not verified by p (or its link is the problem); 'none': nothing has run (or it cannot be planned); 'pass'; 'fail': the last run failed;
  // 'unrunnable': it could not run (toolchain); 'stale': it passed against files that have changed since.
  function state(a, behaviour = [], ledger = [], slice) {
    try {
      if (!a || typeof a !== 'object' || !a.id || !PM.link(a, PM.read([])) || PM.link(a, PM.read(behaviour)).problems.length) return null;
      const pl = plan(a, behaviour, slice); if (pl.problem) return 'none';
      const last = latest(ledger, pl.id); if (!last) return 'none';
      if (last.outcome !== 'pass') return typeof last.reason === 'string' && last.reason.startsWith(TOOLCHAIN) ? 'unrunnable' : 'fail';
      return typeof last.p_hash === 'string' && last.p_hash !== pl.hash ? 'stale' : 'pass';
    } catch { return null; }
  }
  // The environment for a P run: P 3.1.0 needs the .NET 8 runtime and the machines have only a newer one, so ask dotnet to roll forward.
  // Only when the person has not set DOTNET_ROLL_FORWARD themselves (an empty value counts as not set; names are case-insensitive on Windows).
  // Returns a new object; set through the spawn env in the main process, never a shell prefix, so it works on Windows too.
  function env(base) {
    const out = { ...(base && typeof base === 'object' ? base : {}) };
    if (!Object.keys(out).some(k => k.toUpperCase() === 'DOTNET_ROLL_FORWARD' && out[k])) out.DOTNET_ROLL_FORWARD = 'Major';
    return out;
  }
  return { SCHEDULES, plan, clauses, state, hash, norm, env, TOOLCHAIN };
})();
if (typeof module === 'object' && module.exports) module.exports = PRun;
