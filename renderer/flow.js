/* designc desktop: where one requirement is on the way from page to built, and the one next step. Pure, no I/O, dual-loaded like
   work.js: <script src="flow.js"> in the renderer, require('./renderer/flow.js') from tests. Display and navigation only: never a gate
   input. The steps are the same for a new module and a migration; parity, when a requirement has it, is shown on its own line.
   Every `next` names an action the Design sidebar runs with one click (a card or a dialog still asks the person where it decides). */
const Flow = (() => {
  const STEPS = [
    { key: 'mapped', label: 'mapped to elements' },
    // The behaviour comes second, for every requirement: the test scenarios and quality scenarios are drawn from it.
    { key: 'specified', label: 'acceptance criteria' },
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
  const isUiTagged = (e, parentOf) => { for (let c = e, n = 0; c && n < 50; c = parentOf(c), n++) if (c.tags && (c.tags.has ? c.tags.has('UI') : c.tags.includes('UI'))) return true; return false; };
  // What says the requirement has a UI. requirement: its record ({images, ui}). elements: the mapped ones, {name, technology, tags,
  // parent}; parentOf(e) gives the parent element (default e.parent, an element object), so a UI tag on an ancestor counts.
  // Returns {tagged: [names], likely: [names untagged whose technology matches UI_TECH], images: bool, none: bool (`ui: none` recorded)}.
  function uiSignals(requirement, elements, parentOf = e => e.parent) {
    const req = requirement || {}, els = Array.isArray(elements) ? elements : [];
    const tagged = els.filter(e => isUiTagged(e, parentOf)).map(e => e.name);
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
      qualified: null,
      reviewed: !unplaced && !rv.structural && !rv.performance ? `edits ${rv.existing || 0} existing component${rv.existing === 1 ? '' : 's'}; no new container, endpoint or call` : null,
    };
    // Recorded `quality: none` is the person's answer: the step is done, with its reason (it is not a skip).
    const answered = q.scenarios === 0 && !!q.none;
    if (answered) done.qualified = true;
    const steps = STEPS.map(x => {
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
  // The secondary actions of a next: `alts` (several) or the one `alt`.
  const altsOf = n => (n && Array.isArray(n.alts) ? n.alts : n && n.alt ? [n.alt] : []);
  return { STEPS, of, altsOf, unfinished, qualityConcern, uiSignals, tagUiLine, UI_TECH };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Flow;
