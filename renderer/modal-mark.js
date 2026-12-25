/* designc desktop: which components of a UI pack look like a real modal in their source, for the "Mark as modal" suggestion beside UG012.
   Pure, no I/O, dual-load like renderer/ui-modal.js. docs: docs/ui-contract.md (`provides`)

   UG012 says a modal popup has nothing in the pack that provides modal behaviour. The fix is `provides: ["modal"]` on the manifest of the
   library component that is one, which a person had to hand-edit. This reads the component's real source and says what in it points at a
   modal; the app then offers a one-click Mark as modal through the usual approval card. It is evidence, not proof: it cannot see that
   Escape closes it or that focus stays inside, so the card says to check those. Never automatic, never a gate input.
   Evidence (comments and plain strings are ignored):
     - role "dialog" or "alertdialog" AND aria-modal true in the same file (a role alone is what popovers use);
     - a native <dialog> AND a .showModal( call in the same file (<dialog open> alone is not modal);
     - an import of a known library dialog that the file also uses as a tag (an explicit modal={false} or aria-modal false: none). */
const ModalMark = (() => {
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const LIBS = [
    { mod: '@radix-ui/react-dialog', names: ['Root', 'Content'], what: 'Radix Dialog' },
    { mod: '@radix-ui/react-alert-dialog', names: ['Root', 'Content'], what: 'Radix AlertDialog' },
    { mod: '@headlessui/react', names: ['Dialog'], what: 'Headless UI Dialog' },
    { mod: '@mui/material', names: ['Dialog', 'Modal'], what: 'MUI' },
    { mod: '@mui/material/Dialog', def: 'Dialog', what: 'MUI Dialog' },
    { mod: '@mui/material/Modal', def: 'Modal', what: 'MUI Modal' },
    { mod: 'react-modal', def: 'Modal', what: 'react-modal' },
    { mod: 'antd', names: ['Modal'], what: 'antd Modal' },
    { mod: '@chakra-ui/react', names: ['Modal', 'Dialog'], what: 'Chakra' },
    { mod: 'react-aria-components', names: ['Modal'], what: 'React Aria Modal' },
    { mod: 'react-bootstrap', names: ['Modal'], what: 'react-bootstrap Modal' },
    { mod: 'react-bootstrap/Modal', def: 'Modal', what: 'react-bootstrap Modal' },
    { mod: '@mantine/core', names: ['Modal'], what: 'Mantine Modal' }
  ];
  // Blank out comments and the inside of strings (same length, newlines kept, so offsets and lines are the original's); remember each string.
  function mask(t) {
    let o = '', i = 0; const strs = new Map(), n = t.length;
    while (i < n) {
      const c = t[i], d = t[i + 1];
      if (c === '/' && d === '/') { while (i < n && t[i] !== '\n') { o += ' '; i++; } }
      else if (c === '/' && d === '*') { while (i < n && !(t[i] === '*' && t[i + 1] === '/')) { o += t[i] === '\n' ? '\n' : ' '; i++; } o += '  '; i += 2; }
      else if (c === '"' || c === "'" || c === '`') {
        let j = i + 1; while (j < n && t[j] !== c && (c === '`' || t[j] !== '\n')) j += t[j] === '\\' ? 2 : 1;
        strs.set(i, t.slice(i + 1, j)); o += c; for (let k = i + 1; k < Math.min(j, n); k++) o += t[k] === '\n' ? '\n' : ' ';
        if (j < n && t[j] === c) o += c; i = j + 1;
      } else { o += c; i++; }
    }
    return { m: o.slice(0, n), strs };
  }
  // The text of the tag opening that starts at `at` (to its closing >, braces balanced), limited in length.
  function opening(m, at) { let d = 0; for (let i = at; i < Math.min(m.length, at + 600); i++) { const c = m[i]; if (c === '{') d++; else if (c === '}') d--; else if (c === '>' && d <= 0) return m.slice(at, i); } return m.slice(at, at + 600); }
  const clause = c => { // "A, { B as C, D }, * as E" -> {def, ns, named: Map(exported -> local)}
    const r = { def: null, ns: null, named: new Map() }, br = c.match(/\{([^}]*)\}/), rest = c.replace(/\{[^}]*\}/, '');
    if (br) for (const p of br[1].split(',')) { const mm = p.trim().match(/^(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/); if (mm && !/^type\s/.test(p.trim())) r.named.set(mm[1], mm[2] || mm[1]); }
    const ns = rest.match(/\*\s*as\s+([\w$]+)/); if (ns) r.ns = ns[1];
    const df = rest.replace(/\*\s*as\s+[\w$]+/, '').split(',')[0].trim(); if (/^[\w$]+$/.test(df)) r.def = df;
    return r;
  };
  // null, or a list of {line, what, text}: the lines of `text` that point at a modal.
  function evidence(text) {
    if (typeof text !== 'string' || !text) return null;
    const { m, strs } = mask(text), raw = text.split('\n'), out = [], seen = new Set();
    const lineOf = at => { let l = 1; for (let i = 0; i < at; i++) if (m[i] === '\n') l++; return l; };
    const add = (at, what) => { const line = lineOf(at), k = `${line}\0${what}`; if (!seen.has(k)) { seen.add(k); out.push({ line, what, text: (raw[line - 1] || '').trim().slice(0, 120) }); } };
    const attr = (name, re) => { const hits = []; const r = new RegExp(`\\b${name}\\s*=\\s*(\\{\\s*)?(["'])`, 'g'); let x;
      while ((x = r.exec(m))) { const q = x.index + x[0].length - 1; if (re.test(strs.get(q) || '')) hits.push(x.index); } return hits; };
    // 1. role dialog + aria-modal true
    const roles = attr('role', /^(alert)?dialog$/), aria = attr('aria-modal', /^true$/);
    for (const r of m.matchAll(/\baria-modal(?=[\s/>])(?!\s*=)/g)) aria.push(r.index);
    for (const r of m.matchAll(/\baria-modal\s*=\s*\{\s*true\s*\}/g)) aria.push(r.index);
    if (roles.length && aria.length) { for (const a of roles) add(a, 'role dialog'); for (const a of aria) add(a, 'aria-modal true'); }
    // 2. native <dialog> + showModal()
    const nat = [...m.matchAll(/<dialog\b/g)], sm = [...m.matchAll(/\.showModal\s*\(/g)];
    if (nat.length && sm.length) { add(nat[0].index, 'native <dialog>'); add(sm[0].index, 'showModal() call'); }
    // 3. a known library dialog, imported and used as a tag
    for (const im of m.matchAll(/^[ \t]*import\s+(?!type\b)([^;'"`]*?)\s*from\s*(["'])/gm)) {
      const q = im.index + im[0].length - 1, mod = strs.get(q), lib = LIBS.find(l => l.mod === mod); if (!lib) continue;
      const c = clause(im[1]), tags = [];
      for (const n of lib.names || []) { if (c.named.has(n)) tags.push(c.named.get(n)); if (c.ns) tags.push(`${c.ns}\\.${n}`); }
      if (lib.def && c.def) tags.push(c.def);
      for (const tg of tags) for (const u of m.matchAll(new RegExp(`<${tg}(?![\\w$-])`, 'g'))) {
        const o = opening(m, u.index); if (/\bmodal\s*=\s*\{\s*false\s*\}/.test(o) || /\baria-modal\s*=\s*(\{\s*false\s*\}|(["'])false\2)/.test(o)) continue;
        add(u.index, `${lib.what} used as <${tg.replace('\\.', '.')}>`);
      }
    }
    return out.length ? out.sort((a, b) => a.line - b.line) : null;
  }
  // The source file of a manifest: its source.path, else the code map component of the same name if exactly one has that name. Never the import string.
  function fileOf(m, comps) {
    if (isMap(m.source) && typeof m.source.path === 'string' && m.source.path) return m.source.path;
    const hit = (Array.isArray(comps) ? comps : []).filter(c => isMap(c) && c.name === m.name && typeof c.file === 'string');
    return hit.length === 1 ? hit[0].file : null;
  }
  // [{name, file, evidence}] sorted by name: bound components that do not provide modal yet and whose source (sources: file -> text) shows evidence.
  function suggest({ manifests, sources, comps }) {
    const out = [];
    for (const m of Array.isArray(manifests) ? manifests : []) {
      if (!isMap(m) || m.status !== 'bound' || (Array.isArray(m.provides) && m.provides.includes('modal'))) continue;
      const file = fileOf(m, comps), ev = file && sources ? evidence(sources[file]) : null;
      if (ev) out.push({ name: m.name, file, evidence: ev });
    }
    return out.sort((a, b) => (a.name < b.name ? -1 : 1));
  }
  return { evidence, suggest, fileOf };
})();
if (typeof module === 'object' && module.exports) module.exports = ModalMark;
