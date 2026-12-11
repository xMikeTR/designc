/* designc: the parity scorecard (P1, plans/lead-time.md). Are we at least at parity with the legacy app, or beyond?
   Pure and dual-loaded like parity-qa.js, after it: a classic script in the renderer, require() from Node.
   It inventories the legacy UI (each screen, then its named controls) from the extracted legacy UI graph and puts each
   item in one bucket:
     matched  a passing parity scenario or a passing feature journey covers it (latest result of each)
     missing  nothing proves it (a scenario that fails, or none, is named in the reason)
     dropped  a bound or proposed business decision names it: `drops: [<item key>]`, or the existing `removes: [{role, name, screen?}]`
     beyond   only in the new system: a new-graph screen or control with no legacy counterpart
   Screens and flows only: never values, never the API. Advisory: not a gate input, not a ledger row, never written.
   Item keys: a screen is its name (`tags`); a control is `<screen>/<role> "<name>"`, the role the source shows, else
   `<tag>` (`tags/<KitButton> "Add tag"`), so a key does not change when a recording later gives the role. */
const ParityScore = (() => {
  const QA = typeof ParityQa !== 'undefined' ? ParityQa : require('./parity-qa.js');
  const P = typeof Parity !== 'undefined' ? Parity : require('./parity.js');

  const BUCKETS = ['matched', 'missing', 'dropped', 'beyond'];
  // A decision that has not been rejected: a minted or checked one is a proposal, a bound one is agreed.
  const LIVE = new Set(['minted', 'checked', 'bound']);
  const list = v => (Array.isArray(v) ? v : []);
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const nameKey = s => P.volatile(clean(s)).toLowerCase();
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

  const controlKey = (screen, c) => `${screen}/${c.role || `<${c.tag || 'control'}>`} "${clean(c.name)}"`;

  // The legacy items: [{key, kind: 'screen'|'control', screen, role, name, at: ['file:line'...], controls?}] and how many controls had no
  // literal name (a t() key or an expression: nothing to prove or drop by name, so not inventoried).
  function inventory(graph) {
    const items = [];
    let unnamed = 0;
    for (const s of list(graph && graph.screens)) {
      items.push({ key: s.name, kind: 'screen', screen: s.name, role: null, name: s.name, at: list(s.roots).slice(0, 3) });
      const seen = new Map();
      for (const c of list(graph.controls).filter(x => x.screen === s.name)) {
        if (c.name == null || !clean(c.name)) { unnamed++; continue; }
        const key = controlKey(s.name, c);
        const at = `${c.file}:${c.line}`;
        if (seen.has(key)) { seen.get(key).at.push(at); seen.get(key).ids.push(c.id); continue; }
        const it = { key, kind: 'control', screen: s.name, role: c.role || null, name: clean(c.name), tag: c.tag || null, at: [at], ids: [c.id] };
        seen.set(key, it);
        items.push(it);
      }
    }
    return { items, unnamed };
  }

  const latest = (events, kind, field) => {
    const out = new Map();
    for (const e of list(events)) if (e && e.kind === kind && e[field] != null) out.set(String(e[field]), e);
    return out;
  };

  // A feature step as {role, name}: click, fill and select name the control.
  const stepLoc = st => {
    if (!isObj(st)) return null;
    for (const a of ['click', 'fill', 'select']) if (isObj(st[a]) && typeof st[a].role === 'string') return { role: st[a].role, name: clean(st[a].name) };
    return null;
  };

  // What proves each item. proofs: Map key -> [{kind: 'scenario'|'journey', id, ...}] from passing results only.
  // failing: Map key -> [scenario ids] that cover an item but do not pass (for the reason).
  function proofs({ legacyGraph, scenarios, baselines, results, features }) {
    const parity = latest(results, 'parity_result', 'scenario');
    const featureRes = latest(results, 'feature_result', 'feature');
    const inv = inventory(legacyGraph);
    const proved = new Map(), failing = new Map();
    const add = (m, key, p) => { m.set(key, [...(m.get(key) || []), p]); };

    for (const sc of list(scenarios)) {
      if (!sc || !sc.screen || !baselines || !baselines[sc.id]) continue;
      const res = parity.get(String(sc.id));
      const pass = !!res && res.outcome === 'pass';
      const bucketMap = pass ? proved : failing;
      const p = { kind: 'scenario', id: String(sc.id), outcome: res ? res.outcome : null };
      const rows = QA.behaviour(baselines[sc.id], sc);
      if (!rows.length) continue;
      if (inv.items.some(i => i.kind === 'screen' && i.key === sc.screen)) add(bucketMap, sc.screen, p);
      const code = QA.fromCode(legacyGraph, sc.screen, rows);
      if (!code) continue;
      for (const c of code.controls) {
        if (c.join !== 'role' && c.join !== 'name') continue;
        const it = inv.items.find(i => i.kind === 'control' && i.screen === sc.screen && i.ids && i.ids.includes(c.id));
        if (it && !(bucketMap.get(it.key) || []).some(x => x.id === p.id)) add(bucketMap, it.key, p);
      }
    }

    for (const f of list(features)) {
      const rec = f && (f.record || f);
      if (!isObj(rec) || typeof rec.id !== 'string') continue;
      const fr = featureRes.get(rec.id);
      if (!fr) continue;
      const screens = list(rec.screens).filter(s => typeof s === 'string');
      for (const j of list(rec.journeys)) {
        if (!isObj(j)) continue;
        const rows = list(fr.journeys).filter(x => x && x.journey === j.id);
        const pass = rows.length > 0 && rows.every(x => x.outcome === 'pass');
        if (!pass) continue;
        const p = { kind: 'journey', id: `${rec.id}/${j.id}`, feature: rec.id, journey: j.id };
        const locs = [...list(j.steps).map(stepLoc).filter(Boolean), ...list(j.proves && j.proves.ui && j.proves.ui.contains).filter(l => isObj(l) && typeof l.role === 'string').map(l => ({ role: l.role, name: clean(l.name) }))];
        for (const s of screens) {
          if (inv.items.some(i => i.kind === 'screen' && i.key === s)) add(proved, s, p);
          for (const it of inv.items.filter(i => i.kind === 'control' && i.screen === s)) {
            if (locs.some(l => nameKey(l.name) === nameKey(it.name) && (!it.role || it.role === l.role)) && !(proved.get(it.key) || []).some(x => x.id === p.id)) add(proved, it.key, p);
          }
        }
      }
    }
    return { inv, proved, failing };
  }

  // A decision's reach over the legacy items: {key -> decision} for `drops` keys and `removes` locators. A dropped screen drops its
  // controls. Superseded and retired decisions are ignored. Business decisions only.
  function dropsOf(decisions, items) {
    const out = new Map();
    for (const d of list(decisions)) {
      if (!isObj(d) || d.kind !== 'business' || !LIVE.has(d.status || 'minted')) continue;
      const by = { id: String(d.id), status: d.status || 'minted', proposed: (d.status || 'minted') !== 'bound' };
      const mark = (key, why) => { if (!out.has(key) || (out.get(key).proposed && !by.proposed)) out.set(key, { ...by, why }); };
      for (const k of list(d.drops)) if (typeof k === 'string') {
        const key = clean(k);
        if (items.some(i => i.key === key)) mark(key, 'drops');
      }
      for (const r of list(d.removes)) if (isObj(r) && typeof r.role === 'string') {
        for (const it of items) if (it.kind === 'control' && (!r.screen || r.screen === it.screen) && nameKey(it.name) === nameKey(r.name) && (!it.role || it.role === r.role)) mark(it.key, 'removes');
      }
    }
    for (const it of items) if (it.kind === 'control' && !out.has(it.key) && out.has(it.screen)) out.set(it.key, { ...out.get(it.screen), why: `screen ${it.screen} is dropped` });
    return out;
  }

  // Only in the new system: screens of nextGraph the legacy graph lacks, and the named controls the legacy screen of the same name lacks
  // (matched by name; the role the source shows may differ between frameworks).
  function beyond(legacyGraph, nextGraph) {
    if (!nextGraph) return [];
    const out = [];
    const legacyScreens = new Set(list(legacyGraph && legacyGraph.screens).map(s => s.name));
    for (const s of list(nextGraph.screens)) {
      if (!legacyScreens.has(s.name)) out.push({ key: s.name, kind: 'screen', screen: s.name, role: null, name: s.name, at: list(s.roots).slice(0, 3), bucket: 'beyond', proof: [], reason: `screen ${s.name} is in the new system only` });
    }
    for (const s of list(nextGraph.screens)) {
      const have = new Set(list(legacyGraph.controls).filter(c => c.screen === s.name && c.name != null).map(c => nameKey(c.name)));
      const seen = new Set();
      for (const c of list(nextGraph.controls).filter(x => x.screen === s.name)) {
        if (c.name == null || !clean(c.name) || have.has(nameKey(c.name))) continue;
        const key = controlKey(s.name, c);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ key, kind: 'control', screen: s.name, role: c.role || null, name: clean(c.name), at: [`${c.file}:${c.line}`], bucket: 'beyond', proof: [], reason: `${c.role || `<${c.tag}>`} "${clean(c.name)}" is on screen ${s.name} in the new system only` });
      }
    }
    return out;
  }

  const blank = () => ({ matched: 0, missing: 0, dropped: 0, beyond: 0 });

  // -> {state: 'ok'|'no_legacy', line, counts {matched, missing, dropped, beyond, legacy}, screens [{screen, bucket, counts, items}], items, unnamed}
  // items: [{key, kind, screen, role, name, at[], bucket, proof[], reason, decision?}]; a screen's first item is the screen itself.
  function scorecard({ legacyGraph = null, scenarios = [], baselines = {}, results = [], features = [], decisions = [], nextGraph = null } = {}) {
    if (!legacyGraph || !list(legacyGraph.screens).length) {
      return { state: 'no_legacy', line: '', counts: { ...blank(), legacy: 0 }, screens: [], items: [], unnamed: 0 };
    }
    const { inv, proved, failing } = proofs({ legacyGraph, scenarios, baselines, results, features });
    const dropped = dropsOf(decisions, inv.items);
    const items = inv.items.map(it => {
      const what = it.kind === 'screen' ? `screen ${it.key}` : `${it.role || `<${it.tag}>`} "${it.name}"`;
      const proof = proved.get(it.key) || [];
      if (proof.length) return { ...it, bucket: 'matched', proof, reason: `proved by ${proof.slice(0, 3).map(p => p.id).join(', ')}${proof.length > 3 ? ` and ${proof.length - 3} more` : ''}` };
      const d = dropped.get(it.key);
      if (d) return { ...it, bucket: 'dropped', proof: [], decision: d, reason: `${d.proposed ? 'proposed' : 'bound'} decision ${d.id}${d.why === 'drops' || d.why === 'removes' ? '' : `: ${d.why}`}` };
      const bad = failing.get(it.key) || [];
      return { ...it, bucket: 'missing', proof: [], reason: bad.length ? `covered by ${bad.map(p => `${p.id} (${String(p.outcome || 'no result').replace(/_/g, ' ')})`).join(', ')}, none passing` : it.kind === 'screen' ? `no parity scenario has screen: ${it.key} and no feature journey passes on it` : `no passing scenario or journey records ${what}` };
    });
    const extra = beyond(legacyGraph, nextGraph);
    const screens = [];
    const names = [...new Set([...items.map(i => i.screen), ...extra.map(i => i.screen)])];
    for (const n of names) {
      const mine = [...items.filter(i => i.screen === n), ...extra.filter(i => i.screen === n)];
      const counts = blank();
      for (const i of mine) counts[i.bucket]++;
      const head = mine.find(i => i.kind === 'screen');
      screens.push({ screen: n, bucket: head ? head.bucket : 'beyond', counts, items: mine });
    }
    const all = [...items, ...extra];
    const counts = blank();
    for (const i of all) counts[i.bucket]++;
    counts.legacy = counts.matched + counts.missing + counts.dropped;
    const line = `parity: ${counts.matched}/${counts.legacy} matched · ${counts.dropped} dropped · ${counts.missing} missing · ${counts.beyond} beyond`;
    return { state: 'ok', line, counts, screens, items: all, unnamed: inv.unnamed };
  }

  // The draft of a parity scenario for a missing item, for a person to review. Never written here.
  // -> {id, path, text}. taken: ids already in parity/scenarios (array or Set).
  const CLICKABLE = new Set(['button', 'link', 'tab', 'menuitem', 'checkbox', 'radio', 'switch']);
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const q = s => JSON.stringify(String(s));
  function draftScenario(item, taken = []) {
    const used = new Set([...taken].map(String));
    const base = slug(item.kind === 'screen' ? item.screen : `${item.screen}-${item.name}`) || 'scenario';
    let id = base.slice(0, 48).replace(/-+$/, '') || 'scenario';
    for (let n = 2; used.has(id); n++) id = `${base.slice(0, 44)}-${n}`;
    const where = item.at && item.at.length ? `legacy: ${item.at[0]}` : 'legacy';
    const lines = [
      `# Drafted from the parity scorecard for ${item.key} (${where}). Review it, then record the legacy app and compare the new one.`,
      `id: ${id}`,
      `title: ${q(item.kind === 'screen' ? `The ${item.screen} screen` : `${item.name} on ${item.screen}`)}`,
      `screen: ${item.screen}`,
      'steps:',
      '  - goto: { path: / }   # TODO the path of this screen on both apps',
      `    state: ${q(`${item.screen} opened`)}`,
    ];
    if (item.kind === 'control') {
      if (CLICKABLE.has(item.role)) lines.push(`  - click: { role: ${item.role}, name: ${q(item.name)} }`, `    state: ${q(`after ${item.name}`)}`);
      else lines.push(`  # TODO exercise ${item.role || 'the control'} ${q(item.name)}: a fill or select step needs a value: { param: <name> } and params for each side`);
    }
    return { id, path: `parity/scenarios/${id}.yaml`, text: `${lines.join('\n')}\n` };
  }

  // A PROPOSED business decision that drops one legacy item, for the business to evidence and a person to bind.
  // -> {id, path, text}. taken: decision ids.
  function draftDrop(item, { requirement, taken = [], slugId } = {}) {
    const statement = `PROPOSED: ${requirement} drops ${item.kind === 'screen' ? `screen ${item.screen}` : `${item.role || `<${item.tag}>`} "${item.name}" from ${item.screen}`} (legacy parity)`;
    const id = slugId ? slugId(statement, taken) : slug(statement).slice(0, 48);
    const text = `id: ${id}
status: minted          # minted | checked | bound | superseded
kind: business
effect: accept
requirement: ${q(requirement)}
binds: []
resolves: []
statement: ${q(statement)}
drops:
  - ${q(item.key)}
evidence: ""
rationale: ${q(`The legacy ${item.kind} ${item.key} has no parity proof; the business says the new system does not keep it.`)}
drafted_by: parity-scorecard
`;
    return { id, path: `decisions/${id}.yaml`, text };
  }

  return { BUCKETS, inventory, scorecard, draftScenario, draftDrop, controlKey };
})();

if (typeof module !== 'undefined') module.exports = ParityScore;
