/* designc desktop: code map (as built) view. Classic script, shares the renderer's global scope with app.js (loaded after it; used only
   after boot, so nothing here runs at load). */
async function chooseCodebase() {
  const p = await host.chooseCodebase(); if (!p) return false;
  return setCodebase(p);
}
async function setCodebase(p) {
  let cfg = {}; const t = await readText('designc.json');
  if (t) { try { cfg = JSON.parse(t); } catch { toast('designc.json is not valid JSON; fix it first.', 'error'); return false; } }
  cfg.model = cfg.model || A.cfg.model; cfg.codebase = p;
  await host.write('designc.json', JSON.stringify(cfg, null, 2) + '\n'); A.cfg.codebase = p; return true;
}
async function readCfgFile() {
  const t = await readText('designc.json'); if (!t) return {};
  try { return JSON.parse(t); } catch { toast('designc.json is not valid JSON; fix it first.', 'error'); return null; }
}
async function saveRepoCfg(cfg) {
  await host.write('designc.json', JSON.stringify(cfg, null, 2) + '\n');
  if (cfg.repos) A.cfg.repos = cfg.repos; else delete A.cfg.repos;
  if (cfg.codebase) A.cfg.codebase = cfg.codebase; else delete A.cfg.codebase;
  renderSidebar(); if (A.active === 'special:codemap') renderCodemap();
}
// Add a repo to designc.json `repos` from a folder picker (RepoConfig does the edit). An existing `codebase` becomes a repo too, after asking its name.
async function addRepo() {
  const cfg = await readCfgFile(); if (!cfg) return;
  const p = await host.chooseCodebase(); if (!p) return;
  const have = Object.keys(cmRepos() || {});
  const name = await askText('Name this repo (for example Api or Ui). It begins every file path from it in the code map.', have.includes('Api') ? (have.includes('Ui') ? '' : 'Ui') : 'Api');
  if (name == null) return;
  let r = RepoConfig.add(cfg, name, p);
  if (r.needsName) {
    const other = await askText(`The existing codebase (${cfg.codebase}) becomes a repo too. What should it be called?`, name.trim() === 'Api' ? 'Ui' : 'Api');
    if (other == null) return;
    r = RepoConfig.add(cfg, name, p, { codebaseName: other.trim() });
  }
  if (r.error) { toast(r.error, 'error'); return; }
  await saveRepoCfg(r.cfg);
  toast(`Added ${name.trim()}. Extract the code map again to read it, and set d.repo on the containers that live there.`);
}
async function removeRepo(key) {
  const cfg = await readCfgFile(); if (!cfg) return;
  const r = RepoConfig.remove(cfg, key);
  if (r.error) { toast(r.error, 'error'); return; }
  await saveRepoCfg(r.cfg);
  toast(`Removed ${key}. Elements with d.repo ${key} will now show finding DC010.`, 'warning');
}
// Split repos: designc.json repos {Key: folder}. When declared, the map reads each one (main.js ignores `codebase`).
function cmRepos() { const r = A.cfg.repos; return r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).length ? r : null; }
function cmCodeLabel() { return cmRepos() ? 'Repos: ' + Object.keys(cmRepos()).join(', ') : A.cfg.codebase; }
async function extractCodebase() {
  if (!A.root || A.extracting) return;
  if (!A.cfg.codebase && !cmRepos() && !(await chooseCodebase())) return;
  A.extracting = true; renderSidebar(); if (A.active === 'special:codemap' || A.active === 'special:wizard') renderCodemap();
  const r = await host.extract(A.cfg.codebase);
  A.extracting = false;
  if (r.error) { toast(r.error, 'error'); renderSidebar(); renderCodemap(); return; }
  await host.write('asbuilt/workspace.dsl', r.dsl);
  await host.write('asbuilt/facts.json', JSON.stringify(r.facts, null, 2) + '\n');
  {
    const { projects, deployables, tests, elements, edges, unresolved, ...extraStats } = r.stats;
    await recordEvent('extraction', { repo: r.facts.repo, revision: hash(r.dsl), projects, deployables, tests, elements, edges, unresolved,
      ...(Object.keys(extraStats).length ? { payload: { stats: extraStats } } : {}) });
  }
  await loadAsbuilt(); recompile(); if (A.active !== 'special:wizard') openSpecial('special:codemap'); renderAll();
  toast(`Mapped ${plural(r.stats.deployables, 'deployable')}, ${plural(r.stats.edges, 'dependency', )} from ${plural(r.stats.projects, 'project')}${r.stats.unresolved ? `; ${r.stats.unresolved} could not be resolved` : ''}.`);
  if (!(A.cfg.audit && A.cfg.audit.onExtract === false)) securityScan();
}
// Scanning is on after Extract unless designc.json has audit.onExtract: false. It scans for secrets, vulnerable dependencies and
// insecure patterns, puts the findings on the design (health.json, Badges: health) and the list in the Code issues section.
// Runs in the background; the map is already done and a failed or slow scan never takes it away.
async function securityScan() {
  if (A.securityScanning) return;
  A.securityScanning = true; A.ci = A.ci || {}; A.ci.failure = null; renderSidebar();
  toast('Scanning the code for secrets, vulnerable dependencies and insecure patterns...');
  let r;
  try { r = await host.auditSecurity(); } catch (e) { r = { unavailable: e.message }; } finally { A.securityScanning = false; }
  if (!r || r.unavailable) { A.ci.failure = (r && r.unavailable) || 'no answer'; renderSidebar(); return toast(`Security scan not run: ${A.ci.failure}`, 'warning'); }
  await ciLoad(); await loadHealth(); renderAll();
  const show = [{ label: 'Show on the map', run: async () => { A.badges = 'health'; const s = $('#sheetBadges'); if (s) s.value = 'health'; A.sheetOpen = true; await openFile(A.cfg.model); renderAll(); } }];
  toast(SecuritySummary.text(r), SecuritySummary.level(r), Object.keys(r.byCategory || {}).length ? show : []);
}
async function adoptAsDesign() {
  if (modelSpans()) return toast(spansRefusal(), 'error');
  if (A.model.elements.size && !confirm(`Replace ${A.cfg.model} with the as-built map? Your current design is overwritten.`)) return;
  const dsl = Core.containerLevelText(await readText('asbuilt/workspace.dsl')).replace(/^\/\/.*\n/gm, '').replace(/\(as built\)/, '');
  await host.write(A.cfg.model, dsl); await loadModel(); recompile(); await openFile(A.cfg.model); renderAll();
  toast('The design now starts from the code as it is. Add d.* properties where they matter.');
}
async function adoptComponents(builtId, designId) {
  if (modelSpans()) return toast(spansRefusal(), 'error');
  const b = A.buffers.get(A.cfg.model);
  if (b && b.dirty) return toast(`Save ${A.cfg.model} first. Adopting writes to the file and would overwrite your unsaved edits.`, 'error');
  const built = A.asbuiltFull.elements.get(builtId), want = A.model.elements.get(designId);
  const r = Core.spliceComponents(A.modelText, A.model, designId, A.asbuiltFull, builtId);
  if (r.error) return toast(r.error, 'error');
  const n = [...A.asbuiltFull.elements.values()].filter(e => e.kind === 'component' && e.parent === builtId).length;
  if (!confirm(`Add ${plural(n, 'component')} from ${built.name} to ${want.name} in ${A.cfg.model}?`)) return;
  await host.write(A.cfg.model, r.text); await loadModel(); recompile(); await openFile(A.cfg.model, want.line); renderAll();
  toast(`Adopted ${plural(n, 'component')} into ${want.name}.`);
}
function codemapSidebar() {
  const cb = cmCodeLabel(), f = A.facts, d = A.drift, repos = cmRepos();
  const extractBtn = `<button class="btn ${A.asbuilt ? '' : 'primary'} block" data-a="extract" ${A.extracting ? 'disabled' : ''}>${A.extracting ? 'Extracting…' : A.asbuilt ? 'Re-extract' : 'Extract the as-built map'}</button>`;
  const stamp = f ? `<br>Extracted ${esc(new Date(f.extractedAt).toLocaleString())}` : '<br>Not extracted yet';
  let h = section('cb', repos ? 'Repos' : 'Codebase', repos
    ? `<div class="hint">${Object.entries(repos).map(([k, v]) => `<div data-repo-row="${esc(k)}"><b>${esc(k)}</b> <span class="note">${esc(v)}</span> <button class="lnk" data-a="removerepo" data-key="${esc(k)}" aria-label="Remove repo ${esc(k)}">Remove</button></div>`).join('')}${stamp}</div>
       ${extractBtn}
       <div style="padding:0 20px 8px"><button class="lnk" data-a="addrepo">Add repo</button></div>`
    : cb
    ? `<div class="hint"><b>${esc(cb)}</b>${stamp}</div>
       ${extractBtn}
       <div style="padding:0 20px 8px"><button class="lnk" data-a="choosecode">Change folder</button> · <button class="lnk" data-a="addrepo">Add a second repo</button></div>`
    : `<div class="hint">Point designc at a repository to map what exists today. It only reads the folder.</div><button class="btn primary block" data-a="choosecode">Choose codebase folder</button>
       <div style="padding:6px 20px 8px"><button class="lnk" data-a="addrepo">Or add several repos (for example Api and Ui)</button></div>`);
  const refRows = RefMap.rows(Dispatch.references(A.cfg.references), A.refMaps);
  if (refRows.length) h += section('cbrefs', 'References', `<div class="hint">Read-only repos. A legacy app's map is for agents doing parity (get_code_map with a reference), never compared with the design. A data source's tables show on the Data tab, marked read-only.</div>${refRows.map(r => {
    const busy = A.extractingRefMap === r.key;
    return `<div style="padding:0 20px 6px" data-ref-row="${esc(r.key)}"><b>${esc(r.label)}</b> <span class="note">${r.kind === 'data' ? 'data source, ' : ''}${r.extracted ? 'extracted' : 'not extracted'}</span> <button class="lnk" data-a="extractref" data-key="${esc(r.key)}" ${busy ? 'disabled' : ''} aria-label="Extract ${esc(r.key)} code map">${busy ? 'Extracting…' : `${r.extracted ? 'Re-extract' : 'Extract'} ${esc(r.key)} code map`}</button></div>`;
  }).join('')}`);
  if (f) h += section('cbstats', 'Found', `<div class="hint">${plural(f.projects.length, 'project')}: ${plural(f.projects.filter(p => ['web', 'worker', 'app'].includes(p.kind)).length, 'deployable')}, ${plural(f.projects.filter(p => p.kind === 'library').length, 'library')}, ${plural(f.projects.filter(p => p.kind === 'test').length, 'test project')} (not mapped). ${plural(f.edges.length, 'dependency', )} with evidence.</div>`);
  if (A.asbuilt && !A.model.elements.size) h += `<button class="btn primary block" data-a="adopt">Start the design from this map</button>`;
  if (d) {
    const row = (label, desc, attrs) => `<div class="row" style="--indent:20px;height:auto;min-height:22px;white-space:normal;padding-top:3px;padding-bottom:3px" ${attrs}><span class="lbl">${label}</span>${desc ? `<span class="desc">${desc}</span>` : ''}</div>`;
    const byName = n => { const e = [...A.asbuilt.elements.values()].find(x => x.name === n); return e ? `data-cmsel="${esc(e.id)}"` : ''; };
    const body = (d.undeclared.length ? `<div class="hint" style="padding-bottom:2px"><b>In code, not in the design</b></div>` + d.undeclared.map(u => row(`${esc(u.from)} → ${esc(u.to)}`, 'dependency', `data-cmsel="${esc(A.asbuilt.relById.get(u.builtRel).src)}"`)).join('') + d.unknownEls.map(n => row(esc(n), 'element', byName(n))).join('') : d.unknownEls.map(n => row(esc(n), 'element in code only', byName(n))).join(''))
      + (d.unrealised.length || d.missingEls.length ? `<div class="hint" style="padding-bottom:2px"><b>Designed, not found in code</b></div>` + d.unrealised.map(u => row(`${esc(u.from)} → ${esc(u.to)}`, 'dependency', `data-cmsel="${esc(u.src)}"`)).join('') + d.missingEls.map(n => row(esc(n), 'element', '')).join('') : '')
      + ((d.uiUntagged || []).length ? `<div class="hint" style="padding-bottom:2px"><b>Single-page app not tagged UI</b></div>` + d.uiUntagged.map(n => row(esc(n), 'add the UI tag so acceptance criteria apply', '')).join('') : '')
      + cmInteractionRows(row)
      || '<div class="hint">The code matches the design.</div>';
    h += section('drift', `Drift (${d.undeclared.length + d.unknownEls.length + d.unrealised.length + d.missingEls.length + (d.uiUntagged || []).length + (A.idrift || []).length})`, body);
  } else if (A.asbuilt) h += section('drift', 'Drift', `<div class="hint">Drift appears once ${esc(A.cfg.model)} has elements to compare against.</div>`);
  if (A.intent) h += section('intent', `Declared intent (${A.intent.missing.length})`, intentBody());
  if (A.cdrift && cmHasComponents()) h += section('cdrift', 'Components', cmDriftBody());
  if (A.asbuilt) h += codeIssuesSection();
  if (f) h += codeAreasSection();
  if (f && f.unresolved.length) h += section('unres', `Unresolved (${f.unresolved.length})`, `<div class="hint">Extraction saw these but could not tie them to an element, so they are not on the map.</div>` +
    f.unresolved.map(u => `<div class="item" data-code="${esc(u.file)}" data-line="${u.line}"><div class="l1"><span class="id">${esc(u.where)}</span></div><div class="l2">${esc(u.what)}</div><div class="l2" style="font-family:var(--mono);font-size:11px">${esc(u.file)}:${u.line}</div></div>`).join(''));
  return h;
}
// Advisory: arrows the design and the code both have, where the designed sync/async differs from the call in the code. Not in the gate.
function cmInteractionRows(row) {
  const list = A.idrift || []; if (!list.length) return '';
  return `<div class="hint" style="padding-bottom:2px"><b>Call style differs from the design</b></div>` + list.map(f => row(`${esc(f.from)} → ${esc(f.to)}`,
    `designed ${esc(f.designed)}, built ${esc(f.built)}${f.evidence.map(v => ` · ${esc(v.file)}:${v.line}`).join('')}`, f.evidence.length ? `${f.evidence[0].file === 'designc.json' ? 'data-open' : 'data-code'}="${esc(f.evidence[0].file)}" data-line="${f.evidence[0].line}"` : '')).join('');
}
// What a repo document declares it depends on (designc.json extract.intent) against the model. Display only.
function intentBody() {
  const i = A.intent;
  if (i.error) return `<div class="hint">${esc(i.file)}: ${esc(i.error)}. Fix the file or the extract.intent path, then re-extract.</div>`;
  const row = n => `<div class="row" style="--indent:20px;height:auto;min-height:22px;white-space:normal;padding-top:3px;padding-bottom:3px"><span class="lbl">${esc(n)}</span><span class="desc">declared, not in the design</span></div>`;
  return `<div class="hint">${esc(i.file)} declares ${plural(i.declared, 'dependency')}; ${i.missing.length ? `${i.missing.length} not found by name or d.aka in ${esc(A.cfg.model)}.` : 'all are in the design.'}</div>` + i.missing.map(row).join('');
}
// d.code against the files in the codebase. Display only: not in Problems, the gate or the CLI.
function codeAreasSection() {
  const ar = A.areas;
  if (!ar) return section('areas', 'Code areas', '<div class="hint">Re-extract to see code areas: this map was extracted before designc kept the file list.</div>');
  if (!ar.areas.length) return section('areas', 'Code areas', '<div class="hint">No areas defined, so drift is container-level only: a change inside a container, or code in no area, cannot show. Set d.code on a container or its components to say where that code lives; a coding agent confines each task to it.</div>' + codeAreasButton());
  const row = (label, desc, attrs) => `<div class="row" style="--indent:20px;height:auto;min-height:22px;white-space:normal;padding-top:3px;padding-bottom:3px" ${attrs}><span class="lbl">${label}</span>${desc ? `<span class="desc">${desc}</span>` : ''}</div>`;
  const empty = ar.areas.filter(a => !a.matched).length, MAX = 50;
  const body = `<div class="hint">Code areas cover ${ar.files - ar.unclaimed.length} of the ${plural(ar.files, 'file')} in the codebase.</div>`
    + ar.areas.map(a => row(`${esc(a.name)}: <code>${esc(a.pattern)}</code>`, a.matched ? plural(a.matched, 'file') : esc(a.hint || 'matches no file in the codebase'), `data-open="${esc(Core.locFile(A.model.elements.get(a.id), A.cfg.model))}" data-line="${A.model.elements.get(a.id).line}"`)).join('')
    + (ar.unclaimed.length ? `<div class="hint" style="padding-bottom:2px"><b>In no code area</b></div>` + ar.unclaimed.slice(0, MAX).map(x => row(esc(x), '', `data-code="${esc(x)}" data-line="1"`)).join('')
      + (ar.unclaimed.length > MAX ? `<div class="hint">and ${ar.unclaimed.length - MAX} more</div>` : '') : '') + codeAreasButton();
  return section('areas', `Code areas (${empty + ar.unclaimed.length})`, body);
}
function cmDriftBody() {
  const c = A.cdrift, M = A.asbuiltFull, row = (label, desc, attrs) => `<div class="row" style="--indent:20px;height:auto;min-height:22px;white-space:normal;padding-top:3px;padding-bottom:3px" ${attrs}><span class="lbl">${label}</span>${desc ? `<span class="desc">${desc}</span>` : ''}</div>`;
  const kids = id => [...M.elements.values()].filter(e => e.kind === 'component' && e.parent === id);
  let h = '';
  for (const id of c.scored) {
    const cont = M.elements.get(id), dc = c.toDesign.get(id);
    const rows = kids(id).filter(e => !c.toDesign.has(e.id)).map(e => row(esc(e.name), 'component in code only', `data-cmsel="${esc(e.id)}"`)).join('')
      + M.rels.filter(r => c.relStatus.get(r.id) === 'undeclared' && M.elements.get(r.src).parent === id || c.relStatus.get(r.id) === 'undeclared' && M.elements.get(r.dst).parent === id)
        .map(r => row(`${esc(M.elements.get(r.src).name)} → ${esc(M.elements.get(r.dst).name)}`, 'dependency', `data-cmsel="${esc(r.src)}"`)).join('')
      + [...A.model.elements.values()].filter(x => x.kind === 'component' && x.parent === dc.id && !c.toBuilt.has(x.id)).map(x => row(esc(x.name), 'designed, not found in code', '')).join('');
    h += `<div class="hint" style="padding-bottom:2px"><b>${esc(cont.name)}</b></div>${rows || '<div class="hint">The components match the design.</div>'}`;
  }
  for (const a of c.adoptable) h += row(`${esc(M.elements.get(a.built).name)}: design has no components (${kids(a.built).length} found)`, '', `data-cmsel="${esc(a.built)}"`) + cmAdoptBtn(a.built);
  return h || '<div class="hint">No container in the design has components to compare.</div>';
}
const BASIS_WORDS = { anchor: 'function class, controller or endpoint class', 'output-binding': 'function output-binding type', library: 'library', 'first-folder': 'folder', 'app-shell': 'App shell', shared: 'Shared', override: 'designc.json override' };
function cmComponentSide(e) {
  const f = A.facts || {}, M = A.asbuiltFull, c = (f.components || []).find(x => x.id === e.id), cd = A.cdrift;
  const evRows = list => list.map(v => `<div class="evrow" data-code="${esc(v.file)}" data-line="${v.line}"><div class="evfile">${esc(v.file)}:${v.line}</div><code>${esc(v.text)}</code></div>`).join('');
  const edges = dir => (f.componentEdges || []).filter(x => (dir === 'out' ? x.from : x.to) === e.id).map(x => {
    const other = M.elements.get(dir === 'out' ? x.to : x.from), r = M.rels.find(y => y.src === x.from && y.dst === x.to);
    const st = cd && r ? cd.relStatus.get(r.id) : '';
    const tag = st === 'matched' ? '<span class="tag pass">in design</span>' : st === 'undeclared' ? '<span class="tag warning">not in design</span>' : '';
    return `<div class="evgroup"><div><b>${dir === 'out' ? '→ ' : '← '}${esc(other ? other.name : '?')}</b> ${esc(x.label)} <span class="desc">${esc(x.tech || '')}</span> ${tag}</div>${evRows(x.evidence || [])}</div>`;
  }).join('');
  const match = cd && cd.toDesign.get(e.id), parent = M.elements.get(e.parent);
  const status = !cd ? '' : match ? `<p>Design: <b>${esc(match.name)}</b></p>` : cd.scored.has(e.parent) ? `<p style="color:var(--warn)"><b>Not in the design.</b> Add it under ${esc(parent.name)}, or put <span class="code">"d.aka" "${esc(e.name)}"</span> on the designed component if it is the same thing.</p>` : '';
  return `<h3>${esc(e.name)}</h3><div class="muted">Component of ${esc(parent ? parent.name : '')}${c ? ` · ${esc(BASIS_WORDS[c.basis] || c.basis)}` : ''}</div>${status}${gapBlock(gapNodeStatus(e.id))}
    ${c && c.files.length ? `<h4>Files</h4>${c.files.map(x => `<div class="evrow" data-code="${esc(x)}" data-line="1"><div class="evfile">${esc(x)}</div></div>`).join('')}` : ''}
    <h4>Why it's on the map</h4>${c ? evRows(c.evidence) : '<p class="muted">No evidence recorded.</p>'}
    ${edges('out') ? `<h4>Depends on</h4>${edges('out')}` : ''}${edges('in') ? `<h4>Used by</h4>${edges('in')}` : ''}`;
}
function cmAdoptBtn(builtId) {
  const a = A.cdrift && A.cdrift.adoptable.find(x => x.built === builtId);
  return a ? `<div style="padding:0 20px 8px"><button class="btn block" data-a="adoptcomp" data-built="${esc(a.built)}" data-design="${esc(a.design)}">Adopt these components</button></div>` : '';
}
function cmHasComponents() { return !!A.asbuiltFull && [...A.asbuiltFull.elements.values()].some(e => e.kind === 'component'); }
// The UI level's repos (7e): the codebase, then each designc.json references key that a ui.screens entry names.
function cmUiRepos() {
  const refs = Dispatch.references(A.cfg.references), keys = refs && refs.refs ? refs.refs.filter(r => r.kind !== 'data').map(r => r.key) : [];
  const named = UiScreens.reposNamed(A.cfg.ui && A.cfg.ui.screens, keys);
  return ['codebase', ...keys.filter(k => named.has(k))];
}
const cmUiHasScreens = g => !!(g && g.screens && g.screens.length);
// The graph shown: facts.ui for the codebase, else asbuilt/ui-<key>.json (null until that repo is extracted).
// The bar's title: the codebase's name, or the references key while the UI level shows another repo.
function cmBarHead(f) {
  const ref = A.cmLevel === 'ui' && A.cmRepo && A.cmRepo !== 'codebase', g = ref ? cmUiGraph() : null;
  const name = ref ? A.cmRepo : f.repo, at = ref ? g && g.extractedAt : f.extractedAt;
  return `<b>${esc(name)}</b><span class="desc">${at ? 'extracted ' + esc(new Date(at).toLocaleString()) : ''}</span>`;
}
function cmUiGraph() { return A.cmRepo && A.cmRepo !== 'codebase' ? (A.uiRefs || {})[A.cmRepo] || null : A.facts && A.facts.ui; }
function cmHasUi() { return cmUiHasScreens(A.facts && A.facts.ui) || cmUiRepos().length > 1; }
// The Data level (C7b): facts.data, the dbt-style data model. A folder with only a data model has just this level.
// The view is the codebase's data plus the nodes of each extracted `data` reference (DataLevel.withReferences; read-only, ids
// namespaced). A.facts is never changed; legacy references never contribute. Kept until either input changes.
function cmData() {
  if (typeof DataLevel === 'undefined') return null;
  if (!A._cmData || A._cmData.facts !== A.facts || A._cmData.refs !== A.refData) A._cmData = { facts: A.facts, refs: A.refData, view: DataLevel.withReferences(A.facts && A.facts.data, Object.entries(A.refData || {}).map(([key, r]) => ({ key, kind: r.kind, data: r.data }))) };
  return A._cmData.view;
}
function cmHasData() { return typeof DataLevel !== 'undefined' && DataLevel.has(cmData()); }
function cmHasCode() { return !!(A.facts && A.facts.code && A.facts.code.types && A.facts.code.types.length); }
// The component the Code level opens on: the scope if it is one, else the selected component, else the first with types.
function cmCodeScope() {
  const has = id => id && A.facts.code.types.some(t => t.component === id);
  if (has(A.cmScope)) return A.cmScope;
  if (has(A.cmSel)) return A.cmSel;
  const t = A.facts.code.types[0]; return t ? t.component : null;
}
function cmModel() {
  if (A.cmLevel === 'data') return cmHasData() ? DataLevel.model(cmData(), { toggled: A.cmDataToggled }) : A.asbuilt;
  if (A.cmLevel === 'code') return cmHasCode() ? CodeLevel.model(A.facts.code, A.cmScope) : A.asbuilt;
  return A.asbuiltFull ? Core.view(A.asbuiltFull, { level: A.cmLevel, scope: A.cmScope }) : A.asbuilt;
}
function cmGo(level, scope) {
  if (!A.asbuilt && level !== 'data') return;
  if (level === 'component' && !cmHasComponents()) return;
  if (level === 'ui') {
    if (!cmHasUi()) return; A.cmSel = null; A.cmLevel = 'ui';
    const repos = cmUiRepos();
    if (!repos.includes(A.cmRepo)) A.cmRepo = cmUiHasScreens(A.facts && A.facts.ui) ? 'codebase' : repos[1];
    const g = cmUiGraph(); if (cmUiHasScreens(g) && !UiGraph.screen(g, A.cmScreen)) A.cmScreen = g.screens[0].name;
    return renderCodemap();
  }
  if (level === 'data') { if (!cmHasData()) return; A.cmLevel = 'data'; A.cmScope = null; A.cmZoom = 'fit'; const dm = cmModel(); if (A.cmSel && !dm.elements.has(A.cmSel)) A.cmSel = null; return renderCodemap(); }
  if (level === 'code') { if (!cmHasCode()) return; if (scope === undefined || scope === null) scope = cmCodeScope(); }
  A.cmLevel = level; if (scope !== undefined) A.cmScope = scope;
  A.cmZoom = 'fit';
  const m = cmModel(); if (A.cmSel && !(m && m.elements.has(A.cmSel))) A.cmSel = null;
  renderCodemap();
}
function cmUp() {
  if (A.cmLevel === 'ui' || A.cmLevel === 'data') return cmGo('container');
  if (A.cmLevel === 'code') { const c = A.asbuiltFull && A.asbuiltFull.elements.get(A.cmScope); A.cmSel = null; return cmGo('component', c ? c.parent : null); }
  if (A.cmLevel === 'component') cmGo('container'); else if (A.cmLevel === 'container') cmGo('context'); }
function cmSeg() {
  const has = cmHasComponents();
  const hasCode = cmHasCode(), hasUi = cmHasUi();
  if (!hasUi) cmFindScan();
  const b = (lv, name) => `<button class="${A.cmLevel === lv ? 'on' : ''}" ${lv === 'ui' && !hasUi ? '' : 'data-a="cmlevel"'} data-level="${lv}" ${lv === 'component' && !has ? 'disabled title="No components were found"' : ''} ${lv === 'code' && !hasCode ? 'disabled title="No types were found. Re-extract to read them."' : ''} ${lv === 'ui' && !hasUi ? `data-a="findscreens" title="${esc(cmFindTip())}"` : ''}>${name}</button>`;
  const sc = A.cmScope && A.asbuiltFull && A.asbuiltFull.elements.get(A.cmScope);
  const cc = A.cmLevel === 'code' && A.asbuiltFull && A.asbuiltFull.elements.get(A.cmScope), cp = cc && A.asbuiltFull.elements.get(cc.parent);
  const crumb = A.cmLevel === 'code' ? `<span class="cm-crumb"><button class="cm-all" data-a="cmscope">All</button>${cp ? ` ▸ <button class="cm-all" data-a="cmcontainer" data-id="${esc(cp.id)}">${esc(cp.name)}</button>` : ''}${cc ? ` ▸ <b>${esc(cc.name)}</b>` : ''}</span>` : A.cmLevel === 'component' ? `<span class="cm-crumb"><button class="cm-all" data-a="cmscope">All</button>${sc ? ` ▸ <b>${esc(sc.name)}</b>` : ''}</span>` : '';
  if (!A.asbuilt) return `<span class="cm-seg">${b('data', 'Data')}</span>`;
  return `<span class="cm-seg">${b('context', 'Context')}${b('container', 'Containers')}${b('component', 'Components')}${b('code', 'Code')}${b('ui', 'UI')}${cmHasData() ? b('data', 'Data') : ''}</span>${A.cmLevel === 'ui' || !hasUi ? '<button class="cm-all" data-a="addscreen" title="Add a screen to designc.json ui.screens: pick one designc found in your code, or name one and its folder. You approve a diff before anything is written">+ Add screen</button>' : ''}${crumb}`;
}
function renderCodemap() {
  const el = $('#special');
  if (A.active === 'special:wizard' && typeof renderWizard === 'function') return renderWizard(); // step 4 draws the map inside the wizard
  if (A.active !== 'special:codemap') return;
  const dataOnly = !A.asbuilt && cmHasData();   // no map of the codebase, but a data source has tables
  if (dataOnly) A.cmLevel = 'data';
  if (!A.asbuilt && !dataOnly) {
    el.innerHTML = `<div class="dash"><h1>Code map</h1><p class="lede">A C4 map of the codebase as it exists, extracted from project files, configuration and code. Every box and arrow links to the lines that prove it. Once there is a design, the map shows where code and design disagree.</p>
      ${cmCodeLabel() ? `<p>${cmRepos() ? '' : 'Codebase: '}<span class="code">${esc(cmCodeLabel())}</span></p><button class="btn primary" data-a="extract" ${A.extracting ? 'disabled' : ''}>${A.extracting ? 'Extracting…' : 'Extract the as-built map'}</button>` : '<button class="btn primary" data-a="choosecode">Choose codebase folder</button>'}
      <div class="block" style="margin-top:22px"><h3>What the extractor reads</h3><div class="tw2"><table class="t">
      <tr><td>Web, Worker and Exe projects, and SPA/Node package.json</td><td>Containers. Libraries fold into the deployables that reference them; test projects are skipped.</td></tr>
      <tr><td>EF Core <span class="code">DbContext</span> classes</td><td>Stores, with the provider from <span class="code">UseSqlServer</span> and friends, linked to the deployables that use them.</td></tr>
      <tr><td>Redis, Blob and Cosmos clients</td><td>Stores, named by their connection string.</td></tr>
      <tr><td><span class="code">AddHttpClient</span> + base address in appsettings</td><td>Sync edges, matched to projects by launch port or name; other hosts become external systems.</td></tr>
      <tr><td>Service Bus senders and processors</td><td>Async edges, matched on queue or topic name.</td></tr>
      <tr><td>JS/TS <span class="code">package.json</span> dependencies</td><td>SPA and Node API containers; routers and dev-proxy config give their ports and provided routes.</td></tr>
      <tr><td>Function classes, controllers and endpoint classes, libraries, first folders (override: <span class="code">designc.json</span> <span class="code">extract.components</span>)</td><td>Components inside each container, with edges where one type references another.</td></tr>
      <tr><td>The Context · Containers · Components switcher</td><td>Zoom the map. Double-click a container to drill into its components; Backspace goes up. "Adopt these components" copies them into the design.</td></tr>
      <tr><td>HTTP and hub calls (fetch/axios/withUrl) across languages</td><td>Sync/realtime edges, matched to providers by route; a dev-proxy port breaks ties between multiple candidates.</td></tr>
      <tr><td><span class="code">designc.json</span> bindings</td><td>Env-only calls (no literal target in code) linked to a named element you declare, instead of staying unresolved.</td></tr>
      </table></div></div></div>`;
    return;
  }
  const f = A.facts || { repo: 'Data sources', extractedAt: null };
  el.innerHTML = `<div class="cm"><div class="cm-bar">${cmBarHead(f)}
      ${cmSeg()}
      ${lyBar()}${typeof mmBar === 'function' ? mmBar() : ''}
      ${A.cmLevel === 'code' ? '<span class="legend"><i class="lg ghost"></i>type in another component</span>' : ''}
      ${A.cmLevel === 'data' ? '<span class="legend">arrows run upstream to downstream: ref, source, called by · click a group to collapse or open it</span>' : ''}
      ${A.cmLevel !== 'context' && A.cmLevel !== 'code' && A.cmLevel !== 'ui' && A.cmLevel !== 'data' ? `<span class="legend"><i class="lg ok"></i>in the design <i class="lg warn"></i>not in the design${(A.idrift || []).length ? ' or call style differs' : ''} ${A.drift ? '<i class="lg ghost"></i>designed, not in code' : ''}</span>` : ''}
      ${A.cmLevel === 'ui' ? cmUiBar() : ''}
      ${A.cmLevel === 'ui' && cmUiHasScreens(cmUiGraph()) ? `<label class="chk">Screen <select data-cmscreen aria-label="Screen">${cmUiGraph().screens.map(s => `<option value="${esc(s.name)}" ${s.name === A.cmScreen ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label><button class="btn" data-mockup-from="${esc(A.cmScreen)}" title="Draw this screen as a mockup you can click and rearrange">Mock up</button>` : ''}
      <span class="spacer"></span>${A.drift && A.cmLevel !== 'context' && A.cmLevel !== 'code' && A.cmLevel !== 'ui' && A.cmLevel !== 'data' ? `<label class="chk"><input type="checkbox" data-a="ghost" ${A.showGhost ? 'checked' : ''}> Show designed-only edges</label>` : ''}
      ${A.cmLevel === 'ui' ? '' : '<button class="btn" data-a="cmfit">Fit</button>'}${dataOnly ? '' : `<button class="btn" data-a="extract" ${A.extracting ? 'disabled' : ''}>${A.extracting ? 'Extracting…' : 'Re-extract'}</button>`}</div>
    <div class="cm-main">${A.cmLevel === 'ui' ? '<div class="cm-ui" id="cmui"></div>' : '<div class="cm-canvas sheetscroll" id="cmcanvas"></div>'}<aside class="cm-side" id="cmside"></aside></div></div>`;
  requestAnimationFrame(drawCodemap);
}
function drawCodemap() {
  if (A.cmLevel === 'ui') return drawUi();
  const host_ = $('#cmcanvas'); if (!host_ || (!A.asbuilt && A.cmLevel !== 'data')) return;
  if (A.cmLevel === 'code') return drawCode(host_);
  if (A.cmLevel === 'data') return drawData(host_);
  const lvl = A.cmLevel, m = mmPrepare(lyPrepare(cmModel())), L = layout(m, { groupEdges: lvl === 'component' });
  const d = lvl === 'context' ? null : A.drift, cd = lvl === 'component' ? A.cdrift : null;
  const full = A.asbuiltFull;
  const compOf = id => { const e = m.elements.get(id); return e && e.kind === 'component' ? e : null; };
  const ghosts = lvl === 'container' && d ? d.unrealised.map(u => ({ src: u.src, dst: u.dst, label: 'designed, not in code' }))
    : cd ? cd.unrealised.filter(u => m.elements.has(u.src) && m.elements.has(u.dst)).map(u => ({ src: u.src, dst: u.dst, label: 'designed, not in code' })) : [];
  host_.innerHTML = lyDecorate(drawModel(m, L, {
    attr: 'cm', zoom: fitZoom(host_, L, A.cmZoom),
    extra: A.showGhost ? ghosts : [],
    edgeStyle: mmEdge(r => {
      const as = Core.interaction(r) === 'async', hot = A.cmSel && (r.src === A.cmSel || r.dst === A.cmSel);
      const compRel = compOf(r.src) || compOf(r.dst);
      const st = compRel ? (cd ? cd.relStatus.get(r.id) : null) : d ? d.relStatus.get(r.id) : 'matched';
      if (!compRel && d && Core.interactionFor(A.idrift, m.elements.get(r.src).name, m.elements.get(r.dst).name)) return { color: 'var(--warn)', width: hot ? 2.8 : 2.1, dash: as ? '6 4' : '', marker: 'warning', labelColor: 'var(--warn)', label: `${r.description} (designed ${as ? 'sync' : 'async'})` };
      if (st === 'undeclared' || (!compRel && d && st !== 'matched')) return { color: 'var(--warn)', width: hot ? 2.8 : 2.1, dash: as ? '6 4' : '', marker: 'warning', labelColor: 'var(--warn)', label: `${r.description}${st === 'undeclared' ? ' (not in design)' : ''}` };
      return { color: hot ? 'var(--accent)' : 'var(--ink3)', width: hot ? 2.2 : 1.3, dash: as ? '6 4' : '', label: r.description };
    }),
    nodeStyle: mmStyle(lyStyle(e => {
      const on = A.cmSel === e.id;
      const q = cmQualityBadge(e);
      if (e.kind === 'component') {
        const warn = cd && full && cd.scored.has(e.parent) && !cd.toDesign.has(e.id), ink = cd && cd.toDesign.has(e.id);
        return { ...q, stroke: on ? 'var(--accent)' : warn ? 'var(--warn)' : ink ? 'var(--ink)' : 'var(--ink3)', sw: on ? 2.8 : warn ? 2.2 : 1.5, dash: warn ? '6 3' : '', note: gapNote(e.id) || (warn ? 'not in design' : '') };
      }
      const mapped = !d || d.toDesign.has(e.id);
      return { ...q, stroke: on ? 'var(--accent)' : mapped ? 'var(--ink)' : 'var(--warn)', sw: on ? 2.8 : mapped ? 1.5 : 2.2, dash: mapped ? '' : '6 3', note: gapNote(e.id) || (mapped ? '' : 'not in design') };
    })),
  }), L);
  renderCmSide();
}
// The Code level: the types of one component and what they refer to, drawn with the shared layout and drawing.
function drawCode(host_) {
  const m = lyPrepare(cmModel()), L = layout(m);
  host_.innerHTML = lyDecorate(drawModel(m, L, {
    attr: 'cm', zoom: fitZoom(host_, L, A.cmZoom),
    edgeStyle: r => { const hot = A.cmSel && (r.src === A.cmSel || r.dst === A.cmSel); return { color: hot ? 'var(--accent)' : 'var(--ink3)', width: hot ? 2.2 : 1.3, dash: r.description === 'uses' ? '6 4' : '', label: r.description }; },
    nodeStyle: lyStyle(e => { const on = A.cmSel === e.id; return { ...cmQualityBadge(e), stroke: on ? 'var(--accent)' : e.outside ? 'var(--ink3)' : 'var(--ink)', sw: on ? 2.8 : 1.5, dash: e.outside ? '6 3' : '', note: e.outside ? cmCompName(e.component) : '' }; }),
  }), L);
  renderCmSide();
}
// The Data level: models, sources, seeds, snapshots and procedures from facts.data, drawn with the shared layout and drawing.
// With a change open (chgDataState) a touched node is yellow and what is downstream of it has the faint dotted outline.
function drawData(host_) {
  const m = cmModel(), L = layout(m, { groupEdges: !!m.grouped }), st = typeof chgDataState === 'function' ? chgDataState() : null;
  // A collapsed group is one box standing for its nodes: it is touched or affected when any of them is.
  const mark = (e, set) => e.members && e.members.some(id => set.has(id));
  host_.innerHTML = drawModel(m, L, {
    attr: 'cm', zoom: fitZoom(host_, L, A.cmZoom),
    edgeStyle: r => { const hot = A.cmSel && (r.src === A.cmSel || r.dst === A.cmSel); return { color: hot ? 'var(--accent)' : 'var(--ink3)', width: hot ? 2.2 : 1.3, dash: r.dataKind === 'calls' ? '6 4' : '', label: r.description }; },
    nodeStyle: e => {
      const on = A.cmSel === e.id, base = { stroke: on ? 'var(--accent)' : 'var(--ink)', sw: on ? 2.8 : 1.5, dash: '', note: e.ref ? `${e.ref}, read-only` : e.schema ? e.schema : '' };
      if (!st) return base;
      if (e.members && mark(e, st.touched)) return { ...base, fill: 'var(--chgfill)', stroke: 'var(--chg)', sw: on ? 3.2 : 2.6, note: 'touched inside' };
      if (e.members && mark(e, st.affected)) return { ...base, stroke: 'var(--chg)', sw: 1.4, dash: '1 4' };
      if (st.touched.has(e.id)) return { ...base, fill: 'var(--chgfill)', stroke: 'var(--chg)', sw: on ? 3.2 : 2.6, note: st.touched.get(e.id).map(k => k.replace(/^[a-z]+:/, '')).join(' ') };
      if (st.affected.has(e.id)) return { ...base, stroke: 'var(--chg)', sw: 1.4, dash: '1 4' };
      return base;
    },
  });
  // Groups: a click on a group's frame collapses it, a click on a collapsed group opens it (the choice is kept until the next extract).
  const flip = id => { A.cmDataToggled = A.cmDataToggled || new Set(); if (!A.cmDataToggled.delete(id)) A.cmDataToggled.add(id); drawCodemap(); };
  host_.querySelectorAll('[data-cmg]').forEach(g => { g.style.cursor = 'pointer'; g.addEventListener('click', ev => { ev.stopPropagation(); flip(g.dataset.cmg); }); });
  host_.querySelectorAll('.node[data-cm^="grp:"]').forEach(g => g.addEventListener('click', ev => { ev.stopPropagation(); flip(g.dataset.cm); }, true));
  renderCmSide();
}
// The side panel at the data level: the node's columns, constraints and evidence, what is upstream and downstream, the code that calls it.
function cmDataSide(n) {
  const d = cmData(), ed = DataLevel.edgesOf(d, n.id), callers = DataLevel.callersOf(d, n.id);
  const ev = e => `<div class="evrow" data-code="${esc(e.file)}" ${e.ref ? `data-ref="${esc(e.ref)}"` : ''} data-line="${e.line || 1}"><div class="evfile">${esc(e.file)}:${e.line || 1}</div>${e.text ? `<code>${esc(e.text)}</code>` : ''}</div>`;
  const nm = id => { const x = DataLevel.nodeOf(d, id); return x ? x.name : id; };
  const edgeRows = list => list.map(x => `<div class="evrow" data-cmsel="${esc(x.id)}" title="Select ${esc(nm(x.id))}"><b>${esc(nm(x.id))}</b> <span class="tag">${esc(x.kind)}</span><div class="evfile">${esc(x.evidence.file)}:${x.evidence.line || 1}</div></div>`).join('');
  const cols = n.columns || [], cons = n.constraints || [];
  const own = n.ref ? `<div class="note" data-data-readonly>Read-only: this table belongs to the data source <b>${esc(n.ref)}</b>, owned by another team. It can be read here, but this repo cannot change it, so it cannot be added to a work unit.</div>` : '';
  return `<h3>${esc(n.name)}</h3><div class="muted">${esc(DataLevel.LABEL[n.kind] || n.kind)}${n.schema ? ' · ' + esc(n.schema) : ''}${n.materialized ? ' · ' + esc(n.materialized) : ''}${n.ref ? ` · read-only, ${esc(n.ref)}` : ''}</div>${own}
    ${n.description ? `<p>${esc(n.description)}</p>` : ''}
    <div data-data-node="${esc(n.id)}"></div>
    ${n.kind === 'procedure' ? '' : `<h4>Columns (${cols.length})</h4>${cols.map(c => `<div class="desc" data-data-col>${esc(c.name)}${c.data_type ? ` <span class="tag">${esc(c.data_type)}</span>` : ''}${(c.constraints || c.tests || []).map(t => ` <span class="tag">${esc(typeof t === 'string' ? t : t.type || t.name || '')}</span>`).join('')}${c.description ? `<div class="muted">${esc(c.description)}</div>` : ''}</div>`).join('') || '<p class="muted">No columns are declared.</p>'}`}
    ${cons.length ? `<h4>Constraints (${cons.length})</h4>${cons.map(c => `<div class="desc" data-data-constraint>${esc(c.type || c.name || '')}${c.columns ? ` <span class="tag">${esc((c.columns || []).join(', '))}</span>` : ''}${c.expression ? ` <code>${esc(c.expression)}</code>` : ''}</div>`).join('')}` : ''}
    <h4>Why it's on the map</h4>${ev(n.evidence)}
    ${ed.upstream.length ? `<h4>Upstream (${ed.upstream.length})</h4>${edgeRows(ed.upstream)}` : ''}${ed.downstream.length ? `<h4>Downstream (${ed.downstream.length})</h4>${edgeRows(ed.downstream)}` : ''}
    ${callers.length ? `<h4>Called from code (${callers.length})</h4>${callers.map(l => `<div class="evrow" data-code="${esc(l.evidence.file)}" data-line="${l.evidence.line}"><b>${esc(l.from.container)}</b>${l.from.component ? ` <span class="tag">${esc(cmCompName(l.from.component) || l.from.component)}</span>` : ''}<div class="evfile">${esc(l.evidence.file)}:${l.evidence.line}</div><code>${esc(l.evidence.text)}</code></div>`).join('')}` : ''}`;
}
// The UI level: one screen's controls by component, read from source (facts.ui, extract/ui.js). A row opens file:line.
// The Repo picker and, for a references repo, its own read-only extraction (human only; main writes asbuilt/ui-<key>.json).
function cmUiBar() {
  const repos = cmUiRepos(); if (repos.length < 2) return '';
  const ref = A.cmRepo !== 'codebase', busy = A.extractingRef === A.cmRepo;
  return `<label class="chk">Repo <select data-cmrepo aria-label="Repo">${repos.map(k => `<option value="${esc(k)}" ${k === A.cmRepo ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>`
    + (ref ? `<button class="btn" data-a="extractrefui" data-key="${esc(A.cmRepo)}" ${busy ? 'disabled' : ''}>${busy ? 'Extracting…' : `${cmUiGraph() ? 'Re-extract' : 'Extract'} ${esc(A.cmRepo)}`}</button>` : '');
}
async function extractReferenceUi(key) {
  if (A.extractingRef) return;
  A.extractingRef = key; renderCodemap();
  const r = await host.extractReferenceUi(key);
  A.extractingRef = null;
  if (r.error) { toast(r.error, 'error'); return renderCodemap(); }
  A.uiRefs = { ...(A.uiRefs || {}), [key]: r.ui };
  const n = r.ui.controls.length;
  toast(`Read ${plural(r.ui.screens.length, 'screen')} and ${plural(n, 'control')} from ${key} into ${r.path}${r.ui.unresolved.length ? `; ${r.ui.unresolved.length} could not be resolved` : ''}.`);
  cmGo('ui');
}
// The code map of a references repo (legacy): main writes asbuilt/facts-<key>.json; nothing on the canvas changes.
async function extractReference(key) {
  if (A.extractingRefMap) return;
  A.extractingRefMap = key; renderSidebar();
  const r = await host.extractReference(key);
  A.extractingRefMap = null;
  if (r.error) { toast(r.error, 'error'); return renderSidebar(); }
  (A.refMaps || (A.refMaps = new Set())).add(key);
  if (r.kind === 'data') {
    await loadRefMaps();
    renderSidebar(); if (A.active === 'special:codemap') renderCodemap();
    return toast(`Read ${plural(r.stats.nodes, 'data node')} and ${plural(r.stats.edges, 'dependency')} from data source ${key} into ${r.path}${r.stats.unresolved ? `; ${r.stats.unresolved} could not be resolved` : ''}. They show on the Data tab, read-only. Agents read them with get_code_map.`);
  }
  renderSidebar();
  toast(`Mapped ${key}: ${plural(r.stats.deployables, 'deployable')}, ${plural(r.stats.edges, 'dependency')} from ${plural(r.stats.projects, 'project')} into ${r.path}${r.stats.unresolved ? `; ${r.stats.unresolved} could not be resolved` : ''}. Agents read it with get_code_map.`);
}
// Rows of a references repo open its files, not the codebase's.
function cmUiTagRef() {
  if (A.cmRepo === 'codebase' || !A.cmRepo) return;
  document.querySelectorAll('#cmui [data-code], #cmside [data-code]').forEach(n => { n.dataset.ref = A.cmRepo; });
}
// Find screens: with no screens read, the UI tab is not grey. A scan of each repo (main, read-only) says what it would
// propose, or that the front end is a framework designc has no reader for; the tab's tooltip says which before any click.
function cmFindScan() {
  if (!A.facts || A.uiFindFor === A.facts) return;
  A.uiFindFor = A.facts; A.uiFind = null;
  const mine = A.facts;
  host.findScreens().then(r => { if (A.uiFindFor !== mine) return; A.uiFind = r; if (A.active === 'special:codemap') renderCodemap(); }).catch(e => toast(`Could not look for screens: ${e && e.message || e}`, 'warning'));
}
function cmFindTip() {
  const r = A.uiFind, repos = r && r.repos ? Object.values(r.repos) : [];
  const notes = repos.filter(x => x.note).map(x => x.note);
  if (repos.some(x => Object.keys(x.screens).length)) return 'No screens were read. Click to find screens: designc proposes page folders to add to designc.json ui.screens.';
  if (notes.length) return notes.join(' ') + ' Click for details.';
  return 'No screens were read. Click to look for page, view and screen folders of React files.';
}
// The Find screens action: propose screens per repo as a diff of designc.json ui.screens; one approval writes it and re-extracts.
// `pickOne` (the + Add screen button): the person first ticks which detected, not yet listed screens to add, or types one by hand.
async function findScreens(pickOne) {
  if (A.findingScreens) return;
  A.findingScreens = true;
  try {
    const r = await host.findScreens();
    if (r.error) return toast(r.error, 'error');
    const cfg = await readCfgFile(); if (!cfg) return;
    const notes = Object.values(r.repos).filter(x => x.note).map(x => x.note);
    let repos = r.repos;
    if (pickOne) {
      const scr = c => (c.ui && c.ui.screens) || {};
      const cands = UiScreens.candidates(scr(cfg), r.known, r.repos);
      const p = cands.length ? await askScreens(cands) : { other: true };
      if (!p) return;
      if (p.other) {
        const keys = Object.keys(r.repos), cur = await readCfgFile(); if (!cur) return;
        const f = await askScreenForm(keys, keys.includes(A.cmRepo) ? A.cmRepo : keys[0], (repo, n, folder) => UiScreens.check(scr(cur), r.known, keys, repo, n, folder));
        if (!f) return;
        repos = { [f.repo]: { screens: { [f.name]: [f.folder] } } };
      } else {
        repos = {};
        for (const c of p.picked) (repos[c.repo] || (repos[c.repo] = { screens: {} })).screens[c.name] = c.patterns;
      }
    }
    const propose = c => {
      let screens = (c.ui && c.ui.screens) || {}; const added = {};
      for (const [key, res] of Object.entries(repos)) {
        if (!Object.keys(res.screens).length) continue;
        const m = UiScreens.add(screens, r.known, key, res.screens);
        if (m.error) { notes.push(m.error); continue; }
        screens = m.screens; if (m.added.length) added[key] = m.added;
      }
      return { next: { ...c, ui: { ...(c.ui || {}), screens } }, added };
    };
    const p = propose(cfg), n = Object.values(p.added).reduce((a, x) => a + x.length, 0);
    if (!n) return toast(notes.length ? notes.join(' ') : 'No page, view, screen or route folders of React files were found. Name screens in designc.json ui.screens.', 'warning');
    const dump = c => (c.ui ? JSON.stringify(c.ui, null, 2) : '');
    const ok = await proposeCard('find_screens', {
      title: `Add ${plural(n, 'screen')} to designc.json`,
      detail: Object.entries(p.added).map(([k, v]) => `${k}: ${v.join(', ')}`).join('; ') + (notes.length ? `. ${notes.join(' ')}` : ''),
      preview: `<div class="diffhead">designc.json, ui</div>${diffHTML(dump(cfg), dump(p.next))}`,
      apply: async () => {
        const cur = await readCfgFile(); if (!cur) throw new Error('designc.json is not valid JSON; fix it first.');
        const again = propose(cur);
        await host.write('designc.json', JSON.stringify(again.next, null, 2) + '\n');
        A.cfg.ui = again.next.ui;
        return `Added ${plural(n, 'screen')} to designc.json ui.screens. Re-extracting the code map.`;
      } });
    if (ok == null) return;
    A.uiFindFor = null;
    await extractCodebase();
    if (cmHasUi()) cmGo('ui');
  } finally { A.findingScreens = false; }
}
function drawUi() {
  const box = $('#cmui'); if (!box || !cmHasUi()) return;
  const g = cmUiGraph();
  if (!cmUiHasScreens(g)) {
    box.innerHTML = `<div class="hint" style="padding:16px">${g ? `No screen names ${esc(A.cmRepo)} in designc.json ui.screens.` : `${esc(A.cmRepo)} has not been read yet. Extract ${esc(A.cmRepo)} reads its screens from source, read-only, into asbuilt/ui-${esc(A.cmRepo)}.json.`}</div>`;
    return renderCmSide();
  }
  const s = UiGraph.screen(g, A.cmScreen);
  if (!s) { box.innerHTML = ''; return renderCmSide(); }
  const nameCell = c => c.name != null ? esc(c.name)
    : `<span class="muted">${c.names.length ? esc(c.names.map(n => n.from === 't()' ? `t('${n.value}')` : n.value != null ? n.value : n.expr ? `{${n.expr}}` : `#${n.ref}`).join(' · ')) : 'no name in source'}</span>`;
  const roleCell = c => c.role ? `${esc(c.role)} <span class="tag" title="${esc(UiGraph.BASIS[c.basis] || c.basis)}">${esc(c.basis)}</span>` : '<span class="tag warning" title="The source does not show a role; see Unresolved">unknown</span>';
  // The Element cell: the intrinsic tag; inside a followed component also "via" it, linking to the element itself.
  const elCell = c => `<code>&lt;${esc(c.tag)}&gt;</code>${c.library ? ` <span class="tag" title="From a library whose source is not read">${esc(c.library)}</span>` : ''}${c.as ? ` <span class="desc">via ${esc(c.as)}</span>` : ''}${c.at ? ` <span class="evfile cm-at" data-code="${esc(c.at.file)}" data-line="${c.at.line}" title="Open the element in ${esc((c.via || []).map(v => v.component.split('#')[1]).join(' > '))}">${esc(c.at.file)}:${c.at.line}</span>` : ''}`;
  // The When cell: conditions (source text, never evaluated) and state props, each opening where it is written.
  const whenCell = c => (c.when || []).map(w => `<div class="cm-when" data-code="${esc(w.file)}" data-line="${w.line}" title="${esc(w.kind)} at ${esc(w.file)}:${w.line}"><code>${esc(trunc(w.expr, 48))}</code></div>`).join('')
    + Object.entries(c.props || {}).map(([k, v]) => `<span class="tag" title="${v === true ? `Always ${esc(k)}` : `${esc(k)} when ${esc(v)}`}">${esc(k)}${v === true ? '' : ` if ${esc(trunc(v, 24))}`}</span> `).join('');
  // The Value cell: how its value is formatted and the form field it registers, each opening where it is written.
  const valueCell = c => (c.format ? `<div class="cm-when cm-value" data-code="${esc(c.format.file)}" data-line="${c.format.line}" title="${esc(c.format.lib)} ${esc(c.format.call)}(${esc(c.format.args)})"><span class="tag">format</span> <code>${esc(trunc(UiGraph.formatText(c.format), 40))}</code></div>` : '')
    + (c.field ? `<div class="cm-when cm-value" title="${c.field.form ? `Rules from ${esc(c.field.form)} and register` : 'No single form schema names this field; rules from register only'}"><span class="tag">field</span> <code>${esc(c.field.name != null ? c.field.name : `{${c.field.expr || ''}}`)}</code>${c.field.rules.length ? ` <span class="desc">${esc(trunc(UiGraph.rulesText(c.field.rules), 48))}</span>` : ''}</div>` : '');
  const rows = s.tree.map(comp => `<tr class="grp"><td colspan="6" style="padding-left:${8 + 16 * (comp.depth || 0)}px"><b>${esc(comp.name)}</b> ${comp.file ? `<span class="desc">${esc(comp.file)}</span>` : ''}${comp.renders && comp.renders.length ? ` <span class="desc">renders ${esc(comp.renders.join(', '))}</span>` : ''}</td></tr>`
    + comp.controls.map(c => `<tr class="uirow" data-code="${esc(c.file)}" data-line="${c.line}" title="Open ${esc(c.file)}:${c.line}"><td>${roleCell(c)}</td><td>${nameCell(c)}</td><td>${elCell(c)}</td><td>${whenCell(c)}</td><td>${valueCell(c)}</td><td class="evfile">${esc(c.file)}:${c.line}</td></tr>`).join('')).join('');
  box.innerHTML = s.controls.length
    ? `<table class="t" aria-label="Controls on ${esc(s.name)}"><thead><tr><th>Role</th><th>Name</th><th>Element</th><th>When</th><th>Value</th><th>Where</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<div class="hint" style="padding:16px">${s.roots.length ? `No controls found in ${plural(s.roots.length, 'file')} of this screen.` : 'The screen\'s patterns match no source file. See Unresolved.'}</div>`;
  if (typeof chgDecorateUi === 'function') chgDecorateUi(box);
  renderCmSide();
  cmUiTagRef();
}
function cmUiSide() {
  const g = cmUiGraph();
  if (!cmUiHasScreens(g)) return `<h3>${esc(A.cmRepo || '')}</h3><p class="muted">A references repo is read only when you extract it. Its screens are the ui.screens entries that name ${esc(A.cmRepo || '')}.</p>${cmUiHelp()}`;
  const s = UiGraph.screen(g, A.cmScreen), sum = UiGraph.summary(g).screens.find(x => x.name === A.cmScreen);
  const general = (g.unresolved || []).filter(u => !u.screen);
  const un = s ? s.unresolved.concat(general) : general;
  return `<h3>${esc(A.cmScreen || '')}</h3><div class="muted">${A.cmRepo && A.cmRepo !== 'codebase' ? `From ${esc(A.cmRepo)}${g.extractedAt ? ', read ' + esc(new Date(g.extractedAt).toLocaleString()) : ''}. ` : ''}Read from source; display only, never a gate input.</div>
    ${sum ? `<p>${plural(sum.controls, 'control')} in ${plural(sum.roots, 'file')}${sum.roleless ? `; ${sum.roleless} without a role` : ''}${sum.unnamed ? `; ${sum.unnamed} without a literal name` : ''}.</p>` : ''}
    ${s && s.roots.length ? `<h4>Files</h4>${s.roots.map(f => `<div class="evrow" data-code="${esc(f)}" data-line="1"><div class="evfile">${esc(f)}</div></div>`).join('')}` : ''}
    ${s && s.followed.length ? `<h4>Followed components (${s.followed.length})</h4>${s.followed.map(c => `<div class="evrow" data-code="${esc(c.file)}" data-line="${c.line}"><b>${esc(c.name)}</b><div class="evfile">${esc(c.file)}:${c.line}</div></div>`).join('')}` : ''}
    ${s && s.formats.length ? `<h4>Formats (${s.formats.length})</h4>${s.formats.map(f => `<div class="evrow" data-code="${esc(f.file)}" data-line="${f.line}"><b>${esc(trunc(UiGraph.formatText(f), 40))}</b> <span class="tag">${esc(f.lib)}</span><div class="evfile">${esc(f.file)}:${f.line}</div></div>`).join('')}` : ''}
    ${s && s.forms.length ? `<h4>Forms (${s.forms.length})</h4>${s.forms.map(f => `<div class="evrow" data-code="${esc(f.file)}" data-line="${f.line}"><b>${esc(f.form)}</b> <span class="tag">${esc(f.lib)}</span>${f.fields.map(x => `<div class="desc">${esc(x.name)}: ${esc(trunc(UiGraph.rulesText(x.rules) || 'no rules', 60))}</div>`).join('')}<div class="evfile">${esc(f.file)}:${f.line}</div></div>`).join('')}` : ''}
    ${un.length ? `<h4>Unresolved (${un.length})</h4>${un.map(u => `<div class="evrow" ${u.file === 'designc.json' ? 'data-open="designc.json" data-line="1"' : `data-code="${esc(u.file)}" data-line="${u.line}"`}>${esc(u.what)}<div class="evfile">${esc(u.file)}:${u.line}</div></div>`).join('')}` : ''}
    ${cmUiHelp()}`;
}
function cmUiHelp() {
  return `<p class="muted">A role comes from the HTML element or a literal role attribute; inside an in-repo component the screen renders, from the element it renders with the props passed (followed); for a tag listed in designc.json ui.roles, from that entry (mapped). Other library components are not read. A references repo (another key in a ui.screens entry) is read only when you extract it. When lists the conditions that render it and its state props as written; nothing is evaluated. Value shows a formatting call inside it (Intl, toLocale*, date-fns, dayjs, moment; the pattern only when literal) and the react-hook-form field it registers, with the rules of the one zod or yup schema naming that field. A name comes from a literal label, aria-label or text; t('key') and expressions are listed but never taken as the name.</p>`;
}
const cmCompName = id => { const c = A.asbuiltFull && A.asbuiltFull.elements.get(id); return c ? c.name : ''; };
function cmTypeSide(t) {
  const code = A.facts.code, rows = CodeLevel.methodsOf(code, t.id).sort((a, b) => b.cc - a.cc || a.name.localeCompare(b.name));
  const edges = dir => code.typeEdges.filter(x => (dir === 'out' ? x.from : x.to) === t.id).map(x => { const o = code.types.find(y => y.id === (dir === 'out' ? x.to : x.from)); return `<div class="evrow" data-code="${esc(x.evidence.file)}" data-line="${x.evidence.line}"><b>${dir === 'out' ? '→ ' : '← '}${esc(o ? o.name : '?')}</b> <span class="tag">${esc(x.via)}</span><div class="evfile">${esc(x.evidence.file)}:${x.evidence.line}</div></div>`; }).join('');
  const qf = qualityNow().findings.filter(f => f.typeId === t.id), hot = new Set(qf.filter(f => f.method).map(f => f.method));
  rows.forEach(x => { x.warn = hot.has(x.name); });
  return `<h3>${esc(t.name)}</h3><div class="muted">${esc(CodeLevel.LABEL[t.kind] || t.kind)} in ${esc(cmCompName(t.component))}</div>
    ${qf.length ? `<h4>Quality (${qf.length})</h4>${qf.map(f => `<div class="evrow" data-code="${esc(f.file)}" data-line="${f.line}"><span class="tag warning">${esc(f.code)}</span> ${esc(f.msg)}</div>`).join('')}` : ''}
    <h4>Methods (${rows.length})</h4>${rows.map(x => `<div class="evrow" data-code="${esc(x.file)}" data-line="${x.line}"><b>${esc(x.name)}</b> <span class="tag${x.warn ? ' warning' : ''}">cc ${x.cc}</span> <span class="tag">${x.lines} lines</span> ${x.coverage == null ? '<span class="tag" title="No coverage report covers this method">cov ?</span>' : `<span class="tag">cov ${Math.round(x.coverage * 100)}%</span> <span class="tag">CRAP ${Math.round(Quality.crap(x.cc, x.coverage) * 10) / 10}</span>`}<div class="evfile">${esc(x.file)}:${x.line}</div></div>`).join('') || '<p class="muted">No methods with a body.</p>'}
    <h4>Files</h4>${t.files.map(x => `<div class="evrow" data-code="${esc(x.file)}" data-line="${x.line}"><div class="evfile">${esc(x.file)}:${x.line}</div></div>`).join('')}
    ${edges('out') ? `<h4>Depends on</h4>${edges('out')}` : ''}${edges('in') ? `<h4>Used by</h4>${edges('in')}` : ''}`;
}
function renderCmSide() { cmSideBase(); lyDecorateSide(); if (typeof mmDecorateSide === 'function') mmDecorateSide(); }
function cmSideBase() {
  const side = $('#cmside'); if (!side) return;
  const f = A.facts; const d = A.cmLevel === 'container' ? A.drift : null;
  if (A.cmLevel === 'ui') { side.innerHTML = (typeof chgUiPanel === 'function' ? chgUiPanel() : '') + cmUiSide(); return; }
  if (A.cmLevel === 'data') {
    const dv = cmData(), n = A.cmSel && DataLevel.nodeOf(dv, A.cmSel), un = (dv.unresolved || []).length, nref = dv.nodes.filter(x => x.ref).length;
    // A node of a data source is not this repo's to change: no Touches for it.
    side.innerHTML = (typeof chgDataPanel === 'function' && !(n && n.ref) ? chgDataPanel(n) : '') + (n ? cmDataSide(n) : `<h3>Data</h3><p class="muted">${plural(dv.nodes.length, 'node')} and ${plural(dv.edges.length, 'edge')} read from the data model${nref ? `, ${nref} of them from read-only data sources` : ''}. Select one to see its columns, constraints and where they come from.${un ? ` ${plural(un, 'reference')} could not be resolved.` : ''}</p>`);
    return;
  }
  if (A.cmLevel === 'code') {
    const t = A.cmSel && f.code.types.find(x => x.id === A.cmSel);
    side.innerHTML = t ? cmTypeSide(t) : `<h3>${esc(cmCompName(A.cmScope))}</h3><p class="muted">Select a type to see its methods. Dashed boxes belong to other components.</p>`;
    return;
  }
  if (!A.cmSel) {
    side.innerHTML = `<h3>Projects</h3>${f ? f.projects.map(p => `<div class="evrow" data-code="${esc(p.file)}" data-line="1"><b>${esc(p.name)}</b> <span class="tag">${esc(p.kind)}</span> <span class="tag">${esc(p.lang)}</span><div class="evfile">${esc(p.file)}</div></div>`).join('') : ''}<p class="muted">Select a box to see the evidence behind it.</p>`;
    return;
  }
  const e = (A.asbuiltFull || A.asbuilt).elements.get(A.cmSel); if (!e) { side.innerHTML = ''; return; }
  if (e.kind === 'component') { side.innerHTML = cmComponentSide(e); return; }
  const fe = f && f.elements.find(x => x.name === e.name) || { evidence: [] };
  const match = d && d.toDesign.get(e.id);
  const evRows = list => list.map(v => `<div class="evrow" data-code="${esc(v.file)}" data-line="${v.line}"><div class="evfile">${esc(v.file)}:${v.line}</div><code>${esc(v.text)}</code></div>`).join('');
  const relStatus = (from, to) => { if (!d) return ''; const r = A.asbuilt.rels.find(x => A.asbuilt.elements.get(x.src).name === from && A.asbuilt.elements.get(x.dst).name === to); const s_ = r && d.relStatus.get(r.id); return s_ && s_ !== 'matched' ? '<span class="tag warning">not in design</span>' : s_ === 'matched' ? '<span class="tag pass">in design</span>' : ''; };
  const edgesOf = (dir) => (f ? f.edges.filter(x => (dir === 'out' ? x.from : x.to) === e.name) : []).map(x => `<div class="evgroup"><div><b>${dir === 'out' ? '→ ' + esc(x.to) : '← ' + esc(x.from)}</b> ${esc(x.label)} <span class="desc">${esc(x.tech)}</span> ${relStatus(x.from, x.to)}</div>${evRows(x.evidence)}</div>`).join('');
  side.innerHTML = `<h3>${esc(e.name)}</h3><div class="muted">${esc(e.technology || '')}${fe.project ? ` · <span class="lnk" data-code="${esc(fe.project)}" data-line="1">${esc(fe.project)}</span>` : ''}</div>
    ${d ? (match ? `<p>Design: <b>${esc(match.name)}</b></p>` : `<p style="color:var(--warn)"><b>Not in the design.</b> Add it to ${esc(A.cfg.model)}, or put <span class="code">"d.aka" "${esc(e.name)}"</span> on the designed element if it's the same thing under another name.</p>`) : ''}
    ${cmAdoptBtn(e.id)}
    ${gapBlock(gapNodeStatus(e.id))}
    <h4>Why it's on the map</h4>${evRows(fe.evidence) || '<p class="muted">No evidence recorded.</p>'}
    ${edgesOf('out') ? `<h4>Depends on</h4>${edgesOf('out')}` : ''}${edgesOf('in') ? `<h4>Used by</h4>${edgesOf('in')}` : ''}`;
}
