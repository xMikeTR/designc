# The "+ Add" acceptance snippet is a TODO until filled in

Date: 2026-12-13

The "+ Add" acceptance criterion snippet left `given: "given"`, `when: "when"`, `then: "then"`. Those are not `TODO`, so an untouched snippet passed the TODO-criteria block (2026-12-12) and the freeze.

- The snippet (`ac()` in renderer/add-snippets.js, UI and non-UI) now uses `TODO given`, `TODO when`, `TODO then`. Same tab stops and numbering.
- `Ui.unfinished('acceptance', rec)` also counts a case's given/when/then that is only its own field name (trimmed, case-insensitive; arrays like the TODO check). This catches files already saved from the old snippet. Prose such as "given a booking" passes.
- Test scenarios (`'scenario'`) and quality scenarios (`'quality'`) behave as before; a test scenario with bare placeholders still does not block.
- e2e `+ Add AC` tests now Tab through the stops named `TODO given/when/then`.
