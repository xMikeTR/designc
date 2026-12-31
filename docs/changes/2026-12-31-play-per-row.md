# Play: per-row calls, sweep, long jobs and notify

## What changed
- Relationship props `d.calls` (`once` | `per-item`), `d.fanout` (`sequential` | `parallel`), `d.notify` (`poll` | `push`), `d.poll.interval` (s).
- Snowflake params `callOverhead` (300 ms) and `workPerRow` (5 ms, halved per warehouse size step): a call costs overhead + rows x work + queueing.
- New kind `job` (rule `longJob`, params durationMin/durationMax/slots). It holds slots of what it calls while it runs, so other calls queue behind it.
- Rule hooks in `kinds.js`: `callTime`, `slots`, `holds`, `start`, `duration`, `sub`, `live`. `engine.js` still names no kind.
- New `renderer/runtime/actions.js`: `rt.action`, `rt.sweep` (as modelled vs the same action as one batch call), `rt.job`; `rt.startRuns`.
- Toolbox scenarios "Drop N rows" and "Start a job and leave". Quality scenarios accept `measure.items` and "told within" notify measures.
- Play view: curve panel and job readout; node sub-labels come from the rule's `sub`/`live` hooks instead of kind names.
- `scripts/runtime-check.js --sweep <action>`; fixture `fixtures/play-rows-registry`.

## Decisions
- `d.notify` edges are not traffic in the fluid sim; poll cost is analytic (`rt.job`).
- Notify delay is the worst case (interval + one idle poll call); polls counted over the mean run (7.5 min).
- "calls" are node invocations (500 rows = 1,002).
- The two existing tests (snowflake param list, toolbox controls) were updated on purpose.

## Play on the Design canvas
- ▶ Play (F5) now runs the real Design canvas; the separate Play tab (mini graph, scenario buttons, knob sliders, "Keep this" cards) is removed. `renderer/playview.js` is a controller; `renderer/runtime/overlay.js` is the pure part.
- Overlays (only while playing; the canvas is unchanged otherwise): nodes show load, queue, slots used/held and who holds them, failures in red; arrows show req/s, and per-item arrows "x500 calls . 168 s"; poll arrows show "told <= x".
- Checks are always on: every per-item edge (sweep at the run bar's rows), every job holding slots others use, every `d.notify` poll edge, and the quality scenarios and findings. Marks: red cross not met, "?" the model does not say, nothing when fine. A met scenario shows a tick on its artifact. Clicking an element opens a popover with why, the numbers, and for per-item edges the log-scale sweep.
- Run bar: rows, traffic x, Pin / Clear baseline (before -> after in the read-out and popovers), Start jobs, Cold start, Reset.
- Edits are Unity-style. The fork is the model buffers already in memory: ▶ snapshots them, edits (canvas, DSL editor, properties) stay in the buffers and are not written, Save is blocked with a notice, tabs say "(sandbox)". The runtime is rebuilt on each model change keeping the clock and state. ■ asks "Keep N changes" (saved through the normal path) or "Discard" (snapshot restored).
- Decisions: jobs are not started by ▶ (a held warehouse makes every other call queue and hides the per-row number); press Start jobs to see the hold. The canvas edits single-file models only, so a model with `!include` plays without overlays. Canvas layout writes are deferred while playing. The Keep-this to work item flow and the sandbox knob sliders went with the Play tab (no sandbox overrides remain); `Runtime`'s `overrides`/`keep` API is unchanged.
- Tests: `test/runtime-overlay.test.js` (overlay text, check to mark, fork diff); `e2e/play.spec.js` rewritten for the canvas (the three old Play-tab tests were replaced on purpose, by decision).


## Follow-up

- A sequential per-item chain waits out a running job once (until the run frees a slot), not once per call.
- After a fix, the edge shows the outcome against the state at the start of Play ("500 rows in 2.9 s (was 168 s)") with the sweep chart, and the tick sits on the edge itself.
- Arrows between the same two boxes now run side by side so each can be clicked; the e2e clicks the real arrow.
