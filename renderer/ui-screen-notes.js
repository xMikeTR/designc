/* designc desktop: the state-graph warnings (UG001-UG014) for a REGISTRY screen, where the person works on it. Pure, no I/O, dual-load.
   docs: docs/ui-state-graph.md (Where the warnings show)

   UiStateGraph.analyse works on a page with its overlays (popups) and the scenarios that click their controls. A registry screen is one
   file, so this resolves it first: a popup (a spec with host {screen, anchor, mode}) resolves to its host page; a page to all its overlays.
     forScreen(specs, screen, scenarios)   the warnings that concern the opened screen. A page: all of them. A popup: those whose
                                           control or states belong to that popup (and the popup's own graph).
     forTouched(specs, screens, scenarios) the same for each touched screen, one row per finding, for the change review.
     forDraft(specs, spec, scenarios)      forScreen for a spec the agent proposes, as if it were written.
   `scenarios` are the registry's structured test scenarios already in memory (A.testScenarios: {rec} or the record). When they are not
   loaded (not an array), UG011 is left out and `skipped` says so, rather than a guess that every control is data-less.
   `pack` ({components, templates: [{path, text}]}, A.ui.pack) is what UG012 (a modal popup and nothing in the pack provides modal, ui-modal.js) reads;
   without it UG012 is left out silently.
   Advice only: nothing here refuses anything. */
const UiScreenNotes = (() => {
  const SG = typeof module === 'object' && typeof require === 'function' ? require('./ui-graph.js') : UiStateGraph;
  const UM = typeof module === 'object' && typeof require === 'function' ? require('./ui-modal.js') : UiModal;
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const arr = v => (Array.isArray(v) ? v : []);
  const pathOf = screen => `ui/specs/${screen}.json`;
  const NOTHING_BLOCKED = 'Advice only: nothing is blocked.';

  // The specs of the registry as objects: files are {path, text}; textOf(path) may give an open buffer's text instead. One parse per change of text.
  let memo = { key: null, specs: [] };
  function parse(files, textOf) {
    const texts = arr(files).map(f => [f.path, (typeof textOf === 'function' ? textOf(f.path) : null) ?? f.text]);
    const key = texts.map(([p, t]) => `${p}\0${t}`).join('\u0001');
    if (memo.key === key) return memo.specs;
    const specs = [];
    for (const [, t] of texts) { try { const s = JSON.parse(t); if (isMap(s) && typeof s.screen === 'string') specs.push(s); } catch { /* the gate says so */ } }
    memo = { key, specs };
    return specs;
  }
  const records = ts => (Array.isArray(ts) ? ts.map(t => (isMap(t) && isMap(t.rec) ? t.rec : t)).filter(r => isMap(r) && Array.isArray(r.steps)) : null);

  // The page a screen belongs to, the popup when it is one, and the overlays the page has.
  function resolve(specs, screen) {
    const s = arr(specs).find(x => x.screen === screen);
    if (!s) return null;
    const popup = SG.isNewOverlay(s) ? s : null;
    const page = popup ? arr(specs).find(x => x.screen === s.host.screen && !SG.isNewOverlay(x)) : s;
    return page ? { page, popup, overlays: SG.overlaysOf(specs, page.screen) } : null;
  }
  const clicks = (spec, c) => arr(spec.transitions).some(t => isMap(t) && isMap(t.on) && isMap(t.on.click) && t.on.click.role === c.role && t.on.click.name === c.name);
  const row = (code, level, f, screen, page) => ({ code, message: f.message, fix: f.fix, screen, page, path: pathOf(screen) });
  // The pack's templates (by name) and component manifests as objects; one parse per change of text.
  let tmemo = { key: null, val: null };
  function packOf(pack) {
    if (!pack || !Array.isArray(pack.templates)) return null;
    const comps = Array.isArray(pack.components) ? pack.components : [];
    const key = [...pack.templates, ...comps].map(f => `${f.path}\0${f.text}`).join('\u0001');
    if (tmemo.key === key) return tmemo.val;
    const tpls = new Map(), ms = [], one = t => { try { return JSON.parse(t); } catch { return null; /* the gate says so */ } };
    for (const f of pack.templates) { const t = one(f.text); if (isMap(t) && typeof t.name === 'string') tpls.set(t.name, t); }
    for (const f of comps) { const m = one(f.text); if (isMap(m)) ms.push(m); }
    tmemo = { key, val: { tpls, ms } };
    return tmemo.val;
  }
  // UG014 and the planned file need the model and the setting, which this pure module does not have: the app hands in a function once (useLayout).
  // layoutOf(specs) -> UiLayout.plan's {popups, outside}, or null when the setting is off. The same plan the handover uses.
  let layoutOf = null;
  const useLayout = fn => { layoutOf = typeof fn === 'function' ? fn : null; };
  function warnings(r, scenarios, pack, all_) {
    const recs = records(scenarios), out = [], skipped = recs ? [] : ['UG011'];
    const all = SG.analyse(r.page, { overlays: r.overlays, scenarios: recs || [] }).findings.filter(f => f.level === 'warning' && (recs || f.code !== 'UG011'));
    for (const f of all) {
      // A UG011 finding sits in the screen whose transitions click the control; states of an overlay read 'screen/state'; the rest are the page's.
      const home = f.control ? [r.page, ...r.overlays].find(s => clicks(s, f.control)) : r.overlays.find(o => arr(f.states).some(n => String(n).startsWith(`${o.screen}/`)));
      out.push({ ...row(f.code, f.level, f, (home || r.page).screen, r.page.screen) });
    }
    // The popups' own graphs (a dead end inside the popup) show with the popup, which the page's analysis does not report.
    for (const o of r.overlays) for (const f of SG.analyse(o, { host: r.page }).findings) if (f.level === 'warning' && f.code !== 'UG011') out.push(row(f.code, f.level, f, o.screen, r.page.screen));
    const pk = packOf(pack);
    if (pk) for (const o of r.overlays) { const g = UM.gap(o, pk.tpls.get(o.template), pk.ms); if (g) out.push(row('UG012', 'warning', g, o.screen, r.page.screen)); }
    const lay = layoutOf && all_ ? layoutOf(all_) : null;
    if (lay) for (const x of lay.outside) if (x.page === r.page.screen) {
      const comp = r.page.element || r.page.component || r.page.screen;
      out.push(row('UG014', 'warning', { message: `The popup ${x.popup} would go in ${x.file}, which is outside the code area of ${comp}.`,
        fix: `Widen the code area (d.code) of ${comp} to include ${x.file}, or set "file" on the spec of ${x.popup}. Until then the handover names no popup files for ${r.page.screen}.` }, x.popup, r.page.screen));
    }
    return { out, skipped, lay };
  }
  function forScreen(specs, screen, scenarios, pack) {
    const r = resolve(specs, screen);
    if (!r) return { items: [], skipped: [] };
    const w = warnings(r, scenarios, pack, specs);
    return { items: r.popup ? w.out.filter(x => x.screen === r.popup.screen) : w.out, skipped: w.skipped, layout: r.popup && w.lay && w.lay.popups[r.popup.screen] || null };
  }
  function forTouched(specs, screens, scenarios, pack) {
    const seen = new Set(), items = []; let skipped = [];
    for (const sc of [...screens].sort()) {
      const r = forScreen(specs, sc, scenarios, pack); skipped = r.skipped;
      for (const x of r.items) { const k = `${x.page}\0${x.screen}\0${x.code}\0${x.message}`; if (!seen.has(k)) { seen.add(k); items.push(x); } }
    }
    return { items, skipped };
  }
  function forDraft(specs, spec, scenarios, pack) {
    if (!isMap(spec) || typeof spec.screen !== 'string') return { items: [], skipped: [] };
    return forScreen([...arr(specs).filter(s => s.screen !== spec.screen), spec], spec.screen, scenarios, pack);
  }
  const text = x => `${x.message} ${x.fix}`;
  // For an agent: appended to the spec it read, or to the notes of the spec it proposes.
  const agentText = r => (r.items.length ? `\n\nState graph advice (${NOTHING_BLOCKED})\n${r.items.map(x => `- ${x.screen !== x.page ? `${x.screen}: ` : ''}${x.code} ${text(x)}`).join('\n')}` : '')
    + (r.skipped.length ? `\n(${r.skipped.join(', ')} not checked: the test scenarios are not loaded.)` : '');
  const agentNotes = r => r.items.map(x => `${x.screen !== x.page ? `${x.screen}: ` : ''}${x.code} ${text(x)}`);
  // For the sidebar row and the change review: one line each, with a go-to link to the spec that holds the control.
  function html(r, esc, what, here) { // `here`: the screen whose row this is, so its own findings need no 'in <screen>'
    const open = x => `<button class="lnk" data-open="${esc(x.path)}" title="Open ${esc(x.path)}">Go to ${esc(x.screen)}</button>`;
    return r.items.map(x => `<div class="hint" data-ug="${esc(x.code)}" data-ug-screen="${esc(x.screen)}" style="color:var(--warn)" title="${esc(NOTHING_BLOCKED)}">${esc(x.code)} ${esc(text(x))}${x.screen !== x.page && x.screen !== here ? ` (in ${esc(x.screen)}, a popup of ${esc(x.page)})` : ''}${x.screen === here ? '' : ` ${open(x)}`}</div>`).join('')
      + (r.items.length ? `<div class="hint" data-ug-advice>${esc(what || NOTHING_BLOCKED)}</div>` : '')
      + (r.layout && here ? `<div class="hint" data-ug-layout>${r.layout.shared ? 'Planned file (shared): ' : 'Planned file: '}${esc(r.layout.file)}</div>` : '')
      + (r.skipped.length ? `<div class="hint" data-ug-skipped>${esc(r.skipped.join(', '))} not checked: the test scenarios are not loaded yet.</div>` : '');
  }
  const screen = (files, textOf, screenName, scenarios, pack) => forScreen(parse(files, textOf), screenName, scenarios, pack);
  return { useLayout, parse, resolve, forScreen, forTouched, forDraft, screen, agentText, agentNotes, html, text, pathOf, NOTHING_BLOCKED };
})();
if (typeof module === 'object' && module.exports) module.exports = UiScreenNotes;
