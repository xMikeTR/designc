# S2: the design merges on design checks; code facts block Done

`Premerge.evaluate` blocks Merge design (formerly Send off) on: the scoped gate at design phase (errors only), review, rebase, units, and the new `gap:<element>` rule (every element the change touches that `Core.gapStatus` calls drift needs an open work item; action `add-unit`). Removed from it: `parity:<scenario>`, `journey:<key>`, `unit:<key>` and the promotion of `deferred: 'merge'` warnings.

They now block the work item's Done: `Work.doneProblems` takes `deferred` (the item's own scoped design warnings tagged `deferred: 'merge'`: red checks, business sign-off, fitness) and `parityRows` (`Premerge.parityRows` over the item's requirements). Journeys were already there. `workview.js` `itemBuildBlockers` gathers both. "Unit has no work" is advice: after the merge the design diff is empty, so Done cannot judge it.

The ledger event `change_sent` is unchanged.
