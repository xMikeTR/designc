/* designc desktop: the Edit panel of the Mockups view. A person changes the draft by hand: pick a placement, edit its props, add a component
   from the UI pack, move, duplicate, delete, switch the template. Each action runs a pure operation (renderer/mockup-edit.js), checks the result
   with the same schema check as edit_mockup (Mockup.checkDraft), writes the mockup spec through mvWrite (one undo step) and redraws the
   frame. No agent call. Loaded after mockupview.js (uses MV, mvWrite, mvPack, mvParse, mvIsAgreed, renderMockups, A, Ui, esc, toast, askForm). */
Object.assign(MV, { pick: null, pickFor: null, form: {}, notice: '', editError: '', queue: Promise.resolve() });

const meText = (name, spec) => { const c = Mockup.checkDraft(name, spec, Ui); return c.error ? { error: c.error } : { spec: c.spec, text: c.text }; };

// Apply one edit: fn(spec) -> {spec, id?, next?, notice?} | {error}. Edits run one after another, each on the spec the last one wrote.
function mvEditApply(fn, { pick, notice = '' } = {}) {
  const name = MV.name, root = mvRootKey();
  MV.queue = MV.queue.then(async () => {
    if (!name || mvIsAgreed(name)) return;
    const cur = MV.cache[name];
    if (!mvOwn(cur) || !cur.spec) return;
    const r = fn(cur.spec);
    if (r.error) { MV.editError = r.error; return mvEdit(name); }
    if (!r.spec) return;
    const c = meText(name, r.spec);
    if (c.error) { MV.editError = `The edit would make the draft invalid, so it was not written. ${c.error.split('\n')[0]}`; return mvEdit(name); }
    if (c.text === cur.text) return;
    try { if ((await mvWrite(name, c.text)).cancelled) return; } catch (e) { toast(`Could not write the mockup: ${e.message || e}`, 'error'); return; }
    if (root !== mvRootKey() || MV.name !== name) return;
    MV.editError = ''; MV.notice = r.notice || notice || '';
    MV.pick = pick !== undefined ? pick : (r.id || (r.next !== undefined ? r.next : MV.pick));
    renderMockups();
    return true;
  }).catch(e => console.error('mockup edit failed', e));
  return MV.queue;
}

const mvPick = id => { MV.pick = id; MV.pickFor = MV.name; mvPostSel(); mvEdit(MV.name); };
const mvManifest = n => mvPack().components.find(c => c.name === n) || null;

function mvEdit(name) {
  const el = $('#mkEdit'); if (!el || name !== MV.name) return;
  const c = MV.cache[name];
  if (!c || !c.spec) { el.innerHTML = ''; return; }
  if (MV.pickFor !== name) { MV.pick = null; MV.pickFor = name; MV.notice = ''; MV.editError = ''; MV.form = {}; }
  const pack = mvPack(), spec = c.spec, locked = mvIsAgreed(name), dis = locked ? ' disabled' : '';
  const tpl = pack.templates.find(t => t.name === spec.template) || null;
  const slots = MockupEdit.slotsFor(tpl, spec), pls = MockupEdit.list(spec);
  if (MV.pick && !MockupEdit.find(spec, MV.pick)) MV.pick = null;
  const sel = MV.pick ? MockupEdit.find(spec, MV.pick) : null;
  const pal = MockupEdit.palette({ components: pack.components, spec });
  const form = MV.form; // the Add form's choices live in MV.form, so a redraw of the view never loses them
  const slotOpts = (cur) => slots.map(s => `<option value="${esc(s.path)}" ${s.path === cur ? 'selected' : ''}>${esc(s.path)}</option>`).join('');
  const cats = [...new Set(pal.map(p => p.category))];
  const addSlot = form.slot && slots.some(s => s.path === form.slot) ? form.slot : (sel ? sel.slot : (slots[0] || {}).path);
  let h = `<div class="mk-edit-h"><b>Edit</b>${locked ? ' <span class="hint">Agreed, so read-only.</span>' : ' <span class="hint">Changes are written at once. Undo steps back.</span>'}</div>`;
  if (MV.editError) h += `<div class="note mk-edit-err" role="alert">${esc(MV.editError)}</div>`;
  if (MV.notice) h += `<div class="note mk-edit-note" role="status">${esc(MV.notice)}</div>`;
  h += `<label class="mk-f">Layout (template)<select data-me="tpl" aria-label="Template"${dis}>${(pack.templates.length ? pack.templates.map(t => t.name) : [spec.template]).map(n => `<option ${n === spec.template ? 'selected' : ''}>${esc(n)}</option>`).join('')}${pack.templates.some(t => t.name === spec.template) || !pack.templates.length ? '' : `<option selected>${esc(spec.template)}</option>`}</select></label>`;
  h += `<div class="mk-edit-h">Placements</div><div class="mk-pls" role="listbox" aria-label="Placements">${pls.length ? pls.map(p => `<button class="mk-pl-row ${p.id === MV.pick ? 'on' : ''}" role="option" aria-selected="${p.id === MV.pick}" data-me="pick" data-id="${esc(p.id)}"><span>${esc(p.pl.component)}</span> <span class="hint">${esc(p.slot)}</span></button>`).join('') : '<div class="hint">No placements yet. Add one below.</div>'}</div>`;
  if (sel) {
    const m = mvManifest(sel.pl.component), fields = MockupEdit.fieldsFor(m, sel.pl), props = sel.pl.props || {};
    const inSlot = (spec.slots[sel.slot] || []).length;
    h += `<div class="mk-edit-h">Selected: ${esc(sel.pl.component)}${pack.components.length && !m ? ' <b class="tag warning">new</b>' : ''}</div>
      <label class="mk-f">Component<input data-me="component" value="${esc(sel.pl.component)}" list="mkComps" aria-label="Component"${dis}></label>
      <label class="mk-f">Slot<select data-me="moveslot" aria-label="Slot"${dis}>${slotOpts(sel.slot)}${slots.some(s => s.path === sel.slot) ? '' : `<option selected>${esc(sel.slot)}</option>`}</select></label>`;
    for (const f of fields) {
      const v = props[f.key];
      if (f.type === 'other' || (v !== undefined && typeof v === 'object')) continue;
      const cur = v === undefined ? '' : String(v);
      h += `<label class="mk-f">${esc(f.key)}${f.type === 'enum' || f.type === 'boolean'
        ? `<select data-me="prop" data-key="${esc(f.key)}" data-type="${esc(f.type)}" aria-label="${esc(f.key)}"${dis}><option value=""></option>${(f.type === 'boolean' ? ['true', 'false'] : f.values).map(x => `<option ${String(x) === cur ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`
        : `<input data-me="prop" data-key="${esc(f.key)}" data-type="${esc(f.type)}" value="${esc(cur)}" aria-label="${esc(f.key)}"${dis}>`}</label>`;
    }
    if (sel.pl.locator && typeof sel.pl.locator === 'object') h += `<label class="mk-f">Control name (${esc(sel.pl.locator.role)})<input data-me="locator" value="${esc(sel.pl.locator.name)}" aria-label="Control name"${dis}></label>`;
    h += `<div class="mk-edit-row"><button class="btn" data-me="up" title="Move up in the slot"${dis}${sel.i === 0 ? ' disabled' : ''}>Up</button><button class="btn" data-me="down" title="Move down in the slot"${dis}${sel.i >= inSlot - 1 ? ' disabled' : ''}>Down</button><button class="btn" data-me="dup"${dis}>Duplicate</button><button class="btn" data-me="del" title="Delete (Delete key)"${dis}>Delete</button></div>`;
  } else if (pls.length) h += '<div class="hint">Pick a placement above, or press Select and click one in the page.</div>';
  const cust = form.custom || '';
  h += `<div class="mk-edit-h" data-me-new>Add</div>
    <label class="mk-f">Component<select data-me="comp" aria-label="Component to add"${dis}>${cats.map(cat => `<optgroup label="${esc(cat || 'other')}">${pal.filter(p => p.category === cat).map(p => `<option value="${esc(p.name)}" ${p.name === form.comp ? 'selected' : ''} title="${esc(p.description)}">${esc(p.name)}${p.isNew ? ' (new)' : ''}</option>`).join('')}</optgroup>`).join('') || '<option value="">No pack: type a name</option>'}</select></label>
    <label class="mk-f">or a new component name<input data-me="custom" value="${esc(cust)}" placeholder="for example Heatmap" aria-label="New component name"${dis}></label>
    <label class="mk-f">Slot<select data-me="slot" aria-label="Slot to add to"${dis}>${slotOpts(addSlot)}</select></label>
    <label class="mk-f">Position<select data-me="at" aria-label="Position"${dis}>${[['end', 'End of the slot'], ['before', 'Before the selected'], ['after', 'After the selected']].map(([v, l]) => `<option value="${v}" ${form.at === v || (!form.at && v === (sel ? 'after' : 'end')) ? 'selected' : ''} ${v !== 'end' && !(sel && sel.slot === addSlot) ? 'disabled' : ''}>${l}</option>`).join('')}</select></label>
    <button class="btn primary" data-me="add"${dis}>Add</button>
    <datalist id="mkComps">${pal.map(p => `<option value="${esc(p.name)}"></option>`).join('')}</datalist>
    <div class="hint">The frame draws labelled boxes and real controls from each placement, not the pack's own components. Turn on Real components to see those.</div>`;
  el.innerHTML = h;
}

// Add, from the form's values.
function mvEditAdd() {
  const el = $('#mkEdit'); if (!el) return;
  const comp = (el.querySelector('[data-me=custom]').value.trim() || el.querySelector('[data-me=comp]').value).trim();
  const slot = el.querySelector('[data-me=slot]').value, at = el.querySelector('[data-me=at]').value;
  if (!comp) { MV.editError = 'Pick a component, or type a name for a new one.'; return mvEdit(MV.name); }
  const ref = MV.pick && at !== 'end' ? MV.pick : null;
  MV.form = { ...MV.form, custom: '' };
  mvEditApply(s => MockupEdit.add(s, { component: comp, slot, ref, where: ref ? at : 'end', manifest: mvManifest(comp) }));
}
function mvEditRemove() { if (MV.pick) mvEditApply(s => MockupEdit.remove(s, MV.pick)); }

document.addEventListener('click', e => {
  const b = e.target.closest('#mkEdit [data-me]'); if (!b || b.disabled) return;
  const a = b.dataset.me, id = MV.pick;
  if (a === 'pick') mvPick(b.dataset.id);
  else if (a === 'add') mvEditAdd();
  else if (a === 'up' && id) mvEditApply(s => MockupEdit.moveBy(s, id, -1));
  else if (a === 'down' && id) mvEditApply(s => MockupEdit.moveBy(s, id, 1));
  else if (a === 'dup' && id) mvEditApply(s => MockupEdit.duplicate(s, id));
  else if (a === 'del') mvEditRemove();
});
document.addEventListener('change', e => {
  const t = e.target; if (!t.closest || !t.closest('#mkEdit') || !t.dataset.me) return;
  const a = t.dataset.me, id = MV.pick;
  if (a === 'tpl') {
    const tpl = mvPack().templates.find(x => x.name === t.value);
    mvEditApply(s => MockupEdit.switchTemplate(s, t.value, tpl || null));
  } else if (a === 'moveslot' && id) mvEditApply(s => MockupEdit.moveToSlot(s, id, t.value));
  else if (a === 'component' && id) { if (t.value.trim()) mvEditApply(s => MockupEdit.setProps(s, id, {}, { component: t.value.trim() })); }
  else if (a === 'prop' && id) mvEditApply(s => MockupEdit.setProps(s, id, { [t.dataset.key]: t.value }, { types: { [t.dataset.key]: t.dataset.type } }));
  else if (a === 'locator' && id) mvEditApply(s => MockupEdit.setLocator(s, id, t.value));
  else if (a === 'slot' || a === 'comp' || a === 'at') { MV.form = { ...MV.form, [a]: t.value }; if (a === 'comp') MV.form.custom = ''; mvEdit(MV.name); } // the Position choices depend on the slot
});
document.addEventListener('input', e => { const t = e.target; if (t.matches && t.matches('#mkEdit [data-me=custom]')) MV.form = { ...MV.form, custom: t.value }; });
document.addEventListener('keydown', e => {
  if (A.active !== 'special:mockups' || !MV.name) return;
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select, [contenteditable], .monaco-editor')) {
    if (e.key === 'Enter' && t.matches && t.matches('#mkEdit input[data-me]')) t.blur();
    return;
  }
  if (e.key === 'Delete' && MV.pick && !e.ctrlKey && !e.metaKey) { e.preventDefault(); mvEditRemove(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); mvStep(e.shiftKey ? 1 : -1); }
  else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'y') { e.preventDefault(); mvStep(1); }
});

// "Start from a screen spec": a copy of ui/specs/<screen>.json as a new mockup, so a real page is edited without touching its spec.
async function mockupFromSpec() {
  const specs = ((A.ui && A.ui.specs) || []).map(f => ({ screen: f.path.split('/').pop().replace(/\.json$/, ''), text: f.text })).filter(x => Mockup.validName(x.screen));
  if (!specs.length) return toast('This project has no screen specs under ui/specs/ to copy.', 'warning');
  const free = base => { let n = base, i = 2; while (mvNames().includes(n)) n = `${base}-${i++}`; return n; };
  const v = await askForm('Start a mockup from a screen spec', [
    { key: 'screen', label: 'Screen spec', type: 'select', value: specs[0].screen, options: specs.map(x => ({ value: x.screen, label: x.screen })) },
    { key: 'name', label: 'Mockup name', value: free(specs[0].screen), hint: 'Lower case letters, digits and hyphens. The real spec is not touched.' }], { ok: 'Copy to a mockup', validate: raw => { const n = Mockup.slug(raw.name); return !Mockup.validName(n) ? ['A name starts with a letter and uses lower case letters, digits and hyphens.'] : mvNames().includes(n) ? [`There is a mockup named ${n} already.`] : []; } });
  if (!v) return;
  const name = Mockup.slug(v.name), src = specs.find(x => x.screen === v.screen), doc = mvParse(src && src.text);
  if (!doc) return toast(`ui/specs/${v.screen}.json is not a JSON object, so it was not copied.`, 'warning');
  const c = Mockup.checkDraft(name, { ...doc, screen: name }, Ui);
  if (c.error) return toast(`Could not copy: ${c.error}`, 'error');
  if ((await mvWrite(name, c.text)).cancelled) return;
  toast(`Mockup ${name} copied from ui/specs/${v.screen}.json. The real spec is unchanged.`, 'info');
  mockupOpen(name);
}
document.addEventListener('click', e => { if (e.target.closest('[data-mk=fromspec]')) mockupFromSpec(); });
