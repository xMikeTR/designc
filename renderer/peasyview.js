/* designc desktop: the Design sidebar's "P model (PeasyAI)" section. Classic script after contractsview.js (uses A, host, section, esc,
   renderSidebar). It shows whether PeasyAI is available for this folder and one action, "Draft P model with PeasyAI", for the selected
   element. The action itself is draftPWithPeasyAI in agent.js (two approval cards: run it, then write the files). Never a gate input. */
function peasySection() {
  if (!A.model || !A.model.elements.size) return '';
  const sel = A.selected && A.model.elements.get(A.selected), st = A.peasy;
  if (st === undefined) refreshPeasy();
  const status = !st ? 'Checking for PeasyAI…'
    : st.available ? 'PeasyAI is available: generated P is compiled and model-checked, and failures are fixed in a loop.'
    : `PeasyAI is not available (${esc(st.unavailable || 'unknown')}). The action falls back to a template draft that is not compiled or checked.`;
  const m = sel ? PeasyAIDraft.machineNames(A.model, [sel.id]).byElement[sel.id] || [] : [];
  const body = `<div class="hint">${status} <button class="lnk" data-pai="doc">How to set it up</button></div>`
    + (sel ? `<div class="item"><div class="l1"><span class="id">${esc(sel.name)}</span><span class="desc">${m.length ? `machines: ${esc(m.join(', '))}` : ''}</span></div>
      <div class="acts"><button class="lnk" data-pai="draft" title="Generates P for the selected element with PeasyAI, compiles and model-checks it. You approve running it, then writing the files to behaviour/generated/.">Draft P model with PeasyAI</button></div></div>`
      : '<div class="hint">Select an element in the diagram to draft its P model.</div>');
  return section('pmodel', 'P model', body);
}
async function refreshPeasy() {
  A.peasy = null;
  try { A.peasy = await host.peasyStatus(); } catch (e) { A.peasy = { unavailable: String(e.message || e) }; }
  if (typeof renderSidebar === 'function') renderSidebar();
}
function openPeasyDoc() {
  toast('PeasyAI ships with P (p-org/P, Src/PeasyAI): install its wheel with pip, run `peasyai-mcp init`, and have the P compiler, .NET 8 and Java on PATH. To use another command set p.ai.command in designc.json. See docs/peasyai.md.', 'info');
}
