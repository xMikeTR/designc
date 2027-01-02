/* designc runtime: fourways. One calculation, four ways of letting a person have its result, side by side (no ticks, no DOM in the data):
     wait on the call | job, poll, stay (today) | job, poll, can leave | job, then push (target)
     compare(rt, {id})   null unless the job has a d.notify relationship to tell about it, else {job, calc: {minS, maxS}, cols: [{key, label}],
                         rows: [{key, label, kind, cells: [..]}]}; kind 'span' | 'ms' | 'count' | 'bool' | 'reads'
     html(rt, o)         the table, '' without data
   The calculation takes equally long in all four, so the first row is one value and the table says so. No winner is suggested. Nothing here is a
   variant by itself: the person makes each one in Play by changing d.notify or the arrow (Slice 5 holds them side by side). A poll is "can leave" only
   when the model says the run goes on without the page (d.run.by server, d.notify.scope app); this file states the column, it does not decide it.
   Nominal, like actions.js: no failures, retries or timeouts. Pure, no I/O. Dual-load: <script src="runtime/fourways.js"> after wait.js, require() from tests. */
const RuntimeFourWays = (() => {
  const node = typeof module === 'object' && module.exports;
  const E = node ? require('./engine.js') : RuntimeEngine, D = node ? require('./duration.js') : RuntimeDuration;
  const f = E.fmt;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COLS = [{ key: 'call', label: 'Wait on the call' }, { key: 'stay', label: 'Job, poll, stay (today)' }, { key: 'leave', label: 'Job, poll, can leave' }, { key: 'push', label: 'Job, then push (target)' }];

  function compare(rt, o = {}) {
    const a = rt.job({ ...o, mode: 'poll' }); if (!a || !a.notify) return null;
    const b = rt.job({ id: a.id, mode: 'push' }), pl = a.notify, ps = b.notify, runMs = a.meanS * 1000;
    const reads = n => ({ queuedMs: pl.queuedMs, extra: n });
    return { job: a.name, calc: { minS: a.minS, maxS: a.maxS }, cols: COLS, rows: [
      { key: 'calc', label: 'The calculation takes', kind: 'span', cells: COLS.map(() => ({ minS: a.minS, maxS: a.maxS })) },
      { key: 'blocked', label: 'Person is blocked for', kind: 'ms', cells: [runMs, runMs + pl.delayMs, 0, 0] },
      { key: 'told', label: 'Told after it ends', kind: 'ms', cells: [0, pl.delayMs, pl.delayMs, ps.delayMs] },
      { key: 'calls', label: 'Extra calls while it runs', kind: 'count', cells: [0, pl.polls, pl.polls, 0] },
      { key: 'open', label: 'Must keep the window open', kind: 'bool', cells: [true, true, false, false] },
      { key: 'reads', label: "Other users' reads meanwhile", kind: 'reads', cells: [reads(0), reads(pl.polls), reads(pl.polls), reads(0)] }] };
  }

  const cell = (k, v) => k === 'span' ? D.span(v.minS, v.maxS) : k === 'ms' ? (v >= 120000 ? `${f(v / 60000, 1)} min` : v >= 1000 ? `${f(v / 1000, v < 10000 ? 1 : 0)} s` : `${f(v)} ms`)
    : k === 'count' ? f(v) : k === 'bool' ? `<b>${v ? 'yes' : 'no'}</b>` : `${v.queuedMs > 1 ? `wait up to ${f(v.queuedMs / 1000, 1)} s` : 'not delayed'}${v.extra ? ` · +${f(v.extra)} poll reads` : ''}`;
  function html(rt, o) {
    const c = compare(rt, o); if (!c) return '';
    return `<table id="plFour" class="pl-wait"><thead><tr><th></th>${c.cols.map(x => `<th>${esc(x.label)}</th>`).join('')}</tr></thead><tbody>${c.rows.map(r => `<tr><td>${esc(r.label)}</td>${r.cells.map(v => `<td>${cell(r.kind, v)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="note">${esc(c.job)} takes equally long in all four; they differ in how long the person is held. No winner is suggested. Make each one as a variant to try it.</p>`;
  }

  const m = { COLS, compare, html };
  if (node) module.exports = m;
  return m;
})();
