# Send off: resend after a stopped build, and a clone with no local main

Date: 2026-12-24

- Open questions raised by a stopped, earlier build of a different design revision no longer block Send off or the freeze. They are listed in the Send off pane as the earlier build's. Rule: `EarlierQuestions` in `renderer/earlier-questions.js`. Ledger history is untouched.
- The Factory section says in one line why Approve on PR is not offered.
- The base branch resolves to the local branch, else `origin/<base>` (`git.resolveBase`, `BaseRef.find`). `git.refs` now also returns `remotes` (additive). Nothing creates a branch.
- Handover output is unchanged.
- Not changed: designc generates no Vite config (only spec files and `tests/acceptance/fixture.ts`), so `optimizeDeps` is not a designc change.

See `docs/send-off-resend.md`.
