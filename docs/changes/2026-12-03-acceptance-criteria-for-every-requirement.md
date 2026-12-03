# Acceptance criteria for every requirement

Date: 2026-12-03

Behaviour-first session BF1 (plans/behaviour-first.md). Acceptance criteria no longer need a UI.

## Shape (`acceptance/*.yaml`)

- `verified_by`: a list drawn from `ui | api | event | p`. Absent means `[ui]`, so an existing file gives exactly the clauses it gave before (pinned by a test with the old clause texts).
- `element` is required only when `verified_by` includes `ui`; optional otherwise, but must resolve if given.
- `states`, `locators`, `ux`, and the case `state` with its UI-state rules apply only when `ui` is in `verified_by`. A file listing `ui` among other values is judged by the UI rules as a whole.
- A non-UI case needs `given` and `then`; `when` is optional. At least one case.
- `terms`: optional list of strings (domain-pack names). Bad `verified_by` or `terms` values get a clause. Clauses for non-UI criteria carry `requirement`, so a scoped gate keeps them only for that requirement.

## Missing criteria (Decision 1)

- A requirement with no criteria of any kind yields `{kind: 'acceptance', requirement, text: '<id> has no acceptance criteria'}` in a new gate field, `scopedOnly` (always present). It is not in `clauses`, so the project-wide gate and its verdict hash do not change.
- `Core.scopedGate` appends the `scopedOnly` entries of the item's requirements to its blocking clauses: freezing such a work item is blocked. The Design gate panel lists them as non-blocking findings.

## Terms (Decision 3)

With domain packs loaded, a `terms` entry that matches no aggregate, value object or event (bare or `pack/Name`) is a note in `gate().notes`, never a clause. `notes` is now returned at every gate return point (`[]` when empty). Linking terms in the UI is BF2.

## Tool, handover, flow

- `mint_acceptance` takes `verified_by` (default `[ui]`) and `terms`; `element` and states are required only for `ui`. A non-UI id is `slugId("<requirement> <first case then>")`. `verified_by` is written only when it is not exactly `[ui]`, so UI output is unchanged.
- Handover: an item keeps every criterion of its requirements (one with an element still needs it in scope; one without is always kept). `Core.acceptanceSpecs` makes specs only for `ui` criteria. Non-UI criteria are copied into `acceptance/` as they are. The new handover schema is BF4.
- Flow: the `specified` step is never skipped. It is done when a criterion exists and the UI question is not `maybe`; the Draft acceptance criteria prompt now asks for non-UI criteria where there is no screen. Position of the step unchanged (BF2 reorders).
- Python mirror: `python/designc` only loads `acceptance/` and never validates its shape, so there is nothing to mirror. The headless `check --item` uses the same `Core`.

## Files

`renderer/core.js`, `renderer/core-handover.js`, `renderer/flow.js`, `renderer/agent.js`, `renderer/app.js`, tests (`acceptance`, `acceptance-specs`, `flow`, `domain-gate`, `ui-gate`, `scoped-gate-headless`), README, guide, ARCHITECTURE row.
