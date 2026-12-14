# Token problems show up where they belong (UI pack)

Date: 2026-12-14

A token prop naming a missing group passed in the `kind: ui` registry and failed only at Pin, with a message that blamed the pack although the missing `design-tokens/tokens.json` was the project's.

- Gate: in a `kind: ui` registry, `Core.gate` takes `uiLibrary` ({components, templates}, null elsewhere) and `Ui.libraryClauses` runs `readPack` over it against that registry's own tokens file. Problems are `ui` clauses with real paths (`ui/components/X.json ...`; a missing tokens file is reported as `ui/components: ...`, not `ui/pack`). No pack files, no clause. App (`loadRegistry`) and headless (`GateInputs.assemble`, `gateInputs.uiLibrary`) agree; project registries are unchanged.
- `mint_ui_component`: `Ui.catalogueTokens` refuses before the card when the registry's tokens file lacks the group or does not parse (names the group and the available ones); with no file the card and result say the file is still needed.
- Pin: `Ui.pinTokens` separates a broken pack ("fix it there") from the project's tokens. No project file plus a satisfying file in the pack registry: the confirm adds a line and OK copies it (via `host.registryRead`, which already reads any path inside a listed registry; no main-process change). A project file short of a group is never overwritten or merged. Neither has a file: the pack registry needs one. A pack with no token props pins as before.
- `Ui.readPack` takes an optional third argument (where a missing tokens file is reported).
- Tests: `test/ui-pack-tokens.test.js`; e2e Pin copies the tokens file.
- Docs: docs/ui-contract.md, README.md, AGENTS.md.
