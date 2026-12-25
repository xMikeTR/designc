/* designc desktop: the Code issues section of the Code map sidebar. What the list says and why is in code-issues.js (pure). This file
   only reads .designc/audit/issues.json, draws it and copies an install command. It never installs anything and never runs a scanner
   itself (the scan is audit:security in main.js). Classic script after codemapview.js; uses A, Core, host, readText, section, esc, toast.
   A.ci = { doc, loaded, failure }: doc is issues.json, failure is the reason the last scan did not finish. */
const CI_FILE = '.designc/audit/issues.json';
const CI_SHOWN = 200;

async function ciLoad() {
  A.ci = A.ci || {};
  let doc = null;
  try { const t = await readText(CI_FILE); doc = t ? JSON.parse(t) : null; } catch { doc = null; }
  if (doc && !Array.isArray(doc.issues)) doc = null;
  A.ci.doc = doc; A.ci.loaded = true;
}
// The first draw after a folder opens reads the file; later draws use what is in memory.
function ciEnsure() {
  A.ci = A.ci || {};
  if (A.ci.loaded || A.ci.loading) return;
  A.ci.loading = true;
  ciLoad().then(() => { A.ci.loading = false; if (A.activity === 'codemap') renderSidebar(); });
}
// Which element a file belongs to: the design's d.code areas when it has any, else the as-built project folders. null: unmapped.
function ciElementOf(file) {
  if (!file) return null;
  const areas = A.areas && A.areas.areas && A.areas.areas.length ? A.areas : null;
  if (areas) { const hit = Core.codeAreaDrift(A.model, [file]).areas.find(a => a.matched); return hit ? hit.name : null; }
  let best = null;
  for (const p of (A.facts && A.facts.projects) || []) {
    if (p.kind === 'test' || !p.file) continue;
    const dir = p.file.includes('/') ? p.file.slice(0, p.file.lastIndexOf('/') + 1) : '';
    if (dir && file.startsWith(dir) && (!best || dir.length > best.dir.length)) best = { dir, name: p.name };
  }
  return best ? best.name : null;
}
function ciRow(i) {
  const where = i.file ? `${i.file}${i.line ? ':' + i.line : ''}` : (i.hiddenPath ? 'path outside the scanned repo, not shown' : 'no file');
  const el = ciElementOf(i.file), attrs = i.file ? `data-code="${esc(i.file)}" data-line="${i.line || ''}" title="Open ${esc(where)}"` : '';
  return `<div class="item ci-row" data-ci-row data-sev="${esc(i.severity)}" ${attrs}><div class="l1"><span class="tag ${i.severity === 'low' ? '' : i.severity === 'medium' ? 'warning' : 'fail'}">${esc(i.severity)}</span> <span class="id">${esc(i.rule)}</span></div>`
    + `<div class="ci-t" style="color:var(--fg2);font-size:12px;margin-top:2px;user-select:text;white-space:normal;overflow-wrap:anywhere">${esc(i.message)}</div><div class="ci-t" style="color:var(--fg2);font-size:12px;margin-top:2px;user-select:text;white-space:normal;overflow-wrap:anywhere;font-family:var(--mono);font-size:11px">${esc(where)}</div>`
    + `<div class="ci-t" style="color:var(--fg2);font-size:12px;margin-top:2px;user-select:text;white-space:normal;overflow-wrap:anywhere"><span class="tag ${el ? '' : 'minted'}" data-ci-el>${el ? esc(el) : 'unmapped'}</span></div></div>`;
}
function ciMissingRows(scanners) {
  const platform = A.platform || 'linux';
  return scanners.filter(s => s.state !== 'ran').map(s => {
    const cmd = CodeIssues.installFor(s.tool, platform);
    return `<div class="item" data-ci-scanner="${esc(s.tool)}" data-state="${esc(s.state)}"><div class="l1"><b>${esc(s.name)}</b> <span class="tag warning">${s.state === 'missing' ? 'not installed' : 'did not run'}</span></div>`
      + `<div class="ci-t" style="color:var(--fg2);font-size:12px;margin-top:2px;user-select:text;white-space:normal;overflow-wrap:anywhere">Would catch ${esc(CodeIssues.WOULD[s.tool])}.${s.state === 'failed' && s.reason ? ` ${esc(s.reason)}.` : ''}</div>`
      + `<div class="ci-t" style="color:var(--fg2);font-size:12px;margin-top:2px;user-select:text;white-space:normal;overflow-wrap:anywhere"><code>${esc(cmd)}</code> <button class="lnk" data-ci-copy="${esc(cmd)}" aria-label="Copy the install command for ${esc(s.name)}">Copy</button></div></div>`;
  }).join('');
}
function codeIssuesSection() {
  ciEnsure();
  const c = A.ci || {};
  const onExtract = A.cfg.audit && A.cfg.audit.onExtract === false ? false : true;
  const st = CodeIssues.viewState(c.doc || null, { onExtract, scanning: !!A.securityScanning, failure: c.failure, platform: A.platform });
  const when = st.state === 'done' && c.doc && c.doc.scannedAt ? ` Scanned ${esc(new Date(c.doc.scannedAt).toLocaleString())}.` : '';
  const net = `<div class="hint" data-ci-net>osv-scanner sends the names and versions of your packages to api.osv.dev to look up known vulnerabilities. Nothing else leaves this machine: gitleaks and semgrep run locally, semgrep with its metrics off and local rules only. Issues are advice and never block the gate.</div>`;
  const head = `<div class="hint" data-ci-state="${st.state}"><b>${esc(st.headline)}</b>${when}</div>`;
  const rows = st.state === 'done' ? st.issues.slice(0, CI_SHOWN).map(ciRow).join('') + (st.issues.length > CI_SHOWN ? `<div class="hint">and ${st.issues.length - CI_SHOWN} more, all in .designc/audit/issues.json</div>` : '') : '';
  const missing = st.state === 'done' || st.state === 'failed' ? ciMissingRows(st.scanners) : '';
  const errs = c.doc && st.state !== 'off' && st.state !== 'scanning' ? (c.doc.errors || []).map(e => `<div class="hint">${esc(e)}</div>`).join('') : '';
  return section('issues', `Code issues${st.state === 'done' ? ` (${st.issues.length})` : ''}`, net + head + errs + rows + missing);
}
// One delegated listener, so nothing in app.js changes: a Copy button puts its command on the clipboard. Never runs it.
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-ci-copy]');
  if (!b) return;
  e.stopPropagation();
  navigator.clipboard.writeText(b.dataset.ciCopy).then(() => toast('Install command copied. Run it yourself in a terminal.'), () => toast('Could not copy. Select the command and copy it by hand.', 'warning'));
}, true);
