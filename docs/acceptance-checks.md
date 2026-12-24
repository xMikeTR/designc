# Acceptance checks: which UI cases have a check of their own

A generated acceptance test used to be one `toBeVisible()` per locator a case names in `uses`. A case with no `uses`, or whose `uses` name only locators the file does not declare, produced a test with no assertion that passed before anything was built.

The shared test fixture fails a test on console errors, failed API calls and serious accessibility violations. That proves the page runs clean. It does not prove the criterion.

## What designc does now

One function decides whether a case has a check of its own: `AcceptanceChecks.ownUses` in `renderer/acceptance-checks.js` (the `uses` that are declared locators). The generator, the handover data and the screen all use it.

| Case | Generated test |
| --- | --- |
| at least one declared locator in `uses` | `test(...)` with one assertion per declared locator |
| none | `test.fixme(...)` with a comment saying why. Playwright reports it as skipped, never as passed. The whole test is skipped, shared fixture included, so nothing in it runs |

Holdout cases follow the same rule (`holdout-spec`). The Factory writes only that one spec into a checkout, so a holdout case that has a page state to set up carries the page-state fixture inside the spec (the same text as `page-state.ts`, with the handover's `ux.consoleAllow`, no exports) and imports nothing from a file that the handover may not have. A holdout case with nothing to set up is unchanged. Nothing about a holdout case is shown anywhere it was not shown before. Criteria not verified by `ui` are out of scope. A `ux` block's tests belong to `ux`, never to a case.

## Page states

A case names a page state (`ready`, `loading`, `empty`, `error`). When the criterion's element has exactly one bound screen spec (`ui/specs/<screen>.json`, the one whose `component` is that element, not a popup) and the state is in it, the generated spec puts the page in that state before `page.goto`. Logic is `renderer/acceptance-states.js`. It reads the spec the way the preview does (`Mockup.dataFor`; the kit's `handlersFor` has the same precedence), one Playwright `page.route` per `data.<key>.source` ("GET /api/orders"), matching method and path (`:param` and `*` in the path, any query):

| State in the screen spec | The route |
| --- | --- |
| `pending` | never answered (released at teardown) |
| `failed` | 500 with `{"error": <state error text>}` |
| `data` for the key, else the key's `sample` | 200 with that JSON |

`ready` uses the spec's own `sample` for the data the page is given, so a ready case no longer depends on what the dev server returns. A key with neither state data nor a sample is not routed: nothing is guessed.

The source matches on method and path, on any host, unless the source itself names one (`GET https://api.example/orders`). The page is opened at `DESIGNC_BASE_URL` and its APIs are often on another host or port, so nothing is taken from `baseURL`. A fulfilled answer carries the cross-origin headers and the browser's preflight (OPTIONS with the route's method) is answered, so a page on one port calling an API on another works.

States only the user reaches (every way in needs a click, fill or select, or the state is `unsaved`: staging, saving, a failed save) are not set up. The case opens the page as it is and its comment says so. With no screen spec, an ambiguous one, or a state the spec lacks, the output is exactly what it was.

### Two fixture files

`tests/acceptance/fixture.ts` is the same bytes whether or not a handover has page states (only `ux.consoleAllow` changes it), because the Factory refuses a repo that holds a different copy of a frozen file. The state support is a second file, `tests/acceptance/page-state.ts`, whose content is also constant (apart from `consoleAllow`). It is a complete alternative to `fixture.ts` (the same console, API and accessibility checks), plus `setUp`, the rule that excuses only the failure a case set up (a 500 from that method and URL, and the browser's one console line for it), and `expectText`. Specs with a set-up case import from `../page-state`; every other spec imports `../fixture`. Every other console error and every other 4xx/5xx still fails the test. A handover without set-up states has no `page-state.ts`.

If the set-up never took effect, the failure says so: when a case set up a route and the page never made a matching request, the case's failure gets the line "the page never called GET /api/orders, so the state could not be set up". It is added only when the case fails anyway; a passing case stays passing.

### Checks derived from the approved previews

A derived check comes from what a person approved, not from sample values (a value in the data need not be on the page). The source is the accessibility tree next to each approved picture, `ui/previews/<screen>/<state>.aria.yml`. A check is something the tree of this state shows that the tree of no other state shows, among the states the page could be opened in instead (the spec's set-up states). A named item (a row, button, heading, link and so on) becomes `getByRole(role, { name, exact: true })` visible; plain text becomes `expectText(page, text)`, which compares the page's visible text without spacing or case, so a line that the tree merged from several elements ("No orders yet Orders appear here when they are placed.") is found whatever elements it is split over and whatever app shell surrounds it. At most three checks per case, in tree order. The check can fail: if the page shows another state's content the distinct item is missing.

No check is derived, and the case stays unwritten (a `test.fixme`, or its own `uses` only) so the draft flow handles it, when:

- the screen's previews are not approved for the current spec (the latest approval after the latest render, the files on disk and the spec as approved: the same rule the gate uses), or a tree is not the approved bytes;
- a state involved has no tree, or a tree line cannot be read (the parser is strict);
- the state shows nothing the others do not. For `loading` the reason is spelled out where the missing check is listed (Send off, `get_gate`, the draft prompt, the generated spec): "the approved picture shows nothing readable while loading, so nothing can be checked; add a visible or labelled loading indicator to the design". "Nothing else is shown" is not counted as proof.

Derived checks live only in the generated spec, never in the acceptance YAML: that file belongs to the user. They count in `assertions` of `acceptance-checks.json` (schema and shape unchanged, test titles still `state` / `state (n)`), in Send off and in `get_gate`. "Draft the missing checks" still writes YAML, through the approval card, and its prompt tells the agent which state the test sets up and why no check could be taken from the approved picture.

## Before Send off

The Send off pane of a change lists, in plain words, one line per criterion with a case that has no check:

    AC-ORD-1: 'ready', 'loading', 'empty' and 'error' have no check yet, so nothing proves them.

"Draft the missing checks" starts the agent drafting locators and `uses` for exactly those cases, through `mint_acceptance` with `criterion`. The person approves the card; nobody edits YAML. The draft is refused unless every named case ends with at least one declared locator (`AcceptanceDraft.problems`, `requireUses`) and it never changes a case that already has a check or redefines an existing locator. The file is rewritten by the YAML writer, so comments in it are lost (the card says so).

A work item card shows the same lines (same report) for the criteria of its requirements.

It is advice only. It adds no Send off blocker and no gate clause. A criterion that is still a TODO keeps the existing TODO block and gets no second message.

Agents see the same lines as `acceptance_without_checks` in `get_gate` (app and headless MCP).

## Handover data

When any UI criterion has a spec, `handover.yaml` carries `acceptance_checks: "acceptance-checks.json"` and the frozen file holds (schema `docs/handover-acceptance-checks.schema.json`, example `docs/handover-acceptance-checks.example.json`):

- `criteria[]`: `criterion`, `spec` (path of the generated spec) and `cases[]` with `state`, `test` (the exact test title) and `assertions` (0 means not written).

The file is derived, so it is in the manifest and does not change the handover id. Older handovers have no key: a consumer treats that as unknown, not as zero.

## For the Factory

- Join its results of `tests/acceptance/**.spec.ts` to this file by `spec` and `test`.
- `assertions: 0` is a `test.fixme`: report "not written". Do not count a skipped test as passed.
- `tests/acceptance/page-state.ts` is a frozen file like `fixture.ts` (it is in the manifest's `specs` list, and the specs import it by relative path) but it is not a spec and holds no test.
- A repo that kept `page-state.ts` from an earlier handover and is given one without page states sees it as an added file under `tests/acceptance`, the same as a spec of a removed criterion.

The approved picture trees are read as Playwright writes them, including a node whose whole key is single-quoted because its name holds `: ` (for example `- 'row "A: b"':`, with `''` for an apostrophe). A tree with any other line that cannot be read gives no derived check for that screen.
