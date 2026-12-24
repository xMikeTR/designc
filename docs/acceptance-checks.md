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

## Page states

A case names a page state (`ready`, `loading`, `empty`, `error`). When the criterion's element has exactly one bound screen spec (`ui/specs/<screen>.json`, the one whose `component` is that element, not a popup) and the state is in it, the generated spec puts the page in that state before `page.goto`. Logic is `renderer/acceptance-states.js`. It reads the spec the way the preview does (`Mockup.dataFor`; the kit's `handlersFor` has the same precedence), one Playwright `page.route` per `data.<key>.source` ("GET /api/orders"), matching method and path (`:param` and `*` in the path, any query):

| State in the screen spec | The route |
| --- | --- |
| `pending` | never answered (released at teardown) |
| `failed` | 500 with `{"error": <state error text>}` |
| `data` for the key, else the key's `sample` | 200 with that JSON |

`ready` uses the spec's own `sample` too, so a ready case no longer depends on what the dev server returns. A key with neither state data nor a sample is not routed: nothing is guessed.

States only the user reaches (every way in needs a click, fill or select, or the state is `unsaved`: staging, saving, a failed save) are not set up. The case opens the page as it is and its comment says so. With no screen spec, an ambiguous one, or a state the spec lacks, the output is exactly what it was.

The shared fixture accepts only what a case set up: a 500 from that method and URL, and the browser's one console line for it. Every other console error and every other 4xx/5xx still fails the test. It carries this only when some spec in the handover uses page states.

### Checks derived from the screen spec

Without a model, from what the spec says must be visible, as visible text (never CSS):

- `ready`: the first value of up to three sample rows (exact text).
- `error`: the state's error text.
- `loading`, `empty`: none. The screen spec has no field for an empty text or a loading indicator, so the case stays "not written" unless it has its own `uses`.

A check can fail: the other states do not give the page that data (the route is a 500, empty or never answered), and text that also appears elsewhere in the spec (labels, titles, other states' texts, or any data text in a non-ready state) is dropped instead of asserted.

Derived checks live only in the generated spec, never in the acceptance YAML: that file belongs to the user. They count in `assertions` of `acceptance-checks.json` (schema and shape unchanged, test titles still `state` / `state (n)`), in Send off and in `get_gate`. "Draft the missing checks" still writes YAML, through the approval card, and its prompt now tells the agent which state the test sets up and what each source returns.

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
