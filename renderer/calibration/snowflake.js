/* designc calibration: snowflake adapter. Turns ACCOUNT_USAGE.QUERY_HISTORY-like rows into a calibration file (shape: calibration/shape.js).
   Pure: rows in, file out. The caller reads the rows (slice 1b); this never touches a network or a disk. Dual-load: <script src=
   "calibration/snowflake.js"> after mapping.js, require() from tests and scripts.
   Row columns used (times in ms): QUERY_ID, QUERY_TYPE, WAREHOUSE_NAME, WAREHOUSE_SIZE, QUERY_TAG, START_TIME, TOTAL_ELAPSED_TIME,
   EXECUTION_TIME, COMPILATION_TIME, QUEUED_PROVISIONING_TIME, QUEUED_OVERLOAD_TIME, ROWS_PRODUCED, EXECUTION_STATUS.
   Only EXECUTION_STATUS SUCCESS rows count for timings; failed rows are only counted (evidence in the notes). */
const CalibrationSnowflake = (() => {
  const node = typeof module === 'object' && module.exports;
  const Map_ = node ? require('./mapping.js') : CalibrationMapping;

  // one step of size halves the query time (the slotPool rule), so XS-equivalent time = time * 2 ** step
  const SIZE_STEP = { 'X-SMALL': 0, SMALL: 1, MEDIUM: 2, LARGE: 3, 'X-LARGE': 4, '2X-LARGE': 5, '3X-LARGE': 6, '4X-LARGE': 7 };
  const stepOf = size => (size == null ? undefined : SIZE_STEP[String(size).trim().toUpperCase()]);
  const num = v => (Number.isFinite(+v) && v !== null && v !== '' ? +v : 0);
  const mean = xs => xs.reduce((t, x) => t + x, 0) / xs.length;
  const pct = (xs, p) => {   // linear interpolation between ranks
    const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo] + (s[hi] - s[lo]) * (i - lo);
  };
  const FROM_MS = { ms: 1, s: 1000, min: 60000 };   // ms per unit: the emitted unit always equals the metamodel param's unit
  const date = t => (t instanceof Date ? t.toISOString() : String(t)).slice(0, 10);
  const round = x => Math.round(x * 1e6) / 1e6;

  function unitOf(kinds, kind, param) {
    const u = kinds.def(kind).params[param].unit;
    if (!FROM_MS[u]) throw new Error(`calibration: ${kind}.${param} has unit "${u}", which the Snowflake adapter cannot convert to`);
    return u;
  }
  const entry = (ms, unit, stat, n, extra) => ({ value: round(ms / FROM_MS[unit]), unit, stat, n, ...extra });
  const spread = (xs, unit) => ({ p50: round(pct(xs, 0.5) / FROM_MS[unit]), p95: round(pct(xs, 0.95) / FROM_MS[unit]) });

  // elements: [{key, kind, props}]; kinds: RuntimeKinds table; opts.file: the source file name recorded in the output
  function calibrate(rows, elements, kinds, opts = {}) {
    const index = Map_.build(elements), out = { version: 1, source: { kind: 'snowflake', file: opts.file || '', from: '', to: '' }, elements: {}, relationships: {}, unmapped: [] };
    const dates = rows.map(r => date(r.START_TIME)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    out.source.from = dates[0] || ''; out.source.to = dates[dates.length - 1] || '';
    const ok = rows.filter(r => r.EXECUTION_STATUS === 'SUCCESS');
    const unmapped = new Set(Map_.ambiguousNotes(index));

    // warehouse elements: CALL rows (a stored procedure run, minutes long) are the job's, so they stay out of the per-query timings
    const byWh = new Map();
    for (const r of ok) {
      if (r.QUERY_TYPE === 'CALL') continue;
      const key = index.lookup('warehouse', r.WAREHOUSE_NAME);
      if (key) { if (!byWh.has(key)) byWh.set(key, []); byWh.get(key).push(r); }
    }
    for (const [key, rs] of byWh) {
      if (index.kindOf(key) !== 'snowflake') { unmapped.add(`element "${key}" claims warehouse ${rs[0].WAREHOUSE_NAME} but is not a snowflake kind`); continue; }
      const p = {}, qUnit = unitOf(kinds, 'snowflake', 'queryTime');
      const xs = rs.filter(r => stepOf(r.WAREHOUSE_SIZE) != null).map(r => num(r.EXECUTION_TIME) * 2 ** stepOf(r.WAREHOUSE_SIZE));
      if (xs.length) p.queryTime = entry(mean(xs), qUnit, 'mean', xs.length, { ...spread(xs, qUnit), normalisedTo: 'XS' });
      // callOverhead: compile + waiting for the warehouse to provision. Transfer time (the client round trip) is not in QUERY_HISTORY, so this is a floor.
      const oUnit = unitOf(kinds, 'snowflake', 'callOverhead'), ov = rs.map(r => num(r.COMPILATION_TIME) + num(r.QUEUED_PROVISIONING_TIME));
      p.callOverhead = entry(mean(ov), oUnit, 'mean', ov.length);
      const rUnit = unitOf(kinds, 'snowflake', 'resume'), rv = rs.map(r => num(r.QUEUED_PROVISIONING_TIME)).filter(x => x > 0);
      if (rv.length) p.resume = entry(mean(rv), rUnit, 'mean', rv.length);
      // Left uncalibrated on purpose: concurrency, clusters, size, autoSuspend are settings of the warehouse, not something a mean over
      // QUERY_HISTORY rows shows (they need WAREHOUSE_EVENTS_HISTORY or SHOW WAREHOUSES); workPerRow needs the per-row cost split out of
      // execution time, which needs rows-per-query variation per warehouse and is not a plain mean.
      if (Object.keys(p).length) out.elements[key] = p;
    }

    // job elements: the run of its stored procedure, p10 and p90 of the elapsed time
    const jobs = new Map();
    for (const r of ok) {
      if (r.QUERY_TYPE !== 'CALL') continue;
      const key = index.lookup('queryTag', r.QUERY_TAG);
      if (key && index.kindOf(key) === 'job') { if (!jobs.has(key)) jobs.set(key, []); jobs.get(key).push(num(r.TOTAL_ELAPSED_TIME)); }
    }
    for (const [key, ts] of jobs) {
      const lo = unitOf(kinds, 'job', 'durationMin'), hi = unitOf(kinds, 'job', 'durationMax');
      out.elements[key] = { durationMin: entry(pct(ts, 0.1), lo, 'p10', ts.length), durationMax: entry(pct(ts, 0.9), hi, 'p90', ts.length) };
    }

    // relationships: queries whose tag belongs to one element and that ran on another's warehouse.
    // callsPerRequest needs request counts from App Insights (slice 2); only the query count is recorded here.
    for (const [k, n] of Map_.relationships(rows, index)) out.relationships[k] = { queries: { value: n, n } };

    // unmapped: what the rows mention that no element claims
    for (const r of rows) {
      if (r.WAREHOUSE_NAME && !index.lookup('warehouse', r.WAREHOUSE_NAME) && !isAmbiguous(index, 'warehouse', r.WAREHOUSE_NAME)) unmapped.add(`warehouse ${String(r.WAREHOUSE_NAME).toUpperCase()}`);
      if (r.QUERY_TAG && !index.lookup('queryTag', r.QUERY_TAG) && !isAmbiguous(index, 'queryTag', r.QUERY_TAG)) unmapped.add(`query_tag ${r.QUERY_TAG}`);
    }
    out.unmapped = [...unmapped].sort();
    return out;
  }
  const isAmbiguous = (index, field, v) => index.ambiguous.some(a => a.field === field && a.value === (field === 'warehouse' ? String(v).trim().toUpperCase() : String(v).trim()));

  // The telemetry names the rows mention: [{field, value, count}] for warehouse (WAREHOUSE_NAME) and queryTag (QUERY_TAG, when not empty).
  function names(rows) {
    const seen = new Map();
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || typeof r !== 'object') continue;
      for (const [field, col] of [['warehouse', 'WAREHOUSE_NAME'], ['queryTag', 'QUERY_TAG']]) {
        const v = r[col]; if (v == null || String(v).trim() === '') continue;
        const k = `${field}\u0000${String(v).trim()}`;
        if (!seen.has(k)) seen.set(k, { field, value: String(v).trim(), count: 0 });
        seen.get(k).count++;
      }
    }
    return [...seen.values()];
  }

  const m = { calibrate, names, SIZE_STEP };
  if (node) module.exports = m;
  return m;
})();
