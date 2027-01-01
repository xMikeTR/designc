/* designc calibration: App Insights + APIM adapter. Turns a KQL export into a calibration file (shape: calibration/shape.js).
   Pure: the parsed export in, file out; the caller reads the file (calibration-io.js). Dual-load: <script src="calibration/appinsights.js"> after
   mapping.js, require() from tests and scripts.

   Input { requests, dependencies, gatewayLogs } (any table may be missing), columns as App Insights / Log Analytics export them (times in ms):
     requests      id, operation_Id, operation_ParentId, timestamp, name, duration, resultCode, success, cloud_RoleName
     dependencies  id, operation_Id, operation_ParentId (the caller request id), timestamp, duration, type, target, name, success, resultCode, cloud_RoleName (the caller)
     gatewayLogs   TimeGenerated, ApiId, OperationId, CorrelationId, ResponseCode, BackendResponseCode, TotalTime, BackendTime, IsRequestSuccess

   Not calibrated, on purpose:
     capacity   observed throughput is a lower bound on what a service can take, not its capacity.
     rateLimit  a rate limit is a setting of the gateway, not something traffic shows. The share of 429 answers goes in `evidence` instead. */
const CalibrationAppInsights = (() => {
  const node = typeof module === 'object' && module.exports;
  const Map_ = node ? require('./mapping.js') : CalibrationMapping;

  const arr = x => (Array.isArray(x) ? x : []);
  const isNum = v => v !== null && v !== '' && v !== undefined && Number.isFinite(+v);
  const num = v => (isNum(v) ? +v : 0);
  const mean = xs => xs.reduce((t, x) => t + x, 0) / xs.length;
  const pct = (xs, p) => {   // linear interpolation between ranks
    const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo] + (s[hi] - s[lo]) * (i - lo);
  };
  const round = x => Math.round(x * 1e6) / 1e6;
  const ms = t => Date.parse(t);
  const ok = r => !(r.success === false || /^false$/i.test(String(r.success)));   // a missing flag counts as success
  const code = v => (isNum(v) ? +v : NaN);

  // The length of the union of intervals [a, b] (sorted sweep), so parallel calls are not subtracted twice.
  function unionLength(iv) {
    const s = iv.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
    let total = 0, start = null, end = null;
    for (const [a, b] of s) {
      if (end === null || a > end) { if (end !== null) total += end - start; start = a; end = b; } else if (b > end) end = b;
    }
    return end === null ? 0 : total + (end - start);
  }

  // A request's own time: its duration minus the union of its child dependency intervals, clipped to the request's own interval. Clamped at 0.
  function ownTime(req, kids) {
    const t0 = ms(req.timestamp), d = num(req.duration);
    if (!Number.isFinite(t0)) return Math.max(0, d);
    const t1 = t0 + d;
    const iv = kids.map(k => [Math.max(t0, ms(k.timestamp)), Math.min(t1, ms(k.timestamp) + num(k.duration))]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
    return Math.max(0, d - unionLength(iv));
  }

  const hasParams = (kinds, kind, ...ps) => kinds.has(kind) && ps.every(p => kinds.def(kind).params[p]);
  const unitOf = (kinds, kind, p) => kinds.def(kind).params[p].unit;

  // What the element's requests say about the service as a whole (not its own time): mean duration of the successful ones, the share that failed
  // (success false or resultCode >= 500), and the request rate over the window they span (omitted under 1 s or with an unparseable timestamp).
  // The backtest (backtest.js) compares the model's run of the design with these.
  function endToEndEvidence(rs, unit) {
    const good = rs.filter(ok).map(r => num(r.duration)), ev = {};
    if (good.length) ev.endToEnd = { value: round(mean(good)), unit, n: good.length };
    const bad = rs.filter(r => !ok(r) || code(r.resultCode) >= 500).length;
    ev.failed = { value: round(100 * bad / rs.length), unit: '%', n: rs.length };
    const ts = rs.map(r => ms(r.timestamp)), span = (ts.reduce((a, b) => Math.max(a, b), -Infinity) - ts.reduce((a, b) => Math.min(a, b), Infinity)) / 1000;   // reduce, not spread: an export can hold 100k rows
    if (ts.every(Number.isFinite) && span >= 1) ev.rps = { value: round(rs.length / span), unit: 'req/s', n: rs.length };
    return ev;
  }

  // The table-level core, shared with other sources that normalise to these tables (newrelic.js).
  // elements: [{key, kind, props}]; kinds: RuntimeKinds table; opts: {file, relations: [{from, to}] the model's relationships by element id, sourceKind}
  function calibrateTables(data, elements, kinds, opts = {}) {
    const d = data && typeof data === 'object' ? data : {};
    const reqs = arr(d.requests), deps = arr(d.dependencies), gw = arr(d.gatewayLogs);
    const index = Map_.build(elements);
    const out = { version: 1, source: { kind: opts.sourceKind || 'appinsights', file: opts.file || '', from: '', to: '' }, elements: {}, relationships: {}, evidence: {}, unmapped: [] };
    const unmapped = new Set(Map_.ambiguousNotes(index));

    const stamps = [...reqs.map(r => r.timestamp), ...deps.map(r => r.timestamp), ...gw.map(r => r.TimeGenerated)].map(t => String(t == null ? '' : t).slice(0, 10)).filter(t => /^\d{4}-\d{2}-\d{2}$/.test(t)).sort();
    out.source.from = stamps[0] || ''; out.source.to = stamps[stamps.length - 1] || '';

    const amb = (field, v) => index.ambiguous.some(a => a.field === field && a.value === String(v).trim());
    const svc = role => index.lookup('service', role);
    const kidsOf = new Map();
    for (const k of deps) if (k.operation_ParentId) { if (!kidsOf.has(k.operation_ParentId)) kidsOf.set(k.operation_ParentId, []); kidsOf.get(k.operation_ParentId).push(k); }

    // services: own latency (successful requests) and errors
    const byEl = new Map(), reqCount = new Map();
    for (const r of reqs) {
      const key = svc(r.cloud_RoleName);
      if (!key) { if (r.cloud_RoleName && !amb('service', r.cloud_RoleName)) unmapped.add(`service ${r.cloud_RoleName}`); continue; }
      if (!byEl.has(key)) byEl.set(key, []);
      byEl.get(key).push(r); reqCount.set(key, (reqCount.get(key) || 0) + 1);
    }
    for (const [key, rs] of byEl) {
      const kind = index.kindOf(key);
      if (!hasParams(kinds, kind, 'latency', 'errors')) { unmapped.add(`element "${key}" claims service ${rs[0].cloud_RoleName} but kind ${kind} has no latency and errors`); continue; }
      const p = {}, own = rs.filter(ok).map(r => ownTime(r, kidsOf.get(r.id) || []));
      if (own.length) p.latency = { value: round(mean(own)), unit: unitOf(kinds, kind, 'latency'), stat: 'mean', n: own.length, p50: round(pct(own, 0.5)), p95: round(pct(own, 0.95)) };
      // errors: the element's OWN failures, like latency is its own time. resultCode >= 500 only: a 4xx is the caller's error (bad input, no auth).
      // A 5xx with a failed child dependency is left out: the engine already passes a callee's failures up the chain (engine.js walk), so
      // counting them here would count them twice.
      const bad = rs.filter(r => code(r.resultCode) >= 500 && !(kidsOf.get(r.id) || []).some(k => !ok(k) || code(k.resultCode) >= 500)).length;
      p.errors = { value: round(100 * bad / rs.length), unit: unitOf(kinds, kind, 'errors'), stat: 'rate', n: rs.length };
      out.elements[key] = p;
      out.evidence[key] = endToEndEvidence(rs, 'ms');
    }

    // gateway (apim): own latency = TotalTime - BackendTime, errors the gateway itself answered with 5xx, the 429 share as evidence
    const byApi = new Map();
    for (const r of gw) {
      const key = index.lookup('api', r.ApiId);
      if (!key) { if (r.ApiId && !amb('api', r.ApiId)) unmapped.add(`apim api ${r.ApiId}`); continue; }
      if (!byApi.has(key)) byApi.set(key, []);
      byApi.get(key).push(r);
    }
    for (const [key, rs] of byApi) {
      const kind = index.kindOf(key);
      if (!hasParams(kinds, kind, 'latency', 'errors')) { unmapped.add(`element "${key}" claims apim api ${rs[0].ApiId} but kind ${kind} has no latency and errors`); continue; }
      const p = {}, own = rs.filter(r => isNum(r.BackendTime) && isNum(r.TotalTime)).map(r => Math.max(0, +r.TotalTime - +r.BackendTime));
      if (own.length) p.latency = { value: round(mean(own)), unit: unitOf(kinds, kind, 'latency'), stat: 'mean', n: own.length, p50: round(pct(own, 0.5)), p95: round(pct(own, 0.95)) };
      // the gateway's own failures: a 5xx it answered itself (no backend answer). A 5xx passed through from the backend is the backend's.
      const own5xx = rs.filter(r => code(r.ResponseCode) >= 500 && !(code(r.BackendResponseCode) > 0)).length;
      p.errors = { value: round(100 * own5xx / rs.length), unit: unitOf(kinds, kind, 'errors'), stat: 'rate', n: rs.length };
      out.elements[key] = p;
      // rateLimit is a setting, not a measurement: the 429 share is evidence (shape.js `evidence`), never merged into params
      const throttled = rs.filter(r => code(r.ResponseCode) === 429).length;
      (out.evidence[key] ||= {}).throttled = { value: round(100 * throttled / rs.length), unit: '%', n: rs.length };
    }

    // relationships, derived from both ends
    const rels = opts.relations || [], snowTo = new Map();   // caller -> the snowflake-kind elements it has a relationship to
    for (const r of rels) if (index.kindOf(r.to) === 'snowflake') { if (!snowTo.has(r.from)) snowTo.set(r.from, new Set()); snowTo.get(r.from).add(r.to); }
    const childOf = new Map(reqs.filter(r => r.operation_ParentId).map(r => [r.operation_ParentId, r]));
    const calls = new Map();
    for (const dep of deps) {
      const a = svc(dep.cloud_RoleName);
      if (!a) { if (dep.cloud_RoleName && !amb('service', dep.cloud_RoleName)) unmapped.add(`service ${dep.cloud_RoleName}`); continue; }
      const what = `dependency ${dep.type || '?'} ${dep.target || dep.name || '?'} from ${a}`;
      let b;
      const child = dep.id ? childOf.get(dep.id) : null;
      if (child) { b = svc(child.cloud_RoleName); if (!b) { unmapped.add(`${what}: callee ${child.cloud_RoleName} has no element`); continue; } }
      else if (String(dep.type).toLowerCase() === 'snowflake' || /snowflakecomputing/i.test(String(dep.target))) {
        const c = [...(snowTo.get(a) || [])];
        if (c.length === 1) b = c[0]; else { unmapped.add(c.length ? `${what}: ambiguous, ${a} has ${c.length} snowflake relationships` : `${what}: no element`); continue; }
      } else { unmapped.add(`${what}: no element`); continue; }
      if (b === a) continue;
      const k = `${a} -> ${b}`; calls.set(k, (calls.get(k) || 0) + 1);
    }
    for (const [k, n] of calls) { const a = k.split(' -> ')[0], total = reqCount.get(a) || 0; if (total) out.relationships[k] = { callsPerRequest: { value: round(n / total), n: total } }; }

    // gateway -> service: a gateway row's CorrelationId is the operation_Id of the request it forwarded (an entry request: not called by a dependency)
    const depIds = new Set(deps.map(x => x.id).filter(Boolean)), entry = new Map();
    for (const r of reqs) if (!depIds.has(r.operation_ParentId)) { if (!entry.has(r.operation_Id)) entry.set(r.operation_Id, []); entry.get(r.operation_Id).push(r); }
    for (const [key, rs] of byApi) {
      const hit = new Map();
      for (const r of rs) for (const b of new Set((entry.get(r.CorrelationId) || []).map(q => svc(q.cloud_RoleName)).filter(Boolean))) if (b !== key) hit.set(b, (hit.get(b) || 0) + 1);
      for (const [b, n] of hit) out.relationships[`${key} -> ${b}`] = { callsPerRequest: { value: round(n / rs.length), n: rs.length } };
    }

    if (!Object.keys(out.evidence).length) delete out.evidence;
    out.unmapped = [...unmapped].sort();
    return out;
  }

  const calibrate = (data, elements, kinds, opts = {}) => calibrateTables(data, elements, kinds, { ...opts, sourceKind: 'appinsights' });

  // The telemetry names the tables mention: [{field, value, count}] for service (cloud_RoleName of requests and dependencies) and api (gatewayLogs ApiId).
  function names(data) {
    const d = data && typeof data === 'object' ? data : {}, seen = new Map();
    const add = (field, v) => {
      if (v == null || String(v).trim() === '') return;
      const k = `${field}\u0000${String(v).trim()}`;
      if (!seen.has(k)) seen.set(k, { field, value: String(v).trim(), count: 0 });
      seen.get(k).count++;
    };
    for (const r of [...arr(d.requests), ...arr(d.dependencies)]) if (r) add('service', r.cloud_RoleName);
    for (const r of arr(d.gatewayLogs)) if (r) add('api', r.ApiId);
    return [...seen.values()];
  }

  const m = { calibrate, calibrateTables, names, unionLength, ownTime, endToEndEvidence };
  if (node) module.exports = m;
  return m;
})();
