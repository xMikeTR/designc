# Architecture — designc desktop

> Living document. Updated at the end of every /plan execution and
> whenever module boundaries or interfaces change.
> Source of truth for blast radius assessment, onboarding, and enterprise
> architecture aggregation.
> Change history: one note per change in [docs/changes/](docs/changes/) (newest by filename date). This file describes the architecture as it is now; edit the relevant section when it changes.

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
| `renderer/change.js`, `renderer/changeview.js` | A change is a git branch `change/<id>` of the registry with one record `changes/<id>.yaml` listing its units (requirements or work items). `change.js` is pure (read, validate, unitsOf, holderOf, toYaml; Python twin `python/designc/change.py`, parity cases in `test/data/change-cases.json`); `changeview.js` draws the status bar chip, the switcher, the Design sidebar section and runs Start change / Add to change, each a button that commits the record. `git.js` gains `merge` (no-ff, conflicts returned, never auto-resolved), `deleteBranch` (merged only), `diffNames` and `changeRecords` | `Change.*`, `changeStart`, `changeAdd`, `changePick` | `renderer/gitview.js`, `renderer/app.js`, `renderer/workview.js`, `git.js` | `renderer/ledger.js` (`change_started`) |
| Merged map (C3) | `renderer/mergedmap.js` (pure, dual-loaded): `merge` matches the as-built view to the design through the drift's `toBuilt` and `d.code` links into matched / planned / code-only, `augment` adds planned and proposed boxes, `pendingFrom` reads what a waiting DSL card would add, `suggestLinks`. `renderer/mergedview.js` draws it through hooks in `codemapview.js` (`mmPrepare`, `mmStyle`, `mmEdge`, `mmBar`, `mmDecorateSide`) and edits through `canvasHostFor` + `canvas/dsl-edit.js`; cards carry `dsl:{before,after}` so `agent.js` redraws the map when one waits. The Canvas activity opens it when a code map exists | `MergedMap.*`, `mmPrepare` | `renderer/codemapview.js`, `renderer/app.js`, `renderer/agent.js` | none |
| Pre-merge of a change (C4) | `renderer/premerge.js` (pure) joins the scoped gate over the union of the units, the design review over the change's whole design diff, parity results of the change's requirements and git (`baseMoved`, `rebase`) into a list of blockers for Send off; `changeview.js` draws it and records `change_reviewed` and `parity_divergence`. Send off (C5) freezes one handover for all units (`handoverPlan({change, units})`, manifest `docs/handover-manifest.schema.json`), writes `status: sent` + `handover:` in the record, pushes the branch and opens or updates the registry PR into the base (`registry-pr.js`: `az repos pr` for an Azure DevOps remote, `gh pr` for GitHub, refused with no remote; signed in as the operator, no token stored) and records `change_sent` with `pr` and `commit`. Nothing is merged and the branch stays: registry main is as built, so the Factory completes the PR after the code PR |
| Screens and journeys in a change (C6) | A screen is the landing node `ui:<Screen>` (`Landing.screenNode`, status `screen`, never a box). `Landing.screenPicture` says which screens a change touches (landings) and which are affected (home container in the blast radius); `Premerge.journeyRows` turns the features' journeys through them into gate (touched) or advice (affected) with the latest `feature_result`; gates add `journey:` blockers and `Work.doneProblems` problems. `changeview.js` draws chips and the ui-level panel. No new ledger kind |
| The change on the code map (C2) | With a change open the code map draws `Landing.forChange` (the union of the units' landings, each change tagged with its unit; an unplaced unit shows `likelyBoxes`), the design diff against the base branch (`git show` then `diffModels`, mapped to as-built boxes) and `Core.affectedSet` (blast radius of the touched boxes). Read only except the Touches button, which writes a unit's landing through `Landing.prepareSave`. Nothing is added to A.asbuilt or the gate |
| `renderer/work.js` | Work item rules (bug lines with ids: `bugLines`, `lineRef`, `reproMatches`, `scenarioResult`, `splitOut`, `repointRepro`, `addLines`, `fenceData`): validate, states, conflicts, what is missing before Done; `reviewGate` (the design review clause of a structural item); item kinds (`kind:` feature, bug, performance, refactor, spike): `suggestKind`, `setKind`, `kindGate` (extra freeze clauses per kind, each with a `next`), `nextFor`, `reproStub`; added to `Core.scopedGate` by `withKind` in workview.js, never in Core. Pure, dual-loaded | `Work.validate (incl. evidence and `feature` done_when entries, judged from `feature_result`), prefill, inboxPending, states, conflicts, doneProblems, landingEvidence, coverage, addToList` | `renderer/workview.js`, `test/work.test.js` | `renderer/pathpattern.js` `Work.COUNTERMEASURES` (`lint`, `test`, `journey`, `designc_rule`, lowest first) and `Work.escapeRow(item, {countermeasure, gate, strengthens}, uuid)` (S8): the fields for `recordEvent('escape', ...)` or `{error}`: `id` from `Ledger.escapeId`, `description` `<id>: <title>`, `source: designc-done`, `ref {kind: jira, id}` from the item's first jira evidence, `element` the item's first element, `payload {item, countermeasure, gate, strengthens?, reference}`; no `caught_by` or `origin` (classified in Improve); `test/work-escape.test.js`. |
| `renderer/workview.js` | Work view: `freezeEvidence` (an item's evidence for the handover), Inbox (accept, Fix as repo item, dismiss), element picker, backlog, Start, Run gates, Done (an approved landing answers `review: landing`) | `loadWork`, `renderWork` | `renderer/app.js` hooks | `host.work*` After `item_done` on a repo item with jira evidence, `workRecordEscape` (S8) confirms, asks `askChoice` for the countermeasure (Repo lint rule, Test, Feature-map journey, designc rule; the first is the default), then the check's name (and for a journey the `<feature>/<journey>` it strengthens) and records an `escape` row through `Work.escapeRow`; any cancel or an empty name ends it quietly. Parity-only items are not asked. |
| `renderer/landing.js` | Change layer (a requirement's landing, `landings/<requirement>.yaml`): node index and resolve (mapped, new, ambiguous), validate, layer data per view level, pure edits, save rules, effects (callers, readers, consumers, unknown; read off the as-built model), approval (`contentHash`, `approvalState` checked against the `landing_approved` ledger row), `forHandover` (the approved ones a handover carries, and why a note is skipped), correction (`corrected`, `correctionProblem`, `draftProposal`), and the code-enforced checks for agent proposals and reviews (`proposalCheck`, `reviewCheck`). Pure, dual-loaded | `Landing.buildIndex, resolve, validate, parseFile, layerFor, augment, addStep, setEntry, addChange, prepareSave, effects, contentHash, approvalState, correct, corrected, prepareApprove, forHandover, draftProposal, proposalCheck, reviewCheck, reviewFor` | `renderer/landingview.js`, `renderer/agent.js`, `test/landing*.test.js` | `renderer/core.js` (`makeModel`) |
| `renderer/landingview.js` | Change layer on the code map: loader for `landings/` (not a REG_DIR), the read-only bar outside the wizard (Edit in the wizard, Hide), side-panel drawing, Save and Discard (editable only while the wizard shows the item); draws on a copy of the view model | `loadLandings`, `lyPrepare`, `lyStyle`, `lyDecorate`, `lyBar`, `lyDecorateSide`; the read-only requirement picture (`A.reqLayer`: `rlShow`, `rlOff`, `rlPlace`, `rlFollow`, `rlTarget`; yellow, from `Landing.forRequirement`, `forWholeItem`, `likelyBoxes`, `picture`) | `renderer/codemapview.js` hooks, `renderer/app.js` boot and reload | `host.list`, `host.read`, `host.write` |
| `renderer/acceptance-draft.js` | What a drafted UI acceptance criterion (`verified_by` includes `ui`, the default; `Core.verifiedBy`) may carry beyond states and cases. A criterion verified by `api`, `event` or `p` has no element, states or locators, only `given`/`when`/`then` cases and optional `terms`; a requirement with none blocks freezing a work item that carries it (`gate().scopedOnly`, `Core.scopedGate`), not the project-wide gate: `locators` (closed roles, `Core.LOCATOR_ROLES`), case `uses`, case `source_image`; `problems` (refusals before the card), `locatorsYaml`, `caseExtras`. Pure, dual-loaded | `AcceptanceDraft.problems, locators, locatorsYaml, caseExtras` | `renderer/agent.js` (`mint_acceptance`), `test/requirement-images.test.js` | none |
| `renderer/prun.js` | Running P, as data (P run, slice 2). Pure, dual-loaded, never throws, runs nothing. `PRun.plan` says which `.pproj` and folder and which commands (`p compile`, `p check -tc <test> -s 1000`) and hashes the files run against; `PRun.state` gives one criterion's last-run state (pass, fail, stale, none, unrunnable) for the wizard's badge; `PRun.clauses` turns the ledger's `check` events with a `criterion` into scoped gate clauses (no run, failed, toolchain missing, stale). The commands run in the main-process check runner. |
| `renderer/pmodel.js` | The P model read statically (P link, slice 1). Pure, dual-loaded like `domain.js`, never throws. `PModel.read(files)` lists the events, machines, spec monitors and test cases `behaviour/*.p` declares (with path and line) and the files each `*.pproj` names; `PModel.link(criterion, model)` is what a `verified_by: p` criterion's `p: {test, events}` says and the sentences it breaks. `Core.pClauses` turns those into scoped acceptance clauses (`scopedOnly`); `mint_acceptance` and the term chips read the same function. Nothing here runs P. |
| `renderer/health-status.js` | Property status, pure and dual-loaded, no dependencies (property proof). `HealthStatus.detail` returns `{status, model, code}` for one element property: claim plus evidence, a model proof (`proof: model`, fresh while its `p_hash` is the P model's current hash) and a code proof (fresh while no file under the element's paths changed since its `commit`); `compute` is its status; `fromLedger` turns a property's ledger `check` events into evidence; `label` says `verified in code`. The badge is the furthest fresh proof: declared, verified in model, verified in code; violated on any fresh fail. A caller with no model evidence gets the old answers | Evidence `{kind: check, result, proof?, p_hash?, commit?}`; status strings `unknown`, `inferred`, `declared`, `verified in model`, `verified`, `violated`, `not-applicable` | `renderer/health-overlay.js`, `renderer/app.js` (Design sidebar *Properties*, `runIdemTargets`), `core.js` (`idempotentDeclared`, `propertyProblems`), `renderer/core-handover.js` (`properties`, `property_tests`) | Tests: `test/property-proof.test.js`, `test/health-status.test.js` |
| `renderer/add-snippets.js` | + Add (F2a). Pure, dual-loaded. `AddSnippets.build(kind, ctx)` for kinds `ac`, `ts`, `qas`, `bug`, `screen` returns `{path, mode: 'new'\|'append', offset?, template}` or `{error}`: the Monaco snippet that pre-fills every field designc can derive (next free id, requirement, element, `repro_of`) and leaves tab stops for the rest. Derived values are escaped (`$`, `}`, `\`); imported page text never enters a template. The bug-line template is a diff of `Work.addLines`, so ids and tombstones are shared. app.js `addSnippet` opens or creates the buffer (a new one has no file until Save) and inserts it like `editDetails`. |
| `renderer/remove-plan.js` | Remove with one blast-radius card (F2b). Pure, dual-loaded. `RemovePlan.plan(target, ctx)` for targets `element`, `requirement`, `ac`, `ts`, `qas`, `bug` returns `{title, detail, dependents, changes: [{path, before, after}]}` (`after: null` deletes the file) or `{error}`; `choiceFor` says whether an element's ACs and quality scenarios need the delete-or-re-point question. It edits YAML as text (comments and order survive; a layout it cannot edit safely is refused) and reuses `DesigncCanvas.dsl.deleteElement`, `Work.removeLine` and `Core.blastRadius` (mode `misbehaves`: the callers of the element, information only). app.js `proposeRemove` shows one `proposeCard`; Approve plans again from the files as they are and writes nothing if the plan differs. A removed bug line is the tombstone `{ id, removed: true }` (`Work.validate`, `movedIds` and `python/designc/work.py` accept it, like `moved_to`). The canvas asks `host.removeElement` first and keeps its direct edit when nothing else changes. |
| `renderer/flow.js` | A requirement's place on the way from page to built and its next step: `of(state)` over mapped, specified, described, qualified, itemised, landed, reviewed, frozen, done (`reviewed`: a design review of the open item, open when structural or performance, else skipped); display and navigation only, never a gate input. Pure, dual-loaded | `Flow.of, uiSignals, tagUiLine, UI_TECH, STEPS` | `renderer/workview.js` (`flowHtml`, `flowState`), `renderer/app.js` (`flowNext`), `test/flow.test.js` | none R4 adds `depth(d)` and `depthLine(dp)`: guidance only, never a gate clause or a step. The risk is the highest of the mapped elements' `d.risk` (own, else inherited as `Core.elementRisk` does, the rule the handover shares) and the requirement's own `risk`; low needs acceptance and a scenario, medium also an `edge_case` scenario, high also a passing property check (a P criterion or a declared idempotent property on the high-risk element; failed or stale never counts). `of` skips `qualified` when `risk` is low, the page was read and states no concern. |
| `renderer/wizard.js` | The work item wizard's steps: `of({item, requirements: [{id, flow, covered?}], landing, review, frozen, done})` joins each requirement's `Flow.of` into six item-level steps (scope, map, behaviour, lands, review, handover); a per-requirement step is open until every requirement passes, `req` is the first still open, an item with no requirement runs map and lands once; returns `{steps, current: {step, req}, index, finished, next}`; `stepForAction` says which Design-sidebar flow actions continue in the wizard. `badges({requirements, repros, acceptance, scenarios, testScenarios, resolve, behaviour, ledger})` counts criteria and scenarios per element for step 3 and marks an element failing when a p-linked criterion on it has a failing last run. Display and navigation only, never a gate input, no record. Pure, dual-loaded | `Wizard.of, STEPS, KEYS, indexOf, stepForAction, badges` | `renderer/wizardview.js`, `renderer/app.js` (`flowNext` reroutes), `test/wizard.test.js` | `renderer/flow.js` (shape of the flows it is given) |
| `renderer/wizardview.js` | The wizard tab (`special:wizard`): step rail, the step's actions (they call `flowNext` with `inWizard`, `kindChipHtml`, `designReviewHtml`, `freezeHandover`), Back and Next, and the right pane drawn with `layout` and `drawModel` over the design model, highlighted per step (accent outline, the rest dimmed, fitted on each step change; the review step shows `Core.blastRadius`). Step 4 draws the code map of the item's layer in that pane with the change panel on the left, and raises the move-into-item approval card (`wzOfferMigration`). Step 3 draws a badge per element (`wzBadgeMap`) and a right-click menu (`wzOpenMenu`, `wzAdd`) that hands the element and requirement to `addSnippet` (`AddSnippets` takes an optional `element`). Step 6 shows the BUILD.md preview from `freezePrepare(item, {preview: true})`. `wizardOpen(id, step)` is the entry from the Work card and the Design sidebar. The open step is kept per item in `localStorage`; nothing is written to the registry | `wizardOpen`, `renderWizard` | `renderer/workview.js` (`flowState`, `itemGate`, the Open wizard button), `renderer/designreviewview.js`, `test/e2e` journey | `renderer/wizard.js`, `renderer/flow.js` |
| `renderer/design-review.js` | The design review of a work item: `structure({landing, index, before, after})` says whether the change alters the design's structure (a new container or endpoint, a call between containers the model has no relationship for, an added, removed or changed element or relationship, a trust-boundary crossing, an agent); `findings(model, item, ctx)` lists what a senior would ask, each from model evidence (lint findings with the principle behind the rule, blast radius, STRIDE Spoofing and Tampering on a boundary crossing, capacity and open performance questions for a performance item) with its one-click conversion; `unjudged`, `stateOf`, `eventOf`. `Work.reviewGate` turns a structural item with no recorded review into a freeze clause. Pure, dual-loaded | `DesignReview.structure, findings, unjudged, judgementProblem, stateOf, eventOf` | `renderer/designreviewview.js` (the card, the conversions, the `design_reviewed` ledger event), `renderer/workview.js` (`withKind`, `flowState`), `test/design-review.test.js` | `renderer/core.js`, `renderer/landing.js`, `renderer/patterns.js` |
| `renderer/refmap.js` | Code maps of read-only references: `pathOf` (`asbuilt/facts-<key>.json`), `document` (facts stamped `designc.reference.map/1`, `files` dropped), `summary` and `answer` (what `get_code_map {reference}` says, the same in the app and headless), `rows` (the sidebar). Never drift, code areas or a gate input. Pure, dual-loaded | `RefMap.pathOf, document, summary, answer, rows` | `main.js` (`reference:extract`), `renderer/agent.js`, `renderer/codemapview.js`, `renderer/app.js`, `headless/index.js`, `test/refmap.test.js` | none |
| `renderer/featuremap.js` | Feature map (`features/*.yaml`): `parseFile` (never throws) and `problems(features, ctx)` for FM001 to FM004; reuses `Parity.stepProblem`. Pure, dual-loaded | `FeatureMap.parseFile`, `problems`, `CODES` | `renderer/featureview.js`, tests | none |
| `renderer/featureview.js` | Loader for `features/` (not a REG_DIR; reads `ui/specs` itself) and the Features list in the Work view; sets `A.featureProblems` for the Problems panel | `loadFeatures`, `featuresHtml` | `renderer/workview.js`, `renderer/app.js` | `host.list` |
| `renderer/parity.js` | Legacy parity contract: shapes, normalise, exceptions from acceptance and business decisions, diff, compare, `parity_result`. Pure, dual-loaded | `Parity.normalise, snapshot, stepCalls, diff, compare, resultEvent, scenarioProblems, detect` | `renderer/parityview.js`, `renderer/agent.js`, `recorder/`, `scripts/parity-record.js`, tests | none |
| `recorder/journey.js`, `scripts/feature-run.js` | Feature journey executor beside the parity recorder, Node only, outside the app: `runs` (one run per journey x entry point), `resolveStep`, `findText`, `ready` (the `verify.ready` probe), `runFeature`; the CLI prints `{feature, outcome, journeys}` and writes no ledger. Takes `press`, `wait` and `request` from the adapters (the web adapter can restore a saved sign-in, `recorder/auth.js`, and send a bearer with `request`); `recorder/index.js` and parity's grammar are unchanged. Contract `docs/feature-map-contract.md` | `Journey.runFeature`, `ready` | `scripts/feature-run.js`, `recorder/adapters/fixture.js`, tests | `recorder/index.js`, `renderer/featuremap.js` |
| `renderer/bug-import.js` | Bug CSV import (F3): `parse` (BOM, CRLF, quotes, embedded commas and newlines, `;` and tab), Jira and Azure DevOps presets, a column mapping (saved in designc.json `bugImport`), `rows` to cleaned lines. No I/O; the host file-picker is `bugs:pick` in main.js. Pure, dual-loaded | `BugImport.parse, rows, detectPreset, mappingOf, PRESETS` | `renderer/workview.js` `workImportBugs`, `test/bug-import.test.js` | none |
| `renderer/bug-ingest.js` | Bug ingest from a Jira ticket (J1): `parse(markdown, {key, summary})` reads headings (`#`..`###`, Jira `h1.`..`h3.`, bold-only lines, trailing colon, case-insensitive synonyms) into `{fields: {summary, key, steps, expected, actual, given}, unmapped, guessed}`; text under an unknown heading or before the first one is `unmapped`, never dropped; no given heading means `guessed: ['given']`. Also `assign` (unmapped section into a field), `split` (a file saved by `scripts/fetch-jira.py`), `keysOf`, `toLine`. No I/O, no agent. Pure, dual-loaded | `BugIngest.parse, assign, split, keysOf, toLine` | `renderer/bugingestview.js` `workImportJira` (Import from Jira: paste, or fetch by key through main.js `bugs:jira`, which runs `scripts/fetch-jira.py` with the token from JIRA_TOKEN / JIRA_USER into a temp folder it removes; one preview form per ticket, one diff card, written through `Work.addLines`; a key already a line is refused), `test/bug-ingest.test.js`, `e2e/jira-bug-ingest.spec.js` | none |
| `renderer/parity-qa.js` | QA bugs against recorded parity: behaviour table, grouped diff (missing, divergent, new-only), `parity/qa/<screen>.yaml` reader, buckets (caught, not captured, state not recorded, not flagged, triage), and the join of UI-graph controls to the recording (7f). Pure, dual-loaded, fixed rules | `ParityQa.behaviour, group, read, report, fromCode` | `renderer/parityview.js`, `scripts/parity-qa.js`, tests | none |
| `renderer/parityview.js` | Parity view: scenarios, ledger results, report findings (New item from a failing step), screenshots | `loadParityScenarios`, `renderParity`, `parityNote` | `renderer/workview.js`, `renderer/app.js` hooks | `host.parityShot`, `host.list`, `host.read` |
| `renderer/study.js` | Study topics: parse, validate, append-only edits (sources, findings, questions, PoCs), human-only opinion and status, decision draft from a settled topic. Pure, dual-loaded | `Study.parse, addSource, addFinding, answerQuestion, setStatus, decisionDraft` | `renderer/agent.js` (Researcher tools), `renderer/studyview.js`, `test/study.test.js` | none |
| `renderer/studyview.js` | Study activity: topics sidebar, topic page, opinion and status (human only), Ask the Researcher; New decision from a study | `renderStudy`, `studySidebar`, `newDecisionFromStudy`, `settledStudies` | `renderer/app.js` hooks | `host.list`, `host.write`, `host.registryList` |
| `renderer/policy.js` | Agent policy, pure, dual-loaded like `ledger.js`: which tools a role may use, what an ACP agent may write, which disk changes were not approved | `Policy.{WRITE_TOOLS, WRITE_PATHS, verdict, writeVerdict, unapprovedChanges}` | `renderer/agent.js`, `test/policy.test.js` | — |
| `renderer/llm.js`, `llm-net.js` | Model providers: `llm.js` is pure (provider choice, OpenAI-to-Anthropic translation, request building), required by `main.js` and `setup.js`; `llm-net.js` is main-process I/O beside `git.js`. The renderer IPC (`chat`, `agentChat`) is unchanged | `Llm.{provider,request,toAnthropic,fromAnthropic,anthropicStream}`, `LlmNet.call` |
| `renderer/modelpicker.js` | The agent panel's model chip and quick-pick; logic in `llm.js` (`MODELS`, `chip`, `menu`, `pick`), choice saved to `designc.json` `llm` and `llmProviders` through `fs:write`; the gateway's list through `llm:models` | `Llm.{menu,chip,pick}`, `host.llmModels` |
| `renderer/setup.js`, `renderer/setupview.js` | "Set up this folder": pure rules (env var names, merge, connection probes), dual-loaded and required by `main.js` for `setup:env`/`setup:test`; the page is a classic script like `gitview.js` | `Setup.{envStatus,validate,merge,probe,verdict}`, `openSetup`, `renderSetup` |
| `renderer/runtime/{kinds,engine,scenarios,index}.js` | The Play simulation as a pure, dual-loaded runtime module (`Runtime.load({model, metamodel, scenarios, overrides})` gives `rt` with `step`, `metrics`, `findings`, `evaluate`, `keep`, `kindsUsed`). `engine.js` knows ticks, queues and calls, never a kind name; `kinds.js` holds the named rules (source, passThrough, rateLimit429, workerPull, slotPool) and converters; per-kind parameters and defaults are the `kinds:` section of `metamodel/designc.yaml`. CLI: `scripts/runtime-check.js <registry>`. |
| `renderer/playview.js` | Play mode, ▶ Play / ■ Stop at the left of the tab bar and F5 (`A.play`, a window-wide state with a status bar strip): a runtime simulation of the loaded design in an in-memory sandbox. `play.js` is pure and dual-loaded after `core.js` (graph from `Core.atLevel(model, 'container')`, inferred behaviour kinds with `why`, fluid `step`, `metrics`, `findings`, `coldStart`; `overrides` never touch the model; `keep` maps an override to a model-edit or work-item proposal, `delta` compares to a pinned baseline; element property `d.kind` names a kind outright); `playview.js` is a classic script after `app.js` (toggle, tab `special:play`, canvas, inspector, sparklines, Keep this as an approval card). Nothing is written back except by an approved card |
| `renderer/readiness.js`, `renderer/readinessview.js` | Readiness: `readiness.js` is pure and dual-loaded (`NEEDS`, `evaluate(facts)`: rows grouped by feature, an absent fact is `unknown`, never `missing`); the view gathers facts from the existing host probes in parallel with timeouts into `A.ready`, renders `special:readiness`, drives the status bar item and the Set up banner. |
| `renderer/ledger.js` (1578) | Ledger schema: `KINDS`, `HARNESS_KINDS`, `validate`, `validateHarness`, `upcast`, `parse`, `derive`, `resolvedEventIds`, `totalTokens`. Pure, no I/O. Dual-loaded (script tag and `require`). 15 designc kinds in `STREAM` and `FINAL_KIND_FIELDS`, 15 harness kinds. A new kind needs an entry in both tables | Envelope `designc_v1` (`schema_version`, numeric `ts`), `harness_v1` (`envelope_version`, ISO `ts`); loaded events carry `_file`, `_line`, `_ts`, `_legacy` | `ledger-store.js`, `renderer/app.js`, `renderer/agent.js`, 5 tests | —. Ledger kind `feature_result` (S12b): a Factory kind in `pipeline.jsonl`, rule `journeys_shape`. Slice 17 adds `handover_closed`, `task.handover`, `elementHistory`, `handoverActuals`. |
| `renderer/pathpattern.js` | Repo path patterns with designc's own meaning: `create`, `matches`, `mayOverlap`. Pure, no dependencies, dual-loaded; `python/designc/pathpattern.py` mirrors `create` and `may_overlap`. `docs/path-patterns.json` is the contract designc runs and a consuming coding agent runs too | Normalised pattern strings in, booleans out | `renderer/core.js`, `extract/glob.js` | Any coding agent that reads `d.code` (shared fixture; System 2 keeps a copy) |
| `renderer/core.js` (1233) | Design compiler, pure; its one dependency is `renderer/pathpattern.js`: tokenizer and parser (`parse`), property specs (`SPECS`, `get`), `check` (DC000 validation, rules DC001 to DC014, `d.suppress`), `gate`, `latestCheck`, drift (`drift`, `driftModels`, `driftComponents`), levels (`atLevel`, `view`, `containerLevelText`), `spliceComponents`. Two extension hooks, `registerProperties` and `registerRules`, mutate the shared `SPECS` and `RULES`; the canvas uses both at load. No hash function (the `hash` helper is in `app.js`) | Element `{id, ident, name, kind, tags, technology, description, parent, props, line}`; rel `{id, src, dst, description, technology, props, line}`; model `{name, elements: Map, rels, errors, relById, label, isAncestor, locEl, locRel}`; diagnostic `{code, sev, msg, loc, hint, unknown, suppressed, related}`; gate result `{ready, clauses[]}` | `renderer/app.js`, `renderer/agent.js`, `renderer/canvas/*`, 12 tests, Python `designc` (parity) | —. Slices 16 and 17 add rules DC007 and DC008 (`timing`, `amplificationFrom`) and `forecast`, `freezeForecast`, `forecastSummary`. |
| `renderer/app.js` (1535) | Workbench: state `A`; registry loading (`loadSettings`, `loadYamlDir`, `loadRegistry`, `loadLedger`, `recompile`); registry actions (`recordDecision`, `newRequirement`, `newProposal`, `editYaml`, `setField`, `bindDecision`, `freezeHandover`); `runChecks`; `grill`; buffer and disk change handling (`onBufferChange`, `onDiskChanged`). Also Monaco setup, tabs, sidebars, panels, C4 drawing (`layout`, `drawModel`), code map, Build and Improve dashboards, telemetry aggregation (`telAgg`) and the canvas host (`canvasHostFor`) *(outlined only)*. A browser script, not requirable from Node | `A` (`decisions`, `requirements`, `proposals`, `handovers`, `yamlErrors`, `ledgerRaw`, `ledger`, `gate`, `buffers`, `grill`); loaded registry object = YAML mapping plus `id` (file name if absent) and `_path` | `renderer/agent.js` (shared global scope) | `window.host`. Slices 16 and 17 add the timing badge mode, `computeForecast`, `handoversBlock` and `closeHandover`. |
| `renderer/agent.js` (1370) | Agent panel: `ROLES` (architect, grill, analyst), `roleCfg`, fail-closed `verdict`, `TOOLS`, `READERS` (9), `WRITERS` (`propose_model_edit`, `mint_decision` (optional `options`), `mint_proposal`; Grill-me also `propose_landing` and `review_landing`, both behind a card, refusals decided by `Landing.proposalCheck`), `runTool` (the one execution path, records `agent_tool`), built-in loop `send`, ACP side (`sendAcp`, `onAcpUpdate`, `onAcpPermission`, `onAcpWrite`, `WRITE_PATHS`), MCP side (`onMcpList`, `onMcpCall`), bypass detection `agentSawChange`, AG-UI loop `sendAgui` *(outlined only)* | `ROLES`, `TOOLS`, `AG` (`approved`, `graceUntil`, `sessRoles`, `turn`); writer result `{title, detail, preview, apply}` or `{error}` | — | `window.host` |
| `renderer/canvas/` (8 files, 1416) | Drawing canvas that edits the model text; absent from `AGENTS.md`. UMD modules, requirable from Node. `vocabulary.js`: stencils, 11 quality and 17 agentic element properties, 3 relationship properties (`d.tool.effect`, `d.approval`, `d.protocol`), NFR, STRIDE and OWASP ASI question banks. `agentic-rules.js`: rules AG001 to AG011 (AG011: complex `d.agent.pattern` without `d.agent.patternWhy`) in core's rule shape, keyed on the `Agent` tag. `dsl-edit.js`: its own tokenizer and `locate()` that mirror core's grammar, plus pure text edits (`addElement`, `addRelationship`, `setProperty`, `setField`, `ensureIdent`, …) and the F6 pair `detailsSnippet`/`stringContext` (Edit details snippet, tags and technology completion context, served by `lsp/providers.js` `elementStringCompletion`) and `moveInto`/`legalParents` (Move into…, applied through the agent panel's `proposeCard` via `host.propose`). `layout.js`: positions keyed by identifier or `name:<name>`, saved to `model/<model>.layout.json`. `review.js`: design review (NFR questions per element role, STRIDE per trust-zone crossing), saved to `reviews/<date>-design-review.md`. `templates.js`: 6 starter patterns. `canvas.js`: mount, undo history, inspector *(outlined only)* | `DesigncCanvas.{vocabulary, agenticRules, dsl, layout, review, templates, canvas}`; canvas host `{core, getText, setText, getLayout, setLayout, onReveal, saveReview, onEditDetails, pick, propose}` | `renderer/app.js`, 5 test files | — |
| `extract.js` + `extract/` (28 files) | Deterministic code map extraction. `extract/data/` is the data scanner (C7a; `link.js` is the C7b code-to-procedure link pass, additive `facts.data.links`): `index.js` is the adapter registry (`detect(ctx)`, `scan(ctx)` per adapter; `auto` tries them in order; `config` normalises `designc.json` `data`), `dbt-files.js` with `dbt-sql.js` (Jinja and SQL text helpers) reads a dbt project from its files; `dbt-manifest.js` (C7c, opt-in: reads only the `manifest.json` at `data.manifest`, v10 to v12, other packages skipped) and `sql-ddl.js` (C7c, loose Snowflake `CREATE TABLE/VIEW/PROCEDURE`, `auto`'s fallback) map onto the same shape; `auto` is dbt-files, then sql-ddl, never the manifest; `facts.data` follows `docs/data-facts.schema.json` (`designc.data.facts/1`), is absent when there is no data model, and nothing reads it yet (the map's data level is C7b). `extract/index.js` walks the repo once (skips dot-folders and build folders, depth 12, 20,000 files), runs the scanners (`csharp`, `js`), merges Facts, links, builds components, builds `facts.endpoints` (`extract/endpoints.js`: one node per HTTP endpoint and its handler), renders DSL. Scanners, linker and components *(outlined only; see `AGENTS.md`)*. With `designc.json` `ui.screens`, `extract/ui.js` adds `facts.ui` (`designc.ui.graph/1`): one screen's controls with role and name read from TSX/JSX through the TypeScript compiler, following in-repo components the screen renders (`extract/ui-follow.js`) but never a library's, with the conditions that render each control and its state props as source text (`extract/ui-behaviour.js`), and how values are formatted and which form rules a registered field carries (`extract/ui-formats.js`: Intl, toLocale*, date-fns, dayjs, moment; zod and yup schemas joined to react-hook-form `register` by field name); `designc.json` `ui.roles` maps a library tag to a role (`mapped`), and `extractUi` reads a `references` repo's screens into `asbuilt/ui-<key>.json` when a person asks (`reference:extractUi`, read-only); display only, shown by the Code map's UI level (with a Repo picker) through pure `renderer/uigraph.js` | Facts `{repo, extractedAt, projects, elements, edges, unresolved, components, internal, endpoints, componentEdges, ui?}` | `main.js`, 14 tests | Codebase (read-only) |
| `telemetry.js` (286) | Langfuse reader normalised into runs; falls back to a sample file inside the registry *(outlined only)* | Run | `main.js` | Langfuse |
| `acp.js` (124) | `AcpConnection` (spawn, newline-delimited JSON-RPC), `AcpHub` (connect, prompt, cancel; handles `fs/read_text_file`, `fs/write_text_file`, `session/request_permission`). Writes the file itself after the renderer approves | — | `main.js` | ACP agent processes |
| `designc-mcp.js` (47) | Stateless stdio MCP server; forwards `tools/list` and `tools/call` to the bridge with the per-run token and session id | — | Spawned by ACP agents | Main process over HTTP |
| `test/` (277 files) | Node test runner suites for core, ledger, extract, canvas | — | — | — |
| `dev/` | Mock gateway, mock ACP agent, mock AG-UI service | — | — | — |
| `e2e/`, `playwright.config.js`, `scripts/agent-gate.sh` | End-to-end journeys of the app (`e2e/*.spec.js`, split by area, none over 1000 lines; cross-file helpers in `journey-shared.js`), launched by `helpers.js` with a scratch user data folder (`trustAllFolders`) on a scratch copy of `sample-registry` or `e2e/fixtures/ready-registry` (a registry whose gate is ready). The Stop hook runs the `@critical` ones when app files changed since the last pass (hash stamp in `.claude/e2e-pass`) and exits 2 on failure | — | `test/e2e-guard.test.js` | Electron, xvfb |

## Module Dependency Diagram

```mermaid
graph TD
  subgraph Renderer
    app[renderer/app.js] --> core[renderer/core.js]
    app --> ledger[renderer/ledger.js]
    app --> canvas[renderer/canvas/*]
    app --> mockview[renderer/mockupview.js]
    mockview --> mock[renderer/mockup.js]
    app --> sessionView[renderer/factory-session-view.js]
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
  sessionView --> host
  agent --> host
  host --> main[main.js]
  main --> serve[mockup-serve.js]
  serve --> mock
  mockview <-->|draft revision and acknowledgement| relay[Sandboxed mockup relay]
  relay <-->|postMessage| kit[Factory React preview page]
  main --> session[factory-session.js]
  session -->|dev-session-status with optional revisioned checks| factoryCli[Approved Factory CLI]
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
  subgraph Assurance["Standalone Node prototype"]
    compiler[agent-assurance/compile.cjs] --> ir[ir.cjs]
    compiler --> paths[paths.cjs]
    compiler --> guard[guard.cjs]
    compiler --> pgen[p.cjs]
    paths --> ir
    simulation[run.cjs] -->|readInputs| compiler
    simulation --> ir
    simulation --> paths
    simulation --> guard
    simulation --> monitor[monitor.cjs]
  end
  compiler -->|handoverAgents for DSL input| core
  bookingDemo[demo/live-booking/run.cjs] -->|prepare editable registry| savedModel[registry/workspace.dsl]
  bookingDemo -->|dev-session with local check profile| factoryCli
  factoryCli -->|sample saved model and other inputs| bookingCheck[demo/live-booking/binding.cjs]
  bookingCheck --> compiler
  bookingCheck --> simulation
  bookingDemo -->|latest Factory report outside worktree| bookingApp[Disposable booking app]
  bookingApp -->|local rule shortcut| savedModel
  bookingApp -->|startup and explicit local Apply| bookingCheck
  bookingApp -->|simulated decisions| activeGuard[Pinned generated guard]
  relay <-->|flight draft and acknowledgement| bookingApp
```

The [agent assurance demo](demo/agent-assurance/README.md) combines exported agent declarations with a behaviour graph.
It generates a simulated guard, scenarios and a bounded P project. The demo runs offline and writes no release evidence.
The [live booking sample](demo/live-booking/README.md) opens a registry inside a temporary Factory worktree.
The Build panel displays the sampled model digest and check message. The sample server compares the
latest passing revision, model digest and complete input hash before and after evaluating a local
`POST /apply`. A successful Apply replaces the in-memory guard and reloads the booking tabs to clear prior approvals.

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
| Code areas from the map | `renderer/core-areas.js` | 1 (`app.js`) + 1 test file | Part of `Core`, dual-loaded after `core-levels.js`. `suggestAreasFromFacts(model, facts, opts)` and `applyAreas(text, rows)`. Reads only `facts.json` (`projects`, `elements`, `components`, `files`) and the model, never source or a language rule; reuses `PP` and `Core.matchKey` (drift's name matching) and writes with `Core.insertInBlock`. Never throws. |
| Path patterns | `renderer/pathpattern.js` | 2 + 4 tests + Python mirror + published contract | `renderer/core.js` (DC000, DC009, `codeAreaDrift`), `extract/glob.js` (`extract.components`, `extract.coverage`). A change of meaning must change `docs/path-patterns.json`; consumers conform |
| Ledger schema | `renderer/ledger.js` | 3 + 5 tests | `ledger-store.js`, `renderer/app.js`, `renderer/agent.js` |
| Main process | `main.js` | 1 (every `window.host` method) | `preload.js`; indirectly all renderer code |
| Preload bridge | `preload.js` | 2 | `renderer/app.js`, `renderer/agent.js` |
| Workbench globals | `renderer/app.js` | 1 | `renderer/agent.js` uses its state `A` and helpers through shared script scope |
| Extraction entry | `extract.js` | 1 + 14 tests | `main.js` |

## Integration Points

| System | Protocol | Direction | Canonical Name | Notes |
|--------|---------|-----------|---------------|-------|
| Real components | Sandboxed iframe and postMessage | Both | Factory preview kit | The relay sends validated drafts and state. A matching React commit confirms the revision. Older kits redraw on change. See [Mockups](docs/mockups.md). |
| Source session | Trusted CLI, JSON v1 | Read | Factory | [Build](docs/factory-source-session.md) shows runtime status and advisory checks of declared files separately. A user action opens a ready local loopback URL. Detach leaves the runtime running. |
| Registry folder | File system | Read, write, watch | Registry | Scoped by `inside()`; watcher is recursive, debounced 200 ms, skips `.git`, `node_modules`, `bin`, `obj` |
| Codebase | File system | Read | Codebase | `codebaseDir()` resolves against the registry root; no write handler |
| LLM gateway | HTTPS, OpenAI chat completions, SSE | Outbound | LLM gateway (LiteLLM) | Key from the env var named in `designc.json` |
| Langfuse | HTTPS | Outbound | Langfuse | Keys from env vars |
| ACP agents | Child process, JSON-RPC over stdio | Both | ACP agent | Presets: Claude Code, Codex, Gemini CLI, GitHub Copilot |
| MCP bridge | HTTP on 127.0.0.1, random port, bearer token per app run | Inbound | designc MCP | Started at module load |
| AG-UI services | HTTP POST + SSE | Outbound | AG-UI agent (MAF host) | Header values may use `${env:NAME}` |
| Decision checks | `spawn(cmd, {shell: true})` in the registry root | Outbound | Check runner | Behind the folder-trust dialog; trust stored per root path in `state.json` |
| git | `execFile('git', argv)` | Local | `git.js` (Source control view) | Fixed argument arrays, hooks and fsmonitor off, cleaned env; behind the folder-trust dialog |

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
| A handover lists its read-only references as `references: [{key, kind}]` (plus `map` when a code map is frozen as `references/<key>.map.json`) and never a path or commit; designc does not check them | `renderer/core.js` `handoverPlan`, `renderer/dispatch.js` | Contract | Factory reads the path from `references.<key>.path` in designc.json (relative to the registry; an explicit `--reference key=path` wins); the `{legacy}` placeholder still works for older Factory |
| A handover carries `elements.json`, the model resolved for any coding agent (schema `designc.handover.elements/1`); a model that does not parse or a `d.code` that is not a path pattern refuses the freeze | `renderer/core.js` `handoverElements`, `handoverPlan` | Contract | designc owns it; consumers conform. Changing it means a new schema id |
| A work item's handover carries `evidence.json` (`designc.handover.evidence/1`) when the item has evidence: parity findings as kind, key and counts (`msg` for shape only), Jira key, title, type and link, escape ids; never values from the apps or Jira. BUILD.md starts with `## What's wrong` | `renderer/core-handover.js` `handoverEvidence`, `renderer/workview.js` `freezeEvidence` | Contract | designc owns it; Factory ignores the key. Tested at `handoverPlan` (`test/handover-evidence.test.js`) |
| A work item may carry `kind:` (`Work.ITEM_KINDS`). `Work.kindGate` adds freeze clauses per kind, each with a `next`; `withKind` in `renderer/workview.js` layers them over `Core.scopedGate`, never inside Core. Done means: bug, every bug line (ids B1, B2, ...) has a non-stub test scenario with `repro_of` (`<item>#<id>`, the line text or key) whose last ledger `stage_verdict` for the scenario, if any, is a pass (none: a non-blocking "not run yet" note); performance, a quality scenario with a real measure on the item's elements; refactor, nothing that passed at the last handover fails now (no baseline never blocks); spike, never frozen, done is a decision with `item: <id>`; feature, as before. Test scenarios take `repro_of` and decisions take `item` | `renderer/work.js`, `renderer/workview.js`, `docs/changes/2026-12-03-work-item-kinds.md` | Behaviour | Kinds are optional; an item without one is unchanged |
| A work item that changes structure needs a design review before it freezes (F5). `DesignReview.structure` judges it from the item's landing and the model compared with the last handover's; `Work.reviewGate` adds one `design_review` clause through `withKind`, so the Freeze button and `freezeOnce` both refuse until a `design_reviewed` ledger event exists for the item since its last handover. The review card lists findings from the model; each is converted in one click (a quality scenario or a decision through the same approval card an agent's proposal gets, or Grill-me with the question pre-filled), or accepted or dismissed with a reason; recording needs every finding judged. A performance item is offered the review with a one-click Not needed (recorded as `outcome: not_needed`); other changes skip it, with the reason shown in the flow | `renderer/design-review.js`, `renderer/designreviewview.js`, `renderer/work.js`, `docs/changes/2026-12-03-design-review-step.md` | Behaviour | Structural is judged from evidence only: no landing and no earlier handover means nothing is claimed |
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
| Stored keys | `secrets-store.js`: one `safeStorage` blob per variable name in userData (never the opened folder); refused when there is no real keyring (Linux `basic_text`); read only in main, env first then keychain (`secretValue`); the renderer sends a value once and learns only `{set, from}` | High (read in code, `test/secrets-store.test.js`) |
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
