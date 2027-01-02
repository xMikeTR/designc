# Calibration: Pull live through your own CLIs

Date: 2027-01-01

Before: Refresh read an export file you had to produce yourself (or drop into `telemetry/`). Now Refresh can fetch the telemetry by running the CLI you are already signed in with. designc holds no credentials and opens no network connection: the CLI does, with its own login. The repo holds synthetic data only.

```
Pull live -> approval (trusted folder + the exact command, then the settings gate)
          -> main runs the CLI with a FIXED read-only query (execFile, argv array, no shell)
          -> integrations `read()` (`renderer/integrations/`) converts the output to the export shape
          -> telemetry/<source>-live.json (atomic)
          -> the zero-config pipeline: detect -> calibrate -> suggest
```

## Configure (designc.json)

```json
"calibration": {
  "appinsights": { "live": { "app": "<app GUID or name>", "resourceGroup": "<only with a name>", "days": 28 } },
  "snowflake":   { "live": { "connection": "<snow connection name>", "days": 28 } },
  "newrelic":    { "live": { "account": "<account id>", "profile": "<optional CLI profile>", "days": 28, "windowMinutes": 10, "atHourUtc": 12 } }
}
```

- `days` is a whole number 1 to 90, default 28. Names and ids match `^[A-Za-z0-9._:-]{1,128}$`; `account` is digits only; `windowMinutes` 1 to 60; `atHourUtc` 0 to 23. Anything else is rejected with a message naming the setting, and nothing runs.
- There is no query, argument or command setting. An unknown key under `live` is an error. `app` as a name needs `resourceGroup`.
- Snowflake only: `history` is `account_usage` (default) or `information_schema` (no SNOWFLAKE database role needed; the last 7 days, so `days` 7 or less, default 7 there). See 2027-01-02-snowflake-information-schema.md.
- The `d.telemetry.*` properties already on elements narrow the query (Snowflake warehouses, New Relic services); names outside the pattern drop the narrowing rather than being quoted in.
- `sampleFile` and files dropped in `telemetry/` work exactly as before. With no `live` block nothing changes. The Refresh button reads "Pull live" when a source has one. It only runs when you click it, never on its own.

## The three commands (display form, 28 days)

```
az monitor app-insights query --apps <app> [-g <resourceGroup>] --offset 28d --analytics-query "requests | project id, operation_Id, operation_ParentId, timestamp, name, duration, resultCode, success, cloud_RoleName | take 500000" -o json
az monitor app-insights query --apps <app> [-g <resourceGroup>] --offset 28d --analytics-query "dependencies | project id, operation_Id, operation_ParentId, timestamp, name, duration, resultCode, success, cloud_RoleName, type, target | take 500000" -o json

snow sql -c <connection> --format JSON --silent --enhanced-exit-codes -q "SELECT QUERY_ID, QUERY_TYPE, WAREHOUSE_NAME, WAREHOUSE_SIZE, QUERY_TAG, START_TIME, TOTAL_ELAPSED_TIME, EXECUTION_TIME, COMPILATION_TIME, QUEUED_PROVISIONING_TIME, EXECUTION_STATUS FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY WHERE START_TIME >= DATEADD(day, -28, CURRENT_TIMESTAMP()) [AND WAREHOUSE_NAME IN ('<MAPPED_WH>')] LIMIT 200000"

newrelic nrql query --accountId <account> [--profile <profile>] --format JSON --query "SELECT `id`, `guid`, `trace.id`, ... `http.url` FROM Span [WHERE `service.name` IN ('<mapped>')] LIMIT MAX SINCE '<day> 12:00:00' UNTIL '<day> 12:10:00' WITH TIMEZONE 'UTC'"
```

New Relic runs one call per day for the last `days` days (up to 90), each one short window, because raw `SELECT` is capped at 5,000 rows and a month of spans cannot be pulled. It is a sample: short windows keep traces whole, and `n` is what was sampled. Timeouts: 11 minutes for `az`, 5 minutes for the others. Output up to 128 MB. Only the columns and attributes the calibrators read are selected.

What is converted: App Insights tables (`{tables: [{columns, rows}]}`) become `{requests, dependencies}` with numbers, booleans and durations coerced by column type (values may arrive as strings); Snowflake rows get upper-case keys, numeric strings become numbers, times become ISO UTC; New Relic results are concatenated and nested attributes flattened to dotted keys.

## Gate

`calibration:refresh` takes a fourth argument, `live`. The folder must be trusted with the exact command line shown (for New Relic the first command and "and N more like it"), then the settings gate with the feature `calibrationLive` (key `calibration.<source>`, a program item in `trust-settings.js`; the live block is in `extract`, so editing it, for example after a git pull, asks again). Declined means nothing runs and the reason is shown.

## Fallbacks and messages

- The CLI is not installed (ENOENT): "az is not installed; using telemetry/ files" and Refresh carries on with the files. With no files: "az is not installed and there is no appinsights export in telemetry/".
- Non-zero exit: the first line of stderr, prefixed with the program, capped at 300 characters. Environment is never logged; we pass no secret by argv or environment.
- A result of exactly 500,000 rows (App Insights) or 200,000 (Snowflake), or a full New Relic window (5,000), is noted in the calibration's `source.notes` and the run bar ("lower days" or "lower windowMinutes"). A pull over 20 MB is refused before writing: lower `days`.
- Success line: "appinsights: pulled 28 days (n=...)".
- On Windows `az` is `az.cmd`, which cannot be started without a shell. designc does what `az.cmd` does: it finds `az.cmd` on PATH (per-user and winget installs included) and runs the `python.exe` one folder up with `-IBm azure.cli`, else the machine-wide `%ProgramFiles%\Microsoft SDKs\Azure\CLI2\python.exe`. It reports "not installed" if neither is there.

## Not pulled

APIM gateway logs live in Log Analytics (`ApiManagementGatewayLogs`), not App Insights, so `gatewayLogs` is not pulled in this slice (see `2027-01-01-live-gateway-logs.md` for the optional workspace pull); drop a gateway export into `telemetry/` as before. Snowflake `ACCOUNT_USAGE.QUERY_HISTORY` lags by up to about 45 minutes. New Relic is a sample (above).

## Verify on first run

Written from the vendors' documentation; not run against the real services.

- Azure CLI: the `application-insights` extension installs on first use (it may ask); `--apps` accepts your GUID or name with `-g`; the output really is `{tables: [{columns, rows}]}` and the duration column type is `real`; a 28-day query finishes inside 11 minutes.
- Snowflake CLI: the connection name exists in `config.toml`/`connections.toml`; the JSON is an array of objects with upper-case keys; how `START_TIME` and the numbers are serialised (the reader accepts numbers, numeric strings, ISO and "YYYY-MM-DD HH:MM:SS.fff"); your role can read `SNOWFLAKE.ACCOUNT_USAGE`.
- New Relic CLI: `NEW_RELIC_API_KEY` (or the profile) is set in the environment designc starts from; the result is a plain array; dotted attributes come back flat or nested (both are read); `WITH TIMEZONE 'UTC'` and `LIMIT MAX` in that order are accepted; the windows return spans at your chosen hour.
- On the first pull look at the approval dialog text, then at `telemetry/<source>-live.json` and the run bar notes.

## Tests

`test/calibration-live.test.js` (templates, validation, reading, the I/O path with an injected runner, the gate item), `e2e/play-calibration-live.spec.js` (fake `az` on PATH; a missing CLI), fixture `fixtures/play-calibration-live-registry/`.
