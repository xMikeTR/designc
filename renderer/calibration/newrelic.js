/* designc calibration: New Relic adapter. Turns an NRQL export of Span events into a calibration file (shape: calibration/shape.js).
   It does NOT repeat the App Insights rules: it normalises spans to the App Insights request/dependency columns and hands them to
   CalibrationAppInsights.calibrateTables, so own latency, own errors, callsPerRequest and relationship derivation are one implementation.
   Pure; dual-load: <script src="calibration/newrelic.js"> after appinsights.js, require() from tests and scripts.

   Input (`SELECT * FROM Span ...` as JSON), any of: a bare array of spans, {spans: [...]}, or the NerdGraph/NRQL shape {results: [{events: [...]}]}.
   Span attributes used (first present wins):
     id | guid; trace.id | traceId; parent.id | parentId; timestamp (epoch ms); duration.ms, else duration in SECONDS (New Relic agent spans);
     name; span.kind (server|client|internal|producer|consumer), else nr.entryPoint true => server; category (http|datastore|generic);
     service.name | appName | entity.name; http.statusCode | http.response.status_code | response.status; error true | otel.status_code 'ERROR';
     db.system; peer.hostname | server.address | http.url.
   Mapping: server spans are requests (cloud_RoleName = service). Client spans (span.kind client, or category http/datastore when span.kind is absent)
   are dependencies of their nearest SERVER ancestor in the trace (internal spans are walked through). A server span whose parent.id is a client span
   is that dependency's child request. success is false on error or status >= 400, as App Insights marks it.
   No gateway logs come from New Relic: APIM stays an App Insights source. Client spans with no server ancestor are skipped and noted. */
const CalibrationNewRelic = (() => {
  const node = typeof module === 'object' && module.exports;
  const AppI = node ? require('./appinsights.js') : CalibrationAppInsights;

  const first = (o, ...keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
  const isNum = v => v !== undefined && v !== null && v !== '' && Number.isFinite(+v);

  // The array of spans in any of the three accepted shapes, or null.
  function spansOf(j) {
    if (Array.isArray(j)) return j;
    if (j && typeof j === 'object') {
      if (Array.isArray(j.spans)) return j.spans;
      if (Array.isArray(j.results)) return j.results.flatMap(r => (r && Array.isArray(r.events) ? r.events : []));
    }
    return null;
  }

  const kindOf = s => {
    const k = String(first(s, 'span.kind') || '').toLowerCase();
    if (k) return k;
    if (s['nr.entryPoint'] === true || /^true$/i.test(String(s['nr.entryPoint']))) return 'server';
    return /^(http|datastore)$/i.test(String(s.category)) ? 'client' : 'internal';
  };
  const isError = s => s.error === true || /^true$/i.test(String(s.error)) || /^error$/i.test(String(s['otel.status_code']));
  const statusOf = s => { const v = first(s, 'http.statusCode', 'http.response.status_code', 'response.status'); return isNum(v) ? +v : NaN; };
  const serviceOf = s => first(s, 'service.name', 'appName', 'entity.name');
  const durMs = s => (isNum(s['duration.ms']) ? +s['duration.ms'] : isNum(s.duration) ? +s.duration * 1000 : 0);
  const iso = t => { const n = isNum(t) ? +t : Date.parse(t); return Number.isFinite(n) ? new Date(n).toISOString() : ''; };
  const okOf = s => !(isError(s) || statusOf(s) >= 400);

  // spans -> {requests, dependencies, skipped} in the App Insights column form
  function normalise(input) {
    const spans = (spansOf(input) || []).filter(s => s && typeof s === 'object');
    const idOf = s => first(s, 'id', 'guid'), byId = new Map();
    for (const s of spans) if (idOf(s) !== undefined) byId.set(String(idOf(s)), s);
    const parentOf = s => { const p = first(s, 'parent.id', 'parentId'); return p === undefined ? undefined : byId.get(String(p)); };
    const trace = s => first(s, 'trace.id', 'traceId');
    const requests = [], dependencies = []; let skipped = 0;
    const common = s => ({ id: idOf(s), operation_Id: trace(s), timestamp: iso(s.timestamp), duration: durMs(s), success: okOf(s), resultCode: isNum(statusOf(s)) ? String(statusOf(s)) : '' });
    for (const s of spans) {
      const k = kindOf(s);
      if (k === 'server') {
        const p = first(s, 'parent.id', 'parentId');
        requests.push({ ...common(s), operation_ParentId: p === undefined ? '' : p, name: s.name, cloud_RoleName: serviceOf(s) });
      } else if (k === 'client') {
        let a = parentOf(s), hops = 0;   // nearest server ancestor; the hop cap stops a cyclic export
        while (a && kindOf(a) !== 'server' && hops++ < 1000) a = parentOf(a);
        if (!a || kindOf(a) !== 'server') { skipped++; continue; }
        const db = String(s['db.system'] || '').toLowerCase();
        dependencies.push({ ...common(s), operation_ParentId: idOf(a), name: s.name, type: db === 'snowflake' ? 'snowflake' : (s.category || 'HTTP'), target: first(s, 'peer.hostname', 'server.address', 'http.url') || '', cloud_RoleName: serviceOf(a) });
      }
    }
    return { requests, dependencies, skipped };
  }

  function calibrate(data, elements, kinds, opts = {}) {
    const n = normalise(data);
    const out = AppI.calibrateTables({ requests: n.requests, dependencies: n.dependencies }, elements, kinds, { ...opts, sourceKind: 'newrelic' });
    if (n.skipped) out.unmapped = [...out.unmapped, `${n.skipped} client spans with no server span`].sort();
    return out;
  }

  // The service names the spans mention (the App Insights cloud_RoleName of the normalised requests and dependencies).
  const names = input => { const n = normalise(input); return AppI.names({ requests: n.requests, dependencies: n.dependencies }); };

  const m = { calibrate, normalise, spansOf, names };
  if (node) module.exports = m;
  return m;
})();
