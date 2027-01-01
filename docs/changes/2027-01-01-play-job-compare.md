# Play: poll against push, like per-item against batch

Clicking a d.notify relationship or the job shows a two-column table (`#plWait`): as modelled | as the other way. Rows: told after it ends, polls during the run, what each poll loads, how long the person is held at the screen, whether the window must stay open. The existing `#plJob` list stays under it.

The poll edge's label now says who is held ("poll every 10 s · told ≤ 10 s · Clerk held 7.7 min"). When the sandbox turns it to push (or moves the poller off the starter's path), the edge gets a "Fixed" tick: "Clerk held 0 min (was 7.7 min)", kept against the state at ▶ (`start.held`), like the per-item fix.

Logic is in `renderer/runtime/wait.js` (`compare`, `snapshot`, `fixes`); `overlay.js` only renders. Overlay only: the live app is unchanged.
