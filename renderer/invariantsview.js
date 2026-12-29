/* designc desktop: the Invariants section of the Design sidebar (IC3). Classic script: shares app.js globals (A, section, esc, askForm,
   askChoice, host, toast, jsyaml, Invariants). The rules themselves are pure, in invariants.js; this only shows, adds, edits and removes
   the entries of invariants.yaml. The rule is a picker from the closed menu, never free text. */

// The model's elements as invariants.js wants them: {id: the elements.json id, name}.
const invariantElements = model => Invariants.elementsOf(model);
// Problems of the list against the model, as registry errors: the gate's clause says what is wrong, the Problems panel lists each.
function invariantProblems(model) {
  return A.invariantsError ? [] : Invariants.registryErrors({ list: A.invariants, error: null }, model);
}
// The file cannot be rewritten safely when it does not parse or holds an entry that is not a mapping (a `-` blank row): a write would drop it.
function invariantsUnreadable() { return !!A.invariantsError || (A.invariants || []).some(e => !e || typeof e !== 'object' || Array.isArray(e)); }
const INV_REPAIR = `${Invariants.FILE} cannot be read as a list of invariants, so nothing here can be added or edited. Open the file and fix it (see Problems); this list comes back once it parses.`;
function invariantsSection() {
  if (invariantsUnreadable()) return section('invariants', 'Invariants', `<div class="hint"><b>${esc(INV_REPAIR)}</b></div>`);
  const all = A.invariants || [], bad = (A.invariantProblems || []).length;
  const row = e => {
    if (!e || typeof e !== 'object') return '';
    const scope = Invariants.scopeOf(e).filter(Boolean);
    return `<div class="item" data-invrow="${esc(String(e.id))}"><div class="l1"><span class="id">${esc(String(e.id))}</span><span class="tag ${e.severity === 'hard' ? 'open' : ''}">${esc(String(e.severity))}</span><span class="tag">${esc(String(e.rule))}</span></div>
      <div class="l2">${esc(String(e.why || ''))}</div><div class="l2">Fix: ${esc(String(e.fix || ''))}</div><div class="l2">Scope: ${scope.length ? esc(scope.join(', ')) : 'every element'}</div>
      <div class="acts"><button class="lnk" data-invedit="${esc(String(e.id))}">Edit</button><button class="lnk" data-invdel="${esc(String(e.id))}">Remove</button></div></div>`;
  };
  const hint = `<div class="hint">Taste rules the design owns. A hard rule fails the Factory gate on a new breach; a soft one is advice. Frozen into every handover as invariants.json.${bad ? ` <b>${bad} to fix: see Problems.</b>` : ''}</div>`;
  return section('invariants', `Invariants (${all.length})`, hint + (all.length ? all.map(row).join('') : '<div class="hint">None yet. Add one with +.</div>'), '<button title="New invariant" data-a="newinv">+</button>');
}
async function writeInvariants(list, note) {
  await host.write(Invariants.FILE, Invariants.toYaml(list, (o, opts) => jsyaml.dump(o, opts)));
  A.tree = await host.tree(); await loadRegistry(); recompile(); renderAll({ keepEditor: true });
  toast(note);
}
// id null: a new invariant; else the one to change.
async function editInvariant(id) {
  if (!A.model) return;
  if (invariantsUnreadable()) { toast(INV_REPAIR, 'warning'); return; }
  const list = A.invariants || [], cur = id == null ? null : list.find(e => String(e.id) === String(id));
  if (id != null && !cur) { toast(`${id} is not in ${Invariants.FILE}.`, 'warning'); return; }
  const els = invariantElements(A.model);
  const used = new Set(list.map(e => String(e.id)));
  let n = 1; while (used.has(`INV-${String(n).padStart(3, '0')}`)) n++;
  const rules = Object.keys(Invariants.RULES);
  const v = await askForm(cur ? `Edit ${cur.id}` : 'New invariant', [
    { key: 'id', label: 'Id', value: cur ? String(cur.id) : `INV-${String(n).padStart(3, '0')}` },
    { key: 'rule', label: 'Rule', type: 'select', value: cur ? cur.rule : rules[0], options: rules.map(r => ({ value: r, label: `${r}: ${Invariants.RULES[r]}` })) },
    { key: 'severity', label: 'Severity', type: 'select', value: cur ? cur.severity : 'soft', options: Invariants.SEVERITIES.map(s => ({ value: s, label: s === 'hard' ? 'hard: a new breach fails the gate' : 'soft: advice only' })) },
    { key: 'why', label: 'Why', type: 'textarea', value: cur ? cur.why : '' },
    { key: 'fix', label: 'Fix (what to do instead)', type: 'textarea', value: cur ? cur.fix : '' },
    { key: 'scope', label: 'Scope', value: cur ? Invariants.scopeOf(cur).join(', ') : '', list: els.map(e => e.id), hint: 'element ids, comma separated; blank means every element' }],
  { ok: cur ? 'Save' : 'Add', validate: raw => {
    const next = { id: raw.id.trim(), rule: raw.rule, severity: raw.severity, why: raw.why.trim(), fix: raw.fix.trim(), scope: Invariants.splitScope(raw.scope) };
    return Invariants.validate(list.filter(e => e !== cur).concat(next), { elements: els });
  } });
  if (!v) return;
  const next = { id: v.id.trim(), rule: v.rule, severity: v.severity, why: v.why.trim(), fix: v.fix.trim(), scope: Invariants.splitScope(v.scope) };
  await writeInvariants(cur ? list.map(e => (e === cur ? next : e)) : [...list, next], cur ? `Saved ${next.id}.` : `Added ${next.id}. It rides along in the next handover.`);
}
async function deleteInvariant(id) {
  if (invariantsUnreadable()) { toast(INV_REPAIR, 'warning'); return; }
  const list = A.invariants || [];
  const go = await askChoice(`Remove ${id} from ${Invariants.FILE}? Handovers already frozen keep it.`, [{ label: 'Remove', value: true, primary: true }, { label: 'Cancel', value: false }]);
  if (!go) return;
  await writeInvariants(list.filter(e => String(e && e.id) !== String(id)), `Removed ${id}.`);
}
