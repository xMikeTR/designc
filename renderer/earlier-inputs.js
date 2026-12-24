/* designc desktop: the reads behind EarlierQuestions.judge (the rule itself is pure and lives in earlier-questions.js).
   For each earlier build with an open question: the handover.yaml it was frozen with (git, at the freeze commit) against the handover.yaml a freeze
   would write now (a dry freezePrepare). The result, {candidate key: 'changed' | 'same' | 'unreadable'}, is what the synchronous sendGate() reads.
   Until it is known, or when anything cannot be read, the answer is 'unreadable' and the question keeps blocking.
   The handover event's `commit` is the head BEFORE the freeze commit, and a re-freeze keeps the handover's name, so the earlier text is the oldest commit
   of that handover.yaml titled "(Re-)freeze handover <id>" at or after the event's second. */
const EarlierInputs = (() => {
  const texts = new Map(); // candidate key -> earlier handover.yaml text, or null when it could not be read (never cached: asked again next time)
  let verdicts = {}, running = null;
  const subs = []; // called once per run whose answers changed, however many callers asked (the views redraw there, not per caller)

  async function earlierYaml(c) {
    if (texts.has(c.key)) return texts.get(c.key);
    let text = null;
    try {
      const rel = `handovers/${c.handover}/handover.yaml`, log = await host.gitLog(rel, 100);
      if (Array.isArray(log) && c.at != null) {
        const sec = Math.floor(c.at / 1000), re = new RegExp(`^(re-)?freeze handover ${c.handover.replace(/[^\w-]/g, '')}\\b`, 'i');
        const hit = log.filter(x => x && re.test(x.subject || '') && Date.parse(x.date) / 1000 >= sec).pop(); // newest first, so the last is the oldest
        if (hit) { const r = await host.gitShow(hit.hash, rel); if (r && typeof r.text === 'string') text = r.text; }
      }
    } catch { text = null; }
    if (text != null) texts.set(c.key, text);
    return text;
  }

  async function run() {
    const cands = EarlierQuestions.candidates(A.ledger || []), next = {};
    if (cands.length) {
      let nowYaml = null;
      const c = typeof changeNow === 'function' ? changeNow() : null;
      try { const p = c ? await freezePrepare(null, { change: sendoffChange(c), preview: true, dry: true }) : null; nowYaml = p && p.plan ? p.plan.files[0].text : null; } catch { nowYaml = null; }
      for (const k of cands) next[k.key] = EarlierQuestions.judge({ yaml: await earlierYaml(k), revision: k.revision }, { yaml: nowYaml });
    }
    const changed = JSON.stringify(next) !== JSON.stringify(verdicts);
    verdicts = next;
    if (changed) for (const f of subs) { try { f(); } catch { /* a view's redraw must not break the read */ } }
    return changed;
  }

  // Ask again for the design as it is now. Resolves true when the answers changed. Unforced calls (from every render) share a run in flight and wait
  // 2 s after the last one; a forced call (Send off) always reads the design as it is at that moment.
  let doneAt = 0, active = false;
  function refresh(force) {
    const go = () => { active = true; return run().catch(() => false).finally(() => { active = false; doneAt = Date.now(); }); }; // active before the first await: the dry freeze asks sendGate, which asks again
    if (force) { running = (running || Promise.resolve()).then(go); return running; }
    if (active || Date.now() - doneAt < 2000) return running || Promise.resolve(false);
    running = go(); return running;
  }
  return { verdicts: () => verdicts, refresh, onChange: f => { subs.push(f); } };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EarlierInputs;
