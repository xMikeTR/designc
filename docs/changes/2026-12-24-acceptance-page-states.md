# Acceptance cases open the page in their state

Date: 2026-12-24

A generated acceptance case now puts the page in its state (ready, loading, empty, error) from the approved screen spec before it opens the page, and fills simple checks from that spec.

- `renderer/acceptance-states.js` (new, pure): joins criterion to screen spec, reads the spec's states (`Mockup.dataFor`), builds the routes, the user-step-only note and the derived checks, and holds the fixture pieces.
- `renderer/core-handover.js`: `acceptanceSpecs` and `holdoutSpec` take `screens`; a spec with set-up cases gets a `SETUP` table and a `beforeEach`; `tests/acceptance/fixture.ts` gains `setUp` and the declared-failure rule only when a spec uses them. Output with no screen specs is unchanged.
- `renderer/acceptance-checks.js`: derived assertions count in `assertions`, Send off and `get_gate`; `acceptance-checks.json` keeps its schema and shape.
- `renderer/acceptance-checks-agent.js`, `renderer/changeview.js`, `renderer/agent.js`, `renderer/app.js`, `renderer/index.html`, `renderer/mockup.js` (exports `dataFor`), `headless/index.js`: pass the screen specs through; the draft prompt says the state is set up.
- Docs: `docs/acceptance-checks.md`.
- Tests: `test/acceptance-states.test.js`, `test/acceptance-states-run.test.js` (generated specs run in Chromium against a neutral page), `test/helpers/acceptance-states-fixtures.js`.
