/* designc desktop: the shapes of designc.json `ui.screens`. Pure, no I/O, dual-loaded like uigraph.js (a <script> in the
   renderer, require() from extract/ui.js and tests). Three forms live side by side; each top-level key K with value V is:
     flat         K: ["src/pages/Tags/**"]            screen K in the codebase (the original single-repo meaning)
     screen-first K: {"<repo>": [patterns], ...}      screen K, one pattern list per repo (so a screen can span repos)
     repo-first   K: {"<screen>": [patterns], ...}    the screens of repo K (K is a repo key: `codebase`, a `repos` key or a
                                                      `references` key)
   Disambiguation: V is repo-first when K is a known repo key, every value of V is a pattern list and at least one name in V
   is not itself a repo key; otherwise V is screen-first, and each of its keys must be a repo key. A screen that happens to
   be named like a repo is written screen-first. Display only, like the UI graph itself. */
const UiScreens = (() => {
  const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const isPats = v => typeof v === 'string' || Array.isArray(v);

  // [{name, repo, patterns, form}] in file order, plus {name, what} for what cannot be read. `known`: the repo keys besides
  // `codebase` (references keys, repos keys).
  function entries(screens, known = []) {
    const out = [], issues = [], K = new Set(['codebase', ...known]);
    if (!plain(screens)) return { entries: out, issues };
    for (const [k, v] of Object.entries(screens)) {
      if (isPats(v)) { out.push({ name: k, repo: 'codebase', patterns: [].concat(v), form: 'flat' }); continue; }
      if (!plain(v)) { issues.push({ name: k, what: `ui.screens.${k} must be a list of patterns or an object` }); continue; }
      const inner = Object.entries(v);
      if (K.has(k) && inner.length && inner.every(([, p]) => isPats(p)) && inner.some(([n]) => !K.has(n))) {
        for (const [n, p] of inner) out.push({ name: n, repo: k, patterns: [].concat(p), form: 'repo' });
        continue;
      }
      for (const [r, p] of inner) {
        if (!K.has(r)) { issues.push({ name: k, what: `ui.screens.${k}.${r}: "${r}" is not a designc.json references key` }); continue; }
        if (p != null) out.push({ name: k, repo: r, patterns: [].concat(p), form: 'screen' });
      }
    }
    return { entries: out, issues };
  }

  // The repo keys at least one screen names.
  const reposNamed = (screens, known) => new Set(entries(screens, known).entries.map(e => e.repo));

  // `screens` with proposed {Name: [patterns]} added under repo `repo` (repo-first). A screen name already in use, in any
  // form, is left alone; the names added and skipped come back. {error} when the repo's key holds something that is not a group.
  function add(screens, known, repo, proposed) {
    const cur = plain(screens) ? screens : {};
    if (cur[repo] !== undefined && !(plain(cur[repo]) && Object.values(cur[repo]).every(isPats))) return { error: `ui.screens.${repo} is not a list of screens; edit designc.json by hand.` };
    const taken = new Set(entries(cur, [...known, repo]).entries.map(e => e.name.toLowerCase()));
    const group = { ...(cur[repo] || {}) }, added = [], skipped = [];
    for (const [n, p] of Object.entries(proposed)) {
      if (taken.has(n.toLowerCase())) { skipped.push(n); continue; }
      group[n] = p; added.push(n);
    }
    return { screens: added.length ? { ...cur, [repo]: group } : cur, added, skipped };
  }

  return { entries, reposNamed, add };
})();
if (typeof module !== 'undefined') module.exports = UiScreens;
