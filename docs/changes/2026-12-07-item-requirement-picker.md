# Work item requirement picker, and the whole-design freeze relabelled

Date: 2026-12-07

designc specifies, Factory decomposes. One work item is one handover: its `requirement` may list several requirements and its `elements` cover what they touch. Until now the person had to edit the YAML by hand to say so, and Design's whole-design freeze looked like the main button.

- **Choose requirements.** Every open repo work item card has a "Choose requirements" button (and a blank New item opens the same checklist right after it is created). A checklist card lists every requirement (`id: title`) with the item's current ones ticked and a live line saying how many requirements and elements the result has, and which elements would be dropped. Apply writes `requirement` (a scalar for one id, a flow list for several) and sets `elements` to the item's own elements that a ticked requirement still names, then the ticked requirements' other elements. Dropped elements are named in the toast. The result passes `Work.validate` (every item element is named by a requirement).
- **How it writes.** The existing `editYaml` record edit (a line-level text edit that keeps comments, other fields and their order, and saves an open buffer), with new pure helpers in `renderer/work.js`: `pickRequirements`, `setList`, `setRequirementsAndElements`. A requirement or elements line written as a block scalar or an unterminated flow list is refused with a toast, never rewritten.
- **Generic checklist.** `askChecklist(message, options, {summary, ok})` in `renderer/app.js`, next to `askText` and `askChoice` (same `.askbox`/`.askcard`), so other multi-select questions can reuse it.
- **Whole-design freeze.** The Design sidebar button reads "Freeze the whole design", with the hint "For a greenfield build. To hand over part of the work, freeze a work item in Work." and an "Open Work" link when the registry has work items. The confirmation says "Freeze the whole design (model) as one handover?". The work item "Freeze item" is unchanged, and so are the "Handover X frozen at r-N." toast and the git commit message.
- **Work view hint.** "One work item = one handover. List every requirement you want built together; Factory breaks it into tasks."
- **Tests.** `test/work-pick-requirements.test.js`; e2e journey "user can choose the requirements of a work item from a checklist and freeze it as one handover" (also asserts the Design label and hint). The `@critical` freeze test keeps its title; only its button selector changed to the new label.
- **Docs.** `docs/guide.html` (Design table row, freeze paragraph, work item steps).

No schema or contract change.
