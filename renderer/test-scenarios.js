/* designc desktop: test scenario checks (B1). Pure, no I/O, no dependencies. Dual-loaded like work.js:
   <script src="test-scenarios.js"> in the renderer, require('./renderer/test-scenarios.js') from tests.
   mintProblems is what the strict mint_test_scenarios tool refuses on (deterministic; the agent's judgement is not asked).
   bindProblem is what keeps a person's Bind button disabled. Neither is a gate input. */
const TestScenarios = (() => {
  const Rec = typeof Records !== 'undefined' ? Records : require('./records.js');
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const squash = s => String(s).replace(/\s+/g, ' ').trim();
  const VERBS = ['fill', 'select', 'click', 'check'];
  const verbOf = step => isObj(step) ? VERBS.find(v => isObj(step[v])) : undefined;
  const locText = l => `${l.role} "${l.name}"`;
  // Checks of what the screen shows (see, gone): not actions, and their names may be data (a row), so they are not looked up in the spec.
  const SHOWS = ['see', 'gone'];
  const showOf = step => isObj(step) ? SHOWS.find(v => isObj(step[v])) : undefined;
  const hasShowStep = rec => Array.isArray(rec && rec.steps) && rec.steps.some(showOf);
  const sq = v => `'${String(v)}'`;
  // A show step as one plain sentence, for people and for the generated test's failure message: Row 'Ann Lee' shows 'Cancelled'.
  // step: a record step, or a compiled one ({verb, role, name, contains, lacks}).
  function showText(step) {
    const verb = step.verb || showOf(step), loc = step.verb ? step : step[verb];
    const who = `${loc.role} '${loc.name}'`.replace(/^./, c => c.toUpperCase());
    if (verb === 'gone') return `No ${loc.role} '${loc.name}' is on the screen`;
    const parts = [];
    if (step.contains !== undefined) parts.push(`shows ${sq(step.contains)}`);
    if (step.lacks !== undefined) parts.push(`does not show ${sq(step.lacks)}`);
    return `${who} ${parts.length ? parts.join(' and ') : 'is on the screen'}`;
  }
  // Every step of a record as a plain sentence (actions too), for a card a person reads.
  const stepSentence = s => {
    if (showOf(s)) return showText(s);
    const v = verbOf(s); if (!v) return '';
    const l = s[v], on = `${l.role} '${l.name}'`;
    return v === 'fill' ? `Type ${sq(s.value)} in ${on}` : v === 'select' ? `Choose ${sq(s.value)} in ${on}` : v === 'check' ? `Tick ${on}` : `Click ${on}`;
  };
  const same = (a, b) => isObj(a) && isObj(b) && a.role === b.role && a.name === b.name;

  // specs: [{path, text}] as A.ui.specs (ui/specs/<screen>.json), or already parsed objects with a screen. Returns the spec of a screen or null.
  function specFor(specs, screen) {
    for (const f of specs || []) {
      let s = f;
      if (f && typeof f.text === 'string') { try { s = JSON.parse(f.text); } catch { continue; } if (isObj(s) && !s.screen && f.path) s.screen = f.path.split('/').pop().replace(/\.json$/, ''); }
      if (isObj(s) && s.screen === screen) return s;
    }
    return null;
  }
  // Every locator a step may use on a screen: placement locators (every slot, subslots included) and the locators transitions fire on.
  function locators(spec) {
    const placements = [], transitions = [];
    for (const list of Object.values(isObj(spec.slots) ? spec.slots : {})) for (const p of Array.isArray(list) ? list : []) if (isObj(p) && isObj(p.locator)) placements.push(p.locator);
    for (const t of Array.isArray(spec.transitions) ? spec.transitions : []) {
      if (!isObj(t) || !isObj(t.on)) continue;
      for (const v of VERBS) if (isObj(t.on[v])) transitions.push({ verb: v, locator: t.on[v], commits: t.commits === true });
    }
    return { placements, transitions };
  }
  // B2: a screen's locator set also holds those of every overlay (a spec whose host.screen is that screen).
  function hostedSpecs(specs, screen) {
    const out = [];
    for (const f of specs || []) {
      let s = f;
      if (f && typeof f.text === 'string') { try { s = JSON.parse(f.text); } catch { continue; } if (isObj(s) && !s.screen && f.path) s.screen = f.path.split('/').pop().replace(/\.json$/, ''); }
      if (isObj(s) && isObj(s.host) && s.host.screen === screen && s.screen !== screen) out.push(s);
    }
    return out;
  }
  const locatorsWithHosted = (specs, spec) => {
    const all = [locators(spec), ...hostedSpecs(specs, spec.screen).map(locators)];
    return { placements: all.flatMap(l => l.placements), transitions: all.flatMap(l => l.transitions) };
  };
  const placeholders = v => {
    const out = [];
    const walk = x => { if (typeof x === 'string') for (const m of x.matchAll(/\{([A-Za-z_][\w-]*)\}/g)) out.push(m[1]); else if (Array.isArray(x)) x.forEach(walk); else if (isObj(x)) Object.values(x).forEach(walk); };
    walk(v); return out;
  };

  // C4: the row checks of a structured scenario's examples (given/then) against the pinned packs' aggregates (Core.packAggregates).
  // Shared by the mint refusals and the freeze. [{reason, message}]; empty when no example has rows.
  const rowsOf = ex => isObj(ex) && (ex.given != null || ex.then != null);
  function rowProblems(rec, entities) {
    const out = [];
    const add = (reason, message) => out.push({ reason, message });
    const examples = Array.isArray(rec && rec.examples) ? rec.examples : [];
    if (!Rec.isStructuredScenario(rec) || !examples.some(rowsOf)) return out;
    const Core_ = typeof Core !== 'undefined' ? Core : require('./core.js');
    if (!(entities || []).length) { add('no_domain_pack', 'examples: given/then rows name aggregates of a pinned domain pack, and none is pinned (domain/*.yaml): pin the pack that defines them first'); return out; }
    const first = examples.findIndex(rowsOf);
    examples.forEach((ex, i) => {
      if (!isObj(ex)) return;
      if (!(isObj(ex.then) && Object.keys(ex.then).length)) add('rows_incomplete', `examples[${i}]: has no then rows, but examples[${first}] does: every example of a scenario with rows says what it expects`);
      for (const sect of ['given', 'then']) {
        if (!isObj(ex[sect])) continue;
        for (const [name, rows] of Object.entries(ex[sect])) {
          const r = Core_.resolveEntity(entities, name);
          if (r.error) { add('unknown_entity', `examples[${i}].${sect}.${name}: ${r.error}`); continue; }
          const known = ['id', ...r.entity.fields.map(f => f.name)];
          (Array.isArray(rows) ? rows : []).forEach((row, j) => {
            if (!isObj(row)) return;
            for (const [f, v] of Object.entries(row)) {
              if (!known.includes(f)) add('unknown_field', `examples[${i}].${sect}.${name}[${j}].${f}: ${r.entity.name} has no field ${f} (fields: ${known.join(', ')})`);
              if (typeof v === 'string') { const w = WHOLE.exec(v); if (w) add('placeholder_in_rows', `examples[${i}].${sect}.${name}[${j}].${f}: rows are literal: write this example's value, not {${w[1]}}`); }
            }
          });
        }
      }
    });
    return out;
  }
  const WHOLE = /^\{([A-Za-z_][\w-]*)\}$/;

  // C4b: the request checks of a structured scenario's examples against Core.operationInputs. Shared by mint and freeze.
  // inputs: the operationInputs result, or null (the operation does not resolve: unknown_operation says so). [{reason, message}].
  const hasReq = ex => isObj(ex) && ex.request !== undefined;
  const SKIP = Symbol('unfilled');
  const tryFill = (v, ex) => { const names = placeholders(v); return names.every(n => n in ex) ? fill(v, ex, '', '') : SKIP; };
  function requestProblems(rec, inputs) {
    const out = [];
    const add = (reason, message) => out.push({ reason, message });
    const examples = Array.isArray(rec && rec.examples) ? rec.examples : [];
    if (!Rec.isStructuredScenario(rec) || !examples.some(hasReq)) return out;
    const first = examples.findIndex(hasReq);
    if (!examples.some(ex => isObj(ex) && isObj(ex.then) && Object.keys(ex.then).length)) {
      examples.forEach((ex, i) => { if (hasReq(ex)) add('request_without_rows', `examples[${i}].request: a request is frozen for API tests, which need then rows: add rows or remove request`); });
      return out;
    }
    examples.forEach((ex, i) => { if (!hasReq(ex) && isObj(ex)) add('request_incomplete', `examples[${i}]: has no request, but examples[${first}] does: every example of a scenario with a request gives one`); });
    const opId = rec.effect && rec.effect.operation;
    examples.forEach((ex, i) => {
      if (!hasReq(ex) || !isObj(ex.request)) return;
      const rq = ex.request, at = `examples[${i}].request`;
      const lit = (v, where) => {
        if (typeof v === 'string') { const w = WHOLE.exec(v); if (w) add('placeholder_in_request', `${where}: request values are literal: write this example's value, not {${w[1]}}`); }
        else if (Array.isArray(v)) v.forEach((x, k) => lit(x, `${where}[${k}]`));
        else if (isObj(v)) for (const [k, x] of Object.entries(v)) lit(x, `${where}.${k}`);
      };
      for (const k of ['path', 'query']) if (isObj(rq[k])) for (const [n, v] of Object.entries(rq[k])) lit(v, `${at}.${k}.${n}`);
      if (rq.body !== undefined) lit(rq.body, `${at}.body`);
      if (!inputs) return;
      const list = a => a.length ? a.join(', ') : '(none)';
      const pathGiven = isObj(rq.path) ? rq.path : {}, queryGiven = isObj(rq.query) ? rq.query : {};
      for (const n of inputs.path) if (!(n in pathGiven)) add('request_param', `${at}.path: {${n}} of ${inputs.pathTemplate} has no value`);
      for (const n of Object.keys(pathGiven)) if (!inputs.path.includes(n)) add('request_param', `${at}.path.${n}: ${opId} has no path parameter ${n} (path: ${list(inputs.path)})`);
      for (const q of inputs.query) if (q.required && !(q.name in queryGiven)) add('request_param', `${at}.query: required query parameter ${q.name} has no value`);
      for (const n of Object.keys(queryGiven)) if (!inputs.query.some(q => q.name === n)) add('request_param', `${at}.query.${n}: ${opId} has no query parameter ${n} (query: ${list(inputs.query.map(q => q.name))})`);
      // the body
      const bad = m => add('request_body', `${at}.body: ${m}`);
      const hasEffBody = isObj(rec.effect) && rec.effect.body != null;
      let body = SKIP, present = false;
      if (hasEffBody && rq.body !== undefined) { bad("effect.body already gives this call's body (filled from the example's values): remove request.body"); return; }
      if (hasEffBody) { body = tryFill(rec.effect.body, ex); present = true; }
      else if (rq.body !== undefined) { body = rq.body; present = true; }
      if (!present) { if (inputs.body && inputs.body.required) bad(`${opId} requires a request body: give request.body or effect.body`); return; }
      if (!inputs.body) { bad(`${opId} takes no request body`); return; }
      if (body === SKIP) return;
      if (inputs.body.mapping) {
        if (!isObj(body)) { bad('the body must be a mapping'); return; }
        for (const n of inputs.body.requiredProps) if (!(n in body)) bad(`body has no ${n}, which ${opId} requires`);
        if (inputs.body.closed) for (const n of Object.keys(body)) if (!inputs.body.properties.includes(n)) bad(`${opId} body has no property ${n} (properties: ${list(inputs.body.properties)})`);
      }
    });
    return out;
  }
  // The frozen request of example i, or undefined when it has none. Call after requestProblems passed.
  const sortObj = o => Object.fromEntries(Object.keys(o || {}).sort().map(k => [k, o[k]]));
  function requestOf(rec, i) {
    const ex = Array.isArray(rec && rec.examples) ? rec.examples[i] : null;
    if (!hasReq(ex) || !isObj(ex.request)) return undefined;
    const out = { path: sortObj(ex.request.path), query: sortObj(ex.request.query) };
    if (isObj(rec.effect) && rec.effect.body != null) out.body = fill(rec.effect.body, ex, rec.id, `examples[${i}]`);
    else if (ex.request.body !== undefined) out.body = ex.request.body;
    return out;
  }

  // rec: a test scenario record. ctx: {pageText, specs, resolveOperation(id) -> op|null, operationErrors?: Core.operations(...).errors}.
  // Returns [{reason, message}], empty when the scenario may be minted.
  function mintProblems(rec, ctx = {}) {
    const out = [];
    const add = (reason, message) => out.push({ reason, message });
    const src = rec && typeof rec.source === 'string' ? squash(rec.source) : '';
    const img = rec && isObj(rec.source_image) ? rec.source_image : null;
    if (!src && !img) add('source_not_in_page', 'source: the sentence of the requirement page this case comes from is missing (or, when the page shows it in an image, source_image)');
    else if (src && !squash(ctx.pageText == null ? '' : ctx.pageText).includes(src)) add('source_not_in_page', `source: "${rec.source}" is not in the requirement page (it must be quoted verbatim, whitespace aside)`);
    if (img && !(Array.isArray(ctx.pageImages) && ctx.pageImages.includes(img.file))) add('image_not_in_page', `source_image: "${img.file}" is not an image of the requirement page${Array.isArray(ctx.pageImages) && ctx.pageImages.length ? ` (its images: ${ctx.pageImages.join(', ')})` : ' (it has none)'}`);
    if (img && !(typeof img.region === 'string' && img.region.trim())) add('image_not_in_page', 'source_image: region must say what in the image the case comes from');
    // A case only an image supports is matched across extractions by its image, screen and controls (diffRuns), so it must name them.
    if (img && !src && !Rec.isStructuredScenario(rec)) add('image_case_not_structured', 'source_image with no quoted source needs a structured case (screen and steps from its ui spec), so a second extraction can be compared with it; when the screen has no spec, quote the sentence instead');
    if (!Rec.isStructuredScenario(rec)) return out;

    const spec = specFor(ctx.specs, rec.screen);
    if (!spec) add('unknown_screen', `screen: no ui spec for ${rec.screen}`);
    const loc = spec ? locatorsWithHosted(ctx.specs, spec) : null;
    const steps = Array.isArray(rec.steps) ? rec.steps : [];
    const examples = Array.isArray(rec.examples) ? rec.examples : [];
    let commits = false;
    if (loc) steps.forEach((s, i) => {
      const verb = verbOf(s); if (!verb) return;
      const l = s[verb];
      const t = loc.transitions.filter(x => same(x.locator, l));
      if (!loc.placements.some(p => same(p, l)) && !t.length) add('locator_not_in_spec', `steps[${i}]: ${verb} ${locText(l)} is not a placement locator or transition locator of the ${rec.screen} spec or of an overlay it hosts`);
      if (verb === 'click' && t.some(x => x.commits)) commits = true;
    });
    if (rec.effect && typeof rec.effect.operation === 'string') {
      const id = rec.effect.operation;
      if (!(typeof ctx.resolveOperation === 'function' && ctx.resolveOperation(id))) {
        const dup = (ctx.operationErrors || []).find(e => e.code === 'duplicate_operation' && e.operationId === id);
        add('unknown_operation', dup ? `effect.operation: operationId "${id}" is defined more than once (in ${dup.files.join(', ')}); make it unique before a scenario relies on it` : `effect.operation: operationId "${id}" is not in a pinned OpenAPI file (contracts/openapi/*.yaml)`);
      }
    }
    if (commits && !examples.length) add('commit_without_examples', `examples: a step clicks a transition that commits a change on ${rec.screen}; give at least one example`);
    const used = [...new Set([...steps.flatMap(s => placeholders(isObj(s) ? (showOf(s) ? [s[showOf(s)], s.contains, s.lacks] : s.value) : null)), ...placeholders(rec.effect && rec.effect.body)])];
    for (const name of used) examples.forEach((ex, i) => { if (!isObj(ex) || !(name in ex)) add('unfilled_placeholder', `examples[${i}]: has no value for {${name}}, which a step or effect.body uses`); });
    // A contains or lacks that fills to nothing is true of every text, so it proves nothing.
    steps.forEach((s, i) => { if (showOf(s)) for (const k of ['contains', 'lacks']) if (typeof s[k] === 'string') examples.forEach((ex, j) => {
      if (isObj(ex) && placeholders(s[k]).every(n => n in ex) && !fill(s[k], ex, '', '').trim()) add('empty_show_text', `steps[${i}].${k}: is empty in examples[${j}], so it would hold for any text: give it a value`);
    }); });
    for (const p of rowProblems(rec, ctx.entities)) add(p.reason, p.message);
    if (rec.effect && typeof rec.effect.operation === 'string' && typeof ctx.operationInputs === 'function') for (const p of requestProblems(rec, ctx.operationInputs(rec.effect.operation))) add(p.reason, p.message);
    return out;
  }

  // Warnings, never refusals: a see or gone with a fixed name (no {placeholder}) that the screen's spec never mentions, neither as a control
  // nor anywhere in its text and sample data. A name that is data (a row) is not in the spec, so this only advises. [string].
  function showWarnings(rec, ctx = {}) {
    const spec = Rec.isStructuredScenario(rec) ? specFor(ctx.specs, rec.screen) : null;
    if (!spec) return [];
    const all = locatorsWithHosted(ctx.specs, spec), text = hostedSpecs(ctx.specs, spec.screen).concat(spec).map(x => JSON.stringify(x)).join('\n').toLowerCase();
    const out = [];
    (Array.isArray(rec.steps) ? rec.steps : []).forEach((s, i) => {
      const v = showOf(s); if (!v) return;
      const l = s[v], known = [...all.placements, ...all.transitions.map(t => t.locator)].some(p => same(p, l));
      if (!known && !placeholders(l.name).length && !text.includes(String(l.name).toLowerCase())) out.push(`steps[${i}]: ${v} ${locText(l)} is not a control of the ${rec.screen} spec and its name is not in the spec or its sample data: check the spelling, or that the page really shows it`);
    });
    return out;
  }

  // null when a person may bind the record, else the one sentence the Bind button shows.
  function bindProblem(rec) {
    const qs = rec && Array.isArray(rec.questions) ? rec.questions.filter(q => typeof q === 'string' && q.trim()) : [];
    if (qs.length) return `${qs.length} open question${qs.length === 1 ? '' : 's'}: answer them first`;
    const errs = Rec.validate('test_scenario', rec);
    return errs.length ? errs[0] : null;
  }

  const STRUCTURED_KEYS = ['screen', 'steps', 'effect', 'given', 'examples', 'questions', 'when', 'then'];
  const q = v => JSON.stringify(String(v == null ? '' : v));
  // The file text of one record. Flat records keep the layout the .feature import has always written; a structured one is
  // dumped by js-yaml in a fixed key order (so a person reads it top to bottom: where from, what is done, what is expected).
  function fileText(rec, dump) {
    if (Rec.isStructuredScenario(rec)) {
      const order = ['id', 'requirement', 'title', 'edge_case', 'source', 'source_image', 'screen', 'steps', 'effect', 'given', 'when', 'then', 'examples', 'questions', 'by', 'run', 'status'];
      const o = {}; for (const k of order) if (rec[k] !== undefined) o[k] = rec[k];
      return dump(o, { lineWidth: -1, noRefs: true });
    }
    const block = k => `${k}:\n${rec[k].map(v => `  - ${q(v)}`).join('\n')}`;
    return `id: ${rec.id}\nrequirement: ${q(rec.requirement)}\ntitle: ${q(rec.title)}\n${rec.edge_case === true ? 'edge_case: true\n' : ''}${rec.source != null ? `source: ${q(rec.source)}\n` : ''}${isObj(rec.source_image) ? `source_image: { file: ${q(rec.source_image.file)}, region: ${q(rec.source_image.region)} }\n` : ''}${block('given')}\n${block('when')}\n${block('then')}\nby: ${rec.by}\n${rec.run != null ? `run: ${rec.run}\n` : ''}${rec.status ? `status: ${rec.status}\n` : ''}`;
  }
  // The records and files for a batch of proposed cases of one requirement (shared by the mint tool and the .feature import).
  // opts: by, run (C5 run tag), taken (ids in use), needQuote (mint: `quote` is the verbatim source, written as `source`, and the file is minted), dump.
  // Returns {files: [{id, path, quote, rec, text}]} or {error}. Structural errors come from Records.validate; the mint
  // refusals (page, spec, operation) are mintProblems, which the caller runs on each rec.
  function build(req, list, { by, taken = [], needQuote = false, dump, run } = {}) {
    const used = new Set(taken), files = [];
    for (const [i, x] of list.entries()) {
      let n = 1, id; do { id = `${req.id}-ts-${String(n++).padStart(2, '0')}`; } while (used.has(id)); used.add(id);
      const rec = { id, requirement: req.id, title: x && x.title };
      if (needQuote) {
        const quote = x && typeof x.quote === 'string' ? x.quote.trim() : '';
        if (quote) rec.source = quote;
        if (x && isObj(x.image)) rec.source_image = { file: String(x.image.file || '').trim(), region: String(x.image.region || '').trim() };
      }
      if (x && x.edge_case === true) rec.edge_case = true; // the optional marker: only ever true, unmarked is the normal path
      for (const k of STRUCTURED_KEYS) if (x && x[k] !== undefined) rec[k] = x[k];
      rec.by = by;
      if (run != null) rec.run = run;
      if (needQuote) rec.status = 'minted';
      const errs = Rec.validate('test_scenario', rec);
      if (errs.length) return { error: `Scenario ${i + 1}: ${errs.join('; ')}.` };
      if (needQuote && !rec.source && !rec.source_image) return { error: `Scenario ${i + 1}: quote the sentence of the page it comes from, or name the image and region (image) when the page shows it.` };
      files.push({ id, path: `test-scenarios/${id}.yaml`, quote: needQuote ? (rec.source || '') : '', image: rec.source_image || null, rec, text: fileText(rec, dump) });
    }
    return { files };
  }
  // The strict mint: every scenario's refusals at once, as one message the agent can act on. null when all may be minted.
  function refusal(files, ctx) {
    const lines = [];
    files.forEach((f, i) => { for (const p of mintProblems(f.rec, ctx)) lines.push(`Scenario ${i + 1} (${f.rec.title}): ${p.reason}: ${p.message}`); });
    return lines.length ? `Refused, nothing minted. Fix every point and call mint_test_scenarios again:\n${lines.join('\n')}` : null;
  }


  // ---- B3: compile a bound structured scenario to request test cases (D9). Pure. ----
  const refuse = msg => new Error(`handover refused: ${msg}`);
  // The state a generated test opens the screen in: the initial one, unless it holds data back (pending or failed), else the first that doesn't.
  function startState(spec) {
    const names = Object.keys(isObj(spec.states) ? spec.states : {});
    const ok = n => { const s = spec.states[n]; return !(isObj(s) && ((s.pending || []).length || (s.failed || []).length)); };
    const initial = names.find(n => isObj(spec.states[n]) && spec.states[n].initial === true);
    return (initial && ok(initial) ? initial : names.find(ok) || initial || names[0]) || 'ready';
  }
  // The screen a scenario is rendered on: its own, or its host's when it is an overlay. null when the scenario's spec is unknown.
  function renderScreen(scenario, specs) {
    const s = specFor(specs, scenario && scenario.screen);
    return s ? (isObj(s.host) && s.host.screen ? s.host.screen : s.screen) : null;
  }
  function fill(v, ex, id, where) {
    if (typeof v === 'string') {
      const w = WHOLE.exec(v);
      const val = name => { if (!(name in ex)) throw refuse(`scenario ${id}: ${where} has no value for {${name}}`); return ex[name]; };
      if (w) return val(w[1]);
      return v.replace(/\{([A-Za-z_][\w-]*)\}/g, (_, n) => String(val(n)));
    }
    if (Array.isArray(v)) return v.map(x => fill(x, ex, id, where));
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, ex, id, where)]));
    return v;
  }
  const serverPath = url => { const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/]*(\/.*)?$/i.exec(String(url || '')); const p = m ? m[1] || '' : String(url || ''); return p.replace(/\/+$/, ''); };
  // scenario: a bound structured record; specs: as specFor; operations: id -> {method, path, server?} | null (server is the OpenAPI
  // servers[0].url); path: where the record lives (for the file header). Throws "handover refused: ..." (no file, unknown screen or
  // operation, unfilled placeholder).
  function compile({ scenario, specs, operations, path }) {
    const id = scenario.id;
    const own = specFor(specs, scenario.screen);
    if (!own) throw refuse(`scenario ${id}: no ui spec for ${scenario.screen}`);
    const hosted = isObj(own.host) && own.host.screen;
    const render = hosted ? specFor(specs, own.host.screen) : own;
    if (!render) throw refuse(`scenario ${id}: host screen ${own.host.screen} of ${scenario.screen} has no ui spec`);
    if (typeof render.file !== 'string' || !render.file) throw refuse(`scenario ${id}: ui spec ${render.screen} has no \`file\` (the page the test renders)`);
    const steps0 = Array.isArray(scenario.steps) ? scenario.steps : [];
    const noEffect = scenario.effect == null && steps0.some(showOf);   // proves only what the screen shows: no request is waited for
    const op = noEffect ? null : typeof operations === 'function' ? operations(scenario.effect && scenario.effect.operation) : null;
    if (!op && !noEffect) throw refuse(`scenario ${id}: operation ${scenario.effect && scenario.effect.operation} is not in a pinned OpenAPI file`);
    // New-style overlays only (old-style ones keep their frozen output). The clicks that open the overlay: the page placement that anchors it; for a new-style overlay opened from another overlay
    // (anchor '<overlay screen>/<placement id>'), the clicks that open that one first, then the option.
    const hasData = sp => isObj(sp.host) && sp.host.state === undefined && isObj(sp.data) && Object.keys(sp.data).length > 0;
    const opened = [];   // the overlays the click path opens, outermost first: their own data is mocked too (testFile)
    const openers = (spec, seen = []) => {
      const h = spec.host, a = String(h.anchor), slash = a.indexOf('/');
      if (slash >= 0) {
        const src = specFor(specs, a.slice(0, slash));
        if (!src || !isObj(src.host) || seen.includes(src.screen)) throw refuse(`scenario ${id}: host anchor ${a} of ${spec.screen} is not an overlay of ${render.screen}`);
        const pl = Object.values(isObj(src.slots) ? src.slots : {}).flat().find(p => isObj(p) && p.id === a.slice(slash + 1));
        if (!pl || !isObj(pl.locator)) throw refuse(`scenario ${id}: host anchor ${a} has no locator on ${src.screen}`);
        const before = openers(src, [...seen, spec.screen]);
        if (hasData(spec)) opened.push(spec);
        return [...before, { verb: 'click', role: pl.locator.role, name: pl.locator.name }];
      }
      const anchor = Object.values(isObj(render.slots) ? render.slots : {}).flat().find(p => isObj(p) && p.id === a);
      if (!anchor || !isObj(anchor.locator)) throw refuse(`scenario ${id}: host anchor ${a} has no locator on ${render.screen}`);
      if (hasData(spec)) opened.push(spec);
      return [{ verb: 'click', role: anchor.locator.role, name: anchor.locator.name }];
    };
    const prefix = hosted ? openers(own) : [];
    const path_ = op ? `${serverPath(op.server)}${op.path}`.replace(/\{([^}]+)\}/g, ':$1') : null;
    const examples = Array.isArray(scenario.examples) ? scenario.examples : [];
    const cases = examples.map((ex, i) => {
      const where = `examples[${i}]`;
      const steps = [...prefix];
      for (const s of steps0) {
        const sv = showOf(s);
        if (sv) {
          const o = { verb: sv, role: s[sv].role, name: fill(s[sv].name, ex, id, where) };
          for (const k of ['contains', 'lacks']) if (s[k] !== undefined) o[k] = fill(s[k], ex, id, where);
          steps.push(o); continue;
        }
        const verb = verbOf(s); if (!verb) continue;
        const o = { verb, role: s[verb].role, name: s[verb].name };
        if (s.value !== undefined) o.value = fill(s.value, ex, id, where);
        steps.push(o);
      }
      if (!op) return { title: `${id} example ${i + 1}`, steps, request: null };
      const body = scenario.effect.body === undefined ? null : fill(scenario.effect.body, ex, id, where);
      return { title: `${id} example ${i + 1}`, steps, request: { method: op.method, path: path_, body } };
    });
    return { id, path: path || null, screen: render.screen, component: render.component, file: render.file, state: startState(render), ...(opened.length ? { overlays: opened.map(o => ({ screen: o.screen, state: startState(o) })) } : {}), cases };
  }

  // The text of ui-contract/tests/<screen>.scenarios.page.test.tsx: one test per (scenario, example) of the compiled scenarios of one
  // render screen (all share screen, component, file). Same input, same bytes. Vitest browser mode, like the Factory's page test.
  // What a person reads in an element, on one line (cells and rows are separated), or null when no such element is on the screen.
  const SHOWN_TEXT = `const shownText = (loc: { elements(): Element[] }): string | null => { const e = loc.elements()[0] as HTMLElement | undefined; return e ? e.innerText.replace(/\\s+/g, " ").trim() : null; };
`;
  function testFile(screen, compiled) {
    const lit = JSON.stringify;
    const list = [...compiled].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const c0 = list[0];
    const noExt = c0.file.replace(/\\/g, '/').replace(/\.[A-Za-z0-9]+$/, '');
    // see and gone: retrying checks of what the screen shows. A name is the element's whole accessible name (exact), so one row's check
    // cannot be answered by another row that merely contains it. Each failure message starts with `<title>: shows: ` and says in words
    // what should have been on the screen: the Factory tells the agent exactly that.
    const sentence = (k, s) => lit(`${k.title}: shows: ${showText(s)}`);
    const act = (s, k) => {
      if (s.verb === 'see' || s.verb === 'gone') {
        const loc = `page.getByRole(${lit(s.role)}, { name: ${lit(s.name)}, exact: true })`;
        if (s.verb === 'gone') return `await expect.poll(() => ${loc}.elements().length, { message: ${sentence(k, s)} }).toBe(0);`;
        const lines = [`await expect.element(${loc}, { message: ${sentence(k, { ...s, contains: undefined, lacks: undefined })} }).toBeVisible();`];
        if (s.contains !== undefined) lines.push(`await expect.poll(() => shownText(${loc}) ?? "", { message: ${sentence(k, { ...s, lacks: undefined })} }).toContain(${lit(squash(s.contains))});`);
        if (s.lacks !== undefined) lines.push(`await expect.poll(() => { const t = shownText(${loc}); return t !== null && !t.includes(${lit(squash(s.lacks))}); }, { message: ${sentence(k, s)} }).toBe(true);`);
        return lines.join('\n    ');
      }
      const loc = `page.getByRole(${lit(s.role)}, { name: ${lit(s.name)} })`;
      if (s.verb === 'fill') return `await ${loc}.fill(${lit(String(s.value))});`;
      if (s.verb === 'select') return `await ${loc}.selectOptions(${lit(String(s.value))});`;
      return `await ${loc}.click();`;
    };
    // Overlays the click paths open: the popup's own GETs (e.g. its option list) need handlers too. Imported once per screen.
    const ovScreens = [...new Set(list.flatMap(c => (c.overlays || []).map(o => o.screen)))];
    const ovName = scr => `overlay${ovScreens.indexOf(scr)}`;
    const tests = [];
    for (const c of list) for (const k of c.cases) {
      const r = k.request;
      tests.push(`  test(${lit(k.title)}, async () => {${r ? `
    let sent: unknown = undefined;` : ''}
    worker.use(
      ...handlersFor(spec as any, ${lit(c.state)}),${r ? `
      http.${r.method.toLowerCase()}(${lit(r.path)}, async ({ request }) => {
        const text = await request.clone().text();
        sent = text ? JSON.parse(text) : null;
        return new HttpResponse(null, { status: 204 });
      }),` : ''}${(c.overlays || []).map(o => `\n      ...handlersFor(${ovName(o.screen)} as any, ${lit(o.state)}),`).join('')}
    );
    await render(<Setup><div data-testid="ui-root"><Page /></div></Setup>);
    await expect.element(page.getByTestId("ui-root")).toBeInTheDocument();
${k.steps.map(x => `    ${act(x, k)}`).join('\n')}${r ? `
    await expect.poll(() => sent, { message: ${lit(`${k.title}: ${r.method} ${r.path} body`)} }).toEqual(${lit(r.body)});` : ''}
  });
`);
    }
    const shows = list.some(c => c.cases.some(k => k.steps.some(x => x.verb === 'see' || x.verb === 'gone')));
    return `// GENERATED by designc from ${list.map(c => c.path || c.id).join(', ')}. Do not edit.
import React from "react";
import { describe, test, expect } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { http, HttpResponse } from "msw";
import spec from "../specs/${screen}.json";
${ovScreens.map(o => `import ${ovName(o)} from "../specs/${o}.json";\n`).join('')}import * as PageModule from "../../${noExt}";
import { handlersFor, useWorker } from "../preview/vitest-ui";

const Page = ((PageModule as any)[${lit(c0.component)}] ?? (PageModule as any).default) as React.ComponentType;
const setups = import.meta.glob("../setup.{tsx,jsx}", { eager: true }) as Record<string, { default?: React.ComponentType<{ children: React.ReactNode }> }>;
const Setup = Object.values(setups)[0]?.default ?? (({ children }: { children: React.ReactNode }) => <>{children}</>);
${shows ? SHOWN_TEXT : ''}
describe(${lit(`${screen} scenarios`)}, () => {
  const worker = useWorker();

${tests.join('\n')}});
`;
  }


  // ---- B4: gate clauses and BR coverage. Pure. ----
  const parsedSpecs = specs => {
    const out = [];
    for (const f of specs || []) {
      let s = f;
      if (f && typeof f.text === 'string') { try { s = JSON.parse(f.text); } catch { continue; } if (isObj(s) && !s.screen && f.path) s.screen = f.path.split('/').pop().replace(/\.json$/, ''); }
      if (isObj(s) && typeof s.screen === 'string') out.push(s);
    }
    return out;
  };
  // specs: [{path, text}] (the ui/specs files), testScenarios: parsed records with `_path`. Returns gate clauses of kind `scenario`:
  //  - a `commits: true` click transition needs a bound structured scenario with examples, rendered on the same screen (its host's when
  //    the spec is an overlay), with a step clicking that locator: {screen, requirement: the spec's ticket}
  //  - a structured scenario with open questions blocks: {scenario, requirement, path}
  function clauses({ specs = [], testScenarios = [] } = {}) {
    const out = [];
    const all = (testScenarios || []).filter(r => Rec.isStructuredScenario(r));
    for (const spec of parsedSpecs(specs).sort((a, b) => (a.screen < b.screen ? -1 : a.screen > b.screen ? 1 : 0))) {
      const render = isObj(spec.host) && spec.host.screen ? spec.host.screen : spec.screen;
      for (const t of Array.isArray(spec.transitions) ? spec.transitions : []) {
        if (!isObj(t) || t.commits !== true || !isObj(t.on) || !isObj(t.on.click)) continue;
        const covered = all.some(r => r.status === 'bound' && Array.isArray(r.examples) && r.examples.length > 0 && renderScreen(r, specs) === render
          && (Array.isArray(r.steps) ? r.steps : []).some(st => isObj(st) && same(st.click, t.on.click)));
        if (!covered) out.push({ kind: 'scenario', text: `${spec.screen}: committing "${t.on.click.name}" (${t.from} \u2192 ${t.to}) has no bound test scenario with examples`, screen: spec.screen, ...(spec.ticket != null ? { requirement: String(spec.ticket) } : {}) });
      }
    }
    for (const r of all) {
      const n = (Array.isArray(r.questions) ? r.questions : []).filter(x => typeof x === 'string' && x.trim()).length;
      if (n) out.push({ kind: 'scenario', text: `${r.id}: ${n} open question(s) block binding`, scenario: String(r.id), ...(r.requirement != null ? { requirement: String(r.requirement) } : {}), ...(r._path ? { path: r._path } : {}) });
    }
    return out;
  }
  // D6: how much of a requirement page a structured scenario quotes. Shown, never a gate clause.
  function coverage(pageText, scenarios = []) {
    const all = sentences(pageText);
    const sources = (scenarios || []).filter(r => Rec.isStructuredScenario(r) && typeof r.source === 'string' && squash(r.source)).map(r => squash(r.source));
    const uncovered = all.filter(s => !sources.some(src => covers(src, s)));
    return { covered: all.length - uncovered.length, total: all.length, uncovered };
  }

  // ---- C5: variance between two extractions of one requirement page. Pure. ----
  const canon = v => Array.isArray(v) ? `[${v.map(canon).join(',')}]` : isObj(v) ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v === undefined ? null : v);
  const leaf = v => Array.isArray(v) ? v.map(leaf) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, leaf(x)])) : v === null || v === undefined ? null : String(v);
  const RUN_TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
  const validRun = s => typeof s === 'string' && RUN_TAG.test(s);
  const minted = r => Rec.isStructuredScenario(r) && r.status !== 'bound';
  // Which earlier run a new call compares with. recs: parsed records (any requirement, any status).
  function earlierRun(recs, requirement, run) {
    const tags = [...new Set((recs || []).filter(r => minted(r) && r.requirement === requirement && typeof r.run === 'string' && r.run).map(r => r.run))].sort();
    if (!tags.length) return { tag: null };
    if (tags.includes(run)) return { error: `run ${run} already has minted scenarios for ${requirement}: give the second extraction a different run tag` };
    if (tags.length > 1) return { error: `${requirement} has minted scenarios from more than one earlier run (${tags.join(', ')}): variance compares two runs; bind or delete one set first` };
    return { tag: tags[0] };
  }
  // What a requirement already has: every test scenario record (flat or structured), by run tag. Pure.
  // recs: parsed records (any requirement). A record with no run tag is counted under run null; runs sort by tag, null last.
  function existingFor(recs, requirement) {
    const by = new Map();
    for (const r of recs || []) {
      if (!isObj(r) || r.requirement !== requirement) continue;
      const tag = typeof r.run === 'string' && r.run ? r.run : null;
      const e = by.get(tag) || { tag, count: 0, bound: 0, minted: 0 };
      e.count++; if (r.status === 'bound') e.bound++; else e.minted++;
      by.set(tag, e);
    }
    const runs = [...by.values()].sort((x, y) => x.tag === y.tag ? 0 : x.tag === null ? 1 : y.tag === null ? -1 : x.tag < y.tag ? -1 : 1);
    return { total: runs.reduce((n, e) => n + e.count, 0), bound: runs.reduce((n, e) => n + e.bound, 0), minted: runs.reduce((n, e) => n + e.minted, 0), runs };
  }
  // "a: 5 minted, b: 4 bound" (a run with both: "a: 3 minted, 2 bound"; no tag: "untagged").
  const describeRuns = ex => ex.runs.map(e => `${e.tag === null ? 'untagged' : e.tag}: ${[e.minted ? `${e.minted} minted` : '', e.bound ? `${e.bound} bound` : ''].filter(Boolean).join(', ')}`).join(', ');
  // The first run tag (b, c, ... z) no scenario of the requirement uses; 'a' when none does.
  function nextRun(recs, requirement) {
    const used = new Set(existingFor(recs, requirement).runs.map(e => e.tag));
    for (let i = 0; i < 26; i++) { const t = String.fromCharCode(97 + i); if (!used.has(t)) return t; }
    for (let i = 2; ; i++) if (!used.has(`a${i}`)) return `a${i}`;
  }
  // The mint tool's own guard: minted (unbound) scenarios under the same run tag block a second mint; bound ones never do.
  // run may be missing: the untagged minted ones are then the same run. Returns an error text or null.
  function mintRunConflict(recs, requirement, run) {
    const tag = typeof run === 'string' && run ? run : null;
    const e = existingFor(recs, requirement).runs.find(x => x.tag === tag);
    if (!e || !e.minted) return null;
    return `${tag === null ? 'The untagged run' : `Run ${tag}`} already has ${e.minted} minted (unbound) scenario${e.minted === 1 ? '' : 's'} for ${requirement}: use another run tag, or ask the person whether to draft again`;
  }
  const covers = (src, sentence) => src.includes(sentence) || sentence.includes(src);

  // The comparable form of one structured scenario. Placeholders are renamed {1}, {2}, ... by first appearance.
  function normalise(rec, entities) {
    const Core_ = typeof Core !== 'undefined' ? Core : require('./core.js');
    const names = [];
    const note = v => { for (const n of placeholders(v)) if (!names.includes(n)) names.push(n); };
    const steps0 = Array.isArray(rec.steps) ? rec.steps : [];
    steps0.forEach(s => note(isObj(s) ? s.value : null));
    const sortedWalk = x => { if (typeof x === 'string') note(x); else if (Array.isArray(x)) x.forEach(sortedWalk); else if (isObj(x)) Object.keys(x).sort().forEach(k => sortedWalk(x[k])); };
    sortedWalk(rec.effect && rec.effect.body);
    const ren = s => typeof s === 'string' ? s.replace(/\{([A-Za-z_][\w-]*)\}/g, (m, n) => names.includes(n) ? `{${names.indexOf(n) + 1}}` : m) : s;
    const steps = steps0.map(s => { const verb = verbOf(s); return verb ? { verb, role: s[verb].role, name: s[verb].name, value: s.value === undefined ? null : ren(s.value) } : null; }).filter(Boolean);
    const rows = m => {
      const out = {};
      if (!isObj(m)) return out;
      for (const [k, v] of Object.entries(m)) {
        const r = Core_.resolveEntity(entities, k);
        const key = r.error ? k : `${r.entity.pack}/${r.entity.name}`;
        out[key] = (out[key] || []).concat((Array.isArray(v) ? v : []).map(leaf));
      }
      for (const k of Object.keys(out)) out[k] = out[k].map(r => canon(r)).sort();
      return out;
    };
    const examples = (Array.isArray(rec.examples) ? rec.examples : []).filter(isObj).map(ex => {
      const vals = {};
      names.forEach((n, i) => { if (n in ex) vals[i + 1] = String(ex[n]); });
      const extra = {};
      for (const [k, v] of Object.entries(ex)) if (k !== 'title' && k !== 'given' && k !== 'then' && k !== 'request' && !names.includes(k)) extra[k] = leaf(v);
      const given = rows(ex.given), then = rows(ex.then);
      return { input: canon(ex.request === undefined ? { vals, given } : { vals, given, request: leaf(ex.request) }), output: canon({ then, extra }), given: Object.keys(given), then: Object.keys(then) };
    });
    return { screen: rec.screen, operation: rec.effect && rec.effect.operation, steps, examples };
  }
  const sentences = pageText => {
    const text = squash(String(pageText == null ? '' : pageText).replace(/<[^>]*>/g, ' '));
    return (text.match(/[^.!?]+[.!?]*/g) || []).map(squash).filter(x => /[A-Za-z0-9]/.test(x));
  };
  // How the examples of two runs differ: a list of details, empty when they agree.
  function exampleDetails(ea, eb) {
    if (!ea.length && !eb.length) return [];
    if (!ea.length || !eb.length) return ['one run has none'];
    const ents = (xs, f) => [...new Set(xs.flatMap(x => x[f]))].sort().join(',');
    const out = [];
    if (ents(ea, 'given') !== ents(eb, 'given') || ents(ea, 'then') !== ents(eb, 'then')) out.push('rows on different entities');
    const outs = xs => { const m = new Map(); for (const x of xs) m.set(x.input, (m.get(x.input) || new Set()).add(x.output)); return m; };
    const ma = outs(ea), mb = outs(eb);
    for (const [k, s] of ma) if (mb.has(k) && [...s].sort().join('|') !== [...mb.get(k)].sort().join('|')) { out.push('a different outcome for the same input'); break; }
    return out;
  }
  const FIELD_ORDER = ['screen', 'steps', 'operation', 'examples'];
  // a, b: {run, scenarios: [rec]} (a is the earlier run). opts: {pageText, entities}.
  // Returns [{sentence, fields, question, targets: {a: [id], b: [index]}}], one per disagreeing key, in page order.
  // A case only an image supports has no sentence to match on, and its region is free text, so it is keyed by what both
  // extractions must agree on: the image, the screen and the set of controls its steps touch (role and name, from the spec).
  // Controls one run reads off the image and the other does not are then a key with cases on one side only: a question.
  function imageKey(rec) {
    const img = isObj(rec && rec.source_image) ? rec.source_image : null;
    if (!img || typeof img.file !== 'string' || !img.file.trim()) return '';
    const controls = [...new Set((Array.isArray(rec.steps) ? rec.steps : []).map(st => { const v = verbOf(st); return v ? locText(st[v]) : null; }).filter(Boolean))].sort();
    return `image ${img.file}, screen ${rec.screen}, controls ${controls.length ? controls.join(', ') : 'none'}`;
  }
  function diffRuns(a, b, { pageText, entities } = {}) {
    const side = run => (run && Array.isArray(run.scenarios) ? run.scenarios : []).map((rec, index) => {
      const src = squash(rec && rec.source || '');
      return { rec, index, src, ik: src ? '' : imageKey(rec) };
    }).filter(x => Rec.isStructuredScenario(x.rec) && (x.src || x.ik));
    const SA = side(a), SB = side(b);
    const sents = [...new Set(sentences(pageText))];
    const loose = [...new Set([...SA, ...SB].filter(x => x.src && !sents.some(s => covers(x.src, s))).map(x => x.src))].sort();
    const images = [...new Set([...SA, ...SB].filter(x => x.ik).map(x => x.ik))].sort();
    const out = []; let compared = 0;
    for (const key of [...sents, ...loose, ...images]) {
      const isSent = sents.includes(key), isImage = images.includes(key) && !isSent && !loose.includes(key);
      const inKey = x => isImage ? x.ik === key : !!x.src && (isSent ? covers(x.src, key) : x.src === key);
      const KA = SA.filter(inKey), KB = SB.filter(inKey);
      if (!KA.length && !KB.length) continue;
      compared++;
      let fields = [], parts = [];
      if (KA.length !== KB.length) { fields = ['cases']; parts = [`the number of cases (${KA.length} and ${KB.length})`]; }
      else {
        const norm = x => ({ ...x, n: normalise(x.rec, entities) });
        const head = x => canon({ screen: x.n.screen, operation: x.n.operation, steps: x.n.steps });
        const sort = xs => xs.map(norm).sort((p, q) => { const hp = head(p), hq = head(q); return hp < hq ? -1 : hp > hq ? 1 : 0; });
        const pa = sort(KA), pb = sort(KB), used = new Set(), pairs = [], left = [];
        for (const x of pa) { const j = pb.findIndex((y, i) => !used.has(i) && head(y) === head(x)); if (j >= 0) { used.add(j); pairs.push([x, pb[j]]); } else left.push(x); }
        const rest = pb.filter((_, i) => !used.has(i));
        left.forEach((x, i) => pairs.push([x, rest[i]]));
        const found = {};
        for (const [x, y] of pairs) {
          if (x.n.screen !== y.n.screen) found.screen = found.screen || `screen (${x.n.screen} or ${y.n.screen})`;
          if (canon(x.n.steps) !== canon(y.n.steps)) found.steps = found.steps || 'steps';
          if (x.n.operation !== y.n.operation) found.operation = found.operation || `operation (${x.n.operation} or ${y.n.operation})`;
          const d = exampleDetails(x.n.examples, y.n.examples);
          if (d.length) found.examples = found.examples || `examples (${d.join('; ')})`;
        }
        fields = FIELD_ORDER.filter(f => found[f]); parts = fields.map(f => found[f]);
      }
      if (!fields.length) continue;
      out.push({
        sentence: key, fields,
        question: isImage
          ? (fields[0] === 'cases' && (!KA.length || !KB.length)
            ? `Variance: only one of two extractions read a case from ${key}. Does the image show it?`
            : `Variance: two extractions of ${key} disagree on ${parts.join(', ')}. Which does the image mean?`)
          : `Variance: two extractions of "${key}" disagree on ${parts.join(', ')}. Which does the page mean?`,
        targets: { a: KA.map(x => String(x.rec.id)).sort(), b: KA.length ? [] : KB.map(x => x.index).sort((p, q) => p - q) },
      });
    }
    Object.defineProperty(out, 'compared', { value: compared, enumerable: false });
    return out;
  }
  // Where each question goes. diffs: diffRuns output; earlier: [{path, rec}] of the earlier run; list: the raw `scenarios` arguments of the
  // second call (index-aligned with b.scenarios). {updates: [{path, rec, added: [question]}], mint: [scenarioArgs]}.
  function varianceWrites(diffs, earlier, list) {
    const add = (qs, q) => (qs.some(x => String(x).trim() === q.trim()) ? null : [...qs, q]);
    const updates = [];
    for (const e of earlier || []) {
      let qs = Array.isArray(e.rec.questions) ? [...e.rec.questions] : [], added = [];
      for (const d of diffs) if (d.targets.a.includes(String(e.rec.id))) { const n = add(qs, d.question); if (n) { qs = n; added.push(d.question); } }
      if (added.length) updates.push({ path: e.path, rec: { ...e.rec, questions: qs }, added });
    }
    const idx = [...new Set(diffs.flatMap(d => d.targets.b))].sort((x, y) => x - y);
    const mint = idx.map(i => {
      let qs = Array.isArray(list[i] && list[i].questions) ? [...list[i].questions] : [];
      for (const d of diffs) if (d.targets.b.includes(i)) qs = add(qs, d.question) || qs;
      return { ...list[i], questions: qs };
    });
    return { updates, mint };
  }
  return { hasShowStep, stepSentence, showText, showWarnings, clauses, coverage, diffRuns, imageKey, earlierRun, existingFor, describeRuns, nextRun, mintRunConflict, varianceWrites, covers, testFile, compile, startState, renderScreen, mintProblems, rowProblems, requestProblems, requestOf, bindProblem, specFor, locators, build, fileText, refusal };
})();
if (typeof module === 'object' && module.exports) module.exports = TestScenarios;
