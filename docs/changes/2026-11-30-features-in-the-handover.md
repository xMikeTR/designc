# features in the handover

Date: 2026-11-30

features in the handover: `Core.handoverPlan` takes `features` (read by `freezeOnce` in `renderer/app.js`), `handoverFeatures` in `renderer/core-handover.js` freezes the ones touching the handover (element, requirement or screen; all in a whole freeze) under `features/`, lists `features: [...]` in `handover.yaml` only when non-empty, copies their screen specs under `ui/specs/` when the ui part has not, returns `notes` for a missing spec (appended to the freeze confirmation), and `buildBrief` adds a do-not-edit line. FM00x never block; its `notes` are appended to the reference-map notes.
