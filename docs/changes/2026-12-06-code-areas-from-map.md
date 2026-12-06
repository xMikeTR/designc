# Code areas from the code map

Date: 2026-12-06

Suggest code areas now works on a codebase that already has a code map, not only on a new project. It derives areas deterministically from `asbuilt/facts.json` and the model; no agent and no source reading.

Touched:
- `renderer/core-areas.js` (new, pure, dual-loaded after `core-levels.js`): `Core.suggestAreasFromFacts(model, facts, opts)` returns `{areas, shared, unmatched, noOwner, skipped}` and never throws; `Core.applyAreas(text, rows)` writes ticked rows with `insertInBlock` and refuses a result with new DC000 or DC009 findings.
- `renderer/core-levels.js`: exports `insertInBlock`. `renderer/core-drift.js`: exports its name matching as `Core.matchKey`.
- `renderer/app.js`: `codeAreasButton` appears whenever a code map exists and an element lacks `d.code`; `suggestCodeAreas` routes to the one approval card (`askCodeAreas`) when facts exist, and keeps `Core.suggestCodeAreas` for no facts. `renderer/codemapview.js`: the Code areas section carries the button too. `renderer/styles.css`, `renderer/index.html`, `renderer/core.js` (load order).
- Tests: `test/code-areas-from-map.test.js` (+ `test/fixtures/areas-facts.js`, made-up .NET-style and two-repo JS-style facts), the property test, and an e2e journey (also listed in `test/e2e-guard.test.js`).
- Docs: README "Suggest code areas", AGENTS.md, ARCHITECTURE.md.

Decisions:
- No new modelling syntax and no new term. `d.repo` is written only when the registry has `repos` and the element has none.
- Not done: the optional leftovers-to-agent step (`map_code_areas`).
- DC009 compares patterns, not repos, so areas that clash across repos are left out and said so, rather than offered and failing the gate.
- Shared files: choose an owner on the card; a separate area for shared code would need a new element, so it is not offered.
- Generated acceptance specs (`tests/acceptance/**`) are never claimed.
