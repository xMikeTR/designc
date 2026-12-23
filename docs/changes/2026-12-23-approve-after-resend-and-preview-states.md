# Approve after a re-send, and preview pictures by state

Date: 2026-12-23

## What changed

- `renderer/factorystate.js`: `derive` returns `resent` for `parked` and `failed` too (it already did for checkpoints).
- `renderer/changeview.js`: a parked or failed run that was sent again after it says so and shows **Approve on PR** for the new commit. After a successful post, or an "already approved" answer, the button goes and the row says to build. The approval is kept in memory for the session (`CH.approved`): the ledger has no row for an approval, it lives on the PR.
- `renderer/ui.js`: `previewStates` and `sameText`. States by name, and which states have the same content hash (the hashes the gate already reads).
- `renderer/app.js`: preview thumbnails show the state name and "Looks the same as <state>". The full size view (`openImageFull`) picks a state by name, has Previous and Next, and answers the left and right arrow keys.

## Limits

- After a restart the session memory of an approval is gone; the button shows again and Approve on PR then says "already approved".
- Identical pictures are a hint only; no gate finding.
