/* designc desktop: the approved page pictures' accessibility trees (ui/previews/<screen>/<state>.aria.yml), read as the one thing a derived
   acceptance check may come from. Pure, no I/O, dual-loaded like acceptance-checks.js.

   A person approved the picture and its tree together (the approval hashes every file of the folder), and the built page must match the tree in the
   page tests, so what the tree shows is what the page must show in that state. A check is content of one state's tree that no other state the
   page could be opened in shows (renderer/acceptance-states.js decides which). Nothing is taken from sample values: a value in the data
   need not be on the page.

   The parser is strict on purpose. The tree is Playwright's aria snapshot: `- role "name" [attr]:` with children indented by two spaces,
   `- text: merged text` (adjacent text nodes are merged into one), `- /url: ...` properties. A line that is none of these makes the whole
   tree unreadable, and an unreadable tree gives no check for its screen. */
const AcceptanceTrees = (() => {
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const norm = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  // The roles a check may be written for, as getByRole takes them. Anything else in the tree is read but never asserted by role.
  const ROLES = new Set(['heading', 'button', 'link', 'row', 'cell', 'columnheader', 'rowheader', 'listitem', 'tab', 'menuitem', 'checkbox', 'radio', 'textbox', 'combobox', 'img', 'alert', 'status', 'dialog', 'option', 'switch']);
  const LINE = /^( *)- ([A-Za-z][A-Za-z0-9-]*)(?: ("(?:[^"\\]|\\.)*"))?((?: \[[A-Za-z0-9 =_.-]+\])*)(:)?(?: (.*))?$/;

  function scalar(raw) {
    const t = raw.trim();
    if (t.startsWith('"')) { try { const v = JSON.parse(t); return typeof v === 'string' ? v : null; } catch { return null; } }
    if (t.startsWith("'")) return t.endsWith("'") && t.length >= 2 ? t.slice(1, -1).replace(/''/g, "'") : null;
    return /^[[{|>&*!%@`#]/.test(t) ? null : t;
  }

  // The tree's readable content: [{kind: 'role', role, text} | {kind: 'text', text}], or null when any line cannot be read.
  function parse(text) {
    if (typeof text !== 'string') return null;
    const items = [];
    for (let line of text.replace(/\r/g, '').split('\n')) {
      if (!line.trim()) continue;
      // Playwright writes the whole key single-quoted when it holds ': ' and the like (`- 'cell "Status: open"'`, `- 'row "A: b"':`), '' for a quote.
      const q = /^( *)- '((?:[^']|'')*)'(:)?(?: (.*))?$/.exec(line);
      if (q) {
        const key = q[2].replace(/''/g, "'");
        if (!/^[A-Za-z][A-Za-z0-9-]*(?: "(?:[^"\\]|\\.)*")?(?: \[[A-Za-z0-9 =_.-]+\])*$/.test(key)) return null; // not a node key: unknown stays unreadable
        line = `${q[1]}- ${key}${q[3] || ''}${q[4] !== undefined ? ' ' + q[4] : ''}`;
      }
      if (/^ *- \/[a-z]+: /.test(line)) continue; // a property of the node above (/url, /placeholder)
      const m = LINE.exec(line);
      if (!m || m[1].length % 2) return null;
      const [, , role, name, , colon, rest] = m;
      if (role === 'text') {
        if (!colon || rest === undefined || name !== undefined) return null;
        const v = scalar(rest); if (v === null) return null;
        items.push({ kind: 'text', text: norm(v) });
      } else if (rest !== undefined) {
        if (!colon || name !== undefined) return null;      // `- role: inline text`
        const v = scalar(rest); if (v === null) return null;
        items.push({ kind: 'text', text: norm(v) });
      } else if (name !== undefined) {
        let v; try { v = JSON.parse(name); } catch { return null; }
        items.push({ kind: 'role', role, text: norm(v) });
      }
    }
    return items;
  }

  // The trees a screen's approval covers: {screen: {state: text}}, only for a screen whose latest approval is current (after the latest render,
  // the files on disk and the spec as approved: Ui.approvalCurrent, the one definition) and only for a file whose bytes are the approved ones.
  function usable({ ui, ledger, texts }) {
    const U = typeof Ui !== 'undefined' ? Ui : require('./ui.js'), out = {};
    for (const [screen, files] of Object.entries(texts || {})) {
      const hashes = (ui && ui.previews && ui.previews[screen]) || {};
      if (!isMap(files) || !U.approvalCurrent(screen, { ledger, previews: (ui && ui.previews) || {}, specHashes: (ui && ui.specHashes) || {} })) continue;
      const ok = {};
      for (const [state, text] of Object.entries(files)) if (hashes[`${state}.aria.yml`] === U.sha256(text)) ok[state] = text;
      if (Object.keys(ok).length) out[screen] = ok;
    }
    return out;
  }
  // Read by the app and the headless tools: the *.aria.yml files directly in each screen's folder. `list(dir, exts)` gives [{path, text}].
  async function read(list, screen) {
    const out = {};
    for (const f of await list(`ui/previews/${screen}`, ['.yml'])) { const m = /^([a-z0-9-]+)\.aria\.yml$/.exec(String(f.path).split('/').pop()); if (m) out[m[1]] = f.text; }
    return out;
  }

  const why = {
    none: screen => `no check can be derived: the previews of ${screen} are not approved for the current spec, or hold no accessibility tree for this state`,
    unreadable: screen => `no check can be derived: an accessibility tree of ${screen} could not be read`,
    loading: 'the approved picture shows nothing readable while loading, so nothing can be checked; add a visible or labelled loading indicator to the design',
    same: state => `the approved picture of '${state}' shows nothing that tells it from the other states the page can open in, so nothing can be checked; add something visible or labelled to this state in the design`,
  };

  // The checks for `state`: {checks: [{role?, text, why}], why: '' | reason}. `others` are the states the page can open in instead (set-up
  // states of the same screen). Every one of them needs a readable tree, else nothing is derived. A check is a named node (role + exact name) that
  // no other tree has with that role and name, or a text that no other tree's text contains once spacing is ignored. At most three; a name inside
  // an earlier pick is skipped.
  function checksFor({ screen, trees, state, others, limit = 3 }) {
    const t = trees || {}, names = [state, ...others];
    if (!names.every(n => typeof t[n] === 'string')) return { checks: [], why: why.none(screen) };
    const parsed = {};
    for (const n of names) { parsed[n] = parse(t[n]); if (!parsed[n]) return { checks: [], why: why.unreadable(screen) }; }
    const flat = n => parsed[n].map(i => i.text).join('').replace(/\s+/g, '').toLowerCase();
    const otherFlat = others.map(flat);
    const picks = [];
    for (const i of parsed[state]) {
      if (i.text.length < 2 || picks.length >= limit) continue;
      if (i.kind === 'role' && !ROLES.has(i.role)) continue;
      const lower = i.text.toLowerCase();
      if (picks.some(p => p.text.toLowerCase().includes(lower) || p.text === i.text)) continue;
      if (otherFlat.some(f => f.includes(lower.replace(/\s+/g, '')))) continue; // another state's tree shows it too (any role, spacing ignored)
      picks.push({ ...(i.kind === 'role' ? { role: i.role } : {}), text: i.text, why: i.kind === 'role' ? `${i.role} "${i.text}" is in the approved picture of ${state} and in no other state's` : `the text "${i.text}" is in the approved picture of ${state} and in no other state's` });
    }
    return picks.length ? { checks: picks, why: '' } : { checks: [], why: state === 'loading' ? why.loading : why.same(state) };
  }

  return { parse, usable, read, checksFor, why };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AcceptanceTrees;
