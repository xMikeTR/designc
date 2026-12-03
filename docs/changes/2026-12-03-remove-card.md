# Remove with one blast-radius card (F2b)

Date: 2026-12-03

Deleting an element, requirement, acceptance criterion, test scenario, quality scenario or bug line now shows one approval card (`proposeCard`) holding the removal and every dependent change, each as a diff or "Delete <path>". Approve writes them all, Decline writes nothing, and Approve plans again from the files as they are and refuses (writes nothing) if the plan differs.

Touched:
- `renderer/remove-plan.js` (new, pure, dual-loaded): `RemovePlan.plan`, `choiceFor`. Text-level YAML edits, so comments and order survive.
- `renderer/work.js`: `Work.removeLine`; the tombstone helper shared with `splitOut`; `validate` and `movedIds` accept `{ id, removed: true }`.
- `python/designc/work.py`: the same tombstone check; `python/tests/test_work_tombstone.py`.
- `renderer/app.js`: `removeCtx`, `proposeRemove`, `removeElementCard`; `deleteRequirement` goes through the card (the `confirm()` is gone); Remove links on acceptance criteria and quality scenarios. `renderer/parityview.js`: Remove on test scenarios. `renderer/workview.js`: Remove on bug lines and repro tests. `renderer/canvas/canvas.js`: `removeSelection` asks `host.removeElement` first; with no dependents the direct edit stays.

Decisions:
- A removed bug line is `{ id, removed: true }` (the `moved_to` shape needs a work item id). Its id is never reused.
- The "N elements call it" line uses `Core.blastRadius(model, id, { mode: 'misbehaves' })`: mode `unavailable` takes a deployment node, not an element. Callers inside the removed subtree are not counted.
- Feature maps and parity scenarios are the lists that name an id: ids are dropped from them. A `repro_of` that names several lines loses only the removed name; the test file stays.
- Re-pointing uses the parent's model label. Elements declared outside the model file are refused with a message.
- No Core changes.
