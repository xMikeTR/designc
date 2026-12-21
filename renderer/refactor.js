/* designc desktop: references, definition, fingerprint-safe rename and code actions. Pure, no I/O, editor-neutral.
   Dual-load like renderer/problems.js: <script src="refactor.js"> in the renderer (before app.js), require('./renderer/refactor.js')
   from the language server and tests. lsp/ only maps these shapes to the protocol.
   `state` is {files, cfgModel, model}: the registry text (overlay applied), the model's registry path, and the model parsed with
   resolve: p => files[p] ?? null (what Headless.checkState returns). Positions are {file, line (1-based), c (0-based UTF-16), n}. */
const Refactor = (() => {
  const node = typeof require === 'function' && typeof module === 'object';
  const CR = node ? require('./core.js') : Core;
  const DSL = node ? require('./canvas/dsl-edit.js') : DesigncCanvas.dsl;
  const Y = node ? require('js-yaml') : jsyaml;

  // ---------- YAML references ----------
  // Which keys are references, by folder. handovers/ is frozen and never scanned.
  // The folders and their keys come from the ref inventory (metamodel/designc.yaml refs:, via Core.renameKeys): acceptance/ is there too.
  const YAML_PATH = /^(decisions|requirements|work|proposals|scenarios|acceptance)\/[^/]+\.ya?ml$/;
  const dirOf = path => { const m = YAML_PATH.exec(path); return m ? m[1] : null; };
  const refEntry = (path, key) => (CR.renameKeys(dirOf(path) || '').find(r => r.field === key) || null);
  function keysFor(path) {
    const dir = dirOf(path);
    if (!dir) return [];
    return [...new Set([...CR.renameKeys(dir).map(r => r.field), ...(dir === 'decisions' ? ['promoted_against'] : [])])];
  }
  const unsafe = (path, key) => ({ error: `${path}: ${key} is written in a form designc cannot edit safely; edit it by hand` });

  // One scalar starting at s[i]: quoted (double or single) or plain. {value, start, end} or null.
  function scalarAt(s, i, flow) {
    const q = s[i];
    if (q === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      if (j >= s.length) return null;
      let value; try { value = JSON.parse(s.slice(i, j + 1)); } catch { return null; }
      return { value, start: i, end: j + 1 };
    }
    if (q === "'") {
      let j = i + 1;
      for (; j < s.length; j++) { if (s[j] === "'") { if (s[j + 1] === "'") { j++; continue; } break; } }
      if (j >= s.length) return null;
      return { value: s.slice(i + 1, j).replace(/''/g, "'"), start: i, end: j + 1 };
    }
    let j = i;
    while (j < s.length) {
      if (flow && (s[j] === ',' || s[j] === ']')) break;
      if (s[j] === '#' && j > i && /\s/.test(s[j - 1])) break;
      j++;
    }
    let end = j; while (end > i && /\s/.test(s[end - 1])) end--;
    return end > i ? { value: s.slice(i, end), start: i, end } : null;
  }
  const restIsEmpty = (s, i) => /^\s*(#.*)?$/.test(s.slice(i));

  // `[a, "b c"]` on one line, from s[i] === '['. -> {items: [{value, start, end}]} or null (multi-line, trailing text, bad scalar).
  function flowItems(s, i) {
    const items = []; let j = i + 1;
    for (;;) {
      while (s[j] === ' ' || s[j] === '\t') j++;
      if (s[j] === ']') { j++; break; }
      if (j >= s.length) return null;
      const sc = scalarAt(s, j, true); if (!sc) return null;
      items.push(sc); j = sc.end;
      while (s[j] === ' ' || s[j] === '\t') j++;
      if (s[j] === ',') { j++; continue; }
      if (s[j] === ']') { j++; break; }
      return null;
    }
    return restIsEmpty(s, j) ? { items } : null;
  }

  // `[{"element":"x","name":"y","hash":"h"}, ...]` on one line: the string values of "element" and "name" in each top-level object.
  function jsonEntries(s, i) {
    const out = []; const stack = []; let expectKey = false, curKey = null, entry = -1;
    for (let j = i; j < s.length; j++) {
      const ch = s[j];
      if (ch === '[') stack.push('a');
      else if (ch === '{') { stack.push('o'); if (stack.length === 2) entry++; expectKey = true; }
      else if (ch === '}' || ch === ']') { stack.pop(); if (!stack.length) return restIsEmpty(s, j + 1) ? out : null; }
      else if (ch === ',' && stack.length === 2 && stack[1] === 'o') expectKey = true;
      else if (ch === '"') {
        let k = j + 1; while (k < s.length && s[k] !== '"') k += s[k] === '\\' ? 2 : 1;
        if (k >= s.length) return null;
        if (stack.length === 2 && stack[1] === 'o') {
          let v; try { v = JSON.parse(s.slice(j, k + 1)); } catch { return null; }
          if (expectKey) { curKey = v; expectKey = false; }
          else { if (curKey === 'element' || curKey === 'name') out.push({ key: `promoted_against.${curKey}`, index: entry, value: v, start: j, end: k + 1 }); curKey = null; }
        }
        j = k;
      }
    }
    return null;
  }

  // [{key, index, value, line, c, n}] for a registry YAML file, or {error}. `parsed` is the js-yaml value of the file.
  // Self-check: what the scan reads must equal what js-yaml reads for the same keys, else the file is refused.
  function yamlRefs(path, text, parsed) {
    const keys = keysFor(path);
    if (!keys.length) return [];
    if (parsed === undefined) { try { parsed = Y.load(text); } catch { return { error: `${path} does not parse as YAML` }; } }
    const doc = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    const lines = text.split('\n'), refs = [], failed = new Set();
    const add = (key, index, value, li, start, end) => refs.push({ key, index, value, line: li + 1, c: start, n: end - start });
    for (let li = 0; li < lines.length; li++) {
      const raw = lines[li].replace(/\r$/, '');
      const m = /^([A-Za-z_]\w*)\s*:(?:\s+|$)(.*)$/.exec(raw);
      if (!m || !keys.includes(m[1])) continue;
      const key = m[1], restAt = raw.length - m[2].length, rest = m[2];
      if (rest === '' || rest[0] === '#') {
        let j = li + 1, idx = 0;
        for (; j < lines.length; j++) {
          const l = lines[j].replace(/\r$/, '');
          if (/^\s*(#.*)?$/.test(l)) continue;
          const b = /^(\s*)-(\s+)(\S.*)$/.exec(l);
          if (!b) break;
          const col = b[1].length + 1 + b[2].length, sc = scalarAt(l, col, false);
          if (!sc || !restIsEmpty(l, sc.end)) { failed.add(key); break; }
          if (key === 'promoted_against') { failed.add(key); break; }
          add(key, idx++, sc.value, j, sc.start, sc.end); li = j;
        }
      } else if (key === 'promoted_against') {
        const es = rest[0] === '[' ? jsonEntries(raw, restAt) : null;
        if (!es) failed.add(key); else for (const e of es) add(e.key, e.index, e.value, li, e.start, e.end);
      } else if (rest[0] === '[') {
        const f = flowItems(raw, restAt);
        if (!f) failed.add(key); else f.items.forEach((it, k) => add(key, k, it.value, li, it.start, it.end));
      } else {
        const sc = scalarAt(raw, restAt, false);
        if (!sc || !restIsEmpty(raw, sc.end)) failed.add(key); else add(key, 0, sc.value, li, sc.start, sc.end);
      }
    }
    for (const key of keys) {
      if (failed.has(key)) return unsafe(path, key);
      const v = doc[key];
      if (key === 'promoted_against') {
        const want = [];
        if (Array.isArray(v)) v.forEach((e, i) => { if (e && typeof e === 'object') for (const f of ['element', 'name']) if (typeof e[f] === 'string') want.push(`${i}|${f}|${e[f]}`); });
        const got = refs.filter(r => r.key.startsWith('promoted_against.')).map(r => `${r.index}|${r.key.slice(17)}|${r.value}`);
        if (JSON.stringify(want.sort()) !== JSON.stringify(got.sort())) return unsafe(path, key);
      } else {
        const want = v == null ? [] : Array.isArray(v) ? v : [v];
        const got = refs.filter(r => r.key === key).sort((a, b) => a.index - b.index).map(r => r.value);
        if (JSON.stringify(want) !== JSON.stringify(got)) return unsafe(path, key);
      }
    }
    return refs;
  }

  // ---------- state ----------
  const scans = new WeakMap();
  // The YAML files that can hold references, in path order.
  const yamlPaths = state => Object.keys(state.files).filter(p => YAML_PATH.test(p)).sort();
  // {refs, parsed} or {error}, memoised on the state object.
  function scan(state, path) {
    let c = scans.get(state); if (!c) scans.set(state, c = new Map());
    if (!c.has(path)) {
      let parsed, r;
      try { parsed = Y.load(state.files[path]); r = yamlRefs(path, state.files[path], parsed); } catch { r = { error: `${path} does not parse as YAML` }; }
      c.set(path, Array.isArray(r) ? { refs: r, parsed: parsed && typeof parsed === 'object' ? parsed : {} } : r);
    }
    return c.get(path);
  }
  const fileOf = (state, at) => (at && at.file) || state.cfgModel;
  const norm = (state, at) => ({ ...at, file: fileOf(state, at) });
  const within = (at, line0, ch) => at.line - 1 === line0 && ch >= at.c && ch <= at.c + at.n;

  // What a YAML ref points at now: {element, kind} or null.
  function resolveYaml(state, ref, parsed, path) {
    if (ref.key.startsWith('promoted_against.')) {
      const entry = parsed.promoted_against && parsed.promoted_against[ref.index];
      if (!entry || typeof entry !== 'object') return null;
      const el = CR.resolveBinding(state.model, entry);
      if (!el) return null;
      if (ref.key.endsWith('.element')) return el.ident && el.ident === ref.value ? { element: el, kind: 'ident' } : null;
      return el.name === ref.value ? { element: el, kind: 'name' } : null;
    }
    const ent = refEntry(path, ref.key);
    const r = CR.resolveElementDetail(state.model, ref.value, { by: ent ? ent.by : 'name' });
    return r.element ? { element: r.element, kind: 'name' } : null;
  }

  // The symbol at a 0-based position of a registry file: {element, kind: 'ident'|'name', at} | {include, at} | null.
  function symbolAt(state, rel, line0, character) {
    const sy = state.model.symbols;
    if (/\.dsl$/.test(rel) && sy) {
      for (const inc of sy.includes) if (inc.path && fileOf(state, inc.at) === rel && within(inc.at, line0, character)) return { include: inc.path, at: norm(state, inc.at) };
      for (const d of sy.defs) {
        const el = state.model.elements.get(d.id);
        if (d.identAt && fileOf(state, d.identAt) === rel && within(d.identAt, line0, character)) return { element: el, kind: 'ident', at: norm(state, d.identAt), role: 'def' };
        if (d.nameAt && fileOf(state, d.nameAt) === rel && within(d.nameAt, line0, character)) return { element: el, kind: 'name', at: norm(state, d.nameAt), role: 'def' };
      }
      for (const r of sy.refs) {
        if (r.id && fileOf(state, r.at) === rel && within(r.at, line0, character)) return { element: state.model.elements.get(r.id), kind: 'ident', at: norm(state, r.at), role: r.role };
      }
      return null;
    }
    if (YAML_PATH.test(rel) && rel in state.files) {
      const s = scan(state, rel);
      if (s.error) return null;
      for (const r of s.refs) {
        if (!within(r, line0, character)) continue;
        const hit = r.value ? resolveYaml(state, r, s.parsed, rel) : null;
        return hit ? { element: hit.element, kind: hit.kind, at: { file: rel, line: r.line, c: r.c, n: r.n }, role: r.key, ref: r } : null;
      }
    }
    return null;
  }

  // Where a symbol is defined: {path, at}, or null. An include goes to line 1 of the included file.
  function definition(state, sym) {
    if (!sym) return null;
    if (sym.include) return { path: sym.include, at: { file: sym.include, line: 1, c: 0, n: 0 } };
    const d = (state.model.symbols ? state.model.symbols.defs : []).find(x => x.id === sym.element.id);
    const at = d && (d.identAt || d.nameAt);
    return at ? { path: fileOf(state, at), at: norm(state, at) } : null;
  }

  // Every place an element is named, as [{path, at}]: the declaration (when asked), the DSL refs in source order, then the YAML refs by path.
  function references(state, elementId, { includeDeclaration = false } = {}) {
    const sy = state.model.symbols, out = [];
    if (!sy) return out;
    const order = state.model.sources.map(s => s.path ?? state.cfgModel);
    const rank = p => { const i = order.indexOf(p); return i < 0 ? order.length : i; };
    if (includeDeclaration) {
      const d = sy.defs.find(x => x.id === elementId);
      if (d) for (const at of [d.identAt, d.nameAt]) if (at) out.push({ path: fileOf(state, at), at: norm(state, at) });
    }
    out.push(...sy.refs.filter(r => r.id === elementId).map(r => ({ path: fileOf(state, r.at), at: norm(state, r.at) }))
      .sort((a, b) => rank(a.path) - rank(b.path) || a.at.line - b.at.line || a.at.c - b.at.c));
    for (const p of yamlPaths(state)) {
      const s = scan(state, p);
      if (s.error) continue;
      for (const r of s.refs) {
        const hit = r.value ? resolveYaml(state, r, s.parsed, p) : null;
        if (hit && hit.element.id === elementId) out.push({ path: p, at: { file: p, line: r.line, c: r.c, n: r.n } });
      }
    }
    return out;
  }

  // ---------- rename ----------
  const RESERVED = new Set([...Object.keys(CR._shared.KINDS), ...CR._shared.SKIP, 'workspace', 'model', 'views', 'styles', 'properties', 'tags', 'description', 'technology', 'this',
    'deploymentEnvironment', 'deploymentNode', 'infrastructureNode', 'containerInstance', 'softwareSystemInstance', 'relationship', 'element', 'group', 'include', 'exclude', 'autoLayout']);
  const normName = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
  const dslQuote = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  // A YAML flow/block list item or scalar: plain unless it needs quotes (then a JSON string, which is valid YAML).
  function yamlScalar(s) {
    const plain = s !== '' && !/[:,\[\]{}#&*!|>'"%@`\x00-\x1f]/.test(s) && !/^\s|\s$/.test(s) && !/^[-?]/.test(s)
      && !/^(null|~|true|false|[-+]?(\d[\d_]*)(\.\d*)?([eE][-+]?\d+)?|[-+]?\.\d+([eE][-+]?\d+)?|0x[0-9a-f]+|0o[0-7]+|[-+]?\.inf|\.nan)$/i.test(s);
    return plain ? s : JSON.stringify(s);
  }
  const deployIdents = model => {
    const out = new Set(), walk = nodes => nodes.forEach(n => { if (n.ident) out.add(n.ident); walk(n.children || []); });
    for (const e of (model.deployment ? model.deployment.environments : [])) { if (e.ident) out.add(e.ident); walk(e.nodes); }
    return out;
  };
  const sortEdits = edits => edits.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.range.line0 - b.range.line0 || a.range.c - b.range.c);
  function applyTo(files, edits) {
    const out = { ...files }, by = new Map();
    for (const e of edits) { if (!by.has(e.path)) by.set(e.path, []); by.get(e.path).push(e); }
    for (const [p, list] of by) {
      const lines = out[p].split('\n');
      for (const e of list.slice().sort((a, b) => b.range.line0 - a.range.line0 || b.range.c - a.range.c)) {
        const l = lines[e.range.line0]; lines[e.range.line0] = l.slice(0, e.range.c) + e.newText + l.slice(e.range.c + e.range.n);
      }
      out[p] = lines.join('\n');
    }
    return out;
  }
  const parseWith = (files, cfgModel) => CR.parse(files[cfgModel], { path: cfgModel, resolve: p => files[p] ?? null });
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // renamePlan({files, cfgModel, at: {path, line0, character}, newName}) -> {kind, from, to, edits: [{path, range: {line0, c, n}, newText}], rebind: [{decision, element}]} or {error}.
  // An identifier rename (cursor on an identifier) or a name rename (cursor on a name string or a YAML name). The plan is proved before it is
  // returned: re-parsed after the edits, diffModels must show nothing but the rename. It never touches a promoted_against hash (a human re-binds);
  // `rebind` lists the bound decisions whose fingerprint the rename changes, which the gate then reports as "changed since promotion".
  function renamePlan({ files, cfgModel, at, newName }) {
    if (files[cfgModel] == null) return { error: `cannot read the model ${cfgModel}` };
    const model = parseWith(files, cfgModel), state = { files, cfgModel, model };
    if (model.errors.length) return { error: `fix the ${plural(model.errors.length, 'model error')} first` };
    if (/^handovers\//.test(at.path)) return { error: 'handovers/ is frozen and is never renamed; rename from the model or a live file' };
    if (YAML_PATH.test(at.path) && at.path in files) { const sc = scan(state, at.path); if (sc.error) return { error: sc.error }; }
    const sym = symbolAt(state, at.path, at.line0, at.character);
    if (!sym || sym.include) return { error: 'nothing to rename here: put the cursor on an element identifier or name' };
    const el = sym.element, kind = sym.kind;
    if (kind === 'ident' && !el.ident) return { error: `"${el.name}" has no identifier to rename` };
    const from = kind === 'ident' ? el.ident : el.name, to = newName;
    if (to === from) return { kind, from, to, edits: [], rebind: [], files: [] };
    const els = [...model.elements.values()];
    if (kind === 'ident') {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(to)) return { error: `"${to}" is not a valid identifier: letters, digits and _, not starting with a digit` };
      if (RESERVED.has(to)) return { error: `"${to}" is a reserved word` };
      const used = els.find(e => e.ident === to);
      if (used) return { error: `identifier "${to}" is already used by "${used.name}"` };
      if (deployIdents(model).has(to)) return { error: `identifier "${to}" is already used in a deployment environment` };
      for (const src of model.sources) {
        const text = src.path == null ? files[cfgModel] : (src.text != null ? src.text : files[src.path]);
        for (const t of DSL.tokenize(text || '')) if (t.t === 'id' && t.v.includes('.') && t.v.split('.').includes(from)) return { error: `"${from}" appears in the dotted name ${t.v}; designc does not rename hierarchical identifiers` };
      }
    } else {
      if (!to.trim()) return { error: 'the name is empty' };
      if (/[\r\n]/.test(to)) return { error: 'a name cannot contain a newline' };
      if (els.filter(e => e.name === from).length > 1) return { error: `"${from}" is the name of ${els.filter(e => e.name === from).length} elements; binds by name cannot tell them apart` };
      const same = els.find(e => e.id !== el.id && e.name === to);
      if (same) return { error: `another element is already named "${to}"` };
      const sib = els.find(e => e.id !== el.id && e.parent === el.parent && normName(e.name) === normName(to));
      if (sib) return { error: `"${to}" reads the same as its sibling "${sib.name}" under the same parent` };
    }
    // Unscannable YAML that mentions the old value cannot be edited safely: refuse before building anything.
    for (const p of yamlPaths(state)) { const sc = scan(state, p); if (sc.error && files[p].includes(from)) return { error: sc.error }; }

    const edits = [], defs = model.symbols.defs, def = defs.find(d => d.id === el.id);
    const dsl = (pos, newText) => edits.push({ path: fileOf(state, pos), range: { line0: pos.line - 1, c: pos.c, n: pos.n }, newText });
    const touched = new Set();
    if (kind === 'ident') {
      dsl(def.identAt, to);
      for (const r of model.symbols.refs) if (r.id === el.id) dsl(r.at, to);
    } else {
      const lineText = (files[fileOf(state, def.nameAt)] || '').split('\n')[def.nameAt.line - 1] || '';
      if (lineText.substr(def.nameAt.c, def.nameAt.n).length !== def.nameAt.n) return { error: `the name of "${from}" spans several lines; edit it by hand` };
      dsl(def.nameAt, dslQuote(to));
    }
    const rebind = [];
    // The new text of one ref of the inventory (not promoted_against): by name, only the exact name of this element; by any, a System/Container path
    // keeps its form (the segment that is this element changes, so do the paths of its descendants), a name or its punctuation-free spelling becomes the new
    // name, and a d.aka is left alone (it still resolves).
    const oldPath = []; for (let c = el; c; c = c.parent ? model.elements.get(c.parent) : null) oldPath.unshift(c.name);
    const oldLabel = oldPath.join('/');
    const newValueFor = (p, r) => {
      const ent = refEntry(p, r.key);
      if (!ent) return null;
      const res = CR.resolveElementDetail(model, r.value, { by: ent.by });
      if (!res.element) return null;
      if (ent.by === 'name') return r.value === from && res.element.id === el.id ? to : null;
      if (r.value.includes('/')) return r.value === oldLabel || r.value.startsWith(oldLabel + '/') ? [...oldPath.slice(0, -1), to].join('/') + r.value.slice(oldLabel.length) : null;
      return res.element.id === el.id && normName(r.value) === normName(from) ? to : null;
    };
    const newValues = new Map();
    for (const p of yamlPaths(state)) {
      const sc = scan(state, p); if (sc.error) continue;
      const bound = sc.parsed.status === 'bound';
      for (const r of sc.refs) {
        const isPA = r.key.startsWith('promoted_against.');
        if (kind === 'ident' ? r.key !== 'promoted_against.element' : r.key === 'promoted_against.element') continue;
        let value;
        if (isPA) {
          if (!bound || r.value !== from) continue;
          const hit = resolveYaml(state, r, sc.parsed, p);
          if (!hit || hit.element.id !== el.id) continue;
          value = to;
        } else value = newValueFor(p, r);
        if (value == null) continue;
        edits.push({ path: p, range: { line0: r.line - 1, c: r.c, n: r.n }, newText: isPA ? JSON.stringify(value) : yamlScalar(value) });
        touched.add(`${p}:${r.line}:${r.c}`); newValues.set(`${p}:${r.line}:${r.c}`, value);
      }
    }
    sortEdits(edits);

    // Proof: the edits change the name (or the identifier) and nothing else.
    const afterFiles = applyTo(files, edits), after = parseWith(afterFiles, cfgModel);
    if (after.errors.length) return { error: `rename would change more than the name: ${after.errors[0].msg}` };
    const d = CR.diffModels(model, after);
    const ok = d.rels.length === 0 && (kind === 'ident' ? d.elements.length === 0
      : d.elements.length === 1 && d.elements[0].change === 'changed' && d.elements[0].fields.length === 1 && d.elements[0].fields[0].field === 'name' && d.elements[0].renamedFrom === from);
    if (!ok) { const first = d.elements[0] || d.rels[0]; return { error: `rename would change more than the name: ${first ? `${first.change} ${first.name || first.label}${first.fields && first.fields.length ? ` (${first.fields.map(f => f.field).join(', ')})` : ''}` : 'the model differs'}` }; }
    for (const p of new Set(edits.filter(e => YAML_PATH.test(e.path)).map(e => e.path))) {
      const was = scan(state, p), text = afterFiles[p];
      let parsed; try { parsed = Y.load(text); } catch { return { error: `rename would break ${p}: it no longer parses as YAML` }; }
      const now = yamlRefs(p, text, parsed);
      if (!Array.isArray(now)) return { error: `rename would break ${p}: ${now.error}` };
      const want = was.refs.map(r => [r.key, r.index, touched.has(`${p}:${r.line}:${r.c}`) ? newValues.get(`${p}:${r.line}:${r.c}`) : r.value]);
      if (JSON.stringify(now.map(r => [r.key, r.index, r.value])) !== JSON.stringify(want)) return { error: `rename would break ${p}: the edited references do not read back` };
    }
    // Which bound decisions the gate will then report as "changed since promotion" (fresh before, different fingerprint after).
    for (const p of yamlPaths(state)) {
      const sc = scan(state, p); if (sc.error || sc.parsed.status !== 'bound' || !Array.isArray(sc.parsed.promoted_against)) continue;
      for (const entry of sc.parsed.promoted_against) {
        if (!entry || typeof entry !== 'object' || typeof entry.hash !== 'string') continue;
        const e0 = CR.resolveBinding(model, entry);
        if (!e0 || CR.fingerprint(model, e0.id).hash !== entry.hash) continue;
        const e1 = e0.id === el.id && kind === 'ident' ? after.elements.get(to) : after.elements.get(e0.id);
        if (e1 && CR.fingerprint(after, e1.id).hash !== entry.hash) rebind.push({ decision: String(sc.parsed.id != null ? sc.parsed.id : p), element: e1.name });
      }
    }
    return { kind, from, to, edits, rebind, files: [...new Set(edits.map(e => e.path))].sort() };
  }

  // ---------- code actions ----------
  // DC001-DC099 (not DC000, which is the "nothing declared" note) can have a decision recorded against them.
  const recordable = code => /^DC0(0[1-9]|[1-9]\d)$/.test(String(code));
  // The smallest single edit turning `before` into `after` (common prefix and suffix), in LSP positions; null when equal.
  function textEditFrom(before, after) {
    if (before === after) return null;
    let a = 0; const max = Math.min(before.length, after.length);
    while (a < max && before[a] === after[a]) a++;
    let b = 0; while (b < max - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b++;
    const pos = i => { const t = before.slice(0, i), nl = t.lastIndexOf('\n'); return { line: t.split('\n').length - 1, character: i - (nl + 1) }; };
    return { range: { start: pos(a), end: pos(before.length - b) }, newText: after.slice(a, after.length - b) };
  }
  // "Set d.x: v" quick fixes for a finding whose hint reads `set d.key: a | b | c`. Each is one minimal edit on the file that holds the node.
  function fixesFor({ files, cfgModel }, f, PROP) {
    const m = /^set (d\.[\w.]+): (.+)$/.exec((f && f.hint) || '');
    if (!m || !f.loc) return [];
    const p = PROP.get(m[1]);
    if (!p || !p.values || (p.target !== f.loc.kind && p.target !== 'both')) return [];
    const path = CR.locFile(f.loc, cfgModel), src = files[path];
    if (src == null || (f.loc.kind !== 'relationship' && f.loc.kind !== 'element')) return [];
    const where = DSL.locate(src), ref = { line: f.loc.line };
    const node = f.loc.kind === 'relationship' ? DSL.findRelationship(where, ref) : DSL.findElement(where, ref);
    if (!node || node.line !== f.loc.line) return [];
    const base = parseWith(files, cfgModel).errors.length, out = [];
    for (const v of m[2].split(' | ')) {
      if (!p.values.includes(v)) continue;
      let text; try { text = DSL.setProperty(src, { kind: f.loc.kind, ref }, m[1], v).text; } catch { continue; }
      if (parseWith({ ...files, [path]: text }, cfgModel).errors.length > base) continue;
      const edit = textEditFrom(src, text);
      if (edit) out.push({ title: `Set ${m[1]}: ${v}`, kind: 'quickfix', edits: [{ path, ...edit }] });
    }
    return out;
  }

  // The YAML text of a new decision. Moved verbatim out of app.js recordDecision so the app and the language server write the same bytes.
  const yamlList = a => `[${(a || []).map(x => /[:,\[\]{}#&*!|>'"%@`]/.test(x) ? JSON.stringify(x) : x).join(', ')}]`;
  const yamlStr = s => JSON.stringify(String(s || ''));
  function decisionDraft({ id, statement = '', effect = 'fix', binds, resolves, checks = [], rationale = '', kind = 'technical', relies_on = [], informed_by = [], work, item, status = 'minted', options = [] } = {}) {
    const business = kind === 'business';
    if (business && statement) statement = `PROPOSED: ${statement}`;
    return `id: ${id}
status: ${status}          # minted | checked | bound | superseded
kind: ${business ? 'business' : 'technical'}          # business | technical
effect: ${effect}             # fix (the model changes) | accept (keep the risk) | build (the code changes, tracked by the work item)
${work ? `work: ${work}\n` : ''}${item ? `item: ${yamlStr(item)}          # the spike whose finding this records\n` : ''}${relies_on.length ? `relies_on: ${yamlList(relies_on)}\n` : ''}${business ? 'evidence: ""             # https URL on a host in designc.json evidenceHosts; not needed when one of businessOwners binds it\n' : ''}requirement: null
binds: ${yamlList(binds || [])}
resolves: ${yamlList(resolves || [])}
statement: ${statement ? yamlStr(statement) : 'TODO what was decided'}
${options.length ? `options:\n${options.map(o => `  - ${yamlStr(o)}`).join('\n')}\n` : ''}${!checks.length ? `checks: []          # optional: ${business ? 'a business decision needs evidence, not a check' : effect === 'build' ? 'a build decision is cleared by its work item' : effect === 'accept' ? 'an accepted risk rests on its business decision' : 'a fix is a receipt; proof about built code goes in the model (acceptance case or scenario)'}` : `checks:
${checks.map(c => `  - ${yamlStr(c)}`).join('\n')}`}
rationale: ${rationale ? yamlStr(rationale) : '""'}
${informed_by.length ? `informed_by: ${JSON.stringify(informed_by)}          # study topics behind this decision; shown, never a gate input\n` : ''}assumptions: []          # [{"text": "what must stay true", "review_by": "YYYY-MM-DD"}]; past the date the gate blocks until you review it
`;
  }
  // "Record a decision for DCnnn": a new decisions/<id>.yaml for a finding, with the id recordDecision would pick.
  function recordAction({ files }, f) {
    if (!f || !recordable(f.code) || !f.loc) return null;
    const taken = [];
    for (const p of Object.keys(files)) { const m = /^decisions\/([^/]+)\.ya?ml$/.exec(p); if (m) { taken.push(m[1]); try { const d = Y.load(files[p]); if (d && d.id != null) taken.push(String(d.id)); } catch { /* ignored */ } } }
    const names = f.loc.names || [], id = CR.slugId(`${f.code} ${names[0] || ''}`, taken);
    const text = decisionDraft({ id, binds: names.slice(0, f.loc.kind === 'element' ? 1 : 2), resolves: [f.code] });
    return { title: `Record a decision for ${f.code}`, kind: 'quickfix', id, path: `decisions/${id}.yaml`, text };
  }

  return { recordable, textEditFrom, fixesFor, decisionDraft, recordAction, yamlRefs, symbolAt, definition, references, renamePlan, yamlScalar, applyEdits: applyTo, keysFor, _scan: scan, _yamlPaths: yamlPaths, _resolveYaml: resolveYaml, _CR: CR, _DSL: DSL };
})();
if (typeof module !== 'undefined') module.exports = Refactor;
