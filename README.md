# designc desktop

A system design IDE in which **the design is the source and code is a build output**. It opens a *registry folder* (plain files: a Structurizr DSL model, decisions, requirements, a ledger) and hosts three systems of a design-to-code factory in one window: a design compiler, an as-built code map, and a pipeline and improvement view.

The rule behind every feature: **probabilistic components propose; deterministic components and humans decide.** Agents (LLMs) can draft and suggest. Nothing they produce is written without a policy check and your explicit approval, and the gate that says "ready for handover" is plain code, not a model.

New here? Open [docs/guide.html](docs/guide.html) for a start-to-finish walkthrough of designc and the S2 pipeline. For the daily loop (one requirement to one handover, without the rest of the design blocking you) read section 9 of the guide. Trying one module first? [docs/test-drive.md](docs/test-drive.md) takes it from code map to parity to a build without clearing the whole gate.

![Explorer](docs/explorer.png)

## Contents

- [Quick start](#run-it) and [installers](#build-an-installer)
- [The views](#the-views), one by one, and [Mockups](#mockups)
- [Code map](#code-map), its levels, code quality and coverage
- [Agent panel](#agent-panel), [Langfuse](#langfuse-build-and-improve), [settings](#settings-designcjson), [approving a folder's settings](#approving-a-folders-settings)
- [Formal behaviour with P](#formal-behaviour-with-p): linked to the model, drafted from it, PeasyAI, runtime conformance
- [Recording legacy parity](#recording-legacy-parity), including login and mock mode
- [Registry folder](#the-registry-folder), [command line](#command-line-ci), [health audit and overlay](#health-audit-and-overlay), [selfcheck](#selfcheck-local-ci), [tests](#tests-and-mocks), [code layout](#layout-of-the-code)
- Deeper reference for contributors and coding agents: [AGENTS.md](AGENTS.md) and [ARCHITECTURE.md](ARCHITECTURE.md)

## The views

The activity bar on the left switches views. Menu: View, or the shortcuts shown in tooltips. The bar runs Explorer, Design, Work, Code map, Build and Improve first, then Canvas, Deployment, Agent topology, Parity, Study and Source control. Deployment shows only while the model declares a deployment environment, and Agent topology only while the design has an agent; the menus and the command palette still open them, and a view you are in keeps its icon. The C4 sheet header has **Edit on canvas**, the same view as the Canvas icon.

| View | What it is for | What you do there |
| --- | --- | --- |
| **Design** | The design compiler | Edit the DSL with live lint (DC000 to DC017) and a C4 sheet beside it. Sidebar: findings, decisions (mint, bind, re-bind), requirements, scenarios and fitness functions, agent evals, the **definition-of-ready gate**, grill-me, and **Freeze handover** |
| **Work** | Work items for the build | Backlog and active items, New item, Start, Run gates, Freeze item (against a scoped gate), **Mark built** (the Built gate: needs evidence for every `done_when` entry and, for a repo item, a passing gate at a commit on main). When a repo item that fixed a Jira bug is built, **Record as escape** asks which check now stops that kind of bug (a repo lint rule, a test, a feature-map journey or a designc rule, lowest first) and writes an escape row for you to classify in Improve. A digest at the top says what needs you, what failed a gate, what is built since you last looked and what is waiting, including items over budget. Cards show the pipeline's judge score as a gradient that never decides Built. An item may carry an optional `jira: ABC-123` (its one ticket; set it from the card's **Jira key** button; one key per item, checked across items; the Inbox stops offering an issue an item already holds). Swept Jira issues wait in an **Inbox** for you to accept or dismiss. A bug item lists its bug lines (B1, B2, ...) with a repro-test status each; **Split out** moves one line into its own bug item through a diff card, and **Import bugs** reads a Jira or Azure DevOps CSV you pick (no token, no network) into a new or chosen bug item |
| **Code map** | What the code actually is (as built) | Extract a .NET, TS/JS or F# codebase into a C4 map with evidence, down to **types and methods**, overlaid on the design as drift, with code quality warnings. See [Code map](#code-map) |
| **Build** | The coding pipeline | Agent runs from Langfuse plus ledger events: tokens per passing task, reruns, decision checks, needs-decision items, drift, handover cost forecast against actual |
| **Improve** | Evals and the improvement loop | Escapes by the stage that should have caught them, rule health, proposals, agent activity, ledger integrity, agent evals, factory suite runs, failure modes, eval tasks, judge calibration, escapes in other registries |
| **Explorer** | The registry folder as files | Open the model, decisions, requirements, scenarios, evals. Right-click the model for "Compare with last handover" |
| **Canvas** | Draw the design | **With a code map extracted (and a single-file model), the Canvas button opens the merged map instead** (see [Merged map](#merged-map)); without one it is the classic canvas below. Boxes and arrows that write back to the DSL; connections can start from any side, templates for agent systems. Select a box and press **Enter** (or right-click, **Edit details**) to jump to its declaration in the DSL, in the right file for includes and multi-file models, with name, description, technology and tags as tab stops pre-filled with their current values; save as usual. **F2** or double-click renames. Inside the tags and technology strings, completion offers the common tags and the tags already in the model, and the technologies seen in the code map and already in the model. Right-click, **Move into…** lists only legal parents (a container goes into a system, a component into a container), shows the change as a diff card in the agent panel, and applies it only on Approve; relationships by identifier keep working and dotted-path references are listed as warnings. A small chip on a box names a design pattern the model shows (publish/subscribe, outbox, cache-aside, shared database as an anti-pattern and so on); hover for why, the trade-off and the question a senior would ask. A dashed chip with a question mark is only possible, and says what the model does not show yet. Findings carry the principle behind the rule and the same kind of question, and the design review has a Patterns section |
| **Feature journeys** | Can a user still do the thing, by every way in | Journeys from `features/*.yaml` run once per entry point on a live app (`scripts/feature-run.js`, after the ready probe in `designc.json` `verify.ready`); prints pass, fail or could not run per journey. Nothing is written to the ledger yet; a handover freezes the feature files that touch it, with their screen specs (see `docs/feature-map-contract.md`) |
| **Parity** | Does the new app match the legacy one | Scenarios replayed on both apps by the recorder (`scripts/parity-record.js`), compared on structure, interface text and the shape of data, never the data; findings per step with legacy and new screenshots side by side. A work item can require a pass with `done_when: - parity: all` (see `docs/parity-contract.md`) |
| **Mockups** | Draft a screen live, before any model change | Draw a draft screen spec (`mockups/<name>/spec.json`) beside the agent, with real components if you set them up. Toolbar: New screen, Undo and Redo, Use and Select, **Agreed**, **Start change**, Write acceptance, Write scenario, Copy for Jira. See [Mockups](#mockups) |
| **Deployment** | Where it runs (as designed) | Pick a declared deployment view or a whole environment; click a node to see what is lost and what goes down if it is unavailable |
| **Agent topology** | Who calls what | Agents and the elements they touch, with irreversible calls that lack human approval flagged |
| **Source control** | Git, daily loop | Branch, fetch, pull (fast-forward only), push (never forces), stage, commit. Freezing a handover pre-fills the commit. Compare tab shows a meaning-level diff of the model |
| **Set up** | First-run settings page | Model file, LLM provider and Langfuse; each skippable, with Test connection. Keys come from environment variables or the system keychain; the file never holds one |
| **Agent panel** (right) | One chat with the design agent | Ask, grill, explain a finding or compose a screen in the same conversation; built-in, ACP or AG-UI agents. Every write is a diff card you approve |

**What a requirement will change, on the code map.** Under each requirement's flow in the Design sidebar, **Show on code map** opens the code map in the middle with that requirement's change layer, read only, in yellow: boxes that **will change** (what its work item's landing places for it, or `landings/<requirement>.yaml`), fainter dotted boxes that are **likely** (the requirement's mapped elements that declare `d.code`, shown only while nothing is placed yet) and dashed boxes that are **new**. The bar says "RE-3: 2 will change · 3 likely · 0 new". Pressing another requirement's button, or Next on one, redraws it; **Hide** goes back. It is remembered per registry. A work item's card has the same button for the whole item. **Place changes** (or **Edit in the wizard**) opens the wizard's step 4, the only place the layer is edited; a requirement with no item is offered New item. It never changes a file.

The Design sidebar opens with **Since last look**: what changed in the gate, findings, decisions, drift and extraction since you last marked the registry as seen (display only, never a gate input). View > Terminal (Ctrl+`) opens a shell in the registry folder after you trust the folder; it is for you, no agent reaches it.

Typical flow: sketch or import the design (Canvas, Design, or "Start the design from this map" on a legacy codebase), let lint and the gate tell you what is missing, record decisions, freeze a handover for the build pipeline, then watch Build and Improve for what the pipeline did and where it escaped.

## Mockups

A mockup is a draft screen spec in `mockups/<name>/spec.json`. It never touches the model, the gate, a freeze or a handover. Detail: [docs/mockups.md](docs/mockups.md).

- **Start:** **New screen**, or **Mock up** on a screen in the Code map (it seeds the draft from the code map's controls).
- **Ask the agent to change it.** The agent's edit lands at once, with no approval card, as one undo step; **Undo** and **Redo** step through them.
- **Select, then Ask the agent.** In Select mode, click placements; the chip "N selected" has **Ask the agent** (puts their locators in the chat box) and **Clear**.
- **Real components.** With no mockups the view shows a setup checklist (UI pack, code map, real components, start). **Set up real components** is a four-step wizard: add the kit's preview page, save the dev server address into `ui.preview.url` (and add `server.cors` to `vite.config.ts`), draft the registry and tokens, then Check it. It works with split `repos`. Each file it writes is an approval card.
- **Agree and start the change.** **Agreed** locks the draft (read-only; **New draft from this** copies it). **Start change** asks for requirement, element and screen name, and shows a review card. A component that exists nowhere is added as a *planned component* (the handover lists it as a build item); one that is in the code map gets **Add to pack**.
- **Acceptance, scenarios, Jira.** **Write acceptance** and **Write scenario** fill the usual forms from the mockup and save drafts under `mockups/<name>/`; **Copy for Jira** copies the screen, states, placements and drafts as markdown. Start change carries the drafts into `acceptance/` and `test-scenarios/` on the change branch.
- **Screen state graph.** designc checks each screen's states and transitions: a loading or error state with no way out, no error state when the screen loads data, unreachable states, clicks that match no control, a state whose data says a load failed but whose only way in is a save, a control that leads to a save while nothing says what it saves (UG001-UG011, UG013: a save in flight that leaving the page would not warn about; UG014: a popup's planned file is outside its page's code area). The notes show under the preview and in the agent's edit results, and never block. Each screen in the handover's `ui.json` carries an XState v5 machine and test paths covering every state and transition, so the Factory can build the screen on the machine and write one Playwright test per path. Detail: [docs/ui-state-graph.md](docs/ui-state-graph.md).

## Run it

Needs Node 20 or later.

```
npm install
npm start                      # opens the app
npm start -- /path/to/registry # opens straight into a folder
```

File > Open Sample Registry copies a worked example (the fares engine design, plus a small .NET solution to map) to your Documents folder and opens it.

## Build an installer

```
npm run dist:win    # dist/designc Setup 0.1.0.exe
npm run dist:mac    # dist/designc-0.1.0.dmg
npm run dist:linux  # dist/designc-0.1.0.AppImage
```

The installers are unsigned. On a managed Windows machine SmartScreen or Intune may block them until the build is signed with a company certificate (set `CSC_LINK` and `CSC_KEY_PASSWORD` for electron-builder), so check with IT before handing it to others.

## Merged map

One map per level (containers, components) that puts the design on the code map. A box in both is solid; a design-only box is dashed and says **planned**, placed next to its parent; a built box the design does not know is grey dotted, **code only**. Matching is the drift's (name or `d.aka`) plus a link you write: **Link to...** on a planned or code-only box writes `d.code` on the design element, from the files of the built box. **Suggest links** proposes such pairs as approval cards (no model is called); Approve writes the `d.code`. Select a box for Rename, Arrow to..., Move into... (a diff card), Delete (the usual removal card) and **+ Box**: they are the canvas's operations (`canvas/dsl-edit.js`) and write to the model buffer, so with a change open they land on the change branch's DSL. A box an agent proposes (a Move into card, a link card, or its edit to the model file, while the card waits) draws as a yellow dashed outline until you approve it. With a change open the change layer still shows: touches yellow, affected faint, and a design-diff addition planned in yellow. The layout is the code map's; nothing new lays out.

## Code map

Set `"codebase"` in `designc.json` (or use the Code map view's "Choose codebase folder"), then Run > Extract Code Map (Ctrl+Shift+R). The codebase is only read, never changed. The result is written to `asbuilt/workspace.dsl` and `asbuilt/facts.json` in the registry, so extractions are versioned with everything else, and an `extraction` event goes to the ledger.

**Split repos.** When the app lives in several repositories (an API repo and a UI repo, each with its own git tree), add them from the Code map view (**Add a second repo**, then **Add repo** for each further one; it asks for a name such as `Api` or `Ui`, and an existing `codebase` becomes one of the repos), or declare them in `designc.json` yourself and leave `codebase` out:

```json
"repos": { "Api": "../api", "Ui": "../ui" }
```

Extract Code Map then reads each repo on its own and draws one map. A call the UI makes to a route the API provides becomes an edge across the repos, and every file path in the map starts with its repo key (`Api/src/Orders.cs`), which is also how files open and search. Name the repo on each container with `d.repo` and keep `d.code` relative to that repo. Two repos that each hold a container of the same name are kept apart as `Orders (Api)` and `Orders (Ui)`. Not yet supported with `repos`: `extract.coverage` and `extract.intent`; each says so in the map's unresolved list. Only calls over HTTP, SignalR and queues link across repos, not a package one repo publishes and the other installs.

**Screens (the UI tab).** The Code map's UI tab shows the controls of each screen named in `designc.json` `ui.screens`, read from React (`.tsx`/`.jsx`) source. When no screens are named the tab is not grey: **Find screens** scans each repo (the codebase, each `repos` key, each `references` repo) for `pages`, `views`, `screens` and `routes` folders of React files, proposes one screen per child folder as a diff of `designc.json`, and on Approve writes it and re-extracts. If a repo's front end looks like Angular, Vue, Svelte or Razor/Blazor, the tab says so ("Screens in Web look like Angular; designc has no Angular reader yet") instead of proposing. `ui.screens` takes three forms side by side:

```jsonc
"ui": { "screens": {
  "Tags": ["src/pages/Tags/**"],                        // flat: the codebase
  "Orders": { "Web": ["src/pages/Orders/**"] },         // screen first: one list per repo
  "Web": { "Settings": ["src/views/Settings/**"] }      // repo first: the screens of one repo
} }
```

**Smallest text allowed.** The gate blocks a text size token in `design-tokens/tokens.json` below `ux.minTextSize` (default 12 px; rem is 16 px). Set it in Set up this folder, under Smallest text allowed (px), for a design or a UI pack registry. Blank keeps the default and writes nothing; other keys in `designc.json` and `ux` are kept.

**Attach a UI pack.** In Set up this folder (a design folder only), the **UI pack** section holds one folder field with **Choose folder** and a name (default `ui-pack`). Saving writes that folder under `registries` in `designc.json`, as a path relative to the project with forward slashes (also on Windows; an absolute path only when no relative one exists, such as another drive). The folder must hold `ui/components` or `ui/templates`, or a `designc.json` with `kind: ui`; if you pick the inner `ui` folder you are told to pick its parent. Only that key changes: other registries and every other key stay, clearing the field removes just that key (and an emptied `registries`), and a name that another registry already uses is refused. If several listed registries are UI packs, each is a row. The Design sidebar offers **Pin** straight after saving, with no reopen. The pack folder is only read. The Pin message and the screen-spec step (**Set up a UI pack**, then **Attach an existing pack folder**) lead here.

**Bind a UI pack.** In a `kind: ui` registry, Explorer starts with a UI list of the registry's components and templates, each with its status and any problem the gate names against it. A minted one has a **Bind** button (and **Bind all minted (n)** when there are several): you accept it as written, and only `status` changes to `bound`. A file with unsaved edits, one that does not parse, fails its schema or has a problem is named and left alone. Then open the project that uses the pack and press **Pin** or **Re-pin** in its UI list. Agents never bind.

**UI pack tokens.** A component prop of `type: token` names a group (`space`, `color`, `density`, `tone`) in `design-tokens/tokens.json`. In a `kind: ui` registry the gate checks `ui/components` and `ui/templates` against that registry's own tokens file, and `mint_ui_component` refuses a group the file lacks (with no file it mints and says the file is still needed). **Pin** in a project separates a broken pack (fix it in the pack registry) from the project's tokens: with no tokens file here and a good one in the pack registry, the confirm says it will also copy it; a project file that lacks a group is never overwritten, and Pin names the missing groups.

**One flow from the project (UI pack).** When the agent finds the pack lacks a component or template, it looks for the real one in the code and offers one card, Add Table to the pack acme-ui (`add_pack_component` / `add_pack_template`; the project agent only, project folders with a pinned pack and a reachable pack registry). Approve means you accept the manifest as written: it is written to the pack folder as bound, and the pack is re-pinned here, so Compose's next read sees it. An agent never sets bound. The pack folder is a separate repo, so commit the change there. The project's UI list also shows the registry's minted files with Bind and Bind all minted (n), which bind and re-pin in one confirm. Without a pinned pack, or when the registry is not on this machine, Compose says so.

**Require a screen spec (`ui.required`).** Off by default. Set `"ui": { "required": true }` (or tick **Require a screen spec for every UI element** in Set up this folder) and a work item that changes a UI element cannot be frozen until a screen spec with approved previews covers that element, whether the element is tagged `UI` itself or sits inside one that is. With no UI pack pinned the item gets one error naming its elements. It blocks only the items carrying those elements, not the project-wide gate; items already frozen or done are not shown the error again, but freezing one again is always judged; "Not for this one" is not offered and a recorded `screen_spec: none` does not count. Only `true` turns it on; any other value is read as off and reported.

A top-level key that is a repo key (`codebase`, a `repos` key or a `references` key) whose value maps screen names to pattern lists is repo first; any other key is a screen. With `repos` there is no codebase, so name the repo (the flat form is listed as unresolved). The graph of every repo read together is merged into one, each file path starting with its repo key; a `references` repo is still read when you click Extract on the UI level.

![Code map](docs/codemap.png)

The .NET extractor reads:

| Source | Becomes |
| --- | --- |
| Web, Worker and Exe projects (`.csproj`, `.fsproj`) | Containers. Libraries fold into the deployables that reference them; test projects are skipped |
| EF Core `DbContext` classes | Stores, with the provider from `UseSqlServer` etc., linked to deployables that use them |
| Redis, Blob and Cosmos clients | Stores, named by connection string |
| `AddHttpClient` with a base address from appsettings | Sync edges, matched to projects by launch port or name; other hosts become external systems |
| Service Bus `CreateSender` / `CreateProcessor` | Async edges, matched on queue or topic name |

It never guesses. Anything it sees but can't tie to an element, such as a queue with no consumer in the repo or an HTTP client whose URL matches nothing, is listed under **Unresolved** with its file and line, not drawn.

**Excluding vendored code.** `"extract": { "exclude": ["Ui/public/tinymce/**"] }` in `designc.json` keeps files out of the code map: they are not scanned (no calls, types or Unresolved lines from them) and do not count for `d.code` areas, since an agent never writes vendored files. Patterns mean what `d.code` patterns mean (see Code areas) but are matched against the path the code map lists, so with `repos` they start with the repo key (`Ui/public/...`). A malformed pattern matches nothing and is listed under Unresolved.

**Method and route.** A call is matched to an endpoint on its HTTP method and its full route. The method is read where the code states it: `axios.delete(...)`, `ky.post(...)`, a `fetch` with a literal `method` (a bare `fetch(url)` or options with no `method` is GET), or the member name of a known wrapper (`api.delete(...)`). A call that passes a variable as options or method, or goes through a same-file wrapper that was given none, has an unknown method and matches on the route alone; an endpoint declared for any method (`MapMethods`, `app.all`) matches every call. An endpoint parameter takes any one segment of the call (`/api/widgets/1` reaches `GET /api/widgets/{id}`), `{*rest}` and `*` take the rest of the path, and where two endpoints reach a call the one with more literal segments wins (`/widgets/summary` before `/widgets/{id}`); a `{}` in the call is a value known only at run time and never stands for a literal segment of an endpoint. A route that exists with other methods only (a `DELETE` to a route that only has `GET`), or a call to an endpoint that does not exist yet, is listed under Unresolved with the file and line, the method and route called and the closest endpoint. The dependency edge to that container stays when exactly one deployable owns the endpoints closest to the call (sharing more than a generic first segment such as `/api`; two owners, a dev proxy port or a gateway binding decide, else there is no edge, never a guess), but the call is not counted in "Calls N endpoint(s)". Only a route known by its prefix alone, and SignalR hubs, still match by whole-segment prefix.

**What an agent reads.** `get_code_map` also returns the codebase's own HTTP endpoints (`endpoints`: node, method, route, file:line, handler, the shape a reference map uses) and its data model (`data`: per node its kind, schema, name, column names and file:line, the code-to-procedure `links`, and what the data scanner could not read). They share what is left under the answer's size cap (a section that needs less gives its room to the others); if some do not fit, `leftOut`, always the first key so the cap never cuts it, says how many and how to read the rest: `get_code_map` with `section` (`endpoints` or `data`) and `match` (case-insensitive text on a route, or on a schema, table or column name) answers only that section, filtered, under the same cap. `asbuilt/facts.json` has everything. Elements, dependencies, drift, code areas and unresolved items are never pushed out.

**Endpoint handlers from a factory.** A handler argument that is a call with no arguments, `Name()` or `Type.Name()`, resolves to that field, property or method of the enclosing (or named) type: the handler node points at its declaration. If that declaration answers `Status501NotImplemented`, `StatusCode(501)` or `statusCode: 501`, the endpoint carries `not_implemented: true`, is shown with a "(not implemented)" label in the landing sidebar, and has no Unresolved line.

**Bindings and gateways.** A call whose target is only an environment variable (a SignalR hub URL, a base URL with no path) cannot be traced in the code. Name what it points at in `designc.json`: `"extract": { "bindings": { "VITE_HUB_URL": "Notifications Hub" } }` draws an edge to that element, created as an external system if the code has none. When the calls through that variable also carry a path (`apiClient.get("/v1/orders")` on `VITE_API_BASE_URL`), the bound element is a **gateway**: the caller gets an edge to it (`Calls`, HTTPS), the path is still matched to the routes the API provides, and the match is drawn from the gateway to the API (`Routes to`) instead of from the caller. There is then no direct caller-to-API edge. A path no provider matches is listed under Unresolved with the gateway named.

Matching to the design is by normalised name (`Escalation.Worker` matches `Escalation Worker`). When code and design use different names for the same thing, put `"d.aka" "<code name>"` on the designed element. Drift appears in the Code map sidebar, as amber on the map, in the sheet's title block, and in the Build dashboard:

- **In code, not in the design:** an undeclared dependency, or an element the design doesn't have.
- **Designed, not found in code:** dotted edges on the map, and designed elements with no match.

**Code areas** in the sidebar compare each element's `d.code` (see [Code areas](#code-areas-dcode)) with every file in the codebase (any type, so `db/migrations/*.sql` counts; the folders extraction skips, such as `bin`, `obj`, `node_modules` and dot-folders, do not): how many files each pattern matches, which patterns match none, and which files are in no area. An exact path that names a folder (`src/Api` with files under it) says so and suggests `src/Api/**`, because an exact path matches one file. It is information only, never a finding or a gate clause. A map extracted before this existed says "Re-extract to see code areas".

With no design yet, "Start the design from this map" turns the as-built model into `model/workspace.dsl`, which is the quickest way into a legacy codebase.

**References (legacy repos).** Each read-only reference in `designc.json` `references` (Set up, Read-only references) gets a row under **References** in the Code map sidebar. **Extract `<key>` code map** runs the same deterministic extraction on that folder and writes `asbuilt/facts-<key>.json` (`designc.reference.map/1`). It never changes the canvas, drift, code areas or the gate, and `designc.json` `extract` settings do not apply to it. Agents read it with `get_code_map` and `reference: "<key>"`: elements, dependencies with evidence, HTTP endpoints with their handlers, and unresolved items, so Grill-me's parity diagnosis and a coding agent can compare the legacy structure with the new one instead of searching files. The headless MCP server serves the same answer. A freeze copies each extracted map into the handover as `references/<key>.map.json` and names it in `handover.yaml` (`map`); a reference with no map is noted at freeze, never blocking.

### Data scanner (dbt first)

Extract Code Map also reads the data model in the codebase into `asbuilt/facts.json` under `data`: models, sources, seeds, snapshots and procedures, the `ref()` / `source()` lineage between them, columns with types, descriptions and constraints, and what could not be read. Nothing is run: no dbt install, no warehouse connection and no `target/` folder are needed, and the map's Data level draws it (below). The shape is neutral (`docs/data-facts.schema.json`): the map reads that shape, never dbt, so another source can map onto it later.

The default reader, `dbt-files`, follows dbt's documented conventions. It finds every `dbt_project.yml` in the codebase (a monorepo with dbt in a subfolder, or several dbt projects, need nothing special) and honours `model-paths`, `seed-paths`, `snapshot-paths`, `macro-paths` and `test-paths`. `dbt_packages/`, `target/` and `logs/` are skipped. It reads:

- **SQL and Python models:** lineage from `ref('x')`, `ref('pkg', 'x')`, `ref('x', v=2)` and `source('s', 't')`, with either quote style. Jinja is not rendered, so a ref inside `{% if %}` still counts, a ref in `{# #}` does not, and a ref built from a variable goes to Unresolved.
- **Property files:** every `.yml` or `.yaml` under those paths with `models`, `sources`, `seeds` or `snapshots`: columns (`data_type`, `description`), `config.contract.enforced`, `constraints`, `tests` and `data_tests` (short form, map form and dbt 1.10 `arguments`), `dbt_utils` and `dbt_expectations` tests as custom constraints, and versioned models (one node, with its version files listed).
- **Config:** `materialized` and `schema` from `{{ config(...) }}`, then the property file, then the `models:` tree in `dbt_project.yml` by folder.
- **Procedures:** `CREATE [OR REPLACE] [SECURE] PROCEDURE` in `.sql` and macro files (`$$` and quoted bodies). A procedure whose body names a model or table that resolves to exactly one node gets a `calls` edge; an ambiguous name is listed under Unresolved, never guessed.

With `auto` and a dbt project found, `.sql` files that declare a `CREATE TABLE`, `VIEW` or `PROCEDURE` outside every dbt project are not read (the two readers do not run together). One row in `data.unresolved` says how many, names the first three and points at **Settings, Data scanner, Loose SQL files**, which reads them instead. `data.roots` and `extract.exclude` are respected, so a file you excluded is not counted.

Bad YAML or SQL never stops the scan: the file is listed under `data.unresolved` with its line and why. Every node and edge carries the file and line it came from.

To choose the reader or limit where it looks, use **Help, Open settings** and the **Data scanner** section (no hand editing needed). It writes `designc.json`:

```json
"data": { "adapter": "auto", "roots": ["warehouse"] }
```

`adapter` is `auto` (`dbt-files` when a `dbt_project.yml` exists, else `sql-ddl` when there are `.sql` files with `CREATE TABLE/VIEW/PROCEDURE`, else no `data` at all), `dbt-files`, `dbt-manifest`, `sql-ddl`, or `off`. `roots` limits the search to folders inside the codebase (with `repos`, start them with the repo key, like `extract.exclude`). `manifest` is the manifest file for `dbt-manifest`: pick it with the **Choose manifest** button in settings. `dbt-manifest` is opt-in only: `auto` never picks it and nothing reads `target/manifest.json` unless you name it. Working with a monorepo on Windows? See [docs/data-scanner.md](docs/data-scanner.md).

#### The Data level (C7b)

When `facts.data` has nodes the Code map gets a **Data** level beside Context, Containers, Components, Code and UI. Every model, source, seed, snapshot and procedure is a box; `ref`, `source` and `calls` are arrows drawn from upstream to downstream (a procedure sits downstream of the model it calls). The layout is the Code map's own. Click a box for its columns, constraints, upstream and downstream, and the lines that prove it (each row opens the file). A folder with only a data model and no .NET or JS project is a valid map: Extract succeeds and the Data level is the whole map.

Where a C# or JS/TS file passes a Snowflake procedure's name in a string (`"CALL ops.refresh_order_totals(?)"`, or `"ops.refresh_order_totals"`), the extractor adds a link from that code element to the procedure, with the line as evidence (`facts.data.links`). Exact name, case-insensitive; the schema may be left out only when the name fits one procedure; a bare word with no `CALL` and no schema is never linked; two procedures that fit go to `unresolved`. Test files are skipped.

The Data level groups nodes by schema (and by project when the codebase has several dbt projects) in plain boxes. Past 150 nodes the largest groups collapse into one box with the node count; click a group to open or collapse it. The wizard's level switcher has the same Data button.

With a change open, select a data node and use **Touches**: the unit's landing gets `node: data:<project>.<name>` (the same file and format as any touch, so "every unit has touches" and the manifest's `touches` count it unchanged). What is downstream in the data model is **affected** (faint dotted outline, listed in the panel): the marts that ref a touched staging model, a procedure that calls a touched model. A touched or affected procedure also marks the code elements that call it (`facts.data.links`) as affected on the Containers and Components levels.

### Languages

.NET (`.csproj`, `.fsproj`) is the deepest: stores, HTTP and Service Bus edges, routes. JS/TS packages (SPA, Node API, library) and Express routes, and outbound `fetch`/`axios`, SignalR and Service Bus calls are read too. Types and methods (below) are read for C#, TS/JS and F#.

### Levels

The switcher on the Code map runs **Context, Containers, Components, Code**: C4 levels 1 to 4. Double-click a container to scope Components to it, a component to open its types, empty canvas or Backspace to go up. Components come from function classes, controllers, libraries, first folders and `extract.components` overrides in `designc.json`.

### Code level (C4 level 4)

Code shows the **types** (class, record, struct, interface, enum, module) of one component and the types they use in other components, with edges `inherits`, `new` and `uses` resolved by name inside a container. A name declared twice in one container is listed under Unresolved rather than guessed. Select a type for its methods, worst complexity first, with file and line.

Cyclomatic complexity, size and coupling are computed by designc itself (pattern-based, no compiler). Limits: C# property accessors and operators are not measured; TS/JS object-literal methods and UMD-wrapped files are not; F# type headers must keep `=` on the first line and a `let` bound to a lambda counts as a value. These numbers are for review, not precise to the compiler.

### Code quality (warnings, never blocking)

Set limits in `designc.json`:

```json
{
  "quality": { "cyclomatic": 10, "crap": 30, "methodLines": 60, "coupling": 8, "typeMethods": 20 },
  "extract": { "coverage": ["**/coverage.cobertura.xml", "coverage/lcov.info"] }
}
```

A number is a maximum; `{ "min": n }` or `{ "max": n }` say it explicitly. A breach is strictly beyond the limit. Methods are judged one by one and rolled up as worst value and breach count per type, component and container, shown as badges on every level, in the type panel, and in Problems (click to open file and line). They are warnings only: they never reach the gate and the Python CLI does not know them. CRAP needs coverage: Cobertura (coverlet) and lcov reports named by `extract.coverage` are read at extraction, and **with no coverage CRAP is unknown (`?`), never zero**. Coverage is as fresh as the last extraction. Paths in reports are matched by trailing segments because CI roots differ; an ambiguous match is not guessed.

More checks plug into a registry without touching the judge or the UI: `Quality.register({ id, code, title, scope, better, value })` in `renderer/quality.js`.

## Langfuse (Build and Improve)

designc reads agent runs from Langfuse and ties each one to the design: which element it worked on, which task and decision it served, how many attempts it took, what it cost, and why it failed.

- **Build:** tokens per passing task, pass rate, cost per element, recent failed runs with a link into Langfuse, and tagging gaps (runs that can't be tied to the design).
- **Design sheet:** the badge menu switches boxes between lint findings, agent failures and agent cost.
- **Improve:** tasks that took three or more attempts, failed or escalated are suggested as escapes; one click records one in the ledger with its trace ids.

It uses the **Observations API v2** and **Scores API v3**. The older `GET /api/public/traces` and v1 observations reads stop working on Langfuse Cloud on 16 November 2026 and on self-hosted v4, so nothing here depends on them. Self-hosted Langfuse v3 doesn't have the v2 API; the app says so if it gets a 404.

### Settings

```json
"langfuse": {
  "baseUrl": "https://cloud.langfuse.com",
  "publicKeyEnv": "LANGFUSE_PUBLIC_KEY",
  "secretKeyEnv": "LANGFUSE_SECRET_KEY",
  "lookbackDays": 14,
  "tags": ["designc"],
  "fields": { "system": "system", "element": "element", "task": "task", "decision": "decision", "outcome": "outcome", "attempt": "attempt" },
  "outcomeScore": "task_passed",
  "sampleFile": ""
}
```

Keys come from the environment variables named here, never from the repo. `start` is optional: a shell command (a leading `~/` is expanded) that starts a local Langfuse. When nothing is listening at `baseUrl`, Improve and Build show a Start Langfuse button that runs it after the usual folder-trust prompt. `sampleFile` loads a local file in the same response shapes instead of calling Langfuse; the sample registry uses it, and it's ignored once real keys are set.

### The assumptions, and how to change them

| Assumption | Default | If yours differs |
| --- | --- | --- |
| Runs are tagged | `designc` | Set `tags` to your tag, or `[]` to read every trace |
| Trace metadata names the design element | `element` | Set `fields.element` to your key |
| …and the task, decision, system, attempt | `task`, `decision`, `system`, `attempt` | Set the matching `fields` entries |
| Pass or fail | `outcome` metadata, else a `task_passed` score (1 = passed), else "error" if any observation is ERROR | Change `fields.outcome` or `outcomeScore` |
| Element names match the design | Normalised name match, or `d.aka` | Add `d.aka` on designed elements |
| Cost | Langfuse's `totalCost`, shown in dollars | — |

The .NET side of the convention for the MAF harness is in `integrations/DesigncTelemetry.cs`: a `BeginRun` scope that puts the keys in OpenTelemetry baggage, and a processor that copies them onto every span as `langfuse.trace.metadata.*` with the `designc` tag. It is a sketch, not compiled here, so check the source names against your MAF version.

## Agent panel

Ctrl+Alt+I, or the chat icon at the bottom of the activity bar. There is one agent and one conversation; you never pick a role. Ask it to explain a finding, grill you on the design, record a decision or compose the screen spec, one after the other, and it keeps the context. The app picks the agent from the folder you opened:

![Agent panel](docs/agent.png)


| Folder | Reads | Needs your approval |
| --- | --- | --- |
| Project (and domain pack) | the model, findings, gate, decisions, registry files, code map, codebase search, the UI specs and pack, imported requirement pages, legacy parity | `propose_model_edit`, `mint_decision`, `write_check`, `set_check`, `move_check_to_model`, `propose_requirement_draft`, `mint_acceptance`, `record_model_gap`, `map_requirement`, `mint_test_scenarios`, `mint_quality_scenario`, `mint_ui_spec`, `add_pack_component`, `add_pack_template`, `request_preview`, `propose_cause` and the like |
| UI pack registry (`kind: ui`) | the same reads, without telemetry | `mint_ui_component`, `mint_ui_template`, `request_preview` |
| Study notebook | the topic and its sources | `add_source`, `add_finding`, `answer_question` |

Improve's error-analysis buttons open a second conversation for that work (it reads past runs and writes `proposals/` and `factory/tasks/` only, and is recorded as S4). While it is open the panel says what it is about, and **Back to the design chat** returns to the first conversation, untouched. With an ACP agent each conversation has its own connection and session (its tool list differs), so the design agent keeps its context while you are in the Analyst chat; nothing disconnects an agent except New chat on that conversation or opening another folder.

**Skills.** The steps for one kind of job (shape the model, grill the design, land a requirement, draft a requirement, acceptance and scenarios, diagnose parity, compose a screen, explain, the UI pack, study research, review past runs) are files in the app, `skills/<name>/SKILL.md` (a `name` and a `description` that says when to use it, then the steps). The agent sees the list of skills that fit the folder and loads one with the read-only `load_skill` tool; a button that starts a job sends the skill with its request. A skill grants no permission: tools, approval cards and write paths depend on the folder only. Skills ship inside the app and are never read from your design folder or codebase. External ACP and AG-UI agents get the same list and the same tool.

**Settings from the old roles still work.** `designc.json` `agents.<role>` keys (`architect`, `grill`, `tutor`, `compose`, `catalogue`, `analyst`, `researcher`) are read as before: a role's own `allow`/`ask` replaces that role's tool list before the folder's agent joins them; a `deny` on any of the roles that folder merges (project: architect, grill, tutor, compose; pack: catalogue, tutor) denies that tool for the whole agent, because deny wins; `instructions` are added to the prompt. A new `agents.design` key (`allow`, `ask`, `deny`, `instructions`, `model`) applies to a project or pack folder and its `allow`/`ask` replace the joined lists. The model is the first set of: `agents.design.model`, then the old roles in this order: project `architect`, `grill`, `tutor`, `compose`; pack `catalogue`, `tutor`; notebook `researcher`; Improve's conversation only `analyst`; else `llm.model`. Nothing is deleted or rewritten.

The agent teaches system design while you design: it explains in plain words, ties the answer to your model, names sources and ends with one question. Use "Ask the tutor" on a finding. When you answer "I don't know" to a grilling question, a technical question is researched and answered with options, sources (or a statement that it is unsourced) and a recommendation, and you choose; a business question is never answered by research, the agent says who should answer and offers a `PROPOSED:` business decision. The agent can also map an imported requirement page to design elements (`map_requirement`), and draft acceptance criteria (`mint_acceptance`); both are diff cards you approve. A page's images (mock-ups in `<page>.assets/`, which the Confluence and Jira fetch scripts fill) reach the agent as pictures: a test scenario can cite an image region instead of a sentence, and an acceptance criterion drafted from a mock-up carries locators that become Playwright assertions (see `docs/requirement-import.md`, Images).

How it stays governed:

- **Fail closed.** The agent can only call tools its folder lists; anything else, including made-up tool names, is refused and the refusal goes back to the model. Deny always wins.
- **Validate, then ask.** A model edit is checked deterministically first (its `find` must match the model exactly once); only a valid change reaches you, as a diff.
- **Nothing is written without Approve.** Decisions and proposals are created as `minted`. Binding stays a human action outside the panel, and no agent can run checks, edit code or touch the ledger directly.
- **Everything is recorded.** Every tool call (allowed, denied, approved, declined) and every turn's token count goes to `ledger/agents.jsonl`, so Improve and the value metrics can see what the agents did.

The panel includes your editor selection and a short workspace summary with each message. It talks to the same model provider as grill-me (`llm` in `designc.json`); the model must support tool calling.

**Switching models.** The chip beside Send (for example `Claude Sonnet 5.5 · Vertex ▾`) opens a quick-pick like VS Code's: models grouped by provider, a tick on the current one, type to filter, arrow keys, Enter and Esc. Choose **Other model id…** to type any id, or **Manage models…** to open Set up at the model provider. The choice is written to `designc.json` and applies to the next turn, with no restart. It lists the providers you saved on the Set up page (`llmProviders`, below) and the current one; a gateway's models come from its `GET /models`. Choosing a Vertex model first checks your Google credentials and, if they are missing, shows the `gcloud auth application-default login` hint instead of switching. When the current role has its own `agents.<role>.model` the chip shows it with `(role)`; edit that in the file. Per-role overrides:

```json
"agents": {
  "architect": { "model": "claude-opus", "instructions": "Prefer ownership over locking for new entities." },
  "analyst": { "deny": ["search_codebase"] }
},
"llm": { "baseUrl": "…", "model": "claude-sonnet", "apiKeyEnv": "DESIGNC_LLM_API_KEY", "litellmMetadata": true }
```

`litellmMetadata` adds LiteLLM's `metadata` (tags `designc` and `ide-agent`, the role and session) so IDE agent turns land in Langfuse under the same convention. Leave it off for gateways that reject unknown fields.

### Any agent, any model: ACP

The agent menu at the top of the panel lists two kinds of agent:

- **designc (gateway):** the built-in loop above. It is model-agnostic through the gateway: any model LiteLLM routes that supports tool calling.
- **ACP agents:** any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com). designc is the ACP client; the agent runs as its own process with its own model and login. Presets:

| Agent | Command |
| --- | --- |
| Claude Code | `npx -y @agentclientprotocol/claude-agent-acp@0.118.1` |
| Codex | `npx -y @zed-industries/codex-acp@0.16.0` |
| Gemini CLI | `npx -y @google/gemini-cli@0.74.1 --acp` |
| GitHub Copilot | `copilot --acp --stdio` |

Adapter package names move quickly; if a preset fails to start, check the agent's docs or the ACP registry. Add or override agents in `designc.json`; a MAF host with an ACP adapter plugs in the same way:

```json
"acpAgents": {
  "maf": { "label": "MAF harness", "command": "dotnet", "args": ["run", "--project", "../harness/Designc.AcpHost"] },
  "gemini": { "enabled": false }
}
```

What designc does for an ACP agent:

- Starts it with the registry as its working directory and speaks ACP v1 over stdio (newline-delimited JSON-RPC). Tool calls are treated as upserts, so a v2 agent's `tool_call_update` stream renders too.
- **Gives it designc's tools as an MCP server** named `designc`: the same tools as the built-in agent, filtered by the folder's agent. The server is a small stdio process (`designc-mcp.js`, run with Electron's own Node) that forwards to the running app over 127.0.0.1 with a per-run token, so the role policy and approval cards apply unchanged.
- **Shows its permission requests** (`session/request_permission`) as cards with the agent's own options, such as Allow once or Reject.
- **Keeps the panel quiet.** The agent's own line for a call and designc's approval card for it are one entry, worded "wants to edit" until you approve (then "edited", or "not changed"). Finished reads and searches fold into one line, "Looked at 14 things", that opens to the list; anything waiting, declined, failed, a write or a permission request never folds. The log follows new output only while you are at the bottom, sections you opened stay open, and a **Waiting for you** button jumps to a card that needs an answer when you have scrolled up. A raw file write shows the changed lines with context and says how many unchanged lines it left out.
- **Governs file writes** (`fs/write_text_file`): writes outside the registry are refused (the codebase is read-only here; code changes go through the coding pipeline), the agent may only write its folder's paths (project: `model/`, `decisions/`, `acceptance/`, `ui/specs/`, `ui/legacy/`; pack: `ui/components/`, `ui/templates/`; Improve's conversation: `proposals/`, `factory/tasks/`; notebook: none), a decision can't be written as bound, and everything else is a diff you approve.
- **Lets it read** the registry and the configured codebase through `fs/read_text_file`, nothing else.
- **Flags bypasses.** An external agent can still change files directly with its own tools. Anything that changes in the registry during an ACP turn without an approved write is flagged in the panel and recorded as `unapproved_change` in the ledger.
- **Records** its tool calls, permission answers, writes and turns in `ledger/agents.jsonl`, tagged with the agent name, next to the built-in agent's.

**With the app closed.** `designc-mcp.js` also runs on its own under plain `node`, no Electron and no `DESIGNC_MCP_URL`. Register it in Claude Code with:

```
claude mcp add designc -- node /path/to/designc-mcp.js --registry /path/to/registry
```

The registry is `--registry <dir>`, else `DESIGNC_REGISTRY`, else the current folder. Four read tools are available, served from the files on disk with the same names and answers as the app: `read_model`, `get_findings`, `get_gate`, `get_code_map` (from `asbuilt/facts.json`). Every other tool answers `designc app not running: <name> needs the designc app open on this registry`. If `DESIGNC_MCP_URL` points at an app that is not listening, the server falls back to this mode.

### Language server (LSP)

`lsp/server.js` is a stdio language server over the headless core, so an editor or Claude Code shows designc's findings with the app closed. Run it with `node lsp/server.js --stdio` (`npm run lsp`).

What it gives:

- Live findings: the same rows as the app's Problems view (model parse errors, DC and AG findings, suppressed ones left out), on the file each lives in, including `!include`d `.dsl` files.
- YAML errors in `decisions/`, `requirements/`, `proposals/`, `acceptance/` and the other registry folders, ledger (`ledger/*.jsonl`) parse errors, and duplicate proposal ids.
- Hover and completion for `d.*` properties and their values in `.dsl` files.
- Go to definition and find references for an element, from a DSL identifier or name, from `binds`/`elements`/`artifact` in `decisions/`, `requirements/`, `work/`, `proposals/` and `scenarios/`, and from `promoted_against` in a bound decision. They follow `!include` files; `!include` itself goes to the included file.
- Rename (with prepare): put the cursor on an identifier to rename the identifier, or on a name string or a YAML name to rename the name. The one `WorkspaceEdit` updates every DSL reference (views included) and every YAML reference above (`promoted_against.element` and `.name` text in bound decisions too), never `handovers/`. Before returning it, the server re-parses the result and requires that the model changed only by that rename (a name change, or no change for an identifier); otherwise it refuses with the first difference. It never changes a `promoted_against` hash. A bound decision on a renamed element then shows the existing `changed since promotion` clause, and you re-bind it with Rebind all in the app (the rename's log line lists them).
- Rename refuses, with a reason: a model with parse errors, an identifier that is invalid, reserved or already used, a name already used by another element or reading the same as a sibling, a dotted identifier, a name shared by two elements, a cursor on nothing, and a YAML file the server cannot edit safely (an anchor, or a multi-line list that mentions the old name).
- Code actions: `Set d.x: value` for a finding whose hint is `set d.x: a | b`, and `Record a decision for DCnnn` (a new `decisions/<id>.yaml`, offered only when the client supports `documentChanges` and file creation).
- Unsaved edits are checked: the open buffers overlay the files on disk. The server is read-only and never writes the registry: every change is an edit the client applies.

What it does not give yet: `work/` and code-quality problems.

**In the app.** The editor's markers, hover, completion, go to definition, find references, rename and quick fixes all come from this same server. The app forks `lsp/server.js` with `--node-ipc` when a folder opens and relays its messages over Electron IPC (no extra dependency). Rename in the editor applies the server's edit to open buffers (undoable) and to closed files on disk. Problems and the gate still use the in-process rows.

The registry is the nearest folder above the document that holds `designc.json`, else `--registry <dir>`, else `DESIGNC_REGISTRY`, else `initializationOptions.registry`, else the first workspace folder with a `designc.json` or `model/workspace.dsl`. Open the registry folder (or set `--registry`); the app need not run.

**Claude Code.** A local plugin with a `.lsp.json` at its root (the `lspServers` fields are `command`, `args`, `extensionToLanguage`, and more; checked against the plugin docs, code.claude.com/docs/en/plugins/manifest-reference#lspservers):

```json
{
  "designc": {
    "command": "node",
    "args": ["/path/to/Designc/app/lsp/server.js", "--stdio"],
    "extensionToLanguage": { ".dsl": "structurizr", ".yaml": "yaml", ".yml": "yaml", ".jsonl": "jsonl" }
  }
}
```

The bare name-to-config form above is confirmed against the Claude Code docs (`lspServers` is the wrapper key only when declared inline in `plugin.json`). `claude plugin validate` does not check `.lsp.json`; an invalid entry makes the whole file skipped, shown in the `/plugin` Errors tab. Each file extension gets one server (the first registered wins), and the example claims `.yaml` and `.yml`. No live Claude Code session was run with it.

**VS Code.** VS Code needs an extension to talk to any server. Use a generic LSP client extension pointed at `node /path/to/Designc/app/lsp/server.js --stdio`, with a document selector for `**/*.dsl`, `**/*.yaml` and `**/ledger/*.jsonl`. A designc VS Code extension is not shipped.

The limit to be clear about: designc governs everything that flows through ACP and its own MCP tools. It does not sandbox the agent process. What an agent does with its own native tools depends on that agent's permission settings, so leave its auto-approve modes off, and run it inside the MAF harness under ACS where you need hard enforcement rather than detection.

For offline demos, `dev/mock-acp-agent.js` is a scripted ACP agent that uses the MCP bridge, asks permission, writes through the client and tries a write the policy refuses:

```json
"acpAgents": { "mock": { "label": "Mock agent", "command": "node", "args": ["<path>/dev/mock-acp-agent.js"] } }
```

### Your own agents as services: AG-UI

The third kind of agent is a remote service that speaks [AG-UI](https://docs.ag-ui.com/introduction), typically a MAF host exposing agents with `MapAGUIServer`. This is the governed path: the agent's own tools run in the host under ACS, so enforcement happens there rather than being detected afterwards.

```json
"aguiAgents": {
  "maf-architect": { "label": "Architect (MAF)", "url": "http://127.0.0.1:5100/architect",
                     "headers": { "Authorization": "Bearer ${env:DESIGNC_MAF_TOKEN}" },
                     "clientTools": true, "sendState": true }
}
```

Header values can reference environment variables as `${env:NAME}`, so tokens stay out of the repo.

Each run POSTs the conversation, designc's tools as **frontend tools** (the same role-filtered tools as the other agents), the design as **shared state** (model revision, findings, gate, drift, decisions) and the role instructions as **context**. designc then:

- streams text, reasoning, steps and backend tool calls with their results;
- keeps the agent's own state from `STATE_SNAPSHOT` and `STATE_DELTA` (shown under "Agent state");
- runs frontend tools the agent calls under the role policy and approval cards, once per tool call id, and sends the results in the next run;
- turns a `RUN_FINISHED` interrupt (MAF's `ApprovalRequiredAIFunction` produces `reason: "tool_call"` with the function call in `metadata.agent_framework`) into an approval card, then resumes the thread with `resume: [{ interruptId, status: "resolved", payload: { accepted } }]`, or `status: "cancelled"` on Stop. Each interrupt is resolved at most once;
- records runs, frontend tool calls and approvals in `ledger/agents.jsonl` with `via: "agui"`;
- allows registry writes by the host for 30 seconds after an approval; any other registry change during the turn is flagged as `unapproved_change`.

`integrations/maf-agui-host/` is a sketch of the host (Grill-me and Architect, gateway client, registry tools with approval-gated writes, bearer check). It has not been compiled. For offline demos, `dev/mock-agui-server.js` behaves like a MAF host: frontend tool call, backend tool, shared state, and an approval interrupt that only writes after the resume says accepted.

| Agent kind | Where the loop runs | Governance | Best for |
| --- | --- | --- | --- |
| designc (gateway) | Inside the app | App policy and approvals | Quick use with any model |
| ACP | The agent's own process | Policy on what crosses ACP; bypasses detected | Off-the-shelf coding agents |
| AG-UI | Your agent service (MAF) | ACS in the host; approvals in designc | Your governed agents, shared with the pipeline |

This built-in loop runs inside the app, not on MAF. It uses the same contract as the MAF harness (role, tools, policy, ledger), so the panel can later be pointed at a MAF host instead, for example over AG-UI, without changing the UI.

For offline demos, `node dev/mock-gateway.js` serves a scripted session: set `llm.baseUrl` to `http://127.0.0.1:8765/v1`, `llm.model` to `mock` and `DESIGNC_LLM_API_KEY` to anything.

## The registry folder

| Path | Holds |
| --- | --- |
| `model/workspace.dsl` | C4 model with `d.*` design properties. The properties themselves (kind, allowed values, inspector help) are defined once, in designc's own `metamodel/designc.yaml`; after editing it run `node scripts/gen-metamodel.js` (a test fails while the generated `renderer/metamodel-data.js` is stale) |
| `behaviour/*.p` | P models, one per protocol |
| `requirements/*.yaml` | Jira keys the design answers |
| `decisions/*.yaml` | Decisions: `minted`, then `bound` by a human, each with `checks`; optional `item: <work item id>` names the spike this decision is the finding of |
| `requirements/*.yaml` from import | Requirement stubs made from exported pages (`.html`, `.md`) with the ⇩ button in the Requirements section: a review shows new, changed, unchanged and not importable pages, and page text is never stored. Word, PDF, Confluence and Jira converters are in `scripts/` (`convert-pages.py`, `fetch-confluence.py`, `fetch-jira.py`, `sweep-jira.py`); see `docs/requirement-import.md` |
| `jira-mapping.yaml` | Optional. Maps Jira labels and components to a requirement's `risk`, `data_class` and `repo` at import (highest risk wins). Ships empty; `fetch-jira.py --discover` lists the names in use. See `docs/requirement-import.md` |
| `inbox/<KEY>.yaml` | Jira issues swept by `scripts/sweep-jira.py` (yours, created or updated recently), waiting in the Work view for you to accept (becomes a new work item) or dismiss (`inbox/dismissed/`, never swept again). Nothing is written to `work/` without you |
| `work/*.yaml` | Work items: a requirement with elements, or a target of `document`, `jira` or `investigation`, an optional `kind` (`feature`, `bug`, `performance`, `refactor`, `spike`; confirmed in the Work view, which writes the one line), plus `repo`, `writes`, `depends_on`, `done_when` and, on a repo item, `evidence` (what is wrong that it fixes: `{ parity: <scenario>, step: <n> }`, `{ jira: KEY }` or `{ escape: <id> }`; New item from a failing Parity step and Fix as repo item in the Inbox write it). Human-written (Work view, New item) |
| `acceptance/*.yaml` | Acceptance criteria per requirement. `verified_by` lists how each is checked: `ui` (the default, so older files mean what they did), `api`, `event` or `p`. A UI criterion names an element and carries states, locators and cases; any other needs only `given`/`then` cases (`when` optional), an element is optional, a criterion verified by `p` also carries `p: {test: <P test case>, events: [<P events>]}` (see below), and `terms` may list the domain-pack names it uses (an unknown term is a note, not a blocker). Gate input; a handover copies them all and turns the UI ones into Playwright spec skeletons |
| `design-tokens/tokens.json` | W3C design tokens, judged by the gate for text size and copied into every handover |
| `scenarios/*.yaml` | Quality attribute scenarios with fitness functions, optional `importance` and `difficulty` |
| `evals/*.yaml` | Agent evals: the command, results file and thresholds that judge an agent. Human-written; no agent role may write here |
| `proposals/*.yaml` | Improve proposals, same lifecycle |
| `handovers/*.yaml` | Frozen handovers, written by Run > Freeze Handover |
| `asbuilt/` | The last code-map extraction: `workspace.dsl` and `facts.json` with evidence |
| `telemetry/` | Sample Langfuse data (sample registry only) |
| `parity/` | Legacy parity: `scenarios/*.yaml` (role and name steps; write them or draft them from legacy Playwright tests with `scripts/parity-import.js`), `baselines/`, `reports/` and `shots/` written by the recorder. Shots are not in git |
| `ledger/*.jsonl` | Append-only events, one JSON object per line: `checks.jsonl`, `pipeline.jsonl`, `designc.jsonl`, `agents.jsonl` hold designc envelope v1 events; `sessions.jsonl` holds harness envelope v1 records (grill-me / MAF session and charter events, adopted as-is) |
| `study/*.yaml` | Study topics, in a study notebook only (`designc.json` `kind: study`): a question, sources, findings, your questions, PoCs, your opinion and status |
| `designc.json` | Settings |

Everything is plain files, so git is the review and history layer: binding a decision is an edit you commit and review like any other.

### Ledger events

The pipeline appends lines like these; the app watches the folder and updates live. The pipeline is optional and any coding agent can be one: the kinds it may write, and that `element` is an `elements.json` id, are in `docs/pipeline-contract.md`.

```json
{"schema_version":1,"by":"pipeline","kind":"task","task":"T-01","element":"Bookings DB","status":"passed","reruns":0,"turns":9,"tokens_in":48000,"tokens_out":13000,"cost":0.42,"model":"sonnet"}
{"schema_version":1,"by":"pipeline","kind":"check","decision":"D-0001","check":"p check -tc tcOptimistic","outcome":"pass","source":"pipeline"}
{"schema_version":1,"by":"pipeline","kind":"needs_decision","id":"ND-0003","task":"T-06","element":"Escalation Worker","question":"…","status":"open"}
{"schema_version":1,"by":"pipeline","kind":"asbuilt_edge","from":"EscalationWorker","to":"SurchargeEngine"}
{"schema_version":1,"by":"pipeline","kind":"escape","id":"E-0008","element":"Weather Feed Adapter","description":"…","code":"DC004"}
{"schema_version":1,"by":"pipeline","kind":"false_positive","code":"DC003","element":"Fares Portal"}
{"schema_version":1,"by":"pipeline","kind":"item_budget","item":"W-01","status":"exceeded","limit_tokens":200000,"spent_tokens":260000}
{"schema_version":1,"by":"pipeline","kind":"item_judge","item":"W-01","judge":"ux","score":0.82,"threshold":0.8,"outcome":"pass","commit":"e840be7"}
{"schema_version":1,"by":"pipeline","kind":"handover_closed","handover":"20261003-ab12cd34","outcome":"delivered"}
```

`event_id` and `ts` are optional for external (pipeline) writers — the app's single append path stamps them if missing. Token spend on a `task` splits as `tokens_in`/`tokens_out` (`Ledger.totalTokens` sums them) plus an optional `cost`; the older single `tokens` field is still read. `escape` and `escape_classified` use `code`/`caught_by` as of the v1 envelope; older pipeline output using `rule`/`stage` is still read (upcast on load), just no longer written.

The app itself only appends: check results to `ledger/checks.jsonl`, and handovers, escape classifications and resolved needs-decisions to `ledger/designc.jsonl`. It never rewrites a ledger line.

## Recording legacy parity

Run designc from source (`npm start`), because an installer does not include the recorder. Start the legacy app with sign-in off, such as a local copy in mock mode; an agent can do this with your start tool. Then in **Parity**:

1. Set the legacy address when asked.
2. Press **Record legacy** on one scenario. It runs straight away; the output is in the Output pane.
3. Check that scenario's screenshot, then record the rest.

No scenario yet for a test scenario? On a requirement's chain, **Record from legacy** types a `playwright codegen` line for the legacy app followed by `parity-import --id --link`. Walk the legacy app, close the browser, and the scenario is drafted and linked to that test scenario. The Design sidebar shows each requirement's stage (imported, mapped, described, automated, proven) and the next step.

With `--har` the recorder also counts the calls each step makes; a rebuilt screen that calls an endpoint more often than legacy fails with a `calls` finding, which a bound decision with `calls: [{method, path}]` can cover (see `docs/parity-contract.md`, Counts per step).

An agent can run the recorder instead (`scripts/parity-record.js`, see `docs/parity-contract.md`), from the Terminal or a separate session. An agent in the panel writing to `parity/` is flagged as an unapproved change.

**Login.** The recorder never types credentials, but it can reuse a sign-in a person saved once (Entra ID with MSAL included, MFA and all). Run `node scripts/auth-save.js save --base-url http://localhost:5174 --out ~/.designc-auth/app.json`, sign in in the headed browser, open a page that calls the API, then press Enter. Then pass `--param auth=<absolute path>` (and `--param apiScope=api://<id>/.default` if the ready probe's `api` check needs a bearer; add `--param apiBaseUrl=http://localhost:5000` when the API is served from another origin than the UI, and the bearer then goes to that origin as well as the app's own, never to any other) to `scripts/feature-run.js` or the recorder. `auth-save check` reports whether the file still fits and when its token expires; `auth-save token` prints the bearer for tools such as the Factory (`FACTORY_FEATURES_TOKEN`). The file holds live credentials: it is written with mode 0600, refused inside a git work tree unless git ignores it (`.auth/` is ignored), and never goes in the registry. MSAL keeps its tokens in sessionStorage, so the file carries that too, restored before the app's scripts run. A file works for one origin, port included: a session saved on `:5173` signs in nothing on `:5174`, and a run on another port refuses the file by name. The port you run on must be registered as a redirect URI on the Entra app registration. Tokens last about an hour; an expired or missing one is `could_not_run` with the reason, never a failure. Without a saved sign-in, it stops at a login wall: a redirect to another host, or a page with exactly one visible password field. On legacy this is an error and any existing baseline stays as it was; on the new app the scenario is `could_not_run`, which never counts as a pass. It cannot see an email-first sign-in page on the same host, which is why step 3 checks the screenshot.

**Mock mode.** Recording is read-only even against a mock: clicks such as Save or Apply and requests other than GET, HEAD and OPTIONS are blocked. To record past them, add `--allow-writes` to the typed line yourself, against a mock only and never a live legacy app. If the mock uses a service worker such as Mock Service Worker, its POSTs may not be blocked, because Playwright's request blocking does not see what a service worker handles (from Playwright's docs, not tested here). They could change the mock's data between scenarios, so restart the mock if baselines look inconsistent.

## Settings (`designc.json`)

Opening a folder with no `designc.json` starts at **Set up this folder** (also Help → Open settings, or click LLM or Langfuse in the status bar while they are not configured). It asks for the model file, the LLM gateway and Langfuse, each skippable, shows whether each named environment variable is set and the `export` line to add to `~/.profile` if not, tests each connection, and saves `designc.json`. The file holds only variable names. A key comes from your environment, or from the system keychain: beside each name, **Save key on this computer** stores it encrypted with the operating system (the environment wins if both are set). Where no system keyring is running (some Linux setups), designc refuses to store it in plain text and says so; set the variable in your environment instead. Test connection asks before sending a key to a host that is not already in `designc.json`.

```json
{
  "model": "model/workspace.dsl",
  "chainHops": 4,
  "retryAmplification": 4,
  "currency": "GBP",
  "llm": { "baseUrl": "https://your-gateway/v1", "model": "claude-sonnet", "apiKeyEnv": "DESIGNC_LLM_API_KEY" }
}
```

`repos` (optional) names the repositories of an app split across several, `{ "Api": "../api", "Ui": "../ui" }`, with paths relative to the registry folder. With it, Extract Code Map reads every repo and `codebase` is ignored; see [Code map](#code-map), Split repos. Each element with `d.code` then names its repo with `d.repo` (lint DC010), and each relationship between repos names what crosses it: `d.operation` (an `operationId` in an OpenAPI file in `contracts/openapi/`, sync) or `d.message` (an event of a pinned domain pack, async). The gate checks coverage per relationship (clause `unpinned_contract`), and the pinned files travel with the handover. A relationship belongs to a requirement only when **both** ends are that requirement's elements (or inside one), so a hub like `Api` does not pick up every call into it. For an async relationship the gate also checks the producer (clause kind `domain`): the source, or an ancestor or descendant of it, must own (`d.owns`) an aggregate of the same pack that publishes the event, or a P model must announce `e<Event>`. When a relationship's operation or event resolves, `elements.json` becomes schema `designc.handover.elements/3` and both ends carry the same resolved interface (`interfaces`: `calls`/`serves` for an operation with its inlined schema, `publishes`/`consumes` for an event with its fields, each with a `version` hash); see `docs/handover-elements-3.schema.json`. With nothing resolved the file stays /1 or /2.

To use your Claude subscription instead of an API key, set `"llm": { "provider": "claude-code" }` (model optional) and run `claude login` once. Designc runs the local `claude` CLI in print mode with tools off, and drops `ANTHROPIC_API_KEY` from its environment so it cannot bill the API. It also passes `--strict-mcp-config` and `--safe-mode`, so your own MCP servers, hooks and plugins are not loaded for these calls; an older Claude Code that does not know those flags gets an error asking you to run `claude update`, never a silent fallback. The system prompt goes to the CLI in a private temporary file (`--system-prompt-file`, deleted when the call ends) and the conversation on stdin, so no prompt text is ever on a command line; `llm.model` may only hold letters, digits and `. _ : / [ ] @ -`. On Windows `claude.exe` is started directly, and an npm `claude.cmd` shim is found on PATH and started through `cmd.exe` with fixed arguments only. Designc's own tools (read_model and the rest) are offered to the model as text and it asks for them with a JSON reply, so the agent panel, its roles (Grill-me included) and the permission prompts work as they do with any provider. Each turn starts a fresh CLI process, so replies take a few seconds.

`llmProviders` (optional, written by Set up and the picker) remembers each provider's own fields so switching needs no typing: `{ "vertex": { "project": "p", "region": "europe-west1" }, "anthropic": { "apiKeyEnv": "ANTHROPIC_API_KEY" }, "openai": { "baseUrl": "…", "apiKeyEnv": "…" }, "claude-code": {} }`. It never holds a key, only the name of the variable; `llm` stays the active settings. A file without it works as before.

`llm.provider` is `openai` (default, any OpenAI-compatible gateway), `anthropic` (key in the env var named by `apiKeyEnv`, default `ANTHROPIC_API_KEY`) or `vertex` (Claude on Vertex AI using your own `gcloud auth application-default login`; set `project` and `region`).

### Study notebooks (step 0)

When you do not know enough to decide yet, study first. Set up offers **Study notebook**, which writes `"kind": "study"` (the other kinds are `design`, the default, and `factory`). A study notebook has no model, gate, Freeze or Code map; it opens on the Study view.

Each topic is `study/<id>.yaml`. **Ask the Researcher** on a topic sends it to an ACP or AG-UI agent that can search the web (the built-in agent cannot); the Researcher reads the topics and proposes sources (https, a commit link for code) and findings that cite them, each shown as a card you approve or decline. It only appends: a wrong finding is corrected by a later one. Your questions, PoCs, your opinion and the status (open, settled, abandoned) are yours; settling needs an opinion.

In a project registry that lists the notebook under `registries`, **New decision from a study** (◇ in the Decisions section) picks a settled topic, read-only, and mints a decision whose rationale is your opinion and which records `informed_by: [{registry, topic}]`. It is shown on the decision and never affects the gate.

### Domain packs

A team's domain model (aggregates, value objects, events, invariants as text) lives in its own registry: Set up offers **Domain pack registry** (`"kind": "domain"`), with one `domain/<key>.yaml` per pack. A project lists that registry under `registries` and the pack under `"domains": ["fares"]`. The gate then says to **Pin** it: that copies the pack into `domain/<key>.yaml` and records that you accepted it. After that the gate checks that each `d.owns` entry names a pinned aggregate, that an aggregate has one owner, that the pack follows DDD rules (aggregates have an id, others are held by `{ref}` only), and that P event payloads carry the same fields as the pack's events. If the registry has moved on, the gate offers **Re-pin**. Without `domains` nothing changes. The Domain section in Design lists owned aggregates and offers guides (never gate items): ask Grill-me to declare a published event in P, or draft a check from an invariant. Freeze copies the packs the work touches into the handover with a `domain.json` saying which element owns which aggregate (`docs/handover-domain.schema.json`).

### From requirement to work item

Set up offers the recommended folders (`requirements/`, `decisions/`, `acceptance/`, `test-scenarios/` (a scenario that reproduces a bug carries `repro_of:`, naming the bug line or the work item, and then needs no `requirement`; a case that is not the normal path may carry `edge_case: true`, which only guides how much proof a medium-risk requirement still wants), `landings/`, `work/` and `pages/`). `pages/` holds the exported requirement pages and their images, is git-ignored (page text may be confidential), and is the import folder by default, so Import requirements reads it with no dialog (Another folder… in the review picks a different one).

Each requirement in the Design sidebar shows where it is on the way from page to built (mapped, acceptance criteria, test scenarios, work item, where it lands approved, design reviewed, frozen, done) and one **Next** button that runs that step, by hand first: Map to elements (a tick list, likely matches first; **Suggest with the agent** is the second button), Write acceptance criteria, Write test scenarios (each has **Draft with the agent** beside it), New work item, Extract the code map, Propose or Review where the item lands, Review the design of the item, or open the item in Work. Cards and dialogs still ask you wherever a decision is yours. A requirement a parity scenario proves also shows its parity line.

**Sentence coverage.** Under each requirement the line "Sentence coverage: 6 of 8 sentences covered" opens a card with one row per sentence of the requirement's page and where it went: "Criterion AC-1", "Scenario ts-01, ts-02", "P test P-3", or "! NOTHING". A sentence is covered only when an item quotes it in its `source` (a criterion's `source` is one verbatim sentence or a list; nothing is guessed from similar wording; a quote must be the whole sentence, or at least three words and half of it). A sentence with a criterion but no scenario or P test says "! no scenario or P test"; a scenario that is minted and not yet bound says "not bound yet" and does not clear that. **Add criterion** opens the add form with the sentence quoted; **Not needed...** asks for a short reason and records it in the ledger (`sentence_not_needed`, with an Undo); if the sentence later changes, the warning comes back. Old criteria without a `source` are listed under "Not linked to a sentence" with **Link to a sentence**, which adds the line and keeps the rest of the file. The agent's drafts fill `source`. The same counts show in Send off as advice. It never blocks anything. If the page cannot be read the card says so and offers the import folder; it never shows 0 of N.

**One change layer per work item.** Where an item lands is drawn once, in the wizard's step 4 (Where it lands), for the whole item: five requirements in one handover are one layer, `landings/<item>.yaml` (`item:` instead of `requirement:`). The wizard opens the item's layer and fixes the current requirement for you. Click a box on the code map, say what changes there, and press Change here; the change is for the first requirement with no change yet, and the banner reads "W-7 · RE-1 placed · RE-3 has no change yet". Place a change for RE-3 on a requirement row to point the next change at another one. A bug or performance item with no requirement is the same gesture, and its changes name none. If the work item lists a requirement that still has a layer of its own from before, the wizard offers an approval card, Move the change layer of RE-1 into W-7: Approve it and the item's layer holds those changes as a proposal you then approve in the wizard. The requirement's file is left alone, since another item may use it. Outside the wizard the code map shows an open layer read-only, with Edit in the wizard. Approve waits until every requirement has a change; a change for a requirement the item does not list, or one that names none, is listed in the panel and holds it too, and an uncovered layer neither travels in the handover nor answers `review: landing`. An item's own layer stands for its requirements' layers. Layers drawn per requirement before this still load, draw and travel as they did. A handover carrying an item layer writes `landing.json` as `designc.handover.landing/2` (`docs/handover-landing-2.schema.json`): each entry names its item or its requirement, each change its requirement; with only requirement layers it stays `/1`, byte for byte. Start also compares change layers: when another active item's layer changes the same code-map node as this one's, or a node inside it (`Shop.Api` and `Shop.Api/Orders`), the warning names that node, which is more precise than overlapping paths or a shared element; drawn layers count, approved or not. BUILD.md's Where it lands heads an item layer "Work item `W-7`" and marks each change "(for RE-1)".

Step 1 of the wizard shows a requirement the item lists but the registry lacks as an error with two fixes (Remove it from the item, Import requirements); Scope stays open until it is fixed. Step 6 shows the real BUILD.md before Freeze, and Freeze writes exactly that.

**New work item** derives the item from the model: the requirement and its elements, `writes` from the elements' `d.code`, `repo` from their `d.repo` (through `repos` in `designc.json`), a `ui:` check per screen spec of those elements, `review: landing` (the item's change layer is drawn next), and the gate from `work.gate` in `designc.json` (for example `"work": {"gate": "dotnet test"}`). When no element names a `d.repo`, a UI-tagged element goes to the UI repo designc.json names (`ui.repo`, else the one `repos` key that `ui.screens` names, else a repo called `Ui`); with several repos and no UI repo, a picker asks which one. What the model does not settle (an element with no `d.code`, elements in two repos, no gate configured) is said in a warning and left for you, never guessed.

### Guided flow

designc works out what it can, asks when it is not sure, and never skips a step without saying so. Each requirement in the Design sidebar shows nine steps, in order: mapped to elements, acceptance criteria, test scenarios, quality scenarios, work item, where it lands approved, design reviewed, frozen, done. **Next** is the first step that is not passed.

**Design review.** When a work item changes the structure of the design (its approved landing adds a container or an endpoint or a call between containers, or the model differs from the last handover by an element, a relationship, a trust-boundary crossing or an agent), freezing it is blocked until its design review is recorded. Click **Review the design of ...** on the item. The card lists what the model shows a senior would ask about: lint findings on what changed with the principle behind each, the blast radius of what changed, STRIDE Spoofing and Tampering on a boundary crossing, and for a performance item a capacity estimate (with its assumptions stated) and the open performance questions. Each finding converts in one click (a decision or a proposed quality scenario, through the usual approval card, or Grill-me with the question filled in) or is accepted or dismissed with a reason. None blocks by itself; **Record the review** needs each one judged, and writes a `design_reviewed` ledger event. A performance item is offered the review, with **Not needed**. Anything else skips the step and says "no structural change".

- **Done** is a filled dot. **Open** is an empty dot. **Skipped** is a muted dash: the step does not apply, and the reason shows in its tooltip and beside the count (for example "no quality concern on the page"). A skipped step counts as passed, but is never drawn as done.
- **Criteria linked to P.** A criterion with `verified_by: [p]` names the P test case that proves it and the P events it covers: `p: {test: tcOptimistic, events: [eCommitted]}`. The gate reads `behaviour/*.p` (and `*.pproj`) as text to check the link (running P is a separate step: Prove in model, Run All Decision Checks, or the Factory, always in a trusted folder): a missing `p.test`, a test case no `.p` file declares, or an event the P model does not declare is a clause that blocks freezing a work item carrying that requirement (not the project-wide gate). The agent's `mint_acceptance` refuses the same things before a card is shown, and a person still writes the `.p` files. The handover's `handover.yaml` lists the linked test cases under `p_tests`, and the criterion's events show as chips that open the `event` line. Older `p` criteria without the `p:` block now get this clause: add the block.
- **Running P.** Run > Run All Decision Checks also runs each P criterion (`p compile`, then `p check -tc <test> -s 1000`, in the folder of the `.pproj` that lists the test's `.p` file), and the Design sidebar has a Run P test button per criterion. This needs .NET 8 or newer and the `p` tool on PATH (P runs set `DOTNET_ROLL_FORWARD=Major` themselves so a newer-only .NET works, unless you have set it; decision checks are not changed); without them the result is a clear "could not run" clause, never a pass. P explores one random schedule per `p check` unless told otherwise, so designc passes `-s 1000` (about 2 s; a lost-update model that passes one random schedule 1 time in 4 fails all 1000). A failed run, no run yet, or a `.pproj`/`.p` change since the last pass blocks freezing a work item with that requirement (not the project-wide gate). Results are `check` events with a `criterion`. The handover's `p_tests` also names each `pproj` and copies the `.pproj` files.
- **Acceptance criteria for every requirement.** Every requirement needs at least one, with or without a UI. A requirement with none does not block the project-wide gate (it shows there as a finding), but **freezing a work item that carries it is blocked** until it has criteria, so an agent always has something to check its work against. A criterion still left as the **TODO** template (a value that is or starts with `TODO`; the word inside real prose does not count; one partly filled in counts too) blocks the same way: "AC-12 is still a TODO: write what must be true and how it is checked", with **Finish AC-12** beside it. It is the same rule the flow and the gaps use for an unfinished criterion. A work item already frozen or done does not show it, but a new freeze is always judged. Criteria for a UI element use `verified_by: [ui]` (the default); behaviour with no screen uses `api`, `event` or `p`. Acceptance criteria are the second step, right after mapping, because the test and quality scenarios are drawn from them. When domain packs are pinned, Grill-me is given their aggregate, value object and event names and writes the cases in those words, listing them in `terms`. Each term shows as a chip on the criterion (sidebar list and the mint card): a pack entry is a link that opens it, with its kind; a word no pack defines shows a warning mark and is never a blocker. In the Design gate panel, each requirement without criteria has a **Draft acceptance criteria** button.
- **The UI question.** If an element is tagged UI, UI criteria are asked. If none is tagged but an element looks like a web front end (React, Angular, Vue, Blazor and similar in its technology) or the page has mock-up images, the step stays open and asks **Tag X as UI?** (an approval card shows the model change), or **No UI here**, which records `ui: none` on the requirement; the step then asks for non-UI criteria instead of being skipped. Importing a changed page again drops `ui: none`, so the question returns.
- **Screen spec.** A requirement with a UI element (tagged `UI`, or inside one) gets the step **screen spec** after the acceptance criteria. It is open until every such element has a bound spec (`ui/specs/`, joined by its `component`) with approved previews, and Next walks the first element that is not finished: **Pin the UI pack** (or **Set up a UI pack**, which asks to attach an existing pack folder or create one, when no `kind: ui` registry is listed), **Compose the screen spec for X**, **Render previews for S**, **Approve and bind S**. **Not for this one** records `screen_spec: none` on the requirement (remove the line to be asked again); the step is then skipped, "recorded: no screen spec", and the Critical gaps card lists no screen. With no pack pinned the card shows one **No UI pack pinned** row instead of a row per screen. A handed-over item is never reopened by this step. It is guidance: the gate and the freeze do not change. A requirement with no UI element has no such step. Click a page picture to see it full size (Esc closes it). **Render previews** asks first when the spec has not changed since the previews were last rendered; say yes if the renderer, the theme or the pack changed.
- **Preview pictures.** Under a screen spec each state's picture is captioned with its state name. Click one to see it alone at full size: pick any state of that screen by name, or step with Previous / Next or the left and right arrow keys. The agent's spec card shows the previous pictures the same way, each named and opening on its own. A state whose picture has the same content hash as another state's says "Looks the same as <state>" (a hint from the hashes already read for the gate; it never blocks and is not a finding).  The approve prompt names such states too ("These states have identical pictures: ..."), as advice only.
- **Approve on PR shows what the PR says.** Under the Factory row, a line reads the registry PR when the pane opens, when the window regains focus and on **Check again** (no polling): approved (by whom, for which commit), approved only for an older commit, not approved, the PR moved since it was sent, or closed. It reports what the PR holds; the Factory counts only its own approvers.
- **Sent again after a parked or failed run.** When the handover was sent again after the run that parked or failed (same PR, new commit), the Factory row says so and offers **Approve on PR** for the new commit; after you approve it (remembered for the session, since the approval lives on the PR and not in the ledger) the row points to the build. A run with nothing sent after it looks as before.
- **Quality scenarios.** designc reads the page for a stated quality concern (a time limit, availability, volume, security). If it finds one and no scenario names the requirement, the step is open and Next is **Write quality scenarios** (a template to fill in; **Draft with the agent** is the second button). Grill-me asks, one question at a time, the stimulus, the environment, the response and the measure. It never invents a number. If you do not know the measure, it proposes one with its reasoning and the scenario is written with `measure_status: proposed`, shown as "measure proposed" in Scenarios, so it is visibly not agreed. If the page states no concern, the step is skipped with that reason.
- **The page must be read.** The quality check needs the requirement page. Until an import folder is known, the step is open, not skipped, and Next is **Choose the import folder to check the page for quality concerns**. Choosing the folder reads the pages and the flow redraws.
- **New scenario** in Scenarios stays for writing a scenario by hand.

### Changes

A change is a git branch `change/<id>` of the registry that gathers several work units (requirements or items) so they can be built and sent together. It carries one record, `changes/<id>.yaml`, which designc writes for you.

- **Start change** (button on a requirement row or a Work card) asks for a name, makes the branch, commits the record and logs `change_started`. It needs a git repository you trust and a clean tree.
- **Add to change** appears while a change is open and commits the unit to the record. A unit can be in only one open change.
- The status bar shows `⎇ change/<id> · N units`. Click it for a quick-pick to switch to main or another open change. A switch needs a clean tree and says which git repository it moves.
- The Design sidebar shows the change's units with their state, and Add requirement / Add item.
- With a change open, the code map in the middle draws the whole change (C2): every unit's touches in solid yellow, tagged with the unit; a unit with nothing placed shows its likely boxes; the design diff against the base branch (read with `git show`) in a yellow fill, removed elements struck through; and the affected boxes (the blast radius of the touched ones, nothing is guessed) as a faint dotted outline. The counts line reads `change/<id>: N touches · N affected · N design changes`. Click a unit in the sidebar to focus its part (the others dim, Show all units clears it). Click a box and pick **Touches → unit** to add that node to the unit's landing through the landing writer; a card shows the lines written. No YAML is edited by hand.
- **Screens and journeys (C6).** At the code map's UI level a change shows a chip per screen (touched solid, affected dotted). Pick a screen and **Touches → unit** writes `ui:<Screen>` to that unit's landing. A feature journey through a touched screen is listed in Merge design and gates the item's Built (its latest `feature_result` must pass), not Merge design. A journey through an affected screen is advice and never blocks.
- **Merge design (C4, S2)** is the last block of the Change section. It lists what stops Merge design, one line each: the gate over all units' elements and requirements has errors (problems listed per unit); no review approval at or after the last commit; the base moved; an element the change touches will differ from the code with no open work item owning it (with **Add a unit for X**). Parity, red-until-built checks, business sign-off, fitness functions, journeys and "a unit has no work" are code facts: they no longer block here; the first five block the work item's Built (`Work.doneProblems`, options `deferred`, `parityRows`, `journeys`). **Approve the design** lists the design review's findings over the change's whole design diff and records `change_reviewed` (it stays current across the ledger commit it causes). **Diverges by <req>** on a failing parity scenario asks for a one-line reason and records `parity_divergence`; the scenario then shows as an intended difference and no longer blocks the item's Built. When the base moved, **Rebase onto main** rebases the branch; a conflict stops it, lists the files (**Open**, **Abort rebase**) and resolves nothing. **Send off (C5, F2 H1)** (this button was called Merge design) is enabled when nothing blocks. It freezes one handover for all the units (`handovers/<id>/handover.yaml` lists `change:` and `units:` in build order, see `docs/handover-manifest.schema.json`), commits it, marks `changes/<id>.yaml` as `status: sent` with `handover: <id>`, pushes the branch and opens a pull request into the base (or updates the active one), then records `change_sent` with the PR url and the pushed commit. Nothing is merged and the branch stays; the change reads "Sent, awaiting build" with the PR link, and **Send off again** after more commits updates the PR. The registry's remote decides the tool: Azure DevOps uses the Azure CLI (`az login` once, `az extension add --name azure-devops`; designc acts as you and stores no token), GitHub uses `gh`, and no remote is refused. **Set up this folder, Sending a change off** checks the CLI is installed and signed in. The Factory merges the PR after the code is built, so registry main is as built. **Approve on PR (F2)**, on the Factory row of a sent change (Sent, awaiting build, or a checkpoint), opens a confirm with the PR title, number, link and the commit, and a reason. Confirming posts what the Factory accepts: on GitHub the comment `/approve <12 characters of the commit> <reason>` through `gh`; on Azure DevOps your approve vote through `az` (the Factory asks the branch policy there, which a comment cannot satisfy) plus the same line as a comment. designc reads the PR when the confirm opens and again just before posting; a moved head, a merged or closed PR, a PR already approved at that commit, or a PR at a commit other than the one sent is not posted to, and the dialog says why. A failure shows the reason and what to do, with the comment to copy. Only a person pressing the button can post: no CLI command, agent tool or automatic path reaches it (`test/approve-pr.test.js`). The registry PR's description says approve only, do not merge, complete or set auto-merge: the Factory merges it after the build. Whether the person is on the Factory's approver list is the Factory's call; designc cannot see it.

### Work item wizard

One wizard per work item takes it from scope to handover, one step at a time. Open it with **Open wizard** on the item's card in Work, or by clicking a requirement's Next in the Design sidebar once that Next is the change layer, the design review or the freeze (it opens the item's wizard at that step). It opens in its own tab, in two panes. The left pane has the step rail (click any step to jump), the current step with its actions, and Back and Next, which always work. The right pane is the design's C4 sheet, lit for the step: the item's elements at Scope, Where it lands and Handover, the current requirement's elements at Map and Behaviour, and who is hurt if the item's elements misbehave at Design review. In step 3 the diagram is for authoring (below); elsewhere nothing on it is clickable.

The six steps are Scope, Map, Behaviour, Where it lands, Design review and Handover. Map, Behaviour and Where it lands are per requirement: the step stays open until every requirement of the item passes, and the wizard shows the first one still open. An item with no requirement (a bug, a performance fix) runs them once, for its own reason. A step that does not apply is skipped with its reason, as in the guided flow. Every action is one that already exists: the Next of the guided flow (map, draft with Grill-me, approve each card), the kind chip, the design review card, and Freeze. Where it lands still opens the item's change layer on the code map. The wizard writes no file; the step you left an item at is remembered on this machine only. The Design sidebar's per-requirement flow stays where it is.

**Author behaviour from the diagram (step 3).** Right-click an element on the diagram: + Acceptance criterion, + Test scenario, + Quality scenario. Each opens the usual + Add snippet in the editor, pre-filled with that element and the requirement the wizard is on (the one still open; with several, pick which with the buttons under "Author for"). Nothing is written until you Save, as with + Add. A criterion and a quality scenario belong to a requirement, so for an item with no requirement they are greyed out with the reason; a bug item offers a test scenario for one of its bug lines (it reproduces that line). A test scenario made this way carries an optional `element:` line so it can be counted. Each element carries a badge: how many criteria, test scenarios and quality scenarios this item has against it (the criterion's `element`, the quality scenario's `artifact`, the test scenario's `element`). The badge is red when a criterion verified by `p` on that element has a failing last run (the same last-run rule as the gate's P clauses); a missing, stale or could-not-run result stays neutral. Other steps are unchanged, and the diagram still draws no structure.

### Bugs and other work no requirement asks for

A repo item does not need a requirement. A bug, a performance fix or a debugging finding names the elements it changes and says why: `reason:` (one line) or `evidence:`. **New bug** in Work asks what is wrong, what you expected and what happened (in your own words, no customer data: it travels to the coding agent), then which requirement it breaks or, for none, which part of the design it is in, and writes the item with `evidence: [{ bug, expected, actual }]`. A Jira bug from the Inbox (Fix as repo item) works the same way with `{ jira }`.

On a bug item, **Why did this happen?** asks Grill-me to read the bug against the design (the requirement and its page, acceptance criteria, test scenarios, decisions, landings, the gate and the code) and propose, as a card: the origin (spec gap, design error, translation error, gate gap, catalogue gap), the stage that should have caught it, why, the files that show it, and the lowest check that would have stopped it (a lint rule, a test, a feature journey or a designc rule). A cited file that does not exist refuses the card. Approved, it is written as the item's `cause:`, and the card offers a work item for the countermeasure. At Done, one confirm records the escape and its classification from the approved cause, so Improve needs no hand classification for it.

### What kind of work is it

An item may say `kind: feature | bug | performance | refactor | spike`. It is optional: an item without one behaves exactly as before. In the Work view an item with no kind shows one chip, for example **Looks like a bug: confirm**, with a menu for another kind. designc guesses from evidence (a bug or Jira entry), a requirement, and words in the title (bug, fix, slow, refactor), and an investigation target reads as a spike. Confirming writes one `kind:` line into the file; nothing else in it changes. The kind decides what "done" means for freezing, and the card's **Next:** line names the first thing still missing:

| Kind | Built means (what freezing needs) | Next offers |
|---|---|---|
| feature | Acceptance criteria on each requirement (as today) | Write acceptance criteria (Draft with the agent second) |
| bug | Each bug line (a `bug` or `jira` evidence entry) has a repro test scenario naming it with `repro_of:` (an unfinished stub with a TODO does not count) | Write a repro test for B1 (by line id) |
| performance | A quality scenario on one of the item's elements with a real measure (`measure_status: proposed` does not count) | Write a quality scenario (Draft with the agent second) |
| refactor | The scoped gate is ready, and nothing that passed when the item was last frozen (fitness on its elements, checks of decisions that bind them) fails now. With no earlier freeze it says so and never blocks | The first thing that regressed |
| spike | Never frozen. Built is a recorded finding: a decision with `item: <id>` | Record the finding (Grill-me) |

A test scenario that reproduces a bug carries `repro_of: <item>#<line id>` (or the bug line text or tracker key, or the work item id when it has one line); a bug line is done when its repro test's last ledger result is a pass (no result: a non-blocking "not run yet" note); Split out and CSV import write bug lines; it may name no requirement. Design review is only offered for performance items (a later step builds it).

### + Add

Requirements (Design sidebar), bug, feature and performance item cards, and the Code map UI level have a **+ Add** button. It opens a pre-filled snippet in the editor: designc fills the id, requirement, element, `verified_by` guess and, for a bug line's test, `repro_of: <item>#<line id>`; **Tab** walks the blanks and **Ctrl+S** saves. Nothing is written before Save, and closing the tab leaves no file. Kinds: acceptance criterion, test scenario, quality scenario, bug line, and a screen in `designc.json` (`ui.screens`; repo-grouped when the config already is). The logic is in `renderer/add-snippets.js`.

### Remove

Deleting something shows **one approval card** with the removal and every change it causes, each as a diff or as "Delete <path>". **Approve** writes them all; **Decline** writes nothing. Approve plans again from the files as they are, and refuses (writing nothing) if they changed since the card. Entry points:

- **Element**: the canvas Delete key or button. With nothing naming it the direct edit stays. Otherwise the card removes the element, the elements inside it and their relationships from the model, takes it out of `elements:` on requirements, work items and feature maps, and deletes the acceptance criteria (`element:`) and quality scenarios (`artifact:`) on it, or re-points them to the parent element (you are asked once, only when the element has a parent). The card also says how many elements call it.
- **Requirement**: Delete in the Design sidebar. Deletes the file and its acceptance criteria, test scenarios and quality scenarios; takes it off work items (`requirement`) and decisions; takes ids out of feature maps.
- **Acceptance criterion, test scenario, quality scenario**: **Remove** on the row in the Design sidebar (and on a repro test in the Work view). Deletes the file and takes its id out of feature maps and parity scenarios.
- **Bug line**: **Remove** on the line of a bug item. The line becomes `{ id: "B2", removed: true }` so its id is never reused; test scenarios with `repro_of` naming only that line are deleted.

YAML is edited as text, so comments and order survive; a layout designc cannot edit safely (a folded scalar, for example) is refused with the file named. The logic is in `renderer/remove-plan.js`.

### Dispatching a handover to a coding agent

A frozen handover is a folder in git with a `BUILD.md` that any coding agent can read, so the build can simply pull it. To start your own build from the app, name its command in `designc.json`:

```json
"dispatch": { "label": "Build it", "command": "my-build --handover {handover} --repo {repo} --registry {registry} --base {base}" }
```

The Design sidebar then shows **Build it <id>** for the newest handover, and a frozen work item's card shows **Build it** for its own handover. Pressing it opens a confirm card with the handover, the repo it will change, the builder and, under **Show command**, the exact line, with `{handover}` (the handover folder), `{repo}` (the work item's `repo`, else `codebase`), `{registry}` and `{base}` (`work.mainBranch`, else `main`) filled in and quoted for your shell. **Confirm** types that line into the Terminal panel and presses Enter; Cancel does nothing, and every build asks (there is no "don't ask again"). The line is refused if it holds a newline or control character, and nothing is run while a program is busy in the Terminal or its command line holds unsent text (where the system cannot tell, as on Windows, the card says it closes the shell and starts a fresh one). Resume asks the same way. The shell has your full environment, so the build finds its own keys. Factory reads those same `references` from `designc.json` itself, so a build command needs no `--reference key=path` (an explicit flag still wins). `{legacy}` is the folder of the one read-only `legacy` reference in `designc.json` `references` (Set up, Read-only references); a command that uses it with no such reference is refused. Any other `{name}` in the command is refused. Without `dispatch` there is no button.

**What Factory would refuse, live.** Each open work item's line ("Ready to start" or "N things first") also carries what `factory-s2 check` says about the item's draft handover: rows labelled "Factory would refuse:" with the fix and, where one exists, a button (Suggest code areas; Open Settings, references), and Factory's warnings as muted notes. It runs when the Work view opens and after a registry save (about 2 seconds later), builds the draft in memory (nothing is written), and costs no model call. A Factory error stops Freeze, because the run would refuse it too. The command is the Dispatch command with `run` turned into `check` (`dotnet run --project <folder>/src/Factory.S2 -- run ...` becomes `... -- check`). If your dispatch line cannot be turned into one, set it in Set up, Dispatch, Factory check command (`dispatch.check`, for example `factory-s2 check`; it must end with `check`). If nothing is configured, nothing is shown. If a command is configured but is not found, fails, or the folder is not trusted, the item shows one muted line, "Factory check unavailable: <reason>", and nothing is blocked. It runs a program named in `designc.json`, so it waits until the folder is trusted.

To offer more than one build (your own pipeline, a headless coding agent, a colleague's), name each target:

```json
"dispatch": {
  "pipeline": { "label": "Build with my pipeline", "command": "my-build --handover {handover} --repo {repo} --registry {registry} --base {base}" },
  "headless": { "label": "Headless agent", "command": "cd {repo} && my-agent --prompt \"$(cat {handover}/BUILD.md)\"" },
  "fix":      { "label": "Fix with Claude Code", "command": "cd {repo} && claude --add-dir {handover} \"Read BUILD.md in the added handover folder, then fix what its What's wrong section describes.\"" },
  "old":      { "command": "legacy-build {handover}", "enabled": false }
}
```

**Pause and Cancel.** A target may also carry `stop` and `pause`, commands with `{run}` and the usual placeholders (`"stop": "factory-s2 stop {run} --repo {repo}"`, `"pause": "factory-s2 stop {run} --pause --repo {repo}"`). A running run in the Build view then shows **Pause** and **Cancel**. They run the command in the background (30 second limit, never in the Terminal, which the build occupies), after the same folder-trust check as Build, and show the command's own sentence or error. Cancel asks first. `{repo}` is the repo the run recorded in its own command (`--repo`, an absolute path); if designc cannot tell, it says so and runs nothing. A missing command leaves its button out; when the target's command runs `factory-s2`, the row offers **Set up Pause and Cancel** (one click writes both). **Resume** also shows on paused and cancelled runs; it uses the repo the run recorded (an absolute `--repo`), else `codebase`. Quitting while a build started in designc's own Terminal is running asks **A build is running** (Pause and quit, Quit anyway, Stay). The logic is in `renderer/runcontrol.js`, `renderer/runcontrolview.js` and `run-control.js`.

With two or more targets the button reads **Dispatch** and asks which one before typing its line; with one it shows that target's label. A target without `label` is shown by its key, and `"enabled": false` leaves it out. The `fix` target is for a small fix, such as a QA bug: it types a Claude Code line that works in the repo and reads the handover, with no worktree, scope checks or ledger rows from designc. Done still needs the gates at a commit on main and the parity pass the item names. A headless agent on its own gets no worktrees, scope checks or ledger rows from designc; Done on a work item still needs a passing gate at a commit on main, whatever built it.

With the `openai` provider, grill-me and proposal drafting call an OpenAI-compatible `/chat/completions` endpoint, so point `baseUrl` at the LiteLLM gateway. The key is read from the environment variable named in `apiKeyEnv` (or the system keychain, if you saved it there from Set up) and never stored in the repo. Without these set, everything else works and those two buttons tell you what is missing.

## Timing and retries

Declare how long calls may take and the app checks the numbers agree. Only synchronous calls count; async rels, parent and child pairs and calls from a person are skipped.

| Property | On | Meaning |
| --- | --- | --- |
| `d.timeout` | relationship | Caller timeout in milliseconds |
| `d.exercised.by` | relationship | Id of an API scenario, served by the arrow's source, whose run makes this call. Without it `d.retry` and `d.timeout` stay declared, never proved in code |
| `d.operation` | relationship | The OpenAPI `operationId` this call carries (sync, across repos or zones); must be in a pinned file in `contracts/openapi/` |
| `d.message` | relationship | The pack event this call carries (async); `pack/Event`, or a bare `Event` that exactly one pinned pack defines |
| `d.latency.max` | element | Worst-case own processing time in milliseconds, not counting its calls |
| `d.fanout` | element | `sequential` (default) or `parallel`: whether its outgoing calls add up or only the slowest counts |
| `d.retry.budget` | element | Retry amplification this receiver tolerates; overrides the project default |

- **DC007 (error).** A rel's `d.timeout` is less than the callee's worst case: its `d.latency.max` plus, for each of its outgoing sync rels, `d.timeout × (1 + d.retry.max)` (the maximum instead of the sum when `d.fanout` is `parallel`). Judged only on rels that declare `d.timeout`; missing values give a warning that names them.
- **DC008 (warning).** Along a sync chain the product of attempts `(1 + d.retry.max)` is higher than the receiver's `d.retry.budget`, or else `retryAmplification` in `designc.json` (default 4). Retries declared without `d.retry.max` give a warning asking for it.

Both rules come from a concept note and are not yet backed by an incident. On the C4 sheet, choose "Badges: timing": each sync rel shows its timeout against the callee's worst case (red when it fails, amber when something is missing), and selecting a box shows the retry multiplier it puts on everything it reaches.

## Code areas (`d.code`)

`d.code` says where an element's code lives, and `d.risk` (`low`, `medium` or `high`) how risky a change there is. Both go into the handover's `elements.json`. Each file belongs to one element's area, and a coding agent can confine each task to that area, so the design compiler checks the areas before a handover:

```
api = container "Fares API" {
  properties {
    "d.code" "src/Fares.Api/**, tests/Fares.Api.Tests/**"
    "d.risk" "low"
  }
}
```

Patterns are repo-relative and comma-separated: `*` and `?` match within one folder name, `**` matches any number of folders and must be a whole segment. Backslashes become `/`, and a leading `./` and trailing `/` are dropped. `src/Api` is one file, not a folder: write `src/Api/**`.

With split repos (`repos` in `designc.json`) a pattern is relative to the repo that `d.repo` names, on the element or its nearest container: `d.code` `src/Orders/**` with `d.repo` `Ui` means `Ui/src/Orders/**` in the code map's file list. An element with no `d.repo` is matched against the whole prefixed path.

- **DC000 (error).** A pattern the contract rejects (absolute, `..`, `.`, empty folder names, `[...]`, `{...}`, `a**b`), an empty list or blank entry, or `d.code` without `d.risk`. With `repos` declared, a pattern whose first segment is its own repo (`Ui/src/**` under `d.repo` Ui) is also an error: patterns are relative to the repo.
- **DC009 (error), reserved path.** A `d.code` that may overlap `tests/acceptance/**`, where the generated acceptance specs live.
- **DC009 (error).** `d.code` declared on an element inside one that also declares it (one level per branch: a container or its components, not both), or two unrelated elements whose areas may overlap. Overlap is judged by the path pattern contract, so two wildcard segments count as overlapping (`src/*.cs` and `src/a*`). Patterns are relative to the element's effective `d.repo` (its own or the nearest ancestor's), so areas in two different repos never overlap (`src/**` in `Api` and in `Ui`); with the same repo, or `d.repo` unset on either side, the patterns are compared as written. One finding per pair, on the element declared later; suppress with `d.suppress` when the overlap is intended.
- **DC011 (warning, error).** A relationship that crosses a repo or a zone (both ends declare one, inherited from the container, and they differ) and names neither `d.operation` nor `d.message` is an unknown (warning). A `d.operation` that is not in exactly one pinned OpenAPI file, or a `d.message` that no pinned pack (or more than one) defines, is an error. Person ends and parent/child pairs are skipped; suppress with `d.suppress`.
- **DC012 (warning).** Where `d.style: event-driven` holds at both ends (set on a system, inherited; a nearer value overrides), a non-structural, non-in-process call between two non-person elements with `d.interaction: sync` is a warning; an undeclared `d.interaction` is an unknown. `request-response` has no rule. Opt-in: no finding without `d.style`.
- **DC013 (warning, unknown).** A sync call (undeclared counts as sync) from a non-person outside the destination's container into an element whose effective `d.api` is `api-first`, with no `d.operation`. A repo or zone crossing that DC011 already reports is not repeated. `d.api: none` switches it off below.
- **DC014 (error, warning).** Where a UI element (tagged `UI`, or inside one) has effective `d.ui: thin`, a relationship from it to a store is an error and `d.owns` on it is a warning. `d.ui: none` switches it off below.
- **DC015 (gate clause, blocks).** A record field that names an element or another record (a decision's `binds`, a requirement's `elements`, an acceptance criterion's `element`/`requirement`, a work item's `requirement`, a decision's `requirement`/`relies_on`/`supersedes`, and so on; the full list is `refs:` in `metamodel/designc.yaml`) must resolve to exactly one target. An unresolved or ambiguous value is reported with the file, field, value and candidates; with exactly one candidate the clause offers **Use <candidate>**. Superseded and retired decisions are history and not judged. Feature, test scenario, parity scenario and proposal refs are judged the same way (a screen ref only in a registry that has ui/specs; a ui spec's `component` is exempt, because a spec may be minted before its element). Ledger rows that name an element, decision or screen that is gone are one advisory warning per value (`lint: warn`), never a blocker: the ledger is append-only history. Renaming an element in the editor or language server rewrites these refs in every record kind in the same edit and lists the files touched.

**Suggest code areas.** The Design sidebar offers **Suggest code areas** when some element has no `d.code`. With a code map it reads `asbuilt/facts.json` and the model only (no source, no language rules, so a new extractor gives it for free): each file goes to the component that claims it, else to the container whose project folder holds it; a file two owners claim is *shared* and never guessed; a file nobody claims goes to the nearest folder that one owner holds, else it is listed under *No owner*. Designed elements are matched to the map by name or `d.aka`, and the design chooses the level (components when the container has designed components, else the container). Each element gets the fewest `folder/**` patterns that cover only its own files (an exact path where a folder is mixed), relative to its `d.repo`, with `extract.exclude` respected and `d.risk "medium"`. Elements that already declare `d.code` are left alone. One card lists the areas by container, then **Shared** (choose an owner), **No design element** (code-map nodes the model lacks) and **No owner**; untick any row, change its risk, and nothing is written until you Approve. Without a code map it keeps the greenfield suggestion for a new project: one folder per container under its system's folder (`godot-agent-harness/agent/**`). Either way a code area is part of the design, so bound decisions on those elements say changed since promotion until you re-bind them, and designc never creates or writes the repository itself; the coding pipeline does. Two repos may both own the same pattern (say a root `package.json`); DC009 compares areas only within a repo, so both are offered.

Each handover also carries `dependencies.json`, an allow list derived from the relationships: per element with `d.code`, the other coded elements its code may depend on (a relationship between containers applies to the code areas inside them). Add a relationship to allow a new dependency; it is a new handover.

A handover also carries `relationships.json` when an arrow with code at one end declares design values such as `d.retry`, `d.retry.max` or `d.timeout`: one entry per arrow, with the values typed (a number stays a number). The Factory puts them in the brief of the task building that end, as settled decisions. Which properties travel is the `handover: true` flag in `metamodel/designc.yaml`.

A handover also carries `events.json` when an async arrow names a domain-pack event (`d.message`): each event once, with the elements that publish and consume it, its payload resolved (value objects such as Money as named definitions) and one version that covers the definitions. A coding agent or the Factory generates the publisher's and consumer's types from it, so both sides share one type.

The meaning of a pattern is written down once, as test cases in `docs/path-patterns.json`, which designc runs and any coding agent that reads `d.code` should run too. `extract.components`, `extract.coverage` and `extract.exclude` in `designc.json` use the same meaning.

## Agent contracts

designc knows nothing about any contract language. For a design with agents it writes a neutral `contracts/agents.json` (`designc.handover.agents/1`), runs the command you set in `designc.json` `contracts`, and reads back `contracts/out/result.json` (`designc.contracts.result/2`, `docs/contracts-result.schema.json`). The Design sidebar's **Agent contracts** section shows one row per agent: compiled, needs input or failed, with reasons.

```json
"contracts": { "label": "Compile contracts", "command": "my-compiler --agents {agents} --out {out}", "require": false }
```

`{agents}`, `{out}` and `{registry}` are filled and quoted. At freeze, a whole-model handover copies the compiled files into `contracts/` (inside the id) and lists them in `handover.yaml`. Freeze refuses a missing or stale result, or an agent that is not compiled (agents with `suggest` autonomy are exempt). With `"require": true`, an uncompiled agent is also a gate clause. Compiling is a human action. The full design, including how a build system enforces the policy, is in `docs/agent-contracts-spec.md`; `dev/mock-contracts.js` plays a compiler for demos.

## Cost forecast

Freezing a handover shows what it is likely to cost before you confirm. designc compares the model being frozen with the newest handover's model, finds the containers and components that changed (added, changed, or at either end of a changed relationship), and prices each from what past handovers spent on it, read from `task` events in the ledger that name a `handover` and an `element`. With at least 3 past handovers of history an element is measured: the median is the expected figure and the p90 the high end. With fewer it shows "no basis" and is left out, and the total says how many changed elements it covers. Removed elements are listed, not priced.

The forecast is written into `handover.yaml`. Build has a "Handovers: forecast against actual" table: the actual is every task recorded against the handover, reruns and failures included, and is final once you close the handover ("Close as delivered" or "Abandon"). "Copy summary" puts a plain-text summary on the clipboard for a leadership update; nothing is sent anywhere. Settings: `"currency": "GBP"` and `"forecast": { "minSamples": 3, "window": 10 }`. What the pipeline must record is in `docs/cost-forecast-contract.md`. There is no price table and no spend limit: limits belong to the pipeline.

## Agent evals

An agent in the design declares `d.agent.autonomy` (`suggest`, `approve-writes` or `autonomous`) and `d.agent.eval` (an eval id). An `approve-writes` or `autonomous` agent blocks the ready gate until its eval has a passing result that is current. A `suggest` agent never blocks; it is listed in the Evals section and `designc eval` warns about it.

An agent also declares its workflow shape in `d.agent.pattern` (`single-call`, `prompt-chain`, `routing`, `parallel`, `orchestrator-workers`, `evaluator-optimizer` or `autonomous-loop`) after Anthropic's "Building effective agents". The three complex shapes (`orchestrator-workers`, `evaluator-optimizer`, `autonomous-loop`) need a reason in `d.agent.patternWhy`, or rule AG011 warns. An agent that declares autonomy but no pattern gets an `unknown` AG011 warning. The property completions and hovers in the model editor list both properties.

Quality attribute scenarios (`scenarios/*.yaml`) may carry `importance` and `difficulty` (`high`, `medium` or `low`). Once any scenario is rated, the Scenarios section in the Design sidebar becomes a utility tree: grouped by quality attribute, most important and hardest first, unrated last. Surcharges only order the list; a value other than high, medium or low blocks the ready gate.

A decision can list the assumptions it rests on: `assumptions: [{"text": "Volume stays under 1k a day", "review_by": "2027-01-01"}]`. Once a bound decision has an assumption past its review date, the ready gate blocks until you press Mark reviewed on the decision in the sidebar and set the next date. Agents can draft assumptions but cannot mark them reviewed; the Analyst checks decisions against a short rubric that includes overdue assumptions.

The Agent topology view (the node-graph icon in the activity bar) draws only the agents in the design, what they call and who calls them. Each agent shows its `d.agent.pattern`; each call shows its `d.tool.effect` and `d.approval`, and an irreversible call with no human approval is drawn in red. It is read-only: edit the model in the Design view.

```yaml
# evals/EV-triage.yaml
id: EV-triage
agent: Triage agent            # an element name in the model
command: node run-evals.js     # run from the registry folder; writes the results file
results: evals/results/EV-triage.json
thresholds:
  - task_success >= 0.85
  - p95_latency_ms <= 1200
maxAge: 7d                     # optional: 30m, 12h or 7d
```

The results file is `{"metrics": {"task_success": 0.9}, "cases": 40}` (schema in `docs/eval-results.schema.json`). A result goes stale when the eval file changes, the agent's design properties or relationships change (`Core.fingerprint`), or it is older than `maxAge`. In the app, the Evals section in Design has Run eval and Run all; the gate clause has a Run eval button; Improve shows the trend of each metric. In CI, `python3 -m designc eval /path/to/registry [--id EV-triage] [--source pipeline]` runs the evals and records the results (exit 0 all passing, 1 any failing, 2 the registry cannot be read). Freezing a handover copies `evals/*.yaml`, and `verify-ledger` rule V8 flags a pipeline result recorded after the handover under a different eval file. `fixtures/agent-registry/` and `dev/mock-eval.js` give a worked example. To wire your own eval suite, give `docs/eval-wiring.md` to your coding agent.

## Command line (CI)

The same compiler and gate run without the app, for CI. `check` and `eval` run the Node core (`scripts/designc-core.js`), so the app, `designc-core` and `python3 -m designc check` give the same `ready` and findings; the Python command is a thin shim over it. They need Node on the PATH (no Node: exit 2). `record`, `work` and `verify-ledger` are Python and need Python 3.9 or later and PyYAML:

```
node scripts/designc-core.js check /path/to/registry          # findings and gate clauses
node scripts/designc-core.js check /path/to/registry --json   # the same as JSON
cd python && python3 -m designc check /path/to/registry        # the shim: same output, same exit code
```

`check <registry> --item <id>` prints the gate scoped to one work item. `python3 -m designc work <registry>` lists work items with their state and clashes, `verify-ledger` checks the ledger trail, and `eval` runs agent evals (also in the Node core).

Exit code 0 means ready for handover, 1 means the gate is blocked, 2 means the folder could not be read. It does not do drift, diff, blast radius or code extraction; those stay in the app.

### Recording the gate

A local run of `check` records a `gate` event in `ledger/checks.jsonl`: the model revision, the commit (when the registry is in a git repository), whether the gate inputs are uncommitted, the verdict and a compact list of clauses and findings. It records nothing when the latest event from the same source already says the same. Where CI is detected (`CI`, `TF_BUILD`, `GITLAB_CI` or `GITHUB_ACTIONS`) it records nothing unless you pass `--record`.

| Flag | Effect |
| --- | --- |
| `--record` / `--no-record` | Record even in CI, or never record |
| `--by <name>` | Who ran it. Default: `DESIGNC_BY`, then the OS user. Self-asserted |
| `--source local\|pipeline` | Label of the event. Default: `pipeline` in CI, else `local` |

`python3 -m designc verify-ledger /path/to/registry` checks the trail: every handover follows a ready gate event at its revision and is not dirty, every promotion of a technical decision follows a passing check, every line is valid, and `handovers/` matches the ledger. Exit code 0 is clean, 1 means errors, 2 means the folder could not be read. The app shows the same result under Improve, Ledger integrity.

An eval harness records suite runs with `python3 -m designc record /path/to/registry --by <harness>`, sending `suite_run`, `grader` and `suite_run_finished` events as JSON lines on stdin. Nothing else can be recorded this way, and a batch with one bad line records nothing. The folder needs no model. Improve shows the runs under Suite runs: pass@1, pass^k and every trial passed per run, and each trial's grader verdicts per eval task. Try it with `node dev/mock-suite-run.js | (cd python && python3 -m designc record ../fixtures/factory-registry --by mock-harness)` on a copy of the fixture.

To record on every commit, add a `post-commit` hook (the registry may be a subfolder of a larger repository):

```
#!/bin/sh
cd path/to/registry && python3 -m designc check . --record >/dev/null
```

## Health audit and overlay

Shows, on the C4 sheet, which elements have findings (build warnings, lint, duplicated code, dead code) and which design properties are backed by evidence. The audit calls no model and never writes to the repo it analyses.

```mermaid
flowchart LR
  R[code repo] -->|audit scan| S[findings.sarif]
  S -->|audit rollup + d.code paths| H[health.json in the registry folder]
  C[audit record] --> E[evidence.json]
  E --> H
  H --> O[sheet: Badges, health]
```

### Use it

1. Give your elements `d.code` paths (see [Code areas](#code-areas-dcode)); findings are mapped to elements by path.
2. Scan. It analyses a copy of the committed tree. The JS analyzers (eslint, jscpd, knip) install once into `~/.cache/designc-audit/tools` (override with `DESIGNC_AUDIT_TOOLS`); .NET repos use `dotnet build`:

   ```
   node audit/audit.js scan /path/to/repo --out /tmp/audit            # writes findings.sarif and scan.json
   node audit/audit.js scan /path/to/repo --out /tmp/audit --tools eslint,jscpd   # a subset
   ```
   `--project <sln|csproj>` picks the .NET project; `--sonar` adds SonarAnalyzer. `dotnet build` and knip run code from the repo (its project files and config), so they run only with `--trust-repo` (on this machine) or `--sandbox` (in a container with no network; `DESIGNC_CONTAINER_ENGINE`, image `designc-runner`); without either they are skipped and named in `scan.json`, and the read-only tools still run. See `docs/security-trust.md`.
3. Roll up into the registry folder. `--model` is the registry folder, not its `model/` subfolder:

   ```
   node audit/audit.js rollup --sarif /tmp/audit/findings.sarif --model /path/to/registry --out /path/to/registry --repo /path/to/repo
   ```
   This writes `health.json`. Add `--write-baseline` once to accept today's findings as `baseline.json`; later rollups mark findings as new or old against it.
4. Open the registry in the app, then in the C4 sheet set the badge select to **Badges: health**.

### Evidence for design properties

A property you declare on an element (for example `idempotent` or `cached`) is shown as *declared* until something checks it. Record a check:

```
node audit/audit.js record --out /path/to/registry --element <element id> --property idempotent --by "my test name" --result pass --repo /path/to/repo
```

This appends to `evidence.json`, stamped with the repo's HEAD commit. Re-run rollup to refresh `health.json`. Status is computed, never stored: *unknown*, *inferred*, *declared*, *verified* (a passing check) or *violated* (a failing one). A check counts as fresh only while no file under the element's paths changed since the commit it ran at; after that it falls back to *declared*.

#### Prove it in the model, then in code

`idempotent` has a second route that nobody types: the element names the P test case whose spec monitor proves it.

```
"d.idempotent" "yes"
"d.idempotent.p" "tcIdempotent"      // the P test case in behaviour/*.p
"d.idempotency.key" "Idempotency-Key" // optional: the request header that carries the key
```

- **Declared.** `d.idempotent.p` must name a test case declared in `behaviour/*.p`. When it does not, the gate says so as a *note* (never a blocking clause), and the Design sidebar shows the warning on the element.
- **Verified in model.** The Design sidebar lists each element that names a test case under *Properties*, with a **Prove in model** button; Run > Run All Decision Checks proves them too. It runs the same plan as a P criterion (`p compile`, `p check -tc <test> -s 1000`, trusted folder, `DOTNET_ROLL_FORWARD`). The result is a `check` event `{element, property: idempotent, proof: model, p_hash, outcome}`. It counts while `p_hash` (the `.pproj` and the `.p` files it lists) is unchanged; after a model edit it falls back until you prove it again.
- **Verified in code.** The Factory generates an xUnit test from the handover (`property_tests` in `handover.yaml`, `properties` on the element in `elements.json`: the same request twice, same key, same answer) and writes a `check` event `{element, property: idempotent, proof: code, commit, source: pipeline}` to `checks.jsonl`. `audit.js record` stays as the manual path; the status reads both. A code proof is fresh while no file under the element's `d.code` paths changed since its commit. The app asks git (read-only `git diff --name-only <commit> HEAD -- <d.code paths>`, in the `d.repo` repo from `repos` in designc.json, else the `codebase`; the folder must be trusted) for each commit in the ledger or `health.json`, keeps the answer for the session, and asks again when the window regains focus or after a commit from the Git tab. Until git answers, or when it cannot (no repo, unknown commit, no `d.code`), the code proof reads as stale and the badge shows what the model proof earns.
- **The badge** shows the furthest fresh proof: *declared*, then *verified in model*, then *verified in code*; *violated* when either fresh proof fails.
- **Handover.** An element that declares `d.idempotent: yes` gets `properties: {idempotent: {key?, p?}}` in `elements.json` (every other entry is unchanged), and `handover.yaml` gets `property_tests: [{element, property, operation, key?}]` for each in-scope element of that kind that serves an HTTP operation (a pinned OpenAPI `d.operation` on an incoming relationship). Absent when there is none.
- **Retry and timeout of an arrow.** An arrow that names `d.exercised.by` and declares `d.retry` or `d.timeout` adds `{element, property: retry, operation, rel: {from, to}, retries}` and `{element, property: timeout, operation, rel, timeout_ms}` to `property_tests` (`d.retry none` is 0 retries; fixed or backoff need a whole `d.retry.max`, else no entry and a note). The Factory proves them against a fake upstream (`IUpstreamAdapter`, optional): the fake always answers 503 and each request must arrive 1+N times, or it never answers and the caller must give up within 0.8 to 1.5 times the timeout plus 500 ms. It proves the number of attempts and the time to give up only, not backoff shape or jitter. The result is a `check` event with `proof: code` and `rel`; the Properties section lists each arrow as declared, verified in code or violated, and a proof goes stale when code under the source element's `d.code` changes. Contract: `docs/handover-property-tests.schema.json`.

The sample registry ships the fixture: `behaviour/idempotent-consumer.p` (monitor `AtMostOnceEffect`; `tcIdempotent` passes, `tcNoDedupe` fails), run by the selfcheck `p-behaviour` stage.

### Security scan on Extract Code Map

The scan is on by default. Turn it off, and see which of the three scanners are installed (with the install command to copy), in **Set up, Code scanners**; it writes this to `designc.json`:

```json
"audit": { "onExtract": false }
```

After **Extract Code Map** finishes, designc scans the committed tree of the codebase (or each of `repos`) in the background and puts the findings on the design: **Badges: health** shows them per element, by category, and the Code issues list in the Code map sidebar shows each one (severity, rule, message, file and line, element); a row opens its file. A scanner that is not installed or did not run is named there with what it would catch and an install command to copy; designc never installs anything, and an empty list never reads as safe. Only osv-scanner talks to the network (package names and versions to api.osv.dev). Issues are advice and never block the gate. **Plan a fix** on a row opens a checklist of the issues (that one ticked): the ticked ones go into one work item, which keeps only each rule, file and line and our own advice, never the scanner's text. Nothing is built or sent.

| Category | Tool | Finds |
| --- | --- | --- |
| `secret` | [gitleaks](https://github.com/gitleaks/gitleaks) | API keys, tokens, passwords and connection strings in files. Always an error. Run with `--redact`: the secret itself is never stored |
| `vulnerable-dependency` | [osv-scanner](https://github.com/google/osv-scanner) | Packages with known vulnerabilities, from lockfiles (`package-lock.json`, `packages.lock.json`, ...). Needs api.osv.dev |
| `security` | [semgrep](https://semgrep.dev) | Insecure code: SQL built from strings, TLS checks off, old SSL/TLS versions, unsafe deserializers, weak hashes and ciphers (DES, ECB), XML external entities, shell commands built from strings (C# `Process.Start`), `eval`, raw HTML in React, shell commands from values, tokens in localStorage, and Python equivalents |

Install the three on PATH, or name each one with `DESIGNC_GITLEAKS`, `DESIGNC_OSV_SCANNER`, `DESIGNC_SEMGREP`. A missing tool, or one that cannot reach its database, is skipped and named in the result; the others still run. The scan runs programs over the code, so the folder must be trusted, as for git.

Semgrep uses the local pack in `audit/semgrep/`: no rules are fetched, and metrics and the version check are off. For a bigger pack where the network allows it, set `DESIGNC_SEMGREP_CONFIG=p/default`.

The scan writes `health.json` in the registry (counts and categories only, never the finding text) and the SARIF to `.designc/audit/security.sarif`, which is git-ignored. To keep a full audit's lint on the overlay too, list its SARIF: `"audit": { "onExtract": true, "include": ["../audit/findings.sarif"] }` (with split repos, `{"repo": "Api", "sarif": "..."}`). Findings in no `d.code` area are counted as unmapped, never guessed onto an element.

The same from the command line, or in CI:

```
node audit/audit.js security --registry /path/to/registry      # JSON summary on stdout
node audit/audit.js scan /path/to/repo --out /tmp/audit --security   # add the three to a full scan
```

Limits: gitleaks reads the files at HEAD, not git history (run `gitleaks git` on the repo for that). osv-scanner reads lockfiles and old .NET `packages.config` files, and checks only the packages they name (`--no-resolve`): for newer .NET projects, turn on `RestorePackagesWithLockFile` to cover indirect packages. The local semgrep pack is small and high-signal; it is not a full SAST.

### Gate a branch in CI

```
node audit/audit.js diff /path/to/repo --base origin/main > new.sarif
```

Prints SARIF of findings new since the base ref. Exit 0 means none, 1 means new findings, 2 means it could not run.

## Selfcheck (local CI)

Runs the tests on what is **committed**, in a clean worktree and a container with no network, and records the result on the commit. It calls no model.

```mermaid
flowchart LR
  C[commit] --> W[clean git worktree]
  W -->|npm ci, bridge network| R[restore]
  R -->|--network none| T[tests]
  T --> P[parity-of-rules]
  P --> Y[pytest if python/ has tests]
  Y --> N[git note refs/notes/selfcheck + JSON on stdout]
  N --> H[pre-push hook gates main and release/*]
```

### Use it

1. Build the runner image once. Podman is the default engine; with Docker set the engine variable:

   ```
   DESIGNC_CONTAINER_ENGINE=docker docker/runner/build.sh
   ```
2. Check HEAD: `DESIGNC_CONTAINER_ENGINE=docker scripts/selfcheck.sh`. Progress goes to stderr, one JSON record to stdout.
3. Other forms: `--commit <sha>` checks another commit, `--stage tests|pytest|parity-of-rules` runs one stage, `--local` runs on the host without a container (recorded as env `local`, which the gate does not accept).
4. See the last result for a commit: `scripts/selfcheck.sh --status [sha]`. It exits 0 only for a full, container, passing record.
5. Gate pushes: `scripts/selfcheck.sh --install-hook`. A push to `main` or `release/*` is then refused unless the tip commit has a current container pass. Only the tip is checked, and `git push --no-verify` skips the hook. The hook will not overwrite one that is not ours.

Exit codes: 0 pass, 1 a check failed, 2 could not run (no engine, no image, restore failed, bad arguments), 3 no record (`--status` only). A failed stage does not stop the later ones.

A record is current only while `checks_hash` matches: the hash covers `scripts/selfcheck.sh` and `scripts/selfcheck/**` (`--checks-hash [sha]` prints it), so changing the checks invalidates old passes. Records live in `refs/notes/selfcheck`; push them with `git push origin refs/notes/selfcheck` if you want them shared.

The Playwright/Electron e2e suite is not run (it needs the electron binary and a display). Environment variables: `DESIGNC_CONTAINER_ENGINE`, `DESIGNC_RUNNER_IMAGE` (default `designc-runner:latest`).

## Decision checks run on your machine

Run > Run All Decision Checks (Ctrl+Shift+B) runs each decision's `checks` as shell commands in the registry folder, writes pass or fail to the ledger, and streams output to the Output panel. Because those commands come from the repository, the app asks you to trust a folder the first time, like VS Code's workspace trust. Only trust folders whose decisions you'd be willing to run. P criteria run the same way: `p compile` and `p check` execute the `behaviour/` project in that folder, so trust applies to them too.

To stop being asked, set `"trustAllFolders": true` in `state.json` in the app's user data folder (`~/.config/designc` on Linux, `%APPDATA%\designc` on Windows, `~/Library/Application Support/designc` on macOS; Electron names it after `productName`). It is deliberately not a `designc.json` setting, because that file comes with the repository.

### Approving a folder's settings

Some `designc.json` settings send a secret somewhere or start a program: the model gateway (`llm.baseUrl`, `llm.apiKeyEnv`, `llm.command`), ACP and AG-UI agents, Langfuse, `dispatch`, `p.ai` (PeasyAI) and `inheritEnv`. A registry from someone else could point them anywhere, so before the first action that uses them designc shows every host with the environment variables it would receive, and every program with its arguments, and asks you to approve. The approval is stored in `state.json`, outside the registry, and is asked again when any of those values change (after a `git pull`, say). Programs also need the folder to be trusted. Hosts must use https, except `localhost`. Only actions you take open the question; background work such as telemetry or the model list waits and shows **Approve settings** instead. A folder that redefines a built-in agent gets a separate entry ("Claude Code (from this folder)"), so the familiar button always runs the built-in. `DESIGNC_ALLOWED_HOSTS` (or `allowedHosts` in `state.json`) pre-approves your gateway's hosts; programs always ask. Built-in agent packages are pinned to exact versions. Detail: [docs/security-trust.md](docs/security-trust.md).

## Formal behaviour with P

P is part of the design, not an extra. The pieces:

- **Linked to the model.** `d.p.machine "BookingsDb, Writer"` on a container or component names the P machines that model it. A name no `behaviour/*.p` declares is a gate warning. A P proof (a criterion's P check, an element's "Prove in model") goes stale when the design it covers changes: the mapped elements' properties and every relationship touching them are part of the proof's hash. Without `d.p.machine` nothing changes. Detail: [docs/p-gate.md](docs/p-gate.md).
- **Enough schedules.** A decision check that runs `p check` with no `-s` or fewer than 1000 schedules is a warning: P explores one schedule by default, so a pass proves little.
- **Liveness, not only safety.** When relationships retry or deliver at least once and no spec has a `hot` state, the gate warns that only safety is checked: add a spec that says the system makes progress.
- **Drafted from the design.** `designc-core p-draft <registry> [--elements A,B]` writes a P project under `behaviour/generated/<slug>/`: a machine per element, events from `d.message` and domain packs, and a failure environment from each relationship's properties (at-least-once delivers duplicates, at-most-once drops, `d.retry` with `d.retry.max N` retries up to N times, `d.idempotent yes` dedupes and gets a safety spec, async and retry paths get a liveness spec). It never overwrites a file and prints the `d.p.machine` lines to add. designc does not compile it: run `p compile` once. Detail: [docs/p-generation.md](docs/p-generation.md).
- **With PeasyAI.** When P's PeasyAI MCP server is installed, **Draft P model with PeasyAI** in the Design sidebar generates P for the selected element, compiles and model-checks it, fixes failures, and offers the files for approval under `behaviour/generated/`. `p.ai` in `designc.json` changes the command. Without PeasyAI it falls back to the template draft. Detail: [docs/peasyai.md](docs/peasyai.md).
- **Runtime conformance (PObserve).** Freezing lists in `handover.yaml` (`pobserve`) the P specs the built code's logs must satisfy, the Design view shows which events each mapped element must log, the Factory checks the logs with PObserve (one run per spec) and Build shows the result under Runtime conformance. Exclude a spec with `{"p": {"pobserve": {"exclude": ["SpecName"]}}}`. Detail: [docs/p-conformance.md](docs/p-conformance.md).

## Keys

| Keys | Does |
| --- | --- |
| Ctrl+O | Open folder |
| Ctrl+S | Save |
| Ctrl+. | Quick fix: record a decision for the problem under the cursor |
| Ctrl+Shift+B | Run all decision checks |
| Ctrl+Shift+G | Ask grill-me |
| Ctrl+Alt+V | Toggle the C4 sheet |
| Ctrl+Alt+I | Agent panel |
| Ctrl+Shift+K | Code map |
| Ctrl+Shift+R | Extract the code map |
| Ctrl+Shift+M / U | Problems / Output panel |

## Tests and mocks

```
npm test                          # node --test "test/**/*.test.js"
npm run e2e                       # @critical journeys; the app stays hidden on every OS (xvfb-run is optional)
npm run e2e -- --workers=2         # the e2e files run in parallel, one worker per 4 cores (1 to 4) by default; --workers N or DESIGNC_E2E_WORKERS=N overrides it
```

The end-to-end journeys (`e2e/*.spec.js`, one file per area) drive the real app on a scratch copy of the registry. `scripts/agent-gate.sh` runs them as a Claude Code Stop hook. They are never skipped or loosened.

Core logic, the extractors, the ledger, the CLI and the governance checks run in Node. Headless app runs use `DESIGNC_SNAPSHOT` and `DESIGNC_STEPS` (see below). Scripted mocks in `dev/` (gateway, ACP agent, AG-UI service, Anthropic API, eval and suite runners) let you try the agent flows without real keys. Always run flows against a copy of `sample-registry`, because they write files.

## Layout of the code

| File | Role |
| --- | --- |
| `extract/` | Deterministic extraction (`data/` is the data scanner: adapter registry `index.js` and the `dbt-files` adapter): `csharp.js`, `js.js`, `js-calls.js` for containers and edges; `components*.js`; `code.js` with `code-cs.js`, `code-js.js`, `code-fs.js` for types and methods; `coverage.js`; `link.js`, `dsl.js` |
| `renderer/quality.js` | Pure, pluggable code quality metric registry (QC001 to QC005) |
| `telemetry.js` | Langfuse reader: Observations v2 and Scores v3, grouped into runs |
| `integrations/DesigncTelemetry.cs` | The tagging convention for the .NET harness |
| `main.js` | Main process: folder-scoped file access, watcher, ledger appends, check runs, gateway calls |
| `preload.js` | The only bridge to the UI (context isolation on, Node off in the renderer) |
| `renderer/core.js` | The design compiler: DSL parser, DC000 to DC017, gate, drift. The one front end: the app, `designc-core` and the `python -m designc check` shim all run it |
| `renderer/agent.js` | Agent panel: the one agent per folder, fail-closed policy, tools, approvals, streaming loop |
| `renderer/agents.js`, `skills.js`, `skills/` | Which tools each folder's agent has (and how old `agents.<role>` settings map), and the skills it can load |
| `acp.js` | ACP client: spawns agents, JSON-RPC over stdio, routes updates, permissions and file requests |
| `designc-mcp.js` | Stdio MCP server that gives ACP agents designc's tools via the running app, or six read tools headless (`list_runs` and `explain_run` explain a Factory run that did not succeed) |
| `dev/mock-gateway.js` | Scripted OpenAI-compatible gateway for demos and tests |
| `dev/mock-acp-agent.js` | Scripted ACP agent for demos and tests |
| `dev/mock-agui-server.js` | Scripted AG-UI service shaped like a MAF host, for demos and tests |
| `integrations/maf-agui-host/` | Sketch of the MAF host exposing designc's agents over AG-UI |
| `renderer/work.js`, `renderer/workview.js` | Work items: validation, states, conflicts, digest, judge score, parity done_when; the Work view |
| `renderer/featuremap.js`, `renderer/featureview.js` | Feature map: `features/<id>.yaml` (what a feature is and how it is proved), checks FM001 ids, FM002 states, FM003 grammar, FM004 proof as Problems rows, and the Features list in the Work view. Contract: `docs/feature-map-contract.md` |
| `renderer/parity.js`, `renderer/parityview.js`, `recorder/` | Legacy parity: the comparison contract, the Parity view, and the recorder run outside the app |
| `renderer/requirement-import.js` | Requirement import: read pages, plan, YAML stubs |
| `git.js`, `terminal.js` | Main-process git (fixed argument arrays, hooks never run) and the integrated terminal |
| `renderer/app.js` | Workbench: Monaco setup, views, panels, sheet, dashboards |

Headless screenshots for docs or CI: `DESIGNC_SNAPSHOT=out/shot DESIGNC_STEPS='[]' xvfb-run npx electron . --no-sandbox /path/to/registry`.

## Deployment view picker

The Deployment view lists each `deployment` view declared in the model (`key · scope · environment`) and `All of <environment>`. A view scoped to a software system hides unrelated nodes and shows other systems' instances in shared nodes as "+ N from <system>". Clicking a node shows what is lost if it is unavailable, split into this view and other systems. `"deployment"` in `designc.json` sets the default (a view key, else an environment name); your last pick is remembered per registry.
