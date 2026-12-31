# Mockup edit panel

Date: 2026-12-31

- The Mockups view gets an Edit panel beside the live frame, so a person can design by hand without asking the agent.
- Select a placement (in the frame with Select, or in the Placements list): edit its props (selects for pack enums) and control name, move it up or down, move it to another slot, duplicate or delete it. Delete removes the selected placement.
- Add from the UI pack's components, by slot and position (before or after the selection, or end of slot). A table is addable: the pack's table component, or a "new" placeholder when the pack has none. New placements get required props and sample data bound where the spec has matching data.
- Layout: switching the template keeps every placement. Those whose slot is missing go to the first slot and are listed in a one-line notice.
- "Start from a screen spec" copies `ui/specs/<screen>.json` into a new mockup.
- Every edit goes through the same write path, schema check and one undo step as `edit_mockup`, then redraws the frame (about 60 ms measured, no agent call). Ctrl/Cmd+Z and Shift+Z undo and redo.
- Pure logic in `renderer/mockup-edit.js` (`MockupEdit`); UI in `renderer/mockupeditview.js`. Tests: `test/mockup-edit.test.js`, `e2e/mockup-edit.spec.js`.
- Limits: the frame shows labelled boxes with plain controls unless Real components is on. The Look step came after (docs/changes/2026-12-31-mockup-look.md). No drag and drop.
