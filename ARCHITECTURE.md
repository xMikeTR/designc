# Architecture — designc desktop

> Living document. Updated at the end of every /plan execution and
> whenever module boundaries or interfaces change.
> Source of truth for blast radius assessment, onboarding, and enterprise
> architecture aggregation.
> Last updated: 2026-12-03 — F7 patterns and principles: `renderer/patterns.js` (pure, dual-loaded like `work.js`) holds a 21-pattern catalogue (event-driven weighted; shared database is labelled an anti-pattern) and `match(model, {domain, behaviour})`, which names a pattern only from relationships, technology strings, tags, names, `d.*` and pinned domain-pack or P-behaviour event payloads, as `match` or `possible` (with `missing`). The canvas draws a chip on a matched box (tooltip: why, trade-off, question) and lists them in the element inspector; the design review gains `designPatterns` and a Patterns section. `Patterns.PRINCIPLES` (rule id), `STRIDE` and `ASI` map findings and review items to a principle and the question a senior asks; shown under canvas findings, Problems rows and in the review tables. The rule messages are not touched, so the command line and `parity-of-rules` compare the same text (the Python port is retired; the parity stage compares `Core` with the headless runner). `test/patterns.test.js` fails when a rule id has no principle.
> Also 2026-12-03 — Screens across repos (F4): `renderer/ui-screens.js` (pure, dual-loaded) reads `designc.json` `ui.screens` in three forms (flat = the codebase, screen-first `{Screen: {repo: [globs]}}`, repo-first `{repo: {Screen: [globs]}}`; a top-level key that is a known repo key whose values are all pattern lists with a non-repo name among them is repo-first) and `add` merges a proposal. `extract/ui.js` `build` reduces it to one repo; new `buildRepos` builds each `repos` repo on its own root and merges one `facts.ui` (`repo` is `Api + Web`, every file path prefixed with its repo key, a screen named in two repos becomes one) so `ui.screens` no longer says "not supported with repos"; the flat form in a repos design is an unresolved entry. `docs/ui-graph.schema.json` is unchanged. Find screens: `extract/ui-find.js` (`find`, `propose`, `framework`; read-only, built-ins only) via `screens:find` in main scans each repo for pages/views/screens/routes folders of React files and for Angular, Vue, Svelte or Razor/Blazor; the Code map UI tab (`cmFindScan`, `cmFindTip`, `findScreens` in `renderer/codemapview.js`) is no longer disabled with no screens: its tooltip carries the framework note, a click shows the proposal as an approval card in the agent panel (`proposeCard` in `renderer/agent.js`, no model involved) and Approve writes `designc.json` from the renderer (Policy `WRITE_PATHS` unchanged) then re-extracts. Tests `test/ui-screens.test.js`, `test/ui-find.test.js`, `test/extract-ui-repos.test.js`, e2e `user can find screens in a second repo`.
> Last updated: 2026-12-01 — Bugs and requirement-free items: `Work.validate` (and the Python mirror, word for word) lets a repo item name a `reason:` or `evidence:` instead of a requirement; evidence kind `bug` ({bug, expected, actual}) travels to `evidence.json` (schema branch `bug`) and BUILD.md's What's wrong. `Work.bugOf`, `escapeRow` for bug items (no `ref`, the item id as reference), `causeProblems` and `setCause` (the item's `cause:`). Grill-me's writer `propose_cause` (card; refused when a cited file is in neither the registry nor the codebase); Work's New bug and Why did this happen?; Done records `escape` and `escape_classified` from an approved cause. Set up's recommended layout (`Setup.layoutPlan`): folders, git-ignored `pages/` as the default import folder (main `restoreImportDir`, IPC `import:use`); Import reads the known folder with no dialog.
> Also 2026-12-03 — Flow asks about UI, never skips silently: `Flow.of` steps carry `state` (`done|skipped|open`) and a `reason` when skipped (a later `qualified` step reuses the shape); `done` stays true for skipped, so progress counts it, but `flowHtml` draws a skipped step as a muted dash with its reason, never the done mark. `s.ui` is now `Flow.uiSignals(requirement, elements, parentOf)` = `{tagged, likely, images, none}`: tagged (UI tag on the element or an ancestor), likely (untagged, `technology` matches `Flow.UI_TECH`, the one matcher list), images (the requirement's `images:`), none (`ui: none` on the requirement). Tagged: acceptance required. Nothing tagged but likely elements or images: `specified` is open and Next is `Tag <element> as UI?` (action `tagui`) or, for mock-ups with no candidate element, Map one; both beside `No UI here` (`noui`). Otherwise skipped (`no UI element`, or `answered: no UI`). Both answers are person-initiated through `runTool(..., {person: true})`, so they show the usual approval card and mark `AG.approved`: `tagUi` sends `propose_model_edit` with the declaration line from `Flow.tagUiLine` (refused when the model spans several files or the line is not a plain declaration), `noUi` the `set_requirement_ui` writer (not in any agent role: an agent cannot say a requirement has no UI), which writes `ui: none` (the only value `records.js` accepts). A changed page re-imported rewrites the requirement file and drops `ui: none`, so the question returns. No Python mirror.
> Also 2026-12-03 — Grill-me drafts quality scenarios: new write tool `mint_quality_scenario` (`Core.qualityScenario`, core-scenarios.js) refuses at mint time what the gate would refuse (artifact not a model element, `quote` not in the page, importance/difficulty not high|medium|low, missing measure) and writes `scenarios/<id>.yaml` via the approval card; `proposed: true` writes `measure_status: proposed`, which `scenarioReport` carries as `measureStatus` and the Scenarios list shows as `measure proposed`. Grill-me's instructions forbid inventing a number. Flow gains `qualified` after `described`: open when `Flow.qualityConcern(page)` (pure keyword/number heuristic) finds a concern and no scenario names the requirement, skipped with a reason when the page states none; next action `draftQualityScenarios`. Revised same day: a page not yet read (`A.concerns[id]` undefined) is now `open`, not skipped (a skipped step counts as passed, and designc does not know); Next is `readpage` ("Choose the import folder to check the page for quality concerns"), which runs `chooseFolderForConcerns` (choose folder, `loadPageConcerns`, redraw). The UI step is unaffected: `images` comes from the requirement record, not the page. `A.concerns` caches the heuristic per requirement (`loadPageConcerns`). `python/` does not validate scenarios (registry.py only loads the YAML), so no mirror change. New scenario (manual) is unchanged.
> Also 2026-12-03 — One tokenizer: `Core.tokenize` is exported and its tokens carry absolute offsets `s`, `e` (additive); `renderer/canvas/dsl-edit.js` dropped its own tokenizer and uses Core's (`DesigncCanvas.dsl.tokenize` stays as an alias). `test/grammar-conformance.test.js` is a differential test of `locate()` against `Core.parse` over every repo `.dsl` fixture and edge cases. Behaviour change in `locate` only where the old lexer was wrong: `!include <path>` is one skipped token and bare numbers are ids.
> Also 2026-12-01 — Guided flow: `renderer/flow.js` (pure: `Flow.of` gives a requirement's steps mapped, landed, described, specified, itemised, frozen, done, and the one next action) drawn by `flowHtml` (workview.js) on each requirement row, its Next button run by `flowNext` (app.js); the parity line shows only for a requirement a parity scenario proves. `Work.fromRequirement` derives a repo item from the model (writes from `d.code`, repo from `d.repo` through `designc.json` repos, `ui:` per spec whose component is an element, `review: landing` when approved, gate from `designc.json` `work.gate`) and lists what the person still decides; `workFromRequirement` writes it through `workNew`. `draftAcceptance` asks Grill-me for a requirement's criteria.
> Also 2026-12-01 — Flow effort: the import folder is remembered per registry in state.json (`importDirs`, restored in `setRoot`, dropped when gone, IPC `import:remembered`, set only by `import:choose`); the agent picker is remembered per registry in localStorage (`rememberAgent`), and one-click Grill-me actions fall back to `webAgent()` (the first agent designc.json names) instead of the first preset. e2e `launch` takes `userData` to restart on the same profile.
> Also 2026-12-01 — Atomic registry writes: `paths.js` `writeAtomic` (temp file beside the target, then rename; Windows lock errors retried, then written in place) is used by `fs:write` (frozen handover files stay exclusive `wx`), `reference:extract`, `reference:extractUi` and `acp.js` `fs/write_text_file`; the watcher skips `isTempWrite` names. Fixes readers (agents, tests, reloads) seeing an empty file mid-write; `test/write-atomic.test.js`.
> Also 2026-12-01 — Image variance: `TestScenarios.diffRuns` keys an image-only structured case by `imageKey` (image, screen, sorted step controls) next to sentences (a case with a quote stays keyed by it; an empty quote no longer matches every sentence); `mintProblems` refuses an image-only flat case (`image_case_not_structured`); the variance card matches image cases by key.
> Also 2026-12-01 — Requirement images: `paths.js` `readPages` lists each page's `<stem>.assets/` images (`assets`: name, sha256, bytes) and `importAsset` reads one (IPC `import:asset`); `RequirementImport.read` folds their hashes into `version` (`+img-<8 hex>`) and writes `images:`; `read_import_page` returns `{text, images}` and `runTool` passes `images` on (built-in loop: one user message of image parts after the tool results, `toolImages`; `Llm.toAnthropic` maps them to image blocks; MCP: image content in `designc-mcp.js`; AG-UI: named, not sent). Test scenarios take `source_image` (`Records`, `TestScenarios.mintProblems` `image_not_in_page`); `mint_acceptance` takes `locators`, case `uses` and `image`, checked by the new pure `renderer/acceptance-draft.js`. The fetch scripts save page images (same host only, 20 a page, 5 MB). Journey: Grill-me drafts an acceptance criterion from a mock-up.
> Also 2026-11-30 — Handover carries reference code maps: `Core.handoverPlan` takes `referenceMaps` ({key: `RefMap.summary`}), freezes `references/<key>.map.json` (sorted keys, inside the id), lists `map` in the `references` entry and returns `notes` for references without a map (shown in the freeze confirmation, never blocking); `freezeOnce` reads them via `RefMap.pathOf`. No gate or ledger change.
> Also 2026-11-30 — features in the handover: `Core.handoverPlan` takes `features` (read by `freezeOnce` in `renderer/app.js`), `handoverFeatures` in `renderer/core-handover.js` freezes the ones touching the handover (element, requirement or screen; all in a whole freeze) under `features/`, lists `features: [...]` in `handover.yaml` only when non-empty, copies their screen specs under `ui/specs/` when the ui part has not, returns `notes` for a missing spec (appended to the freeze confirmation), and `buildBrief` adds a do-not-edit line. FM00x never block; its `notes` are appended to the reference-map notes.
> Previously 2026-11-30 — Reference code maps: `reference:extract` (main) extracts a `references` repo read-only into `asbuilt/facts-<key>.json` through `renderer/refmap.js`; `get_code_map` takes an optional `reference` (app and headless, same text); the Code map sidebar lists references with Extract. No gate, drift or ledger change.
> Also 2026-11-27 — S11 feature map slice 1: `features/<id>.yaml` (format `docs/feature.schema.json`, contract `docs/feature-map-contract.md`), read by `renderer/featuremap.js` (pure; checks FM001 ids, FM002 states, FM003 grammar, FM004 proof, as Problems rows, never `Core.RULES` or gate clauses) and listed in the Work view by `renderer/featureview.js`; `features` is a `GATE_INPUTS` entry (dirty check only).
> Also 2026-11-26 — S9 request counts: `Parity.stepCalls`, per-step `calls` in snapshots with `--har` (`timed` in `scripts/parity-record.js` marks each act), a `calls` finding in `compare`, covered by a bound decision's `calls:` (`Parity.callsProblems`); fixture requests take `step`.
> Also 2026-11-26 — S10 display: the decision card in `renderer/app.js` adds "· N options considered" from the pure `Records.optionsCount(d)`. S10 decision `options:` (N6): `Records.validate` checks it on decisions (`options: must be a string or a list of strings`), `docs/records.schema.json` describes it, `Refactor.decisionDraft({options})` and `mint_decision` (`options: string[]`) write it after `statement:` only when non-empty; Python does not validate decision fields, so nothing mirrors;
> Also 2026-11-26 — S8 Record as escape: `Work.escapeRow` and `workRecordEscape` in `renderer/workview.js` (Done on a fixed Jira bug records an `escape` row with its countermeasure), and a `fix` dispatch target example in the README.
> Also 2026-11-23 — S7 evidence in the handover: `Core.handoverPlan` takes `evidence` (gathered by `freezeEvidence` in `renderer/workview.js`, passed by `freezeOnce`), cuts it down to kinds, keys and counts in `handoverEvidence`, and writes a derived `evidence.json` (`designc.handover.evidence/1`, named `evidence:` in `handover.yaml`, its hash in the id) and BUILD.md gains `## What's wrong` first; the Jira sweep now writes `link:` in each inbox entry. Before that, S6 evidence: work items take `evidence:` (parity step, Jira key or escape; repo items only, validated word for word in `renderer/work.js` and `python/designc/work.py`); `Work.prefill` writes the item text; Parity gets New item from this on a failing step and the Inbox gets Fix as repo item (a key named in evidence leaves the Inbox). Before that, S5 landing in the handover: `Landing.forHandover` picks the approved, unchanged landings of the requirements a handover carries; `Core.handoverPlan` takes `landings` and writes a derived `landing.json` (`designc.handover.landing/1`, named `landing:` in `handover.yaml`, requirement and hash in the id) and BUILD.md gains "Where it lands"; `review: landing` is satisfied by them (`Work.doneProblems` `landings`, `Work.landingEvidence`). Before that, S4 landing loop: `Landing.effects`, approval (`contentHash`, `approvalState`), correction, `propose_landing` and `review_landing` (Grill-me), ledger kind `landing_approved`. Before that, N5 principles: `d.style`, `d.api`, `d.ui` (inherited like `d.zone`), `Core.principle`, rules DC012 to DC014 in `renderer/core.js`.
> Also 2026-11-22 — Checker drafts (S1c): binding a technical fix decision with no runnable check starts an agent draft of the script (`write_check`, `needsChecker`/`startChecker` in `renderer/agent.js`; Approve and run saves, replaces the TODO and runs it); e2e launches isolate real agents (`e2e/agent-shim.js`).
> Also 2026-11-22 — `facts.endpoints` (S1b): endpoint and handler nodes from `extract/endpoints.js`, three silent route misses reported as `unresolved`. Retry 1: handler links only to the enclosing type, comments and non-route calls are not endpoints, chained and second-on-line calls reported, regex and F# type-variable spans fixed. Earlier, 2026-11-02 — QA bugs against recorded parity (intelligence plane phase 1): `renderer/parity-qa.js` (pure: behaviour table, grouped diff, QA file, buckets), `scripts/parity-qa.js` (read-only CLI), QA bugs block in `renderer/parityview.js`, step `state` labels in `parity.js`.
>
> Previously 2026-10-18 — read-only references: `designc.json` `references` (`{key: {kind: "legacy", path}}`) read by `Dispatch.references`/`legacy` in `renderer/dispatch.js`; `Core.handoverPlan` takes `references`, lists `{key, kind}` (no path) in `handover.yaml` inside the id hash, and `buildBrief` adds a never-write rule; `{legacy}` fills dispatch and resume commands (`terminalview.js`); freeze confirmation names them unchecked; Set up has a Read-only references section. `fixtures/migration/` is a WPF-to-JS trial fixture (not app code).
> Earlier the same day: exploration finished. canvas, agent panel, ACP hub, MCP server,
> extract entry point and telemetry read and added. Verified by reading the code: `main.js`,
> `preload.js`, `ledger-store.js`, `renderer/ledger.js`, `renderer/core.js`, `acp.js`,
> `designc-mcp.js`, `extract/index.js`, the canvas `vocabulary`, `agentic-rules`, `dsl-edit`
> and `layout`, and the registry, decision, handover, grill-me, policy, tool and write paths
> of `renderer/app.js` and `renderer/agent.js`. Outlined only (function list, not bodies):
> the views, Monaco setup, C4 drawing and dashboards in `app.js`, the AG-UI loop in
> `agent.js`, `canvas.js`, `review.js`, `templates.js`, the scanners and linker under
> `extract/`, and `telemetry.js`; for those `AGENTS.md` is the reference.

## System Overview

designc is an Electron desktop IDE for system design in which the design is the source of
truth and code is a build output. One window hosts the design compiler (Design), a view
of the coding pipeline's runs (Build), the evals and improvement loop (Improve), an as-built code
map extracted from a .NET and JS/TS codebase, and an agent panel. It opens a *registry*
folder of plain files (model, decisions, requirements, proposals, handovers, ledger). It
talks to an OpenAI-compatible LLM gateway, Langfuse, ACP agent processes and AG-UI agent
services. Governing principle: probabilistic components propose; deterministic components
and humans decide.

`AGENTS.md` remains the detailed contract (IPC table, registry formats, ledger kinds,
invariants). This file is the structural map and the blast radius reference.

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Shell | Electron (context isolation on, sandbox on, Node off in renderer) | 44.5.1 |
| Language | Vanilla JavaScript, CommonJS in main, classic scripts in renderer. No bundler, no TypeScript | Node 20+ |
| Editor | Monaco, AMD build | 0.52.0 |
| YAML | js-yaml UMD | 4.x |
| End-to-end | Playwright `_electron` (`npm run e2e`, `xvfb-run -a` on Linux without a display); also the agents' Stop hook | @playwright/test 1.64 |
| Tests | `node --test "test/**/*.test.js"` | 101 tests passing on 2026-10-02 (`AGENTS.md` says there is no unit test runner) |
| UI graph parser | TypeScript compiler API, Node/main only, required lazily in `extract/ui*.js` (phase 7). Pinned: 7.0 is the Go port with no JS compiler API | 6.0.x |
| Packaging | electron-builder, unsigned | 26.x |

## C4 Level 2 — Container Diagram

```mermaid
C4Container
  title designc desktop — Container View
  Person(designer, "Designer", "Writes the model, binds decisions, approves agent writes")
  System_Boundary(app, "designc desktop") {
    Container(main, "Main process", "Electron main, Node", "File system scoped to the open folder, ledger appends, check runner, gateway calls, extraction, ACP hub, MCP bridge")
    Container(preload, "Preload bridge", "contextBridge", "window.host: the only renderer-to-main surface")
    Container(renderer, "Renderer", "Classic scripts, Monaco", "Design compiler, views, canvas, agent panel and all agent policy decisions")
    Container(mcp, "designc MCP server", "Node stdio", "Proxies tools/list and tools/call from ACP agents to the main process")
  }
  ContainerDb(registry, "Registry folder", "Plain files", "model, decisions, requirements, proposals, inbox, handovers, asbuilt, ledger, designc.json, jira-mapping.yaml; a study registry holds study/ topics instead of a model")
  ContainerDb(codebase, "Codebase", "Source tree", "Read-only: extracted, searched, read")
  System_Ext(gateway, "LLM gateway", "OpenAI-compatible, e.g. LiteLLM")
  System_Ext(langfuse, "Langfuse", "Observations v2, Scores v3")
  System_Ext(acp, "ACP agent", "Child process, JSON-RPC over stdio")
  System_Ext(agui, "AG-UI agent service", "e.g. MAF host, HTTP POST + SSE")
  Rel(designer, renderer, "Uses")
  Rel(renderer, preload, "window.host")
  Rel(preload, main, "IPC invoke and events")
  Rel(main, registry, "Reads, writes, watches")
  Rel(main, codebase, "Reads")
  Rel(main, gateway, "HTTPS, streaming")
  Rel(main, langfuse, "HTTPS")
  Rel(main, acp, "Spawns, stdio")
  Rel(main, agui, "HTTP POST, SSE")
  Rel(acp, mcp, "Spawns, stdio")
  Rel(mcp, main, "HTTP 127.0.0.1, per-run bearer token")
  Rel(main, renderer, "ui:call request/reply for approvals and tools")
```

## Module Map

| Module | Responsibility | Key Types | Dependents | Integrations |
|--------|---------------|-----------|------------|-------------|
| `main.js` (420) | Window, menus, all IPC handlers, `inside()` path scope, `codebaseDir()`, file watcher, folder trust, check runner, gateway chat, AG-UI run, MCP bridge, ACP wiring, snapshot harness | `state {recent, trusted}`, `root` | `preload.js` (by channel name) | File system, gateway, AG-UI, child processes |
| `preload.js` (101) | Exposes `window.host` | 30 invoke methods, 7 event subscriptions | `renderer/app.js`, `renderer/agent.js` | — |
| `ledger-store.js` (46) | `appendEvent(root, event)`: the only append path for both ledger envelopes; validates, stamps, routes by kind | — | `main.js`, 2 tests | `ledger/*.jsonl` |
| `git.js` | The only caller of the git binary: hardened read-only status, refs, log, show, confined to the registry | `findRepo, status, refs, log, show, head, isAncestor` | `main.js`, `test/git.test.js` | git binary |
| `renderer/gitview.js` | Git UI: status bar item, History, Compare tab | `G`, `gitRefresh`, `renderCompare` | `renderer/app.js` hooks | — |
| `renderer/work.js` | Work item rules: validate, states, conflicts, what is missing before Done. Pure, dual-loaded | `Work.validate (incl. evidence and `feature` done_when entries, judged from `feature_result`), prefill, inboxPending, states, conflicts, doneProblems, landingEvidence, coverage, addToList` | `renderer/workview.js`, `test/work.test.js` | `renderer/pathpattern.js` `Work.COUNTERMEASURES` (`lint`, `test`, `journey`, `designc_rule`, lowest first) and `Work.escapeRow(item, {countermeasure, gate, strengthens}, uuid)` (S8): the fields for `recordEvent('escape', ...)` or `{error}`: `id` from `Ledger.escapeId`, `description` `<id>: <title>`, `source: designc-done`, `ref {kind: jira, id}` from the item's first jira evidence, `element` the item's first element, `payload {item, countermeasure, gate, strengthens?, reference}`; no `caught_by` or `origin` (classified in Improve); `test/work-escape.test.js`. |
| `renderer/workview.js` | Work view: `freezeEvidence` (an item's evidence for the handover), Inbox (accept, Fix as repo item, dismiss), element picker, backlog, Start, Run gates, Done (an approved landing answers `review: landing`) | `loadWork`, `renderWork` | `renderer/app.js` hooks | `host.work*` After `item_done` on a repo item with jira evidence, `workRecordEscape` (S8) confirms, asks `askChoice` for the countermeasure (Repo lint rule, Test, Feature-map journey, designc rule; the first is the default), then the check's name (and for a journey the `<feature>/<journey>` it strengthens) and records an `escape` row through `Work.escapeRow`; any cancel or an empty name ends it quietly. Parity-only items are not asked. |
| `renderer/landing.js` | Change layer (a requirement's landing, `landings/<requirement>.yaml`): node index and resolve (mapped, new, ambiguous), validate, layer data per view level, pure edits, save rules, effects (callers, readers, consumers, unknown; read off the as-built model), approval (`contentHash`, `approvalState` checked against the `landing_approved` ledger row), `forHandover` (the approved ones a handover carries, and why a note is skipped), correction (`corrected`, `correctionProblem`, `draftProposal`), and the code-enforced checks for agent proposals and reviews (`proposalCheck`, `reviewCheck`). Pure, dual-loaded | `Landing.buildIndex, resolve, validate, parseFile, layerFor, augment, addStep, setEntry, addChange, prepareSave, effects, contentHash, approvalState, correct, corrected, prepareApprove, forHandover, draftProposal, proposalCheck, reviewCheck, reviewFor` | `renderer/landingview.js`, `renderer/agent.js`, `test/landing*.test.js` | `renderer/core.js` (`makeModel`) |
| `renderer/landingview.js` | Change layer on the code map: loader for `landings/` (not a REG_DIR), the Layer select, side-panel drawing, Save and Discard; draws on a copy of the view model | `loadLandings`, `lyPrepare`, `lyStyle`, `lyDecorate`, `lyBar`, `lyDecorateSide` | `renderer/codemapview.js` hooks, `renderer/app.js` boot and reload | `host.list`, `host.read`, `host.write` |
| `renderer/acceptance-draft.js` | What a drafted acceptance criterion may carry beyond states and cases: `locators` (closed roles, `Core.LOCATOR_ROLES`), case `uses`, case `source_image`; `problems` (refusals before the card), `locatorsYaml`, `caseExtras`. Pure, dual-loaded | `AcceptanceDraft.problems, locators, locatorsYaml, caseExtras` | `renderer/agent.js` (`mint_acceptance`), `test/requirement-images.test.js` | none |
| `renderer/flow.js` | A requirement's place on the way from page to built and its next step: `of(state)` over mapped, landed, described, specified, itemised, frozen, done; display and navigation only, never a gate input. Pure, dual-loaded | `Flow.of, uiSignals, tagUiLine, UI_TECH, STEPS` | `renderer/workview.js` (`flowHtml`, `flowState`), `renderer/app.js` (`flowNext`), `test/flow.test.js` | none |
| `renderer/refmap.js` | Code maps of read-only references: `pathOf` (`asbuilt/facts-<key>.json`), `document` (facts stamped `designc.reference.map/1`, `files` dropped), `summary` and `answer` (what `get_code_map {reference}` says, the same in the app and headless), `rows` (the sidebar). Never drift, code areas or a gate input. Pure, dual-loaded | `RefMap.pathOf, document, summary, answer, rows` | `main.js` (`reference:extract`), `renderer/agent.js`, `renderer/codemapview.js`, `renderer/app.js`, `headless/index.js`, `test/refmap.test.js` | none |
| `renderer/featuremap.js` | Feature map (`features/*.yaml`): `parseFile` (never throws) and `problems(features, ctx)` for FM001 to FM004; reuses `Parity.stepProblem`. Pure, dual-loaded | `FeatureMap.parseFile`, `problems`, `CODES` | `renderer/featureview.js`, tests | none |
| `renderer/featureview.js` | Loader for `features/` (not a REG_DIR; reads `ui/specs` itself) and the Features list in the Work view; sets `A.featureProblems` for the Problems panel | `loadFeatures`, `featuresHtml` | `renderer/workview.js`, `renderer/app.js` | `host.list` |
| `renderer/parity.js` | Legacy parity contract: shapes, normalise, exceptions from acceptance and business decisions, diff, compare, `parity_result`. Pure, dual-loaded | `Parity.normalise, snapshot, stepCalls, diff, compare, resultEvent, scenarioProblems, detect` | `renderer/parityview.js`, `renderer/agent.js`, `recorder/`, `scripts/parity-record.js`, tests | none |
| `recorder/journey.js`, `scripts/feature-run.js` | Feature journey executor beside the parity recorder, Node only, outside the app: `runs` (one run per journey x entry point), `resolveStep`, `findText`, `ready` (the `verify.ready` probe), `runFeature`; the CLI prints `{feature, outcome, journeys}` and writes no ledger. Takes `press`, `wait` and `request` from the adapters; `recorder/index.js` and parity's grammar are unchanged. Contract `docs/feature-map-contract.md` | `Journey.runFeature`, `ready` | `scripts/feature-run.js`, `recorder/adapters/fixture.js`, tests | `recorder/index.js`, `renderer/featuremap.js` |
| `renderer/parity-qa.js` | QA bugs against recorded parity: behaviour table, grouped diff (missing, divergent, new-only), `parity/qa/<screen>.yaml` reader, buckets (caught, not captured, state not recorded, not flagged, triage), and the join of UI-graph controls to the recording (7f). Pure, dual-loaded, fixed rules | `ParityQa.behaviour, group, read, report, fromCode` | `renderer/parityview.js`, `scripts/parity-qa.js`, tests | none |
| `renderer/parityview.js` | Parity view: scenarios, ledger results, report findings (New item from a failing step), screenshots | `loadParityScenarios`, `renderParity`, `parityNote` | `renderer/workview.js`, `renderer/app.js` hooks | `host.parityShot`, `host.list`, `host.read` |
| `renderer/study.js` | Study topics: parse, validate, append-only edits (sources, findings, questions, PoCs), human-only opinion and status, decision draft from a settled topic. Pure, dual-loaded | `Study.parse, addSource, addFinding, answerQuestion, setStatus, decisionDraft` | `renderer/agent.js` (Researcher tools), `renderer/studyview.js`, `test/study.test.js` | none |
| `renderer/studyview.js` | Study activity: topics sidebar, topic page, opinion and status (human only), Ask the Researcher; New decision from a study | `renderStudy`, `studySidebar`, `newDecisionFromStudy`, `settledStudies` | `renderer/app.js` hooks | `host.list`, `host.write`, `host.registryList` |
| `renderer/policy.js` | Agent policy, pure, dual-loaded like `ledger.js`: which tools a role may use, what an ACP agent may write, which disk changes were not approved | `Policy.{WRITE_TOOLS, WRITE_PATHS, verdict, writeVerdict, unapprovedChanges}` | `renderer/agent.js`, `test/policy.test.js` | — |
| `renderer/llm.js`, `llm-net.js` | Model providers: `llm.js` is pure (provider choice, OpenAI-to-Anthropic translation, request building), required by `main.js` and `setup.js`; `llm-net.js` is main-process I/O beside `git.js`. The renderer IPC (`chat`, `agentChat`) is unchanged | `Llm.{provider,request,toAnthropic,fromAnthropic,anthropicStream}`, `LlmNet.call` |
| `renderer/setup.js`, `renderer/setupview.js` | "Set up this folder": pure rules (env var names, merge, connection probes), dual-loaded and required by `main.js` for `setup:env`/`setup:test`; the page is a classic script like `gitview.js` | `Setup.{envStatus,validate,merge,probe,verdict}`, `openSetup`, `renderSetup` |
| `renderer/ledger.js` (1578) | Ledger schema: `KINDS`, `HARNESS_KINDS`, `validate`, `validateHarness`, `upcast`, `parse`, `derive`, `resolvedEventIds`, `totalTokens`. Pure, no I/O. Dual-loaded (script tag and `require`). 15 designc kinds in `STREAM` and `FINAL_KIND_FIELDS`, 15 harness kinds. A new kind needs an entry in both tables | Envelope `designc_v1` (`schema_version`, numeric `ts`), `harness_v1` (`envelope_version`, ISO `ts`); loaded events carry `_file`, `_line`, `_ts`, `_legacy` | `ledger-store.js`, `renderer/app.js`, `renderer/agent.js`, 5 tests | —. Ledger kind `feature_result` (S12b): a Factory kind in `pipeline.jsonl`, rule `journeys_shape`. Slice 17 adds `handover_closed`, `task.handover`, `elementHistory`, `handoverActuals`. |
| `renderer/pathpattern.js` | Repo path patterns with designc's own meaning: `create`, `matches`, `mayOverlap`. Pure, no dependencies, dual-loaded; `python/designc/pathpattern.py` mirrors `create` and `may_overlap`. `docs/path-patterns.json` is the contract designc runs and a consuming coding agent runs too | Normalised pattern strings in, booleans out | `renderer/core.js`, `extract/glob.js` | Any coding agent that reads `d.code` (shared fixture; System 2 keeps a copy) |
| `renderer/core.js` (1233) | Design compiler, pure; its one dependency is `renderer/pathpattern.js`: tokenizer and parser (`parse`), property specs (`SPECS`, `get`), `check` (DC000 validation, rules DC001 to DC014, `d.suppress`), `gate`, `latestCheck`, drift (`drift`, `driftModels`, `driftComponents`), levels (`atLevel`, `view`, `containerLevelText`), `spliceComponents`. Two extension hooks, `registerProperties` and `registerRules`, mutate the shared `SPECS` and `RULES`; the canvas uses both at load. No hash function (the `hash` helper is in `app.js`) | Element `{id, ident, name, kind, tags, technology, description, parent, props, line}`; rel `{id, src, dst, description, technology, props, line}`; model `{name, elements: Map, rels, errors, relById, label, isAncestor, locEl, locRel}`; diagnostic `{code, sev, msg, loc, hint, unknown, suppressed, related}`; gate result `{ready, clauses[]}` | `renderer/app.js`, `renderer/agent.js`, `renderer/canvas/*`, 12 tests, Python `designc` (parity) | —. Slices 16 and 17 add rules DC007 and DC008 (`timing`, `amplificationFrom`) and `forecast`, `freezeForecast`, `forecastSummary`. |
| `renderer/app.js` (1535) | Workbench: state `A`; registry loading (`loadSettings`, `loadYamlDir`, `loadRegistry`, `loadLedger`, `recompile`); registry actions (`recordDecision`, `newRequirement`, `newProposal`, `editYaml`, `setField`, `bindDecision`, `freezeHandover`); `runChecks`; `grill`; buffer and disk change handling (`onBufferChange`, `onDiskChanged`). Also Monaco setup, tabs, sidebars, panels, C4 drawing (`layout`, `drawModel`), code map, Build and Improve dashboards, telemetry aggregation (`telAgg`) and the canvas host (`canvasHostFor`) *(outlined only)*. A browser script, not requirable from Node | `A` (`decisions`, `requirements`, `proposals`, `handovers`, `yamlErrors`, `ledgerRaw`, `ledger`, `gate`, `buffers`, `grill`); loaded registry object = YAML mapping plus `id` (file name if absent) and `_path` | `renderer/agent.js` (shared global scope) | `window.host`. Slices 16 and 17 add the timing badge mode, `computeForecast`, `handoversBlock` and `closeHandover`. |
| `renderer/agent.js` (1370) | Agent panel: `ROLES` (architect, grill, analyst), `roleCfg`, fail-closed `verdict`, `TOOLS`, `READERS` (9), `WRITERS` (`propose_model_edit`, `mint_decision` (optional `options`), `mint_proposal`; Grill-me also `propose_landing` and `review_landing`, both behind a card, refusals decided by `Landing.proposalCheck`), `runTool` (the one execution path, records `agent_tool`), built-in loop `send`, ACP side (`sendAcp`, `onAcpUpdate`, `onAcpPermission`, `onAcpWrite`, `WRITE_PATHS`), MCP side (`onMcpList`, `onMcpCall`), bypass detection `agentSawChange`, AG-UI loop `sendAgui` *(outlined only)* | `ROLES`, `TOOLS`, `AG` (`approved`, `graceUntil`, `sessRoles`, `turn`); writer result `{title, detail, preview, apply}` or `{error}` | — | `window.host` |
| `renderer/canvas/` (8 files, 1416) | Drawing canvas that edits the model text; absent from `AGENTS.md`. UMD modules, requirable from Node. `vocabulary.js`: stencils, 11 quality and 17 agentic element properties, 3 relationship properties (`d.tool.effect`, `d.approval`, `d.protocol`), NFR, STRIDE and OWASP ASI question banks. `agentic-rules.js`: rules AG001 to AG011 (AG011: complex `d.agent.pattern` without `d.agent.patternWhy`) in core's rule shape, keyed on the `Agent` tag. `dsl-edit.js`: its own tokenizer and `locate()` that mirror core's grammar, plus pure text edits (`addElement`, `addRelationship`, `setProperty`, `setField`, `ensureIdent`, …). `layout.js`: positions keyed by identifier or `name:<name>`, saved to `model/<model>.layout.json`. `review.js`: design review (NFR questions per element role, STRIDE per trust-zone crossing), saved to `reviews/<date>-design-review.md`. `templates.js`: 6 starter patterns. `canvas.js`: mount, undo history, inspector *(outlined only)* | `DesigncCanvas.{vocabulary, agenticRules, dsl, layout, review, templates, canvas}`; canvas host `{core, getText, setText, getLayout, setLayout, onReveal, saveReview}` | `renderer/app.js`, 5 test files | — |
| `extract.js` + `extract/` (25 files) | Deterministic code map extraction. `extract/index.js` walks the repo once (skips dot-folders and build folders, depth 12, 20,000 files), runs the scanners (`csharp`, `js`), merges Facts, links, builds components, builds `facts.endpoints` (`extract/endpoints.js`: one node per HTTP endpoint and its handler), renders DSL. Scanners, linker and components *(outlined only; see `AGENTS.md`)*. With `designc.json` `ui.screens`, `extract/ui.js` adds `facts.ui` (`designc.ui.graph/1`): one screen's controls with role and name read from TSX/JSX through the TypeScript compiler, following in-repo components the screen renders (`extract/ui-follow.js`) but never a library's, with the conditions that render each control and its state props as source text (`extract/ui-behaviour.js`), and how values are formatted and which form rules a registered field carries (`extract/ui-formats.js`: Intl, toLocale*, date-fns, dayjs, moment; zod and yup schemas joined to react-hook-form `register` by field name); `designc.json` `ui.roles` maps a library tag to a role (`mapped`), and `extractUi` reads a `references` repo's screens into `asbuilt/ui-<key>.json` when a person asks (`reference:extractUi`, read-only); display only, shown by the Code map's UI level (with a Repo picker) through pure `renderer/uigraph.js` | Facts `{repo, extractedAt, projects, elements, edges, unresolved, components, internal, endpoints, componentEdges, ui?}` | `main.js`, 14 tests | Codebase (read-only) |
| `telemetry.js` (286) | Langfuse reader normalised into runs; falls back to a sample file inside the registry *(outlined only)* | Run | `main.js` | Langfuse |
| `acp.js` (124) | `AcpConnection` (spawn, newline-delimited JSON-RPC), `AcpHub` (connect, prompt, cancel; handles `fs/read_text_file`, `fs/write_text_file`, `session/request_permission`). Writes the file itself after the renderer approves | — | `main.js` | ACP agent processes |
| `designc-mcp.js` (47) | Stateless stdio MCP server; forwards `tools/list` and `tools/call` to the bridge with the per-run token and session id | — | Spawned by ACP agents | Main process over HTTP |
| `test/` (277 files) | Node test runner suites for core, ledger, extract, canvas | — | — | — |
| `dev/` | Mock gateway, mock ACP agent, mock AG-UI service | — | — | — |
| `e2e/`, `playwright.config.js`, `scripts/agent-gate.sh` | End-to-end journeys of the app (`journeys.spec.js`), launched by `helpers.js` with a scratch user data folder (`trustAllFolders`) on a scratch copy of `sample-registry` or `e2e/fixtures/ready-registry` (a registry whose gate is ready). The Stop hook runs the `@critical` ones when app files changed since the last pass (hash stamp in `.claude/e2e-pass`) and exits 2 on failure | — | `test/e2e-guard.test.js` | Electron, xvfb |

## Module Dependency Diagram

```mermaid
graph TD
  subgraph Renderer
    app[renderer/app.js] --> core[renderer/core.js]
    app --> ledger[renderer/ledger.js]
    app --> canvas[renderer/canvas/*]
    agent[renderer/agent.js] --> app
    agent --> core
    agent --> policy[renderer/policy.js]
    agent --> study[renderer/study.js]
    studyview[renderer/studyview.js] --> study
    studyview --> app
    parityview[renderer/parityview.js] --> parity[renderer/parity.js]
    parityview --> parityqa[renderer/parity-qa.js]
    parityqa --> parity
    parityview --> app
    agent --> parity
    main --> gitmod[git.js]
    app --> gitview[renderer/gitview.js]
    canvas --> core
    core --> pp[renderer/pathpattern.js]
    app -. registers props and AG rules .-> core
  end
  app --> host[preload.js window.host]
  agent --> host
  host --> main[main.js]
  main --> store[ledger-store.js]
  store --> ledger
  main --> extract[extract/]
  extract -->|glob.js| pp
  main --> telemetry[telemetry.js]
  main --> acp[acp.js]
  mcp[designc-mcp.js] --> main
  recorder[recorder/ + scripts/parity-record.js + scripts/feature-run.js] -. outside the app .-> parity
  qacli[scripts/parity-qa.js] -. outside the app .-> parityqa
  recorder --> store
```

`renderer/ledger.js` is the one file loaded on both sides of the process boundary.
Renderer script load order (`renderer/index.html`): js-yaml, `pathpattern.js`, `core.js`, `ledger.js`,
`canvas/vocabulary.js`, `layout.js`, `templates.js`, `review.js`, `agentic-rules.js`,
`dsl-edit.js`, `canvas.js`, Monaco loader, `app.js`, `agent.js`.

## High-Centrality Modules

Modules with multiple dependents — highest blast radius on change.
Used by structural-centrality-guard to determine escalation threshold.

| Module | File Path | Dependent Count | Dependents |
|--------|-----------|----------------|-----------|
| Design compiler | `renderer/core.js` | 5 + 16 tests + Python parity (`test/designc-cli.test.js`) | `renderer/app.js`, `renderer/agent.js`, `renderer/canvas/canvas.js` and `app.js` (register canvas properties and AG rules), `agentic-rules.js` and `review.js` (take `Core` as an argument), test suites, Python CLI `python/designc` |
| Path patterns | `renderer/pathpattern.js` | 2 + 4 tests + Python mirror + published contract | `renderer/core.js` (DC000, DC009, `codeAreaDrift`), `extract/glob.js` (`extract.components`, `extract.coverage`). A change of meaning must change `docs/path-patterns.json`; consumers conform |
| Ledger schema | `renderer/ledger.js` | 3 + 5 tests | `ledger-store.js`, `renderer/app.js`, `renderer/agent.js` |
| Main process | `main.js` | 1 (every `window.host` method) | `preload.js`; indirectly all renderer code |
| Preload bridge | `preload.js` | 2 | `renderer/app.js`, `renderer/agent.js` |
| Workbench globals | `renderer/app.js` | 1 | `renderer/agent.js` uses its state `A` and helpers through shared script scope |
| Extraction entry | `extract.js` | 1 + 14 tests | `main.js` |

## Integration Points

| System | Protocol | Direction | Canonical Name | Notes |
|--------|---------|-----------|---------------|-------|
| Registry folder | File system | Read, write, watch | Registry | Scoped by `inside()`; watcher is recursive, debounced 200 ms, skips `.git`, `node_modules`, `bin`, `obj` |
| Codebase | File system | Read | Codebase | `codebaseDir()` resolves against the registry root; no write handler |
| LLM gateway | HTTPS, OpenAI chat completions, SSE | Outbound | LLM gateway (LiteLLM) | Key from the env var named in `designc.json` |
| Langfuse | HTTPS | Outbound | Langfuse | Keys from env vars |
| ACP agents | Child process, JSON-RPC over stdio | Both | ACP agent | Presets: Claude Code, Codex, Gemini CLI, GitHub Copilot |
| MCP bridge | HTTP on 127.0.0.1, random port, bearer token per app run | Inbound | designc MCP | Started at module load |
| AG-UI services | HTTP POST + SSE | Outbound | AG-UI agent (MAF host) | Header values may use `${env:NAME}` |
| Decision checks | `spawn(cmd, {shell: true})` in the registry root | Outbound | Check runner | Behind the folder-trust dialog; trust stored per root path in `state.json` |
| git | — | — | — | Not integrated. No `execFile` use anywhere today |

## Domain Rules Extracted

| Rule | Location | Type | Notes |
|------|---------|------|-------|
| Every renderer path must resolve inside the open folder | `main.js:54` `inside()` | Invariant | `confine` in `paths.js`: lexical and symlink-resolved check |
| Codebase reads must resolve inside the codebase folder | `main.js:364` `codebase:read` | Invariant | Same lexical check |
| A ledger event is appended only if its kind is known and it validates; nothing is written otherwise | `ledger-store.js:12` `appendEvent` | Business rule | Designc kinds get `schema_version`, `event_id`, `ts` (epoch ms); harness kinds get `envelope_version`, ISO `ts`, sorted keys |
| A designc kind may not carry the harness envelope and vice versa | `ledger-store.js:29` | Invariant | |
| Decision checks run only in a trusted folder | `main.js:606` `check:run` | Business rule | Trust is keyed on the registry root path |
| The ledger is loaded by parsing every `ledger/*.jsonl` in file-name order, concatenating, then `Ledger.order` drops a repeated `event_id` and sorts by `_ts` (stable, so equal timestamps keep file order) | `renderer/app.js:427` `loadLedger`, `renderer/ledger.js:843` `order` | Implicit invariant | `A.ledgerRaw` is parse output, `A.ledger` is `Ledger.derive(A.ledgerRaw)` |
| An escape's classification is the last `escape_classified` in load order, not the latest by time | `renderer/ledger.js:849` `derive` | Implicit invariant | Order-dependent; see Known Risks |
| A needs-decision is resolved if any `needs_decision_resolved` names its `id` | `renderer/ledger.js:853` | Business rule | Order-independent |
| Element kinds are person, softwareSystem, container, component; nothing else becomes an element | `renderer/core.js:53` `KINDS` | Business rule | |
| An element's id is its DSL identifier, else `_e<n>` by order of appearance; a rel's id is `r<n>` by order of appearance (unresolved rels leave gaps) | `renderer/core.js:130`, `:270` | Implicit invariant | Position-dependent; see Known Risks |
| Any keyword the parser does not know, followed by a block, is skipped whole and silently; without a block it is an "unknown keyword" error unless it is in `SKIP` | `renderer/core.js:253` | Implicit invariant | Covers `deploymentEnvironment`, `views`, and also `group`; see Known Risks |
| A reused identifier is a parse error, and the later element replaces the earlier one in the model | `renderer/core.js:135` | Implicit invariant | |
| Properties are raw strings on the element; `get()` parses them through `SPECS` on read | `renderer/core.js` `get` | Business rule | Demand-driven: no property is globally required |
| A finding blocks the gate unless it is suppressed, a note, or covered by a bound `accept` decision whose `resolves` has the code and whose `binds` has one of the finding's element names | `renderer/core.js:876` | Business rule | Match is by exact element name |
| Every decision that is not `bound` blocks the gate; a bound decision needs at least one check and a passing latest check | `renderer/core.js:885`, `:893` | Business rule | The "no check" clause applies to every bound decision |
| A bound `fix` decision blocks the gate while the finding it resolves still fires on an element it binds | `renderer/core.js:916` | Business rule | |
| A requirement is traced if any decision of any status names it, or an element's exact name is in its `elements` | `renderer/core.js:920` | Business rule | A `minted` decision is enough to trace |
| The gate never checks that a name in `binds` or `elements` exists in the model | `renderer/core.js:862` `gate` | Implicit invariant | See Known Risks |
| Only the designc `needs_decision` kind with `status: open` blocks the gate | `renderer/core.js:961` | Business rule | Harness `NeedsDecision` never does |
| Drift matches elements by `key(name)`: lowercase, alphanumerics only, plus `d.aka` | `renderer/core-drift.js:7` | Business rule | The existing "normalised name" |
| Registry YAML is loaded from four flat folders (`decisions`, `requirements`, `proposals`, `handovers`), one level deep (`work/` and `inbox/` are read the same way by the Work view; `inbox/dismissed/` is never read), open buffers taking precedence over disk, sorted by `id` | `renderer/app.js:137` `loadYamlDir`, `main.js:271` `fs:list` | Implicit invariant | A subfolder is never read |
| A registry file's `id` is its `id:` field, else its file name; nothing checks that the two agree or that ids are unique | `renderer/app.js:145` | Implicit invariant | Lookups use `find(x => x.id === …)`: first match wins |
| A decision with no `status` is `minted`; with no `effect` it is `fix` | `renderer/app.js:161` | Business rule | |
| A new decision or proposal id is `Core.slugId(statement, taken)`: the statement's words joined by `-` (48 characters at most), `-2`, `-3`... on a clash; a handover id is `<date>-<content hash>`; an escape id is `Ledger.escapeId(uuid)`, `E-` plus 8 characters of the uuid | `renderer/core.js:813` `slugId`; call sites `renderer/agent.js:480`, `:569`, `:711`, `renderer/app.js:850`, `:1174`; `renderer/core-handover.js:615`; `renderer/ledger.js:839` `escapeId`, `renderer/app.js:2409` | Business rule | `nextId` (`renderer/app.js:73`) is defined and has no callers |
| Binding a decision: one confirm, then text-level rewrite of `status`, `promoted_by`, `promoted_at` (date only); no precondition, no ledger event | `renderer/app.js:1232` `bindDecision` | Business rule | Saves the whole open buffer, including unrelated unsaved edits |
| `checked` and `superseded` are never set by code; any status other than `bound` blocks the gate | `renderer/app.js:1244`, `renderer/core.js:885` | State machine | In effect `minted -> bound` only; a `superseded` decision blocks for ever |
| A handover lists its read-only references as `references: [{key, kind}]` (plus `map` when a code map is frozen as `references/<key>.map.json`) and never a path or commit; designc does not check them | `renderer/core.js` `handoverPlan`, `renderer/dispatch.js` | Contract | The person who dispatches supplies the path through `{legacy}` |
| A handover carries `elements.json`, the model resolved for any coding agent (schema `designc.handover.elements/1`); a model that does not parse or a `d.code` that is not a path pattern refuses the freeze | `renderer/core.js` `handoverElements`, `handoverPlan` | Contract | designc owns it; consumers conform. Changing it means a new schema id |
| A work item's handover carries `evidence.json` (`designc.handover.evidence/1`) when the item has evidence: parity findings as kind, key and counts (`msg` for shape only), Jira key, title, type and link, escape ids; never values from the apps or Jira. BUILD.md starts with `## What's wrong` | `renderer/core-handover.js` `handoverEvidence`, `renderer/workview.js` `freezeEvidence` | Contract | designc owns it; Factory ignores the key. Tested at `handoverPlan` (`test/handover-evidence.test.js`) |
| Freeze Handover is offered only when the gate is ready; it writes `handovers/<id>.yaml` with `revision: r-<hash of the model buffer>` and records a `handover` event | `renderer/app.js:1292` | Business rule | Gate and hash are computed from open buffers, not from disk |
| "Last handover" is the last entry of the id-sorted list | `renderer/app.js:2141` | Implicit invariant | |
| A check starting `TODO` is not runnable | `renderer/app.js:1418` | Business rule | It still counts as "has a check" in the gate |
| Grill-me sends the first 30,000 characters of the model | `renderer/app.js:1469` | Magic number | |
| Grill-me's `business` flag shows a hint; "Draft decision from answer" ignores it, and "Draft business decision" is a separate button that records `kind: 'business'`, `effect: 'accept'` | `renderer/app.js:1844`, `:1845`, `:2403`, `:2405` | Business rule | |
| An agent write to `decisions/` is refused when its `status` is `bound` or `superseded` | `renderer/policy.js:61` | Invariant | See Known Risks |
| The tokenizer exists once (`Core.tokenize`, with absolute offsets `s`, `e` next to `line`, `c`, `n`); the block walk exists twice: `Core.parse` and the canvas's `locate()` must produce the same element order, auto ids, kinds, names, parents and relationship ends | `renderer/canvas/dsl-edit.js` `locate` | Invariant, pinned by `test/grammar-conformance.test.js` | A tokenizer change is made once. A change to either block walk must keep the differential test green (it runs over every `.dsl` in the repo plus edge cases); `locate` skips `include` tokens and does not expand them |
| Canvas edits are text splices on the DSL; an element gets an identifier (camel-cased name, numbered on clash) the first time a rel is drawn to or from it | `renderer/canvas/dsl-edit.js` `ensureIdent`, `identFor` | Business rule | |
| An agent is an element tagged `Agent`; AG rules read nothing else to find one | `renderer/canvas/agentic-rules.js:17` | Business rule | |
| AG001: an agent with untrusted input, private data and external communication is an error; private data and external communication are inferred from its outgoing rels when undeclared | `agentic-rules.js` | Business rule | |
| AG002: an irreversible call without `d.approval: human` is an error; a write by an `autonomous` agent with no approval is a warning | `agentic-rules.js` | Business rule | Calls to `LLM` and `Trace Store` elements are exempt |
| AG006: `d.agent.codeExec: yes` without `d.agent.sandbox: yes` is an error | `agentic-rules.js` | Business rule | |
| Trust zone is inherited from the nearest ancestor that declares `d.zone` | `renderer/canvas/review.js:21` | Business rule | |
| A tool is usable by a role only if listed; deny beats ask beats allow; unlisted is deny | `renderer/agent.js:48` `verdict` | Invariant | `designc.json` `agents.<role>` may replace `allow` and `ask` wholesale |
| A writer validates first and asks the human only if valid; `apply` runs only on approval | `renderer/agent.js:742` `runTool` | Invariant | |
| An ACP agent may write only inside the registry and only under its role's folders (architect `model/`, `decisions/`; grill `decisions/`; analyst `proposals/`) | `acp.js` `registryRel`, `renderer/policy.js` `writeVerdict` | Invariant | The main process resolves the path and refuses anything outside, whatever the renderer answers |
| A write tool always needs approval, even if `designc.json` lists it under `allow` | `renderer/policy.js` `verdict` | Invariant | |
| An agent-written file in `decisions/` or `proposals/` must be `.yaml` and parse as a mapping; a decision's parsed `status` may not be `bound` or `superseded` | `renderer/policy.js` `writeVerdict` | Invariant | |
| A registry file that changes during an ACP or AG-UI turn without an approval in the last 8 s is recorded as `unapproved_change`; `asbuilt/`, `telemetry/` and `designc.json` are exempt; a ledger file is cleared only by the app's own append | `renderer/policy.js` `unapprovedChanges` | Business rule | AG-UI approvals open a 30 s window |
| ACP agents may read any file under the registry or the configured codebase | `acp.js:62` `readable` | Invariant | Lexical check |
| The latest check for a decision is the one with the highest `_ts` | `renderer/core.js:1180` `latestCheck` | Business rule | Order-independent; the gate's only time-sensitive ledger read |
| A line with no `schema_version` and no `envelope_version` is legacy: upcast, `event_id` `legacy:<file>:<line>`, `_ts` from a numeric `ts` else 0 | `renderer/ledger.js:825` | Business rule | The synthetic id depends on line position |
| An invalid ledger line is reported as an error against its file and line and is not loaded | `renderer/ledger.js:800` `parse` | Business rule | Counted with YAML errors in the status bar |
| `STAGES` keys in `app.js` must equal `Ledger.CAUGHT_BY` or the renderer throws at load | `renderer/app.js:16` | Invariant | |
| Escape ids are `Ledger.escapeId(crypto.randomUUID())` | `renderer/app.js:2409` | Implicit invariant | See Known Risks |
| The file watcher ignores any path with a segment in `SKIP` | `main.js:101` | Implicit invariant | `.git` changes are never reported to the renderer |
| Directory tree depth is capped at 8 | `main.js:63` | Magic number | |
| MCP bridge request body is capped at 2 MB | `main.js:513` | Magic number | |
| At most 8 recent folders | `main.js:94` | Magic number | |

## Known Risks

| Area | Risk | Confidence |
|------|------|-----------|
| Ledger append-only | `fs:write` accepts any registry path, including `ledger/*.jsonl`. Append-only is enforced by convention in the renderer and by `test/ledger-guard.test.js`, not by the main process | High (read in code) |
| Check runner environment | Fixed: `check:run` spawns with `childEnv(process.env, inheritEnv)` (`main.js:662`), which drops names matching `KEY`, `SECRET`, `TOKEN`, `PASSWORD`, `CREDENTIAL` or `AUTH` unless `designc.json` settings list them (`paths.js:27`). Other variables still pass | High (read in code) |
| Watcher and git | `.git` is skipped, and when the registry is a subfolder the repo's `.git` is outside the watched root, so a branch switch is seen only as file changes, never as a branch change | High |
| Ledger under branch merges | Three readers assume one writer in time order. (1) `order` sorts events by `ts` (stable, so equal `ts` keeps file order) and `derive` takes the last `escape_classified` in that order, so the latest `ts` wins; a skewed clock on one machine can let an older classification win (see Ledger clocks). (2) Escape ids are sequential, so two branches can both mint `E-0003`, and `derive` keys classification on that id, classifying both. (3) Legacy `event_id`s are line-position based and shift when lines are merged in above them. `latestCheck` and needs-decision resolution are safe | High (read in code) |
| Ledger clocks | Designc `ts` is the writing machine's `Date.now()`. "Latest check" across machines depends on their clocks agreeing | Medium |
| Ledger line endings | `ledger-store.js` always ends a line with a newline. Pipeline writers are outside this repo; a file whose last line lacks one would fuse two events under a union merge and surface as an invalid line | Medium |
| Codebase path | `codebaseDir()` has no containment check of its own; `codebase: ".."` makes the registry part of the extracted tree | Medium (extract not yet read) |
| `AGENTS.md` drift | `agents.jsonl` "has no reader" was true until the Improve view got an Agent activity section (`Ledger.agentActivity`). "no unit test runner", line counts, the `ledger:append` channel name (actual: `ledger:event`), and no mention of `renderer/canvas/`, `ledger-store.js` in the process table, or `test/` | High |
| Element and rel ids | `_e<n>` and `r<n>` are positions, not identities: inserting an element or rel above renumbers everything below. Anything that compares two revisions or stores an id must not use them | High (read in code) |
| Silent block skipping | Elements declared inside `group { }` (or any unknown block) vanish from the model with no error, so they are never linted or gated | High |
| Bindings by name | Renaming or removing a bound element makes an `accept` decision stop covering its finding (visible) but leaves a `fix` decision passing and a requirement traced by a decision untouched (invisible) | High |
| Extension hooks | `registerProperties` and `registerRules` change `SPECS` and `RULES` in place, so `Core.check` output depends on whether the canvas scripts loaded. Node tests and the Python CLI see only DC rules; the CLI has no extension hooks, so the AG rules fire in the app only | High |
| Hash | Fixed: the handover `revision` is `Core.modelRevision` (`renderer/core.js:1219`), `r-` plus 8 hex digits of `hash16` (`:1197`, two 32-bit FNV passes), and it covers the `!include` files; `Core` is requirable from Node. Still true: `hash16` is copied, not shared. `renderer/records.js:30` is the same algorithm; `renderer/requirement-import.js:23` is a different one (16 hex digits, other multiplier), so equal text gives different hashes; `renderer/health-map.js:62` `hash` (FNV-1a, 8 hex) and `sha256` in `renderer/ui.js:22` are separate helpers. The Python CLI (`python/designc/`) has no hash of the model, so it cannot compute a `revision` (`python/build/` is a stale ignored artifact, not a mirror) | High (read in code) |
| Malformed registry file | Fixed: a decision or requirement file with a YAML error is still left out of `A.decisions`/`A.requirements` and shows in Problems, but the gate is now told: `registryErrors` (`renderer/app.js:551`) become a `registry` clause, `<path> does not parse` (`renderer/core.js:869`), so the gate stays blocked | High (read in code) |
| Agent bind guard | The ACP write guard is `writeVerdict` in `renderer/policy.js`, called from `renderer/agent.js`. It parses the YAML and checks the parsed `status`, trimmed and lower-cased, so a quoted `"bound"` is refused like `bound`. Binding fields (`bound_by`, `hash` and the like) are refused too, and unparseable YAML is refused. The diff card still needs the human's approval | High (read in code) |
| Duplicate ids | Two files with the same `id` both load; Bind and Run check act on the first found. The gate now blocks on a `duplicate` clause for decisions and requirements (`renderer/core.js:867`), so it cannot go ready with the pair; other kinds are not checked | High (read in code) |
| Freeze from buffers | Fixed: `freezeOnce` refuses with any unsaved buffer (`renderer/app.js:1315`, `dirtyBuffers()`) and with uncommitted gate inputs (`:1323`, `Core.dirtyInputs`), so a revision describes text on disk and committed | High (read in code) |
| Ledger forgery by an agent process | An ACP agent is an unsandboxed process and can append a passing `check` line on disk; the gate will read it. Since slice 0 the change is flagged and recorded as `unapproved_change`, by timing against the app's own appends; it is not prevented, and an honest pipeline append during an agent turn is flagged too | High |
| Two block walks | Reduced 2026-12-03: `dsl-edit.js` now uses `Core.tokenize` (Node `require`, browser `Core` global), so the lexer can no longer drift. The block walk (`locate()` vs `Core.parse`) is still written twice; `test/grammar-conformance.test.js` compares them on every repo `.dsl` and on edge cases. Follow-up if it ever shows the walks disagreeing: give `Core.parse` a span side table and delete `locate`'s walk | Medium |
| Canvas layout key | Positions are keyed by identifier or by name, so a rename of an element without an identifier loses its position | High |
| Extraction when the registry is inside the codebase | The walk skips dot-folders but not the registry, so registry `.json` files (and, later, frozen handover folders) are walked as source | Medium |
| ACP environment | Fixed: agent processes get `childEnv(process.env, inherit)` (`acp.js:17`), the same filter as the check runner (`paths.js:27`). Credentials the filter's pattern does not match still pass | High (read in code) |
| Partial reads | Fixed 2026-12-01: registry writes went through `writeFile` flag `w`, which truncates first, so a reader in that moment saw an empty file (a flaky journey, 2 in 12). Writes are now atomic (`writeAtomic`); `saveState` (user state outside the registry) still writes in place | High |
| Disk changes and dirty buffers | `onDiskChanged` skips dirty buffers, and registry objects are loaded buffer-first, so after an outside change (pull, switch) the app can show a mix of disk and stale buffer state | High |
| E2E hook coverage | The Stop hook judges only `@critical` journeys and only the app files it hashes (`paths` in `scripts/agent-gate.sh`); a new top-level main-process file must be added there. On a second stop with nothing changed it lets the agent stop and warns the person instead of looping | High |
| Outlined-only areas | Scanners, linker, components, AG-UI loop, dashboards, C4 drawing, `canvas.js`: function lists read, bodies not. Read the relevant one before a slice changes it | — |

## Security Risks

> Only populated when `/explore-codebase --security` has been run.
> Findings are OWASP-mapped. Address Critical and High before any production change.

| Severity | OWASP Category | File | Pattern | Suggested Fix |
|----------|---------------|------|---------|--------------|
