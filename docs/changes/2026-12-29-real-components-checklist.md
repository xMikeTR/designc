# One Real components checklist (U2, U3)

Date: 2026-12-29

- The Mockups first-run checklist and the Set up real components wizard are one page: nine ordered rows (UI pack, Preview kit, Dev server address, Cross-origin access, Component map, Theme tokens, Check it, Code map screens, Start a mockup). Each row shows its state, one fix button, and, when blocked, the row it waits on.
- The sidebar buttons, the toolbar button and the empty Mockups view all open it. Back to mockups shows only when mockups exist.
- A missing preview kit is the second row, with the Add button from the Factory kit row. Nothing runs or is written until a button is pressed.
- Pure state logic: `MockupSetup.checklist(facts)` in `renderer/mockup-setup.js` (replaces the old four-row checklist). View: `renderer/mockupsetupview.js`.
