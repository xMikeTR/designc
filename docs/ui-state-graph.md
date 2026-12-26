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
| UG005 | warning | Two cases. The screen loads data (some state has `pending`) but no state has `failed` or `error`: what does the user see when the request fails? And, one finding per data key whose `source` is a `GET`: no state lists the key in `pending`, or none lists it in `failed`, so the built page would show nothing while it loads or when it fails (an empty dropdown). See below. |
| UG006 | warning | A loading state can move on, but no state reachable from it has that data present (not pending, not failed there). |
| UG007 | warning | A `click`, `fill` or `select` transition uses a role and name that no placement in `slots` has as its `locator`. |
| UG008 | warning | In one state the same trigger leads to two different states. |
| UG009 | warning | A failure state whose only transitions loop back to itself. |
| UG010 | warning | A state's `failed` names a data key whose source is a `GET` (a load failed), but the machine reaches that state only from states that a `commits` transition starts and that are waiting on data (a save in flight). Only a failed save gets there, yet its data says a load failed, so the screen shows the load error in place of data that did load. The spec can say a failed save: give the save its own data key (`source: "POST /..."`) and put that key in `failed`. Skipped for overlays and for states a load can reach. |
| UG011 | warning | A control that leads towards a write (a click that arrives at a state waiting on a request) but supplies no data: nothing fills or selects a field on the way, and no approved scenario of the screen or its popups clicks it. "Manual apply" staging a change with no fields is the case. A control that needs no input stays silent: a click that is itself the write (Delete with its own confirm, Retry, Refresh), Cancel, Close, Back, opening a popup, selecting rows and then a bulk action. Same test and same paths as the Factory's plan check (UI_CONTROL_STAGES_NO_DATA), so the two agree; see below. |
| UG012 | warning | A popup with `host.mode: "modal"` where nothing in the pack provides modal behaviour: its template has no `provides: ["modal"]` with a `layout`, and no `bound` or `planned` component has `provides: ["modal"]` (minted and deprecated do not count). The build would have to invent the backdrop, inert page, focus handling and Escape. It needs the pack, so it shows where the pack is at hand (UI list, Approve and bind, change review, agent tools) and in the CLI check's `gate.notes`. |
| UG013 | warning | A state where a save is in flight that is not marked `unsaved`, although the user arrives from an `unsaved` state and a failure leads to an `unsaved` state. Leaving the page while it saves gives no warning, and the changes are lost if the save fails. A save is a `commits` transition into the state, or a non-GET key in its `pending`; a read-only refresh from an unsaved state is not one, and the rule stays silent when nothing says the state writes. Fix: mark the state `unsaved: true`. Advice only; no one-click fix. Not checked on popups. |
| UG014 | warning | A popup whose planned file (`renderer/ui-layout.js`, the same plan the handover uses) is outside the code area (`d.code`) of its page element. Shows in the UI list on the popup and its page, and in the change review's Screen advice, naming the popup and the path. Fix: widen `d.code` to include the path, or set `file` on the popup's spec. Until then the handover names no popup files for that page. Not shown when `designc.json` `ui.layout` is `"own"`. Advice only. |

### UG005 for every GET key

Each data key whose source is a `GET` needs a state that lists it in `pending` and one that lists it in `failed`. One finding per key, naming the request: "'tags' is loaded from GET /api/tags, but no state shows it loading or failing." (or "...loading." or "...failing." when only one is missing). What counts as covered: a state with `failed` naming the key; a generic error state (an `error` message and no `failed` keys), which covers every load; a failure state (`failed` or `error`) that sets the key in its own `data` (null: nothing selected), because the spec has then said what shows. When the screen already gets the screen-level finding above (it loads and has no failure state at all), a key that is `pending` is not reported again. A popup whose host page has a data key with the same `GET` source leaves that load to the page and stays silent; a popup that loads its own data warns on its own row. "Loaded but empty" is not checked: a state can say it with `data: {key: []}`, but nothing requires one, and it would flag most screens.

A popup's own `pending` and `failed` states reach the combined machine and `paths` (each is a `popup/state` overlay state with its own steps, and a `data arrives` or `request fails` event is a step), so the Factory gets test paths for them. The overlay state's `meta` carries `overlay`, `state`, `mode` and `description` but not `pending`, `failed` or `error` (a page state's does), so a test knows the path but not which key is meant to be loading.

### UG011: what "has data" means

`renderer/ui-writes.js` (pure) runs on the same test paths the handover carries (`paths(spec, {overlays})`). On a path, the first **commit** is a click that arrives at a state with `pending`. The **staging segment** before it starts after the last arrival at a clean state (not `pending`, `unsaved` or `failed`; a fill or select never restarts it), and its last click is the **control**. The control has data when the commit is the only click there (the write itself), or a `fill` or `select` is in the segment, or an approved scenario of the screen or its popups clicks it (`analyse(spec, {scenarios})`, structured scenario records with `steps`). Otherwise one finding per control: "'Manual apply' leads to Save, but nothing says what it saves. Add fields, add a scenario, or remove it." The names are the placement's visible label (`props.label`, `text` or `title`) when it has one, else the locator name.

It only runs when the screen writes: a transition has `commits: true`, or a data key's source is a POST, PUT, PATCH or DELETE (the Factory instead reads this from the scenarios' operations). Pass the page's popups as `{overlays}`; without them the page cannot see their controls. In the Mockups view and `edit_mockup` no scenarios are known (a drafted scenario is flat text with no data), so the note lists a control a registry scenario would clear.


UG001 to UG003 repeat what the schema checks in `renderer/ui.js` already refuse. They are in the list so the module stands alone. The Mockups view and `edit_mockup` show only the warnings.

What is a dead end? A state with no outgoing transition is fine when it is a resting state, such as `ready`, `empty` or `none-escalated`. The spec's own signals decide: `pending` means loading, so it must lead somewhere; `failed` or `error` means a failure, so the user needs a way out. No other state is flagged for lacking exits.

## Where you see it

- Mockups view: a "State graph" note under the preview header, from `Mockup.render(...).graphNotes`.
- `edit_mockup` (agent): the result text carries "State graph advice: ...", from `Mockup.checkDraft(...).notes`.
- Registry screens (`ui/specs/*.json`), from `renderer/ui-screen-notes.js` (`UiScreenNotes`). A popup resolves to its host page, a page to all its popups and to the registry's test scenarios already in memory (`A.testScenarios`; nothing is read per render). Opening a page shows every warning; opening a popup shows those whose control or states belong to that popup. Advice only, nothing is blocked:
  - the UI list in the Design sidebar: under the screen's row, next to Render previews and Approve and bind (which stay enabled), with a go-to link;
  - the confirm of Approve and bind;
  - the change review (Send off), row "Screen advice", only for screens this change touches (spec differs from the base branch or is new); a touched popup brings its page only for findings that involve it;
  - the agent: `read_ui_spec` (with a screen) appends "State graph advice", and `mint_ui_spec` puts the same lines on its approval card.
  When the scenarios are not loaded, UG011 is left out and the note says so.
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

## Overlays

A page with a menu, a popover and a dialog over it has more states than the page's own list says. A **new-style overlay** is a spec of its own with `host {screen, anchor, mode}` and **no `host.state`**: it is not a page state, it runs beside the page's states, and the page and its overlays are one machine. (A spec with `host.state` is the old style and works as before: its own machine, the host has a state for it.)

```
 page region                      overlay region
 viewing  staging  saving  failed     closed ──CLICK_MANAGE_TAGS──> tags-menu/open
    ▲        ▲  unsaved     unsaved                                    │  │ replace
    │        └──── same event moves both regions ──────┐               │  └─> bulk-tag/editing, delete-confirm/confirming
    └── 'stage' is keyed on the overlay events that send it ◄──────────┘ closes ──> closed
```

Spec fields (schema `docs/ui-screen-spec.schema.json`):

| Field | Where | Meaning |
|---|---|---|
| `host.state` | overlay | Absent in new style. |
| `host.from: [page states]` | overlay | Where it can open. Default: every page state. A replace overlay can open only where the overlay it replaces can. |
| `host.mode: anchored \| modal` | overlay | anchored: a menu, a click outside closes it, no change made. modal: a dialog, the page behind is inert, focus stays inside, Escape closes, no change made. Required in new style. |
| `host.anchor` | overlay | A placement id of the page, or `<overlay screen>/<placement id>`: opened by that option of another overlay of the same page, which it **replaces** (one overlay is visible at a time). |
| `sends: "<event>"` | overlay transition | The page handles it as `{on: {event: "<event>"}}`. |
| `closes: true` | overlay transition | The overlay closes after it. |
| `unsaved: true` | state | Leaving the page in this state must warn. |

### Checks (errors, in the gate, `ui/specs/<overlay>.json ...`)

- An overlay `sends` an event that some page state it can open in has no transition for: "'Apply' sends 'stage': what happens in 'saving'?" The fix is a transition from that state on the event, or a self transition to ignore it on purpose, or `host.from`.
- A state marked `unsaved` with no way to a state that is not `unsaved`.
- A replace anchor naming a missing overlay or placement (or one that loops); an overlay with no mode; a modal or anchored overlay with no transition that closes (or being replaced by another overlay does).
- `sends` and `closes` on a spec that is not a new-style overlay.

### The combined machine

`UiStateGraph.toXState(page, {overlays})`, `paths(page, {overlays})` and `analyse(page, {overlays})` take the page's new-style overlays (`UiStateGraph.overlaysOf(specs, screen)` picks them from a list). The machine is XState v5 plain JSON, no guards and no actions:

- `type: 'parallel'`, `states: {page, overlay}`. `page` holds the spec's states as before. `overlay` holds `closed` and one state per overlay state, named `<overlay screen>/<state>`.
- Overlay events are `<overlay screen>/<EVENT>` (`orders-grid-bulk-tag/CLICK_APPLY`). Opening from a page placement is that placement's click event on `overlay.closed` (`CLICK_MANAGE_TAGS`); opening by replace is the option's event on the replaced overlay's states, `closes` targets `closed`.
- A page transition on `{event: "stage"}` is keyed on every overlay event that sends `stage`, in each page state that has one. XState sends one event to both regions, so the overlay closes and the page moves together. Such a transition has no key of its own.
- `DISMISS`: every overlay state has `on.DISMISS: 'closed'` and `meta.events.DISMISS: {to: 'closed', on: {dismiss: 'escape' | 'outside'}}` (`escape` for a modal overlay, `outside` for an anchored one). Escape and a click outside are not in a spec; this is the one event that closes an overlay that way. It is exactly what the Factory's brief adds (`UiBrief.withDismiss`), so there it changes nothing. It is **not** in `paths`: a path step acts by click, fill, select or event, and the Factory's generated tests already check Escape and click-outside per overlay.
- `meta`: overlay states carry `overlay`, `state`, `mode`; `events[EVENT]` is `{to, on, sends?, closes?}`; the open event also lists `from` when the spec limits it; page states carry `unsaved: true`. `host.from` is in `meta` only: plain JSON cannot guard an event by the other region's state, so a consumer enforces it (the paths already do).
- `paths()` runs over pairs. `from`, `to` and `target` are `'page|overlay'` strings (`staging|orders-grid-bulk-tag/editing`), each also as `{page, overlay}` in `from_pair`, `to_pair`, `target_pair`; a step that sends has `sends`. The page's own triggers are taken only with the overlay closed (a modal's page is inert; an anchored overlay closes on any click outside).

Handover: the page's entry in `ui.json` carries the combined `machine` and `paths`, and `overlays: [screen, ...]`. The overlay screens still have their spec, template, components and previews, and have no `machine` or `paths`. `docs/handover-ui.schema.json` stays additive.
