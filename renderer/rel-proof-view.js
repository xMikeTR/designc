/* designc desktop: the status of each arrow's retry and timeout (Slice 3a). Pure, no I/O, dual-loaded like handover-rel-proofs.js.
   An arrow that names d.exercised.by and declares d.retry or d.timeout shows: declared (nothing proved), verified in code,
   or violated. A proof goes stale, back to declared, when a file under the source element's d.code changed since its commit
   (the same freshness as every code proof: HealthStatus.detail with changedSince). */
const RelProofView = (() => {
  // m: a parsed model; ledger: derived ledger events; value(rel, name): Core.get; structural(m, rel): parent-child arrow;
  // freshFor(id): commit => false (unchanged) | true | null, as app.js freshFor; status: HealthStatus.
  function rows({ model: m, ledger, value, structural, freshFor, status: HS }) {
    const out = [];
    for (const r of m.rels) {
      if (structural(m, r) || typeof value(r, 'd.exercised.by') !== 'string' || !value(r, 'd.exercised.by')) continue;
      const from = m.label(r.src), to = m.label(r.dst), rel = { from, to };
      const declared = [['retry', value(r, 'd.retry')], ['timeout', value(r, 'd.timeout')]].filter(([, v]) => v !== null && v !== undefined);
      for (const [property, v] of declared) {
        const d = HS.detail({ claim: true, evidence: HS.fromLedger(ledger, from, property, rel), changedSince: freshFor(from) });
        out.push({ from, to, property, declared: String(v), status: d.status, label: HS.label(d.status, true), stale: d.code === 'stale' });
      }
    }
    return out;
  }
  // The Properties section's rows, as html: one per arrow. esc: the app's html escaper.
  const items = (input, esc) => rows(input).map(r => `<div class="item" data-relproof="${esc(r.from)}>${esc(r.to)}"><div class="l1"><span class="dot ${r.status === 'violated' ? 'fail' : r.status === 'verified' ? 'pass' : ''}"></span><span class="id">${esc(r.from)} → ${esc(r.to)}</span><span class="tag">${esc(r.property)}: ${esc(r.label)}</span></div><div class="l2">declared ${esc(r.declared)}${r.stale ? ' · the code changed since the last proof' : ''}</div></div>`);
  const api = { rows, items };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
