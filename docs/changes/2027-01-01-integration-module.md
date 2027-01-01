# Integrations: one module for the live pull

Date: 2027-01-01

Before: the live telemetry pull (Play "Pull live") was spread over `renderer/calibration/live.js` (templates and readers), `calibration-io.js` (`pull`) and `main.js` (`cliPath`, `runCli`). Now it sits behind one module. No behaviour change: same validation messages, same argv, same approval.

- `renderer/integrations/`: one pure file per system (`snowflake.js`, `appinsights.js`, `newrelic.js`), `shared.js`, and `index.js` (the registry plus the same facade `live.js` had).
- `integrations.js` (main process): `run` and `cliPath` moved out of `main.js`. `run` now refuses any program that is not in the registry before starting anything.
- `trust-settings.js` takes its program table from the registry.
- The top-level `integrations/` folder (the .NET sketches) is things plugging in to designc and is untouched; this module is designc reaching out.

Next slice: setup steps per system beside the query: `probe` (installed?), `status` (signed in?), `discover` (what can I connect to?), `configure(choice)` (a `designc.json` patch).
