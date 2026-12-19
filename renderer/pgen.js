/* designc desktop: draft a P model from the C4 model, and write a design document for an AI P generator. Pure, no I/O,
   no dependencies, never reads a file. Dual-load like renderer/pmodel.js: <script src="pgen.js"> in the renderer,
   require('./renderer/pgen.js') from the CLI and tests. Nothing here runs P (the compiler is not part of designc); it
   writes text that follows the idioms of the P tutorials, and renderer/pmodel.js can read it back.

   draft(model, {elements, domain, slug}) -> {files: [{path, text}], mapping: {<element label, e.g. Sys/Container>: [machine]}, notes: [sentence]}
   designDoc(model, {elements, domain, slug}) -> markdown (the shape of PeasyAI's system_design_docs)
   mappingLines(mapping) -> "<element label>: d.p.machine \"M\"" lines to add to the model, one per element (the label is the element's full path, Sys/Container)
   model is Core.parse's result (elements Map, rels). elements are names (or ids) of containers and components, default every
   element on a relationship that is `d.interaction async` or names a `d.delivery`. domain is a pack as Domain.read gives it
   (`.pack`), or a list of them, or {packs: [...]}; a relationship's `d.message` that a pack defines gets that event's fields.

   What a relationship declares becomes the environment P explores (the Link machine is the network or broker between the ends):
     d.delivery at-least-once  the link may deliver a message again (up to two extra copies, chosen with $)
     d.delivery at-most-once   the link may drop a message ($)
     d.retry + d.retry.max N   the link may lose a request or its answer; the sender retries up to N times, then gives up
     d.idempotent yes          the consumer remembers ids and applies each once; the spec checks that it does
     d.interaction async       a liveness spec: every request is eventually applied (or the sender gave up)
   exactly-once, or nothing declared, is a plain send. Reordering needs no code: sends from different machines interleave. */
const PGen = (() => {
  // ---------- names ----------
  // P identifiers are ASCII. A letter with a diacritic loses the mark (Café -> Cafe), a few Latin letters have a fixed spelling (ß -> ss), and any
  // other character becomes x<hex code point> (日 -> x65e5), so the result is deterministic and two different names stay different
  // (the machine-name uniqueness pass numbers the ones that still collide, e.g. Café and Cafe).
  const LATIN = { 'ß': 'ss', 'æ': 'ae', 'Æ': 'AE', 'œ': 'oe', 'Œ': 'OE', 'ø': 'o', 'Ø': 'O', 'đ': 'd', 'Đ': 'D', 'ł': 'l', 'Ł': 'L', 'ð': 'd', 'Ð': 'D', 'þ': 'th', 'Þ': 'TH', 'ı': 'i' };
  const ascii = s => {
    let out = '';
    for (const ch of String(s == null ? '' : s)) {
      if (ch.charCodeAt(0) < 128) { out += ch; continue; }
      if (LATIN[ch]) { out += LATIN[ch]; continue; }
      const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (base && [...base].every(c => c.charCodeAt(0) < 128)) out += base;
      else if (/[\p{L}\p{N}]/u.test(ch)) out += ' x' + ch.codePointAt(0).toString(16) + ' ';
      else out += ' ';
    }
    return out;
  };
  const words = s => ascii(s).split(/[^A-Za-z0-9]+/).filter(Boolean);
  const pascal = s => { const w = words(s).map(x => x[0].toUpperCase() + x.slice(1)).join(''); return /^[0-9]/.test(w) ? 'E' + w : w; };
  const kebab = s => words(s).join('-').toLowerCase();
  const isMap = v => v != null && typeof v === 'object' && !Array.isArray(v);
  const andList = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const unique = (name, used) => { let n = name, i = 2; while (used.has(n)) n = name + i++; used.add(n); return n; };

  // ---------- domain packs to P types ----------
  const PRIM = { string: 'string', int: 'int', decimal: 'float', bool: 'bool', date: 'string', datetime: 'string', money: 'float', percent: 'float', id: 'int' };
  function packList(domain) {
    const xs = domain == null ? [] : Array.isArray(domain) ? domain : Array.isArray(domain.packs) ? domain.packs : [domain];
    return xs.map(p => (p && p.pack ? p.pack : p)).filter(p => isMap(p) && Array.isArray(p.events));
  }
  // One pack field as a P type; a value object becomes its own type t<Name> (collected in `values`, once).
  function fieldType(f, pack, values) {
    if (f.ref != null) return 'int';
    if (f.oneOf) return 'string';
    const t = f.type;
    if (PRIM[t]) return PRIM[t];
    const v = (pack.values || []).find(x => x.name === t);
    if (!v) return 'string';
    if (!values.has(t)) { values.set(t, null); values.set(t, v.fields.map(g => ({ name: g.name, type: fieldType(g, pack, values) }))); }
    return 't' + t;
  }

  // ---------- reading the model ----------
  const get = (r, k) => { const v = (r.props || {})[k]; return v == null || v === '' ? null : String(v).trim(); };
  const isAsync = r => get(r, 'd.interaction') === 'async' || get(r, 'd.delivery') != null;
  const elLabel = (model, e) => { try { return model.label(e.id) || e.name; } catch { return e.name; } };
  const resolve = (els, name) => {
    const n = String(name).trim(), l = n.toLowerCase();
    return els.find(e => e.name === n) || els.find(e => e.id === n || e.ident === n) || els.find(e => e.name.toLowerCase() === l || String(e.id).toLowerCase() === l) || null;
  };

  // Everything draft and designDoc say, worked out once.
  function analyse(model, opts) {
    const o = opts || {}, notes = [];
    const els = model && model.elements ? [...model.elements.values()] : [];
    const allRels = model && Array.isArray(model.rels) ? model.rels : [];
    let chosen = [];
    const explicit = Array.isArray(o.elements) && o.elements.length;
    if (explicit) {
      for (const n of o.elements) { const e = resolve(els, n); if (e) { if (!chosen.includes(e)) chosen.push(e); } else notes.push(`No element is called "${n}" in the model, so it is left out.`); }
    } else {
      const ids = new Set(); for (const r of allRels) if (isAsync(r)) { ids.add(r.src); ids.add(r.dst); }
      chosen = els.filter(e => ids.has(e.id));
      if (!chosen.length) {
        const syncRetry = allRels.filter(r => get(r, 'd.retry') && !isAsync(r)).map(r => `${model.elements.get(r.src).name} -> ${model.elements.get(r.dst).name}`);
        notes.push(`No relationship is async or names a d.delivery, so there is nothing to draft.${syncRetry.length ? ` ${syncRetry.join(', ')} declares d.retry but is sync, which is not selected by default.` : ''} Pass the elements to model.`);
      }
    }
    const sel = new Set(chosen.map(e => e.id));
    const elements = els.filter(e => sel.has(e.id));
    const used = new Set(), machine = new Map();
    for (const e of elements) {
      const nm = unique(pascal(e.name) || 'Element', used);
      if (nm !== pascal(e.name)) notes.push(`${e.name} and another element both give the machine name ${pascal(e.name)}; this one is ${nm}.`);
      machine.set(e.id, nm);
    }
    const inScope = allRels.filter(r => sel.has(r.src) && sel.has(r.dst));
    for (const r of inScope) if (r.src === r.dst) notes.push(`${model.elements.get(r.src).name} calls itself ("${r.description || ''}"); a relationship to itself is not drafted.`);
    const packs = packList(o.domain), values = new Map();
    const packEvent = n => { for (const p of packs) { const e = p.events.find(x => x.name === n); if (e) return { e, p }; } return null; };
    const baseUsed = new Set(), linkUsed = new Set();
    const rels = [];
    for (const r of inScope.filter(x => x.src !== x.dst)) {
      const src = model.elements.get(r.src), dst = model.elements.get(r.dst);
      const label = `${src.name} -> ${dst.name}${r.description ? ` "${r.description}"` : ''}`;
      const msg = get(r, 'd.message');
      let base = pascal(msg || r.description) || `${machine.get(r.src)}To${machine.get(r.dst)}`;
      if (baseUsed.has(base)) { const b2 = unique(base + machine.get(r.dst), baseUsed); notes.push(`${label}: the event name ${base} is taken by another relationship, so this one is e${b2}.`); base = b2; } else baseUsed.add(base);
      const interaction = get(r, 'd.interaction'), delivery = get(r, 'd.delivery'), idem = get(r, 'd.idempotent');
      const retryKind = get(r, 'd.retry'), retry = !!retryKind && !['no', 'none', 'false'].includes(retryKind);
      let retryMax = 0;
      if (retry) {
        const m = Number.parseInt(get(r, 'd.retry.max'), 10);
        if (Number.isFinite(m) && m >= 0) retryMax = m;
        else { retryMax = 3; notes.push(`${label}: d.retry ${retryKind} has no d.retry.max; the sender retries 3 times in the draft. Set d.retry.max to the real bound.`); }
        if (retryMax > 10) notes.push(`${label}: d.retry.max ${retryMax} is used as declared, but P explores every interleaving of that many retries; a bound this high makes p check very slow. Use the real bound or lower it for the proof.`);
        if (retryKind === 'backoff') notes.push(`${label}: backoff delays are not modelled (P has no time); the retries still happen in any order against the other messages.`);
      }
      const dup = delivery === 'at-least-once', atMostOnce = delivery === 'at-most-once';
      if (delivery && !['at-least-once', 'at-most-once', 'exactly-once'].includes(delivery)) notes.push(`${label}: d.delivery "${delivery}" is not at-least-once, at-most-once or exactly-once; it is sent as a plain message.`);
      const link = dup || atMostOnce || retry;
      const tracked = link || interaction === 'async';
      const canLose = atMostOnce || retry;
      const dedupe = idem === 'yes' && (dup || retry);
      const safety = dedupe, liveness = tracked && !(atMostOnce && !retry);
      if ((dup || retry) && idem !== 'yes') notes.push(`${label}: ${dup ? 'at-least-once delivery' : 'a retry'} can deliver the same message twice and ${idem === 'no' ? 'd.idempotent is no' : 'd.idempotent is not declared'}, so ${dst.name} applies it twice. No at-most-once spec is drafted; declare d.idempotent yes (and make it true) or handle duplicates by design.`);
      if (atMostOnce && !retry) notes.push(`${label}: at-most-once with no retry may lose the message, so no liveness spec is drafted; the property is only that it is never applied twice.`);
      if (!link && interaction === 'async') notes.push(`${label}: async with ${delivery === 'exactly-once' ? 'exactly-once delivery' : 'no d.delivery'}, so it is a plain send with no failure environment. Declare d.delivery to have P explore duplicates or loss.`);
      if (!link && interaction !== 'async') notes.push(`${label}: a sync call with no d.retry or d.delivery is a plain message; it has no failure environment.`);
      if (get(r, 'd.concurrency')) notes.push(`${label}: d.concurrency ${get(r, 'd.concurrency')} is not modelled here; see sample-registry/behaviour/bookings-writes.p for a two-writer model.`);
      if (interaction === 'async' || dup) notes.push(`${label}: reordering needs no code: the link relays in order, but sends from different machines and retries interleave in every order P can reach.`);
      // The payload: the pack event's fields when a pack defines d.message, else a placeholder request.
      let fields, fromPack = null;
      const pe = msg ? packEvent(msg) : null;
      if (pe && pe.e.fields.length) { fromPack = pe.p.id; fields = pe.e.fields.map(f => ({ name: f.name, type: fieldType(f, pe.p, values), ref: f.ref || null })); }
      else {
        if (msg && !pe) notes.push(`${label}: d.message ${msg} is not in the domain pack${packs.length ? 's given' : ' (none was given)'}, so the payload is a placeholder (id, detail). Replace it with the event's fields.`);
        else if (msg && pe) notes.push(`${label}: the pack event ${msg} has no fields, so the payload is a placeholder (id, detail).`);
        else notes.push(`${label}: no d.message, so the event e${base} is named from the description and its payload is a placeholder (id, detail). Set d.message to a pack event to type it.`);
        fields = [{ name: 'id', type: 'int' }, { name: 'detail', type: 'string' }];
      }
      // The correlation key the specs and dedupe use: the first int field, else the first string field, else the first field.
      let key = fields.find(f => f.type === 'int') || fields.find(f => f.type === 'string') || fields[0];
      const keySettable = key.type === 'int' || key.type === 'string';
      if (!keySettable) notes.push(`${label}: the payload has no int or string field to key on, so ${key.name} is used and MkE${base} leaves it at its default; set it.`);
      const lname = unique(`${machine.get(r.src)}To${machine.get(r.dst)}Link`, linkUsed);
      rels.push({ rel: r, src, dst, srcM: machine.get(r.src), dstM: machine.get(r.dst), label, base, ev: 'e' + base, type: 't' + base, fields, key, keySettable, fromPack, msg,
        interaction, delivery, idem, retry, retryKind, retryMax, dup, atMostOnce, canLose, link, tracked, dedupe, safety, liveness, linkName: lname });
    }
    // Machines with no incoming relationship start the work; the others forward when they have applied a message.
    const mach = elements.map(e => {
      const name = machine.get(e.id), out = rels.filter(x => x.src.id === e.id), inc = rels.filter(x => x.dst.id === e.id);
      return { el: e, name, out, inc, root: !inc.length };
    });
    if (rels.length && !mach.some(m => m.root && m.out.length)) notes.push('Every selected element receives a message, so none starts the work: add a trigger (a TestDriver or a root machine) before this runs anything.');
    notes.push('Crash and restart are not drafted. To have P stop a machine, add Tutorial/Common/FailureInjector (it sends eShutDown) and handle it with `raise halt;`; state kept in memory is lost on a crash, so say where each machine keeps its state.');
    // Keyed by the element's full label (Sys/Container/Component, as d.p.machine consumers and the gate name elements), so same-named
    // elements in different systems each keep their machine.
    const mapping = {};
    for (const m of mach) { const k = elLabel(model, m.el); mapping[k in mapping ? m.el.id : k] = [m.name]; }
    const slug = o.slug ? kebab(o.slug) : explicit ? defaultSlug(elements) : `${kebab(model && model.name) || 'model'}-async`;
    return { model, elements, mach, rels, values, notes, mapping, slug, projectName: pascal(slug) || 'Generated', dir: `behaviour/generated/${slug}`, packs };
  }
  function defaultSlug(elements) {
    const ks = elements.map(e => kebab(e.name)).filter(Boolean);
    if (!ks.length) return 'empty';
    return ks.length <= 3 ? ks.join('-') : `${ks.slice(0, 2).join('-')}-plus${ks.length - 2}`;
  }
  const semantics = x => [x.interaction || 'interaction not declared', x.delivery ? `delivery ${x.delivery}` : null, x.idem ? `idempotent ${x.idem}` : null,
    x.retry ? `retry ${x.retryKind}, at most ${x.retryMax}` : null].filter(Boolean).join(', ');

  // ---------- the P text ----------
  const HEAD = '// Generated by designc (PGen.draft) from the C4 model. Deterministic: the same model and options give the same text.\n// Hand-edit freely; designc never overwrites a file that exists.\n';
  const block = lines => lines.join('\n') + '\n';

  function eventsFile(A) {
    const L = [HEAD, '// Payload types and events. Events are e<Name>; the payload is the pack event\'s fields where d.message names one.', ''];
    for (const [n, fs] of A.values) L.push(`// Value object ${n} of the domain pack.`, `type t${n} = (${fs.map(f => `${f.name}: ${f.type}`).join(', ')});`, '');
    for (const x of A.rels) {
      L.push(`// ${x.label}: ${semantics(x)}.`);
      if (!x.fromPack) L.push('// TODO: replace detail with the business fields of this message.');
      L.push(`type ${x.type} = (${x.fields.map(f => `${f.name}: ${f.type}`).join(', ')});`, `event ${x.ev}: ${x.type};`);
      if (x.tracked) L.push(`event ${x.ev}Requested: ${x.key.type};  // announced by ${x.srcM} when it first sends a message; only specs observe it`, `event ${x.ev}Applied: ${x.key.type};  // announced by ${x.dstM} when it applies a message; only specs observe it`);
      if (x.retry) L.push(`event ${x.ev}Acked: ${x.key.type};  // the link tells ${x.srcM} the request was answered`, `event ${x.ev}Failed: ${x.key.type};  // the link tells ${x.srcM} the request or its answer was lost`, `event ${x.ev}GaveUp: ${x.key.type};  // announced by ${x.srcM} after the last retry fails`);
      L.push(`fun Mk${x.base}(id: int) : ${x.type} {`, `  var m: ${x.type};`);
      if (x.keySettable) L.push(`  m.${x.key.name} = ${x.key.type === 'int' ? 'id' : 'format("{0}", id)'};`);
      L.push('  return m;', '}', '');
    }
    return block(L);
  }

  function machineFile(A, m) {
    const outs = m.out, incs = m.inc;
    const cfgT = `t${m.name}Config`, cfgE = `e${m.name}Config`, outVar = x => `out${x.base}`;
    const L = [HEAD, `// ${m.el.name} (${m.el.kind}${m.el.technology ? `, ${m.el.technology}` : ''}). Add to the model:  d.p.machine "${m.name}"`];
    if (m.el.kind === 'softwareSystem' || (m.el.tags && m.el.tags.has && m.el.tags.has('External'))) L.push('// An external or whole-system element: this is an abstract stand-in for it, not its internals.');
    if (!m.root && !outs.length) L.push('// It only receives; its handlers are the places to check the consumer\'s behaviour.');
    L.push('');
    if (outs.length) L.push(`type ${cfgT} = (${outs.map(x => `${outVar(x)}: machine`).join(', ')});`, `event ${cfgE}: ${cfgT};`, '');
    L.push(`machine ${m.name} {`);
    for (const x of outs) {
      L.push(`  var ${outVar(x)}: machine;  // ${x.link ? `the ${x.linkName} to ${x.dstM}` : x.dstM}`);
      if (x.retry) L.push(`  var pending${x.base}: map[${x.key.type}, ${x.type}];  // sent, not yet answered`, `  var attempts${x.base}: map[${x.key.type}, int];  // retries used so far`);
    }
    for (const x of incs) if (x.dedupe) L.push(`  var seen${x.base}: set[${x.key.type}];  // d.idempotent yes: ids already applied`);
    if (!m.root && outs.length) L.push('  var nextId: int;');
    if (L[L.length - 1] !== `machine ${m.name} {`) L.push('');
    const incoming = incs.map(x => x.ev);
    const answers = outs.filter(x => x.retry).flatMap(x => [`${x.ev}Acked`, `${x.ev}Failed`]);
    const handled = [...incoming, ...answers];
    const entryHandlers = () => {
      const H = [];
      for (const x of incs) {
        H.push(`    on ${x.ev} do (m: ${x.type}) {`);
        if (x.dedupe) H.push(`      // ${x.label}: d.idempotent yes, so a message seen before is dropped.`, `      if (m.${x.key.name} in seen${x.base}) { return; }`, `      seen${x.base} += (m.${x.key.name});`);
        else if (x.dup || x.retry) H.push(`      // ${x.label}: delivery can repeat this message and nothing here drops the repeat (d.idempotent is not yes).`);
        H.push(`      // TODO: ${m.name}'s business logic for "${x.dst === m.el && x.rel.description ? x.rel.description : x.ev}" goes here.`);
        if (x.tracked) H.push(`      announce ${x.ev}Applied, m.${x.key.name};`);
        if (outs.length) {
          H.push('      // TODO: send downstream only when the business logic says so. This draft sends one message per message applied.', '      nextId = nextId + 1;');
          for (const y of outs) H.push(`      Send${y.base}(Mk${y.base}(nextId));`);
        }
        H.push('    }');
      }
      for (const x of outs.filter(y => y.retry)) {
        const k = x.key.type, p = `pending${x.base}`, a = `attempts${x.base}`;
        H.push(`    on ${x.ev}Acked do (k: ${k}) {`, `      if (k in ${p}) { ${p} -= (k); }`, '    }',
          `    on ${x.ev}Failed do (k: ${k}) {`, `      // d.retry ${x.retryKind}, d.retry.max ${x.retryMax}: at most ${x.retryMax} retries after the first send, then give up.`,
          `      if (k in ${p}) {`, `        if (${a}[k] < ${x.retryMax}) {`, `          ${a}[k] = ${a}[k] + 1;`, `          send ${outVar(x)}, ${x.ev}, ${p}[k];`, '        } else {',
          `          ${p} -= (k);`, `          announce ${x.ev}GaveUp, k;  // TODO: decide what ${m.name} does when it gives up (alert, dead-letter, fail the caller).`, '        }', '      }', '    }');
      }
      return H;
    };
    const root = () => {
      const H = ['    entry {', '      var i: int;', '      i = 1;', `      // TODO: replace this loop with what makes ${m.name} start work (a request, a timer, a message from outside the selection).`, '      while (i <= 2) {'];
      for (const x of outs) H.push(`        Send${x.base}(Mk${x.base}(i));`);
      H.push('        i = i + 1;', '      }', '    }');
      return H;
    };
    if (outs.length) {
      L.push('  start state Init {', `    on ${cfgE} goto Serving with (cfg: ${cfgT}) {`, ...outs.map(x => `      ${outVar(x)} = cfg.${outVar(x)};`), '    }');
      if (handled.length) L.push(`    defer ${handled.join(', ')};  // a peer may send before ${m.name} is configured`);
      L.push('  }', '  state Serving {', ...(m.root ? root() : []), ...entryHandlers(), '  }');
    } else L.push('  start state Serving {', ...entryHandlers(), '  }');
    for (const x of outs) {
      L.push('', `  // Send one ${x.ev}${x.link ? ` through the ${x.linkName}` : ''}.`, `  fun Send${x.base}(m: ${x.type}) {`);
      if (x.tracked) L.push(`    announce ${x.ev}Requested, m.${x.key.name};`);
      if (x.retry) L.push(`    pending${x.base}[m.${x.key.name}] = m;`, `    attempts${x.base}[m.${x.key.name}] = 0;`);
      L.push(`    send ${outVar(x)}, ${x.ev}, m;`, '  }');
    }
    L.push('}');
    return block(L);
  }

  function linksFile(A) {
    const L = [HEAD, '// One Link per relationship that declares delivery or retry semantics: it is the network or broker between the two machines,',
      '// and it is where P explores what the design says it survives. With faults off it is a reliable pipe (the baseline test).', ''];
    for (const x of A.rels.filter(r => r.link)) {
      const cfg = `t${x.linkName}Config`, f = [x.retry ? 'sender: machine' : null, 'target: machine', 'faults: bool'].filter(Boolean);
      L.push(`// ${x.label}: ${semantics(x)}.`, `type ${cfg} = (${f.join(', ')});`, `machine ${x.linkName} {`);
      if (x.retry) L.push('  var sender: machine;');
      L.push('  var target: machine;', '  var faults: bool;', '', '  start state Init {', `    entry (cfg: ${cfg}) {`);
      if (x.retry) L.push('      sender = cfg.sender;');
      L.push('      target = cfg.target;', '      faults = cfg.faults;', '      goto Relaying;', '    }', '  }', '', '  state Relaying {', `    on ${x.ev} do (m: ${x.type}) {`);
      if (x.dup) L.push('      var extra: int;');
      if (x.canLose) {
        L.push(`      if (Fault()) {  // ${x.retry ? 'the request is lost before it reaches the target' : 'at-most-once: the message may be dropped'}`);
        if (x.retry) L.push(`        send sender, ${x.ev}Failed, m.${x.key.name};`);
        L.push('        return;', '      }');
      }
      L.push(`      send target, ${x.ev}, m;`);
      if (x.dup) L.push('      // at-least-once: the same message may arrive again, up to two more times.', '      extra = 0;', '      while (extra < 2 && Fault()) {', `        send target, ${x.ev}, m;`, '        extra = extra + 1;', '      }');
      if (x.retry) L.push('      // The target has the request; its answer may still be lost, and then the sender retries a request that already happened.', '      if (Fault()) {', `        send sender, ${x.ev}Failed, m.${x.key.name};`, '      } else {', `        send sender, ${x.ev}Acked, m.${x.key.name};`, '      }');
      L.push('    }', '  }', '', '  // True when a fault happens at this point of the run: never while faults is false, otherwise $ lets the checker explore both outcomes.', '  fun Fault() : bool {', '    if (!faults) { return false; }', '    if ($) { return true; }', '    return false;', '  }', '}', '');
    }
    return block(L);
  }

  function safetyFile(A) {
    const L = [HEAD, '// Safety: nothing bad ever happens. A monitor observes events and asserts; it cannot send or use $.', ''];
    for (const x of A.rels.filter(r => r.safety)) {
      L.push(`// ${x.label}: ${semantics(x)}. The same message id must have its effect at most once, however often it is delivered.`,
        `spec ${x.base}AtMostOnceEffect observes ${x.ev}Applied {`, `  var applied: set[${x.key.type}];`, '  start state Watching {', `    on ${x.ev}Applied do (k: ${x.key.type}) {`,
        `      assert !(k in applied), format("${x.ev} {0} had its effect applied twice", k);`, '      applied += (k);',
        `      // TODO: also assert the business effect (the state ${x.dstM} ends in), not only the count.`, '    }', '  }', '}', '');
    }
    return block(L);
  }

  function livenessFile(A) {
    const L = [HEAD, '// Liveness: something good eventually happens. A spec that ends a run in a hot state is a violation; goto a cold state when the request is handled.', ''];
    for (const x of A.rels.filter(r => r.liveness)) {
      const k = x.key.type, done = x.retry ? [`${x.ev}Applied`, `${x.ev}GaveUp`] : [`${x.ev}Applied`];
      L.push(`// ${x.label}: ${semantics(x)}. Every request is eventually applied${x.retry ? ' or the sender gives up after d.retry.max retries' : ''}.`,
        `spec ${x.base}EventuallyHandled observes ${x.ev}Requested, ${done.join(', ')} {`, `  var pending: set[${k}];`, '  start state Idle {',
        `    on ${x.ev}Requested goto Pending with (k: ${k}) {`, '      pending += (k);', '    }', `    ignore ${done.join(', ')};  // a repeated delivery of a request that is already done`, '  }',
        '  hot state Pending {', `    on ${x.ev}Requested do (k: ${k}) {`, '      pending += (k);', '    }');
      for (const d of done) L.push(`    on ${d} do (k: ${k}) {`, '      if (k in pending) { pending -= (k); }', '      if (sizeof(pending) == 0) { goto Idle; }', '    }');
      L.push('  }', '}', '');
    }
    return block(L);
  }

  function driverFile(A) {
    const L = [HEAD, '// The scenario: every selected machine once, a Link per relationship that has one, wired together.', '// TODO: add instances (d.instances) or more starters where one of each hides a race.', '', 'fun SetupSystem(faults: bool) {'];
    const decl = [], body = [];
    for (const m of A.mach) decl.push(`  var i${m.name}: machine;`);
    for (const x of A.rels.filter(r => r.link)) decl.push(`  var i${x.linkName}: machine;`, `  var c${x.linkName}: t${x.linkName}Config;`);
    for (const m of A.mach.filter(m => m.out.length)) decl.push(`  var c${m.name}: t${m.name}Config;`);
    for (const m of A.mach) body.push(`  i${m.name} = new ${m.name}();`);
    for (const x of A.rels.filter(r => r.link)) {
      if (x.retry) body.push(`  c${x.linkName}.sender = i${x.srcM};`);
      body.push(`  c${x.linkName}.target = i${x.dstM};`, `  c${x.linkName}.faults = faults;`, `  i${x.linkName} = new ${x.linkName}(c${x.linkName});`);
    }
    for (const m of A.mach.filter(m => m.out.length)) {
      for (const x of m.out) body.push(`  c${m.name}.out${x.base} = ${x.link ? `i${x.linkName}` : `i${x.dstM}`};`);
      body.push(`  send i${m.name}, e${m.name}Config, c${m.name};`);
    }
    L.push(...decl, '', ...body, '}', '',
      '// Run with the failures the design declares.', 'machine TestDeclaredFaults {', '  start state Init {', '    entry {', '      SetupSystem(true);', '    }', '  }', '}', '',
      '// The same system over reliable links: the baseline. If this fails, the machines are wrong before any failure is added.', 'machine TestNoFaults {', '  start state Init {', '    entry {', '      SetupSystem(false);', '    }', '  }', '}');
    return block(L);
  }

  function testsFile(A) {
    const specs = [...A.rels.filter(r => r.safety).map(x => `${x.base}AtMostOnceEffect`), ...A.rels.filter(r => r.liveness).map(x => `${x.base}EventuallyHandled`)];
    const set = main => `{ ${[...A.mach.map(m => m.name), ...A.rels.filter(r => r.link).map(x => x.linkName), main].join(', ')} }`;
    const L = [HEAD, '// Run one test with: p compile, then p check -tc <name> -s <schedules>.'];
    for (const [n, main] of [['tcDeclaredFaults', 'TestDeclaredFaults'], ['tcNoFaults', 'TestNoFaults']]) {
      L.push('', `test ${n} [main = ${main}]:`);
      if (specs.length) L.push(`  assert ${specs.join(', ')} in`);
      L.push(`  ${set(main)};`);
    }
    return block(L);
  }

  function projectFile(A, dirs) {
    return block(['<!-- P Project file: compiles the generated machines, specs and tests. Generated by designc (PGen.draft). -->', '<Project>', `<ProjectName>${A.projectName}</ProjectName>`, '<InputFiles>', ...dirs.map(d => `\t<PFile>./${d}/</PFile>`), '</InputFiles>', '<OutputDir>./PGenerated/</OutputDir>', '</Project>']);
  }

  // ---------- public ----------
  function draft(model, opts) {
    const A = analyse(model, opts);
    if (!A.rels.length) {
      if (A.elements.length && !A.notes.some(n => /nothing to draft/.test(n))) A.notes.unshift('No relationship runs between the selected elements, so nothing is drafted.');
      if (!A.notes.length) A.notes.push(`Nothing is drafted: ${A.elements.length < 2 ? 'a model needs at least two selected elements with a relationship between them' : 'no relationship runs between the selected elements'}.`);
      return { files: [], mapping: {}, notes: A.notes };
    }
    const D = A.dir, files = [], hasSafety = A.rels.some(r => r.safety), hasLive = A.rels.some(r => r.liveness);
    const add = (p, text) => files.push({ path: `${D}/${p}`, text });
    add('PSrc/Events.p', eventsFile(A));
    for (const m of A.mach) add(`PSrc/${m.name}.p`, machineFile(A, m));
    if (A.rels.some(r => r.link)) add('PSrc/Links.p', linksFile(A));
    if (hasSafety) add('PSpec/Safety.p', safetyFile(A));
    if (hasLive) add('PSpec/Liveness.p', livenessFile(A));
    add('PTst/TestDriver.p', driverFile(A));
    add('PTst/Tests.p', testsFile(A));
    add(`${A.projectName}.pproj`, projectFile(A, ['PSrc', ...(hasSafety || hasLive ? ['PSpec'] : []), 'PTst']));
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const mapping = {}; for (const k of Object.keys(A.mapping).sort()) mapping[k] = A.mapping[k];
    const seen = new Set(), notes = A.notes.filter(n => !seen.has(n) && seen.add(n));
    if (A.rels.some(r => r.link)) notes.push('The Link machines model the network or broker between two elements, so they are not listed under any element in d.p.machine.');
    return { files, mapping, notes };
  }

  function mappingLines(mapping) {
    return Object.keys(mapping || {}).sort().map(k => `${k}: d.p.machine "${mapping[k].join(', ')}"`);
  }

  const plainFields = x => x.fields.map(f => `\`${f.name}\` (${f.type}${f.ref ? `, the id of a ${f.ref}` : ''}${f.name === x.key.name ? ', the key' : ''})`).join(', ');
  function designDoc(model, opts) {
    const A = analyse(model, opts), L = [];
    const names = A.elements.map(e => e.name);
    L.push(`# ${(model && model.name) || 'System'}: ${andList(names) || 'no elements selected'}`, '');
    L.push('## Introduction', '');
    L.push(`This document describes ${A.mach.length} component${A.mach.length === 1 ? '' : 's'} of ${(model && model.name) || 'the system'} and the ${A.rels.length} message${A.rels.length === 1 ? '' : 's'} between them, taken from its C4 model. The aim is to check, with P, that the design survives the delivery failures it declares: messages that arrive more than once, messages that are lost, and requests that are retried. Each component is a P machine; each relationship that declares delivery or retry semantics goes through a Link machine that injects exactly those failures.`, '');
    L.push('**Assumptions:**');
    const as = ['P has no time: timeouts, backoff delays and ordering by clock are not modelled. A lost answer is how a sender learns a request failed.',
      'Machines do not crash or restart. A machine that is up keeps its state.',
      'Messages between different machines can be interleaved in every order; a Link relays the messages it receives in the order it receives them.'];
    for (const x of A.rels) {
      if (x.dup) as.push(`${x.srcM} to ${x.dstM} (${x.label}) is at-least-once: the Link may deliver a message again, up to two more times.`);
      if (x.atMostOnce) as.push(`${x.srcM} to ${x.dstM} (${x.label}) is at-most-once: the Link may drop a message.`);
      if (x.retry) as.push(`${x.srcM} retries ${x.ev} (${x.retryKind}) at most ${x.retryMax} time${x.retryMax === 1 ? '' : 's'} after the first send; the Link may lose the request or its answer, and then the target may see the same request again.`);
      if (!x.link) as.push(`${x.srcM} to ${x.dstM} (${x.label}) is ${x.delivery === 'exactly-once' ? 'exactly-once' : 'a plain message'}: it is delivered once, in order, and not lost.`);
    }
    as.forEach((a, i) => L.push(`${i + 1}. ${a}`));
    L.push('', '## Components', '', '### Source Components', '');
    let n = 0;
    const kindOf = e => `${e.technology ? `${e.technology} ` : ''}${e.kind}`;
    for (const m of A.mach) {
      n++;
      L.push(`#### ${n}. ${m.name}`, `- **Role:** Models the ${kindOf(m.el)} "${m.el.name}"${m.el.description ? `: ${m.el.description}` : ''}.`);
      L.push(`- **States:** ${m.out.length ? 'Init, Serving' : 'Serving'}`, '- **Local state:**');
      const loc = [];
      for (const x of m.out) { loc.push(`\`out${x.base}\`: the ${x.link ? `${x.linkName}` : x.dstM} it sends ${x.ev} to`); if (x.retry) loc.push(`\`pending${x.base}\`, \`attempts${x.base}\`: requests sent and not yet answered, and the retries used for each`); }
      for (const x of m.inc) if (x.dedupe) loc.push(`\`seen${x.base}\`: the ids of ${x.ev} already applied`);
      if (!loc.length) loc.push('none');
      loc.forEach(l => L.push(`    - ${l}`));
      L.push(`- **Initialization:** ${m.out.length ? `Waits in Init for e${m.name}Config, which carries the machines it sends to, then goes to Serving.` : 'Starts in Serving; it needs no configuration.'}`, '- **Behavior:**');
      const beh = [];
      if (m.root && m.out.length) beh.push(`Starts the work: sends two messages of each outgoing event (ids 1 and 2).`);
      for (const x of m.inc) beh.push(`On ${x.ev} from ${x.srcM}: ${x.dedupe ? 'ignores an id it has applied already, otherwise ' : ''}applies it${x.tracked ? ` and announces ${x.ev}Applied` : ''}.`);
      for (const x of m.out) {
        beh.push(`Sends ${x.ev} to ${x.dstM}${x.link ? ` through ${x.linkName}` : ''}${x.tracked ? ` and announces ${x.ev}Requested` : ''}.`);
        if (x.retry) beh.push(`On ${x.ev}Failed it sends the same ${x.ev} again while fewer than ${x.retryMax} retries are used; after that it announces ${x.ev}GaveUp. On ${x.ev}Acked it forgets the request.`);
      }
      if (!m.root && m.out.length) beh.push('After applying a message it sends one downstream message per outgoing event.');
      if (!beh.length) beh.push('Receives nothing and sends nothing in the selected part.');
      beh.forEach(b => L.push(`    - ${b}`));
      const dfr = [...m.inc.map(x => x.ev), ...m.out.filter(x => x.retry).flatMap(x => [`${x.ev}Acked`, `${x.ev}Failed`])];
      L.push('- **Event handling notes:**', dfr.length && m.out.length ? `    - In Init: defer ${dfr.map(e => `\`${e}\``).join(', ')}` : '    - none', '');
    }
    for (const x of A.rels.filter(r => r.link)) {
      n++;
      L.push(`#### ${n}. ${x.linkName}`, `- **Role:** The failure environment between ${x.srcM} and ${x.dstM} (${x.label}); it injects what the relationship declares (${semantics(x)}).`,
        '- **States:** Init, Relaying', '- **Local state:**', `    - \`target\`${x.retry ? ', `sender`' : ''}: the machines it connects`, '    - `faults`: false makes it a reliable pipe, for the baseline test',
        `- **Initialization:** Created with ${x.retry ? 'the sender, ' : ''}the target and the faults flag.`, '- **Behavior:**');
      if (x.canLose) L.push(`    - May lose the request${x.retry ? ' and tell the sender with ' + x.ev + 'Failed' : ''}.`);
      L.push(`    - Otherwise sends ${x.ev} to ${x.dstM}.`);
      if (x.dup) L.push('    - May send the same message up to two more times.');
      if (x.retry) L.push(`    - After delivering, may lose the answer (${x.ev}Failed) or send ${x.ev}Acked to ${x.srcM}.`);
      L.push('- **Event handling notes:**', '    - none', '');
    }
    L.push('### Test Components', '');
    n++;
    L.push(`#### ${n}. TestDeclaredFaults and TestNoFaults`, '- **Role:** Test drivers that create one of each machine and each Link, wire them with configuration events and let the system run.', '- **States:** Init',
      '- **Local state:**', '    - none', '- **Initialization:** Starts in Init; no configuration.', '- **Behavior:**', '    - TestDeclaredFaults sets faults to true on every Link: the failures the design declares.', '    - TestNoFaults sets faults to false: reliable links, the baseline.', '');
    L.push('## Interactions', '');
    let i = 0;
    const ix = (ev, src, dst, payload, desc, eff) => { i++; L.push(`${i}. **${ev}**`, `    - **Source:** ${src}`, `    - **Target:** ${dst}`, `    - **Payload:** ${payload}`, `    - **Description:** ${desc}`, '    - **Effects:**', ...eff.map(e => `        - ${e}`), ''); };
    for (const x of A.rels) {
      ix(x.ev, x.link ? `${x.srcM} (via ${x.linkName})` : x.srcM, x.dstM, plainFields(x), `${x.label}. ${semantics(x)}.${x.fromPack ? ` The payload is the "${x.msg}" event of the ${x.fromPack} domain pack.` : ' The payload is a placeholder; replace it with the real fields.'}`,
        [`${x.dstM} applies the message${x.dedupe ? ' once per key; a repeat is ignored' : ''}.`, ...(x.dup ? ['The same message may arrive more than once.'] : []), ...(x.atMostOnce ? ['The message may never arrive.'] : [])]);
      if (x.tracked) {
        ix(`${x.ev}Requested`, x.srcM, 'specs only', `\`${x.key.name}\` (${x.key.type})`, `Announced when ${x.srcM} first sends ${x.ev}, so a liveness spec knows a request is open.`, ['Observed by the specs; no machine handles it.']);
        ix(`${x.ev}Applied`, x.dstM, 'specs only', `\`${x.key.name}\` (${x.key.type})`, `Announced when ${x.dstM} applies ${x.ev}.`, ['Observed by the specs; no machine handles it.']);
      }
      if (x.retry) {
        ix(`${x.ev}Acked`, x.linkName, x.srcM, `\`${x.key.name}\` (${x.key.type})`, `The answer to ${x.ev} reached the sender.`, [`${x.srcM} forgets the request.`]);
        ix(`${x.ev}Failed`, x.linkName, x.srcM, `\`${x.key.name}\` (${x.key.type})`, `The request or its answer was lost.`, [`${x.srcM} retries if it has retries left, otherwise announces ${x.ev}GaveUp.`]);
        ix(`${x.ev}GaveUp`, x.srcM, 'specs only', `\`${x.key.name}\` (${x.key.type})`, `Announced when the last retry of ${x.ev} failed.`, ['Observed by the liveness spec: the request is done.']);
      }
    }
    for (const m of A.mach.filter(m => m.out.length)) ix(`e${m.name}Config`, 'TestDriver', m.name, `the machines ${m.name} sends to`, 'Wires the machine after every machine exists.', [`${m.name} goes from Init to Serving.`]);
    L.push('## Specifications', '');
    let s = 0;
    for (const x of A.rels.filter(r => r.safety)) L.push(`${++s}. **${x.base}AtMostOnceEffect** (safety property):`, `   ${x.ev}Applied is announced at most once for any key. ${x.dstM} is idempotent (d.idempotent yes), so delivering the same ${x.ev} again${x.retry ? ' after a retry' : ''} must not apply it again.`, '');
    for (const x of A.rels.filter(r => r.liveness)) L.push(`${++s}. **${x.base}EventuallyHandled** (liveness property):`, `   Every ${x.ev}Requested is eventually followed by ${x.ev}Applied${x.retry ? ` or ${x.ev}GaveUp` : ''}. No request stays open forever.`, '');
    if (!s) L.push('No property is drafted for the selected relationships: none declares at-least-once with idempotency, retry, or an async path that is not at-most-once.', '');
    L.push('## Test Scenarios', '');
    L.push(`1. One of each machine${A.rels.some(r => r.link) ? ' and one Link per relationship with failures' : ''}, faults on (tcDeclaredFaults): the declared failures happen in every order the checker can reach; all specifications must hold.`,
      '2. The same system with reliable links (tcNoFaults): the baseline; all specifications must hold.', '');
    return L.join('\n');
  }

  return { draft, designDoc, mappingLines, analyse, pascal, kebab };
})();
if (typeof module === 'object' && module.exports) module.exports = PGen;
