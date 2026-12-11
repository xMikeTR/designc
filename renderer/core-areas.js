// ===== designc core: code areas from the code map =====
// Part of Core, split out like core-drift.js. Dual-loaded: a classic script in the renderer (after core-levels.js) and required by core.js under Node.
// Reads only the model and facts.json (projects, elements, components, files). No source, no language knowledge: a new extractor gives areas for free.
(Core => {
  const { get, PP, RESERVED_TEST_PATH } = Core._shared;
  const key = Core.matchKey;
  const dirOf = f => { const i = String(f).lastIndexOf('/'); return i < 0 ? '' : f.slice(0, i); };
  const EMPTY = () => ({ areas: [], shared: [], unmatched: [], noOwner: [], skipped: [] });
  const sortedUnique = a => [...new Set(a)].sort();

  // suggestAreasFromFacts(model, facts, opts) -> { areas, shared, unmatched, noOwner, skipped }. Never throws (an internal fault gives an empty result with `error`).
  //   areas:     [{ id, name, kind, container, patterns, pattern, repo?, addRepo?, risk, files, line }]  one per matched element with no d.code
  //   shared:    [{ key, files, count, nodes, candidates: [{ id, name }] }]  files two or more owners claim; never guessed
  //   unmatched: [{ kind, name, container?, files }]  code-map nodes the model lacks
  //   noOwner:   [{ folder, count, files }]  files nobody claims, grouped by top folder
  //   skipped:   [{ id, name, why }]  matched elements that could not get a clean area
  // opts: { exclude: [path pattern], sharedOwners: { <shared key>: <element id> }, risk }
  function suggestAreasFromFacts(model, facts, opts) {
    try { return build(model, facts, opts || {}); } catch (e) { return { ...EMPTY(), error: 'The code areas could not be worked out: ' + (e && e.message) }; }
  }

  function build(model, facts, opts) {
    const out = EMPTY();
    if (!model || !facts || !Array.isArray(facts.files)) return out;
    const risk = opts.risk || 'medium';
    const excl = (Array.isArray(opts.exclude) ? opts.exclude : []).filter(g => PP.create(g).ok);
    const multi = Array.isArray(facts.repos) && facts.repos.length > 0;
    // Generated acceptance specs are never an agent's to own (DC009), so they are neither claimed nor listed.
    const reserved = f => PP.matches(RESERVED_TEST_PATH, f) || (multi && f.includes('/') && PP.matches(RESERVED_TEST_PATH, f.slice(f.indexOf('/') + 1)));
    const files = sortedUnique(facts.files.filter(f => typeof f === 'string' && f && !excl.some(g => PP.matches(g, f)) && !reserved(f)));
    const fileSet = new Set(files);
    const els = [...model.elements.values()];
    const byId = id => model.elements.get(id);
    const repoOf = e => { for (let c = e; c; c = c.parent ? byId(c.parent) : null) if (c.props['d.repo'] != null) return String(c.props['d.repo']).trim() || null; return null; };

    // ---- design side: match by normalised name / d.aka, as drift does
    const idx = new Map(), cidx = new Map(); // key -> element; (parent id + key) -> component
    for (const e of els) {
      if (e.kind === 'person') continue;
      for (const n of [e.name, ...(get(e, 'd.aka') || [])]) {
        const k = key(n); if (!k) continue;
        if (e.kind === 'container' && !idx.has(k)) idx.set(k, e);
        if (e.kind === 'component' && !cidx.has(e.parent + '|' + k)) cidx.set(e.parent + '|' + k, e);
      }
    }
    const designComps = new Set(els.filter(e => e.kind === 'component' && e.parent).map(e => e.parent));
    const hasD = e => e.props['d.code'] != null;
    const blockedEl = e => {
      if (hasD(e)) return true;
      for (let c = e.parent ? byId(e.parent) : null; c; c = c.parent ? byId(c.parent) : null) if (hasD(c)) return true;
      return els.some(x => x.parent && isUnder(x, e) && hasD(x));
    };
    function isUnder(x, anc) { for (let c = x.parent ? byId(x.parent) : null; c; c = c.parent ? byId(c.parent) : null) if (c.id === anc.id) return true; return false; }

    // ---- code-map side
    const cnodes = (facts.elements || []).filter(e => e.kind === 'container');
    const projects = facts.projects || [];
    const projByFile = new Map(projects.map(p => [p.file, p]));
    const projDirs = new Map(); // dir -> [project]
    for (const p of projects) { const d = dirOf(p.file); if (!projDirs.has(d)) projDirs.set(d, []); projDirs.get(d).push(p); }
    const containerOfProject = new Map(); // project file -> container name
    for (const c of cnodes) if (c.project && projByFile.has(c.project)) containerOfProject.set(c.project, c.name);
    // A project no container owns (a library) belongs to every container whose project reaches it through refs.
    const libOwners = new Map(); // project file -> Set(container name)
    for (const [pf, cname] of containerOfProject) {
      const seen = new Set([pf]), stack = [pf];
      while (stack.length) for (const r of (projByFile.get(stack.pop()) || {}).refs || []) {
        if (seen.has(r)) continue; seen.add(r); stack.push(r);
        if (!containerOfProject.has(r)) { if (!libOwners.has(r)) libOwners.set(r, new Set()); libOwners.get(r).add(cname); }
      }
    }
    const projectOwners = f => { // deepest project directory holding the file
      for (let d = dirOf(f); ; d = dirOf(d)) {
        const ps = projDirs.get(d);
        if (ps) return sortedUnique(ps.flatMap(p => containerOfProject.has(p.file) ? [containerOfProject.get(p.file)] : [...(libOwners.get(p.file) || [])]));
        if (!d) return [];
      }
    };
    const compsBy = new Map(); // container name -> [component fact]
    for (const c of facts.components || []) { if (!compsBy.has(c.container)) compsBy.set(c.container, []); compsBy.get(c.container).push(c); }
    const compClaims = new Map(); // file -> [{ container, comp }]
    for (const c of facts.components || []) for (const f of c.files || []) if (fileSet.has(f)) { if (!compClaims.has(f)) compClaims.set(f, []); compClaims.get(f).push({ container: c.container, comp: c }); }

    // ---- node -> token. A token is a design element that can take an area ("E:<id>"), or a thing that cannot ("U:" unmatched, "R:" residual, "X:" already has d.code).
    const info = new Map(); // token -> { label, kind, container? }
    const tokenOfEl = e => {
      if (blockedEl(e)) { info.set('X:' + e.id, { blocked: true }); return 'X:' + e.id; }
      info.set('E:' + e.id, { el: e }); return 'E:' + e.id;
    };
    const matchedContainer = new Map(); // code container name -> design element
    for (const c of cnodes) { const d = idx.get(key(c.name)); if (d) matchedContainer.set(c.name, d); }
    const tokContainer = name => {
      const d = matchedContainer.get(name);
      if (!d) { info.set('U:C:' + name, { blocked: true, unmatched: { kind: 'container', name } }); return 'U:C:' + name; }
      if (designComps.has(d.id)) { info.set('R:' + d.id, { blocked: true, residual: d.name }); return 'R:' + d.id; }
      return tokenOfEl(d);
    };
    const tokComp = (cname, comp) => {
      const d = matchedContainer.get(cname);
      if (!d) return tokContainer(cname);
      if (!designComps.has(d.id)) return tokenOfEl(d);
      const dc = cidx.get(d.id + '|' + key(comp.name));
      if (dc) return tokenOfEl(dc);
      info.set('U:K:' + comp.id, { blocked: true, unmatched: { kind: 'component', name: comp.name, container: cname } });
      return 'U:K:' + comp.id;
    };

    // existing d.code areas claim files too, so a new area never reaches them
    const existing = [];
    for (const e of els) {
      if (!hasD(e)) continue;
      const repo = repoOf(e), pats = String(e.props['d.code']).split(',').map(s => PP.create(s)).filter(p => p.ok).map(p => p.value);
      existing.push({ e, repo, pats });
    }
    const coveredBy = f => existing.filter(a => a.pats.some(p => !a.repo ? PP.matches(p, f) : f.startsWith(a.repo + '/') && PP.matches(p, f.slice(a.repo.length + 1))));

    const owners = new Map(); // file -> Set(token)
    const add = (f, t) => { if (!owners.has(f)) owners.set(f, new Set()); owners.get(f).add(t); };
    for (const f of files) {
      const cl = compClaims.get(f) || [];
      const viaComp = new Set(cl.map(x => x.container));
      for (const c of projectOwners(f)) if (!viaComp.has(c)) add(f, tokContainer(c));
      for (const x of cl) add(f, tokComp(x.container, x.comp));
      for (const a of coveredBy(f)) { info.set('X:' + a.e.id, { blocked: true }); add(f, 'X:' + a.e.id); }
    }

    // ---- unclaimed files: the nearest ancestor folder whose claimed files all belong to one owner
    const folderToks = new Map(); // folder -> Set(token) ('*' for a shared file)
    for (const [f, ts] of owners) {
      const t = ts.size === 1 ? [...ts][0] : '*';
      for (let d = dirOf(f); ; d = dirOf(d)) { if (!folderToks.has(d)) folderToks.set(d, new Set()); folderToks.get(d).add(t); if (!d) break; }
    }
    const fallback = new Map(); // file -> token
    const none = [];
    for (const f of files) {
      if (owners.has(f)) continue;
      let got = null;
      for (let d = dirOf(f); ; d = dirOf(d)) {
        const ts = folderToks.get(d);
        if (ts) { if (ts.size === 1 && !ts.has('*')) got = [...ts][0]; break; }
        if (!d) break;
      }
      if (got) fallback.set(f, got); else none.push(f);
    }

    // ---- shared files, grouped by the same set of owners; a chosen owner takes them
    const sharedBy = new Map(); // key -> { toks, files }
    const finalOwner = new Map(); // file -> token
    const tokName = t => { const i = info.get(t); return i && i.el ? i.el.name : i && i.unmatched ? i.unmatched.name : i && i.residual ? i.residual : t.replace(/^[A-Z]:/, '').replace(/^[A-Z]:/, ''); };
    for (const f of files) {
      const ts = owners.get(f);
      if (!ts) { if (fallback.has(f)) finalOwner.set(f, fallback.get(f)); continue; }
      if (ts.size === 1) { finalOwner.set(f, [...ts][0]); continue; }
      const toks = [...ts].sort(), k = toks.join('|');
      if (!sharedBy.has(k)) sharedBy.set(k, { toks, files: [] });
      sharedBy.get(k).files.push(f);
    }
    for (const [k, g] of sharedBy) {
      const cands = g.toks.filter(t => info.get(t) && info.get(t).el).map(t => ({ id: info.get(t).el.id, name: info.get(t).el.name }));
      const pick = opts.sharedOwners && opts.sharedOwners[k];
      const chosen = pick && cands.find(c => c.id === pick);
      if (chosen) for (const f of g.files) finalOwner.set(f, 'E:' + chosen.id);
      else out.shared.push({ key: k, files: g.files, count: g.files.length, nodes: g.toks.map(tokName), candidates: cands });
    }
    out.shared.sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));

    // ---- unmatched code-map nodes and no-owner folders
    const unm = new Map();
    for (const t of new Set(finalOwner.values())) {
      const i = info.get(t);
      if (i && i.unmatched) unm.set(t, { ...i.unmatched, files: 0 });
    }
    for (const [f, t] of finalOwner) if (unm.has(t)) unm.get(t).files++;
    // a container or component the code map has but whose files are all shared or none still deserves a row
    for (const c of cnodes) if (!matchedContainer.has(c.name) && ![...unm.values()].some(u => u.kind === 'container' && u.name === c.name)) unm.set('U:C:' + c.name, { kind: 'container', name: c.name, files: 0 });
    out.unmatched = [...unm.values()].sort((a, b) => b.files - a.files || (a.name < b.name ? -1 : 1));
    const residual = new Map();
    for (const [f, t] of finalOwner) { const i = info.get(t); if (i && i.residual) none.push(f); }
    const top = f => { const s = f.split('/'); return multi && s.length > 2 ? s[0] + '/' + s[1] : s.length > 1 ? s[0] : '(root)'; };
    for (const f of sortedUnique(none)) { const t = top(f); if (!residual.has(t)) residual.set(t, []); residual.get(t).push(f); }
    out.noOwner = [...residual].map(([folder, fs]) => ({ folder, count: fs.length, files: fs })).sort((a, b) => b.count - a.count || (a.folder < b.folder ? -1 : 1));
    const noOwnerFiles = new Set(none);

    // ---- compress: one pass over the folder tree for every owner at once
    const treeOwner = new Map(); // folder -> token | '*' (mixed) ; unowned file counts as mixed with everyone
    const noteOwner = (d, t) => { const cur = treeOwner.get(d); treeOwner.set(d, cur === undefined ? t : cur === t ? t : '*'); };
    const kids = new Map(); // folder -> Set(child folders)
    const direct = new Map(); // folder -> [files]
    for (const f of files) {
      const t = noOwnerFiles.has(f) || !finalOwner.has(f) ? '-' : finalOwner.get(f);
      const tt = t.startsWith('E:') ? t : '-' + t; // anything not an area-taker is "someone else"
      const fd = dirOf(f);
      if (!direct.has(fd)) direct.set(fd, []); direct.get(fd).push(f);
      let child = f;
      for (let d = fd; ; d = dirOf(d)) {
        noteOwner(d, t === '-' ? '-' : tt);
        if (!kids.has(d)) kids.set(d, new Set());
        if (child !== f) kids.get(d).add(child);
        if (!d) break; child = d;
      }
    }
    const patternsOf = new Map(); // token -> [full path pattern]
    const bad = new Map(); // token -> files that no pattern can name
    const push = (m, t, v) => { if (!m.has(t)) m.set(t, []); m.get(t).push(v); };
    const exact = f => { const p = PP.create(f); return p.ok && p.value === f && !/[*?,"]/.test(f); };
    const repoRoot = d => multi && facts.repos.includes(d); // a whole repo is never "**": its children stand in
    const walk = d => {
      const o = treeOwner.get(d);
      if (o && o !== '*' && !o.startsWith('-') && d && !repoRoot(d) && exact(d) && !PP.mayOverlap(d + '/**', RESERVED_TEST_PATH)) return push(patternsOf, o, d + '/**');
      for (const f of direct.get(d) || []) { const t = finalOwner.get(f); if (t && t.startsWith('E:') && !noOwnerFiles.has(f)) push(exact(f) ? patternsOf : bad, t, f); }
      for (const c of [...(kids.get(d) || [])].sort()) walk(c);
    };
    walk('');

    // ---- one area per element: patterns relative to its repo, checked before it is offered
    const perFile = new Map(); // token -> files
    for (const [f, t] of finalOwner) if (t.startsWith('E:') && !noOwnerFiles.has(f)) push(perFile, t, f);
    const chosen = [];
    for (const [t, fs] of [...perFile].sort((a, b) => byLine(a[0]) - byLine(b[0]))) {
      const e = info.get(t).el;
      let repo = repoOf(e), addRepo = false, mine = fs.slice().sort(), pats = (patternsOf.get(t) || []).slice();
      if (repo) {
        const pre = repo + '/', outside = mine.filter(f => !f.startsWith(pre));
        if (outside.length) { out.skipped.push({ id: e.id, name: e.name, why: `${outside.length} of its files are outside repo ${repo}; its d.repo and the code map disagree` }); continue; }
        pats = pats.filter(p => p.startsWith(pre)).map(p => p.slice(pre.length));
      } else if (multi) {
        const rs = sortedUnique(mine.map(f => f.split('/')[0]));
        if (rs.length !== 1 || !facts.repos.includes(rs[0])) { out.skipped.push({ id: e.id, name: e.name, why: `its files are in ${rs.length} repos, and d.repo names one` }); continue; }
        repo = rs[0]; addRepo = true;
        pats = pats.filter(p => p.startsWith(repo + '/')).map(p => p.slice(repo.length + 1));
      }
      if ((bad.get(t) || []).length) out.noOwner.push({ folder: `(names a pattern cannot hold) ${e.name}`, count: bad.get(t).length, files: bad.get(t) });
      if (!pats.length) { out.skipped.push({ id: e.id, name: e.name, why: 'no clean path pattern covers its files' }); continue; }
      const kidsOf = e.kind === 'component' ? byId(e.parent) : e;
      chosen.push({ id: e.id, name: e.name, kind: e.kind, container: kidsOf ? kidsOf.name : e.name, patterns: pats.sort(), pattern: pats.sort().join(', '), ...(repo ? { repo } : {}), ...(addRepo ? { addRepo: true } : {}), risk, files: fs.length, line: e.line });
    }
    function byLine(t) { const i = info.get(t); return i && i.el ? i.el.line : 0; }
    // DC009 before it is offered: never against an existing area or another new area. Patterns are relative to the area's repo, so
    // areas in two different repos never clash (both may own "src/**"), as DC009 judges it; with no repo on either side, the patterns as written.
    const clash = (x, y) => !(x.repo && y.repo && x.repo !== y.repo) && x.patterns.some(p => y.patterns.some(q => PP.mayOverlap(p, q)));
    for (const a of chosen) {
      const el = byId(a.id), related = o => isUnder(o, el) || isUnder(el, o);
      const old = existing.find(o => o.e.id !== a.id && !related(o.e) && clash(a, { patterns: o.pats, repo: o.repo }));
      const nu = out.areas.find(b => !related(byId(b.id)) && clash(a, b));
      if (old || nu) { out.skipped.push({ id: a.id, name: a.name, why: `its patterns may overlap those of ${old ? old.e.name : nu.name}` }); continue; }
      out.areas.push(a);
    }
    out.areas.sort((a, b) => a.line - b.line);
    return out;
  }

  // suggestNewAreas(model, facts, res, opts) -> [{ id, name, kind, container, patterns, pattern, risk, isNew, line }]
  // Designed containers and components that have no d.code and nothing in the code map to match: a NEW feature's code. Each gets a suggested
  // folder (never written until approved): beside where its siblings already keep code, else the container's project folder, else src/.
  // `res` is suggestAreasFromFacts(model, facts). Pure; never throws (an internal fault gives []).
  const kebab = n => String(n).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const folderOfPattern = p => { const segs = String(p).trim().replace(/^\.?\//, '').split('/'), out = []; for (const s of segs) { if (/[*?]/.test(s)) break; out.push(s); } return out.join('/'); };
  function suggestNewAreas(model, facts, res, opts) {
    try { return newAreas(model, facts || {}, res || EMPTY(), opts || {}); } catch (e) { return []; }
  }
  function newAreas(model, facts, res, opts) {
    if (!model) return [];
    const risk = opts.risk || 'medium';
    const els = [...model.elements.values()], byId = id => model.elements.get(id);
    const hasD = e => e.props['d.code'] != null;
    const up = e => { const a = []; for (let c = e.parent ? byId(e.parent) : null; c; c = c.parent ? byId(c.parent) : null) a.push(c); return a; };
    const taken = new Set([...(res.areas || []).map(a => a.id), ...(res.skipped || []).map(a => a.id)]);
    const codeNames = new Set([...(facts.elements || []).filter(e => e.kind === 'container').map(e => key(e.name)), ...(facts.components || []).map(c => key(c.name))].filter(Boolean));
    const compParents = new Set(els.filter(e => e.kind === 'component' && e.parent).map(e => e.parent));
    const areaOf = new Map(); // element id -> folder it already has (d.code or an area the map suggests)
    for (const e of els) if (hasD(e)) { const f = folderOfPattern(String(e.props['d.code']).split(',')[0]); if (f) areaOf.set(e.id, f); }
    for (const a of res.areas || []) { const f = folderOfPattern((a.patterns || [])[0] || ''); if (f && !areaOf.has(a.id)) areaOf.set(a.id, f); }
    const common = fs => { const n = new Map(); for (const f of fs) n.set(f, (n.get(f) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(x => x[0])[0]; };
    const projDirOf = cname => { const c = (facts.elements || []).find(x => x.kind === 'container' && key(x.name) === key(cname)); return c && c.project ? dirOf(c.project) : ''; };
    const out = [];
    for (const e of els) {
      if (e.kind !== 'container' && e.kind !== 'component') continue;
      if (hasD(e) || taken.has(e.id) || (e.tags && e.tags.has && e.tags.has('External'))) continue;
      if (up(e).some(hasD) || els.some(x => x.parent && x.id !== e.id && up(x).some(c => c.id === e.id) && hasD(x))) continue;
      if (e.kind === 'container' && compParents.has(e.id)) continue; // its components take the areas
      if ([e.name, ...(get(e, 'd.aka') || [])].some(n => codeNames.has(key(n)))) continue;
      const parent = e.parent ? byId(e.parent) : null;
      const sibs = els.filter(x => x.id !== e.id && x.parent === e.parent && x.kind === e.kind && areaOf.has(x.id)).map(x => dirOf(areaOf.get(x.id)));
      let base = common(sibs);
      if (base === undefined && e.kind === 'component' && parent) base = areaOf.has(parent.id) ? areaOf.get(parent.id) : projDirOf(parent.name) || (parent.props['d.code'] != null ? folderOfPattern(String(parent.props['d.code']).split(',')[0]) : undefined);
      if (base === undefined) base = 'src';
      const slug = kebab(e.name) || 'new-code';
      const pat = (base ? base + '/' : '') + slug + '/**';
      out.push({ id: e.id, name: e.name, kind: e.kind, container: e.kind === 'component' && parent ? parent.name : e.name, patterns: [pat], pattern: pat, risk, isNew: true, line: e.line });
    }
    return out.sort((a, b) => a.line - b.line);
  }

  // Writes the chosen areas into the model text with insertInBlock. `rows` are items of suggestAreasFromFacts().areas, optionally with a
  // different `risk`. { text, count } or { error }, never partial text; the result must parse and raise no DC000 or DC009 the original lacked.
  function applyAreas(designText, rows) {
    if (!rows || !rows.length) return { error: 'No code area is ticked.' };
    const m0 = Core.parse(designText);
    if (m0.errors.length) return { error: 'The model does not parse. Fix it first, then suggest code areas.' };
    const bad = r => !['low', 'medium', 'high'].includes(r.risk) || !r.patterns || !r.patterns.length || r.patterns.some(p => typeof p !== 'string' || !p.trim() || /^[\/\\]/.test(p.trim()) || /(^|[\/\\])\.\.([\/\\]|$)/.test(p) || !PP.create(p).ok || /[",]/.test(p));
    if (rows.some(bad)) return { error: 'A row has no valid pattern or risk (low, medium or high).' };
    const before = Core.check(m0, { chainHops: 4 }).filter(d => d.code === 'DC000' || d.code === 'DC009').length;
    let text = designText;
    const order = rows.map(r => ({ r, el: [...m0.elements.values()].find(e => e.id === r.id) })).filter(x => x.el).sort((a, b) => b.el.line - a.el.line);
    if (order.length !== rows.length) return { error: 'An element for a code area is not in the model any more. Suggest again.' };
    for (const { r, el } of order) {
      if (el.props['d.code'] != null) return { error: `"${el.name}" already declares d.code; nothing is overwritten.` };
      const res = Core.insertInBlock(text, el, ind => [`${ind}properties {`, `${ind}  "d.code" "${r.patterns.join(', ')}"`, `${ind}  "d.risk" "${r.risk}"`, ...(r.addRepo && r.repo ? [`${ind}  "d.repo" "${r.repo}"`] : []), `${ind}}`]);
      if (res.error) return res;
      text = res.text;
    }
    const m1 = Core.parse(text);
    if (m1.errors.length > m0.errors.length) return { error: 'The suggested code areas could not be added cleanly. Add d.code and d.risk by hand.' };
    const after = Core.check(m1, { chainHops: 4 }).filter(d => d.code === 'DC000' || d.code === 'DC009').length;
    if (after > before) return { error: 'The suggested code areas would raise DC000 or DC009. Nothing was written.' };
    return { text, count: rows.length };
  }

  Object.assign(Core, { suggestAreasFromFacts, suggestNewAreas, applyAreas });
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
