# Handover carries reference code maps

Date: 2026-11-30

Handover carries reference code maps: `Core.handoverPlan` takes `referenceMaps` ({key: `RefMap.summary`}), freezes `references/<key>.map.json` (sorted keys, inside the id), lists `map` in the `references` entry and returns `notes` for references without a map (shown in the freeze confirmation, never blocking); `freezeOnce` reads them via `RefMap.pathOf`. No gate or ledger change.
