# Sync/async in drift

Date: 2027-01-01

## What changed
- New `renderer/core-interaction-drift.js` (dual-loaded after `core-drift.js`): `Core.interactionDrift(design, facts)` lists arrows drift already matches where the design declares `d.interaction` sync or async and the code edge kind in `facts.edges` (`asbuilt/facts.json`) is the other one. Each finding is `{from, to, designed, built, evidence:[{file, line}]}` (plus the built end names, used to colour the drawn arrow).
- It compares against the facts edge `kind`, not the as-built DSL, because `extract/dsl.js` writes `d.interaction "sync"` for everything that is not async, including `realtime` SignalR edges.
- Shown in the Code map's Drift section ("Call style differs from the design", counted in the Drift total), as an amber arrow on the container-level Code map, and in the agent's drift context (`get_code_map` and the shared designc state: `callStyleDiffers`).
- `recompile()` sets `A.idrift`.

## Decisions
- Advisory only. It is not in `gapStatus`, the gate or Send off. Promote it once it has been right on real codebases.
- A pair whose code edges include a `realtime` or `data` edge is not judged at all (we cannot tell which edge the design's arrow means). A pair is reported only when every code edge is sync or async and none has the designed kind.
- Container level only (facts edges are container edges): in-process component edges are never judged.
- The agent context gains `callStyleDiffers` only when there is a finding, so a run without findings is unchanged.

## Not done
- Split-repo element names that the extraction qualifies are matched the way `driftModels` matches them (normalised name or `d.aka`), so they are not judged where drift does not match them either.
