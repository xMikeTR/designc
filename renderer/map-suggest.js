/* designc desktop: likely elements for one requirement, with no model call. Pure, no I/O, dual-loaded like flow.js:
   <script src="map-suggest.js"> in the renderer, require('./renderer/map-suggest.js') from tests. Display only: the person ticks
   and saves; nothing here writes or decides. Conservative on purpose: a short or generic name ("API", "Service") never matches
   on its own, a single word must stand out, and a suggestion is never ticked in advance.

   elements: [{name, kind?, container?}] (container: the name of the container or system it sits in; used to tell same-named
   elements apart and to group a long list). req: {id?, title?}. page: the requirement's page text (HTML or text), or absent. */
const MapSuggest = (() => {
  // Words that say what an element is, not what it is about. A name made only of these is never matched by words.
  const GENERIC = new Set(['api', 'apis', 'app', 'application', 'service', 'services', 'system', 'systems', 'server', 'client', 'data', 'db', 'database',
    'ui', 'web', 'core', 'common', 'shared', 'manager', 'module', 'component', 'container', 'backend', 'frontend', 'portal', 'gateway', 'store', 'queue',
    'the', 'and', 'for', 'of', 'to', 'in', 'a', 'an', 'new', 'old', 'user', 'users', 'page', 'screen', 'view', 'list', 'engine', 'handler', 'processor']);
  const MIN_WORD = 4; // a single significant word shorter than this is too easy to hit by chance
  const words = s => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const stem = w => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  const plain = html => String(html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  const count = (hay, needle) => { // whole-word occurrences of a word sequence in a word list
    let n = 0;
    for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((w, k) => hay[i + k] === w)) n++;
    return n;
  };

  // The elements of the model as one candidate per name (the requirement's elements list holds names): same-named elements are one
  // candidate that lists where each sits.
  function candidates(elements) {
    const by = new Map();
    for (const e of Array.isArray(elements) ? elements : []) {
      if (!e || !e.name) continue;
      const c = by.get(e.name) || { name: e.name, kind: e.kind || '', containers: [] };
      if (e.container && !c.containers.includes(e.container)) c.containers.push(e.container);
      by.set(e.name, c);
    }
    return [...by.values()];
  }

  // Why one name is likely for the requirement, or null. Two sources: the title (strong) and the page (needs the name twice, or a
  // multi-word name once).
  function why(name, titleW, pageW) {
    const nw = words(name).map(stem), sig = nw.filter(w => !GENERIC.has(w));
    if (!sig.length) return null; // "API", "Web Service": says what it is, not what it is for
    const tw = titleW.map(stem), pw = pageW.map(stem);
    const whole = count(tw, nw) > 0;
    if (whole && (nw.length > 1 || sig[0].length >= MIN_WORD)) return { score: 3, reason: 'its name is in the title' };
    if ((sig.length > 1 || sig[0].length >= MIN_WORD) && sig.every(w => tw.includes(w))) return { score: 2, reason: `the title has ${sig.join(' and ')}` };
    if (nw.length > 1 || sig[0].length >= MIN_WORD) {
      const n = count(pw, nw);
      if (n >= (nw.length > 1 ? 1 : 2)) return { score: 1 + Math.min(n, 5) / 10, reason: `named ${n} time${n === 1 ? '' : 's'} on its page` };
    }
    return null;
  }

  // The likely elements, best first: [{name, reason, score, containers, ambiguous}]. Mapped names are left out (they are ticked already).
  function suggest(req, elements, { page = '', mapped = [] } = {}) {
    const titleW = words(req && req.title), pageW = words(plain(page)), have = new Set((mapped || []).map(String));
    const out = [];
    for (const c of candidates(elements)) {
      if (have.has(c.name)) continue;
      const w = why(c.name, titleW, pageW);
      if (w) out.push({ name: c.name, ...w, containers: c.containers, ambiguous: c.containers.length > 1 });
    }
    return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  // The tick list: groups [{key: 'mapped'|'likely'|'other', title, items: [{name, kind, containers, reason?, mapped}]}], empty groups left
  // out. Mapped first, then the likely matches, then everything else grouped by container (one group each) so a large model stays
  // navigable; a name in several containers sits in the first one's group and says so.
  function groups(req, elements, { page = '', mapped = [] } = {}) {
    const have = new Set((mapped || []).map(String)), cands = candidates(elements), likely = suggest(req, elements, { page, mapped });
    const hint = new Map(likely.map(l => [l.name, l.reason]));
    const item = c => ({ name: c.name, kind: c.kind, containers: c.containers, mapped: have.has(c.name), ...(hint.has(c.name) ? { reason: hint.get(c.name) } : {}) });
    const out = [];
    const mine = cands.filter(c => have.has(c.name)).map(item), known = new Set(cands.map(c => c.name));
    // A mapped name the model no longer has stays listed (ticked), so saving does not drop it silently.
    for (const n of have) if (!known.has(n)) mine.push({ name: n, kind: '', containers: [], mapped: true, reason: 'not in the model' });
    if (mine.length) out.push({ key: 'mapped', title: 'Mapped now', items: mine });
    const lk = likely.map(l => item(cands.find(c => c.name === l.name)));
    if (lk.length) out.push({ key: 'likely', title: 'Likely matches', items: lk });
    const rest = cands.filter(c => !have.has(c.name) && !hint.has(c.name)), by = new Map();
    for (const c of rest) { const k = c.containers[0] || 'Top level'; (by.get(k) || by.set(k, []).get(k)).push(item(c)); }
    for (const k of [...by.keys()].sort((a, b) => a.localeCompare(b))) out.push({ key: 'other', title: k, items: by.get(k).sort((a, b) => a.name.localeCompare(b.name)) });
    return out;
  }

  // What saving the ticked names would do to the requirement's list: {add, remove, names (in list order: kept, then added)}.
  function change(current, ticked) {
    const cur = (current || []).map(String), want = [...new Set((ticked || []).map(String))];
    return { add: want.filter(n => !cur.includes(n)), remove: cur.filter(n => !want.includes(n)), names: [...cur.filter(n => want.includes(n)), ...want.filter(n => !cur.includes(n))] };
  }
  return { suggest, groups, change, words, GENERIC };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = MapSuggest;
