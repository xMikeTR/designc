/* designc desktop: gap status views (S1). Classic script after codemapview.js and workview.js, shares the renderer's global scope with app.js.
   Core.gapStatus (core-gap.js) says per element built / planned / drift; this file only draws it: a pill with the reasons on the selected
   element and on the code-map boxes, and the drift rows in Problems with their two actions. Advice only: no gate reads any of it. */
let GAPMEMO = null;
function gapNow() {
  if (!A.model || !A.asbuiltFull || !A.facts) return null;
  const key = [A.model, A.asbuiltFull, A.facts, A.work, A.ledger];
  if (GAPMEMO && GAPMEMO.key.every((x, i) => x === key[i])) return GAPMEMO.out;
  const out = Core.gapStatus({ model: A.model, codeMap: { built: A.asbuiltFull, facts: A.facts }, workItems: A.work || [], states: typeof workStates === 'function' ? workStates() : {} });
  GAPMEMO = { key, out };
  return out;
}
const GAP_WORD = { built: 'built', planned: 'planned', drift: 'drift' };
// The word under a code-map box: its status, and the item that owns the gap.
function gapNote(nodeId) {
  const g = gapNow(), s = g && g.nodes[nodeId];
  return s ? (s.status === 'planned' ? `planned (${s.owner})` : GAP_WORD[s.status]) : '';
}
// The word under a box on the C4 sheet: only where the code map differs (a built box says nothing).
function gapSheetNote(id) { const s = gapForElement(id); return s && s.status !== 'built' ? (s.status === 'planned' ? `planned (${s.owner})` : 'drift') : ''; }
// A pill and the reasons, for the side panel or the sheet's title block. '' when there is nothing to say.
function gapBlock(s) {
  if (!s) return '';
  const pill = `<span class="tag gap-${s.status}" data-gap-status="${s.status}">${s.status}${s.status === 'planned' ? ` · ${esc(s.owner)}` : ''}</span>`;
  const why = s.reasons.length ? `<ul class="gapwhy">${s.reasons.map(r => `<li>${esc(r.text)}${r.owner ? ` <span class="desc">owned by ${esc(r.owner)}</span>` : ''}</li>`).join('')}</ul>` : '<div class="muted">The code map matches the design here.</div>';
  return `<div class="gapblock"><h4>Gap ${pill}</h4>${why}</div>`;
}
function gapNodeStatus(id) { const g = gapNow(); return g && g.nodes[id] || null; }
function gapForElement(id) { const g = gapNow(); return g && g.elements[id] || null; }
// Title-block row of the C4 sheet for the selected element.
function gapRow(id) {
  const s = id && gapForElement(id);
  return s ? `<tr><td class="k">Gap</td><td>${gapBlock(s).replace(/<h4>Gap /, '<h4 style="margin:0;font-size:inherit">')}</td></tr>` : '';
}
// Problems: one warning per element or code-only box in drift. Never an error: the gate-critical-only rule.
function gapProblemRows() {
  const g = gapNow(); if (!g || !g.drift.length) return [];
  const byFile = new Map();
  for (const d of g.drift) {
    const el = d.id && A.model.elements.get(d.id);
    const file = el ? Core.locFile(el, A.cfg.model) : 'asbuilt/workspace.dsl';
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file).push({ sev: 'warning', code: 'gap', line: el ? el.line : 1, msg: `${d.name}: drift. ${d.reasons.map(r => r.text).join(' ')} No open work item owns it.`, gap: { id: d.id, name: d.name } });
  }
  return [...byFile];
}
function gapActions(g) {
  return `<button class="lnk fix" data-gapitem="${esc(g.id || '')}" data-gapname="${esc(g.name)}">Create a work item for this</button>`;
}
// The new item names the element (or the code-only box) and says why; the person gives it a title and fills the rest.
async function gapCreateItem(id, name) {
  const el = id && A.model.elements.get(id);
  const ref = el ? (Core.resolveElement(A.model, el.name) === el ? el.name : A.model.label(el.id)) : name;
  const reqs = (A.requirements || []).filter(r => (r.elements || []).map(String).includes(ref));
  await workNew({ requirement: reqs.length === 1 ? String(reqs[0].id) : null, elements: [ref], reason: `Close the gap between the design and the code on ${ref}.`, title: `Close the gap on ${ref}` });
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-gapitem]'); if (!b) return;
  e.stopPropagation(); e.preventDefault();
  gapCreateItem(b.dataset.gapitem || null, b.dataset.gapname);
}, true);
