# UG013: leaving while a save is in flight must warn

Date: 2026-12-24

## What changed

- New finding UG013 (warning, advice only) in `renderer/ui-graph.js`: a state that is not `unsaved`, has `pending`, is entered from an `unsaved` state by a write (a `commits` transition, or a non-GET key in its `pending`), and has a failure transition into an `unsaved` state. Leaving the page then gives no warning while the save runs, and the changes are lost if it fails. Fix named in the message: mark the state `unsaved: true`. Read-only refreshes, popups and anything the machine does not say is a write stay silent. No state names are used.
- It shows wherever the other UG warnings show (Mockups view, `edit_mockup`, registry screen notes, gate notes). No one-click fix: no UG rule has one.
- The neutral `fixtures/scenario-registry` orders grid had exactly this gap (its `saving` state); `saving` is now `unsaved`.

## Contract and handover

- `ui.json` `machine.meta` carries `unsaved: true` per state, so the fixture's `saving` state now reports it; `paths` and the machine shape are unchanged. No schema change. Consumers that warn on leaving see one more unsaved state on that screen.

## Tests

`test/ui-unsaved-saving.test.js` (booking form: flagged, non-GET key without commits, cleared by marking, read-only refresh, silent cases, popup).
