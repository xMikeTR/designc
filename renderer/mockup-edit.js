/* designc desktop: direct edits of a mockup's draft spec. Pure, no I/O. Dual-load like renderer/mockup.js: <script src="mockup-edit.js"> in the
   renderer, require("./mockup-edit.js") from tests. Every operation takes a spec object and returns a new one (the input is never changed):
   {spec, ...} or {error}. The view writes the result through the same path as every other mockup write (one undo step, checkDraft first),
   so nothing here validates the schema; it only keeps placements, ids and slots consistent. */
const MockupEdit = (() => {
  const MK = typeof module === 'object' && typeof require === 'function' ? require('./mockup.js') : Mockup;
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const clone = v => JSON.parse(JSON.stringify(v));
  const slotsOf = spec => (isMap(spec && spec.slots) ? spec.slots : {});

  // The id the renderer gives a placement: its own, else slot-position (1 based). Same rule as renderer/mockup.js.
  const idOf = (pl, slot, i) => (typeof pl.id === 'string' && pl.id ? pl.id : `${slot}-${i + 1}`);

  // A copy of the spec in which every placement has an explicit, unique id, so a move or an insert never renames the others.
  function withIds(spec) {
    const out = clone(spec), used = new Set();
    out.slots = isMap(out.slots) ? out.slots : {};
    for (const list of Object.values(out.slots)) if (Array.isArray(list)) for (const pl of list) if (isMap(pl) && typeof pl.id === 'string' && pl.id) used.add(pl.id);
    const seen = new Set();
    for (const [slot, list] of Object.entries(out.slots)) {
      if (!Array.isArray(list)) continue;
      list.forEach((pl, i) => {
        if (!isMap(pl)) return;
        const explicit = typeof pl.id === 'string' && pl.id;
        if (explicit && !seen.has(pl.id)) { seen.add(pl.id); return; }
        let id = idOf(pl, slot, i), n = 2; const base = id;
        while (used.has(id)) id = `${base}-${n++}`;
        used.add(id); seen.add(id); pl.id = id;
      });
    }
    return out;
  }
  // A new id for a component not yet used in the spec: button, button-2, ...
  function freshId(spec, component) {
    const used = new Set(list(spec).map(p => p.id));
    const base = MK.slug(component) || 'item';
    let id = base, n = 2;
    while (used.has(id)) id = `${base}-${n++}`;
    return id;
  }
  // The placements in render order: [{id, slot, i, pl}] (slots in spec order; use MK.slotOrder for a template's order).
  function list(spec) {
    const out = [];
    for (const [slot, l] of Object.entries(slotsOf(spec))) (Array.isArray(l) ? l : []).forEach((pl, i) => { if (isMap(pl)) out.push({ id: idOf(pl, slot, i), slot, i, pl }); });
    return out;
  }
  const find = (spec, id) => list(spec).find(p => p.id === id) || null;

  // The slot paths a template offers, in order ('header', 'header.actions', ...), each with the categories it accepts. No template: the spec's own slots.
  function slotsFor(tpl, spec) {
    const acc = new Map();
    const walk = (slots, pre) => { for (const [k, s] of Object.entries(isMap(slots) ? slots : {})) { const p = pre ? `${pre}.${k}` : k; acc.set(p, isMap(s) && Array.isArray(s.accepts) ? s.accepts : []); if (isMap(s)) walk(s.subslots, p); } };
    if (isMap(tpl)) walk(tpl.slots, '');
    return MK.slotOrder(tpl, spec).map(path => ({ path, accepts: acc.get(path) || [] }));
  }

  // The starting placement for a component: its required string props named after it, enums at their first value, and each data prop
  // bound to a data key of the same shape when the spec has one (so a new table shows the sample rows at once).
  function newPlacement(spec, component, manifest) {
    const m = isMap(manifest) ? manifest : null, props = {}, bind = {};
    for (const [k, p] of Object.entries(m && isMap(m.props) ? m.props : {})) {
      if (!isMap(p)) continue;
      if (p.type === 'enum' && Array.isArray(p.values) && p.values.length && p.required) props[k] = p.values[0];
      else if (p.type === 'string' && (p.required || k === 'label' || k === 'title')) props[k] = component;
    }
    const data = isMap(spec && spec.data) ? spec.data : {}, taken = new Set();
    for (const [prop, d] of Object.entries(m && isMap(m.data) ? m.data : {})) {
      const key = Object.keys(data).find(x => !taken.has(x) && isMap(data[x]) && isMap(d) && data[x].shape === d.shape);
      if (key) { bind[prop] = key; taken.add(key); }
    }
    return { id: freshId(spec, component), component, ...(Object.keys(props).length ? { props } : {}), ...(Object.keys(bind).length ? { bind } : {}) };
  }

  /* add(spec, {component, slot, ref, where, manifest}): inserts a new placement into `slot`: before or after the placement `ref` (which must be in
     that slot), or at the end ('end', or no ref). A slot the spec does not have yet is created. -> {spec, id} | {error} */
  function add(spec, { component, slot, ref = null, where = 'end', manifest = null } = {}) {
    if (typeof component !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(component)) return { error: 'A component name is letters and digits, starting with a letter.' };
    if (typeof slot !== 'string' || !slot) return { error: 'Pick a slot.' };
    const out = withIds(spec), l = Array.isArray(out.slots[slot]) ? out.slots[slot] : (out.slots[slot] = []);
    const pl = newPlacement(out, component, manifest);
    let at = l.length;
    if (ref && where !== 'end') {
      const i = l.findIndex(p => isMap(p) && p.id === ref);
      if (i < 0) return { error: `The placement ${ref} is not in slot ${slot}.` };
      at = where === 'before' ? i : i + 1;
    }
    l.splice(at, 0, pl);
    return { spec: out, id: pl.id };
  }

  const locate = (out, id) => { for (const [slot, l] of Object.entries(out.slots)) { const i = (Array.isArray(l) ? l : []).findIndex(p => isMap(p) && p.id === id); if (i >= 0) return { slot, i, l }; } return null; };

  // moveBy(spec, id, dir): one step up (-1) or down (+1) inside its slot; at the end it is unchanged (spec the same, moved false).
  function moveBy(spec, id, dir) {
    const out = withIds(spec), at = locate(out, id);
    if (!at) return { error: `There is no placement ${id}.` };
    const j = at.i + (dir < 0 ? -1 : 1);
    if (j < 0 || j >= at.l.length) return { spec, moved: false };
    [at.l[at.i], at.l[j]] = [at.l[j], at.l[at.i]];
    return { spec: out, moved: true };
  }
  // moveToSlot(spec, id, slot, {ref, where}): to another slot (end, or before/after ref there).
  function moveToSlot(spec, id, slot, { ref = null, where = 'end' } = {}) {
    if (typeof slot !== 'string' || !slot) return { error: 'Pick a slot.' };
    const out = withIds(spec), at = locate(out, id);
    if (!at) return { error: `There is no placement ${id}.` };
    const [pl] = at.l.splice(at.i, 1);
    const dest = Array.isArray(out.slots[slot]) ? out.slots[slot] : (out.slots[slot] = []);
    let to = dest.length;
    if (ref && where !== 'end') { const i = dest.findIndex(p => isMap(p) && p.id === ref); if (i >= 0) to = where === 'before' ? i : i + 1; }
    if (at.l === dest && to === at.i) return { spec };
    dest.splice(to, 0, pl);
    return { spec: out };
  }
  // duplicate(spec, id): a copy right after the original, with a new id. -> {spec, id}
  function duplicate(spec, id) {
    const out = withIds(spec), at = locate(out, id);
    if (!at) return { error: `There is no placement ${id}.` };
    const copy = clone(at.l[at.i]);
    copy.id = freshId(out, String(copy.id).replace(/-\d+$/, '') || copy.component);
    at.l.splice(at.i + 1, 0, copy);
    return { spec: out, id: copy.id };
  }
  // remove(spec, id): -> {spec, next} where next is the id that now sits where it was (or the one before it), to keep the selection near.
  function remove(spec, id) {
    const out = withIds(spec), at = locate(out, id);
    if (!at) return { error: `There is no placement ${id}.` };
    at.l.splice(at.i, 1);
    const n = at.l[at.i] || at.l[at.i - 1];
    return { spec: out, next: n ? n.id : null };
  }
  // setProps(spec, id, patch, {component}): a prop set to '' or null is removed; the others are set. A value that parses as a number or true/false
  // stays text unless the manifest says otherwise (types: {prop: 'number'|'boolean'|...}). component renames the placement's component.
  function setProps(spec, id, patch = {}, { component = null, types = {}, enums = {} } = {}) {
    const out = withIds(spec), at = locate(out, id);
    if (!at) return { error: `There is no placement ${id}.` };
    const pl = at.l[at.i], props = isMap(pl.props) ? { ...pl.props } : {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v === null || v === undefined) { delete props[k]; continue; }
      const t = types[k];
      if (Array.isArray(enums[k])) { const x = enums[k].find(e => String(e) === String(v)); props[k] = x !== undefined ? x : v; continue; }
      props[k] = t === 'number' && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : t === 'boolean' ? v === true || v === 'true' : v;
    }
    if (Object.keys(props).length) pl.props = props; else delete pl.props;
    if (component) pl.component = component;
    return { spec: out };
  }

  // setLocator(spec, id, name): the accessible name of the placement's control (its role stays). An empty name removes nothing: the locator is kept.
  function setLocator(spec, id, name) {
    const out = withIds(spec), at = locate(out, id);
    if (!at) return { error: `There is no placement ${id}.` };
    const pl = at.l[at.i];
    if (!isMap(pl.locator) || !String(name || '').trim()) return { spec };
    pl.locator = { ...pl.locator, name: String(name) };
    return { spec: out };
  }

  /* switchTemplate(spec, name, tpl): the screen on another template. Placements whose slot the new template has stay where they are;
     the others go to the end of its first slot, in their old order. Nothing is dropped. -> {spec, moved: [{id, from, to}], notice} */
  function switchTemplate(spec, name, tpl) {
    const out = withIds(spec), valid = MK.slotOrder(tpl, { slots: {} });
    out.template = name;
    if (!valid.length) return { spec: out, moved: [], notice: '' };
    const first = valid[0], moved = [], next = {};
    for (const s of valid) if (Array.isArray(out.slots[s])) next[s] = out.slots[s];
    for (const [slot, l] of Object.entries(out.slots)) {
      if (valid.includes(slot)) continue;
      const dest = next[first] || (next[first] = []);
      for (const pl of (Array.isArray(l) ? l : [])) { dest.push(pl); if (isMap(pl)) moved.push({ id: pl.id, from: slot, to: first }); }
    }
    out.slots = next;
    const notice = moved.length ? `${moved.length} placement${moved.length === 1 ? '' : 's'} moved to ${first} because ${name} has no slot ${[...new Set(moved.map(m => m.from))].join(', ')}: ${moved.map(m => m.id).join(', ')}.` : '';
    return { spec: out, moved, notice };
  }

  /* palette({components, templates, spec}): the components that can be added: [{name, category, isNew, description}], the pack's first (by category,
     then name), then the ones the spec places that the pack lacks (new). A pack with no table or grid component also offers "DataTable" as new,
     so a table can always be added. */
  function palette({ components = [], spec = null } = {}) {
    const have = new Set(components.filter(c => c && c.name).map(c => c.name));
    const out = components.filter(c => c && c.name).map(c => ({ name: c.name, category: c.category || '', isNew: false, description: c.description || '' }))
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    for (const n of [...new Set(list(spec).map(p => String(p.pl.component || '')))].filter(n => n && !have.has(n)).sort()) out.push({ name: n, category: 'new', isNew: true, description: 'Placed in this mockup, not in the pack.' });
    if (components.length && !components.some(c => c && (c.category === 'table' || /table|grid/i.test(c.name))) && !out.some(c => c.name === 'DataTable')) out.push({ name: 'DataTable', category: 'new', isNew: true, description: 'A table. The pack has none, so it is drawn as a placeholder marked new.' });
    return out;
  }
  // Props of a component's manifest as editor fields: [{key, type, values}] (enum values; type string, number, boolean, enum, other).
  function fieldsFor(manifest, pl) {
    const out = [], seen = new Set();
    for (const [k, p] of Object.entries(isMap(manifest && manifest.props) ? manifest.props : {})) {
      if (!isMap(p)) continue;
      seen.add(k);
      out.push({ key: k, type: p.type === 'enum' ? 'enum' : p.type === 'number' || p.type === 'boolean' || p.type === 'string' ? p.type : 'other', values: Array.isArray(p.values) ? p.values : [] });
    }
    for (const k of Object.keys(isMap(pl && pl.props) ? pl.props : {})) if (!seen.has(k)) { const v = pl.props[k]; out.push({ key: k, type: typeof v === 'number' || typeof v === 'boolean' ? typeof v : typeof v === 'string' ? 'string' : 'other', values: [] }); }
    return out;
  }
  // setLook(spec, key, value): spec.look[key] = value; '' or null removes the override (and spec.look when it is empty). The value is checked as plain CSS.
  function setLook(spec, key, value) {
    const clear = value === '' || value === null || value === undefined;
    if (!clear) { const m = MK.validValue(key, value); if (m) return { error: m }; }
    const out = clone(spec), look = isMap(out.look) ? out.look : {};
    if (clear) delete look[key]; else look[key] = String(value).trim();
    if (Object.keys(look).length) out.look = look; else delete out.look;
    return { spec: out };
  }
  const clearLook = spec => { const out = clone(spec); delete out.look; return { spec: out }; };
  // setSource(spec, ref): spec.source = {relationship: ref}, the model relationship that feeds the screen; '' removes it.
  function setSource(spec, ref) {
    const out = clone(spec), r = typeof ref === 'string' ? ref.trim() : '';
    if (r) out.source = { relationship: r }; else delete out.source;
    return { spec: out };
  }
  // addState(spec, kind): the state a screen lacks, named for its kind (loading, waiting, error, empty, ready) and made of what the data says:
  // loading holds back every data key, error marks every data key failed. An existing state of that name is an error, never overwritten.
  const STATE_MSG = { error: 'Something went wrong. Try again.' };
  function addState(spec, kind) {
    if (!/^[a-z][a-z0-9-]*$/.test(kind || '')) return { error: 'a state is named in lower case letters, digits and hyphens.' };
    if (isMap(spec.states) && spec.states[kind]) return { error: `the screen already has a ${kind} state.` };
    const out = clone(spec), keys = Object.keys(isMap(out.data) ? out.data : {}), st = {};
    if (kind === 'loading' && keys.length) st.pending = keys;
    if (kind === 'error') { if (keys.length) st.failed = keys; st.error = STATE_MSG.error; }
    out.states = isMap(out.states) ? out.states : {};
    out.states[kind] = st;
    return { spec: out, state: kind };
  }
  return { setSource, addState, setLook, clearLook, idOf, withIds, freshId, list, find, slotsFor, newPlacement, add, moveBy, moveToSlot, duplicate, remove, setProps, setLocator, switchTemplate, palette, fieldsFor };
})();
if (typeof module !== 'undefined') module.exports = MockupEdit;
