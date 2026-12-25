/* designc desktop: sentence coverage. Pure, no I/O, no dependencies. Dual-loaded like work.js:
   <script src="sentence-coverage.js"> in the renderer, require('./renderer/sentence-coverage.js') from tests.
   For each sentence of a requirement page: which items quote it (acceptance criterion, P test, test scenario, quality scenario),
   whether a check stands behind it, or whether a person said it is not needed. Display only: never a gate clause, never a blocker.
   A sentence is covered only when an item QUOTES it (its `source`). Nothing is guessed from similar wording. */
const SentenceCoverage = (() => {
  const squash = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

  // ---------- splitting a page into sentences ----------
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const decode = s => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
  });
  // Dots that do not end a sentence. Each is protected while splitting.
  const ABBREV = /\b(?:e\.g|i\.e|etc|vs|cf|approx|Mr|Mrs|Ms|Dr|St|Inc|Ltd)\./gi;
  // The units of a page: one per paragraph, list item or table row; headings and markup are not requirements and are left out.
  function blocks(pageText) {
    let t = String(pageText == null ? '' : pageText).replace(/\r\n?/g, '\n');
    t = t.replace(/^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '');
    t = t.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
    t = t.replace(/<h([1-6])\b[^>]*>[\s\S]*?<\/h\1>/gi, '\n');
    t = t.replace(/<\/t[dh]>/gi, ' ').replace(/<\/?(?:p|div|li|tr|ul|ol|table|tbody|thead|section|article|blockquote|pre|br|hr)\b[^>]*>/gi, '\n');
    t = decode(t.replace(/<[^>]*>/g, ' '));
    const out = [];
    for (let line of t.split('\n')) {
      if (/^\s*#{1,6}\s/.test(line)) continue;                       // a markdown heading
      if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line) && /[-]/.test(line)) continue; // a table rule or a rule line
      line = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');           // a list marker
      if (/^\s*\|.*\|\s*$/.test(line)) line = line.replace(/^\s*\||\|\s*$/g, '').split('|').map(squash).filter(Boolean).join(' ');
      line = squash(line);
      if (/[A-Za-z0-9]/.test(line)) out.push(line);
    }
    return out;
  }
  function splitBlock(block) {
    const mark = '\u0000';
    const safe = block.replace(ABBREV, m => m.replace(/\./g, mark));
    const out = [];
    let start = 0;
    const re = /[.!?]+["'\u201d\u2019)\]]*(?=\s+["'\u201c\u2018(\[]?[A-Z0-9]|\s*$)/g;
    for (let m; (m = re.exec(safe));) { out.push(safe.slice(start, m.index + m[0].length)); start = m.index + m[0].length; }
    if (start < safe.length) out.push(safe.slice(start));
    return out.map(x => squash(x.replace(/\u0000/g, '.'))).filter(x => /[A-Za-z0-9]/.test(x));
  }
  const sentences = pageText => blocks(pageText).flatMap(splitBlock);

  // ---------- does a quote cover a sentence ----------
  // The rule: both are compared whitespace-squashed, the closing . ! ? ignored. A quote covers a sentence when
  //   1. the quote holds the whole sentence (one quote may span several sentences), or
  //   2. the quote is a part of the sentence that is meaningful: at least 3 words and at least half of the sentence's characters.
  // A shorter fragment does not cover the sentence. Matches start and end at word edges.
  const tail = s => s.replace(/[\s.!?]+$/, '');
  const WORD = /[A-Za-z0-9]/;
  // `needle` occurs in `hay` at word edges (a short fragment stands inside many longer words and sentences).
  function hasWhole(hay, needle) {
    if (!needle) return false;
    for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
      const a = hay[i - 1], b = hay[i + needle.length];
      if ((!a || !WORD.test(a) || !WORD.test(needle[0])) && (!b || !WORD.test(b) || !WORD.test(needle[needle.length - 1]))) return true;
    }
    return false;
  }
  // The sentence stands in the quote as a unit: it starts the quote or follows a closed sentence, and it ends the quote, is followed by
  // . ! ? or is followed by a capital (a list item with no closing dot). "The total" inside "The total never goes below zero" is not a unit.
  function holdsSentence(q, s) {
    for (let i = q.indexOf(s); i !== -1; i = q.indexOf(s, i + 1)) {
      const before = q.slice(0, i), after = q.slice(i + s.length);
      if ((before === '' || /[.!?]["'\u201d\u2019)\]]*\s+$/.test(before)) && (after === '' || /^[.!?]/.test(after) || /^\s+["'\u201c(\[]?[A-Z0-9]/.test(after))) return true;
    }
    return false;
  }
  function covers(quote, sentence) {
    const q = tail(squash(quote)), s = tail(squash(sentence));
    if (!q || !s) return false;
    if (holdsSentence(q, s)) return true;
    return hasWhole(s, q) && q.split(' ').length >= 3 && q.length * 2 >= s.length;
  }

  // ---------- quotes on items ----------
  // `source` is one sentence or a list of them. Returns the non-empty squashed quotes.
  function quotesOf(item) {
    const s = item && item.source;
    return (Array.isArray(s) ? s : s == null ? [] : [s]).filter(x => typeof x === 'string').map(squash).filter(Boolean);
  }
  // What a person or tool gives as `source` (a string or a list) against the page: {sources} (squashed, in order) or {error}.
  // A missing source is accepted ({sources: []}). A quote that is not in the page, whitespace aside, is refused.
  function verifySource(source, pageText) {
    if (source == null) return { sources: [] };
    const list = Array.isArray(source) ? source : [source];
    if (!list.length) return { sources: [] };
    if (list.some(x => typeof x !== 'string' || !squash(x))) return { error: 'source must be one sentence of the requirement page, or a list of them, quoted verbatim.' };
    if (pageText == null) return { error: 'source cannot be checked: the requirement page could not be read. Choose the import folder, or leave source out.' };
    const page = squash(decode(String(pageText).replace(/<[^>]*>/g, ' ')));
    const raw = squash(pageText);
    for (const x of list) if (!page.includes(squash(x)) && !raw.includes(squash(x))) return { error: `source "${squash(x)}" is not in the requirement page (quote it verbatim, whitespace aside).` };
    return { sources: list.map(squash) };
  }
  const yq = s => JSON.stringify(s);
  // The YAML for a criterion's source: one line for one quote, a flow list for several. '' when none.
  const sourceYaml = sources => (!sources || !sources.length ? '' : sources.length === 1 ? `source: ${yq(sources[0])}\n` : `source: [${sources.map(yq).join(', ')}]\n`);

  // ---------- "not needed" ----------
  // Events (kind sentence_not_needed) of one requirement: the latest per squashed sentence wins; one marked undone clears it.
  function notNeeded(events, requirement) {
    const by = new Map();
    for (const e of events || []) {
      if (!e || e.kind !== 'sentence_not_needed' || String(e.requirement) !== String(requirement) || typeof e.sentence !== 'string') continue;
      by.set(squash(e.sentence), e);
    }
    for (const [k, e] of [...by]) if (e.undone === true) by.delete(k);
    return by;
  }

  // ---------- the table ----------
  const verifiedBy = a => (Array.isArray(a && a.verified_by) ? a.verified_by : ['ui']);
  const isP = a => verifiedBy(a).includes('p');
  // The sentences of a page, what each became, and the items that quote nothing.
  // in: {pageText, requirement, criteria, testScenarios: [{rec, path}], quality: [rec], events}. criteria and quality hold parsed files with _path.
  function build({ pageText, requirement, criteria = [], testScenarios = [], quality = [], events = [] }) {
    if (pageText == null) return { ok: false, why: 'unreadable' };
    const mine = x => x && String(x.requirement) === String(requirement);
    const items = [];
    for (const a of criteria.filter(mine)) items.push({ kind: isP(a) ? 'P test' : 'Criterion', id: String(a.id), path: a._path, quotes: quotesOf(a), check: isP(a), bound: true, link: true });
    for (const t of testScenarios) {
      const r = t && t.rec; if (!mine(r)) continue;
      const bound = !(r.screen != null || r.steps != null || r.effect != null) || r.status === 'bound';
      items.push({ kind: 'Scenario', id: String(r.id), path: t.path, quotes: quotesOf(r), check: bound, bound });
    }
    for (const q of quality.filter(mine)) items.push({ kind: 'Quality', id: String(q.id), path: q._path, quotes: quotesOf(q), check: true, bound: true });
    const waived = notNeeded(events, requirement);
    const rows = sentences(pageText).map((sentence, index) => {
      const hit = items.filter(it => it.quotes.some(q => covers(q, sentence)));
      const w = hit.length ? null : waived.get(sentence) || null;
      const status = hit.length ? (hit.some(h => h.check) ? 'covered' : 'no_check') : w ? 'not_needed' : 'nothing';
      return { index, sentence, items: hit.map(h => ({ kind: h.kind, id: h.id, path: h.path, bound: h.bound })), status, ...(w ? { reason: String(w.reason || ''), by: String(w.by || '') } : {}) };
    });
    // Items that quote no sentence: no quote at all (only criteria, which may be linked), or a quote no sentence has any more.
    const used = new Set(rows.flatMap(r => r.items.map(i => `${i.kind}\0${i.id}`)));
    const unlinked = items.filter(it => it.link && !it.quotes.length).map(it => ({ kind: it.kind, id: it.id, path: it.path, why: 'no quote' }));
    const stale = items.filter(it => it.quotes.length && !used.has(`${it.kind}\0${it.id}`)).map(it => ({ kind: it.kind, id: it.id, path: it.path, why: 'its quote is not a sentence of the requirement now', link: !!it.link }));
    const n = s => rows.filter(r => r.status === s).length;
    const counts = { total: rows.length, nothing: n('nothing'), noCheck: n('no_check'), notNeeded: n('not_needed'), covered: rows.length - n('nothing') };
    return { ok: true, rows, unlinked: [...unlinked, ...stale], counts };
  }
  // The short line: "6 of 8 sentences covered", with what is wrong in plain words (empty when nothing is).
  function summary(b) {
    if (!b || !b.ok) return { line: '', warn: '' };
    const c = b.counts, plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const parts = [];
    if (c.nothing) parts.push(`${plural(c.nothing, 'sentence')} went nowhere`);
    if (c.noCheck) parts.push(`${plural(c.noCheck, 'sentence')} ${c.noCheck === 1 ? 'has' : 'have'} no check`);
    return { line: `${c.covered} of ${plural(c.total, 'sentence')} covered`, warn: parts.join(', ') };
  }

  return { squash, sentences, covers, quotesOf, verifySource, sourceYaml, notNeeded, build, summary };
})();
if (typeof module === 'object' && module.exports) module.exports = SentenceCoverage;
