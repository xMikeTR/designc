/* designc desktop: where one requirement is on the way from page to built, and the one next step. Pure, no I/O, dual-loaded like
   work.js: <script src="flow.js"> in the renderer, require('./renderer/flow.js') from tests. Display and navigation only: never a gate
   input. The steps are the same for a new module and a migration; parity, when a requirement has it, is shown on its own line.
   Every `next` names an action the Design sidebar runs with one click (a card or a dialog still asks the person where it decides). */
const Flow = (() => {
  const UIR = typeof require === 'function' && typeof module === 'object' ? require('./ui.js') : Ui; // the one "is this a UI element" rule, shared with the gate
  const STEPS = [
    { key: 'mapped', label: 'mapped to elements' },
    // The behaviour comes second, for every requirement: the test scenarios and quality scenarios are drawn from it.
    { key: 'specified', label: 'acceptance criteria' },
    // Only for a requirement with a UI element (Flow.of drops it otherwise, so a requirement with no UI keeps the steps and counts it always had).
    { key: 'screened', label: 'screen spec' },
    { key: 'described', label: 'test scenarios' },
    { key: 'qualified', label: 'quality scenarios' },
    { key: 'itemised', label: 'work item' },
    // The change is drawn for the item (landings/<item>.yaml): one layer for all its requirements, each change naming its own.
    { key: 'landed', label: 'where it lands approved' },
    // A design review of the change before it is handed over: required when it changes structure, offered for a performance item,
    // skipped otherwise. The review is recorded as a `design_reviewed` ledger event (renderer/design-review.js decides what is structural).
    { key: 'reviewed', label: 'design reviewed' },
    { key: 'frozen', label: 'frozen' },
    { key: 'done', label: 'done' },
  ];
  // The technologies that say an element is a web front end. The one list: the flow asks about an untagged element that matches.
  const UI_TECH = /\b(react|blazor|spa|angular|vue|next(?:\.?js)?|svelte|front[- ]?end|web ?ui|web app)\b/i;
  // A cheap heuristic for a stated quality concern in a page: a time limit ("within 2 seconds"), a percentage of availability, volume or
  // peak words, or a quality word. Returns the first matching sentence, or null. Judgement stays with Grill-me; this only decides
  // whether the flow asks. Bare "available" is left out: "the button is available" is behaviour.
  const QUALITY = /\b(?:within|under|in less than|no more than|at most|at least|less than)\s+\d+(?:\.\d+)?\s*(?:ms|milliseconds?|seconds?|secs?|minutes?|mins?|hours?)\b|\d+(?:\.\d+)?\s*%\s*(?:of the time\s*)?(?:available|uptime|availability|reliab\w+)|\b(?:fast|slow|quick(?:ly)?|responsive|latency|throughput|performance|reliab(?:le|ility)|secur(?:e|ity)|availability|uptime|highly available|always available|scalab\w+|concurrent users|(?:month|quarter|year)[- ]end|peak (?:load|volumes?|times?)|(?:high|large|heavy) volumes?|volumes? of|encrypt\w+)\b/i;
  function qualityConcern(text) {
    for (const sentence of String(text || '').split(/(?<=[.!?])\s+|\n+/)) if (QUALITY.test(sentence)) return sentence.trim();
    return null;
  }
  const isUiTagged = (e, parentOf) => UIR.isUiTagged(e, parentOf);
  // THE rule for "is this a UI element": the names of the elements (`{name, tags, parent}`) whose own tags, or the tags of the nearest
  // ancestor that carries the UI tag, say UI. One place, for the screen-spec step, the gaps and (later) the gate and the handover.
  // One UI element's screen facts (the `screen.elements` row of Flow.of's input) from its screen (a gapsScreens row, or none) and a legacy spec for it.
  // `screen.component` is compared with the element's name, the form the gate's previewRules compares it with.
  const screenFact = (name, sp, lg) => ({ element: name, screen: sp ? sp.screen : null, spec: sp ? (sp.bound ? 'bound' : 'minted') : 'none', legacy: lg ? lg.screen : null,
    previews: sp ? (sp.approved ? 'approved' : sp.approvable ? 'rendered' : sp.blocked === 'fix' ? 'blocked' : 'none') : 'none',
    ...(sp && !sp.approved && sp.blocked === 'fix' ? { block: { text: sp.why, pin: !!sp.pin } } : {}) });
  const uiElementNames = (elements, parentOf = e => e.parent) => UIR.uiElementNames(elements, parentOf);
  // What says the requirement has a UI. requirement: its record ({images, ui}). elements: the mapped ones, {name, technology, tags,
  // parent}; parentOf(e) gives the parent element (default e.parent, an element object), so a UI tag on an ancestor counts.
  // Returns {tagged: [names], likely: [names untagged whose technology matches UI_TECH], images: bool, none: bool (`ui: none` recorded)}.
  function uiSignals(requirement, elements, parentOf = e => e.parent) {
    const req = requirement || {}, els = Array.isArray(elements) ? elements : [];
    const tagged = uiElementNames(els, parentOf);
    const likely = els.filter(e => !isUiTagged(e, parentOf) && UI_TECH.test(String(e.technology || ''))).map(e => e.name);
    return { tagged, likely, images: Array.isArray(req.images) && req.images.length > 0, none: String(req.ui || '').trim().toLowerCase() === 'none' };
  }
  // The declaration line of an element with the UI tag added (the tags string: the 3rd of a person or system, the 4th of a container
  // or component, padded with empty strings); null when the line is not an element declaration.
  function tagUiLine(line) {
    const m = /^(\s*(?:[^\s"=]+\s*=\s*)?(person|softwareSystem|softwaresystem|container|component)\s+)((?:"(?:[^"\\]|\\.)*"\s*)*)(.*)$/.exec(String(line));
    if (!m) return null;
    const strs = (m[3].match(/"(?:[^"\\]|\\.)*"/g) || []).map(x => x.slice(1, -1));
    const at = /^(person|softwaresystem)$/i.test(m[2]) ? 2 : 3;
    if (!strs.length) return null;
    while (strs.length <= at) strs.push('');
    if (/(^|,)\s*UI\s*(,|$)/.test(strs[at])) return null;
    strs[at] = strs[at].trim() ? `${strs[at].trim()},UI` : 'UI';
    return m[1] + strs.map(x => `"${x}"`).join(' ') + (m[4] ? ' ' + m[4] : '');
  }
  // s: {elements: n, codeMap: bool, landing: 'none'|'proposed'|'approved' (the layer of the open item, or the requirement's own
  //     from before items had layers), scenarios: n, ui: the uiSignals result (a bool still means tagged or not),
  //     quality: {concern: sentence|null (the page states none), or undefined when the page is not read (the step is open, asking for the folder); scenarios: n naming the requirement},
  //     review: {structural: bool, performance: bool, recorded: bool, placed: bool (the landing names changes, every unit placed), existing: n components it edits} for the open item
  //     (undefined, or not placed: not known, so the step asks for the landing; it is skipped only on a placed landing that is not structural),
  //     quality.none: bool (`quality: none` recorded on the requirement),
  //     screen: {pack: bool (a UI pack is pinned), registry: bool (a kind: ui registry is already listed, so Pin can start), none: bool (`screen_spec: none` recorded), required: bool (designc.json ui.required: "Not for this one" is not offered, a recorded `none` is not an answer),
  //       elements: [{element, screen: name|null, spec: 'none'|'minted'|'bound', legacy: name|null (a legacy spec to start from), previews: 'none'|'rendered'|'approved'|'blocked' (another UI clause must be fixed first; block: {text, pin: bool})}]}
  //       (only read when a mapped element is a UI element; the step is then in the list, else it is not: see uiElementNames),
  //     risk: 'low'|'medium'|'high'|null (R4, the requirement's depth risk; only 'low' matters here, for the quality skip),
  //     acceptance: n, items: [{id, frozen: bool, state: 'backlog'|'active'|'done'}]}.
  // Each step has a state: 'done', 'skipped' (it does not apply, and `reason` says why: it is never shown as done) or 'open'.
  // Every requirement needs acceptance criteria, with or without a UI (verified_by says how). With signs of a UI but none tagged, the step is open and asks first.
  // Returns {steps: [{key, label, state, reason?, done (not open: counts toward progress)}], stage (the last step passed in order, or
  // 'imported'), index, total, next: {action, label, item?, element?, alt?: {action, label}, alts?: [{action, label, secondary?}]} | null, nextBy: the same `next` for every step key,
// open or not (the card of critical gaps, renderer/gaps.js, offers the action of the step a gap belongs to)}.
  function of(s) {
    const items = Array.isArray(s.items) ? s.items : [];
    const u = typeof s.ui === 'object' && s.ui ? s.ui : { tagged: s.ui === false ? [] : s.ui ? ['UI'] : [], likely: [], images: false, none: false };
    const ui = u.tagged.length ? 'yes' : u.none ? 'no' : u.likely.length || u.images ? 'maybe' : 'no';
    const q = { scenarios: 0, ...(s.quality || {}) };
    // Records the person started with Write and has not filled in: not counted in acceptance / scenarios / quality.scenarios, and the
    // step's main action is to finish the first of them. s.unfinished: {acceptance?: [{id, path}], scenarios?: [...], quality?: [...]}.
    const un = s.unfinished || {}, finish = (k, action) => (Array.isArray(un[k]) && un[k].length ? { action, label: `Finish ${un[k][0].id}`, ...(un[k][0].path ? { path: un[k][0].path } : {}) } : null);
    const rv = s.review || {};
    const done = {
      mapped: s.elements > 0,
      landed: s.landing === 'approved',
      described: s.scenarios > 0,
      qualified: q.scenarios > 0,
      specified: ui !== 'maybe' && s.acceptance > 0,
      itemised: items.length > 0,
      reviewed: !!rv.recorded || (items.length > 0 && items.every(i => i.frozen || i.state === 'done')),
      frozen: items.length > 0 && items.every(i => i.frozen || i.state === 'done'),
      done: items.length > 0 && items.every(i => i.state === 'done'),
    };
    // A step is skipped only on positive evidence. A page with no quality keyword is not a page with no quality need: it asks.
    const unplaced = !rv.placed;
    const skip = {
      // R4: a low-risk requirement whose page was read and states no quality concern needs no quality question. Any other case asks as before.
      qualified: s.risk === 'low' && q.concern === null && !q.scenarios ? 'low risk, and the page states no quality need' : null,
      reviewed: !unplaced && !rv.structural && !rv.performance ? `edits ${rv.existing || 0} existing component${rv.existing === 1 ? '' : 's'}; no new container, endpoint or call` : null,
    };
    // Recorded `quality: none` is the person's answer: the step is done, with its reason (it is not a skip).
    const answered = q.scenarios === 0 && !!q.none;
    if (answered) done.qualified = true;
    // The screen-spec step: every UI element needs a bound spec with approved previews. Guidance only, never a gate input.
    const sc = s.screen || {}, scEls = u.tagged.map(name => ({ spec: 'none', previews: 'none', ...(Array.isArray(sc.elements) ? sc.elements : []).find(x => x.element === name), element: name }));
    const scDone = el => el.spec === 'bound' && el.previews === 'approved', scOpen = scEls.find(el => !scDone(el));
    done.screened = scEls.length > 0 && !scOpen;
    skip.screened = sc.none && !sc.required ? 'recorded: no screen spec' : done.frozen ? 'handed over without a screen spec' : null;
    const steps = STEPS.filter(x => x.key !== 'screened' || ui === 'yes').map(x => {
      const state = done[x.key] ? 'done' : skip[x.key] ? 'skipped' : 'open';
      return { ...x, state, ...(state === 'skipped' ? { reason: skip[x.key] } : x.key === 'qualified' && answered ? { reason: 'recorded: no quality need' } : {}), done: state !== 'open' };
    });
    let stage = 'imported', index = 0;
    for (const x of steps) { if (!x.done) break; stage = x.key; index++; }
    const first = steps.find(x => !x.done);
    const open = items.find(i => !i.frozen && i.state !== 'done') || items.find(i => i.state !== 'done');
    const NO_UI = { action: 'noui', label: 'No UI here' };
    // By hand first: the person writes it. The agent draft is a clearly secondary action, never the default (secondary: true).
    const GRILL = (action, label = 'Draft with Grill-me') => ({ action, label, secondary: true });
    // A registry that requires a screen spec (ui.required) offers no "Not for this one"; an answer already recorded is said not to count.
    const NOT_FOR_THIS = sc.required ? null : { action: 'noscreen', label: 'Not for this one', secondary: true };
    const REQUIRED_NOTE = 'This registry requires a screen spec for every UI element, so "Not for this one" does not count.';
    const screenNext = () => { const n = screenStep(); return sc.required && sc.none ? { ...n, note: n.note ? `${REQUIRED_NOTE} ${n.note}` : REQUIRED_NOTE } : n; };
    const screenStep = () => {
      const el = scOpen || {}, name = el.element, scr = el.screen || name;
      if (!sc.pack) return sc.registry ? { action: 'pinui', label: 'Pin the UI pack', alts: [NOT_FOR_THIS].filter(Boolean) }
        : { action: 'uipack', label: 'Set up a UI pack (leaves this project)', alts: [NOT_FOR_THIS].filter(Boolean) };
      if (el.spec === 'none') return { action: 'compose', label: `Compose the screen spec for ${name}`, element: name, alts: [...(el.legacy ? [{ action: 'uicopy', label: `Start from legacy spec ${el.legacy}`, element: el.legacy }] : []), ...(NOT_FOR_THIS ? [NOT_FOR_THIS] : [])] };
      // Another UI clause first: rendering again does not clear it, so the fix comes before render and before approve.
      if (el.previews === 'blocked') { const b = el.block || {}; return { action: b.pin ? 'pinui' : 'openspec', label: b.pin ? 'Re-pin the UI pack' : `Fix the spec of ${scr}`, element: scr, note: b.text, alts: [NOT_FOR_THIS].filter(Boolean) }; }
      if (el.previews === 'none') return { action: 'uirender', label: `Render previews for ${scr}`, element: scr, alts: [NOT_FOR_THIS].filter(Boolean) };
      return { action: 'uiapprove', label: el.spec === 'minted' ? `Approve and bind ${scr}` : `Approve the previews of ${scr}`, element: scr, alts: [NOT_FOR_THIS].filter(Boolean) };
    };
    const NEXT = {
      mapped: { action: 'map', label: 'Map to elements', alts: [GRILL('mapgrill', 'Suggest with Grill-me')] },
      landed: !s.codeMap ? { action: 'extract', label: 'Extract the code map, to say where it lands' }
        : { ...(s.landing === 'proposed' ? { action: 'reviewland', label: `Review where ${open ? open.id : 'it'} lands` } : { action: 'land', label: `Propose where ${open ? open.id : 'it'} lands` }), item: open ? open.id : null },
      described: finish('scenarios', 'finishscn') ? { ...finish('scenarios', 'finishscn'), alts: [GRILL('scenarios')] } : { action: 'writescn', label: 'Write test scenarios', alts: [GRILL('scenarios')] },
      // An unread page is open, not skipped: designc does not know, so it asks for the folder.
      // A page with no quality keyword asks one question: No records `quality: none`, Yes / not sure drafts the scenarios.
      qualified: finish('quality', 'finishqas') ? { ...finish('quality', 'finishqas'), alts: [GRILL('quality')] } : q.concern === undefined ? { action: 'readpage', label: 'Choose the import folder to check the page for quality concerns' }
        : q.concern === null ? { action: 'qualityno', label: 'No', question: `Any speed, volume or availability need for ${s.req || 'this requirement'}?`, alts: [{ action: 'writeqas', label: 'Yes, write one' }, GRILL('quality', 'Not sure: draft with Grill-me')] }
        : { action: 'writeqas', label: 'Write quality scenarios', alts: [GRILL('quality')] },
      specified: ui === 'maybe'
        ? (u.likely.length ? { action: 'tagui', label: `Tag ${u.likely[0]} as UI?`, element: u.likely[0], alt: NO_UI }
          : { action: 'map', label: 'The page has mock-ups but no UI element is mapped. Map one?', alts: [NO_UI, GRILL('mapgrill', 'Suggest with Grill-me')] })
        : finish('acceptance', 'finishacc') ? { ...finish('acceptance', 'finishacc'), alts: [GRILL('acceptance')] } : { action: 'writeacc', label: 'Write acceptance criteria', alts: [GRILL('acceptance')] },
      screened: ui === 'yes' ? screenNext() : undefined,
      itemised: { action: 'item', label: 'New work item' },
      // Nothing placed (or a unit of the change unplaced): "no structural change" would only be an absence, so the step asks for the landing first.
      reviewed: unplaced ? { action: s.landing === 'proposed' ? 'reviewland' : 'land', label: 'Place this change on the code map first', item: open ? open.id : null }
        : { action: 'review', label: `Review the design of ${open ? open.id : 'the item'}`, item: open ? open.id : null, ...(rv.structural ? {} : { alt: { action: 'noreview', label: 'Not needed', item: open ? open.id : null } }) },
      frozen: { action: 'freeze', label: `Freeze ${open ? open.id : 'the item'}`, item: open ? open.id : null },
      done: { action: 'work', label: `Build ${open ? open.id : 'the item'} and mark it built`, item: open ? open.id : null },
    };
    return { steps, stage, index, total: steps.length, next: first ? NEXT[first.key] : null, nextBy: NEXT };
  }
  // Is this record still the template the "Write ..." button left? One rule for every place that counts a record as written (flowState,
  // the Critical gaps card, Work.nextFor). kind: 'acceptance' | 'scenario' (a test scenario) | 'quality'. A value is the placeholder when it
  // IS or STARTS WITH TODO (as the TODO checks elsewhere); the word inside real prose is not. Any placeholder left means unfinished, so a partly
  // filled file still asks to be finished. A quality scenario inserted from the snippet also leaves its own words (attribute, stimulus, response, metric).
  // Records Grill-me drafted (questions, open points, a proposed measure) hold no placeholder, so they count as before.
  function unfinished(kind, rec) {
    if (!rec || typeof rec !== 'object') return false;
    const todo = v => typeof v === 'string' && /^\s*TODO/.test(v);
    const any = v => Array.isArray(v) ? v.some(any) : todo(v);
    if (kind === 'acceptance') {
      const locs = rec.locators && typeof rec.locators === 'object' ? Object.values(rec.locators) : [];
      return any(rec.element) || any(rec.requirement) || locs.some(l => l && any(l.name))
        || (Array.isArray(rec.cases) ? rec.cases : []).some(c => c && (any(c.given) || any(c.then) || any(c.when)));
    }
    if (kind === 'scenario') return any(rec.title) || any(rec.given) || any(rec.when) || any(rec.then);
    if (kind === 'quality') {
      const m = rec.measure && typeof rec.measure === 'object' ? rec.measure : {};
      return ['title', 'artifact', 'stimulus', 'response', 'attribute'].some(k => any(rec[k])) || any(m.metric) || any(m.unit)
        || rec.attribute === 'attribute' || rec.stimulus === 'stimulus' || rec.response === 'response' || m.metric === 'metric';
    }
    return false;
  }
  // R4: depth by risk. GUIDANCE only: never a gate input, never reopens a step. Proof effort should match risk: low = acceptance + one scenario,
  // medium = + an edge-case scenario (a test scenario marked edge_case: true by the person; unmarked is the normal path, never guessed from wording),
  // high = + a property/model check that passes. d: {elements: [{name, risk, from?, inherited?}] (the mapped ones, with the risk Core.elementRisk
  // resolves: own, else inherited with the code area), requirement: {risk?}, acceptance: [records], scenarios: [records], properties: [{id, element?,
  // state: 'pass'|'fail'|'stale'|'unrunnable'|'none'}] (P test cases: a p-linked criterion of the requirement, or a declared property of an element;
  // one with an element only counts when that element is among the highest-risk ones)}. Unknown risk values are ignored, critical counts as high,
  // unfinished (template) records do not count. Returns {risk: 'low'|'medium'|'high'|null, sources: [{element, via?}|{requirement: true}], have:
  // {acceptance, scenario, edge: bool, property: 'pass'|'fail'|'stale'|'unrunnable'|'none'|'absent'}, enough: bool|null (null: no risk set), missing:
  // [{key: 'acceptance'|'scenario'|'edge'|'property', text}], nudge: the first missing edge/property one (acceptance and scenarios have their own flow steps) | null}.
  const RANK = { low: 1, medium: 2, high: 3, critical: 3 }, LEVELS = [null, 'low', 'medium', 'high'];
  // The one risk rule: the highest of the mapped elements' risk and the requirement's own. Flow.depth uses it; the flow state calls it alone.
  function riskOf(d = {}) {
    const rank = v => RANK[String(v == null ? '' : v).trim().toLowerCase()] || 0;
    const els = (Array.isArray(d.elements) ? d.elements : []).filter(e => e && rank(e.risk)).map(e => ({ ...e, rank: rank(e.risk) }));
    const own = rank(d.requirement && d.requirement.risk), top = Math.max(0, own, ...els.map(e => e.rank));
    const sources = top ? [...els.filter(e => e.rank === top).map(e => ({ element: e.name, ...(e.inherited ? { via: e.from } : {}) })), ...(own === top ? [{ requirement: true }] : [])] : [];
    return { risk: LEVELS[top], sources, els, own, top };
  }
  function depth(d = {}) {
    const { risk, sources, els, top } = riskOf(d);
    const list = k => (Array.isArray(d[k]) ? d[k] : []).filter(r => r && typeof r === 'object');
    const accN = list('acceptance').filter(r => !unfinished('acceptance', r)).length;
    const scn = list('scenarios').filter(r => !unfinished('scenario', r));
    const edgeN = scn.filter(r => r.edge_case === true).length;
    const highNames = els.filter(e => e.rank === 3).map(e => e.name);
    const props = (Array.isArray(d.properties) ? d.properties : []).filter(x => x && (x.element == null || highNames.includes(x.element)));
    const states = props.map(x => x.state);
    const prop = ['fail', 'stale', 'unrunnable', 'pass'].find(k => states.includes(k)) || (props.length ? 'none' : 'absent');
    const failing = props.find(x => x.state === prop);
    const have = { acceptance: accN > 0, scenario: scn.length > 0, edge: edgeN > 0, property: prop };
    if (!risk) return { risk: null, sources: [], have, enough: null, missing: [], nudge: null };
    const missing = [];
    if (!accN) missing.push({ key: 'acceptance', text: 'add acceptance criteria' });
    if (!scn.length) missing.push({ key: 'scenario', text: 'add a test scenario' });
    if (top >= 2 && !edgeN) missing.push({ key: 'edge', text: 'add an edge-case scenario' });
    if (top >= 3 && prop !== 'pass') {
      const id = failing ? failing.id : '';
      const text = prop === 'fail' ? `the property check ${id} failed: fix it, then run it again` : prop === 'stale' ? `the property check ${id} is out of date: run it again`
        : prop === 'unrunnable' ? `the property check ${id} could not run: fix the toolchain, then run it again` : prop === 'none' ? `the property check ${id} has not run: run it` : 'add a property check (a P test case)';
      missing.push({ key: 'property', text, state: prop, ...(failing ? { id } : {}) });
    }
    return { risk, sources, have, enough: missing.length === 0, missing, nudge: missing.find(m => m.key === 'edge' || m.key === 'property') || null };
  }
  // The one depth line of a requirement and its actions, from depth(): {text, actions: [{action, label, secondary?, id?}]}. Write first, Grill-me second.
  // With no risk set there is no text, only the offer to set it. Where the risk comes from is always named, and `setrisk` changes it.
  function depthLine(dp) {
    if (!dp || !dp.risk) return { text: null, actions: [{ action: 'setrisk', label: 'Set the risk' }] };
    const s = dp.sources[0] || {}, from = s.requirement ? 'the requirement' : s.via ? `${s.element}, inherited from ${s.via}` : s.element, more = dp.sources.length > 1 ? ` and ${dp.sources.length - 1} more` : '';
    const n = dp.nudge, risk = `${dp.risk[0].toUpperCase()}${dp.risk.slice(1)} risk (from ${from}${more})`;
    const actions = !n ? [] : n.key === 'edge' ? [{ action: 'writeedge', label: 'Write an edge-case scenario' }, { action: 'edgegrill', label: 'Draft with Grill-me', secondary: true }]
      : n.state === 'absent' ? [{ action: 'addprop', label: 'Add a property check' }] : [{ action: 'runprop', label: 'Run the property check', id: n.id }];
    return { text: dp.enough ? `Enough for ${dp.risk} risk (from ${from}${more})` : n ? `${risk}: ${n.text}` : risk, actions: [...actions, { action: 'setrisk', label: 'Change the risk', secondary: true }] };
  }
  // The secondary actions of a next: `alts` (several) or the one `alt`.
  const altsOf = n => (n && Array.isArray(n.alts) ? n.alts : n && n.alt ? [n.alt] : []);
  return { STEPS, of, altsOf, riskOf, depth, depthLine, unfinished, qualityConcern, uiSignals, uiElementNames, screenFact, tagUiLine, UI_TECH };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Flow;
