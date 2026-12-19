/* designc desktop: the P model, read statically. Pure, no I/O, no dependencies, never throws.
   Dual-load like renderer/domain.js: <script src="pmodel.js"> before core.js in the renderer,
   require('./renderer/pmodel.js') from core.js and tests. Nothing here runs P: it only lists what
   behaviour/*.p declares (events, machines, spec monitors, test cases) and what behaviour/*.pproj names,
   so an acceptance criterion's p: {test, events} can be checked against it by the gate.
   read(files) -> {events, machines, specs, tests, projects}; every entry of the first four is {name, path, line}; a spec also has hot (has a hot state: liveness) and observes (event names)
   (line is 1-based, the declaration), projects are {path, name, files (the <PFile> entries as written), resolved (the registry-relative .p files they compile: a folder entry means every .p under it)}. Names are not unique across files:
   the same name twice appears twice. */
const PModel = (() => {
  // Comments and string contents become spaces; newlines stay, so a line number in the blanked text is the file's.
  function blank(text) {
    const s = String(text == null ? '' : text);
    let out = '', i = 0;
    while (i < s.length) {
      const c = s[i], d = s[i + 1];
      if (c === '/' && d === '/') { while (i < s.length && s[i] !== '\n') { out += ' '; i++; } }
      else if (c === '/' && d === '*') {
        out += '  '; i += 2;
        while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) { out += s[i] === '\n' ? '\n' : ' '; i++; }
        if (i < s.length) { out += '  '; i += 2; }
      } else if (c === '"') {
        out += '"'; i++;
        while (i < s.length && s[i] !== '"' && s[i] !== '\n') { out += s[i] === '\\' ? '  ' : ' '; i += s[i] === '\\' ? 2 : 1; }
        if (s[i] === '"') { out += '"'; i++; }
      } else { out += c; i++; }
    }
    return out;
  }
  const lineAt = (text, idx) => { let n = 1; for (let i = 0; i < idx; i++) if (text.charCodeAt(i) === 10) n++; return n; };
  function declared(text, path, keyword) {
    const out = [], re = new RegExp(`(^|[^\\w.])${keyword}\\s+(\\w+(?:\\s*,\\s*\\w+)*)`, 'g');
    for (const m of text.matchAll(re)) {
      const at = m.index + m[1].length + keyword.length;
      let off = at;
      for (const name of m[2].split(',')) {
        const nm = name.trim(), idx = text.indexOf(nm, off);
        out.push({ name: nm, path, line: lineAt(text, idx) });
        off = idx + nm.length;
      }
    }
    return out;
  }
  // What each spec's body says, by name, in file order: whether it has a hot state (`hot state X`, `start hot state X`, `hot start state X`: P's
  // liveness annotation) and the events it observes. A spec without one is a safety spec only.
  function specInfo(text) {
    const out = [], re = /(^|[^\w.])spec\s+(\w+)\s*(?:observes\s+([\w\s,]*?))?\s*\{/g;
    for (const m of text.matchAll(re)) {
      let i = m.index + m[0].length, depth = 1;
      while (i < text.length && depth) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; i++; }
      const body = text.slice(m.index + m[0].length, i);
      out.push({ name: m[2], hot: /(^|[^\w.])hot\s+(?:start\s+)?state\b|(^|[^\w.])start\s+hot\s+state\b/.test(body), observes: (m[3] || '').split(',').map(x => x.trim()).filter(Boolean) });
    }
    return out;
  }
  function project(path, text) {
    const s = String(text == null ? '' : text).replace(/<!--[\s\S]*?-->/g, '');
    const name = (/<ProjectName>\s*([^<]*?)\s*<\/ProjectName>/.exec(s) || [])[1] || null;
    const files = [...s.matchAll(/<PFile>\s*([^<]*?)\s*<\/PFile>/g)].map(m => m[1]).filter(Boolean);
    return { path, name, files };
  }
  // behaviour/./a/../x.p -> behaviour/x.p; backslashes (a .pproj written on Windows) count as slashes.
  function norm(p) {
    const out = [];
    for (const s of String(p).replace(/\\/g, '/').split('/')) { if (!s || s === '.') continue; if (s === '..') out.pop(); else out.push(s); }
    return out.join('/');
  }
  const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  // The registry-relative .p files a project compiles. An entry is resolved against the .pproj's own folder; a file entry is itself,
  // a folder entry (`./PSrc/`, `./PSrc`: anything that is not a .p file) is every .p under it, subfolders too, as the P compiler reads it.
  function resolveProject(proj, pFiles) {
    const dir = dirOf(proj.path), out = [];
    for (const f of proj.files) {
      const n = norm(`${dir}/${f}`);
      if (/\.p$/.test(n) && !/[\\/]$/.test(f)) { if (!out.includes(n)) out.push(n); continue; }
      const pre = n ? n + '/' : '';
      for (const p of pFiles) if (p.startsWith(pre) && !out.includes(p)) out.push(p);
    }
    return out;
  }
  function read(files) {
    const out = { events: [], machines: [], specs: [], tests: [], projects: [] };
    for (const f of Array.isArray(files) ? files : []) {
      try {
        if (!f || typeof f.path !== 'string') continue;
        if (/\.pproj$/.test(f.path)) { out.projects.push(project(f.path, f.text)); continue; }
        if (!/\.p$/.test(f.path)) continue;
        const t = blank(f.text);
        out.events.push(...declared(t, f.path, 'event'));
        out.machines.push(...declared(t, f.path, 'machine'));
        const info = specInfo(t);
        out.specs.push(...declared(t, f.path, 'spec').map(sp => { const i = info.findIndex(x => x.name === sp.name); const x = i >= 0 ? info.splice(i, 1)[0] : null; return { ...sp, hot: !!(x && x.hot), observes: x ? x.observes : [] }; }));
        out.tests.push(...declared(t, f.path, 'test'));
      } catch { /* a file we cannot read declares nothing */ }
    }
    const pFiles = [...new Set(out.machines.concat(out.events, out.specs, out.tests).map(x => norm(x.path)))];
    for (const f of Array.isArray(files) ? files : []) if (f && typeof f.path === 'string' && /\.p$/.test(f.path) && !pFiles.includes(norm(f.path))) pFiles.push(norm(f.path));
    pFiles.sort();
    // not enumerable: the plain {path, name, files} shape of a project is unchanged for everything that compares or serialises it
    for (const pr of out.projects) Object.defineProperty(pr, 'resolved', { value: resolveProject(pr, pFiles), enumerable: false });
    return out;
  }
  // The events each spec monitor observes: [{name, path, line, observes: [event names]}] (`spec X observes a, b {`).
  function specObserves(files) {
    const out = [];
    for (const f of Array.isArray(files) ? files : []) {
      try {
        if (!f || typeof f.path !== 'string' || !/\.p$/.test(f.path)) continue;
        const t = blank(f.text);
        for (const m of t.matchAll(/(^|[^\w.])spec\s+(\w+)\s+observes\s+([\w\s,]+?)\s*\{/g))
          out.push({ name: m[2], path: f.path, line: lineAt(t, m.index + m[1].length), observes: m[3].split(',').map(x => x.trim()).filter(Boolean) });
      } catch { /* a file we cannot read declares nothing */ }
    }
    return out;
  }
  // The events each machine announces: [{name, path, line, announces: [event names, in order of first use]}]. The body is found by matching braces.
  function machineAnnounces(files) {
    const out = [];
    for (const f of Array.isArray(files) ? files : []) {
      try {
        if (!f || typeof f.path !== 'string' || !/\.p$/.test(f.path)) continue;
        const t = blank(f.text);
        for (const m of t.matchAll(/(^|[^\w.])machine\s+(\w+)[^{;]*\{/g)) {
          let depth = 1, i = m.index + m[0].length;
          for (; i < t.length && depth; i++) { if (t[i] === '{') depth++; else if (t[i] === '}') depth--; }
          const body = t.slice(m.index + m[0].length, i);
          const ev = [...new Set([...body.matchAll(/\bannounce\s+(\w+)/g)].map(x => x[1]))];
          out.push({ name: m[2], path: f.path, line: lineAt(t, m.index + m[1].length), announces: ev });
        }
      } catch { /* skipped */ }
    }
    return out;
  }
  // The link a criterion's p: block makes, as the gate and the handover read it. null when the criterion is not verified by p.
  // {test, events} are exactly what the file says (test null when absent, events [] when absent); `problems` are sentences.
  function link(a, model) {
    try {
      const vb = a && typeof a === 'object' && Array.isArray(a.verified_by) ? a.verified_by : [];
      if (!vb.includes('p')) return null;
      const p = a.p, id = a.id ? String(a.id) : 'an acceptance criterion', problems = [];
      const isMap = p != null && typeof p === 'object' && !Array.isArray(p);
      const test = isMap && typeof p.test === 'string' && p.test.trim() ? p.test.trim() : null;
      let events = [];
      if (!isMap) problems.push(`${id}: verified_by p needs p: {test, events}, the P test case and the P events it covers`);
      else {
        if (!test) problems.push(`${id}: verified_by p needs p.test, the name of a P test case`);
        if (p.events != null && (!Array.isArray(p.events) || p.events.some(e => typeof e !== 'string' || !e.trim()))) problems.push(`${id}: p.events must be a list of P event names`);
        else events = (p.events || []).map(e => e.trim());
      }
      const m = model || read([]);
      const tc = test ? m.tests.find(t => t.name === test) : null;
      if (test && !tc) problems.push(`${id}: P test case "${test}" is not declared in behaviour/*.p`);
      const missing = events.filter(e => !m.events.some(x => x.name === e));
      for (const e of missing) problems.push(`${id}: P event "${e}" is not declared in behaviour/*.p`);
      return { test, events, file: tc ? tc.path : null, problems };
    } catch { return null; }
  }
  return { read, link, norm, resolveProject, blank, specObserves, machineAnnounces };
})();
if (typeof module === 'object' && module.exports) module.exports = PModel;
