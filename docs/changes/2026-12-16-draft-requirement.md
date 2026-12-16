# Draft this requirement (R5)

Date: 2026-12-16

On request only, the agent drafts one requirement's slice (model edit, acceptance, scenarios, decision checks) as one reviewed change set. lead-time.md R5, plans/dec16.md R5. Augmented, not automated: the draft starts when the person presses the button, and nothing is written without a per-part Accept.

## What it does

- Button "Draft this requirement" (secondary, on the requirement's flow line, `data-flow="draftreq"`). It sends a request with the `draft-requirement`, `acceptance-and-scenarios` and `shape-model` skills, like Draft with the agent does.
- New tool `propose_requirement_draft {requirement, summary?, parts[]}` (project agent, ask list, write tool). A part is `{kind, ...arguments of its own tool}`: `model_edit` = propose_model_edit, `acceptance` = mint_acceptance, `scenarios` = mint_test_scenarios, `check` = write_check. At most 12 parts. `requirement` is implied for acceptance and scenarios.
- Before any card: each part (applied in the order model, acceptance, scenarios, checks) goes through its writer's own validation on the registry as the earlier parts would leave it, so an acceptance part may name an element a model_edit part adds. Then the whole set goes through the gate for that requirement on an overlay, and through R2 (`factory-s2 check`, the in-memory files IPC) when an open repo work item covers it. Any problem comes back to the agent as the tool result, all at once, and nothing is shown. No covering work item, no Dispatch command or an unavailable Factory is a note on the card ("R2 skipped: ..."), never an error.
- One card, a row per part: Accept / Edit / Reject. Nothing is accepted by default. Edit is a text area of the part's arguments (JSON); Check and keep re-validates that part and re-runs the gate and R2 on the new overlay; an edit goes back to "not decided". Reject re-validates the rest (a model part that goes may break a dependent one, which then shows its error and cannot be applied). Apply is off while no part is accepted, an accepted part has an error, or the set would add a blocker.
- Apply writes accepted parts in order, each validated again against the registry as it is by then, then recompiles. The first failure stops it; the error says which parts are already written and which did not run. Decline (whole card) tells the agent not to retry.

## Design choices

- Gate comparison is new-versus-before for the requirement's scope (its elements, the elements parts name, and elements the draft adds): blockers that were already there are not the draft's fault. How many stay is shown on the card.
- The overlay is not a second copy of the checks. `compileState(text, {acceptance, testScenarios})` (renderer/app.js, `recompile` now calls it) is the gate computation without assigning to `A`; `freezePrepare(item, {overlay})` builds the dry handover plan from overlay model, acceptance and drafted files (used by R2 only). `A` is never written during validation: `propose_model_edit`, `mint_acceptance` and `mint_test_scenarios` take the registry state as a second argument (default `A`), and the draft passes an object that has the overlay model, acceptance and scenarios of its own and reads everything else through to the live `A`. Validation runs are queued one at a time, and the card is busy before its first render. The gate and R2 are computed over exactly the accepted parts, so Apply is only enabled for the set it would write.
- Writer cards gained optional fields for this: `after` (model_edit: the text after the edit) and `files` (acceptance, scenarios: path and text). Nothing else about the single tools changed.

## Files

- renderer/draftreq.js (new, pure: shape, order, overlay helpers, gate delta, refusal text, per-part state, apply loop, report), test/draft-requirement.test.js.
- renderer/agent.js (`draftreq:begin..end` block, tool entry, `draftCardHtml`, part click handlers), renderer/agents.js, renderer/policy.js (WRITE_TOOLS), skills/draft-requirement/SKILL.md.
- renderer/app.js (`compileState`, `freezePrepare` overlay, `draftRequirement`, flow action), renderer/workview.js (button), renderer/factorycheckview.js (`fcDraftCheck`), renderer/index.html.
- e2e/journeys.spec.js: one scripted-agent journey (not run here).
