# E2E tests wait for the state they read

Date: 2026-12-24

Five e2e tests read files, git state or ledger lines straight after a UI step, so they failed when the machine was busy. Each read now sits in `expect.poll` on the condition itself (same global timeouts, same assertions, no sleeps).

Touched: `e2e/change.spec.js` (blockers, review ledger line, divergence line, `rev-parse`), `e2e/mockups.spec.js` (the planned pack entry exists on `change/bordereaux` before `git show`), `e2e/requirements.spec.js` (work file evidence, `bugImport`, the moved line), `e2e/send-off.spec.js` (PR create count, handover id, handovers folder, commit comparisons).

No app code changed. One observation: the status label `change/bordereaux` shows before the branch commit holds the pack file, so a test (or a person) can see the branch a moment before its commit exists.

Not changed: `send-off.spec.js` "the design merges while the code is not built" waits 60 s for "Sent:" after Send off and fails under heavy CPU load on unmodified code too. That is slowness of the send itself, not a read before a wait.
