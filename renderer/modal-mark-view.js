/* designc desktop: the "Mark as modal" suggestion beside UG012 in the project's UI list (renderer/modal-mark.js says what counts as evidence).
   Shown only where UG012 shows for a popup. The sources of the pack's components are read once per change of the pack, the code map or the
   folder (async; a result for a folder that was left meanwhile is dropped), then the list is redrawn once. The click re-reads the current
   manifest, adds provides: ["modal"] and shows the usual add_pack_component approval card: advice, never automatic, nothing written before Approve. */
const MMK = { key: null, res: null };
// The main codebase's own map, never the repo picked in the code map view: its files are what host.readCode resolves.
const mmComps = () => (A.facts && A.facts.ui && A.facts.ui.components) || [];
const mmHasCode = () => !!(A.cfg && (A.cfg.codebase || A.cfg.repos));
const mmManifests = () => ((A.ui && A.ui.pack && A.ui.pack.components) || []).map(f => { try { return JSON.parse(f.text); } catch { return null; } }).filter(Boolean);
async function mmLoad(key, root) {
  const manifests = mmManifests(), comps = mmComps(), sources = {};
  await Promise.all(manifests.filter(m => m.status === 'bound' && !(m.provides || []).includes('modal')).map(async m => {
    const f = ModalMark.fileOf(m, comps);
    if (f && !(f in sources)) { try { sources[f] = await host.readCode(A.cfg.codebase, f); } catch { /* unreadable: no suggestion */ } }
  }));
  if (MMK.key !== key || A.root !== root) return;   // the project changed while reading
  MMK.res = ModalMark.suggest({ manifests, sources, comps });
  renderSidebar();
}
// The notes of one screen (UiScreenNotes.screen) as html, plus the suggestions when one of them is UG012.
function mmNotes(sn, screen) {
  const base = UiScreenNotes.html(sn, esc, undefined, screen);
  if (!sn.items.some(x => x.code === 'UG012') || !mmHasCode()) return base;
  const key = [A.root && A.root.name, A.cfg.codebase, JSON.stringify(A.cfg.repos || null), ...A.ui.pack.components.map(f => `${f.path}\0${f.text}`), ...mmComps().map(c => `${c.name}\0${c.file}`)].join('\u0001');
  if (MMK.key !== key) { MMK.key = key; MMK.res = null; mmLoad(key, A.root); }
  if (!MMK.res) return base;
  if (!MMK.res.length) return `${base}<div class="hint" data-mm-none>No sign of a modal in the pack components whose source could be read.</div>`;
  return base + MMK.res.map(s => { const e = s.evidence[0];
    return `<div class="hint" data-mm="${esc(s.name)}"><b>${esc(s.name)}</b> ${esc(s.file)}:${e.line} looks like a modal: ${esc(e.what)}, <code>${esc(e.text.slice(0, 80))}</code> <button class="lnk" data-mmark="${esc(s.name)}" title="Shows the change to its manifest for your approval. Nothing is written before">Mark as modal</button></div>`; }).join('');
}
async function mmMark(name) {
  const s = (MMK.res || []).find(x => x.name === name), m = mmManifests().find(x => x.name === name);
  if (!s || !m) return;
  if (m.status !== 'bound' || (m.provides || []).includes('modal')) return toast(`${name} is not a bound component that lacks provides modal any more.`, 'warning');
  const e = s.evidence[0], doc = { ...m, status: 'minted', provides: [...(m.provides || []), 'modal'] };
  const card = await uiPackWriter('component', doc, { why: `${name} shows evidence of being a modal: ${e.what} at ${s.file}:${e.line}. Check it also closes on Escape and keeps focus inside: reading the source cannot prove that.` });
  if (card.error) return toast(card.error, 'warning');
  await proposeCard('add_pack_component', card);
}
document.addEventListener('click', ev => { const b = ev.target.closest && ev.target.closest('[data-mmark]'); if (b) { ev.stopPropagation(); mmMark(b.dataset.mmark); } }, true);
