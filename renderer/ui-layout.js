/* designc desktop: which source file each popup belongs in. Pure, no I/O, dual-load like renderer/ui-modal.js.

   The page's file never moves. A popup goes in the page's feature folder: the page's own folder when it is already named after the
   screen or component, else <page folder>/<screen id>. The same component popped up from two different pages goes to shared/ beside
   their feature folders. Whether a popup already exists in code is the Factory's concern, not decided here. */
const UiLayout = (() => {
  const PP = typeof PathPattern !== 'undefined' ? PathPattern : require('./pathpattern.js');
  const isMap = v => v != null && typeof v === 'object' && !Array.isArray(v);
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const join = (...p) => p.filter(Boolean).join('/');
  const dirOf = f => f.split('/').slice(0, -1).join('/');
  const extOf = f => { const b = f.split('/').pop(), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; };
  // Names compare without case, dashes, underscores and a trailing Page/View/Screen.
  const norm = s => String(s).toLowerCase().replace(/[-_\s]/g, '').replace(/(page|view|screen)$/, '');

  // designc.json `ui.layout`: absent is on (the default list); "own" is off. Anything else is read as absent, and said so ({on, problem}).
  function setting(cfg) {
    const u = isMap(cfg) && isMap(cfg.ui) ? cfg.ui : null;
    if (!u || u.layout === undefined || u.layout === null) return { on: true, problem: null };
    if (u.layout === 'own') return { on: false, problem: null };
    return { on: true, problem: `designc.json ui.layout is ${JSON.stringify(u.layout)}. Use "own" or leave it out; it is read as absent.` };
  }

  // Only new-style popups (host without state) are laid out; old-style ones are a state of their host's page.
  const isPopup = s => isMap(s) && isMap(s.host) && s.host.state === undefined && typeof s.screen === 'string';
  const isPage = s => isMap(s) && !s.host && typeof s.screen === 'string';

  function featureFolder(page) {
    const dir = dirOf(page.file), last = dir.split('/').pop();
    return last && [page.screen, page.component].some(n => n && norm(n) === norm(last)) ? dir : join(dir, page.screen);
  }
  function commonParent(dirs) {
    const segs = dirs.map(d => (d ? d.split('/') : []));
    const out = [];
    for (let i = 0; i < Math.min(...segs.map(s => s.length)); i++) { if (segs.every(s => s[i] === segs[0][i])) out.push(segs[0][i]); else break; }
    return out.join('/');
  }

  // specs: every screen spec parsed (not only those in a handover). codeOf(component) -> the element's d.code patterns, or null/[].
  // Returns { popups: {<screenId>: {file, shared}}, outside: [{page, popup, file}] }, both in stable order.
  function plan({ specs, codeOf } = {}) {
    const all = (Array.isArray(specs) ? specs : []).filter(isMap).sort((a, b) => cmp(String(a.screen), String(b.screen)));
    const byId = new Map(all.filter(s => typeof s.screen === 'string').map(s => [s.screen, s]));
    // A popup in a popup belongs to the page at the top of the chain; a cycle or a chain ending in an old-style host has no page.
    const pageOf = p => {
      let cur = p;
      for (const seenIds = new Set(); isPopup(cur); cur = byId.get(cur.host.screen)) { if (seenIds.has(cur.screen)) return null; seenIds.add(cur.screen); }
      return isPage(cur) ? cur : null;
    };
    const items = all.filter(isPopup).map(p => ({ p, page: pageOf(p) })).filter(x => x.page && typeof x.page.file === 'string' && x.page.file);
    const folder = new Map(); // page screen -> feature folder
    for (const { page } of items) if (!folder.has(page.screen)) folder.set(page.screen, featureFolder(page));
    // Rule 4: a component whose popups sit on two or more different pages.
    const pagesOf = new Map();
    for (const { p, page } of items) { const k = p.component; if (!pagesOf.has(k)) pagesOf.set(k, new Set()); pagesOf.get(k).add(page.screen); }
    const result = {}, outside = [], perPage = new Map();
    for (const { p, page } of items) {
      const ext = extOf(page.file), pages = pagesOf.get(p.component);
      const shared = !p.file && p.component && pages.size > 1;
      let file;
      if (typeof p.file === 'string' && p.file) file = p.file.replace(/\\/g, '/');
      else if (shared) {
        const ps = [...pages].sort(); // the extension comes from the first page by screen id, so every host gets the same path
        file = join(commonParent(ps.map(id => folder.get(id))), 'shared', p.component + extOf(byId.get(ps[0]).file));
      } else file = join(folder.get(page.screen), (p.component || p.screen) + ext);
      if (!perPage.has(page.screen)) perPage.set(page.screen, []);
      perPage.get(page.screen).push({ screen: p.screen, component: p.component || p.screen, file, shared: !!shared, own: !!p.file });
    }
    for (const page of [...perPage.keys()].sort()) {
      const list = perPage.get(page);
      // One component is one file, however many popups show it. A default path that another component's own `file` already names gives
      // way: it gets -<screen id> before the extension. A path the spec names is never changed.
      const taken = new Map(list.filter(e => e.own).map(e => [e.file, e.component]));
      for (const e of list) {
        if (!e.own && !e.shared && taken.has(e.file) && taken.get(e.file) !== e.component) {
          const x = extOf(e.file); e.file = `${e.file.slice(0, e.file.length - x.length)}-${e.screen}${x}`;
        }
      }
      const code = (typeof codeOf === 'function' ? codeOf(byId.get(page).component) : null) || [];
      const bad = code.length ? list.filter(e => !code.some(c => PP.matches(c, e.file))) : [];
      if (bad.length) bad.forEach(e => outside.push({ page, popup: e.screen, file: e.file }));
      else list.forEach(e => { result[e.screen] = { file: e.file, shared: e.shared }; });
    }
    return { popups: Object.fromEntries(Object.keys(result).sort().map(k => [k, result[k]])), outside };
  }
  return { setting, plan, featureFolder, norm };
})();
if (typeof module === 'object' && module.exports) module.exports = UiLayout;
