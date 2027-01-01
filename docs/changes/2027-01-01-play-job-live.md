# Play: start the on-demand job from the live app

Date: 2027-01-01

## What changed
- `screens.timeline` gives a screen bound to a relationship that starts a job (or to the job's `d.notify` relationship) the job timeline: waiting for the run, then ready once told. It adds `tl.job` (plain data: run length, poll interval and count, told-after, held time, starter, and the alternative way of telling). Screens bound to other relationships have `tl.job` null.
- New pure `running(tl, elapsedS)` and `altChip(tl)` in `screens.js`: "waiting · 2.4 of 7.5 min · poll 14 · keep this window open", then "told after 7.7 min"; "as push: window can close · told 55 ms after it ends".
- Live app (docked and Play window): a "Start job" button on a screen with a job. It starts the run on the canvas, notes the model clock, and the strip shows the running chip from model time; the frame shows the waiting state (loading if there is none), then ready. A muted line under the chips shows the alternative.
- The canvas job's time left is set from the model clock each tick (`PlayApp.syncRun`): the engine counts down in real seconds and Explore's conditions reset it, so without this the canvas and the strip would disagree. Reset, Live, Replay and clock changes end the run; Stop clears it.
- Fixture `play-job-registry/mockups/import-run`.

## Not done
- Live queue effects of the run on other calls use the engine's holds as before; no new `d.*` property.
