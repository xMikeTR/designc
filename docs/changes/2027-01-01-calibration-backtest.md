# Calibration backtest

Date: 2027-01-01

## What

Play's calibration bar gets a **Backtest** button (shown when a loaded calibration file has end-to-end evidence). It runs the design's graph at the observed load with the calibrated params and shows, per service, the observed mean end-to-end time against the model's, plus the failed share for both. The card's header reads "Model matches observed on k of n services (±25%)".

- `renderer/calibration/appinsights.js` (`calibrateTables`, so New Relic gets it too) adds three `evidence` metrics per mapped service, in the existing `{value, unit, n}` shape (no `shape.js` change): `endToEnd` (mean `duration` of successful requests, ms), `failed` (share of requests with success false or resultCode >= 500, %), `rps` (requests over the window they span, req/s; omitted under 1 s or with an unparseable timestamp).
- `renderer/calibration/backtest.js` (new, pure, dual-loaded): `run({model, overrides, evidence})`. A source with exactly one outgoing edge to an element with `rps` evidence gets that rate; any other source keeps the design's and is listed in the notes. The engine is cold-started and stepped until the watched calls settle (10 to 60 simulated seconds), then `callOf` is read for each element with `endToEnd` evidence. `TOLERANCE = 0.25` is one constant.
- `renderer/backtestview.js` (new, classic script, after `connectview.js`): the button and the card, in `#plBacktest`. Renderer-side only: no IPC, `main.js` is untouched.
- The shown notes for evidence in the calibration details now also list `endToEnd`, `failed` and `rps` per service.

## Experiments: Today vs your change

Play's sandbox is for experiments (add a service, fake a cache by lowering a latency, change instances), and the backtest used to run on the sandbox model and judge every row against the telemetry, so an improvement looked like a failure. There are now two separate questions:

- **Observed vs Today** is the trust check: Today is the design as it stood when Play started (`PlayView.model0`, set at ▶), with calibration and no sandbox layer. Only this is judged against `TOLERANCE`.
- **Today vs With your changes** is the experiment: the sandbox now, with Play's calibration overrides (a sandbox-changed param still beats a measurement), settled the same way. It is a delta (`deltaMs`, `deltaPct`), never judged. An element the sandbox removes shows "removed in the sandbox".

`CalibrationBacktest.compare({model0, model, files, start, evidence})` runs both; `run` is unchanged. With no sandbox edit the card shows only Observed, Model, Gap and Failed, as before. With an edit it adds "With your changes" and "Change" (green when faster, amber when slower) and the header gains " · your changes move m services (largest improvement: Quote Web −45 ms (−29%))". A traffic note that differs between the two runs is prefixed "With your changes: ".

## Why

Calibration sets each element's own latency and errors (request time minus its dependencies' time). Running the graph at the real load and comparing with what was observed shows where the design's structure disagrees with the system: a missing relationship, a dependency with no element (its time was subtracted and nothing adds it back), wrong calls per request, sync against async, or queueing at the real load.

## Limits

- Same window as calibration: there is no hold-out split, so this checks the design's structure at the real load. It is not a forecast.
- Means only. The engine is a mean-value model, so p95 is never compared.
- `rps` is requests over the span between the first and last request, so it slightly understates a steady rate for small samples.
- Only sources with a single outgoing relationship take the observed rate; the rest keep the design's traffic (and say so).
- "Within" is judged on the end-to-end time only; the failed share is shown, not judged.

## Files

`renderer/calibration/appinsights.js`, `renderer/calibration/backtest.js`, `renderer/backtestview.js`, `renderer/playview.js` (the button, the `#plBacktest` box, `model0`), `renderer/index.html`, `renderer/styles.css`, `test/calibration-backtest.test.js`, `e2e/play-calibration-backtest.spec.js`, `fixtures/play-calibration-backtest-registry/`, `AGENTS.md`, `ARCHITECTURE.md`.
