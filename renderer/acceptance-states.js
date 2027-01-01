/* designc desktop: putting the page in the state a UI acceptance case names, from the approved screen spec. Pure, no I/O, dual-loaded like
   acceptance-checks.js: <script src="acceptance-states.js"> in the renderer (before core-handover.js), require() from tests and the headless tools.
   docs/acceptance-checks.md says what the person sees; this file holds the rules.

   The screen spec (ui/specs/<screen>.json) lists data sources (`data.<key>.source: "GET /api/orders"`) and, per state, `pending`, `failed`,
   `data` and `error`. The vitest page tests read it with handlersFor (the kit's ui-contract/preview/vitest-ui): a pending key is held open, a
   failed key answers 500, any other key answers the state's data or else the spec's sample. This module reads it the same way. The per-key
   decision is Mockup.dataFor, the one reading designc itself has of a state's data (the mockup view), so the two cannot drift apart inside
   designc. Where handlersFor would invent a value (a key with no sample, which the kit fills in with a generic placeholder), this module sets
   nothing up: the request goes to the app as it does today, because a placeholder is not something the spec says.

   What is NOT set up: a state reached only by user steps (a click, a fill, a select, or `unsaved`), a state the spec does not have, a
   criterion whose element has no bound screen spec, a screen spec that is not the only page of its component. Those generate what they did
   before; a user-step state gets a comment saying so.

   Checks filled in without a model come only from the accessibility tree of the picture a person approved for that state
   (ui/previews/<screen>/<state>.aria.yml, read by acceptance-trees.js), and only what no other state the page can open in also shows. No tree, or
   previews not approved for the current spec, gives no check. They live in the generated spec only; the criterion file the person owns is
   never touched. */
const AcceptanceStates = (() => {
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const arr = v => (Array.isArray(v) ? v : []);
  const core = () => (typeof Core !== 'undefined' ? Core : require('./core.js'));
  const mockup = () => (typeof Mockup !== 'undefined' ? Mockup : require('./mockup.js'));
  const AT = () => (typeof AcceptanceTrees !== 'undefined' ? AcceptanceTrees : require('./acceptance-trees.js'));
  const USER_VERBS = ['click', 'fill', 'select'];

  // "GET /api/orders" -> {method, path} (path without its query, which the page tests' mock server ignores too); an absolute URL also gives origin.
  // null for anything else: never guessed.
  function parseSource(src) {
    const m = /^\s*([A-Za-z]+)\s+(\S+)\s*$/.exec(typeof src === 'string' ? src : '');
    if (!m) return null;
    let path = m[2].split(/[?#]/)[0], origin;
    const abs = /^(https?:\/\/[^/]+)(\/.*)?$/.exec(path);
    if (abs) { origin = abs[1]; path = abs[2] || '/'; }
    if (!path.startsWith('/')) return null;
    return origin ? { method: m[1].toUpperCase(), path, origin } : { method: m[1].toUpperCase(), path };
  }

  // The one bound page spec of the criterion's element, joined by component name as handoverUi joins them; {spec, path} or null.
  function screenFor(model, a, specs) {
    const el = model && a ? core().resolveElement(model, a.element) : null;
    if (!el) return null;
    const hits = [];
    for (const f of arr(specs)) {
      let s; try { s = JSON.parse(f.text); } catch { continue; }
      if (!isMap(s) || (s.element || s.component) !== el.name) continue;
      if (isMap(s.host) && s.host.state === undefined) continue; // a popup of another page
      hits.push({ spec: s, path: f.path });
    }
    return hits.length === 1 && hits[0].spec.status === 'bound' && isMap(hits[0].spec.states) ? hits[0] : null;
  }

  // True when the state is reached only by something the user does. A state is reachable on its own when it is initial or has no way in, or
  // follows such a state through a transition that is no click, fill or select. `unsaved` states hold staged user work, so never.
  function userStepOnly(spec, name) {
    const states = spec.states, st = n => (isMap(states[n]) ? states[n] : {});
    const names = Object.keys(states), trans = arr(spec.transitions).filter(isMap);
    const reach = new Set(names.filter(n => st(n).unsaved !== true && (st(n).initial === true || !trans.some(t => t.to === n))));
    for (let grew = true; grew;) {
      grew = false;
      for (const t of trans) {
        const byUser = isMap(t.on) && USER_VERBS.some(k => k in t.on);
        if (reach.has(t.from) && !byUser && typeof t.to === 'string' && t.to in states && st(t.to).unsaved !== true && !reach.has(t.to)) { reach.add(t.to); grew = true; }
      }
    }
    return !reach.has(name);
  }

  // The answers for one state, in spec order: [{method, path, origin?, answer: 'never' | 'fail' | 'json', body?, key}].
  function routesFor(spec, name) {
    const st = isMap(spec.states[name]) ? spec.states[name] : {}, out = [];
    for (const [key, d] of Object.entries(isMap(spec.data) ? spec.data : {})) {
      const src = isMap(d) ? parseSource(d.source) : null;
      if (!src) continue;
      const v = mockup().dataFor(spec, st, key);
      if (v.kind === 'loading') out.push({ ...src, answer: 'never', key });
      else if (v.kind === 'error') out.push({ ...src, answer: 'fail', body: { error: typeof st.error === 'string' ? st.error : 'failed' }, key });
      else if (v.kind === 'value' && v.value !== undefined) out.push({ ...src, answer: 'json', body: v.value, key });
    }
    return out;
  }

  const sayRoute = r => `${r.method} ${r.origin || ''}${r.path} ${r.answer === 'never' ? 'is never answered' : r.answer === 'fail' ? 'answers 500' : 'answers the screen spec\'s data'}`;

  // One case: {state, routes, checks, why, setup, note}. routes is empty when nothing is set up; note says why a state the spec has is left alone;
  // why says why no check could be derived from the approved tree. The checks are asked of the states the page can open in instead: the
  // other states of the spec that are set up without a user step.
  function forCase(screen, state, trees) {
    const none = { state, routes: [], checks: [], why: '', setup: '', note: '' };
    if (!screen || !isMap(screen.spec.states[state])) return none;
    if (userStepOnly(screen.spec, state)) return { ...none, note: `state not set up: '${state}' is reached by user steps in ${screen.path}, so the page is opened as it is.` };
    const routes = routesFor(screen.spec, state);
    if (!routes.length) return none;
    const others = Object.keys(screen.spec.states).filter(n => n !== state && !userStepOnly(screen.spec, n));
    const got = AT().checksFor({ screen: String(screen.spec.screen), trees, state, others });
    return { state, routes, checks: got.checks, why: got.why, setup: routes.map(sayRoute).join('; '), note: '' };
  }

  // The plan for the criteria: {[criterion id]: {screen: {screen, path}|null, cases: {[test title]: forCase}}}. Only UI criteria with a bound screen appear.
  // `trees` is {screen: {state: aria.yml text}} for the screens whose previews are approved for the current spec (AcceptanceTrees.usable).
  function plan({ model, criteria, specs, trees }) {
    const AC = typeof AcceptanceChecks !== 'undefined' ? AcceptanceChecks : require('./acceptance-checks.js'), out = {};
    for (const a of arr(criteria)) {
      if (!a || !a.id || !Array.isArray(a.cases)) continue;
      const screen = screenFor(model, a, specs);
      if (!screen) continue;
      const cases = {}, mine = (trees || {})[String(screen.spec.screen)];
      for (const v of AC.visibleCases(a)) cases[v.title] = forCase(screen, v.state, mine);
      out[String(a.id)] = { screen: { screen: String(screen.spec.screen), path: screen.path }, cases };
    }
    return out;
  }
  const checkCount = (p, id, title) => { const c = p && p[id] && p[id].cases[title]; return c ? c.checks.length : 0; };

  // ---- the generated text
  const q = JSON.stringify;
  const routeLit = r => `{ method: ${q(r.method)}, path: ${q(r.path)}${r.origin ? `, origin: ${q(r.origin)}` : ''}, answer: ${q(r.answer)}${r.answer === 'never' ? '' : `, body: ${q(r.body === undefined ? null : r.body)}`} }`;
  const hasSetup = p => !!p && Object.values(p.cases).some(c => c.routes.length);
  // The table of set-up states a spec file declares, or '' when no case has one.
  function table(p) {
    if (!hasSetup(p)) return '';
    const rows = Object.entries(p.cases).filter(([, c]) => c.routes.length).map(([title, c]) => `  ${q(title)}: { routes: [${c.routes.map(routeLit).join(', ')}] },`);
    return `// Page states: before each case opens, the page is put in its state from ${p.screen.path} (screen ${p.screen.screen}): the data sources answer as that state says (held open, 500, or its data). The fixture accepts only the failure a case sets up itself.\nconst SETUP: Record<string, PageState> = {\n${rows.join('\n')}\n};\n\n`;
  }
  // The lines inside a test for a case: why nothing is set up, what was, and why no check was derived (only where the case has none).
  const comments = (info, hasCheck) => (!info ? '' : info.note ? `    // ${info.note}\n` : info.routes.length ? `    // page state set up: ${info.setup}.\n${!hasCheck && info.why ? `    // no check derived from the approved previews: ${info.why}.\n` : ''}` : '');
  const asserts = info => (info ? info.checks : []).map(c => c.role
    ? `    await expect(page.getByRole(${q(c.role)}, { name: ${q(c.text)}, exact: true }).first()).toBeVisible(); // ${c.why}`
    : `    await expectText(page, ${q(c.text)}); // ${c.why}`).join('\n');

  // The pieces of tests/acceptance/page-state.ts (the fixture of the specs that set a page state; fixture.ts itself never changes): they serve
  // a page state and accept only the failure it sets up.
  const FIXTURE = {
    decls: String.raw`
export type Answer = { method: string; path: string; origin?: string; answer: 'never' | 'fail' | 'json'; body?: unknown };
export type PageState = { routes: Answer[] };
type Declared = { method: string; path: string; test: (u: URL) => boolean; fails: boolean; hit: boolean };

// A source path as the screen spec writes it: ':name' is one segment, '*' is anything, the query is ignored.
const matcher = (path: string) => {
  const re = new RegExp('^' + path.split('?')[0].replace(/[.+^(){}|[\]\\$]/g, '\\$&').replace(/:[A-Za-z_][A-Za-z0-9_]*/g, '[^/]+').replace(/\*/g, '.*').replace(/\/$/, '') + '/?$');
  return (u: URL) => re.test(u.pathname);
};
const LOAD_500 = /^Failed to load resource: the server responded with a status of 500\b/;

// The page shows this text somewhere, whatever elements it is split over and whatever else is around it (spaces and case are not compared).
export async function expectText(page: { locator(s: string): { innerText(): Promise<string> } }, text: string) {
  const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
  await expect.poll(async () => squash(await page.locator('body').innerText()), { message: 'the page should show: ' + text }).toContain(squash(text));
}
`,
    types: '; declared: Declared[]; setUp: (state?: PageState) => Promise<void>',
    fixtures: String.raw`  declared: async ({}, use) => { await use([]); },
  // Puts the page in a state: each source answers as the state says, on whatever host serves it unless the spec names one (the page and its
  // API are often on different ports, so the answers carry the cross-origin headers and the preflight is answered). Routes left held open are released
  // by watch, after it has judged the page: released earlier, a held request goes to the real host while the checks still listen.
  setUp: async ({ page, declared }, use) => {
    await use(async (state?: PageState) => {
      for (const r of [...(state?.routes ?? [])].reverse()) { // the first source listed wins, as in the page tests
        const at = matcher(r.path), here = (u: URL) => (!r.origin || u.origin === r.origin) && at(u);
        const d: Declared = { method: r.method, path: r.path, test: here, fails: r.answer === 'fail', hit: false };
        declared.push(d);
        await page.route(u => here(u), route => {
          const req = route.request(), from = req.headers()['origin'];
          const cors: Record<string, string> = from ? { 'access-control-allow-origin': from, 'access-control-allow-credentials': 'true', vary: 'origin' } : {};
          if (req.method() === 'OPTIONS' && req.headers()['access-control-request-method'] === r.method) {
            return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': r.method, 'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? '*' } });
          }
          if (req.method() !== r.method) return route.fallback();
          d.hit = true;
          if (r.answer === 'never') return new Promise<void>(() => {});
          if (r.answer === 'fail') return route.fulfill({ status: 500, json: r.body, headers: cors });
          return route.fulfill({ json: r.body, headers: cors });
        });
      }
    });
  },
`,
    watchArgs: ', declared',
    watchTail: ', testInfo',
    release: "    await page.unrouteAll({ behavior: 'ignoreErrors' });",
    open: String.raw`    const loadFailures: { url: string; text: string }[] = []; // browser lines for a failed load, judged at the end
    const setUpFailures = new Set<string>(); // URLs the case itself made fail (declared method and URL, answered 500)
`,
    console: String.raw`    page.on('console', m => { if (m.type() === 'error' && !ALLOWED_CONSOLE.some(r => r.test(m.text()))) { if (LOAD_500.test(m.text())) loadFailures.push({ url: m.location().url, text: m.text() }); else problems.push('console error: ' + m.text()); } });`,
    response: String.raw`    page.on('response', r => { if (r.status() >= 400 && r.request().resourceType() !== 'document') { if (r.status() === 500 && declared.some(d => d.fails && d.method === r.request().method() && d.test(new URL(r.url())))) setUpFailures.add(r.url()); else problems.push('API call failed: ' + r.status() + ' ' + r.request().method() + ' ' + r.url()); } });`,
    close: String.raw`    for (const f of loadFailures) if (!setUpFailures.has(f.url)) problems.push('console error: ' + f.text);
`,
    last: String.raw`    // A state that was set up but never asked for: say so, but only when the case fails anyway (a passing case stays passing).
    if (problems.length || testInfo.status !== testInfo.expectedStatus) for (const d of declared) if (!d.hit) problems.push('the page never called ' + d.method + ' ' + d.path + ', so the state could not be set up');
`,
  };

  return { parseSource, screenFor, userStepOnly, routesFor, forCase, plan, checkCount, hasSetup, table, comments, asserts, FIXTURE };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AcceptanceStates;
