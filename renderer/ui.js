/* designc desktop: UI packs and screen specs. Pure, no I/O, no dependencies.
   Dual-load like renderer/domain.js: <script src="ui.js"> after ui-schemas.js and before core.js in the renderer,
   require("./ui.js") from core.js and tests (no Python mirror since A2). docs/ui-contract.md says what the pieces are.
   A UI pack (components + templates, source: a kind: ui registry) is pinned into ui/pack/. A screen spec
   (ui/specs/<screen>.json) fills a template's slots with the pack's components. The checks are a port of the
   standalone kit's validate.ts: pack (check 1), spec (check 2), states (check 3) and the holdout clause. */
const Ui = (() => {
  const S = typeof require === 'function' && typeof module === 'object' ? require('./ui-schemas.js') : UiSchemas;
  const UM = typeof require === 'function' && typeof module === 'object' ? require('./ui-modal.js') : UiModal;
  // Token groups a spec may use. The groups are read from the project's W3C design-tokens/tokens.json.
  const CLOSED_TOKEN_GROUPS = ['space', 'color', 'density', 'tone'];
  const REQUIRED_STATES = ['ready', 'loading', 'empty', 'error'];
  // A loading or error state is reached by a data event, not a click: these are the event names the example spec uses.
  const DATA_EVENT = { loading: 'data requested', error: 'request fails', empty: 'no match' };
  // THE rule for "is this a UI element": the element itself, or the nearest ancestor that carries it, is tagged UI. `e` is `{tags (a Set or an
  // array), ...}`; parentOf(e) gives the parent element or null. One place for the screen-spec step (Flow), the gaps and the gate (U2).
  const isUiTagged = (e, parentOf = x => x.parent) => { for (let c = e, n = 0; c && n < 50; c = parentOf(c), n++) if (c.tags && (c.tags.has ? c.tags.has('UI') : c.tags.includes('UI'))) return true; return false; };
  const uiElementNames = (elements, parentOf = e => e.parent) => (Array.isArray(elements) ? elements : []).filter(e => isUiTagged(e, parentOf)).map(e => e.name);
  // THE rule for "is this record still the template the Write button left" (kind: 'acceptance' | 'scenario' | 'quality'): a value that IS or STARTS WITH
  // TODO; the word inside real prose is not. Any placeholder left means unfinished, so a partly filled file counts too. For an acceptance case, a
  // given/when/then that is only its own field name (given: "given", the old + Add snippet's placeholder), trimmed and case-insensitive, counts as well;
  // "given a booking" does not. Scenarios and quality records do not take that extra rule. Flow.unfinished is this rule
  // (flow, gaps, next step) and Core.gate uses it for an acceptance criterion left as a TODO.
  function unfinished(kind, rec) {
    if (!rec || typeof rec !== 'object') return false;
    const todo = v => typeof v === 'string' && /^\s*TODO/.test(v);
    const any = v => Array.isArray(v) ? v.some(any) : todo(v);
    if (kind === 'acceptance') {
      const bare = (v, w) => Array.isArray(v) ? v.some(x => bare(x, w)) : typeof v === 'string' && v.trim().toLowerCase() === w;
      const locs = rec.locators && typeof rec.locators === 'object' ? Object.values(rec.locators) : [];
      return any(rec.element) || any(rec.requirement) || locs.some(l => l && any(l.name))
        || (Array.isArray(rec.cases) ? rec.cases : []).some(c => c && (any(c.given) || any(c.then) || any(c.when) || bare(c.given, 'given') || bare(c.when, 'when') || bare(c.then, 'then')));
    }
    if (kind === 'scenario') return any(rec.title) || any(rec.given) || any(rec.when) || any(rec.then);
    if (kind === 'quality') {
      const m = rec.measure && typeof rec.measure === 'object' ? rec.measure : {};
      return ['title', 'artifact', 'stimulus', 'response', 'attribute'].some(k => any(rec[k])) || any(m.metric) || any(m.unit)
        || rec.attribute === 'attribute' || rec.stimulus === 'stimulus' || rec.response === 'response' || m.metric === 'metric';
    }
    return false;
  }
  // designc.json `ui.required`: a registry makes a screen spec mandatory for every UI element of a work item. Only `true` turns it on;
  // anything else is off, and a value that is neither true nor false (nor absent) is said so ({on, problem}).
  function requiredSetting(cfg) {
    const u = cfg && typeof cfg.ui === 'object' && cfg.ui && !Array.isArray(cfg.ui) ? cfg.ui : null;
    if (!u || u.required === undefined || u.required === false) return { on: false, problem: null };
    if (u.required === true) return { on: true, problem: null };
    return { on: false, problem: `designc.json ui.required is ${JSON.stringify(u.required)}. Use true or false; it is read as off.` };
  }
  // The same, as the extra inputs of Core.gate: nothing at all when off, so a registry without the setting gets the inputs it always had.
  function requiredInput(cfg) { const r = requiredSetting(cfg); return { ...(r.on ? { uiRequired: true } : {}), ...(r.problem ? { uiRequiredProblem: r.problem } : {}) }; }
  // Same list as Core.LOCATOR_ROLES (test/ui.test.js holds them together): spec locators join acceptance and parity.
  const LOCATOR_ROLES = ['alert', 'button', 'cell', 'checkbox', 'combobox', 'dialog', 'form', 'grid', 'heading', 'img', 'label', 'link', 'list', 'listitem', 'main', 'navigation', 'option', 'radio', 'region', 'row', 'searchbox', 'status', 'switch', 'tab', 'table', 'tabpanel', 'textbox'];
  const isMap = v => v != null && typeof v === 'object' && !Array.isArray(v);
  const normal = t => String(t).replace(/\r\n/g, '\n');
  // A value in a sentence: primitives as JS prints them, anything else as compact JSON.
  const show = v => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));
  const canon = v => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : isMap(v) ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));

  // sha256 of a string's UTF-8 bytes, as lower-case hex. Pure, so the renderer can hash a handover's text without crypto.
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256(text) {
    const bytes = new TextEncoder().encode(String(text));
    const n = bytes.length, total = (((n + 9 + 63) >> 6) << 6), buf = new Uint8Array(total);
    buf.set(bytes); buf[n] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, Math.floor((n * 8) / 4294967296)); dv.setUint32(total - 4, (n * 8) >>> 0);
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Array(64);
    const rr = (x, k) => (x >>> k) | (x << (32 - k));
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        w[i] = (w[i - 16] + (rr(a, 7) ^ rr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rr(b, 17) ^ rr(b, 19) ^ (b >>> 10))) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
        const t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) >>> 0; });
    }
    return H.map(v => v.toString(16).padStart(8, '0')).join('');
  }

  // ---------- a small JSON Schema checker ----------
  // The subset docs/ui-*.schema.json uses: type, enum, const, pattern, minLength, minItems, minProperties, minimum,
  // required, properties, additionalProperties, items, allOf with if/then, oneOf and local $ref. Messages are Ajv's
  // in spirit.
  const kindOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v);
  const typeOk = (t, v) => { const k = kindOf(v); return t === k || (t === 'number' && k === 'integer'); };
  function resolve(ref, root) {
    const [base, ptr] = ref.split('#');
    const doc = base ? S[base] : root;
    let node = doc;
    for (const part of (ptr || '').split('/').filter(Boolean)) node = node && node[part];
    return { schema: node, root: doc };
  }
  function check(schema, v, root, at, out) {
    if (schema.$ref) { const r = resolve(schema.$ref, root); return check(schema.description ? { ...r.schema, description: schema.description } : r.schema, v, r.root, at, out); }
    // rule: what the schema says this value is, so a refusal teaches the shape (not for the whole document, whose description is long).
    const bad = msg => out.push({ at: at || '/', msg, ...(at && schema.description ? { rule: schema.description.length > 240 ? `${schema.description.slice(0, 237)}...` : schema.description } : {}) });
    if (schema.type && !typeOk(schema.type, v)) return bad(`must be ${schema.type}`);
    if (schema.enum && !schema.enum.some(x => canon(x) === canon(v))) bad(`must be equal to one of the allowed values (${schema.enum.join(', ')})`);
    if (schema.const !== undefined && canon(schema.const) !== canon(v)) bad(`must be equal to constant`);
    if (typeof v === 'string') {
      if (schema.pattern && !new RegExp(schema.pattern).test(v)) bad(`must match pattern "${schema.pattern}"`);
      if (schema.minLength != null && [...v].length < schema.minLength) bad(`must NOT have fewer than ${schema.minLength} characters`);
    }
    if (typeof v === 'number' && schema.minimum != null && v < schema.minimum) bad(`must be >= ${schema.minimum}`);
    if (Array.isArray(v)) {
      if (schema.minItems != null && v.length < schema.minItems) bad(`must NOT have fewer than ${schema.minItems} items`);
      if (schema.items) v.forEach((x, i) => check(schema.items, x, root, `${at}/${i}`, out));
    }
    if (isMap(v)) {
      if (schema.minProperties != null && Object.keys(v).length < schema.minProperties) bad(`must NOT have fewer than ${schema.minProperties} properties`);
      for (const r of schema.required || []) if (!(r in v)) bad(`must have required property '${r}'`);
      const props = schema.properties || {};
      for (const k of Object.keys(v)) {
        if (k in props) check(props[k], v[k], root, `${at}/${k}`, out);
        else if (schema.additionalProperties === false) bad(`must NOT have additional properties: '${k}'`);
        else if (isMap(schema.additionalProperties)) check(schema.additionalProperties, v[k], root, `${at}/${k}`, out);
      }
    }
    for (const sub of schema.allOf || []) {
      if (sub.if) {
        const probe = []; check(sub.if, v, root, at, probe);
        if (!probe.length && sub.then) check(sub.then, v, root, at, out);
      } else check(sub, v, root, at, out);
    }
    if (schema.oneOf) {
      const hits = schema.oneOf.filter(s => { const probe = []; check(s, v, root, at, probe); return !probe.length; });
      if (hits.length !== 1) bad('must match exactly one schema in oneOf');
    }
  }
  // validate('ui-screen-spec', doc): [{at, msg}], empty when the document fits.
  function validate(id, doc) {
    const root = S[`${id}.schema.json`], out = [];
    check(root, doc, root, '', out);
    return out;
  }

  // ---------- tokens ----------
  // tokenGroups(text): the W3C design-tokens file as {group: [token names]}. A token's name is its path below the
  // group, joined with dots (`primary`, `size.large`). null when the file is absent or does not parse.
  function tokenGroups(text) {
    if (text == null) return null;
    let doc; try { doc = JSON.parse(text); } catch { return null; }
    if (!isMap(doc)) return null;
    const groups = {};
    const walk = (node, path, group) => {
      for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('$') || !isMap(v)) continue;
        if ('$value' in v) (groups[group] = groups[group] || []).push([...path, k].join('.'));
        else walk(v, [...path, k], group);
      }
    };
    for (const [g, v] of Object.entries(doc)) if (!g.startsWith('$') && isMap(v)) { if ('$value' in v) continue; walk(v, [], g); }
    return groups;
  }

  // ---------- reading the pack ----------
  const fmt = (file, at, msg, fix) => `${file}${at && at !== '/' ? ' ' + at : ''}: ${msg}${fix ? '. ' + fix : ''}`;
  function parseJson(f, out) {
    try { return JSON.parse(f.text); } catch { out.push(`${f.path} does not parse as JSON`); return null; }
  }
  const baseName = p => p.split('/').pop().replace(/\.json$/, '');
  // Where a missing or minted component is fixed. With the pack's registry reachable from this project it is all here: Bind in the UI
  // list (which re-pins) and Compose's add_pack_component; otherwise only the pack registry can do it.
  const BIND_FIRST = 'Bind it in the pack registry (UI list, Bind), then Re-pin here';
  const BIND_HERE = 'Bind it in the UI list here (Bind), which also re-pins';
  const NOT_IN_PACK = 'Use a catalogued component, or have the catalogue stage mint a manifest and get it bound';
  const NOT_IN_PACK_HERE = 'Use a catalogued component, or ask the agent to add the real component to the pack (add_pack_component): it shows one card here';
  // readPack({components: [{path, text}], templates: [...]}, groups): {components: Map, templates: Map, problems: [text]}.
  // `where` names the folder the token-file problem is reported against ('ui/pack' in a project, 'ui/components' in a kind: ui registry).
  function readPack({ components = [], templates = [] }, groups, where = 'ui/pack') {
    const problems = [], comps = new Map(), tpls = new Map();
    const tokenNames = Object.keys(groups || {}).filter(g => CLOSED_TOKEN_GROUPS.includes(g));
    let needTokens = false;
    for (const f of components) {
      const m = parseJson(f, problems);
      if (m === null) continue;
      for (const e of validate('ui-component-manifest', m)) problems.push(fmt(f.path, e.at, `schema: ${e.msg}`));
      if (!isMap(m)) continue;
      if (comps.has(m.name)) problems.push(fmt(f.path, '/name', `Duplicate component '${m.name}' (also in ${comps.get(m.name).file})`));
      if (typeof m.name === 'string' && baseName(f.path) !== m.name) { /* a note, see clauses */ }
      if (isMap(m.props)) for (const [p, def] of Object.entries(m.props)) {
        if (!isMap(def) || def.type !== 'token' || typeof def.token !== 'string') continue;
        if (!groups) needTokens = true;
        else if (!groups[def.token]) problems.push(fmt(f.path, `/props/${p}`, `Unknown token group '${def.token}'`, `Add it to design-tokens/tokens.json or use one of: ${tokenNames.join(', ')}`));
      }
      if (typeof m.name === 'string' && !comps.has(m.name)) comps.set(m.name, { file: f.path, m });
    }
    if (needTokens) problems.push(`${where}: a component has a token prop, but design-tokens/tokens.json is missing or does not parse${where === 'ui/pack' ? '' : ' in this registry'}. Add it, with the groups space, color, density and tone`);
    for (const f of templates) {
      const t = parseJson(f, problems);
      if (t === null) continue;
      for (const e of validate('ui-template', t)) problems.push(fmt(f.path, e.at, `schema: ${e.msg}`));
      if (isMap(t) && typeof t.name === 'string') tpls.set(t.name, { file: f.path, t });
    }
    // `provides` on a template claims something about its `layout` component, so it needs one.
    for (const [, { file, t }] of tpls) if (UM.provides(t, 'modal') && !isMap(t.layout)) problems.push(fmt(file, '/provides', `Template '${t.name}' provides modal but has no layout`, 'Name the layout component that provides it (layout), or remove provides and mark the library component that does'));
    return { components: comps, templates: tpls, problems };
  }

  // The token groups the components of a pack name (token-typed props), sorted.
  function tokenNeeds({ components = [] }) {
    const out = new Set();
    for (const f of components) {
      let m; try { m = JSON.parse(f.text); } catch { continue; }
      if (isMap(m) && isMap(m.props)) for (const def of Object.values(m.props)) if (isMap(def) && def.type === 'token' && typeof def.token === 'string') out.add(def.token);
    }
    return [...out].sort();
  }
  // In a kind: ui registry the gate reads ui/components and ui/templates against the registry's own tokens file.
  // libraryClauses({components, templates}, tokensText): gate clauses of kind `ui`; none when the registry has no pack files.
  function libraryClauses(lib, tokens) {
    const { components = [], templates = [] } = lib || {};
    if (!components.length && !templates.length) return [];
    const r = readPack({ components: [...components].sort(byPath2), templates: [...templates].sort(byPath2) }, tokenGroups(tokens), 'ui/components');
    return r.problems.map(text => ({ kind: 'ui', text }));
  }
  // mint_ui_component: does the registry's tokens file carry the groups the component names? {error} refuses before the card;
  // {note} is shown on the card (no tokens file yet); {} when there is nothing to say.
  function catalogueTokens(doc, tokensText) {
    const need = tokenNeeds({ components: [{ text: JSON.stringify(doc) }] });
    if (!need.length) return {};
    if (tokensText == null) return { note: `design-tokens/tokens.json is still needed in this registry for the token prop${need.length > 1 ? 's' : ''} naming ${need.join(', ')}: add it, with those groups, before the pack can be pinned.` };
    const groups = tokenGroups(tokensText);
    if (!groups) return { error: 'design-tokens/tokens.json in this registry does not parse as a W3C tokens file, so the token props cannot be checked. Fix it, then mint again.' };
    const missing = need.filter(g => !groups[g]), have = Object.keys(groups).filter(g => CLOSED_TOKEN_GROUPS.includes(g));
    return missing.length ? { error: `The token group ${missing.map(g => `'${g}'`).join(', ')} is not in this registry's design-tokens/tokens.json. Available groups: ${have.join(', ') || 'none'}. Use one of them, or add the group to the file first.` } : {};
  }
  // pinTokens({src, projectTokens, sourceTokens, registry}): what Pin does about tokens. The pack itself broken is {error, where: 'pack'};
  // the project's tokens file short of a group is {error, where: 'project'}; a project with no file takes the pack registry's when it
  // satisfies the pack ({copy: text}). A pack with no token props is {} and never mentions tokens.
  function pinTokens({ src, projectTokens, sourceTokens, registry }) {
    const need = tokenNeeds(src);
    const own = readPack(src, Object.fromEntries(need.map(g => [g, []])));
    if (own.problems.length) return { error: `The pack in ${registry} has problems: ${own.problems[0]}${own.problems.length > 1 ? ` (and ${own.problems.length - 1} more)` : ''}. Fix it there, then pin.`, where: 'pack' };
    if (!need.length) return {};
    const list = g => g.map(x => `'${x}'`).join(', ');
    if (projectTokens != null) {
      const groups = tokenGroups(projectTokens);
      if (!groups) return { error: "This project's design-tokens/tokens.json does not parse, and the pack's token props need it. Fix the file in this project, then pin.", where: 'project' };
      const missing = need.filter(g => !groups[g]);
      return missing.length ? { error: `This project's design-tokens/tokens.json lacks the token group ${list(missing)} that the pack needs. Add ${missing.length > 1 ? 'them' : 'it'} to this project's file (it is not overwritten), then pin.`, where: 'project' } : {};
    }
    if (sourceTokens == null) return { error: `This project has no design-tokens/tokens.json, and neither has the pack registry. The pack registry ${registry} needs one with the group${need.length > 1 ? 's' : ''} ${list(need)}: add it there, then pin.`, where: 'pack' };
    const sg = tokenGroups(sourceTokens);
    if (!sg) return { error: `design-tokens/tokens.json in ${registry} does not parse. Fix it there, then pin.`, where: 'pack' };
    const sm = need.filter(g => !sg[g]);
    if (sm.length) return { error: `design-tokens/tokens.json in ${registry} lacks the token group ${list(sm)} the pack names. Fix it there, then pin.`, where: 'pack' };
    return { copy: sourceTokens };
  }

  // ---------- checking a spec ----------
  function flattenSlots(slots, prefix = '') {
    const out = new Map();
    for (const [name, s] of Object.entries(isMap(slots) ? slots : {})) {
      if (!isMap(s)) continue;
      const p = prefix ? `${prefix}.${name}` : name;
      out.set(p, s);
      for (const [k, v] of flattenSlots(s.subslots, p)) out.set(k, v);
    }
    return out;
  }
  // checkSpec(file, text, ctx): problems (clause texts) and notes for one spec. ctx: {pack, groups, reach (the pack's registry can be read from this project: the words say where to fix it)}. Returns
  // {problems, notes, spec} (spec is null when it does not parse).
  function checkSpec(file, text, { pack, groups, reach = false }) {
    const problems = [], notes = [];
    const err = (at, msg, fix) => problems.push(fmt(file, at, msg, fix));
    const note = (at, msg, fix) => notes.push(fmt(file, at, msg, fix));
    const BIND = reach ? BIND_HERE : BIND_FIRST;
    let spec; try { spec = JSON.parse(text); } catch { return { problems: [`${file} does not parse as JSON`], notes, spec: null }; }
    for (const e of validate('ui-screen-spec', spec)) err(e.at, `schema: ${e.msg}`, e.rule && `Rule: ${e.rule}`);
    if (!isMap(spec)) return { problems, notes, spec: null };
    // Without the pack or its template the slots cannot be checked, but the state graph and the catalogue names still can: every clause is listed at once.
    if (!pack) { err('/template', 'No UI pack is pinned, so the template and components cannot be checked', 'Pin the pack from its kind: ui registry'); checkStates(spec, err, note); return { problems, notes, spec }; }
    const tpl = pack.templates.get(spec.template);
    if (!tpl) {
      err('/template', `Unknown template '${show(spec.template)}'`, `Use one of: ${[...pack.templates.keys()].join(', ')}`);
      for (const [path, placements] of Object.entries(isMap(spec.slots) ? spec.slots : {})) if (Array.isArray(placements)) placements.forEach((pl, i) => { if (isMap(pl) && !pack.components.get(pl.component)) err(`/slots/${path}/${i}/component`, `'${show(pl.component)}' is not in the catalogue`, reach ? NOT_IN_PACK_HERE : NOT_IN_PACK); });
      checkStates(spec, err, note);
      return { problems, notes, spec };
    }
    if (tpl.t.status !== 'bound') err('/template', `Template '${spec.template}' is ${show(tpl.t.status)}, not bound`, BIND);
    const slots = flattenSlots(tpl.t.slots);
    const data = isMap(spec.data) ? spec.data : {};
    const usedData = new Set(), ids = new Set();
    for (const [path, placements] of Object.entries(isMap(spec.slots) ? spec.slots : {})) {
      if (!Array.isArray(placements)) continue;
      const slot = slots.get(path);
      if (!slot) { err(`/slots/${path}`, `Template '${spec.template}' has no slot '${path}'`, `Slots are: ${[...slots.keys()].join(', ')}`); continue; }
      if (slot.max !== undefined && placements.length > slot.max) err(`/slots/${path}`, `Slot '${path}' takes at most ${slot.max}, got ${placements.length}`);
      placements.forEach((pl, i) => {
        if (!isMap(pl)) return;
        const at = `/slots/${path}/${i}`;
        if (pl.id) { if (ids.has(pl.id)) err(`${at}/id`, `Duplicate id '${show(pl.id)}'`); ids.add(pl.id); }
        else note(at, 'No id: the visual check cannot map this element back to the spec');
        const entry = pack.components.get(pl.component);
        if (!entry) { err(`${at}/component`, `'${show(pl.component)}' is not in the catalogue`, reach ? NOT_IN_PACK_HERE : NOT_IN_PACK); return; }
        const m = entry.m;
        if (m.status === 'planned') note(`${at}/component`, `'${m.name}' is planned: it does not exist yet, so the build must make it before this screen`);
        else if (m.status !== 'bound') err(`${at}/component`, `'${m.name}' is ${show(m.status)}, not bound`, BIND);
        const accepts = Array.isArray(slot.accepts) ? slot.accepts : [];
        if (!accepts.includes(m.category)) err(`${at}/component`, `'${m.name}' is a ${show(m.category)}; slot '${path}' accepts ${accepts.join(' | ')}`);
        const props = isMap(pl.props) ? pl.props : {};
        const mprops = isMap(m.props) ? m.props : {}, mdata = isMap(m.data) ? m.data : {};
        for (const [p, def] of Object.entries(mprops)) if (isMap(def) && def.required && !(p in props)) err(`${at}/props`, `'${m.name}' requires prop '${p}'`);
        for (const [p, v] of Object.entries(props)) {
          const def = mprops[p];
          if (!isMap(def)) {
            const hint = mdata[p] ? `'${p}' is a data prop: put it under bind` : `Allowed props: ${Object.keys(mprops).join(', ') || 'none'}`;
            err(`${at}/props/${p}`, `'${m.name}' has no prop '${p}'`, hint); continue;
          }
          if (def.type === 'enum' && Array.isArray(def.values) && !def.values.includes(v)) err(`${at}/props/${p}`, `'${show(v)}' is not one of ${def.values.join(' | ')}`);
          if (def.type === 'token' && groups && groups[def.token] && !groups[def.token].includes(String(v))) err(`${at}/props/${p}`, `'${show(v)}' is not a ${def.token} token`, `Use one of: ${groups[def.token].join(', ')}`);
          if (['string', 'action', 'node', 'icon'].includes(def.type) && typeof v !== 'string') err(`${at}/props/${p}`, 'Expected a string');
          if (def.type === 'number' && typeof v !== 'number') err(`${at}/props/${p}`, 'Expected a number');
          if (def.type === 'boolean' && typeof v !== 'boolean') err(`${at}/props/${p}`, 'Expected a boolean');
        }
        const bind = isMap(pl.bind) ? pl.bind : {};
        for (const [dp, def] of Object.entries(mdata)) if (isMap(def) && def.required && !(dp in bind)) err(`${at}/bind`, `'${m.name}' needs data '${dp}' (${show(def.shape)})`);
        for (const [dp, key] of Object.entries(bind)) {
          const def = mdata[dp];
          if (!isMap(def)) { err(`${at}/bind/${dp}`, `'${m.name}' has no data prop '${dp}'`); continue; }
          const d = data[key];
          if (!d) { err(`${at}/bind/${dp}`, `No data key '${show(key)}'`, 'Declare it under data with a shape and source'); continue; }
          usedData.add(key);
          if (d.shape !== def.shape) err(`${at}/bind/${dp}`, `'${show(key)}' is ${show(d.shape)}; '${m.name}.${dp}' expects ${show(def.shape)}`);
        }
      });
    }
    const filled = p => (isMap(spec.slots) && Array.isArray(spec.slots[p]) ? spec.slots[p].length : 0);
    for (const [path, slot] of slots) {
      const n = filled(path);
      const parent = path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : null;
      if ((slot.min || 0) > n && (!parent || filled(parent) > 0)) err(`/slots/${path}`, `Slot '${path}' needs at least ${slot.min}, got ${n}`);
    }
    for (const key of Object.keys(data)) if (!usedData.has(key)) note(`/data/${key}`, `Data '${key}' is declared but never shown`);
    if (typeof spec.screen === 'string' && baseName(file) !== spec.screen) note('/screen', `File name should be the screen name '${spec.screen}.json'`);
    checkStates(spec, err, note);
    return { problems, notes, spec };
  }

  // The state graph: one initial state, known names, every state reachable. Names shared with acceptance, parity
  // and QA bugs are checked in session D2.
  function checkStates(spec, err, note) {
    const states = isMap(spec.states) ? spec.states : {};
    const names = Object.keys(states);
    const st = n => (isMap(states[n]) ? states[n] : {});
    const initial = names.filter(n => st(n).initial);
    if (initial.length !== 1) err('/states', `Exactly one state is initial, found ${initial.length}${initial.length ? `: ${initial.join(', ')}` : ''}`);
    const missing = REQUIRED_STATES.filter(s => !(s in states));
    if (missing.length) note('/states', `No state named ${missing.join(', ')}`, "Acceptance asks for a case per required state. Add it, or name your main state 'ready'");
    const data = isMap(spec.data) ? spec.data : {};
    for (const n of names) {
      const s = st(n);
      for (const [where, keys] of [['data', Object.keys(isMap(s.data) ? s.data : {})], ['pending', Array.isArray(s.pending) ? s.pending : []], ['failed', Array.isArray(s.failed) ? s.failed : []]])
        for (const key of keys) if (!(key in data)) err(`/states/${n}/${where}/${key}`, `No data key '${show(key)}'`);
    }
    const edges = new Map();
    (Array.isArray(spec.transitions) ? spec.transitions : []).forEach((t, i) => {
      if (!isMap(t)) return;
      for (const a of ['click', 'fill', 'select']) if (isMap(t.on) && isMap(t.on[a]) && !LOCATOR_ROLES.includes(t.on[a].role)) err(`/transitions/${i}/on/${a}`, `Locator role '${show(t.on[a].role)}' is not an acceptance role`, `Use one of: ${LOCATOR_ROLES.join(', ')}`);
      for (const end of ['from', 'to']) if (!(t[end] in states)) err(`/transitions/${i}/${end}`, `No state '${show(t[end])}'`, `States are: ${names.join(', ')}`);
      edges.set(t.from, [...(edges.get(t.from) || []), t.to]);
    });
    if (initial.length === 1) {
      const seen = new Set([initial[0]]), todo = [initial[0]];
      while (todo.length) for (const n of edges.get(todo.pop()) || []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
      // Each suggestion gets a trigger no existing transition out of the initial state, and no earlier suggestion, uses (else UG008).
      const used = new Set((Array.isArray(spec.transitions) ? spec.transitions : []).filter(t => isMap(t) && t.from === initial[0]).map(t => JSON.stringify(t.on)));
      for (const n of names) if (!seen.has(n)) {
        const free = e => !used.has(JSON.stringify({ event: e }));
        let event = DATA_EVENT[n] && free(DATA_EVENT[n]) ? DATA_EVENT[n] : `${n} data arrives`;
        for (let k = 2; !free(event); k++) event = `${n} data arrives (${k})`;
        used.add(JSON.stringify({ event }));
        err(`/states/${n}`, `State '${n}' cannot be reached from '${initial[0]}'`, `No scenario can record it. Add a transition into it, for example ${JSON.stringify({ from: initial[0], to: n, on: { event } })}`);
      }
    }
    const locs = new Map();
    for (const [path, pls] of Object.entries(isMap(spec.slots) ? spec.slots : {})) {
      if (!Array.isArray(pls)) continue;
      for (const pl of pls) if (isMap(pl) && isMap(pl.locator)) {
        if (!LOCATOR_ROLES.includes(pl.locator.role)) err(`/slots/${path}`, `Locator role '${show(pl.locator.role)}' is not an acceptance role`, `Use one of: ${LOCATOR_ROLES.join(', ')}`);
        const k = `${pl.locator.role}|${pl.locator.name}`;
        if (locs.has(k)) note(`/slots/${path}`, `Locator ${show(pl.locator.role)} '${show(pl.locator.name)}' is used twice (also ${locs.get(k)})`, 'Parity and acceptance cannot tell them apart');
        locs.set(k, pl.id !== undefined && pl.id !== null && pl.id !== '' ? pl.id : path);
      }
    }
  }

  // ---------- holdout ----------
  // The holdout sample for one screen: a second set of values for the spec's data keys. The keys exist in the spec,
  // and no value equals the visible sample, or the holdout proves nothing.
  function checkHoldout(file, text, spec, specPath) {
    const problems = [];
    let h; try { h = JSON.parse(text); } catch { return [`${file} does not parse as JSON`]; }
    for (const e of validate('ui-holdout', h)) problems.push(fmt(file, e.at, `schema: ${e.msg}`));
    if (!isMap(h)) return problems;
    if (!spec) { problems.push(`${file} has no spec: ${baseName(file)} is not a screen in ui/specs/. Add the spec, or remove the holdout`); return problems; }
    const data = isMap(spec.data) ? spec.data : {};
    for (const [k, v] of Object.entries(h)) {
      if (!(k in data)) { problems.push(fmt(file, `/${k}`, `No data key '${k}' in ${specPath}`, `The spec declares: ${Object.keys(data).join(', ') || 'no data'}`)); continue; }
      if (isMap(data[k]) && data[k].sample !== undefined && canon(data[k].sample) === canon(v)) problems.push(fmt(file, `/${k}`, `The holdout for '${k}' equals the visible sample in ${specPath}`, 'Write different values: a holdout that matches the sample proves nothing'));
    }
    return problems;
  }

  // ---------- pins ----------
  // pins(ledger): the latest ui_pinned per pack (by _ts, later lines win ties).
  function pins(ledger) {
    const out = new Map(), at = new Map();
    for (const e of ledger || []) {
      if (e.kind !== 'ui_pinned' || !e.pack) continue;
      const ts = e._ts || 0;
      if (at.has(e.pack) && at.get(e.pack) > ts) continue;
      at.set(e.pack, ts); out.set(e.pack, { hash: e.hash, registry: e.registry || e.pack });
    }
    return out;
  }
  // The pack's files as relative path -> text, for hashing and for comparing a pin with its source registry.
  const rel = (p, prefix) => (p.startsWith(prefix) ? p.slice(prefix.length) : p);
  function packFiles({ components = [], templates = [] }, prefix) {
    return [...components, ...templates].map(f => ({ path: rel(f.path, prefix), text: f.text })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
  // A pack entry with status planned (a draft written by Start change from a mockup) is not part of the pinned pack.
  const isPlanned = f => { try { const m = JSON.parse(f.text); return !!m && m.status === 'planned'; } catch { return false; } };
  const withoutPlanned = ({ components = [], templates = [] }) => ({ components: components.filter(f => !isPlanned(f)), templates });
  const packHash = (files, hash) => hash(files.map(f => `${f.path}\n${normal(f.text)}\n`).join(''));
  // What a re-pin would change: files added, removed or edited, by relative path.
  function packDiff(before, after) {
    const a = new Map(before.map(f => [f.path, normal(f.text)])), b = new Map(after.map(f => [f.path, normal(f.text)]));
    return {
      added: [...b.keys()].filter(k => !a.has(k)).sort(),
      removed: [...a.keys()].filter(k => !b.has(k)).sort(),
      changed: [...b.keys()].filter(k => a.has(k) && a.get(k) !== b.get(k)).sort(),
    };
  }

  // ---------- gate clauses ----------
  // clauses({pack: {components, templates} (the ui/pack/ copy), specs, holdouts: [{path, text}], tokens: text|null,
  //   ledger, sources: {pack: {components, templates} | null}, acceptance: [{id, component, states, cases}] (Core.gate
  //   derives it: `component` is the last segment of the criterion's elements.json id), scenarios: [{id, screen?, steps}]
  //   (parity/scenarios/*.yaml, parsed), hash}): {clauses, notes, coverage}. Gate clauses of kind `ui`. Nothing runs
  //   unless a pack is copied or a spec exists. A source left out of `sources` is not compared. A criterion joins a spec by
  //   `component`, a scenario by `screen`; one with no matching spec is left alone. State rules R1, R2, R4, R5: stateRules.
  //   D3, check 4 (previewRules): uiElements (names of the model's elements tagged UI), previews {screen: {relpath: sha256}} (what is on
  //   disk under ui/previews/<screen>/) and specHashes {screen: sha256 of the spec file's bytes}.
  function clauses({ pack = { components: [], templates: [] }, specs = [], holdouts = [], tokens = null, ledger = [], sources = {}, acceptance = [], scenarios = [], previews = {}, specHashes = {}, uiElements = [], uiScoped = [], legacy = [], decisions = [], hash }) {
    const out = [], notes = [], coverage = [];
    const hasPack = pack.components.length + pack.templates.length > 0;
    if (!hasPack && !specs.length && !holdouts.length) return { clauses: out, notes, coverage };
    const push = (text, extra = {}) => out.push({ kind: 'ui', text, ...extra });
    const groups = tokenGroups(tokens);
    const pinned = pins(ledger);
    let readP = null, reach = false;
    if (hasPack) {
      const files = packFiles(withoutPlanned(pack), 'ui/pack/'); // a planned component is a draft of one not built yet: not part of what was pinned
      const h = packHash(files, hash);
      const pin = [...pinned.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([k, v]) => ({ pack: k, ...v }))[0];
      const latest = latestPin(ledger);
      const cur = latest || pin;
      if (!cur) push('ui/pack/ is not pinned: pin it from its kind: ui registry');
      else if (cur.hash !== h) push(`ui/pack/ was edited after it was pinned: restore it, or re-pin from the ${cur.registry} registry`, { pack: cur.pack });
      else if (Object.prototype.hasOwnProperty.call(sources, cur.pack)) {
        const src = sources[cur.pack];
        if (src == null) notes.push(`${cur.pack}: its registry could not be read, so whether a newer pack exists is unknown`);
        else if (packHash(packFiles(src, 'ui/'), hash) !== h) push(`${cur.pack} changed in its registry since it was pinned: re-pin to take it`, { pack: cur.pack });
      }
      readP = readPack({ components: [...pack.components].sort(byPath), templates: [...pack.templates].sort(byPath) }, groups);
      for (const p of readP.problems) push(p);
      reach = !!cur && Object.prototype.hasOwnProperty.call(sources, cur.pack) && sources[cur.pack] != null;
    }
    const parsed = new Map();
    for (const f of [...specs].sort(byPath)) {
      const r = checkSpec(f.path, f.text, { pack: readP, groups, reach });
      for (const p of r.problems) push(p, { path: f.path, ...(r.spec && typeof r.spec.screen === 'string' ? { screen: r.spec.screen } : {}) });
      notes.push(...r.notes);
      if (r.spec) parsed.set(baseName(f.path), { path: f.path, spec: r.spec });
    }
    const held = new Set();
    for (const f of [...holdouts].sort(byPath)) {
      const screen = baseName(f.path), s = parsed.get(screen);
      held.add(screen);
      for (const p of checkHoldout(f.path, f.text, s ? s.spec : null, s ? s.path : `ui/specs/${screen}.json`)) push(p, { path: f.path, screen });
    }
    for (const [screen, s] of [...parsed].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (!held.has(screen)) coverage.push(`${s.path}: no holdout sample (ui/holdout/${screen}.json), so a page hard-coded to the visible sample would pass`);
    stateRules({ parsed, acceptance, scenarios, push, coverage });
    hostRules({ parsed, push });
    if (readP) for (const { path, spec } of [...parsed.values()].sort(byPath2)) { const g = UM.gap(spec, (readP.templates.get(spec.template) || {}).t, [...readP.components.values()].map(c => c.m)); if (g) notes.push(fmt(path, '/host/mode', `UG012 ${g.message}`, g.fix)); }
    overlayRules({ parsed, push });
    previewRules({ parsed, acceptance, ledger, previews, specHashes, uiElements, push });
    // U2: the same check 4 for UI elements that are UI through an ancestor, when the registry requires it. Not project-wide clauses: they come
    // back apart (`scoped`) and block only the work items that carry the element (Core.scopedGate).
    const scoped = [];
    if (uiScoped.length) previewRules({ parsed, acceptance, ledger, previews, specHashes, uiElements: uiScoped, push: (text, extra = {}) => scoped.push({ kind: 'ui', text, required: true, ...extra }) });
    legacyRules({ parsed, legacy, decisions, ledger, previews, specHashes, readP, push, notes });
    return { clauses: out, notes, coverage, ...(scoped.length ? { scoped } : {}) };
  }
  // The spec's states are the spine (docs/ui-contract.md). R1: a criterion's states and cases must be in the spec (a state
  // outside the acceptance five is the acceptance clause's to say). R2: a parity step's state must be. R4: a spec state no step
  // records is coverage. R5: a commits transition cannot be recorded read-only; a state reachable only through such edges is uncovered.
  const ACCEPTANCE_STATES = ['ready', 'loading', 'empty', 'error', 'forbidden'];

  // B2: a spec with `host {screen, state, anchor}` is an overlay (a hosted spec). Cross-spec, so it runs here and not in checkSpec: the
  // host spec exists (and is not this one), has the state, has a placement with that id and a locator, has a click transition into the
  // state on exactly that locator, and is not itself hosted (one level only).
  function hostRules({ parsed, push }) {
    const placements = spec => Object.values(isMap(spec.slots) ? spec.slots : {}).flatMap(l => (Array.isArray(l) ? l : [])).filter(isMap);
    const loc = l => `${l.role} '${l.name}'`;
    for (const { path, spec } of [...parsed.values()].filter(x => isMap(x.spec) && isMap(x.spec.host)).sort(byPath2)) {
      const h = spec.host, extra = { path, screen: spec.screen };
      const say = (at, msg, fix) => push(fmt(path, `/host${at}`, msg, fix), extra);
      const mine = parsed.get(h.screen);
      if (typeof h.screen !== 'string' || h.screen === spec.screen) { say('/screen', `'${show(h.screen)}' cannot host itself`, 'Name the screen this overlay opens over'); continue; }
      if (!mine || !isMap(mine.spec)) { say('/screen', `'${h.screen}' is not a spec in ui/specs/`, 'Name the screen this overlay opens over'); continue; }
      const host = mine.spec;
      if (isMap(host.host)) { say('/screen', `'${h.screen}' is itself hosted (by ${show(host.host.screen)}); an overlay cannot open over an overlay`, 'Host it on a page spec'); continue; }
      const names = isMap(host.states) ? Object.keys(host.states) : [];
      if (h.state === undefined) {   // new style: an overlay beside the page's states (overlayRules does the rest)
        if (typeof h.anchor === 'string' && h.anchor.includes('/')) continue;
        const a = placements(host).find(p => p.id === h.anchor);
        if (!a) say('/anchor', `'${show(h.anchor)}' is not a placement id in spec ${h.screen}`, `The spec has: ${placements(host).map(p => p.id).join(', ')}. To open from another overlay of the page, write <overlay screen>/<placement id>`);
        else if (!isMap(a.locator)) say('/anchor', `placement '${h.anchor}' in spec ${h.screen} has no locator`, 'Give the anchor a role and name the host clicks');
        for (const n of Array.isArray(h.from) ? h.from : []) if (!names.includes(n)) say('/from', `State '${show(n)}' is not in spec ${h.screen}`, `The spec has: ${names.join(', ')}`);
        continue;
      }
      if (!names.includes(h.state)) { say('/state', `State '${show(h.state)}' is not in spec ${h.screen}`, `The spec has: ${names.join(', ')}`); continue; }
      const anchor = placements(host).find(p => p.id === h.anchor);
      if (!anchor) { say('/anchor', `'${show(h.anchor)}' is not a placement id in spec ${h.screen}`, `The spec has: ${placements(host).map(p => p.id).join(', ')}`); continue; }
      if (!isMap(anchor.locator)) { say('/anchor', `placement '${h.anchor}' in spec ${h.screen} has no locator`, 'Give the anchor a role and name the host clicks'); continue; }
      const into = (Array.isArray(host.transitions) ? host.transitions : []).filter(t => isMap(t) && t.to === h.state);
      if (!into.some(t => isMap(t.on) && isMap(t.on.click) && t.on.click.role === anchor.locator.role && t.on.click.name === anchor.locator.name)) {
        const have = into.map(t => `${show(t.from)} → ${t.to} on ${isMap(t.on) && isMap(t.on.click) ? `click ${loc(t.on.click)}` : isMap(t.on) && t.on.event ? `event ${show(t.on.event)}` : 'another trigger'}`);
        say('', `spec ${h.screen} has no transition into '${h.state}' that clicks ${loc(anchor.locator)}`, have.length ? `Transitions into it: ${have.join('; ')}` : 'No transition leads into it');
      }
    }
  }
  // Overlays beside the page's states (docs/ui-state-graph.md, Overlays): a spec with `host` and no `host.state`. Errors, one clause each,
  // the same channel as hostRules. (1) what an overlay sends must be handled, or ignored on purpose, in every page state it can open in;
  // (2) a replace anchor '<overlay>/<placement>' names a real overlay of the same page and placement, with no loop; (3) an overlay has a
  // mode and a way to close; (4) a state marked `unsaved` has a way to a state that is not. `sends` and `closes` mean nothing elsewhere.
  function overlayRules({ parsed, push }) {
    const isNew = s => isMap(s) && isMap(s.host) && s.host.state === undefined;
    const placements = spec => Object.values(isMap(spec.slots) ? spec.slots : {}).flatMap(l => (Array.isArray(l) ? l : [])).filter(isMap);
    const all = [...parsed.values()].filter(x => isMap(x.spec)).sort(byPath2);
    const byScreen = new Map(all.map(x => [x.spec.screen, x]));
    const overlays = all.filter(x => isNew(x.spec) && typeof x.spec.host.screen === 'string');
    const trans = spec => (Array.isArray(spec.transitions) ? spec.transitions : []);
    for (const { path, spec } of all) {
      const extra = { path, screen: spec.screen };
      trans(spec).forEach((t, i) => {
        if (isMap(t) && (t.sends !== undefined || t.closes !== undefined) && !isNew(spec))
          push(fmt(path, `/transitions/${i}`, `'sends' and 'closes' are for an overlay, and ${spec.screen} is not one`, 'Add host {screen, anchor, mode} without host.state, or remove them'), extra);
      });
      // (4) unsaved
      const states = isMap(spec.states) ? spec.states : {};
      for (const [n, st] of Object.entries(states)) {
        if (!isMap(st) || st.unsaved !== true) continue;
        const seen = new Set([n]), todo = [n];
        while (todo.length) { const at = todo.shift(); for (const t of trans(spec)) if (isMap(t) && t.from === at && typeof t.to === 'string' && !seen.has(t.to)) { seen.add(t.to); todo.push(t.to); } }
        if (![...seen].some(x => x !== n && !(isMap(states[x]) && states[x].unsaved === true)))
          push(fmt(path, `/states/${n}`, `State '${n}' is unsaved (leaving it warns) and no transition leads from it to a state that is not unsaved, so the warning can never be cleared`, `Add a transition from '${n}' to a saved state (a Save or a Revert), or remove unsaved`), extra);
      }
    }
    for (const { path, spec } of overlays) {
      const h = spec.host, extra = { path, screen: spec.screen }, say = (at, msg, fix) => push(fmt(path, at, msg, fix), extra);
      const page = byScreen.get(h.screen);
      if (!page || h.screen === spec.screen || isMap(page.spec.host)) continue;   // hostRules said so
      const pageNames = isMap(page.spec.states) ? Object.keys(page.spec.states) : [];
      if (h.mode !== 'anchored' && h.mode !== 'modal') say('/host/mode', `an overlay beside the page's states needs a mode, and ${spec.screen} has ${h.mode === undefined ? 'none' : `'${show(h.mode)}'`}`, 'Set host.mode to "anchored" (a menu: a click outside closes it) or "modal" (a dialog: the page behind is inert, Escape closes it)');
      // (2) replace chain
      const anchor = typeof h.anchor === 'string' ? h.anchor : '', slash = anchor.indexOf('/');
      let chainOk = true;
      if (slash >= 0) {
        const name = anchor.slice(0, slash), id = anchor.slice(slash + 1), src = byScreen.get(name);
        const others = overlays.filter(o => o.spec.host.screen === h.screen && o.spec.screen !== spec.screen).map(o => o.spec.screen);
        if (!src || !isNew(src.spec) || src.spec.host.screen !== h.screen || name === spec.screen) {
          chainOk = false;
          say('/host/anchor', `'${name}' is not an overlay of ${h.screen}${name === spec.screen ? ' (an overlay cannot open itself)' : ''}`, others.length ? `The overlays of ${h.screen} are: ${others.join(', ')}` : `${h.screen} has no other overlay`);
        } else {
          const pl = placements(src.spec).find(p => p.id === id);
          if (!pl) { chainOk = false; say('/host/anchor', `'${id}' is not a placement id in overlay ${name}`, `The overlay has: ${placements(src.spec).map(p => p.id).join(', ')}`); }
          else if (!isMap(pl.locator)) { chainOk = false; say('/host/anchor', `placement '${id}' in overlay ${name} has no locator`, 'Give the option a role and name the user clicks'); }
        }
        if (chainOk) {   // a chain of replaces must start at a page placement
          const seen = new Set([spec.screen]); let cur = byScreen.get(name);
          while (cur && isNew(cur.spec) && typeof cur.spec.host.anchor === 'string' && cur.spec.host.anchor.includes('/')) {
            if (seen.has(cur.spec.screen)) { say('/host/anchor', `'${anchor}' makes a loop: ${[...seen, cur.spec.screen].join(' → ')}`, `Open one of the overlays from a placement of ${h.screen} itself`); break; }
            seen.add(cur.spec.screen); cur = byScreen.get(cur.spec.host.anchor.slice(0, cur.spec.host.anchor.indexOf('/')));
          }
        }
      }
      // (3) a way to close: a transition that closes, or being the one another overlay replaces
      const closes = trans(spec).some(t => isMap(t) && t.closes === true), replaced = overlays.some(o => typeof o.spec.host.anchor === 'string' && o.spec.host.anchor.startsWith(`${spec.screen}/`) && o.spec.host.screen === h.screen);
      if (!closes && !replaced) say('/transitions', `${h.mode === 'anchored' || h.mode === 'modal' ? h.mode : 'overlay'} overlay ${spec.screen} has no way to close: no transition has closes: true`, 'Mark the Cancel, Apply or Close transition with "closes": true');
      // (1) what it sends must be handled in every page state it opens in
      // Where it can open: its own host.from, narrowed by the overlay it replaces (and so on up to a page placement).
      let from = pageNames; const chain = new Set();
      for (let cur = spec; cur && isNew(cur) && !chain.has(cur.screen); ) {
        chain.add(cur.screen);
        if (Array.isArray(cur.host.from)) from = from.filter(n => cur.host.from.includes(n));
        const a = typeof cur.host.anchor === 'string' ? cur.host.anchor : '', k = a.indexOf('/');
        cur = k >= 0 && cur.host.screen === h.screen ? (byScreen.get(a.slice(0, k)) || {}).spec : null;
      }
      trans(spec).forEach((t, i) => {
        if (!isMap(t) || typeof t.sends !== 'string' || !t.sends) return;
        const label = isMap(t.on) && isMap(t.on.click) ? `'${show(t.on.click.name)}'` : `transition ${i}`;
        for (const n of from) {
          const handled = trans(page.spec).some(x => isMap(x) && x.from === n && isMap(x.on) && x.on.event === t.sends);
          if (!handled) say(`/transitions/${i}`, `${label} sends '${t.sends}': what happens in '${n}'? Page ${h.screen} has no transition from '${n}' on event '${t.sends}'`, `Add a transition from '${n}' on event '${t.sends}', or a self transition ('${n}' to '${n}') to ignore it, or limit where the overlay opens with host.from (on the overlay that opens from the page)`);
        }
      });
    }
  }
  // D8, a spec copied from a legacy one (ui/legacy/<screen>.json exists next to ui/specs/<screen>.json). What changed from the legacy
  // screen has to be said: an added or changed placement has a locator, a removed one is covered by a bound business decision whose
  // `removes` holds its {role, name} (screen this one or absent), and a changed look (the template, or a token-typed prop) is
  // covered by a bound decision with `look: <screen>` while the approval of the screen's previews is current.
  function legacyRules({ parsed, legacy, decisions, ledger, previews, specHashes, readP, push, notes }) {
    const sq = t => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
    for (const f of [...legacy].sort(byPath)) {
      const screen = baseName(f.path), mine = parsed.get(screen);
      if (!mine || !isMap(mine.spec)) continue;
      let old = null; try { old = JSON.parse(f.text); } catch { /* a note */ }
      if (!isMap(old)) { notes.push(`${f.path} does not parse as a JSON object, so ${mine.path} is not compared with it`); continue; }
      const d = specDiff(old, mine.spec), path = mine.path, extra = { path, screen };
      const bound = (decisions || []).filter(x => x && x.status === 'bound');
      for (const p of [...d.placements.added, ...d.placements.changed]) if (!p.locator) push(fmt(path, '', `${p.key} is new or changed from legacy, so it needs a locator`), extra);
      const removes = bound.filter(x => x.kind === 'business' && Array.isArray(x.removes)).flatMap(x => x.removes.filter(r => isMap(r) && typeof r.role === 'string' && (r.screen == null || r.screen === '' || r.screen === screen)).map(r => `${r.role}\n${sq(r.name)}`));
      for (const p of d.placements.removed) {
        if (!p.locator) push(fmt(path, '', `${p.key} is removed from legacy and has no locator, so no decision can say it is removed`, 'Give it a locator in the legacy spec'), extra);
        else if (!removes.includes(`${p.locator.role}\n${sq(p.locator.name)}`)) push(fmt(path, '', `${p.locator.role} '${p.locator.name}' is removed from legacy with no bound decision that removes it`), extra);
      }
      const lookChanged = d.template !== null || d.placements.changed.some(p => p.fields.some(x => {
        if (!x.startsWith('props.')) return false;
        const c = readP && readP.components.get(p.component), def = c && isMap(c.m.props) ? c.m.props[x.slice(6)] : null;
        return isMap(def) && def.type === 'token';
      }));
      if (lookChanged && !(bound.some(x => x.look === screen) && approvalCurrent(screen, { ledger, previews, specHashes })))
        push(fmt(path, '', `the look of ${screen} differs from legacy with no bound decision citing its approved previews`), extra);
    }
  }
  // Is the latest ui_preview_approved of a screen current: strictly after the latest render, the files on disk and the spec as approved.
  function approvalCurrent(screen, { ledger, previews, specHashes }) {
    const latest = kind => (ledger || []).filter(e => e.kind === kind && e.screen === screen).reduce((b, e) => (!b || (e._ts || 0) >= (b._ts || 0) ? e : b), null);
    const rend = latest('ui_preview_rendered'), appr = latest('ui_preview_approved');
    if (!rend || !appr || (appr._ts || 0) <= (rend._ts || 0)) return false;
    return canon(isMap(appr.files) ? appr.files : {}) === canon((previews || {})[screen] || {}) && appr.spec === (specHashes || {})[screen];
  }
  function stateRules({ parsed, acceptance, scenarios, push, coverage }) {
    const specs = [...parsed.values()].filter(x => isMap(x.spec) && isMap(x.spec.states)).sort(byPath2);
    for (const { path, spec } of specs) {
      const names = Object.keys(spec.states), hint = `The spec has: ${names.join(', ')}`;
      const bad = (at, state, extra) => push(fmt(at, '', `State '${show(state)}' is not in spec ${spec.screen}`, hint), { path, screen: spec.screen, ...extra });
      for (const a of acceptance) {
        if (!a || !specOf(spec, a.component)) continue;
        (Array.isArray(a.states) ? a.states : []).forEach((st, i) => { if (ACCEPTANCE_STATES.includes(st) && !names.includes(st)) bad(`acceptance/${a.id}/states/${i}`, st); });
        (Array.isArray(a.cases) ? a.cases : []).forEach((c, i) => { if (c && ACCEPTANCE_STATES.includes(c.state) && !names.includes(c.state)) bad(`acceptance/${a.id}/cases/${i}/state`, c.state); });
      }
      const recorded = new Set();
      for (const sc of scenarios) {
        if (!sc || typeof sc.screen !== 'string' || sc.screen !== spec.screen) continue;
        (Array.isArray(sc.steps) ? sc.steps : []).forEach((st, i) => {
          if (!st || typeof st.state !== 'string') return;
          recorded.add(st.state);
          if (!names.includes(st.state)) bad(`parity/scenarios/${sc.id}/steps/${i}/state`, st.state);
        });
      }
      const trans = Array.isArray(spec.transitions) ? spec.transitions : [];
      const initial = names.filter(n => isMap(spec.states[n]) && spec.states[n].initial);
      const edges = (readOnlyOnly) => {
        const m = new Map();
        for (const t of trans) if (isMap(t) && (!readOnlyOnly || t.commits !== true)) m.set(t.from, [...(m.get(t.from) || []), t.to]);
        return m;
      };
      const reach = (m) => { const seen = new Set(initial.length === 1 ? initial : []), todo = [...seen]; while (todo.length) for (const n of m.get(todo.pop()) || []) if (typeof n === 'string' && !seen.has(n)) { seen.add(n); todo.push(n); } return seen; };
      const commitOnly = new Set();
      trans.forEach((t, i) => { if (isMap(t) && t.commits === true) coverage.push(`${path} /transitions/${i}: ${show(t.from)} → ${show(t.to)} commits, so parity cannot record it read-only`); });
      if (initial.length === 1) { const all = reach(edges(false)), ro = reach(edges(true)); for (const n of names) if (all.has(n) && !ro.has(n)) { commitOnly.add(n); coverage.push(`${path} /states/${n}: State '${n}' is reachable only through transitions that commit, so no read-only scenario can record it`); } }
      for (const n of names) if (!recorded.has(n) && !commitOnly.has(n)) coverage.push(`${path} /states/${n}: State '${n}' is recorded by no parity step, so no scenario shows it`);
    }
  }
  // Check 4 (docs/ui-contract.md): a UI element needs a bound spec and previews a person approved, for every state its criterion
  // lists (the spec's states when it has no criterion). One clause per element and spec, the first thing that is wrong, so the next
  // step is always clear; missing state pictures are listed together. Scoped to a work item through `about`.
  // A spec realises a model element by `element` first, else by `component` (the name of the one component it is).
  // An explicit element wins: such a spec realises that element only, whatever its component is called.
  const elementOf = spec => (spec && typeof spec.element === 'string' && spec.element ? spec.element : spec && spec.component);
  const specOf = (spec, name) => !!spec && elementOf(spec) === name;
  function previewRules({ parsed, acceptance, ledger, previews, specHashes, uiElements, push }) {
    const latest = (kind, screen) => (ledger || []).filter(e => e.kind === kind && e.screen === screen).reduce((b, e) => (!b || (e._ts || 0) >= (b._ts || 0) ? e : b), null);
    for (const name of uiElements) {
      const pages = [...parsed.values()].filter(x => isMap(x.spec) && specOf(x.spec, name));
      // A new-style popup (host without state) has no element of its own: it is judged with the page that hosts it, as handoverUi takes it.
      const isPopup = sp => isMap(sp.host) && sp.host.state === undefined;
      const mine = [...new Set([...pages, ...[...parsed.values()].filter(x => isMap(x.spec) && isPopup(x.spec) && pages.some(h => h.spec.screen === x.spec.host.screen && !isPopup(h.spec)))])].sort(byPath2);
      if (!mine.length) { push(`no screen spec for component ${name}. Add ui/specs/<screen>.json with "element": "${name}" (or component "<Name>" when the element is one component)`, { about: [name] }); continue; }
      for (const { path, spec } of mine) {
        const screen = spec.screen, extra = { about: [name], path, screen };
        const popup = isPopup(spec) && !specOf(spec, name);
        const say = (msg, hint) => push(fmt(path, '', popup ? `popup of ${spec.host.screen}: ${msg}` : msg, hint), extra);
        if (spec.status !== 'bound') { say('spec not bound', 'Check the previews, then press Approve and bind'); continue; }
        const rend = latest('ui_preview_rendered', screen);
        if (!rend) { say('previews not rendered', `Run factory-s2 preview for ${screen}`); continue; }
        const appr = latest('ui_preview_approved', screen);
        if (!appr) { say('previews not approved', 'Look at the page pictures, then press Approve previews'); continue; }
        if ((appr._ts || 0) <= (rend._ts || 0)) { say('approval is stale: rendered again since', 'Look at the new previews, then approve again'); continue; }
        const disk = previews[screen] || {}, held = isMap(appr.files) ? appr.files : {};
        const keys = Object.keys(disk).sort();
        if (canon(Object.fromEntries(keys.map(k => [k, disk[k]]))) !== canon(held)) { say('approval is stale: files changed since', 'Render again, then approve'); continue; }
        if (appr.spec !== specHashes[screen]) { say('approval is stale: the spec changed since', 'Render again, then approve'); continue; }
        const crit = popup ? [] : acceptance.filter(a => a && a.component === name);
        const wanted = crit.length ? [...new Set(crit.flatMap(a => (Array.isArray(a.states) ? a.states : [])))] : Object.keys(isMap(spec.states) ? spec.states : {});
        for (const st of wanted) if (!Object.keys(held).some(k => !k.includes('/') && k.startsWith(`${st}-`) && k.endsWith('.png'))) say(`no approved preview for state ${st}`, 'Render the spec again, then approve');
      }
    }
  }
  // A screen's state pictures (the files of ui/previews/<screen>/ that are a picture of a state, not a placement or a tree), by state name.
  // `same` lists the other states whose picture has the same content hash: a hint for the person reading, never a finding. The hashes are
  // the ones already read for the gate, so no file is read again. A state drawn in two browsers keeps both, told apart by its file name.
  function previewStates(files) {
    const rows = Object.entries(files || {}).filter(([rel]) => !rel.includes('/') && rel.endsWith('.png'))
      .map(([rel, hash]) => ({ rel, hash, state: rel.replace(/-[a-z]+-[a-z0-9]+\.png$/, '') })).sort((a, b) => (a.rel < b.rel ? -1 : 1));
    const seen = {}; rows.forEach(r => { seen[r.state] = (seen[r.state] || 0) + 1; });
    return rows.map(r => ({ ...r, label: seen[r.state] > 1 ? r.rel.replace(/\.png$/, '') : r.state,
      same: [...new Set(rows.filter(o => o.hash === r.hash && o.state !== r.state).map(o => o.state))] }));
  }
  const sameText = r => (r && r.same && r.same.length ? `Looks the same as ${r.same.length > 1 ? r.same.slice(0, -1).join(', ') + ' and ' + r.same[r.same.length - 1] : r.same[0]}` : '');
  // The sentence the approve prompt adds when different states have identical pictures; '' when none. Advice only, blocks nothing.
  function sameWarning(files) {
    const by = new Map(); previewStates(files).forEach(r => { if (!by.has(r.hash)) by.set(r.hash, new Set()); by.get(r.hash).add(r.state); });
    const list = a => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);
    const groups = [...by.values()].filter(g => g.size > 1).map(g => list([...g].sort()));
    return groups.length ? `These states have identical pictures: ${groups.join('; ')}. Check that is what you want: a person could not tell them apart.` : '';
  }
  // The Approve button on a spec. {label, enabled, why} or null when the spec's status has no button. It is enabled only when
  // approving would be valid at once: no other UI clause stands (a clause that names an element is check 4's, the rest are not), the
  // latest render is of the spec as it is on disk, and the files on disk are the ones that render wrote.
  // A disabled result also says what comes next, so a caller never reads the `why` text: blocked 'fix' (another UI clause stands,
  // `clause` is the first; fix it, rendering again will not help) or blocked 'render' (nothing rendered, or the render is out of date).
  function approveState({ spec, path, ledger, clauses = [], previews = {}, specHashes = {} }) {
    if (!isMap(spec) || (spec.status !== 'minted' && spec.status !== 'bound')) return null;
    const label = spec.status === 'minted' ? 'Approve and bind' : 'Approve previews', screen = spec.screen;
    const no = (why, blocked = 'render', clause = null) => ({ label, enabled: false, why, blocked, ...(clause ? { clause } : {}) });
    const others = clauses.filter(c => c.kind === 'ui' && !c.about && (!c.path || c.path === path || c.screen === screen));
    if (others.length) return no(`${others.length === 1 ? 'Another UI clause' : `${others.length} other UI clauses`} must be fixed first: ${others[0].text}`, 'fix', others[0]);
    const rend = (ledger || []).filter(e => e.kind === 'ui_preview_rendered' && e.screen === screen).reduce((b, e) => (!b || (e._ts || 0) >= (b._ts || 0) ? e : b), null);
    if (!rend) return no(`Previews are not rendered: run Render previews for ${screen}`);
    if (rend.spec_hash !== specHashes[screen]) return no('The latest render is of another version of the spec: render again');
    if (canon(isMap(rend.files) ? Object.fromEntries(Object.keys(rend.files).sort().map(k => [k, rend.files[k]])) : {}) !== canon(Object.fromEntries(Object.keys(previews[screen] || {}).sort().map(k => [k, previews[screen][k]])))) return no('The files on disk are not the ones rendered: render again');
    return { label, enabled: true, why: '' };
  }

  // ---------- agent stages (D4) ----------
  // The reads and mints of the compose and catalogue stages. Pure: renderer/agent.js owns the I/O and the cards.
  const SCREEN_RE = /^[a-z][a-z0-9-]*$/;
  // What read_ui_spec lists with no screen: one row per spec file (a file that does not parse is listed, flagged).
  function specList(specs) {
    return [...specs].sort(byPath).map(f => {
      let s = null; try { s = JSON.parse(f.text); } catch { /* listed as unreadable */ }
      return isMap(s) ? { screen: s.screen, path: f.path, status: s.status, component: s.component, ...(s.element ? { element: s.element } : {}), states: Object.keys(isMap(s.states) ? s.states : {}) } : { path: f.path, unreadable: true };
    });
  }
  // What read_ui_spec_schema returns: the schema a screen spec must fit, one full valid example, and the rules the checker adds on top of
  // the schema (the ones five rejected mints taught a stage by trial). The example is checked in test/ui-spec-example.test.js.
  function specSchemaView() {
    const manifest = S['ui-component-manifest.schema.json'];
    return {
      schema: S['ui-screen-spec.schema.json'],
      example: S['ui-screen-spec.example.json'],
      locatorRoles: LOCATOR_ROLES,
      dataShapes: manifest && manifest.$defs && manifest.$defs.shape ? manifest.$defs.shape.enum : null,
      rules: [
        'status is "minted" for an agent; a person binds.',
        'screen equals the mint_ui_spec screen argument and the file name; component is PascalCase; element (optional) is the model element name when that is not a component name.',
        'A slot key is a template slot path; a sub-slot is written parent.subslot (for example header.actions). Read the template slots with read_ui_pack.',
        'A placement has id, component (in the pack), props (static values) and bind (data prop name -> key under data). A data prop goes under bind, never props. A bound key has the same shape as the component data prop.',
        'Every data key has a shape and a source "METHOD /path"; the page test mocks the source with the sample.',
        'locator {role, name} is the accessible role and name; role is one of locatorRoles. Two placements should not share a role and name.',
        'states: exactly one has initial: true. Name them ready, loading, empty, error where they apply. A loading state lists the keys still loading under pending; an error state lists failed keys and an error message.',
        'transitions: {from, to, on}. on is one action: goto ({path}), click, fill, select (each {role, name}) or event ("data requested", "data arrives", "request fails"). Every state must be reachable from the initial state, and a loading or error state is reached by a data event from it, as the example does.',
        'commits: true marks a transition that writes (Save, Delete); it cannot be recorded read-only.'
      ]
    };
  }
  // What read_ui_pack returns: the pinned pack's manifests and templates as the stage must use them.
  function packView(pack, groups) {
    const r = readPack({ components: [...pack.components].sort(byPath), templates: [...pack.templates].sort(byPath) }, groups);
    return { components: [...r.components.values()].map(c => c.m), templates: [...r.templates.values()].map(t => t.t), problems: r.problems,
      tokens: groups ? Object.fromEntries(Object.entries(groups).filter(([g]) => CLOSED_TOKEN_GROUPS.includes(g))) : null };
  }
  // The rows of the mint_ui_spec card: slot, component, the data it shows, why. Placements keep the spec's order.
  function specRows(spec) {
    const rows = [];
    for (const [slot, pls] of Object.entries(isMap(spec && spec.slots) ? spec.slots : {})) for (const pl of Array.isArray(pls) ? pls : []) {
      if (!isMap(pl)) continue;
      const bound = isMap(pl.bind) ? Object.entries(pl.bind).map(([prop, key]) => `${prop} ← ${show(key)}`) : [];
      rows.push({ slot, component: String(pl.component == null ? '' : pl.component), data: bound.join(', '), why: typeof pl.why === 'string' ? pl.why : '' });
    }
    return rows;
  }
  // mintSpec({screen, spec (object or JSON text), supersedes, existing (the file's text now, or null), pack (readPack result or null),
  //   groups}): {error} (what the agent is told, before any card) or {path, text, spec}. A spec is minted, never bound; one spec per
  //   screen, so a bound spec at the path is replaced only when `supersedes` names its screen.
  function mintSpec({ screen, spec, supersedes, existing = null, pack = null, groups = null, legacy = false, reach = false }) {
    let doc = spec;
    if (typeof doc === 'string') { try { doc = JSON.parse(doc); } catch { return { error: 'spec does not parse as JSON.' }; } }
    if (!isMap(doc)) return { error: 'spec must be a JSON object.' };
    if (typeof screen !== 'string' || !SCREEN_RE.test(screen)) return { error: 'screen must be lower case letters, digits and hyphens, starting with a letter.' };
    const pre = [];
    if (doc.screen !== screen) pre.push(`spec.screen is ${show(doc.screen)} but screen is ${screen}; the file is ui/${legacy ? 'legacy' : 'specs'}/${screen}.json.`);
    if (doc.status !== 'minted') pre.push(`status must be "minted" (it is ${show(doc.status)}). A person binds a spec with Approve and bind; an agent never does.`);
    const path = `ui/${legacy ? 'legacy' : 'specs'}/${screen}.json`, text = JSON.stringify(doc, null, 2) + '\n';
    const r = checkSpec(path, text, { pack, groups, reach });
    const all = [...pre, ...r.problems];
    if (all.length) return { error: `The spec fails its checks, so no card was shown. ${all.length} to fix; fix them all and mint again (read_ui_spec_schema shows the schema and a full valid example):\n${all.map(p => `- ${p}`).join('\n')}` };
    // A legacy draft is never bound and is replaced freely: it is the record of what the old screen was, redrafted until right.
    if (legacy) return supersedes != null ? { error: 'supersedes does not apply to a legacy draft; mint it again to replace it.' } : { path, text, spec: doc, notes: r.notes, supersedes: false };
    let old = null; if (existing != null) { try { old = JSON.parse(existing); } catch { old = {}; } }
    const bound = isMap(old) && old.status === 'bound';
    if (bound && supersedes !== screen) return { error: `${path} is bound. One spec per screen: to replace it, mint again with supersedes: "${screen}". A person then approves the new previews.` };
    if (supersedes != null && !bound) return { error: `supersedes: "${supersedes}" names no bound spec at ${path}; leave it out.` };
    return { path, text, spec: doc, notes: r.notes, supersedes: bound };
  }
  // mintCatalogue({kind: 'component'|'template', doc}): {error} or {path, text, doc}. Manifests and templates are minted for a person
  //   to bind; the schema decides the shape. The file is named after the component or template.
  function mintCatalogue({ kind, doc, existing = null }) {
    if (kind !== 'component' && kind !== 'template') return { error: 'kind must be component or template.' };
    let d = doc;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return { error: `${kind} does not parse as JSON.` }; } }
    if (!isMap(d)) return { error: `${kind} must be a JSON object.` };
    if (d.status !== 'minted') return { error: `status must be "minted" (it is ${show(d.status)}). A person binds it; an agent never does.` };
    const id = kind === 'component' ? 'ui-component-manifest' : 'ui-template';
    const bad = validate(id, d);
    if (bad.length) return { error: `The ${kind} fails its schema, so no card was shown. Fix these and mint again:\n${bad.map(e => `- ${e.at || '/'}: ${e.msg}`).join('\n')}` };
    if (typeof d.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(d.name)) return { error: 'name must be letters, digits, dots, hyphens and underscores, so it can name the file.' };
    const path = `ui/${kind === 'component' ? 'components' : 'templates'}/${d.name}.json`;
    if (existing != null) { let old = null; try { old = JSON.parse(existing); } catch { /* replaced */ } if (isMap(old) && old.status && old.status !== 'minted') return { error: `${path} is ${old.status}; a person changes it. Mint under a new name, or ask them.` }; }
    return { path, text: JSON.stringify(d, null, 2) + '\n', doc: d };
  }
  // planPackEdit: add or change one component or template of the pinned pack's source registry from a project (the one-flow card).
  // {kind, doc, source: {components, templates} (the registry as it is now), pack: {components, templates} (this project's ui/pack/),
  //  sourceTokens, projectTokens, registry}. The agent supplies status minted or none; the file is written as bound because the
  // person's Approve is the binding, and an agent that passes bound is refused. Same schema and token rules as Catalogue, plus the
  // project's own tokens. -> {error} | {path, rel, text, before, doc, replacesMinted, notes, other: {added, removed, changed}, copyTokens}
  function planPackEdit({ kind, doc, source = {}, pack = {}, sourceTokens = null, projectTokens = null, registry = 'the pack registry' }) {
    if (kind !== 'component' && kind !== 'template') return { error: 'kind must be component or template.' };
    let d = doc;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return { error: `${kind} does not parse as JSON.` }; } }
    if (!isMap(d)) return { error: `${kind} must be a JSON object.` };
    if (d.status !== undefined && d.status !== 'minted' && d.status !== 'none') return { error: `status must be "minted" or "none" (it is ${show(d.status)}). The person's Approve binds it, so an agent never passes bound.` };
    if (typeof d.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(d.name)) return { error: 'name must be letters, digits, dots, hyphens and underscores, so it can name the file.' };
    const bound = { ...d, status: 'bound' };
    const bad = validate(kind === 'component' ? 'ui-component-manifest' : 'ui-template', bound);
    if (bad.length) return { error: `The ${kind} fails its schema, so no card was shown. Fix these and ask again:\n${bad.map(e => `- ${e.at || '/'}: ${e.msg}`).join('\n')}` };
    const dir = kind === 'component' ? 'components' : 'templates', path = `ui/${dir}/${d.name}.json`;
    const text = JSON.stringify(bound, null, 2) + '\n';
    const hit = (source[dir] || []).find(f => f.path === path);
    let before = null, replacesMinted = false;
    if (hit) {
      let old = null; try { old = JSON.parse(hit.text); } catch { /* reported next */ }
      if (!isMap(old)) return { error: `${path} in ${registry} does not parse. Fix it in the pack folder first, then ask again.` };
      replacesMinted = old.status === 'minted';
      before = hit.text;
      if (normal(before) === normal(text)) return { error: `${path} in ${registry} is already exactly this and bound. Nothing to change.` };
    }
    const notes = [];
    if (kind === 'component') {
      const tk = catalogueTokens(bound, sourceTokens);
      if (tk.error) return { error: tk.error };
      if (tk.note) notes.push(tk.note);
    }
    const next = { components: [...(source.components || [])], templates: [...(source.templates || [])] };
    next[dir] = [...next[dir].filter(f => f.path !== path), { path, text }];
    const pt = pinTokens({ src: next, projectTokens, sourceTokens, registry });
    if (pt.error) return { error: pt.error.replace(/, then pin\.$/, ', then ask again.') };
    const rel = `${dir}/${d.name}.json`;
    const diff = packDiff(packFiles(withoutPlanned(pack), 'ui/pack/'), packFiles(next, 'ui/'));
    const other = Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.filter(x => x !== rel)]));
    return { path, rel, text, before, doc: bound, replacesMinted, notes, other, copyTokens: pt.copy != null };
  }
  const about = (texts, path) => texts.filter(t => t.startsWith(path + ' ') || t.startsWith(path + ':'));
  // A kind: ui registry's UI list: one row per catalogue file, with the gate problems that name it.
  // libraryRows({components, templates}, clauseTexts): [{path, kind, readable (parses as a JSON object), name, status (null: none), category, problems, bindable}], components first.
  function libraryRows(lib, texts = []) {
    const { components = [], templates = [] } = lib || {};
    const mine = p => about(texts, p);
    const row = (kind, f) => {
      let d = null; try { d = JSON.parse(f.text); } catch { /* the problem says so */ }
      const ok = isMap(d), status = ok && typeof d.status === 'string' ? d.status : null, problems = mine(f.path);
      return { path: f.path, kind, readable: ok, name: ok && typeof d.name === 'string' ? d.name : baseName(f.path), status, category: ok && typeof d.category === 'string' ? d.category : null, provides: ok && Array.isArray(d.provides) ? d.provides.filter(x => typeof x === 'string') : [], problems, bindable: status === 'minted' && !problems.length };
    };
    return [...[...components].sort(byPath2).map(f => row('component', f)), ...[...templates].sort(byPath2).map(f => row('template', f))];
  }
  // planBind({lib, tokensText, paths, dirty}): which of the asked-for catalogue files can be bound, judged on lib as it is on disk now.
  // Binding only sets status to bound and keeps the rest of the file. {bind: [{path, name, text}], skipped: [{path, reason}]}.
  function planBind({ lib, tokensText = null, paths = [], dirty = [] }) {
    const files = new Map([...(lib.components || []), ...(lib.templates || [])].map(f => [f.path, f]));
    const texts = libraryClauses(lib, tokensText).map(c => c.text), bind = [], skipped = [];
    for (const path of paths) {
      const f = files.get(path), skip = reason => skipped.push({ path, reason });
      if (!f) { skip('it is not in this registry any more'); continue; }
      if (dirty.includes(path)) { skip('it has unsaved edits: save it first, so what you bind is the file on disk'); continue; }
      let d = null; try { d = JSON.parse(f.text); } catch { skip('it does not parse as JSON'); continue; }
      if (!isMap(d)) { skip('it is not a JSON object'); continue; }
      if (d.status !== 'minted') { skip(`it is ${show(d.status)}, only a minted file is bound`); continue; }
      const problems = about(texts, path);
      if (problems.length) { skip(`it has a problem: ${problems.map(t => t.slice(path.length).replace(/^[: ]+/, '')).join('; ')}`); continue; }
      bind.push({ path, name: typeof d.name === 'string' ? d.name : baseName(path), text: JSON.stringify({ ...d, status: 'bound' }, null, 2) + (/\n$/.test(f.text) ? '\n' : '') });
    }
    return { bind, skipped };
  }
  // The words around Bind: what the confirm says, and what comes next.
  function bindConfirmText(plan, user) {
    const n = plan.bind.length, names = plan.bind.map(b => b.path).join(', ');
    return `Bind ${n === 1 ? names : `${n} files (${names})`}? You, ${user}, accept ${n === 1 ? 'it' : 'them'} as the contract screen specs are checked against. Only status changes to bound; the rest of the file stays.${plan.skipped.length ? ` Not bound: ${plan.skipped.map(s => `${s.path} (${s.reason})`).join('; ')}.` : ''}`;
  }
  function bindResultText(plan) {
    const n = plan.bind.length;
    return `Bound ${n === 1 ? plan.bind[0].path : `${n} files`}.${plan.skipped.length ? ` Not bound: ${plan.skipped.map(s => `${s.path} (${s.reason})`).join('; ')}.` : ''} Next: open the project that uses this pack and press Pin (or Re-pin) in its UI list.`;
  }
  const byPath2 = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  // The project has one pack in ui/pack/, so the latest pin overall is the one that counts.
  function latestPin(ledger) {
    let best = null;
    for (const e of ledger || []) {
      if (e.kind !== 'ui_pinned' || !e.pack) continue;
      if (!best || (e._ts || 0) >= (best._ts || 0)) best = e;
    }
    return best ? { pack: best.pack, hash: best.hash, registry: best.registry || best.pack } : null;
  }


  // D7 part 2: the Analyst's catalogue gap proposal. It names the pinned pack and a component, and the pack's source
  // registry as its target; the Analyst never writes there, the pack owner acts on it. -> {error} | {fields: [[key, value]]}
  // (values are plain strings: the caller quotes them for YAML).
  function catalogueGapProposal(a, pin) {
    const text = v => (typeof v === 'string' ? v.trim() : '');
    if (!pin) return { error: 'No pack is pinned in this registry, so there is no pack owner to propose to. A person pins one first.' };
    if (!text(a.pack)) return { error: `A catalogue gap proposal needs pack, the pinned pack name (${pin.pack}).` };
    if (!text(a.component)) return { error: 'A catalogue gap proposal needs component, the catalogue component or template the gap is in.' };
    if (text(a.pack) !== pin.pack) return { error: `The pinned pack is ${pin.pack}, not ${text(a.pack)}.` };
    return { fields: [['pack', pin.pack], ['component', text(a.component)], ['target', pin.registry]] };
  }

  // ---------- Lane A: drafting a legacy spec (session D8) ----------
  // legacySkeleton({graph} | {baseline}): the placements a legacy screen already shows, as locators with where each came
  // from. `graph` is UiGraph.screen output; `baseline` a parity legacy.json. A control with no role or no literal name is a
  // note, never a guessed placement. The agent picks components for the placements; this is only the skeleton.
  function legacySkeleton({ graph = null, baseline = null, label = 'scenario' } = {}) {
    const placements = [], notes = [], seen = new Set();
    const add = (role, name, from) => { const k = `${role}\n${name}`; if (seen.has(k)) return; seen.add(k); placements.push({ role, name, from }); };
    if (graph) {
      for (const c of graph.controls || []) {
        const at = `${c.file}:${c.line}`;
        if (!c.role) notes.push(`${at}: <${c.tag}> has no role the source can show, so it is not a placement`);
        else if (!c.name) notes.push(`${at}: ${c.role} has no literal name, so it is not a placement`);
        else add(c.role, c.name, at);
      }
      return { screen: graph.name, placements, states: ['initial'], notes };
    }
    if (!baseline) return { screen: null, placements, states: ['initial'], notes: ['no graph or baseline given'] };
    const states = [];
    const walk = (els, n) => { for (const e of els || []) { if (LOCATOR_ROLES.includes(e.role) && typeof e.name === 'string' && e.name.trim()) add(e.role, e.name, `${label} step ${n}`); walk(e.children, n); } };
    for (const st of baseline.steps || []) {
      if (typeof st.state === 'string' && st.state.trim() && !states.includes(st.state)) states.push(st.state);
      walk(st.elements, st.n);
    }
    return { screen: baseline.scenario || null, placements, states: states.length ? states : ['initial'], notes };
  }

  // specDiff(legacy, next): what a copy changed from the legacy spec it was drafted from. A placement's identity is its locator
  // {role, name}, else slot/id. `changed` means the slot, the component, a prop or a bind differs, and lists which fields.
  // Every list is sorted by key; `template` is null when it is the same.
  function specDiff(legacy, next) {
    const place = spec => {
      const m = new Map();
      for (const [slot, list] of Object.entries(isMap(spec && spec.slots) ? spec.slots : {})) for (const pl of Array.isArray(list) ? list : []) {
        if (!isMap(pl)) continue;
        const loc = isMap(pl.locator) && pl.locator.role && pl.locator.name != null ? { role: pl.locator.role, name: pl.locator.name } : null;
        const key = loc ? `${loc.role}:${loc.name}` : `${slot}/${pl.id}`;
        m.set(key, { key, slot, id: pl.id == null ? null : pl.id, component: pl.component, locator: loc, props: isMap(pl.props) ? pl.props : {}, bind: isMap(pl.bind) ? pl.bind : {} });
      }
      return m;
    };
    const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    const brief = p => ({ key: p.key, slot: p.slot, id: p.id, component: p.component, locator: p.locator });
    const a = place(legacy), b = place(next);
    const added = [], removed = [], changed = [];
    for (const [k, p] of b) if (!a.has(k)) added.push(brief(p));
    for (const [k, p] of a) {
      const q = b.get(k);
      if (!q) { removed.push(brief(p)); continue; }
      const fields = [];
      if (p.slot !== q.slot) fields.push('slot');
      if (p.component !== q.component) fields.push('component');
      for (const [grp, x, y] of [['props', p.props, q.props], ['bind', p.bind, q.bind]])
        for (const n of new Set([...Object.keys(x), ...Object.keys(y)])) if (canon(x[n]) !== canon(y[n])) fields.push(`${grp}.${n}`);
      if (fields.length) changed.push({ ...brief(q), fields: fields.sort() });
    }
    const names = (x, y) => Object.keys(isMap(y) ? y : {}).filter(n => !(n in (isMap(x) ? x : {}))).sort();
    const ld = isMap(legacy && legacy.data) ? legacy.data : {}, nd = isMap(next && next.data) ? next.data : {};
    const dchanged = [];
    for (const n of Object.keys(nd).sort()) if (n in ld) { const f = ['shape', 'source'].filter(k => canon(ld[n] && ld[n][k]) !== canon(nd[n] && nd[n][k])); if (f.length) dchanged.push({ key: n, fields: f }); }
    const lt = legacy && legacy.template, nt = next && next.template;
    return { template: lt === nt ? null : { from: lt == null ? null : lt, to: nt == null ? null : nt },
      placements: { added: added.sort(byKey), removed: removed.sort(byKey), changed: changed.sort(byKey) },
      states: { added: names(legacy && legacy.states, next && next.states), removed: names(next && next.states, legacy && legacy.states) },
      data: { added: names(ld, nd), removed: names(nd, ld), changed: dchanged } };
  }
  // legacyDraft({screen, from: 'graph'|'parity', graph, scenarios, baselines}): what the draft_legacy tool returns. `graph` is
  // UiGraph.screen output (null when the code map has none); `scenarios` are parity scenarios and `baselines` {id: parsed
  // legacy.json | false}. Several recorded scenarios on one screen are merged, each place named after its scenario.
  function legacyDraft({ screen, from, graph = null, scenarios = [], baselines = {} } = {}) {
    if (from === 'graph') {
      if (!graph) return { error: `The code map has no UI graph for ${screen}. Extract the code map, or draft from parity instead.` };
      return { skeleton: legacySkeleton({ graph }) };
    }
    if (from !== 'parity') return { error: 'from must be graph or parity.' };
    const mine = scenarios.filter(sc => sc && (sc.screen === screen || sc.id === screen));
    if (!mine.length) return { error: `There is no parity scenario for ${screen}. Record one, or draft from the graph.` };
    const have = mine.filter(sc => baselines[sc.id]);
    if (!have.length) return { error: `${mine.map(sc => sc.id).join(', ')} has no recorded baseline yet. Record the legacy app first.` };
    const parts = have.map(sc => legacySkeleton({ baseline: baselines[sc.id], label: have.length > 1 ? sc.id : 'scenario' }));
    const placements = [], notes = [], states = [], seen = new Set();
    for (const p of parts) {
      for (const pl of p.placements) { const k = `${pl.role}\n${pl.name}`; if (!seen.has(k)) { seen.add(k); placements.push(pl); } }
      for (const st of p.states) if (!states.includes(st)) states.push(st);
      notes.push(...p.notes);
    }
    return { skeleton: { screen, placements, states: states.length > 1 ? states.filter(x => x !== 'initial') : states, notes } };
  }
  return { legacySkeleton, legacyDraft, specDiff, isPlanned, withoutPlanned, CLOSED_TOKEN_GROUPS, LOCATOR_ROLES, canon, sha256, specList, specSchemaView, packView, specRows, mintSpec, mintCatalogue, planPackEdit, libraryRows, planBind, bindConfirmText, bindResultText, tokenNeeds, libraryClauses, catalogueTokens, pinTokens, validate, tokenGroups, readPack, checkSpec, checkHoldout, pins, latestPin, catalogueGapProposal, packFiles, packHash, packDiff, clauses, approveState, previewStates, approvalCurrent, sameText, sameWarning, isUiTagged, uiElementNames, specOf, elementOf, previewRules, unfinished, requiredSetting, requiredInput };
})();
if (typeof module !== 'undefined') module.exports = Ui;
