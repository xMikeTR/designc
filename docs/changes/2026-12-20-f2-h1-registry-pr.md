# 20 Dec 2026: send off opens a registry PR (F2 H1)

Plan: `AgenticHarnessSystems/plans/f2-design-merge.md`, decision 1 (registry main = as built).

- Send off no longer merges the change branch into main. It freezes the handover, commits, pushes `change/<id>` and opens a PR into the base (or finds the active one and reports it updated). The branch stays.
- Azure DevOps remote: `az repos pr list` then `az repos pr create` (`registry-pr.js`). GitHub remote: `gh pr list` / `gh pr create`. No remote, or any other host: refused with a message. Signed in as the operator (`az login`); no token is stored.
- `change_sent` now records `pr` (url) and `commit` (the pushed head). `merge_commit` stays valid on old rows.
- The `change_sent` ledger line is committed on the branch but not pushed, so the PR keeps showing the commit that was sent; the next send carries it.
- Set up this folder has a "Sending a change off" check (az installed, signed in, azure-devops extension).
- Not done here: contract re-pin (slice C), Windows `az.cmd` (execFile cannot run a .cmd without a shell).
