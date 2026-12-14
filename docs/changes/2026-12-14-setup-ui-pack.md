# Attach a UI pack from Set up

Date: 2026-12-14

A project had to list its UI pack folder under `registries` in designc.json by hand.

- Set up this folder has a **UI pack** section (design folders only): one folder field with Choose folder, and a name (default `ui-pack`). A listed registry that already points at a UI pack is shown with its existing key (read-only name, since a pin records it); several listed packs are several rows.
- `Setup.uiPackRows`, `Setup.validate` and `Setup.merge` (renderer/setup.js) hold the rules: only `registries.<name>` changes; other registries and keys are kept; clearing removes that key and an emptied `registries`; a name used by a different registry is refused; an unchanged row is left byte for byte.
- main.js: `uipack:choose` (folder dialog, answers a path through `relativeFolder`) and `uipack:check` (`uiPackProblem`: needs ui/components or ui/templates, or designc.json kind ui; the inner `ui` folder is told to pick its parent). Both in paths.js and testable for win32. Nothing is written but designc.json, through the existing write.
- After save, `reloadAll` reruns `loadUi`, so the Design sidebar offers Pin with no reopen.
- The Pin toasts now point to Set up this folder, UI pack (with a Set up button). The screen-spec step **Set up a UI pack** now asks first: Attach an existing pack folder (opens Set up at the section) or Create one (leaves this project, the old confirm); the label lost its "(leaves this project)".
- A listed registry whose folder is missing or not a pack is still a row when it is the registry of the latest pin or is named `ui-pack` (`Setup.uiPackKeys`), with the reason beside it, so the Pin message leads to a row to fix. Other broken registries stay out (they may be study or domain ones).
- Tests: `test/setup-ui-pack.test.js`; three e2e journeys in e2e/journeys.spec.js.
- Docs: README.md, docs/ui-contract.md.
