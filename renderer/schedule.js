/* designc: the small time grammars of the Play explorer, parsed. Pure, no DOM, no I/O. Dual-load: <script src="schedule.js"> before core.js, require() from tests.
     parseSchedule(s)  d.schedule  "daily 02:00" | "every 30m" | "every 2h" | "22:00-23:30" (a window it runs in) | "on demand"
                       -> {kind: 'daily', at} | {kind: 'every', every} | {kind: 'window', from, to} | {kind: 'demand'}   (minutes of the day)
     parseWindow(s)    d.active    "08:00-18:00"      -> {from, to}   (to earlier than from wraps past midnight)
     parseRange(s)     d.items     "1..5000"          -> {min, max}
     parsePeak(s)      d.peak      "x3 09:00-09:30"   -> {mult, from, to}
   Every parser throws an Error whose message says what was expected (core.js shows it as a DC000 problem).
   hhmm(n) -> "08:00", at(s) -> minutes of the day, inWindow(w, t) is t inside the window. */
const Schedule = (() => {
  const HM = '([01]?\\d|2[0-3]):([0-5]\\d)';
  const toMin = (h, m) => Number(h) * 60 + Number(m);
  const hhmm = n => { const x = ((Math.round(n) % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
  const win = (raw, what) => {
    const m = new RegExp(`^${HM}\\s*-\\s*${HM}$`).exec(String(raw).trim());
    if (!m) throw new Error(`expected ${what}`);
    const from = toMin(m[1], m[2]), to = toMin(m[3], m[4]);
    if (from === to) throw new Error(`a window from ${hhmm(from)} to ${hhmm(to)} is empty`);
    return { from, to };
  };
  const parseWindow = raw => win(raw, 'a window HH:MM-HH:MM, e.g. 08:00-18:00');
  function parseSchedule(raw) {
    const v = String(raw).trim().toLowerCase();
    if (v === 'on demand') return { kind: 'demand' };
    let m = new RegExp(`^daily\\s+${HM}$`).exec(v);
    if (m) return { kind: 'daily', at: toMin(m[1], m[2]) };
    m = /^every\s+(\d+)\s*(m|h)$/.exec(v);
    if (m) { const n = Number(m[1]) * (m[2] === 'h' ? 60 : 1); if (n < 1 || n > 1440) throw new Error('"every" must be between 1 minute and 24 hours'); return { kind: 'every', every: n }; }
    if (new RegExp(`^${HM}\\s*-\\s*${HM}$`).test(v)) return { kind: 'window', ...win(v, '') };
    throw new Error('expected "daily HH:MM", "every Nm" or "every Nh", "HH:MM-HH:MM", or "on demand"');
  }
  function parseRange(raw) {
    const m = /^(\d+)\s*\.\.\s*(\d+)$/.exec(String(raw).trim());
    if (!m) throw new Error('expected a range of items A..B, e.g. 1..5000');
    const min = Number(m[1]), max = Number(m[2]);
    if (min < 1 || max < min) throw new Error('a range A..B needs 1 <= A <= B');
    return { min, max };
  }
  function parsePeak(raw) {
    const m = new RegExp(`^x(\\d+(?:\\.\\d+)?)\\s+(.+)$`, 'i').exec(String(raw).trim());
    if (!m || !(Number(m[1]) > 0)) throw new Error('expected a multiplier and a window, e.g. x3 09:00-09:30');
    return { mult: Number(m[1]), ...win(m[2], 'a window after the multiplier, e.g. x3 09:00-09:30') };
  }
  // t (minutes of the day, may be 1440) inside window w, half open [from, to): a wrapping window covers midnight.
  const inWindow = (w, t) => { const x = ((t % 1440) + 1440) % 1440; return w.from < w.to ? x >= w.from && x < w.to : x >= w.from || x < w.to; };
  const m = { parseSchedule, parseWindow, parseRange, parsePeak, hhmm, inWindow };
  if (typeof module === 'object' && module.exports) module.exports = m;
  return m;
})();
