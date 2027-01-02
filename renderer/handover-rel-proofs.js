/* designc desktop: the retry and timeout proofs of an arrow (Slice 3a). Pure, no I/O, dual-loaded like handover-relationships.js:
   <script src="handover-rel-proofs.js"> in the renderer, require('./handover-rel-proofs.js') from core-handover.js and from tests.

   An arrow that names `d.exercised.by` (the id of an API scenario served by its source element, so running that scenario makes the call) and
   declares `d.retry` or `d.timeout` gets `property_tests` entries in handover.yaml; the Factory proves them in generated code:
     { element: <source>, property: 'retry',   operation, rel: { from, to }, retries: N }
     { element: <source>, property: 'timeout', operation, rel: { from, to }, timeout_ms: T }
   Nothing is guessed: `d.retry fixed|backoff` with no whole `d.retry.max` gives no entry (and a note), `d.retry none` is `retries: 0`,
   an arrow with no `d.exercised.by` gives nothing (its badge stays "declared"). An old Factory ignores properties it does not know. */
const HandoverRelProofs = (() => {
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const whole = v => (typeof v === 'number' && Number.isInteger(v) ? v : null);

  // The entry's numbers from the arrow's declared values: [{property, key, value}] plus a reason when a declared policy cannot be stated.
  function policies(retry, max, timeout) {
    const out = [], why = [];
    if (retry === 'none') out.push({ property: 'retry', key: 'retries', value: 0 });
    else if (retry === 'fixed' || retry === 'backoff') {
      if (whole(max) !== null && max >= 0) out.push({ property: 'retry', key: 'retries', value: max });
      else why.push(`d.retry ${retry} has no d.retry.max`);
    }
    if (whole(timeout) !== null && timeout > 0) out.push({ property: 'timeout', key: 'timeout_ms', value: timeout });
    return { out, why };
  }

  // The operation the named scenario exercises, when the source element serves it; else the reason it cannot be proved.
  function operationOf(scenarios, exercised, source) {
    const scenario = (scenarios || []).find(a => a && a.id === exercised);
    if (!scenario) return { why: `d.exercised.by names '${exercised}', which is not an API scenario of this handover` };
    const op = scenario.operation && scenario.operation.id;
    const serves = (source.interfaces || []).some(i => i.kind === 'operation' && i.role === 'serves' && i.id === op);
    return serves ? { op } : { why: `${source.id} does not serve ${op}, the operation of scenario '${exercised}'` };
  }

  // One arrow: { entries, notes }.
  function ofArrow(m, r, { elementsDoc, scenarios, value }) {
    const src = m.elements.get(r.src), dst = m.elements.get(r.dst);
    const exercised = value(r, 'd.exercised.by');
    if (!src || !dst || typeof exercised !== 'string' || !exercised) return { entries: [], notes: [] };
    const from = m.label(r.src), to = m.label(r.dst);
    const source = elementsDoc.elements.find(e => e.id === from && e.in_scope !== false);
    const label = `${from} -> ${to}`;
    const { out, why } = policies(value(r, 'd.retry'), value(r, 'd.retry.max'), value(r, 'd.timeout'));
    const where = !source ? { why: `${from} is not an in-scope element` } : !elementsDoc.elements.some(e => e.id === to) ? { why: `${to} is not an element of elements.json` } : operationOf(scenarios, exercised, source);
    if (where.why) return { entries: [], notes: [`Arrow ${label}: retry and timeout are not proved in code: ${where.why}.`] };
    const entries = out.map(p => ({ element: from, property: p.property, operation: where.op, rel: { from, to }, [p.key]: p.value }));
    return { entries, notes: why.map(w => `Arrow ${label}: retry is not proved in code: ${w}.`) };
  }

  // model: a parsed model (Core.parse); elementsDoc: the handover's elements.json document; scenarios: the scenario_tests `api` list;
  // value(rel, name): the typed value or null (Core.get); structural(model, rel): a parent-child arrow.
  function entries({ model: m, elementsDoc, scenarios, value, structural }) {
    const out = [], notes = [];
    for (const r of m.rels) {
      if (structural(m, r)) continue;
      const one = ofArrow(m, r, { elementsDoc, scenarios, value });
      out.push(...one.entries); notes.push(...one.notes);
    }
    const key = e => [e.element, e.property, e.operation, e.rel.to];
    out.sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) { const c = cmp(x[i], y[i]); if (c) return c; } return 0; });
    return { entries: out, notes: notes.sort() };
  }

  // From core-handover.js: `scn` is handoverScenarioTests' result (or null); its json text carries the `api` scenarios.
  const forHandover = ({ model, elementsDoc, scn, value, structural }) =>
    entries({ model, elementsDoc, scenarios: scn ? JSON.parse(scn.json.text).api : [], value, structural });

  const api = { entries, forHandover };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
