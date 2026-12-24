/* designc desktop: what the registry PR shows about approval (pure, no I/O, dual-loaded like premerge.js).
   Input: the PR as RegistryPr.inspect({peek}) read it (state, head, approvals: [{by, sha, forHead}]) and the commit designc sent.
   Output: one plain sentence and a state the Factory pane draws. It says what the PR shows; whether the Factory counts an approver is its own list. */
const PrApproval = (() => {
  const short = h => String(h || '').slice(0, 7);
  const uniq = a => [...new Set(a)];
  // -> { state: 'approved' | 'older' | 'none' | 'moved' | 'closed' | 'unknown', text, by: [names], commit }
  function summarize(r, sent) {
    if (!r) return { state: 'unknown', text: 'The PR has not been read yet.', by: [], commit: null };
    if (r.error) return { state: 'unknown', text: `The PR could not be read: ${r.error}`, by: [], commit: null };
    const head = String(r.head || ''), list = Array.isArray(r.approvals) ? r.approvals : [];
    if (r.state === 'merged' || r.state === 'closed') return { state: 'closed', text: `The PR is ${r.state}.`, by: [], commit: head };
    if (sent && head && String(sent).toLowerCase() !== head.toLowerCase()) return { state: 'moved', text: `The PR is at ${short(head)}, but designc sent ${short(sent)}. Send off again, then approve.`, by: [], commit: head };
    const mine = list.filter(a => a.forHead);
    if (mine.length) { const by = uniq(mine.map(a => a.by)); return { state: 'approved', text: `Approved by ${by.join(', ')} for ${short(head)}, the commit that was sent.`, by, commit: head }; }
    if (list.length) {
      const old = uniq(list.map(a => (a.sha ? `${a.by} (for ${short(a.sha)})` : `${a.by} (no commit named)`)));
      return { state: 'older', text: `Not approved for the commit that was sent (${short(head)}). Approvals found are for another commit: ${old.join(', ')}. Approve ${short(head)}.`, by: uniq(list.map(a => a.by)), commit: head };
    }
    return { state: 'none', text: `No approval on the PR yet for ${short(head)}.`, by: [], commit: head };
  }
  return { summarize };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PrApproval;
