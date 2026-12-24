# UG011: a control that leads to a save but says what it saves nowhere

Date: 2026-12-23

## What changed

- New finding UG011 (warning) in `renderer/ui-graph.js`, computed by the new pure module `renderer/ui-writes.js`: a control that leads towards a write while no field is filled or chosen on the way and no approved scenario clicks it. Message: "'Manual apply' leads to Save, but nothing says what it saves. Add fields, add a scenario, or remove it."
- It uses the same test, over the same paths, as the Factory's plan-time check (UiRoutes.fs: UI_CONTROL_STAGES_NO_DATA), so a designer hears it while designing instead of after a build stops.
- It shows in the Mockups view note and the `edit_mockup` result, and (new) on registry screens, and never blocks. `analyse` and `notes` take `{overlays, scenarios}`.
- `renderer/index.html` loads `ui-writes.js` before `ui-graph.js`.
- The neutral `fixtures/scenario-registry` orders grid now warns about its popup's "Manual apply" (a true positive: it stages a change with no field); `test/ui-overlay.test.js` expects it.

## Where a registry screen shows it

- New pure module `renderer/ui-screen-notes.js` (`UiScreenNotes`): resolves a screen to its page (a popup to its host; a page to its popups and the registry's scenarios in memory) and returns the warnings that concern the opened screen. All UG warnings now reach registry screens, not only UG011.
- Design sidebar UI list (under each screen, next to Approve and bind, which stays enabled), the Approve and bind confirm, the change review's "Screen advice" row (touched screens only), `read_ui_spec` and `mint_ui_spec`.
- Mockups view: unchanged (one draft is one spec; there is no drafted set with popups to pass).

## Not changed

- The handover (`ui.json`, `paths`) and the gate are untouched. Path choice for a write stays with the Factory.

## Tests

`test/ui-screen-notes.test.js` (popup, page, touched filter, scenarios, draft) and one assertion in `e2e/study-scenarios.spec.js`. `test/ui-writes.test.js` (ported cases of the Factory's UiRoutesTests, silent controls, the fixture, where it shows).
