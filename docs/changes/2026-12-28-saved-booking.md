# Check saved booking rules and apply a passing revision

Date: 2026-12-28

`factory-session.js` validates the optional `validation.modelInput` in Factory's
session status. A bound pass requires the SHA-256 of the sampled model bytes.
`renderer/factory-session-view.js` displays the saved path, digest and message
in Build. Existing profiles keep their pinned digest handling.

`demo/live-booking` opens a disposable registry in the development worktree.
The check and the local sample use `binding.cjs` to compile the saved design
and evaluate the generated scenarios. Only explicit Apply of the latest
passing revision replaces the guard and clears simulated approvals.
The check remains advisory and writes no release evidence.
