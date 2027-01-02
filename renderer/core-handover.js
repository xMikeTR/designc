// ===== designc core: handover =====
// Part of Core, split out of core.js with no behaviour change. Dual-loaded like core.js: a classic script in the
// renderer (after core.js) and required by core.js under Node. It reads what it needs from Core and adds its functions to it.
(Core => {
  const { parse, check, gate, domainOwners, blastRadius, evalHash, fingerprint, modelRevision, resolveElement } = Core;
  const { hash16, RESERVED_TEST_PATH, DM, PP, get, structural } = Core._shared;
  const UI = typeof require === 'function' && typeof module === 'object' ? require('./ui.js') : Ui;
  const AS = typeof require === 'function' && typeof module === 'object' ? require('./acceptance-states.js') : AcceptanceStates;
  const AC = typeof require === 'function' && typeof module === 'object' ? require('./acceptance-checks.js') : AcceptanceChecks;
  const SG = typeof require === 'function' && typeof module === 'object' ? require('./ui-graph.js') : UiStateGraph;
  const UM = typeof require === 'function' && typeof module === 'object' ? require('./ui-modal.js') : UiModal;
  const HE = typeof HandoverEvents !== 'undefined' ? HandoverEvents : require('./handover-events.js');
  const UL = typeof require === 'function' && typeof module === 'object' ? require('./ui-layout.js') : UiLayout;
  // ---------- handover ----------
  // The model resolved for whatever coding agent takes the handover (docs/handover-elements.schema.json), so
  // none of them has to parse the DSL: every element under its hierarchical id (System/Container/Component),
  // d.code as normalised path patterns and d.risk where declared, relationships by id (one per pair), and the
  // events behaviour announces. A model that does not parse, or a code area that is not a pattern, is refused.
  // A model text, or `{text, path, resolve}` (a model with `!include`): one private reader for every helper below.
  const parseSrc = x => (typeof x === 'string' ? parse(x) : parse(x.text, { path: x.path, resolve: x.resolve }));
  // The refusal for a model that does not parse; it names the file when the first error is not in the root.
  const refuseParse = m => {
    const e = m.errors[0], root = m.sources[0].path;
    return new Error(`handover refused: the model does not parse (${e.file && e.file !== root ? `${e.file} ` : ''}line ${e.line}: ${e.msg})`);
  };
  // L7: the ancestor whose code area (and so risk) a container or component with no d.code of its own works in: the nearest ancestor with a
  // d.code, if all of its patterns are valid. null for anything else. One rule for the handover and for the risk the flow shows (elementRisk).
  function codeAncestor(m, e) {
    if (e.props['d.code'] != null || (e.kind !== 'container' && e.kind !== 'component')) return null;
    for (let c = e.parent ? m.elements.get(e.parent) : null; c; c = c.parent ? m.elements.get(c.parent) : null) {
      if (c.props['d.code'] == null) continue;
      const own = String(c.props['d.code']).split(',').map(s => s.trim()).filter(Boolean).map(s => PP.create(s));
      return own.length && own.every(r => r.ok) ? c : null;
    }
    return null;
  }
  // The risk of one element as the handover carries it: its own d.risk, else the one inherited with the code area. {risk, from (the element
  // whose d.risk it is), inherited} or null when none is set. m is a parsed model (A.model), e one of its elements.
  function elementRisk(m, e) {
    if (e.props['d.risk'] != null) return { risk: e.props['d.risk'], from: e.name, inherited: false };
    const anc = codeAncestor(m, e);
    return anc && anc.props['d.risk'] != null ? { risk: anc.props['d.risk'], from: anc.name, inherited: true } : null;
  }
  // gaps: model gap records ({element, intent, missing, status}); an element carries its open ones (never a rule, only for the builder).
  function handoverElements(modelText, behaviour = [], inScope = null, boundary = null, gaps = []) {
    const openGaps = (gaps || []).filter(g => g && g.status !== 'modelled' && g.element && g.intent);
    const m = parseSrc(modelText);
    if (m.errors.length) throw refuseParse(m);
    const elements = [...m.elements.values()].map(e => {
      const out = { id: m.label(e.id), name: e.name, kind: e.kind };
      if (e.props['d.code'] != null) out.code = String(e.props['d.code']).split(',').map(s => s.trim()).filter(Boolean).map(s => {
        const r = PP.create(s);
        if (!r.ok) throw new Error(`handover refused: ${e.name} d.code: ${r.error}`);
        return r.value;
      });
      if (e.props['d.risk'] != null) out.risk = e.props['d.risk'];
      // L7: a container or component with no d.code of its own works in the nearest ancestor's code area (DC009 lets d.code sit on the container OR its
      // components, never both), so it carries that area and risk and `code_from` names the ancestor. A person or software system never inherits.
      const anc = codeAncestor(m, e);
      if (anc) {
        out.code = String(anc.props['d.code']).split(',').map(s => s.trim()).filter(Boolean).map(s => PP.create(s).value);
        if (out.risk === undefined && anc.props['d.risk'] != null) out.risk = anc.props['d.risk'];
        out.code_from = m.label(anc.id);
      }
      for (let c = e; c && !out.repo; c = c.parent ? m.elements.get(c.parent) : null) if (c.props['d.repo'] != null) out.repo = String(c.props['d.repo']).trim();
      if (e.props['d.why'] != null && String(e.props['d.why']).trim()) out.why = String(e.props['d.why']).trim(); // the rationale rides along; it is prose, never a rule
      if (inScope) out.in_scope = inScope.includes(e.name);
      if (!inScope || inScope.includes(e.name)) {
        const mine = openGaps.filter(g => [e.name, out.id].includes(String(g.element).split('->')[0].trim())).map(g => ({ intent: String(g.intent), missing: String(g.missing || '') }));
        if (mine.length) out.gaps = mine;
      }
      // A design property the element declares and the Factory proves (only elements that declare one carry it; every other entry is unchanged).
      if (get(e, 'd.idempotent') === 'yes') {
        const val = k => (e.props[k] != null && String(e.props[k]).trim() ? String(e.props[k]).trim() : null);
        out.properties = { idempotent: { ...(val('d.idempotency.key') ? { key: val('d.idempotency.key') } : {}), ...(val('d.idempotent.p') ? { p: val('d.idempotent.p') } : {}) } };
      }
      return out;
    });
    const pairs = new Map();
    for (const r of m.rels) { const from = m.label(r.src), to = m.label(r.dst); pairs.set(`${from}\0${to}`, { from, to }); }
    const events = [...new Set([...behaviour].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .flatMap(f => [...f.text.matchAll(/\bannounce\s+(\w+)/g)].map(x => x[1])))];
    const attached = boundary ? attachInterfaces(m, elements, boundary) : false;
    if (attached) return { schema: 'designc.handover.elements/3', elements, relationships: [...pairs.values()], events, ...(inScope ? { reserved: [RESERVED_TEST_PATH] } : {}) };
    return inScope
      ? { schema: 'designc.handover.elements/2', elements, relationships: [...pairs.values()], events, reserved: [RESERVED_TEST_PATH] }
      : { schema: 'designc.handover.elements/1', elements, relationships: [...pairs.values()], events };
  }

  // L6b: the in-scope containers and components with no code area, own or inherited from an ancestor (the freeze refuses them, handoverPlan).
  // model: Core.parse's result; names: the item's element names (a hierarchical label matches too). Returns [{id, name}] in model order.
  function uncodedElements(model, names) {
    const want = new Set(names || []), out = [];
    for (const e of model.elements.values()) {
      if (!(e.kind === 'container' || e.kind === 'component') || !(want.has(e.name) || want.has(model.label(e.id)))) continue;
      let coded = false;
      for (let c = e; c && !coded; c = c.parent ? model.elements.get(c.parent) : null) coded = c.props['d.code'] != null && String(c.props['d.code']).split(',').some(x => x.trim());
      if (!coded) out.push({ id: model.label(e.id), name: e.name });
    }
    return out;
  }

  // Interfaces (R4b): each typed relationship's resolved operation or event, attached to BOTH ends' entries so the two sides
  // read the same schema and the same version. Unresolved names are skipped (the gate blocks them). Returns true when any was attached.
  // The operation schema is the operation object with local '#/...' refs inlined; a ref already on the current path stays a $ref.
  function inlineRefs(node, doc, stack) {
    if (Array.isArray(node)) return node.map(x => inlineRefs(x, doc, stack));
    if (!node || typeof node !== 'object') return node;
    const ref = node.$ref;
    if (typeof ref === 'string' && ref.startsWith('#/') && !stack.includes(ref)) {
      let t = doc;
      for (const seg of ref.slice(2).split('/').map(x => x.replace(/~1/g, '/').replace(/~0/g, '~'))) t = t != null && typeof t === 'object' ? t[seg] : undefined;
      if (t !== undefined) {
        const { $ref, ...rest } = node;
        const inl = inlineRefs(t, doc, [...stack, ref]);
        return inl && typeof inl === 'object' && !Array.isArray(inl) ? { ...inl, ...inlineRefs(rest, doc, stack) } : inl;
      }
    }
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = inlineRefs(v, doc, stack);
    return out;
  }
  function attachInterfaces(m, elements, { apiContracts = [], packs = [] }) {
    const load = typeof jsyaml !== 'undefined' ? jsyaml.load : require('js-yaml').load;
    const files = {}; for (const f of apiContracts) files[f.path] = f.text;
    const ops = Core.operations({ files, yamlLoad: load }), events = Core.packEvents(packs);
    const reads = packs.map(p => DM.read(p.text, p.load, p.key)).filter(r => r.pack && !r.error).map(r => r.pack);
    const eventVersion = (pk, ev) => HE.version(pk, ev, hash16);
    const docs = new Map(), byId = new Map(elements.map(e => [e.id, e]));
    const docOf = file => { if (!docs.has(file)) docs.set(file, load(files[file])); return docs.get(file); };
    const found = new Map();
    for (const r of m.rels) {
      if (structural(m, r)) continue;
      const es = m.elements.get(r.src), ed = m.elements.get(r.dst);
      if (!es || !ed || es.kind === 'person' || ed.kind === 'person') continue;
      const op = get(r, 'd.operation'), msg = get(r, 'd.message');
      let iface = null, roles;
      const hits = op != null ? ops.operations.filter(o => o.operationId === String(op)) : [];
      if (hits.length === 1 && get(r, 'd.interaction') !== 'async') {
        const h = hits[0], item = docOf(h.file).paths[h.path][h.method.toLowerCase()];
        const schema = inlineRefs(item, docOf(h.file), []);
        iface = { kind: 'operation', id: h.operationId, method: h.method, path: h.path, file: h.file, schema, version: hash16(JSON.stringify(schema)) };
        roles = ['calls', 'serves'];
      } else if (msg != null) {
        const res = Core.resolveMessage(events, msg);
        if (!res.error) {
          const { pack, name } = res.event;
          const pk = reads.find(p => (p.id || '') === pack), ev = pk.events.find(e => e.name === name);
          iface = { kind: 'event', id: `${pack}/${name}`, pack, name, fields: ev.fields, version: eventVersion(pk, ev) };
          roles = ['publishes', 'consumes'];
        }
      }
      if (!iface) continue;
      const rel = { from: m.label(r.src), to: m.label(r.dst) };
      [[rel.from, roles[0]], [rel.to, roles[1]]].forEach(([id, role]) => {
        const e = byId.get(id); if (!e) return;
        const item = { role, rel, ...iface }, key = JSON.stringify(item);
        if (!found.has(id)) found.set(id, new Map());
        found.get(id).set(key, item);
      });
    }
    for (const [id, items] of found) byId.get(id).interfaces = [...items.values()].sort((a, b) => (a.rel.from < b.rel.from ? -1 : a.rel.from > b.rel.from ? 1 : a.rel.to < b.rel.to ? -1 : a.rel.to > b.rel.to ? 1 : a.role < b.role ? -1 : a.role > b.role ? 1 : 0));
    return found.size > 0;
  }

  // The agents of the model described neutrally, for whatever turns a design into an agent contract
  // (docs/handover-agents.schema.json). It names no contract language: an agent is an element with the Agent tag or
  // a d.agent.autonomy, its declared d.agent.* properties are copied as declared (absent stays absent), and its
  // tool calls are the non-structural relationships it takes part in, with d.tool.effect, d.approval and
  // d.protocol where declared. A model that does not parse is refused. Pure.
  const AGENT_PROPS = ['autonomy', 'model', 'fallback', 'maxSteps', 'budget', 'memory', 'untrustedInput', 'privateData',
    'externalComms', 'codeExec', 'sandbox', 'identity', 'tracing', 'eval', 'pattern', 'patternWhy'];
  function handoverAgents(modelText) {
    const m = parseSrc(modelText);
    if (m.errors.length) throw refuseParse(m);
    const isAgent = e => e.tags.has('Agent') || get(e, 'd.agent.autonomy') != null;
    const agents = [...m.elements.values()].filter(isAgent).map(e => {
      const out = { id: m.label(e.id), name: e.name };
      for (const k of AGENT_PROPS) { const v = get(e, `d.agent.${k}`); if (v != null) out[k] = v; }
      out.tools = m.rels.filter(r => (r.src === e.id || r.dst === e.id) && r.src !== r.dst && m.elements.has(r.src) && m.elements.has(r.dst) && !structural(m, r)).map(r => {
        const t = { direction: r.src === e.id ? 'out' : 'in', other: m.label(r.src === e.id ? r.dst : r.src), description: r.description || '' };
        for (const [k, key] of [['effect', 'd.tool.effect'], ['approval', 'd.approval'], ['protocol', 'd.protocol']]) { const v = get(r, key); if (v != null) t[k] = v; }
        return t;
      });
      return out;
    });
    return { schema: 'designc.handover.agents/1', agents };
  }

  // Spec skeletons : one Playwright spec per acceptance criterion, deterministic from the
  // criterion, written into the handover under tests/acceptance/<element>/<id>.spec.ts. `criteria` are the parsed
  // acceptance files (with `_text`, the file as read). `inScope` (element names) selects the specs the agent's
  // loop runs: those of the in-scope elements and of everything that depends on them (blastRadius); null for a
  // whole-model freeze, where the loop list is null and the full suite is the loop. Pure.
  // A case with `holdout: true` is hidden from the build (D5): it never becomes a generated spec here. The Factory asks for it
  // on its own with holdoutSpec.
  const isHoldout = c => !!c && c.holdout === true;
  const aSlug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'element';
  const aLine = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const aLoc = locs => n => { const l = locs[n]; return l && l.role === 'label' ? `page.getByLabel(${JSON.stringify(String(l.name))})` : `page.getByRole(${JSON.stringify(String(l && l.role))}, { name: ${JSON.stringify(String(l && l.name))} })`; };
  // One case as a Playwright test; n is its place among the criterion's cases for that state (1 for the first).
  // A case with no own assertion (AcceptanceChecks.ownUses is empty) is test.fixme: visibly not written, never a passing empty test. Playwright skips the whole
  // test, shared fixture included, so nothing in it runs.
  // `info` (AcceptanceStates.forCase) is what the screen spec adds: the page state that is set up, and the checks it gives (a case with only those is a test, not a fixme).
  function caseTest(a, c, n, info = null) {
    const q = JSON.stringify, line = aLine;
    const locs = a.locators && typeof a.locators === 'object' ? a.locators : {}, loc = aLoc(locs);
    const uses = AC.ownUses(a, c), title = q(n === 1 ? c.state : `${c.state} (${n})`), given = info ? info.checks : [];
    const body = [...uses.map(u => `    await expect(${loc(u)}).toBeVisible();`), ...(given.length ? [AS.asserts(info)] : [])].join('\n');
    const real = uses.length + given.length > 0;
    return `  test${real ? '' : '.fixme'}(${title}, async ({ page }) => {
    // given: ${line(c.given)}
${c.when ? `    // when: ${line(c.when)}\n` : ''}    // then: ${line(c.then)}
${AS.comments(info, real)}${real ? '' : '    // no check written: this case names no declared locator in uses, so nothing proves it. Not run until it has one.\n'}${body}${real ? '\n' : ''}  });`;
  }
  // The file for one criterion around its tests.
  // `plan` is this criterion's entry of AcceptanceStates.plan, or null; with set-up states the file declares them and opens each case in its own.
  function specFile(a, label, tests, axe, plan = null) {
    const q = JSON.stringify, setup = AS.hasSetup(plan);
    return `// GENERATED by designc from ${a._path || `acceptance/${a.id}.yaml`} (hash ${hash16(a._text || JSON.stringify(a))}). Do not edit: change the criterion and freeze again.
import { test, expect${setup ? ', expectText, type PageState' : ''} } from '../${setup ? 'page-state' : 'fixture'}';
${axe ? "import AxeBuilder from '@axe-core/playwright';\n" : ''}
${AS.table(plan)}test.describe(${q(`${a.id} ${label}`)}, () => {
  test.beforeEach(async ({ page${setup ? ', setUp' : ''} }${setup ? ', testInfo' : ''}) => {
${setup ? '    await setUp(SETUP[testInfo.title]);\n' : ''}    await page.goto(process.env.DESIGNC_BASE_URL ?? '/');
  });

${tests.join('\n\n')}
});
`;
  }
  function acceptanceSpecs({ model, criteria = [], inScope = null, consoleAllow = [], screens = [], trees = {} }) {
    const slug = aSlug, q = JSON.stringify;
    const files = [], byEl = new Map(), checks = [], plans = AS.plan({ model, criteria, specs: screens, trees });
    for (const a of criteria) {
      if (!a || !a.id || !Array.isArray(a.cases)) continue;
      if (!(Core.verifiedBy(a) || []).includes('ui')) continue; // api, event and p criteria have no screen to drive
      const el = resolveElement(model, a.element);
      if (!el) continue;
      const locs = a.locators && typeof a.locators === 'object' ? a.locators : {};
      const loc = aLoc(locs);
      const plan = plans[String(a.id)] || null, tests = AC.visibleCases(a).map(v => caseTest(a, v.c, v.n, plan && plan.cases[v.title]));
      const u = a.ux && typeof a.ux === 'object' && !Array.isArray(a.ux) ? a.ux : null;
      const declared = n => Object.prototype.hasOwnProperty.call(locs, n);
      if (u) {
        // UX rules (slice 34): checked on the ready state, which every criterion must have a case for.
        tests.push(`  test("ux: no accessibility violations", async ({ page }) => {
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });`);
        if (u.keyboard === true) tests.push(`  test("ux: reachable by keyboard", async ({ page }) => {
    // Tab through the page: every interactive element must take focus and show it.
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toBeVisible();
  });`);
        const order = (Array.isArray(u.focus_order) ? u.focus_order : []).filter(declared);
        if (order.length) tests.push(`  test("ux: focus order", async ({ page }) => {
${order.map(n => `    await page.keyboard.press('Tab');\n    await expect(${loc(n)}).toBeFocused();`).join('\n')}
  });`);
        if (u.focus_return && declared(u.focus_return)) tests.push(`  test("ux: focus returns", async ({ page }) => {
    await ${loc(u.focus_return)}.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(${loc(u.focus_return)}).toBeFocused();
  });`);
        for (const w of Array.isArray(u.breakpoints) ? u.breakpoints.filter(Number.isInteger) : []) tests.push(`  test("ux: no horizontal scroll at ${w}px", async ({ page }) => {
    await page.setViewportSize({ width: ${w}, height: 800 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });`);
      }
      const label = model.label(el.id);
      const path = `tests/acceptance/${slug(label)}/${String(a.id).replace(/[^A-Za-z0-9._-]+/g, '-')}.spec.ts`;
      const text = specFile(a, label, tests, !!a.ux, plan);
      files.push({ path, text });
      checks.push({ criterion: String(a.id), spec: path, cases: AC.caseRows(a, plans) });
      if (!byEl.has(el.id)) byEl.set(el.id, []);
      byEl.get(el.id).push(path);
    }
    if (files.length) files.push({ path: 'tests/acceptance/fixture.ts', text: acceptanceFixture(consoleAllow) });
    if (Object.values(plans).some(AS.hasSetup)) files.push({ path: 'tests/acceptance/page-state.ts', text: acceptanceFixture(consoleAllow, true) });
    files.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
    if (!inScope) return { files, loop: null, checks };
    const near = new Set();
    for (const el of model.elements.values()) {
      if (!inScope.includes(el.name)) continue;
      near.add(el.id);
      const r = blastRadius(model, el.id, { mode: 'misbehaves' });
      for (const x of r.error ? [] : [...r.down, ...r.degraded, ...r.unknown]) near.add(x.id);
    }
    const loop = [...near].flatMap(id => byEl.get(id) || []).sort();
    return { files, loop: [...new Set(loop)], checks };
  }

  // The shared fixture every generated spec imports: a test fails on a browser console error, a failed API call
  // (4xx, 5xx or a network failure) or a serious or critical axe-core violation, whatever the criterion says. `allow`
  // are known console noise (regex sources from designc.json ux.consoleAllow); it is part of the file, so part of the
  // frozen hashes. Deterministic, like the specs, and under the reserved acceptance path.
  // `states`: this is tests/acceptance/page-state.ts, the fixture of the specs that set a page state up (AcceptanceStates): the same checks, and it also serves
  // states and accepts only the failure a case sets up itself. fixture.ts is always the plain one, so it is the same bytes whether or not a handover has page states.
  function acceptanceFixture(allow = [], states = false) {
    const F = states ? AS.FIXTURE : { decls: '', types: '', fixtures: '', watchArgs: '', watchTail: '', open: '', close: '', last: '', console: null, response: null };
    const pats = (Array.isArray(allow) ? allow : []).filter(x => typeof x === 'string' && x).sort();
    return `// GENERATED by designc. Do not edit: change ux.consoleAllow in designc.json and freeze again.
import { test as base, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const ALLOWED_CONSOLE = [${pats.map(x => JSON.stringify(x)).join(', ')}].map(p => new RegExp(p));
${F.decls}
export const test = base.extend<{ watch: void${F.types} }>({
${F.fixtures}  watch: [async ({ page${F.watchArgs} }, use${F.watchTail}) => {
    const problems: string[] = [];
${F.open}${F.console || "    page.on('console', m => { if (m.type() === 'error' && !ALLOWED_CONSOLE.some(r => r.test(m.text()))) problems.push(\`console error: \${m.text()}\`); });"}
    page.on('pageerror', e => problems.push(\`uncaught error: \${e.message}\`));
${F.response || "    page.on('response', r => { if (r.status() >= 400 && r.request().resourceType() !== 'document') problems.push(\`API call failed: \${r.status()} \${r.request().method()} \${r.url()}\`); });"}
    page.on('requestfailed', r => { if (r.failure()?.errorText !== 'net::ERR_ABORTED') problems.push(\`request failed: \${r.method()} \${r.url()} (\${r.failure()?.errorText})\`); });
    await use();
${F.close}    const serious = (await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
    for (const v of serious) problems.push(\`accessibility (\${v.impact}): \${v.id}, \${v.nodes.length} element(s)\`);
${F.last}${F.release ? `    try {\n      expect(problems, 'the page must run clean').toEqual([]);\n    } finally {\n  ${F.release}\n    }` : "    expect(problems, 'the page must run clean').toEqual([]);"}
  }, { auto: true }],
});

export { expect };
`;
  }

  // ---------- holdout and UI (D5) ----------
  // The sha256 of one acceptance case: its canonical JSON (keys sorted), so ui.json and the Factory name the same case by the
  // same value whatever order the YAML wrote the keys in.
  const holdoutCaseHash = c => UI.sha256(UI.canon(c));
  // The spec text for one holdout case, built by the same code acceptanceSpecs uses. The Factory asks for it when it judges the
  // holdout; it is never put in a handover. Throws when the criterion or case is missing, or the case is not a holdout.
  function holdoutSpec({ model, criteria = [], criterion, index, screens = [], trees = {}, consoleAllow = [] }) {
    const a = criteria.find(x => x && String(x.id) === String(criterion));
    if (!a) throw new Error(`no acceptance criterion ${criterion}`);
    const c = Array.isArray(a.cases) && Number.isInteger(index) ? a.cases[index] : undefined;
    if (!c) throw new Error(`criterion ${criterion} has no case ${index}`);
    if (!isHoldout(c)) throw new Error(`criterion ${criterion} case ${index} is not a holdout case: it is in the handover already`);
    const el = resolveElement(model, a.element);
    if (!el) throw new Error(`criterion ${criterion} names ${a.element}, which is not an element of the model`);
    const label = model.label(el.id);
    const plan = AS.plan({ model, criteria: [{ ...a, cases: [{ ...c, holdout: false }] }], specs: screens, trees })[String(a.id)] || null;
    let spec = specFile(a, label, [caseTest(a, c, 1, plan && plan.cases[String(c.state)])], false, plan);
    // The Factory writes only this one spec into a checkout, so a holdout with a page state to set up carries the page-state fixture in itself (the same text as
    // tests/acceptance/page-state.ts, without its exports) instead of importing a file that a handover may not have.
    if (AS.hasSetup(plan)) spec = spec.replace(/^import \{[^}]*\} from '\.\.\/page-state';$/m, () => acceptanceFixture(consoleAllow, true).split('\n').slice(1).filter(l => l !== 'export { expect };').map(l => l.replace(/^export (?=const|function|async|type)/, '')).join('\n').trim());
    return { spec, sha256: holdoutCaseHash(c), state: c.state, element: label };
  }
  // The acceptance copies a handover carries. A criterion with a holdout case is written again without it (a comment line says
  // so, so it is no longer the verbatim file); every other criterion stays verbatim. `files` are {path, text}; `criteria` are the
  // parsed files (with _path). Also returns the holdout cases: {criterion, index, state, sha256, element}, by criterion then case.
  function acceptanceCopies(files, criteria, dump) {
    const holdouts = [], byPath = new Map((criteria || []).filter(a => a && a._path).map(a => [a._path, a]));
    const out = files.map(f => {
      const a = byPath.get(f.path);
      if (!a || !Array.isArray(a.cases) || !a.cases.some(isHoldout)) return f;
      if (typeof dump !== 'function') throw new Error(`handover refused: ${f.path} has holdout cases and no YAML writer was given to leave them out`);
      a.cases.forEach((c, i) => { if (isHoldout(c)) holdouts.push({ criterion: String(a.id), index: i, state: c.state, sha256: holdoutCaseHash(c), element: a.element }); });
      const doc = {}; for (const [k, v] of Object.entries(a)) if (!k.startsWith('_')) doc[k] = v;
      doc.cases = a.cases.filter(c => !isHoldout(c));
      return { path: f.path, text: `# designc: cases marked holdout are not in this copy; it is not the registry file verbatim.\n${dump(doc)}` };
    });
    return { files: out, holdouts: holdouts.sort((x, y) => (x.criterion < y.criterion ? -1 : x.criterion > y.criterion ? 1 : x.index - y.index)) };
  }
  // The UI half of a handover. Screens are the specs joined (by component name) to the in-scope UI-tagged elements, or to every UI
  // element for a whole freeze. A UI element is the element or one inside a UI-tagged element (Ui.isUiTagged, as the gate judges it). A spec that is not bound, or has no approved previews, refuses the freeze (the gate says so first).
  // `ui`: {specs: [{path, text}], pack: {components, templates}, pin: {name, hash} | null, previews: [{screen, approved_ts, files}],
  // holdouts: {screen: sha256 of ui/holdout/<screen>.json}}. `holdoutCases` come from acceptanceCopies. Returns the text copies
  // (inside the id), ui.json (derived), the preview entries for the id and the binary copies, or null when no screen is in scope.
  function handoverUi({ model, ui, inScope = null, holdoutCases = [] }) {
    if (!ui) return null;
    const uiNames = new Set([...model.elements.values()].filter(e => UI.isUiTagged(e, x => (x.parent ? model.elements.get(x.parent) : null)) && (!inScope || inScope.includes(e.name))).map(e => e.name));
    const pack = UI.readPack(ui.pack || { components: [], templates: [] }, null);
    // A new-style overlay (a popup: host without state) has no model element of its own: it is in scope when the page that hosts it is.
    const parsedSpecs = [];
    for (const f of ui.specs || []) { try { const o = JSON.parse(f.text); if (o && typeof o === 'object') parsedSpecs.push(o); } catch { /* refused in the loop below */ } }
    // Where each popup's file goes (ui.layout is the designc.json setting, passed by the app; absent or false writes none). Worked out from every spec, not only those in scope.
    const lay = (UL.planFor(model, parsedSpecs, !!ui.layout) || { popups: {} }).popups;
    const popupInScope = spec => SG.isNewOverlay(spec) && parsedSpecs.some(h => h.screen === spec.host.screen && !SG.isNewOverlay(h) && uiNames.has(UI.elementOf(h)));
    const screens = [], copies = [], seen = new Set(), plannedNames = new Set();
    const add = f => { if (!seen.has(f.path)) { seen.add(f.path); copies.push({ path: f.path, text: f.text }); } };
    for (const f of [...(ui.specs || [])].sort((x, y) => (x.path < y.path ? -1 : 1))) {
      let spec; try { spec = JSON.parse(f.text); } catch { throw new Error(`handover refused: ${f.path} does not parse as JSON`); }
      if (!spec || typeof spec !== 'object' || !(uiNames.has(UI.elementOf(spec)) || popupInScope(spec))) continue;
      const screen = spec.screen, what = SG.isNewOverlay(spec) ? `screen ${screen} (a popup of ${spec.host.screen})` : `screen ${screen}`;
      if (spec.status !== 'bound') throw new Error(`handover refused: ${what} is not bound (${f.path})`);
      const prev = (ui.previews || []).find(p => p.screen === screen);
      if (!prev || !prev.files || !Object.keys(prev.files).length) throw new Error(`handover refused: ${what} has no approved previews`);
      const tpl = pack.templates.get(spec.template);
      if (!tpl) throw new Error(`handover refused: ${what} uses template ${spec.template}, which is not in ui/pack/templates/`);
      const names = [...new Set(Object.values(spec.slots && typeof spec.slots === 'object' ? spec.slots : {}).flatMap(list => (Array.isArray(list) ? list : []).map(x => x && x.component).filter(Boolean)))].sort();
      const comps = names.map(n => {
        const c = pack.components.get(n);
        if (!c) throw new Error(`handover refused: ${what} places ${n}, which is not in ui/pack/components/`);
        const text = (ui.pack.components.find(x => x.path === c.file) || {}).text;
        if (UI.isPlanned({ text })) plannedNames.add(n);
        return { name: n, path: c.file, text };
      });
      const tplText = ui.pack.templates.find(x => x.path === tpl.file).text;
      // A modal popup: the manifests that provide modal travel too, though no slot places them (else the build would call them uncatalogued).
      // All of them, in name order: their useWhen/avoidWhen guides the choice. A template that provides it is already copied.
      const mods = UM.isModal(spec) ? UM.providers([...pack.components.values()].map(c => c.m)).map(m => pack.components.get(m.name)) : [];
      const modal = mods.map(c => { const text = (ui.pack.components.find(x => x.path === c.file) || {}).text; if (UI.isPlanned({ text })) plannedNames.add(c.m.name); return { name: c.m.name, path: c.file, text }; });
      add(f); add({ path: tpl.file, text: tplText }); comps.forEach(add); modal.forEach(add);
      const hold = ui.holdouts && ui.holdouts[screen];
      screens.push({
        screen,
        spec: { path: f.path, sha256: UI.sha256(f.text) },
        template: { path: tpl.file, sha256: UI.sha256(tplText) },
        components: comps.map(c => ({ name: c.name, path: c.path, sha256: UI.sha256(c.text), ...(UI.isPlanned({ text: c.text }) ? { status: 'planned' } : {}) })),
        ...(modal.length ? { modal: { components: modal.map(c => ({ name: c.name, path: c.path, sha256: UI.sha256(c.text), ...(UI.isPlanned({ text: c.text }) ? { status: 'planned' } : {}) })) } } : {}),
        previews: { approved_ts: prev.approved_ts == null ? null : prev.approved_ts, files: Object.fromEntries(Object.keys(prev.files).sort().map(k => [k, prev.files[k]])) },
        machine: null,
        paths: null,
        _spec: spec,
        holdout: hold ? { path: `ui/holdout/${screen}.json`, sha256: hold } : null,
        holdout_cases: holdoutCases.filter(h => h.element != null && UI.specOf(spec, resolveElementName(model, h.element))).map(h => ({ criterion: h.criterion, case: h.index, state: h.state, sha256: h.sha256 })),
        _hold: hold || null,
        _component: spec.component, _element: spec.element,
      });
    }
    if (!screens.length) return null;
    // A page with new-style overlays (host without state) gets one combined machine; the overlay screens get none of their own.
    const specsHere = screens.map(x => x._spec);
    for (const sc of screens) {
      const spec = sc._spec;
      if (SG.isNewOverlay(spec)) { delete sc.machine; delete sc.paths; if (lay[sc.screen]) sc.layout = lay[sc.screen]; }
      else {
        const ovs = SG.overlaysOf(specsHere, spec.screen);
        sc.machine = SG.toXState(spec, { overlays: ovs });
        sc.paths = SG.paths(spec, { overlays: ovs });
        if (ovs.length) sc.overlays = ovs.map(o => o.screen);
      }
      delete sc._spec;
    }
    const idEntries = [];
    for (const s of screens) {
      for (const [rel, h] of Object.entries(s.previews.files)) idEntries.push(`preview\0${s.screen}/${rel}\0${h}`);
      if (s._hold) idEntries.push(`holdout\0${s.screen}\0${s._hold}`);
      if (s.layout) idEntries.push(`layout\0${s.screen}\0${s.layout.file}\0${s.layout.shared}`);
      for (const h of s.holdout_cases) idEntries.push(`holdout_case\0${h.criterion}\0${h.case}\0${h.sha256}`);
    }
    const components = screens.map(s => ({ screen: s.screen, component: s._component, ...(s._element ? { element: s._element } : {}) }));
    screens.forEach(s => { delete s._hold; delete s._component; delete s._element; });
    screens.forEach((s, i) => { if (components[i].element) s.element = components[i].element; });
    const doc = { schema: 'designc.handover.ui/1', pack: ui.pin ? { name: ui.pin.name, hash: ui.pin.hash } : null, screens };
    const binary = screens.flatMap(s => Object.entries(s.previews.files).map(([rel, sha256]) => ({ from: `ui/previews/${s.screen}/${rel}`, rel: `ui/previews/${s.screen}/${rel}`, sha256 })));
    return { copies, json: { path: 'ui.json', text: JSON.stringify(doc, null, 2) + '\n' }, idEntries, binary, screens: screens.map(s => s.screen), components, planned: [...plannedNames].sort() };
  }
  const resolveElementName = (model, ref) => { const el = resolveElement(model, ref); return el ? el.name : null; };

  // BUILD.md: the brief any coding agent reads to build from a handover, whichever pipeline (or none) picks it up.
  // Derived from what the handover holds, so it points at the copied files rather than restating them. It names no
  // pipeline, no time and no person, so the same content always gives the same text.
  // focus: the element names the requirements and bound decisions name (a whole handover only); they become "Build these"
  // and every other code area is context the agent may write only when the change needs it.
  function buildBrief({ id, elements, item, focus, requirements, decisions, scenarios, evals, acceptance, tokens, specs, domain = null, references = [], ui = null, tests = null, scenarioTests = null, dependencies = false, relationships, events, invariants = null, landings = [], evidence = [], features = false }) {
    const code = s => '`' + s + '`';
    const list = (xs, f = code) => xs.map(x => `- ${f(x)}`).join('\n');
    const coded = e => e.code && e.code.length;
    const wanted = new Set(item ? [] : (focus || []));
    const focused = elements.elements.filter(e => wanted.has(e.name));
    const targets = item ? elements.elements.filter(e => coded(e) && e.in_scope) : elements.elements.filter(coded);
    const line = e => `- ${code(e.id)} (${e.kind}${e.risk ? `, risk ${e.risk}` : ''}): ${coded(e) ? e.code.map(code).join(', ') : 'no code area, so ask the designer where it lives before writing'}`;
    const out = [`# Build brief: ${id}`, '',
      'Generated by designc when this handover was frozen. Do not edit it, or anything else in this folder: a frozen handover never changes.',
      'This folder is the specification. Build from these copies, not from the registry\'s live files, which may have moved on.', ''];
    if (evidence.length) {
      const key = k => String(k).replace(/[`\r\n]+/g, ' ');
      out.push("## What's wrong", '');
      for (const e of evidence) {
        if (e.kind === 'parity') {
          if (e.report === 'missing') out.push(`- Parity scenario ${code(e.scenario)}, step ${e.step}: no report is recorded for that scenario, so reproduce it before changing code.`);
          else if (!e.findings.length) out.push(`- Parity scenario ${code(e.scenario)}, step ${e.step}: the latest report shows no failure at step ${e.step}, so check it still fails before changing code.`);
          else {
            out.push(`- Parity scenario ${code(e.scenario)}, step ${e.step} (status ${e.status || 'unknown'}), ${e.counts.fail} failing: ${Object.entries(e.counts.by_kind).map(([k, n]) => `${k} ${n}`).join(', ')}.`);
            for (const f of e.findings) out.push(`  - ${f.kind} at ${code(key(f.key))}${f.msg ? `: ${f.msg}` : ''}`);
          }
        } else if (e.kind === 'jira') {
          out.push(e.title == null && e.type == null && e.link == null ? `- Jira ${e.key}: only the key is known (no inbox entry for it).` : `- Jira ${e.key}${e.type ? `, ${e.type}` : ''}${e.title != null ? `, ${JSON.stringify(e.title)}` : ''}${e.link ? `, ${e.link}` : ''}`);
        } else if (e.kind === 'escape') out.push(`- Escape ${code(e.id)}: it is recorded in the ledger.`);
        else if (e.kind === 'bug') out.push(`- Bug: ${JSON.stringify(e.summary)}${e.expected ? `. Expected: ${JSON.stringify(e.expected)}` : ''}${e.actual ? `. Actual: ${JSON.stringify(e.actual)}` : ''}. Reproduce it first; then make the fix and a test that fails without it.`);
      }
      out.push('', `${code('evidence.json')} holds this. It names kinds and keys, never values: reproduce the problem on the apps (or read the issue) rather than guessing from it. The work is done when the item's ${code('done_when')} passes.`, '');
    }
    out.push('## What to build', '');
    const itemReqs = item ? [].concat(item.requirement) : [];
    if (item && item._change) out.push(`Change ${code(item.id)}, ${item.units.length} units in build order: ${item.units.map(u => `${code(u.id)} (${u.kind})`).join(', ')}. Build them in that order; each unit's elements and touches are in ${code('handover.yaml')}. Only the elements in scope below; the rest of the model is context.`, '');
    else if (item) out.push(`Work item ${code(item.id)}, ${itemReqs.length === 1 ? 'requirement' : 'requirements'} ${itemReqs.map(code).join(', ')}. Only the elements in scope below; the rest of the model is context.`, '');
    else if (requirements.length) out.push(`Requirements: ${requirements.map(code).join(', ')} (copies under ${code('requirements/')}).`, '');
    if (focused.length) {
      const context = targets.filter(e => !focused.includes(e));
      out.push('### Build these', '', 'The elements the requirements and decisions name.', '', ...focused.map(line));
      if (context.length) out.push('', '### Context', '', 'You may write these code areas only where the change above needs it.', '', ...context.map(line));
    } else if (targets.length) out.push(item ? 'Build these:' : 'Code areas you may write:', '', ...targets.map(line));
    else out.push('No element declares a code area (`d.code`), so there is no safe place to write. Stop and ask the designer where this code lives.');
    if (tests && tests.unmapped.length) out.push('', `No existing test covers: ${tests.unmapped.map(u => u.element).join(', ')}; the tests you write are its only cover. ${code('tests.json')} lists, per element, the tests to turn green and the existing ones that must stay green.`);
    else if (tests) out.push('', `${code('tests.json')} lists, per element, the tests to turn green and the existing ones that must stay green.`);
    out.push('', `${code('elements.json')} resolves every element, its code area and relationships by id; ${code('model/')} holds the design itself.`, '');
    if (landings.length) {
      out.push('', '## Where it lands', '');
      for (const l of landings) {
        const r = l.record, p = r.principle || {};
        out.push(l.item ? `### Work item ${code(l.item)}` : `### ${code(l.requirement)}`, '');
        out.push(r.entry ? `Entry: ${r.entry.kind} ${code(r.entry.node)}` : 'Entry: none named', '');
        if ((r.path || []).length) out.push('Path:', '', ...r.path.map(s => `- ${s.stage}: ${s.node}`), '');
        if ((r.changes || []).length) out.push('Changes:', '', ...r.changes.map(c => `- ${c.node}: ${c.what}${c.requirement ? ` (for ${c.requirement})` : ''}`), '');
        out.push(`Principle: ${p.prop ? `${code(p.prop)} on ${code(p.element)}` : p.decision ? `decision ${code(p.decision)}` : `none: ${p.why || p.none || 'not stated'}`}`, '');
        const e = l.effects;
        out.push(e ? `Effects: ${e.callers} callers, ${e.readers} readers, ${e.consumers} consumers, ${e.unknown} unknown` : 'Effects: not recorded', '');
      }
      out.push(`The designer approved ${landings.length === 1 ? 'this landing' : 'these landings'}; ${code('landing.json')} holds ${landings.length === 1 ? 'it' : 'them'}. The nodes are code-map nodes: they say where inside the code areas above the change goes and never widen them. A node outside those areas, or code that disagrees with the path, means stop and ask the designer.`, '');
    }
    out.push('## Rules', '',
      '1. Write only inside the code areas listed above. Each file belongs to one element.',
      `2. Never write ${(elements.reserved || ['tests/acceptance/**']).map(code).join(', ')}: designc generates those specs and they are how the work is judged.`,
      '3. Do not change the design. If it is wrong or incomplete, stop and say what you need decided; a design change is a new handover.',
      '4. Honour every decision below. Its checks are commands run from the registry folder.');
    let n = 4;
    if (domain) out.push(`${++n}. ${code('domain.json')} says which element owns which aggregate; ${code('domain/')} holds the team's domain model. Honour its aggregates, invariants and event payloads, and do not edit it.`);
    if (references.length) out.push(`${++n}. Read-only references: ${references.map(r => `${code(r.key)} (${r.kind}${r.map ? `, code map ${code(r.map)}` : ''})`).join(', ')}. Whoever started this build gives you where each one lives. Read them to learn what correct behaviour is; never write them, and do not copy their code into the areas above where the requirements say otherwise.${references.some(r => r.kind === 'data') ? ` ${references.filter(r => r.kind === 'data').map(r => code(r.key)).join(', ')} ${references.filter(r => r.kind === 'data').length === 1 ? 'is a data source' : 'are data sources'} owned by another team: the tables in ${references.filter(r => r.kind === 'data').length === 1 ? 'its' : 'their'} map exist there and may be read, but this repo cannot change them.` : ''}`);
    const planned = ui && ui.planned && ui.planned.length ? ui.planned : [];
    if (planned.length) out.push(`${++n}. Build these components first, before any screen that places them: ${planned.map(code).join(', ')}. Each is listed in ${code('ui.json')} with status ${code('planned')}: its manifest under ${code('ui/pack/components/')} is a draft (name, the props and states the mockup used). Make the real component, then replace the draft with its real manifest. A component still planned when the build is proven is an error.`);
    if (ui) out.push(`${++n}. ${code('ui.json')} lists the screens, each with its spec under ${code('ui/specs/')} and the approved previews under ${code('ui/previews/')}. Build each screen from its spec: one library component per placement, ${code('data-ui-id')} first, no inline styles or raw values. Do not edit the spec, the pack files or the previews.`);
    if (scenarioTests && scenarioTests.copies.length) out.push(`${++n}. ${code('scenarios.json')} lists the scenario tests designc generated from the bound test scenarios. Never edit ${code('ui-contract/tests/*.scenarios.page.test.tsx')}: they are how the screen's requests are judged.`);
    if (dependencies) out.push(`${++n}. ${code('dependencies.json')} lists, per element, the other elements its code may depend on (from the design's relationships). Do not add a project reference, namespace use or import between two elements it does not allow: that needs a relationship in the design, which is a new handover.`);
    n = relationshipsRule(out, n, relationships, code);
    n = HE.rule(out, n, events, code);
    if (invariants) out.push(`${++n}. ${code('invariants.json')} lists the design's taste rules (${invariants.invariants.map(i => `${i.id} ${i.severity}`).join(', ')}). Each says why it exists and what to do instead. A new breach of a hard rule fails the gate; a soft one is advice.`);
    if (scenarioTests && scenarioTests.hasApi) out.push(`${++n}. ${code('scenarios.json')} ${code('api')} lists example rows: ${code('given')} rows are seeded, the operation is called, ${code('then')} rows are expected after it (only the listed fields). The Factory generates API tests from them. Never edit those tests; implement the repo's seed/query adapter once.`);
    if (features) out.push(`${++n}. ${code('features/')} lists the user journeys that prove the work; do not edit them.`);
    out.push('');
    if (decisions.length) out.push('## Decisions', '', list(decisions.map(f => f.path)), '');
    out.push('## Done means', '');
    const done = [];
    if (specs.files.length) done.push(`These acceptance specs pass:\n${list(specs.files.map(f => f.path)).replace(/^/gm, '  ')}`);
    if (specs.loop && specs.loop.length) done.push(`While building, run these (in scope plus what depends on it):\n${list(specs.loop).replace(/^/gm, '  ')}`);
    if (decisions.length) done.push('Every check of every decision above passes.');
    if (scenarios.length) done.push(`The fitness functions of ${scenarios.map(f => code(f.path)).join(', ')} pass.`);
    if (evals.length) done.push(`The evals in ${evals.map(f => code(f.path)).join(', ')} meet their thresholds.`);
    if (acceptance.length) done.push(`The acceptance criteria in ${code('acceptance/')} hold for every state they list.`);
    if (ui) done.push(`The ${code('ui:')} check passes for each screen (${ui.screens.join(', ')}) against the approved previews.`);
    if (tokens) done.push(`UI uses the design tokens in ${code(tokens.path)}.`);
    done.push('The change is merged to main. designc judges done from git and the checks, not from a report that the work is finished.');
    out.push(done.map(d => `- ${d}`).join('\n'), '',
      '## Reporting back (optional)', '',
      'If your pipeline can append to the registry ledger, follow designc\'s pipeline contract (docs/pipeline-contract.md in the designc repository) and name elements by their elements.json id. Nothing is required: without it designc still judges the result from git.', '');
    return out.join('\n');
  }

  // A frozen handover is a folder: handovers/<yyyymmdd>-<hash8>/ holding handover.yaml and verbatim copies
  // of the model, requirements, bound decisions, evals, scenarios, behaviour (.p) and vocabulary it was frozen from. The
  // hash part comes from the copied content only, so identical content gives an identical id on any day.
  // elements.json (handoverElements) is derived from that content: listed and hashed, but not in the id.
  // Pure: the caller reads the files and writes the result.
  // The packs a handover carries: those that define an aggregate owned by a touched element (an item's scope, the
  // focus, or every owner when there is no focus). Copies sit inside the id hash; domain.json is derived and outside it.
  // owners[].element is the elements.json id. null when no touched element owns anything a pack defines.
  function handoverDomain(modelText, packs, { item, focus }, elementsDoc) {
    if (!packs || !packs.length) return null;
    const m = parseSrc(modelText), read_ = packs.map(p => DM.read(p.text, p.load || undefined, p.key)).filter(r => r.pack).map(r => r.pack);
    const wanted = item ? new Set(item.elements || []) : (focus && focus.length ? new Set(focus) : null);
    const ids = new Map(elementsDoc.elements.map(e => [e.name, e.id]));
    const owners = [], keys = new Set();
    for (const o of domainOwners(m)) {
      if (wanted && !wanted.has(o.name)) continue;
      const owns = [];
      for (const entry of o.owns) { const q = DM.qualify(entry, read_); if (!q.error) { owns.push(q.id); keys.add(q.id.split('/')[0]); } }
      if (owns.length && ids.has(o.name)) owners.push({ element: ids.get(o.name), owns });
    }
    const used = packs.filter(p => keys.has(p.key)).sort((a, b) => (a.key < b.key ? -1 : 1));
    if (!used.length) return null;
    const copies = used.map(p => ({ path: `domain/${p.key}.yaml`, text: p.text }));
    owners.sort((a, b) => (a.element < b.element ? -1 : 1));
    const doc = { schema: 'designc.handover.domain/1', packs: copies.map((c, i) => ({ key: used[i].key, path: c.path, hash: hash16(c.text) })), owners };
    return { copies, json: { path: 'domain.json', text: JSON.stringify(doc, null, 2) + '\n' } };
  }
  // The risk and data class the frozen requirements declare (jira-mapping.yaml writes them into the requirement file), so S2's
  // router can prefer them over its own guess. Highest risk wins, first data class wins; unknown risk values are dropped.
  const RISK_ORDER = ['low', 'medium', 'high', 'critical'];
  function requirementProfile(requirements) {
    const field = (f, key) => { const m = new RegExp(`^${key}:\\s*["']?([^"'\\n#]+?)["']?\\s*(#.*)?$`, 'm').exec(f.text); return m ? m[1].trim().toLowerCase() : null; };
    let risk = null, dataClass = null;
    for (const f of requirements) {
      const r = field(f, 'risk');
      if (RISK_ORDER.includes(r) && (risk == null || RISK_ORDER.indexOf(r) > RISK_ORDER.indexOf(risk))) risk = r;
      const d = field(f, 'data_class');
      if (d && dataClass == null) dataClass = d;
    }
    return { risk, dataClass };
  }


  // B3: the generated scenario tests (docs/handover-scenarios.schema.json, designc.handover.scenarios/1). Each bound structured test
  // scenario of a requirement in the handover, with an operation and examples, on a screen the handover's UI part carries, compiles
  // (TestScenarios.compile) to request tests in ui-contract/tests/<screen>.scenarios.page.test.tsx. Anything else is listed in `skipped`
  // with its reason. A scenario that cannot compile is a refusal. Files are verbatim copies (inside the id); scenarios.json is derived.
  // Pure. files: [{path, text}] of test-scenarios/*.yaml; null when there is nothing to say.
  function handoverScenarioTests({ files, requirementIds, uiPart, specs, apiContracts, packs = [] }) {
    const TS = typeof TestScenarios !== 'undefined' ? TestScenarios : require('./test-scenarios.js');
    const Rec = typeof Records !== 'undefined' ? Records : require('./records.js');
    const yamlLoad = typeof jsyaml !== 'undefined' ? jsyaml.load : require('js-yaml').load;
    const ops = { files: Object.fromEntries((apiContracts || []).map(f => [f.path, f.text])), yamlLoad };
    const serverOf = file => { try { const d = yamlLoad(ops.files[file]); const s = d && Array.isArray(d.servers) && d.servers[0]; return s && typeof s.url === 'string' ? s.url : undefined; } catch { return undefined; } };
    const operations = id => { const o = Core.resolveOperation(ops, id); return o ? { method: o.method, path: o.path, server: serverOf(o.file) } : null; };
    const uiScreens = new Set(uiPart ? uiPart.screens : []);
    const byScreen = new Map(), skipped = [];
    for (const f of [...(files || [])].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
      let rec; try { rec = yamlLoad(f.text); } catch { throw new Error(`handover refused: ${f.path} does not parse as YAML`); }
      if (!rec || typeof rec !== 'object' || !Rec.isStructuredScenario(rec) || !requirementIds.includes(String(rec.requirement))) continue;
      const skip = reason => skipped.push({ scenario: rec.id, reason });
      if (rec.status !== 'bound') { skip(`${rec.status === 'minted' ? 'minted' : 'not bound'}: a person binds it before a test is generated`); continue; }
      const noEffect = rec.effect == null && TS.hasShowStep(rec);
      if (!noEffect && (!rec.effect || typeof rec.effect.operation !== 'string')) { skip('no operation: effect.operation names the request the test waits for'); continue; }
      if (!Array.isArray(rec.examples) || !rec.examples.length) { skip('no examples: a test needs at least one'); continue; }
      const screen = TS.renderScreen(rec, specs);
      if (screen == null) { skip(`no ui spec for ${rec.screen}`); continue; }
      if (!uiScreens.has(screen)) { skip(`screen ${screen} is not among the handover's UI screens`); continue; }
      const c = TS.compile({ scenario: rec, specs, operations, path: f.path });
      if (!byScreen.has(screen)) byScreen.set(screen, []);
      byScreen.get(screen).push({ ...c, sha256: UI.sha256(f.text), ...(noEffect ? {} : { operation: { id: rec.effect.operation, ...(({ method, path }) => ({ method, path }))(operations(rec.effect.operation)) } }), examples: rec.examples.map((e, i) => ({ index: i + 1, title: e && typeof e.title === 'string' ? e.title : `example ${i + 1}` })) });
    }
    // C4: example rows. A separate pass over the same records; the B3 loop above and its skips are untouched.
    const api = [], used = new Map();
    const sortedFiles = [...(files || [])].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const hasRows = ex => ex && typeof ex === 'object' && (ex.given != null || ex.then != null);
    for (const f of sortedFiles) {
      let rec; try { rec = yamlLoad(f.text); } catch { continue; }
      if (!rec || typeof rec !== 'object' || !Rec.isStructuredScenario(rec) || !requirementIds.includes(String(rec.requirement))) continue;
      if (rec.status !== 'bound' || !rec.effect || !Array.isArray(rec.examples) || !rec.examples.some(hasRows)) continue;
      const bad = m => new Error(`handover refused: scenario ${rec.id}: ${m}`);
      const errs = Rec.validate('test_scenario', rec);
      if (errs.length) throw bad(errs[0]);
      const entities = Core.packAggregates(packs);
      const rp = TS.rowProblems(rec, entities);
      if (rp.length) throw bad(rp[0].message);
      const op = operations(rec.effect.operation);
      if (!op) throw bad(`operation ${rec.effect.operation} is not in a pinned OpenAPI file`);
      const qp = TS.requestProblems(rec, Core.operationInputs(ops, rec.effect.operation));
      if (qp.length) throw bad(qp[0].message);
      const qualify = rows => {
        const o = {};
        for (const [name, list] of Object.entries(rows || {})) {
          const e = Core.resolveEntity(entities, name).entity, k = `${e.pack}/${e.name}`;
          used.set(k, e); o[k] = [...(o[k] || []), ...list];
        }
        return Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
      };
      api.push({ id: rec.id, path: f.path, sha256: UI.sha256(f.text), operation: { id: rec.effect.operation, method: op.method, path: op.path },
        examples: rec.examples.map((e, i) => ({ index: i + 1, title: e && typeof e.title === 'string' ? e.title : `example ${i + 1}`, given: qualify(e && e.given), then: qualify(e && e.then), ...(TS.requestOf(rec, i) ? { request: TS.requestOf(rec, i) } : {}) })) });
    }
    api.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (!byScreen.size && !skipped.length && !api.length) return null;
    const copies = [], docScreens = [], idEntries = [];
    for (const screen of [...byScreen.keys()].sort()) {
      const list = byScreen.get(screen).sort((a, b) => (a.id < b.id ? -1 : 1));
      const test = { path: `ui-contract/tests/${screen}.scenarios.page.test.tsx`, text: TS.testFile(screen, list) };
      copies.push(test);
      docScreens.push({ screen, component: list[0].component, test: { path: test.path, sha256: UI.sha256(test.text) },
        scenarios: list.map(c => ({ id: c.id, path: c.path, sha256: c.sha256, ...(c.operation ? { operation: c.operation } : {}), examples: c.examples })) });
      for (const c of list) idEntries.push(`scenario_test\0${c.path}\0${c.sha256}`);
    }
    skipped.sort((a, b) => (a.scenario < b.scenario ? -1 : a.scenario > b.scenario ? 1 : 0));
    let doc = { schema: 'designc.handover.scenarios/1', screens: docScreens, skipped };
    if (api.length) {
      const DM = typeof Domain !== 'undefined' ? Domain : require('./domain.js');
      const texts = new Map();
      for (const p of packs || []) { const r = DM.read(p.text, p.load, p.key); if (!r.error && r.pack) texts.set(r.pack.id || p.key, p.text); }
      const entities = [...used.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([id, e]) => ({ id, pack: e.pack, name: e.name, version: e.version, fields: e.fields }));
      doc = { ...doc, schema: api.some(a => a.examples.some(e => e.request)) ? 'designc.handover.scenarios/3' : 'designc.handover.scenarios/2', api, entities };
      for (const a of api) idEntries.push(`scenario_api\0${a.path}\0${a.sha256}`);
      for (const pk of [...new Set(entities.map(e => e.pack))].sort()) idEntries.push(`scenario_entity\0${pk}\0${hash16(texts.get(pk))}`);
    }
    return { copies, json: { path: 'scenarios.json', text: JSON.stringify(doc, null, 2) + '\n' }, idEntries, paths: copies.map(c => c.path), hasApi: api.length > 0 };
  }

  // A work item's evidence, cut down to kinds, keys and counts (S7): the one place that decides what of a parity report or a Jira entry
  // travels. Anything not copied here (values, names, reasons, shots, elements, commit, labels, description...) cannot reach the handover.
  function handoverEvidence(entries) {
    const out = [];
    for (const e of Array.isArray(entries) ? entries : []) {
      if (!e || typeof e !== 'object') continue;
      if (e.parity != null) {
        const rep = e.report && e.report.result && Array.isArray(e.report.result.steps) ? e.report.result : null;
        const st = rep ? rep.steps.find(x => x && x.n === e.step) : null;
        const fails = st && Array.isArray(st.findings) ? st.findings.filter(f => f && f.severity === 'fail') : [];
        const by_kind = {};
        for (const f of fails) by_kind[f.kind] = (by_kind[f.kind] || 0) + 1;
        out.push({ kind: 'parity', scenario: String(e.parity), step: e.step, report: rep ? 'recorded' : 'missing', status: st && st.status != null ? String(st.status) : null,
          counts: { fail: fails.length, by_kind }, findings: fails.map(f => ({ kind: f.kind, key: f.key, ...(f.kind === 'shape' && typeof f.msg === 'string' ? { msg: f.msg } : {}) })) });
      } else if (e.jira != null) {
        const i = e.inbox && typeof e.inbox === 'object' ? e.inbox : null, str = v => (typeof v === 'string' ? v : null);
        out.push({ kind: 'jira', key: String(e.jira), title: i ? str(i.title) : null, type: i && i.jira && typeof i.jira === 'object' ? str(i.jira.type) : null, link: i ? str(i.link) : null });
      } else if (e.escape != null) out.push({ kind: 'escape', id: String(e.escape) });
      // A bug in the reporter's own words (no Jira issue): one line, and what was expected and what happened, when given.
      else if (e.bug != null) { const t = v => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null); out.push({ kind: 'bug', summary: String(e.bug).trim().replace(/\s+/g, ' '), expected: t(e.expected), actual: t(e.actual) }); }
    }
    return out;
  }

  // Feature files (features/*.yaml, docs/feature-map-contract.md) travel byte for byte under features/<file>. Selection: with a work item,
  // a feature is frozen when ANY of: (a) one of its `elements` (id or name) is an element of this handover, (b) one of its `requirements`
  // is a requirement this handover carries, (c) one of its `screens` is a ui spec this handover freezes. A whole-registry freeze takes
  // every file, parseable or not. FM00x problems never block. Each screen of a frozen feature must have its spec in the handover: the ui
  // part's own copy when it has one, else the spec file is copied under the same ui/specs/ path (the ui part's rules, which need an
  // approved preview and a bound spec, are not widened); a screen with no spec in the registry is a note. Pure.
  function handoverFeatures({ files, item, elementsDoc, requirementIds, uiPart, specs }) {
    const none = { copies: [], paths: [], notes: [] };
    if (!files || !files.length) return none;
    const FM = typeof FeatureMap !== 'undefined' ? FeatureMap : require('./featuremap.js');
    const yamlLoad = typeof jsyaml !== 'undefined' ? jsyaml.load : require('js-yaml').load;
    const names = new Set(elementsDoc.elements.filter(e => e.in_scope === undefined || e.in_scope).flatMap(e => [e.id, e.name]));
    const reqs = new Set(requirementIds), uiScreens = new Set(uiPart ? uiPart.screens : []);
    const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string').map(x => x.trim()) : []);
    const have = new Map((specs || []).map(f => [f.path, f]));
    const inUi = new Set(uiPart ? uiPart.copies.map(c => c.path) : []);
    const copies = [], notes = [], seen = new Set();
    for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
      const { record } = FM.parseFile(f.path, f.text, yamlLoad);
      const screens = record ? strs(record.screens) : [];
      if (item && !(record && (strs(record.elements).some(x => names.has(x)) || strs(record.requirements).some(x => reqs.has(x)) || screens.some(x => uiScreens.has(x))))) continue;
      copies.push({ path: 'features/' + f.path.split('/').pop(), text: f.text });
      for (const s of screens) {
        const sp = `ui/specs/${s}.json`;
        if (inUi.has(sp) || seen.has(sp)) continue;
        seen.add(sp);
        if (have.has(sp)) copies.push({ path: sp, text: have.get(sp).text });
        else notes.push(`Feature ${record.id || f.path} names screen ${s}, which has no spec in ui/specs/, so the handover carries none.`);
      }
    }
    return { copies, paths: copies.filter(c => c.path.startsWith('features/')).map(c => c.path).sort(), notes };
  }

  // The units of a change as the manifest carries them (contract: docs/handover-manifest.schema.json), sorted by order. Refuses a unit
  // that names no id or a kind other than requirement | item, so a bad caller never writes a manifest Factory cannot read.
  function manifestUnits(units) {
    if (!Array.isArray(units) || !units.length) throw new Error('handover refused: a change handover needs at least one unit.');
    const strs = v => [...new Set((Array.isArray(v) ? v : []).map(x => String(x)))];
    return units.map((u, i) => {
      if (!u || u.id == null || !['requirement', 'item'].includes(u.kind)) throw new Error(`handover refused: unit ${i + 1} must have an id and a kind of requirement or item.`);
      const elements = strs(u.elements);
      return { id: String(u.id), kind: u.kind, order: Number.isInteger(u.order) ? u.order : i + 1, ...(u.jira ? { jira: String(u.jira) } : {}), requirements: strs(u.requirements), elements, in_scope: u.in_scope ? strs(u.in_scope) : elements, touches: strs(u.touches) };
    }).sort((a, b) => a.order - b.order);
  }
  function manifestYaml(changeId, units) {
    const q = JSON.stringify;
    return `change: ${q(changeId)}\nunits:\n${units.map(u => `  - id: ${q(u.id)}\n    kind: ${u.kind}\n    order: ${u.order}\n${u.jira ? `    jira: ${q(u.jira)}\n` : ''}    requirements: ${q(u.requirements)}\n    elements: ${q(u.elements)}\n    in_scope: ${q(u.in_scope)}\n    touches: ${q(u.touches)}\n`).join('')}`;
  }

  function handoverPlan({ reuseId = null, date, now, by, model, requirements = [], decisions = [], behaviour: behaviourIn = [], vocabulary = [], evals = [], scenarios = [], acceptance: acceptanceIn = [], tokens = null, specs = { files: [], loop: null }, forecast = null, item: itemIn = null, change = null, units = null, focus = [], domain = [], references = [], referenceMaps = {}, contracts = null, apiContracts: apiIn = [], ui: uiIn = null, uiRequired = false, criteria = null, yamlDump = null, facts = null, testScenarios = [], landings = [], evidence = [], features = [], gaps = [], pobserveExclude = [], invariants = null }) {
    // A change (C5): N units as one handover. The whole is cut like an item whose scope is the union of the units' (so the model, requirements,
    // evals... are filtered once), and the manifest names each unit. `work_item` stays for one-item freezes only; a one-item freeze never passes `change`.
    const changeId = change ? String(change && change.id != null ? change.id : change) : null;
    const unitList = changeId ? manifestUnits(units) : [];
    const uniqS = a => [...new Set(a.map(String))];
    const item = changeId ? { id: changeId, _change: true, units: unitList, requirement: uniqS(unitList.flatMap(u => u.requirements)), elements: uniqS(unitList.flatMap(u => u.in_scope)) } : itemIn;
    const apiContracts = apiIn || [];
    // behaviour may carry *.pproj too (the P projects of Slice 2); only the .p files feed the elements doc, and a project is copied only when a handed-over criterion runs through it.
    const behaviour = behaviourIn.filter(f => !/\.pproj$/.test(f.path)), projects = behaviourIn.filter(f => /\.pproj$/.test(f.path));
    let acceptance = acceptanceIn;
    // A reference is a name and a kind, never a path: paths are machine-local, and they must not change the id of a handover.
    // referenceMaps is {key: RefMap.summary(doc)} for the references that have a code map; the caller reads the disk, core only serialises.
    // A reference with a map also names it (`map`) and freezes it as references/<key>.map.json (sorted keys, so input key order never matters).
    const sortedDeep = v => (Array.isArray(v) ? v.map(sortedDeep) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortedDeep(v[k])])) : v);
    const refMapFiles = [], notes = [];
    const refs = references.map(r => {
      const m = referenceMaps && Object.prototype.hasOwnProperty.call(referenceMaps, r.key) ? referenceMaps[r.key] : null;
      if (!m) { notes.push(`Reference ${r.key} has no code map, so the handover carries none for it. Press Extract ${r.key} code map first to include it.`); return { key: r.key, kind: r.kind }; }
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(r.key) || r.key.includes('..')) throw new Error(`handover refused: reference key ${JSON.stringify(r.key)} is not a plain name, so its code map cannot be a file.`);
      const path = `references/${r.key}.map.json`;
      refMapFiles.push({ path, text: JSON.stringify(sortedDeep(m), null, 2) + '\n' });
      return { key: r.key, kind: r.kind, map: path };
    }).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    // `model.files` is {path: text} for the model folder; a model with `!include` freezes each included file at its own path.
    const src = { text: model.text, path: model.path, resolve: p => (model.files || {})[p] ?? null };
    const parsedModel = parseSrc(src);
    const includes = parsedModel.sources.slice(1);
    const elementsDoc = handoverElements(src, behaviour, item ? item.elements : null, { apiContracts: apiIn || [], packs: domain || [] }, gaps);
    // L6b: the build cannot succeed where an in-scope container or component has no code area, own or inherited from its container
    // (elementsDoc carries the inherited one), so an item handover is refused here instead of failing in the Factory after the planner ran.
    if (item) {
      const bare = elementsDoc.elements.filter(e => e.in_scope && (e.kind === 'container' || e.kind === 'component') && !(e.code && e.code.length));
      if (bare.length) throw new Error(`handover refused: ${bare.length === 1 ? 'an in-scope element has' : 'in-scope elements have'} no code area, own or inherited from its container: ${bare.map(e => `'${e.id}'`).join(', ')}. Press Suggest code areas, or give the element or its container d.code and d.risk.`);
    }
    // Holdout cases leave the acceptance copies here, so no caller can ship one by mistake (D5).
    const acc = acceptanceCopies(acceptance, criteria, yamlDump);
    acceptance = acc.files;
    const uiPart = handoverUi({ model: parsedModel, ui: uiIn, inScope: item ? item.elements : null, holdoutCases: acc.holdouts });
    // U3: the in-scope UI elements (Ui.isUiTagged, the rule under Ui.uiElementNames) that have no screen in ui.json, by element id, one by one: screens for some do not
    // silence the others. `ui_required` says the registry has ui.required on. Both are written only when they apply, so a handover without them is unchanged.
    const screened = new Set(uiPart ? uiPart.components.map(c => c.element || c.component) : []);
    const uiUnchecked = [...parsedModel.elements.values()].filter(e => (!item || item.elements.includes(e.name)) && !screened.has(e.name) && UI.isUiTagged(e, x => (x.parent ? parsedModel.elements.get(x.parent) : null))).map(e => parsedModel.label(e.id)).sort();
    const scn = handoverScenarioTests({ files: testScenarios, requirementIds: requirements.map(f => { const m = /^id:\s*["']?([^"'\n#]+?)["']?\s*(#.*)?$/m.exec(f.text); return m ? m[1] : f.path.split('/').pop().replace(/\.ya?ml$/, ''); }), uiPart, specs: uiIn ? uiIn.specs : [], apiContracts: apiIn || [], packs: domain || [] });
    const feat = handoverFeatures({ files: features, item, elementsDoc, requirementIds: requirements.map(f => { const m = /^id:\s*["']?([^"'\n#]+?)["']?\s*(#.*)?$/m.exec(f.text); return m ? m[1] : f.path.split('/').pop().replace(/\.ya?ml$/, ''); }), uiPart, specs: uiIn ? uiIn.specs : [] });
    const depsDoc = handoverDependencies(src, elementsDoc);
    // The design values on the arrows (handover-relationships.js, docs/handover-relationships.schema.json). Derived from the copied model, so outside the id, as dependencies.json.
    const relsFile = relationshipsFile(parsedModel, elementsDoc), evFile = HE.file(elementsDoc, domain, DM.read); // events.json (handover-events.js), outside the id
    const relProofs = relProofsFor(parsedModel, elementsDoc, scn);
    // IC3: the model's taste rules (invariants.yaml), a derived invariants.json; an invalid list refuses the freeze, so a hard rule is never dropped silently.
    // Inside the id when present (a different rule is a different handover); a registry without any is unchanged.
    const INV = typeof Invariants !== 'undefined' ? Invariants : require('./invariants.js');
    const invList = invariants || [], invProblems = INV.validate(invList, { elements: elementsDoc.elements });
    if (invProblems.length) throw new Error(`handover refused: invariants.yaml is not valid. ${invProblems.join(' ')}`);
    const invDoc = INV.doc(invList, { elements: elementsDoc.elements });
    const invFile = invDoc ? { path: 'invariants.json', text: JSON.stringify(invDoc, null, 2) + '\n' } : null;
    const dom = handoverDomain(src, domain, { item, focus }, elementsDoc);
    // The test map (D6) is derived from the as-built facts, which are not copied: their hash joins the id, so new facts are a new handover.
    const testsDoc = handoverTests(elementsDoc, facts, specs, uiPart ? uiPart.components : []);
    // Compiled agent contracts (Contracts.forFreeze): verbatim copies, so inside the id; a different policy is a different handover.
    const ctr = contracts ? [contracts.result, ...contracts.files] : [];
    // Approved landings (Landing.forHandover; an item without its record and hash is not one): a derived landing.json, sorted by requirement. No person and no time: approved.by and approved.at stay out.
    // A layer's key is its work item or its requirement (Landing.keyOf); a requirement layer's entries and id parts are as they always were.
    const lkey = l => (l.item ? l.item : l.requirement);
    const landingItems = (landings || []).filter(l => l && l.record && l.hash).sort((a, b) => (lkey(a) < lkey(b) ? -1 : lkey(a) > lkey(b) ? 1 : 0));
    const evidenceDoc = handoverEvidence(evidence);
    const evidenceFile = evidenceDoc.length ? { path: 'evidence.json', text: JSON.stringify({ schema: 'designc.handover.evidence/1', evidence: evidenceDoc }, null, 2) + '\n' } : null;
    // The P test cases the handed-over criteria link to, so the Factory knows what to run (static: nothing here runs P).
    const PM = typeof PModel !== 'undefined' ? PModel : require('./pmodel.js');
    const pModel = PM.read(behaviour), handed = new Set(acceptance.map(f => f.path));
    const PR = typeof PRun !== 'undefined' ? PRun : require('./prun.js');
    const pTests = (criteria || []).filter(a => a && a._path && handed.has(a._path)).map(a => ({ a, l: PM.link(a, pModel) })).filter(x => x.l && x.l.test)
      .map(({ a, l }) => ({ criterion: String(a.id), test: l.test, events: l.events, file: l.file, pproj: PR.plan(a, behaviourIn).pproj || null })).sort((x, y) => (x.criterion < y.criterion ? -1 : x.criterion > y.criterion ? 1 : 0));
    // The P spec monitors the logs of the built code must satisfy (PObserve, run by the Factory): every spec that observes an event the code must log,
    // less designc.json p.pobserve.exclude. Derived from the copied .p files and the in-scope elements, so it is not in the id; omitted when empty.
    const PO = typeof PObserve !== 'undefined' ? PObserve : require('./pobserve.js');
    const pobserve = PO.select({ files: behaviour, vocabulary: elementsDoc.events, exclude: pobserveExclude, mapping: PO.mapping(parsedModel),
      inScope: item ? elementsDoc.elements.filter(e => e.in_scope).map(e => e.id) : null });
    // Property tests: an element in scope that declares d.idempotent: yes and serves an HTTP operation (a resolved, pinned OpenAPI operation on an incoming relationship).
    // The Factory generates the test from the operation and the scenario rows; the key (the header carrying the idempotency key) is left out when the element names none.
    const propertyTests = elementsDoc.elements.filter(e => (e.in_scope === undefined || e.in_scope) && e.properties && e.properties.idempotent)
      .flatMap(e => [...new Set((e.interfaces || []).filter(i => i.kind === 'operation' && i.role === 'serves').map(i => i.id))].sort()
        .map(op => ({ element: e.id, property: 'idempotent', operation: op, ...(e.properties.idempotent.key ? { key: e.properties.idempotent.key } : {}) }))).concat(relProofs.entries);
    // The .pproj files those test cases run through travel with the .p files, so the Factory can run them; a project no handed-over criterion uses is not copied (a handover without p criteria is unchanged).
    const pprojCopies = projects.filter(f => pTests.some(t => t.pproj === f.path));
    const content = [{ path: model.path, text: model.text }, ...includes, ...(dom ? dom.copies : []), ...ctr, ...apiContracts, ...requirements, ...decisions, ...evals, ...scenarios, ...acceptance, ...(tokens ? [tokens] : []), ...behaviour, ...pprojCopies, ...vocabulary, ...(uiPart ? uiPart.copies : []), ...(scn ? scn.copies : []), ...refMapFiles, ...feat.copies].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const id = reuseId || `${String(date).replace(/-/g, '')}-${hash16([...content.map(f => `${f.path}\0${f.text}`), ...(item && !item._change ? [`work_item\0${item.id}`] : []), ...(changeId ? [`change\0${changeId}`, ...unitList.map(u => `unit\0${JSON.stringify(u)}`)] : []), ...refs.map(r => `reference\0${r.key}\0${r.kind}`), ...(uiPart ? uiPart.idEntries : []), ...(uiUnchecked.length ? [`ui_unchecked\0${JSON.stringify(uiUnchecked)}`] : []), ...(uiRequired === true ? ['ui_required\0true'] : []), ...(scn ? scn.idEntries : []), ...(testsDoc && testsDoc.facts ? [`tests-facts\0${testsDoc.facts.sha256}`] : []), ...landingItems.map(l => `landing\0${lkey(l)}\0${l.hash}`), ...(evidenceFile ? [`evidence\0${hash16(evidenceFile.text)}`] : []), ...(invFile ? [`invariants\0${hash16(invFile.text)}`] : [])].join('\0\0')).slice(0, 8)}`;
    const dir = `handovers/${id}/`;
    const elements = { path: 'elements.json', text: JSON.stringify(elementsDoc, null, 2) + '\n' };
    const idOf = f => { const m = /^id:\s*["']?([^"'\n#]+?)["']?\s*(#.*)?$/m.exec(f.text); return m ? m[1] : f.path.split('/').pop().replace(/\.ya?ml$/, ''); };
    const reqProfile = requirementProfile(requirements);
    const agentsDoc = handoverAgents(src);
    const agents = agentsDoc.agents.length ? { path: 'agents.json', text: JSON.stringify(agentsDoc, null, 2) + '\n' } : null;
    const build = { path: 'BUILD.md', text: buildBrief({ id, elements: JSON.parse(elements.text), item, focus, requirements: requirements.map(f => idOf(f)), decisions, scenarios, evals, acceptance, tokens, specs, domain: !!dom, references: refs, ui: uiPart, tests: testsDoc, scenarioTests: scn, dependencies: !!depsDoc, relationships: !!relsFile, events: !!evFile, invariants: invDoc, landings: landingItems, evidence: evidenceDoc, features: feat.paths.length > 0 }) };
    const depsFile = depsDoc ? { path: 'dependencies.json', text: JSON.stringify(depsDoc, null, 2) + '\n' } : null;
    const testsFile = testsDoc ? { path: 'tests.json', text: JSON.stringify(testsDoc, null, 2) + '\n' } : null;
    // /1 when every layer is a requirement's (byte for byte as before); /2 as soon as one is a work item's: each entry names its
    // requirement or its item, and each change of an item layer names the requirement it is for.
    const v2 = landingItems.some(l => l.item);
    const landingEntry = l => ({ ...(v2 ? { requirement: l.item ? null : l.requirement, item: l.item || null } : { requirement: l.requirement }), hash: l.hash, author: l.record.author, corrected: !!l.corrected, entry: l.record.entry || null, path: l.record.path || [],
      changes: (l.record.changes || []).map(c => (v2 ? { node: c.node, what: c.what, requirement: c.requirement == null ? null : String(c.requirement) } : { node: c.node, what: c.what })), principle: l.record.principle || null, effects: l.effects || null });
    const landingFile = landingItems.length ? { path: 'landing.json', text: JSON.stringify({ schema: v2 ? 'designc.handover.landing/2' : 'designc.handover.landing/1', landings: landingItems.map(landingEntry) }, null, 2) + '\n' } : null;
    // acceptance-checks.json (docs/handover-acceptance-checks.schema.json): per UI criterion and visible case, its own assertions (0 = test.fixme). Absent when no spec carries the data.
    const checksFile = specs.checks && specs.checks.length ? { path: 'acceptance-checks.json', text: JSON.stringify(AC.doc(specs.checks), null, 2) + '\n' } : null;
    const frozen = [...content, elements, build, ...(checksFile ? [checksFile] : []), ...(depsFile ? [depsFile] : []), ...optionalFile(relsFile), ...optionalFile(evFile), ...(invFile ? [invFile] : []), ...(testsFile ? [testsFile] : []), ...(landingFile ? [landingFile] : []), ...(evidenceFile ? [evidenceFile] : []), ...(agents ? [agents] : []), ...(dom ? [dom.json] : []), ...(uiPart ? [uiPart.json] : []), ...(scn ? [scn.json] : []), ...specs.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const q = JSON.stringify;
    const head = `id: ${id}
revision: ${modelRevision(model.text, includes)}
created: ${q(now)}
by: ${q(by)}
model: ${q(model.path)}
elements: ${q(elements.path)}
${depsFile ? `dependencies: ${q(depsFile.path)}\n` : ''}${manifestLine('relationships', relsFile, q)}${manifestLine('events', evFile, q)}${invFile ? `invariants: ${q(invFile.path)}\n` : ''}build: ${q(build.path)}
${agents ? `agents: ${q(agents.path)}\n` : ''}${contracts ? `contracts: ${q({ result: contracts.result.path, agents: contracts.agents, uncontracted: contracts.uncontracted, ...(contracts.compiler ? { compiler: contracts.compiler } : {}) })}\n` : ''}${apiContracts.length ? `contracts_api: ${q(apiContracts.map(f => f.path).sort())}\n` : ''}${dom ? `domain: ${q(dom.json.path)}\n` : ''}${uiPart ? `ui: ${q(uiPart.json.path)}\nui_screens: ${q(uiPart.screens)}\n` : ''}${uiUnchecked.length ? `ui_unchecked: ${q(uiUnchecked)}\n` : ''}${uiRequired === true ? 'ui_required: true\n' : ''}${testsFile ? `tests: ${q(testsFile.path)}\n` : ''}${landingFile ? `landing: ${q(landingFile.path)}\n` : ''}${evidenceFile ? `evidence: ${q(evidenceFile.path)}\n` : ''}${scn ? `scenario_tests: ${q(scn.json.path)}\n` : ''}${item && !item._change ? `work_item: ${q(item.id)}\ndesign_version: ${modelRevision(model.text, includes)}\nin_scope: ${q(item.elements)}\n` : ''}${reqProfile.risk ? `requirement_risk: ${q(reqProfile.risk)}\n` : ''}${reqProfile.dataClass ? `requirement_data_class: ${q(reqProfile.dataClass)}\n` : ''}requirements: ${q(requirements.map(idOf))}
decisions: ${q(decisions.map(idOf))}
evals: ${q(Object.fromEntries(evals.map(f => [idOf(f), evalHash({ _text: f.text })])))}
scenarios: ${q(scenarios.map(idOf))}
${acceptance.length ? `acceptance: ${q(acceptance.map(idOf))}\n` : ''}${pTests.length ? `p_tests: ${q(pTests)}\n` : ''}${propertyTests.length ? `property_tests: ${q(propertyTests)}\n` : ''}${pobserve.length ? `pobserve: ${q(pobserve)}\n` : ''}${tokens ? `tokens: ${q(tokens.path)}\n` : ''}${refs.length ? `references: ${q(refs)}\n` : ''}${specs.files.length ? `specs: ${q(specs.files.map(f => f.path))}\n${specs.loop ? `loop_specs: ${q(specs.loop)}\n` : ''}` : ''}${checksFile ? `acceptance_checks: ${q(checksFile.path)}\n` : ''}${forecast ? `forecast: ${q(forecast)}\n` : ''}${feat.paths.length ? `features: ${q(feat.paths)}\n` : ''}files:
${frozen.map(f => `  - { path: ${q(f.path)}, hash: ${hash16(f.text)} }`).join('\n')}
${changeId ? manifestYaml(changeId, unitList) : ''}`;
    return { id, files: [{ path: dir + 'handover.yaml', text: head }, ...frozen.map(f => ({ path: dir + f.path, text: f.text }))], binaryCopies: uiPart ? uiPart.binary.map(b => ({ from: b.from, to: dir + b.rel, sha256: b.sha256 })) : [], testsUnmapped: testsDoc ? testsDoc.unmapped : [], notes: [...notes, ...feat.notes, ...relProofs.notes] };
  }

  // relationships.json and its wiring, kept out of handoverPlan and buildBrief (CRAP ratchet): null when no arrow qualifies.
  function relationshipsFile(model, elementsDoc) {
    const HR = typeof HandoverRelationships !== 'undefined' ? HandoverRelationships : require('./handover-relationships.js');
    const MM = typeof Metamodel !== 'undefined' ? Metamodel : require('./metamodel.js');
    const d = HR.doc({ model, elementsDoc, carried: MM.load().HANDOVER, value: get, structural });
    return d ? { path: 'relationships.json', text: JSON.stringify(d, null, 2) + '\n' } : null;
  }
  // The retry and timeout proofs of the arrows that name d.exercised.by (handover-rel-proofs.js): property_tests entries, and notes for what could not be stated.
  const relProofsFor = (model, elementsDoc, scn) => (typeof HandoverRelProofs !== 'undefined' ? HandoverRelProofs : require('./handover-rel-proofs.js')).forHandover({ model, elementsDoc, scn, value: get, structural });
  const optionalFile = f => (f ? [f] : []);
  const manifestLine = (key, f, q) => (f ? `${key}: ${q(f.path)}\n` : '');
  function relationshipsRule(out, n, on, code) {
    if (!on) return n;
    out.push(`${n + 1}. ${code('relationships.json')} lists the values the design decided on its arrows (retry, timeout, delivery...). Honour them: they are design decisions, not yours to choose. If the code cannot meet one, say so instead of picking another value.`);
    return n + 1;
  }

  // The allow list (R3a, designc.handover.dependencies/1, docs/handover-dependencies.schema.json): for every element with a code area,
  // the elements its code may depend on, derived from the relationships. An endpoint's owners are itself when coded, else its nearest
  // coded ancestor, else its coded descendants (d.code never nests, DC009). Direction is the rel's; structural and person rels add
  // nothing. Pure and deterministic. Returns null when no element has a code area.
  function handoverDependencies(modelText, elementsDoc) {
    const coded = elementsDoc.elements.filter(e => e.code && e.code.length);
    if (!coded.length) return null;
    const m = parseSrc(modelText);
    // An element that inherits its container's code area (code_from) is listed with that owner's allow set and never owns a relationship itself,
    // so the container keeps every relationship its components have.
    const byId = new Map(coded.filter(e => !e.code_from).map(e => [e.id, e]));
    const owners = id => {
      const own = [];
      if (byId.has(m.label(id))) return [m.label(id)];
      for (let p = m.elements.get(id).parent; p; p = m.elements.get(p).parent) if (byId.has(m.label(p))) return [m.label(p)];
      for (const e of m.elements.values()) if (byId.has(m.label(e.id)) && m.isAncestor(id, e.id)) own.push(m.label(e.id));
      return own;
    };
    const allow = new Map([...byId.keys()].map(id => [id, new Set()]));
    for (const r of m.rels) {
      if (structural(m, r) || m.elements.get(r.src).kind === 'person' || m.elements.get(r.dst).kind === 'person') continue;
      const to = owners(r.dst);
      for (const s of owners(r.src)) for (const t of to) if (s !== t) allow.get(s).add(t);
    }
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const out = coded.map(e => ({ element: e.id, code: e.code, ...(e.repo ? { repo: e.repo } : {}), allows: [...allow.get(e.code_from || e.id) || []].sort(cmp) })).sort((a, b) => cmp(a.element, b.element));
    return { schema: 'designc.handover.dependencies/1', elements: out };
  }

  // The test map (D6, designc.handover.tests/1, docs/handover-tests.schema.json): for each element with a code area, the tests that
  // must turn green (fail_to_pass: its generated acceptance specs, and the page test of a screen it is the component of) and the
  // existing tests that must stay green (pass_to_pass: found statically in the as-built facts). designc does not know tasks: this is
  // keyed per element and the Factory maps a task to its tests through the task's elements. An element with code and no mapped
  // existing test is listed in `unmapped`: coverage information, never a gate clause. Pure.
  //  elementsDoc: handoverElements(...); facts: {text} (asbuilt/facts.json as read) or null; specs: acceptanceSpecs(...);
  //  ui: [{screen, component}] (component is an element name). Returns null when no element has a code area.
  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);
  function handoverTests(elementsDoc, facts, specs, ui = []) {
    const coded = elementsDoc.elements.filter(e => e.code && e.code.length && (e.in_scope === undefined || e.in_scope));
    if (!coded.length) return null;
    let doc = null;
    if (facts) { try { doc = JSON.parse(facts.text); } catch { throw new Error('handover refused: asbuilt/facts.json does not parse as JSON'); } }
    const tests = doc && Array.isArray(doc.tests) ? doc.tests : [];
    // Split repos: an entry names its repo and its paths carry the key as a prefix; d.code is relative to the repo.
    const local = (t, p) => (t.repo && p.startsWith(t.repo + '/') ? p.slice(t.repo.length + 1) : p);
    const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
    const quote = p => (/^[\w./-]+$/.test(p) ? p : JSON.stringify(p));
    const out = [], unmapped = [];
    for (const e of coded) {
      const hit = (p, dir) => e.code.some(c => PP.matches(c, p) || (dir && PP.matches(c, dirOf(p))));
      const p2p = new Map();
      const add = (t, command, via) => { const k = `${t.kind}\0${t.path}`; if (!p2p.has(k)) p2p.set(k, { kind: t.kind, path: t.path, command, via }); };
      for (const t of tests) {
        if (e.repo && t.repo && e.repo !== t.repo) continue;
        if (t.kind === 'dotnet') {
          if ((t.refs || []).some(r => hit(local(t, r), true))) add(t, `dotnet test ${quote(t.path)}`, 'project-ref');
        } else {
          const via = hit(local(t, t.path), false) ? 'co-located' : (t.imports || []).some(i => hit(local(t, i), false)) ? 'import' : null;
          if (via) add(t, t.kind === 'vitest' ? `npx vitest run ${quote(t.path)}` : t.kind === 'jest' ? `npx jest ${quote(t.path)}` : null, via);
        }
      }
      const f2p = [];
      const prefix = `tests/acceptance/${aSlug(e.id)}/`;
      for (const f of specs && specs.files ? specs.files : []) if (f.path.startsWith(prefix)) f2p.push({ kind: 'acceptance', path: f.path, command: `npx playwright test ${quote(f.path)}` });
      for (const u of ui || []) if ((u.element || u.component) === e.name) { const p = `ui-contract/tests/${u.screen}.page.test.tsx`; f2p.push({ kind: 'ui-page', path: p, command: `npx vitest run --project ui-page ${quote(p)}` }); }
      const row = { element: e.id };
      if (e.repo) row.repo = e.repo;
      out.push({ ...row, fail_to_pass: f2p.sort(byPath), pass_to_pass: [...p2p.values()].sort(byPath) });
      if (!p2p.size) unmapped.push({ element: e.id, reason: doc ? 'no existing test references its code' : 'no as-built facts: run Extract' });
    }
    return { schema: 'designc.handover.tests/1', facts: doc ? { path: 'asbuilt/facts.json', sha256: UI.sha256(facts.text), extracted_at: doc.extractedAt == null ? null : doc.extractedAt } : null, elements: out, unmapped };
  }

  // A frozen handover never changes. Freezing again is refused when its folder already exists (same id), or when
  // the content hash equals the newest handover's (nothing changed since it). Returns that handover's id, else null.
  function frozenAs(id, handovers) {
    const hashOf = x => String(x).split('-').pop();
    if (handovers.some(h => h && h.id === id)) return id;
    const last = [...handovers].reverse().find(h => h && h.id);
    return last && hashOf(last.id) === hashOf(id) ? last.id : null;
  }

  // F2 H2: a change re-sent after a Factory checkpoint keeps its handover folder name (the Factory run names it), so the folder is re-frozen in
  // place. Two handover.yaml texts describe the same design when they differ only in who froze it and when: the file list carries every hash.
  function sameHandover(a, b) {
    const norm = t => String(t || '').split('\n').filter(l => !/^(created|by):/.test(l)).join('\n');
    return norm(a) === norm(b);
  }

  // Decisions the gate blocks on promotion (no fingerprint, or what they bind changed): a human can re-bind them.
  function rebindable(g) {
    const ids = [];
    for (const c of (g && g.clauses) || []) if (c.kind === 'promotion' && c.decision && !ids.includes(c.decision)) ids.push(c.decision);
    return ids;
  }

  // The model copy inside the newest handover that names one. `handovers` is ordered oldest first.
  function latestHandoverModel(handovers) {
    const h = [...handovers].reverse().find(x => x && x.id && x.model);
    return h ? { id: h.id, path: `handovers/${h.id}/${h.model}` } : null;
  }


  Object.assign(Core, { sameHandover, elementRisk, holdoutCaseHash, holdoutSpec, acceptanceCopies, handoverUi, handoverElements, uncodedElements, handoverAgents, acceptanceSpecs, buildBrief, handoverDomain, handoverTests, handoverDependencies, handoverScenarioTests, handoverPlan, frozenAs, rebindable, latestHandoverModel });
})(typeof module === 'object' && typeof require === 'function' ? require('./core.js') : Core);
