# Requirement layer on the code map, and a reordered activity bar (L0, L1)

Date: 2026-12-07

Slices L0 and L1 of `plans/impact-pane.md`. L2 to L4 are not part of this change.

**L0.** The activity bar runs Design, Work, Code map, Build, Improve, then Explorer, Canvas, Deployment, Agent topology, Parity, Study and Source control (the rest in their old order). Nothing is hidden. The README view table follows the same order.

**L1.** The Design sidebar's requirement flow has **Show on code map**. It opens the code map in the middle (the sidebar stays on Design) and draws that requirement's change layer, read only:

- will change: the boxes the landing places for the requirement; its own endpoint and handler boxes count too
- new: the layer's own dashed boxes that are not on the map
- likely: only while the landing places nothing at all, the as-built boxes of the requirement's mapped elements that declare `d.code` (found through the drift mapping, `A.cdrift` then `A.drift`, climbing to the nearest box the level draws), fainter and dotted
- the bar counts what the current level draws: "RE-3: 2 will change · 3 likely · 0 new"

Which landing is drawn for one requirement (`Landing.forRequirement`): the layers of the work items that list it, open items first. The first one with a change naming the requirement wins and is filtered to those changes. An item that lists only this requirement keeps its unnamed changes, its entry and its path; with several requirements the entry and path belong to no one of them, so they are dropped. Otherwise the requirement's own `landings/<requirement>.yaml` (from before items had layers) is drawn whole; otherwise an item layer with nothing placed for it. A work item's card has **Show on code map** too, which draws the item's whole layer (`Landing.forWholeItem`).

Press the same button again, or **Hide**, to turn it off (the code map tab it opened is closed). Another requirement's button, or Next on a row, moves the picture. On/off and what it shows are remembered per registry in `localStorage` (`designc.reqlayer:<root>`). **Place changes** runs the flow's own `land` action (the wizard's step 4 for the requirement's open item) or `item` (New item) when it has none; on an item, **Edit in the wizard**. L1 never edits a layer and never writes a file.

Colours: new CSS variables, because the existing palette has no yellow that is not the drift warning amber: `--chg` (outline), `--chgfill` (will change, new) and `--chglikely` (likely), each with a dark theme value. `drawModel` honours an optional `fill` from `nodeStyle`. Untouched boxes keep their normal drawing (drift colours included); they are not greyed.

Files: `renderer/landing.js` (`forRequirement`, `forWholeItem`, `likelyBoxes`, `picture`, pure), `renderer/landingview.js` (state, bar, drawing, remembered toggle), `renderer/workview.js` (the two buttons), `renderer/app.js` (click routing, `fill` in `drawModel`), `renderer/styles.css`, `renderer/index.html` (order), `README.md`, `docs/guide.html`, `ARCHITECTURE.md`.

Tests: `test/landing-requirement.test.js` (the filter, the counts, likely, read only) and the journey `user can see what a requirement will change on the code map from the Design sidebar`. Not drawn at the `ui` level yet (L2).
