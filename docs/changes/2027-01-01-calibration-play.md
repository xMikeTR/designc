# Calibration in Play (slice 1b)

Date: 2027-01-01

Play now runs on measured params. Layers: model, then calibration file, then sandbox. The engine (`renderer/runtime/*`) is untouched and calibration-unaware.

## What changed

- `calibration-io.js` (main): `load(root, settings)` returns an array of calibration files (`play/calibration/*.json`) plus the ones that did not parse; `refresh(root, settings, source, elements)` reads the rows file named by `designc.json` `calibration.<source>.sampleFile`, runs `CalibrationSnowflake.calibrate`, validates, and writes `play/calibration/<source>.json` atomically. An invalid result writes nothing. Live Snowflake fetching is out of scope; a one-line comment in `rowsOf` marks where it plugs in.
- IPC `calibration:load` and `calibration:refresh` (preload `calibrationLoad`, `calibrationRefresh`), registered through `handle`, so the ipc-guard applies.
- `renderer/calibration/play.js` (pure): `resolve` validates each file, merges the layers and returns `overrides` (only params whose winning layer is calibration), provenance, ignored files and unmapped entries; `rows` lists the non-default params; `keep` builds the Keep this proposal.
- `renderer/playview.js`: loads calibrations at Play start and after Refresh; passes `overrides` to `Runtime.load` (the existing door; the engine marks them `from='sandbox'`). A bar entry shows sources, measured count, unmapped and ignored entries and a Refresh calibration button. Invalid files are ignored with a toast. The popover has a Parameters list with a provenance line (`CalibrationShape.describe`, p50/p95 as tooltip).
- Keep this (calibrated params only): a bound param proposes a `d.*` edit whose detail says it was measured; an unbound param proposes a work item ("the model has no property for it", "measured, stays in calibration; add a d.* property only if a design decision depends on it"). Nothing is written without approval.
- Fixture `fixtures/play-calibration-registry`; tests `test/calibration-play.test.js`, `e2e/play-calibration.spec.js`.

## Decisions

- Path: `<folder>/play/calibration/<source>.json`, one file per source (App Insights later is a second file). "Registry" means the open folder, as in telemetry.
- The layer reaches the engine only as `overrides` of `Runtime.load`. A model value that differs from the snapshot taken at Play start counts as a sandbox value and beats the calibration.
- Refresh while playing is allowed: the calibration file is separate from the model files that saving blocks, and the runtime is rebuilt with its state carried.
- Keep this on a bound param puts the edit in the sandbox buffer; it reaches disk only through Stop, Keep.
