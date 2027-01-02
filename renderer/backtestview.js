/* designc desktop: the Backtest card in Play's calibration bar. Classic script, shares the renderer's global scope with app.js and playview.js (loaded after both;
   nothing here runs at load except the one listener). It runs CalibrationBacktest (renderer/calibration/backtest.js) on the design in the sandbox and the calibration
   files Play holds, and shows one row per service: what the telemetry observed end to end, Today (the design as it stood at ▶) at the same load, and, once the sandbox has changed something, With your changes.
   All renderer-side: nothing is written, nothing crosses IPC. Every function stays small on purpose: renderer files have no unit coverage, so the CRAP ratchet
   judges them at 0% (complexity 5 is the most that passes). */
const Backtest = { res: null };
const backtestBox = () => document.getElementById('plBacktest');
const btEvidence = f => Object.values(((f || {}).file || {}).evidence || {});
const backtestAvailable = () => (A.calibration.files || []).some(f => btEvidence(f).some(m => (m || {}).endToEnd));
const backtestButton = () => (backtestAvailable() ? '<button type="button" data-backtest="open" title="Run the design at the observed load and compare each service with what the telemetry saw end to end">Backtest</button>' : '');

// ---- what the card shows ----
// Today (the design as it stood at Play's start, calibrated) is judged against the telemetry. With your changes (the sandbox now) is only compared with Today.
const btMs = v => (v === null || v === undefined ? '-' : esc(Math.round(v).toLocaleString('en-GB')));
const btPct = v => (v === null || v === undefined ? '-' : `${esc(Number(v).toFixed(1))}%`);
const btGap = g => (Number.isFinite(g) ? `${g > 0 ? '+' : ''}${Math.round(g)}%` : 'no observed time');
const btSign = v => (Math.round(v) === 0 ? '0' : (v < 0 ? '\u2212' : '+') + Math.abs(Math.round(v)));
const btDelta = r => (r.deltaMs === null ? '-' : `${btSign(r.deltaMs)} ms (${btSign(r.deltaPct)}%)`);
const btTone = r => (r.deltaPct <= -1 ? 'good' : (r.deltaPct >= 1 ? 'warn' : ''));   // null compares false: a removed element has no tone
const btTd = (html, cls) => `<td${cls ? ` class="${cls}"` : ''}>${html}</td>`;
const btFailed = (r, edited) => [r.observed.failed, r.today.failed, ...(edited && r.changed ? [r.changed.failed] : [])].map(btPct).join(' / ');
const btChanged = r => (r.changed ? btMs(r.changed.ms) : 'removed in the sandbox');
const btEdits = (r, edited) => (edited ? btTd(btChanged(r)) + btTd(esc(btDelta(r)), btTone(r)) : '');
const btRow = (r, edited) => `<tr>${btTd(esc(r.name))}${btTd(btMs(r.observed.ms))}${btTd(btMs(r.today.ms))}${btTd(esc(btGap(r.gapPct)), r.within ? '' : 'warn')}${btEdits(r, edited)}${btTd(btFailed(r, edited))}</tr>`;
const btBest = rows => rows.filter(r => r.deltaMs < 0).sort((a, b) => a.deltaMs - b.deltaMs)[0];
const btBestText = r => (r ? ` (largest improvement: ${r.name} ${btDelta(r)})` : '');
const btMoves = res => (res.edited && res.summary.changed ? ` \u00b7 your changes move ${res.summary.changed} service${res.summary.changed === 1 ? '' : 's'}${btBestText(btBest(res.rows))}` : '');
const btHead = res => (res.summary.total ? `Model matches observed on ${res.summary.within} of ${res.summary.total} services (\u00b1${Math.round(CalibrationBacktest.TOLERANCE * 100)}%)${btMoves(res)}` : 'No service has an observed end-to-end time to compare');
const btCols = edited => ['Service', 'Observed ms', edited ? 'Today ms' : 'Model ms', 'Gap', ...(edited ? ['With your changes ms', 'Change'] : []), edited ? 'Failed observed / today / changed' : 'Failed observed / model'];
const btTable = (rows, edited) => (rows.length ? `<table class="pl-bt"><thead><tr>${btCols(edited).map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => btRow(r, edited)).join('')}</tbody></table>` : '');
const btNotes = notes => (notes.length ? `<ul class="pl-calnotes">${notes.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '');
const btFoot = edited => `Today is judged against the telemetry (same window: a structure check, not a forecast).${edited ? ' With your changes is compared with Today, never with the telemetry.' : ''}`;
function backtestCard(res) {
  return `<div class="pl-sug"><b>${esc(btHead(res))}</b> <button type="button" data-backtest="close">Close</button>${btTable(res.rows, res.edited)}${btNotes(res.notes)}<div class="note">${esc(btFoot(res.edited))}</div></div>`;
}
function backtestDraw() {
  const box = backtestBox(); if (!box) return;
  box.innerHTML = Backtest.res ? backtestCard(Backtest.res) : '';
}

// ---- what the buttons do ----
function backtestRun() {
  const V = PlayView; if (!V.cal || !A.model) return null;
  const model0 = V.model0 || A.model;   // the design as it stood at ▶
  try {
    const res = CalibrationBacktest.compare({ model0, model: A.model, files: A.calibration.files, start: V.calStart, evidence: CalibrationBacktest.evidenceOf(V.cal.valid) });
    return { ...res, edited: RuntimeOverlay.forkDiff(A.play.snap.files, playTexts()).count > 0 };
  } catch (e) { toast('The sandbox does not load yet, so there is nothing to compare.', 'warning'); return null; }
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
