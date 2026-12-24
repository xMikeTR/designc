# Acceptance cases open the page in their state

Date: 2026-12-24

A generated acceptance case puts the page in its state (ready, loading, empty, error) from the approved screen spec before it opens the page, and takes its checks from the accessibility tree of the approved preview of that state.

- `renderer/acceptance-states.js` (new, pure): joins criterion to screen spec, reads the spec's states (`Mockup.dataFor`), builds the routes, the user-step-only note, and holds the pieces of `page-state.ts`. Routes match method and path on any host unless the source names one; answers carry cross-origin headers and the preflight is answered; a route the page never called is reported when the case fails anyway.
- `renderer/acceptance-trees.js` (new, pure): reads `ui/previews/<screen>/<state>.aria.yml` strictly, uses a tree only when the screen's previews are approved for the current spec (`Ui.approvalCurrent`, now exported) and the bytes are the approved ones, and picks up to three things one state shows that the other set-up states do not. Sample values are no longer a source of checks.
- `renderer/core-handover.js`: `acceptanceSpecs` and `holdoutSpec` take `screens` and `trees`. `tests/acceptance/fixture.ts` is always the same bytes; specs with set-up cases import `../page-state`, a second constant file added only when some case is set up.
- `renderer/acceptance-checks.js`, `renderer/acceptance-checks-agent.js`, `renderer/changeview.js`, `renderer/agent.js`: derived assertions count in `assertions`, Send off and `get_gate`; the reason a case has none (for loading: add a visible or labelled indicator to the design) is shown where the case is listed. `acceptance-checks.json` keeps its schema and shape.
- `renderer/app.js` (in place, same line count), `renderer/index.html`, `renderer/mockup.js` (exports `dataFor`), `headless/index.js`: read and pass the trees.
- A holdout spec with a page state is self-contained (the fixture is in the spec), so it runs where the checkout has no `page-state.ts`. The tree reader accepts Playwright's single-quoted node keys.
- Separate fix, own commit: `renderer/sidebar-press.js`. A file-watcher reload redraws the sidebar between mouse down and up, which lost the click on a sidebar button (no action, no message). The pressed button is remembered and, if replaced, the same button of the new drawing is clicked, but only when the mouse is released on it (dragging off it cancels, as a normal button does). Test: `e2e/sidebar-press.spec.js`.
- Docs: `docs/acceptance-checks.md`.
- Tests: `test/acceptance-states.test.js`, `test/acceptance-states-run.test.js` (generated specs run in Chromium against a neutral page: shell around the page, split text, hidden id, API on another port, a base URL that differs), `test/helpers/acceptance-states-fixtures.js`.
