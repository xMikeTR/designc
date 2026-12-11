/* designc desktop: Parity (legacy UI parity). Classic script after workview.js, shares the renderer's global scope with
   app.js. Baselines and reports are written by scripts/parity-record.js outside the app, results reach the ledger as
   parity_result, and the screenshots (parity/shots/<sha>.png, not in git) are shown only, never compared. The buttons
   type the recorder's line into the Terminal without Enter, like Dispatch; the app writes only a new scenario file and
   the two URLs in designc.json. Every HTML string passes file and ledger content through esc(). */
const PV = { qaSent: new Set(), qaBusy: false, sel: null, reports: {}, baselines: {}, shots: {}, tools: null, qa: {} };
const PARITY_DIR = 'parity/scenarios';
const PARITY_QA_DIR = 'parity/qa';

// The scenarios in parity/scenarios/. A file with no id is a problem, never named after its file (python/designc
// cli.py parity_scenarios says the same): a scenario is recorded and judged by its id. Problems go to Problems
// through A.workErrors; parity is a done_when entry of a work item, never a gate input.
async function loadParityScenarios() {
  A.parity = []; A.parityIds = [];
  let files = [];
  try { files = await host.list(PARITY_DIR, ['.yaml', '.yml']); } catch { files = []; }
  for (const f of files.sort((a, b) => a.path.localeCompare(b.path))) {
    let o;
    try { o = jsyaml.load(textOf(f.path) ?? f.text); } catch (e) { A.workErrors.push({ path: f.path, line: (e.mark && e.mark.line + 1) || 1, msg: `${f.path} does not parse: ${e.reason || e.message}` }); continue; }
    if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !o.id.trim()) { A.workErrors.push({ path: f.path, line: 1, msg: `${f.path} has no id; a parity scenario is recorded and judged by its id.` }); continue; }
    const problems = Parity.scenarioProblems(o, { testScenarios: A.testScenarioIds || [] });
    for (const p of problems) A.workErrors.push({ path: f.path, line: 1, msg: `${o.id}: ${p}` });
    A.parity.push({ ...o, id: o.id.trim(), _path: f.path, problems });
    A.parityIds.push(o.id.trim());
  }
  PV.reports = {}; PV.baselines = {};
  for (const s of A.parity) {
    // The whole baseline, not just whether it exists: the QA bugs block reads its behaviour table. false when absent.
    try { PV.baselines[s.id] = (await host.exists(`parity/baselines/${s.id}/legacy.json`)) ? JSON.parse(await host.read(`parity/baselines/${s.id}/legacy.json`)) : false; } catch { PV.baselines[s.id] = false; }
    try { PV.reports[s.id] = JSON.parse(await host.read(`parity/reports/${s.id}.json`)); } catch { PV.reports[s.id] = null; }
  }
  await loadParityQa();
}

// parity/qa/<screen>.yaml: the bugs QA logged on a screen, matched against the recordings (ParityQa). Read-only; the
// screenshots QA attach stay in parity/qa/shots/, git-ignored, and are never shown here.
async function loadParityQa() {
  PV.qa = {};
  let files = [];
  try { files = await host.list(PARITY_QA_DIR, ['.yaml', '.yml']); } catch { files = []; }
  let ignored = false;
  try { ignored = await host.exists(`${PARITY_QA_DIR}/shots/.gitignore`); } catch { ignored = false; }
  for (const f of files) {
    const qa = ParityQa.read(textOf(f.path) ?? f.text, { parseYaml: jsyaml.load, file: f.path });
    if (!ignored && qa.bugs.some(b => b.screenshots.length)) qa.problems.push(`${PARITY_QA_DIR}/shots/.gitignore is missing; add one containing * so QA screenshots (which may show real data) stay out of git`);
    PV.qa[qa.screen] = { path: f.path, qa };
  }
}

const parityResults = id => (A.ledger || []).filter(e => e.kind === 'parity_result' && e.scenario === id);
const parityLast = id => parityResults(id).pop() || null;
const c7 = c => (c ? String(c).slice(0, 7) : 'no commit');
const outcomeTag = o => `<span class="tag ${o === 'pass' ? 'pass' : o === 'fail' ? 'fail' : 'open'}">${esc(String(o || 'no result').replace(/_/g, ' '))}</span>`;

// A work card's note for one parity entry: the latest result of each scenario it names.
function parityNote(e) {
  const ids = Work.parityIds(e, A.parityIds || []);
  if (!ids.length) return ' <span class="desc">no scenarios in parity/scenarios/, so this cannot pass</span>';
  return ` <span class="desc">${ids.map(id => { const r = parityLast(id); return `${esc(id)} ${r ? `${esc(r.outcome.replace(/_/g, ' '))} at ${esc(c7(r.commit))}` : 'no result'}`; }).join(' · ')}</span> <button class="lnk" data-pv="open" data-id="${esc(ids[0])}">Show parity</button>`;
}

function stepText(st) {
  const k = Parity.ACTIONS.find(x => st && st[x] !== undefined);
  if (!k) return '(no action)';
  const a = st[k] || {};
  if (k === 'goto') return `go to ${a.path || ''}`;
  const v = a.value === undefined ? '' : ` with ${typeof a.value === 'object' && a.value && a.value.param ? `param ${a.value.param}` : JSON.stringify(a.value)}`;
  return `${k} ${a.role || ''} "${a.name || ''}"${a.index ? ` #${a.index}` : ''}${v}`;
}

function paritySidebar() {
  if (!A.parity || (!A.parity.length && !A.workErrors.some(e => e.path.startsWith(PARITY_DIR)))) {
    return section('parity', 'Scenarios', `<div class="hint">No scenarios yet. A scenario is a YAML file in ${PARITY_DIR}/ listing role and name steps, replayed on the legacy app and the new one. See docs/parity-contract.md.</div>`);
  }
  const rows = A.parity.map(s => {
    const r = parityLast(s.id);
    return `<div class="row ${PV.sel === s.id ? 'active' : ''}" data-pv="sel" data-id="${esc(s.id)}"><span class="lbl">${esc(s.id)}</span><span class="desc">${PV.baselines[s.id] ? '' : 'no baseline · '}${r ? esc(r.outcome.replace(/_/g, ' ')) : 'no result'}</span></div>`;
  }).join('');
  const bad = A.workErrors.filter(e => e.path.startsWith(PARITY_DIR)).map(e => `<div class="row" data-file="${esc(e.path)}"><span class="lbl" style="color:var(--err)">${esc(e.msg)}</span></div>`).join('');
  return section('parity', `Scenarios (${A.parity.length})`, rows + bad);
}

const parityUrl = side => ((A.cfg.parity || {})[side] || {}).baseUrl || '';
const SIDE_NAME = { legacy: 'legacy app', next: 'new app' };

// Whether this machine can record: the scripts, Playwright and Chromium, and the two URLs. Says what to do about each.
function parityToolsHtml() {
  const t = PV.tools;
  if (!t) return '<div class="note">Checking this machine…</div>';
  const url = side => `<div class="note">${esc(SIDE_NAME[side][0].toUpperCase() + SIDE_NAME[side].slice(1))}: ${parityUrl(side) ? esc(parityUrl(side)) : 'no URL yet'} <button class="lnk" data-pr="url" data-side="${side}">${parityUrl(side) ? 'Change' : 'Set URL'}</button></div>`;
  const tool = !t.record ? '<div class="note" style="color:var(--err)">This installed designc does not include the recorder. Run designc from its source folder with npm start to record.</div>'
    : !t.playwright ? '<div class="note" style="color:var(--err)">Playwright is not installed. Run npm install in the designc folder, then Check again. <button class="lnk" data-pr="recheck">Check again</button></div>'
    : !t.chromium ? '<div class="note" style="color:var(--err)">Chromium is not installed. <button class="btn" data-pr="chromium">Install Chromium</button> <button class="lnk" data-pr="recheck">Check again</button></div>'
    : '';
  return tool + url('legacy') + url('next');
}

// The buttons for one scope: this scenario or all of them. Each types its line into the Terminal and stops before Enter.
function parityButtons(scope, suffix) {
  const off = PV.tools && PV.tools.record ? '' : 'disabled';
  const scn = `data-scope="${esc(scope)}"`;
  return `<button class="btn" data-pr="record" data-side="legacy" ${scn} ${off}>Record legacy${suffix}</button> <button class="btn" data-pr="record" data-side="next" ${scn} ${off}>Compare new app${suffix}</button>`;
}

function parityCommands(s) {
  const off = PV.tools && PV.tools.record ? '' : 'disabled';
  return `<div class="note">Each button types the command into the Terminal and stops. Read it, then press Enter. Both are read-only on the apps: committing clicks and requests that change data are blocked. Compare shows you the gaps and records nothing as evidence.</div>
    ${parityToolsHtml()}
    <p>${parityButtons(s.id, '')}</p>
    <p>${parityButtons('all', ', all scenarios')}</p>
    <p><button class="btn" data-pr="result" ${off}>Record result for Done</button> <span class="desc">Run this after the build is merged, on the merged commit.</span></p>
    <p><button class="btn" data-pr="import" ${off}>Draft from legacy tests</button> <button class="btn" data-pr="new">New scenario</button></p>`;
}

// The page before any scenario exists: the whole path, then how to start it.
function parityStartHtml() {
  const off = PV.tools && PV.tools.import ? '' : 'disabled';
  return `<div class="block"><h3>Start here</h3>
      <ol class="pvsteps"><li>Add scenarios: the screens and clicks to replay.</li><li>Record legacy once. That is the baseline.</li><li>Compare the new app to see the gaps.</li><li>Sort the gaps against the requirements: a difference a requirement asks for gets an acceptance criterion or a bound business decision, and the rest gets built.</li><li>After the merge, record the result for Done.</li></ol>
      ${parityToolsHtml()}
      <p><button class="btn primary" data-pr="import" ${off}>Draft from legacy tests</button> <button class="btn" data-pr="new">New scenario</button></p>
      <div class="note">A scenario looks like this:</div>
      <pre class="rvpre">${esc('id: tags-list\ntitle: The tags list\nscreen: tags\nsteps:\n  - goto: { path: /tags }\n  - click: { role: button, name: Bulk apply }')}</pre></div>`;
}

// Saved in designc.json, so the recorder reads it and the person is asked once.
async function setParityUrl(side) {
  const url = await askText(`The ${SIDE_NAME[side]}'s address, for example https://app.example.com`, parityUrl(side));
  if (url == null) return null;
  const clean = url.trim();
  if (!/^https?:\/\/\S+$/.test(clean)) { toast('That is not an address. Start it with https:// or http://.', 'warning'); return null; }
  let cfg = {}; const t = await readText('designc.json');
  if (t) { try { cfg = JSON.parse(t); } catch { toast('designc.json is not valid JSON; fix it first.', 'error'); return null; } }
  const parity = { ...(cfg.parity || {}), [side]: { ...((cfg.parity || {})[side] || {}), baseUrl: clean } };
  await host.write('designc.json', JSON.stringify({ ...cfg, parity }, null, 2) + '\n');
  A.cfg.parity = parity;
  renderSpecial();
  return clean;
}

const typeParity = line => {
  if (line.error) { toast(line.error, 'error'); return; }
  return typeInTerminal(line, 'the button');
};

async function recordParity(side, scope, extra = {}) {
  const baseUrl = parityUrl(side) || await setParityUrl(side);
  if (!baseUrl) return;
  return typeParity(Dispatch.parityRecord({ script: PV.tools.record, registry: A.root.root, scenario: scope, side, ...extra }, A.platform));
}

// Evidence for a work item's parity entry: the comparison at the merged commit, recorded to the ledger.
async function recordParityResult() {
  const items = (A.work || []).filter(i => (i.done_when || []).some(e => e && e.parity !== undefined));
  if (!items.length) { toast('No work item has a parity entry in done_when. Add one on the item first.', 'warning'); return; }
  const item = items.length === 1 ? items[0] : await askChoice('Record the result for which work item?', items.map(i => ({ label: i.id, value: i })));
  if (!item) return;
  let head = {}; try { head = await host.workHead(item.repo || null); } catch { /* the person types the commit */ }
  const commit = await askText(`Which merged commit is this result for? Use the same one you declare ${item.id} done at.`, head.commit || '');
  if (!commit || !commit.trim()) return;
  // Done stores the full hash and a result counts only at that exact commit, so a short hash is resolved here.
  let full = {}; try { full = await host.workOnMain(item.repo || null, commit.trim()); } catch (err) { full = { error: err.message }; }
  if (full.error || !full.commit) { toast(`Nothing was typed. ${full.error || 'That commit could not be checked.'}`, 'error'); return; }
  return recordParity('next', 'all', { item: item.id, commit: full.commit });
}

// Slice 3: Playwright codegen on the legacy app, then a scenario drafted from the walk and linked to this test scenario.
async function recordFromLegacy(tsId) {
  if (!PV.tools) { try { PV.tools = await host.parityTools(); } catch { PV.tools = {}; } }
  if (!PV.tools.import || !PV.tools.playwright) { toast('Recording needs Playwright and the parity scripts, which an installed build does not carry. Run designc from its source folder.', 'warning'); return; }
  const url = parityUrl('legacy') || await setParityUrl('legacy');
  if (!url) return;
  return typeParity(Dispatch.parityCodegen({ script: PV.tools.import, registry: A.root.root, url, id: `walk-${tsId}`, link: tsId }, A.platform));
}

async function draftParityScenarios() {
  const refs = Dispatch.references(A.cfg.references);
  const lg = refs && !refs.error ? Dispatch.legacy(refs.refs) : null;
  const from = await askText('The folder holding the legacy app\'s Playwright tests', lg && lg.path ? dispatchAbs(lg.path) : '');
  if (!from || !from.trim()) return;
  return typeParity(Dispatch.parityImport({ script: PV.tools.import, registry: A.root.root, from: from.trim() }, A.platform));
}

async function newParityScenario() {
  const id = await askText('A short name for the scenario, for example tags-list');
  if (!id || !id.trim()) return;
  const clean = id.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(clean)) { toast('Use letters, digits, dots, dashes and underscores in the name.', 'warning'); return; }
  const rel = `${PARITY_DIR}/${clean}.yaml`;
  if (await host.exists(rel)) { toast(`${rel} already exists.`, 'warning'); return; }
  await host.write(rel, `id: ${clean}\ntitle: ${clean}\nsteps:\n  - goto: { path: / }\n`);
  openFile(rel);
}

function shotImg(sha, label) {
  if (!sha) return `<div class="pvshot none">${esc(label)}: no screenshot</div>`;
  return `<figure class="pvshot"><figcaption>${esc(label)}</figcaption><img alt="${esc(label)} screenshot" data-shot="${esc(sha)}"></figure>`;
}

function parityReportHtml(s) {
  const rep = PV.reports[s.id];
  if (!rep || !rep.result) return '<div class="note">No report yet. Record the new app with --side next to compare it with the baseline.</div>';
  const res = rep.result, c = res.counts || {};
  const steps = (res.steps || []).map(st => {
    const fs = (st.findings || []).map(f => `<li><span class="tag ${f.severity === 'covered' ? 'pass' : 'fail'}">${esc(f.severity)}</span> <span class="code">${esc(f.kind)}</span> ${esc(f.msg)}${f.by ? ` <span class="desc">covered by ${esc(f.by)}</span>` : ''}</li>`).join('');
    const fix = (st.findings || []).some(f => f.severity === 'fail') ? ` <button class="btn" data-pr="newitem" data-id="${esc(s.id)}" data-step="${esc(String(st.n))}">New item from this</button>` : '';
    return `<div class="runhead"><b>Step ${esc(String(st.n))}</b> ${esc(stepText((s.steps || [])[st.n - 1]))} <span class="desc">${esc(String(st.status || '').replace(/_/g, ' '))}${st.reason ? `: ${esc(st.reason)}` : ''}</span>${fix}</div>
      ${fs ? `<ul class="pvfind">${fs}</ul>` : '<div class="note">No differences.</div>'}
      <div class="pvshots">${shotImg(st.legacyShot, 'Legacy')}${shotImg(st.nextShot, 'New app')}</div>`;
  }).join('');
  return `<div class="note">${outcomeTag(res.outcome)} at ${esc(c7(rep.commit))}${rep.item ? ` for ${esc(rep.item)}` : ''} · ${c.fail || 0} failing, ${c.covered || 0} covered by a requirement, ${c.could_not_run || 0} could not run. Screenshots are for looking only; the comparison never reads them.</div>${steps}`;
}

// The UI graph of each side (slice 7f): the new app's from the code map (facts.ui), the legacy one from the one legacy
// references repo (asbuilt/ui-<key>.json, Extract <key> on the Code map's UI level). null where not extracted.
function parityUi() {
  const r = Dispatch.references(A.cfg.references);
  const legacy = r && r.refs ? r.refs.filter(x => x.kind === 'legacy') : [];
  const key = legacy.length === 1 ? legacy[0].key : null;
  return { legacy: key ? (A.uiRefs || {})[key] || null : null, next: (A.facts && A.facts.ui) || null, legacyKey: key, legacyCount: legacy.length };
}

const JOIN_LABEL = { role: 'recorded', name: 'role from recording', ambiguous: 'several recorded', unnamed: 'no literal name', unrecorded: 'not recorded' };

// The states of the screen's spec (ui/specs/<screen>.json), for ParityQa's triage rule; null when there is no spec.
function specOf(screen) {
  const f = ((A.ui && A.ui.specs) || []).find(x => x.path === `ui/specs/${screen}.json`);
  try { const o = f && JSON.parse(f.text); return o && o.states && typeof o.states === 'object' ? { screen: o.screen || screen, states: Object.keys(o.states) } : null; } catch { return null; }
}

// From code: what the source of each side says about this scenario's screen, each control joined to what that side
// recorded (ParityQa.fromCode). Conditions, state props and formats are source text, never evaluated. A row opens the file.
function parityCodeHtml(s) {
  if (!s.screen) return '<div class="note">This scenario has no screen, so its code cannot be found. Add screen: to the scenario.</div>';
  const u = parityUi();
  const qa = ParityQa.report({ screen: s.screen, scenarios: A.parity, baselines: Object.fromEntries(Object.entries(PV.baselines).filter(([, v]) => v)), reports: Object.fromEntries(Object.entries(PV.reports).filter(([, v]) => v)), ui: { legacy: u.legacy, next: u.next }, spec: specOf(s.screen) });
  const code = qa.code || {};
  const side = (k, label, ref, missing) => {
    const g = code[k];
    if (!g) return `<div class="runhead"><b>${esc(label)}</b></div><div class="note">${esc(missing)}</div>`;
    const j = g.joined;
    const rows = g.controls.map(c => {
      const role = c.role || (c.recorded ? c.recorded.role : '');
      const state = Object.entries(c.props).map(([p, v]) => (v === true ? p : `${p} if ${v}`)).join(', ');
      return `<tr data-code="${esc(c.file)}" data-line="${esc(String(c.line))}"${ref ? ` data-ref="${esc(ref)}"` : ''} style="cursor:pointer"><td>${esc(role || '?')} ${c.name != null ? `"${esc(c.name)}"` : '<span class="desc">no literal name</span>'} <span class="desc">&lt;${esc(c.tag)}&gt;</span></td>
        <td><span class="tag ${c.join === 'role' || c.join === 'name' ? 'pass' : 'open'}">${esc(JOIN_LABEL[c.join])}</span>${c.candidates ? ` <span class="desc">${esc(c.candidates.join(', '))}</span>` : ''}</td>
        <td class="code">${esc(c.when.map(w => w.expr).join(' && '))}</td><td class="code">${esc(state)}</td><td class="code">${esc(c.format ? UiGraph.formatText(c.format) : '')}</td><td class="code">${esc(`${c.file}:${c.line}`)}</td></tr>`;
    }).join('');
    const fmts = g.formats.length ? `<div class="note">Formats on the screen: ${g.formats.map(f => `<button class="lnk" data-code="${esc(f.file)}" data-line="${esc(String(f.line))}"${ref ? ` data-ref="${esc(ref)}"` : ''}>${esc(UiGraph.formatText(f))}</button> <span class="desc">${esc(`${f.file}:${f.line}`)}</span>`).join(' · ')}</div>` : '';
    return `<div class="runhead"><b>${esc(label)}</b> <span class="desc">${g.controls.length} controls: ${j.role + j.name} joined to the recording (${j.name} by name alone), ${j.ambiguous} under a name several recorded controls share, ${j.unnamed} with no literal name, ${j.unrecorded} not recorded</span></div>
      ${rows ? `<div class="tw2"><table class="t"><tr><th>Control</th><th>Recording</th><th>Shown when</th><th>State</th><th>Format</th><th>Where</th></tr>${rows}</table></div>` : '<div class="note">No controls on this screen in code.</div>'}${fmts}`;
  };
  const legacyMissing = u.legacyCount > 1 ? 'More than one references entry is legacy, so the legacy code is not known. Keep one.' : !u.legacyKey ? 'No legacy repo: add one to designc.json references with kind legacy.' : `No UI graph of screen ${s.screen} from ${u.legacyKey}. Name its files under ui.screens.${s.screen}.${u.legacyKey} in designc.json, then Extract ${u.legacyKey} on the Code map's UI level.`;
  const nextMissing = `No UI graph of screen ${s.screen} from the codebase. Name its files under ui.screens.${s.screen}.codebase in designc.json, then extract the code map.`;
  return `<div class="note">What the source says, beside what was recorded. A control whose role the source cannot show takes the recorded role only when exactly one recorded control has its name. Conditions and state are source text, never run.</div>
    ${side('legacy', `Legacy${u.legacyKey ? ` (${u.legacyKey})` : ''}`, u.legacyKey, legacyMissing)}${side('next', 'New app (codebase)', null, nextMissing)}`;
}

const QA_LABEL = { caught: 'Caught', not_captured: 'Not captured by this layer', state_not_recorded: 'State not recorded', not_flagged: 'Captured but not flagged', triage: 'Needs triage' };

// The QA report of one screen against what is recorded for it (null without a QA file).
function qaReportFor(screen) {
  const entry = screen ? PV.qa[screen] : null;
  if (!entry) return null;
  const reports = {}, baselines = {};
  for (const id of Object.keys(PV.reports)) if (PV.reports[id]) reports[id] = PV.reports[id];
  for (const id of Object.keys(PV.baselines)) if (PV.baselines[id]) baselines[id] = PV.baselines[id];
  const u = parityUi();
  return ParityQa.report({ screen, scenarios: A.parity, baselines, reports, qa: entry.qa, ui: { legacy: u.legacy, next: u.next }, spec: specOf(screen) });
}

// Record QA escapes (human only): one `escape` per bug QA logged that the recordings explain, through the one append
// path. Ids are qa-<screen>-<key>, so a second press adds nothing. Needs-triage bugs are not recorded.
async function recordQaEscapes(screen) {
  const r = qaReportFor(screen);
  if (!r) return;
  if (PV.qaBusy) return;
  PV.qaBusy = true;
  // The ledger view refreshes from the file watcher, which can lag a press; ids sent this session count as present.
  const existing = new Set([...(A.ledger || []).filter(e => e.kind === 'escape').map(e => e.id), ...PV.qaSent]);
  const { rows, skipped, triage } = ParityQa.escapes(r, { hasSpec: specOf(screen) !== null, existing });
  let done = 0;
  try { for (const row of rows) { const res = await recordEvent('escape', row); if (res && res.ok) { done++; PV.qaSent.add(row.id); } } } finally { PV.qaBusy = false; }
  toast(`Recorded ${done} QA escape${done === 1 ? '' : 's'} for ${screen}${skipped ? `; ${skipped} already recorded` : ''}${triage ? `; ${triage} need${triage === 1 ? 's' : ''} triage first` : ''}.`);
}

// The QA bugs on this scenario's screen against everything recorded for that screen: how many the recordings catch,
// and for each one missed, why. Keys, where and reasons only, never QA's descriptions or screenshots.
function parityQaHtml(s) {
  const entry = s.screen ? PV.qa[s.screen] : null;
  if (!entry) return `<div class="note">${s.screen ? `No QA bugs for screen ${esc(s.screen)}. Put them in ${PARITY_QA_DIR}/${esc(s.screen)}.yaml to see which the recordings catch.` : 'This scenario has no screen, so QA bugs cannot be matched to it. Add screen: to the scenario.'} See docs/parity-contract.md.</div>`;
  const r = qaReportFor(s.screen);
  const counts = ParityQa.BUCKETS.map(k => `<span class="tag ${k === 'caught' ? 'pass' : k === 'triage' ? 'open' : 'fail'}">${esc(QA_LABEL[k])} ${r.counts[k]}</span>`).join(' ');
  const rows = r.bugs.map(b => {
    const bug = entry.qa.bugs.find(x => x.key === b.key) || {};
    const w = bug.where && typeof bug.where.role === 'string' ? `${bug.where.role} "${bug.where.name}"` : '';
    return `<tr><td class="code">${esc(b.key)}</td><td>${esc(QA_LABEL[b.bucket])}</td><td>${esc(w)}${bug.state ? ` <span class="desc">in ${esc(bug.state)}</span>` : ''}</td><td>${esc(b.reason)}</td></tr>`;
  }).join('');
  const probs = r.problems.map(p => `<div class="note" style="color:var(--err)">${esc(p)}</div>`).join('');
  return `<div class="note">${r.bugs.length} QA bugs on screen ${esc(s.screen)} · ${counts}</div>
    <div class="note">States recorded: ${esc(r.states.join(', ') || 'none')}. Name a step's state with state: in the scenario.</div>${probs}
    ${rows ? `<div class="tw2"><table class="t"><tr><th>Bug</th><th>Bucket</th><th>Where</th><th>Why</th></tr>${rows}</table></div>` : ''}`;
}

// Requirement -> test scenarios -> parity scenarios -> latest result. Display only; a case no parity scenario lists is "not automated yet".
function chainRows(reqId) {
  return (A.testScenarios || []).filter(t => t.rec.requirement === reqId).map(t => {
    const proving = (A.parity || []).filter(s => Array.isArray(s.test_scenarios) && s.test_scenarios.includes(t.rec.id));
    return { id: String(t.rec.id), title: t.rec.title || '', path: t.path, rec: t.rec, proving: proving.map(s => ({ id: s.id, last: parityLast(s.id) })) };
  });
}
// The parity line: only for a requirement a parity scenario proves (a migration); a new module has none.
function stageHtml(reqId) {
  const req = A.requirements.find(r => r.id === reqId); if (!req) return '';
  const g = Parity.requirementStage(req, { testScenarios: (A.testScenarios || []).map(t => ({ id: String(t.rec.id), requirement: t.rec.requirement })), scenarios: A.parity || [], last: parityLast });
  if (!g.covered) return '';
  return `<div class="l2 reqstage" data-stage="${g.stage}"><span class="tag ${g.stage === 'proven' ? 'pass' : 'open'}">parity: ${esc(g.stage)}</span>${g.next ? ` · ${esc(g.next)}` : ''}</div>`;
}
// A structured test scenario: its status, and a Bind button only a person presses. Blocked while it has open questions (or fails validation).
function bindHtml(r) {
  if (!Records.isStructuredScenario(r.rec)) return '';
  const bound = r.rec.status === 'bound', why = bound ? null : TestScenarios.bindProblem(r.rec);
  const qs = !bound && Array.isArray(r.rec.questions) ? r.rec.questions.filter(q => typeof q === 'string' && q.trim()) : [];
  return `<div class="l2 tsbind" data-ts="${esc(r.id)}"><span class="tag ${bound ? 'bound' : 'minted'}">${bound ? 'bound' : 'minted'}</span> `
    + (bound ? '' : `${why ? `<span class="tag warning">blocked: ${esc(why.replace(/: answer them first$/, ''))}</span> ` : ''}<button class="lnk" data-tsbind="${esc(r.path)}" ${why ? `disabled title="${esc(why)}"` : 'title="You bind a scenario after reading it; nothing else does"'}>Bind</button>`)
    + (qs.length ? `<ul class="tsq">${qs.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : '') + '</div>';
}
// D6: BR sentence coverage per requirement (display only, never a gate clause). Needs the import folder, so it exists only once one was chosen.
async function refreshCoverage() {
  if (!A.importDir || typeof importPage !== 'function') return;
  const next = {};
  for (const r of A.requirements || []) {
    const mine = (A.testScenarios || []).map(t => t.rec).filter(x => x.requirement === r.id && Records.isStructuredScenario(x));
    if (!mine.length) continue;
    try { const p = await importPage(r.id); if (!p.error) next[r.id] = TestScenarios.coverage(p.text, mine); } catch { /* no coverage shown */ }
  }
  if (JSON.stringify(next) !== JSON.stringify(A.brCoverage || {})) { A.brCoverage = next; renderAll({ keepEditor: true }); }
}
function coverageHtml(reqId) {
  const c = (A.brCoverage || {})[reqId];
  return c ? `<div class="l2 brcov" data-brcov="${esc(reqId)}" title="${esc(c.uncovered.length ? 'Not covered: ' + c.uncovered.join(' | ') : 'Every sentence is quoted by a scenario')}">BR coverage: ${c.covered}/${c.total} sentences</div>` : '';
}
function chainHtml(reqId) {
  const rows = chainRows(reqId);
  return flowHtml(reqId, { gaps: true }) + stageHtml(reqId) + coverageHtml(reqId) + rows.map(r => `<div class="l2" data-open="${esc(r.path)}">${esc(r.id)} ${esc(trunc(r.title, 60))} → ${r.proving.length ? r.proving.map(p => `<span data-pv="open" data-id="${esc(p.id)}">${esc(p.id)}</span> ${p.last ? esc(p.last.outcome.replace(/_/g, ' ')) : 'no result'}`).join(', ') : `<span class="desc">not automated yet</span> <button class="lnk" data-rects="${esc(r.id)}">Record from legacy</button>`} <button class="lnk" data-rmrec="ts:${esc(r.id)}" title="Remove this test scenario; one card shows every file it changes">Remove</button></div>${bindHtml(r)}`).join('');
}
function renderParity() {
  const el = $('#special');
  if (!PV.sel || !(A.parity || []).some(s => s.id === PV.sel)) PV.sel = A.parity && A.parity.length ? A.parity[0].id : null;
  const s = (A.parity || []).find(x => x.id === PV.sel);
  const head = `<h1>Legacy parity</h1><p class="lede">The new app should look and behave like the legacy one, unless a requirement says otherwise. Each scenario is replayed on both; structure, interface text and the shape of data are compared, never the data. A pass is a work item's done_when entry (parity: &lt;id&gt; or all).</p>`;
  if (!PV.tools) host.parityTools().then(t => { PV.tools = t; if (A.active === 'special:parity') renderSpecial(); }).catch(() => { PV.tools = {}; });
  const score = typeof parityScoreHtml === 'function' ? parityScoreHtml() : '';
  if (!s) { el.innerHTML = `<div class="dash">${head}${score}${parityStartHtml()}</div>`; return; }
  const results = parityResults(s.id).slice(-8).reverse().map(r => `<tr><td>${outcomeTag(r.outcome)}</td><td class="code">${esc(c7(r.commit))}</td><td>${esc(r.item || '')}</td><td>${esc(when(r._ts))}</td><td>${(r.failures || []).slice(0, 3).map(f => esc(`step ${f.step}: ${f.msg}`)).join('<br>')}${(r.failures || []).length > 3 ? `<br><span class="desc">and ${(r.failures.length - 3)} more</span>` : ''}</td></tr>`).join('');
  el.innerHTML = `<div class="dash">${head}${score}
    <div class="block"><h3>${esc(s.id)}${s.title ? ` · ${esc(s.title)}` : ''}<span class="spacer"></span><button class="btn" data-file="${esc(s._path)}">Open file</button></h3>
      <div class="note">${s.screen ? `Screen ${esc(s.screen)}. ` : ''}${PV.baselines[s.id] ? 'Baseline recorded.' : 'No baseline yet: record the legacy app first.'}${s.problems.length ? ` <span style="color:var(--err)">${esc(s.problems.join('; '))}</span>` : ''}</div>
      ${(s.test_scenarios || []).length ? `<div class="note">Proves: ${s.test_scenarios.map(t => { const x = (A.testScenarios || []).find(y => y.rec.id === t); return x ? `<a data-open="${esc(x.path)}">${esc(t)}</a> ${esc(x.rec.title || '')} (requirement ${esc(x.rec.requirement)})` : esc(t); }).join('; ')}</div>` : ''}
      <ol class="pvsteps">${(s.steps || []).map(st => `<li>${esc(stepText(st))}${st && typeof st.state === 'string' ? ` <span class="desc">state ${esc(st.state)}</span>` : ''}</li>`).join('')}</ol></div>
    <div class="block"><h3>Results in the ledger</h3>${results ? `<div class="tw2"><table class="t"><tr><th>Outcome</th><th>Commit</th><th>Item</th><th>When</th><th>Failures</th></tr>${results}</table></div>` : '<div class="note">No parity_result yet.</div>'}</div>
    <div class="block"><h3>Latest report</h3>${parityReportHtml(s)}</div>
    <div class="block"><h3>QA bugs${s.screen && PV.qa[s.screen] ? `<span class="spacer"></span><button class="btn" data-pr="qaescapes" data-screen="${esc(s.screen)}" title="Appends one escape per bug the recordings explain, with its stage and origin. Needs-triage bugs are skipped. Pressing again adds nothing.">Record QA escapes</button><button class="btn" data-file="${esc(PV.qa[s.screen].path)}">Open file</button>` : ''}</h3>${parityQaHtml(s)}</div>
    <div class="block"><h3>From code</h3>${parityCodeHtml(s)}</div>
    <div class="block"><h3>Record</h3>${parityCommands(s)}</div></div>`;
  loadShots(el);
}

// Fills each screenshot from the confined parity:shot channel; a shot missing on this machine says so.
async function loadShots(el) {
  for (const img of el.querySelectorAll('img[data-shot]')) {
    const sha = img.dataset.shot;
    if (!(sha in PV.shots)) { try { PV.shots[sha] = await host.parityShot(sha); } catch { PV.shots[sha] = null; } }
    if (PV.shots[sha]) img.src = PV.shots[sha];
    else img.replaceWith(Object.assign(document.createElement('div'), { className: 'desc', textContent: 'Not on this machine (shots are not in git).' }));
  }
}

// New item from a failing parity step: a repo item that carries the scenario and step as evidence and asks for the scenario to pass.
// The requirement comes from the test scenarios the parity scenario proves. Human only: it writes a file through New item.
async function parityNewItem(id, n) {
  const s = (A.parity || []).find(x => x.id === id); if (!s) return;
  const named = [...new Set((s.test_scenarios || []).map(t => { const x = (A.testScenarios || []).find(y => y.rec.id === t); return x ? x.rec.requirement : null; }).filter(Boolean))];
  const requirement = await pickRequirement(named, !named.length); if (!requirement) return;
  const elements = await pickElements(requirement); if (!elements) return;
  await workNew({ requirement, elements, evidence: [{ parity: id, step: n }], doneWhen: [{ parity: id }], title: `Fix parity ${id} step ${n}` });
}

// The recording buttons. Human only: no agent tool reaches them, and designc runs nothing. They only type a line.
document.addEventListener('click', e => {
  const t = e.target.closest('[data-pr]'); if (!t || t.disabled) return;
  const act = t.dataset.pr;
  if (act === 'record') recordParity(t.dataset.side, t.dataset.scope);
  else if (act === 'result') recordParityResult();
  else if (act === 'import') draftParityScenarios();
  else if (act === 'new') newParityScenario();
  else if (act === 'newitem') parityNewItem(t.dataset.id, Number(t.dataset.step));
  else if (act === 'qaescapes') recordQaEscapes(t.dataset.screen);
  else if (act === 'url') setParityUrl(t.dataset.side);
  else if (act === 'chromium') typeInTerminal(`node ${A.platform === 'win32' ? `'${PV.tools.install.replace(/'/g, "''")}'` : `'${PV.tools.install.replace(/'/g, "'\\''")}'`} install chromium`, 'the button');
  else if (act === 'recheck') { PV.tools = null; renderSpecial(); }
});

document.addEventListener('click', e => {
  const t = e.target.closest('[data-pv]'); if (!t) return;
  PV.sel = t.dataset.id || PV.sel;
  // From a work card, switch the activity too, so the sidebar lists the scenarios beside the view.
  showActivity('parity');
  if (A.active !== 'special:parity') openSpecial('special:parity'); else renderAll({ keepEditor: true });
});
