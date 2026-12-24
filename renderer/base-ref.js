/* The base branch of a change, found in what git.refs returns: the local branch, else its remote-tracking branch origin/<base>.
   A clone that has only origin/main has no local main, and Send off must not need one. Nothing here creates or moves a branch.
   The same rule is in git.js resolveBase (main process); keep them in step. */
const BaseRef = (() => {
  // refs: { branches: [{name, hash}], remotes: [{name: 'origin/main', hash}] }. Returns { name, hash, remote } or null.
  function find(refs, base) {
    const r = refs || {}, name = String(base || '');
    if (!name) return null;
    const local = (r.branches || []).find(b => b.name === name);
    if (local) return { name, hash: local.hash, remote: false };
    const remote = (r.remotes || []).find(b => b.name === `origin/${name}`);
    return remote ? { name: remote.name, hash: remote.hash, remote: true } : null;
  }
  return { find };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BaseRef;
