/* designc desktop: the Parity scorecard block (P1). Classic script after parityview.js, shares the renderer's global scope.
   `parityScoreHtml()` is called by renderParity: one overall line, then a list per screen that expands to its items, each
   with its bucket and why. Read-only and advisory (never a gate input). The two buttons on a missing item write a file only
   when pressed, and open it for review: "Draft a scenario" (a prefilled parity/scenarios file) and "Drop it (business
   decision)" (a PROPOSED business decision with `drops`, for the business to evidence and a person to bind). */
const PS = { open: new Set() };

function parityScorecard() {
  const u = parityUi();
  const have = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  const sc = ParityScore.scorecard({ legacyGraph: u.legacy, nextGraph: u.next, scenarios: A.parity || [], baselines: have(PV.baselines), results: A.ledger || [], features: A.features || [], decisions: A.decisions || [] });
  return { sc, u };
}

const PS_TAG = { matched: 'pass', missing: 'fail', dropped: 'open', beyond: 'bound' };

function parityScoreSetup(u) {
  if (u.legacyCount > 1) return 'More than one references entry is legacy, so the legacy app is not known. Keep one (Settings, references).';
  if (!u.legacyKey) return 'No legacy reference. Add one in Settings, references (kind legacy), name its screens under ui.screens.&lt;screen&gt;.&lt;key&gt; in designc.json, then press Extract &lt;key&gt; on the Code map\'s UI level.';
  return `No UI graph of ${esc(u.legacyKey)} yet. Name its screens under ui.screens.&lt;screen&gt;.${esc(u.legacyKey)} in designc.json, then press Extract ${esc(u.legacyKey)} on the Code map's UI level.`;
}

function parityScoreItem(i) {
  const where = i.at && i.at.length ? ` <span class="desc code">${esc(i.at.slice(0, 2).join(', '))}</span>` : '';
  const btns = i.bucket === 'missing' ? ` <button class="lnk" data-ps="draft" data-key="${esc(i.key)}" title="Writes a prefilled parity scenario and opens it for review; nothing runs">Draft a scenario</button> <button class="lnk" data-ps="drop" data-key="${esc(i.key)}" title="Writes a PROPOSED business decision that drops it; the business adds evidence and a person binds it">Drop it (business decision)</button>` : '';
  const dec = i.decision ? ` <button class="lnk" data-open="decisions/${esc(i.decision.id)}.yaml">${esc(i.decision.id)}</button>` : '';
  return `<li data-ps-item="${esc(i.key)}" data-bucket="${esc(i.bucket)}"><span class="tag ${PS_TAG[i.bucket]}">${esc(i.bucket)}</span> ${i.kind === 'screen' ? '<b>screen</b>' : `${esc(i.role || `<${i.tag || 'control'}>`)} "${esc(i.name)}"`}${where} <span class="desc">${esc(i.reason)}</span>${dec}${btns}</li>`;
}

function parityScoreHtml() {
  if (!A.root) return '';
  const { sc, u } = parityScorecard();
  if (sc.state !== 'ok') return `<div class="block" data-ps-block><h3>Parity scorecard</h3><div class="note">${parityScoreSetup(u)}</div></div>`;
  const rows = sc.screens.map(s => {
    const c = s.counts, n = c.matched + c.missing + c.dropped;
    const sum = s.bucket === 'beyond' && !n ? `${c.beyond} beyond` : `${c.matched}/${n} matched${c.dropped ? ` · ${c.dropped} dropped` : ''}${c.missing ? ` · ${c.missing} missing` : ''}${c.beyond ? ` · ${c.beyond} beyond` : ''}`;
    return `<details data-ps-screen="${esc(s.screen)}"${PS.open.has(s.screen) ? ' open' : ''}><summary><span class="tag ${PS_TAG[s.bucket]}">${esc(s.bucket)}</span> <b>${esc(s.screen)}</b> <span class="desc">${esc(sum)}</span></summary><ul class="pvfind">${s.items.map(parityScoreItem).join('')}</ul></details>`;
  }).join('');
  const un = sc.unnamed ? ` ${sc.unnamed} control${sc.unnamed === 1 ? ' has' : 's have'} no literal name in code and ${sc.unnamed === 1 ? 'is' : 'are'} not counted.` : '';
  return `<div class="block" data-ps-block><h3>Parity scorecard</h3>
    <div class="note" data-ps-line><b>${esc(sc.line)}</b></div>
    <div class="note">Screens and their named controls in the legacy app, against what a passing parity scenario or feature journey proves. Dropped needs a business decision naming it (<code>drops: [key]</code>). Beyond is new-only. Advisory: this never blocks anything, and values and the API are not compared.${esc(un)}</div>${rows}</div>`;
}

document.addEventListener('toggle', e => {
  const d = e.target; if (!d || !d.dataset || d.dataset.psScreen == null) return;
  if (d.open) PS.open.add(d.dataset.psScreen); else PS.open.delete(d.dataset.psScreen);
}, true);

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-ps]'); if (!t || t.disabled) return;
  const item = parityScorecard().sc.items.find(i => i.key === t.dataset.key && i.bucket === 'missing'); if (!item) return;
  if (t.dataset.ps === 'draft') {
    const d = ParityScore.draftScenario(item, A.parityIds || []);
    if (await host.exists(d.path)) { toast(`${d.path} already exists.`, 'warning'); return; }
    await createAndOpen(d.path, d.text);
    await loadWork(); renderAll({ keepEditor: true });
  } else if (t.dataset.ps === 'drop') {
    const requirement = await pickRequirement([], true); if (!requirement) return;
    const d = ParityScore.draftDrop(item, { requirement, taken: A.decisions.map(x => x.id), slugId: Core.slugId });
    await createAndOpen(d.path, d.text);
  }
});
