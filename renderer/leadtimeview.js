/* designc desktop: the Lead time block in Improve (R3). Classic script after workview.js, shares the renderer's global scope.
   `leadTimeHtml()` is called by improveDash: a one-line median summary, then one row per requirement with the time from the
   previous stage in each column, the total and the loops. Read-only and advisory. The git facts (created, first model edit,
   first acceptance) are read once per registry load from git history when the folder is a trusted repo; without them those
   columns stay blank. Nothing here writes. */
const LT = { git: null, key: null };

function leadTimeKey() { return `${(A.root && A.root.root) || ''}|${(A.requirements || []).length}|${(A.acceptance || []).length}`; }

async function leadTimeLoadGit() {
  const key = leadTimeKey();
  if (LT.key === key) return;
  LT.key = key; LT.git = {};
  const oldest = async rel => {
    const r = await host.gitLog(rel, 200).catch(() => null);
    if (!Array.isArray(r) || !r.length) return null;
    const t = Date.parse(r[r.length - 1].date); return isNaN(t) ? null : t;
  };
  const git = { created: {}, accepted: {}, model: [] };
  for (const r of A.requirements || []) { const t = r._path ? await oldest(r._path) : null; if (t != null) git.created[r.id] = t; }
  for (const a of A.acceptance || []) {
    if (!a || !a._path || !a.requirement) continue;
    const t = await oldest(a._path);
    if (t != null && (git.accepted[a.requirement] == null || t < git.accepted[a.requirement])) git.accepted[a.requirement] = t;
  }
  const dir = String((A.cfg && A.cfg.model) || 'model/workspace.dsl').split('/').slice(0, -1).join('/') || 'model';
  const log = await host.gitLog(dir, 200).catch(() => null);
  if (Array.isArray(log)) git.model = log.map(c => Date.parse(c.date)).filter(t => !isNaN(t));
  if (LT.key === key) { LT.git = git; if (A.active === 'special:improve') renderSpecial(); }
}

function leadTimeHtml() {
  if (!A.root) return '';
  leadTimeLoadGit();
  const r = LeadTime.compute({ events: A.ledger || [], requirements: A.requirements || [], workItems: A.work || [], git: LT.git || {} });
  const head = `<div class="block" data-leadtime><h3>Lead time</h3>`;
  if (!r.rows.length) return `${head}<div class="note" data-lt-empty>No requirements yet, so no lead time to measure.</div></div>`;
  const cols = LeadTime.STAGES.slice(1);
  const rows = r.rows.map(x => `<tr data-lt-row="${esc(x.id)}"><td><span class="id">${esc(x.id)}</span> ${esc(trunc(x.title, 40))}</td>${cols.map(([k]) => `<td class="num" data-lt-stage="${k}">${LeadTime.fmt(x.since[k])}</td>`).join('')}<td class="num" data-lt-total><b>${LeadTime.fmt(x.total)}</b></td><td class="num" data-lt-loops title="Ready flipped back ${x.loops.ready}, failed or parked runs ${x.loops.runs}, failed item gates ${x.loops.gates}">${x.loops.total}</td></tr>`).join('');
  return `${head}<div class="note" data-lt-summary><b>${esc(LeadTime.summaryLine(r.summary))}</b></div>
    <div class="note">Per requirement, the time from the previous recorded stage (h = hours, d = days), longest total first. Blank means the stage has no recorded event for it. Loops are times it went round again: ready flipped back, a run failed or parked, an item gate failed. Advisory; nothing here is a gate input.${r.missing.length ? ` No source for: ${esc(r.missing.map(k => (LeadTime.STAGES.find(s => s[0] === k) || [0, k])[1].toLowerCase()).join(', '))}.` : ''}</div>
    <div class="tw2"><table class="t"><tr><th>Requirement</th>${cols.map(([, l]) => `<th class="num">${esc(l)}</th>`).join('')}<th class="num">Total</th><th class="num">Loops</th></tr>${rows}</table></div></div>`;
}
