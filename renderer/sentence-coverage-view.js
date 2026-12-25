/* designc desktop: the sentence coverage card. For each sentence of a requirement it shows what the sentence became (criteria, scenarios,
   P tests), warns about sentences that went nowhere or have no check, and lets a person add a criterion, say a sentence is not needed
   (a ledger event only a click writes), or link an old criterion to the sentence it covers. It warns and never blocks.
   The matching rules and the arithmetic are in sentence-coverage.js (pure). Classic script after parityview.js; uses A, host, importPage,
   askText, askChecklist, askChoice, toast, editYaml, setField, recordEvent, loadLedger, addSnippet, openFile, esc. */

// ---- the data: one build per requirement, refreshed with the registry (workview.js calls refreshCoverage)
// A.sentCov[reqId] = SentenceCoverage.build(...) or {ok:false, why:'no_folder'|'unreadable', error}.
function scvBuild(req, pageText) {
  return SentenceCoverage.build({
    pageText, requirement: req.id,
    criteria: A.acceptance || [], testScenarios: A.testScenarios || [], quality: A.scenarios || [], events: A.ledgerRaw || [],
  });
}
async function refreshCoverage() {
  if (typeof importPage !== 'function') return;
  const next = {};
  let folder = null;
  if (A.importDir) folder = await host.readImportFolder(A.importDir).catch(e => ({ error: e.message }));
  for (const r of A.requirements || []) {
    if (!A.importDir) { next[r.id] = { ok: false, why: 'no_folder', error: 'No import folder is chosen, so the requirement text cannot be read.' }; continue; }
    try {
      const p = folder.error ? { error: folder.error } : await importPage(r.id, folder);
      next[r.id] = p.error ? { ok: false, why: 'unreadable', error: p.error } : scvBuild(r, p.text);
    } catch (e) { next[r.id] = { ok: false, why: 'unreadable', error: e.message }; }
  }
  if (JSON.stringify(next) !== JSON.stringify(A.sentCov || {})) { A.sentCov = next; renderAll({ keepEditor: true }); scvRedraw(); }
}

// ---- the line on a requirement and the warning before Send off
function coverageHtml(reqId) {
  const b = (A.sentCov || {})[reqId];
  if (!b) return '';
  if (!b.ok) return `<div class="l2 brcov" data-brcovline="${esc(reqId)}">Sentence coverage: the requirement text cannot be read <button class="lnk" data-brcov="${esc(reqId)}">Why</button></div>`;
  const s = SentenceCoverage.summary(b);
  return `<div class="l2 brcov" data-brcovline="${esc(reqId)}">Sentence coverage: <button class="lnk" data-brcov="${esc(reqId)}" title="Open the sentence by sentence view">${esc(s.line)}</button>${s.warn ? ` <span class="tag warning">! ${esc(s.warn)}</span>` : ''}</div>`;
}
// The Send off row: counts for the requirements of this change, one button per requirement. Advice only; '' when there is nothing to say.
function sentenceAdviceHtml(reqIds) {
  const rows = [...reqIds].map(id => ({ id, b: (A.sentCov || {})[id] })).filter(x => x.b && x.b.ok && (x.b.counts.nothing || x.b.counts.noCheck));
  if (!rows.length) return '';
  const li = x => `<li data-sentadv="${esc(x.id)}">${esc(x.id)}: ${esc(SentenceCoverage.summary(x.b).warn)} <button class="lnk" data-brcov="${esc(x.id)}">Open</button></li>`;
  return `<div class="item" data-pm="sentences"><div class="l1"><b>Sentences with no check</b> <span class="tag open">${esc(plural(rows.length, 'requirement'))}</span></div><div class="l2" style="white-space:normal"><ul data-pm-sentences>${rows.map(li).join('')}</ul><div class="desc">Advice. It never blocks Send off.</div></div></div>`;
}

// ---- the card
const SCV = { req: null, el: null, back: null, focus: null };
const scvQuote = s => (s.length > 140 ? s.slice(0, 137) + '...' : s);
function scvItems(items) {
  const by = new Map();
  for (const it of items) { if (!by.has(it.kind)) by.set(it.kind, []); by.get(it.kind).push(it); }
  return [...by].map(([kind, list]) => `<div>${esc(kind)} ${list.map(it => `<button class="lnk" data-scv-open="${esc(it.path)}">${esc(it.id)}</button>${it.bound ? '' : ' <span class="tag minted">not bound yet</span>'}`).join(', ')}</div>`).join('');
}
function scvRow(r) {
  const where = scvItems(r.items);
  let warn = '';
  if (r.status === 'no_check') warn = '<div><span class="tag warning">! no scenario or P test</span></div>';
  if (r.status === 'nothing') warn = `<div><span class="tag fail">! NOTHING</span> <button class="btn" data-scv-add="${r.index}">Add criterion</button> <button class="btn" data-scv-no="${r.index}">Not needed...</button></div>`;
  if (r.status === 'not_needed') warn = `<div><span class="tag">Not needed: ${esc(r.reason)}</span>${r.by ? ` <span class="desc">${esc(r.by)}</span>` : ''} <button class="lnk" data-scv-undo="${r.index}">Undo</button></div>`;
  return `<tr data-scv-row="${r.index}" data-status="${r.status}"><td><button class="lnk" data-scv-jump="${r.index}" title="Show it in the requirement text">${esc(scvQuote(r.sentence))}</button></td><td>${where}${warn}</td></tr>`;
}
function scvHtml() {
  const id = SCV.req, b = (A.sentCov || {})[id];
  const close = '<div class="ta"><button type="button" class="btn" data-scv-close>Close</button></div>';
  if (!b) return `<label><b>Requirement ${esc(id)}</b></label><div class="hint">Reading the requirement text...</div>${close}`;
  if (!b.ok) {
    return `<label><b>Requirement ${esc(id)}</b></label><div class="note" role="alert">The requirement text cannot be read, so its sentences cannot be checked. ${esc(b.error || '')}</div>
      <div class="ta"><button type="button" class="btn primary" data-scv-folder>Choose the import folder</button><button type="button" class="btn" data-scv-close>Close</button></div>`;
  }
  const s = SentenceCoverage.summary(b);
  const unl = b.unlinked.length ? `<h4 class="hint">Not linked to a sentence</h4><div class="hint">These count as covering nothing until each one quotes a sentence.</div><ul data-scv-unlinked>${b.unlinked.map(u => `<li data-scv-un="${esc(u.kind)}:${esc(u.id)}">${esc(u.kind)} <button class="lnk" data-scv-open="${esc(u.path)}">${esc(u.id)}</button> <span class="desc">${esc(u.why)}</span>${u.link === false ? '' : ` <button class="btn" data-scv-link="${esc(u.path)}" data-scv-id="${esc(u.id)}">Link to a sentence</button>`}</li>`).join('')}</ul>` : '';
  const text = `<details data-scv-text><summary>Requirement text (${b.rows.length} sentences)</summary><ol>${b.rows.map(r => `<li tabindex="-1" data-scv-s="${r.index}">${esc(r.sentence)}</li>`).join('')}</ol></details>`;
  return `<label><b>Requirement ${esc(id)}</b> <span data-scv-count>${esc(s.line)}</span></label>
    <div class="areabody" style="max-height:62vh">${b.empty ? '' : `<table class="t" data-scv-table><thead><tr><th>Sentence in the requirement</th><th>Where it went</th></tr></thead><tbody>${b.rows.map(scvRow).join('')}</tbody></table>`}${unl}${text}</div>
    <div class="hint" data-scv-foot role="status">${s.warn ? `<span style="color:var(--warn)">! ${esc(s.warn)} (warning only)</span>` : b.empty ? '<b>No sentences were found in the requirement text.</b> The page may be empty or hold only headings, so nothing can be checked.' : 'Every sentence is covered or marked not needed.'}</div>${close}`;
}
function scvRedraw() {
  if (!SCV.el) return;
  const keep = SCV.el.querySelector('[data-scv-text]') && SCV.el.querySelector('[data-scv-text]').open;
  const card = SCV.el.querySelector('.askcard'), was = document.activeElement && card.contains(document.activeElement) ? focusKey(document.activeElement) : SCV.focus;
  card.innerHTML = scvHtml();
  if (keep) card.querySelector('[data-scv-text]').open = true;
  const back = was && card.querySelector(was);
  (back || card.querySelector('[data-scv-close]')).focus();
}
function focusKey(el) { for (const a of el.getAttributeNames()) if (a.startsWith('data-scv-') && a !== 'data-scv-id') return `[${a}="${CSS.escape(el.getAttribute(a))}"]`; return null; }
function scvClose() {
  if (!SCV.el) return;
  SCV.el.remove(); SCV.el = null;
  if (SCV.back && SCV.back.focus && document.contains(SCV.back)) SCV.back.focus();
}
function scvOpen(reqId) {
  scvClose();
  SCV.req = reqId; SCV.back = document.activeElement;
  const el = SCV.el = document.createElement('div'); el.className = 'askbox'; el.dataset.sentenceCoverage = reqId;
  el.innerHTML = `<div class="askcard wide" style="width:960px;max-width:94vw" role="dialog" aria-modal="true" aria-label="Sentence coverage for ${esc(reqId)}">${scvHtml()}</div>`;
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); scvClose(); return; }
    if (e.key !== 'Tab') return;
    const f = [...el.querySelectorAll('button:not([disabled]),summary,[tabindex="0"]')]; if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  });
  el.addEventListener('click', scvClick);
  document.body.appendChild(el);
  (el.querySelector('[data-scv-jump]') || el.querySelector('[data-scv-close]')).focus();
  if (!(A.sentCov || {})[reqId]) refreshCoverage();
}
async function scvAfterWrite() { await loadLedger(); await refreshCoverage(); scvRedraw(); }
function scvJump(i) {
  const d = SCV.el.querySelector('[data-scv-text]'); d.open = true;
  SCV.el.querySelectorAll('.scv-hit').forEach(x => x.classList.remove('scv-hit'));
  const li = d.querySelector(`[data-scv-s="${i}"]`); if (!li) return;
  li.classList.add('scv-hit'); li.scrollIntoView({ block: 'center' }); li.focus();
}
async function scvNotNeeded(i, undo) {
  const b = A.sentCov[SCV.req], row = b && b.ok && b.rows[i]; if (!row) return;
  let reason = row.reason;
  if (!undo) {
    reason = await askText(`Why does this sentence need no criterion? One short reason.\n\n"${scvQuote(row.sentence)}"`, 'background');
    if (reason == null) return;
    reason = reason.trim();
    if (!reason) return toast('A short reason is needed: a person reading this later asks why.', 'warning');
  }
  const r = await recordEvent('sentence_not_needed', { requirement: SCV.req, sentence: row.sentence, reason, ...(undo ? { undone: true } : {}) });
  if (r && r.ok) await scvAfterWrite();
}
// Writes `source` into a criterion file, keeping the rest of the file and its comments.
async function scvLink(path, id) {
  const b = A.sentCov[SCV.req]; if (!b || !b.ok) return;
  const opts = b.rows.map(r => ({ value: r.index, label: scvQuote(r.sentence) }));
  const picked = await askChecklist(`Which sentence of ${SCV.req} does ${id} cover?`, opts, { ok: 'Link', summary: t => (t.length ? `${plural(t.length, 'sentence')} will be quoted.` : 'Tick at least one sentence.') });
  if (!picked || !picked.length) return;
  const quotes = picked.map(n => b.rows[n].sentence);
  const y = SentenceCoverage.sourceYaml(quotes).replace(/^source: /, '').replace(/\n$/, '').replace(/\$/g, '$$$$');
  const ok = await editYaml(path, t => {
    if (/^source:\s*(?:[|>].*)?$/m.test(t)) { toast(`${id} already has a multi-line source. Edit it in the file.`, 'warning'); return null; }
    return setField(t, 'source', y);
  });
  if (ok) { toast(`Linked ${id} to ${plural(quotes.length, 'sentence')}.`); await scvAfterWrite(); }
}
async function scvClick(e) {
  const t = e.target.closest('button,[data-scv-close]'); if (!t) return;
  const d = t.dataset; e.stopPropagation();
  if ('scvClose' in d) return scvClose();
  if ('scvFolder' in d) { if (typeof chooseFolderForConcerns === 'function') await chooseFolderForConcerns(); await refreshCoverage(); return scvRedraw(); }
  if (d.scvOpen) { scvClose(); return openFile(d.scvOpen); }
  if (d.scvJump != null) return scvJump(+d.scvJump);
  if (d.scvAdd != null) {
    const b = A.sentCov[SCV.req], row = b && b.ok && b.rows[+d.scvAdd], req = (A.requirements || []).find(r => String(r.id) === String(SCV.req));
    if (!row || !req) return;
    scvClose(); return addSnippet('ac', { requirement: req, quote: row.sentence });
  }
  if (d.scvNo != null) return scvNotNeeded(+d.scvNo, false);
  if (d.scvUndo != null) return scvNotNeeded(+d.scvUndo, true);
  if (d.scvLink) return scvLink(d.scvLink, d.scvId);
}
// The coverage line and the Send off rows open the card. Capture phase: the item they sit in has its own click handler.
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-brcov]'); if (!t || (SCV.el && SCV.el.contains(t))) return;
  e.stopPropagation(); e.preventDefault(); scvOpen(t.dataset.brcov);
}, true);
