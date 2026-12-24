# Send off: resend after a stopped build, and a clone with no local main

Date: 2026-12-24

- Open questions raised by a stopped, earlier build of a different design no longer block Send off or the freeze. "Different design" compares what the handover carries: the file list of the earlier `handover.yaml` (from git) against the one a freeze would write now, design inputs only (generated files and the id, created, by and revision lines are ignored). Same, or unreadable, keeps blocking. They are listed in the Send off pane as the earlier build's. Rule: `EarlierQuestions` in `renderer/earlier-questions.js`; reads: `renderer/earlier-inputs.js`. Ledger history is untouched.
- The Factory section says in one line why Approve on PR is not offered.
- The base branch resolves to the local branch, else `origin/<base>` (`git.resolveBase`, `BaseRef.find`). `git.refs` now also returns `remotes` (additive). Nothing creates a branch.
- Handover output is unchanged.
- Not changed: designc generates no Vite config (only spec files and `tests/acceptance/fixture.ts`), so `optimizeDeps` is not a designc change.

See `docs/send-off-resend.md`.
