/* designc desktop: agent panel display decisions. Pure, no I/O, no dependencies.
   Dual-load like renderer/policy.js: <script src="quiet.js"> in the renderer, require('../renderer/quiet.js') from tests.
   Display only: nothing here decides what needs approval (policy.js) or what is recorded (agent.js). */
const Quiet = (() => {
  const READ_KINDS = ['read', 'search'];     // ACP tool kinds that fold; an unknown or missing kind never does
  const EDIT_KINDS = ['edit', 'delete', 'move'];
  const norm = p => String(p || '').replace(/\\/g, '/');
  const same = (a, b) => { a = norm(a); b = norm(b); return !!a && !!b && (a === b || a.endsWith('/' + b) || b.endsWith('/' + a)); };
  const canon = v => v && typeof v === 'object' ? (Array.isArray(v) ? v.map(canon) : Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])]))) : v;

  // The paths an ACP tool_call(_update) says it touches: its locations and its diff contents.
  function updatePaths(u) {
    const out = [];
    for (const l of (u && u.locations) || []) if (l && l.path) out.push(l.path);
    for (const x of (u && u.content) || []) if (x && x.type === 'diff' && x.path) out.push(x.path);
    return out;
  }
  // "designc: mint_decision", "mcp__designc__mint_decision", "designc - mint_decision (x)" -> "mint_decision"; anything else null.
  function designcTool(title) {
    const m = /^(?:mcp__designc__|designc__|designc\s*[:\-./]\s*)([a-z][a-z0-9_]*)(?:\s.*)?$/i.exec(String(title || '').trim());
    return m ? m[1] : null;
  }
  // Wording follows status: nothing is "edited" until it was.
  function editText(status, paths) {
    const p = (paths || []).join(', ');
    if (status === 'ok' || status === 'approved') return `edited ${p}`;
    if (status === 'running' || status === 'waiting' || status === 'applying') return `wants to edit ${p}`;
    return `not changed: ${p}`;
  }
  // Which earlier ACP tool line is the same call as `cand`? Index into items, or -1 when it is not certain (keep both).
  //   {perm: toolCallId}                 the permission request names the tool call
  //   {mcp: name, args}                  designc's MCP tool: the line's title names the tool; several lines are told apart by the arguments
  //   {write: [paths]}                   a raw file write: exactly one edit line names that path
  function link(items, cand) {
    const open = [];
    items.forEach((it, i) => { if (it && it.kind === 'tool' && it.acp && !it.merged && it.status === 'running') open.push(i); });
    let hit;
    if (cand.perm != null) hit = open.filter(i => items[i].callId != null && items[i].callId === cand.perm);
    else if (cand.mcp) {
      hit = open.filter(i => designcTool(items[i].name) === cand.mcp);
      if (hit.length > 1) hit = hit.filter(i => items[i].raw !== undefined && JSON.stringify(canon(items[i].raw)) === JSON.stringify(canon(cand.args || {})));
      else if (hit.length === 1 && items[hit[0]].raw && typeof items[hit[0]].raw === 'object' && JSON.stringify(canon(items[hit[0]].raw)) !== JSON.stringify(canon(cand.args || {}))) hit = [];
    } else if (cand.write) hit = open.filter(i => EDIT_KINDS.includes(items[i].toolKind) && (items[i].paths || []).some(p => cand.write.some(w => same(p, w))));
    else hit = [];
    return hit.length === 1 ? hit[0] : -1;
  }
  // Can this line fold into "Looked at N things"? Only a finished read or search of a known kind.
  function foldable(it, readers) {
    if (!it || it.kind !== 'tool' || it.merged || it.card || it.status !== 'ok') return false;
    // designc's own readers called by an ACP agent often carry kind other or none: the title names the tool.
    if (it.acp) return READ_KINDS.includes(it.toolKind) || !!(readers && readers[designcTool(it.name)]);
    return it.verdict === 'allow' && !!(readers && readers[it.name]);
  }
  // Display entries over items: {i} or {fold: [i...]} (two or more consecutive foldable lines). Merged lines are skipped.
  function fold(items, readers) {
    const out = []; let run = [];
    const flush = () => { if (run.length > 1) out.push({ fold: run }); else if (run.length) out.push({ i: run[0] }); run = []; };
    items.forEach((it, i) => {
      if (it && it.merged) return;
      if (foldable(it, readers)) run.push(i); else { flush(); out.push({ i }); }
    });
    flush();
    return out;
  }
  // The status a hidden agent line is worded with under its card: a card that was declined, denied, rejected or failed means
  // nothing was changed, whatever the agent reports later.
  const linkedStatus = (cardStatus, lineStatus) => ['declined', 'denied', 'invalid', 'error'].includes(cardStatus) ? 'declined' : lineStatus;
  const foldLabel = n => `Looked at ${n} things`;
  // A section is open when something waits on the person, else as the person left it (closed by default).
  const isOpen = (waiting, user) => waiting || user === true;
  // Follow the log only if it was at the bottom (or has no height yet) before the render.
  const atBottom = (m, slack = 24) => !m.clientHeight || m.scrollHeight - m.scrollTop - m.clientHeight <= slack;
  // Two texts cut to the changed lines with ctx lines around them, and how many unchanged lines each end omits.
  // Everything between the first and last changed line stays, so two far apart edits are both shown.
  function crop(a, b, ctx = 3) {
    const x = a.split('\n'), y = b.split('\n');
    let pre = 0; while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
    let suf = 0; while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++;
    const from = Math.max(0, pre - ctx), tailX = Math.min(x.length, x.length - suf + ctx), tailY = Math.min(y.length, y.length - suf + ctx);
    return { a: x.slice(from, tailX).join('\n'), b: y.slice(from, tailY).join('\n'), before: from, after: x.length - tailX };
  }
  const cropNote = c => {
    const n = (k, w) => `${k} line${k === 1 ? '' : 's'} ${w}`;
    const parts = [c.before && n(c.before, 'before'), c.after && n(c.after, 'after')].filter(Boolean);
    return parts.length ? `Changed lines with 3 lines of context. Not shown, unchanged: ${parts.join(' and ')}.` : '';
  };

  return { updatePaths, designcTool, editText, linkedStatus, link, foldable, fold, foldLabel, isOpen, atBottom, crop, cropNote, READ_KINDS };
})();
if (typeof module !== 'undefined') module.exports = Quiet;
