# Atomic registry writes

Date: 2026-12-01

Atomic registry writes: `paths.js` `writeAtomic` (temp file beside the target, then rename; Windows lock errors retried, then written in place) is used by `fs:write` (frozen handover files stay exclusive `wx`), `reference:extract`, `reference:extractUi` and `acp.js` `fs/write_text_file`; the watcher skips `isTempWrite` names. Fixes readers (agents, tests, reloads) seeing an empty file mid-write; `test/write-atomic.test.js`.
