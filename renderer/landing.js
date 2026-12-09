/* designc desktop: the change layer. Pure, no I/O.
   Dual-load like renderer/work.js: <script src="landing.js"> in the renderer, require('./renderer/landing.js') from tests.
   A landing is landings/<key>.yaml, laid over the code map like a layer in a drawing app. Its key is a work item (`item:`, the
   layer of everything that item changes; each change may name the requirement it is for, and coverage runs both ways: see
   itemProblems) or, for a layer drawn before items had layers, one requirement (`requirement:`). It holds where the change enters, the path UI -> API -> handler -> store, and the change points. Every
   place a landing names is a node string:
     <container>                       a container (a store is one)
     <container>/<name>                a component, or a code type of that container (a container name may itself hold a slash,
                                       like a scoped package @org/ui: the longest real container name that fits wins)
     <container>/<METHOD> <route>      an HTTP endpoint (ANY when the method is unknown); the route may contain slashes
     <that>#handler                    the endpoint's handler (an inline span, or the named type)
   This module indexes the as-built model, code types and endpoints, resolves a node to what it is on the map (mapped, new,
   or ambiguous: it never guesses between two), validates a record, computes what a view level draws, and holds the edits. */
const Landing = (() => {
  const CORE = typeof Core !== 'undefined' ? Core : (typeof require !== 'undefined' ? require('./core.js') : null);
  const UI = typeof Ui !== 'undefined' ? Ui : (typeof require !== 'undefined' ? require('./ui.js') : null); // sha256 and canon: the helpers ui_preview_approved hashes with
  const ENTRY_KINDS = ['screen', 'action', 'endpoint'];
  const STAGES = ['ui', 'api', 'handler', 'store'];
  const AUTHORS = ['agent', 'human'];
  const STATUSES = ['proposed', 'approved'];
  const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'ANY'];
  const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
  // How a landing is drawn over a dependency: accent, thick, dashed, numbered. Nothing else on the map looks like it.
  const EDGE_STYLE = { color: 'var(--accent)', width: 3, dash: '9 4' };

  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = v => (v == null ? '' : String(v)).trim();
  const list = v => (Array.isArray(v) ? v : []);
  const trunc = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
  const values = c => (c instanceof Map ? [...c.values()] : Array.isArray(c) ? c : []);

  // The registry file for a requirement id, or null when the id is not safe to build a path from.
  const safeId = id => typeof id === 'string' && SAFE_ID.test(id) && !id.includes('..');
  const fileFor = req => (safeId(req) ? `landings/${req}.yaml` : null);
  const baseName = file => String(file || '').replace(/\\/g, '/').split('/').pop().replace(/\.ya?ml$/i, '');
  // What a layer belongs to: its work item, else its requirement. The file name and the approval row both use it.
  const keyOf = rec => (rec && typeof rec.item === 'string' && rec.item ? rec.item : rec && rec.requirement);
  const isItemLayer = rec => !!rec && typeof rec.item === 'string' && !!rec.item;

  // ---------- the node index ----------
  // model: a parsed model (elements Map); facts: the extraction facts (code.types, endpoints). Neither is kept by reference
  // beyond reads, and neither is ever written.
  function buildIndex(model, facts) {
    const els = new Map(values(model && model.elements).map(e => [e.id, e]));
    const containers = new Map(), compsOf = new Map(), typesOf = new Map();
    let system = null;
    for (const e of els.values()) {
      if (e.kind === 'softwareSystem' && !(e.tags && e.tags.has && e.tags.has('External')) && !system) system = e.id;
      if (e.kind === 'container') { if (!containers.has(e.name)) containers.set(e.name, []); containers.get(e.name).push(e); }
      if (e.kind === 'component') { if (!compsOf.has(e.parent)) compsOf.set(e.parent, []); compsOf.get(e.parent).push(e); }
    }
    const f = facts || {};
    for (const t of list(f.code && f.code.types)) { if (!typesOf.has(t.component)) typesOf.set(t.component, []); typesOf.get(t.component).push(t); }
    const endpoints = list(f.endpoints);
    const screens = list(f.ui && f.ui.screens).map(x => str(x && x.name)).filter(Boolean);
    return { els, containers, compsOf, typesOf, endpoints, system, screens, homes: screens.length ? screenHomes(f.ui, f.projects) : {} };
  }

  // C6: a screen (a UI spec read at the code map's ui level) is a node too: `ui:<Screen>`. It is never a box on the container or
  // component map (the ui level draws it), so resolve gives it its own status and layerFor leaves it off the boxes.
  const SCREEN_PREFIX = 'ui:';
  const screenNode = name => SCREEN_PREFIX + str(name);
  const screenOf = node => { const n = str(node); return n.startsWith(SCREEN_PREFIX) && n.slice(SCREEN_PREFIX.length).trim() ? n.slice(SCREEN_PREFIX.length).trim() : null; };
  // C7b: a data node (model, source, seed, snapshot, procedure from facts.data) is `data:<project>.<name>`, the id facts.data gives it.
  // Like a screen it is never a box on the container map: the code map's data level draws it.
  const DATA_PREFIX = 'data:';
  const dataNode = id => str(id).startsWith(DATA_PREFIX) ? str(id) : DATA_PREFIX + str(id);
  const dataOf = node => { const n = str(node); return n.startsWith(DATA_PREFIX) && n.slice(DATA_PREFIX.length).trim() ? n.trim() : null; };
  const routeKey = r => String(r == null ? '' : r).trim().replace(/\{[^}]*\}/g, '{}').replace(/(^|\/):[^/]+/g, '$1{}').replace(/\/+$/, '') || '/';
  const containerById = (idx, id) => idx.els.get(id) || null;
  const methodOf = ep => String(ep.method || 'ANY').toUpperCase();
  const endpointLabel = ep => `${methodOf(ep)} ${ep.route}`;
  const nameOfEndpoint = endpointLabel;

  const mapped = (idx, node, o) => ({ status: 'mapped', node, kind: o.kind, container: o.container || null, component: o.component || null, type: o.type || null, endpoint: o.endpoint || null, newContainer: false });
  const novel = (node, newContainer, extra = {}) => ({ status: 'new', node, kind: null, container: null, component: null, type: null, endpoint: null, newContainer, ...extra });
  // Split a node into its container name and the rest. The longest real container name that is the whole node or is followed
  // by '/' wins (a scoped package such as @org/ui is a container name). Otherwise the container is new: its name is the part
  // before the first '/', or before the second for a scoped name (@org/name).
  function splitNode(idx, base) {
    let best = null;
    for (const name of idx.containers.keys()) if ((base === name || base.startsWith(name + '/')) && (!best || name.length > best.length)) best = name;
    if (best) return { cname: best, rest: base === best ? null : base.slice(best.length + 1) };
    const parts = base.split('/'), n = base.startsWith('@') && parts.length > 1 ? 2 : 1;
    return { cname: parts.slice(0, n).join('/'), rest: parts.length > n ? parts.slice(n).join('/') : null };
  }

  function endpointResult(idx, node, ep, c, wantHandler) {
    if (!wantHandler) return mapped(idx, node, { kind: 'endpoint', container: c.id, component: ep.component, endpoint: ep.id });
    if (!ep.handler) return novel(node, false, { containerName: c.name, rest: null });
    if (ep.handler.kind === 'inline') return mapped(idx, node, { kind: 'handler', container: c.id, component: ep.component, endpoint: ep.id });
    const named = resolve(idx, ep.handler.node);
    return named.status === 'mapped' ? { ...named, node, endpoint: ep.id } : named;
  }

  // Resolve a node string. Never guesses: two equally good answers are ambiguous, with their candidates listed.
  function resolve(idx, nodeIn) {
    const node = str(nodeIn);
    if (!node) return novel(node, false);
    if (dataOf(node)) return { status: 'data', node, kind: 'data', data: dataOf(node), container: null, component: null, type: null, endpoint: null, newContainer: false };
    const sc = screenOf(node);
    if (sc) return { status: 'screen', node, kind: 'screen', screen: sc, container: null, component: null, type: null, endpoint: null, newContainer: false };
    const wantHandler = node.endsWith('#handler');
    const base = wantHandler ? node.slice(0, -'#handler'.length) : node;
    const { cname, rest } = splitNode(idx, base);
    const cands = idx.containers.get(cname) || [];
    if (cands.length > 1) return { ...novel(node, false), status: 'ambiguous', candidates: cands.map(c => c.id) };
    if (!cands.length) return novel(node, true, { containerName: cname, rest });
    const c = cands[0];
    if (rest === null) return wantHandler ? novel(node, false) : mapped(idx, node, { kind: 'container', container: c.id });
    const m = /^([A-Za-z]+)\s+(\S.*)$/.exec(rest);
    if (m && METHODS.includes(m[1].toUpperCase())) {
      const method = m[1].toUpperCase(), route = routeKey(m[2]);
      const mine = idx.endpoints.filter(e => e.container === c.name && routeKey(e.route) === route);
      let hit = mine.filter(e => methodOf(e) === method);
      if (method === 'ANY' && !hit.length) hit = mine;
      if (hit.length === 1) return endpointResult(idx, node, hit[0], c, wantHandler);
      if (hit.length > 1) return { ...novel(node, false), status: 'ambiguous', candidates: hit.map(e => e.node) };
      return novel(node, false, { containerName: c.name, rest });
    }
    if (wantHandler) return novel(node, false, { containerName: c.name, rest });
    // Exactly one component of that name always wins over types of that name. Two components, or two types and no
    // component, are ambiguous: never a guess.
    const comps = (idx.compsOf.get(c.id) || []).filter(e => e.name === rest);
    if (comps.length > 1) return { ...novel(node, false), status: 'ambiguous', candidates: comps.map(e => e.id) };
    if (comps.length === 1) return mapped(idx, node, { kind: 'component', container: c.id, component: comps[0].id });
    const types = new Map();
    for (const comp of idx.compsOf.get(c.id) || []) for (const t of idx.typesOf.get(comp.id) || []) if (t.name === rest || t.key === rest) types.set(t.id, t);
    const ts = [...types.values()];
    if (ts.length > 1) return { ...novel(node, false), status: 'ambiguous', candidates: ts.map(t => t.id) };
    if (!ts.length) return novel(node, false, { containerName: c.name, rest });
    return mapped(idx, node, { kind: 'type', container: c.id, component: ts[0].component, type: ts[0].id });
  }

  // The endpoints (with their handler) listed for the selected container or component.
  function endpointsOf(idx, { container = null, component = null } = {}) {
    const c = container ? idx.els.get(container) : null;
    return idx.endpoints.filter(e => (component ? e.component === component : c ? e.container === c.name : false));
  }
  const endpointNode = ep => ep.node;
  const handlerNode = ep => (ep.handler ? (ep.handler.kind === 'inline' ? ep.handler.node : ep.handler.node) : null);
  // The node string for a selected box id: a container, a component, or a code type. It must resolve back to that same box
  // (by name, else for a type by its key); when nothing does, it hands back null, never another box's node.
  function nodeOfBox(idx, id) {
    const e = idx.els.get(id);
    let cands = [], back;
    if (e && e.kind === 'container') { cands = [e.name]; back = r => r.kind === 'container' && r.container === id; }
    else if (e && e.kind === 'component') { const c = idx.els.get(e.parent); if (c) cands = [`${c.name}/${e.name}`]; back = r => r.kind === 'component' && r.component === id; }
    else if (!e) {
      for (const [compId, ts] of idx.typesOf) {
        const t = ts.find(x => x.id === id); if (!t) continue;
        const comp = idx.els.get(compId), c = comp && idx.els.get(comp.parent);
        if (c) cands = [...new Set([`${c.name}/${t.name}`, `${c.name}/${t.key}`])];
        back = r => r.kind === 'type' && r.type === id;
        break;
      }
    }
    for (const n of cands) { const r = resolve(idx, n); if (r.status === 'mapped' && back(r)) return n; }
    return null;
  }

  // ---------- records ----------
  function validate(rec, { file = null } = {}) {
    const out = [];
    if (!isObj(rec)) return ['The landing is not a mapping.'];
    const hasItem = rec.item != null && str(rec.item) !== '';
    const field = hasItem ? 'item' : 'requirement', req = rec[field];
    if (hasItem && rec.requirement != null) out.push('a layer belongs to a work item (item) or to one requirement (requirement), not both: on an item layer, each change names its requirement.');
    if (req == null || !str(req)) out.push('requirement is missing (or item, for a work item\'s layer).');
    else if (typeof req !== 'string' || !safeId(req)) out.push(`${field} ${JSON.stringify(req)} is not a safe id (letters, digits, dot, dash, underscore).`);
    else if (file != null && baseName(file) !== req) out.push(`file name ${baseName(file)} must equal the ${field} ${req}.`);
    if (req == null || !str(req) ? file != null && !safeId(baseName(file)) : false) out.push(`file name ${baseName(file)} is not a safe id.`);
    if (!AUTHORS.includes(rec.author)) out.push(`author must be ${AUTHORS.join(' or ')}.`);
    if (!STATUSES.includes(rec.status)) out.push(`status must be ${STATUSES.join(' or ')}.`);
    if (rec.entry != null) {
      if (!isObj(rec.entry)) out.push('entry must be a mapping with kind and node.');
      else {
        if (!ENTRY_KINDS.includes(rec.entry.kind)) out.push(`entry kind must be ${ENTRY_KINDS.join(', ')}.`);
        if (!str(rec.entry.node)) out.push('entry node is empty.');
      }
    }
    if (rec.path != null) {
      if (!Array.isArray(rec.path)) out.push('path must be a list of steps.');
      else rec.path.forEach((s, i) => {
        if (!isObj(s)) { out.push(`path[${i + 1}]: a step is a mapping with stage and node.`); return; }
        if (!STAGES.includes(s.stage)) out.push(`path[${i + 1}]: stage must be ${STAGES.join(', ')}.`);
        if (!str(s.node)) out.push(`path[${i + 1}]: node is empty.`);
      });
    }
    if (rec.changes != null) {
      if (!Array.isArray(rec.changes)) out.push('changes must be a list.');
      else rec.changes.forEach((c, i) => {
        if (!isObj(c)) { out.push(`changes[${i + 1}]: a change is a mapping with node and what.`); return; }
        if (!str(c.node)) out.push(`changes[${i + 1}]: node is empty.`);
        if (!str(c.what)) out.push(`changes[${i + 1}]: what is empty.`);
        if (c.requirement != null && !(typeof c.requirement === 'string' && safeId(c.requirement))) out.push(`changes[${i + 1}]: requirement must be a requirement id.`);
        if (c.requirement != null && !hasItem) out.push(`changes[${i + 1}]: only a work item's layer names a requirement per change; this layer is all of ${req}.`);
      });
    }
    for (const k of ['principle', 'proposed', 'correction', 'approved']) if (rec[k] != null && !isObj(rec[k])) out.push(`${k} must be a mapping.`);
    return out;
  }
  // A record with the optional fields filled in. Unknown keys are kept. Does not validate.
  const normalize = rec => ({ ...rec, entry: isObj(rec.entry) ? rec.entry : null, path: list(rec.path), changes: list(rec.changes) });
  // Read one landings/ file. Never throws: a bad file comes back with errors and no record.
  function parseFile(file, text, yamlLoad) {
    let o;
    try { o = yamlLoad(text); } catch (e) { return { path: file, record: null, errors: [`not valid YAML: ${(e && (e.reason || e.message)) || e}`], text }; }
    if (!isObj(o)) return { path: file, record: null, errors: ['expected a mapping at the top level.'], text };
    const errors = validate(o, { file });
    return { path: file, record: errors.length ? null : normalize(o), errors, text, requirement: typeof o.requirement === 'string' ? o.requirement : typeof o.item === 'string' ? null : baseName(file), item: typeof o.item === 'string' ? o.item : null, key: typeof o.item === 'string' ? o.item : typeof o.requirement === 'string' ? o.requirement : baseName(file) };
  }
  const newRecord = req => ({ requirement: req, author: 'human', status: 'proposed', entry: null, path: [], changes: [], principle: null, proposed: {}, correction: {}, approved: {} });
  const newItemRecord = item => ({ item, author: 'human', status: 'proposed', entry: null, path: [], changes: [], principle: null, proposed: {}, correction: {}, approved: {} });

  // A work item's layer against the item (S9): every change names a requirement the item lists, or none when the item has none
  // (a bug, a performance fix); every requirement of the item has at least one change. item: {id, requirements: [id]}. Sentences.
  // A work item's requirements: `requirement:` in its file (one id or a list), or `requirements` as given here.
  const itemReqs = item => (!item ? [] : [].concat(item.requirements != null ? item.requirements : item.requirement != null ? item.requirement : [])).map(r => String(r == null ? '' : r).trim()).filter(Boolean);
  function itemProblems(rec, item) {
    if (!isItemLayer(rec)) return [];
    const reqs = itemReqs(item), out = [];
    list(rec.changes).forEach((c, i) => {
      const r = c && c.requirement != null ? String(c.requirement) : null;
      if (reqs.length && r == null) out.push(`changes[${i + 1}] (${str(c.node)}) names no requirement: say which of ${reqs.join(', ')} it is for.`);
      else if (r != null && !reqs.includes(r)) out.push(`changes[${i + 1}] (${str(c.node)}) names ${r}, which ${item && item.id ? item.id : 'the item'} does not list${reqs.length ? ` (it lists ${reqs.join(', ')})` : ''}.`);
    });
    for (const r of reqs) if (!list(rec.changes).some(c => c && String(c.requirement) === r)) out.push(`${r} has no change on the layer: draw where it lands, or take it out of ${item && item.id ? item.id : 'the item'}.`);
    if (!list(rec.changes).length && !reqs.length) out.push('The layer has no change yet.');
    return out;
  }
  // Which requirement of the item the layer has a change for (the wizard's step 4, one requirement at a time). rec may be null (no layer yet).
  // {changes: n, reqs: [{id, changes: n, covered}]}; an item with no requirement has none in reqs.
  function coverage(rec, item) {
    const ch = isItemLayer(rec) ? list(rec.changes) : [];
    return { changes: ch.length, reqs: itemReqs(item).map(id => { const n = ch.filter(c => c && c.requirement != null && String(c.requirement) === id).length; return { id, changes: n, covered: n > 0 }; }) };
  }
  // The banner of step 4: "W-7 · RE-1 placed · RE-3 has no change yet" (an item with no requirement: "W-9 · no change yet").
  function bannerText(itemId, cov) {
    if (!cov.reqs.length) return `${itemId} · ${cov.changes ? `${cov.changes} change${cov.changes === 1 ? '' : 's'} placed` : 'no change yet'}`;
    return [String(itemId), ...cov.reqs.map(r => (r.covered ? `${r.id} placed` : `${r.id} has no change yet`))].join(' · ');
  }
  // The one-time move of requirement layers (landings/<requirement>.yaml, from before items had layers) into the layer of the work
  // item that lists the requirement. landings: the loaded {record, path}; items: work items {id, requirement(s)}. Pure: it only says
  // what would be written. {moves: [{item, from: [{requirement, path}], record (a new draft, proposed, never approved), existing (the item
  // layer's path or null)}], blocked: [{item, requirement, reason}]}. A requirement layer whose changes the item layer already holds
  // is not offered again (so the move happens once); requirement files are never touched (another item may still use it).
  function migrationPlan(landings, items) {
    const moves = [], blocked = [];
    for (const it of list(items)) {
      if (!it || it.id == null || it.target) continue;
      const rs = itemReqs(it);
      const own = list(landings).find(l => l && l.record && isItemLayer(l.record) && String(l.record.item) === String(it.id)) || null;
      let rec = own ? own.record : null, from = [];
      for (const r of rs) {
        const src = list(landings).find(l => l && l.record && !isItemLayer(l.record) && String(l.record.requirement) === r);
        if (!src) continue;
        if (own && !editable(own.record)) { blocked.push({ item: String(it.id), requirement: r, reason: `${it.id}'s layer was written by an agent: open it in the wizard and correct it first, then move ${r}'s layer into it.` }); continue; }
        const next = moveIntoItem(rec, src.record, it.id);
        const grew = !rec || list(next.changes).length > list(rec.changes).length;
        if (own && !grew) continue; // already there
        rec = next; from.push({ requirement: r, path: src.path || fileFor(r) });
      }
      if (from.length) moves.push({ item: String(it.id), from, record: rec, existing: own ? own.path || fileFor(String(it.id)) : null });
    }
    return { moves, blocked };
  }
  const editable = rec => !!rec && rec.author === 'human';
  // With the ledger, the status is what approvalState says; without one an approval cannot be checked and is said so.
  const statusText = (rec, ledger) => {
    if (ledger === undefined) return `${rec.author || '?'}, ${rec.status || '?'}${rec.status === 'approved' ? ' (approval not verified: designc does not check this approval yet)' : ''}`;
    const a = approvalState(rec, ledger);
    return `${rec.author || '?'}, ${a.state}${a.reason ? ` (${a.reason})` : ''}`;
  };

  // ---------- edits (pure; every edit empties approved) ----------
  const cleared = rec => ({ ...rec, status: 'proposed', approved: {} });
  const isStoreEl = e => !!e && ((e.props && e.props['d.store'] != null ? String(e.props['d.store']) === 'yes' : false) || (e.tags && e.tags.has && e.tags.has('Database')));
  const isUiEl = e => !!e && /react|vue|angular|svelte|\bspa\b|vite|next\.?js|front-?end/i.test(String(e.technology || ''));
  function defaultStage(idx, node, rec) {
    const r = resolve(idx, node);
    if (r.status === 'mapped') {
      const c = idx.els.get(r.container);
      if (r.kind === 'endpoint') return 'api';
      if (r.kind === 'handler') return 'handler';
      if (isStoreEl(c)) return 'store';
      if (isUiEl(c)) return 'ui';
      return r.kind === 'container' ? 'api' : 'handler';
    }
    const last = list(rec && rec.path).slice(-1)[0];
    const i = last && STAGES.includes(last.stage) ? STAGES.indexOf(last.stage) : -1;
    return STAGES[Math.min(STAGES.length - 1, i + 1)];
  }
  function entryKind(idx, node) {
    const r = resolve(idx, node);
    if (r.status === 'screen') return 'screen';
    if (r.status === 'mapped') {
      if (r.kind === 'endpoint' || r.kind === 'handler') return 'endpoint';
      if (isUiEl(idx.els.get(r.container))) return 'screen';
    }
    return 'action';
  }
  function setEntry(idx, rec, node, kind) {
    const n = str(node); if (!n) return rec;
    return cleared({ ...rec, entry: { kind: ENTRY_KINDS.includes(kind) ? kind : entryKind(idx, n), node: n } });
  }
  function addStep(idx, rec, node, stage) {
    const n = str(node); if (!n) return rec;
    const st = STAGES.includes(stage) ? stage : defaultStage(idx, n, rec);
    const next = cleared({ ...rec, path: [...list(rec.path), { stage: st, node: n }] });
    return rec.entry ? next : { ...next, entry: { kind: entryKind(idx, n), node: n } };
  }
  const removeStep = (rec, i) => (i >= 0 && i < list(rec.path).length ? cleared({ ...rec, path: list(rec.path).filter((_, j) => j !== i) }) : rec);
  // On an item layer a change names the requirement it is for (requirement: null on an item with none); never on a requirement layer.
  function addChange(rec, node, what, requirement = null) {
    const n = str(node), w = str(what); if (!n || !w) return rec;
    const r = isItemLayer(rec) && requirement != null && str(requirement) ? { requirement: str(requirement) } : {};
    return cleared({ ...rec, changes: [...list(rec.changes), { node: n, what: w, ...r }] });
  }
  function setChangeRequirement(rec, i, requirement) {
    if (!isItemLayer(rec) || !(i >= 0 && i < list(rec.changes).length)) return rec;
    const r = requirement != null && str(requirement) ? str(requirement) : null;
    if ((list(rec.changes)[i].requirement || null) === r) return rec;
    return cleared({ ...rec, changes: list(rec.changes).map((c, j) => { if (j !== i) return c; const { requirement: _, ...rest } = c; return r ? { ...rest, requirement: r } : rest; }) });
  }
  // Move a requirement's layer into a work item's: its changes join the item's layer, each naming that requirement; its entry and
  // path stand where the item's has none. The requirement's file is left as it is (another item may still use it). A new draft,
  // not approved: the person saves and approves it as the item's.
  function moveIntoItem(itemRec, reqRec, itemId) {
    const base = itemRec && isItemLayer(itemRec) ? itemRec : newItemRecord(String(itemId));
    const rid = String(reqRec.requirement), have = list(base.changes);
    const add = list(reqRec.changes).filter(c => !have.some(h => h.node === c.node && h.what === c.what && h.requirement === rid)).map(c => ({ node: c.node, what: c.what, requirement: rid }));
    return cleared({ ...base, author: 'human', entry: base.entry || reqRec.entry || null, path: list(base.path).length ? base.path : list(reqRec.path), principle: base.principle || reqRec.principle || null, changes: [...have, ...add] });
  }
  const removeChange = (rec, i) => (i >= 0 && i < list(rec.changes).length ? cleared({ ...rec, changes: list(rec.changes).filter((_, j) => j !== i) }) : rec);
  const clearEntry = rec => (rec.entry ? cleared({ ...rec, entry: null }) : rec);

  // ---------- save ----------
  // What a save would write, or why it must not. loadedText: the file's text when the layer was loaded (null when new);
  // currentText: what is on disk now (null when absent). A person's save never overwrites a file that changed meanwhile.
  // file: the path the layer was loaded from (landings/<id>.yaml or .yml), so a .yml saves back to itself; null for a new one.
  function saveFile(req, loaded) {
    if (loaded == null) return fileFor(req);
    const m = /^landings\/([^/\\]+)\.(yaml|yml)$/.exec(String(loaded));
    return m && safeId(req) && m[1] === req ? String(loaded) : null;
  }
  function prepareSave({ draft, loadedText = null, currentText = null, yaml, file: loadedFile = null }) {
    const file = saveFile(keyOf(draft), loadedFile);
    if (!file) return { ok: false, error: `The ${isItemLayer(draft) ? 'work item' : 'requirement'} id is not safe to use as a file name.` };
    if (loadedText == null && currentText != null) return { ok: false, error: `${file} appeared since this layer was loaded. Reload the layer before saving.` };
    if (loadedText != null && currentText == null) return { ok: false, error: `${file} was removed since this layer was loaded. Reload the layer before saving.` };
    if (loadedText != null && currentText !== loadedText) return { ok: false, error: `${file} changed on disk since this layer was loaded. Reload the layer before saving.` };
    const rec = { ...draft, author: 'human', status: 'proposed', approved: {} };
    if (rec.entry == null) delete rec.entry;
    if (rec.principle == null) delete rec.principle;
    const errors = validate(rec, { file });
    if (errors.length) return { ok: false, error: errors.join(' ') };
    const text = yaml.dump(rec, { lineWidth: -1, noRefs: true, sortKeys: false });
    return { ok: true, path: file, text: text.endsWith('\n') ? text : text + '\n', record: rec };
  }

  // ---------- the layer for one view level ----------
  const OWN_LABEL = { endpoint: 'Endpoint', handler: 'Handler', new: 'Not on the map', container: 'Not on the map' };
  const HIDDEN = 'not shown at this level', NEWTXT = 'not on the map', AMBIG = 'ambiguous, not drawn';
  // view: the view model drawn at this level (its elements say which boxes exist); opts.scope: the container or component the
  // view is scoped to, when it is. Returns
  //   items   every line of the landing in order, each with its resolution and a mark when it is not drawn as a box
  //   boxes   Map box id -> notes, for boxes already on the map
  //   own     boxes the layer adds (dashed): endpoints, inline handlers and new nodes at Components, a new container at Containers
  //   edges   the path's consecutive steps, as {from, to, n, label} between boxes
  function layerFor(idx, rec, level, view, opts = {}) {
    const ids = new Set(values(view && view.elements).map(e => e.id));
    const parentOf = id => { const e = view.elements.get(id); return e ? e.parent : null; };
    // a container can hold the layer's own boxes when the view holds a component of it; unscoped, every container in the view can,
    // and a scoped view's own container can even with no components. Containers outside the scope never do.
    const open = new Set(values(view && view.elements).filter(e => e.kind === 'component').map(e => e.parent));
    if (!opts.scope) values(view && view.elements).filter(e => e.kind === 'container').forEach(e => open.add(e.id));
    else { const sc = view && view.elements.get(opts.scope); if (sc && sc.kind === 'container') open.add(sc.id); }
    const items = [];
    if (rec.entry) items.push({ role: 'entry', kind: rec.entry.kind, node: rec.entry.node });
    list(rec.path).forEach((s, i) => items.push({ role: 'path', i, n: i + 1, stage: s.stage, node: s.node }));
    list(rec.changes).forEach((c, i) => items.push({ role: 'change', i, what: c.what, node: c.node, unit: c.unit }));
    const noteOf = it => (it.role === 'entry' ? { role: 'entry', text: `Entry (${it.kind})` } : it.role === 'path' ? { role: 'path', n: it.n, stage: it.stage, text: `Path ${it.n}: ${it.stage}` } : { role: 'change', text: `Change${it.unit ? ` (${it.unit})` : ''}: ${it.what}`, ...(it.unit ? { unit: it.unit } : {}) });
    const boxes = new Map(), ownMap = new Map();
    const system = idx.system && ids.has(idx.system) ? idx.system : null;
    const own = (key, spec) => { if (!ownMap.has(key)) ownMap.set(key, { id: `layer:${key}`, key, notes: [], ...spec }); return ownMap.get(key); };
    const showsContainerBoxes = level === 'component' || level === 'container';
    const ownContainer = (name) => own(`nc:${name}`, { kind: 'container', name, parent: system, notOnMap: true, node: name });
    const firstVisible = chain => chain.find(id => id && ids.has(id)) || null;
    const place = it => {
      const r = it.res = resolve(idx, it.node);
      if (r.status === 'screen' || r.status === 'data') return null;
      if (level === 'code') {
        const t = r.type && ids.has(r.type) ? r.type : null;
        return t ? { box: t } : null;
      }
      if (r.status === 'new') {
        const cname = r.containerName != null ? r.containerName : String(r.node).split('/')[0];
        const nm = r.rest != null ? r.rest : String(r.node);
        if (r.newContainer) {
          if (!showsContainerBoxes) return system ? { box: system } : null;
          if (level === 'component' && opts.scope) return null; // a scoped view is not the place for a new container
          const oc = ownContainer(cname);
          if (level === 'container' || r.rest == null) return { own: oc };
          return { own: own(`new:${r.node}`, { kind: 'new', name: nm, parent: oc.id, notOnMap: true, node: r.node }) };
        }
        const cont = (idx.containers.get(cname) || [])[0];
        if (level === 'component') {
          if (!cont || !open.has(cont.id)) return null;
          return { own: own(`new:${r.node}`, { kind: 'new', name: nm, parent: cont.id, notOnMap: true, node: r.node }) };
        }
        return cont ? { box: firstVisible([cont.id]) } : null;
      }
      if (r.status === 'ambiguous') return null;
      if (level === 'component' && (r.kind === 'endpoint' || r.kind === 'handler') && r.endpoint) {
        if (!open.has(r.container)) return null; // outside the scope of this view: not drawn, never floating
        const ep = idx.endpoints.find(e => e.id === r.endpoint);
        if (r.kind === 'endpoint') return { own: own(`ep:${ep.id}`, { kind: 'endpoint', name: nameOfEndpoint(ep), parent: r.container, notOnMap: false, node: ep.node }) };
        return { own: own(`h:${ep.id}`, { kind: 'handler', name: `handler ${nameOfEndpoint(ep)}`, parent: r.container, notOnMap: false, node: `${ep.node}#handler` }) };
      }
      const chain = [r.type, r.component, r.container];
      for (let p = parentOf(r.container); p; p = parentOf(p)) chain.push(p);
      if (system) chain.push(system);
      return { box: firstVisible(chain) };
    };
    const where = new Map();
    for (const it of items) {
      const p = place(it);
      const r = it.res;
      const drawn = !!(p && (p.own || p.box));
      it.mark = r.status === 'screen' || r.status === 'data' ? null : r.status === 'ambiguous' ? AMBIG : r.status === 'new' ? (drawn || level === 'code' ? NEWTXT : `${NEWTXT}, ${HIDDEN}`) : drawn ? null : HIDDEN;
      if (!drawn) { where.set(it, null); continue; }
      const note = noteOf(it);
      if (p.own) { p.own.notes.push(note); where.set(it, p.own.id); }
      else { if (!boxes.has(p.box)) boxes.set(p.box, []); boxes.get(p.box).push(note); where.set(it, p.box); }
    }
    const ownList = [...ownMap.values()].sort((a, b) => (a.kind === 'container' ? 0 : 1) - (b.kind === 'container' ? 0 : 1));
    const steps = items.filter(i => i.role === 'path');
    const edges = [];
    for (let k = 0; k + 1 < steps.length; k++) {
      const a = where.get(steps[k]), b = where.get(steps[k + 1]);
      if (a && b && a !== b) edges.push({ from: a, to: b, n: steps[k].n, label: `${steps[k].stage} → ${steps[k + 1].stage}` });
    }
    return { level, items, boxes, own: ownList, edges, where };
  }

  // ---------- approval and correction (S4 A, C; D8, D9) ----------
  // The note's content: what a person approves. Not who drew it, its status or the approval itself.
  const contentOf = rec => ({ entry: isObj(rec.entry) ? rec.entry : null, path: list(rec.path), changes: list(rec.changes), principle: isObj(rec.principle) ? rec.principle : null });
  const asJson = v => JSON.parse(JSON.stringify(v));
  // A layer drawn before items had layers hashes exactly as it always did; an item layer adds its item.
  const contentHash = rec => UI.sha256(UI.canon(asJson({ requirement: rec.requirement == null ? null : rec.requirement, ...(isItemLayer(rec) ? { item: rec.item } : {}), ...contentOf(rec), proposed: isObj(rec.proposed) ? rec.proposed : {}, correction: isObj(rec.correction) ? rec.correction : {} })));
  // approved only when the file says so, its hash is the content's hash AND the ledger holds a landing_approved row with it.
  function approvalState(rec, ledger) {
    if (!rec || rec.status !== 'approved') return { state: 'proposed', reason: null };
    const a = isObj(rec.approved) ? rec.approved : {};
    if (!a.hash) return { state: 'proposed', reason: 'no approval recorded' };
    const h = contentHash(rec);
    if (a.hash !== h) return { state: 'proposed', reason: 'edited after approval' };
    const row = list(ledger).some(e => e && e.kind === 'landing_approved' && (isItemLayer(rec) ? e.item === rec.item : e.requirement === rec.requirement) && e.hash === h);
    return row ? { state: 'approved', reason: null } : { state: 'proposed', reason: 'no approval recorded' };
  }
  const isApproved = (rec, ledger) => approvalState(rec, ledger).state === 'approved';
  const effectCounts = e => ({ callers: list(e && e.callers).length, readers: list(e && e.readers).length, consumers: list(e && e.consumers).length, unknown: list(e && e.unknown).length });
  // An agent note is read-only; Correct makes the person's editable copy. proposed keeps the agent's version (once set, it stays).
  const correct = rec => ({ ...rec, author: 'human', status: 'proposed', approved: {}, proposed: isObj(rec.proposed) && Object.keys(rec.proposed).length ? rec.proposed : asJson(contentOf(rec)) });
  const proposedContent = rec => { const p = isObj(rec.proposed) ? rec.proposed : {}; return Object.keys(p).length ? contentOf(p) : null; };
  const corrected = rec => { const p = proposedContent(rec); return !!p && UI.canon(asJson(p)) !== UI.canon(asJson(contentOf(rec))); };
  const PRINCIPLE_PROPS = ['d.style', 'd.api', 'd.ui'];
  // null when the correction is valid, else why not. Principle: the person edited the model, so the element now has the value.
  // Proposal: proposals/<id>.yaml exists with kind lint rule.
  function correctionProblem(rec, { model, proposals } = {}) {
    const c = isObj(rec.correction) ? rec.correction : {};
    const p = c.principle, id = c.proposal;
    if (isObj(p)) {
      if (!PRINCIPLE_PROPS.includes(p.prop)) return `correction principle prop must be ${PRINCIPLE_PROPS.join(', ')}.`;
      const el = model && [...values(model.elements)].find(e => e.id === p.element || e.name === p.element);
      if (!el) return `correction principle: ${str(p.element) || 'no element'} is not in the model.`;
      return CORE.principle(model, el.id, p.prop).value != null ? null : `${p.prop} is not set on ${el.name} in the model yet: edit the model first.`;
    }
    if (id) return list(proposals).some(x => x && x.id === id && x.kind === 'lint rule') ? null : `proposals/${id}.yaml does not exist as a lint rule.`;
    return 'a corrected note needs a correction: a principle in the model or a lint rule proposal.';
  }
  const approvable = (rec, { model, proposals } = {}) => {
    const errors = validate(rec);
    if (errors.length) return { ok: false, why: errors.join(' ') };
    if (corrected(rec)) { const why = correctionProblem(rec, { model, proposals }); if (why) return { ok: false, why }; }
    return { ok: true, why: null };
  };
  // What Approve would write and record, or why it must not. The note must be saved (loadedText is what the layer loaded, currentText
  // what is on disk) and valid; a corrected one needs its correction. The ledger row is recorded by the UI after the file is written.
  function prepareApprove({ rec, loadedText = null, currentText = null, yaml, file = null, by, at, mapCommit = null, effects, model, proposals }) {
    const path = file && saveFile(keyOf(rec), file);
    if (!path || loadedText == null) return { ok: false, error: 'Save the note first: only a saved note can be approved.' };
    if (currentText !== loadedText) return { ok: false, error: `${path} changed on disk since this layer was loaded. Reload the layer before approving.` };
    const can = approvable(rec, { model, proposals });
    if (!can.ok) return { ok: false, error: can.why };
    const hash = contentHash(rec), isCorrected = corrected(rec);
    const next = { ...rec, status: 'approved', approved: { by, at, hash, map_commit: mapCommit == null ? null : mapCommit, effects: effectCounts(effects) } };
    if (next.entry == null) delete next.entry;
    if (next.principle == null) delete next.principle;
    const text = yaml.dump(next, { lineWidth: -1, noRefs: true, sortKeys: false });
    const ledgerRow = { ...(isItemLayer(rec) ? { item: rec.item } : { requirement: rec.requirement }), hash, author: rec.author, corrected: isCorrected, ...(isCorrected ? { correction: rec.correction } : {}) };
    return { ok: true, path, text: text.endsWith('\n') ? text : text + '\n', record: next, ledgerRow };
  }
  // The approved landings a handover carries (S5): the work item's own layer when it is approved and covers the item (itemProblems),
  // and the layer of each requirement it names that has one of its own (drawn before items had layers), each when approvalState says
  // approved; for a layer that is not, why not (so the freeze can say it). item: {id, requirements} or null. Pure.
  // Each entry: {requirement (null on an item layer), item (null on a requirement layer), key, record, hash, corrected, effects}.
  function forHandover(landings, requirementIds, ledger, item = null) {
    const want = new Set(list(requirementIds).map(String)), items = [], skipped = [];
    for (const l of list(landings)) {
      const rec = l && l.record;
      if (!rec) continue;
      const mine = isItemLayer(rec) ? !!item && String(rec.item) === String(item.id) : want.has(String(rec.requirement));
      if (!mine) continue;
      const key = keyOf(rec), base = { requirement: isItemLayer(rec) ? null : rec.requirement, item: isItemLayer(rec) ? rec.item : null, key };
      const st = approvalState(rec, ledger);
      const cover = st.state === 'approved' ? itemProblems(rec, item) : [];
      if (st.state === 'approved' && !cover.length) {
        const e = isObj(rec.approved) && isObj(rec.approved.effects) ? rec.approved.effects : null;
        items.push({ ...base, record: rec, hash: contentHash(rec), corrected: corrected(rec), effects: e ? { callers: e.callers, readers: e.readers, consumers: e.consumers, unknown: e.unknown } : null });
      } else skipped.push({ ...base, reason: cover.length ? cover.join(' ') : st.reason || 'not approved' });
    }
    const by = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    return { items: items.sort(by), skipped: skipped.sort(by) };
  }
  // The layers a work item's handover carries: its own layer (landings/<item>.yaml) when it has one, which then stands for its
  // requirements' layers; otherwise the layers of its requirements, as before items had layers.
  function forItem(landings, item, ledger) {
    const own = list(landings).some(l => l && isItemLayer(l.record) && item && String(l.record.item) === String(item.id));
    return forHandover(landings, own ? [] : itemReqs(item), ledger, item);
  }
  // The code-map nodes each work item's change layer changes, drawn or approved (a clash is worth knowing before approval):
  // its own layer, else the layers of its requirements. { itemId: [node] }; an item with no layer is absent.
  function changeNodes(landings, items) {
    const out = {};
    for (const it of list(items)) {
      if (!it || it.id == null) continue;
      const own = list(landings).find(l => l && isItemLayer(l.record) && String(l.record.item) === String(it.id));
      const rs = itemReqs(it);
      const recs = own ? [own.record] : list(landings).filter(l => l && l.record && !isItemLayer(l.record) && rs.includes(String(l.record.requirement))).map(l => l.record);
      const ns = [...new Set(recs.flatMap(r => list(r.changes).map(c => c && str(c.node)).filter(Boolean)))];
      if (ns.length) out[String(it.id)] = ns;
    }
    return out;
  }
  // A lint rule proposal drafted from the difference between what the agent proposed and what the person has now. Same fields and
  // id helper as the mint_proposal handler. null when the note is not corrected.
  function draftProposal(rec, { taken = [] } = {}) {
    if (!corrected(rec)) return null;
    const was = proposedContent(rec), now = contentOf(rec);
    const diff = ['entry', 'path', 'changes', 'principle'].filter(k => UI.canon(asJson(was[k] == null ? (k === 'path' || k === 'changes' ? [] : null) : was[k])) !== UI.canon(asJson(now[k] == null ? (k === 'path' || k === 'changes' ? [] : null) : now[k])));
    const statement = `Landing ${keyOf(rec)} was corrected by a person (${diff.join(', ')}): proposals like it should land where the person put it`;
    const evidence = `landings/${keyOf(rec)}.yaml: ` + diff.map(k => `${k}: agent ${JSON.stringify(was[k] == null ? null : was[k])}, person ${JSON.stringify(now[k] == null ? null : now[k])}`).join('; ');
    const id = CORE.slugId(statement, new Set(taken));
    const q = s => JSON.stringify(String(s || ''));
    return { id, path: `proposals/${id}.yaml`, text: `id: ${id}\nstatus: minted\nkind: ${q('lint rule')}\nevidence: ${q(evidence)}\nstatement: ${q(statement)}\ncheck: ${q('TODO')}\ndrafted_by: designc\n` };
  }

  // ---------- what an agent may propose (S4 T, D1, D5) ----------
  // The refusals are decided here, in this order, each an {error}; the prompt is never the guard. args are the tool's arguments: only
  // requirement, entry, path, changes and principle are read, so a status, an author or an approval in them goes nowhere.
  // ctx: requirements (registry), idx (as-built index), model (the design), toDesign (Map as-built container id -> design element,
  // Core.driftModels), existing (the landing now on disk or null), ledger.
  // An item layer (args.item): items (the registry's work items) gives the item; its elements and requirements stand where a
  // requirement's would, and every change must say which of its requirements it is for (itemProblems).
  function proposalCheck(args, { requirements, items = [], idx, model, toDesign, existing = null, ledger = [] } = {}) {
    const a = isObj(args) ? args : {};
    let req, owner;
    if (a.item != null) {
      const it = list(items).find(i => i && String(i.id) === String(a.item));
      if (!it) return { error: `Work item ${a.item} is not in work/. Agents never create work items.` };
      req = { id: String(it.id), elements: list(it.elements) };
      owner = { id: String(it.id), requirements: [].concat(it.requirement == null ? [] : it.requirement).map(String) };
    } else {
      req = list(requirements).find(r => r && String(r.id) === String(a.requirement));
      if (!req) return { error: `Requirement ${a.requirement} is not in the registry. Agents never create requirements.` };
    }
    if (existing && (existing.author === 'human' || isApproved(existing, ledger))) return { error: `${req.id}: a person has drawn this one. Do not propose over it; review it with review_landing instead.` };
    const rec = { ...(owner ? { item: owner.id } : { requirement: String(req.id) }), author: 'agent', status: 'proposed', entry: isObj(a.entry) ? a.entry : null, path: list(a.path), changes: list(a.changes) };
    if (isObj(a.principle)) rec.principle = a.principle;
    const problems = [...validate(rec, { file: fileFor(keyOf(rec)) }), ...(owner ? itemProblems(rec, owner) : [])];
    if (problems.length) return { error: `The proposal is not valid: ${problems.join(' ')}` };
    const nodes = [...(rec.entry ? [rec.entry.node] : []), ...rec.path.map(s => s.node), ...rec.changes.map(c => c.node)];
    const resolved = nodes.map(n => ({ node: n, res: resolve(idx, n) }));
    for (const { node, res } of resolved) if (res.status !== 'mapped') return { error: `${node} is ${res.status === 'ambiguous' ? 'ambiguous' : 'new'}: draw this one yourself.` };
    const elementNames = list(req.elements);
    if (!elementNames.length) return { error: `${req.id} lists no elements: map the requirement first, then propose.` };
    const els = [...values(model && model.elements)];
    const high = el => { for (let c = el; c; c = c.parent && model.elements.get(c.parent)) if (CORE.get(c, 'd.risk') === 'high') return c; return null; };
    for (const n of elementNames) { const el = els.find(e => e.name === n || e.id === n); const h = el && high(el); if (h) return { error: `${h.name} is high-risk: draw this one yourself.` }; }
    for (const { node, res } of resolved) {
      const d = toDesign && toDesign.get(res.container);
      if (!d) return { error: `${node} is new: draw this one yourself (its container is not in the design).` };
      const h = high(d); if (h) return { error: `${h.name} is high-risk: draw this one yourself.` };
    }
    const full = { ...rec, entry: rec.entry };
    return { record: { ...full, principle: rec.principle || null, proposed: asJson(contentOf({ ...full, principle: rec.principle || null })), correction: {}, approved: {} } };
  }
  // A review is kept in memory against the note's content hash, so an edit hides it. Not persisted.
  function reviewCheck(args, { existing } = {}) {
    const a = isObj(args) ? args : {};
    if (!existing) return { error: `There is no landing note for ${a.item != null ? a.item : a.requirement} to review. Only an existing note is reviewed.` };
    const fs_ = list(a.findings);
    if (!fs_.length) return { error: 'findings is empty. Give at least one finding with its text.' };
    if (fs_.some(f => !isObj(f) || !str(f.text))) return { error: 'Every finding needs text.' };
    return { review: { hash: contentHash(existing), findings: fs_.map(f => (str(f.node) ? { node: str(f.node), text: str(f.text) } : { text: str(f.text) })) } };
  }
  const reviewFor = (reviews, req, rec) => { const r = reviews && reviews[req]; return r && rec && r.hash === contentHash(rec) ? r.findings : null; };

  // ---------- effects (S4 E, D6) ----------
  // What a landing touches beyond its own nodes, read off the as-built model: never written by anyone. Each change node starts
  // at its component (a named handler's type's component; an inline handler's enclosing component, else the container) and the
  // parent container's callers are added (marked via 'container': the extractor often draws calls at container level only).
  // One hop forward, never further: readers of a store, consumers over async rels. An undeclared interaction, a node that is
  // not on the code map and a start with nothing found at all are `unknown` rows, never a bare "affects nothing".
  function effects(idx, model, rec) {
    const els = model.elements, nm = id => (els.get(id) || {}).name || id;
    const callers = new Map(), readers = new Map(), consumers = new Map(), unknown = new Map();
    const addUnknown = (node, why) => unknown.set(`${node}\0${why}`, { node, why });
    const related = (a, b) => a === b || model.isAncestor(a, b) || model.isAncestor(b, a);
    const outgoing = id => model.rels.filter(r => r.src === id && !CORE._shared.structural(model, r));
    for (const ch of list(rec && rec.changes)) {
      const node = str(ch && ch.node), r = resolve(idx, node);
      if (r.status === 'screen' || r.status === 'data') continue; // a screen is read at the ui level; the journeys through it are the check
      const S = r.status === 'mapped' ? [r.type, r.component, r.container].find(id => id && els.has(id)) || null : null;
      if (!S) { addUnknown(node, 'not on the code map'); continue; }
      const C = els.get(S).kind === 'component' && els.get(S).parent && els.has(els.get(S).parent) ? els.get(S).parent : null;
      const found = { callers: 0, readers: 0, consumers: 0 };
      const callersOf = (id, via) => {
        const b = CORE.blastRadius(model, id, { mode: 'misbehaves' });
        for (const x of [...b.down, ...b.degraded, ...b.unknown]) {
          if (related(x.id, S) || (via === 'container' && (x.id === C || model.isAncestor(x.id, C)))) continue;
          const had = callers.get(x.id);
          if (had && (had.via === 'component' || via === 'container')) continue;
          callers.set(x.id, { id: x.id, name: x.name, via });
          found.callers++;
        }
      };
      callersOf(S, 'component');
      if (C) callersOf(C, 'container');
      const stores = new Set(CORE.isStore(els.get(S)) ? [S] : []);
      for (const rel of outgoing(S)) if (els.has(rel.dst) && CORE.isStore(els.get(rel.dst))) stores.add(rel.dst);
      for (const t of stores) for (const rel of model.rels) {
        if (rel.dst !== t || related(rel.src, S) || CORE._shared.structural(model, rel)) continue;
        readers.set(rel.src, { id: rel.src, name: nm(rel.src) }); found.readers++;
      }
      for (const rel of outgoing(S)) {
        const i = CORE.interaction(rel);
        if (i === 'async') { consumers.set(rel.dst, { id: rel.dst, name: nm(rel.dst) }); found.consumers++; }
        else if (i == null || i === '') addUnknown(node, `interaction undeclared to ${nm(rel.dst)}`);
      }
      if (!found.callers && !found.readers && !found.consumers) addUnknown(node, 'no callers found on the code map');
    }
    const byName = (a, b) => (a.name || '').localeCompare(b.name || '') || String(a.id).localeCompare(String(b.id));
    return { callers: [...callers.values()].sort(byName), readers: [...readers.values()].sort(byName), consumers: [...consumers.values()].sort(byName),
      unknown: [...unknown.values()].sort((a, b) => a.node.localeCompare(b.node) || a.why.localeCompare(b.why)) };
  }

  // A copy of the view model with the layer's own boxes added. The input model is never touched.
  function augment(view, layer) {
    const els = new Map(view.elements);
    for (const o of layer.own) {
      els.set(o.id, { id: o.id, ident: o.id, name: o.name, kind: o.kind === 'container' ? 'container' : 'component', tags: new Set(['Element']), technology: null, description: null, parent: o.parent || null, props: {}, line: 0, file: null, kindLabel: OWN_LABEL[o.kind], layerBox: true });
    }
    return CORE._shared.makeModel(view.name, els, view.rels.slice(), view.errors);
  }
  const noteText = (notes, max = 44) => trunc(notes.map(n => n.text).join(' · '), max);
  // The short note drawn on a box ('entry 1 ui +change', 'new 4 store'); the full text is the tooltip and the panel.
  function shortNote(notes, { isNew = false } = {}) {
    const bits = [];
    if (isNew) bits.push('new');
    if (notes.some(n => n.role === 'entry')) bits.push('entry');
    for (const n of notes) if (n.role === 'path') bits.push(`${n.n} ${n.stage}`);
    if (notes.some(n => n.role === 'change')) bits.push('+change');
    return bits.join(' ');
  }
  const fullNote = notes => notes.map(n => n.text).join('\n');

  // ---------- the requirement picture (read only; the layer is edited in the wizard) ----------
  // The layer a requirement shows on the code map: {key, source: 'item'|'requirement', record} or null. An item's layer is filtered to
  // the changes naming the requirement (an item with only that requirement keeps its unnamed changes, and its entry and path, which
  // belong to the item and so to no one requirement of several); a requirement's own layer (from before items had layers) is whole.
  // items: work items {id, requirement(s)}, the preferred one first. The first item layer with a change for the requirement wins, then
  // the requirement's own layer, then the first item layer (drawn with nothing placed). Never edits its input.
  function forRequirement(landings, reqId, items = []) {
    const id = String(reqId), recs = list(landings).filter(l => l && l.record).map(l => l.record);
    const mine = [];
    for (const it of list(items)) {
      const rs = it ? itemReqs(it) : []; if (!rs.includes(id)) continue;
      const rec = recs.find(r => isItemLayer(r) && String(r.item) === String(it.id)); if (!rec) continue;
      const only = rs.length === 1;
      mine.push({ key: String(rec.item), source: 'item', record: { ...rec, changes: list(rec.changes).filter(c => c && (c.requirement == null ? only : String(c.requirement) === id)), ...(only ? {} : { entry: null, path: [] }) } });
    }
    const placed = mine.find(m => m.record.changes.length);
    if (placed) return placed;
    const own = recs.find(r => !isItemLayer(r) && String(r.requirement) === id);
    return own ? { key: id, source: 'requirement', record: own } : mine[0] || null;
  }
  // The whole layer of a work item (its own, else its requirements' layers joined), for the Work card. null when it has none.
  function forWholeItem(landings, item) {
    if (!item) return null;
    const recs = list(landings).filter(l => l && l.record).map(l => l.record);
    const own = recs.find(r => isItemLayer(r) && String(r.item) === String(item.id));
    if (own) return { key: String(item.id), source: 'item', record: own };
    const theirs = itemReqs(item).map(r => recs.find(x => !isItemLayer(x) && String(x.requirement) === r)).filter(Boolean);
    if (!theirs.length) return null;
    return { key: String(item.id), source: 'requirement', record: { ...theirs[0], changes: theirs.flatMap(r => list(r.changes)), path: theirs.flatMap(r => list(r.path)) } };
  }
  // ---------- the whole change (C2) ----------
  // The layer of a whole change: the union of its units' layers, drawn as one. change: {units: [{kind, id}]} (Change.read);
  // items: the work items, to find a requirement's items. Each change is copied with `unit: "<kind>:<id>"`, the unit that
  // makes it, so a box can say whose it is. A unit whose layer places nothing is listed in `unplaced`, with its elements
  // (an item's `elements`, a requirement's) for the likely boxes. Never edits its input. Returns
  // {record: {changes, path: [], entry: null}, units: [{key, kind, id, source, placed, nodes, hit}], unplaced: [key]}.
  function forChange(landings, change, items = [], requirements = []) {
    const units = [], changes = [];
    for (const u of list(change && change.units)) {
      if (!u || !u.kind || u.id == null) continue;
      const id = String(u.id), key = `${u.kind}:${id}`;
      let hit = null, elements = [];
      if (u.kind === 'item') {
        const it = list(items).find(i => i && String(i.id) === id);
        hit = it ? forWholeItem(landings, it) : null; elements = list(it && it.elements);
      } else {
        hit = forRequirement(landings, id, list(items).filter(i => i && itemReqs(i).includes(id)));
        const rq = list(requirements).find(r => r && String(r.id) === id); elements = list(rq && rq.elements);
      }
      const cs = hit ? list(hit.record.changes).filter(c => c && str(c.node)) : [];
      for (const c of cs) changes.push({ ...c, unit: key });
      units.push({ key, kind: u.kind, id, source: hit ? hit.source : null, placed: cs.length, nodes: [...new Set(cs.map(c => str(c.node)))], elements, hit });
    }
    return { record: { changes, path: [], entry: null }, units, unplaced: units.filter(x => !x.placed).map(x => x.key) };
  }
  // What the change says at one view level. layer: layerFor over forChange's record; o: {likely: Map unit key -> Set of box ids (for
  // units with nothing placed), affected: Set of box ids (Blast.affectedSet), designIds: Set of box ids with an added or changed design element, removedIds: Set of box ids whose design element was removed, designCount,
  // label}. Returns Sets of box ids (change, fresh, likely, affected, design), tags (box id -> unit keys; a likely box is tagged too) and the
  // counts line "change/<id>: N touches · N affected · N design changes". Touches are drawn boxes the layer marks or adds.
  function changePicture(layer, o = {}) {
    const base = picture(layer, new Set(), o.label), tags = new Map();
    const tag = (id, k) => { if (!k) return; const a = tags.get(id) || []; if (!a.includes(k)) a.push(k); tags.set(id, a); };
    for (const [id, notes] of layer.boxes) for (const n of notes) tag(id, n.unit);
    for (const ow of layer.own) for (const n of ow.notes) tag(ow.id, n.unit);
    const likely = new Set();
    for (const [k, set] of (o.likely instanceof Map ? o.likely : new Map())) for (const id of set) if (!base.change.has(id) && !base.fresh.has(id)) { likely.add(id); tag(id, k); }
    const affected = new Set([...(o.affected || [])].filter(id => !base.change.has(id) && !base.fresh.has(id)));
    const design = new Set(o.designIds || []), removed = new Set(o.removedIds || []);
    const touches = base.change.size + base.fresh.size, dc = o.designCount != null ? o.designCount : design.size;
    return { change: base.change, fresh: base.fresh, likely, affected, design, removed, tags, touches, line: `${o.label}: ${touches} touches · ${affected.size} affected · ${dc} design changes` };
  }
  // The design diff of a change against its base: main's model text (git show <base>:<model>) against the branch's parsed model, by
  // diffModels. {diff, error}; a base that does not parse is an error (nothing is guessed), a missing base text is "no diff yet".
  function designDiff(baseText, branchModel, opts) {
    if (baseText == null) return { diff: null, error: null };
    let before;
    try { before = CORE.parse(baseText, opts); } catch (e) { return { diff: null, error: `The base model could not be read: ${(e && e.message) || e}` }; }
    if (before.errors && before.errors.length) return { diff: null, error: `The base model has parse errors, so the design diff is not drawn.` };
    return { diff: CORE.diffModels(before, branchModel), error: null };
  }
  // The boxes of a view the design diff marks. changed: added or changed design elements, as their as-built box (toBuilt: Maps design
  // id -> as-built id, the component one first) or its nearest drawn ancestor; removed: boxes of the view whose name matches a removed
  // element (a removed design element has no id any more; the code it described is still on the map). {changed: Set, removed: Set}.
  function designBoxes(idx, diff, toBuilt, view) {
    const els = values(view && view.elements), ids = new Set(els.map(e => e.id)), changed = new Set(), removed = new Set();
    if (!diff) return { changed, removed };
    const norm = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const e of list(diff.elements)) {
      if (e.change === 'removed') { for (const v of els) if (v.kind !== 'person' && norm(v.name) === norm(e.name)) removed.add(v.id); continue; }
      const m = list(toBuilt).find(x => x && x.has(e.afterId));
      for (let b = m ? m.get(e.afterId) : null, n = 0; b && n < 20; n++) { if (ids.has(b)) { changed.add(b); break; } const x = idx.els.get(b); b = x ? x.parent : null; }
    }
    return { changed, removed };
  }

  // The landing file a click on a node writes into, for one unit of a change: the record to add to, whether the file exists, and where.
  // An item's own layer, else a new one for it; a requirement's own layer (drawn before items had layers), else a new one for the requirement.
  // Returns {rec, existing: parsed file or null, key}; rec is a copy-safe draft (never the loaded one).
  function unitTarget(landings, unit, items = []) {
    const recs = list(landings).filter(l => l && l.record);
    const id = String(unit.id);
    if (unit.kind === 'item') {
      const own = recs.find(l => isItemLayer(l.record) && String(l.record.item) === id);
      return own ? { rec: JSON.parse(JSON.stringify(own.record)), existing: own, key: id } : { rec: newItemRecord(id), existing: null, key: id };
    }
    const own = recs.find(l => !isItemLayer(l.record) && String(l.record.requirement) === id);
    if (own) return { rec: JSON.parse(JSON.stringify(own.record)), existing: own, key: id };
    const it = list(items).find(i => i && itemReqs(i).includes(id) && recs.some(l => isItemLayer(l.record) && String(l.record.item) === String(i.id)));
    if (it) { const o = recs.find(l => isItemLayer(l.record) && String(l.record.item) === String(it.id)); return { rec: JSON.parse(JSON.stringify(o.record)), existing: o, key: String(it.id), requirement: id }; }
    return { rec: newRecord(id), existing: null, key: id };
  }

  // The boxes of a view a requirement's mapped elements probably touch: each element that declares d.code, as its as-built box (toBuilt:
  // Maps design id -> as-built id, the component one first), or the nearest as-built ancestor the view draws. A Set of box ids.
  function likelyBoxes(idx, elements, toBuilt, view) {
    const ids = new Set(values(view && view.elements).map(e => e.id)), out = new Set();
    for (const e of list(elements)) {
      if (!e || !e.props || e.props['d.code'] == null) continue;
      const m = list(toBuilt).find(x => x && x.has(e.id));
      for (let b = m ? m.get(e.id) : null, n = 0; b && n < 20; n++) { if (ids.has(b)) { out.add(b); break; } const x = idx.els.get(b); b = x ? x.parent : null; }
    }
    return out;
  }
  // What a layer drawn at one level says: Sets of box ids that will change (a box the layer marks, or its own endpoint or handler),
  // are new (its own boxes not on the map) and are likely (only while the landing places nothing at all), and the counts line.
  function picture(layer, likely, label) {
    const change = new Set(layer.boxes.keys()), fresh = new Set();
    for (const o of layer.own) (o.notOnMap ? fresh : change).add(o.id);
    const faint = new Set(layer.items.length ? [] : [...likely].filter(id => !change.has(id)));
    return { change, fresh, likely: faint, line: `${label}: ${change.size} will change · ${faint.size} likely · ${fresh.size} new` };
  }

  // ---------- screens as nodes (C6) ----------
  // The screens a list of node strings touches, in order, once each.
  const screensOfNodes = nodes => [...new Set(list(nodes).map(screenOf).filter(Boolean))];
  // The container each screen lives in: the project whose folder is the longest prefix of the screen's files. ui: facts.ui (screens with
  // roots); projects: facts.projects [{name, file}]. {screen: project name}; a screen no project holds is left out.
  function screenHomes(ui, projects) {
    const dirs = list(projects).filter(p => p && p.name != null && p.file != null).map(p => ({ name: String(p.name), dir: String(p.file).replace(/\\/g, '/').split('/').slice(0, -1).join('/') }));
    const out = {};
    for (const sc of list(ui && ui.screens)) {
      let best = null;
      for (const f of list(sc.roots).map(r => String(r).replace(/\\/g, '/'))) for (const d of dirs) if ((!d.dir || f === d.dir || f.startsWith(d.dir + '/')) && (!best || d.dir.length > best.dir.length)) best = d;
      if (best) out[sc.name] = best.name;
    }
    return out;
  }
  // What a change says about each screen. cf: forChange's result; names: the screens the ui level shows; homes: screenHomes;
  // idx: the node index; touchedIds / affectedIds: container-level box ids (the touched boxes, and Core.affectedSet over them).
  // touched: Map screen name -> unit keys (a `ui:` node of a unit's landing; the name as written there, matched to a shown screen without
  // case or punctuation); affected: Set of screens whose container is touched or affected, minus the touched screens.
  function screenPicture(cf, { names = [], homes = {}, idx = null, touchedIds = new Set(), affectedIds = new Set() } = {}) {
    const norm = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, ''), shown = new Map(list(names).map(n => [norm(n), n]));
    const touched = new Map();
    for (const u of list(cf && cf.units)) for (const sc of screensOfNodes(u.nodes)) {
      const k = shown.get(norm(sc)) || sc, a = touched.get(k) || [];
      if (!a.includes(u.key)) a.push(u.key); touched.set(k, a);
    }
    const hot = new Set([...touchedIds, ...affectedIds]), affected = new Set();
    for (const n of list(names)) {
      if (touched.has(n)) continue;
      const cs = idx && homes[n] ? idx.containers.get(homes[n]) || [] : [];
      if (cs.some(c => hot.has(c.id))) affected.add(n);
    }
    return { touched, affected };
  }

  // ---------- the guided card (augmented, not automated) ----------
  // Everything below only reads the index and the model and returns suggestions or edited copies of a record. Nothing here draws a
  // landing for the person: they pick each chip. The record format and validate are untouched.
  const boxIdOfRes = r => (r && r.status === 'mapped' ? r.type || r.component || r.container || null : null);
  // The box a node is drawn as on the code map (a screen and a new node have none), for the hover highlight.
  const boxIdOf = (idx, node) => boxIdOfRes(resolve(idx, node));
  // The boxes a node may be drawn as, most specific first (a component box is absent at the Containers level, its container is there).
  const boxChain = (idx, node) => { const r = resolve(idx, node); return r.status === 'mapped' ? [r.type, r.component, r.container].filter(Boolean) : []; };
  const epOf = (idx, r) => (r && r.endpoint ? idx.endpoints.find(e => e.id === r.endpoint) || null : null);
  // A plain name for a node: what the person sees instead of `Shop.Api/POST /discounts#handler`.
  function nodeLabel(idx, node) {
    const n = str(node), r = resolve(idx, n);
    if (r.status === 'screen') return r.screen;
    if (r.status === 'data') return r.data.replace(DATA_PREFIX, '');
    if (r.status === 'mapped') {
      const ep = r.kind === 'endpoint' || r.kind === 'handler' ? epOf(idx, r) : null;
      if (ep) return r.kind === 'handler' ? `handler of ${endpointLabel(ep)}` : endpointLabel(ep);
      const e = idx.els.get(r.container), c = e ? e.name : n;
      if (r.kind === 'container') return c;
      if (r.kind === 'component') return `${c} / ${(idx.els.get(r.component) || {}).name || n}`;
      return n.includes('/') ? `${c} / ${n.slice(n.indexOf('/') + 1)}` : n;
    }
    return n;
  }
  const kindWord = (idx, node) => {
    const r = resolve(idx, node);
    return r.status === 'screen' ? 'screen' : r.status === 'new' ? 'new' : r.status === 'mapped' ? (r.kind === 'container' ? (isStoreEl(idx.els.get(r.container)) ? 'store' : isUiEl(idx.els.get(r.container)) ? 'screen' : 'container') : r.kind) : r.status;
  };
  // Every node a person might mean, by display name: screens, containers, components, endpoints and their handlers.
  function allNodes(idx) {
    const out = [];
    for (const name of idx.screens || []) out.push({ node: screenNode(name), label: name, kind: 'screen' });
    for (const e of idx.els.values()) {
      if (e.kind !== 'container' && e.kind !== 'component') continue;
      const n = nodeOfBox(idx, e.id); if (n) out.push({ node: n, label: nodeLabel(idx, n), kind: kindWord(idx, n) });
    }
    for (const ep of idx.endpoints) {
      if (ep.node) out.push({ node: ep.node, label: endpointLabel(ep) + (ep.container ? ` (${ep.container})` : ''), kind: 'endpoint' });
      const h = handlerNode(ep); if (h) out.push({ node: h, label: `handler of ${endpointLabel(ep)}` + (ep.container ? ` (${ep.container})` : ''), kind: 'handler' });
    }
    return out;
  }
  // Autocomplete by display name. Names that start with the text come first. `skip` is a list of nodes already offered.
  function searchNodes(idx, q, { limit = 8, skip = [] } = {}) {
    const t = str(q).toLowerCase(); if (!t) return [];
    const seen = new Set(list(skip)), hits = [];
    for (const c of allNodes(idx)) {
      if (seen.has(c.node)) continue;
      const l = c.label.toLowerCase(), i = l.indexOf(t), j = c.node.toLowerCase().indexOf(t);
      if (i < 0 && j < 0) continue;
      seen.add(c.node); hits.push({ ...c, rank: i === 0 ? 0 : i > 0 ? 1 : 2 });
    }
    return hits.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)).slice(0, limit).map(({ rank, ...c }) => c);
  }
  // Where it can start: the screens and endpoints in the boxes the requirement or unit is likely about (likelyIds, from likelyBoxes),
  // plus the screens of the UI-tagged design elements it names and the endpoints of the others (elements: element objects with a name and technology).
  function startChips(idx, { likelyIds = [], elements = [], limit = 10 } = {}) {
    const out = [], seen = new Set();
    const add = (node, why) => { if (node && !seen.has(node)) { seen.add(node); out.push({ node, label: nodeLabel(idx, node), kind: kindWord(idx, node), why }); } };
    const screensIn = cname => (idx.screens || []).filter(s => idx.homes && idx.homes[s] === cname).forEach(s => add(screenNode(s), 'screen'));
    const fromContainer = (c, why) => {
      if (isUiEl(c)) { screensIn(c.name); add(c.name, why); }
      for (const ep of endpointsOf(idx, { container: c.id })) add(ep.node, why);
    };
    for (const id of list(likelyIds)) {
      const e = idx.els.get(id); if (!e) continue;
      if (e.kind === 'container') fromContainer(e, 'likely for this');
      else if (e.kind === 'component') { for (const ep of endpointsOf(idx, { component: e.id })) add(ep.node, 'likely for this'); const c = idx.els.get(e.parent); if (c && isUiEl(c)) fromContainer(c, 'likely for this'); }
    }
    for (const de of list(elements)) {
      if (!de) continue;
      for (const c of idx.containers.get(de.name) || []) {
        if (isUiEl(de) || isUiEl(c)) { screensIn(c.name); add(c.name, 'a UI element of this'); }
        else for (const ep of endpointsOf(idx, { container: c.id })) add(ep.node, 'an endpoint of an element of this');
      }
    }
    return out.slice(0, limit);
  }
  // The next hop after `node`: where the request can go from there, read from the model's relationships. An endpoint goes to its
  // #handler; a box with endpoints offers them; the stores it writes to come last. opts.exclude: nodes already on the path.
  function nextHops(idx, model, node, { exclude = [], limit = 10 } = {}) {
    const n = str(node), r = resolve(idx, n), out = [], seen = new Set([n, ...list(exclude)]);
    const els = (model && model.elements) || idx.els, rels = list(model && model.rels);
    const hops = { plain: [], stores: [], eps: [], handler: [] };
    const push = (bucket, nd, why) => { if (nd && !seen.has(nd)) { seen.add(nd); hops[bucket].push({ node: nd, label: nodeLabel(idx, nd), kind: kindWord(idx, nd), why }); } };
    let srcIds = [];
    if (r.status === 'screen') { const c = idx.homes && idx.homes[r.screen]; srcIds = ((idx.containers.get(c) || [])[0] ? [(idx.containers.get(c) || [])[0].id] : []); }
    else if (r.status === 'mapped') srcIds = [r.type, r.component, r.container].filter((id, i, a) => id && els.has(id) && a.indexOf(id) === i);
    else return [];
    if (r.kind === 'endpoint') { const ep = epOf(idx, r); const h = ep && handlerNode(ep); if (h) push('handler', h, 'its handler'); }
    if (r.kind === 'container') for (const ep of endpointsOf(idx, { container: r.container })) push('eps', ep.node, 'its endpoint');
    for (const sid of srcIds) for (const rel of rels) {
      if (rel.src !== sid || !els.has(rel.dst) || (CORE && CORE._shared && model && CORE._shared.structural(model, rel))) continue;
      const d = els.get(rel.dst); if (d.kind !== 'container' && d.kind !== 'component') continue;
      const nd = nodeOfBox(idx, rel.dst); if (!nd) continue;
      const st = CORE && CORE.isStore ? CORE.isStore(d) : isStoreEl(d);
      if (st) push('stores', nd, 'a store it writes to');
      else if (r.kind !== 'endpoint') push('plain', nd, rel.description ? `calls it (${rel.description})` : 'calls it');
    }
    out.push(...hops.handler, ...hops.plain, ...hops.eps, ...hops.stores);
    return out.slice(0, limit);
  }
  // Is the entry kind sure? A screen, an endpoint or a handler, or a UI container, is; anything else is a guess the person is asked about.
  function entryKindSure(idx, node) {
    const r = resolve(idx, node);
    return r.status === 'screen' || (r.status === 'mapped' && (r.kind === 'endpoint' || r.kind === 'handler' || isUiEl(idx.els.get(r.container))));
  }
  // Move a path step up (-1) or down (+1).
  function moveStep(rec, i, dir) {
    const p = list(rec.path), j = i + dir;
    if (!(i >= 0 && i < p.length && j >= 0 && j < p.length)) return rec;
    const q = p.slice(); [q[i], q[j]] = [q[j], q[i]];
    return cleared({ ...rec, path: q });
  }
  // Step 3's rows: the entry, then each path node, then any changed node that is on neither, once each. `change` is the record's
  // change index for that node (the first), or -1.
  function changeRows(idx, rec) {
    const nodes = [];
    const add = (nd, role) => { const n = str(nd); if (n && !nodes.some(x => x.node === n)) nodes.push({ node: n, role }); };
    if (rec.entry) add(rec.entry.node, 'entry');
    list(rec.path).forEach(s => add(s.node, 'path'));
    list(rec.changes).forEach(c => add(c.node, 'change'));
    return nodes.map(x => {
      const change = list(rec.changes).findIndex(c => str(c.node) === x.node);
      return { ...x, change, what: change >= 0 ? str(rec.changes[change].what) : '', isNew: resolve(idx, x.node).status === 'new', label: nodeLabel(idx, x.node) };
    });
  }
  // "I change this": checked with a line -> a change; unchecked -> the node's changes are removed. Editing the line edits the change.
  // A checked row with no line yet is not a change (validate needs a what): the view keeps it checked until the line is written.
  function setNodeChange(rec, node, what, requirement = null) {
    const n = str(node), w = str(what); if (!n) return rec;
    const at = list(rec.changes).findIndex(c => str(c.node) === n);
    if (!w) return at < 0 ? rec : cleared({ ...rec, changes: list(rec.changes).filter(c => str(c.node) !== n) });
    if (at < 0) return addChange(rec, n, w, requirement);
    if (str(rec.changes[at].what) === w) return rec;
    return cleared({ ...rec, changes: list(rec.changes).map((c, i) => (i === at ? { ...c, what: w } : c)) });
  }
  const clearNodeChange = (rec, node) => (list(rec.changes).some(c => str(c.node) === str(node)) ? cleared({ ...rec, changes: list(rec.changes).filter(c => str(c.node) !== str(node)) }) : rec);
  // The plain sentences under the card. Each names the nodes it speaks of, so the view can light their boxes while it is hovered.
  function preview(idx, rec) {
    const out = [], lab = nd => { const r = resolve(idx, nd); return r.status === 'screen' ? `the ${r.screen} page` : nodeLabel(idx, nd); };
    if (rec.entry) out.push({ key: 'entry', text: `Starts at ${lab(rec.entry.node)}.`, nodes: [rec.entry.node] });
    else out.push({ key: 'entry', text: 'No start yet.', nodes: [] });
    const p = list(rec.path).map(s => s.node);
    if (p.length) out.push({ key: 'path', text: `Goes through ${p.map(lab).join(', ')}.`, nodes: p });
    const ch = list(rec.changes);
    if (ch.length) out.push({ key: 'changes', text: `Changes: ${ch.map(c => `${lab(c.node)} (${str(c.what)})`).join('; ')}.`, nodes: ch.map(c => c.node) });
    else out.push({ key: 'changes', text: 'Nothing marked as changing yet.', nodes: [] });
    return out;
  }

  return { boxChain, nodeLabel, kindWord, allNodes, searchNodes, startChips, nextHops, entryKindSure, moveStep, changeRows, setNodeChange, clearNodeChange, preview, boxIdOf, DATA_PREFIX, dataNode, dataOf, SCREEN_PREFIX, screenNode, screenOf, screensOfNodes, screenHomes, screenPicture, forRequirement, forWholeItem, forChange, changePicture, designDiff, designBoxes, unitTarget, likelyBoxes, picture, ENTRY_KINDS, STAGES, AUTHORS, STATUSES, EDGE_STYLE, OWN_LABEL, buildIndex, resolve, endpointsOf, endpointNode, handlerNode, nodeOfBox, endpointLabel, saveFile, shortNote, fullNote, validate, normalize, parseFile, newRecord, newItemRecord, keyOf, isItemLayer, itemProblems, coverage, bannerText, migrationPlan, forItem, changeNodes, setChangeRequirement, moveIntoItem, itemReqs, editable, statusText, fileFor, safeId,
    defaultStage, entryKind, setEntry, addStep, removeStep, addChange, removeChange, clearEntry, prepareSave, layerFor, augment, noteText, effects,
    contentHash, approvalState, isApproved, effectCounts, correct, corrected, correctionProblem, approvable, prepareApprove, forHandover, draftProposal, PRINCIPLE_PROPS, proposalCheck, reviewCheck, reviewFor };
})();
if (typeof module !== 'undefined') module.exports = Landing;
