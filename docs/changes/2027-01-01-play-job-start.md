# Play: an on-demand job, and the person held at the screen

Date: 2027-01-01

## What changed
- A relationship into a job element starts it. The engine marks it `starts`: the call returns once the run is accepted, and it is kept out of live traffic like a `d.notify` relationship. No kind or element name is involved; it follows the kind's rule (`duration`).
- New pure module `renderer/runtime/wait.js` (`rt.wait`): the start relationship, the starter (a person or client whose call path reaches it), whether the job is `d.schedule "on demand"`, and whether the starter is held at the screen while it polls (`present`, `heldS` = mean run + worst wait to be told). `alt` is the same job with `d.notify` flipped poll/push, side by side like `sweep()` gives batch next to per-item.
- New check (overlay, and so Explore): `<person> held at <poller>`, bad, on the poll relationship.
- `rt.startRun(id)` starts one job; `rt.startRuns` is unchanged. `actions.job()` takes an optional `mode` to tell the run as poll or push; its default output is unchanged.
- New fixture `fixtures/play-job-registry` (clerk, UI, gateway, API, on-demand job, warehouse). Metamodel docs for `d.notify`, `d.schedule` and the job kind say a relationship into a job starts it. No new `d.*` property.

## Decisions
- A job with no `d.schedule` is not on demand, so nobody is held by it (Explore still assumes any time and lists that as unknown).
- `alt` polling counts as held only when the job is on demand and the poller is on the starter's path, the same condition as `present`.

## Not done
- No screen or mockup for it yet (next slice).
