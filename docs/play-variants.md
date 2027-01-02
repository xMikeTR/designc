# Play variants

Try two ideas from one design (Batch or per item, poll or push, sync or async) without saving either. Press Play (F5), then use the **Variants** row in the run bar.

- **Focus** (the button in the run bar, on by default) gives the diagram the room while Play runs: the explorer, the bottom panel and the palette step aside, and the run bar docks as a strip on the right with the inspector under it when something is selected. Turn it off for the normal layout. Stop always restores the layout as it was.
- **+ Variant** copies the sandbox as it is now under a name and switches to it. Editing "As it was" (the design when you pressed Play, read-only) starts "Variant 1" by itself. Up to 5 variants; names are unique; Rename and Remove are on the active chip.
- **Switching** puts that variant's files and canvas layout into the editor buffers and rebuilds the run. The clock, rows, traffic and pinned baseline stay. The selected box or arrow stays if it exists in the variant (an arrow is found by its two ends and description, never by its id). A replayed finding that the variant does not have ends the replay (back to live, with a note).
- **Compare** parses and runs every variant in slices, at the run's clock, and shows one table: latency, success, throughput, design findings, what changed in the model, and the worst found with one row per check. Checks are matched on kind of check, the arrow's two elements and its description. A check a variant does not have reads "not applicable", never a tick; "?" stays unknown. There is no score and no winner. A variant that does not load shows its error and the others still compare. Click a cell to switch to that variant and replay that finding. The numbers are assumptions until calibrated.
- **Stop** lists the variants that differ from "As it was": one Keep button each, Discard all, Cancel. With one changed variant it reads as before (Keep n changes, Discard, Cancel). Only the variant you keep is written, through the same save path as before. After Keep with more than one variant, **Record why** drafts a decision (the variants as its options, your reason as its rationale) through the approval card; Skip is fine.

Variants live in memory only. Disk changes only when you Keep.

## What variants cannot do

- Play compares what the **model** can express (batch, poll or push, retries, timeouts, instances, an extra queue). It does not run code.
- Caching is compared as the design says it (see [Caching in Play](play-cache.md)). A cache with no keys or ttl runs as uncached, so it does not look faster.
- It cannot compare two algorithms inside one service: that needs built code.
- Mockup drafts are not in the sandbox, so a screen edit shows in every variant.
- Undo does not cross variants: switching clears the editor's and the canvas's undo history.
- A model that spans several files has no canvas or run bar, so variants cannot be driven there.
