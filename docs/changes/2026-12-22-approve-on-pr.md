# Approve on PR

Date: 2026-12-22

## What changed

- `registry-pr.js`: `inspect` and `approve` (plus `approvalLine`, `approves`, `repoKey`, `prNumber`). `inspect` reads the PR through `gh` or `az` and hands out a one-use token; `approve` reads the PR again and posts only if it is still open, at the commit the person saw, at the commit designc sent, and not already approved by them. GitHub: `gh pr comment <pr> --body "/approve <12 chars> <reason>"`. Azure DevOps: `az repos pr set-vote --vote approve`, then a thread comment with the same line (the Factory reads the branch policy there, not a comment).
- `main.js`, `preload.js`: `registrypr:inspect`, `registrypr:approve`, `host.registryPrInspect`, `host.registryPrApprove`. Gated on a trusted folder. No CLI command, agent tool, MCP tool or headless path names them (`test/approve-pr.test.js` checks the file list).
- `renderer/changeview.js`: the **Approve on PR** button on the Factory row (awaiting and checkpoint) and the confirm dialog. The registry PR description now says approve only, do not merge, complete or set auto-merge; the Factory merges after the build.
- `renderer/styles.css`: the Design view's review and Factory rows were clamped to two lines (`.item .l2`, `-webkit-line-clamp: 2; overflow: hidden`), which cut off **Approve the design** (and the Factory row's buttons) when the text above them ran long. `.item[data-pm] .l2` is no longer clamped.
- No new ledger event, setting, wizard step or doctor line. The PR comment or vote is the record.

## Limits

- An already-open PR keeps its old description; only a PR opened after this change carries the new wording.
- Azure DevOps and GitHub paths are tested against fakes only.
- designc cannot see the Factory's approver list, so a person not on it can post an approval the Factory then ignores.
