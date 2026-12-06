# Property proof: `idempotent`, declared to verified in model to verified in code

Date: 2026-12-06

Track E1 (designc half). The first design property that is proved, not only claimed. Nobody types evidence: the model run and the code run write it.

- **Model link by name.** `d.idempotent.p` on an element names the P test case whose spec monitor proves `d.idempotent: yes`; `d.idempotency.key` names the request header carrying the key. Both are element properties in `SPECS`.
- **Static.** `Core.propertyProblems` (and a gate *note*, never a clause) says when `d.idempotent.p` names a test case `behaviour/*.p` does not declare, or is set without `d.idempotent: yes`. It stays quiet when there are no behaviour files to look in. Shown on the element in the Design sidebar.
- **Run.** Design sidebar > *Properties* > **Prove in model**; Run All Decision Checks proves every element that names a test case. It reuses `PRun.plan`, the trusted runner and `PRun.env`. Ledger `check` `{element, property: idempotent, proof: model, p_hash, outcome}`.
- **Ledger.** `check` gains `property`, `proof` (`model` or `code`) and `commit`. `check_needs_subject` now accepts `decision`, `criterion`, or `element` with `property` (JS, Python mirror, schema regenerated).
- **Status.** `HealthStatus.detail` returns `{status, model, code}`; `compute` is its status and gives the old answer when no model evidence is passed. Badge: declared, `verified in model`, verified (labelled `verified in code` where the property is model-linked), `violated` on any fresh fail. Model staleness by `p_hash`, code by commit. `fromLedger` reads the ledger; `audit.js record` evidence still counts as code evidence.
- **Handover.** `elements.json` entries gain `properties: {idempotent: {key?, p?}}` only when the element declares `d.idempotent: yes` (all other entries are byte for byte as before; schemas /1 /2 /3 allow the field). `handover.yaml` gains `property_tests: [{element, property, operation, key?}]` for in-scope elements that declare it and serve an HTTP operation (a resolved OpenAPI `d.operation` on an incoming relationship); `key` is left out when empty, and the line is absent when there are none.
- **Fixture.** `sample-registry/behaviour/idempotent-consumer.p` (listed in `Bookings.pproj`): a consumer given the same message id twice, spec monitor `AtMostOnceEffect`, `tcIdempotent` passes and `tcNoDedupe` fails. The selfcheck `p-behaviour` stage asserts both outcomes, beside the existing two.

Not here (E2, the Factory): the generated xUnit test and the `proof: code` projection. The in-app badge shows `verified in code` only once a code proof is fresh; the app has no git wired in yet, so it reads code evidence as fresh only through `health.json` callers that supply `changedSince`.

Tests: `test/property-proof.test.js`; e2e "an element proves its idempotent property in the P model and the badge says so".
