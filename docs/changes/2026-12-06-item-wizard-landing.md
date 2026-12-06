# Item wizard D2: where it lands, inside the wizard

Date: 2026-12-06

Slice D2 of `plans/item-wizard.md`. The change layer of a work item is drawn in the wizard, not chosen on the code map.

- **Step 4.** The wizard opens the item's layer and the code map beside it (extract first if there is none). The current requirement is the first with no change yet; a click on a box and Change here adds a change for it. No "for" picker, no Layer select, no Move into item button. The banner reads "W-7 · RE-1 placed · RE-3 has no change yet"; an item with no requirement says "W-9 · no change yet" or "N changes placed" and its changes name none. A "Place a change for X" button on a requirement row points the next change elsewhere (a wizard focus, not a field on the change).
- **Wizard.of.** Step 4 uses `requirements[].covered` and `changes`; next action is `place` (in-pane) or `approve`. Skipped still counts as passed in step 3.
- **Migration.** Opening an item in the wizard offers one approval card for requirement-only layers it lists (`Landing.migrationPlan`, pure, idempotent, blocked when the item layer is agent-written). Approve writes `landings/<item>.yaml` as a proposal to approve in the wizard; requirement files are left alone. A decline lasts the session; a button on step 4 raises it again.
- **Code map outside the wizard** shows an open layer read-only with Edit in the wizard and Hide (the simpler of the two options in the brief). `designc.handover.landing/1` and requirement-only files still load.
- **Step 1.** A requirement the item lists but the registry lacks is an error, with Remove from item (`Work.removeRequirement`) and Import requirements. Scope stays open.
- **Step 6.** `freezePrepare` is split out of `freezeOnce`. The wizard shows the real BUILD.md before Freeze, and Freeze asks for no second confirm (the preview is the confirmation). The Work card keeps its confirm. The frozen files are byte-identical.
- **Diagram.** The right pane fits to the pane on each step change; the highlight is an accent outline with the rest dimmed.

Tests: `test/wizard.test.js`, `test/landing-item.test.js`, `test/landing-view.test.js`, `test/work-kinds.test.js`; e2e journeys for the draw/keep/reload and agent-proposal flows (now through the wizard), a two-requirement item, a bug item, the migration card, preview then freeze, and the missing requirement.
