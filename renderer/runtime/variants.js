/* designc runtime: variants. Play holds named copies of the sandbox (Batch, Push, ...) so two ideas can be tried, switched between and compared.
   The view (renderer/playvariants.js) keeps the state and the DOM; everything that is a rule or a string is here, pure, no DOM, no I/O.
     state (in memory only): A.play.variants = [{id, name, files, layout}], A.play.active = 'base' | a variant id; A.play.snap stays "As it was".
     entries(snap, list)                  "As it was" (read-only, id 'base') followed by the variants
     add / rename / remove / store        list -> {list, id} | {error}; at most MAX variants, names unique (case-insensitive), files are playTexts()
     edited(snap, files, layout)          has the sandbox moved off "As it was"? (the first edit makes "Variant 1" by itself)
     changes(snap, v), stopPlan(snap, l)  how many lines a variant changes; the variants Stop can keep
     reselect(oldModel, newModel, sel)    the selection after a switch: a box by id, an arrow by its ends and description (never its r-id)
     stableKey(row, model)                a check row's identity across variants: its kind plus the arrow's two element ids and description
     compareJob(items, deps, opts)        parse, load and explore each variant in slices (job.step(ms) until job.done), job.result() -> {columns, table}
     chipsHtml / tableHtml / helpHtml     the run bar's chips, the comparison table, the limits
   Check rows are never matched by key: keys hold relationship ids, which are positions (adding one arrow turned rows:r2 into rows:r3). A check a variant
   lacks is "not applicable", never a pass; "?" stays unknown; there is no score and no winner. Dual-load: <script src="runtime/variants.js"> after explore.js,
   require() from tests. */
const RuntimeVariants = (() => {
  const node = typeof module === 'object' && module.exports;
  const O = node ? require('./overlay.js') : RuntimeOverlay, X = node ? require('./explore.js') : RuntimeExplore, E = node ? require('./engine.js') : RuntimeEngine;
  const BASE = 'base', BASE_NAME = 'As it was', MAX = 5, MAX_NAME = 40, SETTLE_TICKS = 100;
  const RANK = { bad: 3, unknown: 2, ok: 1 }, MARK = { bad: '✗', unknown: '?', ok: '✓' };
  const clone = x => (x == null ? x : JSON.parse(JSON.stringify(x)));
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- the list ----------
  const entries = (snap, list) => [{ id: BASE, name: BASE_NAME, files: snap.files, layout: snap.layout, readOnly: true }, ...list];
  function nameError(list, name, exceptId) {
    const t = String(name ?? '').trim();
    if (!t) return 'A variant needs a name.';
    if (t.length > MAX_NAME) return `A variant name is at most ${MAX_NAME} characters.`;
    const taken = [BASE_NAME, ...list.filter(v => v.id !== exceptId).map(v => v.name)];
    return taken.some(n => n.toLowerCase() === t.toLowerCase()) ? `"${t}" is already a variant name.` : null;
  }
  function freeName(list) {
    const names = new Set(list.map(v => v.name.toLowerCase()));
    let n = 1; while (names.has(`variant ${n}`)) n++;
    return `Variant ${n}`;
  }
  function add(list, { name, files, layout }) {
    if (list.length >= MAX) return { error: `Play holds ${MAX} variants. Remove one to add another.` };
    const nm = name == null ? freeName(list) : String(name).trim(), err = nameError(list, nm);
    if (err) return { error: err };
    const id = `v${1 + Math.max(0, ...list.map(v => Number(v.id.slice(1))))}`;
    return { list: [...list, { id, name: nm, files: clone(files), layout: clone(layout) }], id };
  }
  function rename(list, id, name) {
    const nm = String(name ?? '').trim(), err = nameError(list, nm, id);
    return err ? { error: err } : { list: list.map(v => (v.id === id ? { ...v, name: nm } : v)), id };
  }
  const remove = (list, id) => ({ list: list.filter(v => v.id !== id) });
  const store = (list, id, files, layout) => list.map(v => (v.id === id ? { ...v, files: clone(files), layout: clone(layout) } : v));

  // ---------- what differs from "As it was" ----------
  const layoutDiffers = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
  const changes = (snap, v) => O.forkDiff(snap.files, v.files).count + (layoutDiffers(snap.layout, v.layout) ? 1 : 0);
  const edited = (snap, files, layout) => changes(snap, { files, layout }) > 0;
  const stopPlan = (snap, list) => ({ changed: list.map(v => ({ id: v.id, name: v.name, n: changes(snap, v) })).filter(v => v.n > 0) });

  // ---------- the selection across a switch ----------
  const relIn = (model, r) => model.rels.find(x => x.src === r.src && x.dst === r.dst && (x.description || '') === (r.description || '')) || null;
  function reselect(oldModel, newModel, sel) {
    if (!sel || !newModel) return null;
    if (sel.type === 'node') return newModel.elements.has(sel.id) ? sel : null;
    const was = oldModel && oldModel.rels.find(x => x.id === sel.id), now_ = was && relIn(newModel, was);
    return now_ ? { type: 'edge', id: now_.id } : null;
  }

  // ---------- comparing checks ----------
  function stableKey(row, model) {
    const t = row.target, rel = t && t.type === 'edge' ? model.rels.find(x => x.id === t.id) : null;
    if (rel) return `${row.key.split(':').filter(p => p !== t.id).join(':')}|${rel.src}>${rel.dst}|${rel.description || ''}`;
    return /^fd:\d+$/.test(row.key) ? `fd:${row.why}` : row.key;
  }
  const nameOf = (model, id) => { const e = model.elements.get(id); return e ? e.name : id; };
  function labelOf(row, model) {
    const t = row.target, rel = t && t.type === 'edge' ? model.rels.find(x => x.id === t.id) : null;
    if (rel) return `${row.title} · ${nameOf(model, rel.src)} → ${nameOf(model, rel.dst)}${rel.description ? ` "${rel.description}"` : ''}`;
    return t && t.type === 'node' ? `${row.title} · ${nameOf(model, t.id)}` : row.title;
  }
  // The rows of one variant, keyed by stableKey. Two arrows identical in kind, ends and description get separate keys that match nothing in another variant.
  function keyedRows(rows, model, id) {
    const list = rows.filter(r => !/^unk:/.test(r.key)).map(r => ({ r, k: stableKey(r, model) }));
    const count = new Map(); for (const x of list) count.set(x.k, (count.get(x.k) || 0) + 1);
    const seen = new Map();
    return list.map(({ r, k }) => {
      const n = (seen.get(k) || 0) + 1; seen.set(k, n);
      const dup = count.get(k) > 1;
      return { k: dup ? `${k}#${id}:${n}` : k, status: r.status, value: r.value, unit: r.unit, text: r.text, label: labelOf(r, model), notApplicable: !!r.notApplicable };
    });
  }
  const parseError = model => (model.errors && model.errors.length ? `line ${model.errors[0].line}: ${model.errors[0].msg}` : !model.elements.size ? 'The model has no elements.' : null);
  // The same conditions for every variant: the clock of the run (the model's own jobs and traffic at that time), then the run settles.
  function settle(rt, opts) {
    if (opts.clock != null) { const w = X.world(rt); X.apply(rt, X.conditionAt(w, opts.clock, { assumed: false }), { cold: X.coldAt(w, Math.floor(opts.clock)) }); }
    for (let k = 0; k < (opts.settle ?? SETTLE_TICKS); k++) rt.step();
    return rt.metrics();
  }
  function begin(it, deps, opts) {
    try {
      const model = deps.parse(it.files), bad = parseError(model); if (bad) throw new Error(bad);
      const rt = deps.load(model), metrics = settle(rt, opts);
      return { col: { id: it.id, name: it.name, changes: it.changes, metrics, findings: deps.diags(model), model }, job: X.start(rt, { screens: deps.screens || {} }) };
    } catch (e) { return { col: { id: it.id, name: it.name, changes: it.changes, error: e.message } }; }
  }
  function compareJob(items, deps, opts = {}) {
    const cols = []; let i = 0, cur = null;
    const advance = end => {
      if (!cur) { cur = begin(items[i++], deps, opts); if (!cur.job) { cols.push(cur.col); cur = null; } return; }
      cur.job.step(Math.max(1, end - now()));
      if (cur.job.done) { cur.col.rows = keyedRows(cur.job.result().rows, cur.col.model, cur.col.id); cols.push(cur.col); cur = null; }
    };
    const m = {
      done: !items.length, total: items.length,
      step(budgetMs = Infinity) { const end = now() + budgetMs; while (!m.done && now() < end) { advance(end); m.done = i >= items.length && !cur; } return m; },
      result: () => ({ columns: cols.map(c => ({ ...c, model: undefined })), table: table(cols), clock: opts.clock ?? null }),
    };
    return m;
  }
  function cellOf(col, k) {
    if (col.error) return { state: 'error' };
    const r = col.rows.find(x => x.k === k);
    if (!r || r.notApplicable) return { state: 'na' };
    return { state: r.status, value: r.value, unit: r.unit, text: r.text };
  }
  function table(cols) {
    const first = new Map();
    for (const c of cols) for (const r of c.rows || []) if (!first.has(r.k)) first.set(r.k, r.label);
    const rows = [...first].map(([k, label]) => ({ key: k, label, cells: Object.fromEntries(cols.map(c => [c.id, cellOf(c, k)])) }));
    const worst = r => Math.max(0, ...Object.values(r.cells).map(c => RANK[c.state] || 0));
    return { checks: rows.map((r, n) => ({ r, n })).sort((a, b) => worst(b.r) - worst(a.r) || a.n - b.n).map(x => x.r) };
  }

  // ---------- the strings ----------
  const fmtVal = (v, unit) => (!Number.isFinite(v) ? '' : unit === 'ms' ? O.fmtTime(v) : `${E.fmt(v, 1)} ${unit || ''}`.trim());
  const num = (v, unit, d = 0) => (Number.isFinite(v) ? `${E.fmt(v, d)} ${unit}` : '-');
  const counts = f => `${f.errors} error${f.errors === 1 ? '' : 's'}, ${f.warnings} warning${f.warnings === 1 ? '' : 's'}`;
  function chipsHtml(list, active, { max = MAX } = {}) {
    const chip = (v, on) => `<button type="button" class="pl-chip${on ? ' on' : ''}" data-plv="switch" data-id="${esc(v.id)}" aria-pressed="${on}" title="${v.readOnly ? 'The design when you pressed Play. Editing it starts a new variant.' : `Show ${esc(v.name)} on the canvas and the live app`}">${esc(v.name)}</button>`;
    const act = list.filter(v => v.id === active && !v.readOnly).map(v => ` <button type="button" class="lnk" data-plv="rename" data-id="${esc(v.id)}">Rename</button> <button type="button" class="lnk" data-plv="remove" data-id="${esc(v.id)}">Remove</button>`).join('');
    const full = list.length - 1 >= max;
    return `${list.length > 1 ? list.map(v => chip(v, v.id === active)).join('') : ''}${act} <button type="button" class="lnk" data-plv="add" ${full ? 'disabled' : ''} title="${full ? `Play holds ${max} variants` : 'Copy what the sandbox is now under a new name and switch to it'}">+ Variant</button>${list.length > 1 ? ' <button type="button" class="lnk" data-plv="compare" title="Compare every variant side by side">Compare</button>' : ''}`;
  }
  function cellHtml(c, id, key) {
    const mark = c.state === 'na' ? 'not applicable' : c.state === 'error' ? '-' : `${MARK[c.state]} ${fmtVal(c.value, c.unit)}`.trim();
    return `<td class="pl-c-${c.state}"><button type="button" class="lnk" data-plv="cell" data-id="${esc(id)}" data-key="${esc(key)}" ${c.text ? `title="${esc(c.text)}"` : ''} ${c.state === 'na' || c.state === 'error' ? 'disabled' : ''}>${esc(mark)}</button></td>`;
  }
  function tableHtml(res) {
    const cols = res.columns, head = cols.map(c => `<th>${esc(c.name)}</th>`).join('');
    const row = (label, f) => `<tr><th scope="row">${label}</th>${cols.map(c => `<td>${c.error ? '' : esc(f(c))}</td>`).join('')}</tr>`;
    const errs = cols.some(c => c.error) ? `<tr class="pl-c-error"><th scope="row">Model</th>${cols.map(c => `<td>${c.error ? esc(`Does not load: ${c.error}`) : 'loads'}</td>`).join('')}</tr>` : '';
    const checks = res.table.checks.map(r => `<tr><th scope="row">${esc(r.label)}</th>${cols.map(c => cellHtml(r.cells[c.id], c.id, r.key)).join('')}</tr>`).join('');
    return `<table class="pl-cmp"><thead><tr><th></th>${head}</tr></thead><tbody>${errs}
      ${row('Latency', c => num(c.metrics.lat, 'ms'))}${row('Success', c => num(c.metrics.ok, '%', 1))}${row('Throughput', c => num(c.metrics.thr, 'req/s'))}
      ${row('Design findings', c => counts(c.findings))}${row('What changed in the model', c => (c.changes ? `${c.changes} line${c.changes === 1 ? '' : 's'}` : 'none'))}
      <tr class="pl-c-head"><th scope="row">Worst found, one row per check</th>${cols.map(() => '<td></td>').join('')}</tr>${checks || `<tr><td colspan="${cols.length + 1}" class="note">Nothing to check in these models.</td></tr>`}</tbody></table>
      <div class="note">Click a cell to switch to that variant and replay that finding. Uncalibrated numbers are assumptions, not measurements: a variant is only as good as the values the model and the calibration give it. No variant is marked best; you decide.</div>`;
  }
  const helpHtml = () => `<details class="pl-vhelp"><summary>What can variants compare?</summary><ul>
    <li>Play compares what the <b>model</b> can express: batch or per item, poll or push, sync or async, retries, timeouts, instances, an extra queue or service. It does not run code.</li>
    <li>Caching is compared as the design says it (d.cache, d.cache.ttl, d.cache.keys): no cache, memory, shared or browser. A cache with no keys or ttl is run as uncached and shown with ?.</li>
    <li>It cannot compare two algorithms inside one service: that needs built code.</li>
    <li>Mockup drafts are not in the sandbox, so a screen edit shows in every variant.</li>
    <li>Undo does not cross variants: switching clears the undo history of the editor and the canvas.</li></ul></details>`;

  const m = { BASE, BASE_NAME, MAX, entries, nameError, freeName, add, rename, remove, store, edited, changes, stopPlan, reselect, stableKey, keyedRows, compareJob, table, chipsHtml, tableHtml, helpHtml };
  if (node) module.exports = m;
  return m;
})();
