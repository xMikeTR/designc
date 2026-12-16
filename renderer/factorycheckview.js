/* designc desktop: R2, the Work view's live "what Factory would refuse". Classic script after workview.js, shares the renderer's
   global scope with app.js. For each open repo item shown, builds the item's draft handover in memory (freezePrepare with
   dry: true: the plan a freeze would write, nothing written), has the main process run `factory-s2 check` on it
   (host.factoryCheck), and keeps the answer by the draft's content hash. renderer/factorycheck.js holds the pure parts.
   Errors become gate clauses (kind 'factory', see withKind), so the item's "N things first" line and the freeze refusal share them.
   Factory missing or failing never blocks anything: it shows one muted line. */
const FC = { gen: 0, sig: [], items: {}, cache: new Map(), queue: [], running: false, timer: null, delay: 2000 };

// Has anything the draft handover is built from been replaced since last looked? (Every load replaces these objects.)
function fcTouch() {
  const sig = [A.model, A.work, A.decisions, A.requirements, A.acceptance, A.scenarios, A.handovers, A.ui, A.cfg, A.tokens, A.gaps];
  if (sig.some((x, i) => x !== FC.sig[i])) { FC.sig = sig; FC.gen++; }
}
const fcEligible = it => Work.isRepo(it) && (it.elements || []).length > 0 && Work.kindOf(it) !== 'spike' && workStates()[it.id] !== 'done';
// What the check would be run with, or why it cannot be.
const fcCommand = () => FactoryCheck.derive(A.cfg && A.cfg.dispatch);

// Called by renderWork: run for the items shown whose answer is older than the registry, 2 s after the last change.
function fcSchedule() {
  fcTouch();
  const todo = (A.work || []).filter(it => fcEligible(it) && (FC.items[it.id] || {}).gen !== FC.gen);
  if (!todo.length) return;
  const gen = FC.gen, cmd = fcCommand();
  for (const it of todo) FC.items[it.id] = cmd.unconfigured ? { gen, state: 'skipped' } : cmd.error ? { gen, state: 'unavailable', reason: cmd.error } : { gen, state: 'pending', last: (FC.items[it.id] || {}).last };
  if (cmd.error) return;
  FC.queue = todo.map(it => it.id);
  clearTimeout(FC.timer);
  FC.timer = setTimeout(fcPump, FC.delay);
}
async function fcPump() {
  if (FC.running) { FC.timer = setTimeout(fcPump, 200); return; }
  FC.running = true;
  try {
    while (FC.queue.length) {
      const id = FC.queue.shift(), gen = FC.gen, it = (A.work || []).find(i => i.id === id);
      if (!it || !fcEligible(it)) continue;
      const r = await fcRun(it);
      if (gen !== FC.gen) continue; // the registry changed while it ran: that answer is about older files
      FC.items[id] = { gen, ...r };
      if (A.active === 'special:work') renderAll({ keepEditor: true });
    }
  } finally { FC.running = false; }
}
// One item: its draft plan, then the cached or fresh check. {state: 'done', result, key} | {state: 'unavailable', reason} | {state: 'skipped'}.
async function fcRun(it) {
  let p;
  try { p = await freezePrepare(it, { preview: true, dry: true }); } catch (e) { return { state: 'skipped' }; }
  if (!p.plan) return { state: 'skipped' }; // designc's own checks refuse it first (L6b and the rest): nothing for Factory to add yet
  const key = `${p.plan.id}|${JSON.stringify((A.cfg || {}).dispatch || null)}|${JSON.stringify((A.cfg || {}).references || null)}|${(A.handovers || []).length}`;
  let result = FC.cache.get(key);
  if (!result) {
    const repo = dispatchAbs((it && it.repo) || A.cfg.codebase || null);
    try { result = await host.factoryCheck({ id: p.plan.id, files: p.plan.files, binaryCopies: p.plan.binaryCopies || [], repo }); } catch (e) { result = { unavailable: String(e.message || e) }; }
    if (!result.unavailable) FC.cache.set(key, result);
  }
  return result.unavailable ? { state: 'unavailable', reason: result.unavailable } : { state: 'done', result, key };
}
// A real freeze needs an answer for the registry as it is now (the Work view may not have finished, or not be open).
async function fcEnsure(it) {
  fcTouch();
  const cur = FC.items[it.id];
  if (cur && cur.gen === FC.gen && cur.state !== 'pending') return;
  if (fcCommand().error || !fcEligible(it)) return;
  const gen = FC.gen, r = await fcRun(it);
  if (gen === FC.gen) FC.items[it.id] = { gen, ...r };
}
// The item's Factory errors as gate clauses, only when the answer is for the registry as it is now (a stale one would refuse wrongly).
function fcClauses(it, own) {
  const e = FC.items[it.id];
  return e && e.state === 'done' && e.gen === FC.gen ? FactoryCheck.clauses(e.result, own) : [];
}
// The muted rows under the start line: checking, unavailable, or Factory's warnings.
function fcNotesHtml(itemId) {
  const e = FC.items[itemId];
  if (!e || e.state === 'skipped') return '';
  if (e.state === 'pending') return '<div class="hint" data-factorycheck="checking">checking with Factory…</div>';
  if (e.state === 'unavailable') return `<div class="hint" data-factorycheck="unavailable">Factory check unavailable: ${esc(e.reason)}</div>`;
  const warns = FactoryCheck.notes(e.result, []);
  return warns.map(w => `<div class="hint" data-factorycheck="warning" data-code="${esc(w.code)}">Factory notes: ${esc(w.message)}${w.fix ? ` ${esc(w.fix)}` : ''}</div>`).join('');
}
function fcActions(c) {
  if (c.action === 'suggestcode' && c.el) return `<button class="lnk" data-a="suggestcode" data-el="${esc(c.el)}" title="Matches designed elements to the code map by name; you see every area before anything is written">Suggest code areas</button>`;
  if (c.action === 'references') return '<button class="lnk" data-a="factoryrefs" title="Opens Set up, where each reference gets its folder">Open Settings, references</button>';
  return '';
}

// R5: what Factory would refuse about the registry as a drafted requirement would leave it (overlay, see freezePrepare), compared with
// what it refuses now, for the first open repo work item that covers the requirement. {note} says why it was skipped; {added} are
// errors the draft would add. Nothing is cached and nothing is written; a missing or failing Factory is a note, never an error.
async function fcDraftCheck(requirement, overlay) {
  const it = (A.work || []).find(i => fcEligible(i) && Work.reqs(i).map(String).includes(String(requirement)));
  if (!it) return { note: 'R2 skipped: no open repo work item covers this requirement.' };
  const cmd = fcCommand();
  if (cmd.error) return { note: `R2 skipped: ${cmd.unconfigured ? 'no Dispatch command is set' : cmd.error}.` };
  try {
    const base = await fcRun(it);
    if (base.state !== 'done') return { note: `R2 skipped: ${base.state === 'unavailable' ? base.reason : 'the work item has no draft handover yet'}.` };
    const p = await freezePrepare(it, { preview: true, dry: true, overlay });
    if (!p.plan) return { note: 'R2 skipped: the drafted design does not make a handover plan yet.' };
    const repo = dispatchAbs((it && it.repo) || A.cfg.codebase || null);
    const result = await host.factoryCheck({ id: p.plan.id, files: p.plan.files, binaryCopies: p.plan.binaryCopies || [], repo });
    if (result.unavailable) return { note: `R2 skipped: Factory check unavailable (${result.unavailable}).` };
    const key = r => `${r.code}|${r.element || ''}|${r.decision || ''}`;
    const had = new Set(FactoryCheck.dedupe(base.result.errors, []).map(key));
    return { added: FactoryCheck.dedupe(result.errors, []).filter(r => !had.has(key(r))), note: `R2 checked against ${it.id}.` };
  } catch (e) { return { note: `R2 skipped: ${String(e.message || e)}.` }; }
}
