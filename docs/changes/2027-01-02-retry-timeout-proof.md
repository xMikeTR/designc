# Retry and timeout of an arrow, proved in code (Slice 3a, designc half)

Date: 2027-01-02

An arrow's `d.retry` and `d.timeout` were declared only. Now an arrow can say which API scenario makes the call, and the Factory proves the policy in generated code.

- **Property.** `d.exercised.by` (relationship): the id of an API scenario, served by the arrow's source, whose run causes the call. Not flagged `handover: true`, so task briefs and `relationships.json` are unchanged. Without it nothing is generated and the badge stays declared.
- **Handover.** `renderer/handover-rel-proofs.js` (new, pure, dual-loaded) adds `{element, property: retry, operation, rel: {from, to}, retries}` and `{..., property: timeout, ..., timeout_ms}` to `property_tests`. `d.retry none` is `retries: 0`; fixed or backoff need a whole `d.retry.max`, a timeout needs a whole `d.timeout` above 0. What cannot be stated is left out with a handover note (unknown scenario, source does not serve its operation, destination not in elements.json). `core-handover.js` grew by three lines of wiring. A handover with no such arrow is byte for byte as before. The old Factory ignores the unknown properties.
- **Ledger.** `check` gains optional `rel: {from, to}` (rule `rel_shape`; JS, Python mirror and `ledger_schema.json` regenerated). Same `property_check` row shape, `proof: code`.
- **Status.** `HealthStatus.fromLedger(ledger, element, property, rel)` reads an arrow's own proof, and an element property never reads an arrow's. `renderer/rel-proof-view.js` gives each arrow declared, verified in code or violated; the Properties section lists them. The proof goes stale, back to declared, when files under the source element's `d.code` change since its commit (the existing `git:changedSince` freshness, which already collects every code proof by element).
- **Contract.** `docs/handover-property-tests.schema.json` and `.example.json`, copied into the Factory fixtures with the regenerated `ledger_schema.json`.

Not proved: backoff shape and jitter. The Factory says so in its result.

Tests: `test/handover-rel-proofs.test.js`, `test/rel-proof-view.test.js`, additions to `test/property-proof.test.js`.
