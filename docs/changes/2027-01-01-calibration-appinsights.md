# Calibration from App Insights and APIM (slice 2)

Date: 2027-01-01

A second calibration source, `appinsights`, beside `snowflake`. It writes `play/calibration/appinsights.json`; Play already layers every file in that folder. The engine is untouched.

## What changed

- `renderer/calibration/appinsights.js` (pure, dual-load): `calibrate(data, elements, kinds, {file, relations})`. Input is one KQL export `{requests, dependencies, gatewayLogs}` (any table may be missing), columns as App Insights / Log Analytics export them.
- `calibration-io.js`: each source now says how to read its parsed sample (`snowflake`: array or `{rows}`; `appinsights`: the object). `refresh(root, settings, source, elements, relations)` takes the model's relationships (`[{from, to}]`, element ids), sanitised like `elements`. Guards unchanged: confine, `Guard.readable`, 20 MB cap, validate before the atomic write. IPC `calibration:refresh` and preload `calibrationRefresh` pass the third argument.
- `renderer/calibration/shape.js`: optional top-level `evidence: { <elementKey>: { <metric>: { value, unit, n } } }`, validated (finite value and n, element exists when elements are given) and never merged into params.
- `renderer/calibration/play.js`: `relationsOf(graph0)`, `notesOf`, `callsNote`; `resolve` returns `notes`. The run bar details list measured relationships, evidence and the `d.calls` check.
- Sample `sample-registry/telemetry/appinsights-sample.json`; fixture `fixtures/play-calibration-registry` gets the same file, `d.telemetry.service` / `d.telemetry.apim.api`, a `bff` container and `api -> wh`.
- Tests: `test/calibration-appinsights.test.js`; e2e check in `e2e/play-calibration.spec.js`.

## Rules

- Elements map by `d.telemetry.service` == `cloud_RoleName` (exact) and `d.telemetry.apim.api` == `ApiId`. A kind without `latency` and `errors` gives an unmapped note.
- Own latency (ms, mean, p50/p95): a request's duration minus the UNION of its child dependency intervals (`operation_ParentId` == request id, clipped to the request), so parallel calls are subtracted once. Clamped at 0. Successful requests only.
- errors (%): the element's own failures: share of requests with `resultCode >= 500` and no failed child dependency (the engine passes a callee's failures up the chain, so those would count twice). A 4xx is the caller's error.
- Not calibrated: `capacity` (throughput is a lower bound, not capacity) and `rateLimit` (a setting).
- Gateway: latency = mean(TotalTime - BackendTime) over rows with BackendTime, clamped at 0; errors = share of rows with ResponseCode >= 500 that the gateway answered itself (no backend response); the 429 share is `evidence[apim].throttled`.
- Relationships from both ends: a dependency of caller A goes to B by (1) a request whose `operation_ParentId` is the dependency id, else (2) snowflake type/target and A has exactly one model relationship to a snowflake element, else (3) an unmapped note (two snowflake relationships read "ambiguous"). A gateway row's `CorrelationId` matching an entry request's `operation_Id` gives `<apim> -> <service>`. `callsPerRequest` = calls A to B / requests of A, n = requests of A (for the gateway: matched rows / gateway rows).
- Play check: a relationship with `d.calls` once (default) but measured `callsPerRequest >= 1.5` shows "measured 2.4 calls per request but d.calls is once; per-item?". No Keep this for relationships yet.

## Decisions

- `evidence` rather than a new param for 429s: a param would be a knob the engine reads; throttling is an observation of a setting.
- Model relationships come from the renderer (it alone knows Play's graph); main only sanitises them.
