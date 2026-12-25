# Pause, Cancel and Resume for a run, and a question on quit

Date: 2026-12-25

## What changed

- Build view: a running run shows **Pause** and **Cancel**. Pause runs at once and the row says "Pausing: finishing the current task" until the ledger shows the end. Cancel asks first on a card (finished tasks are kept, the run can be resumed; focus starts on Keep running; Escape closes), then the row says "Cancelling".
- designc runs the command from `designc.json` in the main process, in the background, with a 30 second limit. It never types into the Terminal, which the build occupies. The row shows the command's sentence, or its error with the buttons restored. A pending label that sees no end after 15 minutes (pause) or 2 minutes (cancel) says so and allows a retry. The pending state is kept outside the DOM, per run id.
- Dispatch targets (flat or named) take optional `stop` and `pause` next to `resume`. A missing one leaves its button out. With neither, a running run shows a hint: **Set up Pause and Cancel** (one click, writes both lines for a target whose command runs `factory-s2`, keeping its env prefix and quoted program path) or a link to Set up. Set up has two new fields.
- `{repo}` is taken from the run's own `run_started` `resume.args` (`--repo`, absolute). If it is missing or relative, designc says it cannot tell and runs nothing.
- Resume also shows on paused and cancelled runs. A failed run gets it only when the Factory's own explanation says to re-run with that run id. `Ledger.resumeCheck` lets a cancelled run through; a run waiting on an open needs-decision is still blocked.
- Quit (or closing the last window on Windows and Linux) while a build started in designc's own Terminal is running asks "A build is running": Pause and quit, Quit anyway, Stay (default, Escape). Pause and quit sends pause, waits with the window open, and quits when the run ends; a failed pause says so and does not quit. No pause command: that choice is left out. A run started elsewhere is not asked about. OS shutdown, a crashed page, or a page that does not answer within 2 seconds is never held.
- Which run is designc's own: each Build and Resume line sent from the Terminal is recorded; a run counts when its `run_started` has the same handover (same run id for Resume), began no more than 5 seconds before that line, has no end, and the shell is alive and not idle (Windows cannot tell idle, so the ledger decides).

## Files

New: `renderer/runcontrol.js` (pure), `renderer/runcontrolview.js`, `run-control.js` (main). Changed: `renderer/dispatch.js`, `renderer/setup.js`, `renderer/setupview.js`, `renderer/ledger.js`, `renderer/terminalview.js`, `renderer/app.js`, `renderer/index.html`, `preload.js`, `main.js`, `trust-commands.js`, `package.json` (build files). No file over 1000 lines grew.

## Contract and trust

- `designc.json` `dispatch[.key].stop` and `.pause`: optional commands, validated like `resume`, in the trust fingerprint, rechecked at each click. Existing files need no change.
- The Factory side is `factory-s2 stop <run> [--pause] --repo <dir>`; nothing else is assumed.

## Decisions

- Left alone: `trust-settings.js` (the settings-approval gate) does not list `resume` either; folder trust covers `stop` and `pause`.
- Resume fills `{repo}` from the run's own recorded `--repo` when it is an absolute path (as Pause and Cancel do), else from `codebase`. The confirm card and the line show the same repo.
- A second quit while the question is up asks the page again (and refocuses Stay) rather than being held silently; if the page does not answer within two seconds, the quit goes ahead.
- macOS: closing the window is not guarded (the app and Terminal stay alive); Cmd+Q is.

## Tests

`test/run-control.test.js`, additions to `test/dispatch.test.js` and `test/trust-commands.test.js`, and `e2e/run-controls.spec.js` (fake stop script while the Terminal runs a fake build).
