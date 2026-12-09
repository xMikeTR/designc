/* designc desktop: changes. Pure, no I/O, no dependencies.
   Dual-load like work.js: <script src="change.js"> in the renderer, require('./renderer/change.js') from tests.
   python/designc/change.py mirrors read, validate and unitsOf (test/change.test.js and python/tests/test_change.py run the
   same cases from test/data/change-cases.json).
   A change is a git branch of the registry (change/<id>) with one record, changes/<id>.yaml, holding work units in build
   order. A unit is a requirement or a work item. This module knows the record's rules; git and files are the caller's. */
const Change = (() => {
  const ID = /^[a-z0-9][a-z0-9-]*$/;
  const STATUSES = ['open', 'sent'];
  const KINDS = ['requirement', 'item'];
  const BRANCH = 'change/';

  const str = v => (v == null ? '' : String(v).trim());
  const list = v => (Array.isArray(v) ? v : []);
  const isMap = v => v != null && typeof v === 'object' && !Array.isArray(v);

  const branchOf = id => BRANCH + id;
  const idOfBranch = b => (typeof b === 'string' && b.startsWith(BRANCH) && b.length > BRANCH.length ? b.slice(BRANCH.length) : null);
  const unitKey = u => `${u.kind}:${u.id}`;
  const unitText = u => `${u.kind} ${u.id}`;

  // One unit entry as {kind, id}; kind is null when the entry does not name exactly one of requirement or item.
  function readUnit(u) {
    if (!isMap(u)) return { kind: null, id: '' };
    const named = KINDS.filter(k => u[k] != null && str(u[k]) !== '');
    const present = KINDS.filter(k => u[k] != null);
    return named.length === 1 && present.length === 1 ? { kind: named[0], id: str(u[named[0]]) } : { kind: null, id: '' };
  }

  // The record as the rest of the app uses it. Lenient: a defect is reported by validate, not thrown here.
  function read(rec) {
    const r = isMap(rec) ? rec : {};
    return { id: str(r.id), base: str(r.base), status: str(r.status), handover: str(r.handover), units: list(r.units).map(readUnit) };
  }

  // The units that are well formed, in build order: [{kind, id}].
  const unitsOf = rec => read(rec).units.filter(u => u.kind);

  // The open change, among `records` (raw records), that holds the unit, or null. exceptId skips the change asking.
  function holderOf(unit, records, exceptId) {
    for (const o of list(records).map(read)) {
      if (o.status !== 'open' || o.id === exceptId) continue;
      if (o.units.some(u => u.kind === unit.kind && u.id === unit.id)) return o.id;
    }
    return null;
  }

  // What is wrong with this change record. Plain sentences, each saying what to change; identical in change.py.
  // ctx: {requirements: [ids], items: [ids], others: [records of the other changes, read from every change/* branch]}.
  // An existence check runs only for the id lists given.
  function validate(rec, ctx = {}) {
    if (!isMap(rec)) return ['The change record is not a mapping.'];
    const out = [], r = read(rec), tag = r.id || '(no id)';
    if (!r.id) out.push('The change has no id.');
    else if (!ID.test(r.id)) out.push(`Change ${tag}: the id must be lowercase letters, digits and hyphens, starting with a letter or digit.`);
    if (!r.base) out.push(`Change ${tag}: name the base branch it was started from.`);
    if (!STATUSES.includes(r.status)) out.push(`Change ${tag}: status must be open or sent, not "${r.status}".`);
    if (r.status === 'sent' && !r.handover) out.push(`Change ${tag}: status is sent but there is no handover. Name the handover it was sent as.`);
    if (rec.units != null && !Array.isArray(rec.units)) { out.push(`Change ${tag}: units must be a list.`); return out; }
    const known = { requirement: Array.isArray(ctx.requirements) ? ctx.requirements.map(str) : null, item: Array.isArray(ctx.items) ? ctx.items.map(str) : null };
    const seen = new Set();
    r.units.forEach((u, i) => {
      if (!u.kind) return out.push(`Change ${tag}: unit ${i + 1} must name exactly one of requirement or item.`);
      if (known[u.kind] && !known[u.kind].includes(u.id)) out.push(`Change ${tag}: ${unitText(u)} does not exist.`);
      if (seen.has(unitKey(u))) return out.push(`Change ${tag}: ${unitText(u)} is listed twice.`);
      seen.add(unitKey(u));
      if (r.status === 'open') {
        const h = holderOf(u, ctx.others, r.id);
        if (h) out.push(`Change ${tag}: ${unitText(u)} is already in the open change ${h}.`);
      }
    });
    return out;
  }

  // A new record with the unit appended (build order = list order). Never mutates.
  const withUnit = (rec, unit) => ({ ...rec, units: [...list(rec.units), { [unit.kind]: unit.id }] });

  // The record as YAML text: the file a button writes, never one a person edits. Ids that are not plain words are quoted.
  const scalar = v => (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(v)) && !/^(true|false|null|yes|no|on|off|~|[0-9.]+)$/i.test(String(v)) ? String(v) : JSON.stringify(String(v)));
  function toYaml(rec) {
    const r = read(rec), units = r.units.filter(u => u.kind);
    return [`id: ${scalar(r.id)}`, `base: ${scalar(r.base)}`,
      units.length ? 'units:' : 'units: []', ...units.map(u => `  - ${u.kind}: ${scalar(u.id)}`),
      `status: ${r.status || 'open'}`, ...(r.handover ? [`handover: ${scalar(r.handover)}`] : [])].join('\n') + '\n';
  }

  // True when every changed file (git status entries, paths relative to the registry) is a registry ledger stream and there is at least one.
  // The ledger is append-only and designc's own bookkeeping, so such a tree counts as clean for the change guards.
  const LEDGER_FILE = /^ledger\/(runs\/)?[^/]+\.jsonl$/;
  const onlyLedgerChanges = files => Array.isArray(files) && files.length > 0 && files.every(f => f && typeof f.path === 'string' && LEDGER_FILE.test(f.path));

  return { onlyLedgerChanges, ID, STATUSES, KINDS, BRANCH, branchOf, idOfBranch, unitKey, unitText, read, unitsOf, holderOf, validate, withUnit, toYaml };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Change;
