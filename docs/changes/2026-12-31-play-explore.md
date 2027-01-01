# Play explores what the model allows

## What changed
- The run bar no longer has hand-made Rows, Traffic x, Start jobs or Cold start. What can happen now comes from the model, and the runtime walks it like a model checker and reports the worst case found per check, with a Replay.
- Metamodel: element `d.schedule` (`daily HH:MM` | `every Nm|Nh` | `HH:MM-HH:MM` | `on demand`), element `d.active` on a person or client (`HH:MM-HH:MM`), element `d.peak` (`x3 09:00-09:30`), relationship `d.items` (`A..B`). New value kinds `schedule`, `window`, `range`, `peak`; a bad value is a DC000 problem like other bad `d.*` values. Parsers: `renderer/schedule.js` (pure).
- `renderer/runtime/explore.js` (pure): builds the condition space for one simulated day and evaluates every check the overlay computes on a scratch runtime. Snowflake `autoSuspend` decides when a warehouse is cold (the first use after a quiet gap that long).
- Run bar: a simulated clock (one minute per real second, Live), a one-day strip (usage windows, job bands, peaks, cold starts, the clock cursor; click to hold the clock), and a Worst found list of x / ? / check rows. Exploration runs on Play and, debounced, on every model edit, in slices of 40 ms.
- Replay sets the sandbox to the found case (clock, jobs running, cold, rows, traffic), shows it on the canvas and plays the bound screen through the live app pane; Live returns to free running (fresh state). The live app pane has a "Play this action" button.
- `scripts/runtime-check.js <registry> --explore`.

## Decisions
- The limit is accepted: only what the model can say is explored. What it does not say is reported as unknown, never as fine. A job with no `d.schedule` is assumed to run any time a person uses the system (and listed under "The model does not say"); a person with no `d.active` is assumed active at any time.
- Times: a 15-minute grid plus schedule starts and ends, window and peak edges, and first uses after a quiet gap. Item counts: range ends, scenario items and log steps. Identical situations at different times are evaluated once (the earliest time is kept). Bounded at 5,000 evaluations, deterministic.
- A check counts at a time only if someone it affects is active (for a job: whoever uses what it calls).
- Live mode applies only the schedules the model states (an unscheduled job is not assumed running), so a plain run still shows the as-modelled screen.
- Poking by hand: the framed mockup is cross-origin (`mockup://`), so its own button cannot be mapped to an action; a "Play this action" button in the pane plays it at the run's current clock and conditions instead.
- Fixture `fixtures/play-rows-registry`: Clerk `d.active "08:00-18:00"`, the import edge `d.items "1..5000"`; Nightly Order Import has no `d.schedule` on purpose.
- Tests: `test/schedule.test.js`, `test/runtime-explore.test.js`, `e2e/play-explore.spec.js`.
