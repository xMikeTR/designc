# Test scenarios can state what the screen shows

Date: 2026-12-24

## What changed

- New steps `see {role, name}` (with optional `contains` / `lacks`) and `gone {role, name}`, at any position in `steps`. `{column}` placeholders work in them.
- `effect` is optional when the scenario has a `see` or `gone`. The scenario then proves only what the screen shows.
- A negative check (`gone`, `see` with `lacks`) needs an earlier `see` after the last action, so it cannot pass before the page has updated. The validation error says what to add.
- The generated test checks each with a retrying assertion whose message starts `<id> example <n>: shows: <sentence>`. Scenarios without show steps generate the same file as before.
- `mint_test_scenarios`, the scenario skill and the draft prompts tell the agent to add a show check when the page sentence states something visible, and a check that the rest is unchanged when it limits what is affected. The mint card lists the steps as plain sentences and warns about a fixed name the spec never mentions.
- `scenarios.json`: `operation` is absent for a no-effect scenario. The Factory must read this before a designc freezes one.
