# Screen spec shape is published where the agent looks (D3)

Date: 2026-12-29

## What changed
- `docs/ui-screen-spec.example.json`: a full valid spec (sub-slot `header.actions`, props vs bind, locators including the `grid` role, data with sources and samples, ready / loading / empty / error states with one initial, event and click transitions). `test/ui-spec-example.test.js` checks it against the schema, the spec checker, the state graph and a mint.
- `read_ui_spec_schema` (agent read tool, in the compose and ui read sets): returns the schema, the example, the locator roles, the data shapes and the rules the checker adds. `mint_ui_spec` and `edit_mockup` descriptions point to it, and so does the compose-screen skill. `scripts/gen-ui-schemas.js` now also bundles the example into `renderer/ui-schemas.js`.
- A rejected mint lists every failing clause at once, each with its rule (the schema's description for that field). A wrong screen name or status is listed together with the spec clauses; an unknown template or a missing pack no longer hides the state-graph and catalogue clauses. `edit_mockup` drafts list all schema clauses too (up to 40) with their rules.
- `grid` is an accepted locator role (spec locators, transitions and acceptance share one list, `Core.LOCATOR_ROLES`). A refused transition role now says which roles to use.
- States: a loading or error state reached from the initial state by a data event is accepted (the example does it, a test holds it). A state with no way in is still refused, now with a ready-to-paste transition (for example `{"from":"ready","to":"loading","on":{"event":"data requested"}}`).

## Decisions
- A new tool rather than a change to `read_ui_pack`, because callers parse that reply as the pack.
- On current main the checker already accepted loading/error reached by an event from the initial state (reachability ignores the action kind); what the work run hit was a spec with no way into those states. The refusal stays and now gives the transition to add.
