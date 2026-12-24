# Acceptance checks: which UI cases have a check of their own

A generated acceptance test used to be one `toBeVisible()` per locator a case names in `uses`. A case with no `uses`, or whose `uses` name only locators the file does not declare, produced a test with no assertion that passed before anything was built.

The shared test fixture fails a test on console errors, failed API calls and serious accessibility violations. That proves the page runs clean. It does not prove the criterion.

## What designc does now

One function decides whether a case has a check of its own: `AcceptanceChecks.ownUses` in `renderer/acceptance-checks.js` (the `uses` that are declared locators). The generator, the handover data and the screen all use it.

| Case | Generated test |
| --- | --- |
| at least one declared locator in `uses` | `test(...)` with one assertion per declared locator |
| none | `test.fixme(...)` with a comment saying why. Playwright reports it as skipped, never as passed. The whole test is skipped, shared fixture included, so nothing in it runs |

Holdout cases follow the same rule (`holdout-spec`). Nothing about a holdout case is shown anywhere it was not shown before. Criteria not verified by `ui` are out of scope. A `ux` block's tests belong to `ux`, never to a case.

## Before Send off

The Send off pane of a change lists, in plain words, one line per criterion with a case that has no check:

    AC-ORD-1: 'ready', 'loading', 'empty' and 'error' have no check yet, so nothing proves them.

"Draft the missing checks" starts the agent drafting locators and `uses` for exactly those cases, through `mint_acceptance` with `criterion`. The person approves the card; nobody edits YAML. The draft is refused unless every named case ends with at least one declared locator (`AcceptanceDraft.problems`, `requireUses`) and it never changes a case that already has a check or redefines an existing locator. The file is rewritten by the YAML writer, so comments in it are lost (the card says so).

It is advice only. It adds no Send off blocker and no gate clause. A criterion that is still a TODO keeps the existing TODO block and gets no second message.

Agents see the same lines as `acceptance_without_checks` in `get_gate` (app and headless MCP).

## Handover data

When any UI criterion has a spec, `handover.yaml` carries `acceptance_checks: "acceptance-checks.json"` and the frozen file holds (schema `docs/handover-acceptance-checks.schema.json`, example `docs/handover-acceptance-checks.example.json`):

- `criteria[]`: `criterion`, `spec` (path of the generated spec) and `cases[]` with `state`, `test` (the exact test title) and `assertions` (0 means not written).

The file is derived, so it is in the manifest and does not change the handover id. Older handovers have no key: a consumer treats that as unknown, not as zero.

## For the Factory

- Join its results of `tests/acceptance/**.spec.ts` to this file by `spec` and `test`.
- `assertions: 0` is a `test.fixme`: report "not written". Do not count a skipped test as passed.
