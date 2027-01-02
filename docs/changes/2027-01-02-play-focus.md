# Play focus: the diagram gets the room while Play runs

What changed
- While Play runs on the canvas, **Focus** is on by default (`body.pf-on`): the explorer column collapses, the bottom panel (Problems, Output, Terminal) is hidden, the stencil palette is hidden, and the run bar docks as a 380px full-height strip on the right, in place of the canvas right column. It no longer floats over the diagram. The diagram takes all the width left and the canvas is re-fitted once when Focus turns on or off.
- The inspector stays reachable: when something is selected it shows in the lower 40% of the right strip, under the run bar (the bar shrinks above it). With nothing selected the inspector is hidden, so the run bar has the whole strip.
- A **Focus: on / off** button in the run bar (`aria-pressed`) turns it off and on. Off is the layout as it was. The choice lasts for the session, like the Live app mode.
- Stop puts everything back. Focus never touches `A.sidebarOpen` or `A.panelOpen`: it is only a body class, so the sidebar and panel come back as they were before Play.
- The popover stays inside the stage, to the left of the strip (340px wide).
- Files: `renderer/playfocus.css` (the whole layout, one block keyed on `body.pf-on`), `renderer/playfocus.js` (when the class is on, the button, one re-fit), three lines of wiring in `renderer/playview.js`, and one line in `renderer/canvas/canvas.js` that marks the inspector `.is-idle` when nothing is selected.

Decisions
- The inspector sits below the run bar in the same strip rather than in a tab: no new UI, and both are visible at once. It costs 40% of the strip height while something is selected.
- The bar stays a child of the canvas stage (its code looks it up there). CSS docks it: the stage spans the whole canvas and the diagram svg stops 380px short of the right edge.
- Focus applies only while the canvas (which holds the run bar) is showing; another tab gets the normal layout.
- Not playing, nothing changes: every rule is under `body.pf-on`.

Not done
- **B, the follow-up:** the whole Play scene in its own OS window, next to the Live app window (see [Play window](2027-01-01-play-window.md)). This change keeps the layout in one CSS block and one small module so it carries over to that window.
- The docked Live app pane (`PlayApp.state.mode = 'dock'`) gets a third column next to the strip; that mode is not the default and was not polished.
