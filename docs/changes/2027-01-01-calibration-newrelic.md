# Calibration from New Relic spans (slice 3)

Date: 2027-01-01

A third calibration source, `newrelic`, writes `play/calibration/newrelic.json`. It has the same rules as App Insights and does not repeat them: it turns spans into the App Insights request and dependency columns, then calls the same core.

## What changed

- `renderer/calibration/appinsights.js`: the table-level core is exposed as `calibrateTables(data, elements, kinds, {file, relations, sourceKind})`. `calibrate` is unchanged (sourceKind `appinsights`).
- `renderer/calibration/newrelic.js` (pure, dual-load): `normalise(spans)` and `calibrate(data, elements, kinds, opts)`; `spansOf` reads the three accepted input shapes.
- `calibration-io.js`: source `newrelic` (`designc.json` `calibration.newrelic.sampleFile`). Guards unchanged. `renderer/index.html` loads the script.
- Sample `sample-registry/telemetry/newrelic-spans-sample.json` (158 synthetic spans, 30 traces). The Play fixture is unchanged: it configures only snowflake and appinsights, because two sources for the same element would mean the later file wins (see load order).
- Tests: `test/calibration-newrelic.test.js` (including the round trip through `calibration-io`). No new e2e: New Relic adds a source to the Refresh path the App Insights e2e already covers.

## Input

An NRQL export of Span events (`SELECT * FROM Span ...`) as JSON: a bare array, `{spans: [...]}`, or `{results: [{events: [...]}]}`. Attributes (first present wins): `id`|`guid`; `trace.id`|`traceId`; `parent.id`|`parentId`; `timestamp` (epoch ms); `duration.ms`, else `duration` in SECONDS (agent spans); `span.kind`, else `nr.entryPoint` true means server, else `category` http or datastore means client; `service.name`|`appName`|`entity.name`; `http.statusCode`|`http.response.status_code`|`response.status`; `error`|`otel.status_code` ERROR; `db.system`; `peer.hostname`|`server.address`|`http.url`.

## Mapping

- Server spans are requests (`cloud_RoleName` = service). `success` is false on an error flag or status >= 400, as App Insights marks it.
- Client spans are dependencies of their nearest SERVER ancestor in the trace (internal spans are walked through); the caller is that ancestor's service. `type` is `snowflake` when `db.system` is snowflake, else the category.
- A server span whose `parent.id` is a client span is that dependency's child request, so the relationship comes from both ends as in App Insights, else the caller's single snowflake relationship.
- Client spans with no server ancestor are skipped and noted: "N client spans with no server span".
- Latency, errors, `callsPerRequest`: exactly the App Insights rules (own time by interval union, successful requests; own 5xx without a failed child). capacity and rateLimit are not calibrated.
- New Relic gives no gateway logs; APIM stays an App Insights source.

## Both sources on one element

`play/calibration/*.json` layers in alphabetical load order, and a later file wins for a param both calibrate. `newrelic.json` loads after `appinsights.json`, so newrelic wins. Normally configure only one of the two per element (the same service reporting to both would be measured twice).

## Sample numbers

pricing-api: own latency 31 ms (n=24, failed requests excluded), errors 10% (n=30); quote-ui-bff: latency 32 ms (n=27), errors 0% (its 5xx all come from a failed child); `bff -> api` 1 call per request, `api -> wh` 1.2 (every 5th trace has two overlapping Snowflake calls); 2 orphan client spans noted.
