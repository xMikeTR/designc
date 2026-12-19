/* designc desktop: what PObserve checks, as data. Pure, no I/O, no dependencies, never throws.
   Dual-load like renderer/prun.js: <script src="pobserve.js"> after pmodel.js in the renderer, require('./renderer/pobserve.js')
   from core-handover.js and tests. Nothing here runs PObserve (the Factory does, see docs/p-conformance.md): it says WHICH spec monitors
   the logs of the built code must satisfy, which P events each element's code must log, how the Factory reports an outcome to the
   ledger, and how Build shows those outcomes.

   vocabulary(files) -> event names announced in behaviour/*.p (the same list elements.json `events` holds)
   mapping(model) -> [{element, machines}] from the `d.p.machine` element property ("A, B"); [] when no element declares it
   select({files, vocabulary, exclude, mapping, inScope}) -> [{spec, events, elements}] sorted by spec: the handover.yaml `pobserve` list
   contract({files, vocabulary, mapping, inScope}) -> {events, rows:[{element, events:[{event, specs}]}], unmapped:[{event, specs}], mapped}
   checkFields({spec, handover, run, exitCode, ...}) -> the fields of the ledger `check` event for one PObserve run of one spec
   verdict(exitCode) -> 'pass' | 'violation' | 'malformed' | 'error'
   latest(ledger, expected) -> [{handover, run, ts, specs:[{spec, outcome, verdict, ...}], missing:[spec]}], newest first
   blockHtml(ledger, {esc, expected, ago}) -> the Build block ('' when no PObserve result exists) */
const PObserve = (() => {
  const PM = typeof require === 'function' && typeof module === 'object' ? require('./pmodel.js') : PModel;
  const SUBJECT = 'pobserve/';
  const str = v => (typeof v === 'string' ? v : '');
  const names = list => (Array.isArray(list) ? list.map(x => String(x).trim()).filter(Boolean) : []);
  const uniq = a => [...new Set(a)];
  const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // Same rule as handoverElements: every `announce X` in a .p file, files in path order. Not blanked: it has to equal that list.
  function vocabulary(files) {
    try {
      return uniq([...(Array.isArray(files) ? files : [])].filter(f => f && /\.p$/.test(f.path || '')).sort((a, b) => byName(a.path, b.path))
        .flatMap(f => [...String(f.text == null ? '' : f.text).matchAll(/\bannounce\s+(\w+)/g)].map(x => x[1])));
    } catch { return []; }
  }
  // model is a parsed model (core's parse(): elements with props, label(id)).
  function mapping(model) {
    try {
      if (!model || !model.elements) return [];
      const out = [];
      for (const e of model.elements.values()) {
        const v = e.props && e.props['d.p.machine'];
        const machines = v == null ? [] : uniq(String(v).split(',').map(s => s.trim()).filter(Boolean));
        if (machines.length) out.push({ element: model.label(e.id), machines });
      }
      return out.sort((a, b) => byName(a.element, b.element));
    } catch { return []; }
  }
  // designc.json p.pobserve.exclude: spec names left out of the list.
  const exclusions = cfg => names(cfg && cfg.p && cfg.p.pobserve && cfg.p.pobserve.exclude);

  // spec -> {events (observed, in the vocabulary), elements}. inScope: element ids of an item handover, or null.
  function select({ files = [], vocabulary: vocab = null, exclude = [], mapping: map = [], inScope = null } = {}) {
    try {
      const vocab2 = new Set(vocab || vocabulary(files)), skip = new Set(names(exclude));
      const machines = new Map(); // machine -> events it announces
      for (const m of PM.machineAnnounces(files)) machines.set(m.name, uniq([...(machines.get(m.name) || []), ...m.announces]));
      const bySpec = new Map();
      for (const s of PM.specObserves(files)) {
        if (skip.has(s.name)) continue;
        const events = s.observes.filter(e => vocab2.has(e));
        if (!events.length) continue;
        const prev = bySpec.get(s.name);
        bySpec.set(s.name, uniq([...(prev || []), ...events]));
      }
      const out = [];
      for (const [spec, events] of [...bySpec].sort((a, b) => byName(a[0], b[0]))) {
        const all = map.filter(m => m.machines.some(n => (machines.get(n) || []).some(e => events.includes(e)))).map(m => m.element);
        const scoped = inScope ? all.filter(e => inScope.includes(e)) : all;
        if (inScope && all.length && !scoped.length) continue; // every element that logs these events is outside this item
        out.push({ spec, events: events.slice().sort(byName), elements: scoped.sort(byName) });
      }
      return out;
    } catch { return []; }
  }

  // The logging contract, for the Design view: which events each mapped element's code must log, and for which specs.
  function contract({ files = [], vocabulary: vocab = null, exclude = [], mapping: map = [], inScope = null } = {}) {
    try {
      const events = vocab || vocabulary(files), specs = select({ files, vocabulary: events, exclude, mapping: [] });
      const specsOf = e => specs.filter(s => s.events.includes(e)).map(s => s.spec);
      const machines = new Map();
      for (const m of PM.machineAnnounces(files)) machines.set(m.name, uniq([...(machines.get(m.name) || []), ...m.announces]));
      const rows = [], covered = new Set();
      for (const m of map) {
        if (inScope && !inScope.includes(m.element)) continue;
        const ev = uniq(m.machines.flatMap(n => machines.get(n) || [])).filter(e => events.includes(e));
        ev.forEach(e => covered.add(e));
        if (ev.length) rows.push({ element: m.element, machines: m.machines, events: ev.map(event => ({ event, specs: specsOf(event) })) });
      }
      return { events, mapped: map.length > 0, rows, unmapped: events.filter(e => !covered.has(e)).map(event => ({ event, specs: specsOf(event) })) };
    } catch { return { events: [], mapped: false, rows: [], unmapped: [] }; }
  }

  // ---- the outcome: what the Factory writes, and what Build reads. One `check` event per spec per run; exit codes are pobserve-check's.
  const verdict = code => (code === 0 ? 'pass' : code === 2 ? 'violation' : code === 4 ? 'malformed' : 'error');
  const WHY = { violation: 'the logs break the spec', malformed: 'an event line in the logs is malformed', error: 'pobserve-check could not run' };
  // handover: the handover id; run: the run id; command: what was run. The payload is flat, as the Factory's projector writes it: run_id, spec, handover, verdict and optional details.
  function checkFields({ spec, handover, run, exitCode, ms, command, logs, events, keys, detail } = {}) {
    const code = Number.isInteger(exitCode) ? exitCode : 1, v = verdict(code);
    const p = { spec, handover, ...(run ? { run_id: run } : {}), verdict: v, ...(logs ? { logs } : {}), ...(Number.isInteger(events) ? { events } : {}), ...(Number.isInteger(keys) ? { keys } : {}), ...(detail ? { detail: String(detail).slice(0, 500) } : {}) };
    return {
      kind: 'check', criterion: SUBJECT + spec, check: command || `pobserve-check ${spec}`, outcome: v === 'pass' ? 'pass' : 'fail', source: 'pipeline',
      exit_code: code, ...(Number.isFinite(ms) ? { ms } : {}), ...(v === 'pass' ? {} : { reason: `${v}: ${WHY[v]}` }),
      payload: p,
    };
  }
  const isPObserve = e => !!e && e.kind === 'check' && typeof e.criterion === 'string' && e.criterion.startsWith(SUBJECT);
  // expected: {handoverId: [spec names]} (the handovers' `pobserve` lists), so Build can say a listed spec has no result yet.
  function latest(ledger, expected = {}) {
    const rows = new Map();
    for (const e of Array.isArray(ledger) ? ledger : []) {
      if (!isPObserve(e)) continue;
      const p = e.payload || {}, spec = e.criterion.slice(SUBJECT.length);
      const handover = str(p.handover) || '(unknown)', run = str(p.run_id) || str(e.run_id) || '';
      const k = `${handover}\0${run}`, row = rows.get(k) || { handover, run, ts: 0, byspec: new Map() };
      const prev = row.byspec.get(spec);
      if (!prev || (e._ts || 0) >= (prev.ts || 0)) row.byspec.set(spec, { spec, outcome: e.outcome, verdict: p.verdict || verdict(e.exit_code), exit_code: e.exit_code, ts: e._ts || 0, logs: str(p.logs), events: p.events == null ? null : p.events, keys: p.keys == null ? null : p.keys, reason: e.reason || '' });
      row.ts = Math.max(row.ts, e._ts || 0);
      rows.set(k, row);
    }
    return [...rows.values()].sort((a, b) => b.ts - a.ts || byName(a.handover, b.handover)).map(r => {
      const specs = [...r.byspec.values()].sort((a, b) => byName(a.spec, b.spec));
      const want = names(expected && expected[r.handover]);
      return { handover: r.handover, run: r.run, ts: r.ts, specs, missing: want.filter(s => !r.byspec.has(s)) };
    });
  }
  const LABEL = { pass: 'conforms', violation: 'violated', malformed: 'bad log line', error: 'could not run' };
  function blockHtml(ledger, { esc = s => String(s), expected = {}, ago = null } = {}) {
    try {
      const rows = latest(ledger, expected);
      if (!rows.length) return '';
      const body = rows.map(r => `<tr><td><span class="id">${esc(r.handover)}</span></td><td>${esc(r.run || '')}</td><td>${r.specs.map(s => `<span class="tag ${s.outcome === 'pass' ? 'pass' : 'fail'}" title="${esc(s.reason || (s.logs ? `logs: ${s.logs}` : ''))}">${esc(s.spec)}: ${esc(LABEL[s.verdict] || s.verdict)}</span>`).join(' ')}${r.missing.length ? ` <span class="tag" title="Listed in the handover's pobserve, no result yet">${esc(r.missing.join(', '))}: no result yet</span>` : ''}</td><td>${ago && r.ts ? esc(ago(r.ts)) : ''}</td></tr>`).join('');
      return `<div class="block"><h3>Runtime conformance (PObserve)</h3><div class="tw2"><table class="t"><tr><th>Handover</th><th>Run</th><th>Spec monitors against the logs</th><th>When</th></tr>${body}</table></div></div>`;
    } catch { return ''; }
  }
  return { SUBJECT, vocabulary, mapping, exclusions, select, contract, verdict, checkFields, isPObserve, latest, blockHtml };
})();
if (typeof module === 'object' && module.exports) module.exports = PObserve;
