# A TODO acceptance criterion blocks the freeze

Date: 2026-12-12

An acceptance criterion still left as the TODO template used to pass the gate (the fields were non-empty). It now blocks the work items that carry its requirement, so that a real check gets written.

- The rule is `Ui.unfinished` (renderer/ui.js, moved from `Flow.unfinished`, which now calls it): a value that is or starts with `TODO`; a partly filled criterion counts. Flow, gaps and the next step use the same function.
- `Core.gate` adds one `scopedOnly` entry per such criterion: `{kind: 'acceptance', requirement, todo: true, criterion, path?, text: '<id> is still a TODO: write what must be true and how it is checked'}`. Never in `clauses`, so the project-wide gate is unchanged. A work item sees one entry per criterion: while it is a TODO, `Core.scopedGate` keeps this entry and holds back the item's other errors about the same criterion (clauses carry `criterion`) until it is filled in. A requirement whose only criterion is a TODO gets this error and not "has no acceptance criteria".
- `Core.scopedGate` drops it when `settled` (an item already frozen or done); `freezePrepare` judges it again for a new freeze, through the same `needScreen`/`strict` path U2 built for `ui.required`.
- Test scenarios and other records are not touched.
