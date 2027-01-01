/* designc desktop: the Backtest card in Play's calibration bar. Classic script, shares the renderer's global scope with app.js and playview.js (loaded after both;
   nothing here runs at load except the one listener). It runs CalibrationBacktest (renderer/calibration/backtest.js) on the design in the sandbox and the calibration
   files Play holds, and shows one row per service: what the telemetry observed end to end against what the design's graph gives at the same load.
   All renderer-side: nothing is written, nothing crosses IPC. Every function stays small on purpose: renderer files have no unit coverage, so the CRAP ratchet
   judges them at 0% (complexity 5 is the most that passes). */
const Backtest = { res: null };
const backtestBox = () => document.getElementById('plBacktest');
const btEvidence = f => Object.values(((f || {}).file || {}).evidence || {});
const backtestAvailable = () => (A.calibration.files || []).some(f => btEvidence(f).some(m => (m || {}).endToEnd));
const backtestButton = () => (backtestAvailable() ? '<button type="button" data-backtest="open" title="Run the design at the observed load and compare each service with what the telemetry saw end to end">Backtest</button>' : '');

// ---- what the card shows ----
const btMs = v => (v === null || v === undefined ? '-' : esc(Math.round(v).toLocaleString('en-GB')));
const btPct = v => (v === null || v === undefined ? '-' : `${esc(Number(v).toFixed(1))}%`);
const btGap = g => (Number.isFinite(g) ? `${g > 0 ? '+' : ''}${Math.round(g)}%` : 'no observed time');
const btRow = r => `<tr class="${r.within ? '' : 'warn'}"><td>${esc(r.name)}</td><td>${btMs(r.observed.ms)}</td><td>${btMs(r.predicted.ms)}</td><td>${esc(btGap(r.gapPct))}</td><td>${btPct(r.observed.failed)} / ${btPct(r.predicted.failed)}</td></tr>`;
const btHead = s => (s.total ? `${s.within} of ${s.total} services within ±${Math.round(CalibrationBacktest.TOLERANCE * 100)}% of observed` : 'No service has an observed end-to-end time to compare');
const btTable = rows => (rows.length ? `<table class="pl-bt"><thead><tr><th>Service</th><th>Observed ms</th><th>Model ms</th><th>Gap</th><th>Failed observed / model</th></tr></thead><tbody>${rows.map(btRow).join('')}</tbody></table>` : '');
const btNotes = notes => (notes.length ? `<ul class="pl-calnotes">${notes.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '');
function backtestCard(res) {
  return `<div class="pl-sug"><b>${esc(btHead(res.summary))}</b> <button type="button" data-backtest="close">Close</button>${btTable(res.rows)}${btNotes(res.notes)}<div class="note">Same window as calibration: this checks the design's structure at the real load, not a forecast.</div></div>`;
}
function backtestDraw() {
  const box = backtestBox(); if (!box) return;
  box.innerHTML = Backtest.res ? backtestCard(Backtest.res) : '';
}

// ---- what the buttons do ----
function backtestRun() {
  const V = PlayView; if (!V.cal || !A.model) return null;
  return CalibrationBacktest.run({ model: A.model, overrides: V.cal.overrides, evidence: CalibrationBacktest.evidenceOf(V.cal.valid) });
}
function backtestOpen() {
  const shown = !!Backtest.res && !!backtestBox() && !!backtestBox().firstChild;
  Backtest.res = shown ? null : backtestRun();
  backtestDraw();
}
function backtestClick(ev) {
  const b = ev.target.closest && ev.target.closest('[data-backtest]');
  if (!b || !PlayView.rt) return;
  if (b.dataset.backtest === 'open') backtestOpen(); else { Backtest.res = null; backtestDraw(); }
}
document.addEventListener('click', backtestClick, true);   // capture: the run bar stops clicks before they bubble
