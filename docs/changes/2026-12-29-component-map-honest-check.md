# Component map from the library, and an honest check

Date: 2026-12-29

The "Component map" row no longer only puts a request in the agent box, and "Check it" no longer stops at the HTTP check.

- Map: `MockupSetup.libraryChoices`, `exportNames`, `matchNames`, `registryDraft`, `registryAdd`, `registryKeys` (pure, `renderer/mockup-setup.js`) and `MockupSetupIo.libraryExports` (reads the library's entry and `export *` chain; IPC `mockupsetup:library`). The draft is a diff card; an existing registry is extended. The agent is asked only about names no export matched. The code map is a hint, not a source of imports.
- Check: `MockupSetup.checkReport` lists every reason with the row to fix; the view mounts the first mockup in a hidden sandboxed frame through the existing relay (`Mockup.previewSession`). The kit does not report per-component failures today; an optional `failed` list on `mockup-rendered` is read when present, and a missing answer is reported as "did not confirm the draw".
- Ledger: new human-only kind `components_step` {step, seconds, outcome, app?}. `python/designc/ledger_schema.json` is regenerated.
- Tests: `test/component-map.test.js`, `e2e/mockup-component-map.spec.js`; `e2e/mockup-setup.spec.js` now writes a registry before Check it.
