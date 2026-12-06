/* designc desktop: the P model, read statically. Pure, no I/O, no dependencies, never throws.
   Dual-load like renderer/domain.js: <script src="pmodel.js"> before core.js in the renderer,
   require('./renderer/pmodel.js') from core.js and tests. Nothing here runs P: it only lists what
   behaviour/*.p declares (events, machines, spec monitors, test cases) and what behaviour/*.pproj names,
   so an acceptance criterion's p: {test, events} can be checked against it by the gate.
   read(files) -> {events, machines, specs, tests, projects}; every entry of the first four is {name, path, line}
   (line is 1-based, the declaration), projects are {path, name, files}. Names are not unique across files:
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
  function project(path, text) {
    const s = String(text == null ? '' : text).replace(/<!--[\s\S]*?-->/g, '');
    const name = (/<ProjectName>\s*([^<]*?)\s*<\/ProjectName>/.exec(s) || [])[1] || null;
    const files = [...s.matchAll(/<PFile>\s*([^<]*?)\s*<\/PFile>/g)].map(m => m[1]).filter(Boolean);
    return { path, name, files };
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
        out.specs.push(...declared(t, f.path, 'spec'));
        out.tests.push(...declared(t, f.path, 'test'));
      } catch { /* a file we cannot read declares nothing */ }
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
  return { read, link, blank };
})();
if (typeof module === 'object' && module.exports) module.exports = PModel;
