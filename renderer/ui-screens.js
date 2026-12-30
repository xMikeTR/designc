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

  // The repo key that holds the UI, or null when designc.json does not say. In order: `ui.repo` when it is a `repos` key; the one
  // `repos` key that `ui.screens` names; the one `repos` key called Ui (any case). Never a guess between several candidates.
  function uiRepo(cfg) {
    const repos = cfg && plain(cfg.repos) ? Object.keys(cfg.repos) : [];
    if (!repos.length) return null;
    const ui = cfg.ui && plain(cfg.ui) ? cfg.ui : {};
    if (typeof ui.repo === 'string' && repos.includes(ui.repo)) return ui.repo;
    // Read ui.screens with the references keys too (as extraction does), then keep the writable `repos` keys.
    const refs = cfg.references && plain(cfg.references) ? Object.keys(cfg.references).filter(k => !(plain(cfg.references[k]) && cfg.references[k].kind === 'data')) : []; // extraction reads screens from non-data references only
    const named = [...reposNamed(ui.screens, [...new Set([...repos, ...refs])])].filter(r => repos.includes(r));
    if (named.length === 1) return named[0];
    if (named.length > 1) return null;
    const uis = repos.filter(r => r.toLowerCase() === 'ui');
    return uis.length === 1 ? uis[0] : null;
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

  // Detected screens not yet in `screens`: [{repo, name, patterns}] over `found` ({repoKey: {screens: {Name: [globs]}}}), in
  // detection order. A name taken in any form, or detected under an earlier repo, is left out (the same rule as add).
  function candidates(screens, known, found) {
    const out = []; let cur = plain(screens) ? screens : {};
    for (const [repo, res] of Object.entries(found || {})) {
      const m = add(cur, known, repo, (res && res.screens) || {});
      if (m.error) continue;
      for (const n of m.added) out.push({ repo, name: n, patterns: [].concat(res.screens[n]) });
      cur = m.screens;
    }
    return out;
  }

  // Why a typed screen cannot be added, or null. `repos` are the repo keys a screen can go under.
  function check(screens, known, repos, repo, name, folder) {
    const n = String(name || '').trim(), f = String(folder || '').trim();
    if (!n) return 'Give the screen a name, for example Bordereaux.';
    if (!f) return 'Give the folder where the screen\'s files live, for example src/pages/Bordereaux/**.';
    if (!(repos || []).includes(repo)) return `Pick which repo ${n} belongs to.`;
    const m = add(screens, known, repo, { [n]: [f] });
    if (m.error) return m.error;
    return m.added.length ? null : `A screen named ${n} is already in designc.json ui.screens. Pick another name.`;
  }

  // The folder of the new app a preview renders with: the uiRepo's path, else the one repo or code reference whose key or folder name
  // ends in "ui" (Workbench-MaPS-UI, ShopUi), else null (the caller falls back to codebase).
  function uiRepoPath(cfg) {
    const key = uiRepo(cfg), repos = cfg && plain(cfg.repos) ? cfg.repos : {};
    if (key && typeof repos[key] === 'string') return repos[key];
    const refs = cfg && plain(cfg.references) ? cfg.references : {};
    const at = v => (typeof v === 'string' ? v : plain(v) && v.kind !== 'data' && typeof v.path === 'string' ? v.path : null);
    const isUi = (k, p) => /ui$/i.test(k) || /ui$/i.test(String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop());
    const found = [...new Set([...Object.entries(repos), ...Object.entries(refs)].map(([k, v]) => [k, at(v)]).filter(([k, p]) => p && isUi(k, p)).map(([, p]) => p))];
    return found.length === 1 ? found[0] : null;
  }
  return { entries, uiRepo, uiRepoPath, reposNamed, add, candidates, check };
})();
if (typeof module !== 'undefined') module.exports = UiScreens;
