# Play: the live app view

While Play runs, the mockups that name a model relationship show the state the runtime says the person sees, beside the canvas. Edit the model and the screen changes; add a screen and bind its data to a call and it is live at once.

## What changed

- A mockup binds to the model with a draft-only key `source: {"relationship": "<id | From -> To: description | From -> To | description>"}`, like `look`. It is never part of a real spec (`checkDraft` checks it, `specFor` and the real-components session drop it). The Edit panel's "Data from" select sets it (`MockupEdit.setSource`); it shows while Play runs, or when the spec already has a `source`, so the Mockups view is unchanged otherwise.
- `renderer/runtime/screens.js` (pure) turns the runtime and a spec into a timeline: loading for the modelled time of the call (the per-item action for the run bar's rows), then ready, or error when the call can fail (success under 99 %, a 429 from a node that rejects over its limit, a callee slower than the relationship's `d.timeout`, a node that is down). A `d.notify` relationship is a long run: waiting for the run, then ready when the person is told, with "keep this window open" when they must poll. States of the screen are matched by their data (`pending` is loading, `failed` or `error` is error), then by name.
- `renderer/playapp.js`: the live pane on the canvas tab (screen picker, Data from, state chips with the modelled time, Replay of at most 5 s, "Edit screen", "New screen"), the same strip above the Mockups frame, "Show screens fed by this" in the canvas popover.
- A state the run reaches that the screen does not design is a red mark on the bound edge (an overlay check, status `bad`) and a red chip, with "Add <state> state" (`MockupEdit.addState`, one undo step).
- Fixture `fixtures/play-rows-registry` gains the mockup `import-orders`, bound to the import edge, with loading and ready but no error state.

## Notes

- A screen at rest shows the first state when the wait is longer than 10 s (`PATIENCE_MS`, what a person waits), else the last: so "loading · 168 s" per row, "ready after 2.9 s" with `d.calls once`.
- "Add <state> state" keeps you where you are (the pane shows the new state); "Edit screen" opens the Mockups tab on it.
- The runtime engine names no kind; every state comes from the model and the spec.
