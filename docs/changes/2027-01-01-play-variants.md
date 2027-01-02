# Play variants: two ideas from one design, side by side

Date: 2027-01-01

## What changed
- Play holds named variants of the sandbox (`A.play.variants`, `A.play.active`; "As it was" stays `A.play.snap`, read-only). Chips, Rename, Remove and Compare are in the run bar; see `docs/play-variants.md`.
- New pure module `renderer/runtime/variants.js` (dual-loaded): the list rules, what changed, the selection across a switch, check matching across variants, the sliced compare job, and the HTML strings. New view file `renderer/playvariants.js` keeps the state and moves the DOM.
- `playview.js`: the discard branch of `playEnd` is now `playWriteTexts`, shared by Discard and by switching. `playEnd` asks through `playStopPick` and writes one variant through `playKeepVariant`. Its complexity fell, so its CRAP baseline was lowered.
- `app.js`: one existing line changed (a layout-only canvas edit in Play now counts as an edit). No lines added.
- Switching destroys and remounts the canvas so its own undo history does not restore another variant's text.

## Decisions
- "Not applicable" is a cell, not a row filter: a check a variant lacks shows its row with that word, so it is never read as a pass. `unk:` rows (free-text unknowns) are not compared.
- Compare runs every variant at the run's clock with the model's own traffic and jobs, and the calibration layer; toolbox-activated scenarios are not carried.
- Record why is offered only when more than one variant exists (one variant has nothing to choose between). The draft decision has `effect: fix`, `kind: technical`, no `binds`: the person binds it.
- The "uncalibrated numbers are assumptions" note did not exist in the UI; it is in the compare panel.

## Not done
- No caching effect until Slice 6 (done: see 2027-01-02-play-cache.md). No slow-calculation variants until Slice 7.
- Switching does not carry toolbox-activated scenarios.
- Variants are not saved between Play sessions.
