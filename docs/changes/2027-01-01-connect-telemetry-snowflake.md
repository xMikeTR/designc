# Connect telemetry: set up the Snowflake live pull from Play

Date: 2027-01-01

## What the person does
- In Play's calibration bar, click **Connect telemetry**. The card shows "Snowflake CLI 3.x found" (or says `snow` is not installed).
- **Find connections** lists their `snow` connections as a radio list, the default one preselected. **Test** checks the picked one (it may open a browser to sign in) and shows OK with account, user and role, or the error.
- **Use this connection** writes `calibration.snowflake.live.connection` into designc.json. Then Refresh calibration (Pull live) works; its first pull still asks to approve the exact command.
- App Insights and New Relic show "set up by hand for now: designc.json calibration.<id>.live" (their setup is a later slice). Every row shows "connected (<value>)" when its live block exists.

## What runs
- Only `snow --version`, `snow connection list --format JSON` and `snow connection test -c <name> --format JSON`, each when the person clicks (the version check when the card opens). Fixed argv, no shell, timeouts 20 s, 20 s and 180 s.
- No trust dialog for these steps: designc fixes the argv, the only input is a connection name the person clicked (checked against the shared name pattern, and never starting with `-`), and nothing is read from the repository. Same reasoning as `llm-net.js` running `gcloud`. The pull itself stays behind the `calibrationLive` gate, unchanged.

## What is written
- designc.json only, and only on **Use this connection**: `calibration.snowflake.live = { ...existing live, connection }`. Every other key is kept. Invalid JSON in designc.json is refused and nothing is written.
- Never the account, user or password: `discover` returns only name and default flag, so the `parameters` field of `snow connection list` (which holds them, masked password included) never leaves the main process.

## Files
- `renderer/integrations/snowflake.js` (`setup`), `renderer/integrations/index.js` (`setupOf`), `integrations.js` (`setup`, `list`, `ipc`), `main.js` (one line), `preload.js` (`integrationList`, `integrationSetup`).
- `renderer/connectview.js` (the card; new file because `playCalBar` and the run-bar click handler are in the CRAP baseline), `renderer/playview.js` (three small edits), `renderer/index.html`, `renderer/styles.css`.
- Tests: `test/integrations-setup.test.js`, `e2e/play-connect-telemetry.spec.js`, `makeFakeSnow()` in `e2e/helpers.js`, `fixtures/play-connect-telemetry-registry/`.

## Decisions and risks
- Snowflake does not document the JSON output of `snow connection list` or `snow connection test`. The readers therefore accept every plausible shape (array of rows or an object keyed by name; `{key, value}` rows or a flat object; any key case, spaces or underscores; `is_default` as a bool or "True") and answer anything else with "snow printed something designc does not recognise". **The first real run at work should be eyeballed.**
- A connection name that the pull could not pass on (spaces, a leading `-`) is left out of the list.
