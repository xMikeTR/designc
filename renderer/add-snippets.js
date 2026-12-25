/* designc desktop: + Add snippets (F2a). Pure, no I/O. Dual-loaded like acceptance-draft.js: <script src="add-snippets.js"> in the
   renderer (after core.js, work.js, ui-screens.js), require('./renderer/add-snippets.js') from tests.
   AddSnippets.build(kind, ctx) answers where an addition goes and the Monaco snippet template that fills in everything designc can
   work out, leaving tab stops for the rest: {path, mode: 'new'|'append', offset?, template} or {error}. Nothing is written here; the
   editor opens the buffer and inserts the template (app.js addSnippet), and Save writes it. Every derived value goes through esc()
   before it enters a template. Imported page text is data and never reaches a template.
   kinds: ac, ts, qas, bug, screen. */
const AddSnippets = (() => {
  const C = () => (typeof Core !== 'undefined' ? Core : require('./core.js'));
  const W = () => (typeof Work !== 'undefined' ? Work : require('./work.js'));
  const US = () => (typeof UiScreens !== 'undefined' ? UiScreens : require('./ui-screens.js'));

  // A value inside a snippet template: `$`, `}` and `\` are the snippet syntax.
  const esc = s => String(s).replace(/[\\$}]/g, '\\$&');
  // A derived value as a double-quoted YAML (or JSON) string, snippet-safe.
  const yq = v => esc(JSON.stringify(String(v)));
  const stop = (n, text) => `\${${n}:${esc(text)}}`;
  const safe = s => String(s).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
  const lower = list => new Set([...(list || [])].map(x => String(x).toLowerCase()));
  // The first `<prefix>NN` (NN from 01) not in `taken`, case aside.
  function free(prefix, taken) {
    const used = lower(taken);
    let n = 1, id; do { id = `${prefix}${String(n++).padStart(2, '0')}`; } while (used.has(id.toLowerCase()));
    return id;
  }

  const reqOf = ctx => {
    const r = ctx && ctx.requirement;
    return r && r.id != null && String(r.id) !== '' ? { id: String(r.id), elements: Array.isArray(r.elements) ? r.elements : [] } : { error: 'There is no requirement to add this to. Open a requirement (or an item that carries one) first.' };
  };
  // The requirement's mapped elements that the model resolves, in order.
  const mapped = (r, model) => (model ? r.elements.map(n => C().resolveElement(model, n)).filter(Boolean) : []);
  // The element the person pointed at (the wizard's right-click), when the model resolves it: it replaces the requirement's own guess.
  const picked = ctx => { const n = ctx && ctx.element; const el = n && ctx.model ? C().resolveElement(ctx.model, String(n)) : null; return el || null; };
  const noElement = r => ({ error: `${r.id} has no mapped element in the model. Map it to elements first: the new file names one.` });
  // Whether a relationship into the element (or what it holds) is declared d.authenticated yes: such a screen needs a forbidden case too.
  function behindAuth(model, el) {
    const inside = id => { for (let c = model.elements.get(id); c; c = c.parent ? model.elements.get(c.parent) : null) if (c.id === el.id) return true; return false; };
    return model.rels.some(x => C().get(x, 'd.authenticated') === 'yes' && inside(x.dst));
  }

  // ---- acceptance criterion: acceptance/<req>-ac-NN.yaml, the shape Core.acceptanceClauses reads
  function ac(ctx) {
    const r = reqOf(ctx); if (r.error) return r;
    const pk = picked(ctx), els = pk ? [pk] : mapped(r, ctx.model); if (!els.length) return noElement(r);
    const el = els.find(e => e.tags.has('UI')) || els[0], ui = el.tags.has('UI');
    const id = free(`${safe(r.id)}-ac-`, ctx.taken);
    const lines = [`id: ${esc(id)}`, `requirement: ${yq(r.id)}`, `element: ${yq(ctx.model.label(el.id))}`, `verified_by: [\${1|${ui ? 'ui,api' : 'api,ui'},event,p|}]`];
    if (ctx.quote) lines.splice(2, 0, `source: ${yq(ctx.quote)}`); // the sentence this criterion covers, quoted from the page (data, escaped)
    if (ui) {
      const states = ['ready', 'loading', 'empty', 'error', ...(behindAuth(ctx.model, el) ? ['forbidden'] : [])];
      let n = 2;
      lines.push(`states: [${stop(n++, states.join(', '))}]`, 'locators: {}', 'cases:');
      for (const s of states) lines.push(`  - state: ${s}`, `    given: "${stop(n++, 'TODO given')}"`, `    when: "${stop(n++, 'TODO when')}"`, `    then: "${stop(n++, 'TODO then')}"`);
    } else lines.push('cases:', `  - given: "${stop(2, 'TODO given')}"`, `    when: "${stop(3, 'TODO when')}"`, `    then: "${stop(4, 'TODO then')}"`);
    return { path: `acceptance/${id}.yaml`, mode: 'new', template: `${lines.join('\n')}\n$0` };
  }

  // ---- test scenario: test-scenarios/<req>-ts-NN.yaml, the flat layout the .feature import writes; repro_of when it is for a bug line
  function ts(ctx) {
    const item = ctx && ctx.item, line = ctx && ctx.line;
    if (item && !line) return { error: 'Say which bug line the test reproduces.' };
    const r = item ? (ctx.requirement ? reqOf(ctx) : (W().reqs(item).length ? { id: String(W().reqs(item)[0]) } : null)) : reqOf(ctx);
    if (r && r.error) return r;
    // A bug with no requirement still gets its repro test (records.js allows repro_of instead of requirement); it is named by the line like Work.reproStub.
    const id = r ? free(`${safe(r.id)}-ts-`, ctx.taken) : (() => { const base = `${safe(item.id)}-repro-${safe(line.id)}`; let id = base; for (let n = 2; lower(ctx.taken).has(id.toLowerCase()); n++) id = `${base}-${n}`; return id; })();
    const pk = picked(ctx);
    const lines = [`id: ${esc(id)}`, ...(r ? [`requirement: ${yq(r.id)}`] : []), ...(pk ? [`element: ${yq(ctx.model.label(pk.id))}`] : []), ...(item ? [`repro_of: ${yq(W().lineRef(item, line))}`] : []),
      `title: "${stop(1, 'title')}"`, 'given:', `  - "${stop(2, 'given')}"`, 'when:', `  - "${stop(3, 'when')}"`, 'then:', `  - "${stop(4, 'then')}"`, 'by: qa'];
    return { path: `test-scenarios/${id}.yaml`, mode: 'new', template: `${lines.join('\n')}\n$0` };
  }

  // ---- quality scenario: scenarios/<id>.yaml, the record Core.qualityScenario writes (artifact, attribute, measure; the measure a proposal)
  function qas(ctx) {
    const r = reqOf(ctx); if (r.error) return r;
    const pk = picked(ctx), els = pk ? [pk] : mapped(r, ctx.model); if (!els.length) return noElement(r);
    const id = free(`QAS-${safe(r.id)}-`, ctx.taken);
    const lines = [`id: ${esc(id)}`, `attribute: "${stop(1, 'attribute')}"`, 'title: "$1"', `artifact: ${yq(els[0].name)}`,
      `stimulus: "${stop(2, 'stimulus')}"`, `environment: "${stop(3, 'environment')}"`, `response: "${stop(4, 'response')}"`,
      `measure: { metric: "${stop(5, 'metric')}", op: "\${6|<=,>=,<,>,==|}", value: ${stop(7, '0')}, unit: "${stop(8, 'unit')}" }`,
      'measure_status: proposed   # a proposal: remove this line once the business has agreed the measure', `requirement: ${yq(r.id)}`];
    return { path: `scenarios/${id}.yaml`, mode: 'new', template: `${lines.join('\n')}\n$0` };
  }

  // ---- bug line: appended to the open work item file where Work.addLines puts it (id = Work.nextLineId, tombstones included)
  const SUM = '@@BUG@@', ACT = '@@ACT@@';
  function bug(ctx) {
    const item = ctx && ctx.item, text = ctx && typeof ctx.text === 'string' ? ctx.text : null;
    if (!item || text == null) return { error: 'Open a bug item first.' };
    if (!W().isRepo(item)) return { error: `${item.id} is not a repo item, and only a repo item carries bug lines.` };
    const made = W().addLines(text, item, [{ summary: SUM, actual: ACT }]);
    if (made.error) return { error: made.error };
    // What addLines added, as whole lines: everything else in the file stays where it is.
    const before = text.replace(/\s*$/, '').split('\n'), after = made.text.replace(/\n$/, '').split('\n');
    let pre = 0; while (pre < before.length && before[pre] === after[pre]) pre++;
    let suf = 0; while (suf < before.length - pre && before[before.length - 1 - suf] === after[after.length - 1 - suf]) suf++;
    const added = after.slice(pre, after.length - suf);
    const body = added.map(l => esc(l).replace(SUM, stop(1, 'what is wrong')).replace(ACT, stop(2, 'what you saw'))).join('\n');
    const offset = text.split('\n').slice(0, pre).reduce((n, l) => n + l.length + 1, 0);
    return pre < before.length ? { path: item._path, mode: 'append', offset, template: `${body}\n$0` }
      : { path: item._path, mode: 'append', offset: before.join('\n').length, template: `\n${body}$0` };
  }

  // ---- screen: a member of designc.json ui.screens, in the form the file already uses
  // A JSON text's objects with the offsets of their members. The text is known to parse, so this is lax.
  function scan(text) {
    let i = 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
    const string = () => { i++; while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1; i++; };
    function value() {
      ws(); const s = i, c = text[i];
      if (c === '{') {
        const members = []; i++; ws();
        while (text[i] !== '}') {
          ws(); const ks = i; string(); const key = JSON.parse(text.slice(ks, i)); ws(); i++;
          members.push({ key, ks, v: value() }); ws(); if (text[i] === ',') i++;
        }
        i++; return { type: 'object', s, e: i, members };
      }
      if (c === '[') { i++; ws(); while (text[i] !== ']') { value(); ws(); if (text[i] === ',') i++; ws(); } i++; return { type: 'array', s, e: i }; }
      if (c === '"') { string(); return { type: 'string', s, e: i }; }
      while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
      return { type: 'literal', s, e: i };
    }
    return value();
  }
  const indentAt = (text, pos) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', pos - 1) + 1))[0];
  const child = (o, key) => (o && o.type === 'object' ? o.members.find(m => m.key === key) : null);

  function screen(ctx) {
    const text = ctx && typeof ctx.text === 'string' ? ctx.text : null;
    if (text == null) return { error: 'designc.json could not be read.' };
    let cfg; try { cfg = JSON.parse(text); } catch (e) { return { error: `designc.json is not valid JSON (${e.message}). Fix it first.` }; }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return { error: 'designc.json is not an object.' };
    const known = [...new Set([...Object.keys(cfg.repos || {}), ...Object.entries(cfg.references || {}).filter(([, r]) => !(r && r.kind === 'data')).map(([k]) => k)])];
    const sc = cfg.ui && typeof cfg.ui === 'object' ? cfg.ui.screens : undefined;
    if (cfg.ui !== undefined && (!cfg.ui || typeof cfg.ui !== 'object' || Array.isArray(cfg.ui))) return { error: 'designc.json ui is not an object; edit it by hand.' };
    if (sc !== undefined && (!sc || typeof sc !== 'object' || Array.isArray(sc))) return { error: 'designc.json ui.screens is not an object; edit it by hand.' };
    // Repo-grouped when the config already groups by repo (the group the person is looking at, else the first), or has no screens yet and reads split repos.
    const groups = [...new Set(US().entries(sc, known).entries.filter(e => e.form === 'repo').map(e => e.repo))];
    const repos = Object.keys(cfg.repos || {});
    const group = groups.length ? (groups.includes(ctx.repo) ? ctx.repo : groups[0]) : (!sc || !Object.keys(sc).length) && repos.length ? (repos.includes(ctx.repo) ? ctx.repo : repos[0]) : null;
    const keys = ['ui', 'screens', ...(group ? [group] : [])];
    const leaf = `"\${1:Name}": ["\${2:src/pages/Name/**}"]`;
    // Down to the deepest object that exists; what is missing below it is written whole.
    let node = scan(text), depth = 0;
    while (depth < keys.length) { const m = child(node, keys[depth]); if (!m) break; if (m.v.type !== 'object') return { error: `designc.json ${keys.slice(0, depth + 1).join('.')} is not an object; edit it by hand.` }; node = m.v; depth++; }
    const member = (rest, ind) => (rest.length ? `${esc(JSON.stringify(rest[0]))}: {\n${ind}  ${member(rest.slice(1), `${ind}  `)}\n${ind}}` : leaf);
    const rest = keys.slice(depth);
    const base = indentAt(text, node.s);
    if (!node.members.length) {
      const ind = `${base}  `;
      return { path: 'designc.json', mode: 'append', offset: node.s + 1, template: `\n${ind}${member(rest, ind)}\n${base}$0` };
    }
    const last = node.members[node.members.length - 1], multi = text.slice(node.s, node.members[0].ks).includes('\n');
    const ind = multi ? indentAt(text, node.members[0].ks) : '';
    return { path: 'designc.json', mode: 'append', offset: last.v.e, template: `,${multi ? `\n${ind}` : ' '}${member(rest, ind)}$0` };
  }

  const KINDS = { ac, ts, qas, bug, screen };
  function build(kind, ctx) {
    const f = KINDS[kind];
    return f ? f(ctx || {}) : { error: `Unknown kind ${kind}.` };
  }
  // The file the "Write acceptance criteria" button opens: every value that is the person's to write is a TODO (the gate refuses it until written). element: an already quoted yaml string, or null.
  function todoAcceptance({ id, requirement, element }) {
    const cases = ['ready', 'loading', 'empty', 'error'].map(st => `  - state: ${st}\n    given: TODO\n    then: TODO\n`).join('');
    return `id: ${id}\nrequirement: ${requirement != null ? requirement : 'TODO'}\nelement: ${element != null ? element : 'TODO'}   # elements.json id, e.g. System/Container/Component\nstates: [ready, loading, empty, error]   # add forbidden behind a sign-in\nlocators:\n  heading: { role: heading, name: TODO }\n# ux:                       # optional: keyboard, focus and breakpoint checks in the generated spec\n#   keyboard: true\n#   focus_order: [heading]   # locator names in tab order\n#   breakpoints: [375, 768]\ncases:\n${cases}`;
  }

  return { build, esc, todoAcceptance };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AddSnippets;
