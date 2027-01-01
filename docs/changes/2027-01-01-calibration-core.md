# Calibration core (slice 1a)

Date: 2027-01-01

Play's runtime kind params can be calibrated from real telemetry. Play reads three layers: model, then calibration file, then sandbox. The engine stays calibration-unaware. This slice is the pure core only.

## What changed

- Metamodel: element properties `d.telemetry.service`, `d.telemetry.apim.api`, `d.telemetry.warehouse`, `d.telemetry.query_tag` (str, group Telemetry). The property-name pattern now allows `_` (for `query_tag`); the inspector lists the Telemetry group.
- `renderer/calibration/shape.js`: the calibration file shape, `validate`, `merge` (with provenance and clamping), `describe`, `promotable`.
- `renderer/calibration/mapping.js`: lookup of elements by the telemetry properties, ambiguity, relationships derived from both ends.
- `renderer/calibration/snowflake.js`: QUERY_HISTORY rows to a calibration file.
- Synthetic sample `sample-registry/telemetry/snowflake-query-history-sample.json`; tests `test/calibration-shape.test.js`, `test/calibration-snowflake.test.js`.

## Shape (version 1, one file per source)

```
{ version: 1,
  source: { kind, file, from, to },
  elements: { <elementKey>: { <param>: { value, unit, stat, p50?, p95?, n, normalisedTo? } } },
  relationships: { "<A> -> <B>": { <metric>: { value, n } } },
  unmapped: [ string ] }
```

`elementKey` is the element id (the Structurizr identifier), the key the Play sandbox override map already uses. Units equal the metamodel param unit, so `validate` can check them.

## Rules

- Layers: default < model < calibration (last file wins) < sandbox. Values are clamped to the param's min/max; provenance records `clamped: true`.
- Only `model: {prop, map}` params can be kept into `d.*`; the rest stay in the calibration file.
- Snowflake: only SUCCESS rows count. `queryTime` is the mean execution time normalised to XS (time x 2^size step); CALL rows are excluded from it. `callOverhead` is compile + provisioning (transfer time is not in QUERY_HISTORY). `resume` is the mean provisioning time where above 0. A job gets `durationMin`/`durationMax` as p10/p90 of CALL elapsed time in minutes. concurrency, clusters, size, autoSuspend and workPerRow are not derivable as a mean from QUERY_HISTORY alone and are left alone.
- An ambiguous claim (two elements, one value) maps to neither and is listed in `unmapped`.

## Deferred

- 1b: reading the rows and writing/loading the file in the main process (I/O, IPC), Play wiring and UI (provenance line, Keep).
- 2: App Insights and APIM adapters, `callsPerRequest` on relationships (needs request counts). No `d.telemetry.dependency` override until a real case needs it.
