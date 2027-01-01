# Play window: the live app opens in its own window

Date: 2027-01-01

## What changed
- While Play runs, the live app (picker, Data from, state chips, Replay, Add state, New screen, the mockup frame) opens in its own OS window, "Play · <mockup>", like a game engine's Play. The canvas tab keeps its full width: no `#plApp`, no `.pa-open` squeeze.
- One runtime: `renderer/playapp.js` writes into the child window's document on the same tick and attaches the same click and change handlers to it. `renderer/runtime/*` is untouched.
- Dock (in the window) puts the pane back beside the canvas and closes the window; Pop out (in the pane) reopens the window. The choice (`PlayApp.state.mode`, default `window`) lasts for the session.
- `main.js` `setWindowOpenHandler` now allows exactly one popup: frame name `designc-play`, blank URL, `sandbox: true`, `contextIsolation`, no `nodeIntegration`, no preload. All other URLs stay denied (http/https still open in the browser).

## Decisions
- Closing the Play window by hand hides the live app (same as the pane's ✕); Play keeps running. The run bar's "Live app" button opens it again. It does not dock back, so the canvas is not resized under the person.
- ■ Stop, reloading or closing the main window close the Play window. F5 in the Play window toggles Play, as in the main window.
- If the window cannot open, it falls back to the docked pane.

## Not done
- The window's size and position are not remembered.
