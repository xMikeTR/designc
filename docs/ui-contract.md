# UI contract: what a screen should be

Parity answers "did we copy it right". This page covers the other half: what a screen should be, written down before it is built, in a form an agent can follow and a gate can check. It covers both migrated screens (Lane A) and new ones (Lane B), with one catalogue for both.

Status: **partly built** (session D1: pack, spec and state clauses, checks 1–3 and the holdout clause; implemented in `renderer/ui.js` and `python/designc/ui.py`). The rest is design. A standalone kit (schemas, validator, code check, Vitest preview and page tests, two skills) exists outside designc and is the reference for the shapes below. [Slices](#slices) gives the build order.

**The split.** designc owns what a screen should be and the approvals: packs, specs, state graphs, document checks, approving previews. It never runs app code. The Factory runs everything that executes code: rendering previews, building the page, and proving it matches. That half is in the Factory's `docs/ui-contract-verify.md`. Acceptance criteria already split this way: written here, run there.

Stages are `ROLES` entries in `renderer/agent.js`. Read with parity-walkthrough, [parity-contract.md](parity-contract.md) and designc-vs-sysml.

## The idea in one line

Agents don't design screens. They fill **slots** in approved **templates** with **catalogued components**, write that down as a **screen spec**, and a person approves the **rendered preview** of every state. The spec's state graph is the spine shared by acceptance criteria, parity scenarios and QA bugs.

This comes from Gus's (Commerce Tools) talk on generative UI: the catalogue is the contract, and layout resolves bottom-up (data, then components, then template).

## Pieces

| Piece | What it is | Where | Who writes it |
| --- | --- | --- | --- |
| Design tokens | The closed set of design values | `design-tokens/tokens.json` (W3C, already a gate input) | Person |
| Component manifest | What a library component is for, its props, data shapes, states, `useWhen`/`avoidWhen` | UI pack `ui/components/<Name>.json` | Minted in the `catalogue` stage, bound by a person |
| Template | A page archetype: named slots, the component categories each accepts, how many | UI pack `ui/templates/<name>.json` | Same |
| Screen spec | One screen: template, placements, data bindings, **state graph** | Project `ui/specs/<screen>.json` | Same |
| Preview | Per state: a screenshot and an ARIA tree of the spec rendered with the real library, plus one screenshot per placement | Project `ui/previews/<screen>/` (`<state>-<browser>-<platform>.png`, `<state>.aria.yml`, `placements/<state>__<placement>-<browser>-<platform>.png`) | Rendered by a Factory preview run, approved by a person |
| Holdout sample | A second set of sample data for one screen, one value per `data` key. The build never sees it; a Factory check renders the built page with it, so a page hard-coded to the visible sample fails | Project `ui/holdout/<screen>.json` | Person only. READ is denied to every stage; it is in the handover by hash only |

SysML terms, for readers who know them: a manifest or template is a **definition**, a placement or spec is a **usage**. A placement `id` is a stable element ID. A bound spec plus approved previews is **satisfy** ("designed for"); passing gates is **verify** ("proven").

## UI packs

A UI pack works like a domain pack. It describes one component library and is reused by every app that uses that library.

- Source: a registry with `kind: ui` holding `ui/components/` and `ui/templates/`. It is a separate registry folder next to the project registry, listed under `registries` in `designc.json` like a domain registry (Set up this folder, UI pack, writes that entry from a folder you choose; no hand edit), and the library's owner binds changes there. It is not the project's registry: a shared library has one source however many apps pin it.
- Project: **Pin** copies the pack into `ui/pack/` (`ui/pack/components/`, `ui/pack/templates/`) and appends `ui_pinned {pack, registry, hash}` (human only; `designc record` refuses it). `hash` covers every file in the pack. The latest pin wins. **Re-pin** shows what changed (components and templates added, removed or edited).
- Tokens at Pin: a token-typed prop needs its group in the project's own `design-tokens/tokens.json`. A pack that is itself broken is refused with "fix it in the pack registry". If the project has no tokens file and the pack registry has one that satisfies the pack, the Pin confirm says it will also copy that file into the project, and does on OK. A project file that lacks a needed group is never overwritten or merged: Pin names the missing groups and says to edit this project's file. If neither registry has one, Pin says the pack registry needs it. A pack with no token props pins as before, with no mention of tokens.
- In a `kind: ui` registry the gate reads its own `ui/components` and `ui/templates` against that registry's `design-tokens/tokens.json` and reports problems as `ui` clauses at `ui/components/...` (the same checks as above, on the app and the headless path). `mint_ui_component` refuses before the card when the file exists and lacks the named group (or does not parse), naming the available groups; with no file it mints and says plainly that `design-tokens/tokens.json` is still needed in that registry.
- Where a component and a layout come from (optional fields, so older packs are unchanged). A component manifest may set `export`: `"default"` or `"named"`; absent means a named export with the manifest's `name`. A template may set `layout`: `{"import": "<module>", "export": "<name>" | "default"}`, both keys required. It is the app's real layout component and takes one prop per top-level slot. Without `layout` the slots are stacked as plain blocks in template order. Catalogue sets `export` for a default export and `layout` only when the reference screen uses a layout module it has read. A component manifest or a template may also set `provides: ["modal"]` (the only value so far): it says the component, or the template's `layout`, is a real modal (backdrop, the page behind inert, focus kept inside, Escape closes). A template that sets it needs a `layout`. A screen spec with `host.mode: "modal"` warns (UG012, never blocking) unless the template provides modal or a `bound` or `planned` component in the pack does; the handover then carries all providers' manifests under `screens[].modal`. A prop the library component lacks (a compact density, say) is not catalogued: the place for it is a small component in the app, catalogued with its own module.
- The Factory generates the component registry (`ui-contract/registry.generated.tsx`, scratch, never committed) from these fields and the spec's own placements, so nobody hand-writes `ui-contract/registry.ts`. An app that already has its own `ui-contract/registry.ts(x)` keeps it and nothing is generated. An app may also own an optional `ui-contract/setup.tsx` (or `.jsx`) for theme and global CSS: its default export takes `children`. The Factory wraps previews and pages with it, and the generated scenario tests render inside it when it exists.
- No agent stage may write `ui/pack/` or a registry directly. The one exception to "a listed registry is read-only" is a person's Approve on the Compose card `add_pack_component` / `add_pack_template`, or their Bind in the project's UI list: the app then writes that one file `ui/components/<Name>.json` or `ui/templates/<name>.json` of the listed `kind: ui` registry (one narrow handler, strict name check, symlinks refused) and re-pins in the same step. See [One flow from the project](#one-flow-from-the-project). In the source registry, the `catalogue` stage may mint a manifest or template (`mint_ui_component`, `mint_ui_template`), status `minted`, for a person to bind. See [Agents](#agents).
- **Bind (a `kind: ui` registry).** The UI list at the top of Explorer lists the registry's own components and templates (name, kind, status, category, and any gate problem that names the file). Each minted one has a **Bind** button, and **Bind all minted (n)** appears when more than one is minted. Binding changes only `status` to `bound` and keeps the rest of the file; it reads the disk again after the confirm and refuses, naming the reason, a file with unsaved edits, one that does not parse, fails its schema or has a gate problem. Bind all binds the valid ones and names the rest. A person only: `Policy.writeVerdict` keeps every agent write of `ui/` minted, `mint_ui_*` refuses anything but `minted`, and no agent tool calls Bind. Nothing is recorded in the ledger (the file's `status` is the record, and the registry is in git). Next, in the project, press **Pin** or **Re-pin**; until then a spec naming a minted component or template says `is minted, not bound. Bind it in the pack registry (UI list, Bind), then Re-pin here`.
- Tokens stay the project's own `design-tokens/tokens.json` (W3C). Four groups are closed for the spec: `space`, `color`, `density`, `tone`. A token-typed prop names one of them, and a spec value is the name of a token in that group (its path below the group, joined with dots). The pack generates closed TypeScript unions from the same file.
- Prop types are a closed list: `string, number, boolean, enum, token, action, node, icon`. A spec gives `string`, `action`, `node` and `icon` values as strings. `node` is text, or a subslot (content another component fills); `icon` is an icon name. The preview renders a `node` string as the component's children text, and an `icon` through the registry's optional `icons` export, else the name as text.
- Categories are a closed list: `page-header, navigation, filter, action, metric, chart, table, list, detail, form, form-field, text, status, feedback, container`. Data shapes are a closed list too: `number, text, date, boolean, record, list, table, series, money, percent`. Adding one is a pack change, bound by a person, with templates updated in the same change.

## Screen spec

```json
{
  "screen": "bordereaux",
  "component": "BordereauxList",
  "intent": "Underwriters browse received bordereaux, filter by cedant and period, see total premium, open one.",
  "ticket": "RE-1234",
  "template": "list-detail",
  "data": {
    "bordereaux":   { "shape": "table",  "source": "GET /api/bordereaux", "sample": [ ... ] },
    "totalPremium": { "shape": "money",  "source": "GET /api/bordereaux/summary", "sample": { ... } },
    "selected":     { "shape": "record", "source": "GET /api/bordereaux/{id}", "sample": { ... } }
  },
  "slots": {
    "header":         [{ "id": "hdr", "component": "PageHeader", "props": { "title": "Bordereaux" } }],
    "header.actions": [{ "id": "export", "component": "Button", "locator": { "role": "button", "name": "Export" },
                         "props": { "label": "Export", "variant": "secondary", "onClick": "exportBordereaux" } }],
    "main":           [{ "id": "table", "component": "DataTable", "bind": { "rows": "bordereaux" },
                         "why": "Many records, compared by cedant, period, premium" }]
  },
  "states": {
    "loading":  { "initial": true, "pending": ["bordereaux", "totalPremium", "selected"] },
    "ready":    {},
    "filtered": {},
    "empty":    { "data": { "bordereaux": [], "selected": null } },
    "error":    { "failed": ["bordereaux", "totalPremium"], "error": "Bordereaux could not be loaded" }
  },
  "transitions": [
    { "from": "loading",  "to": "ready",    "on": { "event": "data arrives" } },
    { "from": "loading",  "to": "error",    "on": { "event": "request fails" } },
    { "from": "ready",    "to": "filtered", "on": { "fill": { "role": "combobox", "name": "Cedant" } } },
    { "from": "filtered", "to": "empty",    "on": { "event": "no match" } },
    { "from": "filtered", "to": "ready",    "on": { "click": { "role": "button", "name": "Clear all" } } }
  ]
}
```

- `screen` is the same lower-case name used by `designc.json` `ui.screens`, parity scenarios and QA bugs. One spec per screen.
- `element` (optional) is the model element, by name, that this screen realises, for an element whose name is not a component name (a container such as `workbench-maps-ui`). A UI element is matched to its spec by `element` when the spec has one (then `component` is not used for the match), else by `component`; `ui.json` carries `element` on the screen entry (and the spec copy has it too). Leave it out when the element is named after the one component.
- `file` (optional) is the path of the page's source file in the app, so the generated page test knows what to import. Page tests are always generated from the spec; nobody writes them by hand.
- There is one viewport. The spec has no `viewports` field; more viewports would be listed as coverage when they are added.
- `locator` uses acceptance's `{role, name}` and its closed role list. It joins a placement to acceptance locators, parity recordings and the UI graph.
- `data.source` names the endpoint. Request parity compares against it ([Gaps it closes](#gaps-it-closes)).
- `sample` is realistic, small (3–8 rows) and fake. It is what the preview renders and what the visual check mocks.
- Status follows decisions: an agent mints (`status: minted`), a person binds (`status: bound`). A bound spec is frozen; a change is a new mint that supersedes it. Manifests and templates use the same two statuses, plus `deprecated`; the spec checks require every component and template a spec uses to be bound.

### The state graph is the spine

The walkthrough's state diagram (`parity/states/<screen>.md`) becomes the spec's `states` and `transitions`, which designc reads. Then the walkthrough's convention becomes a check:

| Where a state name appears | Rule | Status |
| --- | --- | --- |
| Acceptance criterion `states` and case `state` | Must be in the acceptance list (`ready, loading, empty, error, forbidden`) **and** in the spec's `states` | enforced (D2): gate clause, joined by the element's component name |
| Parity scenario step `state:` | Must be in the spec's `states` | enforced (D2): gate clause, joined by `screen`; no `screen` is skipped |
| QA bug `state:` | Must be in the spec's `states`, else `need triage` | enforced (D2): `need triage`, not a gate failure |
| Spec state | Must be reachable from the initial state. A state no scenario records is listed (coverage, not a failure) | reachability enforced (D1); unrecorded states are coverage (D2) |

Extra states such as `filtered` or `apply-dialog` are spec and scenario states only. Acceptance keeps its five. A transition with `commits: true` is one parity cannot record read-only, matching the walkthrough's rule: it is listed as coverage (D2), and so is a state reachable only through such edges.

### Hosted specs (overlays)

An overlay such as a popover is a spec of its own, **hosted** by a state of the page it opens over. It adds one field, `host`, and uses the `popover-form` template (slots `fields`: 1 to 5 `form-field` components, `actions`: 1 to 2 `action` components; reference pack: `TextField` and `Select`).

```json
"host": { "screen": "orders", "state": "tag-popover", "anchor": "tag" }
```

`anchor` is a placement `id` in the host spec. `Select`'s `options` is a **data prop** (bound with `bind` to a `list`), not a scalar `props` entry. The commit (the transition with `commits: true`) and its outcome state stay on the **host**; the overlay's own states are what the form looks like (`editing`, `invalid`). A scenario's `screen` is the host, and its steps may use the locators of the host and of every overlay it hosts.

The host checks run across specs (`hostRules` in `renderer/ui.js`), one clause each, at `ui/specs/<overlay>.json /host/...`:

| Check | Clause says |
| --- | --- |
| `host.screen` is a spec in `ui/specs/`, not the overlay itself | `'x' is not a spec in ui/specs/` or `cannot host itself` |
| the host is not itself hosted (one level only) | `'x' is itself hosted` |
| `host.state` is a state of the host | `State 'x' is not in spec <host>` |
| `anchor` is a placement id of the host with a locator | `'x' is not a placement id` or `has no locator` |
| the host has a transition into `host.state` that is a click on the anchor's `{role, name}` | `has no transition into '<state>' that clicks <locator>`, listing the transitions that do lead there |

Previews and handover for hosted specs are not built yet (B2b).

**Overlays beside the page's states (new style).** A `host` without `state` (with `mode`, optionally `from`, and an `anchor` that may be `<overlay screen>/<placement id>`) is an overlay that is not a page state: the page and its overlays are one combined machine, with transitions `sends` and `closes` and a state flag `unsaved`. The checks, the machine and the handover shape are in `docs/ui-state-graph.md` (Overlays); the extra checks run in `overlayRules`, next to `hostRules`.

**Popups are in scope with their page.** A new-style overlay has no model element of its own, so it is in scope for a handover (whole freeze or a work item) exactly when its host page is. Its spec is then held to the same rules as the page's: not bound, or no approved previews, refuses the freeze and names the popup (`screen X (a popup of Y)`), and the gate reports the same thing first (`popup of Y: spec not bound`). It joins `ui_screens` in `handover.yaml` and `ui.json` (with no machine of its own). Before this, such a popup was silently left out. Old-style hosted specs are unchanged.

### Scenario tests (B3)

A bound structured test scenario (`test-scenarios/*.yaml`, `status: bound`, with `effect.operation` and at least one example) of a requirement in the handover is compiled when the handover is frozen. `TestScenarios.compile` turns each (scenario, example) into one test; `TestScenarios.testFile` writes them as `ui-contract/tests/<screen>.scenarios.page.test.tsx`, one file per render screen. A scenario of a hosted spec renders its host and starts by clicking the anchor placement. The files are Vitest browser-mode tests in the same `ui-page` project as the Factory's page test (`describe("<screen> scenarios")`, so the page report does not count them): the test mocks the operation's method and path (from `contracts/openapi`, `{p}` as `:p`, after the `servers[0].url` path), drives the steps with `page.getByRole(role, { name })` and expects the captured request body to equal `effect.body` with the example's values (`{x}` as a whole string keeps the example's JSON type). A bound scenario that cannot compile refuses the freeze (render spec without `file`, unknown operation, unfilled placeholder). A minted one, or one whose render screen is not a UI screen of the handover, is listed under `skipped` in `scenarios.json` with a reason. The test files are copies inside the handover id; `scenarios.json` (`docs/handover-scenarios.schema.json`, example beside it) lists them, and `handover.yaml` names it as `scenario_tests:`. designc does not run them: the Factory's UI runner does (F1). They are visible to agents; the agent must not edit them.

When the click path opens a new-style overlay that has its own `data` (for example a tag list it GETs), the test file imports that overlay's spec and mocks its data with `handlersFor` as well, after the page's handlers and the write handler so it never overrides them. A scenario that opens no such overlay produces the same file as before.

### Show checks: what the screen shows (see, gone)

A step can state what the screen shows, at any position in `steps`:

```yaml
screen: bookings
steps:
  - fill: {role: searchbox, name: Search guests}
    value: '{guest}'
  - see: {role: table, name: Bookings}      # the element is visible
    contains: '{guest} {room}'              # and shows this text
  - see: {role: table, name: Bookings}
    lacks: '{other}'                        # and does not show this
  - gone: {role: row, name: '{other} {other_room} Open'}   # no such element
examples:
  - {title: Ann, guest: Ann Lee, room: R1, other: Bo Chan, other_room: R2}
```

- **Words.** `see` and `gone` are new. The acceptance checks (`acceptance-states`) already use a role and an exact name for "is visible"; the recorder's `proves.ui.contains` and the parity `expect.filtered.contains` mean something else (an element is present, rows are filtered), so `contains` here is the text the element shows, nothing more. `{column}` placeholders work in `name`, `contains` and `lacks`; a blank value is refused (`empty_show_text`), as it would hold for any text.
- **Matching.** The name is the element's whole accessible name (`exact: true`). `see` expects exactly one visible match: several matches fail loudly rather than the first being picked; check a container (a table, a list) with `contains` / `lacks`, or name a row by its full text. The text is the element's text with whitespace squashed to single spaces (a row reads `Ann Lee R1 Cancelled`), case-sensitive. `gone` counts every match, so it needs no unique name. Names may be data, so they are not looked up in the spec; a fixed name that appears neither in the spec nor in its sample data is only a warning on the mint card (`TestScenarios.showWarnings`).
- **No check that passes by accident.** `lacks` requires the element itself to be visible. A negative check (`gone`, or `see` with `lacks`) needs an earlier `see` after the last action step (`fill`, `select`, `click`, `check`); otherwise it would pass before the page has updated, and `Records.validate` says which step to add. Still on the author: the earlier `see` should name something only there after the update (otherwise it also passes before), and a `lacks` text must match case and spelling of what the page would show (a typo passes).
- **Effect.** `effect` is optional when the scenario has at least one `see` or `gone`; then no request is mocked or awaited and examples take no `request`. With neither, it stays refused (`effect: required, with an operation`). A scenario still needs an example.
- **Generated test.** Each check is a retrying `expect.element` or `expect.poll` with a message `<scenario id> example <n>: shows: <plain sentence>` (for example `RM-1-ts-01 example 1: shows: Table 'Bookings' shows 'Ann Lee R1'`). The Factory reads that marker to report a failed show check as kind `shows`. A file with no show step is byte-identical to before.
- **Handover.** A no-effect scenario has no `operation` in `scenarios.json` (`operation` is no longer required by `docs/handover-scenarios.schema.json`; the schema id stays `/1`). A Factory that still requires `operation` refuses the whole handover that holds one, so the Factory change merges first. Handovers without such a scenario are unchanged, ids included.

### API example rows (C4)

A structured scenario's examples may carry rows: `given` (seed rows) and `then` (expected rows after the call), per example. Each is a mapping of **entity** to a non-empty list of rows; a row is a non-empty mapping of field to a literal JSON value.

```yaml
examples:
  - title: prefix match
    match: A-
    tag: Priority
    given: { Order: [{ id: 1, ref: A-100 }, { id: 2, ref: B-200 }] }
    then:  { Order: [{ id: 1, tag: Priority }, { id: 2, tag: null }] }
```

- **Entities** are aggregates of a pinned domain pack (`domain/*.yaml`): `Order` when one pack defines it, else `pack/Order`. Fields are `id` (the identity) plus the aggregate's declared fields. Values are literal, with no placeholders. `given` and `then` are reserved example keys, so `{given}` and `{then}` are not valid placeholders. Nothing here changes a generated UI test: the B3 test file is byte-identical with or without rows.
- **Refusals** (`mint_test_scenarios` and, with `handover refused: scenario <id>: ...`, the freeze): `no_domain_pack` (rows, and no pack pinned), `unknown_entity`, `unknown_field`, `rows_incomplete` (some example has rows, another has no `then`), `placeholder_in_rows`. A malformed shape is a `Records.validate` error, so the Bind button shows it. Not checked: that the operation can affect the fields (OpenAPI does not say), value types, absence of a row.
- **Matching semantics** (the contract for the Factory's generated API tests): seed the `given` rows, call the operation with the example's body, then query. A `then` row with `id`: the stored row with that id exists and each listed field deep-equals the expected value. A `then` row without `id`: at least one stored row of that entity matches on every listed field. Unlisted fields and rows are not checked.
- **Freeze.** When a bound scenario of a handover requirement has rows, `scenarios.json` is `designc.handover.scenarios/2` (`docs/handover-scenarios-2.schema.json`, example `docs/handover-scenarios-2.example.json`): `/1`'s `screens` and `skipped` plus `api` (qualified `pack/Name` keys, sorted) and `entities` (the aggregates used, with fields). It is written even with no UI part. Without rows the file is `/1`, byte for byte. The scenario file and each pack used are in the handover id.
- The Factory does not read `/2` yet: X4 pins it, and until then it refuses a handover whose scenarios carry rows. designc generates no xUnit; the Factory generates API tests from `api` and the repo implements a seed/query adapter once.

### API example requests (C4b)

An example with rows may also carry `request`, the inputs of the call the API test makes. It is optional, and explicit: an example has a request only when it has the `request` key (`request: {}` is valid: no params, body from `effect.body`). Example keys are never matched to parameter names by guesswork.

```yaml
examples:
  - title: prefix match
    match: A-
    tag: Priority
    given: { Order: [{ id: 1, ref: A-100 }] }
    then:  { Order: [{ id: 1, tag: Priority }] }
    request: { query: { dryRun: false } }
```

- **Shape.** `request` is a mapping of `path` (parameter name to a string, number or boolean), `query` (same) and `body` (any JSON). Values are literal: a whole-string `{name}` is refused (`placeholder_in_request`), and `{request}` is a reserved placeholder name, like `{given}` and `{then}`. Array and object values in `path`/`query` are out of scope. A malformed shape is a `Records.validate` error (Bind shows it).
- **One body source.** With `effect.body` the frozen body is that body with the example's values (the body the UI test asserts is sent), and `request.body` is refused (`request_body`). Without `effect.body`, `request.body` is the body. Neither means no body.
- **Checks** (`TestScenarios.requestProblems`, against `Core.operationInputs`; at mint and, as `handover refused: scenario <id>: ...`, at freeze): `request_without_rows`, `request_incomplete` (all examples or none), `request_param` (a path or required query parameter without a value, or an unknown name), `request_body` (given twice, required but absent, given to an operation with no body, not a mapping, a missing required property, or an unknown property). Body checks are top level only, with no value types or nested schemas. A body schema is **closed** (unknown properties refused) when it lists `properties` and leaves `additionalProperties` absent or `false`; say `additionalProperties: true` to allow extras. A body under `allOf`/`oneOf`/`anyOf` is only checked for presence. Header and cookie parameters are ignored.
- **Freeze.** When any api example has a request, `scenarios.json` is `designc.handover.scenarios/3` (`docs/handover-scenarios-3.schema.json`, example `docs/handover-scenarios-3.example.json`): `/2` plus `request: {path, query, body?}` on those examples (path and query values stay JSON scalars; `body` is omitted when there is none). A scenario without requests stays in `api` without one, and consumers skip it. Without any request the file is `/2` or `/1`, byte for byte, and no handover id moves.
- **Factory (X4 slice 7).** Pins `/3`. Its `ApiRequest` needs `Query` beside `Body` and `Path`, and the call binds query arguments by name like path arguments. Values are scalars the Factory converts. Variance (C5) treats `request` as part of an example's input, never its outcome.

### Scenario gate clauses (B4)

Two clauses of kind `scenario` (shown as "Test scenario"), from the gate input `testScenarios` (the parsed `test-scenarios/*.yaml`, each with `_path`; both `Core` assembly paths pass it, `renderer/gate-inputs.js` and the app's `recompile`). `TestScenarios.clauses` makes them. (1) A `commits: true` click transition has no **bound structured** scenario with at least one example that renders on the transition's screen (its host's, for an overlay) and clicks that locator: "`<screen>: committing "<locator>" (<from> -> <to>) has no bound test scenario with examples`", button "Draft test scenarios". (2) A structured scenario with `questions`: "`<id>: N open question(s) block binding`", buttons "Ask the agent about them" and "Open scenario". Both carry `requirement` (the spec's `ticket`, the scenario's `requirement`), so an item's gate keeps only its own. Flat scenarios never count (D5). BR coverage (`TestScenarios.coverage(pageText, scenarios)`: covered/total sentences of the requirement page that a structured scenario's `source` quotes) shows on the requirement and is not a clause (D6).

## Checks

Gate clauses of a new kind, `ui`, only when a pack is pinned (`ui/pack/` exists) or a spec exists (opt-in, like domain packs). `GATE_INPUTS` gains `ui`.

1. **Pack.** Manifests and templates validate against their schemas. Token-typed props name a token group in `design-tokens/tokens.json`.
2. **Spec.** Template bound; each slot path exists; each component bound and of a category the slot accepts; slot min/max; required props present, unknown props refused, enum and token values valid; every required data prop bound to a declared key of the matching shape.
3. **States.** One initial state; transitions name known states; every state is reachable from the initial one; the [table above](#the-state-graph-is-the-spine).
3a. **Holdout.** `ui/holdout/<screen>.json` is optional. When present, every key exists in the spec's `data`, and no value equals the visible `sample` (a holdout equal to the sample proves nothing). A screen without a holdout is listed as coverage, not a failure.
4. **Freeze.** A work item on an element tagged `UI` with a `screen` cannot freeze without a bound spec and approved previews for every acceptance state. This sits alongside the existing acceptance rule, not in place of it.

Each clause says what is wrong and what to do, like the existing ones. The standalone validator's messages are the model.

Not a gate input, unchanged: the UI graph stays display only. It feeds drafts (below), never clauses.

## Preview and approval

Previews are rendered by the Factory, not designc, because they need the app's real library and a browser: `factory-s2 preview --registry <dir> --screen <screen> --repo <app>`. It runs the spec's preview tests (Vitest browser mode) in the sandbox, one per state, and writes a screenshot and an ARIA tree per state into `ui/previews/<screen>/`. designc types the command into the Terminal (the **Render previews** button on a spec, or the `compose` stage's `request_preview` card), like the Parity view's Record buttons. The person presses Enter.

A person approves the page pictures, not the JSON and not the crops. **Approve previews** appends `ui_preview_approved {screen, spec, files: {name: sha256}}` (human only). `files` covers everything under the screen's folder, the per-placement screenshots included (`ui__<screen>__<state>__<placement>`, placement ids `[a-z0-9-]+`), but the UI shows page pictures only: nobody is asked to look at 30 crops. The files are in the registry, so the hashes pin exactly what was approved. A new render after approval needs a new approval.

## Handover

**Built (D5).** `Core.handoverPlan` takes `ui` (specs, pack, pin, approved previews, holdout hashes), `criteria` and `yamlDump`. Freeze writes `ui.json` (`docs/handover-ui.schema.json`, example `docs/handover-ui.example.json`), the spec, template and used components as text under `ui/`, and the approved pictures under `ui/previews/<screen>/`, copied by the main process (`ui:copyPreviews`) after re-hashing each against the approval. The id covers every copied file, every preview hash, the holdout sample hash and each holdout case hash; `ui.json` is derived, outside the id, like `domain.json`. A criterion with a holdout case is copied again without it (a comment line says so); other criteria stay verbatim. `designc-core holdout-spec --registry <dir> --criterion <id> --case <n>` prints the generated spec for one holdout case, for the Factory to judge; nothing writes it into a handover.

The handover copies the bound spec, the pinned pack's manifests and templates the spec uses, and the approved preview files, inside the id hash. The holdout sample (`ui/holdout/<screen>.json`) and acceptance cases marked `holdout: true` are listed by hash only and never copied into files that go to a worktree. A derived `ui.json` (`designc.handover.ui/1`) lists them with their hashes. `BUILD.md` gains one rule: build from the spec, one library component per placement, `data-ui-id` first, no inline styles or raw values. `done_when` gains `ui: <screen>`. What the Factory does with them is in its `docs/ui-contract-verify.md`.

## Two lanes

**Lane A, migration (built, D8).** Legacy screen → round-trip spec → new screen.

1. Draft the legacy screen's spec from what designc already has: the UI graph (controls, `when` conditions as state hints, formats) for TS/JS legacy, or the parity recording for Blazor until a `.razor` extractor exists. The draft must describe the legacy screen as it is.
2. Copy it as the new screen's spec. Each edit is a difference from legacy, and the diff of the two specs lists them. Added or changed placements carry locators (acceptance's added rule), removed ones need a bound business decision with `removes:`. A changed look is a bound decision citing the approved new previews: the approved visual exception the parity contract lacks.
3. Build, then both checks: parity against the legacy recording, `ui:` against the approved previews.

**Lane B, new screens.** Ticket → data → components → template → spec → previews → approval → build → `ui:` check. No legacy, so the approved previews are the only baseline, from day one.

## Gaps it closes

From designc-vs-sysml and the walkthrough's known gaps:

| Gap | Closed by |
| --- | --- |
| One state graph per screen; state names not checked | Spec `states`/`transitions` and the state checks |
| Empty, error and loading states unmodelled (tier 1 leaves them out) | Spec states with previews, and the `ui:` visual check per state |
| No approved visual exception | A bound decision citing approved previews (Lane A step 2) |
| API calls not compared | Request parity, in the Factory's `parity` command: record a HAR per scenario and compare endpoints and payload shapes against `data.source` and the legacy recording. A later slice |
| Blazor legacy has no UI graph | Not closed. A `.razor` extractor is still needed for full Lane A drafts; the recording is the stopgap |
| `ui.screens` with split `repos` | Not closed. Needed for drafts and parity in split repos; the pack and specs work regardless |

## Feeding System 3 (built, D7 parts 1 and 2: `Ledger.system3`, Improve table, Analyst `get_system3`)

The QA bucket mapping stands (state not recorded → `spec_gap`, captured but not flagged → `gate_gap`, and so on). The UI contract adds:

- `caught_by` stages: `ui-spec` (spec checks, designc), `ui-preview` (a person rejected a preview, designc), `ui-code` and `ui-visual` (the Factory's checks, projected into the registry ledger; `ui-visual` includes the placement kinds), `holdout` (the visible checks passed without the behaviour being right, counted on its own), alongside `parity` and `acceptance`. This touches `ledger.js`, the schema and the Python mirror.
- Origin `catalogue_gap`: the spec passed but was wrong, because a slot accepts too much, a `useWhen` is vague or a template is missing. System 3 proposes a pack change.
### Variance (C5)

Two independent extractions of one requirement page are compared per BR sentence; each disagreement becomes a question on the scenario, so the B4 clause and the Bind button block it. This is not the spec variance below.

- **Run tag.** `mint_test_scenarios` takes an optional `run` (`^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$`, for example `a`). It is written on each minted file as a top-level `run:` (after `by`, before `status`; a flat file writes `run:` after `by:`). Without `run`, every byte written is unchanged. `Records.validate` checks it; it is in `docs/records.schema.json`.
- **Protocol.** (1) Extract, then call with `run: a`. (2) The person approves. (3) In a **fresh agent context** (a new subagent or session that has not seen run a), extract again from the page alone. (4) Call with `run: b`. (5) Run b must not read `test-scenarios/`. In the app, `Draft test scenarios` passes run a and the `Check variance` link on a requirement (shown when exactly one earlier run is minted) does a New chat and drafts with the next tag.
- **Which call is the second run.** `TestScenarios.earlierRun(recs, requirement, run)` looks at minted structured scenarios of that requirement that carry a `run` (bound ones are ignored): none gives `{tag: null}` (a first run, minted as usual); this tag already present is an error; exactly one other tag is the comparison; more than one other tag is an error.
- **Pairing.** `TestScenarios.diffRuns(a, b, {pageText, entities})`. Only structured scenarios take part. A scenario belongs to every page sentence its `source` covers (contains, either way); one that covers none is keyed by its own source. Per key, a different count is a disagreement on `the number of cases`; otherwise the scenarios are sorted and paired on `{screen, operation, steps}` and each pair adds the fields it differs on.
- **Normalisation.** Compared: `screen` (as written), `effect.operation`, `steps` (placeholders renamed `{1}`, `{2}` by first appearance in step values, then in the sorted `effect.body`), and `examples`. Examples are not compared literally: an input (placeholder values plus `given` rows) is matched with its output (`then` rows plus any other non-placeholder key). Entity keys are qualified, rows and keys sorted, scalars compared as strings (`1` equals `"1"`). They disagree when one run has none, when the sets of `given` or `then` entities differ, or when an input in both runs has a different outcome. Not compared: titles, `effect.body` apart from numbering, `then_state`, scenario-level `given`/`when`/`then`, `questions`, `by`, `run`.
- **Question text.** One per disagreeing key, with no run tags in it: `Variance: two extractions of "<sentence>" disagree on <parts>. Which does the page mean?`, parts in the order `screen (a or b)`, `steps`, `operation (a or b)`, `examples (...)`, or alone `the number of cases (n and m)`. A question already in a scenario's `questions` is not added again.
- **Where it is written.** `TestScenarios.varianceWrites(diffs, earlier, list)`: the question is appended to every run-a scenario of the sentence (so none can be bound), or, where run a has none, to the new scenario minted from run b. Run b's agreeing scenarios and its alternatives where run a has some are not written; the card shows them under "Run b proposed". When nothing differs, the tool answers "agree on every sentence" and shows no card.

### What the ledger now carries (contract built, D7 part 1)

- `caught_by` (the stage that should have caught an escape) is: `S1-lint, S1-p, S1-grill, ui-spec, ui-preview, ui-code, ui-visual, acceptance, holdout, parity, review, qa, pipeline`. `pipeline` stays as "other / unknown" so old rows validate. Origin gains `catalogue_gap`.
- `escape` takes optional `screen` (string) and `bucket` (`caught, not_captured, state_not_recorded, not_flagged, triage`, the parity QA buckets; rule `bucket_member`). `caught_but_reached_qa` below means escapes with `bucket: caught`.
- The Factory kind `stage_verdict {run, stage, outcome, change_ts, task?, element?, screen?, item?, round?, failures?}` (`docs/stage-verdict.example.json`, `docs/factory-evals-contract.md`, rule `verdict_shape`) goes to `pipeline.jsonl`. `stage` is `ui-code, ui-visual, acceptance, holdout, scenario, review, qa`; a `scenario` row may carry `scenario` (the scenario id), and its failures are `{criterion: "<id> example <n>", kind: body|not_sent|shows|could_not_run}`; `outcome` is `pass, fail, could_not_run`; `round` only on `review`; a failure is `{state?, kind?, placement?, criterion?}` and never carries detail text, so holdout stays sealed.

Metrics (computed by `Ledger.system3` in D7 part 2; `ui-spec`, `ui-preview` and `parity` show "–" for time to signal, and `ui-spec` and `ui-preview` show escapes only because designc does not count its own catches yet):

| Metric | Formula |
| --- | --- |
| Time to signal | The first `stage_verdict` per (run, task or none, stage) whose `change_ts` is set; value `ts - change_ts`. Median and n per stage, and per screen when the row has `screen` |
| Escape rate of stage S | `escaped(S) / (caught(S) + escaped(S))`. `caught(S)`: distinct (run, task, stage) with a `fail` verdict; for parity, `parity_result` rows with outcome `fail`. `escaped(S)`: escapes whose classified `caught_by` is S. The overall rate adds unclassified escapes to both top and bottom |
| Review veto | Tasks with at least one `review` `fail` / tasks with any `review` verdict |
| Review recovery | Vetoed review tasks whose latest `task` row has outcome `passed` / vetoed review tasks |
| QA veto | Runs with a `qa` `fail` / runs with a `qa` verdict |
| QA recovery | Vetoed QA runs whose item (or handover, with no item) has a later run that passes `qa` / vetoed QA runs |
| Caught but reached QA | Escapes with `bucket: caught`, counted per screen |
| Screen join | The row's `screen` (the Factory fills it on acceptance verdicts when the criterion's element matches exactly one spec's component); else the task's `element` matched to a spec's `component`; else "no screen" |

`could_not_run` is in no numerator and no denominator.

- The variance test: mint the same ticket's spec several times and diff them. Where the drafts disagree, a rule is missing; each disagreement is a `catalogue_gap` proposal.

## Agents (built, D4)

The UI contract adds no new agent. There is one agent per folder kind (`renderer/agents.js`); its tool lists are the union of what the old per-job roles had, and the steps for each job are skills (`skills/compose-screen`, `skills/ui-pack`). The names `compose` and `catalogue` below are those jobs; they are never a choice in the panel. The two kit skills are these stages outside designc; designc has them now (D4): the skill text, cut to what applies inside designc, is the stage brief. `suggest_stage` is the one tool added beyond this table: a card with an Open button that switches the stage after the turn. `ui/holdout/` is unreadable to every stage (`Policy.readVerdict`, no settings override), and acceptance `holdout` is set only by a person.

| Stage | Where | Does | Reads | Proposes (all ask) |
| --- | --- | --- | --- | --- |
| `compose` | Project registry | Lane B: ticket → data → components → template → spec. Lane A: drafts a spec from the UI graph or parity recording, which must describe the legacy screen as it is | Pinned pack, specs, acceptance, UI graph (`get_ui_graph`), parity (`read_parity`), previews | `mint_ui_spec`, `add_pack_component`, `add_pack_template`, `request_preview` |
| `catalogue` | UI pack registry | Drafts manifests from the library's types and templates from agreed screens, then drafts the agreed screen's own spec, which must pass | Library source, agreed screens, pack | `mint_ui_component`, `mint_ui_template`, `request_preview` |

Changes to existing stages:

- **`grill`** reads the screen's spec (`read_ui_spec`) and uses its state names in `mint_acceptance`. It may suggest `holdout: true` on a case; only a person sets it. It asks about the spec's gaps: unreachable states, states with no acceptance case, transitions marked `commits` with no mock. With no spec for a UI element, it suggests `compose` (`suggest_stage`) instead of improvising one.
- **Analyst (System 3)** reads the `ui-*` escape stages and variance-test diffs (`get_system3`, built in D7 part 2), and drafts `catalogue_gap` proposals aimed at the pack's source registry (`mint_proposal`, kind `catalogue gap`, with `pack` and `component`; it writes to `proposals/` only).
- **`model`** (today's Architect) is unchanged. Screen composition stays out of it.

Tools:

| Tool | Kind | Notes |
| --- | --- | --- |
| `read_ui_spec`, `read_ui_pack`, `get_ui_graph` | Read | System 1 read set, every stage |
| `mint_ui_spec` | Write, ask | `ui/specs/<screen>.json`, status `minted`; refused if it fails the spec checks, with the clauses; supersedes a bound spec only by listing it |
| `request_preview` | Card | Asks for a Factory preview run. The card shows the command; approving it types the command into the Terminal for the person to run. The agent never runs app code |
| `mint_ui_component`, `mint_ui_template` | Write, ask | Only in a `kind: ui` registry, status `minted` |
| `add_pack_component`, `add_pack_template` | Write, ask | The project agent only, project folders only, with the pack pinned and its registry reachable. The agent sends the full manifest (status `minted` or `none`; `bound` is refused). The card, "Add Table to the pack acme-ui" (or "Change ..." with a diff against the registry's file), is validated first (schema, token groups against the pack registry's tokens and the project's). Approve alone writes the file as `bound` into the pack folder and re-pins here (`ui_pinned`) |

Policy rows (`renderer/policy.js`):

- `READ` deny: `ui/holdout/**` for every stage.
- `WRITE_PATHS`: `ui/specs/` for `compose` only (`ui/previews/` is written by the Factory preview run, never by an agent); `ui/components/` and `ui/templates/` for `catalogue` only, in a `kind: ui` registry; `ui/pack/` for no stage. The pack registry's files are written only by the person's Approve or Bind (above), never by a stage.
- Human only, refused for every stage and by `designc record`: binding a spec, manifest or template; `ui_preview_approved`; `ui_pinned`.
- An ACP agent writing `ui/` directly (outside the tools) is an `unapproved_change`, like the other registry folders.
- The approval card for `mint_ui_spec` shows the spec as a table (slot → component → data → why) and links its previews. Approving the card writes a minted spec. It does not bind it.

## Invariants

- Probabilistic components propose, people decide: agents mint manifests, templates and specs; people bind them and approve previews.
- No agent writes `ui/pack/`, binds a spec or approves a preview.
- The UI graph stays display only.
- Samples are fake. A preview never calls a real API.
- No stage reads `ui/holdout/`. A person writes it.
- designc never runs app code. Rendering and proving happen in the Factory.
- Nothing is guessed: a missing component, state or locator is a clause or an `unresolved` entry, never a default.

## Slices

Each slice names the repo it lands in. Factory slices are detailed in its `docs/ui-contract-verify.md`.

1. **Standalone at work.** The kit in the app repo: bootstrap the pack from one agreed screen, one Lane B screen end to end. No designc or Factory change.
2. **designc: pack and spec.** `kind: ui` registry, Pin and Re-pin, `ui_pinned`, `ui/specs/` loading, spec and state clauses (checks 1–3), Python mirror.
3. **designc: state names join up.** Acceptance, scenario and QA state checks; the walkthrough's state graph step reads the spec.
4. **Factory: preview run** (`factory-s2 preview`). **designc:** Render previews, Approve previews, `ui_preview_approved`, check 4 (enforced, D3: a UI-tagged element's spec must be bound, rendered, and approved after the latest render, with the approved file hashes and spec hash equal to disk). `designc.json` `ui.required: true` (U2, off by default; only boolean `true` counts) extends check 4 to every element of a work item that is a UI element by itself or through an ancestor, with the same clause per element. With no pack pinned the item gets one error: "No UI pack is pinned and this registry requires a screen spec for every UI element: <names> have none. ...". These clauses block only the work items carrying the element (never the project-wide gate), are not shown again on items already frozen or done (a new freeze of such an item is always judged, and an unchanged design still says "already frozen"; headless `gate --item` follows the display), and cannot be waived by a decision (nor can check 4 today). "Not for this one" is not offered, a recorded `screen_spec: none` does not skip the step, and `set_requirement_screen_spec` refuses.
5. **designc: stages.** `compose` and `catalogue` with the UI tools, as new `ROLES` entries in `renderer/agent.js`. Until then the kit skills do the same job outside designc.
6. **designc: handover, built (D5)** (`ui.json`, preview files in the id hash, `done_when: ui:`). **Factory:** the `ui:` check in integration verify, frozen baselines, test-author-first page tests, sabotage cases.
7. **designc: Lane A drafting, built (D8).** The `draft_legacy` tool returns a skeleton from the UI graph or the parity recording (placements with `from`, state names, notes for unnamed controls); `mint_ui_spec legacy:true` writes `ui/legacy/<screen>.json` (same schema as a spec, status `minted`, never bound). The person presses Copy as new spec (no agent tool does) to write `ui/specs/<screen>.json` byte for byte, refused if it exists; a diff panel (`Ui.specDiff`) shows what the copy changed. Gate clauses for a spec with a legacy file: an added or changed placement needs a locator; a removed one needs a bound decision with `removes: [{role, name}]`; a changed template or token-typed prop needs a bound decision with `look: <screen>` and a current approval of the previews. Mirrored in `python/designc/ui.py`.
8. **Both: System 3.** The Factory projects `ui-code`/`ui-visual` rows; designc adds the stages, `catalogue_gap` and the "Record QA escapes" button.
9. **Factory: request parity**, then **designc:** the `.razor` extractor and split-repo `ui.screens`.

## Decisions on the open questions

- **Tokens.** The pack uses W3C tokens and generates closed TypeScript unions from them. Closed groups for the spec: `space`, `color`, `density`, `tone`.
- **Source registry.** A shared UI pack's source registry is a separate `kind: ui` registry folder next to the project registry. The library owner binds it.
- **Page test.** Always generated. The spec gains an optional `file` field.
- **Viewports.** One. No `viewports` field.
- ~~Preview hashes vs pixels.~~ Settled: the approved files are the baseline (Vitest keeps them per browser and platform), and their hashes are what `ui_preview_approved` and the handover pin. The check's threshold covers rendering noise.
- Where previews render: one fixed runner image, so the platform part of the file name never changes. A laptop render is for looking, never for approval.
- Still open (session D2): whether `filtered`-style states should be limited to what parity can record (read-only edges), or allowed freely and listed as uncovered.

## One flow from the project

The agent, composing in a project, finds the pack lacks a component, a prop or a template. Without leaving the project:

1. The agent looks for the real component in the code (`search_codebase`, `read_code`) and calls `add_pack_component` or `add_pack_template` with the full manifest. If the code has none, it says the app needs it first and stops. With no pack pinned, or the pack registry not reachable on this machine, it says so plainly and offers a `catalogue_gap` proposal instead.
2. The tool validates before any card, by the same rules as the pack folder's minting: the schema, and the token groups against the pack registry's tokens and the project's. An existing component changes only with the whole manifest, and the card shows a diff. A file already minted under that name is replaced, and the card says so.
3. One card: Approve means you accept the file as written. It is written to the pack folder as `bound` and the pack is re-pinned here. Any other differences the re-pin brings are listed.
4. Approve re-reads the disk, refuses if the source file changed since the card or `ui/pack` has unsaved edits, writes the source file, re-pins by the same code as Pin (`ui_pinned` is the last write, so a failed step never leaves a false event; the error says what was written), then refreshes so the next `read_ui_pack` sees it. The result tells the person that the pack folder is a separate repo with a change to commit there.

A popup with `host.mode: "modal"` needs a provider of modal behaviour: the agent checks `read_ui_pack` first, and if none, looks in the code. A library component that already has the backdrop, inert page and Escape gets `provides: ["modal"]` through the same `add_pack_component` card (whole manifest, diff shown); if the code has none, the agent says so and offers a `planned` component. The spec is never blocked, it only warns. Next to the UG012 warning the project's UI list also reads the source of the pack's bound components (`source.path`, else the one code map component of that name) and, for one that shows evidence of a modal (`role="dialog"` with `aria-modal`, a native `<dialog>` with `showModal()`, or a known library dialog used as a tag), offers **Mark as modal**: the same approval card, with the evidence in its reason. It is evidence, not proof: Escape and focus are for the person to check.

The project's UI list also shows a registry's minted files with **Bind** and **Bind all minted (n)**: one confirm does the source bind and the re-pin. When the source and `ui/pack` differ it says Re-pin.

### Where each popup's file goes (the setting and what shows)

Set up this folder has a switch, "designc chooses the file for each popup" (`designc.json` `ui.layout`). On is the default and leaves no key; off writes `"own"` and the handover names no popup files. In the UI list each popup's row shows its planned file ("shared" when it is), read only, and nothing when the setting is off or the page has no layout. A popup whose file falls outside its page's code area gets the UG014 warning (see `ui-state-graph.md`). The UI list, the warning and the handover read one plan (`UiLayout.planFor`). A component popped up from pages in two different repos is not shared, since a shared folder cannot span repos.
