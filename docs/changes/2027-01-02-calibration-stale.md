# Stale calibration chip

## What changed
- `CalibrationShape.staleness(files, now, days = STALE_DAYS)` (`renderer/calibration/shape.js`): `{to, age}` for the newest valid `source.to`, age in whole days; `null` when no file has a valid `to` or the age is under 14 days.
- Play's calibration bar (`playStaleChip` in `renderer/playview.js`) adds `data ends <to> · <age> days old` after the summary; its title names the button the bar shows ("Pull live" or "Refresh calibration").
- On ▶, `playStaleToast` shows one info toast: "Calibration data ends <to> (<age> days ago): Pull live to refresh." ("Refresh calibration" when there is no live block).
- Tests: `test/calibration-shape.test.js` (newest wins, invalid ignored, boundary, null), `e2e/play-calibration.spec.js` (chip and toast on a 2020 fixture, file not rewritten). Small `.pl-calbar .warn` colour in `renderer/styles.css`.

## Decisions
- `staleness` lives in `shape.js`: it is pure, dual-load, already owns what `source.to` is (`isDate`) and is loaded by the renderer; a new module would only add a script tag.
- `STALE_DAYS = 14` is a constant, not a designc.json setting.
- Age is counted in UTC calendar days; `now` is passed in so tests are deterministic.
- It reads the valid files only (`cal.valid`); an ignored file does not count as data.

## Not done
- Auto-pull on ▶ is not built: the pull stays a deliberate click (main.js 'Never automatic'); a decision for Mike.
