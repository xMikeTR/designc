/* designc desktop: the model picker in the agent panel (a chip beside Send and a VS Code style quick-pick). Classic script before agent.js,
   sharing its global scope. The rules (chip, menu groups, building `llm` from llmProviders) live in llm.js. A pick is written to
   designc.json through host.write, as the Set up page does, and applies to the next turn. designc.json holds env var names only. */
const MP = { open: false, items: [], at: 0, filter: '', mode: 'list', fetched: {}, note: '', busy: false };

// The model designc.json `agents` sets for the current agent, if any (agents.js modelOverride); the picker itself sets llm.model.
const mpOverride = () => (typeof AG !== 'undefined' && typeof agentScope === 'function' && (Agents.modelOverride(agentScope(), A.cfg.agents) || {}).model) || null;
function renderModelChip() {
  const b = $('#agModel'); if (!b) return;
  const show = !!A.root && (typeof AG === 'undefined' || AG.agent === 'builtin');
  b.style.display = show ? '' : 'none';
  const c = Llm.chip(A.cfg, mpOverride());
  b.innerHTML = `<span class="mname">${esc(c.label)}${c.own ? ' (designc.json)' : ''}</span>${c.provider ? `<span class="mprov"> · ${esc(c.provider)}</span>` : ''}<span class="mcaret"> ▾</span>`;
  b.title = c.own ? 'designc.json agents sets a model for this agent. Choosing one here applies where agents sets none.' : 'Choose the model for the next turn';
  if (!show) mpClose();
}

async function mpOpen() {
  if (!A.root) return;
  MP.open = true; MP.mode = 'list'; MP.filter = ''; MP.note = ''; MP.at = 0;
  mpRender(); $('#agPickInput').focus();
  const r = await host.llmModels().catch(() => null);
  MP.fetched = r && r.models ? { openai: r.models } : {};
  MP.approve = !!(r && r.error === 'blocked' && r.needsApproval); MP.note = r && r.error === 'blocked' && !r.needsApproval ? r.message : '';
  if (MP.open && MP.mode === 'list') mpRender();
}
function mpClose() { MP.open = false; const m = $('#agPick'); if (m) m.hidden = true; }

function mpRender() {
  const m = $('#agPick'); if (!m) return;
  m.hidden = !MP.open; if (!MP.open) return;
  const cur = Llm.chip(A.cfg, null);
  if (MP.mode === 'other') {
    const p = Llm.provider(A.cfg.llm) || 'openai';
    m.innerHTML = `<input id="agPickInput" class="agpickin" placeholder="Model id for ${esc(Llm.PROVIDER_LABELS[p])}, then Enter" spellcheck="false" autocomplete="off" value="${esc(MP.filter)}" aria-label="Model id"><div class="agpicknote ${MP.note ? 'err' : ''}">${esc(MP.note || 'Enter sends it to the same provider. Esc goes back.')}</div>`;
    $('#agPickInput').focus(); return;
  }
  const mm = Llm.menu(A.cfg, { fetched: MP.fetched, filter: MP.filter });
  MP.items = [];
  let html = '';
  if (MP.approve) { MP.items.push({ kind: 'approve' }); html += mpRow(0, `<span class="ck"></span>Approve this folder's settings to list the gateway's models`, false); }
  for (const g of mm.groups) {
    html += `<div class="agpickgrp">${esc(g.label)}</div>`;
    for (const it of g.items) { MP.items.push({ kind: 'model', provider: g.provider, id: it.id }); html += mpRow(MP.items.length - 1, `<span class="ck">${it.current ? '✓' : ''}</span>${esc(it.label)}${it.label !== it.id ? ` <span class="muted">${esc(it.id)}</span>` : ''}`, it.current); }
  }
  if (!mm.groups.length) html += `<div class="agpicknote">${Llm.configured(A.cfg).length ? 'No model matches.' : 'No model provider is set up yet. Choose Manage models.'}</div>`;
  html += '<div class="agpicksep"></div>';
  for (const a of mm.actions) { MP.items.push({ kind: a.kind }); html += mpRow(MP.items.length - 1, `<span class="ck"></span>${esc(a.label)}`, false); }
  if (MP.at >= MP.items.length) MP.at = MP.items.length - 1;
  m.innerHTML = `<input id="agPickInput" class="agpickin" placeholder="Choose a model (current: ${esc(cur.label)})" spellcheck="false" autocomplete="off" value="${esc(MP.filter)}" aria-label="Filter models" role="combobox" aria-expanded="true" aria-controls="agPickList"><div id="agPickList" role="listbox">${html}</div>${MP.note ? `<div class="agpicknote err">${esc(MP.note)}</div>` : ''}`;
  const input = $('#agPickInput'); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
  const row = m.querySelector('.agpickrow.on'); if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
}
const mpRow = (i, inner, cur) => `<div class="agpickrow${i === MP.at ? ' on' : ''}" role="option" data-mpi="${i}" aria-selected="${i === MP.at}"${cur ? ' data-cur="1"' : ''}>${inner}</div>`;

// Writes the choice into designc.json (re-read first, so nothing else in the file is lost) and reloads the settings.
async function mpChoose(provider, model) {
  if (MP.busy) return; MP.busy = true;
  try {
    const bad = Llm.modelProblem(provider, model);
    if (bad) { MP.note = bad; return mpRender(); }
    // Vertex needs Application Default Credentials: say how to get them here instead of switching to a model that cannot answer.
    if (provider === 'vertex') {
      const adc = await host.setupAdc().catch(e => ({ error: 'no_adc', hint: e.message }));
      if (adc && adc.error) { MP.note = `Google credentials are not set up. ${adc.hint || 'Run gcloud auth application-default login, then try again.'}`; MP.mode = 'list'; return mpRender(); }
    }
    const t = await readText('designc.json'); let cfg = {};
    if (t) { try { cfg = JSON.parse(t) || {}; } catch (e) { MP.note = `designc.json is not valid JSON: ${e.message}`; return mpRender(); } }
    await host.write('designc.json', JSON.stringify(Llm.pick(cfg, provider, model), null, 2) + '\n');
    await loadSettings(); mpClose(); renderModelChip();
    if (typeof renderAgent === 'function') renderAgent();
    toast(`Next turn uses ${Llm.labelOf(provider, model)} (${Llm.PROVIDER_LABELS[provider]})`, 'info');
  } catch (e) { MP.note = `Couldn't save designc.json: ${e.message}`; mpRender(); }
  finally { MP.busy = false; }
}
function mpActivate(i) {
  const it = MP.items[i]; if (!it) return;
  if (it.kind === 'model') return mpChoose(it.provider, it.id);
  if (it.kind === 'approve') return approveSettings().then(ok => { if (ok) { MP.approve = false; return mpOpen(); } });
  if (it.kind === 'other') { MP.mode = 'other'; MP.filter = ''; MP.note = ''; return mpRender(); }
  if (it.kind === 'manage') { mpClose(); return openSetup().then(() => { const s = $('#suSec-llm') || document.querySelector('#special [data-su="llm.provider"]'); if (s && s.scrollIntoView) s.scrollIntoView({ block: 'start' }); }); }
}

document.addEventListener('click', e => {
  if (e.target.closest('#agModel')) return MP.open ? mpClose() : mpOpen();
  const row = e.target.closest('#agPick [data-mpi]'); if (row) return mpActivate(+row.dataset.mpi);
  if (MP.open && !e.target.closest('#agPick')) mpClose();
});
document.addEventListener('input', e => {
  if (e.target.id !== 'agPickInput') return;
  MP.filter = e.target.value; MP.at = 0; MP.note = '';
  if (MP.mode === 'list') mpRender();
});
document.addEventListener('keydown', e => {
  if (!MP.open || !e.target.closest || !e.target.closest('#agPick')) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (MP.mode === 'other') { MP.mode = 'list'; MP.filter = ''; MP.note = ''; return mpRender(); } mpClose(); return $('#agModel').focus(); }
  if (MP.mode === 'other') {
    if (e.key === 'Enter') { e.preventDefault(); mpChoose(Llm.provider(A.cfg.llm) || 'openai', e.target.value); }
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = MP.items.length; if (n) { MP.at = (MP.at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; mpRender(); } }
  else if (e.key === 'Enter') { e.preventDefault(); mpActivate(MP.at); }
}, true);
// An edit from outside (the file, git, another window) moves the chip too.
host.onChanged(async paths => { if (paths.includes('designc.json') && A.root) { await loadSettings(); renderModelChip(); } });
