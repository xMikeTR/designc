# Work item wizard, the shell (D1)

Date: 2026-12-06

One wizard per work item, read and navigate only. Slice D1 of `plans/item-wizard.md`; D2 (the change layer inside the wizard, migration, removing Layer select, the "for" picker and Move into item) and D3 (authoring from the diagram) are not part of it.

## What changed

- `renderer/wizard.js` (pure, dual-loaded like `flow.js`): `Wizard.of({item, requirements: [{id, flow, covered?}], landing, review, frozen, done})` gives six steps (Scope, Map, Behaviour, Where it lands, Design review, Handover), `current: {step, req}` and `next`. Map, Behaviour and Where it lands are open until every requirement passes; `req` is the first still open. An item with no requirement runs them once, for its reason (Behaviour is skipped, saying so). A step that does not apply is skipped with its reason, as in `Flow`. A frozen item has no open step.
- `renderer/wizardview.js`: the wizard tab, `special:wizard`. Left: step rail (jump to any step), the step's actions, Back and Next (always enabled except at the ends). Right: the design's C4 sheet, lit for the step. Entry: `wizardOpen(id, step)`.
- Entry points: an Open wizard button on the item card in Work (`workview.js`); in the Design sidebar, a requirement's flow Next for `extract`, `land`, `reviewland`, `review`, `noreview`, `freeze` and `work` opens the item's wizard at that step (`flowNext` in `app.js`; the wizard's own buttons pass `inWizard` so they run the action instead of reopening it).
- `designReviewOpen` no longer toggles the activity bar when the wizard is the open tab (it would have closed the sidebar).
- `test/wizard.test.js`; e2e journey "user can step through a work item wizard and see the design follow @critical" (added to `test/e2e-guard.test.js`).
- README "Work item wizard", ARCHITECTURE module map rows, UBIQUITOUS_LANGUAGE "Work item wizard".

## Decisions

- No new record type and no new file in the registry. The open step per item is in `localStorage` only.
- Right pane is the design's C4 sheet, not the code map: it is always available in a registry (the code map needs an extraction) and the step highlights design elements. Step 4 still links to the change layer on the code map, as the brief says.
- Step 6 shows the item's blocking clauses and a Freeze button (the existing confirmation); the BUILD.md preview is a link to the frozen handover's BUILD.md once frozen. A preview before freezing would need `freezeOnce` split from its confirmation, which is a larger change left for later.
- `next` is the one action of the current step (a Flow action, or `kind`, `file`, `layer`, `review`, `freeze`), as `Flow.next` is.
- `covered` per requirement is an optional input for D2; until then the item's layer decides step 4 for all of them.

- The existing review journey ("an item that adds a container shows Review the design...") clicked the flow's Next and expected the Work card; it now lands in the wizard's design review step, so the journey opens the review there and then goes to Work. Its assertions are unchanged.
