/* designc desktop: Readiness. Pure, no I/O, no dependencies beyond setup.js and factorycheck.js. Dual-load like renderer/setup.js.
   A need is one thing a feature of designc or Factory cannot work without. `evaluate(facts)` judges every need against the facts the
   view gathered (readinessview.js). A fact that is absent (its probe failed, timed out, or does not apply) makes the need 'unknown',
   never 'missing': the page must not claim something is wrong that it could not look at.
   facts: {cfgExists, cfg, kind, modelExists, settingsPending, env: {NAME: bool}, acp: [key], specs: [{path, ok}],
           missingScreens: [{name, file}], cmd: {programFound}, scannerPlan: {tool: 'install line'|null}, repo: {exists, repo, base}, deps: depsCheck(), parity: parityTools(), scanners: [{tool, state}]} */
const Readiness = (() => {
  const S = typeof module === 'object' && module.exports ? require('./setup.js') : Setup;
  const F = typeof module === 'object' && module.exports ? require('./factorycheck.js') : FactoryCheck;
  const L = typeof module === 'object' && module.exports ? require('./llm.js') : Llm;

  const ok = why => ({ state: 'ok', why });
  const missing = (why, fix) => ({ state: 'missing', why, ...(fix ? { fix } : {}) });
  const unknown = (why, fix) => ({ state: 'unknown', why, ...(fix ? { fix } : {}) });
  const has = v => v !== undefined && v !== null;
  const obj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const cfgOf = f => (obj(f.cfg) ? f.cfg : {});
  // Which kinds a need applies to (a study notebook has no model, no factory, no screens).
  const DESIGN = ['design'], MODEL = ['design'], ANY = null;
  const kindOf = f => f.kind || 'design';
  const envUnset = (f, names) => names.filter(n => f.env[n] !== true);

  const NEEDS = [
    { id: 'config', feature: 'Design', label: 'designc.json exists', kinds: ANY,
      fix: { label: 'Open Set up', action: 'setup', terminal: false },
      check: f => (!has(f.cfgExists) ? unknown('Could not look for designc.json.') : f.cfgExists ? ok('designc.json is in this folder.') : missing('This folder has no designc.json yet. Set up creates it.')) },
    { id: 'model', feature: 'Design', label: 'Model file exists', kinds: MODEL,
      fix: { label: 'Open Set up', action: 'setup', terminal: false },
      check: f => (!has(f.modelExists) ? unknown('Could not look for the model file.') : f.modelExists ? ok('The model file is there.') : missing('The model file is not there. Set up can add a starter model.')) },
    { id: 'approval', feature: 'Design', label: 'Folder settings approved', kinds: ANY,
      fix: { label: 'Review and approve', action: 'approve', terminal: false },
      check: f => (!has(f.settingsPending) ? unknown('Could not read the approval state.') : f.settingsPending ? missing('designc.json names programs or addresses that need your approval before they run.') : ok('Nothing in designc.json waits for approval.')) },
    { id: 'agent', feature: 'Agent', label: 'An agent is available', kinds: ANY,
      fix: { label: 'Choose a model in Set up', action: 'setup:llm', terminal: false },
      check: f => {
        const c = cfgOf(f), llm = c.llm;
        // acp:agents also lists the built-in presets, so only the agents designc.json names (and has not disabled) count as chosen.
        const decl = obj(c.acpAgents) ? c.acpAgents : {};
        const acpN = Array.isArray(f.acp) ? f.acp.filter(k => obj(decl[k]) && decl[k].enabled !== false).length : null;
        if (acpN > 0) return ok(`${acpN} ACP agent${acpN === 1 ? '' : 's'} listed.`);
        const prov = L.provider(llm);
        if (prov === 'claude-code') return unknown('Set to your Claude subscription. Whether you are signed in cannot be checked from here.', { label: 'Sign in to Claude', action: 'claudelogin', terminal: false });
        if (S.llmReady(llm)) {
          const names = S.envNames({ llm });
          if (!obj(f.env)) return unknown('A model is set, but the key variable could not be checked.');
          const un = envUnset(f, names);
          return un.length ? missing(`A model is set, but ${un.join(', ')} is not set. Set ${un.length === 1 ? 'this variable' : 'these variables'} in the environment designc starts from, then restart designc.`, { label: `Set ${un.join(', ')} outside the app`, action: 'setup:llm', terminal: true }) : ok('A model is set and its key variable is set.');
        }
        if (acpN === null) return unknown('A model is not set, and the ACP agent list could not be read.');
        return missing('No model is set and no ACP agent is listed.');
      } },
    { id: 'langfuse', feature: 'Telemetry', label: 'Langfuse keys are set', kinds: ANY,
      applies: f => obj(cfgOf(f).langfuse),
      fix: { label: 'Show the variable names', action: 'setup:langfuse', terminal: true },
      check: f => {
        if (!obj(f.env)) return unknown('The key variables could not be checked.');
        const un = envUnset(f, S.envNames({ langfuse: cfgOf(f).langfuse }));
        return un.length ? missing(`${un.join(', ')} ${un.length === 1 ? 'is' : 'are'} not set. Set ${un.length === 1 ? 'it' : 'them'} in the environment designc starts from, then restart designc.`) : ok('Both key variables are set.');
      } },
    { id: 'screens', feature: 'Screens', label: 'Screen specs read cleanly', kinds: ['design', 'ui'],
      fix: { label: 'Open the spec', action: 'file', terminal: false },
      check: f => {
        if (!Array.isArray(f.specs)) return unknown('The screen specs could not be listed.');
        if (!f.specs.length) return ok('No screen specs in ui/specs yet.');
        const bad = f.specs.filter(s => !s.ok);
        if (!bad.length) return ok(`${f.specs.length} screen spec${f.specs.length === 1 ? '' : 's'} read cleanly.`);
        const names = bad.map(s => String(s.path).split('/').pop().replace(/\.json$/, ''));
        return missing(`Cannot read the spec for ${names.join(', ')}.`, { label: `Open ${names[0]}`, action: `file:${bad[0].path}`, terminal: false });
      } },
    { id: 'screens-named', feature: 'Screens', label: 'Every screen the design names has a spec', kinds: ['design', 'ui'],
      check: f => {
        if (!Array.isArray(f.missingScreens)) return unknown('The screens the design names could not be checked.');
        if (!f.missingScreens.length) return ok('Every screen the design names has a spec.');
        const names = [...new Set(f.missingScreens.map(x => x.name))], first = f.missingScreens.find(x => x.name === names[0]);
        const list = names.length > 5 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', ');
        const fix = SLUG.test(names[0]) ? { label: `Draft the spec for ${names[0]}`, action: `mockup:${names[0]}`, terminal: false } : first.file ? { label: `Open ${first.file.split('/').pop()}`, action: `file:${first.file}`, terminal: false } : undefined;
        return missing(`The design names ${names.length === 1 ? 'a screen' : 'screens'} with no spec in ui/specs: ${list}.`, fix);
      } },
    { id: 'dispatch', feature: 'Factory', label: 'Dispatch is configured', kinds: DESIGN,
      fix: { label: 'Open Set up at Dispatch', action: 'setup:dispatch', terminal: false },
      check: f => {
        if (!has(f.cfg)) return unknown('designc.json could not be read.');
        return dispatchProgram(cfgOf(f).dispatch) ? ok('A Dispatch command is set.') : missing('No Dispatch command is set, so a handover cannot be built.');
      } },
    { id: 'program', feature: 'Factory', label: 'The Factory program is installed', kinds: DESIGN,
      applies: f => !has(f.cfg) || !!dispatchProgram(cfgOf(f).dispatch),
      fix: { label: 'Choose the program…', action: 'chooseprogram', terminal: false },
      check: f => {
        const d = { exe: dispatchProgram(cfgOf(f).dispatch) };
        if (!d.exe || /[{}]/.test(d.exe)) return unknown('The Dispatch command does not name a program yet.');
        if (!obj(f.cmd) || f.cmd.error) return unknown(`Could not look for ${d.exe} on this machine.`);
        return f.cmd.programFound ? ok(`${d.exe} is on this machine.`) : missing(`${d.exe} is not on this machine's PATH. Install it or give its full path in Dispatch.`);
      } },
    { id: 'repo', feature: 'Factory', label: 'The build repo exists', kinds: DESIGN,
      applies: f => !has(f.cfg) || !!cfgOf(f).codebase,
      fix: { label: 'Open Set up at Dispatch', action: 'setup:dispatch', terminal: false },
      check: f => {
        const r = f.repo, name = cfgOf(f).codebase;
        if (!obj(r)) return unknown(`Could not look at ${name || 'the build repo'}.`);
        return !r.exists ? missing(`${name} does not exist.`) : !r.repo ? missing(`${name} is not a git repo.`) : !r.base ? missing(`${name} has no commits yet.`) : ok(`${name} is a git repo with a commit.`);
      } },
    { id: 'deps', feature: 'Acceptance tests', label: 'Test dependencies are installed', kinds: DESIGN,
      applies: f => !has(f.cfg) || !!cfgOf(f).codebase,
      fix: { label: 'Install them', action: 'installdeps', terminal: false },
      check: f => {
        const d = f.deps;
        if (!obj(d)) return unknown('The codebase could not be checked.');
        if (d.error) return unknown(d.error);
        return d.missing && d.missing.length ? missing(`${d.missing.join(' and ')} ${d.missing.length === 1 ? 'is' : 'are'} not installed in the codebase.`) : ok('Playwright and axe-core are installed in the codebase.');
      } },
    { id: 'parity', feature: 'Parity', label: 'Playwright and Chromium are available', kinds: DESIGN,
      fix: { label: 'Install the browser', action: 'installchromium', terminal: false },
      check: f => {
        const p = f.parity;
        if (!obj(p)) return unknown('Could not check the parity tools.');
        if (!p.playwright) return missing('Playwright is not installed with this copy of designc. Run npm install in the designc folder.', { label: 'Needs a terminal', action: null, terminal: true });
        if (!p.chromium) return p.install ? missing('Chromium is not downloaded. The button downloads it with Playwright.') : missing('Chromium is not downloaded, and this copy of designc has no installer for it.', { label: 'Needs a terminal', action: null, terminal: true });
        return ok('Playwright and Chromium are installed.');
      } },
    { id: 'scanners', feature: 'Security scan', label: 'Code scanners are installed', kinds: DESIGN,
      applies: f => { const a = cfgOf(f).audit; return obj(a) && a.onExtract !== false; },
      fix: { label: 'Open Set up at Code scanners', action: 'setup:scanners', terminal: false },
      check: f => {
        if (!Array.isArray(f.scanners)) return unknown('The scanners could not be checked.');
        const bad = f.scanners.filter(s => s.state === 'missing');
        const failed = f.scanners.filter(s => s.state === 'failed');
        if (bad.length) {
          const can = f.scannerPlan && bad.find(s => f.scannerPlan[s.tool]);
          return missing(`${bad.map(s => s.tool).join(', ')} ${bad.length === 1 ? 'is' : 'are'} not installed.`, can ? { label: `Install ${can.tool}`, action: `installscanner:${can.tool}`, terminal: false } : undefined);
        }
        return failed.length ? unknown(`${failed.map(s => s.tool).join(', ')} did not answer.`) : ok('gitleaks, osv-scanner and semgrep are installed.');
      } },
  ];

  // The same name rule as a Mockups screen (Mockup.validName), so "Draft the spec" can open New screen with it.
  const SLUG = /^[a-z][a-z0-9-]*$/;

  // The screens the design names that have no spec, from what the gate and the feature reader already computed (no second resolver):
  // DC015 clauses and warnings whose ref targets a screen and did not resolve, and FM001 "screen "X" has no spec in ui/specs/" problems.
  // -> [{name, file}], de-duplicated by name and file.
  function missingScreens({ gate, featureProblems } = {}) {
    const out = [], seen = new Set();
    const add = (name, file) => { const k = `${name}|${file}`; if (name && !seen.has(k)) { seen.add(k); out.push({ name, file: file || null }); } };
    for (const c of [...((gate && gate.clauses) || []), ...((gate && gate.warnings) || [])]) if (c && c.kind === 'ref' && c.ref && c.ref.target === 'screen' && c.ref.kind === 'unresolved') add(String(c.ref.value), c.file);
    for (const p of featureProblems || []) { const m = p && /screen "([^"]+)" has no spec in ui\/specs\//.exec(String(p.msg)); if (m) add(m[1], p.path); }
    return out;
  }

  // The dispatch section with its program replaced: every command whose first word is `exe` now starts with `abs` (double-quoted when it has a
  // space). -> the new section, or null when nothing named exe. Pure; the caller writes it through the same save path as Set up.
  // The program a Dispatch setting starts: the first word of its command (the command itself, else the first enabled named one, else the
  // check command), or null. Read from the raw text: Factory's own derivation needs a `run` word, which a command like `./build.sh {handover}` lacks.
  function dispatchProgram(d) {
    if (!obj(d)) return null;
    const ok1 = t => typeof t === 'string' && t.trim();
    let cmd = ok1(d.command) ? d.command : null;
    if (!cmd) for (const k of Object.keys(d)) { const t = d[k]; if (obj(t) && t.enabled !== false && ok1(t.command)) { cmd = t.command; break; } }
    if (!cmd && ok1(d.check)) cmd = d.check;
    return cmd ? F.words(cmd)[0] || null : null;
  }

  function withProgram(dispatch, exe, abs) {
    if (!obj(dispatch) || typeof exe !== 'string' || typeof abs !== 'string' || !abs || /["\r\n]/.test(abs)) return null;
    const lead = /^(\s*)("[^"]*"|'[^']*'|\S+)/, q = /[\s']/.test(abs) ? `"${abs}"` : abs;
    let changed = false;
    const fixCmd = c => {
      const m = typeof c === 'string' ? lead.exec(c) : null;
      if (!m || F.words(m[2])[0] !== exe) return c;
      changed = true; return m[1] + q + c.slice(m[0].length);
    };
    const walk = d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, ['command', 'check', 'resume', 'stop', 'pause'].includes(k) ? fixCmd(v) : obj(v) ? walk(v) : v]));
    const out = walk(dispatch);
    return changed ? out : null;
  }

  const applicable = (n, f) => (!n.kinds || n.kinds.includes(kindOf(f))) && (!n.applies || n.applies(f));

  // -> {groups: [{feature, rows: [{id, feature, label, state, why, fix}]}], rows, summary: {missing, unknown, ok}}
  function evaluate(facts) {
    const f = facts || {}, rows = [], groups = [];
    for (const n of NEEDS) {
      if (!applicable(n, f)) continue;
      let r; try { r = n.check(f); } catch (e) { r = unknown(`Could not judge this (${e.message}).`); }
      const row = { id: n.id, feature: n.feature, label: n.label, state: r.state, why: r.why, fix: r.state === 'ok' ? null : (r.fix || n.fix) };
      rows.push(row);
      let g = groups.find(x => x.feature === n.feature);
      if (!g) groups.push(g = { feature: n.feature, rows: [] });
      g.rows.push(row);
    }
    const count = s => rows.filter(r => r.state === s).length;
    return { groups, rows, summary: { missing: count('missing'), unknown: count('unknown'), ok: count('ok') } };
  }

  const m = { NEEDS, evaluate, missingScreens, withProgram, dispatchProgram };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
