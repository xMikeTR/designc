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
