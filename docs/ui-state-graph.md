# Screen state graph: checks, XState machine, test paths

Every screen spec has `states` (one marked `initial`) and `transitions`. `renderer/ui-graph.js` (global `UiStateGraph`, pure, no dependencies) reads that graph and gives you three things: findings, an XState machine, and test paths. The Code map's UI level is a different module (`renderer/uigraph.js`, `UiGraph`).

## Findings

`UiStateGraph.analyse(spec)` returns `{findings, summary}`. A finding is `{code, level, states, message, fix}`. They are advice. Nothing blocks on them.

| Code | Level | Meaning |
|---|---|---|
| UG001 | error | No initial state, or more than one. |
| UG002 | error | A transition names a `from` or `to` state the spec does not define. |
| UG003 | error | A state cannot be reached from the initial state. |
| UG004 | warning | A dead end that is a real problem: a state with `pending` data and no way out (the user waits forever), or a state with `failed` or `error` and no way out (no retry, no back). |
| UG005 | warning | The screen loads data (some state has `pending`) but no state has `failed` or `error`. What does the user see when the request fails? |
| UG006 | warning | A loading state can move on, but no state reachable from it has that data present (not pending, not failed there). |
| UG007 | warning | A `click`, `fill` or `select` transition uses a role and name that no placement in `slots` has as its `locator`. |
| UG008 | warning | In one state the same trigger leads to two different states. |
| UG009 | warning | A failure state whose only transitions loop back to itself. |

UG001 to UG003 repeat what the schema checks in `renderer/ui.js` already refuse. They are in the list so the module stands alone. The Mockups view and `edit_mockup` show only the warnings.

What is a dead end? A state with no outgoing transition is fine when it is a resting state, such as `ready`, `empty` or `none-escalated`. The spec's own signals decide: `pending` means loading, so it must lead somewhere; `failed` or `error` means a failure, so the user needs a way out. No other state is flagged for lacking exits.

## Where you see it

- Mockups view: a "State graph" note under the preview header, from `Mockup.render(...).graphNotes`.
- `edit_mockup` (agent): the result text carries "State graph advice: ...", from `Mockup.checkDraft(...).notes`.
- Handover: see below.

## XState machine

`UiStateGraph.toXState(spec)` returns a plain JSON machine config in the XState v5 shape (`id`, `initial`, `states`, each state with `on: {EVENT: 'target'}` and `meta`). designc does not depend on xstate. The shape follows https://stately.ai/docs/machines and https://stately.ai/docs/states.

Event names come from the trigger. `{event: 'data arrives'}` gives `DATA_ARRIVES`. `{click: {role: 'button', name: 'Refresh status'}}` gives `CLICK_REFRESH_STATUS`. If one state would get the same name twice for different triggers or targets, later ones get `_2`, `_3`. Each state's `meta` holds `description`, `pending`, `failed`, `error` as the spec has them, and `events`: `EVENT -> {to, on}`, where `on` is the spec's own trigger, so a test or agent can go from an event back to its locator.

Transitions that name an unknown state are left out. Resting states are not marked `type: 'final'`, because a final state stops the machine.

## Test paths

`UiStateGraph.paths(spec, {cover})` returns `[{steps: [{from, event, on, to}], target}]`. Breadth first from the initial state, in spec order, so the same spec always gives the same list.

- `cover: 'states'`: the shortest path to each reachable state. The first is the initial state with no steps.
- `cover: 'transitions'` (default): those, then for every transition they did not take, the shortest path to its source followed by it. Every reachable state and transition is on at least one path.

This is what `getShortestPaths` of `@xstate/graph` gives, without the dependency.

## In the handover

Each screen in `ui.json` (schema `docs/handover-ui.schema.json`) has two optional fields: `machine` (the XState config) and `paths` (transition cover). Older handovers lack them, so a consumer must treat them as optional. They are derived from the frozen spec copy, so they cannot disagree with it. They hold no holdout data.

How the Factory can use them:

1. Implement the screen with `useMachine(createMachine(machine))` from `@xstate/react`, so the code's states and events are the spec's. Wire each event to the control named in `machine.states[state].meta.events[EVENT].on`.
2. Generate one Playwright test per entry of `paths`. For each step, act on `step.on`: `click` and `fill` and `select` carry a `{role, name}` locator (`page.getByRole(role, {name})`); an `{event: ...}` trigger is not a user action, so the test stubs the request (data arrives, request fails) to cause it. After each step assert the state is `step.to`, for example through the state shown on screen. The last step's `to` is `target`.

## Mermaid

`UiStateGraph.mermaid(spec)` returns `stateDiagram-v2` text, with state names aliased so any name draws. It is exported for docs and previews. No view draws it yet.
