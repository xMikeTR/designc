# Acceptance cases with no check are shown, not passed

Date: 2026-12-24

A UI acceptance case that names no declared locator in `uses` no longer generates a passing empty test.

- `renderer/acceptance-checks.js` (new): the one decision "has its own check", the report, the handover data and the drafting of missing checks.
- `renderer/core-handover.js`: such a case is `test.fixme` with a reason (also in `holdout-spec`); `acceptanceSpecs` returns `checks`; `handoverPlan` adds the derived `acceptance-checks.json` and the `acceptance_checks` key. The handover id is unchanged.
- `renderer/changeview.js`, `renderer/acceptance-checks-agent.js` (new), `renderer/agent.js`, `headless/index.js`: a line per criterion in Send off with one click to draft the missing checks (approved as a card); `get_gate` gains `acceptance_without_checks`; `mint_acceptance` takes `criterion` plus `cases[].test`.
- `renderer/acceptance-draft.js`: `problems` takes `requireUses`.
- Docs: `docs/acceptance-checks.md`, `docs/handover-acceptance-checks.schema.json` and `.example.json`.
- Tests re-pinned because a case with no check is now `test.fixme`: `test/handover-ui.test.js`, `test/holdout-spec.test.js`, `test/acceptance-specs.test.js`, `test/mcp-headless.test.js` (new get_gate field). New: `test/acceptance-checks.test.js`, `e2e/acceptance-checks.spec.js` (mock agent script `checks`).
- Not a gate clause and not a Send off blocker, so the Python mirror of the gate clauses is unchanged.
