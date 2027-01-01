# Calibration without hand configuration

Date: 2027-01-01

Before: a user edited `designc.json` (`calibration.<source>.sampleFile`) and hand-added `d.telemetry.*` properties to each element. Now both are automatic. Nothing leaves the folder, no network, no keys; the repo holds synthetic data only.

## What changed

- `calibration-io.js`: `detect(root)` lists `telemetry/*.json`, and `load` and `refresh` use what it finds. `load` returns `sources` (configured plus detected) and `notes`. `refresh` also returns `suggest`.
- `renderer/calibration/{snowflake,appinsights,newrelic}.js`: a pure `names(data)` each, returning `[{field, value, count}]`.
- `renderer/calibration/mapping.js`: pure `suggest(names, elements, fit?)`. `renderer/calibration/play.js`: `elementsOf` adds the element `name`.
- `renderer/playview.js`, `styles.css`: the bar, the suggestions list, Map and Map all. No new ipc.
- Tests: `test/calibration-zero-config.test.js`, `e2e/play-calibration-zero-config.spec.js`; fixtures `fixtures/calibration-detect/`, `fixtures/play-calibration-zero-config-registry/`. One existing assertion changed (see Limits).

## Detection

Each `telemetry/*.json` is confined to the folder (a symlink pointing out is skipped), goes through `Guard.readable` (secret files refused) and the 20 MB cap, then is sniffed by shape:

| Source | Shape |
| --- | --- |
| snowflake | an array, or `{rows}`, with a row that has `QUERY_ID` or `WAREHOUSE_NAME` |
| appinsights | an object with a `requests`, `dependencies` or `gatewayLogs` array |
| newrelic | `spansOf` accepts it, it is not snowflake-shaped, and at least one span has an attribute New Relic spans carry (`service.name`, `appName`, `trace.id`, `span.kind`, `parent.id`, `duration.ms`, ...), so `[]` is not an export |

Anything else gets the note "telemetry/x.json: not a Snowflake, App Insights or New Relic export". Unreadable, oversize or invalid JSON files are skipped with a note. Two files of one source: the most recently modified wins and the notes name the other. The notes show in the details list of the run bar.

Precedence: a `sampleFile` in `designc.json` always wins (even a blank or wrong one, so a mistake is reported rather than hidden). Only a source with no `sampleFile` uses the detected export. With neither, refresh says: "No <source> export: put one in telemetry/ or set designc.json calibration.<source>.sampleFile".

## Suggested mappings

Each source says which telemetry names it saw: snowflake `WAREHOUSE_NAME` (warehouse) and non-empty `QUERY_TAG` (queryTag); App Insights `cloud_RoleName` of requests and dependencies (service) and gatewayLogs `ApiId` (api); New Relic service names through its normalise (service).

`CalibrationMapping.suggest` compares each name with each element's key and name, after lowercasing and dropping non-alphanumerics. Strong: equal. Weak: one contains the other and the shorter is at least 4 characters. Kind fit (the `d.kind` values of `metamodel/designc.yaml`):

| Field | Property | Kinds |
| --- | --- | --- |
| warehouse | `d.telemetry.warehouse` | snowflake |
| api | `d.telemetry.apim.api` | apim |
| service | `d.telemetry.service` | service, worker, frontdoor, apim, db |
| queryTag | `d.telemetry.query_tag` | job, worker, service |

A name already claimed by an element, and an element that already sets the field, are skipped. A suggestion needs exactly one element at the best strength; several give an `unsure` entry. Two names that pick the same element for one field are both `unsure`. Suggestions are returned by `refresh`; they are not written into the calibration file.

## UI

Refresh shows whenever a source is available (configured or detected). With none, the bar says "No telemetry yet: put a Snowflake QUERY_HISTORY, App Insights or New Relic export in telemetry/, then Refresh." After a refresh the details show "Suggested mappings": `pricing-api → pricingApi (Orders API)` with Map, a Map all button, and unsure names with their candidates (no button). Map and Map all build a diff of the model buffer and go through the same approval card as Keep this; approved, the edit lands in the sandbox (Stop, then Keep, writes it) and the refresh reruns, so measured values appear. Nothing is written without the card.

## Limits

- Matching is by name only. A telemetry name that resembles no element key or name is not suggested; set its `d.telemetry.*` property by hand.
- Relationships, tags and kinds are not used to break ties; ties are left to the person.
- Detection looks only at `telemetry/*.json` in the open folder, not subfolders.
- The existing test "refresh: unknown source, missing config..." asserted that an empty `designc.json` made refresh fail even with a Snowflake export in `telemetry/`. That is the behaviour this change removes, so the assertion now expects detection, and the error is asserted on a folder with no export.
